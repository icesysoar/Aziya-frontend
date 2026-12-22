/**
 * A03 整图委托宿主单测：真实 Node 子进程（child_process IPC）验证
 * 正常回传 / 取消（cancel 消息带 runId 到达并收到 cancel-ack）/ 超时中断 /
 * 死循环可杀 / 崩溃不影响宿主 / 非法请求不 fork。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fork as cpFork, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createGraphDelegateHost, type GraphDelegateChild } from './graph-delegate-host.ts'

const FIXTURE = `
const fs = require('fs')
const logFile = process.env.GD_TEST_LOG || ''
function logLine(line) { try { if (logFile) fs.appendFileSync(logFile, line + '\\n') } catch {} }
const RESULT_JSON = JSON.stringify({ results: [['m', { MERGED: [1, 2, 3] }]], logs: ['ok-log'], errors: [], order: ['m'], bypassed: [], fragments: [], statuses: { m: '完成' } })
process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'cancel') {
    const id = String(msg.runId || '')
    logLine('cancel:' + id + ':' + String(msg.reason || ''))
    try { process.send({ type: 'cancel-ack', runId: id, hadTask: true }) } catch {}
    return
  }
  if (msg.type !== 'run') return
  const runId = String(msg.runId || '')
  const mode = String(msg.request?.graph?.nodes?.[0]?.widgetValues?.mode || 'ok')
  if (mode === 'ok') {
    try { process.send({ type: 'result', runId, ok: true, resultJson: RESULT_JSON }) } catch {}
    return
  }
  if (mode === 'crash') { process.exit(7) }
  if (mode === 'loop') { try { process.send({ type: 'started', runId }) } catch {}; while (true) {} }
  if (mode === 'slow') {
    try { process.send({ type: 'started', runId }) } catch {}
    setTimeout(() => { try { process.send({ type: 'result', runId, ok: true, resultJson: RESULT_JSON }) } catch {} }, 10000)
  }
})
try { process.send({ type: 'ready' }) } catch {}
`

interface Spawned {
  child: ChildProcess
  messages: any[]
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
}

const tmpDirs: string[] = []
const spawnedAll: Spawned[] = []

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-gd-host-'))
  tmpDirs.push(dir)
  const worker = path.join(dir, 'worker.cjs')
  const logFile = path.join(dir, 'worker.log')
  fs.writeFileSync(worker, FIXTURE, 'utf8')
  const spawned: Spawned[] = []
  const fork = (): GraphDelegateChild => {
    const child = cpFork(worker, [], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, GD_TEST_LOG: logFile },
    })
    const record: Spawned = {
      child,
      messages: [],
      exited: new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal }))),
    }
    child.on('message', (m) => record.messages.push(m))
    child.on('error', () => {})
    spawned.push(record)
    spawnedAll.push(record)
    return {
      postMessage: (msg) => { if (child.connected) child.send(msg as any) },
      kill: () => { try { child.kill('SIGKILL') } catch { /* 已退出 */ } },
      onMessage: (cb) => { child.on('message', cb) },
      onExit: (cb) => { child.on('exit', (code) => cb(code)) },
    }
  }
  const readLog = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '')
  return { fork, spawned, readLog, dir }
}

async function waitFor(pred: () => boolean, timeoutMs = 1500, label = '条件') {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('等待超时：' + label)
}

function graphWithMode(mode: string) {
  return {
    version: 1,
    nodes: [{ id: 'm', type: '合并', nodeType: '合并', widgetValues: { mode }, data: {}, position: { x: 0, y: 0 }, collapsed: false }],
    edges: [],
  }
}
function req(runId: string, mode = 'ok') {
  return { runId, graph: graphWithMode(mode) }
}

