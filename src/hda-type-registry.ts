// hda-type-registry.ts — HDA 资产类型注册表：类型 = 归属::名字 + 版本，文档只存引用不内联定义。
// 归属归一复用 blueprint-hda（两边只在函数体内互调，模块顶层不读取对方导出）。
import {
  compareBlueprintTypeVersions, normalizeBlueprintNamespace, normalizeBlueprintTypeVersion,
  type BlueprintTypeVersion,
} from './blueprint-hda.ts'

export interface HdaType {
  /** 完整类型 id：`归属::名字`（typeVersion=1）或 `归属::名字::N`（破坏性改版后的新类型；N 可点分如 2.0/19.1.3） */
  id: string
  namespace: string
  /** 基础名字（不含 `::N` 版本段） */
  name: string
  /** 类型名版本段（Houdini `Sop/switch::2.0` 式的类型身份版本；整数为 number，点分为原串） */
  typeVersion: BlueprintTypeVersion
  /** 兼容升级版本（定义内容改版计数；旧引用按此判 outdated） */
  version: number
  definition: Record<string, unknown>
}

export interface HdaTypeInput {
  id?: string
  namespace?: string
  name?: string
  typeVersion?: BlueprintTypeVersion
  version?: number
  definition?: Record<string, unknown>
}

/** 文档里只存这一格引用（不夹带定义正文）。 */
export interface HdaDocRef {
  $hdaRef: string
  version: number
}

export interface HdaRefResolution {
  ok: boolean
  reason?: 'bad-ref' | 'unknown-type'
  typeId: string
  requestedVersion: number
  version: number
  outdated: boolean
  type: HdaType | null
  definition: Record<string, unknown> | null
}

export type HdaTypeDeleteResult =
  | { ok: true }
  | { ok: false; reason: 'in-use'; owners: string[] }
  | { ok: false; reason: 'not-found' }

const types = new Map<string, HdaType>()
const owners = new Map<string, Set<string>>()

const isPlainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const normName = (v: unknown): string => String(v ?? '').trim()
const positiveVersion = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 && Math.floor(n) === n ? n : null
}
const normTypeVersion = (v: unknown): BlueprintTypeVersion | null =>
  v === undefined || v === null || v === '' ? 1 : normalizeBlueprintTypeVersion(v)
const typeVersionSegment = (tv: BlueprintTypeVersion): string => (tv === 1 ? '' : '::' + String(tv))
const typeIdOf = (namespace: string, name: string, tv: BlueprintTypeVersion): string =>
  namespace + '::' + name + typeVersionSegment(tv)

interface ParsedTypeId {
  id: string
  namespace: string
  name: string
  typeVersion: BlueprintTypeVersion
}

/** 类型 id 语法：`归属::名字` / `归属::名字::N`（N 正整数或点分数字 2.0/19.1.3；整数 1 归一成省略写法）。 */
function parseTypeId(raw: unknown): ParsedTypeId | null {
  const s = String(raw ?? '').trim()
  const sep = s.indexOf('::')
  if (sep <= 0) return null
  const rest = s.slice(sep + 2).trim()
  if (!rest) return null
  const parts = rest.split('::').map((x) => x.trim())
  if (parts.length > 2) return null
  const name = parts[0]
  let typeVersion: BlueprintTypeVersion = 1
  if (parts.length === 2) {
    const tv = normalizeBlueprintTypeVersion(parts[1])
    if (tv === null) return null
    typeVersion = tv
  }
  if (!name) return null
  const namespace = normalizeBlueprintNamespace(s.slice(0, sep))
  return { id: typeIdOf(namespace, name, typeVersion), namespace, name, typeVersion }
}

/** 查询/删除口：带 :: 的按 id 解析；裸名按默认归属 user 归一，不猜别的归属。 */
function lookupTypeId(raw: unknown): ParsedTypeId | null {
  const parsed = parseTypeId(raw)
  if (parsed) return parsed
  const name = normName(raw)
  if (!name) return null
  const namespace = normalizeBlueprintNamespace('')
  return { id: namespace + '::' + name, namespace, name, typeVersion: 1 }
}

function inputIdentity(input: HdaTypeInput): ParsedTypeId {
  if (!isPlainObj(input)) throw new Error('HDA 类型定义缺失')
  const rawId = input.id != null ? String(input.id).trim() : ''
  if (rawId) {
    const parsed = parseTypeId(rawId)
    if (!parsed) throw new Error('HDA 类型 id 必须形如 归属::名字：' + rawId)
    if (input.typeVersion !== undefined) {
      const tv = normTypeVersion(input.typeVersion)
      if (tv === null) throw new Error('HDA 类型版本号必须是正整数或点分数字版本：' + String(input.typeVersion))
      if (compareBlueprintTypeVersions(tv, parsed.typeVersion) !== 0) {
        return { ...parsed, id: typeIdOf(parsed.namespace, parsed.name, tv), typeVersion: tv }
      }
    }
    return parsed
  }
  const name = normName(input.name)
  if (!name) throw new Error('HDA 类型名不能为空')
  const namespace = normalizeBlueprintNamespace(input.namespace)
  const typeVersion = normTypeVersion(input.typeVersion)
  if (typeVersion === null) throw new Error('HDA 类型版本号必须是正整数或点分数字版本：' + String(input.typeVersion))
  return {
    id: typeIdOf(namespace, name, typeVersion),
    namespace, name, typeVersion,
  }
}

