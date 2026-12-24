/**
 * core-responsive.ts — 节点壳多端适配规范（断点 / 触控 / 验收视口）的唯一定义。
 *
 * 为什么断点不写进 CSS 变量：`@media` / `@container` 的条件里不能用 `var()`，
 * 变量只能写进选择器内部。⇒ 断点数值的唯一真相源放这里（TS 侧可测、窗口层与守卫共用），
 * 样式里出现的页面级宽度断点由 `src/responsive-spec.test.ts` 对照本表把关；
 * 规范正文在 `docs/responsive-spec.md`（同一张表，测试做同步校对）。
 *
 * 桌面外观约束（2026-12-25 用户拍板）：≥1024 桌面档外观 0 改动，只新增 <1024 分支。
 */

/** 页面级断点（视口 / 窗口内容宽，单位 px，DIP）。三档互不重叠且连续。 */
export const BREAKPOINTS = {
  /** Compact 上限：≤639（手机竖屏/横屏） */
  compactMax: 639,
  /** Medium 起点：≥640（平板竖屏/横屏），到 wideMin-1 为止 */
  mediumMin: 640,
  /** Wide 起点：≥1024（桌面，外观保持现状） */
  wideMin: 1024,
} as const

/**
 * 面板级容器查询阈值（@container；沿用参数板/能力板/工作台已实测的档位）。
 * 不要求所有面板立刻对齐，但新写面板级断点应从这里取值。
 */
export const CONTAINER_BREAKPOINTS = {
  panelWide: 520,
  panelMid: 460,
  panelNarrow: 430,
  panelTiny: 360,
} as const

/** 触控最小命中边长（px）：窄屏/粗指针下图标钮可视觉更小，但热区不小于它 */
export const TOUCH_TARGET = 44

/** 验收基准视口（批次 4 截图回归按这张表逐页跑） */
export const BASELINE_VIEWPORTS = [
  { id: 'phone', width: 390, height: 844 },
  { id: 'tablet', width: 768, height: 1024 },
  { id: 'desktop', width: 1180, height: 800 },
] as const

/** 验收底线：小于它不保证可用，窗口最小尺寸也不低于它（工作区本身更小时按工作区夹取） */
export const MIN_VIEWPORT = { width: 360, height: 640 } as const

export type LayoutTier = 'compact' | 'medium' | 'wide'

/** 宽度落在哪一档（唯一判据；CSS 断点与它必须同值） */
export function layoutTierOf(width: number): LayoutTier {
  if (width <= BREAKPOINTS.compactMax) return 'compact'
  if (width < BREAKPOINTS.wideMin) return 'medium'
  return 'wide'
}
