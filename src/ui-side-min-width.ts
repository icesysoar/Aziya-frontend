/**
 * side-min-width.ts — 应用态 dock 侧栏最小可用宽的**纯函数**（F-03 回归锚点）
 * ============================================================================
 * 为什么从 AppDockLayout.vue 抽出来：F-03 的病根是「守卫不满足就静默 return」。
 * 那种写法在组件里既量不到、也测不到 —— 1050 宽下左栏被压成 185px、标题逐字竖排，
 * 但代码「看起来是处理过的」。抽成纯函数后，列权重 → 像素 → 抬侧栏 → 写回同尺度，
 * 每一步都能在单测里给定输入直接断言，不再靠肉眼看截图。
 *
 * ⚠️ 维护契约：任何新增/修改的 `return false` 都必须在
 * src/tests/unit/app-dock-side-min-width.test.ts 里有一条对应用例，
 * 证明它是「形态退化，本来就不该动」而不是「条件写窄了，真实布局被整条跳过」。
 * 已知的合法 return false：
 *   ① 根不是多列分支（全并单组）——没有「侧栏」这个概念；
 *   ② 两列且两侧归属都不明（可能只是中+右）——不猜；
 *   ③ 侧栏已经都 ≥ 220px（没有 deficit）。
 * 历史坑（2026-11-07 复验）：旧实现要求**恰好一条**中列才动手；一列里混着左/中/右
 * 三档时 columnSide 判 mid，「中列不止一条」⇒ 整条静默跳过。现在差额平摊到全部中列。
 * ============================================================================
 */

/** 侧栏最小可用宽（低于这个数，中文标题会逐字竖排） */
export const MIN_SIDE_COL_PX = 220
/** 抬侧栏时中列地板；低于它就不是「让位」而是把中列也弄坏 */
export const MIN_MID_COL_PX = 240

export type DockColumnSide = 'left' | 'right' | 'mid'

/** dockview 序列化节点的最小形状（只读 size / type / data，不依赖 dockview 实例） */
interface DockNodeLike {
  type?: string
  data?: unknown[]
  size?: unknown
  [k: string]: unknown
}

/**
 * 把根列层的侧栏抬到 MIN_SIDE_COL_PX，差额按比例从中列扣（不改中列以外的结构）。
 * @param node      dockview `grid.root`（可能带单子链）
 * @param totalW    当前容器可用宽（px）
 * @param sideOf    一列 → 栏归属（组件传 columnSide，测试传固定表）
 * @returns 是否真的改写了列权重（false = 形态退化或无需调整，见头注三种合法情形）
 */
export function enforceSideMinWidths(
  node: unknown,
  totalW: number,
  sideOf: (col: DockNodeLike, index: number) => DockColumnSide,
): boolean {
  // dockview 快照根常带单子链（branch → [真正的列 branch]）；不拆这层会把整条跳过
  let root = node as DockNodeLike | undefined
  while (root && root.type === 'branch' && Array.isArray(root.data) && root.data.length === 1) {
    root = root.data[0] as DockNodeLike
  }
  if (!root || root.type !== 'branch' || !Array.isArray(root.data) || root.data.length < 2) return false
  const cols = root.data as DockNodeLike[]

  /**
   * ⚠️ dockview 的 `size` 是**相对权重**（toJSON 里常是 <1 的比例，也可能是任意正数），
   * fromJSON 按总和归一。此前把 ≥1 的数当像素、改写时又只改侧栏，归一后中栏被拉爆。
   * 这里统一先换算成本窗像素（raw / Σraw × 容器宽），再写回同尺度的权重。
   */
  const raws = cols.map((c) => Number(c?.size))
  const sumRaw = raws.reduce((a: number, r: number) => a + (Number.isFinite(r) && r > 0 ? r : 0), 0)
  const px = raws.map((r: number) =>
    Number.isFinite(r) && r > 0 && sumRaw > 0 ? (r / sumRaw) * totalW : totalW / cols.length,
  )

  const sides: Array<{ i: number; side: DockColumnSide }> = cols.map((c, i) => ({
    i,
    side: sideOf(c, i),
  }))

  // 复验 F-03（2026-11-07）：一列里混着左/中/右三档时 columnSide 判 mid（并列 = 归属不清），
  // 于是「中列不止一条」——旧实现只在**恰好一条中列**时才动手，遇到这种真实布局就整条静默跳过。
  // 现在不再要求中列唯一：每列各自有地板，差额按「高于地板的余量」比例从其他列扣。
  let midIdx = sides.filter((s) => s.side === 'mid').map((s) => s.i)
  if (midIdx.length === cols.length) {
    // 完全没有侧票（老的 ui.appLayout 没带 __aziyaZones ⇒ 全列按声明判 mid）时按列几何兜底：
    // 三列及以上第一列=左、最后一列=右；两列不猜（可能只是中+右）。
    if (cols.length < 3) return false
    sides[0].side = 'left'
    sides[cols.length - 1].side = 'right'
    midIdx = sides.filter((s) => s.side === 'mid').map((s) => s.i)
  }

  // 地板：侧栏 220；中列 240（没有中列时，多出来的侧栏自己也能当donor，地板仍是 220）
  const floor = cols.map((_, i) => (sides[i].side === 'mid' && midIdx.length ? MIN_MID_COL_PX : MIN_SIDE_COL_PX))
  const desired = px.map((p, i) => Math.max(p, floor[i]))
  let sumDesired = desired.reduce((a, b) => a + b, 0)

  if (sumDesired > totalW) {
    // 地板总和已经超过本窗宽：只从「高于地板」的列里按余量比例扣；余量不够就无解（交回 dockview 原样）
    const over = sumDesired - totalW
    const spare = desired.reduce((a, d, i) => a + Math.max(0, d - floor[i]), 0)
    if (spare <= 0) return false
    for (let i = 0; i < desired.length; i += 1) {
      const s = Math.max(0, desired[i] - floor[i])
      desired[i] -= over * (s / spare)
    }
    sumDesired = desired.reduce((a, b) => a + b, 0)
  } else if (sumDesired < totalW) {
    // 有富余：按原权重把富余分回去（侧栏可以比地板更宽，不硬钉在 220）
    const surplus = totalW - sumDesired
    const base = px.reduce((a, b) => a + b, 0)
    for (let i = 0; i < desired.length; i += 1) {
      desired[i] += base > 0 ? surplus * (px[i] / base) : surplus / desired.length
    }
    sumDesired = desired.reduce((a, b) => a + b, 0)
  }

  // 没有实际变化就不写回（避免无谓地把 viewportReflow 置 true、误判成视口重排）
  const changed = desired.some((d, i) => Math.abs(d - px[i]) > 0.5)
  if (!changed) return false
  const sum = sumDesired > 0 ? sumDesired : 1
  cols.forEach((c, i) => { c.size = desired[i] / sum })
  return true
}

/** 归一后的列像素宽（测试/取证用；与 enforce 写回的权重同尺） */
export function columnWidthsPx(node: unknown, totalW: number): number[] {
  let root = node as DockNodeLike | undefined
  while (root && root.type === 'branch' && Array.isArray(root.data) && root.data.length === 1) {
    root = root.data[0] as DockNodeLike
  }
  const cols = Array.isArray(root?.data) ? (root!.data as DockNodeLike[]) : []
  const raws = cols.map((c) => Number(c?.size))
  const sumRaw = raws.reduce((a: number, r: number) => a + (Number.isFinite(r) && r > 0 ? r : 0), 0)
  if (!sumRaw) return []
  return raws.map((r) => ((Number.isFinite(r) && r > 0 ? r : 0) / sumRaw) * totalW)
}
