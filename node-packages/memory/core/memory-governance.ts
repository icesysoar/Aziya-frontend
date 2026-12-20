/**
 * memory-governance.ts — 记忆治理（记忆管理 A+B）：衰减遗忘 / 自动蒸馏 / 未遗忘恢复 / 深账清理
 * ============================================================================
 * A（Icesy）：① 自动蒸馏 —— 未蒸（无 goneAt 且无 distilledAt）≥ 阈值 → distillDeepMemory；
 *   触发点：写入路径（≥20）/ 关会话（≥1）/ 开机每日 sweep（≥20）。
 * ② 衰减遗忘 —— 已标注(>0)且非 pinned 且龄 ≥7d 且 有效重要度 <0.02 ⇒ 长短期真删 + 记 forgotten.json
 *   （两段式，可经 findEntryInAppendOnly/restoreToLongTerm 恢复）。
 * 判据共读 lib/memory-decay.ts；I/O 共读 memory-file-store.ts，不各写一份。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import {
  loadMemory, loadMemoryDaily, loadMemoryArchive, persistMemory, memoryPathOf,
  readDeepRecords, distillDeepMemory, normalizeMemoryEntry, rollMemoryDaily,
} from './memory-file-store.ts'
import { addForgottenId, removeForgottenId } from './memory-forgotten.ts'
import { parseDailyDoc, compileDailyEntries, dateFromDailyFileName } from './memory-conveyor.ts'
import {
  shouldForgetByDecay,
  effectiveMemoryImportance,
  type MemoryLike,
  MEMORY_AUTO_DISTILL_MIN,
  MEMORY_CLOSE_FLUSH_MIN,
  MEMORY_DEEP_LEDGER_DROP_AGE_DAYS,
  MEMORY_MAX_FORGET_PER_ROUND,
} from './memory-decay.ts'
const DAY_MS = 86_400_000

export interface ForgettingResult {
  forgottenIds: string[]
  removedFromLongTerm: number
}

export interface DistillResult {
  triggered: boolean
  undistilled: number
  threshold: number
}

export interface AutoRoundResult {
  agentId: string
  forgottenIds: string[]
  removedFromLongTerm: number
  distill: DistillResult | null
  roll: { rolledFiles: number; folded: number } | null
}

function findEntryInAppendOnly(key: string, id: string): unknown {
  const want = String(id).trim()
  if (!want) return null
  let found: unknown = (loadMemoryDaily(key, { days: 999 }) || []).find((e) => e && String(e.id) === want) || null
  if (!found) {
    const dailyDir = pathMod.join(pathMod.dirname(memoryPathOf(key).primary), 'daily', 'rolled')
    try {
      for (const name of fs.readdirSync(dailyDir).filter((n) => n.endsWith('.md'))) {
        const date = dateFromDailyFileName(name)
        if (!date) continue
        const doc = fs.readFileSync(pathMod.join(dailyDir, name), 'utf-8')
        found = compileDailyEntries(parseDailyDoc(doc, date)).find((e) => e && String(e.id) === want)
        if (found) break
      }
    } catch { }
  }
  if (!found) {
    found = (loadMemoryArchive(key) || []).find((e) => e && String(e.id) === want) || null
  }
  return found || null
}

function restoreToLongTerm(key: string, entry: unknown, now: number): string {
  const m = loadMemory(key)
  const entryId = (entry as { id?: unknown } | null)?.id
  if (m.entries.some((e) => String(e.id) === String(entryId))) return 'already-present'
  const norm = normalizeMemoryEntry(entry, 0)
  if (!norm) return 'invalid'
  persistMemory({ ...m, updatedAt: now, entries: m.entries.concat([norm]) }, { journal: false })
  return 'restored'
}

export function applyDecayForgetting(key: string, now: number): ForgettingResult {
  const m = loadMemory(key)
  type MemEntry = typeof m.entries[number]
  const candidates: Array<{ e: MemEntry; eid: string }> = []
  const keep: MemEntry[] = []
  for (const e of m.entries) {
    if (shouldForgetByDecay(e, now)) {
      const eid = String((e as { id?: unknown })?.id || '')
      if (eid) candidates.push({ e, eid })
    } else {
      keep.push(e)
    }
  }
  if (!candidates.length) return { forgottenIds: [], removedFromLongTerm: 0 }
  // 本轮遗忘数封顶 MEMORY_MAX_FORGET_PER_ROUND：一次开机/一轮最多忘这么弱的一批。
  // 宁漏勿杀 —— 按有效重要度弱→强排取最弱前 N 条；误删的进 forgotten.json，unforget 可逆找回。
  candidates.sort(
    (a, b) => effectiveMemoryImportance(a.e as MemoryLike, now) - effectiveMemoryImportance(b.e as MemoryLike, now)
  )
  const toForget = candidates.slice(0, MEMORY_MAX_FORGET_PER_ROUND)
  const toForgetSet = new Set(toForget.map((c) => c.eid))
  for (const c of candidates) {
    if (!toForgetSet.has(c.eid)) keep.push(c.e)
  }
  const forgottenIds = toForget.map((c) => c.eid)
  const anchor = memoryPathOf(key).primary
  for (const eid of forgottenIds) addForgottenId(anchor, eid)
  persistMemory({ ...m, updatedAt: now, entries: keep }, { journal: false })
  return { forgottenIds, removedFromLongTerm: toForget.length }
}

export function maybeAutoDistill(key: string, opts?: { minUndistilled?: number }): DistillResult {
  const threshold = (opts?.minUndistilled) || MEMORY_AUTO_DISTILL_MIN
  const { records } = readDeepRecords(key)
  const undistilled = records.filter((r) => r && !r.goneAt && !r.distilledAt).length
  if (undistilled < threshold) return { triggered: false, undistilled, threshold }
  return { triggered: true, undistilled, threshold, ...distillDeepMemory(key) }
}

export function pruneDeepLedger(key: string, now: number): number {
  const deepPath = pathMod.join(pathMod.dirname(memoryPathOf(key).primary), 'deep.jsonl')
  if (!fs.existsSync(deepPath)) return 0
  const dropAge = MEMORY_DEEP_LEDGER_DROP_AGE_DAYS * DAY_MS
  const rawLines = fs.readFileSync(deepPath, 'utf-8').split(/\r?\n/).filter((l) => l.trim().length > 0)
  const kept = []
  let dropped = 0
  for (const line of rawLines) {
    let rec = null
    try { rec = JSON.parse(line) } catch { }
    if (rec && rec.distilledAt && rec.goneAt && now - (rec.firstSeen || now) >= dropAge) { dropped++; continue }
    kept.push(line)
  }
  if (dropped === 0) return 0
  fs.mkdirSync(pathMod.dirname(deepPath), { recursive: true })
  writeAtomic(deepPath, (kept.length ? kept.join('\n') : '') + '\n')
  return dropped
}

export function autoRound(agentId: string, opts?: { minUndistilled?: number; now?: number | undefined; roll?: boolean }): AutoRoundResult {
  const key = 'agent:' + agentId
  const now = opts?.now ?? Date.now()
  const forgetting = applyDecayForgetting(key, now)
  const distill = maybeAutoDistill(key, opts)
  let rollRes = null
  if (opts?.roll) {
    try {
      const res = rollMemoryDaily(key, { now })

      rollRes = { rolledFiles: (res.rolledFiles ? res.rolledFiles.length : 0), folded: res.folded }
    } catch {
      rollRes = { rolledFiles: 0, folded: 0 }
    }
  }
  return {
    agentId,
    forgottenIds: forgetting.forgottenIds,
    removedFromLongTerm: forgetting.removedFromLongTerm,
    distill,
    roll: rollRes,
  }
}

export function unforget(key: string, id: string): { ok: boolean; reason: string; restored: string | null } {
  const eid = String(id).trim()
  if (!eid) return { ok: false, reason: 'id 必填', restored: null }
  const anchor = memoryPathOf(key).primary
  const found = findEntryInAppendOnly(key, eid)
  const restored = found ? restoreToLongTerm(key, found, Date.now()) : null
  const removed = removeForgottenId(anchor, eid)
  return {
    ok: true,
    reason: removed ? 'cleared forgotten flag' : 'not in forgotten set (already restored or never forgotten)',
    restored: found ? restored : null
  }
}


export function runDailySweep(agentIds: string[]) {
  const now = Date.now()
  const results: Record<string, { round: AutoRoundResult; prune: number }> = {}
  for (const agentId of agentIds) {
    results[String(agentId)] = { round: autoRound(String(agentId), { minUndistilled: MEMORY_AUTO_DISTILL_MIN, roll: true, now }), prune: pruneDeepLedger('agent:' + agentId, now) }
  }
  return results
}