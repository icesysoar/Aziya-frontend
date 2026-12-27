// h6-auto-upgrade.ts — H6 V9 老图自动升级写回（登记闸 + 文档/文件/目录幂等升级）
// 读盘（启动加载）、导入、保存写侧共用这一份判据：
//   ① 只有「4 个规范身份已在包登记表里 active」时才写回 —— 运行时尚不认这 4 个名字时，
//      写了就是给画布埋「未注册类型」错误卡，宁可报 pending 也不碰用户盘；
//   ② 升级本体只调 V4 `upgradeH6LegacyDoc`（幂等、外观/位置/边/顶层布局全保留）；
//   ③ 没老别名 = untouched，不重写文件；闸关 = 原文档原样交回，不写盘。
import fs from 'node:fs'
import pathMod from 'node:path'
import { atomicWriteFile } from './core-atomic-write.ts'
import { H6_CANONICAL_TYPES } from './h6-canonical-alias.ts'
import { upgradeH6LegacyDoc, type H6UpgradeReport } from './h6-legacy-upgrade.ts'
import { NODE_PACKAGES_ROOT, PRIVATE_ROOT, settingsFile } from './core-runtime-data.ts'
import { hdaDefinitionOf, hydrateHdaDoc } from './hda-definition-registry.ts'

export type H6AutoWritebackReason =
  | 'untouched'
  | 'upgraded'
  | 'pending-canonical-registration'
  | 'disabled'
  | 'write-failed'
  | 'io-error'

export interface H6AutoWritebackGateResult {
  open: boolean
  reason: 'open' | 'disabled' | 'canonical-not-registered'
  types: string[]
}

export interface H6AutoUpgradeOptions {
  /** 总开关，默认开；false = 本次完全不做（连判据都不算） */
  enabled?: boolean
  /** 当前运行时已登记/可用的节点类型；省略时从包登记表（registry.json）读 */
  registeredTypes?: readonly string[] | null
  /** 包登记表路径覆盖（测试注入） */
  registryFile?: string | null
  /** HDA 定义解析覆盖（测试注入；缺省读包登记的子图定义） */
  definitionOf?: (type: string) => { subgraph?: unknown } | null | undefined
  /** HDA 定义表覆盖（测试注入） */
  definitions?: Record<string, { subgraph?: unknown }>
  /** 是否在升级时补齐 HDA 实例子图（缺省 true；读盘不改写源文件时传 false） */
  hydrateHda?: boolean
}

export interface H6AutoUpgradeOutcome {
  /** 文档里有可升级的老别名节点（升级器判据，与闸无关） */
  changed: boolean
  /** 本次真升级并（或 doc 版：可）生效 */
  applied: boolean
  reason: H6AutoWritebackReason
  report: H6UpgradeReport
  error?: string
}

export interface H6AutoUpgradeDocResult {
  doc: Record<string, unknown>
  outcome: H6AutoUpgradeOutcome
}

export interface H6AutoUpgradeFileResult {
  file: string
  /** 写回成功后的升级文档；未写回/异常为 null */
  doc: Record<string, unknown> | null
  outcome: H6AutoUpgradeOutcome
}

function emptyReport(): H6UpgradeReport {
  return { totalNodes: 0, upgradedNodes: 0, canonicalNodes: 0, untouchedNodes: 0, edgeCount: 0, aliases: [] }
}

/** 4 个规范身份是否全部已在当前运行时的类型集合里（缺一不可） */
export function h6CanonicalTypesRegistered(registeredTypes: readonly string[] | null | undefined): boolean {
  if (!Array.isArray(registeredTypes)) return false
  const have = new Set(registeredTypes.map((t) => String(t)))
  return H6_CANONICAL_TYPES.every((c) => have.has(c.id))
}

/** 从包登记表读出所有 active 包的 types 并集（registry.json 与壳的包登记同源） */
export function h6ActivePackageTypesFromRegistry(registryFile: string): string[] {
  try {
    const j = JSON.parse(fs.readFileSync(registryFile, 'utf-8')) as { packages?: unknown }
    const pkgs = Array.isArray(j?.packages) ? j.packages : []
    const out = new Set<string>()
    for (const p of pkgs as Array<Record<string, unknown>>) {
      if (!p || p.state !== 'active' || !Array.isArray(p.types)) continue
      for (const t of p.types) out.add(String(t))
    }
    return [...out]
  } catch {
    return []
  }
}

