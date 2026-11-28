/**
 * lib/task-board.ts — 任务台（board.json）的**判据**（纯函数、零 I/O、浏览器安全）：卡片形状、合并判据、四态统计、愿景汇总、导出文本。
 * 权威源是 `.aziya/tasks/board.json`，同目录的 board.md 那张表由它导出（用户 2026-10-02 裁定「搬进结构化存储，AGENTS.md 变导出」）。
 * 1. **导出的仍是真 markdown 表格**（四列、状态口径不变），写行一律走 `draftRow()` 那一处消毒（换行、内嵌竖线）：换权威源不该顺手把账本的形状学换掉，`agents-ledger` / `task-ledger` 两把既有锁与图上的 `task/plan` 才仍一字不改成立。
 * 2. **合并不是覆盖，是三方对账**（`board.cards` 我方真相 / md 里现在的那些行，可能被人或并行会话直接改过 / `board.lastExportFp` 我上次写出去那段的指纹）：指纹相同 ⇒ 没人动过，board 说了算；不同 ⇒ **有人直接改了 md**，按卡号把 md 的值导进 board（md 赢那一格）再导出。
 *   **绝不能单向 dump**：那会在下一次导出时把别人刚追加的那行**静默抹掉** —— 那是本仓最贵的一类错（成因从来不是内容，是时机）。
 * 3. **删除只认显式的**：从 md 里删一行**不**等于删任务，下一次导出会把它带回来；要真删走界面/工具的 `removeCard`（记进 `deletedIds`）—— 一次误删/半截写不该变成不可逆的删除。
 * 4. **状态字符串照 AGENTS.md §2 的口径原样存**（`待办` / `进行中` / `完成（2026-10-02）` / `取消（原因）` / `部分完成…` / `待用户定…`），四态与三态都由 `statusKind` / `statusBucket` 现算，board 里不另存一份「列名」—— 那会变成第二个真相（改了状态忘了改列）。
 * 5. **看板拖动写的是状态列，且只写这一列**（`applyStatusMove` / `applyMoveUndo`，每一次都配一行可撤销的活动流水）：本仓既有口径是「图只产文本、
 *   改账要人或助手显式下笔」（AGENTS.md §5），而拖一张卡比「点一下编辑再点保存」更少一个反悔的机会 ⇒ 它必须①只碰状态列②当场留痕③留的那个痕能撤。
 */
import { draftRow, statusKind, statusBucket, KIND_LABELS, todoTextOf, stripLedgerMarks, type LedgerKind, type LedgerRow } from './task-ledger.ts'
// 分组（愿景 > 声明 > 派生）与四列的名字住在 `task-doc-spec.ts`：两块板块的读写边界与
// 「一张卡属于哪个大任务」都必须只有一处答案（§0 硬规则 2）。
import { groupOfCard, isMoveColumn, MOVE_COLUMNS, MOVE_COLUMNS_TEXT, type MoveColumn } from './task-doc-spec.ts'
import { stampMs } from '../../../src/core-time-stamp.ts'
/** 人生八维度（2026-11-16 用户裁定 · ）。唯一出处：Base rollup 分组、概览进度条、AI 拆解提示词都引这一份 */
export const LIFE_DOMAINS = ['财富', '事业', '学习', '家庭', '人脉', '休闲', '健康', '心灵'] as const
export type LifeDomain = (typeof LIFE_DOMAINS)[number]
/** 计划层级（人生规划的年→月→周→日树）；空串 = 普通任务（不在这棵树上） */
export const PLAN_LEVELS = ['year', 'month', 'week', 'day'] as const
export type PlanLevel = (typeof PLAN_LEVELS)[number]
/** 优先级档位与中文标签（TickTick 同款 0–3；读数侧用，不另写第二份） */
export const PRIORITY_LABELS: Record<number, string> = { 0: '无', 1: '低', 2: '中', 3: '高' }

/** 新列的归一化：枚举外的值一律落缺省（宁缺勿脏 —— 坏值留着会让读数假装它认识这个维度） */
function lifeDomainOf(v: unknown): string {
  return typeof v === 'string' && (LIFE_DOMAINS as readonly string[]).includes(v) ? v : ''
}
function planLevelOf(v: unknown): string {
  return typeof v === 'string' && (PLAN_LEVELS as readonly string[]).includes(v) ? v : ''
}
function priorityOf(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3 ? Math.round(v) : 0
}

/** 一张任务卡（board.json 的 `cards` 元素） */
export interface TaskCard {
  /** 账本 ID 形状：/ b */
  id: string
  task: string
  basis: string
  /** §2 的状态口径原文（见文件注第 4 条） */
  status: string
  /**
   * 短描述（用户 2026-10-02 卡片口径：「只需要简单的任务名和任务编号，以及大概 10 个中文字内的描述（不要抄）」）。
   *
   * 为什么是一个**写的字段**而不是把 `task` 截断显示：账里那张卡的名字实测中位 60 字、最长 2.7 万，
   * 截 10 个中文字出来的东西读不出是那张卡（「修复 V-4 …」vs「修复 V-4 引入的后端启动炸」是两件事），
   * 而他明确说了「不要抄」—— 抄就是拿截断冒充摘要。没写的格子由 `cardShortLabel` 如实标成截断，
   * 不假装那是一句摘要（§1.6：拿不到别说 0 的同一条）。
   *
   * 这一格**不进任务账**：那张表只有四列（ID / 任务 / 依据 / 状态），和 milestone / assignee / note 同类，
   * 是清单独有的列 ⇒ 三方对账时 md 里没有这一格，绝不允许被空串洗掉。
   */
  brief: string
  /** 大任务名（愿景里那一组）；空 = 由「依据」章节号派生（派生不是规划，界面上分开标） */
  milestone: string
  /** 计划指派（助手 id 或名字）；与「此刻真有人领着」（领取流水）是两件事 */
  assignee: string
  /** 备注/正文摘要（界面上的卡片描述位；施工图正文仍在 .aziya/tasks/<id>.md） */
  note: string
  /** 这条是谁写进来的（迁移来源，只作读数不作判据） */
  source: string
  /** 最后一次被改动的时刻（ISO 带 Z；没有就是迁移带过来的未知） */
  updatedAt: string
  /**
   * 人生维度（2026-11-16 用户裁定 · 人生规划 M1，）：八维度之一或空。
   * ⚠ 与 `domainOf` 派生的**工程域**（节点/工作流/数据落点那 9 组，按依据章节推）是两个概念、两套机制：
   * 这一格是**存的**（用户规划自己的人生维度），那一个是**算的**（仓库任务的分组读数）。命名分开就是为了让
   * 「第二个 domain」这种撞名混淆在代码里就挡住。
   */
  lifeDomain: string
  /** 必做置顶（人生规划的「必做事项」：无论何时都必须完成的那一档） */
  isMust: boolean
  /** 计划层级（year/month/week/day，人生规划的年→月→周→日树）；空 = 普通任务。
   *  ⚠ 不叫 `kind`：那名字已被状态档位（LedgerKind / 视图 kind）占用。 */
  planLevel: string
  /** RRULE 重复规则（存储形状照 TickTick 实测：`RRULE:FREQ=DAILY;INTERVAL=1`）；空 = 不重复 */
  repeatFlag: string
  /** 优先级 0–3（0 无 / 1 低 / 2 中 / 3 高，TickTick 同款语义） */
  priority: number
  /** 提醒时间（ISO 时刻或空） */
  remindTime: string
  /** 起始日期（ISO 日期/时刻或空；日历画法（）的落格依据之一） */
  startDate: string
  /** 到期日期（ISO 日期/时刻或空） */
  dueDate: string
  /** 子任务卡 id 串（TickTick childrenString 同款：空白分隔）；只存 id，层级真相在各自卡上 */
  children: string
}

export interface TaskBoard {
  version: number
  /** 卡片顺序 = 导出顺序（追加序；界面拖拽改序就改这里） */
  cards: TaskCard[]
  /** 显式删除过的卡号：导出时**不再**带出，且 md 里残留的同名行会被清掉 */
  deletedIds: string[]
  /**
   * 上一次导出写进任务账表格那段的**指纹**（长度 + FNV-1a）。三方对账要靠它分辨
   * 「有人直接改了表」与「没人动过」—— 没有这一格，导出就只能盲覆盖，而盲覆盖会抹掉
   * 别人刚追加的那一行（本仓最贵的一类错）。
   *
   * 为什么存指纹而不是存那段文本：那张表实测 700KB 级，把全文抄进 board.json 会让清单文件
   * 变成 1.5MB 的第二份全文（首版就是这么写的，跑一次迁移才看见体积不对）。
   * 而这里只需要「相等与否」，不需要 diff —— 所以是长度 + 一个非密码学哈希。
   * ⚠ 它**不是**安全边界（防的是误覆盖，不是伪造）；FNV-1a 32 位 + 长度双格，
   *   对「一次手工编辑」这种量级的改动足够，别拿它去判任何要签名验证的东西。
   */
  lastExportFp: string
  /**
   * 项目愿景（用户 2026-10-02 要的那一块）。
   * 一句话说清「这个项目要什么」，界面上挂在里程碑列表上方 —— **它是叙述不是判据**：
   * 不参与任何完成度计算（那些只由状态列算），所以不做解析、不猜语义。
   */
  vision: string
  /**
   * 「这一次对账没能把哪几行写进任务账」—— 刚被界面/工具改过、而任务账那边没落成的卡号。
   * 存在的理由是一条实测缺陷（2026-10-04 离盘实测）：整表指纹一旦对不上，`mdTouched` 为真，
   * 于是**每一行**都按任务账的旧值覆盖清单 —— 包括同一次调用里我刚替用户写进去的那一行。
   * 表现是「拖进进行中，松手弹回未完成」，而活动流水照落 ⇒ 一格两说（卡片 kind 是 doing、
   * 状态列原文是「待办」）。这里记下这些行，对账时它们以清单为准并继续尝试导出，导出成功即清空。
   * ⚠ 只记卡号不记内容：内容就在 `cards` 里（那才是权威源），再存一份就是第二份真相。
   */
  pendingExport: string[]
  updatedAt: string
}

const BOARD_VERSION = 1

/** 那段表的指纹（长度 + FNV-1a）。见 `TaskBoard.lastExportFp` 那条注释：只作变更探测，不是安全边界。 */
export function textFingerprint(text: string): string {
  const t = String(text || '')
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return 'len:' + String(t.length) + ':fnv:' + h.toString(16)
}

/** 截断标记那三个字（全仓只这一处字面量 —— 别处比对它时共读这个，不要各抄一份） */
const TRUNC_MARK = '（截断）'

/**
 * 长文本截断（**截断必须留标记**，`（截断）`这个说法全仓只这一处）。
 * 静默砍掉尾巴就是拿一份被改短的内容冒充用户写的那一份。
 * ⚠ 这一支只给**不进任务账的短字段**用（milestone / assignee / note / vision）；
 *   账本那三列走 `keepCell`，理由见那里。
 */
