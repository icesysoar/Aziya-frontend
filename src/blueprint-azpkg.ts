// blueprint-azpkg.ts — 蓝图随 .azpkg 分发的判据核心（M4-d 第三片 / R16，contract-11 纯加法修订）
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import {
  BLUEPRINT_HDA_PARAM_KEY, blueprintAssetIdentityOf, contentSnapshotOfDef,
  readBlueprintHdaMeta, validateBlueprintNamespace, withBlueprintHdaMeta,
  type BlueprintHdaHistoryEntry, type BlueprintHdaVariant,
} from './blueprint-hda.ts'
import { assetTypeStem, compareAssetVersions, isValidAssetVersion } from './shell-asset-version.ts'
import { isShellBuiltinType } from './shell-builtin-defs.ts'

export const DISTRIBUTED_BLUEPRINT_DIR = 'blueprints'
export const PACKAGE_RESERVED_BLUEPRINT_NAMESPACES = ['shell', 'user'] as const

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => String(v ?? '').trim()
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** 包分发的蓝图归属：除壳保留位外，user. 也是本机用户蓝图保留前缀，防包抢名。 */
export function validatePackageBlueprintNamespace(raw: unknown): string {
  const err = validateBlueprintNamespace(raw)
  if (err) return err
  const ns = str(raw).toLowerCase()
  if (ns === 'shell' || ns.startsWith('shell.')) return 'shell. 是壳保留前缀，分包蓝图不能占用'
  if (ns === 'user' || ns.startsWith('user.')) return 'user. 是本机用户蓝图保留前缀，分包蓝图不能占用'
  return ''
}

const DEP_AT_VERSION_RE = /^(.+?)@(\d+(?:\.\d+)*)(?:[-+][0-9A-Za-z.-]+)?$/

/**
 * 依赖引用的身份干名：版本后缀不参与身份判定（票 04 / G9）。
 * 主约定走 assetTypeStem 剥离 `::2` / `::2.0`；`name@1.2` 这类带 @ 的版本写法同样只取干名。
 * 例：`demo.city::2.0` → `demo.city`；`lib.foo@1.2` → `lib.foo`；`a@scope` 不动。
 */
export function blueprintDependencyStem(raw: unknown): string {
  const stem = assetTypeStem(raw)
  const m = DEP_AT_VERSION_RE.exec(stem)
  return m ? m[1] : stem
}

/** HDA 元数据里声明的依赖（去版本后缀、去重；保持声明顺序）——分发校验与资产级缺依赖共用。 */
export function hdaDependenciesOf(def: unknown): string[] {
  const hda = obj(obj(obj(def).params)[BLUEPRINT_HDA_PARAM_KEY])
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of arr(hda.dependencies)) {
    const raw = str(item)
    if (!raw) continue
    const stem = blueprintDependencyStem(raw)
    if (!stem || seen.has(stem)) continue
    seen.add(stem)
    out.push(stem)
  }
  return out
}

/** 蓝图内部引用的非壳内置包类型（去重、排序）；版本后缀不参与身份判定。 */
export function blueprintDependenciesOf(def: unknown): string[] {
  const body = canonicalBlueprintDef(def)
  const out = new Set<string>()
  for (const item of arr(body?.nodes)) {
    const n = obj(item)
    const type = str(n.type || obj(n.data).nodeType)
    if (!type || type === '容器') continue
    const stem = blueprintDependencyStem(type)
    if (!stem || isShellBuiltinType(stem)) continue
    out.add(stem)
  }
  return [...out].sort()
}

export interface DistributedBlueprintCheck {
  ok: boolean
  errors: string[]
  warnings: string[]
  identity: ReturnType<typeof blueprintAssetIdentityOf> | null
  dependencies: string[]
  def: Record<string, unknown> | null
}

