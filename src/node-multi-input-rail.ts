/**
 * node-multi-input-rail.ts — Houdini multi-input「长条接口」纯逻辑层（票05 + 弯曲对齐续票）。
 *
 * 原版机制（SideFX 论坛 topic/40854 + opwire 文档）：
 *   · 节点声明多输入（merge）时，输入口不是一颗颗分开的点，而是**一颗横跨牌顶的长条**；
 *   · 多条入线都连在这条长条上，按连接顺序在长条上从左到右落位（inputs filled consecutively）；
 *   · 下方白框逐行列出输入及顺序（数据源见 merge-input-list.ts，二者共用同一份边序）。
 *
 * 续票（2026-12-21「继续对齐原版—接口」）：长条不是硬直横杆，而是**跟着形状的输入锚点弧走**
 *   （用户早前口径：「接口会跟着节点的样式弯曲或者拉直」）——几何全部由形状表 inputs 锚点 (x,y) 派生：
 *   · 跨度 = 锚点 x 范围（cigar → 0.1004..0.9131）；
 *   · 弧线 = 锚点 (x,y) 折线，牌坐标 y∈0..0.3（cigar 中央 -0.12 最高、两端 -0.0568 低 → 上拱弧；
 *     bone 等 y 全等 → 退化成水平直线，无特判）；
 *   · 槽位第 i / N 条 = 跨度内 (i+1)/(N+1)，y 沿弧线插值；
 *   · handle 盒 = 弧的包围带（CSS 变量 --an-rail-left/span/top/bottom），可见条由 handle 内 svg path 画。
 */
import { portAnchorsOf } from './node-port-anchors.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { getPortCardinality, parsePortName } from './node-port-types.ts'
import { inputEdgesForPort } from './merge-input-list.ts'
import { angleToNormal } from './node-wire-angle.ts'

export interface RailSpan {
  xMin: number
  xMax: number
}

const DEFAULT_SPAN: RailSpan = { xMin: 0.1, xMax: 0.9 }
/** 牌坐标高度单位（形状 viewBox 恒 "0 0 1 0.3"）；锚点 y 同此坐标系。 */
const PLATE_H = 0.3
/** 长条厚 9.9px（= 2 × GraphConnectorRadius 0.045 × 牌宽 110，与单点接口同一枚令牌）的一半：
 *  直线锚点退化成水平条时上下各让出的 px。 */
export const RAIL_HALF_PX = 4.95

const r3 = (n: number) => String(Math.round(n * 1000) / 1000)

/** 长条在牌内坐标（x∈0..1 相对牌宽）的跨度：由形状输入锚点的 x 范围派生。 */
export function inputRailSpan(shape: unknown): RailSpan {
  const anchors = portAnchorsOf(shape, 'input')
  if (anchors.length >= 2) {
    let xMin = Infinity
    let xMax = -Infinity
    for (const a of anchors) {
      if (a.x < xMin) xMin = a.x
      if (a.x > xMax) xMax = a.x
    }
    if (xMax - xMin > 0.2) return { xMin, xMax }
  }
  return { ...DEFAULT_SPAN }
}

export function inputRailCenterX(shape: unknown): number {
  const s = inputRailSpan(shape)
  return (s.xMin + s.xMax) / 2
}

export interface RailCurvePoint {
  x: number
  y: number
}

export interface InputRailCurve {
  xMin: number
  xMax: number
  /** 锚点 y 极值（牌坐标，yMin 数值最小 = 画面上最高点） */
  yMin: number
  yMax: number
  /** 锚点 y 全等 → 水平直线（bone / 直边形状）；否则随形状弯 */
  straight: boolean
  /** 跨度内锚点，按 x 升序 */
  points: RailCurvePoint[]
  /** svg path，viewBox 0 0 100 100（x=弧跨度%，y=包围带%），供 handle 内曲线画 */
  d: string
}

/**
 * 长条弧线：取形状 inputs 锚点（跨度内）按 x 升序的 (x,y) 折线。
 * 锚点不足（无形状表/未知形状）→ null（调用方回退水平条，不抛）。
 */
