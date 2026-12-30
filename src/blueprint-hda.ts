// blueprint-hda.ts — 用户蓝图的 HDA 资产身份、历史版本与变体（M4-d 第一片）
// 后端 /api/subgraph/* 只白名单保存 params 整袋，故资产元数据封在 params.__hda 这一个保留格里随唯一写通道走。
import { compareAssetVersions, isValidAssetVersion } from './shell-asset-version.ts'
import { hdaDocRef, hdaTypeIdOf, type HdaDocRef } from './hda-type-registry.ts'
import { HDA_APPEARANCE_PROFILE_IDS, isHdaAppearanceProfileId, type HdaAppearanceProfileId } from './hda-appearance-registry.ts'

export const BLUEPRINT_HDA_PARAM_KEY = '__hda'
/** 外观档字段键（封在 params.__hda 内，随保存/同步白名单透传；不参与 typeVersion 计算） */
export const BLUEPRINT_HDA_APPEARANCE_KEY = 'appearanceProfile'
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
  /** 变体外观档（H1 四档闭表；缺省 = 未绑定，老蓝图无该键时逐字节不变） */
  appearanceProfile?: HdaAppearanceProfileId
}

export type BlueprintHdaSource = 'user' | 'workflow'

/** 类型名版本段：旧整数写法（2）保持 number；Houdini 点分写法（'2.0' / '19.1.3'）原样存字符串不丢段。 */
export type BlueprintTypeVersion = number | string

export interface BlueprintHdaMeta {
  namespace: string
  /** 类型名版本段（破坏性改版 +1，进内部名 `归属::名字::N`；1 时省略不写；点分写法如 `2.0` / `19.1.3` 原串保留） */
  typeVersion: BlueprintTypeVersion
  /** 兼容升级版本（= 定义顶层 version 的镜像；驱动载图升级提示/回退） */
  upgradeVersion: number
  assetVersion: string
  /** 图标名（空串 = 用默认蓝图图标） */
  icon: string
  source: BlueprintHdaSource
  history: BlueprintHdaHistoryEntry[]
  variants: BlueprintHdaVariant[]
  /** 外观档（H1 四档闭表；缺省 = 老蓝图，不写槽位、不产生新 typeVersion） */
  appearanceProfile?: HdaAppearanceProfileId
}

export interface BlueprintAssetIdentity {
  id: string
  name: string
  namespace: string
  typeVersion: BlueprintTypeVersion
  internalName: string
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
const positiveIntOrNull = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 && Math.floor(n) === n ? n : null
}

const INT_TYPE_VERSION_RE = /^[1-9]\d*$/
// 点分写法：主段为正整数，后续各段为非负整数（不允许前导零），如 2.0 / 19.1.3。
const DOTTED_TYPE_VERSION_RE = /^[1-9]\d*(?:\.(?:0|[1-9]\d*))+$/

const typeVersionOfToken = (raw: unknown): BlueprintTypeVersion | null => {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (INT_TYPE_VERSION_RE.test(s)) {
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  return DOTTED_TYPE_VERSION_RE.test(s) ? s : null
}

/** 归一 typeVersion：整数 → number（旧行为）；点分数字 → 原串（保段）；其余 null（绝不静默当 1）。 */
export function normalizeBlueprintTypeVersion(raw: unknown): BlueprintTypeVersion | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 1 && Math.floor(raw) === raw ? raw : null
  if (typeof raw === 'string') return typeVersionOfToken(raw)
  return null
}

/** 外观档归一：只认 H1 登记的四档闭表；未知/非法一律 null（不猜档，不回落成假档）。 */
export function normalizeBlueprintAppearance(raw: unknown): HdaAppearanceProfileId | null {
  return isHdaAppearanceProfileId(raw) ? raw : null
}

/** 类型版本比较：点分按段数值比（2.10 > 2.9、19.1.3 > 2.0），缺段补 0；非法版本排最前。 */
export function compareBlueprintTypeVersions(a: unknown, b: unknown): number {
  const av = normalizeBlueprintTypeVersion(a)
  const bv = normalizeBlueprintTypeVersion(b)
  if (av === null && bv === null) return 0
  if (av === null) return -1
  if (bv === null) return 1
  const as = String(av).split('.').map(Number)
  const bs = String(bv).split('.').map(Number)
  const len = Math.max(as.length, bs.length)
  for (let i = 0; i < len; i++) {
    const x = as[i] ?? 0
    const y = bs[i] ?? 0
    if (x !== y) return x - y
  }
  return 0
}

