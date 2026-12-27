// h6-legacy-upgrade.ts — V4 老图幂等升级写回与外观保留（SyncNodeVersion 式纯判据 + 显式写回）
import fs from 'node:fs'
import pathMod from 'node:path'
import { atomicWriteFile } from './core-atomic-write.ts'
import { H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'

export const H6_UPGRADE_VERSION = 1
export const H6_APPEARANCE_DATA_KEYS = ['color', 'bgColor', 'backgroundColor', 'iconColor', 'shape', 'parmInterface', 'width', 'height', 'sized', 'preMaxRect', 'title', 'widgetValues', 'collapsed', 'status', 'progress', 'bypass', 'muted', 'display', 'groupSwitch', 'loopProtocol', 'assetVersion', 'variantId', 'widgetMeta', 'lastResult'] as const
export const H6_UPGRADE_FIELDS = ['h6LegacyAlias', 'h6Canonical', 'h6PresetId', 'h6UpgradeVersion'] as const
const CANONICAL_IDS = new Set<string>(['canonical::conversation::1', 'canonical::session-list::1', 'canonical::composer::1', 'canonical::context::1'])
const PRESET_SET = new Set<string>(H6_PRESET_IDS)

type LegacyNode = { id?: string; type?: unknown; position?: unknown; data?: Record<string, unknown>; [k: string]: unknown }
type LegacyDoc = { nodes?: unknown[]; edges?: unknown[]; [k: string]: unknown }

/** 升级后执行兼容：canonical 定义未注册时按 h6LegacyAlias 回退旧执行器，行为逐字段不变 */
export function h6ExecutionTypeOf(node: unknown): string {
  const n = (node && typeof node === 'object' ? node : {}) as LegacyNode
  const d = (n.data && typeof n.data === 'object' ? n.data : {}) as Record<string, unknown>
  const alias = typeof d.h6LegacyAlias === 'string' ? d.h6LegacyAlias : ''
  if (alias && resolveH6CanonicalType(n.type)?.canonical === d.h6Canonical) return alias
  return typeof d.nodeType === 'string' && d.nodeType ? d.nodeType : String(n.type ?? '')
}

/** 单节点升级：type 与 data.nodeType 同步迁 canonical，外观/位置/控件值全量原样保留 */
export function upgradeH6LegacyNode<T extends LegacyNode>(node: T): T {
  const d = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>
  const r = resolveH6CanonicalType(node.type) || resolveH6CanonicalType(d.nodeType)
  if (!r) return node
  const version = Number(d.h6UpgradeVersion)
  if (version === H6_UPGRADE_VERSION && d.h6Canonical === r.canonical && node.type === r.canonical && d.nodeType === r.canonical) return node
  const presetId = typeof d.h6PresetId === 'string' && PRESET_SET.has(d.h6PresetId) ? d.h6PresetId : r.presetId
  const nextData: Record<string, unknown> = {
    ...d,
    nodeType: r.canonical,
    h6Canonical: r.canonical,
    ...(r.alias ? { h6LegacyAlias: typeof d.h6LegacyAlias === 'string' && d.h6LegacyAlias ? d.h6LegacyAlias : r.alias } : {}),
    h6PresetId: presetId,
    h6UpgradeVersion: H6_UPGRADE_VERSION,
  }
  return { ...node, type: r.canonical, data: nextData } as T
}

export interface H6UpgradeReport {
  totalNodes: number
  upgradedNodes: number
  canonicalNodes: number
  untouchedNodes: number
  edgeCount: number
  aliases: Array<{ id: string; alias: string; canonical: string; presetId: string }>
}

/** 升级整份工作流文档；除 nodes 外顶层字段与 edges 原样保留，判据幂等 */
export function upgradeH6LegacyDoc(raw: LegacyDoc): { doc: LegacyDoc; report: H6UpgradeReport } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as LegacyDoc
  const nodes = Array.isArray(input.nodes) ? (input.nodes as LegacyNode[]) : []
  const aliases: H6UpgradeReport['aliases'] = []
  let upgradedNodes = 0
  let canonicalNodes = 0
  let untouchedNodes = 0
  const nextNodes = nodes.map((n) => {
    const beforeType = resolveH6CanonicalType(n?.type) || resolveH6CanonicalType((n?.data as Record<string, unknown> | undefined)?.nodeType)
    const after = upgradeH6LegacyNode(n)
    const afterType = resolveH6CanonicalType(after?.type)
    if (!afterType) { untouchedNodes++; return n }
    canonicalNodes++
    if (beforeType?.upgraded) {
      upgradedNodes++
      aliases.push({ id: String(n?.id ?? ''), alias: beforeType.alias, canonical: afterType.canonical, presetId: String((after.data as Record<string, unknown>)?.h6PresetId ?? beforeType.presetId) })
    }
    return after
  })
  return {
    doc: { ...input, nodes: nextNodes },
    report: { totalNodes: nodes.length, upgradedNodes, canonicalNodes, untouchedNodes, edgeCount: Array.isArray(input.edges) ? input.edges.length : 0, aliases },
  }
}

