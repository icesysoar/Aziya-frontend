// canvas-geometry.ts — 画布坐标几何纯函数 (platform-02-6 / W7.2 抽取)
// ============================================================================
// 职责：把 CanvasPanel 里的坐标换算/几何运算抽为无副作用纯函数，便于单测与复用。
//   - screenToFlow       屏幕(client)坐标 → vue-flow 画布流坐标（减容器左上角、减平移、除以缩放）
//   - minimapClickToFlow 小地图点击坐标 → vue-flow 画布流坐标（含 scale 缩放 + offset 平移）
// 纪律：只搬运算、不改行为；调用方保持原偏移/缩放语义。
// ============================================================================

export interface CanvasPoint {
  x: number
  y: number
}

/** vue-flow 视口（flowViewport 那份：{x, y, zoom}） */
export interface ViewportLike {
  x?: number
  y?: number
  zoom?: number
}

/** 元素 getBoundingClientRect() 里用得上的那两格 */
export interface RectLike {
  left?: number
  top?: number
}

/**
 * 屏幕(client)坐标 → 画布流坐标：**减容器左上角、减平移量、再除以缩放**。
 *
 * 与库内那一份同式（@vue-flow/core 1.48 useViewportHelper.screenToFlowCoordinate：
 * 先减 `vueFlowRef.getBoundingClientRect()` 的左上角，再走 pointToRendererPoint(corrected, viewport)）。
 * 之所以自己留一份而不直接调库：库那份在 `vueFlowRef` 未就绪时**返回 {0,0}** ——
 * 表现是新节点静默落在画布左上角，用户读成「粘贴没反应」，而这一份的失败模式是
 * 拿到什么数就回什么数（缺 rect 按 0、缺 zoom 按 1），既能在实例未就绪时兜住，也能锁。
 *
 * 旧的 screenToCanvas（只减硬编码 280/60，不除 zoom、不读容器）就是「拖到哪儿都落同一个点」的
 * 根因：缩放 0.2–2.5 之间它每次都差一个 zoom 倍，而 280/60 只在「侧栏默认宽 + 顶栏默认高」下对。
 */
export function screenToFlow(
  clientX: number,
  clientY: number,
  rect: RectLike | null | undefined,
  vp: ViewportLike | null | undefined,
): CanvasPoint {
  const zoom = vp?.zoom && vp.zoom > 0 ? vp.zoom : 1
  return {
    x: (clientX - (rect?.left ?? 0) - (vp?.x ?? 0)) / zoom,
    y: (clientY - (rect?.top ?? 0) - (vp?.y ?? 0)) / zoom,
  }
}

export interface MinimapRect {
  left: number
  top: number
}

export interface MinimapTransform {
  offsetX: number
  offsetY: number
  scale: number
}

/**
 * 小地图点击 → vue-flow 画布流坐标。
 * @param rect 小地图元素 getBoundingClientRect()（此处仅用 left/top）
 * @param t 小地图 transform（scale 不得为 0）
 */
export function minimapClickToFlow(
  clientX: number,
  clientY: number,
  rect: MinimapRect,
  { offsetX, offsetY, scale }: MinimapTransform,
): { flowX: number; flowY: number } {
  const sx = clientX - rect.left
  const sy = clientY - rect.top
  if (!scale) return { flowX: 0, flowY: 0 }
  return {
    flowX: (sx - offsetX) / scale,
    flowY: (sy - offsetY) / scale,
  }
}

/** 点阵一格的间距，单位是**画布坐标**（不是屏幕像素）—— CSS 那份 background-size 吃这个数 */
export const GRID_GAP = 24
/** 点的半径下限：缩到很小时不许被算成 0（0 半径 = 点阵整层消失，读起来像"网格被关了"） */
const GRID_DOT_MIN_R = 0.5

/**
 * 画布点阵怎么摆（用户 2026-10-07：「背景的点可以浅一点，然后**跟随我们缩放**，
 * 而不是现在跟壁纸一样」）。
 *
 * 病灶：`.alpha-flow-grid` 那两层 radial-gradient 的 `background-size: 24px` 与
 * `background-position: 0 0, 12px 12px` 全是**写死的屏幕像素**，而这个 div 住在
 * `.vue-flow` 容器里、不在被 transform 的那层（`.vue-flow__viewport`）里
 * ⇒ 缩放与平移时点阵一动不动，看上去就是画布后面贴了一张壁纸。
 *
 * 改法：把视口那三个数换算成点阵自己的四个 CSS 变量交下去（判据只在这一处，
 * CSS 只负责读）。vue-flow 内置的 `<Background>` 走的是同一件事的另一半实现
 * （SVG pattern + patternTransform），我们这层是 CSS 渐变，所以换算得自己做。
 *
 * @param vp vue-flow 的 viewport：{x, y} = 画布原点落在屏幕哪儿，zoom = 缩放
 */
export function flowGridStyle(vp: ViewportLike): Record<string, string> {
  // 缺省与 0 都退回 1：首帧还没收到 viewport 事件时按 1:1 摆（不是"没有点阵"）
  const z = Math.max(0.05, Number(vp?.zoom) || 1)
  const gap = GRID_GAP * z
  const r = Math.max(GRID_DOT_MIN_R, z)
  const x = Number(vp?.x) || 0
  const y = Number(vp?.y) || 0
  return {
    '--an-grid-gap': `${gap}px`,
    '--an-grid-dot-r': `${r}px`,
    '--an-grid-x': `${x}px`,
    '--an-grid-y': `${y}px`,
  }
}
