/**
 * task-store.ts — 任务域的**唯一**读写者（）：任务账四列装不下的东西落 `.aziya/tasks/`，
 * 领取与结项落 `data/memory-state/*.jsonl`。落点若没人独占，谁读状态就自己拼路径 = 第二个真相源（§0 硬规则 2）。
 * 三条边界：① **本文件不做任何判断** —— 该不该领、被谁占、TTL 过没过全在
 * `src/node-packages/task-blueprint/task-core.ts` 的纯函数里（判据混进 I/O 层就只能靠起进程来测，同族）；
 * 这里只管路径合法、形状合法、读写不撒谎。
 * ② **读不制造盘上状态**（）：读口只 `readFileSync`，缺文件回 `source:'missing'`，绝不 mkdir、绝不写空档冒充「查过了」。
 * ③ **「没有」与「读不出来」是两件事**（①）：ENOENT ⇒ missing，EACCES/EISDIR/EPERM ⇒ unreadable + 系统码；
 * 折成前者，界面会说「还没有任务书」，而人此刻去写正好覆盖那份读不出来的。
 * 跨进程**刻意不加锁**：一份 `data/` 只该有一个后端在写（§4「验证必须离盘」/ ），再加一层锁只造出第二种「谁赢了」。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { randomUUID } from 'node:crypto'
// 外部改动的三方合并判据只住 `lib/kb-merge.ts` 一处：知识库主库 PUT、库分流那一条与本条（任务书）
// 三条口共读它。这里再算一份行差就是第四份真相（§0 硬规则 2）。
import { merge3 } from '../../kb/core/kb-merge.ts'
import {
  TASK_LEDGER_FILE,
  TASKS_ROOT,
  TASK_BOARD_FILE,
  TASK_MOVES_FILE,
  TASK_RUNS_FILE,
} from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import { writeTextAtomic } from '../../../src/core-atomic-write.ts'
import { parseLedger, ledgerIssues, countOpen, LEDGER_ROW_RE, type LedgerIssues } from './task-ledger.ts'
import { HISTORY_DIR_NAME, volumeOfHistoryFile } from './task-ledger-volume.ts'
// 四列的名字与「两块板块各能写什么」都住在 `lib/task-doc-spec.ts`（唯一一处定义）
import { MOVE_COLUMNS, TASK_DOC_LEDGER_OWNED, TASK_DOC_PATH_OWNED, type MoveColumn, normalizeVisionDoc, visionDocToFields, visionFileNameOf, visionIdFromFileName, type VisionDoc, parseTodo, parseFlow, appendFlowEntry, type TodoItem, type TodoCount, type FlowAppendOptions } from './task-doc-spec.ts'
// 整篇原文那一条保存要**保形**（只重写变了的那几行）—— 判据是 `lib/kb-frontmatter.ts` 那一份，
// 与知识库落盘同一条路。这里另写一份「改头部」就是同一件事两份判据，两份里先漂的那份必是新的。
import { splitFrontmatter, spliceFrontmatter } from '../../kb/core/kb-frontmatter.ts'
// `shaOfDoc`（原文指纹）与知识库同一条算法 —— 两域的文档现在进同一块「文件列表/文档阅读」板，
// 「这一版是不是我读到的那一版」必须只有一个答案形状。
import { parseKbDoc, serializeKbDoc, shaOfDoc, type KbDocLike } from '../../kb/core/kb-knowledge-store.ts'
// Obsidian 侧那两批（内联 #标签 与 [[双链]]）**与知识库共用一个判据**（`lib/kb-links.ts` 是那份
// 语法的唯一真相源，三方共读：知识库渲染、服务端索引、前端 store）。任务书读侧接进来就是
// 第四个消费者 —— 另写一份正则就是同一个语法四份判据，那四份里第一份先漂。
import { extractInlineTags, extractWikiLinks, normalizeTag } from '../../kb/core/kb-links.ts'
import { stampAt, stampMs } from '../../../src/core-time-stamp.ts'
// `KbFile`：任务规划链那一档的列举**必须用知识库同一份形状** —— 「文件列表」那块板同时读两域，
// 形状不一致就等于逼板里长出「这是不是任务书」的分叉（把两域差别搬进界面而不是消掉它）。
import type { KbFile } from '../../net/core/net-ws-protocol.ts'
import { sysCode } from '../../../src/sys-error.ts'
/** 三档词表（① 同口径）：不认识的值一律按 unreadable，不拿「没见过」冒充「没有」 */
export type TaskReadSource = 'ok' | 'missing' | 'unreadable'

/** 落点集合：单测与验证实例传临时目录进来，缺省 = runtime-data 的常量（AZIYA_DATA_ROOT 生效） */
export interface TaskPaths {
  movesFile: string
  runsFile: string
  tasksRoot: string
  ledgerFile: string
  /**
   * 任务清单的**权威源**（用户 2026-10-02 裁定「搬进结构化存储，AGENTS.md 变导出」）。
   * 刻意做成必填：漏传就会让某个测试写到仓库那份真 board 上 —— 那正是本仓最贵的一类事故
   * （测试写进生产真相源）。类型闸现在会替我拦住每一个新调用点。
   */
  boardFile: string
}
export const DEFAULT_TASK_PATHS: TaskPaths = {
  movesFile: TASK_MOVES_FILE,
  runsFile: TASK_RUNS_FILE,
  tasksRoot: TASKS_ROOT,
  ledgerFile: TASK_LEDGER_FILE,
  boardFile: TASK_BOARD_FILE,
}

/** 账本 ID 的形状 =任务账表里的形状（/ b 都算），任务书文件名与之同源 */
const TASK_ID_RE = /^T-\d{1,4}[a-z]?$/

/**
 * 活动流水里的一行 = 一次「这张卡的列位/归属变了」的动作（三种来源同一份流水，见
 * `runtime-data.TASK_MOVES_FILE` 那段）。
 *
 * `from` / `to` / `fromStatus` / `toStatus` 四个键是**撤销与「从几点开始」的数据来源**：
 * 撤销必须知道挪走之前那一格的原文（`完成（2026-10-02）` 与 `进行中` 是两个不同的字符串，
 * 只记列名就会在撤销时把它写成这一列的规范写法 —— 那是把用户原本写的措辞改掉），
 * 而「谁在做、从几点开始」要的正是这条动作的时刻。
 */
export interface TaskMove {
  moveId: string
  taskId: string
  /** 动作的发起者 —— 界面上是当前选中身份，工具面是引擎 ctx.agentId；形状闸在这里，**身份从哪来**由调用方负责 */
  agentId: string
  agentName?: string
  /** ISO 带 Z（lib/time-stamp 单点），读侧一律走 stampMs 不 new Date(串) */
  at: string
  /**
   * 到期时刻。**空串 = 不过期**（人把卡拖进「进行中」是一次指派，不是一个会死的进程；
   * 而 agent 的领取必须带 TTL，否则她崩了这张卡就永远挂她的名）。
   */
  expiresAt: string
  /** 这一行的来源：claim=图上领取节点 / drag=看板拖动 / undo=撤销一次拖动 */
  kind: MoveKind
  /** 挪走之前在哪一列（四态 id） */
  from: MoveColumn
  /** 挪到哪一列 */
  to: MoveColumn
  /** 状态列挪走之前的原文（撤销要还回去的就是这一串） */
  fromStatus: string
  /** 这一行写出去之后的状态列原文 */
  toStatus: string
  /** 归档原因（拖进「已归档」必填 —— 取消不写原因就是账上少一句为什么） */
  reason?: string
  /** kind==='undo' 时：被撤销的那一行 */
  undoOf?: string
  note?: string
}

export type MoveKind = 'claim' | 'drag' | 'undo'
/**
 * 流水行里的列位白名单。**必须与 `lib/task-doc-spec.ts` 的 `MOVE_COLUMNS` 等长**（§2.16 第五态）。
 *
 * ⚠ 第一版只有四档，于是「从界面把卡拖进已吸收」写下的那行流水会被 `isMoveShape` 判成**坏行**
 *   —— 卡片状态落了、经验入了账，而「谁在做」与撤销从此读不到这一行。
 *   **症状与「界面没接上」一模一样，而真打 HTTP `/move` 测不出来**（那条路不走这个形状闸）：
 *   存在性 ≠ 可达性，接口通 ≠ 界面通。
 * 这里是**唯一**该写这串字面的地方（正则没法从数组直接派生），所以锁钉住它与 `MOVE_COLUMNS` 逐项对齐。
 */
const COLUMN_RE = new RegExp(`^(${(MOVE_COLUMNS as readonly string[]).join('|')})$`)