/** 升级审计：外观/布局/边/位置逐字段对账，返回问题清单（空 = 1:1 保留且无残留 alias） */
export function auditH6Upgrade(before: LegacyDoc, after: LegacyDoc): { ok: boolean; issues: string[] } {
  const issues: string[] = []
  const bNodes = Array.isArray(before?.nodes) ? (before.nodes as LegacyNode[]) : []
  const aNodes = Array.isArray(after?.nodes) ? (after.nodes as LegacyNode[]) : []
  const bEdges = Array.isArray(before?.edges) ? before.edges : []
  const aEdges = Array.isArray(after?.edges) ? after.edges : []
  if (bNodes.length !== aNodes.length) issues.push('node-count-drift')
  if (JSON.stringify(bEdges) !== JSON.stringify(aEdges)) issues.push('edge-drift')
  const bTop = Object.keys(before || {}).filter((k) => k !== 'nodes').sort()
  const aTop = Object.keys(after || {}).filter((k) => k !== 'nodes').sort()
  if (JSON.stringify(bTop) !== JSON.stringify(aTop)) issues.push('top-level-keys-drift')
  for (const k of bTop) {
    if (JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((after as Record<string, unknown>)[k])) issues.push(`layout-drift:${k}`)
  }
  const byId = new Map<string, LegacyNode>(aNodes.map((n) => [String(n?.id ?? ''), n]))
  for (const bn of bNodes) {
    const id = String(bn?.id ?? '')
    const an = byId.get(id)
    if (!an) { issues.push(`missing-node:${id}`); continue }
    if (JSON.stringify(bn.position) !== JSON.stringify(an.position)) issues.push(`position-drift:${id}`)
    const bd = (bn.data && typeof bn.data === 'object' ? bn.data : {}) as Record<string, unknown>
    const ad = (an.data && typeof an.data === 'object' ? an.data : {}) as Record<string, unknown>
    for (const k of H6_APPEARANCE_DATA_KEYS) {
      if (bd[k] !== undefined && JSON.stringify(bd[k]) !== JSON.stringify(ad[k])) issues.push(`appearance-drift:${id}:${k}`)
    }
    const beforeType = resolveH6CanonicalType(bn.type) || resolveH6CanonicalType(bd.nodeType)
    if (!beforeType) {
      if (JSON.stringify(bn) !== JSON.stringify(an)) issues.push(`untouched-node-drift:${id}`)
      continue
    }
    if (!CANONICAL_IDS.has(String(an.type)) || !CANONICAL_IDS.has(String(ad.nodeType))) issues.push(`alias-residue:${id}`)
    if (!PRESET_SET.has(String(ad.h6PresetId))) issues.push(`invalid-preset:${id}`)
    if (Number(ad.h6UpgradeVersion) !== H6_UPGRADE_VERSION) issues.push(`missing-upgrade-version:${id}`)
  }
  return { ok: issues.length === 0, issues }
}

/** 单文件升级写回；apply=false 只报告差异，不碰盘 */
export function upgradeH6LegacyWorkflowFile(file: string, apply = false): { file: string; changed: boolean; report: H6UpgradeReport; error?: string } {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as LegacyDoc
    const { doc, report } = upgradeH6LegacyDoc(raw)
    const changed = JSON.stringify(raw) !== JSON.stringify(doc)
    if (changed && apply) atomicWriteFile(file, JSON.stringify(doc, null, 2))
    return { file, changed, report }
  } catch (e: any) {
    return { file, changed: false, report: { totalNodes: 0, upgradedNodes: 0, canonicalNodes: 0, untouchedNodes: 0, edgeCount: 0, aliases: [] }, error: e?.message || String(e) }
  }
}

/** 目录内工作流文档显式升级写回（默认 dry-run；跳过 .tmp- 半截文件） */
export function upgradeH6LegacyWorkflowsDir(dir: string, apply = false): { scanned: number; changed: number; results: Array<{ file: string; changed: boolean; report: H6UpgradeReport; error?: string }> } {
  let files: string[] = []
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.includes('.tmp-')) } catch { files = [] }
  const results = files.map((f) => upgradeH6LegacyWorkflowFile(pathMod.join(dir, f), apply))
  return { scanned: results.length, changed: results.filter((r) => r.changed).length, results }
}
