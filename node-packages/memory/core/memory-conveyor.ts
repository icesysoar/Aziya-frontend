/**
 * memory-conveyor.ts — 记忆「按天滚动传送带」判据（吸收 IcesyAgent 结构语义，不搬代码；2026-10-24 用户裁「补充，不新建子系统」）。
 * 日记层挂既有 `memory/` 域下 `<家目录>/daily/<YYYY-MM-DD>.md`（走 memoryPathOf，不新增根常量），条目形状一字不动。四步全确定性、零 LLM：
 * ① append：persistMemory 把新增条目追进当天日记（一行一条）；② compile：按天去重归一（同文合并取最早 created 与其 id）；
 * ③ roll：昨天及更早未滚的折进 long-term.json（走既有 persistMemory，享受体量红线归档），原文件挪 `daily/rolled/` 留档（只搬不丢）；
 * ④ week：近 N 天（默认 7）未滚条目装配，供检索与注入面读。水位线住主文档 `conveyor: {lastRolledDate,lastRunDate}`，读端懒触发、防重跑。
 * **本文件零 I/O、时钟可注入**，判据只住这里一份（§0 硬规则 2）。
 */

export type ConveyorKind = 'fact' | 'preference' | 'decision'

export interface ConveyorEntryLike {
  id?: string
  kind?: string
  content: string
  created: number
  ttl?: number
}

const KINDS: ConveyorKind[] = ['fact', 'preference', 'decision']

/** 本地日期键 `YYYY-MM-DD`（与文件名同形；时钟可注入） */
export function dateKeyOf(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 文件名即日期键（同形互证，防两套拼法） */
export function dailyFileName(dateKey: string): string {
  return `${dateKey}.md`
}

const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.md$/

/** 从文件名还原日期键；不合形的返回 null（调用方如实跳过，不猜日期） */
export function dateFromDailyFileName(name: string): string | null {
  const m = DATE_FILE_RE.exec(name)
  return m ? m[1] : null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * 一条日记行：`- HH:MM | kind | 内容 <!--id:xxx-->`
 * 人可读头 + 机器尾（id 藏在注释里，滚动回填 long-term 时保住原 id = 去重键不漂）。
 * 内容里的换行压成空格 —— 日记是「一行一条」，多行内容进来也得断行成一行。
 */
export function entryToDailyLine(e: ConveyorEntryLike, dateKey: string): string {
  const created = Number(e.created) || 0
  const d = new Date(created)
  const sameDay = dateKeyOf(created) === dateKey
  // 非当天的条目（补写/迁移）时间戳如实缺省，不伪造时刻
  const hhmm = sameDay && created ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '--:--'
  const kind = KINDS.includes(e.kind as ConveyorKind) ? (e.kind as ConveyorKind) : 'fact'
  const content = String(e.content || '').replace(/\s*\r?\n\s*/g, ' ').trim()
  const id = e.id ? ` <!--id:${e.id}-->` : ''
  return `- ${hhmm} | ${kind} | ${content}${id}`
}

const LINE_RE = /^- (\d{2}:\d{2}|--:--) \| (fact|preference|decision) \| (.*)$/
const ID_TAIL_RE = /\s*<!--id:([^>]*)-->\s*$/

/** 解析一行日记；不合形返回 null（坏行跳过不毁整档，与归档读端同口径） */
export function parseDailyLine(line: string, dateKey: string): (ConveyorEntryLike & { id: string }) | null {
  const m = LINE_RE.exec(line.trim())
  if (!m) return null
  let content = m[3]
  let id = ''
  const tail = ID_TAIL_RE.exec(content)
  if (tail) {
    id = tail[1]
    content = content.slice(0, tail.index).trimEnd()
  }
  content = content.trim()
  if (!content) return null
  const [hh, mm] = m[1] === '--:--' ? ['00', '00'] : [m[1].slice(0, 2), m[1].slice(3, 5)]
  const created = new Date(`${dateKey}T${hh}:${mm}:00`).getTime() || 0
  return { id, kind: m[2] as ConveyorKind, content, created }
}

/** 解析整份日记文档（跳过非行首的散文/标题；坏行跳过） */
export function parseDailyDoc(text: string, dateKey: string): Array<ConveyorEntryLike & { id: string }> {
  const out: Array<ConveyorEntryLike & { id: string }> = []
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.startsWith('- ')) continue
    const e = parseDailyLine(line, dateKey)
    if (e) out.push(e)
  }
  return out
}

/**
 * 编译某天的行 → 去重条目。去重键 = 内容原文（trim 后）；同文合并取**最早**一条
 * （created 与 id 都用最早的——回填 long-term 后 id 稳定，重复写入天然被挡）。
 * 无 id 的行（手工补写）滚动时由写端补 id，本函数只如实透传空串。
 */
export function compileDailyEntries(entries: Array<ConveyorEntryLike & { id: string }>): Array<ConveyorEntryLike & { id: string }> {
  const byContent = new Map<string, ConveyorEntryLike & { id: string }>()
  for (const e of entries) {
    const key = e.content.trim()
    if (!key) continue
    const hit = byContent.get(key)
    if (!hit || e.created < hit.created) byContent.set(key, { ...e, content: key })
  }
  return [...byContent.values()].sort((a, b) => a.created - b.created)
}

/**
 * 滚动计划：滚「昨天及更早、且比水位线新」的日记；其余留着。
 * 水位线语义 = 已滚过的**最大**日期键（不是「滚到哪天为止」的窗口起点）。
 * 无水位线（首滚）= 全部旧于今天的都滚。
 */
export function planRoll(
  files: Array<{ name: string }>,
  opts: { todayKey: string; lastRolledDate?: string },
): { roll: string[]; keep: string[] } {
  const roll: string[] = []
  const keep: string[] = []
  for (const f of files) {
    const date = dateFromDailyFileName(f.name)
    if (!date) { keep.push(f.name); continue }
    if (date < opts.todayKey && (!opts.lastRolledDate || date > opts.lastRolledDate)) roll.push(f.name)
    else keep.push(f.name)
  }
  return { roll: roll.sort(), keep: keep.sort() }
}

/** 近 N 天日期键（含今天，倒序——最新在前） */
export function recentDateKeys(now: number, days: number): string[] {
  const out: string[] = []
  const n = Math.max(1, Math.floor(days))
  for (let i = 0; i < n; i++) out.push(dateKeyOf(now - i * 86_400_000))
  return out
}

/** 主文档 conveyor 一格的形状与归一（缺档 = 未跑过；日期键不合形视为未跑过） */
export interface ConveyorState {
  lastRolledDate?: string
  lastRunDate?: string
}

export function normalizeConveyorState(raw: unknown): ConveyorState {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const str = (x: unknown) => (typeof x === 'string' && DATE_FILE_RE.test(`${x}.md`) ? x : undefined)
  const out: ConveyorState = {}
  const rolled = str(v.lastRolledDate)
  const run = str(v.lastRunDate)
  if (rolled) out.lastRolledDate = rolled
  if (run) out.lastRunDate = run
  return out
}