/** R16 分发判据：归属保留位、资产版本形态、依赖声明、缺依赖判红。 */
export function validateDistributedBlueprint(
  raw: unknown,
  opts: { availableTypes?: readonly string[]; idHint?: string } = {},
): DistributedBlueprintCheck {
  const errors: string[] = []
  const warnings: string[] = []
  const def = canonicalBlueprintDef(raw, opts.idHint || '')
  if (!def) return { ok: false, errors: ['R16 蓝图定义缺少 nodes/inputs/outputs'], warnings, identity: null, dependencies: [], def: null }
  const meta = readBlueprintHdaMeta(def)
  const nsErr = validatePackageBlueprintNamespace(meta.namespace)
  if (nsErr) errors.push('R16 蓝图 ' + def.name + '：' + nsErr)
  if (!isValidAssetVersion(meta.assetVersion)) errors.push('R16 蓝图 ' + def.name + ' 资产版本非法：' + meta.assetVersion)
  for (const h of meta.history) {
    if (!isValidAssetVersion(h.assetVersion)) errors.push('R16 蓝图 ' + def.name + ' 历史版本非法：' + h.assetVersion)
    if (!h.content || typeof h.content !== 'object') errors.push('R16 蓝图 ' + def.name + ' 历史版本 v' + h.version + ' 缺内容')
  }
  for (const v of meta.variants) {
    if (!str(v.id) || !str(v.name)) errors.push('R16 蓝图 ' + def.name + ' 变体缺 id 或 name')
  }
  const required = blueprintDependenciesOf(def)
  const declared = hdaDependenciesOf(def)
  const missingDecl = required.filter((t) => !declared.includes(assetTypeStem(t)))
  if (missingDecl.length) errors.push('R16 蓝图 ' + def.name + ' 未声明内部依赖类型：' + missingDecl.join('、'))
  const extraDecl = declared.filter((t) => !required.includes(t))
  if (extraDecl.length) warnings.push('蓝图 ' + def.name + ' 多声明了未使用的依赖：' + extraDecl.join('、'))
  if (opts.availableTypes) {
    const avail = new Set(opts.availableTypes.map((t) => assetTypeStem(t)))
    const missingTypes = required.filter((t) => !avail.has(t))
    if (missingTypes.length) errors.push('R16 蓝图 ' + def.name + ' 缺少依赖的节点类型，导入将悬空：' + missingTypes.join('、'))
  }
  return { ok: errors.length === 0, errors, warnings, identity: blueprintAssetIdentityOf(def), dependencies: required, def: def as unknown as Record<string, unknown> }
}

/** 生成可随包分发的蓝图定义（元数据封在 params.__hda，走既有唯一写通道）。 */
export function makeDistributedBlueprintFile(def: unknown, namespace: string, deps?: readonly string[]): Record<string, unknown> {
  const body = canonicalBlueprintDef(def)
  if (!body) throw new Error('蓝图定义缺少 nodes/inputs/outputs')
  const nsErr = validatePackageBlueprintNamespace(namespace)
  if (nsErr) throw new Error(nsErr)
  const meta = readBlueprintHdaMeta(body)
  const dependencies = deps ? [...deps].sort() : blueprintDependenciesOf(body)
  const history: BlueprintHdaHistoryEntry[] = meta.history.length ? clone(meta.history)
    : [{ version: body.version, assetVersion: meta.assetVersion, content: contentSnapshotOfDef(body) }]
  const variants: BlueprintHdaVariant[] = clone(meta.variants)
  return withBlueprintHdaMeta(clone(body) as unknown as Record<string, unknown>, {
    namespace: str(namespace).toLowerCase(),
    assetVersion: meta.assetVersion,
    history,
    variants,
    dependencies,
  } as ReturnType<typeof readBlueprintHdaMeta> & { dependencies: string[] })
}

export type BlueprintCollisionStatus = 'new' | 'unchanged' | 'upgrade' | 'downgrade' | 'conflict' | 'id-conflict'

export interface BlueprintCollision {
  status: BlueprintCollisionStatus
  key: string
  incomingVersion: string
  existingVersion: string
  needsForce: boolean
}

function identityKeyOf(def: unknown): string {
  const id = blueprintAssetIdentityOf(def)
  return id.namespace + '/' + id.name
}

function contentOf(def: unknown): string {
  const snap = contentSnapshotOfDef(def)
  const params = obj(obj(def).params)
  const { [BLUEPRINT_HDA_PARAM_KEY]: _hda, ...clean } = params
  return JSON.stringify({ snap, params: clean, defaults: obj(def).defaults })
}