/** 类型版本判红：合法返回空串；非法返回可读错误（如 ::2.x 会明确说明只收正整数或点分数字版本）。 */
export function validateBlueprintTypeVersion(raw: unknown): string {
  if (normalizeBlueprintTypeVersion(raw) !== null) return ''
  return '蓝图类型版本必须是正整数或点分数字版本（如 2 / 2.0 / 19.1.3）：' + String(raw)
}

export interface ParsedBlueprintTypeVersion {
  /** 归一后的版本：整数为 number（旧行为），点分写法为原串 */
  version: BlueprintTypeVersion
  /** 版本文本（'2.0' 保留尾随段，不会退化成 '2'） */
  text: string
  segments: number[]
  major: number
  /** 次版本；只有一段（旧整数写法）时为 null */
  minor: number | null
  /** 第三段；不足三段时为 null */
  patch: number | null
}

/** 解析版本段本身：`2` / `2.0` / `19.1.3` 均可读出主次/多段；非法返回 null。 */
export function parseBlueprintTypeVersion(raw: unknown): ParsedBlueprintTypeVersion | null {
  if (raw === undefined || raw === null) return null
  const version = normalizeBlueprintTypeVersion(raw)
  if (version === null) return null
  const text = String(version)
  const segments = text.split('.').map(Number)
  return {
    version,
    text,
    segments,
    major: segments[0],
    minor: segments.length > 1 ? segments[1] : null,
    patch: segments.length > 2 ? segments[2] : null,
  }
}

/** 内部名版本后缀：1（含缺省）省略不写，其余原样追加（整数 `::2` / 点分 `::2.0`）。 */
function typeVersionSegmentOf(tv: BlueprintTypeVersion): string {
  return tv === 1 ? '' : `::${tv}`
}

/** 破坏性改版升主版本：整数 +1；点分只升第一段并保留其余段（2.0 → 3.0，19.1.3 → 20.1.3）。 */
function bumpBlueprintMajorTypeVersion(tv: BlueprintTypeVersion): BlueprintTypeVersion {
  const text = String(tv)
  if (!text.includes('.')) return Number(tv) + 1
  const segments = text.split('.')
  segments[0] = String(Number(segments[0]) + 1)
  return segments.join('.')
}

/** 内部名：`归属::名字`，typeVersion 不为 1 时追加 `::N`；支持旧整数 `::2` 与点分 `::2.0` / `::19.1.3`。 */
export function blueprintInternalNameOf(meta: { namespace?: unknown; typeVersion?: unknown } | null | undefined, name: unknown): string {
  const n = String(name ?? '').trim()
  if (!n) return ''
  const ns = normalizeBlueprintNamespace(meta?.namespace)
  const rawTv = meta?.typeVersion
  const tv = rawTv === undefined ? 1 : normalizeBlueprintTypeVersion(rawTv)
  if (tv === null) throw new Error(validateBlueprintTypeVersion(rawTv))
  return `${ns}::${n}` + typeVersionSegmentOf(tv)
}

/** 内部名薄解析（不走 R15 包类型的单段语法）：`归属::名字`、`归属::名字::2`、`归属::名字::2.0`/`::19.1.3`，非法返回 null。 */
export function parseBlueprintInternalName(raw: unknown): { namespace: string; name: string; typeVersion: BlueprintTypeVersion } | null {
  const s = String(raw ?? '').trim()
  const parts = s.split('::')
  if (parts.length < 2 || parts.length > 3) return null
  const nsRaw = parts[0].trim()
  const name = parts[1].trim()
  if (!nsRaw || !name || !NAMESPACE_RE.test(nsRaw)) return null
  let typeVersion: BlueprintTypeVersion = 1
  if (parts.length === 3) {
    const tv = normalizeBlueprintTypeVersion(parts[2].trim())
    if (tv === null) return null
    typeVersion = tv
  }
  return { namespace: nsRaw.toLowerCase(), name, typeVersion }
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
    const rawAppearance = e[BLUEPRINT_HDA_APPEARANCE_KEY]
    variantIds.add(id)
    variants.push({
      id,
      name,
      ...(typeof e.description === 'string' ? { description: e.description } : {}),
      ...(typeof e.assetVersion === 'string' ? { assetVersion: e.assetVersion } : {}),
      widgetValues: clone(wv),
      ...(isHdaAppearanceProfileId(rawAppearance) ? { appearanceProfile: rawAppearance } : {}),
    })
  }
  const rawTypeVersion = slot.typeVersion
  const parsedTypeVersion = rawTypeVersion === undefined ? 1 : normalizeBlueprintTypeVersion(rawTypeVersion)
  const typeVersion: BlueprintTypeVersion = parsedTypeVersion === null ? 1 : parsedTypeVersion
  const upgradeVersion = src.version != null ? intVersion(src.version) : (positiveIntOrNull(slot.upgradeVersion) ?? 1)
  const icon = typeof slot.icon === 'string' ? slot.icon : ''
  const source: BlueprintHdaSource = slot.source === 'workflow' ? 'workflow' : 'user'
  // 坏槽位里的未知档名静默回落（不抛、不猜档）；老蓝图无该键时返回值逐字节不变。
  const appearanceProfile = normalizeBlueprintAppearance(slot[BLUEPRINT_HDA_APPEARANCE_KEY])
  return {
    namespace: ns, typeVersion, upgradeVersion, assetVersion, icon, source, history, variants,
    ...(appearanceProfile !== null ? { appearanceProfile } : {}),
  }
}

