/**
 * user-memory-store.ts — 用户记忆存储（设置·记忆「记忆管理」）
 * ============================================================================
 * 背景：设置·我的 面板此前只有「用户名 / 个人资料 / 头像」三个字段（nodes-50），
 * 对话里 AI 记住的关于用户的事实（助手长期记忆 `agent:<id>`）没有任何沉淀出口 ——
 * 记住的越多、越无处安放，用户也无法增删。本模块补上用户侧记忆库：
 *
 *   - 落盘 `data/user-memory.json`（与助手记忆同形状：kind/content/created/ttl）；
 *   - 自动归档：助手记忆里「过了冷却期」的条目自动收进本库（去重 = 内容归一后判等）；
 *   - 导入：JSON 数组 / `{entries:[…]}` / Markdown 列表 / 纯文本每行一条，四种形状都收；
 *   - 重置：清空条目但保留自动归档设置（设置是偏好，不是数据）。
 *
 * 与助手记忆（memory-file-store）的划界：
 *   助手记忆 = 某助手自己沉淀的事实（data/agents/<id>/memory/long-term.json）；
 *   用户记忆 = 关于「你」的事实（data/user-memory.json），跨助手共享、进用户画像段。
 * 自动归档是**复制**不是搬运：助手记忆仍在原位，用户库只是多一份可编辑的副本。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// 落点常量收口 runtime-data.ts（宪法 §4：data/ 路径只在一处定义）
import { USER_MEMORY_FILE } from '../../../src/core-runtime-data.ts'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
// 第2件（存储侧的第二个库）：超体量红线按「最旧优先」搬归档 —— 与助手记忆共用一把尺子。
// ⚠ 本库的条目是**旧→新**（写侧 push、读侧 slice(-MAX)），所以必须传 dropFrom:'start'。
import { archiveFileName, archiveLines, planArchiveBySize } from './memory-archive.ts'
/** 条目类型（与助手记忆词表一致，便于归档时零翻译搬运）
 *  source='agent'（2026-09-28 补）：助手经 memory 工具写入的用户记忆 —— 带 from='agent:<id>' 溯源，
 *  面板显示「AI 记录」，不冒充手填（诚实口径）。 */
export type UserMemoryKind = 'fact' | 'preference' | 'decision'
/** 来源：手填 / 导入 / 自动归档 / 助手记录 */
export type UserMemorySource = 'manual' | 'import' | 'auto' | 'agent'

export const USER_MEMORY_KINDS: UserMemoryKind[] = ['fact', 'preference', 'decision']
export const MAX_USER_MEMORY_ENTRIES = 200
/** 自动归档默认冷却期（小时）：助手刚记住的先放着，一天后确认稳定才进用户库 */
export const DEFAULT_ARCHIVE_AFTER_HOURS = 24
/** 归档扫描最小间隔（ms）：GET 触发的懒归档，10 分钟内不重复扫盘 */
export const ARCHIVE_SCAN_INTERVAL_MS = 10 * 60 * 1000

export interface UserMemoryEntry {
  id: string
  kind: UserMemoryKind
  content: string
  created: number
  source: UserMemorySource
  /** 自动归档条目记录它来自哪个记忆键（如 `agent:euler`），界面上标明出处 */
  from?: string
  /** 存活时长（ms，可选）：过期条目读端过滤（与助手记忆同语义） */
  ttl?: number
}

export interface UserMemoryAutoArchive {
  enabled: boolean
  /** 冷却期（小时）：条目写入超过这么久才允许归档 */
  afterHours: number
  /** 上次扫描时刻（ms） */
  lastRunAt: number
  /** 上次归档了 N 条（界面回报用） */
  lastAdded?: number
}

export interface UserMemoryDoc {
  version: 1
  updatedAt: number
  entries: UserMemoryEntry[]
  autoArchive: UserMemoryAutoArchive
  /** 体量归档指针（第2件存储侧）：主文件只留指针，条目在 archive/<名>-YYYYMM.jsonl */
  archive?: { count: number; files: string[]; lastArchivedAt: number }
}

let entrySeq = 0
function nextId(now: number): string {
  return `um-${now}-${entrySeq++}`
}

/** 测试用：重置自增序号（跨用例 id 可预测） */
export function resetUserMemorySeq(): void {
  entrySeq = 0
}

function userMemoryFilePath(): string {
  return USER_MEMORY_FILE
}

/** 空档基线（首次使用 / 文件损坏时的形状） */
function emptyUserMemoryDoc(): UserMemoryDoc {
  return {
    version: 1,
    updatedAt: 0,
    entries: [],
    autoArchive: { enabled: true, afterHours: DEFAULT_ARCHIVE_AFTER_HOURS, lastRunAt: 0 },
  }
}

function isUserMemoryExpired(e: UserMemoryEntry, now: number): boolean {
  return !!(e.ttl && e.created && now - e.created > e.ttl)
}