/** 一次结项动作（append-only 的一行） */
export interface TaskRun {
  runId: string
  taskId: string
  moveId?: string
  agentId: string
  agentName?: string
  /** 取 `verify/gate` 带回的那份裁决词表，**本仓不在这里发明第二套** */
  verdict: string
  score?: number
  /** 这一轮真做了什么（工具序列）。的 steps 同源：示范型候选的分组键 */
  steps: string[]
  geneRef?: string
  summary?: string
  /** 那段摘要从哪来：`widget`=调用方手填，`report`=吃 verify.report 那轮的原文。
   *  不留这一格，两年后读流水的人分不清「他写的结论」与「引擎报的结论」（§1.6 的溯源版）。 */
  summaryFrom?: string
  /** 里程碑跟着结项走（账本四列装不下它，任务书里那份才是出处） */
  milestone?: string
  at: string
}

export interface LedgerRead {
  source: TaskReadSource
  /** source==='ok' 时才是正文；否则空串（拿没读到的东西喂下游就是造假） */
  text: string
  bytes: number
  /** 只带 BOM 但能读的：照常返回正文并留标记（那条「剥得掉就不判死活」） */
  bomStripped?: boolean
  error?: string
}

/**
 * 任务书里声明的一条验收判据 —— 字段名**就是 `verify.assert` 的断言规则**（`op/path/expected/weight/flags/desc`），
 * 本文件不解释语义、也不做二次翻译。
 *
 * 为什么用引擎的字段名而不是自造一套：判据要被 `verify.assert` 直接吃（图里 CHECKS → assertions 是一条边）。
 * 若任务书写 `{name, expect}` 而引擎读 `{desc, expected}`，中间就必须住一个翻译层 —— 而翻译层是同一件事的
 * 第二份定义（§0 硬规则 2），它坏得很安静：`expect` 会被当成「没给期望值」，于是每条判据都判不过，
 * 整条链把**自己接错了口**说成「这活没干成」。（2026-09-30 连边前读三个验证引擎签名撞出来的。）
 */
export interface TaskCheck {
  /** 判据的人读名字 ⇒ 引擎的 `desc`；缺它这条判据在账上说不清是哪一条，故为必填 */
  desc: string
  op?: string
  path?: string
  expected?: string | number | boolean
  weight?: number
  flags?: string
}

export interface TaskBriefRead {
  taskId: string
  source: TaskReadSource
  title: string
  milestone: string
  checks: TaskCheck[]
  /** 被丢掉的坏判据条数 —— 「只解析出 2 条」与「声明 5 条、丢了 3 条形状不对」是两件事 */
  checksDropped: number
  geneRef: string
  /**
   * 「这张派给谁」（用户 2026-10-02：「可以查看谁接了任务」的第一半 —— 计划里的指派）。
   * 它与**领取流水**是两件事：这里是"账上写打算给谁"，那里是"此刻真的有人拿着"，
   * 混成一格就会让「我写了名字」冒充「他接了」。留空 = 没指派，界面据此说「没指派」。
   */
  assignee: string
  body: string
  error?: string
  /* ── Obsidian 侧字段（2026-10-05 任务书格式统一新增）─────────────────────────
   * 任务书与知识库共用一个解析器（`parseKbDoc` → `splitFrontmatter`），但读侧原来只回 6 个
   * 字段，于是「格式统一了却读不出来」—— 那一批属性只有文件里有，任务规划链一个都拿不到。
   * 这几格就是补那个缺口：知识库那 96 篇有的（tags/aliases/owner/domain/日期），任务书现在也有。
   * **它们是只读投影**：没人从这里改账（`writeTaskDoc` 的 patch 白名单里没有它们，见
   * `lib/task-doc-spec.ts` 的 `TASK_DOC_PATCHABLE`），要改就改文件本身。
   */
  /** 标签（frontmatter 的 `tags:` + 正文里的 `#内联标签`，同一套归一口径） */
  tags: string[]
  /** 别名（Obsidian 的第二身份：别名也能搜到这篇） */
  aliases: string[]
  /** 所属域（人可读标签；派生真值仍在 `task-ledger.domainOf`） */
  domain: string
  /** 归属（任务书恒 `global`；与助手私有知识库那套 owner 语义不同域） */
  owner: string
  /** 建档日 / 最近改动日，YYYY-MM-DD（取不到就是空串，不拿「今天」顶上） */
  created: string
  updated: string
  /** 正文里的 `[[双链]]` 目标（与知识库同一套语法，判据在 `lib/kb-links.ts`） */
  links: string[]
  /* ── 并入「文件列表」那两块板所需的三格（2026-10-08 统一化）──────────────────
   * 文件列表与文档阅读两块板要同时伺候知识库与任务规划链 —— 同一块板读两个域，前提是
   * **读回来的形状是同一个**（否则板里就要写「如果这是任务书」的分叉，那就是把两个域
   * 的差别搬进界面，而不是消掉它）。缺的正是这三格：
   *  · `raw` —— 盘上原文（含头部）。阅读器的属性表 / 大纲 / 断链判定全从它现解，
   *    没有它就只能退化成「只看正文」，那一屏的属性表会空着而界面不说为什么。
   *  · `propKeys` —— 头部出现了哪些属性名（右侧「全部属性」的全库用量计数用）。
   *  · `fmTags` / `inlineTags` —— 上面那格 `tags` 是**合并后**的（frontmatter ∪ 内联），
   *    与知识库列举口给的 `tags`(头部) + `inlineTags`(正文派生) 两格对不上。同一块板里
   *    两种含义混在一格，标签面板的计数就会一半按一种口径一半按另一种。
   * 只读投影，与上面那批同规矩：**没人从这里改任务书**（`TASK_DOC_PATCHABLE` 里没有它们）。 */
  /** 盘上原文（含 `---` 头部）；读不到时为空串 —— 不拿我重排的一份冒充盘上那份 */
  raw: string
  /** `raw` 的指纹（sha1，与知识库 `shaOfDoc` 同一条算法）；空原文时恒为 null */
  rawSha: string | null
  /** 头部里出现了哪些属性名（值不在这里，值在下面各格与 GET 单篇的响应里） */
  propKeys: string[]
  /** 只含 frontmatter `tags:` 的那一批（区别于正文 `#内联`） */
  fmTags: string[]
  /** 只含正文 `#内联` 的那一批（服务端派生，写不回） */
  inlineTags: string[]
  /** 脊柱：卡内 To-do 子步骤（正文 `## To-do` 解析，判据住 task-doc-spec.parseTodo 一处）。
   *  与看板卡片状态不同层——看板答"哪张卡在哪个列"，这里答"这张卡内部还差几步"。*/
  todoItems: TodoItem[]
  /** 上面那批的勾选读数（看板"还剩 N 步"来源）。*/
  todoCount: TodoCount
  /** 卡内执行流（正文 `## 执行流`；追加式、封顶 5、terse——不是会话轨迹那份全量，
   *  后者从消息逐轮推导，见 trajectory-events。两件事，别混。*/
  flowLines: string[]
}

const NOTE_MAX = 200
const SUMMARY_MAX = 2000
const STEP_MAX = 40

/** 单条自由文本消毒：收换行、夹上限并留「截断」标记（的 note 同形） */
function clampText(raw: unknown, max: number): string {
  const s = String(raw == null ? '' : raw).replace(/\r?\n/g, ' ').trim()
  if (s.length <= max) return s
  return `${s.slice(0, max - 4)}（截断）`
}

/**
 * 账本 ID 白名单。返回 null = 这个 id 根本不像一张卡（打错字、或有人想拿它当路径穿越）。
 * 不做「顺手清洗」：`t-01` 与 `` 都拒 —— 静默归一会让「我明明说的是 」与
 * 「系统理解成了别的什么」这两件事分不开。
 */
export function safeTaskId(raw: unknown): string | null {
  const s = String(raw == null ? '' : raw).trim()
  return TASK_ID_RE.test(s) ? s : null
}

/**
 * 读 L1 账本正文（只读；这是 `src/lib/task-ledger.ts` 那套判据唯一的喂数据口）。
 * 参数刻意只要求 `{ ledgerFile }` 一格：`task-board-store.ts` 那份 `BoardPaths` 也是这个形状，
 * 传整包 `TaskPaths` 会逼调用方为三个用不上的落点编造空串 —— 那是给判据喂假值的新形状。
 */
export function readLedgerDoc(paths: { ledgerFile: string } = DEFAULT_TASK_PATHS): LedgerRead {
  try {
    const buf = fs.readFileSync(paths.ledgerFile)
    if (!buf.length) return { source: 'ok', text: '', bytes: 0 }
    let text = buf.toString('utf8')
    let bomStripped: boolean | undefined
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1)
      bomStripped = true
    }
    return { source: 'ok', text, bytes: buf.length, ...(bomStripped ? { bomStripped } : {}) }
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') return { source: 'missing', text: '', bytes: 0, error: `账本文件不存在：${paths.ledgerFile}` }
    return { source: 'unreadable', text: '', bytes: 0, error: `读不出来（${code}）：${message}` }
  }
}