afterEach(() => {
  for (const s of spawnedAll.splice(0)) {
    try { s.child.kill('SIGKILL') } catch { /* ignore */ }
  }
  for (const d of tmpDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

describe('graph-delegate-host', () => {
  it('正常整图委托：fork→ready→run→result 回传，结束后回收子进程', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork })
    const res = await host.run(req('gd-h1'))
    expect(res.ok).toBe(true)
    expect(res.result?.results).toEqual([['m', { MERGED: [1, 2, 3] }]])
    expect(res.result?.logs).toEqual(['ok-log'])
    expect(res.result?.statuses).toEqual({ m: '完成' })
    expect(host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited
  })

  it('取消：cancel 消息带 runId 到达受控进程 + cancel-ack → AbortError 并回收', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork, cancelGraceMs: 300 })
    const p = host.run(req('gd-h2', 'slow'))
    await waitFor(() => fx.spawned[0]?.messages.some((m) => m.type === 'started'), 1500, 'started')
    expect(host.activeRunIds()).toContain('gd-h2')
    expect(host.cancel('gd-h2')).toBe(true)
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.error?.name).toBe('AbortError')
    expect(fx.readLog()).toContain('cancel:gd-h2:cancel')
    expect(host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited
  })

  it('死循环也能杀：不响应 cancel 的子进程到宽限期被强制终止，宿主继续可用', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork, cancelGraceMs: 80 })
    const p = host.run(req('gd-h3', 'loop'))
    await waitFor(() => fx.spawned[0]?.messages.some((m) => m.type === 'started'), 1500, 'loop started')
    host.cancel('gd-h3')
    const res = await p
    expect(res.ok).toBe(false)
    expect(res.error?.name).toBe('AbortError')
    expect(host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited
    const next = await host.run(req('gd-h3b'))
    expect(next.ok).toBe(true)
  })

  it('超时可中断：timeoutMs 到点发 cancel(reason=timeout)，返回超时错误', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork, timeoutMs: 500, cancelGraceMs: 150 })
    const res = await host.run(req('gd-h4', 'slow'))
    expect(res.ok).toBe(false)
    expect(res.error?.message).toContain('超时')
    expect(fx.readLog()).toContain('cancel:gd-h4:timeout')
    expect(host.activeRunIds()).toEqual([])
  })

  it('受控进程崩溃不影响宿主：返回异常退出错误，下一次委托正常', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork })
    const res = await host.run(req('gd-h5', 'crash'))
    expect(res.ok).toBe(false)
    expect(res.error?.message).toContain('异常退出')
    expect(res.error?.message).toContain('code=7')
    const next = await host.run(req('gd-h5b'))
    expect(next.ok).toBe(true)
  })

  it('非法请求不 fork：缺 runId / 缺 graph / graph.nodes 非数组', async () => {
    const fx = makeFixture()
    const host = createGraphDelegateHost({ fork: fx.fork })
    const r1 = await host.run({ graph: graphWithMode('ok') })
    const r2 = await host.run({ runId: 'gd-h6' })
    const r3 = await host.run({ runId: 'gd-h7', graph: { nodes: 'x' } })
    expect(r1.ok).toBe(false)
    expect(r2.ok).toBe(false)
    expect(r3.ok).toBe(false)
    expect(fx.spawned.length).toBe(0)
  })

  it('A05 keepAlive：正常结束的受控进程留在温池供下次 run 复用（跨 run 缓存前提）；取消仍回收，dispose 回收温池', async () => {
    const fx = makeFixture()
    const hostLogs: string[] = []
    const host = createGraphDelegateHost({ fork: fx.fork, keepAlive: true, cancelGraceMs: 120, log: (m) => hostLogs.push(m) })
    const r1 = await host.run(req('gd-w1'))
    const r2 = await host.run(req('gd-w2'))
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(true)
    expect(fx.spawned.length).toBe(1) // 第二次复用同一受控进程，没有重新 fork
    expect(fx.spawned[0].messages.filter((m) => m.type === 'result').length).toBe(2)
    expect(hostLogs.some((l) => l.includes('reuse runId=gd-w2'))).toBe(true)

    // 取消仍回收：温池进程接到 slow 任务，取消后被终止，下一次 run 重新 fork
    const p = host.run(req('gd-w3', 'slow'))
    await waitFor(() => fx.spawned[0].messages.some((m) => m.type === 'started'), 1500, 'slow started')
    expect(fx.spawned.length).toBe(1)
    expect(host.cancel('gd-w3')).toBe(true)
    const r3 = await p
    expect(r3.ok).toBe(false)
    expect(r3.error?.name).toBe('AbortError')
    await fx.spawned[0].exited
    const r4 = await host.run(req('gd-w4'))
    expect(r4.ok).toBe(true)
    expect(fx.spawned.length).toBe(2)
    host.dispose()
    await fx.spawned[1].exited
  })
})