/** 内容归一（去空白 + 折叠内部空白）：去重与导入解析都按它判等 */
export function normalizeMemoryContent(v: unknown): string {
  return String(v ?? '').trim().replace(/\s+/g, ' ')
}

export function normalizeUserMemoryKind(v: unknown): UserMemoryKind {
  const s = String(v ?? '').trim() as UserMemoryKind
  return USER_MEMORY_KINDS.includes(s) ? s : 'fact'
}

function normalizeUserMemorySource(v: unknown): UserMemorySource {
  const s = String(v ?? '').trim()
  return s === 'import' || s === 'auto' || s === 'agent' ? s : 'manual'
}

/** 归一一条（脏数据 → null，调用方过滤；空内容不成条目） */
export function normalizeUserMemoryEntry(raw: unknown, i = 0): UserMemoryEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const content = normalizeMemoryContent(o.content ?? o.text)
  if (!content) return null
  const created = Number(o.created ?? o.at) || 0
  const entry: UserMemoryEntry = {
    id: String(o.id || nextId(created || Date.now())),
    kind: normalizeUserMemoryKind(o.kind),
    content,
    created: created || Date.now(),
    source: normalizeUserMemorySource(o.source),
  }
  const from = String(o.from || '').trim()
  if (from) entry.from = from
  const ttl = Number(o.ttl)
  if (Number.isFinite(ttl) && ttl > 0) entry.ttl = ttl
  void i
  return entry
}

function normalizeAutoArchive(raw: unknown): UserMemoryAutoArchive {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const hours = Number(o.afterHours)
  return {
    enabled: o.enabled !== false, // 缺省开：用户填资料即授权，自动归档同口径
    afterHours: Number.isFinite(hours) && hours > 0 ? Math.min(720, Math.floor(hours)) : DEFAULT_ARCHIVE_AFTER_HOURS,
    lastRunAt: Number(o.lastRunAt) || 0,
    ...(Number.isFinite(Number(o.lastAdded)) ? { lastAdded: Number(o.lastAdded) } : {}),
  }
}

export function loadUserMemory(now = Date.now()): UserMemoryDoc {
  let raw: unknown = null
  try {
    raw = JSON.parse(fs.readFileSync(userMemoryFilePath(), 'utf-8'))
  } catch {
    return emptyUserMemoryDoc()
  }
  if (!raw || typeof raw !== 'object') return emptyUserMemoryDoc()
  const o = raw as Record<string, unknown>
  const entries = Array.isArray(o.entries)
    ? o.entries
        .map((e, i) => normalizeUserMemoryEntry(e, i))
        .filter((e): e is UserMemoryEntry => !!e && !isUserMemoryExpired(e, now))
    : []
  return {
    version: 1,
    updatedAt: Number(o.updatedAt) || 0,
    entries: entries.slice(-MAX_USER_MEMORY_ENTRIES),
    autoArchive: normalizeAutoArchive(o.autoArchive),
  }
}

export function persistUserMemory(doc: UserMemoryDoc): void {
  try {
    const p = userMemoryFilePath()
    fs.mkdirSync(pathMod.dirname(p), { recursive: true })
    // 上一轮的归档指针只住在盘上（loadUserMemory 不返回它），所以这里要现读一次
    let prevArchive = doc.archive
    try {
      const prev = JSON.parse(fs.readFileSync(p, 'utf-8')) as UserMemoryDoc
      if (prev && typeof prev === 'object' && prev.archive) prevArchive = prev.archive
    } catch {
      /* 首次写 / 文件坏：没有指针就是没有 */
    }
    const serialize = (entries: UserMemoryEntry[]) =>
      JSON.stringify({ ...doc, entries, ...(prevArchive ? { archive: prevArchive } : {}) }, null, 2)
    // ⚠ 本库条目是旧→新 ⇒ 从头部搬最旧（判据里写过这条：用错方向会搬走最新的）
    const plan = planArchiveBySize(doc.entries, serialize, { dropFrom: 'start' })
    let archive = prevArchive
    if (plan.archive.length) {
      const dir = pathMod.join(pathMod.dirname(p), 'archive')
      fs.mkdirSync(dir, { recursive: true })
      const file = archiveFileName(pathMod.basename(p, '.json'))
      const abs = pathMod.join(dir, file)
      const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : ''
      writeAtomic(abs, before + archiveLines(plan.archive))
      archive = {
        count: Number(archive?.count || 0) + plan.archive.length,
        files: [...new Set([...(Array.isArray(archive?.files) ? archive.files : []), file])],
        lastArchivedAt: Date.now(),
      }
    }
    writeAtomic(p, JSON.stringify({ ...doc, entries: plan.keep, ...(archive ? { archive } : {}) }, null, 2))
  } catch (e) {
    console.error('[mock] user-memory 持久化失败:', String(e))
  }
}

/* ─── 导入解析（四种形状：JSON 数组 / {entries} / Markdown 列表 / 纯文本每行一条） ─── */

