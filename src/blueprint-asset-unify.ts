// blueprint-asset-unify.ts — 用户蓝图与包内复合节点的统一资产形状（M4-d 第二片）
// 只扩读侧与注册表，不改两处存量存储格式，不改 §9 C1–C5 与 subgraph-run 的执行语义。
import { canonicalBlueprintDef, blueprintVariantsOfNode } from './node-blueprint-ref.ts'
import { readBlueprintHdaMeta, normalizeBlueprintNamespace, type BlueprintHdaVariant, type BlueprintHdaHistoryEntry } from './blueprint-hda.ts'
import { AssetVersionRegistry, compareAssetVersions, isValidAssetVersion, parseAssetRef } from './shell-asset-version.ts'
import { AssetVariantRegistry, type AssetVariant } from './shell-asset-variants.ts'

export type UnifiedAssetSource = 'user' | 'package'

export interface UnifiedAssetDef {
  id: string
  name: string
  display_name: string
  namespace: string
  source: UnifiedAssetSource
  version: number
  assetVersion: string
  inputs: unknown[]
  outputs: unknown[]
  nodes: unknown[]
  links: unknown[]
  groups: unknown[]
  params?: Record<string, unknown>
  defaults?: Record<string, unknown>
  variants: BlueprintHdaVariant[]
  history: BlueprintHdaHistoryEntry[]
  storageRef: string
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => String(v ?? '').trim()

/** 用户蓝图定义 → 统一形状；无 __hda 的存量定义按默认归属与整数版本平滑回落。 */
export function unifyUserBlueprintDef(raw: unknown, idHint = ''): UnifiedAssetDef | null {
  const def = canonicalBlueprintDef(raw, idHint)
  if (!def) return null
  const meta = readBlueprintHdaMeta(def)
  return {
    id: def.id,
    name: def.name,
    display_name: def.display_name || def.name,
    namespace: meta.namespace,
    source: 'user',
    version: def.version,
    assetVersion: meta.assetVersion,
    inputs: def.inputs,
    outputs: def.outputs,
    nodes: def.nodes,
    links: def.links,
    groups: def.groups || [],
    params: def.params,
    defaults: def.defaults,
    variants: meta.variants,
    history: meta.history,
    storageRef: '/api/subgraph/defs:' + def.id,
  }
}

/** 包内复合节点定义（或裸 subgraph）→ 统一形状；namespace 取包类型前缀，不硬编码具体业务类型。 */
export function unifyPackageCompositeDef(raw: unknown, idHint = ''): UnifiedAssetDef | null {
  const src = obj(raw)
  const type = str(src.type || idHint)
  const sub = obj(src.subgraph)
  const body = Object.keys(sub).length ? { ...sub, name: str(sub.name || src.display_name || src.name || type) } : src
  const canonical = canonicalBlueprintDef(body, type)
  if (!canonical) return null
  const ref = parseAssetRef(type)
  const slash = type.indexOf('/')
  const namespace = slash > 0 ? normalizeBlueprintNamespace(type.slice(0, slash)) : normalizeBlueprintNamespace(src.namespace || 'shell')
  const declaredVersion = str(src.assetVersion || ref?.version || '')
  const meta = readBlueprintHdaMeta(body)
  const assetVersion = isValidAssetVersion(declaredVersion) ? declaredVersion : meta.assetVersion
  const rawVariants = arr(body.variants).length ? arr(body.variants) : meta.variants
  const variants: BlueprintHdaVariant[] = rawVariants.map((v) => {
    const e = obj(v)
    return {
      id: str(e.id), name: str(e.name),
      ...(str(e.description) ? { description: str(e.description) } : {}),
      ...(str(e.assetVersion) ? { assetVersion: str(e.assetVersion) } : {}),
      widgetValues: obj(e.widgetValues),
    }
  }).filter((v) => v.id && v.name)
  return {
    id: type,
    name: canonical.name,
    display_name: str(src.display_name || canonical.display_name),
    namespace,
    source: 'package',
    version: canonical.version,
    assetVersion,
    inputs: canonical.inputs,
    outputs: canonical.outputs,
    nodes: canonical.nodes,
    links: canonical.links,
    groups: canonical.groups || [],
    params: canonical.params,
    defaults: canonical.defaults,
    variants,
    history: meta.history,
    storageRef: 'nodeDefs:' + type,
  }
}

/** 蓝图变体 → 共用 AssetVariantRegistry 的条目；assetType 带归属与版本，按干名索引互不串用。 */
export function toSharedAssetVariant(def: UnifiedAssetDef, variant: BlueprintHdaVariant): AssetVariant {
  const assetType = def.namespace + '/' + def.name + '::' + def.assetVersion
  return {
    id: variant.id,
    name: variant.name,
    ...(variant.description ? { description: variant.description } : {}),
    assetVersion: variant.assetVersion || def.assetVersion,
    assetType,
    widgetValues: { ...variant.widgetValues },
  }
}

/** 一份统一定义的资产版本别名表（旧版本收成别名，当前版本为解析目标）。 */
export function assetVersionRegistryOf(def: UnifiedAssetDef): AssetVersionRegistry {
  const reg = new AssetVersionRegistry()
  const base = def.namespace + '/' + def.name
  reg.register(base, def.assetVersion)
  for (const h of def.history) {
    if (isValidAssetVersion(h.assetVersion) && compareAssetVersions(h.assetVersion, def.assetVersion) < 0) reg.alias(base, h.assetVersion)
  }
  return reg
}

/** 两种存放位置合成的一份资产注册表：用户定义与包内复合共用版本/变体判据。 */
export class UnifiedAssetRegistry {
  private readonly items: UnifiedAssetDef[] = []
  private readonly versions = new AssetVersionRegistry()
  private readonly variants = new AssetVariantRegistry()
  readonly conflicts: string[] = []

