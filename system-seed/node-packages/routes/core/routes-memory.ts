/**
 * routes-memory.ts — 记忆读数与遗忘路由（Batch 4 记忆后端切片，）
 * ============================================================================
 * 出处：docs/evox-kb-review-20261030.md 的 M5（记忆治理与召回读数）—— 只加读数与遗忘，
 * 不改存储形状、不引第二套索引（检索复用 lib/memory-search.ts 的唯一实现）。
 *
 * 端点（挂在助手域既有路由 routes-agents.ts 内，不新增节点/端口/边）：
 *   GET  /api/memory/entries[?agent=<id|user>&source=<…>&from=<ms>&to=<ms>&limit=<n>]
 *        → 跨作用域列条目：助手长期/近期日记/冷归档三层 + 用户记忆；空态如实空数组。
 *   GET  /api/memory/search?q=<词>[&agent=…&limit=<n>]
 *        → 同一扫描面上跑 searchMemoryEntries；零命中 = 空数组不是错误。
 *   POST /api/memory/forget { agent?: <id|'user'>, id: <条目id> }
 *        → 遗忘一条：可变主档（long-term / 用户记忆）里有的真删（原子写），
 *          并把 id 记进该作用域的 forgotten.json（原子写）——日记/冷归档是
 *          只追加账，靠遗忘标在读端（本域两个 GET）滤掉，保证「遗忘后搜索不再返回」。
 *
 * 诚实边界（如实说，不冒充）：
 *   - 条目没有置信度概念 ⇒ confidence 恒为 null，不造分；
 *   - 遗忘标只作用于本域两个读口；注入链路（/api/agent/memory?q=、提示词装配）不读它
 *     —— 日记/归档里的同 id 仍可能被注入面召回（llm-call 不在本切片范围）。
 *
 * 测试姿势：本模块的 store 依赖经 `_deps` 参数可替换（缺省 = 真 store），
 * 落盘行为由 temp-data-root 夹具整份离盘验证（memory-search.test.ts 同款）。
 */

import {
  loadMemory,
  loadMemoryDaily,
  loadMemoryArchive,
  persistMemory,
  memoryPathOf,
} from '../../memory/core/memory-file-store.ts'
import { loadUserMemory, persistUserMemory } from '../../memory/core/core-user-memory-store.ts'
import { USER_MEMORY_FILE } from '../../../src/core-runtime-data.ts'
import { searchMemoryEntries } from '../../memory/core/memory-search.ts'
import { readForgottenSet, addForgottenId } from '../../memory/core/memory-forgotten.ts'
import { readMemoryRecall } from '../../memory/core/memory-recall-store.ts'
import { unforget } from '../../memory/core/memory-governance.ts'
/** 列表/检索单页上限：记忆是给人翻的，不是给机器抓全量 */
const MEMORY_ENTRIES_MAX_LIMIT = 200
/** 内容摘要长度：超出截断补省略号（读数是给人看的，原文在盘上） */
const MEMORY_SUMMARY_MAX = 120

const AGENT_LAYERS = ['long-term', 'daily', 'archive'] as const

type AnyEntry = {
  id: string
  kind?: string
  content: string
  created?: number
  source?: string
  from?: string
}

export interface MemoryEntryItem {
  scope: 'agent' | 'user'
  /** 助手 id；用户记忆为 null */
  agent: string | null
  /** 助手条目 = 层（long-term/daily/archive）；用户条目 = 条目自带 source（manual/import/auto/agent） */
  source: string
  id: string
  kind: string
  created: number
  /** 诚实空值：记忆条目没有置信度概念 */
  confidence: null
  /** 内容摘要（超 120 字截断） */
  summary: string
  /** 原文（仅供 search 分支内部用；对外响应体显式 strip，不回全文） */
  content: string
  /** 用户记忆条目的出处（source=auto/agent 时带 agent:<id>） */
  from?: string
}

/** 依赖面：缺省全部取真 store；测试可注入内存假实现 */
function depsOf(overrides: any) {
  return {
    loadMemory,
    loadMemoryDaily,
    loadMemoryArchive,
    persistMemory,
    loadUserMemory,
    persistUserMemory,
    memoryPathOf,
    readForgottenSet,
    addForgottenId,
    readMemoryRecall,
    ...(overrides || {}),
  }
}

function summaryOf(content: string): string {
  const s = String(content || '')
  return s.length > MEMORY_SUMMARY_MAX ? s.slice(0, MEMORY_SUMMARY_MAX) + '…' : s
}

