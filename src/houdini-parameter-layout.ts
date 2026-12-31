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
  /** Multiparm 实例标记（展开时打上；展开后的副本不再当模板重复展开） */
  multiparm?: MultiparmParmInfo
  /** G6 参数声明附加行为（menu / options / callback / autoscope 原样；按 node-parm-actions 统一求值） */
  parmActions?: Record<string, unknown>
}

// ─── Multiparm（重复参数组，optype.txt: Multiparm Block）────────────────────
// 声明的模板参数只写一份；渲染前按 values 里存的份数展开成 N 份实例：
//  · 份数键：`__multiparm_count__:<folder>`（缺省/非法 ⇒ 1 份，最少 1 份，最后一份不可删）
//  · 实例键：`<baseKey>#<index>`（1 基序号）：每份独立落值，随 values 一起保存/重开还原
export const MULTIPARM_COUNT_PREFIX = '__multiparm_count__:'
export const MULTIPARM_INSTANCE_SEP = '#'

export interface MultiparmParmInfo {
  folder: string
  /** 1 基实例序号 */
  index: number
  /** 展开时的总份数 */
  count: number
  /** 模板参数原 key */
  baseKey: string
  /** 该份模板的第一个参数（删一份的 − 按钮只挂在这一行） */
  first: boolean
}

const normFolder = (folder: unknown): string => String(folder ?? '').trim().replace(/^\/+|\/+$/g, '')

export function multiparmCountKey(folder: string): string {
  return `${MULTIPARM_COUNT_PREFIX}${normFolder(folder)}`
}

export function multiparmInstanceKey(baseKey: string, index: number): string {
  return `${baseKey}${MULTIPARM_INSTANCE_SEP}${index}`
}

/** 当前份数：values 里存的份数；缺省或非法 ⇒ 1 份（Houdini multiparm 起始一份） */
export function multiparmCountOf(folder: string, values: Record<string, unknown> | undefined): number {
  const raw = Number((values || {})[multiparmCountKey(folder)])
  if (!Number.isFinite(raw) || raw < 1) return 1
  return Math.floor(raw)
}

/** 属于该 multiparm folder 的模板参数（声明顺序；已展开副本不算） */
export function multiparmTemplateParms(parms: readonly HoudiniParm[], folder: string): HoudiniParm[] {
  const f = normFolder(folder)
  if (!f) return []
  return parms.filter((p) => !p.multiparm && normFolder(p.folder) === f)
}

/** 模板参数原 key 清单（删份时按这些 key 搬移各份值） */
export function multiparmTemplateKeys(parms: readonly HoudiniParm[], folder: string): string[] {
  return multiparmTemplateParms(parms, folder).map((p) => p.key)
}

/** 模板参数 → 每份实例的参数（值优先取实例键，其次模板键，再回落声明的 value） */
export function expandMultiparmParms(
  parms: readonly HoudiniParm[],
  values: Record<string, unknown> = {},
): HoudiniParm[] {
  // 外层优先：同一模板块只归最外层 multiparm folder（嵌套 multiparm 暂不展开，原样保留）
  const folders: string[] = []
  for (const p of parms) {
    const f = normFolder(p.folder)
    if (p.folderType === 'multiparm' && f && !folders.includes(f)) folders.push(f)
  }
  folders.sort((a, b) => a.split('/').length - b.split('/').length)
  const owners = new Map<string, HoudiniParm[]>()
  const claimed = new Set<HoudiniParm>()
  for (const f of folders) {
    if (folders.some((other) => other !== f && f.startsWith(`${other}/`))) continue
    const templates = multiparmTemplateParms(parms, f).filter((p) => !claimed.has(p))
    if (!templates.length) continue
    for (const t of templates) claimed.add(t)
    owners.set(f, templates)
  }
  if (!owners.size) return [...parms]

  const out: HoudiniParm[] = []
  const emitted = new Set<string>()
  for (const p of parms) {
    const owner = [...owners.entries()].find(([, list]) => list.includes(p))
    if (!owner) { out.push(p); continue }
    const [folder, templates] = owner
    if (emitted.has(folder)) continue
    emitted.add(folder)
    const count = multiparmCountOf(folder, values)
    for (let index = 1; index <= count; index++) {
      for (const t of templates) {
        const instKey = multiparmInstanceKey(t.key, index)
        const instVal = values[instKey] !== undefined
          ? values[instKey]
          : (values[t.key] !== undefined ? values[t.key] : t.value)
        out.push({
          ...t,
          key: instKey,
          label: count > 1 ? `${t.label} #${index}` : t.label,
          value: instVal,
          ...(t.props ? { props: { ...t.props } } : {}),
          multiparm: { folder, index, count, baseKey: t.key, first: t === templates[0] },
        })
      }
    }
  }
  return out
}

