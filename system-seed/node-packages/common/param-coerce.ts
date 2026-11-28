/**
 * common/param-coerce.ts — 节点包读 widget 参数那两格「取整数 / 夹在区间里」只有一份（）
 * ============================================================================
 * 数过：`toInt(v, dflt)` 在 kb-extract 的 executor.ts 与 index.ts、kb-source 的 index.ts 逐字三份；
 * `clampNum(x, lo, hi)` 在 st-score 的 executor.ts 与 index.ts 两份。
 * ⚠ 刻意**不收**的两种近亲（收了就是改功能）：
 *   · `kb-search/index.ts` 的 toInt 多一道 1..50 夹取 —— 那是那个节点的端口上限，不是通用取数；
 *   · `kb-search/graph-core.ts` 的 clampNum 是 (v, lo, hi, dflt) 四参、且用 Number() 而不是直接比大小。
 */

/** 控件里的整数：数字直接用，字符串按 parseFloat 取前导数；拿不到（NaN/Infinity）就回 dflt */
export function toInt(v: unknown, dflt: number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? Math.floor(n) : dflt
}

/** 把一个数夹进 [lo, hi]（假定 x 已是数字；要连「取不到数」一起判的用 toInt/clampNum 四参那种形状） */
export function clampNum(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x))
}
