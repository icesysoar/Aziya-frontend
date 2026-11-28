// node-editor/menu-position.ts — 右键菜单定位纯函数 (U1.1 续拆)
// ============================================================================
// 从 CanvasPanel.js clampMenuPosition 抽出：把菜单锚点(x,y) 夹紧在视口内。
// 纯函数(仅依赖入参 + 可注入 viewport)，便于单测与复用。

const MENU_W = 200 // 估算宽度 (min-width 180 + padding)
const ITEM_H = 28
const SEP_H = 9 // 分隔线那一行自己的高度（**不是**一项条目高）
const SEP_PAD = 8
const M = 8 // 边距

export interface ViewportLike {
  innerWidth?: number
  innerHeight?: number
}

/** 一层菜单的估高：条目按行高，分隔线只算它自己那点。
 *  旧算法把 `null` 也当 28px 的一项 ⇒ 一排分隔线能把菜单往上多推一百来像素，
 *  真浏览器量到的那次「菜单离手 95px」就是这一处（2026-10-14，右键表格格子那一趟）。 */
export function menuItemsHeight(itemsOrCount?: number | readonly (unknown | null)[]): number {
  if (typeof itemsOrCount === 'number' || itemsOrCount === undefined) {
    return (itemsOrCount || 6) * ITEM_H + SEP_PAD * 2
  }
  const body = itemsOrCount.filter((i) => i !== null && i !== undefined).length
  return body * ITEM_H + (itemsOrCount.length - body) * SEP_H + SEP_PAD * 2
}

/**
 * 夹紧菜单位置在视口内（右/下溢出翻转到鼠标另一侧，最终保底不越界）。
 * @param clientX 鼠标 x
 * @param clientY 鼠标 y
 * @param itemsOrCount 菜单项**数组**（估准分隔线）或条数（默认按 6 项估算）
 * @param win viewport（默认 window，测试可注入）
 */
export function clampMenuPosition(
  clientX: number,
  clientY: number,
  itemsOrCount?: number | readonly (unknown | null)[],
  win: ViewportLike | null = typeof window !== 'undefined' ? window : null,
): { x: number; y: number } {
  const menuH = menuItemsHeight(itemsOrCount)
  const vw = win?.innerWidth ?? 0
  const vh = win?.innerHeight ?? 0

  let x = clientX
  let y = clientY
  // 右溢出: 翻到鼠标左侧
  if (x + MENU_W + M > vw) {
    x = Math.max(M, clientX - MENU_W)
  }
  // 下溢出: 翻到鼠标上方
  if (y + menuH + M > vh) {
    y = Math.max(M, clientY - menuH)
  }
  // 最终保底: 不超出视口
  x = Math.min(x, vw - MENU_W - M)
  y = Math.min(y, vh - menuH - M)
  x = Math.max(M, x)
  y = Math.max(M, y)
  return { x, y }
}
