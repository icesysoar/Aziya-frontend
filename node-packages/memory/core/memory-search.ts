/**
 * memory-search.ts — 记忆检索 v2 判据（吸收自 IcesyAgent lib/memory/memory-search.ts 的结构语义，不搬代码）
 * ============================================================================
 * 吸收裁定（2026-10-24）：**补充，不新建子系统** —— 检索面挂在既有记忆域上，
 * 数据层就是 memory-file-store 的三层（long-term 主档 / daily 近期日记 / archive 冷归档），
 * 不引 sqlite、不建索引文件：Aziya 的量级（每助手 ≤200 条主档 + 近 7 天日记）纯 JS 扫一遍
 * 毫秒级，FTS5 的收益不抵第二存储真相源的代价（§1.4）。
 *
 * 排序语义（对齐 IcesyAgent v2 的「结构可比、数值不神化」）：
 *   命中分 = 关键词命中数（内容含关键词 +1/个）+ kind 命中 +0.5 + 新近加成（7 天内 +0.3 / 30 天内 +0.1）；
 *   同分按 created 降序。三层同扫，命中条目带 `source` 如实说来自哪层。
 * **零命中不是错误**：返回空数组，调用方不许拿「猜的条目」冒充命中（§1.6 同一口径）。
 * 本文件零 I/O、时钟可注入，判据只住这一份。
 */

export interface SearchableEntry {
  id?: string
  kind?: string
  content: string
  created?: number
  ttl?: number
}

export type MemoryLayer = 'long-term' | 'daily' | 'archive'

export interface SearchLayerInput {
  source: MemoryLayer
  entries: SearchableEntry[]
}

export interface MemorySearchHit {
  entry: SearchableEntry
  source: MemoryLayer
  score: number
  /** 命中的关键词（供调用方回显「为什么是它」，不给就别编） */
  matched: string[]
}

const KIND_ALIASES: Record<string, string[]> = {
  fact: ['fact', '事实'],
  preference: ['preference', '偏好'],
  decision: ['decision', '决策'],
}

const DAY = 86_400_000

/** 切词：空白分隔 + 去空；单字符词保留（中文检索常单字） */
export function tokenizeQuery(q: string): string[] {
  return String(q || '').split(/\s+/).map((t) => t.trim()).filter(Boolean)
}

export function scoreMemoryEntry(
  e: SearchableEntry,
  tokens: string[],
  now: number,
): { score: number; matched: string[] } | null {
  const content = String(e.content || '')
  if (!content) return null
  let score = 0
  const matched: string[] = []
  for (const t of tokens) {
    const kindHit = KIND_ALIASES[String(e.kind || '')]?.includes(t)
    const contentHit = content.toLowerCase().includes(t.toLowerCase())
    if (!kindHit && !contentHit) continue
    matched.push(t)
    // 内容命中是主信号；kind 命中只当过滤级辅助，不得单独把无关条目顶上去
    score += contentHit ? 1 : 0
    if (kindHit) score += 0.5
  }
  if (!score) return null
  const created = Number(e.created) || 0
  if (created) {
    const age = now - created
    if (age >= 0 && age < 7 * DAY) score += 0.3
    else if (age >= 0 && age < 30 * DAY) score += 0.1
  }
  return { score, matched }
}

export interface SearchMemoryOptions {
  limit?: number
  now?: number
}

/**
 * 三层同扫 → 排序命中。同内容跨层重复时**只留分高的一层**（daily 与 long-term 折滚期间
 * 天然同文并存——都给就是双份噪声）；source 取 score 高者，平手取更近的层序。
 */
export function searchMemoryEntries(layers: SearchLayerInput[], q: string, opts: SearchMemoryOptions = {}): MemorySearchHit[] {
  const tokens = tokenizeQuery(q)
  if (!tokens.length) return []
  const now = opts.now ?? Date.now()
  const layerRank: Record<MemoryLayer, number> = { 'daily': 0, 'long-term': 1, 'archive': 2 }
  const byKey = new Map<string, MemorySearchHit>()
  for (const layer of layers) {
    for (const e of Array.isArray(layer?.entries) ? layer.entries : []) {
      const s = scoreMemoryEntry(e, tokens, now)
      if (!s) continue
      const key = `${String(e.id || '')}|${e.content.trim()}`
      const hit: MemorySearchHit = { entry: e, source: layer.source, score: s.score, matched: s.matched }
      const prev = byKey.get(key)
      if (!prev || hit.score > prev.score || (hit.score === prev.score && layerRank[layer.source] < layerRank[prev.source])) {
        byKey.set(key, hit)
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.score - a.score || (Number(b.entry.created) || 0) - (Number(a.entry.created) || 0))
    .slice(0, Math.max(1, Math.floor(Number(opts.limit) || 10)))
}
