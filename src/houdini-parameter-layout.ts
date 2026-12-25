// houdini-parameter-layout.ts — Houdini 21 Parameter Editor 的壳级唯一布局规则
// 依据本机 Houdini 21.0.440: help/ref.zip!windows/optype.txt:420-460,579-620,
// help/network.zip!parms.txt:252-340, config/UIDark.hcs / UILight.hcs。
// 作者只声明「参数树」（name/label/type/folder/folderType/joinnext/nolabel/...），
// 版面几何一律由本文件 + 一份统一渲染器决定；任何来源（能力包 / object_info / 蓝图提升参数 / 设置项）
// 都先归一成 HoudiniParm[]，再走同一棵树、同一份行网格。
//
// 原版规则：
//  - Folder 类型：Collapsible / Simple / Tabs（相邻同组自动合页签）/ Radio / Import Block / Multiparm；
//  - joinnext：本参数与下一个排在同一行（可连开多个，画不下时折行）；
//  - nolabel：关标签；disablewhen / hidewhen：条件禁用/隐藏；
//  - 搜索只筛行，保留 Folder / Tabs 结构，不把树拍平。

export type HoudiniFolderType = 'collapsible' | 'simple' | 'tabs' | 'radiobuttons' | 'importblock' | 'multiparm'

export interface HoudiniParm {
  key: string
  label: string
  help?: string
  value?: unknown
  defaultValue?: unknown
  /** 控件档名（text / number / select / toggle / textarea / ...），走 core-registry 分派 */
  control?: string
  /** 临时注册控件的本体（若规划阶段已给出） */
  tempComponent?: unknown
  /** 控件 props（已含 value/disabled 等），缺省时渲染器按 control 现算 */
  props?: Record<string, unknown>
  /** 所属 folder 路径，支持 'A/B'；空 = 根层 */
  folder?: string
  /** 本 folder 的类型，缺省 'collapsible' */
  folderType?: HoudiniFolderType
  /** Tabs 合并组名：相邻同组 tabs 自动合成一组页签（optype.txt:612 End tab group） */
  folderGroup?: string
  /** Horizontally join to next parameter（optype.txt:439-443） */
  joinnext?: boolean
  /** 关闭标签（optype.txt:428） */
  nolabel?: boolean
  /** 已求值的 hidewhen / disablewhen */
  hiddenwhen?: boolean
  disablewhen?: boolean
  /** 已被线接走（显示「已接线」并禁用） */
  wired?: boolean
  /** 有已知默认值 ⇒ 行尾显示 ↺ */
  resettable?: boolean
}

export interface HoudiniFolderNode {
  kind: 'folder'
  key: string
  label: string
  type: HoudiniFolderType
  group?: string
  children: HoudiniTreeNode[]
}

export interface HoudiniParmNode {
  kind: 'parm'
  parm: HoudiniParm
}

export type HoudiniTreeNode = HoudiniFolderNode | HoudiniParmNode

export interface HoudiniLayoutCell {
  parm: HoudiniParm
  /** false = nolabel（标签列留空，控件仍对齐到同一列） */
  showLabel: boolean
}

export interface HoudiniLayoutRow {
  kind: 'folder-head' | 'parm-row'
  key: string
  depth: number
  /** folder-head 专有 */
  label?: string
  folderType?: HoudiniFolderType
  folderGroup?: string
  /** 同 folderGroup 的页签清单（相邻 Tabs 自动合组） */
  tabs?: Array<{ key: string; label: string }>
  collapsed?: boolean
  /** parm-row 专有：一行 1..N 格（joinnext 合并） */
  cells?: HoudiniLayoutCell[]
}

export interface LayoutOpts {
  collapsed?: ReadonlySet<string>
  /** folderGroup → 当前选中的 tab folder key */
  activeTab?: Record<string, string>
  /** 搜索串：只筛行，保留 Folder / Tabs 结构 */
  filter?: string
}

/** 搜索命中：label / key / 当前值，大小写不敏感子串；与 panelFieldHit 同一口径 */
export function houdiniParmHit(p: HoudiniParm, query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  return String(p.label ?? '').toLowerCase().includes(q)
    || String(p.key ?? '').toLowerCase().includes(q)
    || String(p.value ?? '').toLowerCase().includes(q)
}

/** 扁平参数列表 → Folder 树（相同路径复用同一 Folder，声明顺序即渲染顺序） */
export function buildHoudiniParameterFolders(parms: readonly HoudiniParm[]): HoudiniTreeNode[] {
  const roots: HoudiniTreeNode[] = []
  const folders = new Map<string, HoudiniFolderNode>()
  for (const p of parms) {
    if (p.hiddenwhen) continue
    const path = String(p.folder ?? '').trim().replace(/^\/+|\/+$/g, '')
    const parts = path ? path.split('/').map((s) => s.trim()).filter(Boolean) : []
    let siblings = roots
    let prefix = ''
    for (let i = 0; i < parts.length; i++) {
      const label = parts[i]
      prefix = prefix ? `${prefix}/${label}` : label
      let node = folders.get(prefix)
      if (!node) {
        // 最内层取参数声明的 folderType；外层默认 collapsible（optype 的 Folder 层级规则）
        const type: HoudiniFolderType = i === parts.length - 1
          ? (p.folderType || 'collapsible')
          : 'collapsible'
        node = { kind: 'folder', key: prefix, label, type, ...(p.folderGroup ? { group: p.folderGroup } : {}), children: [] }
        folders.set(prefix, node)
        siblings.push(node)
      }
      siblings = node.children
    }
    siblings.push({ kind: 'parm', parm: p })
  }
  return roots
}

