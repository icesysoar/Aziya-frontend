// blueprint-hda.ts — 用户蓝图的 HDA 资产身份、历史版本与变体（M4-d 第一片）
// 后端 /api/subgraph/* 只白名单保存 params 整袋，故资产元数据封在 params.__hda 这一个保留格里随唯一写通道走。
import { compareAssetVersions, isValidAssetVersion } from './shell-asset-version.ts'
import { hdaDocRef, hdaTypeIdOf, type HdaDocRef } from './hda-type-registry.ts'

export const BLUEPRINT_HDA_PARAM_KEY = '__hda'
export const DEFAULT_BLUEPRINT_NAMESPACE = 'user'
export const SHELL_BLUEPRINT_NAMESPACE = 'shell'
const NAMESPACE_RE = /^[a-z0-9][a-z0-9._-]*$/i

export interface BlueprintHdaHistoryEntry {
  version: number
  assetVersion: string
  savedAt?: string
  note?: string
  content: Record<string, unknown>
}

export interface BlueprintHdaVariant {
  id: string
  name: string
  description?: string
  assetVersion?: string
  widgetValues: Record<string, unknown>
}

export interface BlueprintHdaMeta {
  namespace: string
  assetVersion: string
  history: BlueprintHdaHistoryEntry[]
  variants: BlueprintHdaVariant[]
}

