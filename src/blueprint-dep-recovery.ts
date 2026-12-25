// blueprint-dep-recovery.ts — 蓝图资产级缺依赖判定与自动恢复（票 04 / G9）
/**
 * 节点包级已有「依赖消失级联卸载、依赖恢复自动重载」（node-package.ts nodes-60）。
 * 本模块把同一判据抬到**蓝图资产级**：
 * - 一份蓝图需要的节点包 = 节点 type 引用（blueprintDependenciesOf）+ HDA 元数据声明的 dependencies
 *   （hdaDependenciesOf），两者都经 blueprintDependencyStem 统一剥版本后缀（`::2` / `::2.0` / `@1.2`）；
 * - `installed` 是「当前已安装节点包（及其节点类型）清单」的集合（NodeRegistry / nodeGraph 每轮现算，
 *   不缓存）。缺失依赖每次调用都按当前集合重新求值 ⇒ 卸包后应声标红、补齐后自动转回可用；
 * - 纯函数、无 IO：打开/清单/测试共用同一份判据。
 */
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { readBlueprintHdaMeta } from './blueprint-hda.ts'
import {
  blueprintDependenciesOf, blueprintDependencyStem, hdaDependenciesOf,
} from './blueprint-azpkg.ts'

const str = (v: unknown): string => String(v ?? '').trim()
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** 依赖干名（与 blueprint-azpkg 同一口径：`::版本` / `@版本` 不参与身份判定）。 */
export function assetDepStem(raw: unknown): string {
  return blueprintDependencyStem(raw)
}

/** 已安装清单规整：接受 Set / 数组 / 任意可迭代；元素可为包 id 或节点类型（带版本后缀也行）。 */
export function normalizeInstalledDeps(installed: unknown): Set<string> {
  const out = new Set<string>()
  if (installed == null) return out
  const values: unknown[] = installed instanceof Set
    ? [...installed]
    : Array.isArray(installed)
      ? installed
      : (typeof (installed as { [Symbol.iterator]?: unknown })[Symbol.iterator] === 'function')
        ? [...(installed as Iterable<unknown>)]
        : []
  for (const v of values) {
    const s = str(v)
    if (!s) continue
    const stem = assetDepStem(s)
    if (stem) out.add(stem)
  }
  return out
}

/**
 * 一份蓝图依赖的全部节点包/类型干名（去重排序）：
 * 节点 type 引用 + HDA 元数据 dependencies 声明，两者版本后缀都不参与身份判定。
 */
export function assetDependenciesOf(def: unknown): string[] {
  const body = (canonicalBlueprintDef(def) as unknown as Record<string, unknown> | null) || obj(def)
  const out = new Set<string>()
  for (const t of blueprintDependenciesOf(body)) {
    const stem = assetDepStem(t)
    if (stem) out.add(stem)
  }
  for (const t of hdaDependenciesOf(body)) {
    const stem = assetDepStem(t)
    if (stem) out.add(stem)
  }
  return [...out].sort()
}

/** 单条判定辅助：返回这份蓝图缺哪些依赖（干名、去重排序）；齐全返回空数组。 */
export function missingAssetDepsOf(def: unknown, installed: Set<string> | Iterable<string> | null | undefined): string[] {
  const have = normalizeInstalledDeps(installed)
  return assetDependenciesOf(def).filter((dep) => !have.has(dep))
}

export interface AssetDepState {
  /** 这份蓝图依赖的全部节点包/类型干名 */
  dependencies: string[]
  /** 当前缺失的依赖（干名） */
  missing: string[]
  /** 缺失包名（即 missing；列给资产库/提示文案用） */
  missingPackages: string[]
  /** 依赖是否齐全可用 */
  available: boolean
  /** 对齐资产清单口径：可用 / 不可用 */
  status: '可用' | '不可用'
  /** 不可用时的人读原因；可用时为空串（与资产库 availabilityReason 同值） */
  reason: string
  availabilityReason: string
  /** 恢复/缺失说明（补齐后按已安装集合重算即可转回可用） */
  recoveryReason: string
  /** 打开这份蓝图前应得的可读提示；可打开时为空串 */
  openNotice: string
}

function blueprintLabelOf(def: unknown): string {
  const body = (canonicalBlueprintDef(def) as unknown as Record<string, unknown> | null) || obj(def)
  const meta = readBlueprintHdaMeta(body)
  return str(body.display_name) || str(body.name) || str(body.id) || str(meta.namespace) || '未命名蓝图'
}

