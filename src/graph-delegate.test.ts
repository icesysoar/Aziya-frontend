/**
 * A03 应用内部整图执行 · 协议/运行器/受控进程核心
 * 样本只取 docs/aziya-baseline-manifest.json 中 usable=true && wip=false 且带 graph 的样本。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GRAPH_STATUS,
  evaluationStatusToGraphStatus,
  encodeGraphDelegateResult,
  decodeGraphDelegateResult,
  type GraphDelegateRunResult,
} from './graph-delegate.ts'
import { runGraphObserved } from './graph-delegate-runner.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import { nodeDefs } from './core-nodes.ts'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usableGraphs = manifest.workflows.filter((w: any) => w.usable === true && w.wip === false && w.graph)
const sample = (id: string) => usableGraphs.find((w: any) => w.id === id)

function makePort() {
  const msgs: any[] = []
  let handler: ((m: unknown) => void) | null = null
  return {
    msgs,
    port: {
      onMessage(cb: (m: unknown) => void) { handler = cb },
      postMessage(m: unknown) { msgs.push(m) },
    },
    receive(m: unknown) { handler?.(m) },
    async waitMsg(pred: (m: any) => boolean, timeoutMs = 3000) {
      const t0 = Date.now()
      while (Date.now() - t0 < timeoutMs) {
        const hit = msgs.find(pred)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error('waitMsg timeout: ' + JSON.stringify(msgs))
    },
  }
}

describe('A03 整图委托协议与状态映射', () => {
  it('8 状态枚举固定，引擎 evaluation.status 映射到固定枚举', () => {
    expect(GRAPH_STATUS).toEqual(['等待', '运行', '完成', '错误', '停止', '缓存', '冻结', '绕过'])
    expect(evaluationStatusToGraphStatus('idle')).toBe('等待')
    expect(evaluationStatusToGraphStatus('cooking')).toBe('运行')
    expect(evaluationStatusToGraphStatus('done')).toBe('完成')
    expect(evaluationStatusToGraphStatus('error')).toBe('错误')
    expect(evaluationStatusToGraphStatus('aborted')).toBe('停止')
    expect(evaluationStatusToGraphStatus('frozen')).toBe('冻结')
    expect(evaluationStatusToGraphStatus('cached')).toBe('缓存')
    expect(evaluationStatusToGraphStatus('unknown')).toBeNull()
  })

  it('结果编码往返：保留 undefined/NaN 键与原值严格一致，可过 Node IPC/JSON 文本', () => {
    const raw: GraphDelegateRunResult = {
      results: [['m', { MERGED: undefined, X: Number.NaN, N: 1, L: [undefined, 2] }]],
      logs: ['a', 'b'],
      errors: [],
      order: ['m'],
      bypassed: [],
      fragments: [],
      statuses: { m: '完成' },
    }
    const encoded = encodeGraphDelegateResult(raw)
    expect(typeof encoded).toBe('string')
    const decoded = decodeGraphDelegateResult(encoded)
    expect(decoded).toEqual(raw)
    expect(Object.prototype.hasOwnProperty.call(decoded.results[0][1] as object, 'MERGED')).toBe(true)
    expect(Number.isNaN((decoded.results[0][1] as any).X)).toBe(true)
  })

  it('A00 基线样本在进程内观察运行：arraySrc→merge 输出/状态/日志', async () => {
    const wf = sample('a00-arraySrc-merge')
    const r = await runGraphObserved(wf.graph.nodes, wf.graph.edges)
    expect(r.errors).toEqual([])
    expect(r.order).toEqual(['src', 'merge'])
    expect(Object.fromEntries(r.results)).toEqual({
      src: { ARRAY: ['1', '2', '3'], OUTPUT: ['1', '2', '3'], COUNT: 3 },
      merge: { MERGED: ['1', '2', '3'] },
    })
    expect(r.statuses).toEqual({ src: '完成', merge: '完成' })
    expect(r.logs.some((l) => l.includes('[Engine] 完成'))).toBe(true)
  })

  it('A00 基线样本：merge 超上限报错可定位，空输入 MERGED=undefined', async () => {
    const errWf = sample('a00-merge-limit-error')
    const errNodeId = String(errWf.graph.nodes[0].id)
    const r1 = await runGraphObserved(errWf.graph.nodes, errWf.graph.edges, {
      inputSeeds: { [errNodeId]: { IN: Array.from({ length: 10000 }, (_, i) => i) } },
    })
    expect(r1.errors.length).toBe(1)
    expect(r1.errors[0].nodeId).toBe(errNodeId)
    expect(r1.errors[0].error).toContain('超过 Houdini 上限 9999')
    expect(r1.statuses[errNodeId]).toBe('错误')

    const emptyWf = sample('a00-merge-empty')
    const emptyNodeId = String(emptyWf.graph.nodes[0].id)
    const r2 = await runGraphObserved(emptyWf.graph.nodes, emptyWf.graph.edges)
    expect(Object.fromEntries(r2.results)).toEqual({ [emptyNodeId]: { MERGED: undefined } })
    expect(r2.statuses[emptyNodeId]).toBe('完成')
  })

  it('受控进程核心（同进程假端口）跑真实引擎：结果与进程内逐项一致', async () => {
    const wf = sample('a00-arraySrc-merge')
    const inProc = await runGraphObserved(wf.graph.nodes, wf.graph.edges)
    const p = makePort()
    createGraphDelegateWorker({ port: p.port })
    p.receive({ type: 'run', runId: 'g-eq-1', request: { runId: 'g-eq-1', graph: wf.graph } })
    const msg = await p.waitMsg((m) => m.type === 'result' && m.runId === 'g-eq-1')
    expect(msg.ok).toBe(true)
    const workerResult = decodeGraphDelegateResult(msg.resultJson)
    expect(workerResult.results).toEqual(inProc.results)
    expect(workerResult.logs.map((l) => l.replace(/耗时 [\d.]+ms/, '耗时 <ms>')))
      .toEqual(inProc.logs.map((l) => l.replace(/耗时 [\d.]+ms/, '耗时 <ms>')))
    expect(workerResult.errors).toEqual(inProc.errors)
    expect(workerResult.statuses).toEqual(inProc.statuses)
    expect(workerResult.order).toEqual(inProc.order)
  })

  it('受控进程核心取消：cancel 消息按 runId 中止长循环并回 cancel-ack + AbortError 结果', async () => {
    const loopDef: any = (nodeDefs as any)['循环']
    const graph = {
      version: 1,
      nodes: [{ id: 'loop', type: '循环', nodeType: '循环', widgetValues: { count: 400 }, data: { subgraph: loopDef.subgraph }, position: { x: 0, y: 0 }, collapsed: false }],
      edges: [],
    }
    const p = makePort()
    createGraphDelegateWorker({ port: p.port })
    p.receive({ type: 'run', runId: 'g-cancel-1', request: { runId: 'g-cancel-1', graph } })
    p.receive({ type: 'cancel', runId: 'g-cancel-1', reason: 'cancel' })
    const ack = await p.waitMsg((m) => m.type === 'cancel-ack' && m.runId === 'g-cancel-1', 1000)
    expect(ack.hadTask).toBe(true)
    const res = await p.waitMsg((m) => m.type === 'result' && m.runId === 'g-cancel-1', 2000)
    expect(res.ok).toBe(false)
    expect(res.error.name).toBe('AbortError')
    const partial = decodeGraphDelegateResult(res.resultJson)
    expect(partial.logs.some((l) => l.includes('已被用户停止'))).toBe(true)
    expect(Object.values(partial.statuses)).toContain('停止')
  })
})
