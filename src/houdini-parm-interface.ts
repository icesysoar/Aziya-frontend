/**
 * houdini-parm-interface.ts — HDA 式「编辑参数界面」的声明覆盖层（纯函数）
 * ============================================================================
 * 参照 Houdini 21 HDA 的 Edit Parameter Interface：
 *  - 作者在节点类型上声明参数树（顺序 / folder / joinnext / nolabel / help / 显隐）；
 *  - 用户在单个节点实例上**只改布局**（把参数挪前挪后、换分组、改标签、无标签、与下一行同行、隐藏），
 *    样式（字体 / 颜色 / 行高 / 几何）永远由壳决定，不在声明里出现。
 *
 * 覆盖层住在 `node.data.parmInterface`，随工作流保存，不改节点类型定义。
 * 右栏参数编辑器 / 感叹号节点页 / 应用模式面板三处共用 applyParmInterface——
 * 同一颗节点三个地方看到同一份顺序与布局。
 */
import type { HoudiniFolderType, HoudiniParm } from './houdini-parameter-layout.ts'

export const PARM_FOLDER_TYPES: readonly HoudiniFolderType[] = [
  'collapsible', 'simple', 'tabs', 'radiobuttons', 'importblock', 'multiparm',
]

/** 单个参数实例上的界面覆盖：只有布局字段，没有颜色/字号/尺寸这类样式字段 */
export interface ParmLayoutOverride {
  label?: string
  folder?: string
  folderType?: HoudiniFolderType
  folderGroup?: string
  joinnext?: boolean
  nolabel?: boolean
  hidden?: boolean
}

export interface ParmInterface {
  /** 显式顺序（参数 key）；未列出的 key 保持声明顺序排在后面 */
  order?: string[]
  entries?: Record<string, ParmLayoutOverride>
}

const OVERRIDE_FIELDS = ['label', 'folder', 'folderType', 'folderGroup', 'joinnext', 'nolabel', 'hidden'] as const
type OverrideField = (typeof OVERRIDE_FIELDS)[number]
const BOOL_FIELDS: readonly OverrideField[] = ['joinnext', 'nolabel', 'hidden']
const TEXT_FIELDS: readonly OverrideField[] = ['label', 'folder', 'folderType', 'folderGroup']

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** 把盘上/节点上读来的任意值收紧成合法覆盖层；非法字段静默丢弃（不把坏数据带进渲染） */
export function normalizeParmInterface(raw: unknown): ParmInterface {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  const out: ParmInterface = {}
  if (Array.isArray(o.order)) {
    const seen = new Set<string>()
    const order: string[] = []
    for (const item of o.order) {
      if (typeof item !== 'string') continue
      const k = item.trim()
      if (!k || seen.has(k)) continue
      seen.add(k)
      order.push(k)
    }
    if (order.length) out.order = order
  }
  const rawEntries = o.entries
  if (rawEntries && typeof rawEntries === 'object' && !Array.isArray(rawEntries)) {
    const entries: Record<string, ParmLayoutOverride> = {}
    for (const [key, value] of Object.entries(rawEntries as Record<string, unknown>)) {
      const k = String(key || '').trim()
      if (!k || !value || typeof value !== 'object' || Array.isArray(value)) continue
      const src = value as Record<string, unknown>
      const entry: ParmLayoutOverride = {}
      if (typeof src.label === 'string' && src.label.trim()) entry.label = src.label.trim()
      if (typeof src.folder === 'string' && src.folder.trim()) entry.folder = src.folder.trim()
      if (typeof src.folderType === 'string' && PARM_FOLDER_TYPES.includes(src.folderType as HoudiniFolderType)) {
        entry.folderType = src.folderType as HoudiniFolderType
      }
      if (typeof src.folderGroup === 'string' && src.folderGroup.trim()) entry.folderGroup = src.folderGroup.trim()
      if (typeof src.joinnext === 'boolean') entry.joinnext = src.joinnext
      if (typeof src.nolabel === 'boolean') entry.nolabel = src.nolabel
      if (src.hidden === true) entry.hidden = true
      if (Object.keys(entry).length) entries[k] = entry
    }
    if (Object.keys(entries).length) out.entries = entries
  }
  return out
}