/** 加一份实例：份数 +1，返回 [展开后的实参列表, 新 values]；新实例初始值回落模板值/键 */
export function addMultiparmInstance(
  parms: readonly HoudiniParm[],
  folder: string,
  values: Record<string, unknown> = {},
): [HoudiniParm[], Record<string, unknown>] {
  const f = normFolder(folder)
  const templates = multiparmTemplateParms(parms, f)
  if (!f || !templates.length) return [expandMultiparmParms(parms, values), { ...values }]
  const nextCount = multiparmCountOf(f, values) + 1
  const nextValues: Record<string, unknown> = { ...values, [multiparmCountKey(f)]: nextCount }
  return [expandMultiparmParms(parms, nextValues), nextValues]
}

/** 删一份实例（index 缺省 = 最后一份）：只删当前份，后续各份值前移；仅剩 1 份时拒绝删除 */
export function removeMultiparmInstance(
  parms: readonly HoudiniParm[],
  folder: string,
  values: Record<string, unknown> = {},
  index?: number,
): [HoudiniParm[], Record<string, unknown>] {
  const f = normFolder(folder)
  const templates = multiparmTemplateParms(parms, f)
  const count = multiparmCountOf(f, values)
  if (!f || !templates.length || count <= 1) {
    return [expandMultiparmParms(parms, values), { ...values }]
  }
  const target = index === undefined ? count : Math.min(Math.max(1, Math.floor(index)), count)
  const nextValues: Record<string, unknown> = { ...values }
  for (const t of templates) {
    for (let j = target; j < count; j++) {
      const from = multiparmInstanceKey(t.key, j + 1)
      const to = multiparmInstanceKey(t.key, j)
      if (from in nextValues) nextValues[to] = nextValues[from]
      else delete nextValues[to]
    }
    delete nextValues[multiparmInstanceKey(t.key, count)]
  }
  nextValues[multiparmCountKey(f)] = count - 1
  return [expandMultiparmParms(parms, nextValues), nextValues]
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
  /** folder-head 专有（multiparm）：份数与增删可用性 */
  multiparm?: { folder: string; count: number; canAdd: boolean; canRemove: boolean }
  /** folder-head 专有（票 10B）：折叠态摘要 = 子树首个可见参数的「label: value」（header parm 语义）；
   *  只在折叠时产出；multiparm 组不叠加（份数已有徽章）；空值参数只出 label 不留悬空冒号 */
  summary?: string
  /** parm-row 专有：一行 1..N 格（joinnext 合并） */
  cells?: HoudiniLayoutCell[]
  /** parm-row 专有（票 10A）：长控件独占整行（标签在上、控件全宽）；joinnext 合并行恒不为真 */
  fullWidth?: boolean
  /** parm-row 专有（multiparm 实例首行）：删一份的按钮信息 */
  multiparmInstance?: { folder: string; index: number; count: number; first: boolean; canRemove: boolean }
}

export interface LayoutOpts {
  collapsed?: ReadonlySet<string>
  /** folderGroup → 当前选中的 tab folder key */
  activeTab?: Record<string, string>
  /** 搜索串：只筛行，保留 Folder / Tabs 结构 */
  filter?: string
  /** 参数当前值表：multiparm 份数与各份实例值从这里读（随节点保存一起还原） */
  values?: Record<string, unknown>
}

/** 搜索命中：label / key / 当前值，大小写不敏感子串；与 panelFieldHit 同一口径 */
export function houdiniParmHit(p: HoudiniParm, query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  return String(p.label ?? '').toLowerCase().includes(q)
    || String(p.key ?? '').toLowerCase().includes(q)
    || String(p.value ?? '').toLowerCase().includes(q)
}


/** 全宽行控件族（票 10A）：多行文本/表达式/文件/目录/结构列表；票 10E 补渐变（ramp）。
 *  这些控件挤在标签列旁只剩一条缝；与 Houdini 长参数同例：标签在上、控件占整行。 */
const FULL_WIDTH_CONTROLS: ReadonlySet<string> = new Set(['textarea', 'expression', 'file', 'directory', 'struct-list', 'ramp'])

