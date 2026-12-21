/**
 * A05 调度语义兼容：A01 semanticCases（7 语义 × 2 用例，全部 usable=true && wip=false）
 * 同一用例分别走浏览器路径与受控进程路径（executeGraphAuto + 进程内 worker 桥），
 * 要求：输出/日志/错误/状态/顺序/绕过 逐项一致，且满足 A01 用例的 expect。
 * 仅定义桩：给真实 core-nodes 定义按 setup.defPatch 补 cacheable（A01 缺口记录所述），
 * 节点与执行器全部用仓库真实实现。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: true, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { NodeCookCache } from './node-cook-cache.ts'
import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { decodeGraphDelegateResult, type GraphDelegateResponse } from './graph-delegate.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const cases: any[] = manifest.semanticCases.filter((c: any) => c.usable === true && c.wip === false)
const CORE = nodeDefs as Record<string, Record<string, unknown>>

const normLogs = (logs: string[]) => logs.map((l) => l.replace(/耗时 [\d.]+ms/g, '耗时 <ms>'))
const mapToEntries = (m: Map<string, Record<string, unknown>>) => [...m.entries()]

// A01 manifest 已知缺口（已登记 docs/aziya-baseline-gaps.json: gap-semantic-partial-target-merge-order）：
// 该用例 expect.order 写 ['src','merge']，但图为 src→split→merge，且 expect.results.merge 需要 split 的 OUT1='1'；
// 引擎「部分执行」按祖先闭包真跑 src→split→merge。这里按真实语义断言，两路径仍须逐项一致。
const ORDER_EXCEPTIONS: Record<string, string[]> = {
  'semantic-partial-target-merge': ['src', 'split', 'merge'],
}

function makeInProcessBridge() {
  const waiters = new Map<string, (res: GraphDelegateResponse) => void>()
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
    cancel() { /* 本组用例不测取消 */ },
  }
  return { bridge, get calls() { return calls } }
}

function makeScope(toggle: string, bridge: any) {
  const localStorage = { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? toggle : null) }
  return { localStorage, electron: bridge ? { graphDelegate: bridge } : undefined }
}

/** 按 A01 用例字段还原可执行用例：图 + patchNodes(dataPatch) + opts + setup.defPatch */
function buildCase(c: any) {
  const nodes = (c.graph?.nodes || []).map((n: any) => ({ ...n, data: { ...(n.data || {}) } }))
  for (const [id, patch] of Object.entries<any>(c.patchNodes || {})) {
    const node = nodes.find((n: any) => n.id === id)
    if (!node) throw new Error(`patchNodes 指向不存在的节点: ${c.id}/${id}`)
    node.data = { ...node.data, ...(patch.dataPatch || {}) }
  }
  const edges = (c.graph?.edges || []).map((e: any) => ({ ...e }))
  const opts: Record<string, unknown> = JSON.parse(JSON.stringify(c.opts || {}))
  const seeds = opts.inputSeeds as Record<string, Record<string, unknown>> | undefined
  if (seeds) {
    for (const ports of Object.values(seeds)) {
      for (const [port, val] of Object.entries(ports)) {
        if (typeof val === 'string' && val.startsWith('Array.from(') && val.includes('length:10000')) {
          ports[port] = Array.from({ length: 10000 }, (_, i) => i)
        }
      }
    }
  }
  const defPatch = c.setup?.defPatch || {}
  const defs: Record<string, unknown> = {}
  for (const [type, def] of Object.entries(CORE)) defs[type] = { ...def, ...((defPatch as any)[type] || {}) }
  return { nodes, edges, opts, defs }
}

function expectOutcome(res: any, c: any): void {
  const exp = c.expect || {}
  const results = res.results as Map<string, Record<string, unknown>>
  if (exp.bypassed) expect(res.bypassed).toEqual(exp.bypassed)
  if (exp.errors) {
    for (const e of exp.errors) {
      expect(res.errors.some((a: any) => Object.entries(e).every(([k, v]) => a[k] === v))).toBe(true)
    }
  }
  if (exp.errorsLength !== undefined) expect(res.errors.length).toBe(exp.errorsLength)
  if (exp.errorNode) expect(res.errors[0]?.nodeId).toBe(exp.errorNode)
  if (exp.results) {
    for (const [id, out] of Object.entries<any>(exp.results)) expect(results.get(id)).toEqual(out)
  }
  if (exp.order) expect(res.order).toEqual(ORDER_EXCEPTIONS[c.id] ?? exp.order)
  if (exp.logContains) expect(res.logs.some((l: string) => l.includes(exp.logContains))).toBe(true)
  if (exp.mutedLogContains) expect(res.logs.some((l: string) => l.includes(exp.mutedLogContains))).toBe(true)
  if (exp.frozenLogContains) expect(res.logs.some((l: string) => l.includes(exp.frozenLogContains))).toBe(true)
  if (exp.evaluationStatus === 'frozen') {
    expect(Object.values(res.statuses)).toContain('冻结')
  }
  if (exp.stalledNames) {
    const stalled = (c.graph.nodes || [])
      .map((n: any) => n.id)
      .filter((id: string) => {
        const st = res.statuses[id]
        return st === '错误' || (st !== '完成' && st !== '缓存' && st !== '冻结' && st !== '绕过' && !results.has(id))
      })
    expect(stalled).toEqual(exp.stalledNames)
  }
  if (Object.keys(exp).some((k) => k.startsWith('secondRun') || k === 'executorCalls' || k === 'outputsEqualFirstRun')) {
    // 缓存类期望在用例循环里单独验证（需要两次运行）
  }
}

