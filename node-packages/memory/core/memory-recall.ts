/**
 * memory-recall.ts — 记忆召回读数（M5，吸收 EvoX 25 §3，）
 * 纯判据，零 I/O：事件形状 + 规范化 + 折叠 + 渲染行数。落盘在 mock/memory-recall-store.ts。
 * 口径（只加读数不改存储）：hit=按 q 召回的命中数；injected=装进 prompt 的条数（memory_count_used）。
 */

export type MemoryRecallKind = 'hit' | 'injected'

export interface MemoryRecallEvent {
  at: number
  kind: MemoryRecallKind
  agentId: string | null
  key?: string
  query?: string
  /** 命中条数（hit 型；injected 型不填） */
  hits?: number
  /** 实际装进 prompt 的条数（injected 型；hit 型不填） */
  memoryCountUsed?: number
  /** M5 三维丢弃：遗忘（治理）条数（injected 型） */
  governance?: number
  /** M5 三维丢弃：空正文/过期兜底排除条数（injected 型） */
  filter?: number
  /** M5 三维丢弃：TopN 预算排开条数（injected 型） */
  budget?: number
  /** M5 第四维丢弃：有效重要度(信用)低于质量下限而被降权排除条数（injected 型） */
  credit?: number
}


export interface MemoryRecallDiscardCounts {
  governance: number
  filter: number
  budget: number
  credit: number
}

/** 从渲染好的长期记忆段数出"实际进 prompt 的条数"（编号行；标题行不算）。纯判定，给 injection 读数用。 */
export function countRenderedMemoryLines(section: string): number {
  const lines = String(section || '').split('\n')
  let n = 0
  for (const l of lines) if (/^\d+\.\s/.test(l)) n += 1
  return n
}

/** 非负整数的唯一判据：present 且 <0/NaN 一律视为非法（不是「丢掉这个字段」——负计数是脏数据）。 */
function isNonNegInt(v: unknown): boolean {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n >= 0
}

/** 规范化一条召回事件：非对象/缺 at 或 kind/未知 kind/存在负计数 → null（如实拒收整条，不造假、不静默丢字段）。 */
export function normalizeMemoryRecallEvent(raw: unknown): MemoryRecallEvent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  const at = Number(o.at)
  if (!Number.isFinite(at) || at < 0) return null
  if (o.kind !== 'hit' && o.kind !== 'injected') return null
  const agentId = typeof o.agentId === 'string' ? o.agentId.trim() : null
  if (agentId === '') return null
  if (o.hits !== undefined && o.hits !== null && !isNonNegInt(o.hits)) return null
  if (o.memoryCountUsed !== undefined && o.memoryCountUsed !== null && !isNonNegInt(o.memoryCountUsed)) return null
  if (o.governance !== undefined && o.governance !== null && !isNonNegInt(o.governance)) return null
  if (o.filter !== undefined && o.filter !== null && !isNonNegInt(o.filter)) return null
  if (o.budget !== undefined && o.budget !== null && !isNonNegInt(o.budget)) return null
  if (o.credit !== undefined && o.credit !== null && !isNonNegInt(o.credit)) return null
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.trim() : undefined)
  const ev: MemoryRecallEvent = { at, kind: o.kind, agentId: null }
  if (agentId !== null) ev.agentId = agentId
  if (str(o.key)) ev.key = str(o.key)
  if (str(o.query)) ev.query = str(o.query)
  if (o.hits !== undefined && o.hits !== null) ev.hits = Math.floor(Number(o.hits))
  if (o.memoryCountUsed !== undefined && o.memoryCountUsed !== null) ev.memoryCountUsed = Math.floor(Number(o.memoryCountUsed))
  if (o.governance !== undefined && o.governance !== null) ev.governance = Math.floor(Number(o.governance))
  if (o.filter !== undefined && o.filter !== null) ev.filter = Math.floor(Number(o.filter))
  if (o.budget !== undefined && o.budget !== null) ev.budget = Math.floor(Number(o.budget))
  if (o.credit !== undefined && o.credit !== null) ev.credit = Math.floor(Number(o.credit))
  return ev
}

export interface AgentRecallCounts {
  searchCount: number
  hitCount: number
  injectedCount: number
  memoryCountUsed: number
  /** M5 三维丢弃合计（治理/过滤/预算） */
  discards: MemoryRecallDiscardCounts
}

/** 按 agentId 折叠 + 总量。agentId 为 null 的无归属召回归 '' 档（不冒充 user）。 */
export function foldMemoryRecall(events: MemoryRecallEvent[]): { byAgent: Record<string, AgentRecallCounts>; totals: AgentRecallCounts; badLines: number } {
  const zero = (): AgentRecallCounts => ({ searchCount: 0, hitCount: 0, injectedCount: 0, memoryCountUsed: 0, discards: { governance: 0, filter: 0, budget: 0, credit: 0 } })
  const apply = (c: AgentRecallCounts, e: MemoryRecallEvent): void => {
    c.searchCount += 1
    if (e.kind === 'hit') { c.hitCount += e.hits || 0 }
    if (e.kind === 'injected') { c.injectedCount += 1; c.memoryCountUsed += e.memoryCountUsed || 0 }
    c.discards.governance += e.governance ?? 0
    c.discards.filter += e.filter ?? 0
    c.discards.budget += e.budget ?? 0
    c.discards.credit += e.credit ?? 0
  }
  const byAgent: Record<string, AgentRecallCounts> = {}
  const totals = zero()
  for (const e of events) {
    const key = e.agentId ?? ''
    let g: AgentRecallCounts
    if (!byAgent[key]) { byAgent[key] = zero(); g = byAgent[key] } else g = byAgent[key]
    apply(g, e)
    apply(totals, e)
  }
  return { byAgent, totals, badLines: 0 }
}
