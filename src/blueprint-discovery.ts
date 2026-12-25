// blueprint-discovery.ts — HDA 1:1 蓝图发现与库清单判据（SPEC §4.6）
// 清单：内部名 / Label / 版本 / 来源标记 / 当前定义；Tab 菜单：按 category 分组、默认最高 typeVersion、
// 可切显示全部版本、搜索匹配内部名与 Label；「使用这个定义」把某版本设为当前定义（会话内有效）。
import {
  blueprintInternalNameOf, compareBlueprintTypeVersions, readBlueprintHdaMeta, type BlueprintTypeVersion,
} from './blueprint-hda.ts'
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { isOpdefRef, resolveOpdefRef, type OpdefRefResult } from './blueprint-opdef-ref.ts'

export interface BlueprintDiscoveryEntry {
  id: string
  namespace: string
  /** 干名（内部名中间段；Label 变的只是 display_name，不改它） */
  name: string
  /** 内部名 归属::名字[::N] */
  internalName: string
  label: string
  category: string
  typeVersion: BlueprintTypeVersion
  upgradeVersion: number
  assetVersion: string
  version: number
  source: 'user' | 'workflow'
  isCurrent: boolean
  icon: string
  /** 图标字段写成 opdef: 引用时的解析结果（其余为 null） */
  iconOpdef: OpdefRefResult | null
  /** 图标引用缺失/成环时的可读提示（空串 = 无提示；界面显示它而不是留白） */
  iconNotice: string
  key: string
}

export interface BlueprintTabMenuItem {
  kind: 'blueprint'
  id: string
  name: string
  label: string
  internalName: string
  category: string
  typeVersion: BlueprintTypeVersion
  icon: string
  iconNotice: string
  source: 'user' | 'workflow'
  isCurrent: boolean
}

const SOURCE_LABEL: Record<string, string> = { user: '用户库', workflow: '工作流带入' }

export interface BlueprintSourceLabelOpts {
  /** 蓝图定义：其 params.__hda.opdef.source / help 写成 opdef: 引用时作为来源说明解析出来 */
  def?: unknown
  defs?: Record<string, unknown> | null
  /** 直接给来源说明引用（优先于从 def 里读到的） */
  ref?: unknown
}

/** def 里可放「来源说明」的 opdef: 槽（params.__hda.opdef.source / help 或顶层 opdef 同名槽）。 */
function sourceNoteRefOf(def: unknown): string {
  if (!def || typeof def !== 'object') return ''
  const src = def as Record<string, unknown>
  const params = src.params && typeof src.params === 'object' ? src.params as Record<string, unknown> : {}
  for (const sec of [params.__hda, src]) {
    const opdef = sec && typeof sec === 'object' ? (sec as Record<string, unknown>).opdef : null
    const o = opdef && typeof opdef === 'object' ? opdef as Record<string, unknown> : {}
    for (const k of ['source', 'help']) {
      if (typeof o[k] === 'string' && String(o[k]).trim()) return String(o[k]).trim()
    }
  }
  return ''
}

/**
 * 来源展示文案：user → 用户库，workflow → 工作流带入。
 * 传了 def/ref 时再把来源说明（opdef: 内嵌文本）接上；引用缺失/成环则附可读提示（不留白）。
 */
export function blueprintSourceLabel(source: unknown, opts: BlueprintSourceLabelOpts = {}): string {
  const base = SOURCE_LABEL[String(source)] || SOURCE_LABEL.user
  const raw = opts.ref !== undefined ? opts.ref : sourceNoteRefOf(opts.def)
  const note = typeof raw === 'string' ? raw.trim() : ''
  if (!note) return base
  if (!isOpdefRef(note)) return base + ' · ' + note
  const res = resolveOpdefRef(note, opts.defs, { from: opts.def })
  return base + ' · ' + (res.ok ? res.content : res.display)
}

const preferred = new Map<string, string>()

/** 仅测试用：清掉「使用这个定义」的会话偏好。 */
export function resetBlueprintDiscoveryPreferences(): void {
  preferred.clear()
}

/** 「使用这个定义」：把某版本设为同 namespace+干名 的当前定义；定义不存在返回 false。 */
export function useBlueprintDefinition(id: unknown, defs: Record<string, unknown> | null | undefined): boolean {
  const key = String(id ?? '').trim()
  if (!key || !defs) return false
  const hit = Object.entries(defs).find(([k, raw]) => {
    const c = canonicalBlueprintDef(raw, k)
    return !!c && (c.id === key || k === key)
  })
  if (!hit) return false
  const c = canonicalBlueprintDef(hit[1], hit[0])!
  const meta = readBlueprintHdaMeta(c)
  preferred.set(meta.namespace + '::' + String(c.name), c.id)
  return true
}

export function preferredBlueprintDefinitionId(key: string): string {
  return preferred.get(key) || ''
}

/** 同 namespace+干名 下的当前定义：优先会话偏好（若该版本仍在），否则 typeVersion 最高者（并列取 version 高/ id 稳定序）。 */
function currentIdOf(key: string, list: BlueprintDiscoveryEntry[]): string {
  const want = preferred.get(key)
  if (want) {
    const hit = list.find((e) => e.id === want)
    if (hit) return hit.id
  }
  const top = [...list].sort((a, b) => compareBlueprintTypeVersions(b.typeVersion, a.typeVersion) || (b.version - a.version) || String(a.id).localeCompare(String(b.id)))[0]
  return top ? top.id : ''
}

