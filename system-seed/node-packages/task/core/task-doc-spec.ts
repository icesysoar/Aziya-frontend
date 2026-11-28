/**
 * lib/task-doc-spec.ts — 「任务域两块板块各读什么、各写什么」的规范（纯函数、零 I/O、浏览器安全）。
 * 用户 2026-10-02 拆分口径：① 任务清单板块只保留**调整状态**与**查看基本信息**，固定读取文档特定部分、仅允许调状态，不能做其他事；② 其余编辑（详细内容/负责人等）在单独节点里做。
 * 这份文件是那两条口径唯一的文字 + 唯一判据：路由拿 BOARD_WRITE_FIELDS / DETAIL_WRITE_FIELDS 拦字段（收到别的键点名拒，不静默丢）；
 * 锁拿同一份名单证伪「清单板块长出编辑按钮」与「详情口偷偷接受状态以外的写」。判据住浏览器安全的叶子，避免前端/路由/锁三处各漏一处（同型）。
 */

/** 列的 id = `task-ledger.statusKind` 的取值域（**不另立第二套列类型**：这里是名字与文本，
 *  状态串→列的判据在那份文件里）。
 *  ⚠ 这一段注释是 2026-10-06 §2.16 实测换来的：**「早晚会有一边先加第五态」那天到了**，
 *  而且比预想的更隐蔽 —— 先加的那一版只改 `LedgerKind`，`MOVE_COLUMNS` 没跟着改，
 *  症状是 `applyStatusMove` 拒收「已吸收（日期）」并说「按 §2 算不出该落哪一列」：
 *  判据**只改了一半，而那半边不报错不报警**，只是让新枚举永远落不下去。 */
import type { LedgerKind } from './task-ledger.ts'
export type MoveColumn = LedgerKind
export const MOVE_COLUMNS: readonly MoveColumn[] = ['todo', 'doing', 'done', 'absorbed', 'archived']
/** 这一格同时是编译期的**双向对齐**：少一个键 ⇒ TS 报缺属性；多一个键 ⇒ TS 报未知键。
 *  所以 `MOVE_COLUMNS` 与 `LedgerKind` 谁漂了，这里当场红（不是靠我肉眼盯）。
 *
 * ⚠ **`absorbed`（已吸收）必须真的在列里**，不只是 `LedgerKind` 里多一个成员（宪法 §2.16）。
 * 第一版只加了 `LedgerKind` 那一档，实测立刻撞上：`statusText:'已吸收（2026-10-06）'`
 * 被 `applyStatusMove` 拒成「按 §2 算不出该落哪一列」—— 判据**只改了一半**，
 * 而那半边不报错、不报警，只是让新枚举永远落不下去。 */
export const MOVE_COLUMNS_TEXT: Record<MoveColumn, string> = {
  todo: '未完成',
  doing: '进行中',
  done: '已完成',
  absorbed: '已吸收',
  archived: '已归档',
}

export function isMoveColumn(v: unknown): v is MoveColumn {
  return (MOVE_COLUMNS as readonly string[]).includes(String(v || ''))
}

/* ───────────────────────── 两块板块的读写边界 ───────────────────────── */

/** 清单板块（看板）**唯一可写**的字段 = 状态。别的键一律拒。 */
export const BOARD_WRITE_FIELDS = ['status'] as const
/**
 * 详情板块可写的字段：账本四列里除了状态的那两格（task / basis）+ 四个 **board 独有列**
 * （brief 短描述 / milestone / assignee / note ——任务账那张表里没有这四格，所以三方对账时 md 赢
 * 也只覆盖 task / basis / status，拿空串去洗这四列就是「导出毁掉权威源」）。
 *
 * **`status` 不在这里，而且不是遗漏**：状态列只有一个写口（`/move`），因为只有那条口会同时落
 * 一行活动流水 —— 而「谁在做 / 从几点开始 / 撤销」三样读数全从那条流水算。若详情板块也能直接
 * 写状态，就会出现"改了而流水不知道"的路径：界面上那张卡挂着人名，账上却写着「待办」。
 * 所以详情那一格里想改状态，走的仍是同一颗拖动（同一张嘴、同一行留痕，§1.6 人机同契约）。
 */
