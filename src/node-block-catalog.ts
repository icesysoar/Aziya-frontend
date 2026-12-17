// node-block-catalog.ts — 官方应用积木目录：积木类型 + 声明字段 + 渲染契约 + 落栏规则，配置层数据（不是散在组件里的硬编码）。
// 三层解耦：本目录只管积木语义（有哪些类、每类契约长什么样）；外观 token 归壳；业务声明归包。
// 目录默认是「类型清单」，不等于「已启用」——第一批启用哪几类由壳方定（未定项），启用前声明即缺口，复用 node-capability-requests 的缺口反馈。
// 零依赖叶子，无环风险。
import type { BalanceZone } from './core-zone-balance.ts'

export const BLOCK_KINDS = ['list', 'details', 'table', 'log', 'form', 'chart'] as const
export type BlockKind = (typeof BLOCK_KINDS)[number]

export const BLOCK_FIELD_TYPES = ['string', 'number', 'boolean', 'enum', 'record', 'node'] as const
export type BlockFieldType = (typeof BLOCK_FIELD_TYPES)[number]

export interface BlockDef {
  kind: BlockKind
  title: string
  fields: ReadonlyArray<{ name: string; type: BlockFieldType; required?: boolean }>
  render: { widget: string; target: BalanceZone }
  zone: BalanceZone
}

// 六类标准积木的契约模板。字段是最小的通用形状，具体包的板内控件仍走 ctx.controls 工厂。
const DEFS: Readonly<Record<BlockKind, BlockDef>> = {
  list: {
    kind: 'list', title: '列表',
    fields: [{ name: 'items', type: 'record' }, { name: 'selected', type: 'number' }],
    render: { widget: 'ui-list', target: 'center' }, zone: 'center',
  },
  details: {
    kind: 'details', title: '详情',
    fields: [{ name: 'value', type: 'record' }, { name: 'title', type: 'string' }],
    render: { widget: 'ui-details', target: 'center' }, zone: 'center',
  },
  table: {
    kind: 'table', title: '表格',
    fields: [{ name: 'rows', type: 'record' }, { name: 'columns', type: 'record', required: true }],
    render: { widget: 'ui-table', target: 'center' }, zone: 'center',
  },
  log: {
    kind: 'log', title: '日志',
    fields: [{ name: 'lines', type: 'string' }, { name: 'level', type: 'enum' }],
    render: { widget: 'ui-log', target: 'bottom' }, zone: 'bottom',
  },
  form: {
    kind: 'form', title: '表单',
    fields: [{ name: 'schema', type: 'record' }, { name: 'values', type: 'record' }],
    render: { widget: 'ui-form', target: 'left' }, zone: 'left',
  },
  chart: {
    kind: 'chart', title: '图表',
    fields: [{ name: 'series', type: 'record' }, { name: 'axis', type: 'record' }],
    render: { widget: 'ui-chart', target: 'right' }, zone: 'right',
  },
}

export function listBlockDefs(): BlockDef[] {
  return BLOCK_KINDS.map((k) => DEFS[k])
}

export function lookupBlockDef(kind: string): BlockDef | null {
  return DEFS[kind as BlockKind] ?? null
}

const ZONES: readonly BalanceZone[] = ['left', 'center', 'right', 'bottom']
export function isBlockZone(v: unknown): v is BalanceZone {
  return ZONES.includes(v as BalanceZone)
}

/** 包声明校验：kind 在目录 / title 非空 / zone 合法 / 字段类型合法 */
export function validateBlockDeclaration(input: unknown): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['积木声明必须是对象']
  const d = input as Record<string, unknown>
  const errors: string[] = []
  const kind = String(d.kind || '').trim()
  if (!(BLOCK_KINDS as readonly string[]).includes(kind)) errors.push(`积木 kind 不在官方目录：${kind || '(空)'}`)
  if (!String(d.title || '').trim()) errors.push('积木声明缺少 title')
  if (d.zone !== undefined && !isBlockZone(d.zone)) errors.push(`积木落栏 zone 非法：${String(d.zone)}`)
  if (d.fields !== undefined) {
    if (!Array.isArray(d.fields)) errors.push('积木 fields 必须是数组')
    else for (const f of d.fields) {
      if (!f || typeof f !== 'object') { errors.push('字段必须是对象'); continue }
      const fr = f as Record<string, unknown>
      if (!String(fr.name || '').trim()) errors.push('字段缺少 name')
      if (!(BLOCK_FIELD_TYPES as readonly string[]).includes(String(fr.type || ''))) errors.push(`字段 ${String(fr.name || '?')} 类型非法：${String(fr.type || '')}`)
    }
  }
  return errors
}

// 已启用集合：与 node-capability-requests 的 official 共读，启用后 assessCapability('block',key) 才 available。
// 用户拍板（2026-12-17）：第一批启用全六类；目录外类型仍走缺口申请。
const enabled = new Set<BlockKind>(BLOCK_KINDS)
const DEFAULT_ENABLED: readonly BlockKind[] = [...enabled] // 初始快照：reset 恢复到这里，不硬编码，改初始化即改基线
export function registerOfficialBlock(kind: BlockKind): () => void {
  if (!(BLOCK_KINDS as readonly string[]).includes(kind)) throw new Error(`未知积木 kind：${kind}`)
  enabled.add(kind)
  return () => { enabled.delete(kind) }
}
export function isOfficialBlock(kind: string): boolean {
  return enabled.has(kind as BlockKind)
}
export function listOfficialBlocks(): BlockKind[] {
  return [...enabled].sort((a, b) => a.localeCompare(b)) as BlockKind[]
}
export function clearOfficialBlock(kind: BlockKind): boolean {
  return enabled.delete(kind)
}
/** 恢复默认基线（全六类启用）：测试隔离/审核回滚用 */
export function resetOfficialBlocks(): void {
  enabled.clear()
  for (const k of DEFAULT_ENABLED) enabled.add(k)
}
