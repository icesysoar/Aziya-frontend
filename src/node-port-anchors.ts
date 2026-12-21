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
 * Houdini 端口分布规范（2026-12-19 改版，用户拍板「原版写死锚点什么样我们就什么样」）：
 *   · Houdini 的 NodeShapes/*.json 把每个形状的 inputs/outputs 锚点**逐个写死**
 *     （rect 11 / squared 4 / bone 8 / circle 10 …），x/y/angle 连同法线角一起存。
 *     锚点数量 = 该形状满配端口数；端口位置不是运行时公式算的。
 *   · N ≤ M（正常情形）：从 M 个写死锚点里**等距取整数索引**，绝不插值：
 *       j(i) = floor((i + 0.5) × M / N)，i = 0..N-1；端口直接返回 anchors[j]，
 *       x/y/angle 全是 JSON 原值。
 *     - N=M 恒等 j=i ⇒ 端口正好落在每一个原版锚点上（内在一致性铁证）；
 *     - N=1 取中间格；N=2 取中心两侧对称格（circle → in[2]/in[7]，与 isooffset 实拍最优整数解一致）；
 *     - 全程对称（首尾锚点关于导轨中点对称）、单调不减。
 *   · N > M（端口多于锚点，原版不会发生，仅兜底）：沿锚点导轨线性插值压缩，
 *     t(i) = (i + 0.5) / N × (M - 1)，避免端口跑出导轨、连线落点全挤在中心。
 *   · 撤回的旧口径（均属拟合，非原版）：
 *     - t=(i+0.5)/N×(M-1) 用于 N≤M：N=M 时首尾内缩半格（squared 首锚点差 0.1013 = 10% 板宽），
 *       端口对不上写死锚点；所谓「0px 误差」是 4 自由度拟合 3 点的过拟合，不成立。
 *     - 端点铺开 t=i(M-1)/(N-1)：间距过大（用户报「间距变得很大」）。
 *     - 直边居中取相邻格：两口只差一格（用户报「偏左/有差别」）。
 *   · 形状无锚点表（cop/shop/vop）：回退标准模板（tilted 锚点表，同规则）。
 *   · 未知形状名（不在注册表）→ null（防画布炸，不回模板）。
 */
function sampleRail(anchors: PortAnchor[], pos: number): PortAnchor {
  const last = anchors.length - 1
  const p = Math.min(Math.max(pos, 0), last)
  const i0 = Math.min(Math.floor(p), Math.max(last - 1, 0))
  const frac = p - i0
  const a = anchors[i0]
  if (frac <= 0 || i0 >= last) return a
  const b = anchors[i0 + 1]
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
    angle: a.angle + (b.angle - a.angle) * frac,
  }
}

export function anchorForPort(shape: unknown, dir: 'input' | 'output', index: number, total: number): PortAnchor | null {
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 0) return null
  if (typeof shape !== 'string') return null
  let anchors = portAnchorsOf(shape, dir)
  if (!anchors.length) {
    // 无表形状回退标准模板；完全未知的形状名（查不到 tilted 也算异常）→ null
    if (!(NODE_SHAPES as Record<string, unknown>)[shape]) return null
    anchors = portAnchorsOf('tilted', dir)
  }
  if (!anchors.length || index < 0 || index >= total) return null
  const M = anchors.length
  if (M === 1) return anchors[0]
  if (total <= M) {
    // N≤M：等距取整数锚点，端口落在 Houdini 写死的原版位置（x/y/angle 全是 JSON 原值）
    const j = Math.min(Math.floor(((index + 0.5) * M) / total), M - 1)
    return anchors[j]
  }
  // N>M：端口多于锚点（原版不会发生），沿导轨插值压缩兜底
  return sampleRail(anchors, ((index + 0.5) / total) * (M - 1))
}

/**
 * 锚点 → Handle 的 CSS 定位片：x → left 百分比、y → top 百分比、angle → --an-port-angle。
 * y 不再只存档（2026-12-18 用户拍板「端口不随形状调整」）：牌外坐标按 uniform 比例
 * （y/0.3 = 牌高占比）落到 top —— 端口悬在形状外，与 Houdini 原版一致
 * （inputs y=-0.085 → 牌上方 28.3% 牌高处；outputs y=0.385 → 牌下方）。
 * 调用方把它展开进 style，与既有 background/borderColor 等并存，互不覆盖。
 */
export function anchorHandleStyle(anchor: PortAnchor): Record<string, string> {
  const topPct = `${((anchor.y / 0.3) * 100).toFixed(3)}%`
  return {
    left: `${anchor.x * 100}%`,
    top: topPct,
    // CSS 定位实际读 --an-anchor-top（覆层内圆心落位，见 alpha-node-layout-fix.css 锚点规则）；top 保留同值存档
    '--an-anchor-top': topPct,
    '--an-port-angle': `${anchor.angle}deg`,
  }
}
