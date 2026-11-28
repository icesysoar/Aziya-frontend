/**
 * schedule-store.ts — G12（对 DSH `schedule_*`）：用户/助手登记的定时代跑持久化层。
 * ============================================================================
 * 真相源 `.aziya/memory-state/schedules.json`（`SCHEDULES_FILE`），形如
 * `{ [id]: ScheduleRecord }`。一条 = 一条 `RRULE` 子集规则 + 目标会话 +
 * 「下一次触发」`scheduledAt`（由 `schedule-rules` 引擎算，不复制 DSH 的 cron）。
 *
 * 与「工作流 cron」（automation `auto.schedule`，另一套 `nextCronRun`）是**两件事**：
 *  本账 = 用户/助手表面登记的、可被 `schedule_*` 工具 CRUD 的定时提示；
 *  工作流 cron = 无人值守地跑一张已建好的工作流。一实体一位置，不混账（§1.4 / §0 2）。
 *
 * 五条边界（照 shared-team-store 的同型纪律）：
 *  ① 读不制造盘上状态：没档/空档 = 空表；解析失败 = 带原因回，**不回空**（§2.9④ 读失败≠没有）。
 *  ② 每次写落盘原子写（tmp+rename），单写口本文件。`paths` 入参默认 `SCHEDULES_FILE`，
 *     仅供测试注入临时盘；生产工具面/宿主一律用默认（§2.10 同源）。
 *  ③ `RRULE` 必须由引擎过一遍：格式/域/候选超界 → 点名拒，不落半档（假成功禁）。
 *  ④ `scheduledAt` 只用引擎 `nextOccurrence(spec, 参考时刻)`；`COUNT/UNTIL` 无未来触发时
 *     `createSchedule` 拒、`reschedule` 后 `active:false`（这条 cron 再也跑不了，如实说）。
 *  ⑤ 子代理不能登记定时（`subagentDepth > 0` 拒绝）—— 登记在工具层判定，本层只收干净输入。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { SCHEDULES_FILE } from '../../../src/core-runtime-data.ts'
import { writeJsonAtomic } from '../../../src/core-atomic-write.ts'
import { parseScheduleSpec, nextOccurrence, type ParsedSchedule } from './task-schedule-rules.ts'
export type ScheduleTarget = 'this_session' | 'new_once' | 'new'

export interface ScheduleRecord {
  id: string
  title: string
  prompt: string
  /** 完整两行 spec：`DTSTART...\nRRULE:...`（引擎直接可 `parseScheduleSpec`） */
  rrule: string
  target: ScheduleTarget
  /** 下一次触发（UTC 毫秒）。无未来触发时本记录被 `active:false`，此值仍是最后一次可触发 */
  scheduledAt: number
  createdAt: number
  updatedAt: number
  active: boolean
}

export interface ScheduleCreateArgs {
  title: string
  prompt: string
  rrule: string
  target?: ScheduleTarget
}

export type SchedulePatch = {
  title?: string
  prompt?: string
  rrule?: string
  target?: ScheduleTarget
  active?: boolean
}

export type Result<T> = { ok: boolean; record?: T; error?: string }

/* 路径可注入（默认 SCHEDULES_FILE）；测试传临时盘。生产宿主用默认，同源（§2.10）。 */
export interface SchedulePaths { file: string }
export const DEFAULT_SCHEDULE_PATHS: SchedulePaths = { file: SCHEDULES_FILE }

/* 文档 { [id]: ScheduleRecord }；文件不存在 / 坏档 与 空表 分开 */
type LoadState = {
  doc: Record<string, ScheduleRecord>
  /** 文件不存在（正常 = 空表） */
  missing: boolean
  /** 文件在但读不出 / 解析不出 —— 不覆写，读侧报 READ_ERROR */
  unreadable: boolean
}

function loadState(file: string): LoadState {
  let missing = true
  try {
    fs.statSync(file)
    missing = false
  } catch {
    missing = true
  }
  if (missing) return { doc: {}, missing: true, unreadable: false }
  let text: string
  try {
    text = fs.readFileSync(file, 'utf-8')
  } catch {
    return { doc: {}, missing: false, unreadable: true }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { doc: {}, missing: false, unreadable: true }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return { doc: parsed as Record<string, ScheduleRecord>, missing: false, unreadable: false }
  }
  if (Array.isArray(parsed)) {
    const doc: Record<string, ScheduleRecord> = {}
    for (const r of parsed as ScheduleRecord[]) {
      if (r && typeof r === 'object' && typeof (r as ScheduleRecord).id === 'string') {
        doc[(r as ScheduleRecord).id] = r as ScheduleRecord
      }
    }
    return { doc, missing: false, unreadable: false }
  }
  return { doc: {}, missing: false, unreadable: true }
}

function saveState(file: string, doc: Record<string, ScheduleRecord>): void {
  writeJsonAtomic(file, doc)
}

