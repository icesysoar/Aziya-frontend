/**
 * kb-shelf.ts — 文档库「架子」怎么摆的判据（一处纯函数，零依赖）
 * ============================================================================
 * 为什么单独一片：列表板块要按域分组、要排序、要支持 ↑/↓ 换行，而这些判据如果写在
 * `Board.vue` 的模板里就只有"这一屏"用得上；同一份摆法将来在阅读器 quick-open、
 * kb.search 结果面里也要出现一次（两份排序迟早一边按更新时间、一边按标题）。
 *
 * 两条诚实边界（本仓 §1.6 那一条）：
 *  · **没有域 ≠ 一个叫「未分类」的域**：那格单独有名（`UNGROUPED`）并排在最后，
 *    界面上说的是「没写域」这件事，而不是替文档宣布它属于哪儿。
 *  · **没有更新时间不当成「很旧」**：按时间排时缺失的排到末尾且**保持原有相对顺序**，
 *    因为「不知道」与「旧」是两句话；把它们插进中间会读成一个从没发生过的时间关系。
 */

export type ShelfGroup = 'none' | 'domain' | 'folder'
export type ShelfSort = 'title' | 'modified' | 'name' | 'created'

/** 域缺失时那一格的键名与显示名（键用于折叠态，显示名给人读） */
export const UNGROUPED_KEY = '(无域)'
export const UNGROUPED_LABEL = '没写域'
/**
 * 「按文件夹」分组时，库根直属那批的键。刻意**不叫"没写归类"**：
 * 它们不是没归类，是就在库根（Obsidian 的浏览器里根上的文件直接摆在顶层，没有这么一个节头）。
 * 所以这一格在树里 segmentsOf 交回空数组 = 不画目录行，文件就落在最上层。
 */
export const ROOT_KEY = '(库根)'
export const ROOT_LABEL = '库根'

export const SHELF_GROUP_OPTIONS: Array<{ key: ShelfGroup; label: string; hint: string }> = [
  { key: 'domain', label: '按域分组', hint: '同一 domain 的文档摆在一格里（frontmatter 里的那个属性，旧形状）' },
  { key: 'folder', label: '按文件夹', hint: '盘上的真目录（Obsidian 的分类机制就是这一档；空夹也列出来，不然没有能拖进去的目标）' },
  { key: 'none', label: '不分组', hint: '一条接一条列完（库很小或正在找某一篇时更省事）' },
]
export const SHELF_SORT_OPTIONS: Array<{ key: ShelfSort; label: string; hint: string }> = [
  { key: 'title', label: '标题', hint: '按标题的字顺（标题没写就按文件名）' },
  { key: 'modified', label: '更新时间', hint: '新的在前；盘上没写更新时间的排到最后并保持原有顺序（"不知道"不等于"旧"）' },
  { key: 'created', label: '创建时间', hint: '取盘上的出生时刻；读不到的排到最后并保持原有顺序（拿"不知道"冒充"很旧"是本仓数过的假话）' },
  { key: 'name', label: '文件名', hint: '按落盘的文件名（找 vault-xxx 这类导出档时用这档）' },
]

/**
 * 「排序方式」那一颗钮开出去的**六个完整选项**（参照物 addSortButton @16849：一档就是一个"维度 + 方向"，
 * 当前那一档打勾，组间画分隔线 —— 而不是"选一维 + 另一颗钮翻方向"那两下）。
 * 他那六档 = 文件名 / 修改时间 / 创建时间 各两个方向；我们这里**多一维「标题」**（中文库按标题排是
 * 这一档的真实用途，砍掉就是退功能），所以是 4×2 的形状、同一份表推导，不另抄一遍维度名。
 * 落点仍写回现有那两格参数（sort + sortDesc）⇒ 图上已存的排序设置一个都不作废。
 */