/** 生成一份新蓝图的初始 HDA 元数据。 */
export function initialBlueprintHdaMeta(namespace = DEFAULT_BLUEPRINT_NAMESPACE, assetVersion = '1.0.0'): BlueprintHdaMeta {
  return {
    namespace: normalizeBlueprintNamespace(namespace), typeVersion: 1, upgradeVersion: 1,
    assetVersion, icon: '', source: 'user', history: [], variants: [],
  }
}

/** 写入资产元数据（不可变）；整数版本↔语义版本必须一一对应，重复 id/版本一律判红。 */
export function withBlueprintHdaMeta<T extends Record<string, unknown>>(def: T, meta: BlueprintHdaMeta): T {
  const nsErr = validateBlueprintNamespace(meta.namespace)
  if (nsErr) throw new Error(nsErr)
  if (!isValidAssetVersion(meta.assetVersion)) throw new Error('蓝图资产版本非法：' + String(meta.assetVersion))
  const typeVersion = meta.typeVersion === undefined ? 1 : normalizeBlueprintTypeVersion(meta.typeVersion)
  if (typeVersion === null) throw new Error(validateBlueprintTypeVersion(meta.typeVersion))
  const upgradeIn = meta.upgradeVersion === undefined ? undefined : positiveIntOrNull(meta.upgradeVersion)
  if (meta.upgradeVersion !== undefined && upgradeIn === null) throw new Error('蓝图升级版本必须是正整数：' + String(meta.upgradeVersion))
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
  const upgradeVersion = def.version != null ? intVersion(def.version) : (upgradeIn ?? 1)
  // 外观档只按 H1 闭表收下或判红，绝不参与 typeVersion / upgradeVersion 计算。
  const appearanceProfile = meta.appearanceProfile === undefined
    ? undefined
    : normalizeBlueprintAppearance(meta.appearanceProfile)
  if (meta.appearanceProfile !== undefined && appearanceProfile === null) {
    throw new Error('蓝图外观档必须是 H1 登记的四档之一（' + HDA_APPEARANCE_PROFILE_IDS.join(' / ') + '）：' + String(meta.appearanceProfile))
  }
  // 透传槽内附加字段（如分发声明 dependencies）：known 字段归一，其余原样保留，别把包元数据写丢。
  const KNOWN_META_KEYS = new Set([
    'namespace', 'typeVersion', 'upgradeVersion', 'assetVersion', 'icon', 'source', 'history', 'variants',
    BLUEPRINT_HDA_APPEARANCE_KEY,
  ])
  const extra: Record<string, unknown> = {}
  for (const k of Object.keys(meta)) {
    if (!KNOWN_META_KEYS.has(k) && (meta as unknown as Record<string, unknown>)[k] !== undefined) {
      extra[k] = clone((meta as unknown as Record<string, unknown>)[k])
    }
  }
  const stored = {
    ...extra,
    namespace: normalizeBlueprintNamespace(meta.namespace),
    typeVersion: typeVersion,
    upgradeVersion,
    assetVersion: meta.assetVersion,
    icon: typeof meta.icon === 'string' ? meta.icon : '',
    source: meta.source === 'workflow' ? 'workflow' : 'user',
    history: meta.history,
    variants: meta.variants,
    ...(appearanceProfile !== undefined ? { [BLUEPRINT_HDA_APPEARANCE_KEY]: appearanceProfile } : {}),
  }
  const params = { ...obj(def.params), [BLUEPRINT_HDA_PARAM_KEY]: clone(stored) }
  return { ...def, params }
}

