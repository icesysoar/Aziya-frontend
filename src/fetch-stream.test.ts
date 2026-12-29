// @vitest-environment node
/* fetchStream 验收（先说红后转绿）：9 条对应用户任务书 §四。
 * 接缝：createShellServerContext(pkgRoot).fetchStream —— 壳对节点包暴露的最高一层公共口，
 * 不测内部实现；临时包目录只在 os.tmpdir()，本地 HTTP 服务只监听 127.0.0.1:0。
 * 权限文案/错误 code 以 SIGNATURE-DRAFT.md 为准（.scratch/fetch-stream/）。 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { createShellServerContext } from './sys-shell-package-server.ts'

const tempDirs: string[] = []
const servers: http.Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function makePackage(id: string, permissions: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fetch-stream-${id}-`))
  tempDirs.push(dir)
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2,
    id,
    name: id,
    version: '1.0.0',
    entry: 'index.mjs',
    types: [`${id}/t`],
    workflows: ['workflows/w.json'],
    permissions,
  }, null, 2), 'utf8')
  return dir
}

async function listen(handler: http.RequestListener): Promise<{ url: string; hits: string[] }> {
  const hits: string[] = []
  const server = http.createServer((req, res) => {
    hits.push(req.url || '')
    handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  // listen 回调只保证绑定完成；全量套件负载下事件循环拥挤时，accept 队列可能还没就绪。
  // 用真实 TCP 连接探到「能连上」再返回，把起服务与发请求之间的竞态窗口关死。
  await waitUntilAccepting(address.port)
  return { url: `http://127.0.0.1:${address.port}`, hits }
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntilAccepting(port: number, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const accepted = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port })
      const finish = (value: boolean): void => {
        socket.destroy()
        resolve(value)
      }
      socket.once('connect', () => finish(true))
      socket.once('error', () => finish(false))
      socket.setTimeout(300, () => finish(false))
    })
    if (accepted) return
    if (Date.now() >= deadline) throw new Error(`mock server 127.0.0.1:${port} 迟迟未开始接受连接`)
    await delay(20)
  }
}

/** 有限重试：最多 1 次、短退避；只兜连接层抖动，业务错误（权限/HTTP/abort/空闲超时）原样上抛 */
async function withNetworkRetry<T>(run: () => Promise<T>, retryable: (error: unknown) => boolean): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!retryable(error)) throw error
    await delay(50)
    return await run()
  }
}

const isStreamNetworkError = (error: unknown): boolean =>
  (error as { code?: string } | undefined)?.code === 'STREAM_NETWORK_ERROR'

const isFetchNetworkError = (error: unknown): boolean =>
  error instanceof TypeError && /fetch failed/i.test(error.message)

type StreamContext = ReturnType<typeof createShellServerContext>

/** 发起流式请求的统一入口（带 1 次连接层重试） */
function openStream(ctx: StreamContext, url: string, options?: Parameters<StreamContext['fetchStream']>[1]): ReturnType<StreamContext['fetchStream']> {
  return withNetworkRetry(() => ctx.fetchStream(url, options), isStreamNetworkError)
}

async function waitFor(check: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return true
    await delay(20)
  }
  return check()
}

function countKind(list: string[], needle: string): number {
  return list.filter((item) => item.includes(needle)).length
}