/**
 * 读**整本账** = 活跃卷 `board.md` + 全部封存卷 `history/board-YYYYQn.md`（宪法 §2.19）。必须另开这一个口
 * 而不是让 `readLedgerDoc` 顺手拼上：分卷之后**两类问题要分开答** —— 界面上这次显示哪几张读活跃卷
 * （待办清单本来就只该有未终结态），而「这张卡在不在账上」「结构有没有问题」「表与清单对不对得上」
 * 必须按全量答；混成一个口，四个消费点里只要有一个想要全量，另一个就会被连坐。
 * ⚠ 这是**实测撞出来的**，不是设计偏好：分卷落地当天健康度从 `bad=0` 变 `bad=25`，全是活跃卷引用了
 * 已搬去历史卷的卡而判据只认活跃卷造成的**假悬空**；同形状的还有 `ledgerHasTaskId`（把已完成的卡判成
 * "账上没这张卡" ⇒ 领取/结项流水直接被拒）、`hasTaskCard` 同因、`ledgerDrift`（永久报"表与清单不一致"）。
 * 历史卷读不动（目录不存在 / 单卷 EACCES）**不降级成 unreadable**：那一卷本来就可能还没建，
 * 把它当成"账读不出来"会让开机横幅在最正常的那一天报警。
 */
// 参数刻意只要这两格：`task-board-store` 那侧拿的是 `BoardPaths`（同形但不含 moves/runs），
// 而且本函数只用得到 ledgerFile 与 tasksRoot —— 收成完整 TaskPaths 会让每个新调用点都被类型闸拦一次。
export function readLedgerAllDoc(paths: Pick<TaskPaths, 'ledgerFile' | 'tasksRoot'> = DEFAULT_TASK_PATHS): LedgerRead {
  const base = readLedgerDoc(paths)
  if (base.source !== 'ok') return base
  const dir = pathMod.join(paths.tasksRoot, HISTORY_DIR_NAME)
  let names: string[] = []
  try {
    names = fs.readdirSync(dir).sort()
  } catch {
    return base // 还没封过卷：整本账就是活跃卷那一份
  }
  // 只取**数据行**、并按卡号复原顺序 —— 两条都是被判据逼出来的，不是排版偏好：
  //   ① 卷里的 `# 标题` / `>` 说明段整段接进来的话，`ledgerIssues` 的 `broken`（表区内非 `|` 开头的行）
  //      会把卷头判成"被劈裂的坏行"（实测 18 条）；
  //   ② 卡号必须递增（`regressions`）：活跃卷接 Q3 卷再接 Q4 卷，号序必然断裂（实测 3 条 `→ `）。
  // 整本账本来就是按号排的 —— 分卷只是换了落点，不该顺手改掉这个性质。
  const rows: string[] = []
  const collect = (text: string): void => {
    for (const l of text.replace(/^\uFEFF/, '').split(/\r?\n/)) if (LEDGER_ROW_RE.test(l)) rows.push(l)
  }
  collect(base.text)
  for (const n of names) {
    if (!volumeOfHistoryFile(n)) continue
    try {
      collect(fs.readFileSync(pathMod.join(dir, n), 'utf8'))
    } catch {
      /* 单卷读不动就跳过它 —— 但整本账也就少了那一卷，调用方的读数会自己体现出来 */
    }
  }
  if (!rows.length) return base
  const numOf = (line: string): number => {
    const m = line.match(/\[\[T-(\d+)/) || line.match(/^\|\s*T-(\d+)/)
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER
  }
  rows.sort((a, b) => numOf(a) - numOf(b))
  const text = rows.join('\n')
  return { ...base, text, bytes: Buffer.byteLength(text, 'utf8') }
}

/**
 * 任务书正文（`.aziya/tasks/<T-xx>.md`）。
 * frontmatter 解析**复用 `knowledge-store.ts:47` 的 `parseKbDoc`** —— 那是**本仓 store 自己的落盘格式**
 * （`kb-vault-import.ts:28` 的注释写得很清楚：「本仓 store 用逐行 JSON 格式，importer 必须先归一」，
 * 即每行 `key: <JSON>`，数组值原样 JSON.parse）。再写第三份解析器就是 §0 硬规则 2 的反例
 * （`novel-store.ts:6` 已经为同一件事立过一次）。
 * ⇒ 写任务书时判据这样落一行：`verify: [{"name":"锁 task-flow 全绿","op":"equals","expect":0}]`
 */
export function readTaskBrief(rawId: unknown, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskBriefRead {
  const taskId = safeTaskId(rawId)
  const empty: TaskBriefRead = {
    taskId: taskId || String(rawId == null ? '' : rawId),
    source: 'missing',
    title: '',
    milestone: '',
    checks: [],
    checksDropped: 0,
    geneRef: '',
    assignee: '',
    body: '',
    tags: [],
    aliases: [],
    domain: '',
    owner: '',
    created: '',
    updated: '',
    links: [],
    raw: '',
    rawSha: null,
    propKeys: [],
    fmTags: [],
    inlineTags: [],
  todoItems: [],
  todoCount: { done: 0, total: 0 },
  flowLines: [],
  }
  if (!taskId) return { ...empty, source: 'unreadable', error: `任务 id 不合法（要像 / b）：${String(rawId == null ? '' : rawId)}` }

  const file = pathMod.join(paths.tasksRoot, `${taskId}.md`)
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (e) {
    const { code, message } = sysCode(e)
    // 没这份任务书是**合法状态**（表里 125 张卡，正文可以只有几张有人写了），不抛
    if (code === 'ENOENT') return { ...empty, taskId, error: `这份任务书还没人写：${file}` }
    return { ...empty, taskId, source: 'unreadable', error: `读不出来（${code}）：${message}` }
  }

  // BOM/CRLF 归一是 parseKbDoc 自己的职责（写口不止一个，见 knowledge-store.ts:47）——
  // 这里再 replace 一遍就是同一件事的第二处定义。
  const doc = parseKbDoc(raw, `${taskId}.md`)
  const body = String(doc.body ?? '')
  const { items: spineTodoItems, count: spineTodoCount } = parseTodo(body)
  const spineFlow = parseFlow(body)
  const inline = extractInlineTags(body)
  const { checks, dropped } = normalizeChecks(doc.verify)
  return {
    taskId,
    source: 'ok',
    title: clampText(doc.title, 160) || firstHeading(body),
    milestone: clampText(doc.milestone, 60),
    checks,
    checksDropped: dropped,
    geneRef: clampText(doc.gene, 80),
    assignee: clampText(doc.assignee, 60),
    body,
    // Obsidian 侧字段：标签 = frontmatter 的 tags ∪ 正文的 #内联标签（**两个来源合并**，
    // 因为 Obsidian 自己也是两边都收）；双链走 `lib/kb-links.ts` 那一个判据，不另写正则。
    tags: mergeTagSources(doc.tags, inline),
    aliases: strList(doc.aliases),
    domain: clampText(doc.domain, 60),
    owner: clampText(doc.owner, 40),
    created: ymd(doc.created),
    updated: ymd(doc.updated),
    links: extractWikiLinks(body),
    // 盘上原文与指纹：阅读器那一屏的属性表/大纲/断链全从它现解。指纹与知识库 `shaOfDoc`
    // 同一条算法（不是这里另写一份 hash）—— 「自我读到你这一版之后盘上还是不是它」
    // 那一问在两个域必须是同一个答案形状。
    raw,
    rawSha: shaOfDoc(raw),
    propKeys: Object.keys(doc).filter((k) => k !== 'body' && k !== 'filename'),
    fmTags: strList(doc.tags),
    inlineTags: inline,
    todoItems: spineTodoItems,
    todoCount: spineTodoCount,
    flowLines: spineFlow,
  }
}

/** `tags:` 那一格：容三种形状（块列表 / flow 数组 / 单一裸串），统一成去重后的串数组。
 *  单一裸串那条是为了「人手写 `tags: 债务` 也能读出来」—— 判不出结构时如实降级成一格，
 *  而不是整格丢掉（丢掉的表现是那篇在标签面板里隐形，§1.6）。 */
function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x == null ? '' : x).trim()).filter(Boolean)
  const s = String(v == null ? '' : v).trim()
  return s ? [s] : []
}

/** frontmatter 标签 ∪ 正文内联标签，保序去重（两边都可能给同一个，去重才不会出现两条同名） */
function mergeTagSources(fm: unknown, inline: string[]): string[] {
  const out: string[] = []
  for (const t of [...strList(fm), ...inline]) {
    const k = normalizeTag(t)
    if (k && !out.includes(k)) out.push(k)
  }
  return out
}

/** 日期只认 YYYY-MM-DD；其余一律空串（不拿文件 mtime 顶 —— 那是在编一个没发生过的日期） */
function ymd(v: unknown): string {
  const s = String(v == null ? '' : v).trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''
}