export const DETAIL_WRITE_FIELDS = ['task', 'basis', 'brief', 'milestone', 'assignee', 'note', 'lifeDomain', 'isMust', 'planLevel', 'repeatFlag', 'priority', 'remindTime', 'startDate', 'dueDate', 'children'] as const
/** 新增一张卡时可带的字段（新卡必须自己说清在哪一列，所以这一份里有 status） */
export const ADD_FIELDS = ['task', 'basis', 'status', 'brief', 'milestone', 'assignee', 'note'] as const
/**
 * 清单板块从**任务书文档**里读的固定部分（用户口径 (b) 的那句「只固定读取文档内的特定部分」）。
 * 就一格：**这份文档在不在**（`hasDoc`）—— 界面上那句「缺任务书」的凭据。
 * 标题、判据条数、做法引用、正文**都不在清单这一侧读**：那些是详情板块要显示的东西，
 * 把它们塞进清单的响应里，下一个消费者就会以为「清单能拿到正文」而顺手在清单上开编辑口。
 */
export const BOARD_READS_FROM_DOC = ['hasDoc'] as const
/** 详情板块从任务书里读的字段（frontmatter 那几格 + 正文） */

/* ───────────────────────── 愿景文档（一大项目一文档） ───────────────────────── */

/**
 * 一个项目一份愿景：`.aziya/tasks/vision-<id>.md`
 * （用户 2026-10-02 的计划原文：「项目愿景：每个大项目一份文档，写清目标 + 包含哪些小任务」）。
 *
 * 形状与任务书同一套（frontmatter 逐行 `key: <JSON>`，见 `mock/knowledge-store.ts:46` 的 `parseKbDoc`）：
 *  - `id` / `title` = 结构化字段（分组与显示要用）
 *  - `tasks` = 这张愿景包含哪些卡号（**成员关系只存在这一处** —— 不在 board 里再存一份
 *    `visionId`，那会变成两处成员表互相打脸：一处改了另一处不知道）
 *  - **正文就是目标本身**（不另设 `goal` 字段再渲染一份正文 —— 渲染出来的那份没人编辑，
 *    编辑它又无效，正是 /③ 那类「标了不生效」）
 * 读侧与写侧**必须共用这一条**：目录扫描靠 `vision-` 前缀把愿景与任务书分开（`.md` 是任务书），
 * 所以写侧若放行一个不带前缀的 id（此前就是：写侧只验形状、不验前缀），那份文档就**写得进去而
 * 永远读不回来** —— 界面上是「我明明存了」，这正是本卡要治的「写了认不出来」。
 */
const VISION_ID_RE = /^vision-[a-z][a-z0-9._-]{0,40}$/

export function visionIdOk(rawId: unknown): boolean {
  return VISION_ID_RE.test(String(rawId == null ? '' : rawId).trim())
}

/** 从文件名认愿景档（`vision-xxx.md`）；不是这个形状回 null（`.md` 属任务书，两回事） */
export function visionIdFromFileName(name: unknown): string | null {
  const s = String(name == null ? '' : name).trim()
  if (!s.endsWith('.md')) return null
  const id = s.slice(0, -3)
  return VISION_ID_RE.test(id) ? id : null
}

/** 这份愿景该落在哪个文件名（id 不合法回 null —— 绝不拿用户给的字面量去拼路径） */
export function visionFileNameOf(rawId: unknown): string | null {
  const id = String(rawId == null ? '' : rawId).trim()
  return visionIdOk(id) ? `${id}.md` : null
}

export interface VisionDoc {
  id: string
  title: string
  /** 包含的卡号（顺序 = 文档里的顺序；界面按这份分组） */
  tasks: string[]
  /** 被丢掉的成员数：写了却不像是卡号的那些（「读出来 3 条、丢了 2 条」与「只有 3 条」是两句话） */
  tasksDropped: number
  /** 目标正文（原样，不做解析） */
  goal: string
}

const VISION_TITLE_MAX = 120
const VISION_GOAL_MAX = 20000
const TASK_ID_RE = /^T-\d{1,4}[a-z]?$/

/** 一个字段分隔符都算一次分隔：逗号、顿号、换行、空格 */
const VISION_SPLIT_RE = /[\s,，、]+/

/**
 * 愿景成员那一格（界面上是一段自由文本）→ `{members, unrecognized}`。
 * **认不认得这一条的判据与 `normalizeVisionDoc` 同一条**（同一个 `TASK_ID_RE`），所以「界面说
 * 不合法的」与「后端会丢掉的」永远是同一批字 —— 两边各写一条正则的话，界面放行的那条会被后端
 * 静默吞掉，而调用方以为存住了。
 *
 * 两种"没进成员"是分开的，因为下一步动作相反：
 *  - `unrecognized`（写了 `README`、`t-1`）⇒ **得改字**，所以界面要逐条点名并拒绝保存；
 *  - 重复（同一张卡写了两遍）⇒ 成员本来就是个集合，去重就是它的正确形状，不报警。
 *    （读侧 `normalizeVisionDoc` 把重复也计入 `tasksDropped`，那说的是"盘上那份比看上去少几条"，
 *     是给读路径的诚实读数，不是给写路径的拒因 —— 两者不该混成一个词。）
 *
 * 为什么要在按下保存之前就分出来：写了 `README` 的人该当场看到是哪一条没被认出来，
 * 而不是存完得到一句「另有 1 条被丢掉」（那 1 条是哪条？还得自己数）。
 */