/** 蓝图的稳定身份：归属 + id，名字冲突时仍可唯一区分。 */
export function blueprintAssetIdentityOf(def: unknown): BlueprintAssetIdentity {
  const src = obj(def)
  const meta = readBlueprintHdaMeta(src)
  const id = String(src.id || '')
  const name = String(src.display_name || src.name || id)
  const stem = String(src.name || src.display_name || src.id || '').trim()
  return {
    id,
    name,
    namespace: meta.namespace,
    typeVersion: meta.typeVersion,
    internalName: blueprintInternalNameOf(meta, stem),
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
  const meta = readBlueprintHdaMeta(src)
  return hdaTypeIdOf(meta.namespace, name) + typeVersionSegmentOf(meta.typeVersion)
}

/** 文档里只存这一格引用（不内联定义）：{ $hdaRef: 归属::名字[::typeVersion], version }。 */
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
    ...(Array.isArray(src.paramInterface) ? { paramInterface: clone(src.paramInterface) } : {}),
    ...(Array.isArray(src.promotedParams) ? { promotedParams: clone(src.promotedParams) } : {}),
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

// ---- H7：一份 HDA 四变体绑定四档（纯函数、确定性、加法改动；不复用 H3 元级往返白名单） ----

export interface VariantAppearanceBinding {
  readonly variantId: string
  readonly profileId: HdaAppearanceProfileId
  /** H6 injectScopedProfile 用的稳定实例 id：只随 HDA id + 变体 id 变化，切档不变 */
  readonly instanceId: string
}

export interface BindVariantAppearanceOptions {
  /** 定向切档：同时给 variantId 与 profileId；省略则按四变体顺序与四档一一绑定 */
  readonly variantId?: unknown
  readonly profileId?: unknown
}

/** 变体作用域实例 id（供 H6 按实例 id 隔离注入；切档不改变，绝不串扰其他变体） */
export function hdaVariantInstanceIdOf(def: unknown, variantId: unknown): string {
  const id = String(obj(def).id ?? '').trim()
  const vid = String(variantId ?? '').trim()
  if (!id || !vid) return ''
  const sanitize = (s: string) => s.replace(/[^A-Za-z0-9_.:-]/g, '_').replace(/^[^A-Za-z0-9]+/, '')
  const combined = (sanitize(id) || 'hda') + '::' + (sanitize(vid) || 'variant')
  return combined.length <= 128 ? combined : combined.slice(0, 128)
}

/** 读取同一 HDA 上已绑定的变体外观档（只读，未绑定变体不出现，不猜档） */
export function variantAppearanceBindingsOf(def: unknown): VariantAppearanceBinding[] {
  const out: VariantAppearanceBinding[] = []
  for (const v of readBlueprintHdaMeta(def).variants) {
    if (v.appearanceProfile === undefined) continue
    out.push({
      variantId: v.id,
      profileId: v.appearanceProfile,
      instanceId: hdaVariantInstanceIdOf(def, v.id),
    })
  }
  return out
}

/** 只写变体外观档的加法拷贝：不触碰子图内容、typeVersion、历史与执行缓存键 */
function withVariantAppearanceAssignments<T extends Record<string, unknown>>(
  def: T,
  assignments: Map<string, HdaAppearanceProfileId>,
): T {
  const src = obj(def)
  const params = obj(src.params)
  const slot = obj(params[BLUEPRINT_HDA_PARAM_KEY])
  const seenIds = new Set<string>()
  const variants = arr(slot.variants).map((item) => {
    const raw = obj(item)
    const id = String(raw.id || '').trim()
    const profile = id && !seenIds.has(id) ? assignments.get(id) : undefined
    if (id) seenIds.add(id)
    return profile === undefined ? { ...raw } : { ...raw, [BLUEPRINT_HDA_APPEARANCE_KEY]: profile }
  })
  return {
    ...def,
    params: { ...params, [BLUEPRINT_HDA_PARAM_KEY]: { ...slot, variants } },
  }
}

/**
 * 一份 HDA 的四个变体各绑一个 H1 外观档（dsh / workbuddy / evox / trae）。
 * · 不传 options：四个变体与 H1 四档闭表一一对应；已有合法且不重复的绑定保持原样，
 *   未绑定变体按变体顺序领取剩余档；超过四变体或出现重复档一律判红，不猜档、不伪造变体。
 * · 传 { variantId, profileId }：只切该变体的外观档元数据，其余变体、子图定义、typeVersion、
 *   资产身份与执行缓存键全部不变；非法档名或未知变体一律判红。
 * · 外观档只写在 params.__hda.variants[i].appearanceProfile，绝不进入子图内容段。
 */
export function bindVariantAppearance<T extends Record<string, unknown>>(
  def: T,
  options?: BindVariantAppearanceOptions,
): T {
  const src = obj(def)
  const variants = readBlueprintHdaMeta(src).variants
  if (variants.length === 0) return { ...def }
  const rawCount = arr(obj(obj(src.params)[BLUEPRINT_HDA_PARAM_KEY]).variants).length

  if (options && (options.variantId !== undefined || options.profileId !== undefined)) {
    const profile = options.profileId
    if (!isHdaAppearanceProfileId(profile)) {
      throw new Error('变体外观档必须是 H1 登记的四档之一（' + HDA_APPEARANCE_PROFILE_IDS.join(' / ') + '）：' + String(profile))
    }
    const vid = String(options.variantId ?? '').trim()
    if (!variants.some((v) => v.id === vid)) throw new Error('蓝图变体不存在：' + String(options.variantId))
    return withVariantAppearanceAssignments(def, new Map([[vid, profile]]))
  }

  if (rawCount > HDA_APPEARANCE_PROFILE_IDS.length) {
    throw new Error('HDA 外观最多四个变体（' + HDA_APPEARANCE_PROFILE_IDS.length + '）：' + rawCount)
  }
  const used = new Set<HdaAppearanceProfileId>()
  for (const v of variants) {
    const p = v[BLUEPRINT_HDA_APPEARANCE_KEY]
    if (p === undefined) continue
    if (!isHdaAppearanceProfileId(p)) {
      throw new Error('变体外观档必须是 H1 登记的四档之一（' + HDA_APPEARANCE_PROFILE_IDS.join(' / ') + '）：' + String(p))
    }
    if (used.has(p)) throw new Error('变体外观档重复（须一一对应四档）：' + p + ' → ' + v.id)
    used.add(p)
  }
  const remaining = HDA_APPEARANCE_PROFILE_IDS.filter((id) => !used.has(id))
  const assignments = new Map<string, HdaAppearanceProfileId>()
  let cursor = 0
  for (const v of variants) {
    const p = v[BLUEPRINT_HDA_APPEARANCE_KEY] ?? remaining[cursor++]
    if (p === undefined) throw new Error('可分配外观档不足：' + v.id)
    assignments.set(v.id, p)
  }
  return withVariantAppearanceAssignments(def, assignments)
}


/** 兼容升级（Increase Minor）：同 id / 同类型名，只推进 upgradeVersion 与资产版本，旧版封历史。 */
export function increaseMinorVersion(def: unknown): { ok: boolean; def: Record<string, unknown> | null; note: string } {
  const src = obj(def)
  if (!arr(src.nodes).length && !arr(src.inputs).length && !arr(src.outputs).length) {
    return { ok: false, def: null, note: '这份蓝图没有内容，升不了版本' }
  }
  const next = sealBlueprintHdaDef(src, { ...clone(src), version: intVersion(src.version) + 1 }, {})
  return { ok: true, def: next, note: `已升次版本 v${intVersion((next as Record<string, unknown>).version)}（兼容升级，旧版已封进历史）` }
}

/**
 * 破坏性改版（Increase Major）：内部名 typeVersion 段 +1，生成同归属同名的**新类型**（新定义 id），
 * 旧定义原样留在库里，旧图里的引用继续解析旧版（SPEC 用户故事 17）。
 */
export function increaseMajorTypeVersion(def: unknown): {
  ok: boolean
  def: Record<string, unknown> | null
  previousId: string
  id: string
  previousTypeId: string
  typeId: string
  note: string
} {
  const src = obj(def)
  const previousId = String(src.id || '')
  const previousTypeId = hdaTypeIdOfDef(src)
  if (!arr(src.nodes).length && !arr(src.inputs).length && !arr(src.outputs).length) {
    return { ok: false, def: null, previousId, id: previousId, previousTypeId, typeId: previousTypeId, note: '这份蓝图没有内容，升不了版本' }
  }
  const meta = readBlueprintHdaMeta(src)
  const nextTypeVersion = bumpBlueprintMajorTypeVersion(meta.typeVersion)
  const seed = previousId || String(src.name || 'bp')
  let id = `${seed}__v${nextTypeVersion}`
  let n = 1
  while (id === previousId) id = `${seed}__v${nextTypeVersion}_${n++}`
  const nextMeta: BlueprintHdaMeta = {
    ...meta, typeVersion: nextTypeVersion, upgradeVersion: 1, assetVersion: '1.0.0', history: [],
  }
  const next = withBlueprintHdaMeta({ ...clone(src), id, version: 1 }, nextMeta)
  const typeId = hdaTypeIdOfDef(next)
  return {
    ok: true, def: next, previousId, id, previousTypeId, typeId,
    note: `已升主版本：新类型 ${typeId}（旧类型 ${previousTypeId} 原样保留，旧图不受影响）`,
  }
}