/**
 * 一次枚举 `.aziya/tasks/` 读出每份任务书里的**声明**（里程碑名 + 计划指派）。整表读而不是按 id 单读：
 * `task/plan` 的视图覆盖全账，逐张读就是一百多次同步 I/O，而其中绝大多数根本没有任务书。三条口径：
 *  ① 目录不存在 = `missing`（合法状态：任务书是可选的，图不因为没任务书就失败），其他系统错 =
 *    `unreadable` 并带原因 —— 「没有」与「读不到」的下一步动作相反（§1.6）。
 *  ② 单个文件坏了（读不出 / frontmatter 炸）⇒ **跳过并计数**，不因为一份坏档把整表清空：清空会表现为
 *    「这些卡都没有里程碑声明」，那就是拿一次读失败冒充一次查证（同族）。
 *  ③ 只认 `T-\\d{1,4}[a-z]?.md` 这个名字形状（与 `safeTaskId` 同一道白名单），其余文件不猜 id。
 */
export function readTaskDeclarations(
  paths: TaskPaths = DEFAULT_TASK_PATHS,
): {
  source: TaskReadSource
  declarations: Record<string, { milestone: string; assignee: string }>
  /** 每份任务书**真正写下的那行标题**（缺它才取正文第一个 `#`）—— 板块那句「具体在做什么」
   *  的唯一来源。优先序与 `readTaskDoc` 的 title 一格**必须同一条**（两处各排一次迟早不一样，
   *  §0 硬规则 2）；没有就不留这一格（空串会被读成「这份任务书写了但没内容」） */
  titles: Record<string, string>
  /** **有**任务书的卡（哪怕那份是空壳）—— 「这张有没有任务书」的凭据就是这个键在不在」 */
  present: Record<string, true>
  /** 文件名合法但读不出来 / frontmatter 炸的那些：如实点名，不静默算成「没有任务书」 */
  unreadable: string[]
  scanned: number
  dropped: number
  error?: string
} {
  let names: string[]
  try {
    names = fs.readdirSync(paths.tasksRoot)
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') {
      return { source: 'missing', declarations: {}, present: {}, titles: {}, unreadable: [], scanned: 0, dropped: 0, error: `任务书目录不存在：${paths.tasksRoot}` }
    }
    return { source: 'unreadable', declarations: {}, present: {}, titles: {}, unreadable: [], scanned: 0, dropped: 0, error: `读不出来（${code}）：${message}` }
  }
  const declarations: Record<string, { milestone: string; assignee: string }> = {}
  const present: Record<string, true> = {}
  /** 每份任务书写下的标题 —— 板块上那句「具体在做什么」唯一有内容的来源（它只抄，不自己编一句） */
  const titles: Record<string, string> = {}
  const unreadable: string[] = []
  let dropped = 0
  for (const name of names) {
    if (!name.endsWith('.md')) continue
    const id = safeTaskId(name.slice(0, -3))
    if (!id) { dropped++; continue }
    // 名字合法 ⇒ 这张**有**任务书，先记上；后面读不出来也不改这一格（那是"有但读不到"）
    present[id] = true
    try {
      const doc = parseKbDoc(fs.readFileSync(pathMod.join(paths.tasksRoot, name), 'utf8'), name)
      declarations[id] = { milestone: clampText(doc.milestone, 60), assignee: clampText(doc.assignee, 60) }
      // 标题走 readTaskDoc 那同一句优先序（frontmatter 的 title 缺了才取正文第一个 `#`）；
      // 两边都拿不到就不留这一格 —— 留空串与「没有这份文件」在界面上是两句话
      const h = clampText(doc.title, 160) || firstHeading(String(doc.body ?? ''))
      if (h) titles[id] = h
    } catch {
      // 一份坏档不该清空整表（见文件注 ②），但要能被点名 —— 界面会说「N 份读不出来」
      unreadable.push(id)
    }
  }
  return { source: 'ok', declarations, present, titles, unreadable, scanned: names.length, dropped }
}

/**
 * 「文件列表」切到**任务规划链**那一档时的列举口。
 *
 * 为什么在这里再写一个列举而不是让前端自己拼：`文件列表` 那块板读两个域，读口形状必须一致
 * （KbFile 同一份），否则板里就要长出一堆「如果这是任务书」的分叉 —— 那等于把两域的差别
 * 搬进界面，而不是消掉它。判据仍然只有一份：目录枚举与 id 白名单走 `safeTaskId`（与
 * `readTaskDeclarations` 同一条），文档解析走 `readTaskBrief`（那一份已经复用 `parseKbDoc`）。
 *
 * 两条口径沿用本文件立的规矩：
 *  ① 目录不存在 = `missing`（任务书是可选的），其他系统错 = `unreadable` + 带码的 error；
 *  ② 单份坏了 ⇒ 跳过并**点名**（`unreadable`），不因此把整表读成空 —— 空表会被界面
 *     读成「任务规划链里一份文档都没有」，那就是拿一次读失败冒充一次查证。
 *
 * `term` = 字面检索（与知识库 `mode:'literal'` 同口径：整段小写后子串匹配，不做分词/打分排序）。
 */
export interface TaskDocListRead {
  source: TaskReadSource
  /** 与 `GET /api/knowledge` 那份 `files` **同形**：同一块板两种数据靠这一条对齐 */
  docs: KbFile[]
  /** 名字合法但读不出来的那些（不是「没有」，下一步动作相反） */
  unreadable: string[]
  scanned: number
  /** 目录下不是任务书命名的 `.md`（board.md 之类）：不计入也不猜 */
  dropped: number
  error?: string
}

export function listTaskDocs(paths: TaskPaths = DEFAULT_TASK_PATHS, term = ''): TaskDocListRead {
  let names: string[]
  try {
    names = fs.readdirSync(paths.tasksRoot)
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') {
      return { source: 'missing', docs: [], unreadable: [], scanned: 0, dropped: 0, error: `任务书目录不存在：${paths.tasksRoot}` }
    }
    return { source: 'unreadable', docs: [], unreadable: [], scanned: 0, dropped: 0, error: `读不出来（${code}）：${message}` }
  }
  const q = String(term ?? '').trim().toLowerCase()
  const docs: KbFile[] = []
  const unreadable: string[] = []
  let dropped = 0
  for (const name of names) {
    if (!name.endsWith('.md')) continue
    const id = safeTaskId(name.slice(0, -3))
    if (!id) { dropped++; continue }
    const b = readTaskBrief(id, paths)
    if (b.source !== 'ok') { unreadable.push(id); continue }
    if (q && !taskDocMatches(b, q)) continue
    docs.push({
      name,
      title: b.title || id,
      domain: b.domain,
      // 两格分开给（头部 / 正文派生），与知识库列举口同一口径 —— 合在一格会让标签面板
      // 的「有几篇」在两域按两种算法数
      tags: b.fmTags,
      inlineTags: b.inlineTags,
      aliases: b.aliases,
      // 任务书恒 global（见上面 `owner` 那格的注释）：这一格不填空，填了会被读成「没有归属」
      owner: b.owner || 'global',
      // 自述的改动日；取不到就是空串 —— 不拿文件 mtime 顶（那是在编一个没发生过的日期）
      modified: b.updated || b.created,
      body_snippet: b.body.slice(0, 100),
      links: b.links,
      propKeys: b.propKeys,
    })
  }
  // 按卡号数字排（字典序会把 排到 后面）：整本账本来就是按号排的，
  // 这一格只是让列举出来的顺序与账上那一列同序
  docs.sort((x, y) => numOfTaskDoc(x.name) - numOfTaskDoc(y.name))
  return { source: 'ok', docs, unreadable, scanned: names.length, dropped }
}

/**
 * 任务书那一档的**图数据**（用户 2026-10-09 第 8 条：「文件列表顶部切换到任务或者知识都是独立数据、
 * 并且换数据后知识关系图谱也能读到」）。
 * 交出去的形状必须与知识库那批 `kbDocs` 进 `buildKbGraph` 的是同一份 —— 图谱的判据（谁连谁、
 * 虚点、反链索引、度数）只许有一处；另写一份"任务书专用图"迟早一边算度数一边不算。
 * 所以这里只把**原文**摆出来，连线怎么算仍归 knowledge-store 那一份。
 * 名单复用 `listTaskDocs`（同一套"哪些文件算任务书"的判据：非 .md 跳过、卡号不合法跳过、
 * 读不通的点名），只有正文再取一次 —— 列举口那份给的是 100 字摘要，图要的是全文。
 */
export function taskGraphRows(paths: TaskPaths = DEFAULT_TASK_PATHS): Array<{ filename: string; [k: string]: unknown }> {
  const list = listTaskDocs(paths)
  const rows: Array<{ filename: string; [k: string]: unknown }> = []
  for (const d of list.docs) {
    const id = safeTaskId(String(d.name).replace(/\.md$/i, ''))
    if (!id) continue
    const b = readTaskBrief(id, paths)
    if (b.source !== 'ok') continue
    rows.push({
      filename: String(d.name),
      title: b.title || id,
      domain: b.domain || '',
      tags: b.fmTags,
      aliases: b.aliases,
      body: b.body,
      // 边的来源是这一格，不是 `body`：`buildKbGraph` 逐篇读 `d.related` 去连（知识库那批
      // 内存文档带的也是它）。只交原文而漏了 `related` ⇒ 屏上是 200 个孤点，
      // 读数会说"这一片没有互链"—— 那是句假话（实测：本笔第一版就这样，锁当场红了）。
      related: b.links,
      modified: b.updated || b.created,
      // 任务书恒 global（与列举口同一格口径）：留空会被读成「没有归属」那一档
      owner: 'global',
    })
  }
  return rows
}

