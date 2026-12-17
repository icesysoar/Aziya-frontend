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

/** 右键菜单动作：四个方向 + 隐藏开关 + 文字开关/仅激活开关 */
export type StripMenuAction = StatusStripPlacement | 'text' | 'text-active'

/**
 * 隐藏是开关而不是单向阀：再点一次回到上次摆放位置，没记过就回顶部。
 * 否则隐藏后「隐藏」项仍被勾选，再点只是重复写入同一个值，看起来永远关不掉。
 */
export function toggleStripPlacement(current: StatusStripPlacement, last?: StatusStripPlacement): StatusStripPlacement {
  if (current !== 'hidden') return 'hidden'
  return last && last !== 'hidden' ? last : 'top'
}

/**
 * 页签文字三态：全部显示（缺省）/ 仅当前激活那枚显示（原版行为）/ 隐藏。
 * 老存档里的 true/false 原样升级为 all/off，不需要迁移脚本。
 */
export type StripTextMode = 'all' | 'active' | 'off'
export type StripTextValue = boolean | StripTextMode

export function stripTextModeOf(raw: unknown): StripTextMode {
  if (raw === 'active') return 'active'
  if (raw === false || raw === 'off') return 'off'
  return 'all'
}

export function stripTextVisibleForMode(mode: StripTextMode, active: boolean): boolean {
  return mode !== 'off' && (mode === 'all' || active)
}

/** 兼容老判据：布尔表按三态口径读，缺省仍是显示 */
export function isStripTextVisible(textByPanel: Record<string, StripTextValue>, panelId: string): boolean {
  return stripTextModeOf(textByPanel[panelId]) !== 'off'
}
