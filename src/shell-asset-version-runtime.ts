// shell-asset-version-runtime.ts — 装载期资产版本表与工作流体检（M3-a 运行时；判据与解析复用 shell-asset-version.ts）
import { AssetVersionRegistry, compareAssetVersions, parseAssetRef } from './shell-asset-version.ts'
import { SHELL_AGENT_ALIASES, SHELL_AGENT_TYPE, SHELL_AGENT_VERSION } from './shell-agent-asset.ts'

export interface AssetVersionNotice {
  /** 给状态条的文案；没有需要提示的项为空串 */
  text: string
  /** 提示条目总数（文案最多展示前 3 条） */
  count: number
}

/** 从已登记的节点定义同步版本表：def.assetVersion 与类型名 ::版本 都算；最高版为当前，其余收成别名、不删。 */
export function syncAssetVersionRegistry(defs: Readonly<Record<string, any>> = {}): AssetVersionRegistry {
  const reg = new AssetVersionRegistry()
  reg.register(SHELL_AGENT_TYPE, SHELL_AGENT_VERSION)
  for (const v of SHELL_AGENT_ALIASES) reg.alias(SHELL_AGENT_TYPE, v)
  const versions = new Map<string, Set<string>>()
  const add = (base: string, version: string): void => {
    if (!base || !version) return
    const set = versions.get(base) || new Set<string>()
    set.add(version)
    versions.set(base, set)
  }
  for (const [type, def] of Object.entries(defs)) {
    const ref = parseAssetRef(type)
    if (!ref) continue
    if (ref.version) add(ref.base, ref.version)
    if (typeof def?.assetVersion === 'string' && def.assetVersion) add(ref.base, def.assetVersion)
    else if (ref.base === SHELL_AGENT_TYPE) add(ref.base, SHELL_AGENT_VERSION)
  }
  for (const [base, set] of versions) {
    const sorted = [...set].sort(compareAssetVersions)
    reg.register(base, sorted[sorted.length - 1])
    for (const v of sorted.slice(0, -1)) reg.alias(base, v)
  }
  return reg
}

/** 工作流载入体检：列出资产版本落后或版本未登记的节点 —— 如实播报，不静默改写文档。 */
export function auditAssetVersions(nodes: readonly any[], getNodeDef: (type: string) => any, defs: Readonly<Record<string, any>> = {}): AssetVersionNotice {
  const reg = syncAssetVersionRegistry(defs)
  const messages: string[] = []
  for (const node of nodes || []) {
    const type = String(node?.type || '')
    const ref = parseAssetRef(type)
    if (!ref) continue
    const label = String(node?.data?.title || node?.id || type)
    const def = getNodeDef?.(ref.base) || getNodeDef?.(type)
    if (ref.version) {
      const resolved = reg.resolve(type)
      if (resolved?.known && resolved.upgraded) messages.push(`${label}：类型 ${type} 的旧版本已解析到 ${resolved.version}`)
      else if (resolved && !resolved.known) messages.push(`${label}：类型 ${type} 的版本未登记，节点可能不显示`)
    }
    const dataV = typeof node?.data?.assetVersion === 'string' ? node.data.assetVersion : ''
    if (!dataV) continue
    const curV = (typeof def?.assetVersion === 'string' && def.assetVersion)
      || (ref.base === SHELL_AGENT_TYPE ? SHELL_AGENT_VERSION : reg.currentVersion(ref.base))
    if (!curV) {
      messages.push(`${label}：文档标了资产版本 ${dataV}，但当前定义未声明版本`)
      continue
    }
    if (dataV !== curV) messages.push(`${label}：用的是资产 v${dataV}，当前 v${curV}（未自动改写文档）`)
  }
  const shown = messages.slice(0, 3).join('；') + (messages.length > 3 ? `；等 ${messages.length} 处` : '')
  return { text: shown, count: messages.length }
}