export function clampLen(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - TRUNC_MARK.length))}${TRUNC_MARK}`
}

const clamp = (v: unknown, max: number): string => {
  const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ').trim()
  return clampLen(s, max)
}

/**
 * 状态列的**干净口径**（用户 2026-10-05 裁定：清单只放枚举，散文/日期说明/星号都不进状态列）。
 * 与 §2 的口径同义，但这里是**机器可判定的硬形状**：枚举 + 可选单括号说明，
 * 不含 `*`（`**完成` 那类 markdown 粗体）也不含 `：`（`完成（…）：散文` 那类把竣工说明塞进状态列的写法）。
 * 允许 `完成（2026-09-27）` / `取消（原因）` / `部分完成（3/5）` / `待用户定（两件事）` / `已吸收（2026-10-06）` ——
 * 单括号说明是 §2 认可的，只是**括号外不能再挂散文**。
 *
 * `已吸收`（2026-10-06 用户裁定，宪法 §2.16）是第七个枚举：**完成且经验已提炼进归档**。
 * 它不是「取消」的别名 —— `archived` 那一档说的是「这事没做」，`absorbed` 说的是「做完了、也收进去了」。
 * 两者混用会让任务台把收尾的卡继续列进未完成堆（界面不说真话，§1.6）。
 */
export const STATUS_ENUMS = ['待办', '进行中', '完成', '已吸收', '部分完成', '取消', '待用户定'] as const
const STATUS_ENUM_RE = /^(待办|进行中|完成|已吸收|部分完成|取消|待用户定)/
// `已吸收` 排在 `完成` 之前：`完成（2026-10-05，已吸收）` 这类复合写法要归到已吸收那一档。
// 顺序反了它被 `完成` 抢先匹配，第五列永远是空的 —— 与 `statusKind` 的同款次序要求（§2.16 锁①会钉住）。
const CLEAN_STATUS_RE = /^(待办|进行中|完成|已吸收|部分完成|取消|待用户定)(\（[^）]*\）)?$/

export function isCleanStatus(s: unknown): boolean {
  const v = String(s ?? '').trim()
  if (!v || v.includes('*') || v.includes('：')) return false
  return CLEAN_STATUS_RE.test(v)
}

/**
 * 状态口径的**人话读法**，给四个写口的拒绝提示用。
 * 为什么要现算而不是手写：这份清单此前在四个 `rejected` 字符串里各抄一遍，
 * 而 §2.16 那轮加 `已吸收` 时只要漏改一处，界面就会指着一条它自己不认的口径拒人（§0 硬规则 2：
 * 同一事实只在一处定义 —— 枚举在 `STATUS_ENUMS`，读法由它派生）。
 */
export const STATUS_HINT = `待办 / 进行中 / 完成（日期） / 已吸收（日期） / 取消（原因） / 部分完成 / 待用户定`

export interface CleanStatusResult {
  /** 干净后的状态；null = 认不出枚举（需人工） */
  status: string | null
  /** 从脏状态里摘出来的散文（应搬去 note / 详情正文），无可摘则 null */
  note: string | null
  /** 相对原值是否需要改 */
  changed: boolean
}

/**
 * 把脏状态（**完成（日期）：散文 / 待办**完成（…）…）校准回干净枚举 + 摘出散文。
 * 纯函数、零 I/O，锁 `task-board-status-clean.test.ts` 驱动。
 * 边界：① 已经干净 ⇒ 不动；② 开头星号剥掉；③ `ENUM1**ENUM2` 取第二个枚举
 * （实测 `待办**完成` 那张本意是「原待办、现已完成」，取 完成）；④ 摘日期进括号；
 * ⑤ 摘括号后的 `：` 散文进 note；⑥ 认不出枚举 ⇒ status=null 交人工。
 */
export function cleanStatusValue(raw: unknown): CleanStatusResult {
  const s = String(raw ?? '').trim()
  if (isCleanStatus(s)) return { status: s, note: null, changed: false }
  const t = s.replace(/^\*+/, '')
  const twin = t.match(/^(待办|进行中|完成|已吸收|部分完成|取消|待用户定)\*\*(待办|进行中|完成|已吸收|部分完成|取消|待用户定)/)
  let enumWord: string
  let rest: string
  if (twin) {
    enumWord = twin[2]
    rest = t.slice(twin[0].length)
  } else {
    const m = t.match(STATUS_ENUM_RE)
    if (!m) return { status: null, note: s, changed: false }
    enumWord = m[1]
    rest = t.slice(m[0].length)
  }
  const dm = rest.match(/(\d{4}-\d{2}-\d{2})/)
  const date = dm ? dm[1] : null
  // 只有**日期那一格括号**是枚举的一部分（`完成（2026-10-19）`），剥掉它；其余括号一律是散文。
  // ⚠ 旧写法是 `（[^）]*）`：第一个 `）` 就收手，遇到嵌套（`部分完成（甲（乙）丙）`）
  // 就把「甲（乙」这段正文从状态里摘走、又搬不进 note —— 2026-10-30 实测跑一次 --write
  // 校正 5 张，其中 2 张因此少了开头一截。宁可让 note 里多留一层括号，也不许丢字。
  const prose = rest.replace(/^\s*（\s*\d{4}-\d{2}-\d{2}\s*）/, '').replace(/^[\s*：]*/, '').trim()
  const status = date ? `${enumWord}（${date}）` : enumWord
  return { status, note: prose || null, changed: true }
}

/** 短字段的上限（超出留标记） */
const LABEL_MAX = 120
/** 短描述的上限：他要「大概 10 个中文字」，那是**显示口径**（CSS 一行省略），存储这里给到 60 并留标记 —— 存 10 就把人写长的摘要悄悄剪掉了 */
export const BRIEF_MAX = 60
const NOTE_MAX = 20000
const VISION_MAX = 20000

/**
 * **账本三列原样存，不夹长度、不折行**。
 *
 * 第一版给 task 夹了 4000 字符，跑一次真迁移就把 AGENTS.md 里 83 张长卡各砍掉约 2KB
 * （实测指纹从 len:392627 掉到 len:221083 —— 一次同步吃掉 171KB 的账本正文，而且是
 * 拿「导出」的名义写回共享文档的）。这条判据不是我调出来的参数，是那次现场教我的：
 *  **权威源不许比视图短。** 清单既然被裁定为真相源，它就必须能逐字节装下整张表；
 *  界面要短句自有 `todoTextOf` 去截，存储层截断就是把「显示口径」当成「数据口径」。
 *  换行与竖线不用在这里处理 —— 写行的那一刻由 `draftRow` 统一消毒（一处消毒，两处各削一遍迟早不一样）。
 */
function keepCell(v: unknown): string {
  return String(v == null ? '' : v)
}

/** 项目愿景：保留换行（它是叙述，不是行内标签），只统一 CRLF 并在上限处留标记 */
export function visionText(v: unknown): string {
  return clampLen(String(v == null ? '' : v).replace(/\r\n/g, '\n'), VISION_MAX)
}

/** 卡片那一行的**显示口径**只这一处（清单板块、总任务台、锁三边共读；两处各写一份迟早不一样） */
export const CARD_LABEL_MAX = 14
export interface CardLabel {
  text: string
  /** `brief` = 有人写过短描述；`task` = 这是任务名截断，不是摘要 —— 界面必须把这个区别说出来 */
  from: 'brief' | 'task'
}

/**
 * 卡片上那一行短字。用户原话「任务名和任务编号，以及大概 10 个中文字内的描述（**不要抄**）」：
 *  - 写了 `brief` ⇒ 用它（他自己写的那句，界面上不再加工）；
 *  - 没写 ⇒ 只能拿任务名截，而**必须带「（截断）」标记并让界面标出「短描述没写」** ——
 *    静默截断就是把抄来的半句冒充成摘要（§1.6「没测到不许写成测到」的显示版）。
 * 任务名实测中位 60 字 ⇒ 14 格几乎永远落进第二支；这是「谁该补那句短描述」的读数，
 * 详情那一格补上 `brief` 就翻成第一种。
 * ⚠ 任务名先过 `todoTextOf` 那一份消毒再截：直接 `clampLen(原文)` 会把账里的 Markdown 记号原样上屏
 *   （满屏 `**`、`~~`），还吃掉 14 格的预算；同一句 To-do 在清单 TEXT 里早就是消毒过的，
 *   两处各读一份就是「屏上说的」依赖「账里怎么排的」。
 */
export function cardLabelOf(card: { task?: string; brief?: string }): CardLabel {
  const b = String(card.brief || '').trim()
  if (b) return { text: b, from: 'brief' }
  // 空任务列交回空串（界面那侧本来就写得出「这一格没写」）。不走 `todoTextOf` 的兜底句：
  // 那句是 15 字的占位话，被 14 格一夹就成了「（任务列为空 ——（截断）」—— 拿一句提示冒充被截的正文。
  const t = String(card.task || '').trim()
  if (!t) return { text: '', from: 'task' }
  return { text: clampLen(todoTextOf(t), CARD_LABEL_MAX), from: 'task' }
}

/**
 * 「没写短描述」那枚尾注（`docCardLine` 与任务详情标题共用这一处判据）。
 *
 * 标签里已经带「（截断）」时不再重复"截断"两个字 —— 上一版每一行都写成
 * 「[doing] WQ 因子研究…（截断）（没写短描述·任务名截断）」，同一个意思在一行里说两遍，
 * 用户 2026-10-04 的读感就是「废话多」。而**任务名短到没被截**的那些仍要说全：
 * 那种行里没有别的记号能替它说「这不是摘要，是没人写过短描述」。
 */
function briefNoteOf(label: CardLabel): string {
  if (label.from !== 'task') return ''
  return label.text.endsWith(TRUNC_MARK) ? '（没写短描述）' : '（没写短描述·任务名截断）'
}

/** 空表（读不到文件时的形状；**不是**「查过了、确实没有」—— 那由 source 分档说） */
export function emptyBoard(nowIso = ''): TaskBoard {
  return { version: BOARD_VERSION, cards: [], deletedIds: [], lastExportFp: '', vision: '', pendingExport: [], updatedAt: nowIso }
}

/** 一张卡是不是合法形状：id 像卡号且任务列非空（空任务列的卡在账上说不清是哪件事） */
function isCardShape(x: unknown): x is TaskCard {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false
  const o = x as Record<string, unknown>
  return typeof o.id === 'string' && /^T-\d{1,4}[a-z]?$/.test(o.id.trim()) && typeof o.task === 'string'
}

/**
 * 归一一份读到的 board 文档。坏条目**跳过并计数**（不整表清空 —— 那会把一份脏档
 * 放大成「所有任务都没了」），未知键丢掉不猜默认值。
 */
export function normalizeBoard(raw: unknown): { board: TaskBoard; dropped: number } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(o.cards) ? o.cards : []
  const cards: TaskCard[] = []
  let dropped = 0
  const seen = new Set<string>()
  for (const it of list) {
    if (!isCardShape(it)) { dropped++; continue }
    const id = String(it.id).trim()
    if (seen.has(id)) { dropped++; continue } // 同 id 两份：留第一份并点名（第二份说不清是哪件事）
    seen.add(id)
    cards.push({
      id,
      task: keepCell(it.task),
      basis: keepCell(it.basis),
      status: keepCell(it.status) || '待办',
      brief: clamp(it.brief, BRIEF_MAX),
      milestone: clamp(it.milestone, LABEL_MAX),
      assignee: clamp(it.assignee, LABEL_MAX),
      note: clamp(it.note, NOTE_MAX),
      source: clamp(it.source || 'board', 20),
      updatedAt: clamp(it.updatedAt, 40),
      // 新列：存量卡没这些键 ⇒ 全落缺省（改缺省不改存量；坏值落缺省不落原样）
      lifeDomain: lifeDomainOf(it.lifeDomain),
      isMust: it.isMust === true,
      planLevel: planLevelOf(it.planLevel),
      repeatFlag: clamp(it.repeatFlag, 200),
      priority: priorityOf(it.priority),
      remindTime: clamp(it.remindTime, 40),
      startDate: clamp(it.startDate, 40),
      dueDate: clamp(it.dueDate, 40),
      children: clamp(it.children, 4000),
    })
  }
  const deletedIds = Array.isArray(o.deletedIds) ? (o.deletedIds as unknown[]).map((d) => String(d || '').trim()).filter((d) => /^T-\d{1,4}[a-z]?$/.test(d)) : []
  return {
    board: {
      version: typeof o.version === 'number' ? o.version : BOARD_VERSION,
      cards,
      deletedIds: [...new Set(deletedIds)],
      lastExportFp: typeof o.lastExportFp === 'string' ? o.lastExportFp : (typeof o.lastExport === 'string' && o.lastExport ? textFingerprint(o.lastExport) : ''),
      vision: typeof o.vision === 'string' ? clamp(o.vision, 4000) : '',
      // 只留长得像卡号的那些：坏值直接丢（留着会让下一次对账去保护一张不存在的卡，
      // 而「保护一张不存在的卡」与「没保护」在这条链上说的是同一件没发生的事）
      pendingExport: Array.isArray(o.pendingExport)
        ? [...new Set((o.pendingExport as unknown[]).map((s) => String(s || '').trim()).filter((s) => /^T-\d{1,4}[a-z]?$/.test(s)))]
        : [],
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
    },
    dropped,
  }
}

/** 账本行 → 卡片（迁移与合并共用这一处，不在调用方各写一遍字段搬运） */
export function cardFromLedgerRow(row: LedgerRow, source = 'md'): TaskCard {
  return {
    id: row.id,
    task: String(row.task || '').trim(),
    basis: String(row.basis || '').trim(),
    status: String(row.status || '待办').trim(),
    // 短描述不从账本行猜：表里没有这一格，硬凑一句就是拿截断冒充摘要（见 TaskCard.brief 那条）
    brief: '',
    milestone: '',
    assignee: '',
    note: '',
    // 新列：任务账四列表不携带它们（与 brief/milestone 同类的清单独有列）——
    // md 合并回来的卡新列落缺省，真实值靠 mergeMdIntoBoard 的「值没变保留原字节」策略留在卡上
    lifeDomain: '',
    isMust: false,
    planLevel: '',
    repeatFlag: '',
    priority: 0,
    remindTime: '',
    startDate: '',
    dueDate: '',
    children: '',
    source,
    updatedAt: '',
  }
}

/** 卡片 → 账本行（导出用；`draftRow` 是唯一的写行消毒点） */
export function renderLedgerRow(card: TaskCard): string {
  return draftRow(card.id, card.task, card.basis, card.status)
}

/** 整表导出文本（不含前后空行）；它的**指纹**存进 `lastExportFp` 用于下次对账 */
export function renderLedgerRows(cards: TaskCard[]): string {
  return (cards || []).filter((c) => c && c.id).map(renderLedgerRow).join('\n')
}

export interface MergeResult {
  board: TaskBoard
  /** 从 md 导进来的卡号（board 里原本没有） */
  imported: string[]
  /** md 指纹与我记下的一致不上 ⇒ 有人直接改了 md，本轮按 md 覆盖 board 的那些卡号 */
  mdWins: string[]
  /** board 有、md 没有（且未被显式删除）⇒ 本轮导出会把它带回去 */
  restored: string[]
  /** md 里有、但被显式删除过 ⇒ 本轮导出会把它从表里拿掉 */
  droppedByDelete: string[]
  /** 任务列为空的行（账上说不清是哪件事，保留但不参与统计口径的判定） */
  blankTask: string[]
  /**
   * 被 `board.pendingExport` 保住的那些卡号：表整段被认成「有人改过」，而这几行是**我上次没写进
   *任务账的那一次改动** —— 让表的旧值把它们盖掉，就是把用户刚拖的那一步撤销掉（2026-10-04 实测的形状）。
   * 单独报出来，调用方才能说清「这一轮为什么没按表导这几行」而不是让人自己猜。
   */
  kept: string[]
}

/**
 * 三方对账（见文件注第 2 条）。**不写盘**：只算出新 board 与该说出口的变化，
 * 由 store 决定落不落（乐观锁在那一层）。
 *
 * @param board   我方读到的 board（可能不存在 ⇒ `emptyBoard()`）
 * @param mdRows  刚从任务账解析出的行（`parseLedger` 的产物）
 * @param mdTableText任务账里那段表格行的原文（本函数只比它的指纹与 `board.lastExportFp`，用来判「有人改过 md」）
 * @param opts.keep    **本轮调用刚改的那几张卡号** —— 见下面 `keep` 那段：整表指纹一对不上就逐行按表导，
 *                     而同一次写的是「先按表导、再把导完的样子导出」，晚一轮记就等于把用户刚拖的那一步
 *                     以"两边一致"的名义撤销掉（2026-10-04 离盘实测的读数就是这一种）。
 */
export function mergeMdIntoBoard(
  board: TaskBoard, mdRows: LedgerRow[], mdTableText: string, nowIso = '', opts: { keep?: Iterable<string> } = {},
): MergeResult {
  const cards = [...(board.cards || [])]
  const byId = new Map(cards.map((c) => [c.id, c]))
  const deleted = new Set(board.deletedIds || [])
  const res: MergeResult = { board, imported: [], mdWins: [], restored: [], droppedByDelete: [], blankTask: [], kept: [] }

  // ① 有人直接改了 md？（md 现文的指纹 ≠ 我上次写出去的那段的指纹）
  const mdTouched = textFingerprint(mdTableText || '') !== (board.lastExportFp || '')
  // 保住的那些 = 上次没落成任务账的 + 本轮刚写的：表再"新"也不许把它们盖掉（它们就是用户刚做的那一步）
  const keep = new Set([...(board.pendingExport || []), ...(opts.keep || [])])

  for (const r of mdRows || []) {
    if (!r || !r.id) continue
    if (deleted.has(r.id)) { res.droppedByDelete.push(r.id); continue }
    const mine = byId.get(r.id)
    if (!mine) {
      const c = cardFromLedgerRow(r, 'md')
      cards.push(c)
      byId.set(r.id, c)
      res.imported.push(r.id)
      if (!c.task.trim()) res.blankTask.push(r.id)
      continue
    }
    if (!mdTouched) continue // 没人动过 md ⇒ board 说了算
    // 上一次没落成任务账的那几行以清单为准（它们就是刚做的那一步），但要把它们记进 `kept`
    // 让调用方说得出「为什么这一行没按表导」而不是悄悄偏袒一边。
    if (keep.has(r.id)) { res.kept.push(r.id); continue }
    // md 赢：只覆盖**账本四列**能表达的那三格；milestone/assignee/note 是 board 独有的列，
    // md 里根本没有这一格，拿空串去覆盖就是「导出把 board 的字段洗掉」——那是导出毁权威源。
    const changed = mine.task !== r.task || mine.basis !== r.basis || mine.status !== r.status
    if (changed) {
      mine.task = String(r.task || '').trim()
      mine.basis = String(r.basis || '').trim()
      mine.status = String(r.status || '待办').trim()
      mine.updatedAt = nowIso || mine.updatedAt
      res.mdWins.push(r.id)
      if (!mine.task) res.blankTask.push(r.id)
    }
  }

  // ② board 有、md 没有 ⇒ 不是「被删了」，是 md 掉行（半截写 / 别人手工删 / 导出没跑完）
  const mdIds = new Set((mdRows || []).map((r) => r.id))
  for (const c of cards) {
    if (!mdIds.has(c.id) && !deleted.has(c.id)) res.restored.push(c.id)
  }

  res.board = { ...board, cards, updatedAt: nowIso || board.updatedAt }
  return res
}

/**
 * 就地改一张卡（界面与工具共读这一处）。
 * 返回**新数组**（不原地改：调用方要能把「改前 / 改后」两份都拿出来报给用户，
 * 而原地改会让 before 变成同一个对象的别名 —— 那是「说不出改了什么」的经典成因）。
 */
export interface CardPatch {
  task?: string
  basis?: string
  brief?: string
  milestone?: string
  assignee?: string
  note?: string
  /** 新列（edit 可改；枚举外值落缺省，判据同 normalizeBoard） */
  lifeDomain?: string
  isMust?: boolean
  planLevel?: string
  repeatFlag?: string
  priority?: number
  remindTime?: string
  startDate?: string
  dueDate?: string
  children?: string
}

/**
 * 就地改一张卡（详情板块与 `task_update` 工具共读这一处）。
 * 返回**新数组**（不原地改：调用方要能把「改前 / 改后」两份都拿出来报给用户，
 * 而原地改会让 before 变成同一个对象的别名 —— 那是「说不出改了什么」的经典成因）。
 *
 * **`status` 不在可改字段里**（用户 2026-10-02 的拆分口径：状态归清单板块那一列，其余归详情板块），
 * 且这里点名拒而不是静默丢：静默丢会让调用方以为改了。指路的那一句是本函数唯一允许的出口。
 */
export function applyCardEdit(board: TaskBoard, id: string, patch: CardPatch & { status?: string }, nowIso = ''): { before: TaskCard | null; after: TaskCard | null; cards: TaskCard[]; rejected: string } {
  const target = String(id || '').trim()
  const idx = board.cards.findIndex((c) => c.id === target)
  if (idx < 0) return { before: null, after: null, cards: board.cards, rejected: `账上没有这张卡：${target || '（没给 id）'}` }
  const before = board.cards[idx]
  if (patch.status !== undefined) {
    return { before, after: null, cards: board.cards, rejected: '状态列不走这一格 —— 它是清单板块那一列的读数，只有 `move` 会同时落一行活动流水（谁在做 / 从几点开始 / 可撤销 都从那条流水算）。改状态请拖那一列，或调 /api/tasks/board/move' }
  }
  // 空 patch 拒：不改任何一格却走一遍「写清单 + 重导出任务账」，做出的是一次没有人要求的改动
  // （而调用方拿到的是 ok:true —— 那就是把「什么都没做」报成「做完了」）。
  const KEYS: (keyof CardPatch)[] = ['task', 'basis', 'brief', 'milestone', 'assignee', 'note', 'lifeDomain', 'isMust', 'planLevel', 'repeatFlag', 'priority', 'remindTime', 'startDate', 'dueDate', 'children']
  if (!KEYS.some((k) => patch[k] !== undefined)) {
    return { before, after: null, cards: board.cards, rejected: 'edit 至少要改一格（task / basis / brief / milestone / assignee / note / lifeDomain / isMust / planLevel / repeatFlag / priority / remindTime / startDate / dueDate / children）—— 空的改动我不写盘；状态列见上面那句指路' }
  }
  const next: TaskCard = {
    ...before,
    task: patch.task === undefined ? before.task : keepCell(patch.task),
    basis: patch.basis === undefined ? before.basis : keepCell(patch.basis),
    brief: patch.brief === undefined ? before.brief : clamp(patch.brief, BRIEF_MAX),
    milestone: patch.milestone === undefined ? before.milestone : clamp(patch.milestone, LABEL_MAX),
    assignee: patch.assignee === undefined ? before.assignee : clamp(patch.assignee, LABEL_MAX),
    note: patch.note === undefined ? before.note : clamp(patch.note, NOTE_MAX),
    lifeDomain: patch.lifeDomain === undefined ? before.lifeDomain : lifeDomainOf(patch.lifeDomain),
    isMust: patch.isMust === undefined ? before.isMust : patch.isMust === true,
    planLevel: patch.planLevel === undefined ? before.planLevel : planLevelOf(patch.planLevel),
    repeatFlag: patch.repeatFlag === undefined ? before.repeatFlag : clamp(patch.repeatFlag, 200),
    priority: patch.priority === undefined ? before.priority : priorityOf(patch.priority),
    remindTime: patch.remindTime === undefined ? before.remindTime : clamp(patch.remindTime, 40),
    startDate: patch.startDate === undefined ? before.startDate : clamp(patch.startDate, 40),
    dueDate: patch.dueDate === undefined ? before.dueDate : clamp(patch.dueDate, 40),
    children: patch.children === undefined ? before.children : clamp(patch.children, 4000),
    source: 'board',
    updatedAt: nowIso,
  }
  if (!next.task.trim()) return { before, after: null, cards: board.cards, rejected: '任务列不能清空 —— 那一格的用途就是说清要做什么' }
  if (!next.status.trim()) return { before, after: null, cards: board.cards, rejected: `状态列当前是空的（§2 的口径：${STATUS_HINT}）—— 要补它请走 move 那一列` }
  const cards = board.cards.map((c, i) => (i === idx ? next : c))
  return { before, after: next, cards, rejected: '' }
}

/** 账上最大 T-xx + 1（两位起）。后缀字母（b 那一型）不参与算号，与任务详情那一屏一致。 */
export function nextCardId(board: TaskBoard): string {
  const nums = board.cards
    .map((c) => Number(/^T-(\d{1,4})[a-z]?$/.exec(String(c.id || ''))?.[1]))
    .filter((n) => Number.isFinite(n))
  return `T-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0')}`
}

