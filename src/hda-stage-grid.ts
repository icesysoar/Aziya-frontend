// HDA 预览舞台的九宫格：网格参数归一化、格子/参考线计算、拖拽吸附。
// 纯函数，无 UI 依赖。默认 3×3 九宫格；列/行可调，四周留白与格间距可调，默认开启吸附。
export interface StageGrid {
  cols: number
  rows: number
  gap: number
  margin: number
  snap: boolean
}

export const DEFAULT_STAGE_GRID: StageGrid = Object.freeze({ cols: 3, rows: 3, gap: 8, margin: 8, snap: true })

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/** 清洗九宫格设置：列/行 2..8，间距 0..32，边距 0..64，吸附默认开。 */
export function normalizeStageGrid(raw: unknown): StageGrid {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  return {
    cols: clampInt(r.cols, 2, 8, DEFAULT_STAGE_GRID.cols),
    rows: clampInt(r.rows, 2, 8, DEFAULT_STAGE_GRID.rows),
    gap: clampInt(r.gap, 0, 32, DEFAULT_STAGE_GRID.gap),
    margin: clampInt(r.margin, 0, 64, DEFAULT_STAGE_GRID.margin),
    snap: r.snap !== false,
  }
}

export interface StageGridCell {
  /** 1 起始的格子序号（按行优先） */
  index: number
  col: number
  row: number
  x: number
  y: number
  w: number
  h: number
}

/** 舞台尺寸下的全部格子（像素）。舞台太小时返回空数组，不产生负宽高。 */
export function gridCellsOf(width: number, height: number, grid: StageGrid): StageGridCell[] {
  if (!(width > 0) || !(height > 0)) return []
  const g = normalizeStageGrid(grid)
  const innerW = width - g.margin * 2 - g.gap * (g.cols - 1)
  const innerH = height - g.margin * 2 - g.gap * (g.rows - 1)
  if (innerW <= 0 || innerH <= 0) return []
  const cellW = innerW / g.cols
  const cellH = innerH / g.rows
  const out: StageGridCell[] = []
  for (let row = 0; row < g.rows; row++) {
    for (let col = 0; col < g.cols; col++) {
      out.push({
        index: row * g.cols + col + 1,
        col,
        row,
        x: g.margin + col * (cellW + g.gap),
        y: g.margin + row * (cellH + g.gap),
        w: cellW,
        h: cellH,
      })
    }
  }
  return out
}

/** 对齐参考线：每个格子的左右边界与中线（去重升序），供吸附与绘制。 */
export function gridLinesOf(width: number, height: number, grid: StageGrid): { vertical: number[]; horizontal: number[] } {
  const cells = gridCellsOf(width, height, grid)
  const vSet = new Set<number>()
  const hSet = new Set<number>()
  for (const c of cells) {
    vSet.add(c.x)
    vSet.add(c.x + c.w / 2)
    vSet.add(c.x + c.w)
    hSet.add(c.y)
    hSet.add(c.y + c.h / 2)
    hSet.add(c.y + c.h)
  }
  return {
    vertical: [...vSet].sort((a, b) => a - b),
    horizontal: [...hSet].sort((a, b) => a - b),
  }
}

export interface SnapOptions {
  /** 吸附阈值（像素），小于等于它才吸 */
  threshold?: number
}

export interface SnapResult {
  x: number
  y: number
  snappedX: boolean
  snappedY: boolean
  /** 命中的竖直/水平参考线位置（未命中为 null） */
  lineX: number | null
  lineY: number | null
}

/** 排块吸附容差（像素）：零件中心落在格矩形外扩容差圈内才吸，出圈自由落定 */
export const CELL_SNAP_TOLERANCE = 28