export function inputRailCurve(shape: unknown): InputRailCurve | null {
  const anchors = portAnchorsOf(shape, 'input')
    .filter((a) => Number.isFinite(a.x) && Number.isFinite(a.y))
    .sort((a, b) => a.x - b.x)
  if (anchors.length < 2) return null
  const span = inputRailSpan(shape)
  let pts: RailCurvePoint[] = anchors
    .filter((a) => a.x >= span.xMin - 1e-6 && a.x <= span.xMax + 1e-6)
    .map((a) => ({ x: a.x, y: a.y }))
  if (pts.length < 2) {
    // 锚点没落在派生跨度内（跨度回退默认值）：取全锚点平均 y 拉一条直线，不硬造弧
    const yAvg = anchors.reduce((s, a) => s + a.y, 0) / anchors.length
    pts = [{ x: span.xMin, y: yAvg }, { x: span.xMax, y: yAvg }]
  }
  const yMin = Math.min(...pts.map((p) => p.y))
  const yMax = Math.max(...pts.map((p) => p.y))
  const straight = yMax - yMin < 1e-6
  const w = span.xMax - span.xMin
  const h = yMax - yMin
  const d = pts.map((p, i) => {
    const u = w > 1e-9 ? ((p.x - span.xMin) / w) * 100 : 0
    const v = straight || h < 1e-9 ? 50 : ((p.y - yMin) / h) * 100
    return `${i === 0 ? 'M' : 'L'}${r3(u)},${r3(v)}`
  }).join(' ')
  return { xMin: span.xMin, xMax: span.xMax, yMin, yMax, straight, points: pts, d }
}

/** 曲线 path（viewBox 0 0 100 100）；无锚点数据 → null。 */
export function multiInputRailCurvePath(shape: unknown): string | null {
  const c = inputRailCurve(shape)
  return c ? c.d : null
}

/** 槽位比例 f（0..1 沿跨度）处的牌坐标 y（沿锚点折线线性插值）；无曲线 → null。 */
export function railYAtFraction(shape: unknown, fraction: number): number | null {
  const c = inputRailCurve(shape)
  if (!c) return null
  const pts = c.points
  const f = Number.isFinite(fraction) ? Math.min(Math.max(fraction, 0), 1) : 0.5
  const x = c.xMin + (c.xMax - c.xMin) * f
  if (x <= pts[0].x) return pts[0].y
  const last = pts[pts.length - 1]
  if (x >= last.x) return last.y
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    if (x <= b.x) {
      const dx = b.x - a.x
      const t = dx > 1e-12 ? (x - a.x) / dx : 0
      return a.y + (b.y - a.y) * t
    }
  }
  return last.y
}

/**
 * 长条 handle 的内联样式（CSS 变量，由 .alpha-node__handle--multi-rail 规则消费）：
 *   · left/span = 锚点 x 跨度；top/bottom = 锚点弧 y 极值映射（牌坐标 y/0.3×100%，含 9.9px 条厚让位）；
 *   · 直线锚点形状、或无曲线数据 → 上下沿各让 RAIL_HALF_PX，得到 9.9px 居中的水平条（旧行为等价）。
 */
export function multiInputRailHandleStyle(shape: unknown): Record<string, string> {
  const s = inputRailSpan(shape)
  const span = ((s.xMax - s.xMin) * 100).toFixed(3)
  const base: Record<string, string> = {
    '--an-rail-left': `${(s.xMin * 100).toFixed(3)}%`,
    '--an-rail-span': `${span}%`,
    '--an-rail-width': `${span}%`,
  }
  const c = inputRailCurve(shape)
  if (!c) {
    return { ...base, '--an-rail-top': `calc(0% - ${RAIL_HALF_PX}px)`, '--an-rail-bottom': `calc(100% - ${RAIL_HALF_PX}px)` }
  }
  const topPct = ((c.yMin / PLATE_H) * 100).toFixed(3)
  const bottomPct = ((1 - c.yMax / PLATE_H) * 100).toFixed(3)
  if (c.straight) {
    return {
      ...base,
      '--an-rail-top': `calc(${topPct}% - ${RAIL_HALF_PX}px)`,
      '--an-rail-bottom': `calc(${bottomPct}% - ${RAIL_HALF_PX}px)`,
    }
  }
  return { ...base, '--an-rail-top': `${topPct}%`, '--an-rail-bottom': `${bottomPct}%` }
}

