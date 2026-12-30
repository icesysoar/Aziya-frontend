// HDA 预览舞台布局：把真实应用区块（三合一：会话列表 / 主对话 / 输入栏 …）排进 4+1+4 停靠槽。
// 纯函数，无 UI 依赖；落盘仍走 node.data.controlLayout（PlacedControl[]，typeId = 区块类型）。
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'

/** 默认槽位：主对话占中间舞台，输入栏在底部停靠，其余（会话列表/上下文侧栏）在顶部停靠。 */
function slotOfType(type: string): ControlSlot {
  const t = type.toLowerCase()
  if (t.includes('conversation') || t.includes('chat')) return 'stage'
  if (t.includes('composer') || t.includes('input')) return 'bottom'
  return 'top'
}

/** 尚未摆放时的默认排布（按区块清单给定顺序）。 */
export function defaultHdaStageLayout(blockTypes: readonly string[]): PlacedControl[] {
  const order: Record<ControlSlot, number> = { top: 0, stage: 0, bottom: 0 }
  const out: PlacedControl[] = []
  for (const type of blockTypes) {
    if (!type) continue
    const slot = slotOfType(type)
    out.push({ id: type, typeId: type, slot, order: order[slot]++, span: 4, props: {} })
  }
  return out
}

/** 只保留当前节点真实存在区块的摆放项（旧布局里的其它控件/不存在区块自动丢弃）。 */
export function keepKnownStageItems(list: readonly PlacedControl[], blockTypes: readonly string[]): PlacedControl[] {
  const known = new Set(blockTypes)
  return list.filter((c) => known.has(c.typeId))
}