/** 撞版本判据：身份按归属/名字，版本按语义版本比较，内容不同但同版本判冲突。 */
export function blueprintCollisionOf(incoming: unknown, existing: Record<string, unknown>): BlueprintCollision {
  const inc = obj(incoming)
  const inId = blueprintAssetIdentityOf(incoming)
  const key = identityKeyOf(incoming)
  const hitKey = Object.keys(existing).find((k) => identityKeyOf(existing[k]) === key)
  const hit = hitKey ? existing[hitKey] : null
  if (!hit) {
    if (existing[str(inc.id)]) {
      return { status: 'id-conflict', key: str(inc.id), incomingVersion: inId.assetVersion, existingVersion: '', needsForce: true }
    }
    return { status: 'new', key: str(inc.id), incomingVersion: inId.assetVersion, existingVersion: '', needsForce: false }
  }
  const exId = blueprintAssetIdentityOf(hit)
  const cmp = compareAssetVersions(inId.assetVersion, exId.assetVersion)
  if (cmp === 0) {
    return contentOf(incoming) === contentOf(hit)
      ? { status: 'unchanged', key: hitKey!, incomingVersion: inId.assetVersion, existingVersion: exId.assetVersion, needsForce: false }
      : { status: 'conflict', key: hitKey!, incomingVersion: inId.assetVersion, existingVersion: exId.assetVersion, needsForce: true }
  }
  return {
    status: cmp > 0 ? 'upgrade' : 'downgrade', key: hitKey!,
    incomingVersion: inId.assetVersion, existingVersion: exId.assetVersion,
    needsForce: cmp < 0,
  }
}

export interface BlueprintMergeReport extends BlueprintCollision {
  name: string
  applied: boolean
  note: string
}

export interface BlueprintMergeOpts { force?: boolean; allowDowngrade?: boolean }

/** 合并导入的蓝图：升级时把旧版内容补进历史表，旧版/同版冲突须显式 force，绝不静默覆盖。 */
export function mergeDistributedBlueprints(
  existing: Record<string, unknown>,
  incoming: readonly Record<string, unknown>[],
  opts: BlueprintMergeOpts = {},
): { defs: Record<string, unknown>; report: BlueprintMergeReport[]; errors: string[]; needsForce: boolean } {
  const defs = clone(existing)
  const report: BlueprintMergeReport[] = []
  const errors: string[] = []
  let needsForce = false
  for (const inc of incoming) {
    const c = blueprintCollisionOf(inc, defs)
    const name = str(blueprintAssetIdentityOf(inc).name)
    if (c.status === 'new') {
      defs[c.key] = clone(inc)
      report.push({ ...c, name, applied: true, note: '新增蓝图 ' + name + '@' + c.incomingVersion })
      continue
    }
    if (c.status === 'unchanged') {
      report.push({ ...c, name, applied: false, note: '蓝图 ' + name + '@' + c.incomingVersion + ' 已存在且相同，跳过' })
      continue
    }
    if (c.status === 'downgrade' && !opts.allowDowngrade && !opts.force) {
      needsForce = true
      errors.push('蓝图 ' + name + ' 导入版本 ' + c.incomingVersion + ' 低于已装 ' + c.existingVersion + '（需显式允许降级）')
      report.push({ ...c, name, applied: false, note: '拒绝降级' })
      continue
    }
    if ((c.status === 'conflict' || c.status === 'id-conflict') && !opts.force) {
      needsForce = true
      errors.push('蓝图 ' + name + '@' + c.incomingVersion + ' 与已装 ' + c.existingVersion + ' 撞版本/撞 ID（需显式 force）')
      report.push({ ...c, name, applied: false, note: '撞版本，拒绝覆盖' })
      continue
    }
    const old = defs[c.key]
    const next = clone(inc) as Record<string, unknown>
    const oldMeta = readBlueprintHdaMeta(old)
    const nextMeta = readBlueprintHdaMeta(next)
    const history = [...clone(nextMeta.history)]
    if (oldMeta.assetVersion && !history.some((h) => h.assetVersion === oldMeta.assetVersion)) {
      history.push({ version: blueprintAssetIdentityOf(old).version, assetVersion: oldMeta.assetVersion, content: contentSnapshotOfDef(old) })
    }
    defs[c.key] = withBlueprintHdaMeta(next, { ...nextMeta, history })
    report.push({ ...c, name, applied: true, note: '蓝图 ' + name + ' 从 ' + c.existingVersion + ' 更新到 ' + c.incomingVersion + '，旧版已入历史' })
  }
  return { defs, report, errors, needsForce }
}