/** 新增一张卡（id 已存在 ⇒ 拒，不静默覆盖别人的账）。
 *  id **可以不给**：不给就由账上现算（`nextCardId`）。这一条是给「手上没有全账的那一屏」准备的 ——
 *  Base 看板新增一张卡时它只看得到筛出来的那几十行，拿可见行算 max 会撞号；
 *  号这件事的真相源是账本，所以算号也在读账的那一处。给了就照给的用（任务详情那一屏要先把号摆出来）。 */
export function applyCardAdd(board: TaskBoard, card: Partial<TaskCard> & { id: string; task: string }, nowIso = ''): { before: null; after: TaskCard | null; cards: TaskCard[]; rejected: string } {
  const id = String(card.id || '').trim() || nextCardId(board)
  if (!/^T-\d{1,4}[a-z]?$/.test(id)) return { before: null, after: null, cards: board.cards, rejected: `卡号形状不对（要像 / b）：${id || '（没给）'}` }
  if (board.cards.some((c) => c.id === id)) return { before: null, after: null, cards: board.cards, rejected: `账上已有 ${id} —— 要改它走 edit，不许拿新增覆盖一张在做的卡` }
  if (!String(card.task || '').trim()) return { before: null, after: null, cards: board.cards, rejected: '新卡的任务列不能空' }
  const rawStatus = keepCell(card.status) || '待办'
  // 🔴 状态列硬墙（用户 2026-10-05）：新增卡的状态也必须是干净枚举，不允许 ** / 散文混进来
  if (!isCleanStatus(rawStatus)) {
    return { before: null, after: null, cards: board.cards, rejected: `新卡状态「${rawStatus}」不合 §2 口径（${STATUS_HINT}）` }
  }
  const next: TaskCard = {
    id,
    task: keepCell(card.task),
    basis: keepCell(card.basis || '用户 2026-10-02 口头新增'),
    status: rawStatus,
    brief: clamp(card.brief, BRIEF_MAX),
    milestone: clamp(card.milestone, LABEL_MAX),
    assignee: clamp(card.assignee, LABEL_MAX),
    note: clamp(card.note, NOTE_MAX),
    lifeDomain: lifeDomainOf(card.lifeDomain),
    isMust: card.isMust === true,
    planLevel: planLevelOf(card.planLevel),
    repeatFlag: clamp(card.repeatFlag, 200),
    priority: priorityOf(card.priority),
    remindTime: clamp(card.remindTime, 40),
    startDate: clamp(card.startDate, 40),
    dueDate: clamp(card.dueDate, 40),
    children: clamp(card.children, 4000),
    source: 'board',
    updatedAt: nowIso,
  }
  return { before: null, after: next, cards: [...board.cards, next], rejected: '' }
}

/** 显式删除（记进 deletedIds；下一次导出会把这一行从 md 里拿掉） */
export function applyCardRemove(board: TaskBoard, id: string): { before: TaskCard | null; cards: TaskCard[]; deletedIds: string[]; rejected: string } {
  const target = String(id || '').trim()
  const hit = board.cards.find((c) => c.id === target)
  if (!hit) return { before: null, cards: board.cards, deletedIds: board.deletedIds, rejected: `要删的卡不在账上：${target || '（没给 id）'}` }
  return {
    before: hit,
    cards: board.cards.filter((c) => c.id !== target),
    deletedIds: [...new Set([...(board.deletedIds || []), target])],
    rejected: '',
  }
}

/** 四态计数（任务台四列头上那个数） */
export function kindCounts(cards: TaskCard[]): Record<LedgerKind, number> {
  // 初始值必须列全五档：`Record<LedgerKind, number>` 是编译期护栏（§2.16 加 absorbed 时它当场报红）。
  const out: Record<LedgerKind, number> = { todo: 0, doing: 0, done: 0, absorbed: 0, archived: 0 }
  for (const c of cards || []) out[statusKind(c.status)] += 1
  return out
}

/** 愿景里的一组（大任务）：愿景文档成员 > board 的 `milestone` > 依据章节派生（三级回落见 `groupOfCard`） */
export interface BoardMilestone {
  name: string
  from: 'vision' | 'board' | 'domain'
  /** 分组来自哪份愿景档（`vision-*` 的 id）；非愿景分组为空串 */
  visionId: string
  /**
   * 这一组的一句话目标 —— **只有来自愿景文档的那一组才有**（`vision-<id>.md` 的正文）。
   * 里程碑卡片上那一格为什么不许拿组名或域名字凑：那是把「我不知道它的目标」说成
   * 「它的目标就叫这个」，而卡片是给人判断要不要往里塞活看的（§1.6）。没有就整格不出现。
   */
  desc: string
  total: number
  done: number
  open: number
  /** 「按整体推进，最终完成后即完成一个里程碑」：一组里一张不剩才算完成 */
  complete: boolean
  percent: number
  ids: string[]
  /**
   * 这一筛**覆盖了整组**吗（只在带 `scope` 的读数里出现）。
   * 上游清单筛掉半组时，剩下的那几张全是已完成 ⇒ 按子集算会得到「整组完成」，
   * 而真相是「这一筛看不到还没做完的那几张」。没覆盖就不许判整组完成（§1.6），
   * 所以这里连同 `fullTotal` 一起交回，界面上那句要说得出口。
   */
  covered?: boolean
  /** 全账里这一组有几张（带 scope 的读数才有；未覆盖时用来写「这一筛只看到 3/9 张」） */
  fullTotal?: number
}