/** 单条依赖状态：给清单行/打开前检查/测试共用的完整判据。 */
export function assetDepStateOf(def: unknown, installed: Set<string> | Iterable<string> | null | undefined): AssetDepState {
  const dependencies = assetDependenciesOf(def)
  const have = normalizeInstalledDeps(installed)
  const missing = dependencies.filter((dep) => !have.has(dep))
  const available = missing.length === 0
  const reason = available ? '' : `缺少节点包：${missing.join('、')}`
  const recoveryReason = available
    ? (dependencies.length ? `依赖齐全（${dependencies.length} 项）` : '无外部节点包依赖')
    : `${reason}（安装对应节点包后自动恢复）`
  const openNotice = available
    ? ''
    : `无法打开蓝图「${blueprintLabelOf(def)}」：${reason}（安装对应节点包后即可打开）`
  return {
    dependencies,
    missing,
    missingPackages: missing,
    available,
    status: available ? '可用' : '不可用',
    reason,
    availabilityReason: reason,
    recoveryReason,
    openNotice,
  }
}

/** 打开蓝图前的函数层判定：不抛错，缺依赖时返回可读原因。 */
export function blueprintDepOpenCheckOf(
  def: unknown,
  installed: Set<string> | Iterable<string> | null | undefined,
): { ok: boolean; reason: string; missing: string[]; notice: string } {
  const state = assetDepStateOf(def, installed)
  return { ok: state.available, reason: state.reason, missing: state.missing, notice: state.openNotice }
}

export interface BlueprintDepRecoveryRow extends AssetDepState {
  /** 资产 id */
  id: string
  /** 资产库同名多版本分组键（归属::干名） */
  key: string
  /** defs 表里的原键 */
  defKey: string
  name: string
  stem: string
  /** 定义形状是否有效（canonicalBlueprintDef 可读） */
  definitionValid: boolean
}

export interface BlueprintDepRecoveryResult {
  rows: BlueprintDepRecoveryRow[]
  /** id → 行 */
  byId: Record<string, BlueprintDepRecoveryRow>
  /** defs 表原键 → 行（assetLibraryEntries 合并用） */
  byKey: Record<string, BlueprintDepRecoveryRow>
  /** defs 表原键 → 缺失依赖 */
  missingByKey: Record<string, string[]>
}

/**
 * 资产级缺依赖恢复判据：按当前已安装集合重算每份蓝图的可用状态。
 * 每次调用都重新计算（不缓存）—— 卸载依赖包后立刻 available=false 并列出缺失包名；
 * 重新装上后同一份 defs 再调一次即自动转回 available=true。
 */
export function recoverMissingAssetDeps(
  defs: Record<string, unknown> | null | undefined,
  installed: Set<string> | Iterable<string> | null | undefined,
): BlueprintDepRecoveryResult {
  const table = (defs && typeof defs === 'object' && !Array.isArray(defs)) ? defs : {}
  const have = normalizeInstalledDeps(installed)
  const rows: BlueprintDepRecoveryRow[] = []
  const byId: Record<string, BlueprintDepRecoveryRow> = {}
  const byKey: Record<string, BlueprintDepRecoveryRow> = {}
  const missingByKey: Record<string, string[]> = {}
  for (const [defKey, raw] of Object.entries(table)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const canonical = canonicalBlueprintDef(raw, defKey)
    const base = (canonical as unknown as Record<string, unknown> | null) || raw as Record<string, unknown>
    const meta = readBlueprintHdaMeta(base)
    const id = str(base.id || obj(raw).id || defKey)
    const stem = str(base.name || base.display_name || obj(raw).name || id)
    if (!id || !stem) continue
    const name = str(base.display_name || obj(raw).display_name || stem)
    const definitionValid = !!canonical
    const dependencies = assetDependenciesOf(base)
    const missing = dependencies.filter((dep) => !have.has(dep))
    const available = definitionValid && missing.length === 0
    const depReason = missing.length ? `缺少节点包：${missing.join('、')}` : ''
    const reason = !definitionValid
      ? '定义缺少节点与接口内容，无法展开'
      : depReason
    const recoveryReason = !definitionValid
      ? '定义内容不完整，无法恢复'
      : available
        ? (dependencies.length ? `依赖齐全（${dependencies.length} 项）` : '无外部节点包依赖')
        : `${depReason}（安装对应节点包后自动恢复）`
    const openNotice = available
      ? ''
      : !definitionValid
        ? `无法打开蓝图「${name}」：定义缺少节点与接口内容`
        : `无法打开蓝图「${name}」：${depReason}（安装对应节点包后即可打开）`
    const key = meta.namespace + '::' + stem
    const row: BlueprintDepRecoveryRow = {
      id,
      key,
      defKey,
      name,
      stem,
      definitionValid,
      dependencies,
      missing,
      missingPackages: missing,
      available,
      status: available ? '可用' : '不可用',
      reason,
      availabilityReason: reason,
      recoveryReason,
      openNotice,
    }
    rows.push(row)
    byKey[defKey] = row
    if (!byId[id]) byId[id] = row
    missingByKey[defKey] = missing
  }
  return { rows, byId, byKey, missingByKey }
}