export function splitVisionMembers(raw: unknown): { members: string[]; unrecognized: string[] } {
  const tokens = String(raw == null ? '' : raw).split(VISION_SPLIT_RE).map((s) => s.trim()).filter(Boolean)
  const members: string[] = []
  const unrecognized: string[] = []
  for (const t of tokens) {
    if (!TASK_ID_RE.test(t)) unrecognized.push(t)
    else if (!members.includes(t)) members.push(t)
  }
  return { members, unrecognized }
}

function clampText(raw: unknown, max: number): string {
  const s = String(raw == null ? '' : raw).trim()
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(0, max - 4))}（截断）`
}

/**
 * 归一一份读到的 / 将要写的愿景档。
 * **成员只认像卡号的字**（`` / `b`）：其余丢掉并计数。
 * 为什么不"顺手清洗"（比如把 `t-1` 归一成 ``）：清洗后的分组会把一个打错的名字算进
 * 一张真实存在的卡身上，而界面上看不出这是猜的（§1.6；与 `safeTaskId` 那条同口径）。
 */
export function normalizeVisionDoc(raw: Record<string, unknown>, id: string): { doc: VisionDoc; rejected: string } {
  const vid = String(id || '').trim()
  if (!VISION_ID_RE.test(vid)) return { doc: emptyVision(vid), rejected: `愿景 id 不合法（文件名由它拼出来，要像 vision-wq：以 vision- 开头，其后小写字母开头，可含 . _ -）：${vid || '（没给）'}` }
  const list = Array.isArray(raw.tasks) ? (raw.tasks as unknown[]) : []
  const tasks: string[] = []
  let dropped = 0
  for (const t of list) {
    const s = String(t == null ? '' : t).trim()
    if (TASK_ID_RE.test(s) && !tasks.includes(s)) tasks.push(s)
    else dropped++
  }
  return {
    doc: {
      id: vid,
      title: clampText(raw.title, VISION_TITLE_MAX) || vid,
      tasks,
      tasksDropped: dropped,
      goal: clampLenKeepNewlines(raw.goal, VISION_GOAL_MAX),
    },
    rejected: '',
  }
}

function emptyVision(id: string): VisionDoc {
  return { id, title: '', tasks: [], tasksDropped: 0, goal: '' }
}

/** 正文留换行（它是目标叙述，不是行内标签）；上限处留「截断」标记（标记措辞走 `task-board.clampLen` 同一条口径） */
function clampLenKeepNewlines(raw: unknown, max: number): string {
  const s = String(raw == null ? '' : raw).replace(/\r\n/g, '\n')
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(0, max - 4))}\n\n（截断）`
}

/** 交给 `serializeKbDoc` 的 frontmatter 形状（`filename` 由写口补） */
export function visionDocToFields(doc: VisionDoc): { id: string; title: string; tasks: string[] } {
  return { id: doc.id, title: doc.title, tasks: [...doc.tasks] }
}

/* ───────────────────────── 分组：愿景优先，其次清单声明，最后按域派生 ───────────────────────── */

export type GroupSource = 'vision' | 'board' | 'domain'

export interface GroupOf {
  name: string
  from: GroupSource
  /** 来自哪份愿景档（`vision-*` 的 id）；非愿景分组为空 */
  visionId: string
}

/**
 * 一张卡属于哪个大任务 —— **三级回落只在这一处**（界面、导出、锁共读）：
 *  ① 某份愿景文档把它列进了 `tasks` ⇒ 分组名取那份愿景的 `title`，出处 `vision`；
 *  ② 卡片自己在清单里写了 `milestone` ⇒ 出处 `board`；
 *  ③ 都没有 ⇒ 按「依据」章节号派生并明说出处 `domain`（**派生不是规划**，界面上必须分开标 ——
 *     用户 2026-10-02 之前定的那条一字不动）。
 *
 * 一张卡被两份愿景同时列为成员：取**第一份**（按文档名序），并把它记进 `ambiguous` ——
 * 静默算两遍会让两条进度条都虚高，而"谁包含这张卡"本来就该只有一处答案。
 */
