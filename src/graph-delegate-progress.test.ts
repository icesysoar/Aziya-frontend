/**
 * B05 进度反馈 · 整图委托链路：progressCases 来自 docs/aziya-baseline-manifest.json（usable=true && wip=false）。
 * 契约：长任务运行中 nodeProgress 有 value/max/source/node 且按真实时长推进；停止后归零（value=0、max=0、无残留时钟）。
 * 链路：executeGraphAuto → 宿主 → createGraphDelegateWorker（真 worker 核心，runGraph 注入慢任务）→ 进度帧活体回传
 *      → 画布回调（与 composable-use-workflow-runner 同口径）→ core-node-status 读数。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { createGraphDelegateHost, type GraphDelegateHost, type GraphDelegateChild } from './graph-delegate-host.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import type { GraphDelegateProgressFrame, GraphDelegateRunResult } from './graph-delegate.ts'
import {
  activeProgressClockCount, clearNodeProgress, clearRunFinishStatuses, progressReading,
  resetNodeStatuses, setNodeProgress, setNodeStatus,
} from './core-execution-status.ts'

const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const progressCases = ((MANIFEST.progressCases || []) as any[]).filter((c) => c.usable === true && c.wip === false)
function progressCase(id: string): any {
  const c = progressCases.find((x) => x.id === id)
  if (!c) throw new Error('manifest 缺少可用进度样本: ' + id)
  return c
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
async function waitFor(pred: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return
    await sleep(10)
  }
  throw new Error('等待超时：' + label)
}

const OK_RESULT = (id: string): GraphDelegateRunResult => ({
  results: [[id, { OUT: [] }]],
  logs: [],
  errors: [],
  order: [id],
  bypassed: [],
  fragments: [],
  statuses: { [id]: '完成' },
})

const hosts: GraphDelegateHost[] = []
afterEach(() => {
  for (const h of hosts.splice(0)) { try { h.dispose() } catch { /* ignore */ } }
  resetNodeStatuses()
})

/**
 * 真 worker 核心 + 真宿主，进程内端口互连（fork 返回的 child 直接接到 createGraphDelegateWorker，
 * ready 由微任务补发，等价 graph-delegate-worker 入口脚本的握手）。
 * 进度帧走宿主 onProgress → 桥 onProgress 订阅，与主进程 webContents.send / preload 订阅同形。
 */
function makeWorkerBridge(runGraph: (nodes: any[], edges: any[], opts: any) => Promise<GraphDelegateRunResult>) {
  type Msg = { runId: string; frame: GraphDelegateProgressFrame }
  const subs = new Set<(msg: Msg) => void>()
  const emitted: Msg[] = []
  const fork = (): GraphDelegateChild => {
    let hostSink: ((m: unknown) => void) | null = null
    let workerSink: ((m: unknown) => void) | null = null
    let dead = false
    createGraphDelegateWorker({
      runGraph: runGraph as any,
      port: {
        onMessage: (cb) => { workerSink = cb },
        postMessage: (m) => { if (!dead) hostSink?.(m) },
      },
    })
    queueMicrotask(() => { if (!dead) hostSink?.({ type: 'ready' }) })
    return {
      postMessage: (msg) => { if (!dead) workerSink?.(msg) },
      kill: () => { dead = true },
      onMessage: (cb) => { hostSink = (m) => cb(m) },
      onExit: () => { /* 进程内模拟：不需要退出回调 */ },
    }
  }
  const host = createGraphDelegateHost({
    fork,
    timeoutMs: 5000,
    cancelGraceMs: 200,
    onProgress: (runId, frame) => {
      const msg = { runId, frame }
      emitted.push(msg)
      for (const s of [...subs]) s(msg)
    },
  })
  hosts.push(host)
  const bridge = {
    run: (req: any) => host.run(req),
    cancel: (id: string) => host.cancel(id),
    onProgress: (cb: (msg: Msg) => void) => { subs.add(cb); return () => { subs.delete(cb) } },
  }
  return { host, bridge, emitted }
}

function scopeFor(bridge: any) {
  return {
    localStorage: { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? '1' : null) },
    electron: { graphDelegate: bridge },
  }
}

/** 画布运行入口的回调口径（与 composable-use-workflow-runner 一致） */
function canvasCallbacks(seen: { doneValue?: number } = {}) {
  const progressFrames: Array<[string, any]> = []
  return {
    progressFrames,
    seen,
    callbacks: {
      onNodeStart: (id: string) => setNodeStatus(id, 'running'),
      onNodeProgress: (id: string, p: any) => {
        progressFrames.push([id, p])
        if (!p) { clearNodeProgress(id); return }
        setNodeProgress(id, p)
      },
      onNodeDone: (id: string, _t: string, _out: any, err: any) => {
        setNodeStatus(id, err ? 'error' : 'done')
        seen.doneValue = progressReading(id).value
      },
    },
  }
}