/** 字面匹配：id / 标题 / 里程碑 / 指派 / 域 / 别名 / 标签 / 正文，整段小写后子串命中 */
function taskDocMatches(b: TaskBriefRead, q: string): boolean {
  const hay = [b.taskId, b.title, b.milestone, b.assignee, b.domain, b.body, ...b.aliases, ...b.tags].join('\n').toLowerCase()
  return hay.includes(q)
}

function numOfTaskDoc(name: string): number {
  const m = /^T-(\d+)/.exec(name)
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER
}

function firstHeading(body: string): string {
  const m = /^\s*#\s+(.+)$/m.exec(String(body || ''))
  return m ? clampText(m[1], 160) : ''
}

/* ───────────────────────── 愿景文档（一大项目一份） ───────────────────────── */

export interface VisionRead {
  source: TaskReadSource
  docs: VisionDoc[]
  /** 名字像愿景档但读不出来的那些（不静默当成「没有这份愿景」—— 两种下一步动作相反） */
  unreadable: string[]
  /** 解析后被丢掉的成员数（写了却不象卡号的那些），逐份累计 */
  droppedTasks: number
  error?: string
}

/**
 * 任务域**文档**（`.md`）的写：全部转发到 `atomic-write.ts` 的那一处实现。
 * 为什么本文件里只留一个转而不自己写 tmp+rename：那是「第二个写实现」，而 `task-flow` ⑥ 那条锁
 * 这次拦到的正是我自己刚加的两颗 `fs.writeFileSync`（愿景文档 + 任务书正文）。
 */
const writeFileAtomic = (file: string, text: string): { ok: boolean; error: string } => writeTextAtomic(file, text, 'task')

/**
 * 整表读 `.aziya/tasks/vision-*.md`（分组要的是全账，逐份单读就是 N 次 I/O 而绝大多数不存在）。
 * 三条口径与 `readTaskDeclarations` 一致：目录不存在 = `missing`（合法状态）、单份坏档跳过并点名、
 * 只认 `vision-<id>.md` 这个名字形状（其余文件归任务书那一侧的计数，不在这里猜）。
 */
export function readVisions(paths: TaskPaths = DEFAULT_TASK_PATHS): VisionRead {
  let names: string[]
  try {
    names = fs.readdirSync(paths.tasksRoot)
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') return { source: 'missing', docs: [], unreadable: [], droppedTasks: 0, error: `任务域目录不存在：${paths.tasksRoot}` }
    return { source: 'unreadable', docs: [], unreadable: [], droppedTasks: 0, error: `读不出来（${code}）：${message}` }
  }
  const docs: VisionDoc[] = []
  const unreadable: string[] = []
  let droppedTasks = 0
  for (const name of names) {
    const id = visionIdFromFileName(name)
    if (!id) continue
    try {
      const doc = parseKbDoc(fs.readFileSync(pathMod.join(paths.tasksRoot, name), 'utf8'), name)
      const n = normalizeVisionDoc({ ...doc, goal: doc.body }, id)
      if (n.rejected) { unreadable.push(name); continue }
      docs.push(n.doc)
      droppedTasks += n.doc.tasksDropped
    } catch (e) {
      const { message } = sysCode(e)
      // 一份坏愿景不该清空整表（同 readTaskDeclarations 那条），但要能被点名
      unreadable.push(`${name}（${message}）`)
    }
  }
  docs.sort((a, b) => a.id.localeCompare(b.id))
  return { source: 'ok', docs, unreadable, droppedTasks }
}

/** 单份愿景（详情板块打开那一组时用）；不合法的 id 直接拒，不去拼路径 */

/**
 * 写一份愿景文档（frontmatter 走 `serializeKbDoc` —— 那是本仓 store 自己那一份格式，
 * 另写一份序列化器就是 §0 硬规则 2 的反例；正文 = 目标原文）。
 *
 * 落盘失败要说得出系统码；**目录不存在时先建**（愿景是用户此刻要写的东西，与「读不制造文档」
 * 那条不同 —— 那条管的是读口顺手造一份空档冒充查过）。
 */
export function writeVision(input: { id: unknown; title?: unknown; tasks?: unknown; goal?: unknown }, paths: TaskPaths = DEFAULT_TASK_PATHS): { ok: boolean; rejected: string; file: string; tasksDropped: number } {
  const file = visionFileNameOf(input.id)
  if (!file) return { ok: false, rejected: `愿景 id 不合法（要像 vision-wq：小写字母开头，可含 . _ -）：${String(input.id || '（没给）')}`, file: '', tasksDropped: 0 }
  const id = file.slice(0, -3)
  const { doc, rejected } = normalizeVisionDoc({ title: input.title, tasks: Array.isArray(input.tasks) ? input.tasks : [], goal: input.goal }, id)
  if (rejected) return { ok: false, rejected, file: '', tasksDropped: 0 }
  if (!doc.tasks.length && !(Array.isArray(input.tasks) && input.tasks.length === 0)) {
    return { ok: false, rejected: `成员一条都没认出来（写了 ${String((input.tasks as unknown[])?.length ?? 0)} 条，全不象卡号）—— 要像 / b 这样写`, file, tasksDropped: doc.tasksDropped }
  }
  const text = serializeKbDoc({ ...visionDocToFields(doc), filename: file, body: doc.goal })
  const w = writeFileAtomic(pathMod.join(paths.tasksRoot, file), text)
  if (!w.ok) return { ok: false, rejected: `写不动愿景文档 —— ${w.error}`, file, tasksDropped: doc.tasksDropped }
  return { ok: true, rejected: '', file, tasksDropped: doc.tasksDropped }
}

/* ───────────────────────── 任务书正文（详情板块的「修改详细内容」） ───────────────────────── */

export interface TaskDocWriteResult {
  ok: boolean
  rejected: string
  /** 写之前那份的 frontmatter 键数与正文字节（回给调用方说「改了什么」用） */
  beforeBytes: number
  afterBytes: number
  /** 原文件里有、而这份规范没列的键：**原样保留**并计数（不丢就是不与别人的写法打脸） */
  keptKeys: number
  /** 整篇原文那一条保存的「起点不是盘上这一版」—— 调用方据此回 409，一个字都不写 */
  conflict?: boolean
  /** 冲突时盘上此刻那一版（界面摆「看盘上那份」要用它，不让人盲挑） */
  diskRaw?: string
  diskSha?: string | null
  /** 外部改动被**三方合并干净**时那句人话（与知识库那条 PUT 同名同义，界面在两个域读到同一句话） */
  merged?: string
}

/**
 * 写一份任务书（`.aziya/tasks/<T-xx>.md`）。两种交法落同一个文件、同一套边界：
 *  · **字段级**（详情板块的「详细内容」与「施工图」，以及退役前的那一屏）：给哪几格改哪几格；
 *  · **整篇原文**（`patch.raw`，统一阅读器的编辑 / 源码视图与属性表改一格）：见下面那条注释的三条边界。
 *
 * 四条边界，都不是洁癖：
 *  ① **已存在但读不出来的档 ⇒ 拒**（EACCES/EISDIR/坏 frontmatter）。这时候用户看到的空白页
 *     不是"没写过"，而去写就是唯一一次真覆盖（/记过的那条危害方向，一字未改地沿用）。
 *  ② **frontmatter 合并而不是重建**：从 `parseKbDoc` 拿回全部键，只覆盖这份规范认识的几格，
 *     其余原样带回。并行会话/外部 agent 往里加了自己的键（例如 `wq: {...}`），拿"规范"整份
 *     重写就是把别人的键洗掉 —— 本仓为「改格式」付过不止一次学费（//）。
 *  ③ **BOM 与行尾按读到的那份还原**（同 `task-board-store` 的字节级写回）。
 *  ④ 新建时不猜默认判据：`verify` 没给就不写这一键（写一条空的 `verify: []` 会让下游把
 *     「没声明」读成「声明了零条判据」，那是 §1.6 的另一种形状）。
 */
