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
 * 摆放/隐藏按「整个堆叠组」生效：组头是组级属性（一个 views 数组共用一个 hideHeader），
 * 但存档按 panel id 存。写的时候必须给同组每枚都写同一个值 —— 否则切态恢复逐枚 apply 时，
 * 同组最后一枚的旧值（如 hidden）会把整组盖回去，用户刚设的「不隐藏」就丢了。
 */
export function writeGroupPlacement(
  map: Record<string, StatusStripPlacement>,
  last: Record<string, StatusStripPlacement>,
  members: string[],
  placement: StatusStripPlacement,
): void {
  for (const id of members) {
    map[id] = placement
    if (placement !== 'hidden') last[id] = placement
  }
}

/** 组的规范摆放值：组内已统一写；老存档不一致时取第一枚有值的，没设过返回 null（恢复时不该动它） */
export function groupPlacementOfMembers(
  members: string[],
  map: Record<string, StatusStripPlacement>,
): StatusStripPlacement | null {
  for (const id of members) {
    if (map[id]) return map[id]
  }
  return null
}

/** 组的规范「上次摆放」：取消隐藏要回到整组上次的位置，不是被右键那一枚自己的 */
export function groupLastOfMembers(
  members: string[],
  last: Record<string, StatusStripPlacement>,
): StatusStripPlacement | undefined {
  for (const id of members) {
    if (last[id]) return last[id]
  }
  return undefined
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