/**
 * 分组计数。`domainOfCard` 由调用方注入（`task-ledger.domainOf` 要吃 `LedgerRow`，
 * 而这个叶子只拿得到卡 —— 把注入点留给调用方比在叶子造一份"依据怎么切"的判据好，
 * 那判据在 `task-ledger.ts` 已经有一处了）。
 *
 * `ambiguous` 出参：被**两份**愿景同时列为成员的卡号。它们只会被算进第一组（否则两条进度条
 * 都虚高），但这件事必须说得出 —— 用户看到"A 组 3/5、B 组 2/5"而其中一张其实是同一张卡，
 * 就会照着这个数决定先做哪一组。
 */
export function boardMilestones(
  cards: TaskCard[],
  domainOfCard: (card: TaskCard) => string,
  visions: readonly { id: string; title: string; goal?: string; tasks: readonly string[] }[] = [],
  ambiguous: string[] = [],
): BoardMilestone[] {
  const groups = new Map<string, { from: BoardMilestone['from']; visionId: string; ids: string[] }>()
  for (const c of cards || []) {
    const g = groupOfCard(c, visions, domainOfCard, ambiguous)
    if (!groups.has(g.name)) groups.set(g.name, { from: g.from, visionId: g.visionId, ids: [] })
    groups.get(g.name)!.ids.push(c.id)
    // 同组里只要有一张拿到更靠上的出处，这组就按那个出处标（名字与出处比"谁先进组"重要）
    const rank = { vision: 0, board: 1, domain: 2 } as const
    if (rank[g.from] < rank[groups.get(g.name)!.from]) {
      groups.get(g.name)!.from = g.from
      if (g.visionId) groups.get(g.name)!.visionId = g.visionId
    }
  }
  const byId = new Map((cards || []).map((c) => [c.id, c]))
  const out: BoardMilestone[] = []
  for (const [name, g] of groups) {
    const list = g.ids.map((id) => byId.get(id)!).filter(Boolean)
    const done = list.filter((c) => statusBucket(c.status) === 'done').length
    const total = list.length
    out.push({
      name,
      from: g.from,
      visionId: g.visionId,
      // 目标只在「这组真来自一份愿景文档」时才有；派生出来的组没有这句话，卡片也就不摆这一格
      desc: g.visionId ? (visions.find((x) => x.id === g.visionId)?.goal || '') : '',
      total,
      done,
      open: total - done,
      complete: total > 0 && total - done === 0,
      percent: total ? Math.round((done / total) * 100) : 0,
      ids: g.ids,
    })
  }
  // 没做完的排前面（愿景是给推进看的，不是给已完成列表装饰的）
  return out.sort((a, b) => Number(a.complete) - Number(b.complete) || b.total - a.total || a.name.localeCompare(b.name))
}

export { KIND_LABELS }

/* ───────────────────────── 谁在做 / 撤销（活动流水 → 卡片） ───────────────────────── */

/** 活动流水里的一条（形状刻意自定：本文件是浏览器安全的叶子，不 import `src/mock` 的任何东西） */
export interface BoardMoveLike {
  moveId: string
  taskId: string
  agentId: string
  agentName?: string
  at: string
  expiresAt: string
  /** claim / drag / undo —— 界面要说清「她领的」还是「有人拖进来的」 */
  kind: string
  from: string
  to: string
  fromStatus: string
  toStatus: string
  reason?: string
  undoOf?: string
}

/** 一张卡此刻的有效持有人（`at` = 从几点开始，用户要的那句「进行中是活的」） */
export interface BoardHolder {
  moveId: string
  agentId: string
  agentName: string
  at: string
  expiresAt: string
  kind: string
  /**
   * 那条流水写进状态列的原文 —— 「进行到哪」最硬的读数就是它本身。账上那一格允许写带进度的话
   * （§2 的「部分完成（3/5 条判据过了）」就是这一类），板块只报「她在做 T-xx」等于把这句话扔掉。
   */
  toStatus: string
  /** 那次挪动留下的因由（没有就是没有，界面不许替它编一句） */
  reason: string
}

/**
 * 「这张卡此刻谁拿着、从几点开始」—— 从活动流水现算，**不在任何文档里另写一份负责人**。
 *
 * 三条判据（全仓只这一处，界面与图上板块共读它）：
 *  ① 同 id 取**末条**（append-only 流水的标准读法）；
 *  ② 末条必须**把这张卡放进「进行中」**（`to==='doing'`）—— 一条「拖去已完成」的动作同样是这条卡
 *     的最新动作，不判这一条就会在已完成列里挂一个持有人；
 *  ③ 到期时刻为空 = **不过期**（人拖进进行中是一次指派，不是一个会崩的进程）；有值就比，
 *     **过期即无人** —— 过期了还写「X 在做」就是把一次已结束的动作说成仍在进行，而用户会因此
 *     不去接这张卡（§1.6；时间比较走 `stampMs` 单点，无 Z 的历史串按 UTC 解释）。
 */
export function holdersFromMoves(moves: BoardMoveLike[], nowMs: number): Record<string, BoardHolder> {
  const latest: Record<string, BoardMoveLike> = {}
  for (const c of moves || []) {
    if (!c || typeof c.taskId !== 'string' || !c.taskId) continue
    latest[c.taskId] = c
  }
  const out: Record<string, BoardHolder> = {}
  for (const [taskId, c] of Object.entries(latest)) {
    if (c.to !== 'doing') continue
    if (String(c.expiresAt || '').trim() && stampMs(c.expiresAt) <= nowMs) continue
    out[taskId] = {
      moveId: String(c.moveId || ''),
      agentId: String(c.agentId || ''),
      agentName: String(c.agentName || ''),
      at: String(c.at || ''),
      expiresAt: String(c.expiresAt || ''),
      kind: String(c.kind || ''),
      // 那两格没写就是没写 —— 交空串，界面有自己的一句实话要说（不猜一句「正在做」摆在那儿）
      toStatus: String(c.toStatus || ''),
      reason: String(c.reason || ''),
    }
  }
  return out
}

/** 每张卡最后一条活动流水（撤销按钮与「上次谁挪的」都读这个；没有被挪过 = 没有这一格） */
export function latestMovePerCard(moves: BoardMoveLike[]): Record<string, BoardMoveLike> {
  const out: Record<string, BoardMoveLike> = {}
  for (const m of moves || []) {
    if (!m || typeof m.taskId !== 'string' || !m.taskId) continue
    out[m.taskId] = m
  }
  return out
}

/* ───────────────────────── 拖动 = 只写状态列 ───────────────────────── */

/**
 * 拖动写进状态列的那一格文本（**仅限**状态列那条规矩的实现点）。五列各有规范写法，两列要带附属信息：
 *  - `done` ⇒ `完成（YYYY-MM-DD）`（§2 要求回填日期，To-do 那个勾由它算）；日期只由服务端这一刻给 —— 界面传日期 = 让每个客户端自己报一个"今天"。
 *  - `archived` ⇒ `取消（原因）`：**没给原因就拒**，程序替人编原因就是把一句假话签在别人的账上。
 *  - `absorbed` ⇒ `已吸收（YYYY-MM-DD）`（§2.16 第五态），日期同 `done`。⚠ **界面「已归档」那一列落的就是这一档**（`dropKindFor('archived')` = `absorbed`：拖进去是"收进经验"，不是"这事没做"）。
 *  - `doing` ⇒ `进行中`（§2 原文，不带日期）；`todo` ⇒ `待办`，但「部分完成 / 待用户定 …」这类仍在未完成列的写法**保持原文不动**（拖一列不等于改掉人家的措辞；只有跨列才改写）。
 * ⚠ 加一列必须改两处，而第二处不会报警（离盘彩排实测）：if 链漏一档时，兜底行的报错文本是从 `MOVE_COLUMNS` 拼出来的
 * ⇒ 一边拒人一边说它合法，只有走列式调用才看得见（给 `statusText` 自由文本那条支不经过这里）。
 * 护栏 = `task-archive-absorb.test.ts` 的往返锁：对每一档做 statusForColumn → statusKind，漏一档当场红。
 */
export function statusForColumn(col: string, opts: { reason?: string; today?: string } = {}): { status: string; rejected: string } {
  if (col === 'doing') return { status: '进行中', rejected: '' }
  if (col === 'done') {
    const day = String(opts.today || '').trim()
    return { status: day ? `完成（${day}）` : '完成', rejected: '' }
  }
  // `absorbed` 排在 `archived` 之前：两档各自独立（这里的顺序不影响判定结果），
  // 但界面那一列会有两个键进来（`dropKindFor('archived')` 主动把「已归档」译作 absorbed），
  // 放在 `todo` 兜底之前是为了让读代码的人一眼看到**五档都在**，不会以为只有四列。
  if (col === 'absorbed') {
    const day = String(opts.today || '').trim()
    return { status: day ? `已吸收（${day}）` : '已吸收', rejected: '' }
  }
  if (col === 'archived') {
    const why = String(opts.reason || '').trim().replace(/\s*\r?\n\s*/g, ' ')
    if (!why) return { status: '', rejected: '拖进「已归档」要写原因（§2：取消必须写原因）—— 我不替你编一句"归档于今天"，那句话签在你的账上就是假话' }
    return { status: `取消（${why}）`, rejected: '' }
  }
  if (col === 'todo') return { status: '待办', rejected: '' }
  return { status: '', rejected: `不认识的列「${col || '（没给）'}」—— 合法: ${MOVE_COLUMNS.join(' / ')}` }
}

/**
 * 一次拖动的结果。**被拒的那一支刻意不带 `from`/`to`**：一次没发生的移动没有列位，
 * 拿空串占位就是让存储层去写一行说不清「从哪列挪到哪列」的流水 —— 那种行既撤不了，
 * 也读不出「谁在做、从几点开始」。（与其让类型里躺着一个永远不会合法的空串，
 * 不如让调用方必须先处理拒的那一支。）
 */
export type MoveOutcome =
  | { ok: false; rejected: string; cards: TaskCard[]; before: TaskCard | null }
  | { ok: true; cards: TaskCard[]; before: TaskCard; after: TaskCard; from: MoveColumn; to: MoveColumn;
    /**
     * 「状态列一个字没改，只落了『谁在做』那一行」—— 同列重新认领（见 `allowSameColumn`）。
     * 调用方要拿它说清这次改的是流水不是账，否则界面上一句「已改到进行中」就是在撒谎（没改过）。
     */
    reclaim?: boolean }

/**
 * 写状态列 = **状态列唯一的写口**（清单板块的拖动与详情板块的「状态」那一格都走这里）。
 *
 * 刻意不接 patch：任何别的字段（task / assignee / note…）都该在路由那一层被点名拒，
 * 走到这里就已经是"只改状态"了 —— 这一处签名就是那条边界的技术表达。
 *
 * 为什么"自由文本的状态"也必须走这一口而不是走 edit：一旦 edit 也能写状态，就会多出一条
 * **改了而流水不知道**的路径 —— 那张卡被拖进过「进行中」，随后有人在编辑口把状态改成「待办」，
 * 「谁在做」那一格会继续挂着人名（流水里最后一条仍是 doing），而账上写着另一句话。
 * 一个写口 + 一行流水，就没有这种分叉。
 *
 * `statusText` 与 `to` 的关系（两条都给且互相打架 ⇒ 拒，不替调用方挑一列）：
 *  - 只给 `to` ⇒ 写这一列的规范文本（见 `statusForColumn`）。
 *  - 给 `statusText` ⇒ 列位**由那一格自己算**（`statusKind`，所以 `部分完成（3/5）` 属未完成列）；
 *    同时给了 `to` 就必须一致。这样 §2 那些带说明的状态写法（部分完成 / 待用户定 / 取消（原因））
 *    仍可原样进账，而列、流水、界面三处说的是同一件事。
 */