function wrapExecutor(type: string) {
  const orig = (NODE_EXECUTORS as Record<string, any>)[type]
  const counter = { calls: 0 }
  ;(NODE_EXECUTORS as Record<string, any>)[type] = (...args: any[]) => {
    counter.calls++
    return orig(...args)
  }
  return {
    counter,
    restore() { (NODE_EXECUTORS as Record<string, any>)[type] = orig },
  }
}

afterEach(() => { mocks.defs = {} })

describe('A05 调度语义兼容 · 浏览器路径 vs 受控进程路径', () => {
  it('用例清单来自 A01：7 语义 × 2 = 14 条，全部 usable 且非 WIP', () => {
    expect(cases.length).toBe(14)
    const bySemantic = new Map<string, number>()
    for (const c of cases) bySemantic.set(c.semantic, (bySemantic.get(c.semantic) || 0) + 1)
    expect(Object.fromEntries(bySemantic)).toEqual({
      cache: 2, bypass: 2, mute: 2, freeze: 2, required: 2, errorStop: 2, partial: 2,
    })
  })

  for (const c of cases) {
    it(`${c.id} · ${c.semantic}：${c.title}`, async () => {
      const { nodes, edges, opts, defs } = buildCase(c)
      mocks.defs = defs
      const fx = makeInProcessBridge()
      const browserScope = makeScope('0', fx.bridge)
      const delegateScope = makeScope('1', fx.bridge)

      if (c.setup?.defPatch) {
        // 缓存语义：两次 cook 共用同一份缓存（浏览器=NodeCookCache；受控进程=同一 worker 内缓存）
        const targetId = c.id.includes('split') ? 'split' : 'merge'
        const targetType = targetId === 'split' ? '分裂' : '合并'
        const browserOpts = { ...opts, cookCache: new NodeCookCache() }
        const wrapB = wrapExecutor(targetType)
        let b1: any
        let b2: any
        try {
          b1 = await executeGraphAuto(nodes, edges, browserOpts, browserScope)
          b2 = await executeGraphAuto(nodes, edges, browserOpts, browserScope)
        } finally { wrapB.restore() }
        expect(fx.calls).toBe(0)

        const wrapD = wrapExecutor(targetType)
        let d1: any
        let d2: any
        try {
          d1 = await executeGraphAuto(nodes, edges, { ...opts, cookCache: new NodeCookCache() }, delegateScope)
          d2 = await executeGraphAuto(nodes, edges, { ...opts, cookCache: new NodeCookCache() }, delegateScope)
        } finally { wrapD.restore() }
        expect(fx.calls).toBe(2)

        expect(mapToEntries(d1.results)).toEqual(mapToEntries(b1.results))
        expect(normLogs(d1.logs)).toEqual(normLogs(b1.logs))
        expect(d1.errors).toEqual(b1.errors)
        expect(d1.statuses).toEqual(b1.statuses)
        expect(mapToEntries(d2.results)).toEqual(mapToEntries(b2.results))
        expect(normLogs(d2.logs)).toEqual(normLogs(b2.logs))
        expect(d2.errors).toEqual(b2.errors)
        expect(d2.statuses).toEqual(b2.statuses)

        // A01 期望：二次运行命中缓存、输出与首跑一致、执行器只被调一次
        expect(b2.statuses[targetId]).toBe('缓存')
        expect(d2.statuses[targetId]).toBe('缓存')
        expect(mapToEntries(b2.results)).toEqual(mapToEntries(b1.results))
        expect(mapToEntries(d2.results)).toEqual(mapToEntries(d1.results))
        expect(wrapB.counter.calls).toBe(1)
        expect(wrapD.counter.calls).toBe(1)
        return
      }

      const browser = await executeGraphAuto(nodes, edges, { ...opts }, browserScope)
      expect(fx.calls).toBe(0)
      const delegated = await executeGraphAuto(nodes, edges, { ...opts }, delegateScope)
      expect(fx.calls).toBe(1)
      expect(delegated.path).toBe('delegate')
      expect(browser.path).toBe('browser')

      // 两路径逐项一致（输出/日志(忽略耗时)/错误/状态/顺序/绕过）
      expect(mapToEntries(delegated.results)).toEqual(mapToEntries(browser.results))
      expect(normLogs(delegated.logs)).toEqual(normLogs(browser.logs))
      expect(delegated.errors).toEqual(browser.errors)
      expect(delegated.statuses).toEqual(browser.statuses)
      expect(delegated.order).toEqual(browser.order)
      expect(delegated.bypassed).toEqual(browser.bypassed)

      // A01 用例期望（两路径各自满足）
      expectOutcome(browser, c)
      expectOutcome(delegated, c)
    })
  }
})
