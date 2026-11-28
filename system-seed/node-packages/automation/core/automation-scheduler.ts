/**
 * automation-scheduler.ts — 定时触发子系统（2026-10-21 照 IcesyAgent lib/desk/cron-store.ts
 * + hub/scheduler.ts 的语义补齐；原实现只有「cron + 30s 轮询 + lastFiredMinute」一档）
 * ============================================================================
 * 补的四条都是会真出事的，不是抄格式：游标、并发闸、退避、历史（详见下面每一段的为什么）。
 * 作业仍落 `<隐私根>/automation/jobs.json`，runs/<jobId>.jsonl 是新长出来的一格。
 * 落点跟着注入的隐私根走（：旧写法硬绑 process.cwd()，离盘验证时照样读写真账）。
 * 范围守住零依赖：cron 依旧手写 5 段，定时器还是 setInterval。
 */
import { isInsideRoot } from '../../../src/core-path-guard.ts'
import fs from 'node:fs'
import pathMod from 'node:path'
import { PRIVATE_ROOT, PROJECT_ROOT } from '../../../src/core-runtime-data.ts'
import { spawnSync } from 'node:child_process'
// 第4件 b：负载闸（判定住 runtime/agent/load-gate.ts，取样住 mock/host-load.ts —— node:os 只许在这一侧碰）
import { loadText, verdictForDispatch, type HostLoadSample } from '../../../src/core-load-gate.ts'
import { sampleHostLoad } from '../../../src/sys-host-load.ts'
import { loadJsonArray, saveJsonArray } from '../../../src/core-json-array-store.ts'
// 通知偏好的唯一判据（作业与心跳共用；偏好随作业落盘，发送口由宿主注入）
import { normalizeNotify, notifyOnComplete, type NotifyPref } from './automation-notify.ts'
export type JobType = 'cron' | 'every' | 'at'
/** 执行档位：assistant = 到点跑一次**助手回合**（参照物唯一一档）· workflow = 跑一张画布图（本仓原有）
 *  · script = 跑一支仓内脚本（2026-10-23 新增：体检/资产快照这类**确定性**的活不该去烧模型的 token，
 *    也不该让模型自由发挥；它要的只是「每周同一时刻把那条命令跑一遍」）。 */
export type JobKind = 'workflow' | 'assistant' | 'script'

export interface CronJob {
  id: string
  name: string
  /** at=一次性 · every=间隔 · cron=表达式；旧作业读进来时按 cron 补齐 */
  type: JobType
  /** cron=5 段表达式 · every=**分钟**（正数，最小 1）· at=可解析日期时间串 */
  schedule: string
  workflow: string
  kind: JobKind
  /** kind=assistant 时点名由谁执行；空 = 主助手回落 */
  agentId?: string
  /** kind=assistant 时的任务正文（交给那位助手的那句话） */
  prompt?: string
  /** kind=script 时的脚本路径（相对仓库根；只许仓内 .ts/.mjs/.js，用当前 Node 直跑，不经 shell） */
  script?: string
  /** kind=script 时追加的参数（argv，逐个原样传，不经 shell 拼串） */
  scriptArgs?: string[]
  enabled: boolean
  createdAt: number
  lastRunAt: number | null
  /** 上一次那轮的真实结果；界面「上次跑成功/失败」读的就是它 */
  lastStatus: '' | 'success' | 'error' | 'timeout' | 'skipped'
  lastError?: string
  /** 下一次该跑的时刻（游标）。null = 不再触发（一次性跑完了、或 at 的时间已过） */
  nextRunAt: number | null
  consecutiveErrors: number
  runCount: number
  /** 旧字段：升级后只作为「这一分钟已经跑过」的兜底记录，触发判定不看它 */
  lastFiredMinute?: number
  /**
   * 跑完通知偏好（对齐 IcesyAgent when_unfocused / always）。缺省 none = 不通知，
   * 不改变既有作业的行为。归一判据与发送口只在 automation-notify.ts 一处。
   */
  notify?: NotifyPref
}

type RunWorkflow = (page: string, opts?: Record<string, unknown>) => Promise<unknown>

export interface RunRecord {
  jobId: string
  status: 'success' | 'error' | 'timeout' | 'skipped'
  startedAt: number
  finishedAt: number
  durationMs: number
  error?: string
  /** 手动「试跑一次」的那一轮不改游标，靠这个旗标区分 */
  manual?: boolean
  /** 「助手执行」那一档的产出正文（跑图档没有这一格） */
  output?: string
  /** 这一轮是哪位助手跑的（档案名，不是 id —— 面板要说「谁跑的」） */
  agentName?: string
}

/**
 * 定时作业的**建议**（对齐 IcesyAgent automation 工具的「建议制」：create/update 只产 pending
 * 建议，用户确认后才落作业）。建议是「还没被批准的排程意图」，**不进作业表、不被 tick 派活**，
 * 只有 applyConfirmed 后才走 registerJob 唯一写口。
 *
 * 为什么要单独一份：把「Agent 想排一个定时」与「用户批准了这个排程」分开，否则 Agent 一次
 * auto.schedule 就等于给自己发了无人监督的执行权（参照物正是为此强制确认）。
 */
export interface ScheduleSuggestion {
  id: string
  name: string
  type: JobType
  schedule: string
  workflow: string
  kind: JobKind
  agentId?: string
  prompt?: string
  script?: string
  scriptArgs?: string[]
  enabled: boolean
  notify?: NotifyPref
  /** 建议来源（如 auto.schedule_suggest 的调用方）；只作读数，不参与判定 */
  source?: string
  /** 建议生成的时刻 */
  createdAt: number
}

// 隐私根常量，不是 process.cwd()（：`AZIYA_PRIVATE_ROOT` 必须对它起作用；：根目录与装机同一格）
const JOBS_DIR = pathMod.join(PRIVATE_ROOT, 'automation')
const JOBS_FILE = pathMod.join(JOBS_DIR, 'jobs.json')
const RUNS_DIR = pathMod.join(JOBS_DIR, 'runs')
/** 建议表与作业表同根、同族（建议是「未批准的排程意图」，与已批准作业分开落盘） */
const SUGGESTIONS_FILE = pathMod.join(JOBS_DIR, 'suggestions.json')

