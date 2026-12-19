/**
 * node-plate-cuts.ts — 牌面分割线推导（Houdini 原版算法）。
 * ============================================================================
 * 原版怎么画分割线（2026-12-18 取证定案）：
 *   Houdini NodeShapes/*.json 的 flags 只有 `outline`（15/36 另带显式 `edge`），
 *   分割线**不是存出来的数据**，是渲染时把每个旗标多边形「不落在外轮廓上」的
 *   边界边描出来。本机 Python 原型在 15 个显式 edge 形状上 15/15 全覆盖
 *   （0 遗漏）⇒ 内边界规则 = Houdini 原算法；官方 help 截图 zoom-mountain
 *   （tilted）实数 4 条斜线与规则去重后 4 条精确吻合。
 *
 * 判据：一条边 (a,b) 是分割线 ⇔ 边中点到外轮廓折线的距离 > EPS。
 *   - 落在轮廓上的边（旗标外缘）→ 跳过（轮廓本身已描）；
 *   - 其余（相邻旗共享边、旗与图标区之间的边、circle 的径向边界）
 *     → 全部描出，端点去重（相邻旗共享边两旗都登记，只画一条）。
 *
 * 旧实现（gen-node-shapes.ts 的 deriveSeparators 邻接启发式）已退役：
 *   它在弧形形状上选错边 —— cigar/burst/cloud 的中间「切线」退化成
 *   0.015~0.04 长的小段（画在鼓包弧线上），null/shop/vop/circle 缺线
 *   （2026-12-18 用户实拍「分割线很多都是缺的」的根因）。
 * ============================================================================
 */
export type PlatePt = readonly [number, number]

/** 内边界判据：边中点到外轮廓折线的距离超过它才算分割线。 */
export const PLATE_CUT_EPS = 2e-3

/** 两点距离 */
function dist(a: PlatePt, b: PlatePt): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

/** 点 p 到线段 ab 的最短距离 */
function segDist(p: PlatePt, a: PlatePt, b: PlatePt): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  if (l2 === 0) return dist(p, a)
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** 多边形的闭合边序列（末点连回首点） */
function* polyEdges(poly: ReadonlyArray<PlatePt>): Generator<[PlatePt, PlatePt]> {
  const n = poly.length
  for (let i = 0; i < n; i++) yield [poly[i], poly[(i + 1) % n]]
}

/** 切线无序端点键：同一条边正反两遍登记（相邻旗共享边 / 原版自身重复）只算一条 */
function cutKey(a: PlatePt, b: PlatePt): string {
  const ka = `${Math.round(a[0] * 1e4)},${Math.round(a[1] * 1e4)}`
  const kb = `${Math.round(b[0] * 1e4)},${Math.round(b[1] * 1e4)}`
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

/**
 * 推导牌面分割线：每个旗标多边形不落在外轮廓上的边界边，端点去重。
 * @param polygons 旗标多边形（归一坐标，y=0 在顶）
 * @param outline  形状外轮廓（同一坐标系）
 */
export function interiorCuts(
  polygons: ReadonlyArray<ReadonlyArray<PlatePt>>,
  outline: ReadonlyArray<PlatePt>,
): Array<[PlatePt, PlatePt]> {
  const oEdges = [...polyEdges(outline)]
  const seen = new Set<string>()
  const cuts: Array<[PlatePt, PlatePt]> = []
  for (const poly of polygons) {
    for (const [a, b] of polyEdges(poly)) {
      const m: PlatePt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      let dmin = Infinity
      for (const [c, d] of oEdges) dmin = Math.min(dmin, segDist(m, c, d))
      if (dmin <= PLATE_CUT_EPS) continue
      const k = cutKey(a, b)
      if (seen.has(k)) continue
      seen.add(k)
      cuts.push([a, b])
    }
  }
  return cuts
}