export const SHELF_SORT_MENU: Array<{ dim: ShelfSort; desc: boolean; label: string }> = (() => {
  // 每一档**明写**「方向字样 + 落到 sortDesc 的那一格」，不靠位置推导：
  // `sortDesc=false` 在判据里是"新的在前"（见 sortRows 那条 `(tb - ta)`），而参照物把创建时间
  // 那两档按「旧到新」排在前面 —— 两件事都真，用位置推就会推错一边。
  const BY_DIM: Record<ShelfSort, Array<[string, boolean]>> = {
    title: [['（A 到 Z）', false], ['（Z 到 A）', true]],
    name: [['（A 到 Z）', false], ['（Z 到 A）', true]],
    modified: [['（新到旧）', false], ['（旧到新）', true]],
    created: [['（旧到新）', true], ['（新到旧）', false]],
  }
  return SHELF_SORT_OPTIONS.flatMap((o) => (BY_DIM[o.key] || []).map(([suffix, desc]) => ({
    dim: o.key, desc, label: o.label + suffix,
  })))
})()

/** 板块喂进来的最小形状：只取摆位要用的四个键（多给的不看，少给的如实当缺失） */
export interface ShelfRowLike {
  name: string
  title?: string
  domain?: string
  /** 盘上的真相对目录（服务端扫盘得出；空 = 库根直属）。`folder` 分组那一档吃它 */
  folder?: string
  modified?: string
  /** 盘上的出生时刻（YYYY-MM-DD，服务端扫盘得出）。与 `modified` 同一类：缺失不等于很旧 */
  created?: string
}

export interface ShelfSection<T extends ShelfRowLike = ShelfRowLike> {
  key: string
  label: string
  rows: T[]
}

function displayTitle(r: ShelfRowLike): string {
  return String(r.title || r.name || '')
}