/** 一轮最多跑 20 分钟（参照物同值）：超时算 error 并计入连续失败，不任它挂着占并发闸 */
export const EXEC_TIMEOUT_MS = 20 * 60_000
/** 连续失败的退避（参照物 BACKOFF）：0 → 1 分 → 5 分 → 15 分 → 1 小时后钉住，成功即归零 */
const BACKOFF_MS = [0, 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000]
/** 单个作业的运行历史：超过 500 行修剪到末 300 行（参照物同口径，不无限长） */
const RUNS_MAX = 500
const RUNS_KEEP = 300
/** 一次性(at)之外的间隔下限：1 分钟。比这小的排程在本机 30s 轮询下没有意义 */
const MIN_INTERVAL_MIN = 1

// ─── cron 解析 ───────────────────────────────────────────────────────────────
const FIELDS: Array<{ min: number; max: number; star: boolean }> = [
  { min: 0, max: 59, star: true }, // 分
  { min: 0, max: 23, star: true }, // 时
  { min: 1, max: 31, star: true }, // 日
  { min: 1, max: 12, star: true }, // 月
  { min: 0, max: 7, star: true }, // 周（0 与 7 都算周日）
]

function parseField(token: string, f: { min: number; max: number }): Set<number> | null {
  const out = new Set<number>()
  for (const part of token.split(',')) {
    if (part === '*') { for (let i = f.min; i <= f.max; i++) out.add(i); continue }
    const stepMatch = /^\*\/(\d+)$/.exec(part)
    if (stepMatch) {
      const step = Number(stepMatch[1])
      if (step < 1) return null
      for (let i = f.min; i <= f.max; i += step) out.add(i)
      continue
    }
    const rangeStep = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(part)
    if (rangeStep) {
      let lo = Number(rangeStep[1]); let hi = Number(rangeStep[2]); const step = rangeStep[3] ? Number(rangeStep[3]) : 1
      if (lo > hi) [lo, hi] = [hi, lo]
      if (lo < f.min || hi > f.max || step < 1) return null
      for (let i = lo; i <= hi; i += step) out.add(i)
      continue
    }
    if (/^\d+$/.test(part)) {
      const n = Number(part)
      if (n < f.min || n > f.max) return null
      out.add(n)
      continue
    }
    return null
  }
  return out
}

/** 解析 5 段 cron；非法返回 null（调用方据此拒绝登记） */
export function parseCron(expr: string): Array<Set<number>> | null {
  const parts = String(expr || '').trim().split(/\s+/)
  if (parts.length !== 5) return null
  const sets: Array<Set<number>> = []
  for (let i = 0; i < 5; i++) {
    const s = parseField(parts[i], FIELDS[i])
    if (!s) return null
    sets.push(s)
  }
  return sets
}

/** 该日期是否命中 cron（dom 与 dow 按 Vixie 规则：任一为 * 则只看另一个，否则 OR） */
export function cronMatches(expr: string, date: Date): boolean {
  const sets = parseCron(expr)
  if (!sets) return false
  const m = date.getMinutes()
  const h = date.getHours()
  const dom = date.getDate()
  const mon = date.getMonth() + 1
  const dow = date.getDay() // 0..6
  const [fm, fh, fdom, fmon, fdow] = sets
  if (!fm.has(m) || !fh.has(h) || !fmon.has(mon)) return false
  const domStar = fdom.has(FIELDS[2].min) && fdom.size === (FIELDS[2].max - FIELDS[2].min + 1)
  const dowStar = fdow.has(0) && fdow.has(FIELDS[4].max) // 0..7 全含
  const dowMatch = fdow.has(dow) || fdow.has(7)
  if (domStar || dowStar) return (domStar || fdom.has(dom)) && (dowStar || dowMatch)
  return fdom.has(dom) || dowMatch
}

/** 游标 → 给人读的绝对时刻；null → 空串（界面要能分清「没排」与「排在 1970」） */
export function nextIso(ms: number | null | undefined): string {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : ''
}

/** 下一个命中时间（最多往后找 4 年；找不到返回 null） */
export function nextCronRun(expr: string, from: Date): Date | null {
  if (!parseCron(expr)) return null
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  for (let i = 0; i < 4 * 366 * 24 * 60; i++) {
    if (cronMatches(expr, d)) return d
    d.setMinutes(d.getMinutes() + 1)
  }
  return null
}

// ─── schedule 归一与校验 ──────────────────────────────────────────────────────
/** every 那一档存分钟；读回来的老数据可能存的是毫秒（参照物同一格也撞过），按大小判回来 */
function intervalMinutesOf(schedule: string): number | null {
  const raw = Number(String(schedule).trim())
  if (!Number.isFinite(raw) || raw <= 0) return null
  const minutes = raw >= MIN_INTERVAL_MIN * 60 * 60 ? raw / 60_000 : raw
  return minutes < MIN_INTERVAL_MIN ? null : minutes
}

export function normalizeSchedule(type: JobType, schedule: string): string {
  const s = String(schedule || '').trim()
  if (type === 'every') {
    const m = intervalMinutesOf(s)
    if (m === null) throw new Error(`every 的间隔要写成分钟数（≥${MIN_INTERVAL_MIN}），收到：${s || '(空)'}`)
    return String(Math.round(m))
  }
  if (type === 'at') {
    const t = Date.parse(s)
    if (!Number.isFinite(t)) throw new Error(`at 的时间解析不出来（要 ISO 或「2026-10-22 09:00」这类写法），收到：${s || '(空)'}`)
    return s
  }
  if (!parseCron(s)) throw new Error(`cron 表达式非法（需 5 段，如 "0 9 * * *"）: ${s || '(空)'}`)
  return s
}

/** 下一次该跑的时刻；null = 不再触发 */
function computeNextRun(job: Pick<CronJob, 'type' | 'schedule'>, fromMs: number): number | null {
  if (job.type === 'every') {
    const m = intervalMinutesOf(job.schedule)
    return m === null ? null : fromMs + m * 60_000
  }
  if (job.type === 'at') {
    const t = Date.parse(job.schedule)
    return Number.isFinite(t) && t > fromMs ? t : null
  }
  const d = nextCronRun(job.schedule, new Date(fromMs))
  return d ? d.getTime() : null
}

// ─── 运行历史（每作业一份 JSONL）────────────────────────────────────────────
function runsFile(id: string): string {
  return pathMod.join(RUNS_DIR, `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.jsonl`)
}

export function logRun(rec: RunRecord): void {
  try {
    if (!fs.existsSync(RUNS_DIR)) fs.mkdirSync(RUNS_DIR, { recursive: true })
    const file = runsFile(rec.jobId)
    let lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean) : []
    lines.push(JSON.stringify(rec))
    if (lines.length > RUNS_MAX) lines = lines.slice(-RUNS_KEEP)
    fs.writeFileSync(file, lines.join('\n') + '\n')
  } catch { /* 历史写不下不影响触发 */ }
}

