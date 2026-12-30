// 控件编排：布局纯函数（零 DOM、零副作用、零 import）。
// 所有函数只读入参、返回新数组，不改动传入的 list。
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'

const SPAN_WHITELIST = new Set([1, 2, 4])
const SLOT_WHITELIST = new Set<ControlSlot>(['top', 'stage', 'bottom'])

/** assignSpans 的落位结果：控件 id 落在第 col 格、占 span 格。 */
export interface SpanPlacement {
  id: string
  col: number
  span: 1 | 2 | 4
}

/**
 * 按顺序把控件放入容量 capacity 的格子行：逐个占 col 起的连续格。
 * 全部放得下返回 [{id, col, span}]；任何一项放不下（含 span 超出 capacity、
 * 剩余空间不足）返回 null —— 溢出策略由调用方决定，本函数不猜。
 */
export function assignSpans(items: { id: string; span: 1 | 2 | 4 }[], capacity: number): SpanPlacement[] | null {
  if (!Array.isArray(items)) return null
  if (!Number.isFinite(capacity) || capacity <= 0) return null
  const out: SpanPlacement[] = []
  let col = 0
  for (const item of items) {
    if (!item || typeof item.id !== 'string') return null
    const span = item.span
    if (!SPAN_WHITELIST.has(span)) return null
    if (span > capacity) return null
    if (col + span > capacity) return null
    out.push({ id: item.id, col, span })
    col += span
  }
  return out
}

/**
 * 同 slot 内移动排序：把 movedId 从原位置拔出，落到 targetId 旁边 ——
 * 目标在被移动项之前则插到目标前，目标在其后则插到目标后（拖放语义：插进目标原位）。
 * 返回重排后的新数组（受影响 slot 的 order 规整为连续整数）。
 * movedId / targetId 任一不存在或不同 slot，返回原数组的浅拷贝（不动数据）。
 */
export function reorder(list: PlacedControl[], movedId: string, targetId: string): PlacedControl[] {
  const next = list.map((c) => ({ ...c }))
  const movedIdx = next.findIndex((c) => c.id === movedId)
  const targetIdx = next.findIndex((c) => c.id === targetId)
  if (movedIdx < 0 || targetIdx < 0 || movedId === targetId) return next
  const slot = next[movedIdx].slot
  if (next[targetIdx].slot !== slot) return next
  const insertBeforeTarget = targetIdx > movedIdx
  const [moved] = next.splice(movedIdx, 1)
  // 拔出后重新定位目标（目标下标可能因拔除而偏移）
  const targetAt = next.findIndex((c) => c.id === targetId)
  next.splice(insertBeforeTarget ? targetAt : targetAt + 1, 0, moved)
  return renumberSlot(next, slot)
}

/**
 * 跨区移动：把 id 所指控件移到 toSlot，落到该 slot 现有控件之后（末位），
 * 并重排全部 slot 的 order 为各自 slot 内连续整数。id 不存在或 toSlot 非法时原样返回。
 */
export function moveAcross(list: PlacedControl[], id: string, toSlot: ControlSlot): PlacedControl[] {
  if (!SLOT_WHITELIST.has(toSlot)) return list.map((c) => ({ ...c }))
  const next = list.map((c) => ({ ...c }))
  const idx = next.findIndex((c) => c.id === id)
  if (idx < 0) return next
  const moved = next.splice(idx, 1)[0]
  moved.slot = toSlot
  // 插到该 slot 现有控件之后
  let insertAt = next.length
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].slot === toSlot) {
      insertAt = i + 1
      break
    }
  }
  next.splice(insertAt, 0, moved)
  return renumberAll(next)
}

/**
 * 改跨格数：span 只收 1|2|4，其余值一律忽略（原样返回拷贝）。id 不存在同样原样返回。
 */
export function resizeSpan(list: PlacedControl[], id: string, span: 1 | 2 | 4): PlacedControl[] {
  const next = list.map((c) => ({ ...c }))
  if (!SPAN_WHITELIST.has(span)) return next
  const target = next.find((c) => c.id === id)
  if (target) target.span = span
  return next
}

/** 把一个 slot 内的控件按当前数组顺序规整 order 为 0..n-1。 */
function renumberSlot(list: PlacedControl[], slot: ControlSlot): PlacedControl[] {
  let order = 0
  for (const c of list) {
    if (c.slot === slot) c.order = order++
  }
  return list
}

/** 对所有出现过的 slot 各做一次 renumberSlot（跨区移动后 order 全局规整）。 */
function renumberAll(list: PlacedControl[]): PlacedControl[] {
  for (const slot of SLOT_WHITELIST) renumberSlot(list, slot)
  return list
}