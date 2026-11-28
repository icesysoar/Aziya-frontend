/**
 * port-slots.ts — 一颗节点的口 → 二级扇形吃的那份 SlotPort[]（2026-11-03）
 * ============================================================================
 * 原先这一段长在 RightPanel 里。④ 的画布那一半（按下一颗点 → 弹扇形选口）要的是
 * **同一份东西**：同一批口、同一个 handleId 拼法、同一个"这个口现在几条线"的尺子。
 * 两边各写一遍必然漂 —— 漂出来的形状是"面板里那个口能连、画布上那颗点里没列它"。
 *
 * 只读，不写任何东西：口的类型一律取 nodeDef 上**已派生好**的那两格
 * （`input_port_types` / `output_port_types`，唯一算处在 node-capability.ts:279 起）。
 */
import type { SlotPort } from './node-port-family-slots.ts'
import { portHandleId } from './node-port-types.ts'
import { countPortEdges } from './node-port-edge-count.ts'
interface LooseDef {
  input_order?: { required?: string[]; optional?: string[] }
  input_port_types?: Record<string, string>
  output_name?: string[]
  output?: unknown
  [k: string]: unknown
}

/**
 * @param dir 'input' = 喂进这颗（target 侧）；'output' = 这颗供给别人（source 侧）
 * @param edges 全图边表（countPortEdges 内部有共享索引，逐口查是 O(1)）
 */
export function portsOfNode(
  nodeId: unknown,
  def: LooseDef | null | undefined,
  dir: 'input' | 'output',
  edges: unknown,
): SlotPort[] {
  const id = String(nodeId ?? '')
  if (!id || !def) return []
  const out: SlotPort[] = []
  if (dir === 'input') {
    const order = def.input_order || { required: [], optional: [] }
    const types = def.input_port_types || {}
    for (const name of [...(order.required || []), ...(order.optional || [])]) {
      if (String(name).startsWith('_')) continue
      const t = String(types[name] || 'STRING')
      out.push({
        label: String(name),
        type: t,
        handleId: portHandleId(String(name), t),
        edges: countPortEdges(edges, id, String(name), 'target'),
      })
    }
    return out
  }
  const names = (def.output_name || def.output || []) as string[]
  const types = (def.output_port_types || {}) as Record<string, string>
  const raw = Array.isArray(def.output) ? (def.output as string[]) : []
  ;(names || []).forEach((name: string, i: number) => {
    const t = String(types[name] || raw[i] || 'STRING')
    out.push({
      label: String(name),
      type: t,
      handleId: portHandleId(String(name), t),
      edges: countPortEdges(edges, id, String(name), 'source'),
    })
  })
  return out
}

/**
 * 落点键：`节点id|真实handleId`。
 * 属性栏的参数行、总线组件里的「已接入 / 候选来源」都用它盖章 —— 两边各拼一次
 * 字符串迟早漂（漂了的表现是"那一格看着能落、按下去没反应"）。
 */
export function linkKey(nodeId: unknown, handleId: string): string {
  return `${String(nodeId ?? '')}|${handleId}`
}
