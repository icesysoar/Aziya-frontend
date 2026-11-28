/**
 * port-bus-fold.ts — 「一捆电缆只画一根」那把尺（2026-11-03）
 * 用户规则 (a)：节点上那圈是**一捆总线**，外部连一次 = 这一族全连进；规则 (b)：往哪个参数分，
 * 在属性栏底部扇形里二次调整。屏上"同对节点同族多根线"要折成一根，**只折画法，不删数据**
 * （positive/negative 是真边，端点落在同一颗族点上按 (zone, family) 叠位，画一根形状相同）。
 * 判据只此一处：同一来源节点 + 同一目标节点 + 同一大类；大类取**来源端**把手类型
 * （两端同族是可连前提，来源端在存档缺 targetHandle 时仍算得出）。
 */
import { familyOf, handlePortTypeOf } from './node-port-types.ts'
interface LooseBusEdge {
  source?: unknown
  target?: unknown
  sourceHandle?: unknown
}

/** 这一捆线的键。返回空串 = 这颗粒本就不参与折叠（缺端点，交给别的判据去管） */
export function busEdgeKey(e: LooseBusEdge | null | undefined): string {
  if (!e) return ''
  const s = String(e.source ?? '')
  const t = String(e.target ?? '')
  if (!s || !t) return ''
  const fam = familyOf(handlePortTypeOf(String(e.sourceHandle ?? '')) || 'STRING')
  return `${s}>${t}>${fam}`
}

interface LooseBusEdge2 extends LooseBusEdge {
  targetHandle?: unknown
  source?: unknown
  target?: unknown
}

/**
 * 「断这一口」翻成「断这一捆」。
 * 用户 2026-11-03 报的病就在这一步：画的时候按捆折（同一对节点 + 同一大类只画一根），
 * 断的时候却按根断 —— 于是"这条线里断了一条后还有另一条，要再断两次它才断"。
 * 画与断必须是同一把尺，所以这一跳也住在折叠这一处，由 CanvasPanel 那条唯一拆边口调。
 *
 * 只按 key 扩，不判方向：doomed 里既有"我这颗是目标"的边也有"我这颗是来源"的边，
 * 键把两端都编进去了，同一捆自然同键。
 */
export function expandToBundle<T extends LooseBusEdge2>(
  all: T[] | null | undefined,
  doomed: T[] | null | undefined,
): T[] {
  const keys = new Set((doomed || []).map(e => busEdgeKey(e)).filter(Boolean))
  if (!keys.size) return [...(doomed || [])]
  return (all || []).filter(e => keys.has(busEdgeKey(e)))
}
