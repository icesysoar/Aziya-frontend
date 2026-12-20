/**
 * memory-backup.ts — 记忆存档（archive/backup）
 * ============================================================================
 * 落点（§2.3）：`.aziya/memory-backup/<YYYYMMDD>/<agentId>/`：
 *   long-term.json / deep.jsonl / forgotten.json 三件镜像 + manifest.json（size + sha256 + entryCount）。
 * 存档语义：append-only —— 同一天重跑则幂等（manifest 已在就不覆盖）；restore 把某日写回 live 目录。
 * 保留策略：live 账 rolled>180d / deep(distilled&gone)>30d（pruneDeepLedger）/ recall>90d 可清（memory-governance）；
 * 快照自身：pruneMemoryBackups 按 MEMORY_BACKUP_RETENTION_DAYS（默认 365d）清老快照（只删无 backup 的旧日期，保守）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import cryptoMod from 'node:crypto'
import { MEMORY_BACKUP_ROOT, MEMORY_BACKUP_RETENTION_DAYS, safeSegment } from '../../../src/core-runtime-data.ts'
import { memoryPathOf, loadMemory } from './memory-file-store.ts'
const BACKUP_FILES = ['long-term.json', 'deep.jsonl', 'forgotten.json'] as const

function sha256(b: Buffer): string {
  return cryptoMod.createHash('sha256').update(b).digest('hex')
}

export function memoryBackupDateKey(now = Date.now()): string {
  const d = new Date(now)
  return String(d.getFullYear()).padStart(4, '0')
  + String(d.getMonth() + 1).padStart(2, '0')
  + String(d.getDate()).padStart(2, '0')
}

export interface MemoryBackupSnapshot {
  date: string
  agentId: string
  dir: string
  files: Record<string, { bytes: number; sha256: string }>
  entryCount: number
  createdAt: number
}

function manifestPath(dir: string): string {
  return pathMod.join(dir, 'manifest.json')
}

function isDateKey(d: string): boolean {
  if (d.length !== 8) return false
  for (const c of d) { if (c < '0' || c > '9') return false }
  return true
}

function loadSnapshot(p: string): MemoryBackupSnapshot | null {
  if (!p) return null
  if (!fs.existsSync(p)) return null
  try {
    const o = JSON.parse(fs.readFileSync(p, 'utf-8'))
    if (o && typeof o.agentId === 'string' && typeof o.date === 'string' && typeof o.createdAt === 'number') {
      return { date: o.date, agentId: o.agentId, dir: pathMod.dirname(p), files: o.files, entryCount: o.entryCount ?? 0, createdAt: o.createdAt }
    }
  } catch { /* 损坏 → 视作无 */ }
  return null
}

// 建快照（幂等）：同 date 已有 manifest 则原样返回既有；否则建目录 + 三件 + manifest
export function createMemoryBackup(agentId: string, now = Date.now()): MemoryBackupSnapshot | null {
  const agent = String(agentId || '').trim()
  if (!agent) return null
  const mp = memoryPathOf('agent:' + agent)
  if (!mp || !mp.primary) return null
  const memDir = pathMod.dirname(mp.primary)
  const date = memoryBackupDateKey(now)
  const dir = pathMod.join(MEMORY_BACKUP_ROOT, date, safeSegment(agent))
  const existing = loadSnapshot(manifestPath(dir))
  if (existing) return existing
  fs.mkdirSync(dir, { recursive: true })
  const files: Record<string, { bytes: number; sha256: string }> = {}
  const missing: string[] = []
  for (const name of BACKUP_FILES) {
    const srcPath = pathMod.join(memDir, name)
    if (fs.existsSync(srcPath)) {
      const b = fs.readFileSync(srcPath)
      fs.writeFileSync(pathMod.join(dir, name), b)
      files[name] = { bytes: b.length, sha256: sha256(b) }
    } else {
      missing.push(name)
    }
  }
  const m = loadMemory('agent:' + agent)
  const manifest = { agentId: agent, date, createdAt: now, files, entryCount: (m?.entries?.length ?? 0), missing }
  fs.writeFileSync(manifestPath(dir), JSON.stringify(manifest, null, 2) + '\n')
  return { date, agentId: agent, dir, files, entryCount: m?.entries?.length ?? 0, createdAt: now }
}

// 列某 agent 已有快照（date 降序）
export function listMemoryBackups(agentId: string) {
  const agent = String(agentId || '').trim()
  if (!agent) return []
  const root = MEMORY_BACKUP_ROOT
  if (!fs.existsSync(root)) return []
  const seg = safeSegment(agent)
  const dates = fs.readdirSync(root).filter((d) => isDateKey(d) && fs.statSync(pathMod.join(root, d)).isDirectory())
  const snaps = dates
    .map((d) => loadSnapshot(manifestPath(pathMod.join(root, d, seg))))
    .filter((s): s is MemoryBackupSnapshot => s !== null)
  return snaps.sort((a, b) => b.date.localeCompare(a.date))
}

// 恢复某 agent 某日快照 → 写回 live 记忆目录（覆盖 long-term/deep/forgotten 三件）
export function restoreMemoryBackup(agentId: string, date: string) {
  const agent = String(agentId || '').trim()
  const d = String(date || '').trim()
  if (!agent || !isDateKey(d)) return { ok: false, reason: 'agentId / 合法日期(YYYYMMDD) 必填' }
  const mp = memoryPathOf('agent:' + agent)
  if (!mp || !mp.primary) return { ok: false, reason: 'agent 不存在' }
  const memDir = pathMod.dirname(mp.primary)
  const snapDir = pathMod.join(MEMORY_BACKUP_ROOT, d, safeSegment(agent))
  if (!fs.existsSync(snapDir)) return { ok: false, reason: `快照 ${d} 不存在` }
  let restored = 0
  for (const name of BACKUP_FILES) {
    const snapPath = pathMod.join(snapDir, name)
    if (!fs.existsSync(snapPath)) continue
    const b = fs.readFileSync(snapPath)
    fs.writeFileSync(pathMod.join(memDir, name), b)
    restored++
  }
  return restored > 0 ? { ok: true, reason: `恢复 date=${d} 共 ${restored} 件`, date: d } : { ok: false, reason: `快照 ${d} 无内容文件` }
}

// 清老快照：date < 今天 - olderThanDays 的删掉（仅删指定 agent 的快照，保守）
export function pruneMemoryBackups(agentId: string, olderThanDays = MEMORY_BACKUP_RETENTION_DAYS, now?: number) {
  const agent = String(agentId || '').trim()
  if (!agent) return { deleted: 0, kept: 0 }
  const root = MEMORY_BACKUP_ROOT
  if (!fs.existsSync(root)) return { deleted: 0, kept: 0 }
  const seg = safeSegment(agent)
  const cutoff = new Date(now || Date.now())
  cutoff.setDate(cutoff.getDate() - olderThanDays);
  const cutoffKey = memoryBackupDateKey(cutoff.getTime())
  let deleted = 0
  let kept = 0
  const dates = fs.readdirSync(root).filter((d) => isDateKey(d) && fs.statSync(pathMod.join(root, d)).isDirectory())
  for (const d of dates) {
    const snapDir = pathMod.join(root, d, seg)
    if (!fs.existsSync(pathMod.join(snapDir, 'manifest.json'))) continue
    if (d < cutoffKey) {
      try { fs.rmSync(snapDir, { recursive: true, force: true }) } catch { /* 删不掉就留着（append-only 底线） */ }
      deleted++
    } else {
      kept++
    }
  }
  return { deleted, kept }
}