export function listRuns(id: string, limit = 20): RunRecord[] {
  try {
    const file = runsFile(id)
    if (!fs.existsSync(file)) return []
    const all = fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l) as RunRecord } catch { return null } })
      .filter((r): r is RunRecord => !!r)
    return all.slice(-Math.max(1, limit)).reverse() // 最近一条在前
  } catch { return [] }
}

// ─── 作业注册表 ────────────────────────────────────────────────────────────────
const jobs = new Map<string, CronJob>()
let loaded = false
let seq = 0
let timer: ReturnType<typeof setInterval> | null = null
let runner: RunWorkflow | null = null
/** 并发闸：jobId → 正在跑的那一轮。同一作业上一轮没跑完就再到期 → 记 skipped、不推进游标 */
const executing = new Map<string, Promise<void>>()

/** 旧记录（只有 cron 字段）折成新形状：读一次就地补，落盘时以新形状写回 */
function migrate(raw: Record<string, unknown>): CronJob | null {
  const id = String(raw.id || '')
  if (!id) return null
  const type = (raw.type === 'every' || raw.type === 'at' ? raw.type : 'cron') as JobType
  const schedule = String(raw.schedule ?? raw.cron ?? '')
  let normalized: string
  try { normalized = normalizeSchedule(type, schedule) } catch { return null }
  const createdAt = Number(raw.createdAt) || Date.now()
  const enabled = raw.enabled !== false
  const job: CronJob = {
    id,
    name: deriveJobLabel({ name: String(raw.name || ''), prompt: String(raw.prompt || ''), workflow: String(raw.workflow || '') }),
    type,
    schedule: normalized,
    workflow: String(raw.workflow || ''),
    // 旧账上没有这一格 ⇒ 一律按「跑图」读（那是它当时的唯一一档）；助手/脚本档只认盘上写明的
    kind: raw.kind === 'assistant' ? 'assistant' : raw.kind === 'script' ? 'script' : 'workflow',
    agentId: raw.agentId ? String(raw.agentId) : undefined,
    prompt: raw.prompt ? String(raw.prompt) : undefined,
    script: raw.script ? String(raw.script) : undefined,
    scriptArgs: Array.isArray(raw.scriptArgs) ? raw.scriptArgs.map(String) : undefined,
    enabled,
    createdAt,
    lastRunAt: Number.isFinite(Number(raw.lastRunAt)) && Number(raw.lastRunAt) > 0 ? Number(raw.lastRunAt) : null,
    lastStatus: (raw.lastStatus === 'success' || raw.lastStatus === 'error' || raw.lastStatus === 'timeout' || raw.lastStatus === 'skipped')
      ? raw.lastStatus as CronJob['lastStatus'] : '',
    lastError: raw.lastError ? String(raw.lastError) : undefined,
    nextRunAt: null,
    consecutiveErrors: Number(raw.consecutiveErrors) || 0,
    runCount: Number(raw.runCount) || 0,
  }
  // 存过的游标**原样保留**（哪怕已经过了）：那正是「塌缩成一次」的入口 —— 开机就补这一次，
  // 而不是重新锚到未来（重新锚等于把用户欠的那一次悄悄抹掉）。只有没游标/坏游标才重算。
  const stored = Number(raw.nextRunAt)
  if (!job.enabled) job.nextRunAt = null
  else if (Number.isFinite(stored) && stored > 0) job.nextRunAt = stored
  else job.nextRunAt = computeNextRun(job, Date.now())
  return job
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  let migratedAny = false
  let relabeledAny = false
  try {
    const arr = loadJsonArray(JOBS_FILE, 'automation-scheduler')
    for (const raw of arr) {
      const job = migrate(raw)
      if (!job) continue
      if (job.id.startsWith('job-')) {
        const tail = /-(\w+)$/.exec(job.id)?.[1]
        const n = tail ? parseInt(tail, 36) : NaN
        if (Number.isFinite(n) && n > seq) seq = n
      }
      jobs.set(job.id, job)
      // 只有「这条记录确实缺新形状的东西」才算迁移过（新形状的数据每次开机都重写一遍 = 假脏）
      const wasLegacy = raw.cron !== undefined || raw.type === undefined || !Number.isFinite(Number(raw.nextRunAt))
      if (wasLegacy) migratedAny = true
      // 名字被派生口压净了（脏名/多行/超长）⇒ 记一笔，落盘把清洗后的名字写回（只改显示名）
      if (String(raw.name || '') !== job.name) relabeledAny = true
    }
  } catch (e) {
    console.warn('[automation-scheduler] 作业表迁移中途失败（本次不写回，避免半张表盖掉全表）：', String(e))
    return
  }
  // 历史重复（同名多条的存量盘）：收成一条再落盘。原档先整份备份，回滚就是换回那一枚。
  const converged = convergeDuplicateNames()
  if (migratedAny || relabeledAny || converged) persist()
}

/** 作业名归一（登记去重与历史收敛共用一把尺子：只去首尾空白，不做大小写折叠）。 */
function jobNameKey(name: string): string {
  return String(name || '').trim()
}

/** 作业名长度上限（对齐参考物 cron-store.ts deriveJobLabel 的 prompt.slice(0,30)） */
export const MAX_JOB_LABEL_LEN = 30

/**
 * 是否像一个「人话标签」而不是一段正文：单行、无 markdown 标题、不超长。
 * 判据只这一处，登记 / 迁移 / 收敛都走它，不各写一套。
 */
