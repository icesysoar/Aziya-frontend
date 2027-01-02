// 排块落格的单一真相源：零件记录逻辑格坐标（col/row），渲染方按自身容器尺寸各自算位置与框体大小。
// 预览舞台与真实应用面板宽度不同时，按钮仍落在同一格，不会因像素位移直接套用而脱节。
import { DEFAULT_STAGE_GRID, gridCellsOf, normalizeStageGrid, type StageGrid } from './hda-stage-grid.ts'

export interface PartCellCoord {
  col: number
  row: number
}

interface CellOffsetEntry {
  part: string
  cell: PartCellCoord
}

const containerWatchers = new WeakMap<HTMLElement, { offsets: unknown; grid?: StageGrid; ro: ResizeObserver }>()

function offsetList(raw: unknown): CellOffsetEntry[] {
  const out: CellOffsetEntry[] = []
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? Object.values(raw) : [])
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const part = typeof rec.part === 'string' ? rec.part : ''
    const cell = rec.cell && typeof rec.cell === 'object' ? rec.cell as Record<string, unknown> : null
    if (!part || !cell) continue
    const col = Number(cell.col)
    const row = Number(cell.row)
    if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0) continue
    out.push({ part, cell: { col, row } })
  }
  return out
}

function gridOfContainer(container: HTMLElement, override?: StageGrid): StageGrid {
  if (override) return normalizeStageGrid(override)
  const attr = container.getAttribute('data-hs-grid-config') || container.closest('[data-hs-grid-config]')?.getAttribute('data-hs-grid-config')
  if (attr) {
    try { return normalizeStageGrid(JSON.parse(attr)) } catch { /* fall through */ }
  }
  return DEFAULT_STAGE_GRID
}

/** 网格容器的默认判定：预览舞台优先（舞台是网格坐标系的根），真实面板退到 .an-wb */
export function partCellContainer(el: HTMLElement): HTMLElement | null {
  return el.closest('[data-hs-stage]') || el.closest('.an-wb') || el.parentElement
}

function clearCellStyles(el: HTMLElement): void {
  delete el.dataset.hsCellPlaced
  el.style.width = ''
  el.style.height = ''
  el.style.maxWidth = ''
  el.style.overflow = ''
}

/** 把单个零件按其逻辑格坐标铺进所在容器的目标格：框体=格尺寸，内容（图标/文字）保持原尺寸不缩放。 */
export function placePartCell(el: HTMLElement, id: string, partOffsets: unknown, grid?: StageGrid, container?: HTMLElement | null): boolean {
  const entry = offsetList(partOffsets).find((e) => e.part === id)
  const host = container || partCellContainer(el)
  if (!entry || !host) {
    if (el.dataset.hsCellPlaced !== undefined) clearCellStyles(el)
    return false
  }
  const g = gridOfContainer(host, grid)
  const cells = gridCellsOf(host.clientWidth, host.clientHeight, g)
  const cell = cells.find((c) => c.col === entry.cell.col && c.row === entry.cell.row)
  if (!cell) return false
  // 先撤 translate、定框体尺寸，再量「新尺寸下的静态位」，最后按格左上反算位移
  el.style.translate = ''
  el.style.width = `${cell.w}px`
  el.style.height = `${cell.h}px`
  el.style.maxWidth = 'none'
  el.style.overflow = 'hidden'
  const base = host.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  const dx = cell.x - (r.left - base.left)
  const dy = cell.y - (r.top - base.top)
  el.style.translate = `${dx}px ${dy}px`
  el.dataset.hsCellPlaced = `${entry.cell.col},${entry.cell.row}`
  watchContainer(host, partOffsets, grid)
  return true
}

/** 容器尺寸变化时重算所有落格零件（面板宽度改变仍保持同格）。 */
export function placePartCellsIn(container: HTMLElement, partOffsets: unknown, grid?: StageGrid): void {
  const entries = offsetList(partOffsets)
  for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-az-el]'))) {
    if (el.dataset.hsCellPlaced !== undefined || entries.some((e) => e.part === el.dataset.azEl)) {
      placePartCell(el, el.dataset.azEl || '', partOffsets, grid, container)
    }
  }
  if (entries.length) watchContainer(container, partOffsets, grid)
}

function watchContainer(container: HTMLElement, partOffsets: unknown, grid?: StageGrid): void {
  const existing = containerWatchers.get(container)
  if (existing) {
    existing.offsets = partOffsets
    existing.grid = grid
    return
  }
  if (typeof ResizeObserver === 'undefined') return
  const ro = new ResizeObserver(() => {
    const cur = containerWatchers.get(container)
    if (cur) placePartCellsIn(container, cur.offsets, cur.grid)
  })
  containerWatchers.set(container, { offsets: partOffsets, grid, ro })
  ro.observe(container)
}