function timeKey(m: unknown): number | null {
  const s = String(m ?? '').trim()
  if (!s) return null
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

/** 组内排序：稳定，且不把「没时间」冒充「很旧」（缺失的一律沉底并保留原序）。
 *  泛型是为了**把行的其余字段原样带过去** —— 摆位判据不该把行压成自己认识的那几个键
 *  （板块还要在行上显示 category 之类，压掉就是这里说的"最小形状"变成了"唯一形状"）。
 *  `desc` 只翻"有值的那一批"：「没时间」那一档**永远沉底**，倒排也不许跑到最前 ——
 *  它不是一条"很旧的时间"，把它顶到第一行就是拿缺失冒充读数（与上面那句同一个口径）。 */
function sortRows<T extends ShelfRowLike>(rows: T[], sort: ShelfSort, desc = false): T[] {
  const out = [...rows]
  if (sort === 'modified' || sort === 'created') {
    // Array.prototype.sort 在本仓跑的 Node 里是稳定的，这里靠比较函数把"无时间"推到末尾，
    // 同档内保持原序 —— 不另开索引表，那份表就是第二份顺序真相。
    // 两档时间共用这一条：判据只有"取哪一格"不同，再写一遍就是第二个排序真相。
    const at = sort === 'created' ? (r: T) => r.created : (r: T) => r.modified
    return out.sort((a, b) => {
      const ta = timeKey(at(a))
      const tb = timeKey(at(b))
      if (ta === null && tb === null) return 0
      if (ta === null) return 1
      if (tb === null) return -1
      return (tb - ta) * (desc ? -1 : 1)
    })
  }
  const keyOf = sort === 'name' ? (r: ShelfRowLike) => String(r.name || '') : displayTitle
  return out.sort((a, b) => keyOf(a).localeCompare(keyOf(b), 'zh-Hans-CN') * (desc ? -1 : 1))
}

/**
 * 把一份清单摆成「一节一节」。`group='none'` 时返回**一节**（key = ''），
 * 板块据此决定要不要画那一行的节头（画一个写着「全部」的节头是噪音）。
 * `desc` 同时翻节内行序与节的先后（只翻一半的话，屏上读起来是"倒了一半"，说不清哪一维在动）。
 */
export function shelfSections<T extends ShelfRowLike>(
  rows: T[], opts: { group: ShelfGroup; sort: ShelfSort; desc?: boolean },
): ShelfSection<T>[] {
  const list = Array.isArray(rows) ? rows.filter((r) => r && r.name) : []
  const flip = opts.desc ? -1 : 1
  if (opts.group === 'none') return [{ key: '', label: '', rows: sortRows(list, opts.sort, opts.desc) }]
  const byKey = new Map<string, T[]>()
  for (const r of list) {
    // 分组的**来源**按这一档换：`folder` = 盘上真目录（`path` 的目录段），`domain` = frontmatter 那一格。
    // 两档共用同一套摆位判据（缺失怎么叫、怎么排、折叠怎么说数），只差在键从哪读 ——
    // 分成两个函数早晚一边按域排、一边按盘上排，那正是 §0 硬规则 2 数过的两份判据。
    const isFolder = opts.group === 'folder'
    const raw = String((isFolder ? r.folder : r.domain) || '').trim().replace(/^\/+|\/+$/g, '')
    const key = raw || (isFolder ? ROOT_KEY : UNGROUPED_KEY)
    const bucket = byKey.get(key)
    if (bucket) bucket.push(r)
    else byKey.set(key, [r])
  }
  const keys = [...byKey.keys()].sort((a, b) => {
    // 库根排最前（它不是一种归类，是"没有目录"）；「没写域」排最后（它是"没有这一格"，
    // 与真域按字序抢位置会把"这一库最多的一类是空"演出来）。两条同型，但方向相反，别合起来写。
    if (a === ROOT_KEY) return -1
    if (b === ROOT_KEY) return 1
    if (a === UNGROUPED_KEY) return 1
    if (b === UNGROUPED_KEY) return -1
    return a.localeCompare(b, 'zh-Hans-CN') * flip
  })
  return keys.map((key) => ({
    key,
    label: key === UNGROUPED_KEY ? UNGROUPED_LABEL : key,
    rows: sortRows(byKey.get(key) || [], opts.sort, opts.desc),
  }))
}

/** ↑/↓ 换行用的"下一个该选谁"：按**屏上顺序**（sections 已排好），到边界就停住不动。
 *  找不到当前项（例如刚切了库）时返回第一条 —— 与「什么都不动」相比，光标落点可预期更好解释。 */
export function nextRowName(sections: Array<{ rows: Array<{ name: string }> }>, current: string, delta: 1 | -1): string {
  const flat = sections.flatMap((s) => s.rows.map((r) => String(r.name)))
  if (!flat.length) return ''
  const i = flat.indexOf(String(current))
  if (i === -1) return delta > 0 ? flat[0] : flat[flat.length - 1]
  const next = i + delta
  if (next < 0 || next >= flat.length) return flat[i]
  return flat[next]
}

/* ─── 顶部那一格「路径筛选」（现读 obsidian app.js，同一份式子在两处：设置的
       Excluded files 与文件列表自己那颗搜索框）：
       `o.startsWith("/") && o.endsWith("/") ? new RegExp(o.slice(1,-1), "i") : new RegExp("^" + zd(o), "i")`
       ⇒ 斜杠包起来 = 整条正则；否则按**前缀**匹配；两边都大小写不敏感（`zd` 就是 escapeRegExp）。
   他文件列表命中之后做的事是 `filterSearchResults`：show 这一行，并沿 `parent` 链把每一层父夹 show。
   这一条在我们这里**不用另写**：树是从筛剩的行现长的（`shelfTree` 吃 `shelfSections` 的输出），
   留下的行自然把父夹带回来 —— 再写一份"保留父链"就是同一件事两处定义，早晚一边带一边不带。 */

/** 一行的路径：域里的 `/` 就是层级，接上文件名（对应他 vault 内相对路径 `filepath`） */
export function shelfPathOf(row: ShelfRowLike): string {
  const domain = String(row.domain || '').trim().replace(/^\/+|\/+$/g, '')
  const name = String(row.name || '')
  return domain ? `${domain}/${name}` : name
}

/** 把那一格的话编译成判式。**空 = 没有筛选**（返回 null，不是"全都不要"）；
 *  写坏的 `/正则/` 也返回 null —— 把整库筛空等于拿一个错别字冒充"这一库没东西"。 */
export function compileShelfPathFilter(raw: unknown): RegExp | null {
  const t = String(raw ?? '').trim()
  if (!t) return null
  if (t.length > 1 && t.startsWith('/') && t.endsWith('/')) {
    try { return new RegExp(t.slice(1, -1), 'i') } catch { return null }
  }
  return new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
}

/** 筛一份清单。连**被筛掉几条**一起返回：屏上凭空少几行的读感与"被筛掉了"完全同形，
 *  那个数必须说得出（§1.6），也让锁能钉"筛掉 N"而不是只钉"少了"。 */
export function filterShelfRows<T extends ShelfRowLike>(rows: T[], raw: unknown): { rows: T[]; filteredOut: number } {
  const re = compileShelfPathFilter(raw)
  if (!re) return { rows, filteredOut: 0 }
  const kept = rows.filter((r) => re.test(shelfPathOf(r)))
  return { rows: kept, filteredOut: rows.length - kept.length }
}

// ─── 树（Obsidian 文件浏览器那一格）：把「一节一节」再套成「目录里能装目录」 ────────
// 为什么套在 shelfSections 之上而不是重写一份：分组与排序的判据已经在那一个函数里（域缺失叫
// 「没写域」、没时间不等于很旧、字序方言不押注），这里只补「域里的 `/` 是层级」这一件事。
// 两份摆位判据早晚一边按域排、一边按名字排，那正是本仓反复数的「同一事实两处定义」。

export interface ShelfNode<T extends ShelfRowLike = ShelfRowLike> {
  /** folder = 一个目录行（可折叠）；file = 一篇文档 */
  kind: 'folder' | 'file'
  /** 折叠态的键：目录 = 从根到这一层的完整路径；文件 = 行名 */
  key: string
  label: string
  /** 0 = 顶层。渲染按它给缩进（一层 var(--an-space-3)，与 Obsidian 的 indent 同量级） */
  depth: number
  /** 目录行：这一棵子树里有几篇（含子目录里的）—— 只数直接子级会让人以为父目录是空的 */
  count?: number
  /** 文件行带着自己那一行 */
  row?: T
}

/** 域里没写 ⇒ 那一格仍是一个**目录行**（写着「没写域」），不替文档编一个归类；
 *  域字符串里的 `/` 才是层级。 */
function segmentsOf(sectionKey: string): string[] {
  if (!sectionKey) return []
  // 库根不是"一种目录"，是**没有目录**：交回空数组 ⇒ 那批文件落在最上层（Obsidian 就这样）
  if (sectionKey === ROOT_KEY) return []
  if (sectionKey === UNGROUPED_KEY) return [UNGROUPED_LABEL]
  return sectionKey.split('/').map((s) => s.trim()).filter(Boolean)
}

/**
 * 把一节一节摆成树，并**扁平化成渲染顺序**（目录在前、文件在后，各自按已排好的序）。
 * 返回的每条都是屏上的一行；被折叠掉的子树**不出现在结果里**，但 `hidden` 会数出它们，
 * 因为「屏上凭空少了几十篇」与「那几十篇被筛掉了」读起来完全同形（§1.6 要说清的那类事）。
 */
export function shelfTree<T extends ShelfRowLike>(
  sections: Array<ShelfSection<T>>,
  collapsed: Record<string, boolean>,
  desc = false,
  /**
   * 「按文件夹」那一档要额外摆进来的**空目录**（盘上真有、一篇都没有）。
   * 不传或传空 ⇒ 与旧行为逐字相同（只从行现长，空的不列 —— 那时候目录就是 domain 前缀，
   * 不可能存在"有目录而没行"）。为什么要列：空夹不列 = 用户建完一个夹找不到它，
   * 更没有能拖进去的目标，那颗「新建文件夹」就成了假控件。
   */
  extraFolders: string[] = [],
): { nodes: ShelfNode<T>[]; hidden: number } {
  interface Folder { key: string; label: string; depth: number; kids: Map<string, Folder>; own: T[]; total: number; seeded: boolean }
  const root: Folder = { key: '', label: '', depth: -1, kids: new Map(), own: [], total: 0, seeded: true }
  // key 与 label 分开：顶层那一格的键取**第一段本身**（`brain-docs` 与 `brain-docs/ops` 的
  // 第一段是同一个目录，键必须相同，否则同一个目录会被画成两行），只有「没写域」那节保留
  // 它的节键（排序要靠它认出来 —— 认中文显示名就是改文案会动排序）。
  const touch = (label: string, key: string, depth: number, parent: Folder): Folder => {
    const full = depth === 0 ? key : `${parent.key}/${label}`
    let f = parent.kids.get(full)
    if (!f) { f = { key: full, label, depth, kids: new Map(), own: [], total: 0, seeded: false }; parent.kids.set(full, f) }
    return f
  }
  for (const s of sections) {
    const segs = segmentsOf(s.key)
    let folder = root
    for (let i = 0; i < segs.length; i++) {
      const own = i === 0 && s.key === UNGROUPED_KEY ? UNGROUPED_KEY : segs[i]
      folder = touch(segs[i], own, i, folder)
    }
    folder.own.push(...s.rows)
  }
  // 盘上真实存在、但一篇都没有的夹：也要有行（见 extraFolders 那段注释）
  for (const raw of extraFolders) {
    const segs = String(raw || '').split('/').map((s) => s.trim()).filter(Boolean)
    let folder = root
    for (let i = 0; i < segs.length; i++) {
      folder = touch(segs[i], segs[i], i, folder)
      folder.seeded = true
    }
  }
  // 子树计数自下而上：先算完再排，否则「目录按篇数排」这种将来需求会拿到半截的数
  const tally = (f: Folder): number => {
    let n = f.own.length
    for (const kid of f.kids.values()) n += tally(kid)
    f.total = n
    return n
  }
  tally(root)

  const nodes: ShelfNode<T>[] = []
  let hidden = 0
  const walk = (f: Folder) => {
    // 顶层（root）不画目录行；空目录不列（一个点不开的壳与「这里没东西」是两句话，后者由父级说）
    if (f.depth >= 0) {
      if (f.total === 0 && !f.seeded) return
      nodes.push({ kind: 'folder', key: f.key, label: f.label, depth: f.depth, count: f.total })
      if (collapsed[f.key]) { hidden += f.total; return }
    }
    // 「没写域」永远排最后（与 shelfSections 同一条口径）：它不是一种域，不该和真域按字序抢位置
    const kids = [...f.kids.values()].sort((a, b) => {
      if (a.key === UNGROUPED_KEY) return 1
      if (b.key === UNGROUPED_KEY) return -1
      return a.label.localeCompare(b.label, 'zh-Hans-CN') * (desc ? -1 : 1)
    })
    for (const kid of kids) walk(kid)
    for (const r of f.own) {
      nodes.push({ kind: 'file', key: String(r.name), label: String(r.title || r.name || ''), depth: f.depth + 1, row: r })
    }
  }
  walk(root)
  // 不分组时 sections 只有一节且 key 为空 ⇒ 上面 walk 出来就是一排文件、零目录行（与旧行为一致）
  return { nodes, hidden }
}

/** 标签那一页的两档（Obsidian 的 Tags 那片叶：工具条上就是"按什么排 + 方向"）。
 *  摆法判据与文件那一页同住**这一份** —— 板块里自己 localeCompare 是第二份摆法（锁 kb-shelf ④ 点名拒）。 */
export type TagSort = 'name' | 'count'
export const TAG_SORT_OPTIONS: Array<{ key: TagSort; label: string; hint: string }> = [
  { key: 'name', label: '标签名', hint: '按标签名字典序；同名的篇数多的在前' },
  { key: 'count', label: '篇数', hint: '按挂着几篇排；同篇数的按名字' },
]

/** 标签那一页的过滤 + 排序，交回**新数组**：store 那份 tagIndex 的顺序一个字都不改 ——
 *  它同时被筛选条与阅读器读，在这里排一下就把别处的顺序洗了。
 *  「正序」那一档两栏各取自然读法：名字 = A→Z，篇数 = **多的在前**（点开这一页要找的就是挂得最多的标签，
 *  少→多那一头没人主动看）；方向那颗翻的是整条顺序。 */
export function sortTagRows<T extends { tag: string; count: number }>(
  rows: readonly T[], opts: { by: TagSort; desc: boolean; q?: string },
): T[] {
  const q = (opts.q || '').trim().toLowerCase()
  const kept = q ? rows.filter((r) => String(r.tag).toLowerCase().includes(q)) : [...rows]
  const cmp = opts.by === 'count'
    ? (a: T, b: T) => (b.count - a.count) || String(a.tag).localeCompare(String(b.tag), 'zh-Hans-CN')
    : (a: T, b: T) => String(a.tag).localeCompare(String(b.tag), 'zh-Hans-CN') || (b.count - a.count)
  return kept.sort((a, b) => cmp(a, b) * (opts.desc ? -1 : 1))
}

/* ─── 拖拽移动（Obsidian 的 explorer：拖到某个目录那一行 = **移进去**，没有"插到前/后"那一档）──
 * 判据全部住这里（宪法 §0 硬规则 2），板块只负责把事件接过来。三条是照着他那份实现抄的：
 *   · 拖到**自己身上**、或拖进**自己的子孙** ⇒ 不收（他那侧是 `yA()`：`!==(folder.path + '/')` 那条）；
 *   · 已经在目标里 ⇒ 不收，连悬浮高亮都不给（他 `if (l.parent === folder) return` 就在那件事上）；
 *   · 「没写域」那一格可以当**落点**（= 移到库根，把前缀剥掉），但它本身**不可被拖**（他的根目录同样不给拖）。
 * 移动改的是每篇的 `domain` 那一行 —— 文件不动、链接不动（链接按文件名/标题/别名解析，domain 不是它的成分），
 * 所以走的是既有那一条逐格写口 `store.writeDocProperty(name,'domain',新值)`，**不为拖拽开第二个端点**。 */
export const KB_NODE_DRAG_MIME = 'application/x-aziya-kb-node'

export type DragNode = { kind: 'folder'; domain: string } | { kind: 'file'; name: string; domain: string; folder?: string }

/** 把「这一库里的一条」编进拖拽载荷。与画布那侧同一个做法：一类东西一个 MIME，读的人各问一次，不猜 */
export function encodeDragNode(n: DragNode): string { return JSON.stringify(n) }

/** 认不出就交回 null：别人从画布/文件管理器拖进来的东西不该被这块板当成一次移动 */
export function decodeDragNode(raw: string): DragNode | null {
  if (!raw) return null
  let o: unknown
  try { o = JSON.parse(raw) } catch { return null /* 不是我们的载荷 ⇒ 不是移动，静默不算失败也没写任何东西 */ }
  if (!o || typeof o !== 'object') return null
  const r = o as Record<string, unknown>
  if (r.kind === 'file' && typeof r.name === 'string' && r.name) {
    // `folder` 只在**非空**时带上（库根那一篇不写这一格）：这一份载荷的判据要能 round-trip，
    // 无条件补一个空串会让「编进去」与「解出来」两份对象不再等值（`kb-doc-drop` ① 钉的就是这个）。
    // 为什么要带目录：白板那边把拖进来的一行落成一张卡，而全仓身份是「名字 + 目录」
    // —— 只带名字的载荷逼着那边把路径猜出来，同名两篇就落到另一篇上去。
    const f = typeof r.folder === 'string' ? r.folder.trim() : ''
    return { kind: 'file', name: r.name, domain: normDomain(String(r.domain ?? '')), ...(f ? { folder: f } : {}) }
  }
  if (r.kind === 'folder' && typeof r.domain === 'string' && normDomain(r.domain)) {
    return { kind: 'folder', domain: normDomain(r.domain) }
  }
  return null
}

/**
 * 一次拖走的可以是**整个所选**（参照物 `FileExplorer.dragFiles`：先把所选整批收进 payload，
 * 再 `updateSource(els, "is-being-dragged")` 把每一颗源行都点亮，浮影那句 title 是「N files and M folders」）。
 * 载荷仍走同一枚 MIME，而**单颗保持旧形状** —— 白板与阅读板那头各按自己的判据问一次，
 * 不为一笔改动制造第二种读法（宪法 §0 硬规则 2）。
 */
export function encodeDragPayload(nodes: DragNode[]): string {
  return nodes.length === 1 ? encodeDragNode(nodes[0]) : JSON.stringify({ kind: 'batch', items: nodes })
}

/** 读载荷：单颗与一批都交回一张表；认不出的（别人从文件管理器拖进来的那一路）交回空表，不猜 */
export function decodeDragPayload(raw: string): DragNode[] {
  if (!raw) return []
  let o: unknown
  try { o = JSON.parse(raw) } catch { return [] }
  const r = o as Record<string, unknown>
  if (r && r.kind === 'batch' && Array.isArray(r.items)) {
    return r.items
      .map((x) => decodeDragNode(JSON.stringify(x)))
      .filter((x): x is DragNode => !!x)
  }
  const one = decodeDragNode(raw)
  return one ? [one] : []
}

/** 浮影那一句：只有一颗时不必说（浏览器自己画那一行就够认） */
export function dragBatchLabel(nodes: DragNode[]): string {
  const f = nodes.filter((n) => n.kind === 'file').length
  const d = nodes.length - f
  if (f && d) return `${f} 个文件和 ${d} 个文件夹`
  if (f) return `${f} 个文件`
  return `${d} 个文件夹`
}

/** 目录串归一：`a / b /` 与 `a/b` 是同一个目录（与 segmentsOf 同一条读法，两处各写一遍迟早漂） */
function normDomain(s: string): string {
  return String(s ?? '').split('/').map((x) => x.trim()).filter(Boolean).join('/')
}

/** 这一条 domain 属不属于那一棵子树（含目录自己那一格） */
export function inSubtree(domain: string, folderDomain: string): boolean {
  const d = normDomain(domain)
  const f = normDomain(folderDomain)
  return !!f && (d === f || d.startsWith(`${f}/`))
}

/**
 * 改一个目录的名字 = **整棵子树的 `domain` 前缀重写**（Obsidian 里重命名文件夹就是改每条路径）。
 * 判据与拖动那几条同源（`inSubtree` / `normDomain`），只是方向反过来：拖动改一篇，改名改一棵。
 *
 * 四条拒，每条都说得出为什么（不静默、也不"顺手帮他合并"）：
 *  · 空名 —— 目录名不能空着；要并到上一层，请把里面的篇逐篇拖走（合并 = 把两棵子树并成一棵，那是删东西）；
 *  · 名字里带 `/` —— `/` 是层级分隔符，改名只能改这一层自己；要挪位置请整棵拖；
 *  · 与原名一样 —— 什么都没改就别发写请求（与 `moveColumn` 回到原位不写同一口径）；
 *  · 同级已经有同名目录 —— 不合并，理由同第一条。
 * 「没写域」那一格不是真目录（它是"这些篇没归类"那句话的容器），改它等于给所有没归类的篇编一个域。
 */
export function renamePrefix<T extends ShelfRowLike>(
  from: string, rawTo: string, rows: readonly T[],
): { ok: true; to: string; moves: Array<{ name: string; from: string; to: string }> } | { ok: false; why: string } {
  const f = normDomain(from)
  if (!f) return { ok: false, why: '没点名是哪一个目录 ⇒ 不知道要改哪一棵，什么都没动' }
  if (f === UNGROUPED_KEY) return { ok: false, why: `「${UNGROUPED_LABEL}」不是一条真目录（它是"这些篇没写域"的容器）—— 要归类请把里面的篇逐篇拖进真目录，或直接在文档里写 domain` }
  const to = String(rawTo || '').trim()
  if (!to) return { ok: false, why: '新名字是空的 —— 要把它并到上一层，请把里面的篇逐篇拖走（改名不合并两棵子树）' }
  if (to.includes('/')) return { ok: false, why: `「${to}」里有 / —— 那是层级分隔符，改名只能改这一层自己的名字；要挪位置请把整棵拖过去` }
  const segs = f.split('/')
  const last = segs[segs.length - 1]
  if (to === last) return { ok: false, why: `这一层本来就叫「${to}」—— 什么都没改，不发写请求` }
  const target = normDomain([...segs.slice(0, -1), to].join('/'))
  const mine = rows.filter((r) => inSubtree(String(r.domain || ''), f))
  if (!mine.length) return { ok: false, why: `「${last}」里现在一篇都没有 —— 空目录不落地（这一库里目录是文档的 domain 前缀，没有独立的文件夹实体）` }
  const clash = rows.some((r) => inSubtree(String(r.domain || ''), target))
  if (clash) return { ok: false, why: `同级已经有一个叫「${to}」的目录 —— 改名不合并两棵子树（那是把别人的东西并过来），要合请逐篇搬` }
  const moves = mine.map((r) => {
    const d = normDomain(String(r.domain || ''))
    return { name: String(r.name), from: d, to: normDomain(target + d.slice(f.length)) }
  })
  return { ok: true, to: target, moves }
}

/** 改完名，折叠态里那些键也跟着搬 —— 键是**路径**（`brain-docs/ops`），上层改了名旧键就认不出了。
 *  不搬的表现是「我把目录改了名，里面收起过的几棵又全开了」：一次改名把人的版面洗了一遍，
 *  与「改名只改这一层那一格的名字」这句话对不上。旧键一个不留（留着就是第二份折叠真相）。 */
export function renameCollapsed(
  collapsed: Record<string, boolean>, from: string, to: string,
): Record<string, boolean> {
  const f = normDomain(from)
  const t = normDomain(to)
  if (!f || !t || f === t) return collapsed
  const out: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(collapsed)) {
    out[inSubtree(k, f) ? normDomain(t + k.slice(f.length)) : k] = v
  }
  return out
}

/** 目标那一格（'' = 「没写域」= 移到库根）收不收这一条。不收 ⇒ 连高亮都不给，别摆个假落点 */
export function canDropInto(src: DragNode, targetDomain: string): boolean {
  const t = normDomain(targetDomain)
  if (src.kind === 'file') return normDomain(src.domain) !== t
  const s = normDomain(src.domain)
  if (!s) return false
  if (s === t) return false
  if (t.startsWith(`${s}/`)) return false
  return true
}

/** 移完之后，"子树里某一条原来的 domain" 变成什么。不在这一棵子里的**原样交回**（不猜、不顺手改） */
export function movedDomain(src: DragNode, targetDomain: string, current: string): string {
  const t = normDomain(targetDomain)
  if (src.kind === 'file') return t
  const s = normDomain(src.domain)
  const c = normDomain(current)
  if (!inSubtree(c, s)) return String(current ?? '')
  return t ? t + c.slice(s.length) : c.slice(s.length + 1)
}

/** 这一条移动要不要落盘（新值与旧值一样 ⇒ 不写，也不报"已改"） */
export function domainChangedFrom(current: string, next: string): boolean {
  return normDomain(current) !== normDomain(next)
}
