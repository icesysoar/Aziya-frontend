/**
 * lib/task-ledger.ts —任务账（任务账）的**唯一**解析与判据（任务账 Phase 8）
 * ============================================================================
 * 为什么从测试里抽出来：同一份判据此前只活在 `agents-ledger.test.ts` 内部，于是它只能被测试跑。
 * 而 §5 的口径是「AGENTS.md 要能在工作流里被读、被规划」—— 图上节点要回答
 * 「还有哪些待办、谁阻塞了谁、按域分组长什么样」，就必须有一份**非测试**的实现可引。
 * 复制一份判据到节点里就是造第二真相源（§0 硬规则 2 / §2.10 规则 1），本文件就是那一处。
 *
 * 三条边界，读代码前先看：
 *  1. **纯函数、零 I/O、浏览器安全**：文档内容由调用方喂进来（测试读盘、节点走 HTTP 或 `skill`/`read`）。
 *     本文件绝不 import node:fs —— 那样能力包在前端装载就会炸。
 *  2. **只读**：这里没有「写回 AGENTS.md」的任何口。图上的节点只产出文本，
 *     改账必须是人或 agent 显式下笔（那起并行踩踏就是脚本改共享文件的形状）。
 *  3. **派生维度是启发式**：`域` 由「依据」列的章节号推，推不出就落 `未标域`，
 *     并如实带着 basis 原文给调用方看 —— 不许为了表格好看把不确定的行塞进某个域。
 */

export interface LedgerRow {
  /** 形如 / b（带字母后缀 = 一张卡的子项，§2 认可的同形） */
  id: string
  task: string
  /** 「依据」列原文（CLAUDE.md §x.y、其它 T-xx、契约链接…） */
  basis: string
  status: string
  /** 1 起的行号，报问题时指得出位置 */
  line: number
  /** 主序号（b → 15） */
  num: number
  /** 是否带字母后缀（子卡不参与单调判定） */
  sub: boolean
}

export interface LedgerIssues {
  /** 表格起点/终点行号；找不到说明文档结构坏了 */
  tableStart: number
  tableEnd: number
  dup: string[]
  incomplete: string[]
  oddStatus: string[]
  regressions: string[]
  /** 掉出表格的行（单元格内换行会把一张卡劈成两行） */
  broken: string[]
  /** 列数不是四列的行（§2 规定四列）。旧解析器「取最后一格当状态」正好把这一类藏住：
   *  掉了「依据」列，状态读出来还是对的 ⇒ 假账一路绿 —— Phase 8 收紧成显式判据。
   *  允许带内嵌竖线的行多出几刀（代码写法里的 `|`），所以这条只报**少于四格**的。 */
  wrongColumns: string[]
  /** 引用了不存在的卡 */
  dangling: string[]
}

/** 状态口径（§2 的表格定义）。要加一档就同时改本锁与 §2，写清为什么。 */
export const STATUS_PREFIX = /^(待办|进行中|完成|已吸收|部分完成|取消|待用户定)/

/** 依据列的章节号 → 域。这是**读数用的分组**，不是判据：推不出就明说推不出。 */
const DOMAIN_BY_SECTION: Array<[RegExp, string]> = [
  [/§2\.1\b|§2\.1[^0-9]|节点/, '节点与能力包'],
  [/§2\.2\b|工作流/, '工作流图'],
  [/§2\.3\b|§2\.9\b|§4\b|落盘|数据/, '数据落点'],
  [/§2\.5\b|§2\.8\b|视觉|样式|字体/, '视觉与排版'],
  [/§2\.7\b|§2\.10\b|工具|MCP|skill/, '工具与机器面'],
  [/§2\.11\b|§2\.12\b|§2\.13\b|安全|卫生|债/, '规矩与卫生债'],
  [/§1\.6\b|§0\b|说实话|同源/, '说实话与一处一义'],
  [/§5\b|门禁|闸门/, '门禁可信度'],
]

