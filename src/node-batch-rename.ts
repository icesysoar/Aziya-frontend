// node-batch-rename.ts - Houdini 21 rename.txt: bulk find/replace of node names across the network,
// using Houdini string patterns (* ? [chars] ^, patterns.txt).
import { matchHoudiniPattern, splitPatternTerms } from './houdini-pattern.ts'
import { nodeDisplayName } from './node-find.ts'

export interface BatchRenameOptions {
  find: string
  replace: string
  /** true = find is a Houdini pattern (matched against whole name), false = substring */
  pattern?: boolean
  ignoreCase?: boolean
}

export interface BatchRenameResult<T> {
  nodes: T[]
  renamed: number
  changes: Array<{ id: string; from: string; to: string }>
}

function applyRename(name: string, opts: BatchRenameOptions): string | null {
  const find = String(opts.find ?? '')
  if (!find) return null
  const ignoreCase = opts.ignoreCase === true
  if (opts.pattern) {
    const ok = matchHoudiniPattern(name, find, { caseSensitive: !ignoreCase })
    if (!ok) return null
    // 模式里含通配符时，把替换串里出现的 * 当整名占位；否则直接用替换串当新名
    const rep = String(opts.replace ?? '')
    if (!rep) return null
    return rep.includes('*') ? rep.split('*').join(name) : rep
  }
  const hay = ignoreCase ? name.toLowerCase() : name
  const needle = ignoreCase ? find.toLowerCase() : find
  if (!hay.includes(needle)) return null
  const rep = String(opts.replace ?? '')
  if (!rep) return null
  if (!ignoreCase) return name.split(find).join(rep)
  // case-insensitive substring replacement preserving nothing fancy: regex with escaped find
  const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return name.replace(new RegExp(esc, 'gi'), rep)
}


export function renameNodesBulk<T extends { id?: unknown; type?: unknown; data?: Record<string, unknown> }>(
  nodes: readonly T[],
  opts: BatchRenameOptions,
): BatchRenameResult<T> {
  const list = Array.isArray(nodes) ? nodes : []
  const changes: Array<{ id: string; from: string; to: string }> = []
  const out = list.map((n) => {
    const from = nodeDisplayName(n)
    const to = applyRename(from, opts)
    if (to === null || to === from) return n
    changes.push({ id: String(n.id ?? ''), from, to })
    const data = { ...(n.data || {}) }
    if (typeof data.title === 'string' || !data.name) data.title = to
    else data.name = to
    return { ...n, data }
  })
  return { nodes: out, renamed: changes.length, changes }
}

/** 跨网络批量替换（把多份网络节点表一起处理），返回每份的新表与总改名数 */
export function batchRenameNetworks<T extends { id?: unknown; data?: Record<string, unknown> }>(
  networks: ReadonlyArray<readonly T[]>,
  opts: BatchRenameOptions,
): { networks: T[][]; renamed: number; changes: Array<{ id: string; from: string; to: string }> } {
  const results = networks.map((net) => renameNodesBulk(net, opts))
  return {
    networks: results.map((r) => r.nodes),
    renamed: results.reduce((a, r) => a + r.renamed, 0),
    changes: results.flatMap((r) => r.changes),
  }
}

/** 供 UI 判断是否启用模式匹配（含 * ? [ ] ^ 空格分隔） */
export function isPatternQuery(find: string): boolean {
  const { positive, negative } = splitPatternTerms(String(find || ''))
  return negative.length > 0 || positive.some((t) => /[*?[\]]/.test(t))
}
