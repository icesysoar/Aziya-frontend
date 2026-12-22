/**
 * node-shelf-f01.ts — F01 节点搜索与工具架快捷入口（纯数据函数，无 Vue/无 IO）。
 *
 * 数据源唯一：docs/aziya-baseline-manifest.json（H01 复核后的可用包/工作流清单），不另建底账。
 * 规则（提示词固定枚举）：
 *   ① 节点搜索：manifest 中 usable=true 且 wip=false 的包里每个类型都可搜（按类型 / 包 id / 显示名，大小写不敏感）；
 *      不可用包（含 WIP、sidecar、网络依赖）不入索引。
 *   ② 快捷入口（工具架）顺序：内置（core-nodes）→ 非 WIP 包（其余可用包节点）→ 预设工作流（可用包工作流 + E03 默认循环预设）。
 *      最多 20 条（硬顶，传更大 limit 也不超）。
 *   ③ 不足 20 条时不硬造条目：返回 shortfall，并给出 gap 描述（id=gap-f01-preset-workflows）。
 */

export const F01_QUICK_LIMIT = 20

/** E03 三条默认循环工作流（运行时由 src/sys-seed-default-loop-workflows.ts 播种） */
export const DEFAULT_LOOP_PRESET_WORKFLOWS = [
  { id: 'loop-default-array', name: '默认循环：数组源 → 循环子图 → 合并' },
  { id: 'loop-default-text', name: '默认循环：多输入文本 → 循环处理 → 合并' },
  { id: 'loop-default-json', name: '默认循环：多 JSON → 循环取值 → 合并' },
] as const

export interface ShelfNodeEntry {
  kind: 'node'
  type: string
  label: string
  package: string
  packageName: string
  builtin: boolean
  section: 'builtin' | 'package'
  searchTerms: string[]
}

export interface ShelfWorkflowEntry {
  kind: 'workflow'
  id: string
  name: string
  section: 'workflow'
  package: string
  presetSource: 'manifest' | 'loop-default'
  searchTerms: string[]
}

export type QuickShelfItem = ShelfNodeEntry | ShelfWorkflowEntry

export interface QuickShelfResult {
  items: QuickShelfItem[]
  limit: number
  /** 截断前候选总数 */
  total: number
  returned: number
  truncated: boolean
  /** 候选不足 limit 时差多少条（不足时如实暴露，不凑数） */
  shortfall: number
  counts: { builtin: number; package: number; workflow: number }
  gap: { id: 'gap-f01-preset-workflows'; target: string; gapReason: string } | null
}

type AnyManifest = {
  packages?: any[]
  workflows?: any[]
}

/** 从 manifest 生成可搜索节点索引：只收 usable && !wip 的包，按包顺序、去重保序。 */
export function buildShelfNodeIndex(manifest: AnyManifest): ShelfNodeEntry[] {
  const out: ShelfNodeEntry[] = []
  const seen = new Set<string>()
  for (const p of manifest.packages || []) {
    if (!p || p.usable !== true || p.wip === true) continue
    const builtin = p.kind === 'builtin' || p.id === 'core-nodes'
    const packageName = String(p.name || p.id || '')
    for (const rawType of p.types || []) {
      const type = String(rawType || '').trim()
      if (!type || seen.has(type)) continue
      seen.add(type)
      out.push({
        kind: 'node',
        type,
        label: type,
        package: String(p.id || ''),
        packageName,
        builtin,
        section: builtin ? 'builtin' : 'package',
        searchTerms: [type, String(p.id || ''), packageName].filter(Boolean),
      })
    }
  }
  return out
}

/**
 * 节点搜索：空查询返回全部（原序）；非空按匹配等级排序（精确类型 > 类型前缀 > 其它字段包含），同级保持原序。
 */
export function searchShelfNodes(index: ShelfNodeEntry[], query: string): ShelfNodeEntry[] {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return index.slice()
  const scored: Array<{ entry: ShelfNodeEntry; rank: number; at: number }> = []
  index.forEach((entry, at) => {
    const type = entry.type.toLowerCase()
    let rank = -1
    if (type === q) rank = 0
    else if (type.startsWith(q)) rank = 1
    else if (entry.searchTerms.some((term) => String(term).toLowerCase().includes(q))) rank = 2
    if (rank >= 0) scored.push({ entry, rank, at })
  })
  scored.sort((a, b) => a.rank - b.rank || a.at - b.at)
  return scored.map((s) => s.entry)
}

/**
 * 快捷入口：内置节点 → 非 WIP 可用包节点 → 预设工作流（包工作流 + 默认循环预设），最多 20 条。
 */
export function buildQuickShelf(
  manifest: AnyManifest,
  opts: { limit?: number; includeLoopPresets?: boolean } = {},
): QuickShelfResult {
  const limit = Math.min(F01_QUICK_LIMIT, Math.max(0, Math.floor(Number(opts.limit ?? F01_QUICK_LIMIT) || 0)))

  const index = buildShelfNodeIndex(manifest)
  const builtin = index.filter((e) => e.section === 'builtin')
  const packageNodes = index.filter((e) => e.section === 'package')

  const workflowItems: ShelfWorkflowEntry[] = []
  const wfSeen = new Set<string>()
  for (const w of manifest.workflows || []) {
    if (!w || w.usable !== true || w.wip === true) continue
    if (w.source !== 'package-workflow') continue
    const id = String(w.id || w.path || '').trim()
    if (!id || wfSeen.has(id)) continue
    wfSeen.add(id)
    const name = String(w.name || id)
    const pkg = String(w.package || '')
    workflowItems.push({
      kind: 'workflow',
      id,
      name,
      section: 'workflow',
      package: pkg,
      presetSource: 'manifest',
      searchTerms: [id, name, pkg].filter(Boolean),
    })
  }
  if (opts.includeLoopPresets !== false) {
    for (const preset of DEFAULT_LOOP_PRESET_WORKFLOWS) {
      if (wfSeen.has(preset.id)) continue
      wfSeen.add(preset.id)
      workflowItems.push({
        kind: 'workflow',
        id: preset.id,
        name: preset.name,
        section: 'workflow',
        package: 'core-nodes',
        presetSource: 'loop-default',
        searchTerms: [preset.id, preset.name, '循环', 'loop'],
      })
    }
  }

  const all: QuickShelfItem[] = [...builtin, ...packageNodes, ...workflowItems]
  const items = all.slice(0, limit)
  const shortfall = Math.max(0, limit - items.length)
  const gap = shortfall > 0
    ? {
        id: 'gap-f01-preset-workflows' as const,
        target: 'F01 preset workflows',
        gapReason: `快捷入口候选共 ${all.length} 条（内置 ${builtin.length} + 非 WIP 包节点 ${packageNodes.length} + 预设工作流 ${workflowItems.length}），未满 ${limit} 上限，缺 ${shortfall} 条；不硬造条目`,
      }
    : null

  return {
    items,
    limit,
    total: all.length,
    returned: items.length,
    truncated: all.length > items.length,
    shortfall,
    counts: { builtin: builtin.length, package: packageNodes.length, workflow: workflowItems.length },
    gap,
  }
}