export function applyStatusMove(
  board: TaskBoard,
  id: string,
  opts: {
    to?: unknown; statusText?: unknown; reason?: string; today?: string; nowIso?: string
    /**
     * 这张卡**此刻**在谁名下（由存储层从活动流水算，见 `holdersFromMoves`；没人拿就交空串）。
     * 只用于「同列重新认领」的放行判定 —— 判据不放这儿就没别处可放：界面那一格、
     * 撤销的去重、这里的放行必须算的是同一个人，各写一份迟早打架。
     */
    holderId?: string
    /** 发起这次挪动的人（空串在存储层就被拒了，到这里一定有值） */
    actorId?: string
  } = {},
): MoveOutcome {
  const rejected = (msg: string, before: TaskCard | null = null): MoveOutcome => ({ ok: false, rejected: msg, cards: board.cards, before })
  const freeText = String(opts.statusText ?? '').trim()
  // 🔴 状态列硬墙（用户 2026-10-05）：自由文本必须合 §2 干净口径（枚举 + 可选单括号说明，
  // 不含 ** 与散文）。脏值一律拒，并指路把说明放进「备注 / 依据」—— 不让列表重新臃肿。
  if (freeText && !isCleanStatus(freeText)) {
    return rejected(
      `状态文本「${freeText}」不合 §2 口径（${STATUS_HINT}，不含 ** 与散文）`
      + '—— 说明请放进「备注 / 依据」，不要塞进状态列',
    )
  }
  // `to` 缺省时才用状态文本反推列；反推这一支单独成变量，免得下面的措辞里出现「空列名」
  const derived: MoveColumn | null = freeText ? statusKind(freeText) : null
  const givenTo = opts.to === undefined || opts.to === null || String(opts.to).trim() === '' ? '' : String(opts.to).trim()
  const toRaw = givenTo || (derived || '')
  if (!isMoveColumn(toRaw)) {
    return rejected(`没有要写进状态列的内容 —— 给一个列名（合法: ${MOVE_COLUMNS.join(' / ')}），或给一句 §2 口径的状态文本${freeText ? `（你写的「${freeText}」我按 §2 算不出该落哪一列）` : ''}`)
  }
  const to = toRaw
  if (freeText && derived && derived !== to) {
    return rejected(`你给的列是「${MOVE_COLUMNS_TEXT[to]}」，而状态文本「${freeText}」按 §2 的口径属于「${MOVE_COLUMNS_TEXT[derived]}」—— 两句话说的是两列，我不替你挑一列写进账上`)
  }
  const target = String(id || '').trim()
  const idx = board.cards.findIndex((c) => c.id === target)
  if (idx < 0) return rejected(`账上没有这张卡：${target || '（没给 id）'}`)
  const before = board.cards[idx]
  const from = statusKind(before.status)
  const want = freeText ? { status: freeText, rejected: '' } : statusForColumn(to, opts)
  if (!want.status) return rejected(want.rejected || `状态列不能清空（§2 的口径：${STATUS_HINT}）`, before)
  // **同列挪动一律不重写状态原文**（原先只对 `todo` 这么判，实测漏了两格：把一张写着
  // 「完成（2026-09-26）」的卡拖回已完成列，会被换成规范文本「完成」—— §2 要求完成带日期，
  // 那一格的日期是这条记录唯一的回填凭据，被"挪一下"抹掉就是替人改账；「取消（原因）」同理）。
  // 同列且没给状态文本 ⇒ 这次动作没有可写的东西，走到下面要么按「重新认领」放行、要么点名拒。
  const nextStatus = !freeText && from === to ? before.status : want.status
  if (nextStatus === before.status) {
    // **同列重新认领**：卡还写着「进行中」而那条持有已经没了（过期 / 从来没记名 / 换了个人来拿）——
    // 2026-10-04 离盘实测：这条路上原来的回答是「没有要改的东西，我不写盘也不落流水」，于是
    // ①「默认没人认领时让某位助手去接管」根本走不通，② 上一次的撤销也永远发不出去（它要那条流水）。
    // 状态列确实没什么可写的，但「谁在做」这一格要变 —— 那正是活动流水的职责，所以放行且不写账。
    // 判据收窄到「只往 doing 列重新认领」：往已完成/归档列做同列挪仍是空动作，放开就是允许刷流水。
    const holder = String(opts.holderId || '').trim()
    const actor = String(opts.actorId || '').trim()
    if (to === 'doing' && holder !== actor) {
      return { ok: true, cards: board.cards, before, after: before, from, to, reclaim: true }
    }
    return rejected(
      holder && holder === actor
        ? `这张卡此刻就在你名下（状态列写着「${before.status}」，持有还没到期）—— 重复领取不写盘也不落流水`
        : `这张卡已经在「${MOVE_COLUMNS_TEXT[to]}」这一列了（状态列原文就是「${before.status}」）—— 没有要改的东西，我不写盘也不落流水`,
      before,
    )
  }
  const after: TaskCard = { ...before, status: keepCell(nextStatus), source: 'board', updatedAt: String(opts.nowIso || '') }
  return { ok: true, cards: board.cards.map((c, i) => (i === idx ? after : c)), before, after, from, to }
}

/**
 * 撤销一次拖动 = 把状态列**原文**写回流水里那一条的 `fromStatus`（不是写回"这一列的规范写法"）。
 *
 * 为什么存原文：一张卡原来写着 `完成（2026-09-30）`，被拖去归档再撤回来，如果撤销写成
 * `完成（今天）`，那就是程序替人改了一个**日期事实** —— 而账上的日期是"哪天做完的"的证据。
 */
export function applyMoveUndo(board: TaskBoard, id: string, move: { moveId: string; fromStatus: string; toStatus: string } | null, nowIso = ''): { cards: TaskCard[]; before: TaskCard | null; after: TaskCard | null; rejected: string } {
  const target = String(id || '').trim()
  const idx = board.cards.findIndex((c) => c.id === target)
  if (idx < 0) return { cards: board.cards, before: null, after: null, rejected: `账上没有这张卡：${target || '（没给 id）'}` }
  const before = board.cards[idx]
  if (!move) return { cards: board.cards, before, after: null, rejected: '撤销要给要撤的那一条（moveId）—— 说不清单是哪一次动作的撤销，我不写盘' }
  if (!String(move.fromStatus || '').trim()) {
    return { cards: board.cards, before, after: null, rejected: `那条流水没记下拖动之前的状态原文（${move.moveId}）—— 撤不回去。这一格空着就是当初写流水时漏了，别让撤销猜` }
  }
  if (before.status !== String(move.toStatus || '')) {
    return { cards: board.cards, before, after: null, rejected: `这张卡的状态列现在写着「${before.status}」，而那条流水说的是「${move.toStatus}」—— 中间有人又改过它，撤销会把那一次一起抹掉，所以我不做。要改请直接编辑状态列` }
  }
  const after: TaskCard = { ...before, status: keepCell(move.fromStatus), source: 'board', updatedAt: nowIso }
  return { cards: board.cards.map((c, i) => (i === idx ? after : c)), before, after, rejected: '' }
}


/** 一张卡在看板上的落点：列 + 为什么在这一列（两个来源要分得开，见 `statusKind` 那条注释） */
export interface BoardCardView extends TaskCard {
  /** 四态之一（界面那一列） */
  kind: LedgerKind
  /**
   * 这一列的依据从哪来：
   *  - `status` 状态列自己写着（人/助手手工标的）
   *  - `claim`  状态列还没改，但有一条有效领取 ⇒ 系统知道她在做（顶部条与「进行中」列都读这个）
   *  - `both`   两者一致
   *  - `stale`  状态写着「进行中」而领取已过期 ⇒ 界面必须说得出这一格是**没人认领的**
   */
  kindFrom: 'status' | 'claim' | 'both' | 'stale'
  holder: BoardHolder | null
  /** 有施工图（`.aziya/tasks/<id>.md`）吗 —— 「没查」由调用方另说，这里只带读数 */
  hasDoc?: boolean
  /**
   * 这张卡**最后一条活动流水**（撤销那一颗按钮的数据来源）。
   * 没有这条 = 这张卡从没被谁挪过 ⇒ 界面上不该出现「撤销」（拿一个空位当可点对象 = 假控件）。
   */
  lastMove?: BoardMoveLike | null
  /** 卡片上那一句话（`todoTextOf` 同一份消毒：去加粗/引用/行首符号、超长截断）。
   *  界面不自己再 cut 一遍 —— 两处各截一次就会出现「列表里全名、列头里短名」那种不一致。 */
  text: string
}

/**
 * 卡片 + 活动流水 → 看板视图。
 * 「进行中」这一列有两个合法来源（状态列写着进行中 / 有一条没过期的人正领着），所以 `kindFrom` 必须存在：
 * 只按其中一个判，另一个来源做的事就会在界面上消失（或反过来，把一次过期的领取继续说成在做）。
 */
export function boardViews(cards: TaskCard[], holders: Record<string, BoardHolder>, moves?: Record<string, BoardMoveLike>): BoardCardView[] {
  return (cards || []).map((c) => {
    const h = holders ? holders[c.id] : undefined
    const statusSaysDoing = statusKind(c.status) === 'doing'
    let kind = statusKind(c.status)
    let kindFrom: BoardCardView['kindFrom'] = 'status'
    if (h && !statusSaysDoing) {
      kind = 'doing'
      kindFrom = 'claim'
    } else if (h && statusSaysDoing) {
      kindFrom = 'both'
    } else if (!h && statusSaysDoing) {
      kindFrom = 'stale'
    }
    const mv = moves ? moves[c.id] : undefined
    return { ...c, kind, kindFrom, holder: h || null, ...(mv ? { lastMove: mv } : {}), text: todoTextOf(c.task) }
  })
}

/** 四列计数（按**视图**的落点算，不是按状态列算 —— 两者在有领取但未标进行中时会不一致） */
export function kindCountsOfViews(views: BoardCardView[]): Record<LedgerKind, number> {
  const out: Record<LedgerKind, number> = { todo: 0, doing: 0, done: 0, absorbed: 0, archived: 0 }
  for (const v of views || []) out[v.kind] += 1
  return out
}

/* ─────────────────── 核心四型的筛选 / 排序判据 ───────────────────
 * 用户 2026-10-03 的那句「保留的节点一定要有可调的参数；如果没有可调的参数，就还不如合并到
 * 核心节点里面」落地在这里：参数**必须被真消费**，而"怎么算筛过、怎么算排好"这件事
 * 后端执行器与面板必须同一条判据 —— 两处各 filter 一遍，就会出现在管理页筛完是 12 张、
 * 而机器面 TEXT 那一路写了 15 行的两种话（§0 硬规则 2 的界面版）。
 */

/** 「只看某一组」要的只有这两格，所以判据绑这个最小形状而不是整份里程碑结构 */
export interface GroupMembership { name: string; ids: readonly string[] }

/** 一屏任务的三个筛子：列（四态之一或 all）、搜索词、只看某一组 */
export interface BoardViewFilter { kind?: string; q?: string; group?: string }

/**
 * 列 → 搜索 → 分组，顺序写死在这一处（换顺序不会改变结果集，但会让两处"看起来一样"的
 * 实现有得差）。搜索词命中的字段与旧那版管理页一致（号 / 任务 / 短描述 / 依据 / 里程碑 / 指派），
 * 少一段就是"我明明打了关键词却搜不到"那一族。
 */
export function filterBoardViews<T extends { id: string; kind: string; task: string; brief?: string; basis?: string; milestone?: string; assignee?: string }>(
  views: readonly T[],
  groups: readonly GroupMembership[],
  f: BoardViewFilter = {},
): T[] {
  const needle = String(f.q || '').trim().toLowerCase()
  const ids = f.group ? new Set((groups.find((g) => g.name === f.group)?.ids || []) as string[]) : null
  return (views || []).filter((c) => {
    if (f.kind && f.kind !== 'all' && c.kind !== f.kind) return false
    if (ids && !ids.has(c.id)) return false
    if (!needle) return true
    return `${c.id} ${c.task} ${c.brief || ''} ${c.basis || ''} ${c.milestone || ''} ${c.assignee || ''}`.toLowerCase().includes(needle)
  })
}

/**
 * 「上游那一筛」交回来的卡号（`task/board` 的 `BOARD` 出口连到其余三型的 `SCOPE` 进口）。
 * **认三种形状而不是只认一种**：引擎把上游值原样递来，`BOARD` 是对象（{view,cards,...}），
 * 下游也可能被接上「卡数组」或别处的「号数组」（人手接边是允许的）；只认一种 = 另外两种
 * **静默当成没接** —— 下游报全账而图上那条线明明画着（① 的正身）。
 * 口径：**认得出的照它算，认不出的一律点名**（`rejected` 由调用方如实报错，不猜）。
 * 「没接」与「接了而交回 0 张」分得开：前者 `ids` 空、`given=false`（下游照旧全账），
 * 后者 `given=true` 且 `ids=[]`（报「上游那一筛筛空了」而不是把全账端上来）。
 */
export interface ScopeRead { given: boolean; ids: string[]; rejected: string }

export function scopeIdsOf(value: unknown): ScopeRead {
  if (value === undefined || value === null || value === '') return { given: false, ids: [], rejected: '' }
  const fromList = (list: unknown[]): ScopeRead => {
    const ids: string[] = []
    const junk: string[] = []
    for (const it of list) {
      if (typeof it === 'string') { if (it.trim()) ids.push(it.trim()); continue }
      if (it && typeof it === 'object' && !Array.isArray(it)) {
        const id = (it as Record<string, unknown>).id
        if (typeof id === 'string' && id.trim()) { ids.push(id.trim()); continue }
        junk.push('一个没有 id 的对象');
        continue
      }
      junk.push(String(typeof it));
    }
    return junk.length
      ? { given: true, ids, rejected: `SCOPE 里有 ${junk.length} 条读不出卡号（${[...new Set(junk)].join(' / ')}）—— 我不把认不出的东西当成「没给」，也不把剩下的半截当一个筛子` }
      : { given: true, ids: [...new Set(ids)], rejected: '' }
  }
  if (Array.isArray(value)) return fromList(value)
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if (Array.isArray(obj.cards)) return fromList(obj.cards)
    if (Array.isArray(obj.ids)) return fromList(obj.ids)
    return { given: true, ids: [], rejected: `SCOPE 交回的是一个对象而里面没有 cards / ids（拿到的是 ${Object.keys(obj).slice(0, 6).join(' / ') || '空对象'}）—— 这条边的上游不是「一张筛过的清单」，接错线了` }
  }
  return { given: true, ids: [], rejected: `SCOPE 要的是卡号清单（数组，或带 cards/ids 的对象），而这一轮收到的是 ${typeof value}` }
}

/** 里程碑那一屏要的几格（比整份 BoardMilestone 窄，为的是面板与执行器传同一个东西过来） */
export interface MilestoneRowLite { name: string; done: number; total: number; open: number; complete: boolean; percent: number }