/** 单格且非 joinnext 合并的长控件行 = 全宽行；临时控件/未登记型（无 control 词）不整行 */
export function isFullWidthRow(cells: readonly HoudiniLayoutCell[]): boolean {
  if (cells.length !== 1) return false
  const p = cells[0].parm
  if (p.joinnext) return false
  return FULL_WIDTH_CONTROLS.has(String(p.control || ''))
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
  let owner: string | null = null
  const flush = () => { if (pending.length) { rows.push(pending); pending = []; owner = null } }
  for (const n of nodes) {
    if (n.kind !== 'parm') { flush(); continue }
    if (!houdiniParmHit(n.parm, query)) continue
    // multiparm：跨实例不并排（每份实例的 joinnext 只在自己那一份内生效）
    const mp = n.parm.multiparm
    const mpOwner = mp ? `${mp.folder}\u0000${mp.index}` : null
    if (pending.length && mpOwner !== owner) flush()
    pending.push({ parm: n.parm, showLabel: !n.parm.nolabel })
    if (mpOwner) owner = mpOwner
    if (!n.parm.joinnext) flush()
  }
  flush()
  return rows
}

/** 票 10B：子树里首个「可见且命中搜索」的参数 → 组头摘要串「label: value」（空值只出 label） */
function firstParmSummary(nodes: readonly HoudiniTreeNode[], query: string): string | undefined {
  for (const n of nodes) {
    if (n.kind === 'parm') {
      if (!houdiniParmHit(n.parm, query)) continue
      const v = n.parm.value
      const label = String(n.parm.label ?? n.parm.key)
      if (v === undefined || v === null || v === '') return label
      return `${label}: ${String(v)}`
    }
    const inner = firstParmSummary(n.children, query)
    if (inner !== undefined) return inner
  }
  return undefined
}

/** 从一棵 folder 的子树里找 multiparm 实例信息（展开后的首个子参数带） */
function findMultiparmInfo(nodes: readonly HoudiniTreeNode[]): MultiparmParmInfo | undefined {
  for (const n of nodes) {
    if (n.kind === 'parm') { if (n.parm.multiparm) return n.parm.multiparm; continue }
    const inner = findMultiparmInfo(n.children)
    if (inner) return inner
  }
  return undefined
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
        const mp = cells.map((c) => c.parm.multiparm).find((m) => m && m.first)
        out.push({
          kind: 'parm-row', key: cells.map((c) => c.parm.key).join('+'), depth, cells,
          ...(isFullWidthRow(cells) ? { fullWidth: true } : {}),
          ...(mp ? { multiparmInstance: { folder: mp.folder, index: mp.index, count: mp.count, first: true, canRemove: mp.count > 1 } } : {}),
        })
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
          out.push({
            kind: 'parm-row', key: `${active.key}:${cells.map((c) => c.parm.key).join('+')}`, depth: depth + 1, cells,
            ...(isFullWidthRow(cells) ? { fullWidth: true } : {}),
          })
        }
      }
      i += group.length
      continue
    }
    // collapsible / simple / radiobuttons / importblock / multiparm
    const isCollapsed = collapsed.has(node.key)
    const mpInfo = node.type === 'multiparm' ? findMultiparmInfo(node.children) : undefined
    // 票 10B：摘要是折叠态的代偿读数——只在折叠时产出；multiparm 组不叠加（份数徽章已承担读数）
    const summary = isCollapsed && node.type !== 'multiparm' ? firstParmSummary(node.children, query) : undefined
    out.push({
      kind: 'folder-head', key: node.key, label: node.label, depth,
      folderType: node.type, ...(node.group ? { folderGroup: node.group } : {}),
      collapsed: isCollapsed,
      ...(summary !== undefined ? { summary } : {}),
      ...(mpInfo ? { multiparm: { folder: mpInfo.folder, count: mpInfo.count, canAdd: true, canRemove: mpInfo.count > 1 } } : {}),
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
  // multiparm：先按 values 里的份数与各份实例值把模板参数展开成真实例，再走同一棵树
  const expanded = expandMultiparmParms(parms, opts.values || {})
  appendChildren(out, buildHoudiniParameterFolders(expanded), 0, { ...opts, filter: query })
  // 搜索时：没有任何命中行的 Folder 头不摆（空壳页签只会让人以为搜到了什么），但保留树结构与层级
  return pruneEmptyFolders(expanded, out, query)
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
