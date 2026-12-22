/**
 * B02 日志和错误回传：浏览器路径 vs 受控进程路径
 * - 日志比文本：logs 文本（忽略耗时）+ 结构化节点日志（onNodeLog 条目逐字段）一致
 * - 错误比 kind+message：errors 归一到 {kind,message,port,reason,nodeId,nodeType} 一致
 * - 回传落点：onNodeDone(err) 为 Error 形态（message 是真错因，不出现 [object Object]），
 *   noteNodeOutcome/addExecutionLog 后节点状态、错因文本、日志面板消息两路径一致
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { decodeGraphDelegateResult, type GraphDelegateResponse } from './graph-delegate.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import {
  noteNodeOutcome,
  nodeStatus,
  nodeErrorText,
  nodeRuntime,
  nodeProgress,
  resetNodeStatuses,
  executionLogs,
  clearExecutionLogs,
  addExecutionLog,
} from './core-execution-status.ts'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const errorCases = manifest.errorCases.filter((c: any) => c.usable === true && c.wip === false && c.graph)
const usableWorkflows = manifest.workflows.filter((w: any) => w.usable === true && w.wip === false && w.graph)

const normLogs = (logs: string[]) => logs.map((l) => String(l).replace(/耗时 [\d.]+ms/g, '耗时 <ms>'))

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
  return {
    bridge: {
      run(req: any) {
        calls++
        return new Promise<GraphDelegateResponse>((resolve) => {
          waiters.set(req.runId, resolve)
          handler?.({ type: 'run', runId: req.runId, request: req })
        })
      },
      cancel() { /* 本组不测取消 */ },
    },
    get calls() { return calls },
  }
}

function makeScope(toggle: string, bridge: any) {
  const localStorage = { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? toggle : null) }
  return { localStorage, electron: bridge ? { graphDelegate: bridge } : undefined }
}

function expandOpts(raw: any): any {
  const opts = JSON.parse(JSON.stringify(raw || {}))
  const seeds = opts.inputSeeds
  if (seeds) {
    for (const ports of Object.values<any>(seeds)) {
      for (const [port, val] of Object.entries(ports)) {
        if (typeof val === 'string' && val.startsWith('Array.from(') && val.includes('length:10000')) {
          ports[port] = Array.from({ length: 10000 }, (_, i) => i)
        }
      }
    }
  }
  return opts
}

const kindMessageOf = (errors: any[]) => errors.map((e) => ({
  nodeId: e.nodeId,
  nodeType: e.nodeType ?? null,
  kind: e.errorKind ?? null,
  message: e.error,
  port: e.port ?? null,
  reason: e.reason ?? null,
}))

beforeEach(() => {
  mocks.defs = {}
  resetNodeStatuses()
  clearExecutionLogs()
})
afterEach(() => { resetNodeStatuses(); clearExecutionLogs() })