/**
 * `show` = all｜open（还没做完的）｜done（整组完成的）；`sort` = progress｜percent｜name。
 * 缺省 progress **等于旧行为**（没做完的在前、同档按规模倒序）—— 加参数不许顺手改默认观感，
 * 否则别人没碰旋钮的板子会因为这次升级换了顺序，而没有任何一行代码说"顺序变了"。
 */
export function pickMilestoneRows<T extends MilestoneRowLite>(rows: readonly T[], o: { show?: string; sort?: string } = {}): T[] {
  const show = o.show === 'open' || o.show === 'done' ? o.show : 'all'
  const kept = (rows || []).filter((r) => (show === 'open' ? !r.complete : show === 'done' ? r.complete === true : true))
  const by = (a: T, b: T): number =>
    o.sort === 'percent'
      ? b.percent - a.percent || a.name.localeCompare(b.name)
      : o.sort === 'name'
        ? a.name.localeCompare(b.name)
        : Number(a.complete) - Number(b.complete) || b.total - a.total || a.name.localeCompare(b.name)
  return [...kept].sort(by)
}

/** 「谁在做」那一屏的读数形状（`from==='stale'` 是"账上写着进行中而这条持有不存在或已到期"） */
export interface ActiveRowLite {
  id: string
  agentId: string
  agentName: string
  at: string
  expiresAt: string
  from: string
  /** 所属大任务（里程碑）；空串 = 账上没写（界面不许拿「域：…」冒充大任务 —— 那一格另有出处） */
  milestone?: string
  /** 状态列原文（可能带着进度说明，见 `BoardHolder.toStatus`） */
  statusText?: string
  /** 那次挪动的因由（流水原文，没写就没有这一格） */
  reason?: string
  /**
   * 这一张属于哪个大任务 —— 与里程碑那堵墙**同一个出处判据**（`task-doc-spec:groupOfCard`：
   * 愿景文档成员 > 清单声明 > 依据章节派生），所以 `groupFrom` 必须一起带：
   * 「域：WQ 因子研究」是派生分组，不是谁声明的大任务，混着说就是界面在替账撒谎。
   */
  group?: string
  groupFrom?: 'vision' | 'board' | 'domain'
  /** 施工图标题（有任务书且有标题才有；空串 = 没写或那份是空壳，见 `doingOfRow` 的优先序） */
  docTitle?: string
  /** 有没有施工图 —— 三态：true 有 / false 确实没有 / undefined 没查（读不到目录） */
  hasDoc?: boolean
}

/**
 * 三个筛子各有说法：
 *  · `agent` 只看某一位（按 id 或显示名，两边都可能有人只记得另一个）；
 *  · `stale` = with（默认，全都看）｜held（只看真有人拿着的）｜only（只看没人认领的那些）；
 *  · `windowMin` > 0 时只留**最近 N 分钟内开始**的 —— 这条给"实时"用：一次挂了三天没动的
 *    持有不是"正在做"，而账上它仍写着进行中，所以默认不开（关了就是旧行为）。
 * `nowMs` 注入而不是内部取 Date.now()：判据要能被假时钟证伪（本仓反复那条「没被证伪过的断言等于没有断言」）。
 */
export function pickActiveRows<T extends ActiveRowLite>(rows: readonly T[], o: { agent?: string; stale?: string; windowMin?: number; nowMs?: number } = {}): T[] {
  const who = String(o.agent || '').trim().toLowerCase()
  const mode = o.stale === 'held' || o.stale === 'only' ? o.stale : 'with'
  const win = Number(o.windowMin)
  const limit = Number.isFinite(win) && win > 0 ? win * 60_000 : 0
  const now = Number(o.nowMs) > 0 ? Number(o.nowMs) : Date.now()
  return (rows || []).filter((r) => {
    const held = !!r.agentId || !!r.at
    if (mode === 'held' && !(held && r.from !== 'stale')) return false
    if (mode === 'only' && r.from !== 'stale') return false
    if (who && !(`${r.agentId}`.toLowerCase().includes(who) || `${r.agentName}`.toLowerCase().includes(who))) return false
    if (limit) {
      // 没有时刻的条目一律不算"最近"：它不是刚刚开始的，那是**不知道什么时候**开始的
      const at = Date.parse(r.at || '')
      if (!Number.isFinite(at) || now - at > limit) return false
    }
    return true
  })
}

/** 「没人认领」那一组的键（没有 id 也没有时刻 —— 与 `pickActiveRows` 的 held 判据同一把尺子） */
export const NO_HOLDER_KEY = '—none—'

/** 一组 = 同一个人的那些卡（判据只这一处：排序要同人相邻、「没人认领」那几条合起来只说一次那句话） */
export interface ActiveGroup<T extends ActiveRowLite> {
  key: string
  agentId: string
  agentName: string
  /** 这一组是不是「没人认领」那一条（界面上排最后，且不用正常色画） */
  none: boolean
  /** 组内一致的来源（claim｜drag｜undo…）；混着就交空串，让界面**不说**而不是挑一个冒充整组 */
  from: string
  /** 这一组最早的开始时刻（「自 HH:mm」用它；一个都解析不出来就空串，不拿 0 冒充） */
  at: string
  expiresAt: string
  rows: T[]
}

/**
 * 把「谁在做」的行按人归组 —— 判据只这一处，板块与锁共读。
 *
 * 为什么归组而不是逐行摆方片：上一版一行一枚方片，同一个人拿三张卡就画三个一模一样的头像块，
 * 而账上「没人认领」那七条更是七枚一模一样的虚线橙方片 —— 用户 2026-10-04 的读感是「太粗糙」。
 * 一个人一组、组里列她的卡，才是这句话的形状（也才读得出"她手上现在有几张"）。
 *
 * 三条刻意的口径：
 *  · **键取 id 不取名字**：改名之后同一个人不能被算成两个人（分色按接管人同一条理由）；
 *    没有 id 才退到名字，两个都没有才落进「没人认领」那一组；
 *  · 「没人认领」永远排最后：它是异常读数，不该插在最需要看见的位置；
 *  · 组内 `from` 不一致就交空串（挑一个冒充整组 = 界面在说一件没成立的事）。
 */
export function groupActiveRows<T extends ActiveRowLite>(rows: readonly T[]): ActiveGroup<T>[] {
  const out = new Map<string, ActiveGroup<T>>()
  for (const r of rows || []) {
    const id = String(r.agentId || '').trim()
    const name = String(r.agentName || '').trim()
    const held = !!id || !!String(r.at || '').trim()
    const key = !held ? NO_HOLDER_KEY : id || name
    let g = out.get(key)
    if (!g) {
      g = { key, agentId: id, agentName: name, none: !held, from: String(r.from || ''), at: String(r.at || ''), expiresAt: String(r.expiresAt || ''), rows: [] }
      out.set(key, g)
    }
    g.rows.push(r)
    if (String(r.from || '') !== g.from) g.from = ''
    const at = Date.parse(r.at || '')
    const cur = Date.parse(g.at || '')
    if (Number.isFinite(at) && (!Number.isFinite(cur) || at < cur)) g.at = String(r.at || '')
    const ex = Date.parse(r.expiresAt || '')
    const curEx = Date.parse(g.expiresAt || '')
    if (Number.isFinite(ex) && (!Number.isFinite(curEx) || ex > curEx)) g.expiresAt = String(r.expiresAt || '')
    if (!g.agentId && id) g.agentId = id
    if (!g.agentName && name) g.agentName = name
  }
  return [...out.values()].sort((a, b) => {
    if (a.none !== b.none) return a.none ? 1 : -1
    const ta = Date.parse(a.at || ''), tb = Date.parse(b.at || '')
    const va = Number.isFinite(ta), vb = Number.isFinite(tb)
    if (va && vb && ta !== tb) return tb - ta // 最近开始的在前；没时刻的组排后面
    if (va !== vb) return va ? -1 : 1
    return a.key.localeCompare(b.key)
  })
}

export interface SummaryGroup { name: string; total: number; done: number; open: number; percent: number; ids: string[] }
/**
 * 分组口径**只这一处**（`summarizeBy` 与文档式清单 `taskListDocMarkdown` 都从它出）：
 * 里程碑组 / 域（由调用方注入 `domainOf`，本叶子不去猜后端那份表）/ 四态 / 不分节。
 *
 * 2026-10-03 从 `summarizeBy` 里抽出来：那一版分组住在 summarize 内部，只回计数不回行，
 * 于是新加的「全部任务」那一屏要拿行只能再分一遍 —— 两处各分一次就是「界面上这张在 MS-A 节、
 * 机器面那张在 MS-B 节」的成因（§0 硬规则 2）。现在 summarizeBy 是本函数之上的一层计数折叠。
 */
export interface DocSection<T> { name: string; label: string; rows: T[] }

export function docSections<T extends { id: string; kind: string }>(
  views: readonly T[],
  groups: readonly GroupMembership[],
  by: string,
  domainOf?: (v: T) => string,
): DocSection<T>[] {
  const list = views || []
  if (by === 'milestone') {
    return (groups || []).map((g) => {
      const set = new Set(g.ids as readonly string[])
      const rows = list.filter((c) => set.has(c.id))
      return { name: g.name, label: g.name, rows }
    })
  }
  if (by === 'domain' && domainOf) {
    const m = new Map<string, T[]>()
    for (const c of list) {
      const k = domainOf(c) || '（没归到域）'
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(c)
    }
    return [...m.entries()].map(([name, rows]) => ({ name, label: name, rows }))
  }
  if (by === 'kind') {
    return MOVE_COLUMNS.map((k) => ({ name: k, label: MOVE_COLUMNS_TEXT[k], rows: list.filter((c) => c.kind === k) }))
  }
  return [{ name: '整账', label: '整账', rows: [...list] }]
}

/**
 * 分组计数（`docSections` 之上的一层折叠，不再自己分一遍）。`by` 认不出来就当 none，
 * 而不是抛错或猜一个档位；`top` 裁的是**组数**，不是卡数（「前 8 组」与「前 8 张」是两句话，
 * 界面会把这两句读成同一句）。
 */
export function summarizeBy<T extends { id: string; kind: string }>(
  views: readonly T[],
  groups: readonly GroupMembership[],
  by: string,
  top = 8,
  domainOf?: (v: T) => string,
): SummaryGroup[] {
  const out: SummaryGroup[] = docSections(views, groups, by, domainOf).map((s) => {
    // `absorbed` 算完成：§2.16 的定义就是「完成且已收进归档」，把它数进 open 会让那一组说「还差 1 张」
    const done = s.rows.filter((c) => c.kind === 'done' || c.kind === 'absorbed').length
    return { name: s.name, total: s.rows.length, done, open: s.rows.length - done, percent: s.rows.length ? Math.round((done / s.rows.length) * 100) : 0, ids: s.rows.map((c) => c.id) }
  })
  const n = Number(top)
  return Number.isFinite(n) && n > 0 ? out.slice(0, Math.floor(n)) : out
}

/** 分组那一轴的**出处**怎么说人话（三档各是什么，账上的 `from` 只有机器键）—— 只有 `groupMetaText` 读它，所以不外导（零消费者的导出要还账） */
const GROUP_FROM_LABEL: Record<string, string> = { vision: '愿景文档', board: '清单声明', domain: '按依据章节派生' }

export interface MilestoneGroupRead { name: string; done: number; total: number; open: number; percent: number; from: string }

/**
 * 里程碑那一组的组级读数（Base 视图卡片屏的组头吃这一份；判据不重写，分桶走 `statusBucket`）。
 * 行是 Base 行（`buildBaseRow` 出来的那批），只认三格：`milestoneGroup` / `statusText` / `groupFrom`。
 * 孤儿任务书（有 `T-xx.md` 而账上没这张卡）`statusText` 是空串 ⇒ 归未完成，**不给它编一个完成档**。
 */
export function milestoneGroupAgg(rows: readonly Record<string, unknown>[]): Map<string, MilestoneGroupRead> {
  const m = new Map<string, MilestoneGroupRead>()
  for (const r of rows) {
    const name = String(r.milestoneGroup || '')
    if (!name) continue
    const cur = m.get(name) || { name, done: 0, total: 0, open: 0, percent: 0, from: '' }
    cur.total++
    if (statusBucket(String(r.statusText || '')) === 'done') cur.done++
    else cur.open++
    if (!cur.from) cur.from = String(r.groupFrom || '')
    cur.percent = cur.total ? Math.round((cur.done / cur.total) * 100) : 0
    m.set(name, cur)
  }
  return m
}

/**
 * 组头那一句读数：`3/7 · 43% · 还差 4 张 · 愿景文档`。
 * 两条不说假话的形状：没读数（`null`，知识库那一档就没有）⇒ 空串，界面那一格整个不摆；
 * 整组做完了 ⇒ 不写「还差 0 张」（旧那屏也是这条：那一格由百分比自己说）。
 */
export function groupMetaText(read: MilestoneGroupRead | null | undefined): string {
  if (!read || !read.total) return ''
  const bits = [`${read.done}/${read.total} · ${read.percent}%`]
  if (read.open) bits.push(`还差 ${read.open} 张`)
  if (read.from) bits.push(GROUP_FROM_LABEL[read.from] || read.from)
  return bits.join(' · ')
}

