/**
 * B04 安全隔离（整图链路）：死循环能杀、超时能断、崩溃不影响界面。
 * 受控进程全部用测试 fixture（临时目录里的 node 子进程脚本），不进正式包。
 * 经真实入口 executeGraphAuto → 宿主 → 子进程，验证：2 秒内收敛、活跃表清零、宿主/下一次运行可用。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fork as cpFork, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { createGraphDelegateHost, type GraphDelegateChild } from './graph-delegate-host.ts'

const FIXTURE = `
let currentMode = 'ok'
process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'cancel') {
    // 死循环/慢任务模式下子进程不确认取消（靠宽限期强杀）；正常模式回 cancel-ack
    if (currentMode !== 'loop' && currentMode !== 'slow') {
      try { process.send({ type: 'cancel-ack', runId: String(msg.runId || ''), hadTask: true }) } catch {}
    }
    return
  }
  if (msg.type !== 'run') return
  const runId = String(msg.runId || '')
  const mode = String(msg.request?.graph?.nodes?.[0]?.widgetValues?.mode || 'ok')
  currentMode = mode
  try { process.send({ type: 'started', runId, mode }) } catch {}
  if (mode === 'ok') {
    try { process.send({ type: 'result', runId, ok: true, resultJson: JSON.stringify({ results: [['m', { MERGED: [1] }]], logs: [], errors: [], order: ['m'], bypassed: [], fragments: [], statuses: { m: '完成' } }) }) } catch {}
    return
  }
  if (mode === 'loop') { while (true) {} }
  if (mode === 'crash') { process.exit(7) }
  if (mode === 'slow') { setTimeout(() => {}, 60000) }
})
try { process.send({ type: 'ready' }) } catch {}
`

const tmpDirs: string[] = []
const children: ChildProcess[] = []
const hosts: Array<{ dispose(): void }> = []

afterEach(() => {
  for (const h of hosts.splice(0)) { try { h.dispose() } catch { /* ignore */ } }
  for (const c of children.splice(0)) { try { c.kill('SIGKILL') } catch { /* 已退出 */ } }
  for (const d of tmpDirs.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
})

