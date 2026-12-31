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
  /** 尺寸归一比例（排块落格）：目标宽 = 原宽 × sw；1 或缺省 = 保持原宽 */
  sw?: number
  /** 目标高 = 原高 × sh */
  sh?: number
}

export type StagePartOffsetMap = Record<string, StagePartOffset>

/** 各真实区块的零件清单（按界面出现顺序）。 */
export const STAGE_PART_DEFS: Record<string, readonly StagePartDef[]> = Object.freeze({
  'canonical::session-list::1': [
    { id: 'session.new', label: '新建对话' },
    { id: 'session.search', label: '会话搜索' },
    { id: 'session.nav', label: '导航栏' },
    { id: 'session.list', label: '会话列表' },
    { id: 'session.item', label: '会话项' },
    { id: 'window.header', label: '顶栏' },
    { id: 'window.footer', label: '底栏' },
  ],
  'canonical::conversation::1': [
    { id: 'conversation.welcome', label: '欢迎区' },
    { id: 'conversation.suggestion', label: '建议项' },
    { id: 'conversation.empty', label: '空态提示' },
    { id: 'tabs.main', label: '页签栏' },
    { id: 'tabs.item', label: '页签项' },
  ],
  'canonical::composer::1': [
    { id: 'composer.frame', label: '输入栏外框' },
    { id: 'composer.input', label: '输入框' },
    { id: 'composer.row', label: '按钮行' },
    { id: 'composer.btn.tools', label: '更多按钮' },
    { id: 'composer.btn.auto', label: '自动模式' },
    { id: 'composer.btn.agent', label: 'Agent 按钮' },
    { id: 'composer.btn.model', label: '模型按钮' },
    { id: 'composer.btn.mic', label: '语音按钮' },
    { id: 'composer.btn.send', label: '发送按钮' },
  ],
  'canonical::context::1': [
    { id: 'context.panel', label: '侧栏面板' },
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

function clampScale(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return undefined
  // 缩放钳制 0.3..8，1 视为未缩放不落盘
  const c = Math.max(0.3, Math.min(8, n))
  return Math.abs(c - 1) < 0.01 ? undefined : Math.round(c * 1000) / 1000
}

/** 清洗零件偏移：只收已知区块的已知零件，丢弃非法/零偏移项。 */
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
    const sw = clampScale(rec.sw)
    const sh = clampScale(rec.sh)
    if (x === 0 && y === 0 && sw === undefined && sh === undefined) continue
    out[partKey(block, part)] = { block, part, x, y, ...(sw !== undefined ? { sw } : {}), ...(sh !== undefined ? { sh } : {}) }
  }
  return out
}

/** 落盘形态：稳定按区块+零件顺序输出数组。 */
export function serializePartOffsets(map: StagePartOffsetMap): StagePartOffset[] {
  const order = Object.keys(STAGE_PART_DEFS)
  const entries = Object.values(map).filter((e) => e && (e.x !== 0 || e.y !== 0 || e.sw !== undefined || e.sh !== undefined))
  entries.sort((a, b) => {
    const bi = order.indexOf(a.block) - order.indexOf(b.block)
    if (bi !== 0) return bi
    return a.part.localeCompare(b.part)
  })
  return entries.map((e) => ({
    block: e.block, part: e.part, x: e.x, y: e.y,
    ...(e.sw !== undefined ? { sw: e.sw } : {}),
    ...(e.sh !== undefined ? { sh: e.sh } : {}),
  }))
}

export function setPartOffset(
  map: StagePartOffsetMap,
  block: string,
  part: string,
  x: number,
  y: number,
  scale?: { sw?: number; sh?: number },
): StagePartOffsetMap {
  const next: StagePartOffsetMap = { ...map }
  const key = partKey(block, part)
  const nx = clampOffset(x)
  const ny = clampOffset(y)
  const sw = clampScale(scale?.sw)
  const sh = clampScale(scale?.sh)
  if (nx === 0 && ny === 0 && sw === undefined && sh === undefined) delete next[key]
  else next[key] = { block, part, x: nx, y: ny, ...(sw !== undefined ? { sw } : {}), ...(sh !== undefined ? { sh } : {}) }
  return next
}

export function clearPartOffset(map: StagePartOffsetMap, block: string, part: string): StagePartOffsetMap {
  return setPartOffset(map, block, part, 0, 0)
}
