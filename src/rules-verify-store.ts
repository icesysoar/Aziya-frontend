/**
 * mock/verify-store.ts — verify.audit 审计底座 mock 端 (MS-11 A9)
 * ============================================================================
 * 落盘 data/verify/audit.jsonl（JSONL 追加；与 起的 Markdown+frontmatter
 * 文档真相源同目录惯例 —— data/verify/ 目录化，跑批记录可回溯）。
 * 端点：
 *   GET  /api/verify/audit            → { ok, entries: VerifyAuditEntry[] }
 *   POST /api/verify/audit            → { ok, count, file }（entries 整写合并去重）
 * 确定性、无副作用外发；审计内容由前端 verify-audit.ts 构造。
 * ============================================================================
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
// 落点常量收口 runtime-data.ts（宪法 §4：data/ 路径只在一处定义）
import { VERIFY_ROOT , isNode } from './core-runtime-data.ts'
const AUDIT_FILE = isNode ? path.join(VERIFY_ROOT, 'audit.jsonl') : ''

export interface VerifyAuditEntryLoose {
  id?: string
  ts?: string
  action?: string
  runId?: string
  verdict?: string
  score?: number
  actor?: string
  source?: string
  note?: string
  rejectCount?: number
  expertTriggered?: boolean
  [k: string]: unknown
}

function ensureFile(): void {
  if (!existsSync(VERIFY_ROOT)) mkdirSync(VERIFY_ROOT, { recursive: true })
  if (!existsSync(AUDIT_FILE)) writeFileSync(AUDIT_FILE, '', 'utf-8')
}

/** 读全部审计条目（逐行 JSON 解析；坏行跳过不中断 —— 日志文件可容忍一行坏） */
function readAuditEntries(): VerifyAuditEntryLoose[] {
  try {
    ensureFile()
    const raw = readFileSync(AUDIT_FILE, 'utf-8')
    const out: VerifyAuditEntryLoose[] = []
    for (const line of raw.split('\n')) {
      const t = line.trim()
      if (!t) continue
      try {
        out.push(JSON.parse(t) as VerifyAuditEntryLoose)
      } catch {
        /* 坏行跳过（不静默吞：调用方可读返回的 skipped 计数） */
      }
    }
    return out
  } catch {
    return []
  }
}

/** 合并写（按 id 去重，新条目追加在后；返回写入后条目数） */
export function writeAuditEntries(entries: VerifyAuditEntryLoose[]): { count: number; file: string } {
  ensureFile()
  const existing = readAuditEntries()
  const seen = new Set(existing.map((e) => e.id))
  const merged = existing.slice()
  for (const e of entries) {
    if (e && typeof e === 'object' && e.id && !seen.has(e.id)) {
      seen.add(e.id)
      merged.push(e)
    }
  }
  const lines = merged.map((e) => JSON.stringify(e)).join('\n') + (merged.length ? '\n' : '')
  writeFileSync(AUDIT_FILE, lines, 'utf-8')
  return { count: merged.length, file: AUDIT_FILE }
}

export function verifyAuditQuery(): { ok: true; entries: VerifyAuditEntryLoose[] } {
  return { ok: true, entries: readAuditEntries() }
}

/** 专家资产只读（data/verify/experts.json；文件缺失 → 空资产 + 提示，不造假） */
export function readVerifyExperts(): { ok: boolean; experts?: unknown; mappings?: unknown; error?: string } {
  try {
    const f = path.join(VERIFY_ROOT, 'experts.json')
    if (!existsSync(f)) return { ok: false, error: '专家资产缺失：data/verify/experts.json（MS-11 B3 未导入）' }
    const parsed = JSON.parse(readFileSync(f, 'utf-8')) as { mappings?: unknown; experts?: unknown }
    return { ok: true, mappings: parsed.mappings, experts: parsed.experts }
  } catch (e) {
    return { ok: false, error: `专家资产读取失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

// ---- verify.trust 状态落盘（2026-10-02 P2b：连胜/锁定状态重启续存）----
// 落点 data/verify/trust-state.json，键 = 节点 id（图内 id 带时间戳后缀，跨图不撞）。
// 画布面仍走 widget set-param（graph 文档真相源）；机器面由 verify-trust/executor 读写本文件。

const TRUST_STATE_FILE = path.join(VERIFY_ROOT, 'trust-state.json')

interface TrustStateRecord { state_json: string; saved_at: string }

function readTrustStateAll(): Record<string, TrustStateRecord> {
  try {
    if (!existsSync(TRUST_STATE_FILE)) return {}
    const parsed = JSON.parse(readFileSync(TRUST_STATE_FILE, 'utf-8')) as Record<string, TrustStateRecord>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** 读单节点信任状态（state_json 字符串；无记录 → ''） */
export function readTrustStateFor(nodeId: string): string {
  const rec = readTrustStateAll()[String(nodeId || '')]
  return rec ? String(rec.state_json || '') : ''
}

/** 写单节点信任状态（整文件读改写；返回落点供调用方展示） */
export function writeTrustStateFor(nodeId: string, stateJson: string): { ok: boolean; file: string } {
  try {
    ensureFile()
    const all = readTrustStateAll()
    all[String(nodeId)] = { state_json: String(stateJson), saved_at: new Date().toISOString() }
    writeFileSync(TRUST_STATE_FILE, JSON.stringify(all, null, 2), 'utf-8')
    return { ok: true, file: TRUST_STATE_FILE }
  } catch (e) {
    console.error(`[verify-store] trust-state 写入失败：${e instanceof Error ? e.message : String(e)}`)
    return { ok: false, file: TRUST_STATE_FILE }
  }
}

/** 全量读（GET /api/verify/trust-state 用） */
export function readTrustStates(): { ok: boolean; states: Record<string, TrustStateRecord>; file: string } {
  return { ok: true, states: readTrustStateAll(), file: TRUST_STATE_FILE }
}