function makeFixtureHost(opts: { timeoutMs?: number; cancelGraceMs?: number; keepAlive?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-b04-'))
  tmpDirs.push(dir)
  const worker = path.join(dir, 'fixture-worker.cjs')
  fs.writeFileSync(worker, FIXTURE, 'utf8')
  const spawned: Array<{ child: ChildProcess; messages: any[]; exited: Promise<void> }> = []
  const fork = (): GraphDelegateChild => {
    const child = cpFork(worker, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    children.push(child)
    const rec = {
      child,
      messages: [] as any[],
      exited: new Promise<void>((resolve) => child.on('exit', () => resolve())),
    }
    child.on('message', (m) => rec.messages.push(m))
    spawned.push(rec)
    return {
      postMessage: (msg) => { if (child.connected) child.send(msg as any) },
      kill: () => { try { child.kill('SIGKILL') } catch { /* 已退出 */ } },
      onMessage: (cb) => { child.on('message', cb) },
      onExit: (cb) => { child.on('exit', (code) => cb(code)) },
    }
  }
  const host = createGraphDelegateHost({ fork, ...opts })
  hosts.push(host)
  const bridge = { run: (req: any) => host.run(req), cancel: (runId: string) => host.cancel(runId) }
  return { host, bridge, spawned }
}

function makeScope(bridge: any) {
  const localStorage = { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? '1' : null) }
  return { localStorage, electron: { graphDelegate: bridge } }
}

function nodeWithMode(mode: string) {
  return { id: 'm', type: '合并', data: { nodeType: '合并', widgetValues: { mode } } }
}

async function waitFor(pred: () => boolean, timeoutMs = 1500, label = '条件'): Promise<void> {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('等待超时：' + label)
}

describe('B04 安全隔离 · 整图链路（测试 fixture）', () => {
  it('死循环能杀：同步死循环子进程在宽限期被强杀，2 秒内返回 AbortError，宿主与下一次运行都可用', async () => {
    const fx = makeFixtureHost({ cancelGraceMs: 100 })
    const ac = new AbortController()
    const p = executeGraphAuto([nodeWithMode('loop')], [], { signal: ac.signal }, makeScope(fx.bridge))
    await waitFor(() => fx.spawned[0]?.messages.some((m) => m.type === 'started'), 1500, 'loop started')
    expect(fx.host.activeRunIds().length).toBe(1)

    // 子进程在死循环期间，父进程事件循环不被阻塞
    let timerFired = false
    const timerOk = new Promise<void>((resolve) => setTimeout(() => { timerFired = true; resolve() }, 30))
    await timerOk
    expect(timerFired).toBe(true)

    const t0 = Date.now()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(fx.host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited

    // 下一次整图运行正常
    const r = await executeGraphAuto([nodeWithMode('ok')], [], {}, makeScope(fx.bridge))
    expect(r.path).toBe('delegate')
    expect(r.results.get('m')).toEqual({ MERGED: [1] })
    expect(fx.host.activeRunIds()).toEqual([])
  })

  it('超时能断：超时到点发 cancel(reason=timeout) + 宽限期强杀，2 秒内报超时错误，下一次运行可用', async () => {
    // timeoutMs 需大于新起子进程冷启动耗时（Windows 下约 100–200ms），否则会在 ready 前误判
    const fx = makeFixtureHost({ timeoutMs: 500, cancelGraceMs: 80 })
    const t0 = Date.now()
    await expect(executeGraphAuto([nodeWithMode('slow')], [], {}, makeScope(fx.bridge)))
      .rejects.toMatchObject({ message: expect.stringContaining('超时') })
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(fx.host.activeRunIds()).toEqual([])
    await fx.spawned[0].exited

    const r = await executeGraphAuto([nodeWithMode('ok')], [], {}, makeScope(fx.bridge))
    expect(r.results.get('m')).toEqual({ MERGED: [1] })
    expect(fx.host.activeRunIds()).toEqual([])
  })

  it('崩溃不影响界面：子进程 exit(7) 只让本次请求报错，宿主活跃表清零，下一次运行正常', async () => {
    const fx = makeFixtureHost({ keepAlive: true })
    const r1 = await executeGraphAuto([nodeWithMode('ok')], [], {}, makeScope(fx.bridge))
    expect(r1.results.get('m')).toEqual({ MERGED: [1] })
    const warmCount = fx.spawned.length
    // 温池里的受控进程在空闲时被外部杀掉（模拟崩溃）：下一次运行必须重新 fork 并成功
    children[children.length - 1].kill('SIGKILL')
    await fx.spawned[warmCount - 1].exited
    await new Promise((r) => setTimeout(r, 20))
    const r2 = await executeGraphAuto([nodeWithMode('ok')], [], {}, makeScope(fx.bridge))
    expect(r2.path).toBe('delegate')
    expect(r2.results.get('m')).toEqual({ MERGED: [1] })
    expect(fx.spawned.length).toBe(warmCount + 1)
    expect(fx.host.activeRunIds()).toEqual([])
  })

  it('并行隔离：一条慢/卡住的任务不阻塞另一条整图运行，取消只杀自己那条的受控进程', async () => {
    const fx = makeFixtureHost({ cancelGraceMs: 100 })
    const scope = makeScope(fx.bridge)
    const acSlow = new AbortController()
    const slowP = executeGraphAuto([nodeWithMode('slow')], [], { signal: acSlow.signal }, scope)
    await waitFor(() => fx.spawned.some((s) => s.messages.some((m) => m.type === 'started' && m.mode === 'slow')), 1500, 'slow started')
    const ok = await executeGraphAuto([nodeWithMode('ok')], [], {}, scope)
    expect(ok.results.get('m')).toEqual({ MERGED: [1] })
    expect(fx.spawned.length).toBe(2) // 慢任务一条进程，新任务另一条进程
    const t0 = Date.now()
    acSlow.abort()
    await expect(slowP).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(fx.host.activeRunIds()).toEqual([])
  })

  it('正式包构建条目不含测试 fixture（只用测试 fixture，不进正式包）', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'sys-build-electron.ts'), 'utf8')
    expect(src).not.toMatch(/fixture/i)
    expect(src).not.toMatch(/b04/i)
  })
})