/** 「见 T-xx」「**T-xx**」与括号紧贴的 T-xx 三种引用写法（沿用原锁的判据，一字未松） */
const REF_RE = /\*\*(T-\d+[a-z]?)\*\*|见 AGENTS\.md (T-\d+[a-z]?)|(T-\d+[a-z]?)(?=（|\()/g

const num = (id: string): number => Number(String(id).replace(/^T-/, '').replace(/[a-z]$/, ''))

/** 一行任务账账本行的**形状判据**（：原来这个正则在 `parseLedger` 与 `ledgerIssues` 两处各写一份，
 *  而它现在有了第三个消费者 —— `lib/ledger-merge.ts` 的自动并表。判据三份就是「其中一份漂了没人知道」
 *  的下一步，所以收成一处导出。行首必须是 `| T-<数字>[可选小写字母] |`，ID 格允许包成
 *  Obsidian 双链 `[[T-xx]]`（2026-10-05 用户裁定：清单 ID 直接链到详情任务书，形成双向链接）。 */
export const LEDGER_ROW_RE = /^\|\s*(?:\[\[)?T-[0-9]+[a-z]?(?:\]\])?\s*\|/

/**
 * 数一行里**未被反斜杠转义的**竖线（2026-10-25 加）。
 *
 * 为什么需要第二个判据：`parseLedger` 用 `split(' | ')` 切格 —— 那是**宽松口径**，
 * 单元格正文里一个裸 `|`（前面不带空格，如 `…--text-warning）| 字号=12px`）不会命中
 * `' | '`，所以解析器读得对、下游一切正常。**但任何符合标准的 markdown 表格渲染器
 * 会把它切成多一格**，于是"人可读的导出视图"在 Obsidian/GitHub 里错位。
 *
 * 实测（2026-10-25）：活账 179 行里 1 行、仓库兜底快照 340 行里 10 行。
 * 那一行的 `wrongColumns` 判据当时只查 `n < 4`（少列），而且用的是同一套 `' | '` 口径
 * ⇒ **它永远看不见渲染器看见的东西**，那 10 行就这么静默活了很久。
 * 四列的合法行恰好有 5 根竖线（首、三根分隔、尾）。
 */
function countUnescapedPipes(line: string): number {
  const s = String(line || '')
  let n = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      i++ // 跳过被转义的那个字符（`\|` 是合法的表格转义，不算分隔符）
      continue
    }
    if (s[i] === '|') n++
  }
  return n
}

/** 拆任务账表格数据行。输入是整份 AGENTS.md 文本（调用方负责读盘/取数）。 */
export function parseLedger(doc: string): LedgerRow[] {
  const lines = String(doc || '').split(/\r?\n/)
  const out: LedgerRow[] = []
  lines.forEach((l, i) => {
    if (!LEDGER_ROW_RE.test(l)) return
    // 先把两端的外框竖线摘掉再切 —— 原来直接 split(' | ') 会让最后一格带着收尾的 '|'，
    // 于是「空状态」被读成 '|'（非空），假账正好从这条缝里溜过去（Phase 8 写这条时就撞过一次）
    const cells = l.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ').map((c) => (c || '').trim())
    // 旧格式 `| T-xx |` 同样认 —— 解析口径只有这一处（§0 硬规则 2）。
    const id = (cells[0] || '').replace(/^\[\[/, '').replace(/\]\]$/, '')
    out.push({
      id,
      task: cells[1] || '',
      basis: cells[2] || '',
      // 单元格内本身含竖线的行（账里有代码写法）会比四列多切几刀：状态取**最后**一格仍然对，
      // 依据取第三格可能对不上 —— 那是读数误差不是判据错，四列齐不齐由 ledgerIssues 的列数判据管
      status: cells.length > 4 ? cells.slice(3).join(' | ') : (cells[3] || ''),
      line: i + 1,
      num: num(id),
      sub: /[a-z]$/.test(id),
    })
  })
  return out
}

/**
 * 表格起点锚：**表头行**，不是「第一张卡的行号」。
 * ---------------------------------------------------------------------------
 * 原实现写死找 `` 那行（`/^\|\s*(?:\[\[)??1(?:\]\])?\s*\|/`），那是个**数据值**不是结构标记：
 *   · 一旦被删（真实账本 2026-10-05 起首卡就是 ），`tableStart = -1`
 *   · 靠表格区段定范围的一切判据跟着整族空转 —— `broken`（单元格内换行劈裂两行）**从来没在真实账上跑过**，
 *     而 `agents-ledger` 那条「表格找得到」也是靠这个读数红的
 *   · 换句话说：这不是「一条测试过期」，是**判据静默失效**（§0硬规则那条的真实形态 —— 锁是绿的，因为锁读的是错的数）
 *
 * 表头行 `| ID | 任务 | 依据 | 状态 |` 才是结构标记：删卡不会动它，加卡不会动它，
 * 换账本形状只会改它。判据跟着标记走，不跟着数据走。
 *
 * 兜底仍保留「第一张 T-xx 行」：手写的小账本可能没有表头（§2 的形状不是强制的），
 * 那时退到数据行起点，至少 `tableEnd` 那半支还能用（终点不依赖表头）。
 */