describe('fetchStream 验收（9 条）', () => {
  it('1 真流式：每 200ms 一段共 10 段，首段 < 800ms 到达，总耗时约 2s', async () => {
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      let n = 0
      const timer = setInterval(() => {
        n += 1
        res.write(`data: {"i":${n}}\n\n`)
        if (n === 10) {
          clearInterval(timer)
          res.end()
        }
      }, 200)
      res.on('close', () => clearInterval(timer))
    })
    const ctx = createShellServerContext(makePackage('stream-ok', ['network.stream']))
    const startedAt = Date.now()
    let firstAt = -1
    let text = ''
    for await (const chunk of await openStream(ctx, `${url}/sse`, { idleTimeoutMs: 6000 })) {
      if (firstAt < 0) firstAt = Date.now() - startedAt
      text += chunk
    }
    const total = Date.now() - startedAt
    expect(text).toContain('data: {"i":1}')
    expect(text).toContain('data: {"i":10}')
    expect(firstAt, '首段到达时间：若接近总耗时说明整包被缓冲').toBeLessThan(800)
    expect(total).toBeGreaterThanOrEqual(1500)
    expect(total).toBeLessThan(4000)
  })

  it('2 UTF-8 边界：多字节字符被拆包也不出 U+FFFD，拼回等于原文', async () => {
    const original = '中文'
    const bytes = Buffer.from(original, 'utf8') // e4 b8 ad e6 96 87
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      const pieces = [bytes.subarray(0, 2), bytes.subarray(2, 4), bytes.subarray(4, 5), bytes.subarray(5)]
      let i = 0
      const send = (): void => {
        if (i >= pieces.length) { res.end(); return }
        res.write(pieces[i])
        i += 1
        setTimeout(send, 40)
      }
      send()
    })
    const ctx = createShellServerContext(makePackage('stream-utf8', ['network.stream']))
    let text = ''
    for await (const chunk of await openStream(ctx, `${url}/utf8`, { idleTimeoutMs: 6000 })) text += chunk
    expect(text).toBe(original)
    expect(text).not.toContain('\uFFFD')
  })

  it('3 abort() 取消：迭代器抛 STREAM_ABORTED，连接断开，无未处理拒绝', async () => {
    let connectionClosed = false
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: first\n\n')
      const timer = setInterval(() => res.write('data: tick\n\n'), 50)
      res.on('close', () => {
        connectionClosed = true
        clearInterval(timer)
      })
    })
    const ctx = createShellServerContext(makePackage('stream-abort', ['network.stream']))
    const stream = await openStream(ctx, `${url}/sse`, { idleTimeoutMs: 5000 })
    let seen = ''
    let caught: unknown
    try {
      for await (const chunk of stream) {
        seen += chunk
        stream.abort('user-stop')
      }
    } catch (error) {
      caught = error
    }
    expect(seen).toContain('data: first')
    expect((caught as { code?: string } | undefined)?.code).toBe('STREAM_ABORTED')
    expect(String((caught as Error | undefined)?.message ?? '')).toContain('aborted')
    expect(await waitFor(() => connectionClosed, 1000), 'abort() 后服务端应看到连接关闭').toBe(true)
    await expect(stream[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'STREAM_ABORTED' })
  })

  it('4 signal 取消：AbortController.abort() 与 abort() 同效，预取消信号在调用阶段即拒绝', async () => {
    let connectionClosed = false
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: first\n\n')
      const timer = setInterval(() => res.write('data: tick\n\n'), 50)
      res.on('close', () => {
        connectionClosed = true
        clearInterval(timer)
      })
    })
    const ctx = createShellServerContext(makePackage('stream-signal', ['network.stream']))
    const controller = new AbortController()
    const stream = await ctx.fetchStream(`${url}/sse`, { signal: controller.signal, idleTimeoutMs: 5000 })
    let seen = ''
    let caught: unknown
    try {
      for await (const chunk of stream) {
        seen += chunk
        controller.abort('user-cancel')
      }
    } catch (error) {
      caught = error
    }
    expect(seen).toContain('data: first')
    expect((caught as { code?: string } | undefined)?.code).toBe('STREAM_ABORTED')
    expect(await waitFor(() => connectionClosed, 1000), 'signal 取消后服务端应看到连接关闭').toBe(true)

    const alreadyAborted = new AbortController()
    alreadyAborted.abort('pre-cancelled')
    await expect(ctx.fetchStream(`${url}/sse`, { signal: alreadyAborted.signal })).rejects.toMatchObject({ code: 'STREAM_ABORTED' })
  })

  it('5 空闲超时：发 1 段后静默 3s，idleTimeoutMs=1000 时约 1s 抛 idle timeout', async () => {
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: one\n\n')
      const timer = setTimeout(() => res.end(), 3000)
      res.on('close', () => clearTimeout(timer))
    })
    const ctx = createShellServerContext(makePackage('stream-idle', ['network.stream']))
    const stream = await openStream(ctx, `${url}/slow`, { idleTimeoutMs: 1000 })
    let seen = ''
    let caught: unknown
    let firstAt = -1
    try {
      for await (const chunk of stream) {
        if (firstAt < 0) firstAt = Date.now()
        seen += chunk
      }
    } catch (error) {
      caught = error
    }
    const idleFor = Date.now() - firstAt
    expect(seen).toContain('data: one')
    expect((caught as { code?: string } | undefined)?.code).toBe('STREAM_IDLE_TIMEOUT')
    expect(String((caught as Error | undefined)?.message ?? '')).toContain('stream idle timeout after 1000ms')
    expect(idleFor).toBeGreaterThanOrEqual(700)
    expect(idleFor).toBeLessThan(2200)
  })

  it('6 非 2xx：401 在 fetchStream() 阶段抛错，文本含 401 与响应体摘录，且 query 脱敏', async () => {
    const { url } = await listen((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'bad_key', detail: 'x'.repeat(3000) }))
    })
    const ctx = createShellServerContext(makePackage('stream-401', ['network.stream']))
    let caught: unknown
    try {
      await openStream(ctx, `${url}/v1/chat?api_key=SECRET-TOKEN`, { idleTimeoutMs: 5000 })
    } catch (error) {
      caught = error
    }
    expect(caught, '非 2xx 必须在 fetchStream() 返回前抛错').toBeInstanceOf(Error)
    const error = caught as Error & { code?: string; status?: number; url?: string; bodyExcerpt?: string }
    expect(error.code).toBe('STREAM_HTTP_ERROR')
    expect(error.status).toBe(401)
    expect(error.message).toContain('401')
    expect(error.message).toContain('bad_key')
    expect(error.message).toContain('127.0.0.1')
    expect(error.message).not.toContain('SECRET-TOKEN')
    expect(error.url).not.toContain('SECRET-TOKEN')
    expect((error.bodyExcerpt ?? '').length).toBeLessThanOrEqual(2048)
  })

  it('7 权限门禁：未登记 network.stream 被拦且不发请求；只登记 network.fetch 也不行', async () => {
    const { url, hits } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('should not reach')
    })
    const ctxNoPerm = createShellServerContext(makePackage('stream-no-perm', []))
    await expect(ctxNoPerm.fetchStream(`${url}/x`)).rejects.toThrow('未登记 network.stream：请在 manifest.permissions 中声明')
    const ctxFetchOnly = createShellServerContext(makePackage('stream-fetch-only', ['network.fetch']))
    await expect(ctxFetchOnly.fetchStream(`${url}/x`)).rejects.toThrow('未登记 network.stream')
    expect(hits, '被权限拦下时不得发起真实请求').toEqual([])
  })

  it('8 无残留：连开 20 个流全部正常结束后，活动资源不增长、定时器归零', async () => {
    const { url } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('a')
      setTimeout(() => res.end('b'), 20)
    })
    const ctx = createShellServerContext(makePackage('stream-leak', ['network.stream']))
    // 预热 3 条：undici 连接池（每源最多 2 条 keep-alive + 服务端已接受 1 条）进稳态后再取基线，
    // 否则把 undici 自己的一次性建连算成泄漏
    for (let i = 0; i < 3; i += 1) {
      for await (const _chunk of await openStream(ctx, `${url}/warm/${i}`, { idleTimeoutMs: 5000 })) { /* drain */ }
    }
    await delay(120)
    const base = process.getActiveResourcesInfo()
    const baseTimers = countKind(base, 'Timeout')
    const baseSockets = countKind(base, 'TCPSocketWrap')

    for (let i = 0; i < 20; i += 1) {
      let text = ''
      for await (const chunk of await openStream(ctx, `${url}/run/${i}`, { idleTimeoutMs: 5000 })) text += chunk
      expect(text).toBe('ab')
    }
    await delay(120)
    const after = process.getActiveResourcesInfo()
    expect(countKind(after, 'Timeout'), '结束后不得残留定时器').toBe(baseTimers)
    expect(countKind(after, 'TCPSocketWrap'), '结束后不得累积 socket').toBeLessThanOrEqual(baseSockets)
    expect(after.length, '活动资源总量不得随流数量增长').toBeLessThanOrEqual(base.length)
  })

  it('9 回归：fetchJson 仍只解析 JSON，非 JSON / 非 2xx 仍抛错', async () => {
    const { url } = await listen((req, res) => {
      if (req.url === '/json') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{"got":1}')
      } else if (req.url === '/html') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end('<html>not json</html>')
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end('{"error":"boom"}')
      }
    })
    const ctx = createShellServerContext(makePackage('fetch-json-reg', ['network.fetch']))
    await expect(withNetworkRetry(() => ctx.fetchJson(`${url}/json`), isFetchNetworkError)).resolves.toEqual({ got: 1 })
    await expect(withNetworkRetry(() => ctx.fetchJson(`${url}/html`), isFetchNetworkError)).rejects.toThrow()
    await expect(withNetworkRetry(() => ctx.fetchJson(`${url}/err`), isFetchNetworkError)).rejects.toThrow('HTTP 500')
  })
})