describe('B05 进度反馈 · 整图委托链路（progressCases 来自 A01 清单）', () => {
  beforeEach(() => resetNodeStatuses())

  it(`${progressCase('progress-loop-clock').id}：运行中 nodeProgress 有 value/max/source/node 且按真实时长推进，完成补满 100`, async () => {
    const c = progressCase('progress-loop-clock')
    const expectSpec = c.expect
    const loopId = String(c.graph.nodes[0].id)
    const fx = makeWorkerBridge(async (_nodes, _edges, opts) => {
      opts.onProgressFrame?.({ type: 'node-start', nodeId: loopId, nodeType: '循环' })
      await sleep(700)
      return OK_RESULT(loopId)
    })
    const cc = canvasCallbacks()
    const p = executeGraphAuto(c.graph.nodes, c.graph.edges, cc.callbacks, scopeFor(fx.bridge))

    // 结果返回前（长任务仍在跑）就要有读数
    await waitFor(() => progressReading(loopId).value > 0, 500, '运行中时钟读数 > 0')
    const first = progressReading(loopId)
    for (const field of expectSpec.fields as string[]) expect(first).toHaveProperty(field)
    expect(first.max).toBe(expectSpec.max)
    expect(first.source).toBe('clock')
    expect(first.node).toBe(loopId)
    expect(first.value).toBeLessThan(expectSpec.max)

    await sleep(200)
    const second = progressReading(loopId)
    if (expectSpec.monotonic) expect(second.value).toBeGreaterThan(first.value)

    const r = await p
    expect(r.path).toBe('delegate')
    expect(cc.seen.doneValue).toBe(expectSpec.doneValue)
    expect(fx.emitted.some((m) => m.frame.type === 'node-start' && m.frame.nodeId === loopId)).toBe(true)
  })

  it(`${progressCase('progress-cancel-reset').id}：停止后归零（value=0、max=0，无残留时钟）`, async () => {
    const c = progressCase('progress-cancel-reset')
    const expectSpec = c.expect
    const loopId = String(c.graph.nodes[0].id)
    const cancelAfterMs = Number(c.opts?.cancelAfterMs) || 50
    const fx = makeWorkerBridge(async (_nodes, _edges, opts) => {
      opts.onProgressFrame?.({ type: 'node-start', nodeId: loopId, nodeType: '循环' })
      await new Promise<void>((_resolve, reject) => {
        const abort = () => { const e: any = new Error('aborted'); e.name = 'AbortError'; reject(e) }
        if (opts.signal?.aborted) abort()
        else opts.signal?.addEventListener('abort', abort, { once: true })
      })
      return OK_RESULT(loopId)
    })
    const ac = new AbortController()
    const cc = canvasCallbacks()
    const p = executeGraphAuto(c.graph.nodes, c.graph.edges, { ...cc.callbacks, signal: ac.signal }, scopeFor(fx.bridge))
    await waitFor(() => progressReading(loopId).value > 0, 1500, '停止前运行中读数')
    await sleep(cancelAfterMs)
    expect(progressReading(loopId).value).toBeGreaterThan(0)
    expect(activeProgressClockCount()).toBeGreaterThan(0)

    const t0 = Date.now()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - t0).toBeLessThan(2000)
    // 画布运行收尾（composable finally 同口径）
    clearRunFinishStatuses()

    const after = progressReading(loopId)
    expect(after.value).toBe(expectSpec.afterStopValue)
    expect(after.max).toBe(expectSpec.afterStopMax)
    expect(activeProgressClockCount()).toBe(expectSpec.residualClocks)
  })

  it('显式进度帧透传：执行器 reportProgress 的 value/max/node 原样到画布（source=explicit，压过时钟）', async () => {
    const fx = makeWorkerBridge(async (_nodes, _edges, opts) => {
      opts.onProgressFrame?.({ type: 'node-start', nodeId: 'loop', nodeType: '循环' })
      await sleep(40)
      opts.onProgressFrame?.({ type: 'node-progress', nodeId: 'loop', progress: { value: 30, max: 60, node: 'step-a' } })
      await sleep(60)
      return OK_RESULT('loop')
    })
    const cc = canvasCallbacks()
    const nodes = [{ id: 'loop', type: '循环', data: { nodeType: '循环', widgetValues: { count: 50 } } }]
    const p = executeGraphAuto(nodes, [], cc.callbacks, scopeFor(fx.bridge))
    await waitFor(() => cc.progressFrames.some(([, q]) => q && q.value === 30), 1500, '显式进度帧到达')
    const rd = progressReading('loop')
    expect(rd).toEqual({ value: 30, max: 60, source: 'explicit', node: 'step-a' })
    await p
  })
})
