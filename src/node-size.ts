/**
 * node-size.ts — 节点「尺寸链」的唯一真相源（ui-57-1）。「尺寸」有两个语义不同的消费者，**不可混用**：
 * 布局测量要当前实际尺寸（实测优先）；渲染下限要用户声明的尺寸，且**只作 minWidth/minHeight** ——
 * 写成硬 width/height 会把外壳钉死并裁切内容。所以这里不合并成一个函数，只把链定义收在一处。
 * 链（高→低）：sizeOverride（DOM 实测）> dimensions（vue-flow 测量）> width（节点属性）> data（存档）> 兜底。
 * SIZE_CHAIN 是这条链的唯一定义：**新增来源必须同步此处与 resolveNodeSize 的取值顺序**。
 * resolveNodeSize 走全链并统一兜底、永不返回空；resolveDeclaredSize 只读声明级，缺失返回 null、**不兜底**。
 * 取值语义：null/undefined 逐级跳过，**非空值即占位**（0 与负数也不回落），末端统一 > 0 校验后才兜底。
 * ⚠ width 排在 dimensions 之前（沿用旧实现顺序）：本项目宽度是内容驱动的，两种顺序实际等价，
 * 仅当外部显式设置 node.width 时才有差异 —— 别把它「修正」成文档里那个顺序。
 */

/** 尺寸优先级链（高 → 低）。新增来源必须同步此处与 `resolveNodeSize` 的取值顺序。 */
import { PLATE } from './node-plate-tokens.ts'
const SIZE_CHAIN = ['sizeOverride', 'dimensions', 'width', 'data', 'fallback'] as const

/** 链上的来源标识 */
export type NodeSizeSource = (typeof SIZE_CHAIN)[number]

/** 参与尺寸解析的节点最小形态（vue-flow `Node` 与本项目节点对象均满足） */
export interface NodeSizeNodeLike {
  id?: string | number
  /** 节点属性宽高（vue-flow `Node` 上的显式声明） */
  width?: unknown
  height?: unknown
  /** vue-flow 实测尺寸（挂载后由 vue-flow 写入） */
  dimensions?: { width?: unknown; height?: unknown } | null
  /** 节点数据（本项目把「用户手动缩放结果」存在这里：`data.width/height`） */
  data?: Record<string, unknown> | null
}

export interface NodeSizeOverrideValue {
  w: number
  h: number
}

export interface ResolveNodeSizeOptions {
  /**
   * DOM 实测尺寸覆盖表（节点 id → 画布坐标尺寸），优先级最高。
   * 仅当宽高**同时**合法（有限正数）才生效 —— 与 ui-58 原实现一致（整体覆盖，不参与逐级回落）。
   */
  sizeOverride?: Record<string, NodeSizeOverrideValue> | null
  /** 兜底宽（链路末端；默认 260，与 `auto-layout` DEFAULTS 对齐） */
  fallbackW?: number
  /** 兜底高（链路末端；默认 150，与 `auto-layout` DEFAULTS 对齐） */
  fallbackH?: number
}

export interface ResolvedNodeSize {
  w: number
  h: number
  /**
   * 实际提供最终数值的链级。宽/高**各自独立回落**，故分别标记；
   * 回落兜底（含「非空非法值占位后兜底」）时该侧恒为 `'fallback'`。
   */
  source: { w: NodeSizeSource; h: NodeSizeSource }
}

/** 与 `auto-layout` DEFAULTS.defaultW/defaultH 对齐的兜底值 */
const DEFAULT_FALLBACK_W = PLATE.defaultW
const DEFAULT_FALLBACK_H = PLATE.defaultH

function isPositive(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}

/** 沿「width > dimensions > data」取原始值（`??` 语义：`null/undefined` 跳过，其余值占位） */
function pickRaw(
  node: NodeSizeNodeLike | null | undefined,
  key: 'width' | 'height',
): { raw: unknown; level: NodeSizeSource } {
  const dims = node?.dimensions || null
  const data = node?.data || null
  if (node && node[key] != null) return { raw: node[key], level: 'width' }
  if (dims && dims[key] != null) return { raw: dims[key], level: 'dimensions' }
  if (data && data[key] != null) return { raw: data[key], level: 'data' }
  return { raw: undefined, level: 'fallback' }
}

/**
 * 按唯一尺寸链解析节点尺寸（测量侧消费者；**永不返回空**，末端必落兜底）。
 * 语义与 ui-58 `auto-layout.nodeSizeOf` 完全等价（见文件头「等价性承诺」）。
 */