export interface ImportParseResult {
  /** 解析出的条目（未去重，去重在写入侧按现有条目判等） */
  entries: UserMemoryEntry[]
  /** 识别到的格式（界面回显用） */
  format: 'json-array' | 'json-object' | 'markdown' | 'lines' | 'empty'
  /** 被跳过的行数（空行 / 无法解析） */
  skipped: number
}

const MD_ITEM_RE = /^\s*(?:[-*+]\s+|\d+[.、)]\s+)\s*(.+?)\s*$/

export function parseMemoryImportText(text: string, now = Date.now()): ImportParseResult {
  const raw = String(text ?? '')
  const trimmed = raw.trim()
  if (!trimmed) return { entries: [], format: 'empty', skipped: 0 }

  // ① JSON：数组 或 {entries:[…]}
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const v = JSON.parse(trimmed)
      const list = Array.isArray(v) ? v : Array.isArray((v as { entries?: unknown })?.entries) ? (v as { entries: unknown[] }).entries : null
      if (list) {
        const entries: UserMemoryEntry[] = []
        let skipped = 0
        list.forEach((e, i) => {
          const n = normalizeUserMemoryEntry(e, i)
          if (n) entries.push({ ...n, source: 'import', created: n.created || now })
          else skipped += 1
        })
        return { entries, format: Array.isArray(v) ? 'json-array' : 'json-object', skipped }
      }
    } catch {
      /* 不是合法 JSON → 退化为按行解析（用户粘的是代码块/文本） */
    }
  }

  // ② Markdown 列表 或 ③ 纯文本每行一条
  const lines = trimmed.split(/\r?\n/)
  const entries: UserMemoryEntry[] = []
  let skipped = 0
  let md = 0
  for (const line of lines) {
    const m = MD_ITEM_RE.exec(line)
    const content = normalizeMemoryContent(m ? m[1] : line)
    if (!content) {
      skipped += 1
      continue
    }
    if (m) md += 1
    entries.push({
      id: nextId(now),
      kind: 'fact',
      content,
      created: now,
      source: 'import',
    })
  }
  return { entries, format: md > 0 && md >= lines.length / 2 ? 'markdown' : 'lines', skipped }
}

/* ─── 自动归档（纯计算：给来源条目 + 现有条目 → 待入库条目） ─── */

export interface ArchiveSource {
  /** 来源记忆键（如 `agent:euler` / `session_memory`），仅用于标出处 */
  from: string
  entries: Array<{ content?: string; text?: string; kind?: string; created?: number; at?: number; ttl?: number }>
}

export interface PlanArchiveOptions {
  /** 冷却期（小时）；缺省用文档的 afterHours */
  afterHours?: number
  /** 注入时钟（单测确定性） */
  now?: number
  /** 单次最多收多少条（缺省 20，避免一次灌满 200 条） */
  limit?: number
}

export interface PlanArchiveResult {
  entries: UserMemoryEntry[]
  /** 因重复被跳过的条数 */
  duplicates: number
  /** 因未过冷却期被跳过的条数 */
  tooFresh: number
}

/**
 * 计算归档增量：
 *   - 只收「写入超过冷却期」的条目（刚记住的还在变，先不固化成用户资料）；
 *   - 与现有条目按内容归一判等去重（助手再记一次同一事实不会堆两条）；
 *   - 单次限量，最旧的优先（created 升序）。
 */
export function planArchive(
  existing: UserMemoryEntry[],
  sources: ArchiveSource[],
  opts: PlanArchiveOptions = {},
): PlanArchiveResult {
  const now = Number(opts.now) || Date.now()
  const hours = Number(opts.afterHours) > 0 ? Number(opts.afterHours) : DEFAULT_ARCHIVE_AFTER_HOURS
  const limit = Number(opts.limit) > 0 ? Math.floor(Number(opts.limit)) : 20
  const cooldownMs = hours * 3600 * 1000
  const seen = new Set(existing.map((e) => normalizeMemoryContent(e.content)))

  const candidates: Array<{ entry: UserMemoryEntry; created: number }> = []
  let duplicates = 0
  let tooFresh = 0
  for (const src of sources || []) {
    for (const raw of src.entries || []) {
      const content = normalizeMemoryContent(raw?.content ?? raw?.text)
      if (!content) continue
      const created = Number(raw?.created ?? raw?.at) || 0
      if (seen.has(content)) {
        duplicates += 1
        continue
      }
      if (!created || now - created < cooldownMs) {
        tooFresh += 1
        continue
      }
      seen.add(content) // 同批次内也去重
      candidates.push({
        created,
        entry: {
          id: nextId(now),
          kind: normalizeUserMemoryKind(raw?.kind),
          content,
          created,
          source: 'auto',
          ...(src.from ? { from: src.from } : {}),
        },
      })
    }
  }
  candidates.sort((a, b) => a.created - b.created)
  return { entries: candidates.slice(0, limit).map((c) => c.entry), duplicates, tooFresh }
}
