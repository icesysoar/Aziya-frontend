/**
 * core-status-strip-visibility.ts — 应用态面板 tab 条（status strip）显示/隐藏判据（纯函数，单测直取）
 * ============================================================================
 * 用户 2026-12-17 定调：应用模式**编辑中**顶部 Tab 标签必须显示出来 —— 右键菜单里有
 * 「上方/下方/左边/右边/隐藏」，一旦选了隐藏，页签条消失后就再也右键不回来。
 * 因此：`hidden` 只在「使用中」生效；编辑中一律按可见处理（清掉 hideHeader，保留原 headerPosition），
 * 右键菜单里的位置调整（上/下/左/右）在编辑中照常生效。
 */
import type { StatusStripPlacement } from './shell-automation-contract.ts'

/** 是否真的把组头藏起来：只有「使用中」的 hidden 才藏 */
export function isStripHeaderHidden(placement: StatusStripPlacement, editing: boolean): boolean {
  return placement === 'hidden' && !editing
}

/** 该摆放值要写进 dockview 组头的方向；hidden 不改方向（沿用原 headerPosition） */
export function stripHeaderPosition(placement: StatusStripPlacement): 'top' | 'bottom' | 'left' | 'right' | null {
  return placement === 'hidden' ? null : placement
}

/** 自动化回报的「tab 条是否可见」：与 isStripHeaderHidden 同一口径，不再骗调用方说藏了 */
export function isStripHeaderVisible(placement: StatusStripPlacement, editing: boolean): boolean {
  return !isStripHeaderHidden(placement, editing)
}