/* ─────────────────── 「全部任务」与「任务详情」两型（文档式阅读） ───────────────────
 * 用户 2026-10-03 的三条口径落在这里：
 *  ①「它应该是所有任务的详细内容，可以在上面选择已完成、未完成和里程碑相关的分类」
 *    ⇒ 分类 = `cat`（四态那一把尺子，与清单同一份 KIND_OPTIONS），分节 = `by`（里程碑 / 域 / 态 / 不分）。
 *    这两个维度刻意**不合成一个下拉**：他说的「里程碑」是分组而不是筛选，合成一档就会让
 *    「按里程碑看但只看没做完的」问不出来。
 *  ②「展示形式要像文档（如 Markdown）……选中哪一个任务，页面就切换到该任务的详细内容」
 *    ⇒ 两份 Markdown 由这里生成，执行器的 TEXT 端口与板块屏幕上那份**是同一个字符串** ——
 *    板块自己再排一遍文案就是第二份真相（屏上与端口里差一张卡，本仓数过无数次）。
 *  ③「必须是独立的任务版，不能和知识库合在一起」
 *    ⇒ 这两个函数不认识 KbDoc、不读 kb 的任何落点，喂给它们的只有清单那一张卡与任务书那一份文件；
 *    共用的只有「把 Markdown 变成 HTML」那一条渲染管线（`lib/markdown.ts` 自己声明的 SSOT），
 *    而它的知识库语义（#标签 / [[双链]]）要显式传 env 才开 —— 本域一律不传。
 */

/** 一行卡（清单的 TEXT、文档式目录的 TEXT、两块板块的行，全部读这一句） */
export function docCardLine(v: { id: string; kind: string; task: string; brief?: string; holder?: { agentId?: string; agentName?: string } | null }): string {
  const label = cardLabelOf({ task: v.task, brief: v.brief })
  return `${v.id} [${v.kind}] ${label.text}${briefNoteOf(label)}${v.holder ? ` · ${v.holder.agentName || v.holder.agentId || ''}` : ''}`
}

/** 文档式目录的读数（`listed` = 真写进 TEXT 的卡数，`cut` = 被 limit 裁掉的） */
export interface ListDocRead {
  text: string
  listed: number
  cut: number
  sections: number
  /** 分节里被跳过的空节数（筛子会把某些组筛空，那些节在文档里不占位，但必须说得出跳了几节） */
  skippedSections: number
  sel: string
  selFrom: 'knob' | 'first' | 'none'
  /** 人指的号不在这一筛里（仍然交它，但必须说得出它不在 —— 换成第一条就是替读者决定他在读哪一份） */
  selOutside: string
  /**
   * 那份文档里的**说明行**（标题行 + 三条"裁了/筛空了/谁在指"的读数，不含 `- ` 卡片行与 `### ` 节标题）。
   * 面板要摆这几句时读这里，而不是在界面上再写一遍同样的话 —— 两处各写一份迟早一句松一句紧
   * （「机器面说了另有 10 张，界面上一个字不说」就是这一格存在的理由）。
   */
  notes: string[]
  /**
   * 屏上那一行标题 = 上面那个 `## …` 标题行**去掉 Markdown 的节标记**那一份。
   * 面板渲染的是 HTML 而不是原始 Markdown（行还要能点），把 `## ` 原样搬上屏就是把
   * 「这是一级标题」这条结构信息当成两个井号让人读 —— 用户 2026-10-04 那一屏的
   * 「全部任务 ## 全部任务：全部（152 张 / 全账 152 张）」就是这么来的。
   * 判据仍在这一处：界面上不许自己 `replace(/^## /)`，那是第二份解析。
   */
  title: string
}

/**
 * 「全部任务」那份文档式目录。三条口径：
 *  · **裁只裁人话那一路**：`limit` 只减写进 TEXT 的行，`LIST` 端口由调用方给全量 ——
 *    截断一份 JSON 就是让下游读到半个清单（本族四型共同的那条）。
 *  · **裁了必须说**：「另有 N 张没写进 TEXT」独立成行，不塞进「筛后 N 张」那一句
 *    （limit 与筛子是两件事；上一轮就是把这两句合成一句，结果不设筛只裁行时一句话都不说）。
 *  · **选中的那一张要说得出是谁选的**：`sel` 旋钮给了就是人指的（`knob`），
 *    没给就交筛后第一条（`first`，文档目录的第一行本来就在读者的眼前），一条都没有才是 `none`。
 */