/** 点所在的格子（舞台像素坐标）。只在容差圈（格矩形外扩 tolerance）内返回格子，出圈返回 null——不钳位、不「整体都吸」。 */
export function cellAtPoint(px: number, py: number, width: number, height: number, grid: StageGrid, tolerance: number = CELL_SNAP_TOLERANCE): StageGridCell | null {
  const cells = gridCellsOf(width, height, grid)
  if (!cells.length) return null
  const g = normalizeStageGrid(grid)
  const tol = Math.max(0, tolerance)
  // 网格内区外扩容差以外的位置一律不吸
  if (px < g.margin - tol || py < g.margin - tol || px > width - g.margin + tol || py > height - g.margin + tol) return null
  for (const c of cells) {
    if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) return c
  }
  // 格间隙/边缘容差：取点到格矩形距离最近的一格，超出容差不吸
  let best: StageGridCell | null = null
  let bestD = Infinity
  for (const c of cells) {
    const dx = Math.max(c.x - px, 0, px - (c.x + c.w))
    const dy = Math.max(c.y - py, 0, py - (c.y + c.h))
    const d = Math.sqrt(dx * dx + dy * dy)
    if (d < bestD) { bestD = d; best = c }
  }
  return bestD <= tol ? best : null
}

export interface CellSnapResult {
  /** 落定 translate（相对零件原始位置），零件左上角吸到格子左上角 */
  x: number
  y: number
  /** 命中的目标格；无可用格为 null */
  cell: StageGridCell | null
}

/**
 * 排块吸附：把位移后的矩形（中心点）落到容差圈内的目标格——零件左上角吸到该格左上角。
 * 中心点不在任何格子的容差圈内时返回自由位移（cell = null），吸附只发生在格子附近。
 */
export function snapRectToCell(
  rect: { x: number; y: number; w: number; h: number },
  dx: number,
  dy: number,
  width: number,
  height: number,
  grid: StageGrid,
  tolerance: number = CELL_SNAP_TOLERANCE,
): CellSnapResult {
  const g = normalizeStageGrid(grid)
  // 吸附关闭：自由落定（保留原始位移），不进格
  if (!g.snap) return { x: dx, y: dy, cell: null }
  const cell = cellAtPoint(rect.x + dx + rect.w / 2, rect.y + dy + rect.h / 2, width, height, g, tolerance)
  if (!cell) return { x: dx, y: dy, cell: null }
  return { x: cell.x - rect.x, y: cell.y - rect.y, cell }
}

/**
 * 把一个矩形按位移 (dx, dy) 移动后，将其左/中/右、上/中/下吸到最近的网格参考线上。
 * rect 为矩形原始位置（舞台坐标）；不吸附时原样返回。
 */
export function snapRectDelta(
  rect: { x: number; y: number; w: number; h: number },
  dx: number,
  dy: number,
  width: number,
  height: number,
  grid: StageGrid,
  opts: SnapOptions = {},
): SnapResult {
  const g = normalizeStageGrid(grid)
  const rawX = dx
  const rawY = dy
  if (!g.snap) return { x: rawX, y: rawY, snappedX: false, snappedY: false, lineX: null, lineY: null }
  const lines = gridLinesOf(width, height, g)
  if (!lines.vertical.length || !lines.horizontal.length) {
    return { x: rawX, y: rawY, snappedX: false, snappedY: false, lineX: null, lineY: null }
  }
  const threshold = opts.threshold ?? 6
  const left = rect.x + dx
  const right = left + rect.w
  const cx = left + rect.w / 2
  const top = rect.y + dy
  const bottom = top + rect.h
  const cy = top + rect.h / 2

  let bestX: { diff: number; line: number } | null = null
  for (const v of [left, cx, right]) {
    for (const line of lines.vertical) {
      const diff = line - v
      if (Math.abs(diff) <= threshold && (!bestX || Math.abs(diff) < Math.abs(bestX.diff))) bestX = { diff, line }
    }
  }
  let bestY: { diff: number; line: number } | null = null
  for (const v of [top, cy, bottom]) {
    for (const line of lines.horizontal) {
      const diff = line - v
      if (Math.abs(diff) <= threshold && (!bestY || Math.abs(diff) < Math.abs(bestY.diff))) bestY = { diff, line }
    }
  }
  return {
    x: rawX + (bestX ? bestX.diff : 0),
    y: rawY + (bestY ? bestY.diff : 0),
    snappedX: !!bestX,
    snappedY: !!bestY,
    lineX: bestX ? bestX.line : null,
    lineY: bestY ? bestY.line : null,
  }
}