export function writeTaskDoc(
  rawId: unknown,
  patch: { title?: unknown; milestone?: unknown; gene?: unknown; assignee?: unknown; verify?: unknown; body?: unknown; raw?: unknown; base_sha?: unknown; base_raw?: unknown; force?: unknown },
  paths: TaskPaths = DEFAULT_TASK_PATHS,
): TaskDocWriteResult {
  const taskId = safeTaskId(rawId)
  if (!taskId) return { ok: false, rejected: `任务 id 不合法（要像 / b）：${String(rawId == null ? '' : rawId)}`, beforeBytes: 0, afterBytes: 0, keptKeys: 0 }
  const file = pathMod.join(paths.tasksRoot, `${taskId}.md`)
  let rawText: string | null = null
  let diskText: string | null = null
  let bom = false
  let eol = '\n'
  let beforeBytes = 0
  try {
    const buf = fs.readFileSync(file)
    beforeBytes = buf.length
    rawText = buf.toString('utf8')
    // 指纹按**盘上那一串原字**算（BOM 也在里面）—— `readTaskBrief` 交回给界面的 `rawSha` 就是这么算的
    //（它不剥 BOM）。这里若按剥过的那份算，一份带 BOM 的任务书每次保存都会被误判成「被别人改过」。
    diskText = rawText
    bom = rawText.charCodeAt(0) === 0xfeff
    if (bom) rawText = rawText.slice(1)
    eol = rawText.includes('\r\n') ? '\r\n' : '\n'
  } catch (e) {
    const { code } = sysCode(e)
    if (code !== 'ENOENT') {
      const { message } = sysCode(e)
      return { ok: false, rejected: `这份任务书读不出来（${code}）：${message} —— 我不在你看不见它内容的时候覆写它（那起灭档事故的成因就是这个顺序）`, beforeBytes: 0, afterBytes: 0, keptKeys: 0 }
    }
  }

  /* ── 整篇原文那一条口（统一阅读器：「编辑 / 源码」的保存、属性表里改一格，交的都是这份字）──
   * 与下面字段级那条**共用同一次读盘、同一套 BOM / 行尾还原、同一个原子写**：两套各写一遍就会落成
   * 「从源码保存会洗掉头部注释、从属性表改同样的字不会」—— 同一件事两个结果，没人说得清是哪条口动的手（§0 硬规则 2）。
   * 三条边界，都与知识库那条 PUT 对齐：
   *  ① **保形**：落的是 `spliceFrontmatter` 的结果 —— 只重写真的变了的那几行，注释、空行、键序与没动的正文逐字
   *    留着（判据在 lib/kb-frontmatter.ts 一份，不在这里另写）。
   *  ② **路径赢，但只赢在"这一行已经写了"的时候**：`id` / `filename` 被改成别的卡号时按这个文件的名字纠回来
   *    （§7「只从路径补，不接受调用方给」）；文件里**本来没有**那一行就**不补** —— 这一条口承诺的是「落的是你写的
   *    那份字」，补齐格子是迁移器（`tasks-doc-migrate.ts`）的活，保存一次都不替人做没要求的事。
   *  ③ **账的投影不许从这一格改**：`status` 变了就点名拒并指路 `/move`（静默丢掉 = 界面说「已保存」而账上根本没动）。
   * 起点闸同知识库那条：带 `base_sha` 而盘上此刻不是那一版 ⇒ 一个字都不写，交回盘上那一份给人挑。
   */
  if (typeof patch.raw === 'string') {
    const wantBase = typeof patch.base_sha === 'string' ? patch.base_sha.trim() : ''
    const diskSha = diskText === null ? null : shaOfDoc(diskText)
    // 参照物那一条：撞到外部改动先**三方合并**（判据 `lib/kb-merge.ts` 一处）
    // base = 调用方带的起点原文（我编辑的那一版）、mine = 这次交回来的整篇、theirs = 盘上此刻那份。
    // 行尾先统一到 `\n` 再合：盘上是 CRLF 而屏上是 LF 时，逐行比会"每行都不一样"，
    // 那不是冲突而是同一份字的两种写法 —— 合完之后落盘仍按这文件原来的 eol 还原（下面那一行 old 逻辑不动）。
    let docRaw: string = patch.raw
    let mergedNote = ''
    if (wantBase && patch.force !== true && wantBase !== (diskSha || '')) {
      const startRaw = typeof patch.base_raw === 'string' ? patch.base_raw.replace(/\r\n/g, '\n') : ''
      const diskLf = (rawText ?? '').replace(/\r\n/g, '\n')
      const m = startRaw && diskLf ? merge3(startRaw, docRaw.replace(/\r\n/g, '\n'), diskLf) : null
      if (m?.ok) {
        docRaw = m.text
        mergedNote = m.changed
          ? `这张卡的任务书被外部改过（Obsidian 或另一个窗口）—— 两边的改动都留下了，合并 ${m.changed} 处`
          : '这张卡的任务书被外部改过 —— 两边其实是同一份字，已按盘上那一版对齐'
      } else {
        // 同一行两边都改 ⇒ 维持今天这条「挡下并说清」：一个字都不写，把盘上那份交回界面（§1.6，不静默选一边）
        return { ok: false, rejected: '', beforeBytes, afterBytes: 0, keptKeys: 0, conflict: true, diskRaw: rawText ?? '', diskSha }
      }
    }
    const sp = splitFrontmatter(docRaw)
    if (sp.unclosed) {
      return { ok: false, rejected: '头部有开头的 --- 却没找到闭合线 —— 不猜半截 YAML，这次一个字都没写。把那条闭合线补上（或整块删掉）再保存', beforeBytes, afterBytes: 0, keptKeys: 0 }
    }
    const prevMeta: Record<string, unknown> = rawText === null ? {} : splitFrontmatter(rawText).meta
    const sameVal = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
    const touched = TASK_DOC_LEDGER_OWNED.filter((k) => !sameVal(prevMeta[k], sp.meta[k]))
    if (rawText !== null && touched.length) {
      return { ok: false, rejected: `「${touched.join(' / ')}」是任务账的投影，不能从任务书这一格改 —— 状态请走看板拖列或 /api/tasks/board/move。这一次一个字都没写`, beforeBytes, afterBytes: 0, keptKeys: 0 }
    }
    const forced: Record<string, unknown> = { ...sp.meta }
    for (const k of TASK_DOC_PATH_OWNED) {
      // 只纠"写了而写错了"的那一行；没写就不补（理由见上面 ② 那一段——现网一半任务书没有这两行）
      if (k in sp.meta) forced[k] = k === 'filename' ? `${taskId}.md` : taskId
    }
    // 原文没有可信头块（没开头那行 ---）⇒ 交回 null，这时候**原样落**，不凭空造一段头部
    const text = spliceFrontmatter(docRaw, forced, { body: sp.body }) ?? docRaw
    const out = (bom ? '\uFEFF' : '') + text.replace(/\n/g, eol)
    const w = writeFileAtomic(file, out)
    if (!w.ok) return { ok: false, rejected: `写不动任务书 —— ${w.error}`, beforeBytes, afterBytes: 0, keptKeys: 0 }
    return {
      ok: true, rejected: '', beforeBytes, afterBytes: Buffer.byteLength(out),
      ...(mergedNote ? { merged: mergedNote } : {}),
      keptKeys: Object.keys(forced).filter((k) => k !== 'filename' && !['title', 'milestone', 'gene', 'assignee', 'verify'].includes(k)).length,
    }
  }

  const merged: Record<string, unknown> = {}
  let keptKeys = 0
  if (rawText !== null) {
    let parsed: KbDocLike
    try {
      parsed = parseKbDoc(rawText, `${taskId}.md`)
    } catch (e) {
      const { message } = sysCode(e)
      return { ok: false, rejected: `这份任务书的 frontmatter 解析不出来：${message} —— 先修文件再编辑，别在看不见内容时覆写`, beforeBytes, afterBytes: 0, keptKeys: 0 }
    }
    // 正文没给就保留原正文（"改个标题顺手把施工图清空"是本函数唯一能造出的不可逆损失）
    for (const [k, v] of Object.entries(parsed)) {
      if (k === 'filename' || k === 'body') continue
      merged[k] = v
      if (['title', 'milestone', 'gene', 'assignee', 'verify'].includes(k)) continue
      keptKeys++
    }
    if (patch.body === undefined) merged.__body = String(parsed.body ?? '')
  }
  if (patch.title !== undefined) merged.title = clampText(patch.title, 160)
  if (patch.milestone !== undefined) merged.milestone = clampText(patch.milestone, 60)
  if (patch.gene !== undefined) merged.gene = clampText(patch.gene, 80)
  if (patch.assignee !== undefined) merged.assignee = clampText(patch.assignee, 60)
  if (patch.verify !== undefined) {
    const { checks, dropped } = normalizeChecks(patch.verify)
    if (dropped) return { ok: false, rejected: `判据里有 ${dropped} 条形状不对（不是对象 / 没有 desc），已拒 —— 半收半丢会让下一条锁以为这张卡只有 ${checks.length} 条判据`, beforeBytes, afterBytes: 0, keptKeys }
    merged.verify = checks
  }
  const body = patch.body === undefined ? String(merged.__body ?? '') : String(patch.body ?? '')
  delete merged.__body
  // 任务书域显式 keepOwner —— 与 `tasks-doc-migrate.ts` 的 renderTaskDoc 同一条口径。
  // 默认那一支剥的是 kb 域的派生键（DERIVED_DOC_KEYS 里含 owner），而 `owner` 在任务书规范里
  // 是必填格（恒 global，见 task-doc-spec 的 TASK_DOC_FIELDS）：不传就等于**写口写不出自己
  // 规范要求的那一格**（实测 67 份任务书里 15 份没有 owner，而 `--write` 也补不齐，因为渲染端又剥一遍）。
  const text = serializeKbDoc({ ...merged, filename: `${taskId}.md`, body }, { keepOwner: true })
  const out = (bom ? '\uFEFF' : '') + text.replace(/\n/g, eol)
  const w = writeFileAtomic(file, out)
  if (!w.ok) return { ok: false, rejected: `写不动任务书 —— ${w.error}`, beforeBytes, afterBytes: 0, keptKeys }
  return { ok: true, rejected: '', beforeBytes, afterBytes: Buffer.byteLength(out), keptKeys }
}

