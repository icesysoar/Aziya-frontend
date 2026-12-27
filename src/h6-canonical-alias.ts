// h6-canonical-alias.ts — H6 规范 HDA 身份与 opalias 表（纯判据，零 IO）
import { BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { parseAssetRef } from './shell-asset-version.ts'

export const H6_PRESET_IDS = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox'] as const
export type H6PresetId = (typeof H6_PRESET_IDS)[number]
export type H6CanonicalId =
  | 'canonical::conversation::1'
  | 'canonical::session-list::1'
  | 'canonical::composer::1'
  | 'canonical::context::1'

export interface H6CanonicalDef {
  readonly id: H6CanonicalId
  readonly shortName: string
  readonly label: string
  readonly bucket: 'conversation' | 'session-list' | 'composer' | 'context'
}

export interface H6AliasEntry {
  readonly alias: string
  readonly canonical: H6CanonicalId
  readonly presetId: H6PresetId
  readonly family: 'WorkBuddy' | 'DeepSeek' | 'Trae' | 'EvoX' | 'Fifth'
}

export interface H6CanonicalResolution {
  readonly canonical: H6CanonicalId
  readonly shortName: string
  readonly presetId: H6PresetId
  /** 命中的旧 type；规范身份自身为空串 */
  readonly alias: string
  /** 旧 type → 规范身份为 true；规范身份自身为 false */
  readonly upgraded: boolean
  readonly known: true
}

/** 4 个规范 HDA 内部名（Houdini 内部名与 label 分离、::version 为身份一部分） */
export const H6_CANONICAL_TYPES: readonly H6CanonicalDef[] = [
  { id: 'canonical::conversation::1', shortName: 'canonical.conversation', label: '主对话', bucket: 'conversation' },
  { id: 'canonical::session-list::1', shortName: 'canonical.session-list', label: '会话列表', bucket: 'session-list' },
  { id: 'canonical::composer::1', shortName: 'canonical.composer', label: '输入栏', bucket: 'composer' },
  { id: 'canonical::context::1', shortName: 'canonical.context', label: '上下文侧栏', bucket: 'context' },
]

/** 红框外 13 个排除类型（引擎/开始页 5 + 各套专属 8）：不合并、不建别名 */
export const H6_EXCLUDED_TYPES: readonly string[] = [
  'dsh.engine', 'trae.engine', 'evox.engine', 'LLM调用', 'dsh.start',
  'trae.explorer', 'trae.git', 'trae.editor', 'trae.review', 'trae.terminal', 'trae.docs',
  'evox.shell', 'evox.work',
]

/** 24 旧 type → 4 规范身份的 opalias；presetId 为老图 1:1 还原的默认外壳预设 */
export const H6_OPALIAS: readonly H6AliasEntry[] = [
  { alias: 'wb.conversation-content', canonical: 'canonical::conversation::1', presetId: 'workbuddy', family: 'WorkBuddy' },
  { alias: 'dsh.chat', canonical: 'canonical::conversation::1', presetId: 'deepseek', family: 'DeepSeek' },
  { alias: 'trae.chat', canonical: 'canonical::conversation::1', presetId: 'trae', family: 'Trae' },
  { alias: 'evox.chat', canonical: 'canonical::conversation::1', presetId: 'evox', family: 'EvoX' },
  { alias: '聊天输出', canonical: 'canonical::conversation::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'chat-dialog', canonical: 'canonical::conversation::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'assistant', canonical: 'canonical::conversation::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'wb.conversation-list', canonical: 'canonical::session-list::1', presetId: 'workbuddy', family: 'WorkBuddy' },
  { alias: 'dsh.sessions', canonical: 'canonical::session-list::1', presetId: 'deepseek', family: 'DeepSeek' },
  { alias: 'trae.tasks', canonical: 'canonical::session-list::1', presetId: 'trae', family: 'Trae' },
  { alias: 'sidebar-left', canonical: 'canonical::session-list::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'group-sidebar', canonical: 'canonical::session-list::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'task-monitor', canonical: 'canonical::session-list::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'wb.input-box', canonical: 'canonical::composer::1', presetId: 'workbuddy', family: 'WorkBuddy' },
  { alias: 'dsh.input', canonical: 'canonical::composer::1', presetId: 'deepseek', family: 'DeepSeek' },
  { alias: 'evox.composer', canonical: 'canonical::composer::1', presetId: 'evox', family: 'EvoX' },
  { alias: 'chat-input', canonical: 'canonical::composer::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'wb.side-panel', canonical: 'canonical::context::1', presetId: 'workbuddy', family: 'WorkBuddy' },
  { alias: 'trae.context', canonical: 'canonical::context::1', presetId: 'trae', family: 'Trae' },
  { alias: 'group-settings', canonical: 'canonical::context::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'schedule-panel', canonical: 'canonical::context::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'platform-panel', canonical: 'canonical::context::1', presetId: 'fifth', family: 'Fifth' },
  { alias: 'assistant-info', canonical: 'canonical::context::1', presetId: 'fifth', family: 'Fifth' },
  { alias: '技能面板', canonical: 'canonical::context::1', presetId: 'fifth', family: 'Fifth' },
]

const BY_ALIAS = new Map<string, H6AliasEntry>(H6_OPALIAS.map((a) => [a.alias, a]))
const BY_ID = new Map<H6CanonicalId, H6CanonicalDef>(H6_CANONICAL_TYPES.map((c) => [c.id, c]))
const BY_SHORT = new Map<string, H6CanonicalDef>(H6_CANONICAL_TYPES.map((c) => [c.shortName, c]))
const EXCLUDED = new Set<string>(H6_EXCLUDED_TYPES)

/** 统一解析：规范内部名 / 规范短名 / 24 旧 alias（可带 ::版本），未知返回 null */
export function resolveH6CanonicalType(raw: unknown): H6CanonicalResolution | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const exact = BY_ID.get(text as H6CanonicalId)
  if (exact) return { canonical: exact.id, shortName: exact.shortName, presetId: 'fifth', alias: '', upgraded: false, known: true }
  const ref = parseAssetRef(text)
  if (!ref) return null
  const short = BY_SHORT.get(ref.base)
  if (short) return { canonical: short.id, shortName: short.shortName, presetId: 'fifth', alias: '', upgraded: false, known: true }
  const hit = BY_ALIAS.get(ref.base)
  if (!hit) return null
  const def = BY_ID.get(hit.canonical)!
  return { canonical: hit.canonical, shortName: def.shortName, presetId: hit.presetId, alias: hit.alias, upgraded: true, known: true }
}

/** opdeprecate -r 等价提示：点名规范替代者与默认预设；非别名返回空串 */
export function h6OpaliasNotice(raw: unknown): string {
  const r = resolveH6CanonicalType(raw)
  if (!r || !r.alias) return ''
  return `${r.alias} 已由 ${r.canonical} 替代（默认预设 ${r.presetId}）；旧图照常解析`
}

/** 装载期给已存在的别名 def 打 deprecated（新建菜单隐藏）；不新增 def、不改老图执行 */
export function applyH6AliasDeprecation(defs: Record<string, any> | null | undefined): number {
  if (!defs || typeof defs !== 'object') return 0
  let changed = 0
  for (const [type, def] of Object.entries(defs)) {
    const r = resolveH6CanonicalType(type)
    if (!r || !r.alias || !def || typeof def !== 'object') continue
    const note = h6OpaliasNotice(type)
    def.deprecated = def.deprecated ? `${def.deprecated}；${note}` : note
    def.h6Opalias = r.canonical
    def.h6PresetId = r.presetId
    changed++
  }
  return changed
}

/** 别名表结构审计；返回问题清单，空 = 合规 */
export function auditH6CanonicalAliasTable(
  aliases: readonly H6AliasEntry[] = H6_OPALIAS,
  canonicals: readonly H6CanonicalDef[] = H6_CANONICAL_TYPES,
  baseline: Readonly<Record<string, string>> = BASELINE_TYPE_TO_BOARD,
): string[] {
  const issues: string[] = []
  const ids = new Set(canonicals.map((c) => c.id))
  if (canonicals.length !== 4 || ids.size !== 4) issues.push('canonical-count')
  for (const c of canonicals) if (!/^[a-z][a-z0-9._-]*$/.test(c.shortName)) issues.push(`canonical-ascii:${c.id}`)
  if (aliases.length !== 24) issues.push(`alias-count:${aliases.length}`)
  const seen = new Set<string>()
  const zhOwner = new Map<string, string>()
  for (const a of aliases) {
    if (seen.has(a.alias)) issues.push(`dup-alias:${a.alias}`)
    seen.add(a.alias)
    if (EXCLUDED.has(a.alias)) issues.push(`excluded-alias:${a.alias}`)
    if (!baseline[a.alias]) issues.push(`missing-baseline:${a.alias}`)
    if (!ids.has(a.canonical)) issues.push(`unknown-canonical:${a.canonical}`)
    if (!(H6_PRESET_IDS as readonly string[]).includes(a.presetId)) issues.push(`unknown-preset:${a.presetId}`)
    if (/[\u4e00-\u9fa5]/.test(a.alias)) {
      const prev = zhOwner.get(a.alias)
      if (prev && prev !== a.canonical) issues.push(`ambiguous-zh:${a.alias}`)
      zhOwner.set(a.alias, a.canonical)
    }
  }
  return issues
}
