/**
 * common/graph-numbers.ts — 提交边界上的**浮点尾数清理**（只去噪声，不改值）
 * ============================================================================
 * 为什么要它（2026-10-30，目标「同数据同输出」）：画布上存着一批带尾数的值 ——
 * `0.8000000000000002`（LoRA 强度）、`3.0000000000000004`（SigmaShift 音频位移 / 滑条上限）、
 * `0.6000000000000001`（SelfLift 低清缩放）。那是更早版本拖滑块写下的 round-trip 噪声；
 * 原版 ComfyUI 前端按 step 吸附后会存 `0.8 / 3 / 0.6`。这些数会**原样送进节点**，
 * 与「原版同数据」差一位尾数 ⇒ 严格复刻时不是同一个输入。
 *
 * 口径三条：
 *  · **整数一律不动**（种子 367624478698553 是 15 位；用 toPrecision 会直接毁掉它）；
 *  · 非整数按 12 位有效数字收尾（`0.8000000000000002 → 0.8`，真正的 12 位值不动）；
 *  · 只走节点 `inputs` 里的数值（含嵌套对象/数组），字符串、链接 `[节点, 出口号]` 照原样。
 */
export function cleanNumber(v: number): number {
  if (!Number.isFinite(v) || Number.isInteger(v)) return v
  return Number(v.toPrecision(12))
}

function walk(v: unknown): unknown {
  if (typeof v === 'number') return cleanNumber(v)
  if (Array.isArray(v)) return v.map(walk)
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = walk(x)
    return out
  }
  return v
}

/** 整张 API 图 → 每个节点 inputs 里的浮点尾数清干净（不改节点表结构） */
export function cleanGraphNumbers<T extends Record<string, { inputs?: Record<string, unknown> }>>(graph: T): T {
  const out: Record<string, unknown> = {}
  for (const [id, node] of Object.entries(graph || {})) {
    const n = (node || {}) as { inputs?: Record<string, unknown> }
    out[id] = { ...(node as object), ...(n.inputs ? { inputs: walk(n.inputs) as Record<string, unknown> } : {}) }
  }
  return out as T
}
