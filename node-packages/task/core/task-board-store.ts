/**
 * task-board-store.ts — 任务清单权威源 .aziya/tasks/board.json 的读写 + 任务账导出。
 * board.json 是真相，任务账表是导出视图；判据与形状全在 lib/task-board.ts，本文件只管
 * 路径合法/形状合法/读写不撒谎/字节级写回。
 * 五条边界：① 读不制造盘上状态（missing 不写空档；unreadable 带系统码）；② 导出是三方对账
 * （md 变了以 md 为准，拿 board 覆盖会静默抹掉别人刚追加的行）；③ 坏 JSON 不当空表（读失败拒编辑）；
 * ④ 字节级写回（BOM/行尾按读到的那份还原）；⑤ 跨进程不加锁（一份 data 只该一个后端写，加锁只造第二种不确定性）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { TASK_LEDGER_FILE, TASK_BOARD_FILE, TASKS_ROOT } from '../../../src/core-runtime-data.ts'
import { parseLedger, LEDGER_ROW_RE, type LedgerRow } from './task-ledger.ts'
import { HISTORY_DIR_NAME, volumeOfHistoryFile, splitCardsByVolume, isTerminalStatus } from './task-ledger-volume.ts'
import {
  textFingerprint,
  emptyBoard,
  mergeMdIntoBoard,
  normalizeBoard,
  renderLedgerRows,
  cleanStatusValue,
  clampLen,
  applyCardEdit,
  applyCardAdd,
  applyCardRemove,
  applyStatusMove,
  applyMoveUndo,
  holdersFromMoves,
  visionText,
  type TaskBoard,
  type TaskCard,
  type CardPatch,
  type MergeResult,
} from './task-board.ts'
import { readLedgerDoc, readLedgerAllDoc, safeTaskId, appendMove, readMoves, newFlowId, flowStamp, type TaskMove, type TaskPaths, type TaskReadSource } from './task-store.ts'
import { writeTextAtomic } from '../../../src/core-atomic-write.ts'
import type { MoveColumn } from './task-doc-spec.ts'
import { sysCode } from '../../../src/sys-error.ts'
/** 与 `task-store.ts` 的 `TaskPaths` 同形的一组落点（同一域，测试注临时目录进来即整域离盘） */
export interface BoardPaths {
  ledgerFile: string
  boardFile: string
  tasksRoot: string
  /**
   * 历史卷目录（宪法 §2.19）。**可选**：老调用方（含一批单测）只给三格，缺它时按
   * `<tasksRoot>/history` 推 —— 不给就崩会让"加了一格路径"变成一次全仓改签名，而这一格
   * 从来只有一个合法值（同 §0 硬规则 2 那条：能推导的就不该让人再传一遍）。
   */
  historyDir?: string
}
export const DEFAULT_BOARD_PATHS: BoardPaths = {
  ledgerFile: TASK_LEDGER_FILE,
  boardFile: TASK_BOARD_FILE,
  tasksRoot: TASKS_ROOT,
  historyDir: pathMod.join(TASKS_ROOT, HISTORY_DIR_NAME),
}

/** 历史卷目录：没给就按 `tasksRoot` 推（唯一实现，别处不要手拼 `tasks/history`） */
export function historyDirOf(paths: BoardPaths = DEFAULT_BOARD_PATHS): string {
  return String(paths.historyDir || '').trim() || pathMod.join(paths.tasksRoot, HISTORY_DIR_NAME)
}

/**
 * 读历史卷里的全部账行（终态卡搬走之后，它们**只**住在这里）。
 *
 * 为什么 sync 必须把这一份也喂进 `mergeMdIntoBoard`：那里有一条「board 有、md 没有 ⇒ 本轮导出
 * 把它带回去」的 `restored` 支。分卷之后活跃卷里**故意**没有终态行 —— 不把历史卷一起读进来，
 * 每一次同步都会把刚搬走的 181 行**原样写回 `board.md`**，瘦身在下一秒被自己撤销。
 * 「少读一个来源」与「多写一个文件」在这里是同一个错的两面。
 *
 * 只读不写：历史卷封卷后不再重写（要改那张卡，先 move 回活跃态 —— §2.19 规矩 ③），
 * 所以这里不参与 `lastExportFp`，也不判「有人改过」。
 */
function readHistoryRows(paths: BoardPaths = DEFAULT_BOARD_PATHS): { rows: LedgerRow[]; files: string[] } {
  const dir = historyDirOf(paths)
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return { rows: [], files: [] } // 目录还不存在 = 还没封过卷，不是错误（读不制造盘上状态，边界 ①）
  }
  const files: string[] = []
  const rows: LedgerRow[] = []
  for (const n of names.sort()) {
    if (!volumeOfHistoryFile(n)) continue
    const p = pathMod.join(dir, n)
    let text = ''
    try {
      text = fs.readFileSync(p, 'utf8')
    } catch {
      continue // 单卷读不动就跳过它，但**不**静默：调用方拿 files 对账（少一卷会在报告里露出来）
    }
    files.push(n)
    rows.push(...parseLedger(text))
  }
  return { rows, files }
}

/** 原子整档写回（tmp + rename 那一处在 `atomic-write.ts`，本文件不再自带一份）。裸 writeFileSync
 *  被截断后，下一次读会把它判成坏档 ⇒ 编辑口从此拒绝一切改动 —— 那比丢一次写更糟，所以必须原子。 */
function writeJsonAtomic(file: string, doc: unknown): { ok: boolean; error: string } {
  const w = writeTextAtomic(file, JSON.stringify(doc, null, 2) + '\n', 'task-board')
  return { ok: w.ok, error: w.ok ? '' : `落盘失败（${w.error}）` }
}

