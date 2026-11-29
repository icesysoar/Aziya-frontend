/* core-zone-balance.ts — 应用态「默认摆放」的栏归属均衡（2026-11-29 用户裁定）；病情：进入应用状态时，绝大多数板块堆在中栏，左右两栏空着。用户原话；「节点的位置和默认摆放不要全部堆在中间，要改成在左侧栏、右侧栏都有分布；如果节点太多，应该有一个固定的样式，将左侧栏、右侧栏和中间栏统一安排相同的数量」；根因：栏归属的最后一档判据是**画布几何**（`zoneByGeometry`，按中心 x 落在视口；0.4/0.6 分界）。而编排图本来就摆在画布中部 —— 于是所有未声明 zone 的板块全部；判成 center，默认布局就是「全堆中间」。画布坐标是**编排图**的真相，不是**应用页；的真相，拿它决定应用页三栏本来就不成立；现行规则（固定样式，纯函数、可单测、同输入同输出）：① 记录（用户拖过的）—— 权威，直接用；② 能力包声明 `usage.layout.zone` 且非 center —— 用声明（业务语义，如会话列表归左栏）；③ 画布上明确偏到两侧的（中心 x 落在外侧 edgeRatio 带内）—— 认用户的编排意图；④ 其余一律进候选池：按 (y, x, id) 稳定排序，逐个放进**当前数量最少的栏；（平手按 left → center → right 的顺序）。⇒ 三栏数量差恒 ≤ 1 */

export type BalanceZone = 'left' | 'center' | 'right' | 'bottom'

export interface ZoneCandidate {
  id: string
  /** 持久侧车记录（用户拖放后冻结） */
  recorded?: BalanceZone | null
  /** 能力包声明 usage.layout.zone */
  declared?: BalanceZone | null
  /** 画布几何（用于边缘判定与排序） */
  x: number
  y: number
  w?: number
}

export interface BalanceOptions {
  /** 画布/容器宽（px）。≤0 时跳过几何判定，全部进候选池 */
  viewportW: number
  /** 外侧带比例：中心 x < W*edge → 左栏，> W*(1-edge) → 右栏。缺省 0.12 */
  edgeRatio?: number
}

export interface BalanceCounts {
  left: number
  center: number
  right: number
}

export interface BalanceResult {
  /** id → 栏位（含 bottom；不丢任何节点） */
  zones: Map<string, BalanceZone>
  counts: BalanceCounts
  /** 进候选池（被均衡分配）的节点数 */
  balanced: number
}

const COLUMNS: Array<'left' | 'center' | 'right'> = ['left', 'center', 'right']

export function assignBalancedZones(list: ZoneCandidate[], opts: BalanceOptions): BalanceResult {
  const edge = opts.edgeRatio ?? 0.12
  const viewportW = Number(opts.viewportW) > 0 ? Number(opts.viewportW) : 0
  const zones = new Map<string, BalanceZone>()
  const counts: BalanceCounts = { left: 0, center: 0, right: 0 }
  const pool: ZoneCandidate[] = []

  for (const c of list) {
    if (!c || !c.id) continue
    const id = String(c.id)
    if (zones.has(id)) continue

    // ① 记录优先（含 center：用户亲手拖到中栏就该留中栏）
    if (c.recorded && c.recorded !== 'bottom') {
      zones.set(id, c.recorded)
      counts[c.recorded]++
      continue
    }
    if (c.recorded === 'bottom') {
      zones.set(id, 'bottom')
      continue
    }
    // ② 声明（bottom 是钉底语义，不参与三栏均衡）
    if (c.declared === 'bottom') {
      zones.set(id, 'bottom')
      continue
    }
    if (c.declared === 'left' || c.declared === 'right') {
      zones.set(id, c.declared)
      counts[c.declared]++
      continue
    }
    // ③ 画布上明确偏到外侧 → 认编排意图
    if (viewportW > 0) {
      const cx = (Number(c.x) || 0) + (Number(c.w) || 0) / 2
      if (cx < viewportW * edge) {
        zones.set(id, 'left')
        counts.left++
        continue
      }
      if (cx > viewportW * (1 - edge)) {
        zones.set(id, 'right')
        counts.right++
        continue
      }
    }
    // ④ 候选池
    pool.push(c)
  }

  // 固定样式：先按视觉次序（上→下、左→右、id 兜底）稳定排序，再补最少的那一栏
  pool.sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0)
    || (Number(a.x) || 0) - (Number(b.x) || 0)
    || String(a.id).localeCompare(String(b.id)))
  for (const c of pool) {
    let best: 'left' | 'center' | 'right' = COLUMNS[0]
    for (const z of COLUMNS) if (counts[z] < counts[best]) best = z
    zones.set(String(c.id), best)
    counts[best]++
  }

  return { zones, counts, balanced: pool.length }
}
