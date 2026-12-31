// HDA 预览舞台的「零件」清单：把三合一真实区块拆成可单独拖动的元素（按钮、文字、输入框…）。
// 零件 id 与界面元素标记 data-az-el 同名；偏移落 node.data.controlParts（数组），相对原始位置。
export interface StagePartDef {
  /** 元素标记 id（data-az-el） */
  id: string
  /** 零件中文名 */
  label: string
}

export interface StagePartOffset {
  block: string
  part: string
  x: number
  y: number
  /** 落格的逻辑格坐标（0 起始 col/row）——单一真相源：预览与真实面板各自按自身尺寸铺格 */
  cell?: { col: number; row: number }
}

export type StagePartOffsetMap = Record<string, StagePartOffset>

/** 各真实区块的原子零件清单（按界面出现顺序）；容器级大块不进清单，拖拽粒度 = 原子零件。 */
export const STAGE_PART_DEFS: Record<string, readonly StagePartDef[]> = Object.freeze({
  'canonical::session-list::1': [
    { id: 'session.new', label: '新建对话' },
    { id: 'session.search', label: '会话搜索' },
    { id: 'session.item', label: '会话项' },
  ],
  'canonical::conversation::1': [
    { id: 'conversation.suggestion', label: '建议项' },
    { id: 'tabs.item', label: '页签项' },
  ],
  'canonical::composer::1': [
    { id: 'composer.input', label: '输入框' },
    { id: 'composer.btn.tools', label: '更多按钮' },
    { id: 'composer.btn.auto', label: '自动模式' },
    { id: 'composer.btn.agent', label: 'Agent 按钮' },
    { id: 'composer.btn.model', label: '模型按钮' },
    { id: 'composer.btn.mic', label: '语音按钮' },
    { id: 'composer.btn.send', label: '发送按钮' },
  ],
  'canonical::context::1': [
    { id: 'context.action', label: '快捷操作' },
  ],
})

export function partsOfBlock(blockType: string): readonly StagePartDef[] {
  return STAGE_PART_DEFS[blockType] || []
}

export function partLabel(blockType: string, partId: string): string {
  return partsOfBlock(blockType).find((p) => p.id === partId)?.label || partId
}

export function partKey(block: string, part: string): string {
  return `${block}::${part}`
}

function clampOffset(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(-2000, Math.min(2000, Math.round(n)))
}

function clampCell(v: unknown): { col: number; row: number } | undefined {
  if (!v || typeof v !== 'object') return undefined
  const rec = v as Record<string, unknown>
  const col = Number(rec.col)
  const row = Number(rec.row)
  if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || col > 7 || row < 0 || row > 7) return undefined
  return { col, row }
}

function hasOffset(e: StagePartOffset): boolean {
  return e.x !== 0 || e.y !== 0 || e.cell !== undefined
}

/** 清洗零件偏移：只收已知区块的已知零件，丢弃非法/零偏移项。旧的 sw/sh 与舞台像素 tw/th（拉伸/脱节模型）直接丢弃。 */
export function parsePartOffsets(raw: unknown): StagePartOffsetMap {
  const out: StagePartOffsetMap = {}
  const list = Array.isArray(raw) ? raw : []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const block = typeof rec.block === 'string' ? rec.block : ''
    const part = typeof rec.part === 'string' ? rec.part : ''
    if (!block || !part || !partsOfBlock(block).some((p) => p.id === part)) continue
    const x = clampOffset(rec.x)
    const y = clampOffset(rec.y)
    const cell = clampCell(rec.cell)
    if (x === 0 && y === 0 && cell === undefined) continue
    out[partKey(block, part)] = { block, part, x, y, ...(cell ? { cell } : {}) }
  }
  return out
}

/** 落盘形态：稳定按区块+零件顺序输出数组。 */
export function serializePartOffsets(map: StagePartOffsetMap): StagePartOffset[] {
  const order = Object.keys(STAGE_PART_DEFS)
  const entries = Object.values(map).filter((e) => e && hasOffset(e))
  entries.sort((a, b) => {
    const bi = order.indexOf(a.block) - order.indexOf(b.block)
    if (bi !== 0) return bi
    return a.part.localeCompare(b.part)
  })
  return entries.map((e) => ({ block: e.block, part: e.part, x: e.x, y: e.y, ...(e.cell ? { cell: e.cell } : {}) }))
}

export function setPartOffset(
  map: StagePartOffsetMap,
  block: string,
  part: string,
  x: number,
  y: number,
  cell?: { col: number; row: number } | null,
): StagePartOffsetMap {
  const next: StagePartOffsetMap = { ...map }
  const key = partKey(block, part)
  const nx = clampOffset(x)
  const ny = clampOffset(y)
  const c = cell !== undefined ? clampCell(cell) : map[key]?.cell
  const merged: StagePartOffset = { block, part, x: nx, y: ny, ...(c ? { cell: c } : {}) }
  if (!hasOffset(merged)) delete next[key]
  else next[key] = merged
  return next
}

export function clearPartOffset(map: StagePartOffsetMap, block: string, part: string): StagePartOffsetMap {
  return setPartOffset(map, block, part, 0, 0)
}