/** 第 index 条（共 total 条）在长条上的槽位比例（0..1，沿跨度）。无效入参回落 0.5。 */
export function railSlotFraction(index: number, total: number): number {
  const n = Number.isFinite(total) ? Math.floor(total) : 0
  if (n <= 0) return 0.5
  const i = Math.min(Math.max(Number.isFinite(index) ? Math.floor(index) : 0, 0), n - 1)
  return (i + 1) / (n + 1)
}

/** 第 index 条在牌内坐标的 x 位置；越界夹取，不抛。 */
export function railSlotX(shape: unknown, index: number, total: number): number {
  const s = inputRailSpan(shape)
  return s.xMin + (s.xMax - s.xMin) * railSlotFraction(index, total)
}

/** 相对长条中心的 px 偏移（边端点 = handle 中心 x + 本值）。 */
export function railOffsetPx(shape: unknown, index: number, total: number, nodeWidth: number): number {
  const w = Number.isFinite(nodeWidth) && nodeWidth > 0 ? nodeWidth : 0
  return (railSlotX(shape, index, total) - inputRailCenterX(shape)) * w
}

/**
 * 槽位沿弧的纵向偏移：y 端点 = VueFlow 给的 baseY（实测 = 长条 handle 盒**上沿**）+ 本值。
 * 盒上沿对应锚点弧最高点 yMin，曲线第 f 处相对上沿 = (yAt - yMin)；牌坐标与牌宽同尺度 → × 牌宽得 px
 * （覆层高 = 0.3×牌宽，y/0.3×0.3W = y×W）→ 端点正好落在可见曲线上。
 */
export function railYOffsetPx(shape: unknown, index: number, total: number, nodeWidth: number): number {
  const c = inputRailCurve(shape)
  if (!c) return 0
  const w = Number.isFinite(nodeWidth) && nodeWidth > 0 ? nodeWidth : 0
  const y = railYAtFraction(shape, railSlotFraction(index, total))
  return ((y == null ? c.yMin : y) - c.yMin) * w
}

/**
 * 第 index 条入线落在长条槽位处、原版锚点法线的角度（deg）。
 * 真源 = 形状表 inputs 锚点的 [x,y,angle]（cigar 102.6°→75.24°）：槽位比例 f 对应的 x 处
 * 在相邻锚点间按 x 线性插值角度。无锚点 → null（调用方回退四方向）。
 */
export function railSlotAngle(shape: unknown, index: number, total: number): number | null {
  const anchors = portAnchorsOf(shape, 'input')
    .filter((a) => Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.angle))
    .sort((a, b) => a.x - b.x)
  if (!anchors.length) return null
  if (anchors.length === 1) return anchors[0].angle
  const span = inputRailSpan(shape)
  const x = span.xMin + (span.xMax - span.xMin) * railSlotFraction(index, total)
  if (x <= anchors[0].x) return anchors[0].angle
  const last = anchors[anchors.length - 1]
  if (x >= last.x) return last.angle
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i]
    const b = anchors[i + 1]
    if (x <= b.x) {
      const dx = b.x - a.x
      const t = dx > 1e-12 ? (x - a.x) / dx : 0
      return a.angle + (b.angle - a.angle) * t
    }
  }
  return last.angle
}

/** 第 index 条入线在该槽位的屏幕外法线（单位向量）；无锚点角度 → null。 */
export function railSlotNormal(shape: unknown, index: number, total: number): { x: number; y: number } | null {
  return angleToNormal(railSlotAngle(shape, index, total))
}

/** 该输入端口是否声明为 multi-input（port_cardinality[name] === 'multiple'）。 */export function isMultiInputPort(def: unknown, handleId: unknown): boolean {
  const portName = parsePortName(String(handleId ?? ''))
  if (!portName) return false
  return getPortCardinality(def, portName) === 'multiple'
}