/** 相邻 Tabs 同 folderGroup 合为一组（Houdini End tab group 语义） */
function collectTabGroup(nodes: readonly HoudiniTreeNode[], start: number): HoudiniTreeNode[] {
  const first = nodes[start] as HoudiniFolderNode
  const group = first.group
  const out: HoudiniTreeNode[] = [first]
  let i = start + 1
  while (i < nodes.length) {
    const n = nodes[i]
    if (n.kind === 'folder' && n.type === 'tabs' && group && n.group === group) {
      out.push(n)
      i++
    } else break
  }
  return out
}

function mergeJoinnext(nodes: readonly HoudiniTreeNode[], query: string): HoudiniLayoutCell[][] {
  const rows: HoudiniLayoutCell[][] = []
  let pending: HoudiniLayoutCell[] = []
  const flush = () => { if (pending.length) { rows.push(pending); pending = [] } }
  for (const n of nodes) {
    if (n.kind !== 'parm') { flush(); continue }
    if (!houdiniParmHit(n.parm, query)) continue
    pending.push({ parm: n.parm, showLabel: !n.parm.nolabel })
    if (!n.parm.joinnext) flush()
  }
  flush()
  return rows
}

function appendChildren(
  out: HoudiniLayoutRow[],
  nodes: readonly HoudiniTreeNode[],
  depth: number,
  opts: LayoutOpts,
): void {
  const query = opts.filter ?? ''
  const collapsed = opts.collapsed ?? new Set<string>()
  let i = 0
  while (i < nodes.length) {
    const node = nodes[i]
    if (node.kind === 'parm') {
      // 根层连续裸参数按 joinnext 合成行
      const run: HoudiniParmNode[] = []
      while (i < nodes.length && nodes[i].kind === 'parm') { run.push(nodes[i] as HoudiniParmNode); i++ }
      for (const cells of mergeJoinnext(run, query)) {
        out.push({ kind: 'parm-row', key: cells.map((c) => c.parm.key).join('+'), depth, cells })
      }
      continue
    }
    if (node.type === 'tabs' && node.group) {
      const group = collectTabGroup(nodes, i)
      const tabs = group.map((g) => ({ key: (g as HoudiniFolderNode).key, label: (g as HoudiniFolderNode).label }))
      const chosen = opts.activeTab?.[node.group]
        || tabs.find((t) => group.some((g) => (g as HoudiniFolderNode).children.some((c) => c.kind === 'parm' && houdiniParmHit(c.parm, query))))?.key
        || tabs[0]?.key
      out.push({
        kind: 'folder-head', key: node.group, label: node.group, depth,
        folderType: 'tabs', folderGroup: node.group, tabs, collapsed: false,
      })
      const active = group.find((g) => (g as HoudiniFolderNode).key === chosen) as HoudiniFolderNode | undefined
      if (active && !collapsed.has(active.key)) {
        for (const cells of mergeJoinnext(active.children, query)) {
          out.push({ kind: 'parm-row', key: `${active.key}:${cells.map((c) => c.parm.key).join('+')}`, depth: depth + 1, cells })
        }
      }
      i += group.length
      continue
    }
    // collapsible / simple / radiobuttons / importblock / multiparm
    const isCollapsed = collapsed.has(node.key)
    out.push({
      kind: 'folder-head', key: node.key, label: node.label, depth,
      folderType: node.type, ...(node.group ? { folderGroup: node.group } : {}),
      collapsed: isCollapsed,
    })
    if (!isCollapsed) appendChildren(out, node.children, depth + 1, opts)
    i++
  }
}

/** 参数树 → 唯一行序列（布局器输出；渲染器只按行画，不再自己判分组与折行） */
export function layoutHoudiniParameters(
  parms: readonly HoudiniParm[],
  opts: LayoutOpts = {},
): HoudiniLayoutRow[] {
  const query = String(opts.filter ?? '').trim().toLowerCase()
  const out: HoudiniLayoutRow[] = []
  appendChildren(out, buildHoudiniParameterFolders(parms), 0, { ...opts, filter: query })
  // 搜索时：没有任何命中行的 Folder 头不摆（空壳页签只会让人以为搜到了什么），但保留树结构与层级
  return pruneEmptyFolders(parms, out, query)
}

/** 搜索时裁掉没有命中行的 folder-head（保留树结构与层级） */
export function pruneEmptyFolders(parms: readonly HoudiniParm[], rows: readonly HoudiniLayoutRow[], query: string): HoudiniLayoutRow[] {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return [...rows]
  const keep = new Set<string>()
  for (const p of parms) if (!p.hiddenwhen && houdiniParmHit(p, q)) {
    keep.add(p.key)
    const path = String(p.folder ?? '').trim().split('/').filter(Boolean)
    let prefix = ''
    for (const seg of path) { prefix = prefix ? `${prefix}/${seg}` : seg; keep.add(prefix) }
    if (p.folderGroup) keep.add(p.folderGroup)
  }
  let dropDepth = -1
  const out: HoudiniLayoutRow[] = []
  for (const r of rows) {
    if (dropDepth >= 0 && r.depth > dropDepth) continue
    dropDepth = -1
    if (r.kind === 'folder-head' && !keep.has(r.key)) { dropDepth = r.depth; continue }
    out.push(r)
  }
  return out
}
