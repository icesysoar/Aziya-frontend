// H04 stress: auto-generate 1000-node ArraySrc -> 数值运算 -> 合并 chain,
// load through real serialize/deserialize, and run through the real execution engine.
import { executeGraph, topologicalSort } from './core-execution-engine.ts'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'

export const H04_NODE_COUNT = 1000

export interface StressReport {
  schema: string
  nodeCount: number
  edgeCount: number
  cycleCount: number
  orderLength: number
  resultCount: number
  errorCount: number
  logCount: number
  generateMs: number
  serializeMs: number
  loadMs: number
  runMs: number
  totalMs: number
  finalResult: unknown
  ok: boolean
  issues: string[]
}

/** Auto-generate the chain: 333 triplets (ArraySrc→数值运算→合并) + 1 terminal 合并. */
export function generateStressGraph(count = H04_NODE_COUNT): { nodes: any[]; edges: any[] } {
  const groups = Math.floor((count - 1) / 3)
  const nodes: any[] = []
  const edges: any[] = []
  const nid = (i: number) => `h04_n${i}`
  const edge = (si: number, sp: string, ti: number, tp: string) => {
    edges.push({ id: `h04_e${edges.length}`, source: nid(si), sourceHandle: sp, target: nid(ti), targetHandle: tp, animated: false })
  }
  for (let g = 0; g < groups; g++) {
    const a = g * 3
    const m = a + 1
    const j = a + 2
    nodes.push({
      id: nid(a), type: 'ArraySrc', position: { x: (g % 25) * 220, y: Math.floor(g / 25) * 120 },
      data: { nodeType: 'ArraySrc', title: `源 ${g}`, widgetValues: { value: '3' }, status: 'idle', collapsed: false },
    })
    nodes.push({
      id: nid(m), type: '数值运算', position: { x: (g % 25) * 220 + 60, y: Math.floor(g / 25) * 120 + 30 },
      data: { nodeType: '数值运算', title: `运算 ${g}`, widgetValues: { expr: 'a + b' }, status: 'idle', collapsed: false },
    })
    nodes.push({
      id: nid(j), type: '合并', position: { x: (g % 25) * 220 + 120, y: Math.floor(g / 25) * 120 + 60 },
      data: { nodeType: '合并', title: `合并 ${g}`, widgetValues: {}, status: 'idle', collapsed: false },
    })
    edge(a, 'ARRAY', m, 'a')
    edge(m, 'RESULT', j, 'IN')
    if (g > 0) edge((g - 1) * 3 + 2, 'MERGED', m, 'b')
  }
  const last = groups * 3
  nodes.push({
    id: nid(last), type: '合并', position: { x: 0, y: Math.floor(groups / 25) * 120 + 120 },
    data: { nodeType: '合并', title: '终点合并', widgetValues: {}, status: 'idle', collapsed: false },
  })
  edge(groups * 3 - 1, 'MERGED', last, 'IN')
  return { nodes, edges }
}

export async function runStress1000(count = H04_NODE_COUNT): Promise<StressReport> {
  const t0 = performance.now()
  const generated = generateStressGraph(count)
  const tGen = performance.now()
  const sorted = topologicalSort(generated.nodes, generated.edges)
  const json = JSON.stringify({ nodes: serializeNodes(generated.nodes), edges: generated.edges })
  const tSer = performance.now()
  const parsed = JSON.parse(json)
  const loaded = deserializeVueFlowWorkflow(parsed)
  const tLoad = performance.now()

  const result = await executeGraph(loaded.nodes, loaded.edges, {})
  const tRun = performance.now()

  const issues: string[] = []
  if (generated.nodes.length !== count) issues.push(`节点数 ${generated.nodes.length} ≠ ${count}`)
  if (sorted.cycle.length) issues.push(`拓扑排序存在环 ${sorted.cycle.length}`)
  if (result.errors.length) issues.push(`执行报错 ${result.errors.length}: ${JSON.stringify(result.errors.slice(0, 3))}`)
  if (result.order.length !== count) issues.push(`执行顺序长度 ${result.order.length} ≠ ${count}`)
  if (result.results.size !== count) issues.push(`结果数 ${result.results.size} ≠ ${count}`)

  return {
    schema: 'aziya-stress-1000/v1',
    nodeCount: generated.nodes.length,
    edgeCount: generated.edges.length,
    cycleCount: sorted.cycle.length,
    orderLength: result.order.length,
    resultCount: result.results.size,
    errorCount: result.errors.length,
    logCount: result.logs.length,
    generateMs: +(tGen - t0).toFixed(2),
    serializeMs: +(tSer - tGen).toFixed(2),
    loadMs: +(tLoad - tSer).toFixed(2),
    runMs: +(tRun - tLoad).toFixed(2),
    totalMs: +(tRun - t0).toFixed(2),
    finalResult: result.results.get(`h04_n${count - 1}`) ?? null,
    ok: issues.length === 0,
    issues,
  }
}