/**
 * 给一张卡的 `## 执行流` 追加一行——**追加式、封顶 SPINE_FLOW_MAX、terse**。
 * 走 `writeTaskDoc` 的「整篇原文」那条口（`base_sha` 乐观锁 + 三方合并），
 * 不是「字段级」的 `body` 覆盖（那条无锁——并发改会把彼此的活互相抹掉）。前文不动、只换
 * 正文里 `## 执行流` 那一段；并发改过的卡先三方合并、合不了则冲突拒、绝不盲覆。
 * 返回的是写后重解析的 `flow`（盘上真值），不拿本地拼的那串冒充事实。
 */
export function appendCardFlow(
  rawId: unknown,
  entry: string,
  paths: TaskPaths = DEFAULT_TASK_PATHS,
  options?: FlowAppendOptions,
): {
  ok: boolean
  reason?: string
  merged?: string
  flow?: string[]
  afterBytes?: number
} {
  const taskId = safeTaskId(rawId)
  if (!taskId) return { ok: false, reason: `任务 id 不合法（要像 / b）：${String(rawId == null ? '' : rawId)}` }
  const file = pathMod.join(paths.tasksRoot, `${taskId}.md`)
  let rawText: string
  try {
    rawText = fs.readFileSync(file).toString('utf8')
  } catch (e) {
    const { code } = sysCode(e)
    if (code === 'ENOENT') return { ok: false, reason: 'missing' }
    return { ok: false, reason: `读不出 ${file}（${code}）：${sysCode(e).message}` }
  }
  const entryText = String(entry).trim()
  if (!entryText) return { ok: false, reason: 'entry 为空——一行不写（"记了没内容"比不记更糟）' }
  let split
  try {
    split = splitFrontmatter(rawText)
  } catch (e) {
    return { ok: false, reason: `任务书头部读不出：${sysCode(e).message}` }
  }
  const { body: newBody } = appendFlowEntry(split.body, entryText, options)
  const result = writeTaskDoc(taskId, { raw: split.rawFrontmatter + '\n' + newBody, base_sha: shaOfDoc(rawText), base_raw: rawText }, paths)
  if (!result.ok) {
    return {
      ok: false,
      merged: result.merged,
      reason: result.conflict
        ? 'conflict：任务书刚被外部改过（Obsidian / 另一个窗口）—— 先以盘上那一份为准，重读后再追加'
        : result.rejected,
    }
  }
  return { ok: true, merged: result.merged ?? '', flow: parseFlow(newBody), afterBytes: result.afterBytes }
}

/**
 * 判据形状逐条验：不是对象 / 没有 `desc` 的一律丢掉并计数（拿一半丢一半冒充整表可用更坏）。
 *
 * 字段名一律照 **`verify.assert` 的断言规则**（`op/path/expected/weight/flags/desc`，见
 * `verify-assert/assert-engine.ts` 的 `AssertionRule` 与 `evalRule`），本文件不做翻译。
 * 为什么不翻译：翻译层就是同一件事的第二份定义（§0 硬规则 2），而它坏得很难看 ——
 * 若这里收 `expect` 而引擎读 `expected`，每条判据都拿到「没给期望值」，验证会**跑完并且全是红**，
 * 看起来像「这活没干成」，实际是链路自己把判据喂丢了（2026-09-30 连边前读三个引擎签名实测到这一条）。
 * 所以判据的合法词汇表只有那份，缺一个键就是没声明，不猜同义词。
 */
function normalizeChecks(raw: unknown): { checks: TaskCheck[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : []
  const checks: TaskCheck[] = []
  let dropped = 0
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { dropped++; continue }
    const o = item as Record<string, unknown>
    const desc = String(o.desc == null ? '' : o.desc).trim()
    if (!desc) { dropped++; continue }
    const c: TaskCheck = { desc: clampText(desc, 120) }
    for (const k of ['op', 'path', 'flags'] as const) {
      if (typeof o[k] === 'string' && (o[k] as string).trim()) c[k] = clampText(o[k], k === 'path' ? 120 : 40)
    }
    const e = o.expected
    if (typeof e === 'number' && Number.isFinite(e)) c.expected = e
    else if (typeof e === 'boolean') c.expected = e
    else if (typeof e === 'string') c.expected = clampText(e, 200)
    if (typeof o.weight === 'number' && Number.isFinite(o.weight)) c.weight = Math.max(0, Math.min(100, Math.round(o.weight)))
    checks.push(c)
  }
  return { checks, dropped }
}

function isMoveShape(x: Record<string, unknown>): x is Record<string, unknown> & TaskMove {
  return (
    typeof x.moveId === 'string' && !!x.moveId &&
    typeof x.taskId === 'string' && !!x.taskId &&
    typeof x.agentId === 'string' && !!x.agentId &&
    typeof x.at === 'string' && typeof x.expiresAt === 'string' &&
    (x.kind === 'claim' || x.kind === 'drag' || x.kind === 'undo') &&
    typeof x.from === 'string' && COLUMN_RE.test(x.from) &&
    typeof x.to === 'string' && COLUMN_RE.test(x.to) &&
    typeof x.fromStatus === 'string' && typeof x.toStatus === 'string'
  )
}

/**
 * 活动流水读口（纯读）。坏行按 `readJsonl` 计数带回，坏形状按条计 `badRows` 并点名。
 *
 * 为什么把 `kind/from/to` 列进**形状闸**而不是可选：一条没有列位的行没法参与「谁在做」与撤销，
 * 收下它就等于在流水里堆读不出来的东西（下次有人来算就要猜）。宁可判成坏行并报条数。
 */
export function readMoves(paths: TaskPaths = DEFAULT_TASK_PATHS): { moves: TaskMove[]; badLines: number; badRows: number } {
  const { items, badLines } = readJsonl<Record<string, unknown>>(paths.movesFile)
  const moves: TaskMove[] = []
  let badRows = 0
  for (const it of items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) { badRows++; continue }
    if (!isMoveShape(it)) { badRows++; continue }
    moves.push({
      moveId: it.moveId,
      taskId: it.taskId,
      agentId: it.agentId,
      at: it.at,
      expiresAt: it.expiresAt,
      kind: it.kind,
      from: it.from as MoveColumn,
      to: it.to as MoveColumn,
      fromStatus: it.fromStatus,
      toStatus: it.toStatus,
      ...(typeof it.agentName === 'string' && it.agentName ? { agentName: it.agentName } : {}),
      ...(typeof it.reason === 'string' && it.reason ? { reason: clampText(it.reason, NOTE_MAX) } : {}),
      ...(typeof it.undoOf === 'string' && it.undoOf ? { undoOf: clampText(it.undoOf, 40) } : {}),
      ...(typeof it.note === 'string' && it.note ? { note: clampText(it.note, NOTE_MAX) } : {}),
    })
  }
  return { moves, badLines, badRows }
}