/** 读清单（纯读，不造文件）。坏 JSON ⇒ `unreadable` 且**不覆盖**（见文件注第 3 条） */
export function readBoard(paths: BoardPaths = DEFAULT_BOARD_PATHS): { source: TaskReadSource; board: TaskBoard; dropped: number; bytes: number; error?: string } {
  let raw: string
  try {
    raw = fs.readFileSync(paths.boardFile, 'utf8')
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') return { source: 'missing', board: emptyBoard(), dropped: 0, bytes: 0, error: `清单文件还不存在：${paths.boardFile}` }
    return { source: 'unreadable', board: emptyBoard(), dropped: 0, bytes: 0, error: `读不出来（${code}）：${message}` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch (e) {
    return { source: 'unreadable', board: emptyBoard(), dropped: 0, bytes: Buffer.byteLength(raw), error: `JSON 解析失败：${String(e)}` }
  }
  const { board, dropped } = normalizeBoard(parsed)
  return { source: 'ok', board, dropped, bytes: Buffer.byteLength(raw) }
}

/** 整表写回（唯一写者口径：先读→改→原子写；返回改完的清单，改不动就抛） */
export function writeBoard(board: TaskBoard, paths: BoardPaths = DEFAULT_BOARD_PATHS): { ok: boolean; error: string } {
  const { board: clean } = normalizeBoard(board)
  return writeJsonAtomic(paths.boardFile, { ...clean, version: board.version || 1 })
}

/**任务账里那段「连续的 T- 行」的原文与位置（导出只替换这一段，其余字节一字不动） */
export interface LedgerTableBlock {
  start: number
  end: number
  text: string
  /** 表头分隔行（`|---|---|---|---|`）的行号；表是空的时导出插在这行之后 */
  headerLine: number
}

export function locateLedgerTable(lines: string[]): LedgerTableBlock {
  let start = -1
  let end = -1
  let headerLine = -1
  // 节锚点两种形状都要认：`## 3.` 是账本寄在 AGENTS.md 里的老形状（它是那份文档的第 3 节），
  // `## 任务清单` 是 2026-10-05 搬进独立文件 `.aziya/tasks/board.md` 之后的节名。
  // 别删前者 —— 盘上可能还留着旧形状的副本，识别不出就直接整份拒绝导出，那是最坏的一类失败。
  const secIdx = lines.findIndex((l) => /^## 3\./.test(l) || /^## 任务清单/.test(l))
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    // 分隔行形状：`|---|` / `|:---|`。刻意要求它在 `## 3.` 之后 —— 否则 §2 那张「字段/说明」
    // 表的分隔行会被当成任务账的插入点，导出就插错地方了（本仓「按锚点取段」那一族的反面教材）。
    if (headerLine < 0 && secIdx >= 0 && i > secIdx && /^\|[\s:-]*(?:\|[\s:-]*)+\|$/.test(l.trim())) headerLine = i
    if (LEDGER_ROW_RE.test(l)) {
      if (start < 0) start = i
      end = i
    }
  }
  return { start, end, text: start < 0 ? '' : lines.slice(start, end + 1).join('\n'), headerLine }
}

/** 一行的卡号（与 `parseLedger` 同一取法：摘外框竖线后第一格，再剥掉可能的 `[[ ]]` 双链壳） */
function rowIdOf(line: string): string {
  const cell0 = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ')[0].trim()
  return cell0.replace(/^\[\[/, '').replace(/\]\]$/, '')
}

const isRowLine = (l: string): boolean => LEDGER_ROW_RE.test(l)

/**
 * 一行的**可比键**：拿 `parseLedger` 读出四格（同一份读法，不另写第二套拆格规则），
 * 再把全角 `｜` 折回 `|` 拼起来。只用来判「这一行到底变没变」，**不**用来写盘。
 *
 * 为什么必须走 parseLedger 而不是自己 split：账里有若干行的正文合法带着 ` | `
 * （实测 //三行，例如 `git diff --cached --name-only` 后面跟着 `| grep -c …`），
 * `parseLedger` 对这种行的读法是「多切几刀，状态取最后几格重新拼回去」。
 * 第一版 rowKey 自己按 ' | ' 拆格再拼，两侧格子数不同 ⇒ 键不相等 ⇒ 那三行被重写、
 * 正文里的竖线换成全角 —— 一次「同步」改了别人代码片段里的字符。
 * 用同一个读口就没有这个问题：两侧都是同一套逻辑四格，值没变就是没变。
 */
function rowKey(line: string): string {
  const r = parseLedger(line)[0]
  if (!r) return '\u0000' + line.trim()
  const back = (s: string) => String(s || '').replace(/｜/g, '|')
  // ID 格的原始写法（`[[T-xx]]` 双链 vs 纯 `T-xx`）也算差异：否则导出会把双链归一回纯 ID，
  // 清单的双链写不进盘（2026-10-05 裁定要持久化双链）。其余四格仍按读回来的样子比，不比全角/半角。
  const rawIdCell = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ')[0].trim()
  return [rawIdCell, back(r.task), back(r.basis), back(r.status)].join('\u0001')
}

/**
 * 纯文本手术：把清单里的行**逐行贴回**任务账那一段。
 * 单列成函数是为了让「插错位置 / 吃掉别的章节 / 换掉行尾」这类事故能被单测直接证伪，
 * 不必真去改一份文档。
 *
 * **为什么不整段替换**（第一版那么写，被自己的量尺教育了一次）：那份表实测有 39 万字符、
 * 151 行，而行与行之间夹着 10 个空行（历史成因，/那一段就是）。整段替换会把这些空行
 * 压成一份紧凑表 ⇒ 一次「某人改了一张卡的状态」 produces 一个 142 行的 diff，把别人那些一字未动
 * 的行全部重排。本仓反复记录的踩踏成因**从来不是内容，是时机 + 格式**（//）：
 * 这棵树里同时有三个会话在往任务账追加行，一次格式重排就是给每个人制造一次冲突。
 * 现在只改「内容真的变了」的那一行，新卡接在最后一条行之后，被显式删除的那一行拿走
 * （连带它后面紧跟的一个空行，避免连排空行随删除次数增长），其余字节不动。
 *
 * 按行插入而不是塞整串：`lines` 不含行尾，而 rowsText 是多行串 —— 直接塞进去，后面 `join(eol)`
 * 只在串的**外围**换成 CRLF，串内部换行仍是裸 LF ⇒ CRLF 文档被导出一次就长出混合行尾。
 */
export function spliceLedgerRows(lines: string[], rowsText: string): { lines: string[]; changed: boolean; reason: string } {
  const block = locateLedgerTable(lines)
  const want = new Map<string, string>()
  const order: string[] = []
  for (const l of rowsText.length ? rowsText.split('\n') : []) {
    const id = rowIdOf(l)
    if (!id || !isRowLine(l)) continue
    if (!want.has(id)) order.push(id)
    want.set(id, l)
  }
  if (block.start < 0) {
    if (block.headerLine < 0) return { lines, changed: false, reason: '找不到任务账的表头分隔行，没敢动这份文档' }
    if (!order.length) return { lines, changed: false, reason: '清单为空且表里本来就没有行，不写' }
    return { lines: [...lines.slice(0, block.headerLine + 1), '', ...order.map((id) => want.get(id)!), ...lines.slice(block.headerLine + 1)], changed: true, reason: '' }
  }
  const blockLines: string[] = []
  const consumed = new Set<string>()
  for (let i = block.start; i <= block.end; i++) {
    const l = lines[i]
    if (!isRowLine(l)) { blockLines.push(l); continue }
    const id = rowIdOf(l)
    if (want.has(id)) {
      consumed.add(id)
      const rendered = want.get(id)!
      // 值没变就**保留盘上那一行的原始字节**，不写我的规范化版本。
      // `draftRow` 会把正文里的 `|` 换成全角 `｜`（表格语法要求），而账里有若干行合法带着
      // 竖线（实测 那行写着 `role:'owner'|'support'`）—— 少了这一步比较，一次同步就会
      // 把别人那几十行各改一个字符：内容等价而字节不同，正是给正在写这份文档的会话制造冲突。
      // 比的是「四格读回来的样子」，不是整串文本：空格与全角/半角竖线的差别不算值的变化。
      blockLines.push(rowKey(l) === rowKey(rendered) ? l : rendered)
      continue
    }
    // 清单不再要这一行（被显式删除）⇒ 拿走它；紧跟其后的空行只在「前一条留下的也是空行」时一起拿走
    if (lines[i + 1] !== undefined && lines[i + 1].trim() === '' && blockLines.length && blockLines[blockLines.length - 1].trim() === '') i += 1
    continue
  }
  const pending = order.filter((id) => !consumed.has(id))
  if (pending.length) {
    let lastRow = -1
    blockLines.forEach((l, j) => { if (isRowLine(l)) lastRow = j })
    blockLines.splice(lastRow < 0 ? blockLines.length : lastRow + 1, 0, ...pending.map((id) => want.get(id)!))
  }
  const next = [...lines.slice(0, block.start), ...blockLines, ...lines.slice(block.end + 1)]
  return { lines: next, changed: next.join('\n') !== lines.join('\n'), reason: '' }
}

/**
 * 账本原文的字节级读法（导出必须走这条，不能走 `readLedgerDoc`）。
 * 理由见文件注第 4 条：`readLedgerDoc` 剥 BOM 是对读判据负责，对写回就是改文档格式。
 */
function readLedgerRaw(file: string): { source: TaskReadSource; text: string; bom: boolean; eol: string; error: string } {
  let buf: Buffer
  try {
    buf = fs.readFileSync(file)
  } catch (e) {
    const { code, message } = sysCode(e)
    if (code === 'ENOENT') return { source: 'missing', text: '', bom: false, eol: '\n', error: `账本文件不存在：${file}` }
    return { source: 'unreadable', text: '', bom: false, eol: '\n', error: `读不出来（${code}）：${message}` }
  }
  let text = buf.toString('utf8')
  const bom = text.charCodeAt(0) === 0xfeff
  if (bom) text = text.slice(1)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  return { source: 'ok', text, bom, eol, error: '' }
}

function writeLedgerRaw(file: string, lines: string[], bom: boolean, eol: string): { ok: boolean; error: string } {
  const w = writeTextAtomic(file, (bom ? '\uFEFF' : '') + lines.join(eol), 'task-ledger')
  return { ok: w.ok, error: w.ok ? '' : `写不动账本（${w.error}）` }
}

export interface SyncReport {
  ok: boolean
  error: string
  /** 本轮合并说了什么（导进 board 的 / md 赢的 / 被带回去的 / 按显式删除拿掉的） */
  imported: string[]
  mdWins: string[]
  restored: string[]
  droppedByDelete: string[]
  blankTask: string[]
  /** 被 `pendingExport` 保住、这一轮没按表导的那些卡号（见 `TaskBoard.pendingExport` 那条注释） */
  kept: string[]
  /** 本轮结束时还欠任务账的那几行（写进去就成了空表；不写出来调用方就说不出「为什么刚改的又弹回去了」） */
  pendingExport: string[]
  /** md 与上次导出不同 ⇒ 有人直接改过账本（本轮以 md 为准导进 board） */
  mdTouched: boolean
  cards: number
  wroteBoard: boolean
  wroteLedger: boolean
  ledgerError: string
  /** 本轮参与对账的历史卷文件名（§2.19）；空数组 = 还没封过卷 */
  historyFiles: string[]
  /** 从历史卷读回的账行数 —— 「搬走了多少行」的读数，少了说明某卷没读到 */
  historyRows: number
}

function emptyReport(error: string): SyncReport {
  return { ok: false, error, imported: [], mdWins: [], restored: [], droppedByDelete: [], blankTask: [], kept: [], pendingExport: [], mdTouched: false, cards: 0, wroteBoard: false, wroteLedger: false, ledgerError: error, historyFiles: [], historyRows: 0 }
}

/**
 * 一次对账 + 双写：读 md 与 board → 合并 → 落 board → 导出任务账。
 * 这是**唯一**的同步入口（界面的每次改动、工具的每次改动、启动时的一次补齐都走它），
 * 于是「谁改了 md」这件事永远只有一处判据。
 */
export function syncLedgerAndBoard(paths: BoardPaths = DEFAULT_BOARD_PATHS, nowIso = '', opts: { justWrote?: string[] } = {}): SyncReport {
  const raw = readLedgerRaw(paths.ledgerFile)
  if (raw.source !== 'ok') return emptyReport(`读不到任务账（${raw.source}）：${raw.error || '原因未给出'}`)
  // §2.19：账现在分两处住 —— 活跃卷 `board.md` + 历史卷 `history/board-YYYYQn.md`。
  // 对账必须**两边一起读**，否则"board 有、md 没有"那条 restored 支会把刚搬走的终态行整批写回来。
  //
  // 但历史卷的行有**两条准入**，少一条就会把"封存"变成"钉死"：
  //   ① 活跃卷里没有这一行（有 ⇒ 这张卡已经回到活跃态，它的现状由活跃卷那一格说了算）；
  //   ② 账上这张卡**仍是终态**（不是 ⇒ 它被人 move/撤销回进行中了）。
  // 缺 ② 时的实测形状：撤销一步之后，历史卷那行旧状态排在活跃卷新行**之后**喂给
  // `mergeMdIntoBoard`，而 md 被判"有人改过"的那一轮是按行覆盖的 ⇒ **刚撤销的那一步被历史卷吃回去**。
  // 历史卷是封存的存档，它不该有否决当下状态的能力。
  const activeRows: LedgerRow[] = parseLedger(raw.text)
  const lines = raw.text.split(/\r?\n/)
  const block = locateLedgerTable(lines)
  const read = readBoard(paths)
  // 边界 ③（本文件头注）：坏 JSON / 读不出 ≠ 空清单。`read.board` 在这一支是 `emptyBoard()`，
  // 往下走会拿 4 列 md 重建整张清单并原子覆盖 board.json —— md 装不下 brief/milestone/assignee/
  // note/deletedIds/pendingExport，等于把每一次读失败都变成一次灭档（那起同族形状）。
  // 'missing'（清单本就还没建）才是可以放心从 md 迁移的那一支，照旧往下走。
  if (read.source === 'unreadable') {
    return emptyReport(`清单读不出（${read.error || '原因未给出'}）：本轮不动 board.json 与任务账，先修复或还原那一格`)
  }
  const hist = readHistoryRows(paths)
  const activeIds = new Set(activeRows.map((r) => r.id))
  const statusById = new Map((read.board.cards || []).map((c) => [c.id, c.status]))
  const histUsable = hist.rows.filter((r) => r.id && !activeIds.has(r.id) && isTerminalStatus(statusById.get(r.id)))
  const rows: LedgerRow[] = [...activeRows, ...histUsable]
  const merged: MergeResult = mergeMdIntoBoard(read.board, rows, block.text, nowIso, { keep: opts.justWrote || [] })
  // **第一次迁移不重排文档**：清单还不存在（或那份指纹是空的）时，基准取 md 现有那段原文，
  // 于是本轮只建 board、不动任务账。为什么不能顺手重排：现在表里若干行之间夹着空行（/那一段就是），
  // 而导出写出的是一份紧凑表 —— 一次「建索引」的动作顺手改动整份共享文档，就会与正在写它的会话撞车
  // （/那族踩踏的成因从来不是谁改了内容，而是谁改了**格式**）。
  const firstMigration = read.source !== 'ok' || !(read.board.lastExportFp || '').trim()
  // 活跃卷只写**没安全落到历史卷**的那些卡。判据是「这一行在历史卷里有了」，不是「这张卡是终态」
  // —— 按终态剔而历史卷还没建（或读不动），那行会从两份 md 同时消失，而 `board.json` 不入库 ⇒
  // 账上还有、版本控制里没了（§2.19 规矩②「分卷不是淘汰」在导出侧的落点）。没落卷的终态卡这轮
  // 留在活跃卷，等 `tasks-rollup.ts` 补进历史卷，下一轮 sync 自然剔 —— 顺序错一次，丢的是不可再生的原文。
  // ⚠ `histLanded` 与上面 `histUsable` 别复用同一集合：histUsable 带「活跃卷已有这行⇒跳过」（防旧行
  // 盖掉当下状态），而「能不能剔」问的恰是这行**在不在卷里** ⇒ 拿它当落卷集合，活跃卷留一行副本就
  // 永远剔不掉 —— 分卷第一轮后永久失效（两者都实测撞到，后者锁当场红）。
  const histLanded = new Set(hist.rows.map((r) => r.id))
  const keepInActive = merged.board.cards.filter((c) => !isTerminalStatus(c.status) || !histLanded.has(c.id))
  const rendered = renderLedgerRows(keepInActive)
  const want = firstMigration ? block.text : rendered

  // 先动 md，再落 board —— 顺序是这条的命门：
  // 指纹必须描述**盘上最终那份表**。反过来先落 board，一旦 md 写失败（EACCES / 别人正占着），
  // 清单就会声称「表和我一致」，下一次同步不再重对 ⇒ 那一步的丢行永远补不回来。
  let wroteLedger = false
  let ledgerError = ''
  let finalText = block.text
  // 「本轮本来就没有要写的改动」与「想写而没写成」是两件相反的事：前者任务账已经是清单的样子，
  // 保护位该清空；后者必须留着，下一轮继续以清单为准。混成一格就会留一座永远清不掉的待补名单。
  let nothingToWrite = false
  if (!want.trim() && block.text.trim()) {
    // 清单为空 ⇒ 不写：把整张表清空会让 `agents-ledger` 的锚点行与「表里读得到卡」一起失去输入，
    // 而「一张卡都没有」在这个仓里从来不是可信状态（宁可留着旧表并说出为什么没写）
    ledgerError = '清单为空，本轮不动任务账（清空整张表不是导出的职责）'
  } else {
    const sp = spliceLedgerRows(lines, want)
    // 判「要不要写」看的是**逐行合并后有没有任何一行真的变了**，不是「紧凑表 ≠ 带空行的表」——
    // 后者永远成立，那样每轮同步都会报一次「导出了」而其实一个字没动（界面上就是假动作）。
    if (!sp.changed) { ledgerError = sp.reason; nothingToWrite = true }
    else {
      const w = writeLedgerRaw(paths.ledgerFile, sp.lines, raw.bom, raw.eol)
      wroteLedger = w.ok
      ledgerError = w.error
      // 写成功才算导出了；写失败就还按盘上那份算指纹（下一轮照样会看见差异并重试）
      // 指纹取的是**写完之后再定位一次那段表**，不是 `want` —— 行内合并保留了行间原有的空行，
      // 拿 want 当基准会让下一次对账永远看见差异（于是「有人直接改了表」永远亮着）。
      if (w.ok) finalText = locateLedgerTable(sp.lines).text
    }
  }
  const board: TaskBoard = {
    ...merged.board,
    lastExportFp: textFingerprint(finalText),
    //任务账落成（或本来就不需要落）⇒ 保护位清空；**想写而没写成 ⇒ 记下调用方刚改的那几张**（连同上次
    // 没落成的），下一轮对账时它们以清单为准，不被表的旧值盖回去（2026-10-04 实测的那条
    // 「拖进进行中、松手弹回未完成」）。只认调用方给的号，不自己扫"哪些行不一致" ——
    // 首迁移时刻意不导出，那时表就是权威，扫出来的差异不该被反过来保护。
    pendingExport: wroteLedger || nothingToWrite ? [] : [...new Set([...(read.board.pendingExport || []), ...(opts.justWrote || [])])],
  }
  const wrote = writeJsonAtomic(paths.boardFile, board)
  return {
    ok: wrote.ok,
    error: wrote.error,
    imported: merged.imported,
    mdWins: merged.mdWins,
    restored: merged.restored,
    droppedByDelete: merged.droppedByDelete,
    blankTask: merged.blankTask,
    // 「有人直接改了表」= 盘上这段的指纹 ≠ 我上次记下的那个
    mdTouched: textFingerprint(block.text) !== (read.board.lastExportFp || ''),
    kept: merged.kept,
    pendingExport: board.pendingExport,
    cards: board.cards.length,
    wroteBoard: wrote.ok,
    wroteLedger,
    ledgerError,
    historyFiles: hist.files,
    // 报**实际参与对账**的那些行（= 仍是终态且活跃卷没有的），不报读到的总行数 ——
    // 后者会把"撤销回活跃态的那几行"也数进来，读数就说不清活跃卷为什么少了。
    historyRows: histUsable.length,
  }
}

export interface BoardEditResult {
  ok: boolean
  rejected: string
  /** 改前那一张卡（新增时为 null）—— 工具与界面都要能把「改了什么」说出口 */
  before: TaskCard | null
  after: TaskCard | null
  cards: number
  sync: SyncReport | null
}

/** 一次改动（edit / add / remove）：判据在 `lib/task-board.ts` 一处，这里只负责「改了就要同步导出」 */
export function editBoardCard(
  action: 'edit' | 'add' | 'remove',
  id: string,
  patch: CardPatch & Partial<TaskCard> = {},
  paths: BoardPaths = DEFAULT_BOARD_PATHS,
  nowIso = '',
): BoardEditResult {
  const read = readBoard(paths)
  // 读不出来 / 还没建过 ⇒ 不在这里瞎建：那两种情况的下一步动作是「先修可读性」与「先跑一次迁移」，
  // 拿一次编辑顺手造一份空清单，就是把整张表洗成只剩这一张卡
  if (read.source !== 'ok') {
    return {
      ok: false,
      rejected: `清单当前${read.source === 'missing' ? '还不存在' : '读不出来'}（${read.error || '原因未给出'}）—— 先跑一次同步/迁移，不在编辑里顺手建空表`,
      before: null,
      after: null,
      cards: 0,
      sync: null,
    }
  }
  const board = read.board
  let cards = board.cards
  let deletedIds = board.deletedIds
  let before: TaskCard | null = null
  let after: TaskCard | null = null
  let rejected = ''
  if (action === 'add') {
    const r = applyCardAdd(board, { ...patch, id, task: String(patch.task || '') } as never, nowIso)
    rejected = r.rejected
    cards = r.cards
    after = r.after
  } else if (action === 'remove') {
    const r = applyCardRemove(board, id)
    rejected = r.rejected
    cards = r.cards
    deletedIds = r.deletedIds
    before = r.before
  } else {
    const r = applyCardEdit(board, id, patch, nowIso)
    rejected = r.rejected
    cards = r.cards
    before = r.before
    after = r.after
  }
  if (rejected) return { ok: false, rejected, before, after: null, cards: board.cards.length, sync: null }
  const next: TaskBoard = { ...board, cards, deletedIds, updatedAt: nowIso || board.updatedAt }
  const w = writeJsonAtomic(paths.boardFile, next)
  if (!w.ok) return { ok: false, rejected: w.error, before, after, cards: next.cards.length, sync: null }
  const sync = syncLedgerAndBoard(paths, nowIso, { justWrote: [id] })
  return { ok: true, rejected: '', before, after, cards: next.cards.length, sync }
}

/**
 * **一次性对账校正**（用户 2026-10-05）：把状态列里混进来的 `**` 粗体与竣工散文校准回干净枚举，
 * 散文摘进卡的 `note` 字段（清单只放枚举，详情在 note / 施工图）。
 *
 * 为什么是独立函数而不是走 `move`：move 会落活动流水（那是真实流转的审计，宪法 §5 规定状态只有一条写口）；
 * 这是**格式校正不是流转**，借 move 会伪造 169 条「谁在做」记录、污染读数。本函数直写清单（仍是唯一写者）
 * 并同步重导出 md，不落活动流水 —— 是明确标注的「对账」例外，不是第二条状态写口。
 *
 * 幂等：跑第二遍，所有卡都已干净 ⇒ cleaned=0、不写盘。
 */
export interface ReconcileStatusResult {
  ok: boolean
  error: string
  /** 真正改了状态（或摘了 note）的卡数 */
  cleaned: number
  /** 从脏状态摘出散文写进 note 的卡数 */
  noted: number
  /** 认不出枚举、需人工处理的卡号 */
  skipped: string[]
  /** 被校正的卡号 */
  byId: string[]
  wroteBoard: boolean
  wroteLedger: boolean
}

/**
 * 只读地把「活跃卷 + 历史卷」的行并进清单，**不落盘**（判据只有 `mergeMdIntoBoard` 那一份，
 * 与 `syncLedgerAndBoard` 同一条 —— 不在这里重写第二套，那是 §0 硬规则 2 点名的形状）。
 *
 * 为什么要它：`reconcileBoardStatuses` 加载的是 `board.json`，而它随后**按 board 重导出 md**。
 * 手改 `board.md` 那条口（AGENTS.md §3 明允许）带进来的「账上没有的号」在这两步里都不存在 ⇒ 被删。
 * 实测（，隔离跑法）：只跑 `tasks-status-clean.ts --write` 一次 ⇒ 9 张手追加的卡**全灭**。
 */
function mergeLedgerRowsReadonly(board: TaskBoard, paths: BoardPaths): { board: TaskBoard; imported: string[] } {
  const raw = readLedgerRaw(paths.ledgerFile)
  if (raw.source !== 'ok') return { board, imported: [] }
  const activeRows: LedgerRow[] = parseLedger(raw.text)
  const block = locateLedgerTable(raw.text.split(/\r?\n/))
  const hist = readHistoryRows(paths)
  const activeIds = new Set(activeRows.map((r) => r.id))
  const statusById = new Map((board.cards || []).map((c) => [c.id, c.status]))
  // 历史卷那两条准入与 sync 一致：活跃卷没有这一行 **且** 账上这张卡仍是终态。
  const histUsable = hist.rows.filter((r) => r.id && !activeIds.has(r.id) && isTerminalStatus(statusById.get(r.id)))
  const merged = mergeMdIntoBoard(board, [...activeRows, ...histUsable], block.text)
  return { board: merged.board, imported: merged.imported }
}

export function reconcileBoardStatuses(
  paths: BoardPaths = DEFAULT_BOARD_PATHS,
  opts: { dryRun?: boolean } = {},
): ReconcileStatusResult {
  const read = readBoard(paths)
  if (read.source !== 'ok') {
    return { ok: false, error: `清单当前${read.source === 'missing' ? '不存在' : '读不出来'}（${read.error || '原因未给出'}）`, cleaned: 0, noted: 0, skipped: [], byId: [], wroteBoard: false, wroteLedger: false }
  }
  // 先把 md-only 的号并进内存再动状态（上面那位的注释讲了为什么必须并，是它的实测）。
  const board = mergeLedgerRowsReadonly(read.board, paths).board
  let cleaned = 0
  let noted = 0
  const skipped: string[] = []
  const byId: string[] = []
  const cards = board.cards.map((c) => {
    const cv = cleanStatusValue(c.status)
    // 认不出枚举（status=null）⇒ 交人工，不误改；其余未变（已干净）⇒ 不动
    if (cv.status === null) { skipped.push(c.id); return c }
    if (!cv.changed) return c
    const nc: TaskCard = { ...c, status: cv.status }
    // 摘出来的散文**不许因为"这张卡已经有 note"就丢掉**（旧写法是 `cv.note && !c.note`，
    // 那句条件把别人的正文默默扔了 —— 状态列变干净了，内容却少了一段，是最难查的那种"清理清出丢失"）。
    // 拼接口径：原有 note 在前、摘出来的散文在后；幂等性由上面那条 `!cv.changed` 保证
    // （第二次跑时状态已经干净 ⇒ 不进这一支，不会重复追加）。
    if (cv.note) {
      const prev = String(c.note || '').trim()
      nc.note = clampLen(prev && !prev.includes(cv.note) ? `${prev}\n${cv.note}` : (prev || cv.note), 20000)
      noted++
    }
    cleaned++
    byId.push(c.id)
    return nc
  })
  if (opts.dryRun || (cleaned === 0 && noted === 0)) {
    return { ok: true, error: '', cleaned, noted, skipped, byId, wroteBoard: false, wroteLedger: false }
  }
  const newBoard: TaskBoard = { ...board, cards }
  // ★ 动手之前先数两边：这一步要把整张表按清单重导一遍（`renderLedgerRows(newBoard.cards)`），
  // 而 md 是**允许人手追加行**的那一份（AGENTS.md §3：追加一行不用先打招呼，下一轮对账再并进清单）。
  // 于是"md 里有、清单里还没有"的那些行会在重导时**整行消失** —— 实测 2026-10-12：
  // 校正 11 格脏状态列的那一趟把只活在 md 里的 /466/467/468 四行抹掉了（json 是 gitignored 的，
  // 只有 md 那份入库，抹掉就是丢记录）。所以这里**拒整个写动作**并指路先对账，不静默删行，
  // 也不"顺手把它们插回 md"（那等于这条口自己新增卡 —— §5 口径：新增只走 edit，且要有身份）。
  const pre = readLedgerRaw(paths.ledgerFile)
  const lostRows: string[] = []
  if (pre.source === 'ok') {
    const have = new Set(newBoard.cards.map((c) => String(c.id)))
    for (const row of parseLedger(pre.text)) {
      const id = String(row?.id || '')
      if (id && !have.has(id) && !lostRows.includes(id)) lostRows.push(id)
    }
  }
  if (lostRows.length) {
    return {
      ok: false,
      error: `账本视图里有 ${lostRows.length} 行还没并进清单（${lostRows.slice(0, 6).join(', ')}${lostRows.length > 6 ? ' …' : ''}）—— 重导整张表会把它们从视图上抹掉。先跑一次「与账本对账」（POST /api/tasks/board/sync，界面那颗钮同一条口）把它们并进清单，再回来校正。本次一个字节都没写。`,
      cleaned, noted, skipped, byId, wroteBoard: false, wroteLedger: false,
    }
  }
  const w = writeJsonAtomic(paths.boardFile, newBoard)
  if (!w.ok) {
    return { ok: false, error: w.error, cleaned, noted, skipped, byId, wroteBoard: false, wroteLedger: false }
  }
  // 同步重导出 board.md（与导出同一套 spliceLedgerRows，保证清单与视图一致，否则下次对账会倒灌）
  let wroteLedger = false
  let ledgerError = ''
  const md = pre
  if (md.source === 'ok') {
    const lines = md.text.split(/\r?\n/)
    // ★ 活跃卷只写"没安全落到历史卷"的那些卡 —— 与上面 sync 那条导出**同一条判据**
    // （同一份 `readHistoryRows` + `isTerminalStatus`）。判据只看"这张卡是终态"就会删数据：
    // 历史卷还没建或那一卷读不动时把行拿掉 ⇒ 它从两份 md 同时消失，而 board.json 不入库 = 版本控制里没了。
    // 反过来"把清单里所有卡都写进活跃卷"也错（实测 2026-10-12：393 行、314 张终态卡被灌回活跃卷，
    // §2.19 的分卷等于被这一趟抹掉）—— 两个方向都是丢东西，所以要的是同一条判据而不是另一种写法。
    // （本侧原写法漏 `String()` 归一 ⇒ id 若是数字就配不上历史卷的字符串键，等价于判据不生效。）
    const histLanded = new Set(readHistoryRows(paths).rows.map((r) => String(r.id)))
    const keepInActive = newBoard.cards.filter((c) => !isTerminalStatus(c.status) || !histLanded.has(String(c.id)))
    const sp = spliceLedgerRows(lines, renderLedgerRows(keepInActive))
    if (sp.changed) {
      const w2 = writeLedgerRaw(paths.ledgerFile, sp.lines, md.bom, md.eol)
      wroteLedger = w2.ok
      ledgerError = w2.error
    } else {
      wroteLedger = true
    }
  }
  return { ok: true, error: ledgerError, cleaned, noted, skipped, byId, wroteBoard: w.ok, wroteLedger }
}

/**
 * 改项目愿景（一句话说清这个项目要什么）。
 * 它不是卡，所以单独一个口 —— 但**仍然走同一条「写完就同步导出」的路**：
 * 愿景不进任务账那张四列表（表格装不下一段叙述），所以导出不受它影响，
 * 而清单文档必须一次写完整，不能这里半写那里半写。
 */
export function editBoardVision(text: string, paths: BoardPaths = DEFAULT_BOARD_PATHS, nowIso = ''): { ok: boolean; rejected: string; before: string; after: string; cards: number; sync: SyncReport | null } {
  const read = readBoard(paths)
  if (read.source !== 'ok') {
    return { ok: false, rejected: `清单当前${read.source === 'missing' ? '还不存在' : '读不出来'}（${read.error || '原因未给出'}）—— 先跑一次同步`, before: '', after: '', cards: 0, sync: null }
  }
  const before = read.board.vision
  const after = visionText(text)
  const next: TaskBoard = { ...read.board, vision: after, updatedAt: nowIso || read.board.updatedAt }
  const w = writeJsonAtomic(paths.boardFile, next)
  if (!w.ok) return { ok: false, rejected: w.error, before, after, cards: next.cards.length, sync: null }
  const sync = syncLedgerAndBoard(paths, nowIso)
  return { ok: true, rejected: '', before, after, cards: next.cards.length, sync }
}

/** 启动时补一次同步（清单不存在 ⇒ 从 md 迁移建表；md 被别人直接改过 ⇒ 导进清单并回写） */
export function ensureBoard(paths: BoardPaths = DEFAULT_BOARD_PATHS, nowIso = ''): { created: boolean; report: SyncReport } {
  const read = readBoard(paths)
  const report = syncLedgerAndBoard(paths, nowIso)
  return { created: read.source === 'missing' && report.ok, report }
}

/* ───────────────────────── 看板拖动：只写状态列 + 一行可撤销流水 ───────────────────────── */

/**
 * 拖动一张卡 = 用户 2026-10-02 拍板允许程序写账的**那一格**（状态列，且仅此一格）。
 * 签名里没有任何 patch 位 —— 想改别的字段得走 `editBoardCard`（详情板块那条口）。
 * 这条边界不只靠注释：`task-doc-spec.BOARD_WRITE_FIELDS` 那份名单由路由与锁共读，
 * 在这里加一个可写参数就会同时红两条锁（判据写在签名与路由两侧，一处放宽另一处就会喊）。
 *
 * 三件事必须同时发生，少一件这条口就是不可信的：
 *  ① 改清单（只改状态列）；
 *  ② 落一行活动流水（谁 / 何时 / 从哪列到哪列 / 改前那一格原文）⇒ 界面上说得出「谁在做、从几点开始」；
 *  ③ 触发导出（任务账那一行的状态列跟着变 —— 权威源与视图不许说两句话）。
 * 顺序沿用本文件那条命门：**先写清单、再导出**，导出失败必须回话里说出来（`sync.ledgerError`），
 * 不许把「清单改了而表没改」说成「已完成」。
 */
export interface MoveResult {
  ok: boolean
  rejected: string
  before: TaskCard | null
  after: TaskCard | null
  /** 被拒的那一支里这两格是空串 —— 一次没发生的移动没有列位（见 `MoveOutcome`） */
  from: MoveColumn | ''
  to: MoveColumn | ''
  /** 落下的那一行流水（撤销要靠它的 moveId 与 fromStatus） */
  move: TaskMove | null
  /**
   * 这一次只改了「谁在做」、状态列一个字没动（= 同列重新认领，见 `applyStatusMove`）。
   * 界面上必须有这一格：否则响应回一句「已挪到进行中」而账上本来就写着进行中 —— 那是拿一件
   * 没发生的事当这次动作的收据（§1.6）。
   */
  reclaim: boolean
  cards: number
  sync: SyncReport | null
}

/** 一次拖动的拒答（各处形状一样，收成一处免得某一支忘了带 cards） */
function moveRejected(rejected: string, cards: number, from: MoveColumn | '' = '', to: MoveColumn | '' = '', before: TaskCard | null = null): MoveResult {
  return { ok: false, rejected, before, after: null, from, to, move: null, reclaim: false, cards, sync: null }
}

export function moveBoardCard(
  id: string,
  input: { to?: unknown; statusText?: unknown; reason?: string },
  opts: { actorId?: string; actorName?: string; ttlMs?: number; kind?: TaskMove['kind']; nowIso?: string } = {},
  paths: TaskPaths,
): MoveResult {
  const nowIso = String(opts.nowIso || '')
  const read = readBoard(paths)
  if (read.source !== 'ok') {
    return moveRejected(`清单当前${read.source === 'missing' ? '还不存在' : '读不出来'}（${read.error || '原因未给出'}）—— 先在界面上点一次「与账本对账」建起清单，拖动不在这里顺手建空表`, 0)
  }
  if (!String(opts.actorId || '').trim()) {
    return moveRejected('没有身份就没法挪这张卡 —— 活动流水那一格要写「谁做的这个动作」，空着这条流水既撤不了也说不出谁在做', 0)
  }
  // 同列重新认领要认得出「这张此刻在谁名下」：判据与读数共用同一份 `holdersFromMoves`
  // （界面上那一格、`/move` 的放行判定、撤销的去重，三处必须算的是同一个人 —— 各算一遍就有的开始打架）
  const holderId = String(holdersFromMoves(readMoves(paths).moves, Date.now())[id]?.agentId || '').trim()
  const mv = applyStatusMove(read.board, id, {
    to: input.to, statusText: input.statusText, reason: input.reason, today: nowIso.slice(0, 10), nowIso,
    holderId, actorId: String(opts.actorId || ''),
  })
  if (!mv.ok) return moveRejected(mv.rejected, read.board.cards.length, '', '', mv.before)
  const next: TaskBoard = { ...read.board, cards: mv.cards, updatedAt: nowIso }
  // **纯重新认领不写清单**：状态列一个字没变，写它只会让 `updatedAt` 白白跳动 ——
  // 那一格在界面上说的是「这张卡最后一次被动过」，让它说一件没发生的事就是替账本撒谎。
  if (!mv.reclaim) {
    const w = writeJsonAtomic(paths.boardFile, next)
    if (!w.ok) return moveRejected(w.error, read.board.cards.length, mv.from, mv.to, mv.before)
  }
  // 流水与清单必须同一条口落 —— 只改清单不留痕，「谁做的这个动作」事后就无从复盘（记的那笔
  // 「活实例没有任何操作日志」的账，在任务域里就用这一行还）。落不进去要说出真实原因但**不回滚**
  // 清单：状态已经改了，回滚会做出第二次没人同意的写；界面上要说的是「账改了、流水没落上」。
  const kind: TaskMove['kind'] = opts.kind === 'claim' ? 'claim' : 'drag'
  let move: TaskMove | null = null
  let moveError = ''
  try {
    move = appendMove(
      {
        moveId: newFlowId(kind === 'claim' ? 'clm' : 'mv'),
        taskId: mv.before.id,
        agentId: String(opts.actorId || ''),
        ...(opts.actorName ? { agentName: String(opts.actorName) } : {}),
        at: nowIso,
        // 领取带 TTL（进程会死）；人的一次拖动静刻不过期（那是指派不是租约）。见 `holdersFromMoves` ③
        expiresAt: opts.ttlMs && opts.ttlMs > 0 ? flowStamp(opts.ttlMs) : '',
        kind,
        from: mv.from,
        to: mv.to,
        fromStatus: mv.before.status,
        toStatus: mv.after.status,
        ...(input.reason ? { reason: String(input.reason) } : {}),
      },
      paths,
    )
  } catch (e) {
    moveError = e instanceof Error ? e.message : String(e)
  }
  const sync = syncLedgerAndBoard(paths, nowIso, mv.reclaim ? {} : { justWrote: [id] })
  if (moveError) {
    sync.ok = false
    sync.error = mv.reclaim
      ? `这次认领的流水没落上：${moveError}`
      : `状态已写进清单，但那一行活动流水没落上：${moveError}`
  }
  return { ok: true, rejected: '', before: mv.before, after: mv.after, from: mv.from, to: mv.to, move, reclaim: !!mv.reclaim, cards: next.cards.length, sync }
}

/** 撤销一次拖动：把状态列写回那条流水记下的 `fromStatus` 原文，并**追加**一条 undo 流水 */
export function undoBoardMove(
  id: string,
  moveId: string,
  opts: { actorId?: string; actorName?: string; nowIso?: string } = {},
  paths: TaskPaths,
): MoveResult {
  const nowIso = String(opts.nowIso || '')
  const read = readBoard(paths)
  if (read.source !== 'ok') return moveRejected(`清单当前${read.source === 'missing' ? '还不存在' : '读不出来'}`, 0)
  // 撤销与拖动共用同一份身份口径（moveBoardCard 开头那条）：undo 也落一行流水，那一格要写「谁撤的」。
  // 缺这道闸时，空 actorId 会先原子写进 board.json（下面的 writeJsonAtomic），再在 appendMove 抛错，
  // 而抛错被 catch 后仍回 ok:true —— 于是账改了、undo 流水没落、界面却说撤成功。提前拒，别先写再抛。
  if (!String(opts.actorId || '').trim()) {
    return moveRejected('没有身份就没法撤销这一步 —— undo 也要落一行流水写「谁撤的」，空着这条既撤不干净也说不出是谁在动账', read.board.cards.length)
  }
  const target = String(moveId || '').trim()
  if (!target) return moveRejected('撤销要给 moveId（撤哪一次动作）—— 说不清就不动账', read.board.cards.length)
  const { moves } = readMoves(paths)
  const hit = moves.filter((m) => m.moveId === target).pop() || null
  if (!hit) return moveRejected(`流水里没有 ${target} 这一条 —— 撤销只认这同一份流水里落下过的动作`, read.board.cards.length)
  if (hit.taskId !== String(id || '').trim()) {
    return moveRejected(`${target} 是 ${hit.taskId} 的动作，不是 ${id} 的 —— 拿别的卡的流水来撤这张卡，撤回去的是别人的状态`, read.board.cards.length)
  }
  // 撤销只撤「这张卡最近的那一次动作」。下面 `applyMoveUndo` 靠比对状态列原文来判断「中间有没有人又动过」，
  // 但那条判据对**同列重新认领**是瞎的：re-claim 只追加一行流水、不改状态列原文（moveBoardCard 的 reclaim 支），
  // 于是「A 领取 → B 重新认领同一张（状态列没变）→ A 撤销」会通过原文比对，把 B 悄悄挤下去。
  // 真正的判据是「这条之后这张卡还有没有别的动作」，它只在流水里读得到，所以在下笔前查。
  const hitIdx = moves.findIndex((m) => m.moveId === hit.moveId)
  const later = hitIdx < 0 ? null : moves.slice(hitIdx + 1).find((m) => m.taskId === hit.taskId)
  if (later) {
    return moveRejected(
      `这张卡在「${hit.moveId}」之后又被动过（${later.moveId}${later.agentId ? `，${later.agentId}` : ''}）—— 撤销会把那一次一起抹掉，所以我不做。要改请直接编辑状态列`,
      read.board.cards.length, hit.to, hit.from, read.board.cards.find((c) => c.id === hit.taskId) || null,
    )
  }
  const un = applyMoveUndo(read.board, id, hit, nowIso)
  if (un.rejected) return moveRejected(un.rejected, read.board.cards.length, hit.to, hit.from, un.before)
  const next: TaskBoard = { ...read.board, cards: un.cards, updatedAt: nowIso }
  const w = writeJsonAtomic(paths.boardFile, next)
  if (!w.ok) return { ok: false, rejected: w.error, before: un.before, after: un.after, from: hit.to, to: hit.from, move: null, reclaim: false, cards: read.board.cards.length, sync: null }
  let move: TaskMove | null = null
  let moveError = ''
  try {
    move = appendMove(
      {
        moveId: newFlowId('un'),
        taskId: hit.taskId,
        agentId: String(opts.actorId || ''),
        ...(opts.actorName ? { agentName: String(opts.actorName) } : {}),
        at: nowIso,
        expiresAt: '',
        kind: 'undo',
        from: hit.to,
        to: hit.from,
        fromStatus: hit.toStatus,
        toStatus: hit.fromStatus,
        undoOf: hit.moveId,
      },
      paths,
    )
  } catch (e) {
    moveError = e instanceof Error ? e.message : String(e)
  }
  const sync = syncLedgerAndBoard(paths, nowIso, { justWrote: [id] })
  if (moveError) {
    sync.ok = false
    sync.error = `状态已撤回，但那条 undo 流水没落上：${moveError}`
  }
  return { ok: true, rejected: '', before: un.before, after: un.after, from: hit.to, to: hit.from, move, reclaim: false, cards: next.cards.length, sync }
}

/** 每张卡最后一条流水（界面上「撤销」与「从几点开始」共用这一份读数，两处各读一遍迟早不一致） */


/**
 * 「这张卡在不在账上」——领取与结项的前置校验用这一处，**不**用 `ledgerHasTaskId`（那只看表）。
 *
 * 为什么两边都要看：换了权威源之后，「清单里有而表里还没导出去」是真会出现的（那一次任务账写不动了：
 * EACCES / 别的会话正占着文件），此时界面按清单画出了这张卡，而按表判的领取口会说「账上没有」——
 * 那就是本卡要修的那类缺陷（界面说有、链上说没有）。反过来「表里有而清单还没导进来」也真会出现
 * （别人直接往表里追加了一行）。所以判**在不在**用并集，判**这张卡现在长什么样**仍以清单为准。
 */
export function hasTaskCard(rawId: unknown, paths: BoardPaths = DEFAULT_BOARD_PATHS): { found: boolean; from: 'board' | 'ledger' | ''; status: string } {
  const id = safeTaskId(rawId)
  if (!id) return { found: false, from: '', status: '' }
  const hit = readBoard(paths).board.cards.find((c) => c.id === id)
  if (hit) return { found: true, from: 'board', status: hit.status }
  // 整本账（活跃卷 + 历史卷）：终态卡的行已搬进历史卷，只查活跃卷会答「账上没这张卡」
  const row = parseLedger(readLedgerAllDoc(paths).text).find((r) => r.id === id)
  if (row) return { found: true, from: 'ledger', status: row.status }
  return { found: false, from: '', status: '' }
}