  constructor(userDefs: Record<string, unknown> = {}, packageDefs: Record<string, unknown> = {}) {
    for (const [k, raw] of Object.entries(packageDefs || {})) {
      const u = unifyPackageCompositeDef(raw, k)
      if (u) this.items.push(u)
    }
    for (const [k, raw] of Object.entries(userDefs || {})) {
      const u = unifyUserBlueprintDef(raw, k)
      if (!u) continue
      const dup = this.items.find((x) => x.source === 'package' && x.namespace === u.namespace && x.name === u.name)
      if (dup) this.conflicts.push('同名资产：用户定义 ' + u.id + ' 覆盖包内 ' + dup.id)
      this.items.push(u)
    }
    for (const u of this.items) {
      const base = u.namespace + '/' + u.name
      this.versions.register(base, u.assetVersion)
      for (const h of u.history) {
        if (isValidAssetVersion(h.assetVersion) && compareAssetVersions(h.assetVersion, u.assetVersion) < 0) this.versions.alias(base, h.assetVersion)
      }
      for (const v of u.variants) {
        const err = this.variants.register(toSharedAssetVariant(u, v))
        if (err) this.conflicts.push('资产 ' + u.id + ' 变体未登记：' + err)
      }
    }
  }

  list(): UnifiedAssetDef[] { return [...this.items] }

  /** 按 id、资产全名或归属/名字找定义；歧义宁可返回 null，不替用户猜。 */
  find(idOrName: unknown, opts: { source?: UnifiedAssetSource; namespace?: string } = {}): UnifiedAssetDef | null {
    const key = str(idOrName)
    if (!key) return null
    const slash = key.indexOf('/')
    const qualNs = slash > 0 ? normalizeBlueprintNamespace(key.slice(0, slash)) : ''
    const bare = slash > 0 ? key.slice(slash + 1) : key
    const ns = opts.namespace ? normalizeBlueprintNamespace(opts.namespace) : ''
    const exactId = this.items.filter((u) => u.id === key && (!opts.source || u.source === opts.source))
    if (exactId.length === 1) return exactId[0]
    const matches = this.items.filter((u) => {
      if (opts.source && u.source !== opts.source) return false
      if (qualNs && u.namespace !== qualNs) return false
      if (ns && u.namespace !== ns) return false
      if (qualNs || ns) return u.id === bare || u.name === bare || u.display_name === bare
      return u.id === key || u.name === key || u.display_name === key
    })
    if (!matches.length) return null
    const user = matches.filter((u) => u.source === 'user')
    return (user.length ? user : matches).length === 1 ? (user.length ? user : matches)[0] : null
  }

  /** 共用变体注册表：传入资产 id 或 归属/名字 与其语义版本。 */
  variantsOf(idOrName: unknown, assetVersion?: string): AssetVariant[] {
    const u = this.find(idOrName)
    if (!u) return []
    return this.variants.list(u.namespace + '/' + u.name, assetVersion || u.assetVersion)
  }

  versionRegistry(): AssetVersionRegistry { return this.versions }
  variantRegistry(): AssetVariantRegistry { return this.variants }
}

/** 节点当前可用变体：用户蓝图引用与包内复合节点共读这一份来源判据。 */
export function assetVariantsOfNode(node: unknown): BlueprintHdaVariant[] {
  return blueprintVariantsOfNode(node)
}