/** 同 id 取末条（append-only 之上的标准读法，`jsonl-store.ts:40` 的口径） */
export function latestMoveOf(taskId: string, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskMove | null {
  const { moves } = readMoves(paths)
  let hit: TaskMove | null = null
  for (const c of moves) if (c.taskId === taskId) hit = c
  return hit
}

/**
 * 此刻这张卡的有效持有人（含同人重领要用的那条）。
 * 两条判据：① **末条得把她放进「进行中」**（`to==='doing'`）—— 一条「拖去归档」的动作也是这条卡的
 * 最新动作，不判这一条就会在归档列里挂一个持有人；② 到期时刻为**空 = 不过期**（人的一次指派），
 * 有值才比。时间比较一律走 `stampMs`（单点：无 Z 的历史串按 UTC 解释，不许 new Date(串) 按本地读）。
 */
export function activeHolderOf(taskId: string, nowMs: number, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskMove | null {
  const latest = latestMoveOf(taskId, paths)
  if (!latest || latest.to !== 'doing') return null
  if (!latest.expiresAt.trim()) return latest
  return stampMs(latest.expiresAt) > nowMs ? latest : null
}

/** 写一条活动流水：形状闸在写口，不在调用方 —— 少一个键的档一旦落盘，下次读就变成坏行 */
export function appendMove(input: TaskMove, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskMove {
  const row: TaskMove = {
    moveId: clampText(input.moveId, 40),
    taskId: String(input.taskId || ''),
    agentId: String(input.agentId || ''),
    at: String(input.at || ''),
    expiresAt: String(input.expiresAt || ''),
    kind: input.kind,
    from: input.from,
    to: input.to,
    fromStatus: String(input.fromStatus || ''),
    toStatus: String(input.toStatus || ''),
  }
  if (!safeTaskId(row.taskId)) throw new Error(`写入被拒：taskId 不合法 ${JSON.stringify(input.taskId)}`)
  if (!row.agentId) throw new Error('写入被拒：agentId 为空 —— 活动流水必须指名是谁做的这个动作（没人认领的流水没法复盘）')
  if (!row.moveId || !row.at) throw new Error('写入被拒：moveId/at 缺一不可')
  if (!MOVE_COLUMNS.includes(row.from) || !MOVE_COLUMNS.includes(row.to)) throw new Error(`写入被拒：列位不合法（from=${row.from} to=${row.to}，合法: ${MOVE_COLUMNS.join(' / ')}）`)
  if (!row.toStatus.trim()) throw new Error('写入被拒：toStatus 为空 —— 这一行没有说清状态列被写成了什么')
  // 领取必须带 TTL：agent 的进程会死，不过期的领取会让这张卡永远挂在她的名下（界面上就是一直显示她在做）。
  // 拖动与撤销刻意不要求 —— 人的一次指派没有"到期"这回事。
  if (row.kind === 'claim' && !row.expiresAt.trim()) throw new Error('写入被拒：kind=claim 必须带 expiresAt（到期时刻为空 = 永不过期，那会把一张卡永久锁在一个可能已经不在的进程上）')
  if (row.expiresAt.trim() && stampMs(row.expiresAt) <= stampMs(row.at)) throw new Error('写入被拒：到期时刻不晚于本次动作时刻')
  if (row.kind === 'undo' && !input.undoOf) throw new Error('写入被拒：undo 必须带 undoOf（撤销哪一条）—— 说不清撤的谁就不许落这一行')
  if (input.agentName) row.agentName = clampText(input.agentName, 60)
  if (input.reason) row.reason = clampText(input.reason, NOTE_MAX)
  if (input.undoOf) row.undoOf = clampText(input.undoOf, 40)
  if (input.note) row.note = clampText(input.note, NOTE_MAX)
  appendJsonl(paths.movesFile, [row])
  return row
}

/** 结项流水读口（纯读，同 readMoves 的三件套） */
export function readRuns(paths: TaskPaths = DEFAULT_TASK_PATHS): { runs: TaskRun[]; badLines: number; badRows: number } {
  const { items, badLines } = readJsonl<Record<string, unknown>>(paths.runsFile)
  const runs: TaskRun[] = []
  let badRows = 0
  for (const it of items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) { badRows++; continue }
    const runId = typeof it.runId === 'string' ? it.runId : ''
    const taskId = typeof it.taskId === 'string' ? it.taskId : ''
    const agentId = typeof it.agentId === 'string' ? it.agentId : ''
    const verdict = typeof it.verdict === 'string' ? it.verdict : ''
    if (!runId || !safeTaskId(taskId) || !agentId || !verdict) { badRows++; continue }
    const row: TaskRun = {
      runId,
      taskId,
      agentId,
      verdict,
      steps: Array.isArray(it.steps) ? (it.steps as unknown[]).slice(0, STEP_MAX).map((s) => clampText(s, 80)).filter(Boolean) : [],
      at: typeof it.at === 'string' ? it.at : '',
    }
    if (typeof it.moveId === 'string' && it.moveId) row.moveId = it.moveId
    if (typeof it.agentName === 'string' && it.agentName) row.agentName = clampText(it.agentName, 60)
    if (typeof it.score === 'number' && Number.isFinite(it.score)) row.score = it.score
    if (typeof it.geneRef === 'string' && it.geneRef) row.geneRef = clampText(it.geneRef, 80)
    if (typeof it.summary === 'string' && it.summary) row.summary = clampText(it.summary, SUMMARY_MAX)
    if (typeof it.milestone === 'string' && it.milestone) row.milestone = clampText(it.milestone, 60)
    runs.push(row)
  }
  return { runs, badLines, badRows }
}

export function latestRunOf(taskId: string, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskRun | null {
  const { runs } = readRuns(paths)
  let hit: TaskRun | null = null
  for (const r of runs) if (r.taskId === taskId) hit = r
  return hit
}

export function appendRun(input: TaskRun, paths: TaskPaths = DEFAULT_TASK_PATHS): TaskRun {
  const row: TaskRun = {
    runId: clampText(input.runId, 40),
    taskId: String(input.taskId || ''),
    agentId: String(input.agentId || ''),
    verdict: String(input.verdict || ''),
    steps: Array.isArray(input.steps) ? input.steps.slice(0, STEP_MAX).map((s) => clampText(s, 80)).filter(Boolean) : [],
    at: String(input.at || ''),
  }
  if (!safeTaskId(row.taskId)) throw new Error(`写入被拒：taskId 不合法 ${JSON.stringify(input.taskId)}`)
  if (!row.agentId) throw new Error('写入被拒：agentId 为空 —— 结项必须指名是谁做的')
  if (!row.verdict) throw new Error('写入被拒：verdict 为空（拿不到裁决就别结项，不许折成 PASS）')
  if (!row.runId || !row.at) throw new Error('写入被拒：runId/at 缺一不可')
  if (input.moveId) row.moveId = clampText(input.moveId, 40)
  if (input.agentName) row.agentName = clampText(input.agentName, 60)
  if (typeof input.score === 'number' && Number.isFinite(input.score)) row.score = input.score
  if (input.geneRef) row.geneRef = clampText(input.geneRef, 80)
  if (input.summary) row.summary = clampText(input.summary, SUMMARY_MAX)
  // 只认那两个来源词；别拿「没给」折成 widget —— 那会把一次未知来源写成有人签字
  if (input.summaryFrom === 'widget' || input.summaryFrom === 'report') row.summaryFrom = input.summaryFrom
  if (input.milestone) row.milestone = clampText(input.milestone, 60)
  appendJsonl(paths.runsFile, [row])
  return row
}

/** 流水 id：前缀 + base36 时刻 + 短随机（与 takeover/capsule 那几份同形状，跨进程不撞） */
export function newFlowId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 6)}`
}

/** 写侧用的时间戳单点（调用方不各自 new Date().toISOString()，那份口径；偏移给「算好的未来时刻」用） */
export function flowStamp(offsetMs = 0): string {
  return stampAt(Date.now() + offsetMs)
}

/** 结构判据的键（读数用；判据本身在 lib/task-ledger.ts 一处，本文件不重写） */
const ISSUE_KEYS = ['dup', 'incomplete', 'oddStatus', 'regressions', 'broken', 'wrongColumns', 'dangling'] as const

/**
 *任务账健康度一行（开机横幅用）。为什么落点在这：写侧要回答「这张卡在不在账上」，
 * 读侧要回答「账本结构现在有没有问题」—— 两件事共读同一份判据（lib/task-ledger.ts 一处），
 * 不在包外再抄第二份正则（AGENTS.md §5 那条口径）。
 * 「待办/进行中」这一维也不在这里再写一遍：`countOpen` 就是它（lib/task-ledger.ts 单点计数），
 * 这里**不引 `planView`** —— 落盘层要的只是一格读数，拖进规划视图就把「挑卡」那半带进来了
 * （test/unit/task-flow.test.ts ⑥ 钉的就是这条边界）。
 */
export function ledgerHealthLine(paths: TaskPaths = DEFAULT_TASK_PATHS): { ok: boolean; line: string; issues: LedgerIssues | null } {
  // 读**整本账**（活跃卷 + 历史卷）：只看活跃卷会把已搬走的 181 张判成"账上没有" ⇒ 25 条假悬空（实测）
  const read = readLedgerAllDoc(paths)
  if (read.source !== 'ok') return { ok: false, line: `任务账读不出来（${read.source}）：${read.error || '原因未给出'}`, issues: null }
  const rows = parseLedger(read.text)
  const open = countOpen(rows)
  const issues = ledgerIssues(read.text)
  const bad = ISSUE_KEYS.reduce((n, k) => n + (issues[k]?.length || 0), 0)
  return {
    ok: bad === 0,
    line: `任务账${rows.length} 张卡（待办/进行中 ${open}），结构判据 ${bad ? `${bad} 处待修` : '零问题'}`,
    issues,
  }
}

/**
 * 「这卡在不在账上」—— 领取与结项的前置校验（不在就不许落一条像结论的记录）。
 * 按**整本账**判：终态卡搬进历史卷不等于它不在账上（§2.19 规矩②：分卷不是淘汰）。
 */
export function ledgerHasTaskId(rawId: unknown, paths: TaskPaths = DEFAULT_TASK_PATHS): boolean {
  const id = safeTaskId(rawId)
  if (!id) return false
  return parseLedger(readLedgerAllDoc(paths).text).some((r) => r.id === id)
}
