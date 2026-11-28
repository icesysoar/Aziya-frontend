// @ts-nocheck
// @ts-nocheck
/**
 * embed-core.ts — 语义检索底座纯逻辑（MS-10 nodes-72 卡③ A3）：embedding+cosine / Jaccard / literal 三层降级的单源算法。
 * ① embedding+cosine 只在调用方注入真 embed 时跑；未注入诚实跳过记 DEGRADED（哈希向量对跨语言只有 0.10~0.25 噪声，高于旧 floor
 * 会永不降级）；② Jaccard 词袋 = max(元数据袋, 正文袋)，两袋分开算取强者；③ literal 子串兜底。
 * 词面口径与 kb-compile 一致：拉丁词 + CJK 二元组。server 与前端节点共用本实现，防双源漂移。
 */

export interface RankDoc {
  filename?: string
  name?: string
  title?: string
  body?: string
  tags?: string[]
  aliases?: string[]
  domain?: string
  score?: number
  [k: string]: unknown
}

export interface RankHit {
  filename: string
  title: string
  domain?: string
  score: number
  method: 'semantic' | 'jaccard' | 'literal'
  snippet: string
}

export interface RankResult {
  results: RankHit[]
  method_used: 'semantic' | 'jaccard' | 'literal' | 'none'
  degraded: string[]
}

const f = (n: number) => Number(n.toFixed(4))

/** 拉丁词 + CJK 字符列表（bigram 组合在调用侧；单字段落补单字防零集） */
export function kbTokens(s: string): Set<string> {
  const out = new Set<string>()
  const lower = String(s || '').toLowerCase()
  for (const w of lower.match(/[a-z0-9_]+/g) || []) out.add(w)
  const cjk = lower.match(/[一-龥]/g) || []
  if (cjk.length === 1) out.add(cjk[0])
  for (let i = 0; i + 1 < cjk.length; i++) out.add(cjk[i] + cjk[i + 1])
  return out
}

function fnv32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/** 本地哈希 embedding：token → 带符号桶（同 token 同号 → 交集即相似度），L2 归一 */
export function hashVector(s: string, dim = 256): number[] {
  const v = new Array(dim).fill(0)
  for (const t of kbTokens(s)) {
    const h = fnv32(t)
    const sign = (h >>> 7) & 1 ? 1 : -1
    v[h % dim] += sign
  }
  let norm = 0
  for (const x of v) norm += x * x
  norm = Math.sqrt(norm)
  return norm ? v.map((x) => x / norm) : v
}

export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a?.length || 0, b?.length || 0)
  let s = 0
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

const bagOf = (d: RankDoc) => `${d.title || ''} ${(d.aliases || []).join(' ')} ${(d.tags || []).join(' ')}`
const fullOf = (d: RankDoc) => `${bagOf(d)} ${String(d.body || '')}`
const fnameOf = (d: RankDoc) => String(d.filename || d.name || '')

export interface RankOpts {
  /** embedding 注入缝（默认本地哈希向量；抛错 → 降级 Jaccard 并记 degraded） */
  embed?: (text: string) => Promise<number[]>
  topK?: number
  /** 语义/词袋层的最小有效分（低于视为未命中，落入下一层） */
  floor?: number
}

/**
 * 三层降级检索：docs 全内存小库（mock 规模），逐层尝试、单层出结果即止。
 * 语义层只在注入 embed 时跑（未注入 = 诚实跳过，哈希向量不冒充语义）；
 * Jaccard 层取 max(元数据袋, 正文袋)；literal 层子串命中（标题命中给 1，正文命中给 0.5）。
 */
