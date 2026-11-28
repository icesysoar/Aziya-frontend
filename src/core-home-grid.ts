/**
 * src/lib/home-grid.ts — 主页「按格子自由摆放」的判据（吸收 iTab 的 app-grid 交互）
 *
 * 原版不是「顺序 + dense 自动流」，而是每个图标/组件都带 {x,y,w,h} 格坐标：
 * 拖到哪一格就落在哪一格，放不下就找离目标最近的空格；窗口变窄时整板重排。
 * 这里只做纯函数，组件侧负责量宽度、算列数、落盘，判据只在这一处。
 */
export interface GridRect { x: number; y: number; w: number; h: number }
export interface GridMovable { id: string; rect: GridRect }

export function computeColumns(available: number, cell: number, gap: number, min = 4): number {
  if (!Number.isFinite(available) || available <= 0 || cell <= 0) return min
  return Math.max(min, Math.floor((available + gap) / (cell + gap)))
}

export function gridWidth(cols: number, cell: number, gap: number): number {
  return Math.max(0, cols) * cell + Math.max(0, cols - 1) * gap
}

export function rectsOverlap(a: GridRect, b: GridRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function clampX(x: number, w: number, cols: number): number {
  return Math.max(0, Math.min(Math.max(0, cols - w), Math.round(x)))
}

function occupiedRects(items: GridMovable[], exceptId: string): GridRect[] {
  return items.filter((i) => i.id !== exceptId).map((i) => i.rect)
}

function isFree(rect: GridRect, rects: GridRect[]): boolean {
  return !rects.some((r) => rectsOverlap(rect, r))
}

function maxBottom(items: GridMovable[]): number {
  return items.reduce((m, i) => Math.max(m, i.rect.y + i.rect.h), 0)
}

/** 行优先找第一个能放下的空格（自动排布 / 重排用） */
export function findFitPosition(rects: GridRect[], cols: number, w: number, h: number, fromY = 0): GridRect {
  const maxY = rects.reduce((m, r) => Math.max(m, r.y + r.h), fromY) + 2
  for (let y = Math.max(0, fromY); y <= maxY; y++) {
    for (let x = 0; x + w <= cols; x++) {
      const r = { x, y, w, h }
      if (isFree(r, rects)) return r
    }
  }
  return { x: 0, y: maxY, w, h }
}

/** 离 preferred 最近的空格（拖拽落点用；曼哈顿距离，同距取靠左靠上） */
export function findNearestEmpty(rects: GridRect[], cols: number, w: number, h: number, preferred: { x: number; y: number }): GridRect {
  const maxY = rects.reduce((m, r) => Math.max(m, r.y + r.h), 0) + 2
  let best: GridRect | null = null
  let bestD = Number.POSITIVE_INFINITY
  for (let y = 0; y <= maxY; y++) {
    for (let x = 0; x + w <= cols; x++) {
      const d = Math.abs(x - preferred.x) + Math.abs(y - preferred.y)
      if (d >= bestD) continue
      const r = { x, y, w, h }
      if (!isFree(r, rects)) continue
      best = r
      bestD = d
      if (d === 0) return r
    }
  }
  return best || findFitPosition(rects, cols, w, h)
}

/** 按数组顺序把没有合法位置的项排满（首次迁移 / 新建项） */
export function autoPlace(items: GridMovable[], cols: number): void {
  const placed: GridRect[] = []
  for (const item of items) {
    const w = Math.max(1, Math.round(item.rect.w))
    const h = Math.max(1, Math.round(item.rect.h))
    item.rect = findFitPosition(placed, cols, w, h)
    placed.push(item.rect)
  }
}

/** 拖拽落点：目标空就落目标，被占就找离目标最近的空格 */
export function moveItem(items: GridMovable[], id: string, target: { x: number; y: number }, cols: number): void {
  const item = items.find((i) => i.id === id)
  if (!item) return
  const w = Math.max(1, Math.round(item.rect.w))
  const h = Math.max(1, Math.round(item.rect.h))
  const rect: GridRect = { x: clampX(target.x, w, cols), y: Math.max(0, Math.round(target.y)), w, h }
  const others = occupiedRects(items, id)
  item.rect = isFree(rect, others) ? rect : findNearestEmpty(others, cols, w, h, rect)
}

/** 缩放：被压到的其他项挪到各自最近的空格（拖拽项自己不动） */
export function resizeItem(items: GridMovable[], id: string, w: number, h: number, cols: number): void {
  const item = items.find((i) => i.id === id)
  if (!item) return
  const nw = Math.max(1, Math.min(cols, Math.round(w)))
  const nh = Math.max(1, Math.round(h))
  item.rect = { ...item.rect, x: clampX(item.rect.x, nw, cols), w: nw, h: nh }
  const fixed: GridRect[] = [item.rect]
  for (const other of items) {
    if (other.id === id) continue
    const ow = Math.max(1, Math.round(other.rect.w))
    const oh = Math.max(1, Math.round(other.rect.h))
    const want: GridRect = { x: clampX(other.rect.x, ow, cols), y: Math.max(0, Math.round(other.rect.y)), w: ow, h: oh }
    if (isFree(want, fixed)) {
      other.rect = want
    } else {
      other.rect = findNearestEmpty(fixed, cols, ow, oh, want)
    }
    fixed.push(other.rect)
  }
}

/** 列数变了（窗口变窄）：越界的挪到最近空格，保证不重叠、不出界 */
export function fitToColumns(items: GridMovable[], cols: number): boolean {
  const ordered = [...items].sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x))
  const placed: GridRect[] = []
  let changed = false
  for (const item of ordered) {
    const w = Math.max(1, Math.round(item.rect.w))
    const h = Math.max(1, Math.round(item.rect.h))
    const want: GridRect = { x: clampX(item.rect.x, w, cols), y: Math.max(0, Math.round(item.rect.y)), w, h }
    const next = isFree(want, placed) ? want : findNearestEmpty(placed, cols, w, h, want)
    if (next.x !== item.rect.x || next.y !== item.rect.y || next.w !== item.rect.w || next.h !== item.rect.h) changed = true
    item.rect = next
    placed.push(next)
  }
  return changed
}

/** 整板高度（行数），渲染层用它撑出滚动区 */
export function gridRows(items: GridMovable[]): number {
  return Math.max(1, maxBottom(items))
}