export function taskListDocMarkdown<T extends { id: string; kind: string; task: string; brief?: string; holder?: { agentId?: string; agentName?: string } | null }>(
  sections: readonly DocSection<T>[],
  o: { cat?: string; catLabel?: string; by?: string; limit?: number; total?: number; sel?: string; scopeNote?: string; sourceNote?: string; uncovered?: number } = {},
): ListDocRead {
  const secs = sections || []
  const limit = Number.isFinite(Number(o.limit)) && Number(o.limit) > 0 ? Math.floor(Number(o.limit)) : 0
  const filled = secs.filter((s) => s.rows.length > 0)
  if (o.sourceNote) {
    return { text: o.sourceNote, listed: 0, cut: 0, sections: 0, skippedSections: 0, sel: '', selFrom: 'none', selOutside: '', notes: [o.sourceNote], title: o.sourceNote }
  }
  const picked = String(o.sel || '').trim()
  const firstId = filled[0]?.rows[0]?.id || ''
  const sel = picked || firstId
  const selFrom = picked ? 'knob' : firstId ? 'first' : 'none'
  /** 人指的号不在这一筛里 —— **仍然交它**，并说清楚它不在这一筛：悄悄换成第一条就是界面说「你在看 」而用户指的是另一张 */
  const selOutside = picked && !secs.some((s) => s.rows.some((r) => r.id === picked)) ? picked : ''
  const head = `## 全部任务 · ${o.catLabel || o.cat || '全部'}（${secs.reduce((n, s) => n + s.rows.length, 0)} 张${Number.isFinite(Number(o.total)) ? ` / 全账 ${Math.floor(Number(o.total))} 张` : ''}）`
  const lines: string[] = [o.scopeNote || '', head].filter(Boolean)
  let listed = 0
  const bodyLines: string[] = []
  for (const s of filled) {
    // 预算用尽就**不再开新节**：开一个只有标题没有行的节，比不画那一节更坏（读的人会以为这组空了，
    // 而真相是行数被裁掉了 —— 上面那句「另有 N 张」说的就是这件事）。
    if (limit > 0 && listed >= limit) break
    if (secs.length > 1 || (secs.length === 1 && s.name !== '整账')) bodyLines.push(`### ${s.label} ${s.rows.filter((c) => c.kind === 'done').length}/${s.rows.length}`)
    for (const r of s.rows) {
      if (limit > 0 && listed >= limit) break
      bodyLines.push(`- ${docCardLine(r)}`)
      listed++
    }
  }
  const total = secs.reduce((n, s) => n + s.rows.length, 0)
  const cut = Math.max(0, total - listed)
  lines.push(...bodyLines)
  if (cut) lines.push(`另有 ${cut} 张没写进 TEXT（limit 裁的），LIST 端口是全量`)
  if (secs.length - filled.length) lines.push(`另有 ${secs.length - filled.length} 节在这一筛里一张卡都没有（不是账上没有，是筛子筛掉的）`)
  // 分组表与筛后的行不一致时那几张会"哪一节都不在"：不说出来就是静默丢内容
  // （读的人数一遍节里的行，会比标题那行的「N 张」少几张，然后以为是自己算错）。
  if (Number(o.uncovered) > 0) lines.push(`另有 ${Math.floor(Number(o.uncovered))} 张没落进任何一节（分组表里没有它们，而筛选留下了它们）`)
  if (selOutside) lines.push(`「选中哪一张」那一格写的是 ${selOutside}，而它不在这一筛里（被分类/搜索/上游那一筛挡在外面，或账上没有这个号）—— 交进「任务详情」的仍是它：我不把它换成第一条，换了就是界面说「你在看这一张」而你指的并不是`)
  if (!selOutside && selFrom === 'first') lines.push(`交给「任务详情」那一屏的是 ${sel}（筛后第一条；要指定哪一张请在「文件列表」那颗板（切到「任务规划链」那一档）里点那一行）`)
  if (selFrom === 'none') lines.push('这一筛里一张卡都没有 ⇒ 没有可交给「任务详情」的那一张（不是它坏了，是这里没有行）')
  // 说明行单独交出去：板块那一侧要摆这几句就得摆**同一句**，而不是看见数字自己再组一句
  // （「机器面说了另有 N 张而界面上一个字不说」就是这一格的成因）。
  const notes = lines.filter((l) => !l.startsWith('- ') && !l.startsWith('### '))
  return { text: lines.join('\n'), listed, cut, sections: filled.length, skippedSections: secs.length - filled.length, sel, selFrom, selOutside, notes, title: head.replace(/^## /u, '') }
}

/** 一份任务书的读数形状（真读的是 `mock/task-store.ts:readTaskBrief`；这里只认形状，方便面板与执行器共渲染） */
export interface DocFileLite {
  source: string
  title?: string
  milestone?: string
  assignee?: string
  geneRef?: string
  checks?: ReadonlyArray<{ desc: string; op?: string; path?: string; expected?: string | number | boolean }>
  checksDropped?: number
  body?: string
  error?: string
  // 脊柱（§8.5）：任务书正文里"活"的节，开卡即见——`readTaskBrief` 已回，
  // 视图此前只搬了上面那几格，把脊柱留在盘上。形状与 `task-store.ts:TaskBriefRead` 同一事实（§0 硬规则 2）。
  todoItems?: readonly { done: boolean; text: string }[]
  todoCount?: { done: number; total: number }
  flowLines?: readonly string[]
}

/** 一张卡上够渲染的那几格 */
export interface DocCardLite {
  id: string
  task: string
  basis?: string
  status?: string
  brief?: string
  milestone?: string
  assignee?: string
  note?: string
  kind?: string
  kindFrom?: string
  holder?: { agentId?: string; agentName?: string; at?: string; expiresAt?: string; kind?: string } | null
}

export type DetailState = 'no-selection' | 'unknown-id' | 'ok' | 'no-doc' | 'unreadable'

export interface DetailDocRead {
  state: DetailState
  text: string
  title: string
  /** 正文被裁掉的行数（`show=ledger` 时恒 0：那是"没贴正文"，不是"裁了"） */
  cut: number
  lines: number
  note: string
}

/**
 * 一张任务的详细文档。**五种状态各说各的话**，因为下一步动作完全不同：
 *  · `no-selection` —— 没人指一张：去点一行或填一个号（这一型不自己挑一张，挑了就是替读者决定他在读什么）；
 *  · `unknown-id` —— 号给了而账上没这张卡：可能是打错，也可能已被删；
 *  · `no-doc` —— 账上有而 `.aziya/tasks/<id>.md` 还没人写：这一屏只剩账上那几列；
 *  · `unreadable` —— 那份文件读不出来：先修可读性，别在看不见内容时覆写（/那条危害方向）；
 *  · `ok` —— 正常。
 * `show` 决定贴哪几段（全文 / 只施工图 / 只账本那几格），`limit` 只裁正文行数 ——
 * 正文本身**原样搬运**（换行、列表符号都不动），因为那是人写的文档，不是本函数生成的读数。
 */
export function taskDetailDocMarkdown(
  card: DocCardLite | null,
  doc: DocFileLite | null,
  o: { id?: string; show?: string; limit?: number; selFrom?: string } = {},
): DetailDocRead {
  const id = String(o.id || card?.id || '').trim()
  const show = o.show === 'doc' || o.show === 'ledger' ? o.show : 'all'
  const limitRaw = Number(o.limit)
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 0
  const head = (t: string): string[] => [`## ${t}`]
  if (!id) {
    return {
      state: 'no-selection',
      title: '',
      cut: 0,
      lines: 1,
      note: '还没选中哪一张 —— 在「文件列表」那颗板（切到「任务规划链」那一档）点一行，或在这一格的「卡号」里填一个 T-xx',
      text: '## 任务详情 · 还没选中哪一张\n\n这一型不自己挑一张给你看：挑了就是替你说「你在读这一份」，而上一轮你指的可能是另一张。\n- 在「文件列表」那颗板里点一行（要先把它切到「任务规划链」那一档）—— 点行由 store 广播过来，图上不用连线；\n- 或者在上面「卡号」那一格直接填一个 `T-xx`（图上真接了 SELECT 时，听上游的）。',
    }
  }
  const ledgerLines = (c: DocCardLite): string[] => {
    const label = cardLabelOf({ task: c.task, brief: c.brief })
    const who = c.holder ? `${c.holder.agentName || c.holder.agentId || '有人'}（${c.holder.kind === 'claim' ? '她领的' : '被挪进来的'}${c.holder.at ? ` · 自 ${String(c.holder.at).slice(11, 16)}` : ''}${c.holder.expiresAt ? ` · 到 ${String(c.holder.expiresAt).slice(11, 16)}` : ''}）` : ''
    const stale = c.kind === 'doing' && !c.holder
    return [
      ...head(`${c.id} · ${label.text}${briefNoteOf(label)}`),
      `- 列：**${c.kind ? MOVE_COLUMNS_TEXT[c.kind as MoveColumn] || c.kind : '—'}**${c.status ? ` · 状态原文「${c.status}」` : ''}${c.kindFrom && c.kindFrom !== 'status' ? `（这一列是从${c.kindFrom === 'claim' || c.kindFrom === 'both' ? '活动流水' : '状态列过期'}认出来的，不只是状态列写的）` : ''}`,
      `- 依据：${c.basis || '（没写）'}`,
      `- 里程碑：${c.milestone || '（没写，按依据章节派生）'}`,
      `- 派给：${c.assignee || '（没指派）'} · 谁在做：${who || (stale ? '没人认领（那条持有不存在或已到期）' : '没人')}`,
    ]
  }
  // 状态**先定，与 show 无关**：「显示哪几段」是排版，不是"这份东西存不存在"。
  // （上一版我把状态判据写在 show 分支里，结果 `show=doc` 而文件还没人写时落进最后那条
  //  「两头都对不上」—— 账上明明有这张卡。排版档不许改事实档，这是 §1.6 的一次自伤。）
  const fileSource = doc ? doc.source : 'missing'
  const state: DetailState = fileSource === 'unreadable' ? 'unreadable' : fileSource === 'ok' ? (card ? 'ok' : 'unknown-id') : card ? 'no-doc' : 'unknown-id'
  const title = card ? cardLabelOf({ task: card.task, brief: card.brief }).text : String(doc?.title || '') || id

  const bodyAll = String(doc?.body || '').replace(/\r\n/g, '\n')
  const bodyLinesList = bodyAll.trim() ? bodyAll.split('\n') : []
  const kept = limit > 0 && bodyLinesList.length > limit ? bodyLinesList.slice(0, limit) : bodyLinesList
  /**
   * `show=ledger` 那一档**根本没打算贴正文**，所以它没有"裁掉几行"这件事。
   * 原先 `cut` 不看 show 直接算 ⇒ 离盘实测里 `show=ledger + limit=1` 报出 `cut:21`：
   * 那句「另有 21 行没写进 TEXT」要是跟着上屏，说的是一件没发生的裁剪；
   * 而不跟（现在的文案确实不跟，docPart 在那一档整块不出）就是读数端口与 TEXT 各说一半。
   * 两边都不对，所以按语义把这一档的 cut 定成 0 —— "没贴"与"裁了"是两句话（§1.6）。
   */
  const cut = show === 'ledger' ? 0 : bodyLinesList.length - kept.length
  /** 正文原样搬运（换行、列表符号都不动）——那是人写的文档，不是本函数生成的读数 */
  const docPart = (): string[] =>
    show === 'ledger' || !kept.length ? [] : ['', '### 施工图正文', '', ...kept, ...(cut ? ['', `另有 ${cut} 行正文没写进 TEXT（limit 裁的），DOC 端口是全文`] : [])]
  const checkPart = (): string[] => {
    const list = doc?.checks || []
    if (show === 'doc' || !list.length) return []
    return ['', `### 验收判据（${list.length} 条${doc?.checksDropped ? `，另有 ${doc.checksDropped} 条形状不对被跳过 —— 那不是「没有判据」` : ''}）`, ...list.map((x) => `- ${x.desc}${x.op ? ` \`${x.op}${x.path ? ` · ${x.path}` : ''}\`` : ''}`)]
  }
  const notePart = (): string[] => (show === 'doc' || !String(card?.note || '').trim() ? [] : ['', '### 备注（不进任务账那张四列表）', String(card?.note || '').trim()])
  const ledgerPart = (): string[] => (show === 'doc' || !card ? [] : ledgerLines(card))
  /**
   * 账上的任务列与那份文件自己写的标题不一致时**必须点名**：界面只显示一个（以账上为准，
   * 清单是权威源），而差异要是没人说，读的人就永远不知道自己看到的不是文件那份的名字。
   */
  const titleDiff = (): string => {
    if (fileSource !== 'ok') return ''
    const t = String(doc?.title || '').trim()
    if (!t || t === title || t === id) return ''
    return ` · 那份文件自己写的标题是「${t}」（这一屏按账上的任务列显示 —— 两处不一样就要说出来，悄悄取一个就是让下一个改的人猜谁赢）`
  }
  const fileLine = (): string[] =>
    show === 'doc' || !card ? [] : [`- 施工图：\`.aziya/tasks/${id}.md\`${fileSource === 'ok' ? `（${(doc?.checks || []).length} 条判据${doc?.geneRef ? ` · 引用做法 ${doc.geneRef}` : ''}）` : fileSource === 'unreadable' ? '（读不出来）' : '（还没人写）'}` + titleDiff()]
  /** 「先说这一格是什么状态」的那一段 —— 五种状态各一句，措辞与 note 同一处出 */
  const statePart = (): string[] => {
    if (state === 'ok') return []
    if (state === 'no-doc') return ['', '### 施工图还没人写', '', `\`.aziya/tasks/${id}.md\` 不存在 —— 这一屏只剩账上那几列。要写这份文档，去这张卡的「详情」那一屏（清单那一屏只改状态）。`]
    if (state === 'unreadable') return ['', '### 施工图读不出来', '', `这份文件在盘上，但读不出来：${doc?.error || '原因未给出'}。`, '', '先修可读性再编辑 —— 在看不见内容的时候覆写一次，那份文档就真没了（这一步我不在只读视图里做）。']
    return ['', `### 账上没有 ${id} 这张卡`, '', card ? '' : `清单里找不到它 —— 号打错了，或者这张已被删。${fileSource === 'ok' ? '下面这份是盘上那个文件里真有的内容（文件与清单是两份东西，账上没有不代表这份文件不存在）。' : '而 `.aziya/tasks/' + id + '.md` 也不存在 —— 两头都对不上，号多半是打错了。'}`].filter(Boolean)
  }
  const headLine = state === 'unknown-id' ? [...head(`${id} · 账上找不到这张卡`)] : show === 'doc' ? [...head(`${id} · ${title}`)] : card ? [] : [...head(`${id} · ${title || '（这份任务书没写标题）'}`)]
  const text = [...headLine, ...ledgerPart(), ...fileLine(), ...statePart(), ...docPart(), ...checkPart(), ...notePart()].join('\n')
  return { state, title, cut, lines: text.split('\n').length, note: state === 'ok' ? '' : statePart().filter((l) => l && !l.startsWith('#')).join(' '), text }
}

/** 「选中那一张」交回的形状（`task/detail` 的 `SELECT` 进口；选中来源现由「文件列表」节点点开任务文档驱动，原 `task/all.SELECTED` 出口已随 task/all 退役移除） */
export interface SelectionRead { given: boolean; id: string; rejected: string }

/**
 * 与 `scopeIdsOf` 同一套纪律：**认得出的形状就照它算，认不出的一律点名**。
 * 这里刻意**不**接受「一份清单」—— 那是 `SCOPE` 的语义（一堆号）；把 `LIST` 接到 `SELECT` 上
 * 而本函数顺手取第一条，等于替读者决定他在读哪一份文档，而且图上那条线看起来还是"接上了"。
 */
export function selectOneOf(value: unknown): SelectionRead {
  if (value === undefined || value === null || value === '') return { given: false, id: '', rejected: '' }
  if (typeof value === 'string') {
    const s = value.trim()
    return s ? { given: true, id: s, rejected: '' } : { given: false, id: '', rejected: '' }
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, unknown>
    const one = typeof o.id === 'string' ? o.id.trim() : ''
    if (one) return { given: true, id: one, rejected: '' }
    if (Array.isArray(o.cards) || Array.isArray(o.rows)) return { given: true, id: '', rejected: 'SELECT 接到的是一份**清单**（里面是 cards/rows 那种多行形状）而不是**一张**卡号 —— 这一型要的是"哪一张"，而清单那一头从来给不出；指定哪一张请用「文件列表」那颗板点行（它走 store 广播，不经这条边）' }
    return { given: true, id: '', rejected: `SELECT 要的是一个卡号（字符串，或带 id 的那张卡），而这一轮收到的是一个对象（里面有 ${Object.keys(o).slice(0, 6).join(' / ') || '没有键'}）—— 接错线了` }
  }
  if (Array.isArray(value)) {
    if (!value.length) return { given: true, id: '', rejected: 'SELECT 接到的是一张**空清单**：上游那一筛里没有行，所以没有「选中的那一张」可言（这不是坏了，是上面真的没卡）' }
    const first = value[0]
    const one = typeof first === 'string' ? first.trim() : first && typeof first === 'object' ? String((first as Record<string, unknown>).id || '').trim() : ''
    if (value.length > 1) return { given: true, id: '', rejected: `SELECT 接到的是 ${value.length} 个号（那是个筛子不是选择）—— 这一型要的是"哪一张"，该接的是某一口的 SELECTED（一张），多个号我不替你猜；平时点一行就够（「文件列表」那颗板切到任务规划链那一档，点行会广播过来）` }
    return one ? { given: true, id: one, rejected: '' } : { given: true, id: '', rejected: 'SELECT 数组里那一条读不出卡号（要字符串或带 id 的对象）' }
  }
  return { given: true, id: '', rejected: `SELECT 要的是卡号（字符串），而这一轮收到的是 ${typeof value} —— 接错线了，我不把它读成「没接」` }
}

/**
 * 「这一格具体在做什么」那一行的长度上限。**截断必须留标记**，而全文有两个去处：
 * 悬停 tooltip 与 `ACTIVE` 端口（人话那一路裁，结构那一路永远全量 —— 文档屏 `limit` 同一条口径）。为什么要有这个数：真账上状态列那一格可以写几千字
 * （2026-10-04 只读现算：的 status 有 3.5k 字），不裁就是每格各贴一篇正文，
 * 而这一屏是给人扫"哪张卡停在哪儿"的，不是给人读报告的。
 */
export const DOING_LINE_MAX = 96

/**
 * 「这一格具体在做什么」的那一句话从哪来 —— 两个合法来源，按信息量排：
 *  ① 施工图标题：那份文本是给接手的人写的，说的是这件事**当前的形状**；
 *  ② 状态列原文：§2 允许写带进度的话（`部分完成（3/5 条判据过了）`、`进行中（剩 2 处外来红）`、
 *     `待用户定（等一句裁）`），这一格比卡号与短描述更接近"在做什么"。
 * 两种情形**不算**进度信息：终态那两列（`完成（日期）` / `取消（原因）` —— 它们说的是做完的事），
 * 以及光一个列名（`进行中` / `待办` —— 重复一遍这一格上面已经说了的话，读的人以为多知道了一件事）。
 * 两个来源都没有 ⇒ 空串。界面必须改成说「没写施工图 —— 这一格说不出在做什么」，
 * 不许拿短描述或任务名换个说法冒充一句进度（那是本仓反复数的「说了但没测」的界面版）。
 */
export function doingSourceOf(row: ActiveRowLite): string {
  // 记号先清掉再判"有没有内容"：状态列那一格大量以 `**` 开头（实测 7 张里 6 张），
  // 不清就是把星号摆上屏，而清了之后可能露出它其实只有个列名（该交空串让界面说实话）。
  const doc = stripLedgerMarks(row.docTitle)
  const st = stripLedgerMarks(row.statusText)
  const k = statusKind(st)
  // 终态那两列摆在这一屏说的是「早就做完的事」，而这一屏只回答"此刻在做什么"
  const informative = st && k !== 'done' && k !== 'archived'
    // 光一个列名没有增量信息（`进行中` 就是 doing 那一列的名字，`待办` 是 §2 那格的简写）——
    // 摆出来是把上面已经说过的事换个位置再说一遍。`完成` 那一档上面就挡掉了。
    && st !== '待办' && st !== KIND_LABELS.todo && st !== KIND_LABELS.doing
    ? st : ''
  return doc || informative
}

/** 屏上那一行：来源原文按 `DOING_LINE_MAX` 截断（截断必须留标记） */
export function doingOfRow(row: ActiveRowLite): string {
  const line = doingSourceOf(row)
  if (!line) return ''
  return line.length > DOING_LINE_MAX ? `${line.slice(0, DOING_LINE_MAX - 1).trimEnd()}…` : line
}

/**
 * 一屏摆几格 = **当前宽度下网格能并排几列**（用户 2026-10-04 第九轮：「不要限制 3 页，
 * 根据节点样式的宽度，尽量铺满，宽度能容纳多少就放多少个，形成多少页就多少页」）。
 * 所以这里没有"每页几格"的常数，只有**一格至少要多宽**与**格间距** —— 两个数都必须与
 * 板块那条 `grid-template-columns: repeat(auto-fill, minmax(<n>px, 1fr))` 逐字相同，
 * 否则算出的页数与实际能摆的格数不是一回事（点第二个圆点看到空白 = 比不翻页更坏）。
 * 那条同源判据由 `task-chain-run-dom` 的 CSS 组钉着。
 */
export const ACTIVE_CELL_MIN = 212
export const ACTIVE_GRID_GAP = 8

/** 宽度 → 一屏几格。量不到宽度（0 / NaN / 还没挂载）回 1 而不是回 0 —— 0 会让整屏没有卡。 */
export function activeCellsPerView(width: number, cellMin = ACTIVE_CELL_MIN, gap = ACTIVE_GRID_GAP): number {
  const w = Number.isFinite(width) ? Number(width) : 0
  if (w <= 0) return 1
  const c = Number.isFinite(cellMin) && cellMin > 0 ? cellMin : ACTIVE_CELL_MIN
  const g = Number.isFinite(gap) && gap >= 0 ? gap : ACTIVE_GRID_GAP
  return Math.max(1, Math.floor((w + g) / (c + g)))
}

/**
 * 翻页。**页码越界一律夹回来而不是回空表** —— 筛子一变（换了人、时限到点）或**板被拖窄**
 * （每页格数变小、页数变多）时，让页码落在没有内容的那一页，表现就是「明明有卡却说没有」，
 * 那是把一次读数变化说成一件空事实。
 * `pages` 恒 ≥1（一张都没有也是「第 1/1 页」而不是除零）；`perPage` 坏值（0/负/NaN）按 1 算。
 */
export function pageRows<T>(rows: readonly T[], page: number, perPage = 1): { items: T[]; page: number; pages: number; total: number } {
  const all = rows || []
  const size = Number.isFinite(perPage) && perPage > 0 ? Math.floor(perPage) : 1
  const total = all.length
  const pages = Math.max(1, Math.ceil(total / size))
  const want = Number.isFinite(page) ? Math.floor(page) : 1
  const at = Math.min(Math.max(1, want), pages)
  return { items: all.slice((at - 1) * size, at * size), page: at, pages, total }
}