const DEFAULT_TARGET: ScheduleTarget = 'this_session'
function nextAfter(spec: ParsedSchedule, from: number): number | null {
  return nextOccurrence(spec, from)
}
function makeId(): string {
  return `S-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function listSchedules(paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS): { ok: boolean; list: ScheduleRecord[]; error?: string } {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, list: [], error: 'READ_ERROR: 文档存在但读不出/坏档（未覆写，待修）' }
  const list = Object.values(s.doc).sort((a, b) => a.scheduledAt - b.scheduledAt || a.updatedAt - b.updatedAt)
  return { ok: true, list }
}

export function getSchedule(id: string, paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS): Result<ScheduleRecord> {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, error: 'READ_ERROR' }
  const r = s.doc[id]
  if (!r) return { ok: false, error: 'NOT_FOUND' }
  return { ok: true, record: r }
}

export function createSchedule(args: ScheduleCreateArgs, paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS): Result<ScheduleRecord> {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, error: 'READ_ERROR' }
  const title = String(args?.title ?? '').trim()
  const prompt = String(args?.prompt ?? '').trim()
  const rrule = String(args?.rrule ?? '').trim()
  if (!title) return { ok: false, error: 'TITLE_EMPTY' }
  if (!prompt) return { ok: false, error: 'PROMPT_EMPTY' }
  if (!rrule) return { ok: false, error: 'RRULE_EMPTY' }
  let spec: ParsedSchedule
  try {
    spec = parseScheduleSpec(rrule)
  } catch (e) {
    return { ok: false, error: `RRULE_INVALID:${(e as Error)?.message || e}` }
  }
  const now = Date.now()
  const scheduledAt = nextAfter(spec, now)
  if (scheduledAt === null) {
    return { ok: false, error: 'NO_FUTURE_TRIGGER: 这条规则没有未来触发时刻（COUNT 已用尽/UNTIL 已过/锚点前）' }
  }
  const rawTarget = args?.target
  const target = rawTarget !== undefined && rawTarget in { this_session: 1, new_once: 1, new: 1 } ? rawTarget : DEFAULT_TARGET
  const record: ScheduleRecord = {
    id: makeId(),
    title,
    prompt,
    rrule,
    target,
    scheduledAt,
    createdAt: now,
    updatedAt: now,
    active: true,
  }
  s.doc[record.id] = record
  saveState(paths.file, s.doc)
  return { ok: true, record }
}

export function updateSchedule(
  id: string,
  patch: SchedulePatch,
  paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS,
): Result<ScheduleRecord> {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, error: 'READ_ERROR' }
  const t = s.doc[id]
  if (!t) return { ok: false, error: 'NOT_FOUND' }
  const now = Date.now()
  let changed = false
  if (patch.title !== undefined) {
    const nt = String(patch.title).trim()
    if (!nt) return { ok: false, error: 'TITLE_EMPTY' }
    t.title = nt
    changed = true
  }
  if (patch.prompt !== undefined) {
    const np = String(patch.prompt).trim()
    if (!np) return { ok: false, error: 'PROMPT_EMPTY' }
    t.prompt = np
    changed = true
  }
  if (patch.target !== undefined && patch.target in { this_session: 1, new_once: 1, new: 1 }) {
    t.target = patch.target
    changed = true
  }
  if (patch.active !== undefined) {
    t.active = Boolean(patch.active)
    changed = true
  }
  if (patch.rrule !== undefined) {
    const nr = String(patch.rrule).trim()
    if (!nr) return { ok: false, error: 'RRULE_EMPTY' }
    let spec: ParsedSchedule
    try {
      spec = parseScheduleSpec(nr)
    } catch (e) {
      return { ok: false, error: `RRULE_INVALID:${(e as Error)?.message || e}` }
    }
    t.rrule = nr
    const ns = nextAfter(spec, now)
    if (ns !== null) t.scheduledAt = ns
    t.active = ns === null ? t.active : true
    changed = true
  }
  if (!changed) return { ok: true, record: t }
  t.updatedAt = now
  saveState(paths.file, s.doc)
  return { ok: true, record: t }
}

/**
 * 投递后推进：从 `fromTs`（刚才那次触发时刻）起算下一次；无未来 → `active:false`（done）。
 * 返回 `done=true` 表示这条定时**到此为止**（不再自动恢复）。
 */
export function reschedule(
  id: string,
  fromTs: number,
  paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS,
): { ok: boolean; record?: ScheduleRecord; error?: string; done: boolean } {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, error: 'READ_ERROR', done: false }
  const t = s.doc[id]
  if (!t) return { ok: false, error: 'NOT_FOUND', done: false }
  let spec: ParsedSchedule
  try {
    spec = parseScheduleSpec(t.rrule)
  } catch (e) {
    return { ok: false, error: `RRULE_INVALID:${(e as Error)?.message || e}`, done: false }
  }
  const ns = nextAfter(spec, fromTs)
  const now = Date.now()
  t.scheduledAt = ns ?? t.scheduledAt
  t.active = ns === null ? false : true
  t.updatedAt = now
  saveState(paths.file, s.doc)
  return { ok: true, record: t, done: ns === null }
}

export function deleteSchedule(id: string, paths: SchedulePaths = DEFAULT_SCHEDULE_PATHS): Result<ScheduleRecord> {
  const s = loadState(paths.file)
  if (s.unreadable) return { ok: false, error: 'READ_ERROR' }
  const t = s.doc[id]
  if (!t) return { ok: false, error: 'NOT_FOUND' }
  delete s.doc[id]
  saveState(paths.file, s.doc)
  return { ok: true, record: t }
}
