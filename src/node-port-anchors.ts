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
 * Houdini 端口分布规范（2026-12-19 实测定稿，统一一条公式，不再按形状分叉）：
 *   · 满配导轨 = NodeShapes/*.json 的 inputs/outputs 锚点序列（M 格，x/y/angle 连续曲线）。
 *   · N 个端口把整条导轨等分成 N 段、每段中点放一个口（半格内缩，两端各留半格）：
 *       t(i) = (i + 0.5) / N × (M - 1)，i = 0..N-1；相邻锚点间对 x/y/angle 一起线性插值。
 *     N=1 → 导轨中点 (M-1)/2；N=M → 每格外缩半格（首尾距导轨端半格）。
 *   · 实测依据（真 Houdini 21.0.440 isooffset/circle 截图，用户 2026-12-19 提供）：
 *     2 个输入口 + 1 个输出口三点与公式预测逐点 0.0px 误差（相似变换拟合 s=199.8px/单位，
 *     圆心 (0.4951,0.1564)）；对照：旧「端点铺开 t=i(M-1)/(N-1)」三点误差 ±21px（圆点被甩到两侧
 *     弧端，即用户上一轮报的「间距很大」）；旧「直边居中取格」两口只差一格（21px），
 *     与 Houdini 圆形节点实拍不符（用户本轮报「还是有差别」）。故两路全部撤回，统一本公式；
 *     直边/弧形同一分布，x/y/angle 取对应锚点曲线插值（直边 y/angle 恒定，结果仍是横排等距）。
 *   · 形状无锚点表（cop/shop/vop）：回退标准模板（tilted 11 格导轨，同公式）。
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
  // Houdini 实测定稿：N 段等分导轨，端口落每段中点（两端半格内缩）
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
  const topPct = (anchor.y / 0.3) * 100
  return {
    left: `${anchor.x * 100}%`,
    top: `${topPct.toFixed(3)}%`,
    '--an-port-angle': `${anchor.angle}deg`,
  }
}