export function resolveNodeSize(
  node: NodeSizeNodeLike | null | undefined,
  options: ResolveNodeSizeOptions = {},
): ResolvedNodeSize {
  const fbW = isPositive(options.fallbackW) ? options.fallbackW : DEFAULT_FALLBACK_W
  const fbH = isPositive(options.fallbackH) ? options.fallbackH : DEFAULT_FALLBACK_H

  // ① sizeOverride：宽高同时合法才整体生效（DOM 实测最高优先）
  const ov = node && options.sizeOverride ? options.sizeOverride[String(node.id)] : undefined
  if (ov && isPositive(ov.w) && isPositive(ov.h)) {
    return { w: ov.w, h: ov.h, source: { w: 'sizeOverride', h: 'sizeOverride' } }
  }

  // ② 逐级回落（`??` 语义，宽高各自独立）
  const pw = pickRaw(node, 'width')
  const ph = pickRaw(node, 'height')
  const wn = Number(pw.raw ?? fbW)
  const hn = Number(ph.raw ?? fbH)
  const wOk = Number.isFinite(wn) && wn > 0
  const hOk = Number.isFinite(hn) && hn > 0

  return {
    w: wOk ? wn : fbW,
    h: hOk ? hn : fbH,
    source: { w: wOk ? pw.level : 'fallback', h: hOk ? ph.level : 'fallback' },
  }
}

export interface DeclaredNodeSize {
  /** 未声明或非法 → `null`（语义：无下限，由内容撑开） */
  w: number | null
  h: number | null
}

/**
 * 只读「声明级」尺寸（`data.width/height`），供渲染侧作为 `min-width/min-height` **下限**。
 *
 * 与 `resolveNodeSize` 的关键差异：**不兜底** —— 未声明 / 非法时返回 `null`，
 * 语义为「无下限，外壳由内容撑开」（ui-52 原则：内容更宽时必须能继续被撑开）。
 * 传入非空非法值（0 / 负数 / 非数字）同样返回 `null`，与旧实现的 `Number(x) > 0` 判空等价。
 */
export function resolveDeclaredSize(node: NodeSizeNodeLike | null | undefined): DeclaredNodeSize {
  const data = node?.data || null
  const toPositiveOrNull = (v: unknown): number | null => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  return {
    w: data ? toPositiveOrNull(data.width) : null,
    h: data ? toPositiveOrNull(data.height) : null,
  }
}

/** 行内尺寸样式（渲染侧唯一实现）。值缺省 / 非法 ⇒ **不写那一格**，而不是写 0。 */
export type NodeSizeStyle = Record<string, string>

/**
 * 尺寸链的渲染侧出口：把「尺寸是谁给的」翻译成行内样式。
 * · manual=false：尺寸来自存档/converter/布局写回 ⇒ 只出 minWidth/minHeight（写成硬尺寸会把壳钉死成旧尺寸，
 * 内容更宽被裁；本分支一字未改，存量外观逐像素相同）。
 * · manual=true：用户真拖过 resize（或存档带 data.sized）⇒ 硬尺寸并解开 CSS 三条夹子：
 * width + minWidth（顶掉下限）+ maxWidth:none（解开上限）。只给 width 压不过 max-width，会出现「拖大停 720、
 * 拖小停 300 而内容更宽」；高度只给 height+minHeight（节点外壳无 max-height）。
 */
export function nodeSizeStyle(
  size: { w?: number | null; h?: number | null } | null | undefined,
  manual = false,
): NodeSizeStyle {
  const s: NodeSizeStyle = {}
  const w = isPositive(size?.w) ? (size!.w as number) : 0
  const h = isPositive(size?.h) ? (size!.h as number) : 0
  if (manual) {
    if (w > 0) {
      s.width = `${w}px`
      s.minWidth = `${w}px`
      s.maxWidth = 'none'
    }
    if (h > 0) {
      s.height = `${h}px`
      s.minHeight = `${h}px`
    }
    return s
  }
  if (w > 0) s.minWidth = `${w}px`
  if (h > 0) s.minHeight = `${h}px`
  return s
}

/** 「这个尺寸是用户手动拖出来的」这一维存在 `data.sized` 上（只在真为 true 时写，存量文档形状不变）。 */
export function isManuallySized(node: NodeSizeNodeLike | null | undefined): boolean {
  return (node?.data as { sized?: unknown } | null | undefined)?.sized === true
}
