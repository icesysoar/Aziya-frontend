/**
 * automation-heartbeat.ts — 心跳巡检（照 IcesyAgent lib/desk/heartbeat.ts 的节律那一族）
 * ============================================================================
 * 与「计划任务」的差别只有一格：心跳**对齐网格**（`INTERVAL - now % INTERVAL`，参照物 :830-845），
 * 所以它永远落在同一个节拍点上，读数说得出「下一次几点」；cron/every 是事件驱动，两者不混用。
 * 抄过来的三条硬语义：单次 5 分钟超时、重叠直接丢（不排队不叠跑）、手动触发 2 分钟冷却。
 * 故意没抄的一条：失败退避 —— 网格是心跳的定义，退避会把它挪出网格，"下一次几点"就说不清了。
 * 运行历史与作业共用一份叶（automation-scheduler 的 logRun/listRuns），不写第二本账。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { logRun, listRuns, runTarget, type RunRecord, type JobKind } from './automation-scheduler.ts'
import { loadJsonArray, saveJsonArray } from '../../../src/core-json-array-store.ts'
// 通知偏好与发送口与作业共用同一处判据（不写第二份）
import { normalizeNotify, notifyOnComplete, type NotifyPref } from './automation-notify.ts'
export interface HeartbeatEntry {
  id: string
  name: string
  workflow: string
  /** 与计划任务同一档判据：assistant = 无头助手回合，workflow = 跑一张画布图 */
  kind: JobKind
  agentId?: string
  prompt?: string
  /** 节拍（分钟）；默认 31（参照物 config.desk.heartbeat_interval 的缺省值） */
  intervalMin: number
  enabled: boolean
  createdAt: number
  lastRunAt: number | null
  lastStatus: '' | 'success' | 'error' | 'timeout' | 'skipped'
  lastError?: string
  consecutiveErrors: number
  runCount: number
  /** 下一次该醒的绝对时刻（网格点）；停用 = null */
  nextCheckAt: number | null
  lastManualAt?: number
  /** 跑完通知偏好（对齐 IcesyAgent when_unfocused / always）；缺省 none 不通知 */
  notify?: NotifyPref
}

/** 单次巡检最多 5 分钟（参照物 :600,715,797）*/
export const BEAT_TIMEOUT_MS = 5 * 60_000
/** 手动「立即巡检一次」的冷却 2 分钟（参照物 :599,861-869）*/
export const MANUAL_COOLDOWN_MS = 2 * 60_000
const DEFAULT_INTERVAL_MIN = 31

const HB_DIR = pathMod.join(PRIVATE_ROOT, 'automation')
const HB_FILE = pathMod.join(HB_DIR, 'heartbeats.json')
const entries = new Map<string, HeartbeatEntry>()
let loaded = false
let seq = 0
let timer: ReturnType<typeof setInterval> | null = null
/** 正在跑的那一轮：重叠的直接丢（参照物 _running 同一形状）*/
let running: string | null = null

/** 网格点：now 之后第一个 INTERVAL 的整数倍（epoch 对齐 ⇒ 所有心跳落在同一分钟）*/
export function nextGridAt(now: number, intervalMin: number): number {
  const step = Math.max(1, Math.round(intervalMin)) * 60_000
  return Math.ceil((now + 1) / step) * step
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  try {
    const arr = loadJsonArray(HB_FILE, 'automation-heartbeat')
    for (const raw of arr) {
      const id = String(raw?.id || '')
      if (!id || entries.has(id)) continue
      const intervalMin = Math.max(1, Math.round(Number(raw?.intervalMin) || DEFAULT_INTERVAL_MIN))
      const enabled = raw?.enabled !== false
      entries.set(id, {
        id,
        name: String(raw?.name || id),
        workflow: String(raw?.workflow || ''),
        kind: raw?.kind === 'assistant' ? 'assistant' : 'workflow',
        agentId: raw?.agentId ? String(raw.agentId) : undefined,
        prompt: raw?.prompt ? String(raw.prompt) : undefined,
        intervalMin,
        enabled,
        createdAt: Number(raw?.createdAt) || Date.now(),
        lastRunAt: Number(raw?.lastRunAt) > 0 ? Number(raw.lastRunAt) : null,
        lastStatus: ['success', 'error', 'timeout', 'skipped'].includes(String(raw?.lastStatus)) ? String(raw.lastStatus) as HeartbeatEntry['lastStatus'] : '',
        lastError: raw?.lastError ? String(raw.lastError) : undefined,
        consecutiveErrors: Number(raw?.consecutiveErrors) || 0,
        runCount: Number(raw?.runCount) || 0,
        lastManualAt: Number(raw?.lastManualAt) > 0 ? Number(raw.lastManualAt) : undefined,
        nextCheckAt: enabled ? (Number(raw?.nextCheckAt) > Date.now() ? Number(raw.nextCheckAt) : nextGridAt(Date.now(), intervalMin)) : null,
      })
      if (/-(\w+)$/.test(id)) {
        const n = parseInt(/-(\w+)$/.exec(id)![1], 36)
        if (Number.isFinite(n) && n > seq) seq = n
      }
    }
  } catch (e) {
    console.warn('[automation-heartbeat] 心跳表迁移中途失败（本次不写回，避免半张表盖掉全表）：', String(e))
  }
}

