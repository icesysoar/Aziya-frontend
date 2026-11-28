// @ts-nocheck
/**
 * auto-layout.ts — 一键自动排版（Houdini 式，V1）：纯函数排版内核，替代定长格子实现。
 * ① 拓扑分层（Kahn；环内置末层，自环忽略但节点保留）。
 * ② 同层按前驱重心迭代排序（barycenter 4 轮）+ 原始顺序稳定 tie-break ⇒ 同输入同输出。
 * ③ 按实际宽高装箱（gapX/gapY + 外边距）、层间取上一层最大高度 ⇒ 不重叠；每层相对整图居中。
 * 不改入参、无 I/O、无随机性；positions 由调用方写回节点几何（单一几何真源）。
 */

import { resolveNodeSize } from './node-size.ts'
import { LAYOUT, PLATE } from './node-plate-tokens.ts'
export type LayoutDir = 'TB' | 'LR'

export interface LayoutNodeLike {
  id: string
  position?: { x: number; y: number }
  width?: number
  height?: number
  /** vue-flow 实测尺寸（ui-57-1：尺寸链解析已移交 `node-size.ts`，此处仅声明入参形态） */
  dimensions?: { width?: number; height?: number }
  data?: Record<string, unknown>
  [k: string]: unknown
}

export interface LayoutEdgeLike {
  source: string
  target: string
  [k: string]: unknown
}

export interface LayoutOptions {
  /** 主方向：TB=从上到下（默认，对齐 Houdini/ComfyUI 习惯）｜ LR=从左到右 */
  dir?: LayoutDir
  /** 层内水平间距 */
  gapX?: number
  /** 层间垂直间距 */
  gapY?: number
  /** 整图左上外边距 */
  marginX?: number
  marginY?: number
  /** 节点缺尺寸时的兜底宽高 */
  defaultW?: number
  defaultH?: number
  /** 重心排序迭代轮数（0 = 关闭，仅按原始顺序） */
  barycenterPasses?: number
  /**
   * DOM 实测尺寸覆盖表 (id → {w,h}, 画布坐标系)。
   * 二轮修复 (2026-09-15 用户「节点全部堆在一起」): vue-flow 实测宽高在 dimensions 字段,
   * 顶层 width/height 通常不存在 → 大量节点落到 defaultW/H 兜底 → 实际更宽的板块节点相邻重叠。
   * 调用侧 (CanvasPanel) 用 getBoundingClientRect/zoom 实测后传入, 优先级最高。
   */
  sizeOverride?: Record<string, { w: number; h: number }>
}

export interface LayoutResult {
  /** 节点 id → 新坐标（仅含参与排版的节点） */
  positions: Record<string, { x: number; y: number }>
  /** 分层结果（每层的节点 id，已按重心排序） */
  layers: string[][]
  /** 实际发生位移的节点数（容差 0.5px） */
  moved: number
  /** 排版后仍重叠的节点对数（正确实现下应恒为 0，供单测/自检断言） */
  overlaps: number
}

const DEFAULTS: Required<Omit<LayoutOptions, 'sizeOverride'>> & { sizeOverride?: Record<string, { w: number; h: number }> } = {
  dir: LAYOUT.dir,
  gapX: LAYOUT.gapX,
  gapY: LAYOUT.gapY,
  marginX: LAYOUT.marginX,
  marginY: LAYOUT.marginY,
  defaultW: PLATE.defaultW,
  defaultH: PLATE.defaultH,
  barycenterPasses: LAYOUT.barycenterPasses,
  sizeOverride: undefined,
}

/**
 * 取节点尺寸 —— **ui-57-1 起委托 `node-size.ts` 的唯一尺寸链实现**（此前本函数自持一份链，属第二真相源）。
 * 链：`sizeOverride`(DOM 实测) > `width` > `dimensions` > `data` > `defaultW/H`（详见 `node-size.ts` 文件头）。
 * 行为与重构前完全等价（既有 `tests/unit/auto-layout.test.ts` 原样通过即为证）。
 */
export function nodeSizeOf(n: LayoutNodeLike, opt: Required<LayoutOptions>): { w: number; h: number } {
  const { w, h } = resolveNodeSize(n, {
    sizeOverride: opt.sizeOverride,
    fallbackW: opt.defaultW,
    fallbackH: opt.defaultH,
  })
  return { w, h }
}

/**
 * 拓扑分层（Kahn 入度法）。环内/孤立节点不丢，统一置入末层之后。
 * 自环（source===target）不参与入度计算（避免把节点误判成无解环）。
 */
