/**
 * deep-memory.ts — 深度记忆「快照 diff + 沉淀账」判据（吸收 IcesyAgent 结构语义，2026-10-24）。
 * 确定性骨架：快照 diff → .aziya/agents/<id>/memory/deep.jsonl（append-only，路径由 memoryPathOf 派生）；
 * LLM 拆元事实不在本文件（生成域，接既有 llm-call 链）。账目语义：added 记一行、present 只推 lastSeen、
 * gone 不删行只落 goneAt（退场也是事实）。零 I/O、时钟可注入。
 * 第二步：快照 diff 记账，语义提炼执行由调用方注入（setDeepDistillExecutor → execLlm）；账面添 facts(≤5)/
 * tags(≤8)/distilledAt（幂等水位线，已有蒸馏时刻的行不再进下一批）。
 */

export interface DeepRecord {
  id: string
  kind?: string
  content: string
  /** 首次进账（epoch ms） */
  firstSeen: number
  /** 最近一次仍在场（epoch ms） */
  lastSeen: number
  /** 进账来源：滚动折进 / 直接写入 */
  from: 'daily-roll' | 'direct-write'
  /** 退场时刻（仍在场 = 缺省；只增不删，退场也留痕） */
  goneAt?: number
  /** LLM 拆出的元事实（≤5 条，蒸馏时刻起算有效） */
  facts?: string[]
  /** LLM 拆出的标签（≤8 枚） */
  tags?: string[]
  /** 蒸馏水位线（epoch ms）：有此格的行不再进下一批（幂等，重复点按钮零成本） */
  distilledAt?: number
}

export interface DeepEntryLike {
  id?: string
  kind?: string
  content: string
}

export interface DeepDiffResult {
  records: DeepRecord[]
  added: number
  gone: number
}

/** 归一一行账：缺 id/空内容的行如实拒收（调用方不补空行） */
export function normalizeDeepRecord(raw: unknown): DeepRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const id = String(v.id || '').trim()
  const content = String(v.content || '').trim()
  if (!id || !content) return null
  const rec: DeepRecord = {
    id,
    kind: typeof v.kind === 'string' ? v.kind : undefined,
    content,
    firstSeen: Number(v.firstSeen) || 0,
    lastSeen: Number(v.lastSeen) || 0,
    from: v.from === 'daily-roll' ? 'daily-roll' : 'direct-write',
  }
  const gone = Number(v.goneAt)
  if (Number.isFinite(gone) && gone > 0) rec.goneAt = gone
  // 蒸馏三格（2026-10-24）：字符串数组归一（trim / 去空 / 去重 / 封顶），与解析端同一把尺
  const facts = normalizeStringList(v.facts, DISTILL_FACTS_MAX, DISTILL_FACT_LEN_MAX)
  const tags = normalizeStringList(v.tags, DISTILL_TAGS_MAX, DISTILL_TAG_LEN_MAX)
  if (facts.length) rec.facts = facts
  if (tags.length) rec.tags = tags
  const distilled = Number(v.distilledAt)
  if (Number.isFinite(distilled) && distilled > 0) rec.distilledAt = distilled
  return rec
}

/**
 * 与上次账本合并出**整份**新账（不就地改写入参）。
 * `from` 只在首记时定：滚动折进的记 daily-roll，其余记 direct-write ——
 * 同一条后来直接写入不改口（来源是首次进账的事实，不是当前状态）。
 */
export function mergeDeepRecords(
  prevRecords: DeepRecord[],
  current: DeepEntryLike[],
  now: number,
  sourceOf: (id: string) => 'daily-roll' | 'direct-write' = () => 'direct-write',
): DeepDiffResult {
  const prevById = new Map(prevRecords.map((r) => [r.id, { ...r }]))
  let added = 0
  let gone = 0
  const seen = new Set<string>()
  for (const e of current) {
    const id = String(e?.id || '').trim()
    const content = String(e?.content || '').trim()
    if (!id || !content) continue
    seen.add(id)
    const hit = prevById.get(id)
    if (hit) {
      hit.lastSeen = now
      if (hit.goneAt) delete hit.goneAt // 复活也是事实（ttl 过期后重写同 id 的条目）
    } else {
      prevById.set(id, {
        id,
        kind: typeof e.kind === 'string' ? e.kind : undefined,
        content,
        firstSeen: now,
        lastSeen: now,
        from: sourceOf(id),
      })
      added++
    }
  }
  for (const r of prevById.values()) {
    if (!seen.has(r.id) && !r.goneAt) {
      r.goneAt = now
      gone++
    }
  }
  const records = [...prevById.values()].sort((a, b) => a.firstSeen - b.firstSeen || a.id.localeCompare(b.id))
  return { records, added, gone }
}

/** 一行 JSONL（与归档同形：一行一条、追加式） */
export function deepRecordLine(r: DeepRecord): string {
  return JSON.stringify(r)
}

// ── LLM 拆元事实（蒸馏）判据 ────────────────────────────────────────────────
// 尺子先立（§0）：条数/长度封顶在这里定死，prompt、解析、并账三处同读，不各抄一份。