export async function rankDocs(docs: RankDoc[], query: string, opts: RankOpts = {}): Promise<RankResult> {
  const list = Array.isArray(docs) ? docs.filter(Boolean) : []
  const term = String(query || '').trim().toLowerCase()
  const topK = opts.topK && opts.topK > 0 ? opts.topK : 8
  const floor = typeof opts.floor === 'number' ? opts.floor : 0.05
  const degraded: string[] = []
  const shape = (d: RankDoc, score: number, method: RankHit['method']): RankHit => ({
    filename: fnameOf(d),
    title: String(d.title || fnameOf(d)),
    domain: d.domain,
    score: f(score),
    method,
    snippet: String(d.body || '').slice(0, 80),
  })

  if (!term) {
    // 空查询词 = 列举语义（与旧路由 `!term` 行为兼容），如实标 literal
    return { results: list.slice(0, topK).map((d) => shape(d, 0.5, 'literal')), method_used: 'literal', degraded }
  }

  // ⓪ 精确标识符短路：查询里任一词元**恰好等于**某档的主键（文件名主干 / 别名 / 标签）⇒ 该档置顶。
  // 为什么必须有：本地哈希向量对「8 位随机 ID」这类无语义主键没有判别力。实测导入 51 篇
  // 同族真机回测档后，查 `vRrp2oVw` 语义层给出 0.1875 / 0.1864 / 0.1857 三档（正确那档排第 3），
  // 且因为"有分"就不再降级 —— 而 Jaccard 层其实唯一命中了正确档案。
  // 精确主键命中被伪语义分压住 = 把对的答案挤掉，这比没有语义层更糟。
  const qTok = new Set(kbTokens(term))
  const exact: Array<{ d: RankDoc; hits: number }> = []
  for (const d of list) {
    const keys = new Set<string>([fnameOf(d).replace(/\.md$/i, '').toLowerCase().trim()])
    for (const a of d.aliases || []) keys.add(String(a).toLowerCase().trim())
    for (const t of d.tags || []) keys.add(String(t).toLowerCase().trim())
    let hits = 0
    for (const k of keys) if (k && qTok.has(k)) hits++
    if (hits > 0) exact.push({ d, hits })
  }
  if (exact.length) {
    exact.sort((a, b) => b.hits - a.hits)
    return { results: exact.slice(0, topK).map(({ d }) => shape(d, 1, 'literal')), method_used: 'literal', degraded }
  }

  // ① embedding + cosine —— 只在调用方注入真 embed 时才跑；未注入 = 语义层诚实跳过。
  if (opts.embed) {
    try {
      const embed = opts.embed
      const qv = await embed(term)
      const scored: Array<{ d: RankDoc; s: number }> = []
      for (const d of list) {
        const dv = await embed(fullOf(d))
        const s = cosine(qv, dv)
        if (s >= floor) scored.push({ d, s })
      }
      if (scored.length) {
        scored.sort((a, b) => b.s - a.s)
        return { results: scored.slice(0, topK).map(({ d, s }) => shape(d, s, 'semantic')), method_used: 'semantic', degraded }
      }
      degraded.push('embedding 全零分（无语义命中）→ 落入 Jaccard 层')
    } catch (e) {
      degraded.push(`embedding 不可用（${e instanceof Error ? e.message : String(e)}）→ 落入 Jaccard 层`)
    }
  } else {
    degraded.push('未注入真 embedding：跳过语义层（哈希向量不冒充语义）→ 落入 Jaccard 层')
  }

  // ② Jaccard 词袋：元数据袋（标题+别名+标签）与正文袋分开算再取 max ——
  // 元数据匹配保持原有的高分辨率，正文匹配补上「词只在正文里」的召回（如算子名）。
  const qt = kbTokens(term)
  const jScored: Array<{ d: RankDoc; s: number }> = []
  for (const d of list) {
    const meta = jaccard(qt, kbTokens(bagOf(d)))
    const bodyS = jaccard(qt, kbTokens(String(d.body || '')))
    const s = Math.max(meta, bodyS)
    if (s > 0) jScored.push({ d, s })
  }
  if (jScored.length) {
    jScored.sort((a, b) => b.s - a.s)
    return { results: jScored.slice(0, topK).map(({ d, s }) => shape(d, s, 'jaccard')), method_used: 'jaccard', degraded }
  }
  degraded.push('Jaccard 无重叠 → 落入 literal 层')

  // ③ literal 子串
  const lHits = list
    .map((d) => {
      const inTitle = String(d.title || '').toLowerCase().includes(term)
      const inBody = String(d.body || '').toLowerCase().includes(term)
      return { d, s: inTitle ? 1 : inBody ? 0.5 : 0 }
    })
    .filter((x) => x.s > 0)
  if (!lHits.length) return { results: [], method_used: 'none', degraded }
  lHits.sort((a, b) => b.s - a.s)
  return { results: lHits.slice(0, topK).map(({ d, s }) => shape(d, s, 'literal')), method_used: 'literal', degraded }
}