/** 分组只需要愿景的这三格（不要求 `tasksDropped`/`goal` —— 读侧与写侧形状不同，判据不该挑吃哪一份） */
export interface VisionLike {
  id: string
  title: string
  tasks: readonly string[]
}

export function groupOfCard<T extends { id: string; milestone?: string }>(
  card: T,
  visions: readonly VisionLike[],
  domainOfCard: (c: T) => string,
  ambiguous?: string[],
): GroupOf {
  const hits = (visions || []).filter((v) => v.tasks.includes(card.id))
  if (hits.length) {
    if (hits.length > 1 && ambiguous && !ambiguous.includes(card.id)) ambiguous.push(card.id)
    const v = hits[0]
    return { name: v.title || v.id, from: 'vision', visionId: v.id }
  }
  const declared = String(card.milestone || '').trim()
  if (declared) return { name: declared, from: 'board', visionId: '' }
  return { name: `域：${domainOfCard(card)}`, from: 'domain', visionId: '' }
}

/* ─────────────────── 任务书 frontmatter 字段标准（与知识库同构 · 2026-10-05） ─────────────────── */

/**
 * 任务书（`.aziya/tasks/T-xx.md`）的**标准 frontmatter** 字段名单（与知识库同构 = Obsidian 形状）；名单只此一份，
 * 四方共读：写口 `mock/task-store.ts` 的 `writeTaskDoc`、读侧 `readTaskBrief`、迁移器 `scripts/tasks-doc-migrate.ts`、
 * 机器锁 `tests/unit/task-doc-fields.test.ts`。**不许再造任务书专用解析器**（§0 硬规则 2）—— 两侧已共用
 * `mock/knowledge-store.ts` 的 `parseKbDoc`。三条口径：**① `status` 是投影不是真相源** —— 真值在 `board.json`
 * 的状态列，唯一写口 `/move`（见 `MOVE_COLUMNS`），这一格只由写口单向回填，人直接改 = 无效写入（`TASK_DOC_PATCHABLE`
 * 由 `from` 列现算，不含 status）；**② `id` / `filename` 与文件名是同一事实的三处书写** —— filename 只从路径补，
 * `id` 形状判据 = `safeTaskId` 那条 `T-\d{1,4}[a-z]?`，写不合法就**留空并计数**、不反推；**③ 一格都不许丢** ——
 * 迁移与写口都是合并而不是重建：拿回全部键、只覆盖规范认识的那几格，其余原样带回（并行会话加过自己的键）。
 */

/** 字段分组（写盘的章节序 = Obsidian 属性面板的显示序，读的人第一眼看到的顺序） */
const TASK_DOC_FIELD_ORDER = [
  'id', 'title', 'status', 'assignee', 'milestone', 'domain',
  'type', 'category', 'tags', 'aliases', 'gene', 'verify',
  'owner', 'created', 'updated', 'filename',
] as const
export type TaskDocField = (typeof TASK_DOC_FIELD_ORDER)[number]

/** 每格的形状与来源。`from` 说清「这一格的值从哪来」——迁移器与写口都只按这张表走。 */
export type TaskDocFieldKind = 'id' | 'text' | 'status' | 'stringList' | 'checks' | 'date' | 'pathOnly'
export type TaskDocFieldFrom =
  /** 写口参数给（详情板块可编辑的那几格） */
  | 'patch'
  /** 从文件名推导（只读展示，写口每次重算） */
  | 'filename'
  /** 从任务账 board.json 投影（**单向**：写口回填，人改无效） */
  | 'board'
  /** 迁移器从既有键派生（人可手改，不参与机读判据） */
  | 'derived'
  /** 落盘时由写口补，不接受调用方给（防止与路径打架） */
  | 'writer'

