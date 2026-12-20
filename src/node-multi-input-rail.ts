/**
 * node-multi-input-rail.ts — Houdini multi-input「长条接口」纯逻辑层（票05）。
 *
 * 原版机制（SideFX 论坛 topic/40854 + opwire 文档）：
 *   · 节点声明多输入（merge）时，输入口不是一颗颗分开的点，而是**一颗横跨牌顶的长条**；
 *   · 多条入线都连在这条长条上，按连接顺序在长条上从左到右落位（inputs filled consecutively）；
 *   · 下方白框逐行列出输入及顺序（数据源见 merge-input-list.ts，二者共用同一份边序）。
 *
 * 本模块只算几何与落位，不碰 DOM：
 *   · 长条跨度 = 当前形状 inputs 锚点的 x 最小/最大（cigar → 0.1004..0.9131），随形状版本自动变；
 *   · 第 i / N 条线槽位 = 跨度内 (i+1)/(N+1)（单线居中、3 线 1/4·1/2·3/4、左右对称）；
 *   · 边组件把槽位换成相对长条中心的 px 偏移，加到 VueFlow 给的 handle 中心 x 上。
 */
import { portAnchorsOf } from './node-port-anchors.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { getPortCardinality, parsePortName } from './node-port-types.ts'
import { inputEdgesForPort } from './merge-input-list.ts'

export interface RailSpan {
  xMin: number
  xMax: number
}

const DEFAULT_SPAN: RailSpan = { xMin: 0.1, xMax: 0.9 }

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

/** 长条 handle 的内联样式：left 对齐长条中心、top 牌顶、宽度走 --an-rail-width（CSS 消费）。 */
export function multiInputRailHandleStyle(shape: unknown): Record<string, string> {
  const s = inputRailSpan(shape)
  const center = (s.xMin + s.xMax) / 2
  return {
    left: `${(center * 100).toFixed(3)}%`,
    top: '0%',
    '--an-rail-width': `${((s.xMax - s.xMin) * 100).toFixed(3)}%`,
  }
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

/** 该输入端口是否声明为 multi-input（port_cardinality[name] === 'multiple'）。 */
export function isMultiInputPort(def: unknown, handleId: unknown): boolean {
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
  /** VueFlow 给的目标端点（长条 handle 中心，牌顶中央） */
  baseX: number
  baseY: number
}

export interface RailTarget {
  x: number
  y: number
  index: number
  total: number
}

/**
 * 边组件用：这条边若接在 multi-input 长条上，返回沿长条分布后的端点；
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
  return { x: p.baseX + dx, y: p.baseY, index: idx, total: list.length }
}