const LEDGER_HEADER_RE = /^\|\s*ID\s*\|\s*(?:任务|事项)\s*\|/

/** 表格区间：表头（或第一张卡）→ §4 标题（§4 之后是执行手册，不是账）。 */
export function ledgerRange(doc: string): { tableStart: number; tableEnd: number } {
  const lines = String(doc || '').split(/\r?\n/)
  const header = lines.findIndex((l) => LEDGER_HEADER_RE.test(l))
  const firstRow = lines.findIndex((l) => /^\|\s*(?:\[\[)?T-[0-9]/.test(l))
  // 表头在第一张卡**之前**时以表头为起点（表格区段含表头与分隔行，`broken` 才看得到中间被劈裂的行）；
  // 反之（无表头的手写账）以数据行为起点。
  const tableStart = header >= 0 && (firstRow < 0 || header < firstRow) ? header : firstRow
  if (tableStart < 0) return { tableStart, tableEnd: -1 }
  // 它后面紧接着的就是 `## 4.`，而找**任何**节标题比找 `## 4.` 更结实 —— 换节号不至于把锚点跑丢。
  for (let i = tableStart + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) return { tableStart, tableEnd: i }
  }
  // 这时终点回落到「最后一条 `| T-xx |` 行的下一行」。少了这一支，独立形状的账会被判成
  // `tableEnd = -1` ⇒ 表格区段取不出来，靠它定范围的那些判据（`broken` 那一条）会一起空转。
  let last = tableStart
  for (let i = tableStart; i < lines.length; i++) if (/^\|\s*(?:\[\[)?T-[0-9]/.test(lines[i])) last = i
  return { tableStart, tableEnd: last + 1 }
}

/**
 * 全部结构判据一次算清，返回可直接断言的空数组集。
 * 每条都带「为什么这是问题」的位置信息，让红起来能指到行（也是 归因能用的形状）。
 */
export function ledgerIssues(doc: string, alsoDefined: Iterable<string> = []): LedgerIssues {
  const rows = parseLedger(doc)
  const { tableStart, tableEnd } = ledgerRange(doc)
  const lines = String(doc || '').split(/\r?\n/)

  const seen = new Map<string, number>()
  for (const r of rows) seen.set(r.id, (seen.get(r.id) || 0) + 1)
  const dup = [...seen].filter(([, n]) => n > 1).map(([id, n]) => `${id}×${n}`)

  const incomplete = rows.filter((r) => !r.task.trim() || !r.status.trim()).map((r) => `${r.id}@${r.line}`)
  const wrongColumns: string[] = []
  String(doc || '').split(/\r?\n/).forEach((l, i) => {
    if (!LEDGER_ROW_RE.test(l)) return
    const rowId = l.trim().replace(/^\|\s*/, '').split(' ')[0]
    const n = l.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ').length
    if (n < 4) {
      wrongColumns.push(`${rowId}@${i + 1}（只有 ${n} 列）`)
      return
    }
    // ★ 第二条判据（2026-10-25）：上面那条用 `split(' | ')`，**与解析器同一套宽松口径**
    // —— 单元格正文里的裸 `|` 命中不了它，于是"解析器读得对 + 判据说没问题"，而任何
    // markdown 渲染器都会把这一行切成多一格。实测 就这么静默活了很久。
    // 两条判据分开写、互不遮蔽：少列是"解析器读歪了"，粘连是"渲染器读歪了"。
    const pipes = countUnescapedPipes(l)
    if (pipes !== 5) {
      wrongColumns.push(`${rowId}@${i + 1}（渲染器会切成 ${pipes - 1} 格：单元格里有未转义的 |）`)
    }
  })
  const oddStatus = rows
    .filter((r) => !STATUS_PREFIX.test(String(r.status).replace(/^[*\s]+/, '')))
    .map((r) => `${r.id}: ${String(r.status).replace(/^[*\s]+/, '').slice(0, 24)}`)

  const plain = rows.filter((r) => !r.sub)
  const regressions: string[] = []
  for (let i = 1; i < plain.length; i++) {
    if (plain[i].num < plain[i - 1].num) regressions.push(`${plain[i - 1].id} → ${plain[i].id}`)
  }

  const broken: string[] = []
  if (tableStart > -1 && tableEnd > tableStart) {
    lines.slice(tableStart, tableEnd).forEach((l, i) => {
      if (l.trim() !== '' && !l.startsWith('|')) broken.push(`${tableStart + i + 1}: ${l.trim().slice(0, 30)}`)
    })
  }

  const ids = new Set(rows.map((r) => r.id))
  const refs = [...String(doc || '').matchAll(REF_RE)].map((m) => m[1] || m[2] || m[3]).filter(Boolean)
  /**
   * 悬空这一维的覆盖面必须等于**整张账**。§2.19 分卷（2026-10-07）把终结态的行搬进
   * `history/board-YYYYQn.md`，只读活跃卷就会把一百多张"搬过家"的卡报成不存在的卡
   * —— 实测 26 条"悬空"里 25 条就住在历史卷里，那是**我没读到**，不是账坏了。
   * 所以这一维吃调用方给的第二批定义（活跃卷之外的那些）；不给就是旧行为（只认本文档）。
   */
  const known = new Set([...ids, ...alsoDefined])
  const dangling = [...new Set(refs)].filter((r) => !known.has(r))

  return { tableStart, tableEnd, dup, incomplete, oddStatus, regressions, broken, wrongColumns, dangling }
}

/** 域（启发式，只用于分组读数）。推不出 ⇒ '未标域'，不猜。 */
export function domainOf(row: LedgerRow): string {
  const basis = String(row.basis || '')
  for (const [re, name] of DOMAIN_BY_SECTION) if (re.test(basis)) return name
  return '未标域'
}

/**
 * 「这张卡还开着吗」—— 全仓唯一一份判据。
 * 为什么要抽出来：同一句话原本写在四处（`blockingOthers`、`planView` 的 open 计数、
 * 节点侧的 `isOpen`、落盘侧的健康度行），而其中一处把 `[*\s]+` 手抄成了 `[*s]+` ——
 * 少一个反斜杠，`"scheduled"` 这种状态就会被剥掉首字母再比对。**同一判据抄多份的代价
 * 不是"难看"，是每一份都可以各自漂**（§0 硬规则 2）。
 */
export function isOpenStatus(status: unknown): boolean {
  return /^(待办|进行中)/.test(String(status ?? '').replace(/^[*\s]+/, ''))
}

/**
 * 「还开着的卡有几张」—— 计数口径同样只有这一处。
 * 为什么不是一个 `planView(...).open`：`planView` 是**规划视图**（自带 `blocked` / 分域分组），
 * 落盘层要的只是这一格读数，为它拖进整张规划视图就把「挑卡」那一半也带进了落盘层
 * （分工锁钉的就是这条）。所以计数抽成单点，`planView` 与落盘层健康度行**共读它**，
 * 两边都不再各写一次 `filter(isOpenStatus)`。
 */
export function countOpen(rows: LedgerRow[]): number {
  return rows.filter((r) => isOpenStatus(r.status)).length
}

/**
 * 「谁被引用却还挂着」—— 这些卡是**别人正在等**的：它们的 ID 出现在别的行文本里，
 * 而它们自己的状态仍是待办/进行中。规划时优先，因为它们一动，一串卡才能动。
 */
export function blockingOthers(doc: string): string[] {
  const rows = parseLedger(doc)
  const textOfOthers = rows.map((r) => `${r.task} ${r.basis} ${r.status}`)
  // 一次 token 化建「词 → 出现过的行号」倒排，替掉原先 n×n×(indexOf O(n) + new RegExp) 的 O(n³)。
  // token 字符类与 `\b` 的单词字符一致（再加连字符，T-001 这类 id 才完整），边界口径不变；
  // 非该字符类的异常 id 回落到原来的正则逐行扫，保证任何形状的 id 都逐例同口径。
  const index = new Map<string, number[]>()
  for (let j = 0; j < textOfOthers.length; j++) {
    const tokens = textOfOthers[j].match(/\b[A-Za-z0-9_-]+\b/g)
    if (!tokens) continue
    for (const token of tokens) {
      let lines = index.get(token)
      if (!lines) { lines = []; index.set(token, lines) }
      lines.push(j)
    }
  }
  const blocked: string[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (!isOpenStatus(r.status)) continue
    const mentioned = /^[A-Za-z0-9_-]+$/.test(r.id)
      ? (index.get(r.id)?.some((j) => j !== i) ?? false)
      : textOfOthers.some((t, j) => j !== i && new RegExp(`\\b${r.id}\\b`).test(t))
    if (mentioned) blocked.push(r.id)
  }
  return [...new Set(blocked)]
}

export interface LedgerPlanView {
  total: number
  open: number
  /** 按主序号升序（账本原序本就是追加序，这里给一个稳定视图） */
  byId: LedgerRow[]
  /** 按域分组；组内按 ID 升序 */
  byDomain: Array<{ domain: string; rows: LedgerRow[] }>
  blocked: string[]
}

/** 规划视图：给图上节点与面板用的「读一次就够」的形状。仍然只读。 */
export function planView(doc: string): LedgerPlanView {
  const rows = parseLedger(doc)
  const byId = [...rows].sort((a, b) => a.num - b.num || a.id.localeCompare(b.id))
  const groups = new Map<string, LedgerRow[]>()
  for (const r of rows) {
    const d = domainOf(r)
    if (!groups.has(d)) groups.set(d, [])
    groups.get(d)!.push(r)
  }
  const open = countOpen(rows)
  return {
    total: rows.length,
    open,
    byId,
    byDomain: [...groups].map(([domain, list]) => ({ domain, rows: list })).sort((a, b) => b.rows.length - a.rows.length),
    blocked: blockingOthers(doc),
  }
}

/**
 * 产出一段**可复制的文本**（新卡草稿 + 状态回填建议）—— 这就是 §5 那条口径的实现：
 * 节点只产出文本，改不改、写不写进 AGENTS.md 由人显式下笔。
 */
export function draftRow(id: string, task: string, basis: string, status: string): string {
  const clean = (v: string) => String(v || '').replace(/\r?\n/g, ' ').replace(/\|/g, '｜').trim()
  // 旧格式 `| T-xx |` 由解析侧（LEDGER_ROW_RE / parseLedger）兼容，不影响三方对账。
  const wid = `[[${clean(id)}]]`
  return `| ${wid} | ${clean(task)} | ${clean(basis)} | ${clean(status)} |`
}

/* ────────────────────────────────────────────────────────────────────────────
 * 里程碑 / To-do / 三态（用户 2026-10-02：「AGENTS.md 把它弄到任务的工作流里面……
 * 每个里程碑包含一大堆小任务；每个任务对应 1 个 To-do，完成后打勾；
 * 页面要区分未完成、已完成和归档」）
 * ============================================================================
 * 三条口径先说清，因为它们都是**从账上量出来的**，不是设计出来的：
 *  1. 账上只有 1 张卡带 `MS-` 记号（实测：`grep -o "MS-[0-9一-龥]*" AGENTS.md | uniq -c`
 *     ⇒ 只有 `MS-7`）。所以里程碑**不能**从任务文本里捞 —— 那样 149 张卡会全落空组。
 *     现存的可用分组事实是「依据章节号 → 域」（`domainOf`，9 组，各组 open/total 都有读数）。
 *     因此：任务书自己声明了 `milestone:` 就用它（出处标 `doc`），否则归到 `域:<域名>`
 *     （出处标 `domain`）。**出处必须一起交出去** —— 把派生分组说成用户定的里程碑，
 *     就是替用户宣布了一个他没做过的规划决定（§1.6）。
 *  2. 三态映射按 §2 的状态口径逐词判：`完成` ⇒ 已完成；`取消` ⇒ 归档；
 *     其余（待办 / 进行中 / 待用户定 / 部分完成）⇒ 未完成。
 *     「部分完成」刻意留在未完成并带 `partial` 标记：那类卡账上写着剩余工作，
 *     归进已完成就是替它打勾（实测存量 2 张）。
 *  3. 一张卡 = 一条 To-do（用户原话）。勾不勾只取决于状态是不是「完成」，
 *     而**打勾的时刻**取状态里那个日期（`完成（2026-09-30…`）；取不到就留空，
 *     不拿今天补上去 —— 那是造一个没发生过的完成时刻。
 * ──────────────────────────────────────────────────────────────────────────── */

export type LedgerBucket = 'open' | 'done' | 'archived'

/**
 * 三态判据（一处）。剥掉 markdown 加粗与前置空白后再比前缀。
 *
 * 它现在是下面 `statusKind` 的**投影**（五态 → 三态），不是第二份判据：用户 2026-10-02 要的
 * 任务台是「未完成 / 进行中 / 已完成」三列（进行中单独一列），而链上既有读数按三态报。
 * 两套分法各写一份正则，迟早一边改了另一边没改 —— 让五态那份做底、三态这份做投影。
 *
 * ⚠️ 投影时 `absorbed`（已吸收）归到 **done** 而不是 open：它是「完成且已沉淀」的卡，
 * 归进未完成会让任务台把已经收尾的卡继续列进待办堆（那是在说「这事没做完」，与事实相反）。
 */
export function statusBucket(status: unknown): LedgerBucket {
  const k = statusKind(status)
  return k === 'done' || k === 'absorbed' ? 'done' : k === 'archived' ? 'archived' : 'open'
}

/** 五态（任务台的五列）：`todo` 未完成 / `doing` 进行中 / `done` 已完成 /
 *  `absorbed` 已吸收（完成且经验已提炼进归档）/ `archived` 归档（取消） */
export type LedgerKind = 'todo' | 'doing' | 'done' | 'absorbed' | 'archived'

export const KIND_LABELS: Record<LedgerKind, string> = {
  todo: '未完成',
  doing: '进行中',
  done: '已完成',
  absorbed: '已吸收',
  archived: '归档',
}

/**
 * 为什么 `doing` 要单独成一态而不是并进 `open`：看板那一列要说「谁在做」，而这个事实有**两个来源** ——
 * 状态列写了「进行中」（人/助手手工标的）与领取流水有效未过期（系统记的）。只按三态分，
 * 那一列就只能靠流水，人手工写的「进行中」会在界面上消失（= 界面不说真话，§1.6）。
 */
export function statusKind(status: unknown): LedgerKind {
  const s = String(status ?? '').replace(/^[*\s]+/, '')
  if (/^取消/.test(s)) return 'archived'
  // ⚠️ `已吸收` 必须排在 `完成` **之前**：吸收态的状态文本是 `已吸收（2026-10-06，…）`，
  // 而 §2 允许写成 `完成…已吸收` 的复合写法（见 archive 导出）。顺序反了它会被 done 吃掉，
  // 第五列就永远是空的 —— 这类「加一档忘了排序」的错不会自己报警。
  if (/^(已吸收|完成[^）]*已吸收)/.test(s)) return 'absorbed'
  if (/^完成/.test(s)) return 'done'
  if (/^进行中/.test(s)) return 'doing'
  return 'todo'
}

/** 这一档是不是「部分完成」—— 它留在未完成，但界面要能看出它不是从零开始的 */
export function isPartialStatus(status: unknown): boolean {
  return /^部分完成/.test(String(status ?? '').replace(/^[*\s]+/, ''))
}

/** 状态里那个完成日期（`完成（2026-09-30，…）` → `2026-09-30`）；没有就空串，不编。 */
export function doneDayOf(status: unknown): string {
  const m = String(status ?? '').match(/(20\d{2}-\d{2}-\d{2})/)
  return m ? m[1] : ''
}

/**
 * 账格里那些"给编辑器看的记号"清成一句能上屏的话：换行收成空格、去加粗、去删除线、
 * 去行首的列表/引用符号。**只做记号，不做内容** —— 截多长、空串回什么话、要不要砍掉
 * 「（用户…」那半句，都是各读法自己的事（`todoTextOf` 与 `doingSourceOf` 就要的不一样），
 * 记号这一层谁复用谁负责，两处各写一遍正则就会一边清了一边漏（实测：状态列那一格大量以
 * `**` 开头，不清就直接把星号摆上屏）。
 */
export function stripLedgerMarks(raw: unknown): string {
  return String(raw ?? '')
    // （那一行是 nowrap 的文档行，也是机器面 TEXT 的一行 —— 断成两行就把一条读数变成两条）。
    .replace(/\r?\n/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/~~/g, '')
    .replace(/^[\s\-•>]+/, '')
    .trim()
}

/** 任务列 → 一条 To-do 的文字（记号走 `stripLedgerMarks`，剩下的长度与空态话是这一列自己的口径） */
export function todoTextOf(task: unknown): string {
  const raw = stripLedgerMarks(task)
    .replace(/（\s*用户.*$/, '')
    .trim()
  const cut = raw.length > 90 ? `${raw.slice(0, 90)}…` : raw
  return cut || '（任务列为空 —— 账上这一格没写）'
}

export interface LedgerTodo {
  id: string
  text: string
  /** 打勾 = 状态是「完成」（部分完成不勾，见文件注第 3 条） */
  done: boolean
  partial: boolean
  bucket: LedgerBucket
  /** 完成日期（账上真写了才有） */
  day: string
  /** 里程碑名 + 它的出处（doc=任务书声明，domain=按依据章节号派生） */
  milestone: string
  milestoneFrom: string
  domain: string
  /** 谁接了 / 谁在做 —— 由调用方把 claims 传进来填，这里只留位（判据不在文本层） */
  holder?: string
  holderUntil?: string
  /**
   * 计划指派（任务书 frontmatter 的 `assignee:`）—— 与 `holder` 是**两件事**：
   * 这一格说的是"账上打算派给谁"，`holder` 说的是"此刻真有人领着"。
   * 合成一格就会让「我写了名字」冒充「他接了活」，而后者是有流水凭据的前者没有。
   */
  assignee?: string
  /** 指派出处，只有真写了才有值（`doc`=任务书声明）—— 界面上「没指派」与「没查」要分得开 */
  assigneeFrom?: string
  /**
   * `.aziya/tasks/<id>.md` 在不在（由调用方把 `readTaskDeclarations().present` 合进来）。
   * 「没施工图」与「施工图读不出来」的下一步动作相反（前者生成、后者修可读性），所以两格分开。
   */
  hasDoc?: boolean
  docUnreadable?: boolean
}

/** 一行的 To-do 视图。`milestone` 传任务书声明那份（没有就空），否则派生自域。 */
export function todoOf(row: LedgerRow, declaredMilestone = ''): LedgerTodo {
  const bucket = statusBucket(row.status)
  const domain = domainOf(row)
  const milestone = (declaredMilestone || '').trim() || `域：${domain}`
  return {
    id: row.id,
    text: todoTextOf(row.task),
    done: bucket === 'done',
    partial: isPartialStatus(row.status),
    bucket,
    day: doneDayOf(row.status),
    milestone,
    milestoneFrom: (declaredMilestone || '').trim() ? 'doc' : 'domain',
    domain,
  }
}

export interface MilestoneRoll {
  name: string
  /** 这一组的里程碑名从哪来（doc / domain）—— 界面上必须显示，别把派生说成规划 */
  from: string
  total: number
  done: number
  open: number
  /** 「按整体推进，最终完成后即完成一个里程碑」：全组都完成才算完成 */
  complete: boolean
  ids: string[]
}

/**
 * 里程碑汇总：按里程碑名分组，`complete` 只在**该组一张不剩**时为真。
 * 空账（一张卡都没有）返回空数组 —— 不造一个「0/0 已完成」的假里程碑。
 */
export function milestoneView(doc: string, declared: Record<string, string> = {}): MilestoneRoll[] {
  const rows = parseLedger(doc)
  const groups = new Map<string, { from: string; rows: LedgerRow[] }>()
  for (const r of rows) {
    const t = todoOf(r, declared[r.id] || '')
    const key = t.milestone
    if (!groups.has(key)) groups.set(key, { from: t.milestoneFrom, rows: [] })
    groups.get(key)!.rows.push(r)
  }
  const out: MilestoneRoll[] = []
  for (const [name, g] of groups) {
    const done = g.rows.filter((r) => statusBucket(r.status) === 'done').length
    const open = g.rows.length - done
    out.push({
      name,
      from: g.from,
      total: g.rows.length,
      done,
      open,
      complete: g.rows.length > 0 && open === 0,
      ids: g.rows.map((r) => r.id),
    })
  }
  // 没完成的排前面（这是推进用的视图，不是归档清单），同状态按未做完的数量倒序
  return out.sort((a, b) => Number(a.complete) - Number(b.complete) || b.open - a.open || a.name.localeCompare(b.name))
}

/** 三态计数（页面那三个分段上的数）。 */
export function bucketCounts(doc: string): Record<LedgerBucket, number> {
  const c: Record<LedgerBucket, number> = { open: 0, done: 0, archived: 0 }
  for (const r of parseLedger(doc)) c[statusBucket(r.status)] += 1
  return c
}