function persist(): void {
  saveJsonArray(HB_FILE, [...entries.values()], 'automation-heartbeat')
}

export function registerHeartbeat(params: { name: string; workflow?: string; kind?: JobKind; agentId?: string; prompt?: string; intervalMin?: number; enabled?: boolean; notify?: NotifyPref }): HeartbeatEntry {
  ensureLoaded()
  const kind: JobKind = params.kind || (params.prompt && !params.workflow ? 'assistant' : 'workflow')
  if (kind !== 'workflow' && kind !== 'assistant') throw new Error(`kind 只能是 workflow / assistant，收到：${kind}`)
  const workflow = String(params.workflow || '').trim()
  const prompt = String(params.prompt || '').trim()
  const enabled = params.enabled !== false
  // 与计划任务同一条：停用的空巡检允许先建（面板的「+」就是这么用的），启用那一下才拦
  if (kind === 'assistant' && !prompt && enabled) throw new Error('先写下想让 Agent 做什么，再启用这条自动化（prompt 不能空）')
  if (kind === 'workflow' && !workflow && enabled) throw new Error('先指明要跑哪一张画布页，再启用这条作业（workflow 不能空）')
  const intervalMin = Math.max(1, Math.round(Number(params.intervalMin) || DEFAULT_INTERVAL_MIN))
  const id = `hb-${Date.now().toString(36)}-${(++seq).toString(36)}`
  const now = Date.now()
  const entry: HeartbeatEntry = {
    id,
    name: String(params.name || id),
    workflow,
    kind,
    ...(params.agentId ? { agentId: String(params.agentId) } : {}),
    ...(prompt ? { prompt } : {}),
    intervalMin,
    enabled,
    notify: normalizeNotify(params.notify),
    createdAt: now,
    lastRunAt: null,
    lastStatus: '',
    consecutiveErrors: 0,
    runCount: 0,
    nextCheckAt: enabled ? nextGridAt(now, intervalMin) : null,
  }
  entries.set(id, entry)
  persist()
  return entry
}

export function listHeartbeats(): HeartbeatEntry[] {
  ensureLoaded()
  return [...entries.values()]
}

export function getHeartbeat(id: string): HeartbeatEntry | undefined {
  ensureLoaded()
  return entries.get(id)
}

export function updateHeartbeat(id: string, patch: Partial<Pick<HeartbeatEntry, 'name' | 'workflow' | 'intervalMin' | 'enabled' | 'kind' | 'agentId' | 'prompt' | 'notify'>>): boolean {
  ensureLoaded()
  const e = entries.get(id)
  if (!e) return false
  const nextKind: JobKind = patch.kind || e.kind || 'workflow'
  const nextWorkflow = String(patch.workflow !== undefined ? patch.workflow : e.workflow).trim()
  const nextPrompt = String(patch.prompt !== undefined ? patch.prompt : e.prompt || '').trim()
  const nextEnabled = patch.enabled !== undefined ? !!patch.enabled : e.enabled
  if (nextKind === 'assistant' && !nextPrompt && nextEnabled) throw new Error('先写下想让 Agent 做什么，再启用这条自动化（prompt 不能空）')
  if (nextKind === 'workflow' && !nextWorkflow && nextEnabled) throw new Error('先指明要跑哪一张画布页，再启用这条作业（workflow 不能空）')
  if (patch.name !== undefined) e.name = String(patch.name)
  e.workflow = nextWorkflow
  e.kind = nextKind
  e.prompt = nextPrompt || undefined
  if (patch.agentId !== undefined) e.agentId = String(patch.agentId).trim() || undefined
  if (patch.notify !== undefined) e.notify = normalizeNotify(patch.notify)
  if (patch.intervalMin !== undefined) e.intervalMin = Math.max(1, Math.round(Number(patch.intervalMin) || DEFAULT_INTERVAL_MIN))
  if (patch.enabled !== undefined) e.enabled = !!patch.enabled
  e.nextCheckAt = e.enabled ? nextGridAt(Date.now(), e.intervalMin) : null
  persist()
  return true
}

