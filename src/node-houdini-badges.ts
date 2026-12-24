import { h, type VNode } from 'vue';

/**
 * Houdini 节点徽标层（badges）—— 节点名下方一行小徽标，是状态读数的唯一位置。
 *
 * 依据（本机 Houdini 21.0.440 安装）：
 * - `houdini/help/network.zip!badges.txt`：Badges 是节点状态读数，默认显示在节点名下方一行；
 *   `Error` = 节点出错无法 cook，详情看 Node Info；Large 档只是把同一徽标放大到节点后方。
 * - `NodeGraphDark/Light/Pro.inc:142`：`GraphErrorBadgeDot 1.00 0.00 0.00`（红点）。
 * - `NodeGraphCommon.inc:152-156`：`GraphBadgeSize 0.16`、`GraphBadgeDotRadius 0.06`、
 *   `GraphBadgeHIndent 0.03`、`GraphBadgeHSpacing 0.22`、`GraphBadgeVSpacingBelow -0.04`。
 * - `bin/libOPUI.dll` 字符串：`badgeerror` / `NETVIEW_error_badge` / `NETVIEW_error_badge_large`。
 *
 * 度量换算：本仓瓦片名字字号 13px ↔ Houdini `GraphItemNameSize 0.225`（1 单位 ≈ 57.8px）：
 *   dot 直径 = 2×0.06 = 0.12 → 7px；左缩进 = 0.03 → 2px；中心距 = 0.22 → 13px（gap 6px）。
 * 形状/位置：名字在牌右侧（`.alpha-node__tile-name`），徽标行贴名字下方（同名左缘）。
 */
export type HoudiniBadgeKind = 'error' | 'warning' | 'message' | 'comment' | 'locked';

export interface HoudiniBadge {
  kind: HoudiniBadgeKind;
  /** 悬停读到的状态说明（Houdini 里对应 node info / 徽标含义） */
  title: string;
}

export const HOUDINI_BADGE = { dotPx: 7, indentPx: 2, gapPx: 6 } as const;

/** 渲染瓦片名字下方的一行徽标（空数组 = 什么都不画，正常节点零变化）。 */
export function renderNodeTileBadges(
  badges: HoudiniBadge[] | undefined | null,
  onBadgeClick?: ((badge: HoudiniBadge, e: MouseEvent) => void) | null,
): VNode | null {
  if (!badges || !badges.length) return null;
  return h('div', { class: 'alpha-node__tile-badges' }, badges.map((b) => h('span', {
    class: onBadgeClick ? 'alpha-node__tile-badge alpha-node__tile-badge--clickable' : 'alpha-node__tile-badge',
    'data-badge': b.kind,
    title: b.title,
    'aria-label': b.title,
    role: onBadgeClick ? 'button' : 'status',
    onClick: onBadgeClick
      ? (e: MouseEvent) => {
          e.stopPropagation();
          e.preventDefault();
          onBadgeClick(b, e);
        }
      : undefined,
  })));
}