function clampLimit(raw: string, dflt: number): number {
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return dflt
  return Math.min(MEMORY_ENTRIES_MAX_LIMIT, n)
}

/** 把条目归一成统一读数形状；scope 派生 source 口径（助手=层，用户=条目 source） */
function toItem(scope: 'agent' | 'user', agent: string | null, source: string, e: AnyEntry): MemoryEntryItem {
  const item: MemoryEntryItem = {
    scope,
    agent,
    source,
    id: String(e.id || ''),
    kind: String(e.kind || 'fact'),
    created: Number(e.created) || 0,
    confidence: null,
    summary: summaryOf(e.content),
    content: String(e.content || ''),
  }
  if (e.from) item.from = String(e.from)
  return item
}

/** 收集一个作用域的条目（含遗忘标过滤）。助手域三层同扫，用户域单档。 */
function collectScopeEntries(
  d: ReturnType<typeof depsOf>,
  scope: 'agent' | 'user',
  agentId: string | null,
): MemoryEntryItem[] {
  const forgotten =
    scope === 'user'
      ? d.readForgottenSet(USER_MEMORY_FILE)
      : d.readForgottenSet(d.memoryPathOf(`agent:${agentId}`).primary)
  const out: MemoryEntryItem[] = []
  if (scope === 'user') {
    for (const e of d.loadUserMemory().entries) {
      if (forgotten.has(e.id)) continue
      out.push(toItem('user', null, String(e.source || 'manual'), e))
    }
    return out
  }
  const key = `agent:${agentId}`
  const layers: Array<[string, AnyEntry[]]> = [
    ['long-term', d.loadMemory(key).entries],
    ['daily', d.loadMemoryDaily(key)],
    ['archive', d.loadMemoryArchive(key)],
  ]
  for (const [layer, entries] of layers) {
    for (const e of entries) {
      if (forgotten.has(String(e.id || ''))) continue
      out.push(toItem('agent', agentId, layer, e))
    }
  }
  return out
}

/** 目标作用域解析：agent 参数缺省 = 用户记忆 + 名册全部助手；'user' = 仅用户记忆 */
function resolveScopes(agentParam: string, agents: any[]): Array<{ scope: 'agent' | 'user'; agentId: string | null }> {
  const p = String(agentParam || '').trim()
  if (!p) {
    return [{ scope: 'user', agentId: null }, ...(agents || []).map((a) => ({ scope: 'agent' as const, agentId: String(a?.id ?? '').trim() })).filter((s) => s.agentId)]
  }
  if (p === 'user') return [{ scope: 'user', agentId: null }]
  return [{ scope: 'agent', agentId: p }]
}

