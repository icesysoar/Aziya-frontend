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
 * 第 index 个端口（共 total 个）在形状里的锚点；null = 形状没有对应锚点，
 * 渲染层据此回退旧 portLeft() 等距逻辑。
 *
 * 居中采样：形状锚点数 M 通常多于节点真实端口数 N（如 tilted 11 锚点 / load-image 2 输入）。
 * 若直接取前 N 个，端口全挤在牌左侧；按 Houdini「端口组围绕牌中心对称」的口径，
 * 从 M 个锚点里居中取连续的 N 个（start = floor((M-N)/2)），少端口也能对称落在牌中。
 * 端口数超过锚点数（N>M）时多余端口回 null（渲染层回退旧等距），不硬造锚点。
 */
export function anchorForPort(shape: unknown, dir: 'input' | 'output', index: number, total: number): PortAnchor | null {
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 0) return null
  const anchors = portAnchorsOf(shape, dir)
  if (!anchors.length || index < 0 || index >= total) return null
  if (total > anchors.length) return null
  const start = Math.floor((anchors.length - total) / 2)
  return anchors[start + index] ?? null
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