function snapshot(t: HdaType): HdaType {
  return { ...t, definition: clone(t.definition) }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => deepEqual(v, b[i]))
  }
  if (isPlainObj(a) && isPlainObj(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
  }
  return false
}

/** 类型 id = 归属::名字[::typeVersion]（归属沿用 normalizeBlueprintNamespace：非法/空回落 user）。 */
export function hdaTypeIdOf(namespace: unknown, name: unknown, typeVersion: unknown = 1): string {
  const n = normName(name)
  if (!n) throw new Error('HDA 类型名不能为空')
  const tv = normTypeVersion(typeVersion)
  if (tv === null) throw new Error('HDA 类型版本号必须是正整数或点分数字版本：' + String(typeVersion))
  return typeIdOf(normalizeBlueprintNamespace(namespace), n, tv)
}

/** 注册新类型；同 id 重复注册判红（改定义走 updateHdaType / upsertHdaType）。 */
export function registerHdaType(input: HdaTypeInput): HdaType {
  const { id, namespace, name, typeVersion } = inputIdentity(input)
  if (types.has(id)) throw new Error('HDA 类型重复注册：' + id)
  const version = input.version === undefined ? 1 : positiveVersion(input.version)
  if (version === null) throw new Error('HDA 类型版本号必须是正整数：' + String(input.version))
  const definition = isPlainObj(input.definition) ? clone(input.definition) : {}
  const record: HdaType = { id, namespace, name, typeVersion, version, definition }
  types.set(id, record)
  return snapshot(record)
}

/** 同步口：无则注册；同内容幂等；同版本改内容自动升版；低版本不覆盖高版本。 */
export function upsertHdaType(input: HdaTypeInput): HdaType {
  const { id, namespace, name, typeVersion } = inputIdentity(input)
  const incoming = input.version === undefined ? 1 : positiveVersion(input.version)
  if (incoming === null) throw new Error('HDA 类型版本号必须是正整数：' + String(input.version))
  const definition = isPlainObj(input.definition) ? clone(input.definition) : {}
  const current = types.get(id)
  if (!current) {
    const record: HdaType = { id, namespace, name, typeVersion, version: incoming, definition }
    types.set(id, record)
    return snapshot(record)
  }
  if (deepEqual(current.definition, definition)) {
    if (incoming > current.version) {
      const record: HdaType = { ...current, version: incoming }
      types.set(id, record)
      return snapshot(record)
    }
    return snapshot(current)
  }
  // 低版本旧数据不改写已更新的定义
  if (incoming < current.version) return snapshot(current)
  const nextVersion = incoming > current.version ? incoming : current.version + 1
  const record: HdaType = { ...current, namespace, name, typeVersion, version: nextVersion, definition }
  types.set(id, record)
  return snapshot(record)
}

/** 改定义：版本号默认 +1（显式给的版本必须更高），解析引用立刻拿到新内容。 */
export function updateHdaType(
  id: unknown,
  definition: Record<string, unknown>,
  opts: { version?: number } = {},
): HdaType {
  const parsed = lookupTypeId(id)
  const current = parsed ? types.get(parsed.id) : undefined
  if (!current) throw new Error('HDA 类型不存在：' + String(id ?? ''))
  let nextVersion = current.version + 1
  if (opts && opts.version !== undefined) {
    const v = positiveVersion(opts.version)
    if (v === null) throw new Error('HDA 类型版本号必须是正整数：' + String(opts.version))
    if (v <= current.version) throw new Error('HDA 类型版本必须高于当前版本：' + current.id + '@' + current.version)
    nextVersion = v
  }
  const record: HdaType = {
    ...current,
    version: nextVersion,
    definition: isPlainObj(definition) ? clone(definition) : {},
  }
  types.set(record.id, record)
  return snapshot(record)
}

/** 按 id（归属::名字）、裸名或归属+名字查类型；查不到返回 null。 */
export function getHdaType(idOrNamespace: unknown, name?: unknown): HdaType | null {
  let parsed: ParsedTypeId | null = null
  if (name !== undefined) {
    const n = normName(name)
    parsed = n ? parseTypeId(hdaTypeIdOf(idOrNamespace, n)) : null
  } else {
    parsed = lookupTypeId(idOrNamespace)
  }
  const hit = parsed ? types.get(parsed.id) : undefined
  return hit ? snapshot(hit) : null
}

export function listHdaTypes(): HdaType[] {
  return [...types.values()].map(snapshot)
}

/**
 * 每个「归属+基础名字」只取最高 typeVersion 的那一份（默认展示/放置的版本）。
 * `allVersions: true` 时返回全部版本（蓝图库「显示全部版本」用）。
 */
