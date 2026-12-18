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
 * Houdini 端口规范（2026-12-19 修订，统一一条规则；撤回 12-18 的「直边居中连续取格 /
 * 弧形铺满整条弧」两套推断 —— 那两套造成偶数口整组偏左、弧形两口被拉到弧两端）：
 *   · Houdini NodeShapes/*.json 只给一条「满配锚点导轨」：x/y/angle 逐格列出（rect/tilted
 *     11 格、bone 8 格、circle/diamond 10 格），等距排布（直边 pitch 0.081 牌宽）。
 *     导轨首尾对称、中点 = 牌中线（tilted 首 0.095 尾 0.9051 → 中点 0.5）。
 *   · JSON 没有写「端口数 N < 满配格数 M 时怎么取」。本实现取唯一的对称口径：
 *     **沿导轨以固定节距（一格）居中取 N 个**，位置按浮点格号在相邻锚点间线性插值
 *     （x、y、angle 一起插值）——
 *       pos(i) = (M-1)/2 + (i - (N-1)/2)，i = 0..N-1（N ≤ M）；
 *     N > M 时整组在导轨全跨内均匀压缩：pos(i) = i·(M-1)/(N-1)（首尾即导轨两端）。
 *     直线校验：2 端口落 0.4595 / 0.5405（牌中心 0.5 两侧各半格），3 端口落 0.419/0.5/0.581，
 *     N=M 逐格对应 —— 导轨本身就是 N=M 时的这组位置，故该式与导轨数据自洽。
 *     弧形校验：circle 2 端口落 0.4578/0.5393（圆底弧中点两侧各一格），节距与满配一致；
 *     不再把 2 口拉到 0.185/0.8088（旧「铺满整弧」口径，实测间距 165–215px）。
 *     登记为推断（非 Houdini 公开公式），但无左右偏置、各形状同一节距口径。
 *   · 形状无锚点表（cop/shop/vop）：回退标准模板（tilted 11 格导轨），同规则居中。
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
  const center = (M - 1) / 2
  if (total > M) {
    // 超满配：整组在导轨全跨内等分压缩，首尾贴导轨两端
    return sampleRail(anchors, (index * (M - 1)) / (total - 1))
  }
  // N ≤ M：固定节距（一格）居中，偶数口在牌两侧对称落半格，不再偏左
  return sampleRail(anchors, center + (index - (total - 1) / 2))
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
