/**
 * wire-values.ts — 连线上「上一轮流过的值」（Houdini wire value dot 的数据半边）。
 * ============================================================================
 * Houdini 在连线上显示这一轮真正流过的值（小点/数值）。我们结果真相源是
 * ui.executionResults（Map<nodeId, Record<端口名, 值>>），本文件从它 + 边表推出
 * 「每根边流过了什么值」+ 一个可显示串，UI 将来直接渲染即可。
 *
 * ⚠ 颜色无关：本文件只算「值」和「显示串」，不碰连线颜色（用户 2026-11-18 明确裁定
 *   连线单色青绿，不跟 Houdini 多色上色）。要上线上的视觉（小圆点/浮层）由渲染层另做，
 *   本文件不碰 CSS/DOM —— 纯逻辑 + 单测验收。
 *
 * 取值口径与引擎 collectInputs 同源：一条边流过的值 = 源节点结果里 sourceHandle 那个
 * 出口的值（不是目标口的值 —— 目标口是收方，可能被多根线合并成数组）。
 * ============================================================================
 */
import { parsePortName } from './node-port-types.ts'
/** 边的最小形状（与 subgraph-interface 的 EdgeLike 同口径，这里只读这几个键） */
export interface WireEdge {
  id?: unknown
  source?: unknown
  target?: unknown
  sourceHandle?: unknown
  targetHandle?: unknown
}

/** 每根边的流过值：值本体 + 出/入口名 + 可显示串。值缺失（上游没产出）时 value 为 undefined。 */
export interface WireEdgeValue {
  edgeId: string
  fromPort: string
  toPort: string
  value: unknown
  display: string
}

/** 边 id：没 id 的边按 source->target 兜底（调用方边表一般都有 id）。 */
function edgeIdOf(e: WireEdge, i: number): string {
  if (e.id != null && String(e.id)) return String(e.id)
  return `${String(e.source ?? '?')}->${String(e.target ?? '?')}#${i}`
}

/**
 * 推出每根边上一轮流过的值。
 * @param results  ui.executionResults 那一份（Map<nodeId, Record<端口名, 值>>），null = 本轮没跑过
 * @param edges    边表
 * @returns Map<edgeId, WireEdgeValue>；上游没产出/没跑过的边不在表里（UI 按「没有值」处理）
 */
export function wireEdgeValues(
  results: Map<string, Record<string, unknown>> | null | undefined,
  edges: ReadonlyArray<WireEdge> | null | undefined,
): Map<string, WireEdgeValue> {
  const out = new Map<string, WireEdgeValue>()
  if (!results || !Array.isArray(edges)) return out
  edges.forEach((e, i) => {
    const srcId = String(e.source ?? '')
    const srcOut = results.get(srcId)
    if (!srcOut || typeof srcOut !== 'object') return
    const fromPort = parsePortName(String(e.sourceHandle ?? ''))
    if (!fromPort) return
    const value = (srcOut as Record<string, unknown>)[fromPort]
    const id = edgeIdOf(e, i)
    out.set(id, {
      edgeId: id,
      fromPort,
      toPort: parsePortName(String(e.targetHandle ?? '')) || 'INPUT',
      value,
      display: value === undefined ? '' : formatWireValue(value),
    })
  })
  return out
}

/**
 * 值 -> 线上可显示串（短、单行、人读）。数组只报元素数（Houdini 的 wire dot 对数组也是报数），
 * 对象报 JSON 片段，长串截断。undefined/null 区分：null 显示 'null'，undefined 由调用方判空。
 */
export function formatWireValue(v: unknown, max = 24): string {
  if (v === null) return 'null'
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + '…' : v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.length + ' 项'
  if (typeof v === 'object') {
    try {
      const s = JSON.stringify(v)
      return s.length > max ? s.slice(0, max) + '…' : s
    } catch {
      return '[object]'
    }
  }
  return String(v)
}

/**
 * 目标节点各输入口当前拿到的值（与执行引擎 collectInputs 同一口径，不含 seeds/overrides）。
 * 供 Board 面板只读输入口：同一目标口多源时合并为数组；`widget:` 连接不参与数据流；上游没产出值则不出现该键。
 */
export function wireInputValues(
  nodeId: string,
  edges: ReadonlyArray<WireEdge> | null | undefined,
  getOutputs: (sourceNodeId: string) => Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const inputs: Record<string, unknown> = {}
  const sourceCount: Record<string, number> = {}
  if (!Array.isArray(edges)) return inputs
  for (const e of edges) {
    if (!e || String(e.target ?? '') !== nodeId) continue
    if (e.targetHandle && String(e.targetHandle).startsWith('widget:')) continue
    const srcId = String(e.source ?? '')
    const srcOut = getOutputs(srcId)
    if (!srcOut || typeof srcOut !== 'object') continue
    const srcPort = parsePortName(String(e.sourceHandle ?? ''))
    if (!srcPort) continue
    const dstPort = parsePortName(String(e.targetHandle ?? '')) || 'INPUT'
    const value = (srcOut as Record<string, unknown>)[srcPort]
    if (value === undefined) continue
    sourceCount[dstPort] = (sourceCount[dstPort] || 0) + 1
    if (sourceCount[dstPort] === 1) inputs[dstPort] = value
    else if (sourceCount[dstPort] === 2) inputs[dstPort] = ([] as unknown[]).concat(inputs[dstPort], value)
    else inputs[dstPort] = (inputs[dstPort] as unknown[]).concat(value)
  }
  return inputs
}
