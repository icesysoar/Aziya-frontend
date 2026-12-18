/**
 * node-port-anchors.ts — 形状表里「带角度的端口锚点」的消费层（Houdini NodeShapes inputs/outputs）
 * ============================================================================
 * 断链背景：node-shapes.generated.ts 的 36 形状里，33 个带 `inputs/outputs`
 * 的 [x, y, angle] 锚点（x=牌内横向位置、y=牌外附着点、angle=连线离开方向），
 * 但 plateGeometry() 只取 polygons/edges，把锚点丢了；渲染层一律走 portLeft()
 * 的「固定 px 等距」→ 锚点数据 0 消费者，形状换了端口位置/角度也不变。
 *
 * 本模块是那批数据的**只读消费层**：按形状取锚点、按角度定位、按形状配数量。
 * 设计约束（沿用本仓承重规则）：
 *   · opt-in：不传 shape / 形状无锚点 → 全回 null，渲染层走原 portLeft()，零视觉变化；
 *   · 数量逐形状配：不同形状锚点数不同（tilted 11 / bone 8 / shop 0），
 *     端口数超过锚点数时多余端口回 null（渲染层回退旧等距），不硬造锚点；
 *   · angle 写进 CSS 变量 --an-port-angle，供连线方向将来消费，本笔不改线几何；
 *   · y 是 Houdini 牌外坐标，不落到 handle 位置（避免点跑出板）。
 */
import { NODE_SHAPES } from './node-shapes.generated.ts'

export interface PortAnchor {
  /** 牌内横向位置 0..1（渲染层换算成百分比 left） */
  x: number
  /** Houdini 原始牌外附着纵坐标（仅存档/将来连线用，不落到 handle 位置） */
  y: number
  /** 连线离开角度（deg）；供 --an-port-angle 消费 */
  angle: number
}

/** 从形状名取该方向锚点；未知形状 / 无锚点形状 → 空数组（绝不抛）。 */
export function portAnchorsOf(shape: unknown, dir: 'input' | 'output'): PortAnchor[] {
  if (typeof shape !== 'string') return []
  const def = (NODE_SHAPES as Record<string, { inputs?: unknown; outputs?: unknown }>)[shape]
  if (!def) return []
  const raw = dir === 'input' ? def.inputs : def.outputs
  if (!Array.isArray(raw)) return []
  const out: PortAnchor[] = []
  for (const a of raw) {
    if (!Array.isArray(a) || a.length < 3) continue
    const [x, y, angle] = a
    if (typeof x !== 'number' || typeof y !== 'number' || typeof angle !== 'number') continue
    out.push({ x, y, angle })
  }
  return out
}

/** 该形状该方向的锚点数（数量逐形状配，不是统一常量）。 */
export function portAnchorCount(shape: unknown, dir: 'input' | 'output'): number {
  return portAnchorsOf(shape, dir).length
}

/**
 * 第 index 个端口（共 total 个）在形状里的锚点；null = 端口序号非法。
 *
 * Houdini 端口规范（2026-12-18 修订，按形状分两路 + 三条例定）：
 *   判据 = 锚点表首尾角度跨度。直边形状（tilted/bone：angle 全 90）走①；
 *   弧形形状（circle/cigar/diamond：angle 沿弧单调变化）走②。
 *   ① **直边 + N≤M：居中连续采样**（保留用户 2026-11 实拍裁定「少输入不挤左边、
 *      2 端口落在牌中 x≈0.42/0.50 而非 0.115/0.19」）：从 M 里居中取连续 N 个
 *      （start = floor((M-N)/2)），端口组围绕牌中心对称。直边的可用区是一整条横线，
 *      居中即铺满这条线的中段，不会挤在一端。
 *   ② **弧形：沿弧插值铺开**（2026-12-18 用户实拍「圆形节点接口没随外观调整、
 *      挤在圆底、两条线同点发出」，红箭头指向弧两端）：端口 i 映射模板参数
 *      t = i·(M-1)/(N-1)，对 [x, y, angle] 逐项插值 —— N≤M 铺满整条弧（N=2 落
 *      弧两端、N=M 逐点对应、N=1 取中点），N>M 压缩在跨度内。锚点表定义的是整条
 *      可用弧，居中取连续几个会把弧上端口挤到中间一小段 —— 这正是圆底那两颗点。
 *      Houdini C++ 实际采样公式未公开，「弧形沿弧铺开 / 直边居中」为对齐实机外观的
 *      推断，如实登记为假设；视觉像不像由用户实机判定。
 *   ③ 形状无锚点表（cop/shop/vop 三形）：回退标准模板（tilted 的 11 锚点通用默认牌），
 *      标准模板是直边 → 走①居中。Houdini 对无表形状仍要摆端口，用通用默认牌是唯一
 *      自洽口径（同上登记为假设）。
 *   未知形状名（不在注册表）→ null（防画布炸，不回模板）。
 */
export function anchorForPort(shape: unknown, dir: 'input' | 'output', index: number, total: number): PortAnchor | null {
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 0) return null
  if (typeof shape !== 'string') return null
  let anchors = portAnchorsOf(shape, dir)
  if (!anchors.length) {
    // 规则③：无表形状回退标准模板；完全未知的形状名（查不到 tilted 也算异常）→ null
    if (!(NODE_SHAPES as Record<string, unknown>)[shape]) return null
    anchors = portAnchorsOf('tilted', dir)
  }
  if (!anchors.length || index < 0 || index >= total) return null
  const M = anchors.length
  if (M === 1) return anchors[0]
  // 判弧：首尾角度跨度 > 1° 视为弧形形状。直边形状 angle 全相等（tilted/bone 全 90/270）。
  const isArc = Math.abs(anchors[0].angle - anchors[M - 1].angle) > 1
  if (!isArc && total <= M) {
    // ① 直边 + 端口少 → 居中连续采样（历史裁定：不挤左边、不铺两端）
    const start = Math.floor((M - total) / 2)
    return anchors[start + index] ?? null
  }
  if (total === 1) {
    // 单端口取中点（N=1 时 t 公式除零，显式取中）
    return anchors[Math.floor((M - 1) / 2)]
  }
  // ② 弧形（任意 N）/ 直边 N>M：沿模板弧插值铺开或压缩，首尾钉在表跨两端
  const t = (index * (M - 1)) / (total - 1)
  const i0 = Math.min(Math.floor(t), M - 2)
  const frac = t - i0
  const a = anchors[i0]
  const b = anchors[i0 + 1]
  const lerp = (u: number, v: number) => u + (v - u) * frac
  return {
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    angle: lerp(a.angle, b.angle),
  }
}

/**
 * 锚点 → Handle 的 CSS 定位片：x → left 百分比、y → top 百分比、angle → --an-port-angle。
 * y 不再只存档（2026-12-18 用户拍板「端口不随形状调整」）：牌外坐标按 uniform 比例
 * （y/0.3 = 牌高占比）落到 top —— 端口悬在形状外，与 Houdini 原版一致
 * （inputs y=-0.085 → 牌上方 28.3% 牌高处；outputs y=0.385 → 牌下方）。
 * 调用方把它展开进 style，与既有 background/borderColor 等并存，互不覆盖。
 */
export function anchorHandleStyle(anchor: PortAnchor): Record<string, string> {
  const topPct = (anchor.y / 0.3) * 100
  return {
    left: `${anchor.x * 100}%`,
    top: `${topPct.toFixed(3)}%`,
    '--an-port-angle': `${anchor.angle}deg`,
  }
}