function defaultRegistryFiles(): string[] {
  const files: string[] = []
  try { files.push(pathMod.join(NODE_PACKAGES_ROOT, 'registry.json')) } catch { /* ignore */ }
  try { files.push(settingsFile(PRIVATE_ROOT, 'package-registry.json')) } catch { /* ignore */ }
  return files
}

/** 自动升级写回闸：4 型规范身份已登记才放行 */
export function h6AutoWritebackGate(opts: H6AutoUpgradeOptions = {}): H6AutoWritebackGateResult {
  if (opts.enabled === false) return { open: false, reason: 'disabled', types: [] }
  let types: string[]
  if (opts.registeredTypes !== undefined) {
    types = opts.registeredTypes ? [...opts.registeredTypes] : []
  } else {
    const files = opts.registryFile ? [opts.registryFile] : defaultRegistryFiles()
    types = [...new Set(files.flatMap((f) => h6ActivePackageTypesFromRegistry(f)))]
  }
  const open = h6CanonicalTypesRegistered(types)
  return { open, reason: open ? 'open' : 'canonical-not-registered', types }
}

export { ensureHdaSubgraphInstance, hydrateHdaDoc } from './hda-definition-registry.ts'

/** 文档级：判闸 → 幂等升级；闸关交回原文档引用（绝不把未登记的规范名递给运行时） */
export function autoUpgradeH6LegacyDoc(
  raw: Record<string, unknown>,
  opts: H6AutoUpgradeOptions = {},
): H6AutoUpgradeDocResult {
  const { doc: upgraded, report } = upgradeH6LegacyDoc(raw)
  const candidate = opts.hydrateHda === false
    ? (upgraded as Record<string, unknown>)
    : hydrateHdaDoc(upgraded as Record<string, unknown>, opts)
  const changed = JSON.stringify(raw) !== JSON.stringify(candidate)
  if (!changed) return { doc: raw, outcome: { changed: false, applied: false, reason: 'untouched', report } }
  const gate = h6AutoWritebackGate(opts)
  if (!gate.open) {
    return {
      doc: raw,
      outcome: {
        changed: true,
        applied: false,
        reason: gate.reason === 'disabled' ? 'disabled' : 'pending-canonical-registration',
        report,
      },
    }
  }
  return { doc: candidate, outcome: { changed: true, applied: true, reason: 'upgraded', report } }
}

/** 文件级：读盘 → 判闸升级 → 原子写回（幂等，没老别名不重写） */
export function autoUpgradeH6LegacyWorkflowFile(
  file: string,
  opts: H6AutoUpgradeOptions = {},
): H6AutoUpgradeFileResult {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
  } catch (e: unknown) {
    const err = e as { message?: string }
    return {
      file,
      doc: null,
      outcome: { changed: false, applied: false, reason: 'io-error', report: emptyReport(), error: err?.message || String(e) },
    }
  }
  const { doc, outcome } = autoUpgradeH6LegacyDoc(raw, opts)
  if (!outcome.applied) return { file, doc: null, outcome }
  try {
    atomicWriteFile(file, JSON.stringify(doc, null, 2))
  } catch (e: unknown) {
    const err = e as { message?: string }
    return {
      file,
      doc: null,
      outcome: { ...outcome, applied: false, reason: 'write-failed', error: err?.message || String(e) },
    }
  }
  return { file, doc, outcome }
}

/** 目录级：逐个工作流文档跑同一判据（跳过 .tmp- 半截文件） */
export function autoUpgradeH6LegacyWorkflowsDir(
  dir: string,
  opts: H6AutoUpgradeOptions = {},
): { scanned: number; changed: number; applied: number; pending: number; results: H6AutoUpgradeFileResult[] } {
  let files: string[] = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.includes('.tmp-'))
  } catch {
    files = []
  }
  const results = files.map((f) => autoUpgradeH6LegacyWorkflowFile(pathMod.join(dir, f), opts))
  return {
    scanned: results.length,
    changed: results.filter((r) => r.outcome.changed).length,
    applied: results.filter((r) => r.outcome.applied).length,
    pending: results.filter((r) => r.outcome.reason === 'pending-canonical-registration').length,
    results,
  }
}