/** 按覆盖层的 order 排序（不应用其它覆盖、不删隐藏项）—— 供「编辑参数界面」列表用 */
export function sortParmsByInterface<T extends { key: string }>(parms: readonly T[], raw: unknown): T[] {
  const iface = normalizeParmInterface(raw)
  const order = iface.order
  if (!order || !order.length) return [...parms]
  const rank = new Map<string, number>()
  order.forEach((k, i) => rank.set(k, i))
  return parms
    .map((p, i) => ({ p, r: rank.has(p.key) ? rank.get(p.key)! : order.length + i }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.p)
}

/** 应用整个覆盖层：排序 → 改标签/分组/布局开关 → 隐藏项剔除。返回新数组，不改入参 */
export function applyParmInterface(parms: readonly HoudiniParm[], raw: unknown): HoudiniParm[] {
  const iface = normalizeParmInterface(raw)
  const entries = iface.entries || {}
  const ordered = sortParmsByInterface(parms, iface)
  const out: HoudiniParm[] = []
  for (const p of ordered) {
    const e = entries[p.key]
    if (!e) { out.push(p); continue }
    if (e.hidden) continue
    const next: HoudiniParm = { ...p }
    if (e.label !== undefined) next.label = e.label
    if (e.folder !== undefined) next.folder = e.folder
    if (e.folderType !== undefined) next.folderType = e.folderType
    if (e.folderGroup !== undefined) next.folderGroup = e.folderGroup
    if (e.joinnext !== undefined) next.joinnext = e.joinnext
    if (e.nolabel !== undefined) next.nolabel = e.nolabel
    out.push(next)
  }
  return out
}

/** 改一个参数的界面覆盖：字段传空串 / null / undefined = 清掉该项覆盖（回落到作者声明或壳默认） */
export function setParmOverride(
  raw: unknown,
  key: string,
  patch: Partial<Record<OverrideField, string | boolean | null | undefined>>,
): ParmInterface {
  const norm = normalizeParmInterface(raw)
  const k = String(key || '').trim()
  if (!k) return norm
  const entries: Record<string, ParmLayoutOverride> = { ...(norm.entries || {}) }
  const cur: Record<string, unknown> = { ...(entries[k] || {}) }
  for (const [field, value] of Object.entries(patch || {})) {
    if (!(OVERRIDE_FIELDS as readonly string[]).includes(field)) continue
    const f = field as OverrideField
    if (value === null || value === undefined || value === '') { delete cur[f]; continue }
    if ((BOOL_FIELDS as readonly string[]).includes(f)) {
      if (typeof value === 'boolean') cur[f] = value
      continue
    }
    if ((TEXT_FIELDS as readonly string[]).includes(f)) {
      if (typeof value !== 'string') continue
      const t = value.trim()
      if (!t) { delete cur[f]; continue }
      if (f === 'folderType' && !PARM_FOLDER_TYPES.includes(t as HoudiniFolderType)) continue
      cur[f] = t
    }
  }
  if (Object.keys(cur).length) entries[k] = cur as ParmLayoutOverride
  else delete entries[k]
  const next: ParmInterface = { ...norm }
  if (Object.keys(entries).length) next.entries = entries
  else delete next.entries
  return normalizeParmInterface(next)
}

/** 清掉一个参数的全部界面覆盖（顺序不动） */
export function clearParmOverride(raw: unknown, key: string): ParmInterface {
  const norm = normalizeParmInterface(raw)
  const k = String(key || '').trim()
  if (!norm.entries || !k || !hasOwn(norm.entries, k)) return norm
  const entries = { ...norm.entries }
  delete entries[k]
  const next: ParmInterface = { ...norm }
  if (Object.keys(entries).length) next.entries = entries
  else delete next.entries
  return normalizeParmInterface(next)
}

/** 清空整个覆盖层 */
export function clearParmInterface(): ParmInterface {
  return {}
}

/** 类型级 HDA 定义表：`节点类型 → 覆盖层`（壳数据根 settings/hda-parm-interfaces.json 的形状） */
export type ParmInterfaceDoc = Record<string, ParmInterface>

/** 整张类型表归一：类型键非法（空串/非字符串）丢弃；归一无内容的条目不留空位 */
export function normalizeParmInterfaceDoc(raw: unknown): ParmInterfaceDoc {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: ParmInterfaceDoc = {}
  for (const [type, value] of Object.entries(raw as Record<string, unknown>)) {
    const t = String(type || '').trim()
    if (!t) continue
    const iface = normalizeParmInterface(value)
    if (iface.order || iface.entries) out[t] = iface
  }
  return out
}

/**
 * 合并多层界面覆盖：从浅到深（包声明 → 类型级 HDA 定义 → 节点实例覆盖）。
 * order 后层有则整体取代前层；entries 逐字段合并，后层同名字段覆盖前层。
 * 结果等价于单层 applyParmInterface：渲染只认最终这一份，不重复排序。
 */
export function mergeParmInterfaces(...layers: readonly unknown[]): ParmInterface {
  let order: string[] | undefined
  const entries: Record<string, ParmLayoutOverride> = {}
  for (const raw of layers) {
    const iface = normalizeParmInterface(raw)
    if (iface.order) order = [...iface.order]
    if (iface.entries) {
      for (const [k, e] of Object.entries(iface.entries)) entries[k] = { ...(entries[k] || {}), ...e }
    }
  }
  const out: ParmInterface = {}
  if (order) out.order = order
  if (Object.keys(entries).length) out.entries = entries
  return normalizeParmInterface(out)
}

/** 逐层合并后再应用到参数树（三处入口同一口径） */
export function applyParmInterfaceLayers(parms: readonly HoudiniParm[], layers: readonly unknown[]): HoudiniParm[] {
  return applyParmInterface(parms, mergeParmInterfaces(...layers))
}

/** 把某个参数在界面里上移/下移一位（allKeys = 当前界面上的全部参数 key，含备用参数） */
export function moveParmInInterface(
  raw: unknown,
  allKeys: readonly string[],
  key: string,
  dir: -1 | 1,
): ParmInterface {
  const norm = normalizeParmInterface(raw)
  const keys = allKeys.filter((k, i) => !!k && allKeys.indexOf(k) === i)
  const ordered = sortParmsByInterface(keys.map((k) => ({ key: k })), norm).map((x) => x.key)
  const idx = ordered.indexOf(key)
  if (idx < 0) return norm
  const target = idx + dir
  if (target < 0 || target >= ordered.length) return norm
  const swapped = [...ordered]
  ;[swapped[idx], swapped[target]] = [swapped[target], swapped[idx]]
  return normalizeParmInterface({ ...norm, order: swapped })
}