export const DISTILL_FACTS_MAX = 5
export const DISTILL_FACT_LEN_MAX = 120
export const DISTILL_TAGS_MAX = 8
const DISTILL_TAG_LEN_MAX = 24
/** 单批蒸馏条目上限 —— 一批太大提示词会超窗，超出的留给下一批（remaining 回报） */
export const DISTILL_BATCH_MAX = 40

/** 字符串数组归一（normalizeDeepRecord 与 parseDistillResponse 同一把尺）：trim/去空/去重/封顶 */
function normalizeStringList(raw: unknown, countMax: number, lenMax: number): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    const s = String(item ?? '').trim()
    if (!s || s.length > lenMax || out.includes(s)) continue
    out.push(s)
    if (out.length >= countMax) break
  }
  return out
}

export interface DistillPromptInput {
  id: string
  kind?: string
  content: string
}

/** 组装蒸馏提示词（system 定职责与输出形状；user 是带 id 的条目清单——回包按 id 对账） */
export function buildDistillPrompt(entries: DistillPromptInput[]): { system: string; user: string } {
  const system = [
    '你是记忆蒸馏器。输入是助手长期记忆里的若干条原始记忆（带 id）。',
    '对每一条：① 拆出至多 ' + DISTILL_FACTS_MAX + ' 条「元事实」——独立成立、脱离原文也看得懂的一句话（每条≤' + DISTILL_FACT_LEN_MAX + ' 字）；',
    '② 给至多 ' + DISTILL_TAGS_MAX + ' 个「标签」——短词（每个≤' + DISTILL_TAG_LEN_MAX + ' 字），不造原文里没有的新概念。',
    '只输出 JSON 数组，不要解释、不要代码围栏，形状：',
    '[{"id":"原样带回","facts":["…"],"tags":["…"]}]',
    '某条拆不出就给空数组；不许虚构 id，也不许输出清单之外的条目。',
  ].join('\n')
  const user = entries
    .map((e) => JSON.stringify({ id: e.id, kind: e.kind || '', content: e.content }))
    .join('\n')
  return { system, user }
}

export interface DistillParseResult {
  /** id → 该条的蒸馏结果（只收 id 在 validIds 里的、形状合法的条目） */
  byId: Map<string, { facts: string[]; tags: string[] }>
  /** 解析出来且收下的条目数 */
  accepted: number
  /** 形状不合法 / id 对不上被拒的条目数（如实计数，不静默吞） */
  rejected: number
}

/**
 * 容错解析 LLM 回包：剥代码围栏 → JSON.parse → 数组逐条验收。
 * 模型常见的毛病（围栏包裹、前后废话、id 编错）都在这里兜——解析端认得的形态多一点，
 * 执行端就少一次「其实答对了却当失败」的假红。完全不是 JSON 时如实报错（不猜）。
 */
export function parseDistillResponse(raw: string, validIds: ReadonlySet<string>): DistillParseResult {
  const byId = new Map<string, { facts: string[]; tags: string[] }>()
  let text = String(raw || '').trim()
  // 剥 ``` 围栏（带不带语言标注都认）
  const fence = /^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/.exec(text)
  if (fence) text = fence[1].trim()
  // 前后有废话时截取第一个 [ 到最后一个 ]（截不出 = 不是 JSON，如实报错）
  const l = text.indexOf('[')
  const r = text.lastIndexOf(']')
  if (l < 0 || r <= l) throw new Error('蒸馏回包不含 JSON 数组')
  let arr: unknown
  try { arr = JSON.parse(text.slice(l, r + 1)) } catch (e) { throw new Error(`蒸馏回包不是合法 JSON：${e instanceof Error ? e.message : String(e)}`) }
  if (!Array.isArray(arr)) throw new Error('蒸馏回包不是数组')
  let accepted = 0
  let rejected = 0
  for (const item of arr) {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    const id = o ? String(o.id || '').trim() : ''
    if (!o || !id || !validIds.has(id)) { rejected++; continue }
    const facts = normalizeStringList(o.facts, DISTILL_FACTS_MAX, DISTILL_FACT_LEN_MAX)
    const tags = normalizeStringList(o.tags, DISTILL_TAGS_MAX, DISTILL_TAG_LEN_MAX)
    if (!facts.length && !tags.length) { rejected++; continue } // 全空的条目对账面没贡献，如实计拒
    byId.set(id, { facts, tags })
    accepted++
  }
  return { byId, accepted, rejected }
}

/** 蒸馏结果并账：只改命中的行（facts/tags 整格替换——蒸馏按轮幂等，不是追加），打水位线；不就地改入参 */
export function mergeDistillIntoRecords(
  records: DeepRecord[],
  byId: ReadonlyMap<string, { facts: string[]; tags: string[] }>,
  now: number,
): { records: DeepRecord[]; distilled: number } {
  if (!byId.size) return { records, distilled: 0 }
  let distilled = 0
  const next = records.map((r) => {
    const hit = byId.get(r.id)
    if (!hit) return r
    distilled++
    const row: DeepRecord = { ...r }
    if (hit.facts.length) row.facts = hit.facts
    if (hit.tags.length) row.tags = hit.tags
    row.distilledAt = now
    return row
  })
  return { records: next, distilled }
}