export function removeHeartbeat(id: string): boolean {
  ensureLoaded()
  const ok = entries.delete(id)
  if (ok) {
    persist()
    try { if (fs.existsSync(pathMod.join(HB_DIR, 'runs', `${id}.jsonl`))) fs.unlinkSync(pathMod.join(HB_DIR, 'runs', `${id}.jsonl`)) } catch { /* 残档不反过来说心跳还在 */ }
  }
  return ok
}

async function beat(e: HeartbeatEntry, now: number, manual: boolean): Promise<void> {
  /**
   * 到点这一拍**先归它**（游标立刻推到下一个网格点），不等跑完：
   * 长跑把节律拖走 = 心跳不再是心跳（参照物用 setTimeout 重排同一条意思）。
   * 手动那一拍不动网格 —— 试一次不该把下一次巡检推后。
   */
  if (!manual && e.enabled) e.nextCheckAt = nextGridAt(now, e.intervalMin)
  if (running) {
    e.lastStatus = 'skipped'
    e.lastError = `上一轮（${running}）还在跑，这一轮丢弃`
    logRun({ jobId: e.id, status: 'skipped', startedAt: now, finishedAt: now, durationMs: 0, error: e.lastError, manual })
    persist()
    return
  }
  const startedAt = now
  running = e.id
  try {
    const r = await runTarget(e, BEAT_TIMEOUT_MS, 'heartbeat')
    const finishedAt = Date.now()
    e.lastRunAt = finishedAt
    e.runCount++
    e.lastStatus = r.status
    if (r.status === 'success') { e.consecutiveErrors = 0; e.lastError = undefined } else if (r.status === 'skipped') { e.lastError = r.error || '负载闸拦下，这一轮未执行' } else { e.consecutiveErrors++; e.lastError = r.error || '巡检失败' }
    logRun({ jobId: e.id, status: r.status, startedAt, finishedAt, durationMs: finishedAt - startedAt, error: r.error, manual, ...(r.output ? { output: r.output } : {}), ...(r.agentName ? { agentName: r.agentName } : {}) })
    notifyOnComplete({ id: e.id, kind: 'heartbeat', name: e.name, status: r.status, pref: e.notify, at: finishedAt })
  } finally {
    running = null
    if (!e.enabled) e.nextCheckAt = null
    persist()
  }
}

/**
 * 手动立即巡检一次。参照物同一条：2 分钟冷却内**点名拒绝并说还要等多久**，
 * 不静默吞掉那一下（点了没反应是最容易被读成「按钮坏了」的形状）。
 */
export async function triggerNow(id: string, now: number = Date.now()): Promise<{ ok: boolean; waitMs?: number; entry?: HeartbeatEntry }> {
  ensureLoaded()
  const e = entries.get(id)
  if (!e) return { ok: false }
  const since = now - (e.lastManualAt || 0)
  if (e.lastManualAt && since < MANUAL_COOLDOWN_MS) return { ok: false, waitMs: MANUAL_COOLDOWN_MS - since, entry: e }
  e.lastManualAt = now
  await beat(e, now, true)
  return { ok: true, entry: e }
}

/** 到点判定（单独导出给锁直接喂时刻，不必真等 31 分钟） */
export function tickHeartbeats(now: number = Date.now()): HeartbeatEntry[] {
  ensureLoaded()
  const fired: HeartbeatEntry[] = []
  for (const e of entries.values()) {
    if (!e.enabled || e.nextCheckAt === null || now < e.nextCheckAt) continue
    fired.push(e)
    void beat(e, now, false)
  }
  return fired
}

export function startHeartbeat(): void {
  ensureLoaded()
  if (timer) return
  timer = setInterval(() => { tickHeartbeats(Date.now()) }, 30_000)
  if (typeof timer.unref === 'function') timer.unref()
}

export function stopHeartbeat(): void {
  if (timer) { clearInterval(timer); timer = null }
}

/** 心跳的运行历史与作业同一份叶（同一本账，不写第二份） */
export function heartbeatRuns(id: string, limit = 20): RunRecord[] {
  return listRuns(id, limit)
}
