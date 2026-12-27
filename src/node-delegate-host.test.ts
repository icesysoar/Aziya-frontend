/**
 * 主进程委托宿主（node-delegate-host）单测：用真实子进程（Node child_process IPC）
 * 验证取消（cancel 消息带 runId 到达受控进程）、死循环可杀、超时可中断、受控进程崩溃不影响宿主。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fork as cpFork, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createNodeDelegateHost, type DelegateChild } from './node-delegate-host.ts'

const FIXTURE = `
const fs = require('fs')
const logFile = process.env.DELEGATE_TEST_LOG || ''
function logLine(line) { try { if (logFile) fs.appendFileSync(logFile, line + '\\n') } catch {} }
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
  const mode = String((msg.inputs && msg.inputs.mode) || 'ok')
  if (mode === 'ok') {
    try { process.send({ type: 'result', runId, ok: true, outputs: { MERGED: [1, 2, 3] }, logs: [{ level: 'info', message: 'ok-log' }] }) } catch {}
    return
  }
  if (mode === 'crash') { process.exit(7) }
  if (mode === 'loop') { try { process.send({ type: 'started', runId }) } catch {}; while (true) {} }
  if (mode === 'slow') {
    try { process.send({ type: 'started', runId }) } catch {}
    setTimeout(() => { try { process.send({ type: 'result', runId, ok: true, outputs: { MERGED: 'late' }, logs: [] }) } catch {} }, 10000)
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-delegate-host-'))
  tmpDirs.push(dir)
  const worker = path.join(dir, 'worker.cjs')
  const logFile = path.join(dir, 'worker.log')
  fs.writeFileSync(worker, FIXTURE, 'utf8')
  const spawned: Spawned[] = []
  const fork = (): DelegateChild => {
    const child = cpFork(worker, [], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, DELEGATE_TEST_LOG: logFile },
    })
    const record: Spawned = {
      child,
      messages: [],
      exited: new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal }))),
    }
    child.on('message', (m) => record.messages.push(m))
    // 避免子进程未及时收消息时父进程抛 EPIPE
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

async function waitFor(pred: () => boolean, timeoutMs = 3000, label = '条件') {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('等待超时：' + label)
}

function baseReq(runId: string, mode = 'ok') {
  return { runId, nodeType: '合并', inputs: { mode }, widgetValues: {} }
}

afterEach(() => {
  for (const s of spawnedAll.splice(0)) {
    try { s.child.kill('SIGKILL') } catch { /* ignore */ }
  }
  for (const d of tmpDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

describe('node-delegate-host', () => {
  it('正常委托：主进程→受控进程→结果回传，结束后回收子进程', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并' })
    const res = await host.run(baseReq('nd-h1'))
    expect(res).toEqual({ ok: true, outputs: { MERGED: [1, 2, 3] }, logs: [{ level: 'info', message: 'ok-log' }] })
    expect(host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited
  })

  it('拒绝未点名节点类型：不 fork 子进程', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并' })
    const res: any = await host.run({ runId: 'nd-h2', nodeType: '分裂', inputs: {}, widgetValues: {} })
    expect(res.ok).toBe(false)
    expect(res.error.message).toContain('仅允许委托点名节点')
    expect(fx.spawned).toHaveLength(0)
  })

  it('取消：cancel 消息带 runId 到达受控进程，宿主有限时间内以 AbortError 收尾并回收子进程', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并', timeoutMs: 10000, cancelGraceMs: 200 })
    const p = host.run(baseReq('nd-cancel-1', 'slow'))
    await waitFor(() => fx.spawned.length === 1, 3000, '子进程建立')
    await waitFor(() => fx.spawned[0].messages.some((m) => m.type === 'started'), 3000, '任务开始')
    const t0 = Date.now()
    expect(host.cancel('nd-cancel-1')).toBe(true)
    const res: any = await p
    const elapsed = Date.now() - t0
    expect(res.ok).toBe(false)
    expect(res.error.name).toBe('AbortError')
    expect(elapsed).toBeLessThan(1000)
    await waitFor(() => fx.readLog().includes('cancel:nd-cancel-1:cancel'), 2000, '受控进程收到 cancel 消息')
    await waitFor(() => fx.spawned[0].child.exitCode !== null || fx.spawned[0].child.signalCode !== null, 3000, '子进程退出')
    expect(host.activeRunIds()).toEqual([])
  })

  it('死循环能杀：cancel 后受控进程阻塞也有限时间终止，宿主可继续跑下一个任务', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并', timeoutMs: 10000, cancelGraceMs: 150 })
    const p = host.run(baseReq('nd-loop-1', 'loop'))
    await waitFor(() => fx.spawned.length === 1, 3000, '子进程建立')
    await waitFor(() => fx.spawned[0].messages.some((m) => m.type === 'started'), 3000, '死循环开始')
    const t0 = Date.now()
    expect(host.cancel('nd-loop-1')).toBe(true)
    const res: any = await p
    expect(res.ok).toBe(false)
    expect(res.error.name).toBe('AbortError')
    expect(Date.now() - t0).toBeLessThan(1500)
    await waitFor(() => fx.spawned[0].child.exitCode !== null || fx.spawned[0].child.signalCode !== null, 3000, '死循环子进程被终止')
    // 宿主仍可用
    const next = await host.run(baseReq('nd-loop-next'))
    expect(next.ok).toBe(true)
    expect(host.activeRunIds()).toEqual([])
  })

  it('超时能中断：超时后向受控进程发带 runId 的 cancel 并终止，返回超时错误', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并', timeoutMs: 150, cancelGraceMs: 800 })
    const t0 = Date.now()
    const res: any = await host.run(baseReq('nd-timeout-1', 'slow'))
    expect(res.ok).toBe(false)
    expect(res.error.message).toContain('超时')
    expect(Date.now() - t0).toBeLessThan(2000)
    await waitFor(() => fx.readLog().includes('cancel:nd-timeout-1:timeout'), 2000, '受控进程收到 cancel(timeout)')
    await waitFor(() => fx.spawned[0].child.exitCode !== null || fx.spawned[0].child.signalCode !== null, 3000, '超时子进程退出')
    expect(host.activeRunIds()).toEqual([])
  })

  it('受控进程崩溃不影响宿主：返回异常退出错误，下一次委托正常', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并', timeoutMs: 5000, cancelGraceMs: 200 })
    const res: any = await host.run(baseReq('nd-crash-1', 'crash'))
    expect(res.ok).toBe(false)
    expect(res.error.message).toContain('受控进程异常退出')
    expect(res.error.message).toContain('7')
    expect(host.activeRunIds()).toEqual([])
    const next = await host.run(baseReq('nd-crash-next'))
    expect(next.ok).toBe(true)
  })

  it('重复 runId 并发执行被拒；dispose 清空所有在途任务并终止子进程', async () => {
    const fx = makeFixture()
    const host = createNodeDelegateHost({ fork: fx.fork, allowedNodeType: '合并', timeoutMs: 10000, cancelGraceMs: 100 })
    const first = host.run(baseReq('nd-dup', 'slow'))
    await waitFor(() => fx.spawned.length === 1, 3000, '子进程建立')
    const dup: any = await host.run(baseReq('nd-dup', 'ok'))
    expect(dup.ok).toBe(false)
    expect(dup.error.message).toContain('正在执行中')
    host.dispose()
    const res: any = await first
    expect(res.ok).toBe(false)
    await waitFor(() => fx.spawned[0].child.exitCode !== null || fx.spawned[0].child.signalCode !== null, 3000, 'dispose 后子进程退出')
    expect(host.activeRunIds()).toEqual([])
  })
})