function layerNodes(ids: string[], edges: LayoutEdgeLike[]): { layer: Map<string, number>; maxLayer: number } {
  const idSet = new Set(ids)
  const indeg = new Map(ids.map((id) => [id, 0]))
  const adj = new Map(ids.map((id) => [id, []]))
  for (const e of edges) {
    if (!e || e.source === e.target) continue // 自环忽略
    if (!idSet.has(e.source) || !idSet.has(e.target)) continue // 悬空边忽略
    adj.get(e.source).push(e.target)
    indeg.set(e.target, indeg.get(e.target) + 1)
  }
  const layer = new Map()
  const queue = []
  for (const id of ids) {
    if (indeg.get(id) === 0) {
      layer.set(id, 0)
      queue.push(id)
    }
  }
  while (queue.length) {
    const id = queue.shift()
    const L = layer.get(id) || 0
    for (const t of adj.get(id) || []) {
      indeg.set(t, indeg.get(t) - 1)
      if (indeg.get(t) === 0 && !layer.has(t)) {
        layer.set(t, L + 1)
        queue.push(t)
      }
    }
  }
  let maxLayer = 0
  for (const v of layer.values()) maxLayer = Math.max(maxLayer, v)
  // 环内节点（Kahn 后仍未定层）→ 末层 +1，保证不丢
  let hasResidual = false
  for (const id of ids) {
    if (!layer.has(id)) {
      layer.set(id, maxLayer + 1)
      hasResidual = true
    }
  }
  if (hasResidual) maxLayer += 1
  return { layer, maxLayer }
}

/**
 * 逐层排序：前驱重心迭代（减少连线交叉）。
 * ⚠️ 重心必须取**上一层已排好的位置索引**（前驱都在上一层或更早）；若误用「同层内索引」，
 * 跨层前驱查不到值会恒为 0 → 排序退化成 no-op（本模块首版踩过此坑，由单测「重心排序」用例捕获）。
 * 无跨层前驱时回落「层内当前位次」，最后按原始序号稳定 tie-break → 同输入同输出。
 */
function orderLayers(
  rawLayers: string[][],
  preds: Map<string, string[]>,
  origIndex: Map<string, number>,
  passes: number,
): string[][] {
  const out: string[][] = []
  let prevIndex: Map<string, number> | null = null
  for (const raw of rawLayers) {
    let order = [...raw].sort((a, b) => (origIndex.get(a) ?? 0) - (origIndex.get(b) ?? 0))
    if (prevIndex && passes > 0) {
      for (let p = 0; p < passes; p++) {
        const curIndex = new Map(order.map((id, i) => [id, i]))
        const keyed = order.map((id) => {
          const ps = (preds.get(id) || []).filter((x) => prevIndex.has(x))
          const bary = ps.length
            ? ps.reduce((s, x) => s + (prevIndex.get(x) ?? 0), 0) / ps.length
            : (curIndex.get(id) ?? 0)
          return { id, bary, orig: origIndex.get(id) ?? 0 }
        })
        keyed.sort((a, b) => (a.bary - b.bary) || (a.orig - b.orig))
        order = keyed.map((k) => k.id)
      }
    }
    out.push(order)
    prevIndex = new Map(order.map((id, i) => [id, i]))
  }
  return out
}

/** 重叠对数（供自检断言；O(n²)，仅在排版结果上跑一次，节点量级安全） */
function countOverlaps(ids: string[], positions: Record<string, { x: number; y: number }>, size: Map<string, { w: number; h: number }>): number {
  let n = 0
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = positions[ids[i]]
      const b = positions[ids[j]]
      if (!a || !b) continue
      const sa = size.get(ids[i])
      const sb = size.get(ids[j])
      const overlapX = a.x < b.x + sb.w && b.x < a.x + sa.w
      const overlapY = a.y < b.y + sb.h && b.y < a.y + sa.h
      if (overlapX && overlapY) n++
    }
  }
  return n
}

/**
 * 计算一键自动排版结果（纯函数）。
 * @param nodes 节点列表（读 id / position / width / height / data.width|height）
 * @param edges 边列表（读 source / target；悬空边与自环安全忽略）
 * @returns `{ positions, layers, moved, overlaps }` —— `overlaps` 正确实现下恒为 0
 */
