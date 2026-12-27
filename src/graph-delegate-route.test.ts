/**
 * A04 同图两跑开关：localStorage['aziya.graphDelegate.enabled'] 同进程切换
 * 浏览器路径 vs 应用内部路径（整图委托）对照：输出/日志/错误/状态一致。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GRAPH_DELEGATE_TOGGLE_KEY,
  resolveCanvasGraphDelegate,
  canDelegateGraphToWorker,
  executeGraphAuto,
} from './graph-delegate-route.ts'
import { decodeGraphDelegateResult, type GraphDelegateResponse } from './graph-delegate.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import { setNodeExecutor } from './node-executors.ts'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usableGraphs = manifest.workflows.filter((w: any) => w.usable === true && w.wip === false && w.graph)
const sample = (id: string) => usableGraphs.find((w: any) => w.id === id)

const normLogs = (logs: string[]) => logs.map((l) => l.replace(/耗时 [\d.]+ms/g, '耗时 <ms>'))

function makeInProcessBridge() {
  const waiters = new Map<string, (res: GraphDelegateResponse) => void>()
  const cancels: string[] = []
  let calls = 0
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
  createGraphDelegateWorker({ port })
  const bridge = {
    run(req: any) {
      calls++
      return new Promise<GraphDelegateResponse>((resolve) => {
        waiters.set(req.runId, resolve)
        handler?.({ type: 'run', runId: req.runId, request: req })
      })
    },
    cancel(runId: string) {
      cancels.push(runId)
      handler?.({ type: 'cancel', runId })
      const w = waiters.get(runId)
      if (w) {
        waiters.delete(runId)
        w({ ok: false, error: { name: 'AbortError', message: '已取消' } })
      }
    },
  }
  return { bridge, get calls() { return calls }, cancels }
}

function makeScope(toggle: string | null, bridge: ReturnType<typeof makeInProcessBridge>['bridge'] | null) {
  let value: string | null = toggle
  const localStorage = { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? value : null) }
  return {
    scope: { localStorage, electron: bridge ? { graphDelegate: bridge } : undefined },
    setToggle(v: string | null) { value = v },
  }
}

const mapToEntries = (m: Map<string, Record<string, unknown>>) => [...m.entries()]

describe('A04 同图两跑开关', () => {
  it('开关解析：未设/空/其余默认开启；0/false/off（忽略大小写与空白）关闭', () => {
    for (const v of [null, undefined, '', '1', 'true', 'on', 'yes']) {
      expect(resolveCanvasGraphDelegate({ localStorage: { getItem: () => (v as any) } }).enabled).toBe(true)
    }
    for (const v of ['0', 'false', 'FALSE', 'off', ' OFF ', 'Off']) {
      expect(resolveCanvasGraphDelegate({ localStorage: { getItem: () => v } }).enabled).toBe(false)
    }
    expect(resolveCanvasGraphDelegate({ localStorage: { getItem: () => '1' }, electron: {} }).bridge).toBeNull()
    const bridge = makeInProcessBridge().bridge
    expect(resolveCanvasGraphDelegate({ localStorage: { getItem: () => '1' }, electron: { graphDelegate: bridge } }).bridge).toBe(bridge)
  })

  it('同进程切 localStorage：浏览器路径 ↔ 委托路径逐样本输出/日志/错误/状态一致', async () => {
    const fx = makeInProcessBridge()
    const { scope, setToggle } = makeScope('0', fx.bridge)
    for (const wf of usableGraphs) {
      const opts = wf.id === 'a00-merge-limit-error'
        ? { inputSeeds: { [String(wf.graph.nodes[0].id)]: { IN: Array.from({ length: 10000 }, (_, i) => i) } } }
        : {}
      setToggle('0')
      const before = fx.calls
      const browser = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, opts, scope)
      expect(fx.calls).toBe(before) // 关闭：不碰桥
      setToggle('1')
      const delegated = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, opts, scope)
      expect(fx.calls).toBe(before + 1) // 开启：同一进程下一轮立即走委托
      expect(mapToEntries(delegated.results)).toEqual(mapToEntries(browser.results))
      expect(normLogs(delegated.logs)).toEqual(normLogs(browser.logs))
      expect(delegated.errors).toEqual(browser.errors)
      expect(delegated.statuses).toEqual(browser.statuses)
      expect(delegated.order).toEqual(browser.order)
      expect(delegated.bypassed).toEqual(browser.bypassed)
    }
  })

  it('同进程反复切换：off→on→off→on，每次立即生效且结果一致', async () => {
    const fx = makeInProcessBridge()
    const { scope, setToggle } = makeScope('off', fx.bridge)
    const wf = sample('a00-arraySrc-merge')
    const r1 = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, {}, scope)
    expect(fx.calls).toBe(0)
    setToggle('on')
    const r2 = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, {}, scope)
    expect(fx.calls).toBe(1)
    setToggle('false')
    const r3 = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, {}, scope)
    expect(fx.calls).toBe(1)
    setToggle('')
    const r4 = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, {}, scope)
    expect(fx.calls).toBe(2)
    for (const r of [r2, r3, r4]) {
      expect(mapToEntries(r.results)).toEqual(mapToEntries(r1.results))
      expect(r.statuses).toEqual(r1.statuses)
    }
  })

  it('无 Electron 桥（纯浏览器）：开关默认开也走浏览器路径，不报错', async () => {
    const { scope } = makeScope('1', null)
    const wf = sample('a00-arraySrc-merge')
    const r = await executeGraphAuto(wf.graph.nodes, wf.graph.edges, {}, scope)
    expect(mapToEntries(r.results)).toEqual([
      ['src', { ARRAY: ['1', '2', '3'], OUTPUT: ['1', '2', '3'], COUNT: 3 }],
      ['merge', { MERGED: ['1', '2', '3'] }],
    ])
    expect(r.statuses).toEqual({ src: '完成', merge: '完成' })
  })

  it('委托路径支持取消：signal abort → bridge.cancel(runId) 被调用，返回 AbortError', async () => {
    const fx = makeInProcessBridge()
    const { scope } = makeScope('1', fx.bridge)
    const graph = {
      nodes: [{ id: 'm', type: '合并', data: { nodeType: '合并', widgetValues: {} }, position: { x: 0, y: 0 } }],
      edges: [],
    }
    const ac = new AbortController()
    const p = executeGraphAuto(graph.nodes, graph.edges, { signal: ac.signal }, scope)
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(fx.cancels.length).toBeGreaterThanOrEqual(1)
    expect(fx.cancels[0]).toMatch(/^gd-/)
  })

  it('含受控进程未注册执行器的节点类型时回落浏览器路径（不丢包节点功能）', async () => {
    expect(canDelegateGraphToWorker([{ type: '合并' }, { type: 'ArraySrc' }]).ok).toBe(true)
    const chk = canDelegateGraphToWorker([{ type: 'example.hello' }])
    expect(chk.ok).toBe(false)
    expect(chk.unsupportedTypes).toEqual(['example.hello'])
    const fx = makeInProcessBridge()
    const { scope } = makeScope('1', fx.bridge)
    const graph = {
      nodes: [{ id: 'h', type: 'example.hello', data: { nodeType: 'example.hello', widgetValues: {} }, position: { x: 0, y: 0 } }],
      edges: [],
    }
    const r = await executeGraphAuto(graph.nodes, graph.edges, {}, scope)
    expect(fx.calls).toBe(0)
    expect(r.order).toEqual(['h'])
  })

  it('外置包动态注入的执行器不算受控进程能力，整图仍回落浏览器路径', () => {
    const type = 'wb.cook-delegate-guard'
    setNodeExecutor(type, () => ({ OUT: 'browser' }))
    try {
      const chk = canDelegateGraphToWorker([{ type }])
      expect(chk.ok).toBe(false)
      expect(chk.unsupportedTypes).toEqual([type])
    } finally {
      setNodeExecutor(type, undefined)
    }
    expect(canDelegateGraphToWorker([{ type }]).ok).toBe(false)
  })
})
