/**
 * src/lib/num.ts —— 「widget 里那格取个数，取不到就用默认」这一句只有一份
 * ============================================================================
 * 2026-10-30 实测：同样三行的 num(v, fallback) 在仓里抄了 14 份（三张 blueprint 的 board/flow-run/
 * build-prompt、wq 那两张、炒股 st-* 八张、lib/node-groups 一份近似）。抄一份 = 多一次只改一边的机会，
 * 而这一格改坏的表现是「画布上填了 0 却按默认值出图」—— 静默错，不报错。
 * 只收行为**逐字相同**的那一种：Number(v) 有限就用它，否则回默认（NaN / Infinity / 空串 / undefined 都走默认）。
 * 别处那几种语义不同（回 null / 回 undefined / 先单独判空串）的不并进来 —— 并了就是改功能。
 */

/** 取一个有限数；拿不到（NaN、±Infinity、空、非数）就回 fallback */
export function num(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}
