/**
 * B03 取消链路整图化：停止后 2 秒内退出运行态、无残留 runId。
 * 判据（固定）：AbortError 返回 + bridge.cancel 带同一 runId + worker/host 活跃表清空 + 2 秒内完成。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fork as cpFork, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { decodeGraphDelegateResult, type GraphDelegateResponse } from './graph-delegate.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import { createGraphDelegateHost, type GraphDelegateChild } from './graph-delegate-host.ts'
import { NODE_EXECUTORS } from './node-executors.ts'

const tmpDirs: string[] = []
const children: ChildProcess[] = []

afterEach(() => {
  for (const c of children.splice(0)) { try { c.kill('SIGKILL') } catch { /* 已退出 */ } }
  for (const d of tmpDirs.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
})

function makeScope(bridge: any) {
  const localStorage = { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? '1' : null) }
  return { localStorage, electron: { graphDelegate: bridge } }
}

function makeInProcessBridge() {
  const waiters = new Map<string, (res: GraphDelegateResponse) => void>()
  const cancels: string[] = []
  let handler: ((m: unknown) => void) | null = null
  const port = {
    onMessage(cb: (m: unknown) => void) { handler = cb },
    postMessage(m: any) {
      if (!m || m.type !== 'result' || !m.runId) return
      const w = waiters.get(m.runId)
      waiters.delete(m.runId)
      if (!w) return
      if (m.ok) w({ ok: true, result: decodeGraphDelegateResult(m.resultJson) })
      else w({ ok: false, error: m.error, result: m.resultJson ? decodeGraphDelegateResult(m.resultJson) : undefined })
    },
  }
  const worker = createGraphDelegateWorker({ port })
  const bridge = {
    run(req: any) {
      return new Promise<GraphDelegateResponse>((resolve) => {
        waiters.set(req.runId, resolve)
        handler?.({ type: 'run', runId: req.runId, request: req })
      })
    },
    cancel(runId: string) {
      cancels.push(runId)
      handler?.({ type: 'cancel', runId })
    },
  }
  return { bridge, worker, cancels, waiters }
}

async function waitFor(pred: () => boolean, timeoutMs = 1500, label = '条件'): Promise<void> {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('等待超时：' + label)
}

const mergeNode = { id: 'm', type: '合并', data: { nodeType: '合并', widgetValues: {} } }