/** 记忆读数/遗忘域路由；命中并已发送响应返回 true */
export function handleMemoryRoutes(ctx: any): boolean {
  const { method, path, q, json, res, send, agents } = ctx
  if (!path.startsWith('/api/memory/')) return false
  const rsend = (code: number, obj: unknown): boolean => {
    send(res, code, obj)
    return true
  }
  const d = depsOf(ctx._deps)
  const roster: any[] = Array.isArray(agents) ? agents : []

  if (path === '/api/memory/entries' && method === 'GET') {
    const sourceFilter = String(q?.get('source') || '').trim()
    const from = Number(q?.get('from')) || 0
    const to = Number(q?.get('to')) || 0
    const limit = clampLimit(String(q?.get('limit') || ''), 50)
    let entries: MemoryEntryItem[] = []
    for (const s of resolveScopes(String(q?.get('agent') || ''), roster)) {
      entries = entries.concat(collectScopeEntries(d, s.scope, s.agentId))
    }
    if (sourceFilter) entries = entries.filter((e) => e.source === sourceFilter)
    if (from > 0) entries = entries.filter((e) => e.created >= from)
    if (to > 0) entries = entries.filter((e) => e.created <= to)
    entries.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
    const total = entries.length
    // 诚实边界：读数是摘要视图，不回 content 全文。MemoryEntryItem 带 content 仅供内部检索。
    const page = entries.slice(0, limit).map(({ content, ...rest }) => rest)
    return rsend(200, { ok: true, total, entries: page })
  }

  if (path === '/api/memory/search' && method === 'GET') {
    const query = String(q?.get('q') || '').trim()
    const limit = clampLimit(String(q?.get('limit') || ''), 10)
    if (!query) return rsend(200, { ok: true, q: '', hits: [] })
    // 复用 lib/memory-search 的唯一判据：把统一读数面折回三层输入，命中后用 id 回到已归一的
    // MemoryEntryItem（有 summary 有 scope 有 source），避免把 SearchableEntry 强转造成字段缺失。
    const hits: Array<Omit<MemoryEntryItem, 'content'> & { score: number; matched: string[] }> = []
    for (const s of resolveScopes(String(q?.get('agent') || ''), roster)) {
      const items = collectScopeEntries(d, s.scope, s.agentId)
      const layers =
        s.scope === 'user'
          ? [{ source: 'long-term' as const, entries: items }]
          : AGENT_LAYERS.map((l) => ({ source: l, entries: items.filter((e) => e.source === l) }))
      const raw = searchMemoryEntries(layers, query, { limit: MEMORY_ENTRIES_MAX_LIMIT })
      for (const h of raw) {
        const match = items.find((it) => it.id === String(h.entry.id || ''))
        if (!match) continue
        const { content, ...stripped } = match
        hits.push({ ...stripped, score: h.score, matched: h.matched })
      }
    }
    hits.sort((a, b) => b.score - a.score || b.created - a.created || a.id.localeCompare(b.id))
    return rsend(200, { ok: true, q: query, hits: hits.slice(0, limit) })
  }

  if (path === '/api/memory/forget' && method === 'POST') {
    const agentParam = String(json?.agent ?? q?.get('agent') ?? '').trim()
    const id = String(json?.id ?? q?.get('id') ?? '').trim()
    if (!id) return rsend(200, { ok: false, error: 'id 必填' })
    const scope: 'agent' | 'user' = !agentParam || agentParam === 'user' ? 'user' : 'agent'
    if (scope === 'agent' && !roster.some((a) => String(a?.id ?? '') === agentParam)) {
      // 含越界形状（../ 等）的 id 在名册里找不到 ⇒ 在这里如实拒，不会落到任何路径上
      return rsend(200, { ok: false, error: '助手不存在' })
    }
    let removed = false
    if (scope === 'user') {
      const doc = d.loadUserMemory()
      const before = doc.entries.length
      doc.entries = doc.entries.filter((e: AnyEntry) => e.id !== id)
      if (doc.entries.length !== before) {
        removed = true
        doc.updatedAt = Date.now()
        d.persistUserMemory(doc)
      }
    } else {
      const key = `agent:${agentParam}`
      const m = d.loadMemory(key)
      const before = m.entries.length
      m.entries = m.entries.filter((e: AnyEntry) => String(e.id) !== id)
      if (m.entries.length !== before) {
        removed = true
        m.updatedAt = Date.now()
        d.persistMemory(m)
      }
    }
    // 日记/冷归档是只追加账：靠遗忘标让读端滤掉同 id（原子写，幂等）
    const anchor = scope === 'user' ? USER_MEMORY_FILE : d.memoryPathOf(`agent:${agentParam}`).primary
    d.addForgottenId(anchor, id)
    return rsend(200, { ok: true, id, scope, removed, forgotten: true })
  }

  // A（Icesy）未遗忘（unforget）：清 forgotten 标 + 从 append-only 找回写回长期（仅助手域）
  if (path === '/api/memory/unforget' && method === 'POST') {
    const agentParam = String(json?.agent ?? q?.get('agent') ?? '').trim()
    const id = String(json?.id ?? q?.get('id') ?? '').trim()
    if (!id) return rsend(200, { ok: false, error: 'id 必填' })
    if (!agentParam || agentParam === 'user' || !roster.some((a) => String(a?.id ?? '') === agentParam)) {
      return rsend(200, { ok: false, error: '助手不存在或仅限助手域' })
    }
    try {
      const res = unforget(`agent:${agentParam}`, id)
      return rsend(200, { agentId: agentParam, id, ...res })
    } catch {
      return rsend(200, { ok: false, error: 'unforget_failed' })
    }
  }

  if (path === '/api/memory/recall' && method === 'GET') {
    // M5（）：记忆有没有帮上忙 —— 每次召回落 hit/inject，读口按 agent 折叠
    const { byAgent, totals, events, badLines } = d.readMemoryRecall()
    return rsend(200, { ok: true, events, badLines, byAgent, totals })
  }

  return rsend(200, { ok: false, error: 'method_not_allowed' })
}