export function latestHdaTypes(opts: { allVersions?: boolean } = {}): HdaType[] {
  const all = listHdaTypes().sort((a, b) => a.id.localeCompare(b.id))
  if (opts.allVersions) return all
  const best = new Map<string, HdaType>()
  for (const t of all) {
    const key = t.namespace + '::' + t.name
    const cur = best.get(key)
    if (!cur || compareBlueprintTypeVersions(t.typeVersion, cur.typeVersion) > 0) best.set(key, t)
  }
  return [...best.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** 造一份文档引用：{ $hdaRef: '归属::名字', version }。 */
export function hdaDocRef(typeId: unknown, version: unknown = 1): HdaDocRef {
  const parsed = parseTypeId(typeId)
  if (!parsed) throw new Error('HDA 引用必须是 归属::名字：' + String(typeId ?? ''))
  const v = positiveVersion(version)
  if (v === null) throw new Error('HDA 引用版本号必须是正整数：' + String(version))
  return { $hdaRef: parsed.id, version: v }
}

export function isHdaDocRef(v: unknown): v is HdaDocRef {
  if (!isPlainObj(v)) return false
  return typeof v.$hdaRef === 'string' && !!parseTypeId(v.$hdaRef) && positiveVersion(v.version) !== null
}

/** 文档引用 → 注册表当前定义；引用版本落后时 outdated=true（引用不锁死旧版）。 */
export function resolveHdaRef(ref: unknown): HdaRefResolution {
  const base: HdaRefResolution = {
    ok: false, typeId: '', requestedVersion: 0, version: 0, outdated: false, type: null, definition: null,
  }
  if (!isHdaDocRef(ref)) return { ...base, reason: 'bad-ref' }
  const parsed = parseTypeId(ref.$hdaRef)
  if (!parsed) return { ...base, reason: 'bad-ref' }
  const hit = types.get(parsed.id)
  if (!hit) return { ...base, reason: 'unknown-type', typeId: parsed.id, requestedVersion: ref.version }
  const current = snapshot(hit)
  return {
    ok: true,
    typeId: current.id,
    requestedVersion: ref.version,
    version: current.version,
    outdated: current.version > ref.version,
    type: current,
    definition: clone(current.definition),
  }
}

const ownerKey = (v: unknown): string => String(v ?? '').trim()

function refTypeIdOf(ref: unknown): string {
  if (typeof ref === 'string') {
    const parsed = parseTypeId(ref)
    return parsed ? parsed.id : ''
  }
  if (!isPlainObj(ref)) return ''
  const raw = ref.$hdaRef ?? ref.id
  const parsed = parseTypeId(raw)
  return parsed ? parsed.id : ''
}

/** 记一条文档/实例（ownerId）对某类型引用的活账，供删除保护查。 */
export function retainHdaRef(ownerId: unknown, ref: unknown): boolean {
  const owner = ownerKey(ownerId)
  const typeId = refTypeIdOf(ref)
  if (!owner || !typeId) return false
  let set = owners.get(owner)
  if (!set) {
    set = new Set<string>()
    owners.set(owner, set)
  }
  set.add(typeId)
  return true
}

/** 释放某个文档/实例名下全部引用活账。 */
export function releaseHdaRef(ownerId: unknown): void {
  const owner = ownerKey(ownerId)
  if (owner) owners.delete(owner)
}

/** 扫一份文档/实例里的 $hdaRef 引用并整份记到 ownerId 名下（先清旧账）。 */
export function trackHdaDocRefs(ownerId: unknown, doc: unknown): string[] {
  const owner = ownerKey(ownerId)
  if (!owner) return []
  const found = new Set<string>()
  const walk = (v: unknown, depth: number): void => {
    if (depth > 32 || !v || typeof v !== 'object') return
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1)
      return
    }
    const o = v as Record<string, unknown>
    if (typeof o.$hdaRef === 'string') {
      const parsed = parseTypeId(o.$hdaRef)
      if (parsed) found.add(parsed.id)
    }
    for (const key of Object.keys(o)) {
      if (key !== '$hdaRef') walk(o[key], depth + 1)
    }
  }
  walk(doc, 0)
  if (found.size) owners.set(owner, found)
  else owners.delete(owner)
  return [...found].sort()
}

/** 当前仍引用某类型的文档/实例 id 列表。 */
export function ownersOfHdaType(id: unknown): string[] {
  const parsed = lookupTypeId(id)
  if (!parsed) return []
  const out: string[] = []
  for (const [owner, set] of owners) {
    if (set.has(parsed.id)) out.push(owner)
  }
  return out.sort()
}

/** 删除类型：仍被文档/实例引用时判红（in-use）且不删，无引用才移除。 */
export function deleteHdaType(id: unknown): HdaTypeDeleteResult {
  const parsed = lookupTypeId(id)
  if (!parsed || !types.has(parsed.id)) return { ok: false, reason: 'not-found' }
  const refs = ownersOfHdaType(parsed.id)
  if (refs.length) return { ok: false, reason: 'in-use', owners: refs }
  types.delete(parsed.id)
  for (const set of owners.values()) set.delete(parsed.id)
  return { ok: true }
}

/** 清空注册表与引用活账（单测隔离用）。 */
export function resetHdaTypeRegistry(): void {
  types.clear()
  owners.clear()
}