function computeAutoLayout(
  nodes: LayoutNodeLike[] | null | undefined,
  edges: LayoutEdgeLike[] | null | undefined,
  options: LayoutOptions = {},
): LayoutResult {
  const opt = { ...DEFAULTS, ...options } as Required<Omit<LayoutOptions, 'sizeOverride'>> & Pick<LayoutOptions, 'sizeOverride'>
  const list = Array.isArray(nodes) ? nodes.filter((n) => n && n.id !== undefined && n.id !== null) : []
  if (list.length === 0) return { positions: {}, layers: [], moved: 0, overlaps: 0 }

  const ids = list.map((n) => String(n.id))
  const origIndex = new Map(ids.map((id, i) => [id, i]))
  const size = new Map(ids.map((id, i) => [id, nodeSizeOf(list[i], opt)]))
  const { layer, maxLayer } = layerNodes(ids, Array.isArray(edges) ? edges : [])

  const preds = new Map(ids.map((id) => [id, []]))
  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || e.source === e.target) continue
    if (preds.has(String(e.target)) && origIndex.has(String(e.source))) preds.get(String(e.target)).push(String(e.source))
  }

  const rawLayers: string[][] = []
  for (let L = 0; L <= maxLayer; L++) {
    const inLayer = ids.filter((id) => layer.get(id) === L)
    if (inLayer.length) rawLayers.push(inLayer)
  }
  if (rawLayers.length === 0) rawLayers.push([...ids])
  let layers = orderLayers(rawLayers, preds, origIndex, opt.barycenterPasses)

  // ── 定位：层跟随前层重心 (ui 三轮 2026-09-15 对齐 Houdini) ────────────────
  // 原「整层相对整图中心对齐」使子层全部往画布中心挤 → 连线斜拉混乱。
  // 改为每层水平起点 = 上一层重心 x - 本层长/2 (首层 marginX)：A→B 链垂直下落,
  // 扇形分支跟随父节点走 —— 连线趋垂直, 即 Houdini 观感的主要来源。
  // 层内装箱逻辑不变 → overlaps 自检仍恒 0。
  const positionLayers = (ls: string[][]) => {
    const pos: Record<string, { x: number; y: number }> = {}
    let prevCenterX: number | null = null
    ls.forEach((idsInLayer, li) => {
      const thickness = Math.max(...idsInLayer.map((id) => (opt.dir === 'TB' ? size.get(id).h : size.get(id).w)))
      const length = idsInLayer.reduce((s, id) => s + (opt.dir === 'TB' ? size.get(id).w : size.get(id).h), 0) + opt.gapX * (idsInLayer.length - 1)
      let start: number
      if (li === 0 || prevCenterX === null) start = opt.dir === 'TB' ? opt.marginX : opt.marginY
      else start = Math.max(opt.dir === 'TB' ? opt.marginX : opt.marginY, prevCenterX - length / 2)
      let cross = start
      for (const id of idsInLayer) {
        const s = size.get(id)
        pos[id] = opt.dir === 'TB' ? { x: cross, y: cursorY } : { x: cursorY, y: cross }
        cross += (opt.dir === 'TB' ? s.w : s.h) + opt.gapX
      }
      prevCenterX = start + length / 2
      cursorY += thickness + opt.gapY
    })
    return pos
  }
  let cursorY = opt.dir === 'TB' ? opt.marginY : opt.marginX
  let positions = positionLayers(layers)

  // ── 坐标化重心迭代 (2 遍): 用上一层**真实中心 x** 重排同层顺序, 子节点收敛到父节点正下方 ──
  for (let pass = 0; pass < 2; pass++) {
    const centerX = new Map(Object.entries(positions).map(([id, p]) => {
      const s = size.get(id)
      return [id, p.x + s.w / 2]
    }))
    layers = layers.map((idsInLayer, li) => {
      if (li === 0) return idsInLayer
      const curIndex = new Map(idsInLayer.map((id, i) => [id, i]))
      const keyed = idsInLayer.map((id) => {
        const ps = (preds.get(id) || []).filter((x) => centerX.has(x))
        const bary = ps.length ? ps.reduce((s, x) => s + (centerX.get(x) ?? 0), 0) / ps.length : (curIndex.get(id) ?? 0)
        return { id, bary, orig: origIndex.get(id) ?? 0 }
      })
      keyed.sort((a, b) => (a.bary - b.bary) || (a.orig - b.orig))
      return keyed.map((k) => k.id)
    })
    cursorY = opt.dir === 'TB' ? opt.marginY : opt.marginX
    positions = positionLayers(layers)
  }

  // 位移统计（容差 0.5px，避免浮点噪声误报）
  let moved = 0
  for (let i = 0; i < ids.length; i++) {
    const before = list[i].position || { x: 0, y: 0 }
    const after = positions[ids[i]]
    if (Math.abs((before.x ?? 0) - after.x) > 0.5 || Math.abs((before.y ?? 0) - after.y) > 0.5) moved++
  }

  return { positions, layers, moved, overlaps: countOverlaps(ids, positions, size) }
}

/** 便捷封装：把排版结果写回节点数组（返回新数组，不改入参） */
export function applyAutoLayout(
  nodes: LayoutNodeLike[] | null | undefined,
  edges: LayoutEdgeLike[] | null | undefined,
  options: LayoutOptions = {},
): { nodes: LayoutNodeLike[]; result: LayoutResult } {
  const result = computeAutoLayout(nodes, edges, options)
  const out = (Array.isArray(nodes) ? nodes : []).map((n) =>
    n && n.id !== undefined && result.positions[String(n.id)] ? { ...n, position: result.positions[String(n.id)] } : n,
  )
  return { nodes: out, result }
}