export interface BlueprintAssetIdentity {
  id: string
  name: string
  namespace: string
  assetVersion: string
  version: number
  assetId: string
  qualifiedName: string
  typeId: string
  typeRef: HdaDocRef | null
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const intVersion = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

/** 旧蓝图整数版本到语义版本的确定性映射（v1 → 1.0.0）。 */
export function assetVersionOfIntVersion(v: unknown): string {
  return intVersion(v) + '.0.0'
}

/** 归属命名空间归一：非法值一律回落到 user，绝不猜第二个归属。 */
export function normalizeBlueprintNamespace(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return NAMESPACE_RE.test(s) ? s.toLowerCase() : DEFAULT_BLUEPRINT_NAMESPACE
}

/** 设置归属时的判红：shell 是壳保留前缀，外置/用户命名空间不得占用。 */
export function validateBlueprintNamespace(raw: unknown): string {
  const s = String(raw ?? '').trim()
  if (!NAMESPACE_RE.test(s)) return '蓝图归属前缀只能用字母、数字、点、下划线和连字符'
  if (s.toLowerCase().startsWith(SHELL_BLUEPRINT_NAMESPACE + '.')) return 'shell. 是壳保留前缀，用户蓝图不能占用'
  return ''
}

function metaSlotOf(def: unknown): Record<string, unknown> {
  return obj(obj(obj(def).params)[BLUEPRINT_HDA_PARAM_KEY])
}

/** 读资产元数据；坏数据不抛、按存量蓝图回落，绝不静默改写用户文件。 */
export function readBlueprintHdaMeta(def: unknown): BlueprintHdaMeta {
  const src = obj(def)
  const slot = metaSlotOf(src)
  const ns = normalizeBlueprintNamespace(slot.namespace)
  const currentVersion = intVersion(src.version)
  const rawAsset = String(slot.assetVersion || '')
  const historyRaw = arr(slot.history).map((x) => obj(x))
  const currentHistory = historyRaw.find((x) => intVersion(x.version) === currentVersion)
  const assetVersion = isValidAssetVersion(rawAsset) ? rawAsset
    : (currentHistory && isValidAssetVersion(String(currentHistory.assetVersion)) ? String(currentHistory.assetVersion) : assetVersionOfIntVersion(currentVersion))
  const history: BlueprintHdaHistoryEntry[] = []
  const seenV = new Set<number>()
  const seenA = new Set<string>()
  for (const item of arr(slot.history)) {
    const e = obj(item)
    const v = intVersion(e.version)
    const a = String(e.assetVersion || '')
    if (!isValidAssetVersion(a) || seenV.has(v) || seenA.has(a)) continue
    seenV.add(v)
    seenA.add(a)
    history.push({
      version: v,
      assetVersion: a,
      ...(typeof e.savedAt === 'string' ? { savedAt: e.savedAt } : {}),
      ...(typeof e.note === 'string' ? { note: e.note } : {}),
      content: clone(obj(e.content)),
    })
  }
  history.sort((a, b) => a.version - b.version || compareAssetVersions(a.assetVersion, b.assetVersion))
  const variants: BlueprintHdaVariant[] = []
  const variantIds = new Set<string>()
  for (const item of arr(slot.variants)) {
    const e = obj(item)
    const id = String(e.id || '').trim()
    const name = String(e.name || '').trim()
    if (!id || !name || variantIds.has(id)) continue
    const wv = obj(e.widgetValues)
    if (e.widgetValues != null && (typeof e.widgetValues !== 'object' || Array.isArray(e.widgetValues))) continue
    if (e.assetVersion != null && !isValidAssetVersion(String(e.assetVersion))) continue
    variantIds.add(id)
    variants.push({
      id,
      name,
      ...(typeof e.description === 'string' ? { description: e.description } : {}),
      ...(typeof e.assetVersion === 'string' ? { assetVersion: e.assetVersion } : {}),
      widgetValues: clone(wv),
    })
  }
  return { namespace: ns, assetVersion, history, variants }
}

/** 生成一份新蓝图的初始 HDA 元数据。 */
export function initialBlueprintHdaMeta(namespace = DEFAULT_BLUEPRINT_NAMESPACE, assetVersion = '1.0.0'): BlueprintHdaMeta {
  return { namespace: normalizeBlueprintNamespace(namespace), assetVersion, history: [], variants: [] }
}

/** 写入资产元数据（不可变）；整数版本↔语义版本必须一一对应，重复 id/版本一律判红。 */
export function withBlueprintHdaMeta<T extends Record<string, unknown>>(def: T, meta: BlueprintHdaMeta): T {
  const nsErr = validateBlueprintNamespace(meta.namespace)
  if (nsErr) throw new Error(nsErr)
  if (!isValidAssetVersion(meta.assetVersion)) throw new Error('蓝图资产版本非法：' + String(meta.assetVersion))
  if (meta.history.some((e) => e.assetVersion === meta.assetVersion) && !meta.history.some((e) => e.version === intVersion(def.version) && e.assetVersion === meta.assetVersion)) {
    throw new Error('蓝图当前资产版本与历史版本撞号：' + meta.assetVersion)
  }
  const seenV = new Set<number>()
  const seenA = new Set<string>()
  for (const e of meta.history) {
    if (seenV.has(e.version) || seenA.has(e.assetVersion)) throw new Error('蓝图历史版本重复：' + e.assetVersion)
    if (!isValidAssetVersion(e.assetVersion)) throw new Error('蓝图历史版本非法：' + e.assetVersion)
    seenV.add(e.version)
    seenA.add(e.assetVersion)
  }
  const seenId = new Set<string>()
  for (const v of meta.variants) {
    if (!v.id || !v.name) throw new Error('蓝图变体缺 id 或 name')
    if (seenId.has(v.id)) throw new Error('蓝图变体 id 重复：' + v.id)
    if (v.assetVersion && !isValidAssetVersion(v.assetVersion)) throw new Error('蓝图变体版本非法：' + v.assetVersion)
    seenId.add(v.id)
  }
  const params = { ...obj(def.params), [BLUEPRINT_HDA_PARAM_KEY]: clone(meta) }
  return { ...def, params }
}

/** 蓝图的稳定身份：归属 + id，名字冲突时仍可唯一区分。 */
export function blueprintAssetIdentityOf(def: unknown): BlueprintAssetIdentity {
  const src = obj(def)
  const meta = readBlueprintHdaMeta(src)
  const id = String(src.id || '')
  const name = String(src.display_name || src.name || id)
  return {
    id,
    name,
    namespace: meta.namespace,
    assetVersion: meta.assetVersion,
    version: intVersion(src.version),
    assetId: meta.namespace + ':' + id,
    qualifiedName: meta.namespace + '/' + name,
    typeId: hdaTypeIdOfDef(src),
    typeRef: hdaTypeRefOf(src),
  }
}

/** 归属名：全局唯一身份的显示形态。 */
export function blueprintQualifiedName(namespace: unknown, name: unknown): string {
  return normalizeBlueprintNamespace(namespace) + '/' + String(name ?? '')
}

/** 蓝图定义对应的 HDA 类型 id（归属::名字；取定义名，display_name 改了也不动身份）。 */
export function hdaTypeIdOfDef(def: unknown): string {
  const src = obj(def)
  const name = String(src.name || src.display_name || src.id || '').trim()
  if (!name) return ''
  return hdaTypeIdOf(readBlueprintHdaMeta(src).namespace, name)
}

/** 文档里只存这一格引用（不内联定义）：{ $hdaRef: 归属::名字, version }。 */
export function hdaTypeRefOf(def: unknown, version?: unknown): HdaDocRef | null {
  const src = obj(def)
  const id = hdaTypeIdOfDef(src)
  if (!id) return null
  return hdaDocRef(id, intVersion(version === undefined ? src.version : version))
}

/** 只取随版本封存的内容段；剥掉 __hda 自身避免快照套快照。 */
export function contentSnapshotOfDef(def: unknown): Record<string, unknown> {
  const src = obj(def)
  const params = obj(src.params)
  const { [BLUEPRINT_HDA_PARAM_KEY]: _hda, ...cleanParams } = params
  return clone({
    inputs: arr(src.inputs),
    outputs: arr(src.outputs),
    nodes: arr(src.nodes),
    links: arr(src.links),
    groups: arr(src.groups),
    ...(Object.keys(cleanParams).length ? { params: cleanParams } : {}),
    ...(src.defaults && typeof src.defaults === 'object' ? { defaults: src.defaults } : {}),
  })
}

/** 语义版本递增：接口/参数有删除算不兼容（升次版），否则升修版。 */
export function bumpBlueprintAssetVersion(prev: unknown, breaking = false): string {
  const s = isValidAssetVersion(prev) ? String(prev) : '1.0.0'
  const parts = s.split('-')[0].split('.').map((x) => Number(x) || 0)
  const next = breaking ? [parts[0], parts[1] + 1, 0] : [parts[0], parts[1], parts[2] + 1]
  return next.join('.')
}

/** 写回新版本时把旧定义封进历史表，并生成新语义版本；旧快照只读不复用对象。 */
export function sealBlueprintHdaDef(
  previousDef: unknown,
  nextContent: Record<string, unknown>,
  opts: { assetVersion?: string; breaking?: boolean; note?: string; savedAt?: string } = {},
): Record<string, unknown> {
  const prev = obj(previousDef)
  const meta = readBlueprintHdaMeta(prev)
  const prevVersion = intVersion(prev.version)
  const nextVersion = Math.max(intVersion(nextContent.version), prevVersion + 1)
  const hasContent = arr(prev.nodes).length > 0 || arr(prev.inputs).length > 0 || arr(prev.outputs).length > 0
  const history = hasContent
    ? [...meta.history.filter((e) => e.version !== prevVersion), {
      version: prevVersion,
      assetVersion: meta.assetVersion,
      ...(opts.savedAt ? { savedAt: opts.savedAt } : {}),
      ...(opts.note ? { note: opts.note } : {}),
      content: contentSnapshotOfDef(prev),
    }]
    : [...meta.history]
  history.sort((a, b) => a.version - b.version)
  const assetVersion = isValidAssetVersion(opts.assetVersion)
    ? String(opts.assetVersion)
    : bumpBlueprintAssetVersion(meta.assetVersion, !!opts.breaking)
  return withBlueprintHdaMeta({ ...clone(nextContent), version: nextVersion }, {
    ...meta,
    assetVersion,
    history,
  })
}

/** 按语义版本取历史快照；取不到就明确返回 null，不猜「最新版」。 */
export function findBlueprintHistoryVersion(def: unknown, assetVersion: unknown): BlueprintHdaHistoryEntry | null {
  const target = String(assetVersion || '')
  if (!isValidAssetVersion(target)) return null
  return readBlueprintHdaMeta(def).history.find((e) => e.assetVersion === target) ?? null
}

/** 蓝图定义里的变体列表与单变体查询。 */
export function blueprintVariantsOf(def: unknown): BlueprintHdaVariant[] {
  return readBlueprintHdaMeta(def).variants
}

export function findBlueprintVariant(def: unknown, variantId: unknown): BlueprintHdaVariant | null {
  const id = String(variantId || '').trim()
  if (!id) return null
  return blueprintVariantsOf(def).find((v) => v.id === id) ?? null
}

/** 整体替换蓝图变体目录（供测试与后续 UI 编辑口使用）。 */
export function withBlueprintVariants<T extends Record<string, unknown>>(def: T, variants: BlueprintHdaVariant[]): T {
  return withBlueprintHdaMeta(def, { ...readBlueprintHdaMeta(def), variants })
}