export const TASK_DOC_FIELDS: Readonly<Record<TaskDocField, {
  kind: TaskDocFieldKind
  from: TaskDocFieldFrom
  required: boolean
  desc: string
}>> = {
  id:        { kind: 'id',         from: 'filename', required: true,  desc: '卡号（与文件名同源；写不合法就留空并计数，不反推）' },
  title:     { kind: 'text',       from: 'patch',    required: true,  desc: '一句话任务名（详情板块可编辑；缺了退回正文第一个 #）' },
  status:    { kind: 'status',    from: 'board',    required: true,  desc: '五态投影（todo/doing/done/absorbed/archived）——真相源在 board.json，这一格只由写口单向回填' },
  assignee:  { kind: 'text',       from: 'patch',    required: false, desc: '计划指派人（声明式计划，不等于领取流水里的当前持有人）' },
  milestone: { kind: 'text',       from: 'patch',    required: false, desc: '所属里程碑/分组（分组三级回落的第 ② 级，见 groupOfCard）' },
  domain:    { kind: 'text',       from: 'derived',  required: false, desc: '所属域（分组第 ③ 级由依据章节派生；这一格是人可读标签，派生真值仍在 task-ledger.domainOf）' },
  type:      { kind: 'text',       from: 'derived',  required: true,  desc: '文档类型，恒 task（与知识库的 note 区分，让一个 vault 里两类文档可筛）' },
  category:  { kind: 'text',       from: 'derived',  required: false, desc: '分类（与知识库同名字段同形状：字符串，本仓任务域恒 task-plan）' },
  tags:      { kind: 'stringList', from: 'derived',  required: false, desc: '标签（Obsidian 标签面板的数据源；块列表写法，不是 JSON flow）' },
  aliases:   { kind: 'stringList', from: 'derived',  required: false, desc: '别名（Obsidian 的第二身份：别名也能搜到这篇；默认空数组而不是不写）' },
  gene:      { kind: 'text',       from: 'patch',    required: false, desc: '关联经验基因（genes.jsonl 的 sha 前缀，来自 gene_harvest）' },
  verify:    { kind: 'checks',    from: 'patch',    required: false, desc: '机器判据数组（**不迁到块列表**：判据是数组对象，块列表要定义一层缩进规则，见下方「为什么 verify 例外」）' },
  owner:     { kind: 'text',       from: 'derived',  required: true,  desc: '归属（恒 global —— 任务书是全项目共享的，与助手私有知识库那套 owner 语义不同域）' },
  created:   { kind: 'date',       from: 'derived',  required: false, desc: '建档日期 YYYY-MM-DD（迁移时读文件 mtime，不写当天——写当天就是伪造历史）' },
  updated:   { kind: 'date',       from: 'derived',  required: false, desc: '最近改动日 YYYY-MM-DD（写口每次落盘刷这一格）' },
  filename:  { kind: 'pathOnly',   from: 'writer',   required: false, desc: '文件名（**只由写口从路径补，不进 frontmatter 比较** —— 落盘时它由 `serializeKbDoc` 加在最末；文档里那一行不是权威，路径才是）' },
}

export const TASK_DOC_FIELDS_LIST: readonly TaskDocField[] = TASK_DOC_FIELD_ORDER

/** 详情板块（任务书写口）**允许 patch 的那几格** —— `status` 与 `id`/`filename` 不在其中。
 *  `status` 不在的理由与 `DETAIL_WRITE_FIELDS` 排除它是同一条：状态只有 `/move` 一条口。
 *  这份名单**由 `TASK_DOC_FIELDS` 的 `from` 列现算**，不是第二份手抄的键列表。 */
export const TASK_DOC_PATCHABLE: readonly TaskDocField[] = TASK_DOC_FIELDS_LIST.filter(
  (f) => TASK_DOC_FIELDS[f].from === 'patch',
)

/** 「整篇原文」那一条保存（统一阅读器的编辑/源码视图）点名拒的格：账的投影。
 *  理由与上面排除 `status` 的同一条 —— 真值在 `board.json`，状态只有 `/move` 一条口；
 *  从任务书头部把它改掉，账上不会跟着动，而下一次投影会写回来 —— 于是「改了而另一边不知道」，
 *  正是本仓给 `/edit` 收 `status` 时点名拒（而不是静默丢、也不是照单收）的那一件事。 */
export const TASK_DOC_LEDGER_OWNED: readonly TaskDocField[] = TASK_DOC_FIELDS_LIST.filter(
  (f) => TASK_DOC_FIELDS[f].from === 'board',
)

/** 只由**路径**说了算的那几格：写口按卡号强制补，调用方给什么都不算（不报错，因为报错也没用 ——
 *  落点就是那个文件）。`filename` 那一行「文档里写的不是权威，路径才是」说的就是这一批。 */
export const TASK_DOC_PATH_OWNED: readonly TaskDocField[] = TASK_DOC_FIELDS_LIST.filter(
  (f) => ['filename', 'writer'].includes(TASK_DOC_FIELDS[f].from),
)