function isPlainLabel(s: string): boolean {
  const t = String(s || '').trim()
  if (!t || t.length > MAX_JOB_LABEL_LEN) return false
  if (/[\r\n]/.test(t)) return false // 多行 = 正文/提示词
  if (/^#/.test(t)) return false // markdown 标题开头
  return true
}

/** 把一段可能含换行/超长的文本压成单行、截断的可读标签（截断处留省略号）。 */
function clampLabel(s: string): string {
  const t = String(s || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (t.length > MAX_JOB_LABEL_LEN) return t.slice(0, MAX_JOB_LABEL_LEN) + '…'
  return t
}

/**
 * 作业名的唯一派生口（对齐 IcesyAgent cron-store.ts 的 `deriveJobLabel`）：
 * label 有效则用，否则从 prompt 取前 N 字，再退到 workflow 名，最后回落「计划任务」。
 *
 * **治的病**：`schedule-panel` 的 job_name 端口被连上一段身份提示词时，原样照收 ⇒
 * 计划任务列表整屏都是几百上千字的提示词。这道闸门把任何来源的名字都压成可读标签。
 */
export function deriveJobLabel(opts: { name?: string; prompt?: string; workflow?: string }): string {
  const explicit = String(opts.name ?? '').trim()
  // ① 有效标签原样保留；② 名字在但脏（多行/超长/markdown 标题）→ **压净这个名字本身**，
  //    而不是丢掉退回别处 —— 名字是「这条作业是谁」的唯一标识，丢了就和别的作业分不清了。
  if (explicit) return isPlainLabel(explicit) ? explicit : clampLabel(explicit)
  const prompt = String(opts.prompt ?? '').trim()
  if (prompt) return clampLabel(prompt)
  const wf = String(opts.workflow ?? '').trim()
  if (wf) return clampLabel(wf)
  return '计划任务'
}

/** 收敛改写前先整份留一枚原档（`jobs.json.bak-<ts>`）。备份不成 ⇒ 本轮不删任何记录（宁留重复也不丢账）。 */
function backupJobsFile(): boolean {
  try {
    if (!fs.existsSync(JOBS_FILE)) return true
    fs.copyFileSync(JOBS_FILE, `${JOBS_FILE}.bak-${Date.now()}`)
    return true
  } catch (e) {
    console.warn('[automation-scheduler] 同名作业收敛前备份原档失败，本轮不收敛（重复仍在，账一条没少）：', String(e))
    return false
  }
}

/**
 * 存量同名作业收敛：每组只保留「最近活跃」那一条（`lastRunAt` 最新，没跑过就比 `createdAt`），
 * 其余并进它（`runCount` 累加、最近一次运行的读数随最近那条走）后从表里移除。
 * **不是删用户数据**：原档整份备份在 `jobs.json.bak-<ts>`；被并掉的那几份 runs/*.jsonl 原地保留。
 */
function convergeDuplicateNames(): boolean {
  const groups = new Map<string, CronJob[]>()
  for (const job of jobs.values()) {
    const key = jobNameKey(job.name)
    if (!key) continue
    const list = groups.get(key)
    if (list) list.push(job)
    else groups.set(key, [job])
  }
  const duplicated = [...groups.values()].filter((g) => g.length > 1)
  if (!duplicated.length) return false
  if (!backupJobsFile()) return false
  const merged: string[] = []
  for (const list of duplicated) {
    const keeper = [...list].sort((a, b) =>
      ((b.lastRunAt ?? b.createdAt) - (a.lastRunAt ?? a.createdAt)) || (b.createdAt - a.createdAt))[0]
    for (const job of list) {
      if (job.id === keeper.id) continue
      keeper.runCount += job.runCount
      if (job.lastRunAt !== null && (keeper.lastRunAt === null || job.lastRunAt > keeper.lastRunAt)) {
        keeper.lastRunAt = job.lastRunAt
        keeper.lastStatus = job.lastStatus
        keeper.lastError = job.lastError
      }
      jobs.delete(job.id)
      merged.push(`${job.id}→${keeper.id}`)
    }
    console.warn(`[automation-scheduler] 同名作业收敛（${keeper.name}）：保留 ${keeper.id}，并掉 ${merged.filter((m) => m.endsWith(`→${keeper.id}`)).join(' ')}`)
  }
  console.warn(`[automation-scheduler] 同名作业共收敛 ${merged.length} 条；原档备份在 ${JOBS_FILE}.bak-<ts>（回滚换回它即可）`)
  return true
}

function persist(): void {
  saveJsonArray(JOBS_FILE, [...jobs.values()], 'automation-scheduler')
}

/** 校验 + 归一后的排程规格：作业登记与建议生成共用（避免两处各写一套校验而漂移） */
type JobSpec = {
  name: string
  type: JobType
  schedule: string
  workflow: string
  kind: JobKind
  agentId?: string
  prompt?: string
  script?: string
  scriptArgs?: string[]
  enabled: boolean
  notify: NotifyPref
  /** 已算好的下一次触发时刻（at 的未来性在这里一并校验，下游不再重复算） */
  nextRunAt: number | null
}

/**
 * 排程参数的唯一校验/归一处。作业登记（registerJob）与建议生成（saveScheduleSuggestion）
 * 都走这里 —— 同一套「type/kind 枚举 + 空正文拦启用 + 排程归一 + at 必须在将来」。
 */
function resolveJobSpec(params: {
  name: string
  type?: JobType
  schedule: string
  workflow?: string
  kind?: JobKind
  agentId?: string
  prompt?: string
  script?: string
  scriptArgs?: string[]
  enabled?: boolean
  notify?: NotifyPref
}): JobSpec {
  const type = (params.type || 'cron') as JobType
  if (type !== 'cron' && type !== 'every' && type !== 'at') throw new Error(`type 只能是 cron / every / at，收到：${type}`)
  const kind = (params.kind || (params.prompt && !params.workflow ? 'assistant' : 'workflow')) as JobKind
  if (kind !== 'workflow' && kind !== 'assistant' && kind !== 'script') throw new Error(`kind 只能是 workflow / assistant / script，收到：${kind}`)
  const workflow = String(params.workflow || '').trim()
  const prompt = String(params.prompt || '').trim()
  const enabled = params.enabled !== false
  // 参照物允许「先建一条停用的空任务、再在卡里写内容」（+ 那一枚就是这么用的），
  // 它拦的是**启用**那一下。空正文的作业跑起来只会失败一次、白占一本历史，所以得拦在启用前。
  if (kind === 'assistant' && !prompt && enabled) throw new Error('先写下想让 Agent 做什么，再启用这条自动化（prompt 不能空）')
  if (kind === 'workflow' && !workflow && enabled) throw new Error('先指明要跑哪一张画布页，再启用这条作业（workflow 不能空）')
  if (kind === 'script' && !String(params.script || '').trim() && enabled) throw new Error('先写下要跑哪支脚本（相对仓库根的路径），再启用这条作业（script 不能空）')
  const schedule = normalizeSchedule(type, params.schedule)
  // 名字走唯一派生口：任何来源（面板控件 / 端口 / 端口误连上提示词）都压成可读标签，
  // 不让整段提示词当作业名（治「计划任务列表整屏都是文字」的病）。
  const name = deriveJobLabel({ name: params.name, prompt, workflow })
  const cursor = enabled ? computeNextRun({ type, schedule }, Date.now()) : null
  if (type === 'at' && cursor === null) throw new Error(`at 的时间必须在将来（收到：${schedule}）`)
  return {
    name,
    type,
    schedule,
    workflow,
    kind,
    ...(params.agentId ? { agentId: String(params.agentId) } : {}),
    ...(prompt ? { prompt } : {}),
    ...(params.script ? { script: String(params.script).trim() } : {}),
    ...(Array.isArray(params.scriptArgs) && params.scriptArgs.length ? { scriptArgs: params.scriptArgs.map(String) } : {}),
    enabled,
    notify: normalizeNotify(params.notify),
    nextRunAt: cursor,
  }
}

export function registerJob(params: {
  name: string
  type?: JobType
  schedule: string
  workflow?: string
  kind?: JobKind
  agentId?: string
  prompt?: string
  script?: string
  scriptArgs?: string[]
  enabled?: boolean
  notify?: NotifyPref
}): CronJob {
  ensureLoaded()
  const spec = resolveJobSpec(params)
  const now = Date.now()
  // 同名去重：登记 = 「把这条排程摆成这个样子」，不是「再摆一条」。跑图型的自动登记
  // （morning-job 那颗 auto.schedule）每跑一次都会走到这里，不去重就是每跑一次多一条同名作业。
  const existing = spec.name ? [...jobs.values()].find((j) => jobNameKey(j.name) === spec.name) : undefined
  const cursor = spec.nextRunAt
  if (existing) {
    // 保留 id / createdAt / 运行历史；刷新排程参数与下一次触发时刻
    existing.name = spec.name
    existing.type = spec.type
    existing.schedule = spec.schedule
    existing.workflow = spec.workflow
    existing.kind = spec.kind
    existing.agentId = spec.agentId
    existing.prompt = spec.prompt
    existing.script = spec.script
    existing.scriptArgs = spec.scriptArgs
    existing.enabled = spec.enabled
    existing.notify = spec.notify
    existing.nextRunAt = cursor
    persist()
    return existing
  }
  const id = `job-${Date.now().toString(36)}-${(++seq).toString(36)}`
  const job: CronJob = {
    id,
    name: spec.name || id,
    type: spec.type,
    schedule: spec.schedule,
    workflow: spec.workflow,
    kind: spec.kind,
    ...(spec.agentId ? { agentId: spec.agentId } : {}),
    ...(spec.prompt ? { prompt: spec.prompt } : {}),
    ...(spec.script ? { script: spec.script } : {}),
    ...(spec.scriptArgs ? { scriptArgs: spec.scriptArgs } : {}),
    notify: spec.notify,
    enabled: spec.enabled,
    createdAt: now,
    lastRunAt: null,
    lastStatus: '',
    nextRunAt: null,
    consecutiveErrors: 0,
    runCount: 0,
  }
  job.nextRunAt = cursor
  jobs.set(id, job)
  persist()
  return job
}

// ─── 定时作业「建议」表（建议制：Agent 只产 pending 建议，用户确认后才登记作业）────────
// 建议与作业**分开落盘、分开加载**：建议不进 jobs，tick 只派活作业，所以建议天然不被触发。
const suggestions = new Map<string, ScheduleSuggestion>()
let suggestionsLoaded = false

function persistSuggestions(): void {
  saveJsonArray(SUGGESTIONS_FILE, [...suggestions.values()], 'automation-scheduler')
}

function ensureSuggestionsLoaded(): void {
  if (suggestionsLoaded) return
  suggestionsLoaded = true
  try {
    const arr = loadJsonArray(SUGGESTIONS_FILE, 'automation-scheduler')
    for (const raw of arr) {
      const s = migrateSuggestion(raw)
      if (s) suggestions.set(s.id, s)
    }
  } catch (e) {
    console.warn('[automation-scheduler] 建议表迁移中途失败（本次不写回）：', String(e))
  }
}

function migrateSuggestion(raw: Record<string, unknown>): ScheduleSuggestion | null {
  const id = String(raw?.id || '')
  if (!id) return null
  // 建议与作业共用同一套校验：存进去的排程必须是合法的（迁移时旧档若不合法就丢弃，不写脏建议）
  try {
    const spec = resolveJobSpec({
      name: String(raw.name || id),
      type: (raw.type === 'every' || raw.type === 'at' ? raw.type : 'cron') as JobType,
      schedule: String(raw.schedule ?? ''),
      workflow: String(raw.workflow || ''),
      kind: (raw.kind as JobKind) || undefined,
      agentId: raw.agentId ? String(raw.agentId) : undefined,
      prompt: raw.prompt ? String(raw.prompt) : undefined,
      script: raw.script ? String(raw.script) : undefined,
      scriptArgs: Array.isArray(raw.scriptArgs) ? (raw.scriptArgs as unknown[]).map(String) : undefined,
      enabled: raw.enabled !== false,
      notify: raw.notify as NotifyPref | undefined,
    })
    return {
      id,
      name: spec.name,
      type: spec.type,
      schedule: spec.schedule,
      workflow: spec.workflow,
      kind: spec.kind,
      ...(spec.agentId ? { agentId: spec.agentId } : {}),
      ...(spec.prompt ? { prompt: spec.prompt } : {}),
      ...(spec.script ? { script: spec.script } : {}),
      ...(spec.scriptArgs ? { scriptArgs: spec.scriptArgs } : {}),
      enabled: spec.enabled,
      notify: spec.notify,
      ...(raw.source ? { source: String(raw.source) } : {}),
      createdAt: Number(raw.createdAt) || Date.now(),
    }
  } catch {
    return null
  }
}

/** 建议的下一次触发时刻（只读数，不写游标）：与作业同一条 computeNextRun，不另算一套 */
export function nextSuggestionRunAt(s: ScheduleSuggestion): number | null {
  return s.enabled ? computeNextRun({ type: s.type, schedule: s.schedule }, Date.now()) : null
}

/**
 * 生成一条 pending 建议（只产意图、不登记作业）。校验与登记完全共用 resolveJobSpec ——
 * 「建议时合法、确认时不合法」是不该发生的：那是把校验拆成两处的漂移。
 */
export function saveScheduleSuggestion(params: {
  name: string
  type?: JobType
  schedule: string
  workflow?: string
  kind?: JobKind
  agentId?: string
  prompt?: string
  script?: string
  scriptArgs?: string[]
  enabled?: boolean
  notify?: NotifyPref
  source?: string
}): ScheduleSuggestion {
  const spec = resolveJobSpec(params)
  ensureSuggestionsLoaded()
  const id = `sugg-${Date.now().toString(36)}-${(++seq).toString(36)}`
  const suggestion: ScheduleSuggestion = {
    id,
    name: spec.name,
    type: spec.type,
    schedule: spec.schedule,
    workflow: spec.workflow,
    kind: spec.kind,
    ...(spec.agentId ? { agentId: spec.agentId } : {}),
    ...(spec.prompt ? { prompt: spec.prompt } : {}),
    ...(spec.script ? { script: spec.script } : {}),
    ...(spec.scriptArgs ? { scriptArgs: spec.scriptArgs } : {}),
    enabled: spec.enabled,
    notify: spec.notify,
    ...(params.source ? { source: String(params.source) } : {}),
    createdAt: Date.now(),
  }
  suggestions.set(id, suggestion)
  persistSuggestions()
  return suggestion
}

export function listScheduleSuggestions(): ScheduleSuggestion[] {
  ensureSuggestionsLoaded()
  return [...suggestions.values()].sort((a, b) => b.createdAt - a.createdAt)
}

export function getScheduleSuggestion(id: string): ScheduleSuggestion | undefined {
  ensureSuggestionsLoaded()
  return suggestions.get(id)
}

/**
 * 用户确认后落作业（建议制的确认口）。走 registerJob **唯一写口**，不另写一份落账逻辑。
 * 幂等：确认后建议从建议表移除；对已移除/不存在的建议再确认，如实返回 null，不重复登记。
 */
export function applyScheduleSuggestion(id: string): CronJob | null {
  ensureSuggestionsLoaded()
  const suggestion = suggestions.get(id)
  if (!suggestion) return null
  const job = registerJob({
    name: suggestion.name,
    type: suggestion.type,
    schedule: suggestion.schedule,
    workflow: suggestion.workflow,
    kind: suggestion.kind,
    agentId: suggestion.agentId,
    prompt: suggestion.prompt,
    script: suggestion.script,
    scriptArgs: suggestion.scriptArgs,
    enabled: suggestion.enabled,
    notify: suggestion.notify,
  })
  suggestions.delete(id)
  persistSuggestions()
  return job
}

/** 用户否决：建议从建议表移除，作业表一字不动 */
export function discardScheduleSuggestion(id: string): boolean {
  ensureSuggestionsLoaded()
  const ok = suggestions.delete(id)
  if (ok) persistSuggestions()
  return ok
}

export function listJobs(): CronJob[] {
  ensureLoaded()
  return [...jobs.values()]
}

export function getJob(id: string): CronJob | undefined {
  ensureLoaded()
  return jobs.get(id)
}

export function removeJob(id: string): boolean {
  ensureLoaded()
  const ok = jobs.delete(id)
  if (ok) {
    persist()
    try { if (fs.existsSync(runsFile(id))) fs.unlinkSync(runsFile(id)) } catch { /* 删不掉只留一份残档，不反过来说作业还在 */ }
  }
  return ok
}

export function setEnabled(id: string, enabled: boolean): boolean {
  return updateJob(id, { enabled })
}

/** 可改的格子就这几枚；nextRunAt / consecutiveErrors / runCount 由调度器自己维护，不开放给人改 */
export function updateJob(id: string, patch: Partial<Pick<CronJob, 'name' | 'type' | 'schedule' | 'workflow' | 'enabled' | 'kind' | 'agentId' | 'prompt' | 'script' | 'scriptArgs' | 'notify'>>): boolean {
  ensureLoaded()
  const job = jobs.get(id)
  if (!job) return false
  if (patch.type && patch.type !== 'cron' && patch.type !== 'every' && patch.type !== 'at') return false
  if (patch.kind !== undefined && patch.kind !== 'workflow' && patch.kind !== 'assistant' && patch.kind !== 'script') throw new Error(`kind 只能是 workflow / assistant / script，收到：${patch.kind}`)
  const nextType = (patch.type || job.type) as JobType
  const nextSchedule = normalizeSchedule(nextType, patch.schedule !== undefined ? patch.schedule : job.schedule)
  const nextKind = (patch.kind || job.kind || 'workflow') as JobKind
  const nextWorkflow = String(patch.workflow !== undefined ? patch.workflow : job.workflow).trim()
  const nextPrompt = String(patch.prompt !== undefined ? patch.prompt : job.prompt || '').trim()
  const nextScript = String(patch.script !== undefined ? patch.script : job.script || '').trim()
  const nextEnabled = patch.enabled !== undefined ? !!patch.enabled : job.enabled
  if (nextKind === 'assistant' && !nextPrompt && nextEnabled) throw new Error('先写下想让 Agent 做什么，再启用这条自动化（prompt 不能空）')
  if (nextKind === 'workflow' && !nextWorkflow && nextEnabled) throw new Error('先指明要跑哪一张画布页，再启用这条作业（workflow 不能空）')
  if (nextKind === 'script' && !nextScript && nextEnabled) throw new Error('先写下要跑哪支脚本（相对仓库根的路径），再启用这条作业（script 不能空）')
  if (patch.name !== undefined) job.name = String(patch.name)
  job.workflow = nextWorkflow
  job.kind = nextKind
  job.prompt = nextPrompt || undefined
  job.script = nextScript || undefined
  if (patch.scriptArgs !== undefined) job.scriptArgs = Array.isArray(patch.scriptArgs) ? patch.scriptArgs.map(String) : undefined
  if (patch.agentId !== undefined) job.agentId = String(patch.agentId).trim() || undefined
  job.type = nextType
  job.schedule = nextSchedule
  if (patch.enabled !== undefined) job.enabled = !!patch.enabled
  if (patch.notify !== undefined) job.notify = normalizeNotify(patch.notify)
  // 停用 ⇒ 游标清空（不再排）；启用或改了排程 ⇒ 从此刻重算（不补跑停机期间欠下的）
  job.nextRunAt = job.enabled ? computeNextRun(job, Date.now()) : null
  if (job.enabled && job.type === 'at' && job.nextRunAt === null) throw new Error(`at 的时间必须在将来（收到：${job.schedule}）`)
  persist()
  return true
}

/** 一轮的真实执行：包一层超时。runner 抛错必须算 error，**不许被超时那一层吞成成功** */
async function runPage(workflow: string, opts: Record<string, unknown>, timeoutMs: number): Promise<{ status: RunRecord['status']; error?: string }> {
  if (!runner) return { status: 'error', error: '调度器未绑定运行器' }
  let to: ReturnType<typeof setTimeout> | null = null
  try {
    const settled = Promise.resolve()
      .then(() => runner!(workflow, opts))
      .then(() => ({ status: 'success' as const }), (e: unknown) => ({
        status: 'error' as const, error: e instanceof Error ? e.message : String(e),
      }))
    const timeout = new Promise<'timeout'>((resolve) => { to = setTimeout(() => resolve('timeout'), timeoutMs) })
    const raced = await Promise.race([settled, timeout])
    if (raced === 'timeout') return { status: 'timeout', error: `超过 ${Math.round(timeoutMs / 60000)} 分钟没跑完` }
    return raced
  } finally {
    if (to) clearTimeout(to)
  }
}

/** 一档执行的结果形状：跑图档只有 status/error，助手档多带正文与执行人 */
export interface TargetResult {
  status: RunRecord['status']
  error?: string
  output?: string
  agentName?: string
}

/** lastError 留几行（错误标识优先，末尾上下文补位；有上限，别让 jobs.json 无限长） */
const SCRIPT_TAIL_LIMIT = 8
const ERROR_MARK = /⚠|错误|失败|退出码/

/** 先从输出里挑「说原因」的行（含 ⚠ / 错误 / 失败 / 退出码），余量再用末尾上下文补齐，仍按原顺序。 */
export function errorAwareTail(out: string, limit = SCRIPT_TAIL_LIMIT): string {
  const lines = out.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return ''
  const picked = new Set<number>()
  for (let i = lines.length - 1; i >= 0 && picked.size < limit; i--) {
    if (ERROR_MARK.test(lines[i])) picked.add(i)
  }
  for (let i = lines.length - 1; i >= 0 && picked.size < limit; i--) picked.add(i)
  return [...picked].sort((a, b) => a - b).map((i) => lines[i]).join('\n')
}

/** 脚本档：只跑**仓内**的 .ts / .mjs / .js，用当前解释器直跑，**不经 shell**（参数逐个传，不拼串）。 */
function runScriptTarget(t: Pick<CronJob, 'script' | 'scriptArgs'>, timeoutMs: number): TargetResult {
  const rel = String(t.script || '').trim()
  if (!rel) return { status: 'error', error: '这条作业的 script 是空的（启用时该被拦住）' }
  const rootAbs = pathMod.resolve(PROJECT_ROOT)
  const abs = pathMod.resolve(rootAbs, rel)
  if (!isInsideRoot(rootAbs, abs)) return { status: 'error', error: `脚本必须落在仓库内：${rel}` }
  if (!/\.(ts|mjs|js)$/i.test(abs)) return { status: 'error', error: `只跑 .ts / .mjs / .js：${rel}` }
  if (!fs.existsSync(abs)) return { status: 'error', error: `脚本不存在：${rel}` }
  const r = spawnSync(process.execPath, [abs, ...(Array.isArray(t.scriptArgs) ? t.scriptArgs.map(String) : [])], {
    cwd: rootAbs,
    encoding: 'utf-8',
    shell: false,
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  })
  // Windows 上超时不是给 signal，而是 error.code = 'ETIMEDOUT' —— 先按码认它，
  // 否则「跑太久」会被记成「跑失败」，界面上的下一步动作就反了（重试 vs 查超时原因）。
  if ((r.error as { code?: string } | undefined)?.code === 'ETIMEDOUT') {
    return { status: 'timeout', error: `脚本超时（超过 ${Math.round(timeoutMs / 60000)} 分钟）` }
  }
  if (r.error) return { status: 'error', error: String((r.error as { message?: string }).message || r.error) }
  if (r.signal) return { status: 'timeout', error: `脚本被信号 ${r.signal} 打断` }
  const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim()
  const tail = out.split(/\r?\n/).filter(Boolean).slice(-6).join('\n')
  // 成功档维持末 6 行；失败档先保「说原因」的行，否则 ⚠ 被截在中间就只剩一句收尾
  const errTail = errorAwareTail(out)
  return r.status === 0
    ? { status: 'success', ...(tail ? { output: tail } : {}) }
    : { status: 'error', error: `退出码 ${r.status}${errTail ? `：${errTail}` : ''}` }
}

/**
 * 到点执行哪一档。作业与心跳共用这一处（两族只差节律，不差执行方式）：
 * assistant = 无头助手回合（参照物唯一一档），workflow = 跑一张画布图（本仓原有那一档）。
 * 动态 import 而不是顶部：automation-agent-run 只被这一条路需要，静态边会让不跑助手档的
 * 实例（纯跑图的用户）在装载期就去读名册目录。
 */
/**
 * 测试缝：固定负载读数（null = 现取）。与 `runTarget` 的 `opts.load` 同一语义 ——
 * 调度语义的锁只该钉行为，不该被"机器当时忙不忙"碰红（2026-10-24 实测：并发跑测试
 * 把 CPU 顶过 90%，退避那条用例被负载闸判成 skipped，红在仪器上）。
 */
let loadOverride: HostLoadSample | null = null
export function setLoadOverride(sample: HostLoadSample | null): void {
  loadOverride = sample
}

export async function runTarget(
  t: Pick<CronJob, 'id' | 'kind' | 'workflow' | 'agentId' | 'prompt' | 'script' | 'scriptArgs'>,
  timeoutMs: number,
  triggeredBy: 'cron' | 'heartbeat',
  /** 测试缝：负载读数可注入。生产调用不传 = 现取；锁里不注入就会被「碰巧满载」判成 skipped，
   *  那种红是仪器问题不是产品问题（本锁就撞过一次：三只测试文件并行把机器压上去了）。 */
  opts: { load?: HostLoadSample } = {},
): Promise<TargetResult> {
  // 负载闸（第4件 b）：这一档到点要起的是「一个真会读盘、调模型的回合」，机器已经压满时
  // 派它进去 = 把别人的活一起拖死。拒的是**这一轮**，不算作业失败（游标照旧，下一分钟再试）。
  // CPU 是差分读数（与上一次取样相减），而"上一次"可能是几分钟前 ⇒ 被拒时复核一次短窗，
  // 两次都过线才真拒（与群聊那一侧 call-llm 的同一格；注入读数时不复核，锁要确定性）。
  let load = verdictForDispatch(opts.load ?? loadOverride ?? sampleHostLoad())
  if (!load.allowed && !opts.load && !loadOverride) {
    await new Promise((r) => setTimeout(r, 1000))
    load = verdictForDispatch(sampleHostLoad())
  }
  if (!load.allowed) return { status: 'skipped', error: loadText(load) }
  if (t.kind === 'script') return runScriptTarget(t, timeoutMs)
  if ((t.kind || 'workflow') !== 'assistant') return runPage(t.workflow, { triggeredBy, jobId: t.id }, timeoutMs)
  const { runAssistantTurn } = await import('./automation-agent-run.ts')
  const turn = runAssistantTurn({ agentId: t.agentId, prompt: String(t.prompt || ''), triggeredBy, jobId: t.id, timeoutMs })
    .then((r): TargetResult => ({
      status: r.status,
      ...(r.error ? { error: r.error } : {}),
      ...(r.text ? { output: r.text } : {}),
      ...(r.agentName ? { agentName: r.agentName } : {}),
    }))
  // 助手档也要「跑不完就说跑不完」：引擎里的 abort 是**叫她停手**，这一层 race 是**给账认账**
  // （她不配合中止时不能整轮挂着占并发闸 —— runPage 同一条判据）。
  let to: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<TargetResult>((resolve) => {
    to = setTimeout(() => resolve({ status: 'timeout', error: `超过 ${Math.round(timeoutMs / 60000)} 分钟没跑完` }), timeoutMs)
  })
  try {
    return await Promise.race([turn, timeout])
  } finally {
    if (to) clearTimeout(to)
  }
}

/**
 * 触发一轮。**同作业并发闸在前**：上一轮还没完就再到期 → 记一条 skipped、
 * 不推进游标也不计连续失败 ⇒ 下一 tick 再试（参照物 hub/scheduler.ts:277 同一形状）。
 * 跑完之后游标从「完成时刻」重算 —— 这正是「停机期间欠下的多个周期塌缩成一次」那条判据。
 */
export async function fireJob(job: CronJob, now: number, manual = false): Promise<void> {
  if (!manual && executing.has(job.id)) {
    job.lastStatus = 'skipped'
    job.lastError = '上一轮还没跑完，这一轮跳过（游标没动，下一分钟再试）'
    logRun({ jobId: job.id, status: 'skipped', startedAt: now, finishedAt: now, durationMs: 0, error: job.lastError })
    persist()
    return
  }
  const startedAt = now
  const run = (async () => {
    const r = await runTarget(job, EXEC_TIMEOUT_MS, 'cron')
    const finishedAt = Date.now()
    job.lastRunAt = finishedAt
    job.runCount++
    job.lastStatus = r.status
    if (r.status === 'success') {
      job.consecutiveErrors = 0
      job.lastError = undefined
    } else if (r.status === 'skipped') {
      // 负载闸拦下的这一轮**不是作业自己的错**：记 skipped、留下拒因，但不进连续失败计数
      // （那本账管的是退避，拿它去罚一次「机器正好很忙」等于把好的作业也拖进退避）。
      job.lastError = r.error || '负载闸拦下，这一轮未执行'
    } else {
      job.consecutiveErrors++
      job.lastError = r.error || '执行失败'
    }
    if (job.type === 'at' && !manual) job.enabled = false // 一次性跑完就自动停用
    const normal = computeNextRun(job, finishedAt)
    if (!job.enabled) {
      job.nextRunAt = null
    } else if (r.status === 'success') {
      job.nextRunAt = normal
    } else {
      // 失败退避：连续失败越多，下一次推迟越久；正常值在前就仍按正常值
      const backoffAt = finishedAt + BACKOFF_MS[Math.min(job.consecutiveErrors, BACKOFF_MS.length - 1)]
      job.nextRunAt = normal === null ? null : Math.max(normal, backoffAt)
    }
    logRun({ jobId: job.id, status: r.status, startedAt, finishedAt, durationMs: finishedAt - startedAt, error: r.error, manual, ...(r.output ? { output: r.output } : {}), ...(r.agentName ? { agentName: r.agentName } : {}) })
    // 跑完通知：偏好与聚焦态判据只在 automation-notify.ts 一处；未注入发送口或偏好为 none 都不发
    notifyOnComplete({ id: job.id, kind: 'job', name: job.name, status: r.status, pref: job.notify, at: finishedAt })
    executing.delete(job.id)
    persist()
  })()
  executing.set(job.id, run)
  await run
}

/** 手动试跑一次：不改游标、也不因为结果去推 nextRunAt（那是「排程」的事，不是「这一次」的事） */
export async function runNow(id: string): Promise<RunRecord | null> {
  ensureLoaded()
  const job = jobs.get(id)
  if (!job) return null
  const before = job.nextRunAt
  await fireJob(job, Date.now(), true)
  job.nextRunAt = before
  persist()
  return listRuns(id, 1)[0] || null
}

/** 到点判定 + 派活。单独导出给锁直接喂时刻（不靠真等 30 秒） */
export function tick(now: number = Date.now()): CronJob[] {
  ensureLoaded()
  const fired: CronJob[] = []
  for (const job of jobs.values()) {
    if (!job.enabled) continue
    if (job.nextRunAt === null || !Number.isFinite(job.nextRunAt)) {
      // 启用的作业却排不出下一次（例如 at 的时间已过）⇒ 当场认账停用，不每分钟空转
      if (job.type === 'at') { job.enabled = false; persist() }
      continue
    }
    if (now < job.nextRunAt) continue
    fired.push(job)
    void fireJob(job, now)
  }
  return fired
}

/** 启动 ticker（server.ts 启动链调用一次）。runWorkflow 由调用方注入（避免引 run-surface 形成环）。 */
export function startScheduler(runWorkflow: RunWorkflow): void {
  runner = runWorkflow
  ensureLoaded()
  if (timer) return
  timer = setInterval(() => { tick(Date.now()) }, 30000)
  if (typeof timer.unref === 'function') timer.unref()
  // 心跳巡检共用这一条启动链（server.ts 那一行就是调度域的唯一入口，不新增第二个调用点）。
  // 用 dynamic import 而不是顶部 import：automation-heartbeat 要吃本文件的 runPage/logRun，
  // 静态双向 import 是个环，谁先求值就拿到半个对方。起不来要出声，不静默吞掉。
  void import('./automation-heartbeat.ts')
    .then((m) => m.startHeartbeat())
    .catch((e: unknown) => console.warn('[automation] 心跳 ticker 没起来（作业调度照常跑）：', e))
}

export function stopScheduler(): void {
  if (timer) { clearInterval(timer); timer = null }
}

/** 绑定运行器但不启定时器（单测与「就地跑一次」用；生产仍走 startScheduler） */
export function bindRunner(runWorkflow: RunWorkflow): void {
  runner = runWorkflow
}
