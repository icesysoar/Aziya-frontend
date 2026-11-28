/**
 * session-search.ts — 会话检索的**唯一判据**（标题命中优先，正文兜底，给得出快照）
 * ============================================================================
 * 家在这里而不是留在哪一块板子里，是因为现在有**两个**消费者：侧栏的对话列表（客户端过滤）
 * 与助手自己那件 `history_search`（后端读盘）。一条口径写两遍，迟早有一处先漂（宪法 §0 硬规则 2）。
 * 排序：标题命中 > 正文命中；同档内 updatedAt 降序。
 * 快照：正文命中时取首条命中消息的片段（含关键词、前后各 ~40 字）—— 这是给读者看「为什么是它」的，
 * 拿不到就空串，不编（§1.6）。
 */

export interface SearchableSession {
  id: string
  title?: string
  updatedAt?: number
  messages?: Array<{ content?: unknown } | Record<string, unknown>>
}

export interface SessionSearchHit<T> {
  session: T
  /** 标题命中（排序优先级高） */
  titleHit: boolean
  /** 命中的消息条数 */
  messageHits: number
  /** 正文命中快照（标题命中/无命中 = ''） */
  snippet: string
}

const SNIPPET_CONTEXT = 40

/** 取一条消息里可检索的文本（content 字符串；非字符串如实忽略 —— 多模态那份不是文字） */
export function searchableMessageText(m: unknown): string {
  if (!m || typeof m !== 'object') return ''
  const c = (m as { content?: unknown }).content
  return typeof c === 'string' ? c : ''
}

/** 命中片段：含关键词 + 前后各 ~40 字；找不到返回 ''（只应发生在标题命中那一路） */
export function snippetAround(text: string, q: string, context = SNIPPET_CONTEXT): string {
  const hay = String(text || '')
  if (!q) return ''
  const idx = hay.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return ''
  const start = Math.max(0, idx - context)
  const end = Math.min(hay.length, idx + q.length + context)
  const body = hay.slice(start, end).replace(/\s*\r?\n\s*/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${body}${end < hay.length ? '…' : ''}`
}

export function searchSessions<T extends SearchableSession>(sessions: T[], q: string): Array<SessionSearchHit<T>> {
  const query = String(q || '').trim().toLowerCase()
  if (!query) return []
  const hits: Array<SessionSearchHit<T>> = []
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || typeof s.id !== 'string') continue
    const title = String(s.title || '')
    const titleHit = title.toLowerCase().includes(query)
    let messageHits = 0
    let snippet = ''
    for (const m of Array.isArray(s.messages) ? s.messages : []) {
      const text = searchableMessageText(m)
      if (!text) continue
      if (text.toLowerCase().includes(query)) {
        messageHits++
        if (!snippet) snippet = snippetAround(text, query)
        // 计数够用即止：长会话逐条数到 50 已经足够把它排到前面，再数只是白烧一次遍历
        if (messageHits >= 50) break
      }
    }
    if (!titleHit && !messageHits) continue
    hits.push({ session: s, titleHit, messageHits, snippet: titleHit ? '' : snippet })
  }
  return hits.sort((a, b) => {
    if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1
    return (Number(b.session.updatedAt) || 0) - (Number(a.session.updatedAt) || 0)
  })
}