/** 一份任务书 frontmatter 的合规读数（**读侧与锁共读**，不是只有写口知道规矩） */
export interface TaskDocFieldAudit {
  /** 规范里的键按写盘序 */
  fields: TaskDocField[]
  /** 缺 required 的键（逐个点名，不聚成一句「格式不对」） */
  missing: { field: TaskDocField; why: string }[]
  /** 值形状不对的（类型不合法 / 枚举越界 / 日期不是 YYYY-MM-DD） */
  invalid: { field: TaskDocField; got: string; why: string }[]
  /** frontmatter 里不在规范内的键（**不删**：并行会话加自己的键是合法用法） */
  extra: string[]
  /** 判据被丢掉的条数（`normalizeChecks` 那个 dropped） */
  checksDropped: number
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 审一份已解析的 frontmatter（元数据来自 `parseKbDoc`，正文不参与）。
 * **纯函数、零 I/O、浏览器安全** —— 迁移器、写口、单测、界面四方可直接驱动。
 *
 * 为什么不叫 validate 而是 audit：它**不改任何东西**（迁移与写口各按自己的表合并），
 * 只把「这份档有哪些名堂」读出来 —— 一份被人手改坏的任务书要能被人读出坏在哪一格，
 * 而不是整个被判死。
 */
export function auditTaskDocFields(
  meta: Record<string, unknown>,
  opts: { taskId?: string; checksDropped?: number } = {},
): TaskDocFieldAudit {
  const missing: TaskDocFieldAudit['missing'] = []
  const invalid: TaskDocFieldAudit['invalid'] = []
  const want = opts.taskId == null ? '' : String(opts.taskId).trim()

  for (const f of TASK_DOC_FIELDS_LIST) {
    const spec = TASK_DOC_FIELDS[f]
    // `from:'writer'` 的格（filename）**由写口从路径补，不接受调用方给** ——
    // 所以它「不在文档里」是正常形状，不是缺失。判它缺就是逼写口把路径信息塞进文档，
    // 那正是「同一件事两个来源时永远认路径那个」要避免的（且 parseKbDoc 明确丢弃文档里的 filename）。
    if (spec.from === 'writer') continue
    const has = Object.prototype.hasOwnProperty.call(meta, f) && meta[f] !== null && meta[f] !== ''
    if (!has) {
      // id 有特例：能从 taskId 推出来就不算缺（写口与迁移器都会补上）
      if (spec.required && !(f === 'id' && want)) missing.push({ field: f, why: spec.desc })
      continue
    }
    const v = meta[f]
    switch (spec.kind) {
      case 'id':
        if (!/^T-\d{1,4}[a-z]?$/.test(String(v))) {
          invalid.push({ field: f, got: String(v), why: '卡号形状不合法（要像 / b）' })
        } else if (want && String(v) !== want) {
          // 文件名与 id 打架：不是"格式错"，是两份事实 —— 点名让人定，不静默取一个
          invalid.push({ field: f, got: String(v), why: `与文件名 ${want}.md 指向不同一张卡` })
        }
        break
      case 'status':
        if (!(MOVE_COLUMNS as readonly string[]).includes(String(v))) {
          invalid.push({ field: f, got: String(v), why: `不是合法列之一（${MOVE_COLUMNS.join(' / ')}）` })
        }
        break
      case 'stringList':
        if (!Array.isArray(v)) invalid.push({ field: f, got: JSON.stringify(v), why: '要数组（列表型字段写成字符串就读不出这一格）' })
        break
      case 'checks':
        if (!Array.isArray(v)) invalid.push({ field: f, got: JSON.stringify(v), why: '判据要数组' })
        break
      case 'date':
        if (!DATE_RE.test(String(v))) invalid.push({ field: f, got: String(v), why: '日期要 YYYY-MM-DD' })
        break
      case 'text':
      case 'pathOnly':
        if (typeof v === 'object') invalid.push({ field: f, got: JSON.stringify(v), why: '要字符串' })
        break
    }
  }

  const known = new Set<string>(TASK_DOC_FIELDS_LIST)
  const extra = Object.keys(meta || {}).filter((k) => k && k !== 'body' && !known.has(k))
  return { fields: [...TASK_DOC_FIELDS_LIST], missing, invalid, extra, checksDropped: opts.checksDropped ?? 0 }
}

/** 域标签的**唯一形状**：`宪法-§2.11`（连字符，Obsidian 标签里 `-` 是普通字符而 `§` 不是 ——
 *  两者都合法，但同一条事实不许有两种写法：第一遍派生 `宪法§2.11`、第二遍又派生
 *  `宪法-§2.11`，标签面板上就是同一个章节出现两条，那正是「一份事实两处」的最小形态）。 */
export const TASK_DOMAIN_TAG_PREFIX = '宪法-§'

/** 从「依据」文本取宪法章节号（`CLAUDE.md §2.11、§2.8b` ⇒ `['2.11','2.8b']`）。取不着回空数组。 */
export function domainsOfBasis(basisText: unknown): string[] {
  const out: string[] = []
  for (const m of String(basisText ?? '').matchAll(/§\s*(\d+(?:\.\d+)*)/g)) {
    if (m[1] && !out.includes(m[1])) out.push(m[1])
  }
  return out
}

/** 派生 `tags`：从「依据」列的宪法章节号 + 域 + 里程碑派生（**不猜**——派生不出就空数组）。
 *  形状与 `kb-links.normalizeTag` 同口径（裸串、不带 #）。
 *  只处理**多段值**（数组）：`tags` 这一格按 Obsidian 形状是列表，一段值不是列表。 */
export function deriveTaskDocTags(meta: Record<string, unknown>, basisText: string): string[] {
  const out: string[] = []
  const push = (t: string) => {
    // `/` 与空白换成 `-`（标签里那俩是分隔符）；**中文间隔号 `·` 与全角标点保留** ——
    // Obsidian 标签允许它们，而把它们换成 `-` 会让「MS-卫生债 · 递减账归零」变成
    // `MS-卫生债-·-递减账归零` 那种读不出来的串（`·` 留着反而认得出来）。
    const s = String(t || '').trim().replace(/^#+/, '').replace(/[/\s]+/g, '-')
    if (s && !out.includes(s)) out.push(s)
  }
  for (const sec of domainsOfBasis(basisText)) push(`${TASK_DOMAIN_TAG_PREFIX}${sec}`)
  const dom = String(meta.domain || '').trim()
  if (dom) push(dom)
  const ms = String(meta.milestone || '').trim()
  if (ms) push(ms)
  return out
}

/** 一份新任务书的 frontmatter（新建时用；**不猜默认判据** —— `verify` 没给就不写这一格，
 *  写一条空的 `verify: []` 会让下游把「没声明」读成「声明了零条判据」，那是另一种撒谎）。 */
export function newTaskDocFields(input: { taskId: string; title?: string; milestone?: string }): Record<string, unknown> {
  const fields: Record<string, unknown> = { id: input.taskId, type: 'task', owner: 'global' }
  if (input.title) fields.title = String(input.title)
  if (input.milestone) fields.milestone = String(input.milestone)
  return fields
}

/* ───────────────────── 脊柱（spine）：任务书正文里"活"的节 ─────────────────────
 * frontmatter 管"账"（状态/指派/判据——机器口）；正文管"活"（你在卡里看见的
 * 计划与执行）。写语义三类不同，判据只一处（§0 硬规则 2）：
 *
 *   ① To-do（`SPINE_TODO_HEADING`）   计划清单；行式 `- [ ]`/`- [x]`。
 *      勾选数是看板的"还剩 N 步"读数（`countTodo`）；新增行 = 追加计划。
 *   ② 执行流（`SPINE_FLOW_HEADING`）  **追加式**（`appendFlowEntry`）：agent
 *      每真做了一件事就叠一行，**封顶 `SPINE_FLOW_MAX`（留最近 N 条）**。
 *      **不写"什么时间改了什么"式流水记录**——那是无限膨胀的 changelog；
 *      "最后修改"看 frontmatter `updated`（写口每次落盘刷，见 frontmatter
 *      该格 desc）。
 *   ③ 做法（`SPINE_PLAN_HEADING`）    **覆盖式**（`coverSection`）：只有"做得
 *      不好才改"；改=整体重写那一节。重要的不丢——判据住 frontmatter `verify`
 *      （patch 口，正文重写不碰），经验走 §2.16 `absorb` 进知识库。
 *
 * 纯函数、零 I/O、浏览器安全：正文的读/改/拼判据**只住这一份**。`writeTaskDoc`
 * （写口，Phase 2 接）、看板视图（Phase 3）、机器锁三方共读——谁也别在别处
 * 再抄一份正则。 */

export const SPINE_TODO_HEADING = '## To-do'
export const SPINE_FLOW_HEADING = '## 执行流'
export const SPINE_PLAN_HEADING = '## 做法'
export const SPINE_FLOW_MAX = 5

export interface TodoItem { done: boolean; text: string }
export interface TodoCount { done: number; total: number }
/** 执行流 append 的可选参数；`max` 缺省 = SPINE_FLOW_MAX（留最近 N 条）。
 *  一处定义，task-store 写口共读（§0 硬规则 2：同一份选项形状不许两边各抄）。 */
export interface FlowAppendOptions { max?: number }

const headingLineRe = (h: string) =>
  new RegExp(`^\\s*${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)
const isHeadingLine = (l: string): boolean => /^\s*#{1,6}\s/.test(l)

function bodyLinesOf(body: string): string[] {
  return String(body ?? '').replace(/\r\n/g, '\n').split('\n')
}

function sectionRange(lines: string[], heading: string): { start: number; end: number } | null {
  const re = headingLineRe(heading)
  const start = lines.findIndex((l) => re.test(l))
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (isHeadingLine(lines[i])) { end = i; break }
  }
  return { start, end }
}

/** 取某节标题行后的内容行（下一个 `#` 标题行截断）；无该节 = `headingFound:false`。
 *  列表行不是 `#` 起行，不会误截——`## To-do` 不会吃进 `## 执行流`。 */
export function sectionLinesOf(body: string, heading: string): { headingFound: boolean; lines: string[] } {
  const lines = bodyLinesOf(body)
  const r = sectionRange(lines, heading)
  if (!r) return { headingFound: false, lines: [] }
  return { headingFound: true, lines: lines.slice(r.start + 1, r.end) }
}

/** 重写某节内容（heading 行保留，只换它下面的内容行）；无该节则在末尾新建。
 *  返回改后正文（行尾用原 eol 还原；写口落盘会再按文件原 eol，这里给原样即可）。 */
function rewriteSection(body: string, heading: string, contentLines: string[]): string {
  const eol = String(body ?? '').includes('\r\n') ? '\r\n' : '\n'
  const lines = bodyLinesOf(body)
  const r = sectionRange(lines, heading)
  if (r) {
    lines.splice(r.start + 1, r.end - (r.start + 1), ...contentLines)
    return lines.join(eol)
  }
  // 末尾新建：清掉空尾，留一空行分隔，落标题+内容
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  lines.push('', heading, ...contentLines)
  return lines.join(eol)
}

/** 解析 To-do 节；`- [x]`/`- [ ]`（`*`/`+` 也认）的清单行入 `items`，
 *  其余（说明文字、非清单行）不进 —— 计数只算真清单行。 */
export function parseTodo(body: string): { items: TodoItem[]; count: TodoCount } {
  const todoRe = /^\s*[-*+]\s*\[([ xX])\]\s*(.*?)\s*$/
  const { lines } = sectionLinesOf(body, SPINE_TODO_HEADING)
  const items: TodoItem[] = []
  for (const l of lines) {
    const m = l.match(todoRe)
    if (!m || !m[2]) continue
    items.push({ done: /[xX]/.test(m[1]), text: m[2] })
  }
  const done = items.filter((i) => i.done).length
  return { items, count: { done, total: items.length } }
}

/** 看板"还剩 N 步"读数：勾选数 / 清单项数。 */
export function countTodo(body: string): TodoCount {
  return parseTodo(body).count
}

/** 执行流的行（trim、去空）；无该节 = 空数组。 */
export function parseFlow(body: string): string[] {
  const { lines } = sectionLinesOf(body, SPINE_FLOW_HEADING)
  return lines.map((l) => l.trim()).filter(Boolean)
}

/** 向执行流追加一行 + 封顶（留最近 `max` 条，新掉旧）。新行 trim 后为空则不落。
 *  返回改后正文 / 是否新增 / 掉了几条 / 当前条数。"新/旧"只按行序（末尾=最近），
 *  时间戳不在这节（`updated` 管"最后修改"）。 */
export function appendFlowEntry(body: string, entry: string, options: FlowAppendOptions = {}): { body: string; added: boolean; dropped: number; count: number } {
  const t = String(entry ?? '').replace(/^\s+|\s+$/g, '').replace(/\r\n?/g, ' ')
  const cur = parseFlow(body).length
  if (!t) return { body: String(body ?? ''), added: false, dropped: 0, count: cur }
  const max = Math.max(1, (typeof options.max === 'number' ? options.max : SPINE_FLOW_MAX))
  const before = parseFlow(body)
  const keep = [...before, t].slice(-max)
  const dropped = Math.max(0, before.length + 1 - max)
  const next = rewriteSection(body, SPINE_FLOW_HEADING, keep)
  return { body: next, added: true, dropped, count: keep.length }
}

/** 覆盖某节（heading + 内容）；无该节则新建。"覆盖"=只换这一节，其余正文全留。
 *  用在"做法"（做得不好才改、改即重写那节）。重要事实不在正文而在此被覆盖的节里
 *  —— 判据住 frontmatter `verify`、经验走 §2.16 absorb，故覆盖正文不丢重要事实。 */
export function coverSection(body: string, heading: string, content: string): { body: string; existed: boolean } {
  const { headingFound } = sectionLinesOf(body, heading)
  const lines = String(content ?? '').replace(/\r\n/g, '\n').split('\n')
  const next = rewriteSection(body, heading, lines)
  return { body: next, existed: headingFound }
}