describe('B03 取消链路整图化', () => {
  it('受控进程整图运行中取消：2 秒内返回 AbortError，worker 活跃 runId 清零，可继续下一次运行', async () => {
    const orig = (NODE_EXECUTORS as Record<string, any>)['合并']
    let started = false
    ;(NODE_EXECUTORS as Record<string, any>)['合并'] = async () => {
      started = true
      await new Promise((r) => setTimeout(r, 5000))
      return { MERGED: [] }
    }
    const fx = makeInProcessBridge()
    const scope = makeScope(fx.bridge)
    const ac = new AbortController()
    let elapsed = -1
    try {
      const p = executeGraphAuto([mergeNode], [], { signal: ac.signal, page: 'wf:cancel' }, scope)
      await waitFor(() => started, 1000, '节点开始执行')
      expect(fx.worker.activeCount()).toBe(1)
      const t0 = Date.now()
      ac.abort()
      await expect(p).rejects.toMatchObject({ name: 'AbortError' })
      elapsed = Date.now() - t0
    } finally {
      ;(NODE_EXECUTORS as Record<string, any>)['合并'] = orig
    }
    expect(elapsed).toBeGreaterThanOrEqual(0)
    expect(elapsed).toBeLessThan(2000)
    expect(fx.cancels.length).toBe(1)
    expect(fx.cancels[0]).toMatch(/^gd-/)
    expect(fx.worker.activeCount()).toBe(0)
    expect(fx.waiters.size).toBe(0)

    // 取消后同一桥可继续下一次整图运行
    const r2 = await executeGraphAuto([mergeNode], [], {}, scope)
    expect(r2.path).toBe('delegate')
    expect(r2.results.has('m')).toBe(true)
    expect(fx.worker.activeCount()).toBe(0)
  })

  it('路由 → 宿主 → 真实子进程取消：cancel 消息带同一 runId，宿主活跃表清零且子进程被回收，2 秒内完成', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-b03-'))
    tmpDirs.push(dir)
    const logFile = path.join(dir, 'cancel.log')
    const workerFile = path.join(dir, 'worker.cjs')
    fs.writeFileSync(workerFile, `
const fs = require('fs')
const logFile = process.env.B03_LOG || ''
const log = (l) => { try { if (logFile) fs.appendFileSync(logFile, l + '\\n') } catch {} }
process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'cancel') {
    log('cancel:' + String(msg.runId || '') + ':' + String(msg.reason || ''))
    try { process.send({ type: 'cancel-ack', runId: String(msg.runId || ''), hadTask: true }) } catch {}
    return
  }
  if (msg.type !== 'run') return
  const runId = String(msg.runId || '')
  try { process.send({ type: 'started', runId }) } catch {}
  setTimeout(() => {
    try { process.send({ type: 'result', runId, ok: false, error: { name: 'AbortError', message: 'cancelled-late' } }) } catch {}
  }, 10000)
})
try { process.send({ type: 'ready' }) } catch {}
`, 'utf8')

    const spawned: Array<{ child: ChildProcess; exited: Promise<unknown>; messages: any[] }> = []
    const fork = (): GraphDelegateChild => {
      const child = cpFork(workerFile, [], {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: { ...process.env, B03_LOG: logFile },
      })
      children.push(child)
      const rec = { child, messages: [] as any[], exited: new Promise((resolve) => child.on('exit', () => resolve(null))) }
      child.on('message', (m) => rec.messages.push(m))
      spawned.push(rec)
      return {
        postMessage: (msg) => { if (child.connected) child.send(msg as any) },
        kill: () => { try { child.kill('SIGKILL') } catch { /* 已退出 */ } },
        onMessage: (cb) => { child.on('message', cb) },
        onExit: (cb) => { child.on('exit', (code) => cb(code)) },
      }
    }
    const host = createGraphDelegateHost({ fork, cancelGraceMs: 200 })
    const bridge = { run: (req: any) => host.run(req), cancel: (runId: string) => host.cancel(runId) }
    const scope = makeScope(bridge)
    const ac = new AbortController()
    const slowNode = { id: 'm', type: '合并', data: { nodeType: '合并', widgetValues: { mode: 'slow' } } }
    const p = executeGraphAuto([slowNode], [], { signal: ac.signal }, scope)
    await waitFor(() => spawned[0]?.messages.some((m) => m.type === 'started'), 1500, '子进程 started')
    expect(host.activeRunIds().length).toBe(1)
    const t0 = Date.now()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    const elapsed = Date.now() - t0
    expect(elapsed).toBeLessThan(2000)
    expect(host.activeRunIds()).toEqual([])
    await spawned[0].exited
    const logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
    expect(logText).toMatch(/cancel:gd-[^:]+:cancel/)
    host.dispose()
  })

  it('已预先 abort 的 signal：不进受控进程执行，立即 AbortError（2 秒内），无残留 runId', async () => {
    const orig = (NODE_EXECUTORS as Record<string, any>)['合并']
    let calls = 0
    ;(NODE_EXECUTORS as Record<string, any>)['合并'] = (...args: any[]) => { calls++; return orig(...args) }
    const fx = makeInProcessBridge()
    const scope = makeScope(fx.bridge)
    const ac = new AbortController()
    ac.abort()
    let elapsed = -1
    try {
      const t0 = Date.now()
      await expect(executeGraphAuto([mergeNode], [], { signal: ac.signal }, scope)).rejects.toMatchObject({ name: 'AbortError' })
      elapsed = Date.now() - t0
    } finally {
      ;(NODE_EXECUTORS as Record<string, any>)['合并'] = orig
    }
    expect(elapsed).toBeLessThan(2000)
    expect(calls).toBe(0) // 已停止的请求不许再开跑
    expect(fx.cancels.length).toBe(0) // 没发出去的 runId 不发取消
    expect(fx.worker.activeCount()).toBe(0)
    expect(fx.waiters.size).toBe(0)
  })

  it('取消前已完成：迟到 abort 不产生残留 runId，也不误报取消', async () => {
    const fx = makeInProcessBridge()
    const scope = makeScope(fx.bridge)
    const ac = new AbortController()
    const r = await executeGraphAuto([mergeNode], [], { signal: ac.signal }, scope)
    expect(r.path).toBe('delegate')
    ac.abort()
    await new Promise((res) => setTimeout(res, 30))
    expect(fx.waiters.size).toBe(0)
    expect(fx.worker.activeCount()).toBe(0)
  })
})