export interface RailTargetParams {
  targetNode: any
  targetDef: unknown
  targetHandle: unknown
  edgeId: unknown
  edges: unknown
  /** VueFlow 给的目标端点（长条 handle 盒中心） */
  baseX: number
  baseY: number
}

export interface RailTarget {
  x: number
  y: number
  index: number
  total: number
  /** 目标节点的形状名（法线按该形状锚点角度取） */
  shape: string
}

/**
 * 从长条口**拖出**时预览的起点：长条 handle 盒很小（弧的包围带），盒中心比可见弧低
 * 半个接口直径（真机量到 4.95px：盒上沿 flow y=167.88、盒中心 172.83）。
 * 起点必须与可见长条中心同点，否则线从条下方冒出来。baseX/baseY = VueFlow 给的盒上沿点。
 * 非弯曲形状（bone 直条）时 railYOffsetPx=0，起点仍在盒上沿 = 可见直条中心。
 */
export function railCenterAnchor(p: {
  baseX: number
  baseY: number
  shape: unknown
  nodeWidth: number
}): { x: number; y: number } {
  return {
    x: p.baseX + railOffsetPx(p.shape, 0, 1, p.nodeWidth),
    y: p.baseY + railYOffsetPx(p.shape, 0, 1, p.nodeWidth),
  }
}

/**
 * 拖拽预览用：正在拖的这条边还没进边表，按「已有入边数」推出它会占的槽位（index = 现有条数，
 * total = 现有条数 + 1），落点与松手后 railTargetForEdge 算出的**同一颗槽位**一致。
 * 这样预览终点贴弧、与连好后的边不跳（真机 before：预览盒中心 y=111.38、连好 y=107.88，跳 3.5px）。
 * 非 multi-input / 端口找不到 → null（调用方按普通圆心处理，零变化）。
 */
export function railPreviewTarget(p: {
  targetNode: any
  targetDef: unknown
  targetHandle: unknown
  edges: unknown
  baseX: number
  baseY: number
}): RailTarget | null {
  if (!p || !p.targetNode || !isMultiInputPort(p.targetDef, p.targetHandle)) return null
  const portName = parsePortName(String(p.targetHandle ?? ''))
  if (!portName) return null
  const count = inputEdgesForPort(p.edges, String(p.targetNode.id ?? ''), portName).length
  const shape = shapeForNodeType(p.targetNode.type || p.targetNode.data?.type, p.targetNode.data?.shape)
  const rawW = Number(p.targetNode.dimensions?.width ?? p.targetNode.width ?? 0)
  const nodeWidth = Number.isFinite(rawW) && rawW > 0 ? rawW : 110
  const dx = railOffsetPx(shape, count, count + 1, nodeWidth)
  const dy = railYOffsetPx(shape, count, count + 1, nodeWidth)
  return { x: p.baseX + dx, y: p.baseY + dy, index: count, total: count + 1, shape }
}

/**
 * 边组件用：这条边若接在 multi-input 长条上，返回沿长条分布后的端点（x 按槽位、y 贴弧）；
 * 非 multi-input / 端口找不到 / 边不在边表里 → null（调用方按原坐标画，零变化）。
 */
export function railTargetForEdge(p: RailTargetParams): RailTarget | null {
  if (!p || !p.targetNode || !isMultiInputPort(p.targetDef, p.targetHandle)) return null
  const portName = parsePortName(String(p.targetHandle ?? ''))
  if (!portName) return null
  const list = inputEdgesForPort(p.edges, String(p.targetNode.id ?? ''), portName)
  const idx = list.findIndex((e: any) => String(e.id ?? '') === String(p.edgeId ?? ''))
  if (idx < 0) return null
  const shape = shapeForNodeType(p.targetNode.type || p.targetNode.data?.type, p.targetNode.data?.shape)
  const rawW = Number(p.targetNode.dimensions?.width ?? p.targetNode.width ?? 0)
  const nodeWidth = Number.isFinite(rawW) && rawW > 0 ? rawW : 110
  const dx = railOffsetPx(shape, idx, list.length, nodeWidth)
  const dy = railYOffsetPx(shape, idx, list.length, nodeWidth)
  return { x: p.baseX + dx, y: p.baseY + dy, index: idx, total: list.length, shape }
}