describe('B02 日志和错误回传', () => {
  it('用例清单：A01 errorCases 可执行 2 条（缺必填口 / 执行器抛错）', () => {
    const ids = errorCases.map((c: any) => c.id)
    expect(ids).toEqual(expect.arrayContaining(['error-required-port', 'error-executor-throws']))
  })

  for (const c of errorCases.filter((x: any) => x.id === 'error-required-port' || x.id === 'error-executor-throws')) {
    it(`${c.id}：errors 按 kind+message 归一两路径一致且字段齐全`, async () => {
      const fx = makeInProcessBridge()
      const nodes = c.graph.nodes.map((n: any) => ({ ...n, data: { ...n.data } }))
      const edges = c.graph.edges.map((e: any) => ({ ...e }))
      const opts = expandOpts(c.opts)
      const browser = await executeGraphAuto(nodes, edges, { ...opts }, makeScope('0', fx.bridge))
      const delegated = await executeGraphAuto(nodes, edges, { ...opts }, makeScope('1', fx.bridge))
      expect(fx.calls).toBe(1)

      const b = kindMessageOf(browser.errors)
      const d = kindMessageOf(delegated.errors)
      expect(d).toEqual(b)
      expect(d.length).toBeGreaterThanOrEqual(1)
      const first = d[0] as any
      expect(typeof first.kind).toBe('string')
      expect(first.kind.length).toBeGreaterThan(0)
      expect(first.message).toContain(c.expect.messageContains)
      if (c.expect.nodeId) expect(first.nodeId).toBe(c.expect.nodeId)
      if (c.expect.port) expect(first.port).toBe(c.expect.port)
      if (c.expect.reason) expect(first.reason).toBe(c.expect.reason)
      expect(normLogs(delegated.logs)).toEqual(normLogs(browser.logs))
    })
  }

  it('结构化节点日志回传：两路径 onNodeLog 收到逐条一致的条目（nodeId/type/level/page/message）', async () => {
    const wf = usableWorkflows.find((w: any) => w.id === 'a00-arraySrc-merge')
    const fx = makeInProcessBridge()
    const collect = async (toggle: string) => {
      const entries: any[] = []
      const r = await executeGraphAuto(
        wf.graph.nodes.map((n: any) => ({ ...n, data: { ...n.data } })),
        wf.graph.edges.map((e: any) => ({ ...e })),
        { page: 'wf:demo', log: () => {}, onNodeLog: (e: any) => entries.push(e) },
        makeScope(toggle, fx.bridge),
      )
      return { r, entries }
    }
    const b = await collect('0')
    const d = await collect('1')
    expect(fx.calls).toBe(1)
    expect(b.entries.length).toBeGreaterThan(0)
    expect(d.entries).toEqual(b.entries)
    // 至少包含节点自报日志（ArraySrc 生成 3 个元素），且 level/message 原样
    expect(d.entries.some((e: any) => e.nodeId === 'src' && String(e.message).includes('生成 3 个元素'))).toBe(true)
  })

  it('错误回传回调：onNodeDone(err) 是 Error 形态（message 为真错因，带 errorKind），两路径一致', async () => {
    const c = errorCases.find((x: any) => x.id === 'error-executor-throws')
    const fx = makeInProcessBridge()
    const nodes = c.graph.nodes.map((n: any) => ({ ...n, data: { ...n.data } }))
    const edges = c.graph.edges.map((e: any) => ({ ...e }))
    const opts = expandOpts(c.opts)
    const collectErr = async (toggle: string) => {
      const errs: Array<{ id: string; err: any }> = []
      const r = await executeGraphAuto(nodes, edges, {
        ...opts,
        onNodeDone: (id: string, _t: string, _out?: unknown, err?: unknown) => {
          if (err) errs.push({ id, err })
        },
      }, makeScope(toggle, fx.bridge))
      return { r, errs }
    }
    const b = await collectErr('0')
    const d = await collectErr('1')
    expect(fx.calls).toBe(1)
    expect(b.errs.length).toBe(1)
    expect(d.errs.length).toBe(1)
    expect(d.errs[0].id).toBe(b.errs[0].id)
    expect(d.errs[0].err instanceof Error).toBe(true)
    expect(d.errs[0].err.message).toBe(b.errs[0].err.message)
    expect(d.errs[0].err.message).toContain('超过 Houdini 上限 9999')
    expect(String(d.errs[0].err.message)).not.toContain('[object Object]')
    expect(d.errs[0].err.errorKind).toBe(d.r.errors[0].errorKind)
    expect(b.errs[0].err.message).not.toContain('[object Object]')
  })

  it('回传落点：noteNodeOutcome + addExecutionLog 后 节点状态/错因文本/日志面板消息 两路径一致', async () => {
    const c = errorCases.find((x: any) => x.id === 'error-executor-throws')
    const fx = makeInProcessBridge()
    const nodes = c.graph.nodes.map((n: any) => ({ ...n, data: { ...n.data } }))
    const edges = c.graph.edges.map((e: any) => ({ ...e }))
    const opts = expandOpts(c.opts)
    const runWithUiSink = async (toggle: string) => {
      resetNodeStatuses()
      clearExecutionLogs()
      const r = await executeGraphAuto(nodes, edges, {
        ...opts,
        page: 'wf:demo',
        log: () => {},
        onNodeLog: (entry: any) => {
          // 与画布 onNodeLog: addExecutionLog(entry) 同路径
          addExecutionLog(entry)
        },
        onNodeDone: (id: string, _t: string, out?: unknown, err?: unknown) => {
          noteNodeOutcome(id, out, err)
        },
      }, makeScope(toggle, fx.bridge))
      const msgs = executionLogs.value.map((e: any) => String(e.message).replace(/耗时 [\d.]+ms/g, '耗时 <ms>'))
      const states = r.order.map((id: string) => [id, nodeStatus.value.get(id) ?? null])
      const errTexts = r.order.map((id: string) => [id, nodeErrorText.value.get(id) ?? null])
      const rt = r.order.map((id: string) => [id, nodeRuntime.value.get(id)?.status ?? null])
      void nodeProgress
      return { r, msgs, states, errTexts, rt }
    }
    const b = await runWithUiSink('0')
    const d = await runWithUiSink('1')
    expect(fx.calls).toBe(1)
    expect(d.msgs).toEqual(b.msgs)
    expect(d.states).toEqual(b.states)
    expect(d.errTexts).toEqual(b.errTexts)
    expect(d.rt).toEqual(b.rt)
    // 错误节点状态为 error，错因文本是真错因；日志面板没有 [object Object]
    const errId = d.r.errors[0].nodeId
    expect(d.states.find(([id]: any) => id === errId)?.[1]).toBe('error')
    expect(String(d.errTexts.find(([id]: any) => id === errId)?.[1])).toContain('超过 Houdini 上限 9999')
    expect(d.msgs.some((m: string) => m.includes('[object Object]'))).toBe(false)
    expect(d.msgs.some((m: string) => m.includes('超过 Houdini 上限 9999'))).toBe(true)
  })
})