/**
 * 从 defs 表算出发现清单。
 * - allVersions 缺省 false：每个 namespace+干名 只列当前定义（最高 typeVersion 或会话偏好）；
 * - query 匹配内部名、Label、干名（不区分大小写）。
 */
export function blueprintEntriesFromDefs(
  defs: Record<string, unknown> | null | undefined,
  opts: { allVersions?: boolean; query?: string } = {},
): BlueprintDiscoveryEntry[] {
  const byKey = new Map<string, BlueprintDiscoveryEntry[]>()
  for (const [k, raw] of Object.entries(defs || {})) {
    const c = canonicalBlueprintDef(raw, k)
    if (!c) continue
    const meta = readBlueprintHdaMeta(c)
    const stem = String(c.name || c.display_name || c.id || '').trim()
    if (!stem) continue
    const key = meta.namespace + '::' + stem
    // 图标写成 opdef: 引用时解析内嵌图标；缺失/成环给可读提示（界面显示提示而不是空白）
    const iconOpdef = isOpdefRef(meta.icon) ? resolveOpdefRef(meta.icon, defs, { fromKey: k }) : null
    const entry: BlueprintDiscoveryEntry = {
      id: c.id,
      namespace: meta.namespace,
      name: stem,
      internalName: blueprintInternalNameOf(meta, stem),
      label: String(c.display_name || stem),
      category: String(c.category || '用户'),
      typeVersion: meta.typeVersion,
      upgradeVersion: meta.upgradeVersion,
      assetVersion: meta.assetVersion,
      version: c.version,
      source: meta.source === 'workflow' ? 'workflow' : 'user',
      isCurrent: false,
      icon: meta.icon || 'blueprint',
      iconOpdef,
      iconNotice: iconOpdef && !iconOpdef.ok ? iconOpdef.display : '',
      key,
    }
    const list = byKey.get(key)
    if (list) list.push(entry)
    else byKey.set(key, [entry])
  }
  const all: BlueprintDiscoveryEntry[] = []
  for (const [key, list] of byKey) {
    const cur = currentIdOf(key, list)
    for (const e of list) {
      e.isCurrent = e.id === cur
      if (opts.allVersions || e.isCurrent) all.push(e)
    }
  }
  const q = String(opts.query ?? '').trim().toLowerCase()
  const filtered = q
    ? all.filter((e) => e.internalName.toLowerCase().includes(q) || e.label.toLowerCase().includes(q) || e.name.toLowerCase().includes(q))
    : all
  return filtered.sort((a, b) =>
    a.category.localeCompare(b.category, 'zh-CN')
    || a.label.localeCompare(b.label, 'zh-CN')
    || compareBlueprintTypeVersions(b.typeVersion, a.typeVersion)
    || String(a.id).localeCompare(String(b.id)))
}

/** 同一 namespace+干名 下的候选定义数（多版本/多来源时才提供「使用这个定义」/「跳转到当前定义」）。 */
export function blueprintDefinitionCount(key: string, defs: Record<string, unknown> | null | undefined): number {
  const groups: Array<{ group: string; id: string }> = []
  let target = ''
  for (const [k, raw] of Object.entries(defs || {})) {
    const c = canonicalBlueprintDef(raw, k)
    if (!c) continue
    const meta = readBlueprintHdaMeta(c)
    const stem = String(c.name || c.display_name || c.id || '').trim()
    if (!stem) continue
    const group = meta.namespace + '::' + stem
    groups.push({ group, id: c.id })
    if (key === c.id || key === group) target = group
  }
  if (!target) return 0
  return groups.filter((g) => g.group === target).length
}

/** 找到某 id（或 namespace::干名）的当前定义条目（供「跳转到当前定义」）。 */
export function currentBlueprintEntryOf(
  key: string,
  defs: Record<string, unknown> | null | undefined,
): BlueprintDiscoveryEntry | null {
  const all = blueprintEntriesFromDefs(defs, { allVersions: true })
  const self = all.find((e) => e.id === key || e.key === key) || all.find((e) => e.id === key)
  const groupKey = self ? self.key : key
  return all.find((e) => e.isCurrent && e.key === groupKey) || null
}

/** Tab 菜单收录蓝图定义（按输入 query 过滤/排序，UI 侧再按 category 分组展示）。 */
export function blueprintTabMenuItems(
  defs: Record<string, unknown> | null | undefined,
  opts: { allVersions?: boolean; query?: string } = {},
): BlueprintTabMenuItem[] {
  return blueprintEntriesFromDefs(defs, opts).map((e) => ({
    kind: 'blueprint' as const,
    id: e.id,
    name: e.id,
    label: e.label,
    internalName: e.internalName,
    category: e.category,
    typeVersion: e.typeVersion,
    icon: e.icon,
    iconNotice: e.iconNotice,
    source: e.source,
    isCurrent: e.isCurrent,
  }))
}
