/**
 * kb-embedder.ts — kb 语义检索的「真 embedding」供给端（任务账 P0-1/P0-2）
 * ============================================================================
 * embed-core.ts 的注入缝（opts.embed）此前从未被生产接上 —— 语义层一直由本地哈希
 * 向量顶名（2026-10-02 实测：`ts_backfill` 语义模式 top5 全是 0.10~0.25 噪声分，
 * 正确档被压住；跨语言查询同理）。本模块把缝接上，并给「模型不可用」一条诚实退路：
 *   · 方言：OpenAI 兼容 `POST {model, input} → {data:[{embedding}]}` —— Ollama 与
 *     llama.cpp server 的 `/v1` 同一口径（providers.json 里两家 baseUrl 都是 …/v1）；
 *   · 缺省端点 = Ollama `http://127.0.0.1:11434/v1` + `nomic-embed-text`，
 *     环境变量 `AZIYA_EMBED_URL` / `AZIYA_EMBED_MODEL` 可覆盖（本模块只被后端加载，
 *     与 runtime-data.ts 同一 process.env 口径）；
 *   · 不可用（连不上 / 超时 / 非 200 / 形状不对）⇒ 记 cooldown（60s 内不再打，
 *     不把每次检索拖成超时），此后 getKbModelEmbedder 返回 {unavailable} ——
 *     rankWithKbEmbedder 据此跳过语义层并在 DEGRADED 里说明原因，
 *     绝不用哈希向量冒充语义命中；
 *   · 向量按文本缓存（进程级 Map，模型名参与键，上限 4096 条先入先出）。
 * 测试注入：`__setKbEmbedderDeps({fetch, now, timeoutMs})` / `__resetKbEmbedderState()`。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { rankDocs, type RankDoc, type RankOpts, type RankResult } from '../../../src/core-embed-core.ts'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { KB_EMBEDDER_COOLDOWN_FILE } from '../../../src/core-runtime-data.ts'
const EMBED_DEFAULT_URL = 'http://127.0.0.1:11434/v1'
const EMBED_DEFAULT_MODEL = 'nomic-embed-text'
const COOLDOWN_MS = 60_000
const TIMEOUT_MS = 4_000
const CACHE_MAX = 4096

export function embedConfig(): { url: string; model: string } {
  return {
    url: String(process.env.AZIYA_EMBED_URL || EMBED_DEFAULT_URL).replace(/\/+$/, ''),
    model: String(process.env.AZIYA_EMBED_MODEL || EMBED_DEFAULT_MODEL),
  }
}

interface KbEmbedderDeps {
  fetchImpl?: typeof fetch
  now?: () => number
  timeoutMs?: number
}

let deps: KbEmbedderDeps = {}
let downUntil = 0
let downReason = ''
const vecCache = new Map<string, number[]>()

// ⑦：冷却状态跨重启 —— 落 .aziya/memory-state/kb-embedder-cooldown.json。
// 测试 __resetKbEmbedderState 会把 persistEnabled 关掉，绝不读写生产档。
let stateLoaded = false
let persistEnabled = true

function loadPersistedCooldown(): void {
  if (stateLoaded) return
  stateLoaded = true
  if (!persistEnabled) return
  try {
    const raw = JSON.parse(fs.readFileSync(KB_EMBEDDER_COOLDOWN_FILE, 'utf-8'))
    const until = Number(raw?.downUntil)
    if (Number.isFinite(until) && until > 0) {
      downUntil = until
      downReason = String(raw?.downReason || '')
    }
  } catch {
    /* 无文件 / 坏档 → 无冷却（不制造第二个真相源） */
  }
}

function persistCooldown(): void {
  if (!persistEnabled) return
  try {
    if (downUntil <= 0 && !downReason) {
      try { fs.rmSync(KB_EMBEDDER_COOLDOWN_FILE, { force: true }) } catch { /* 无档即无冷却 */ }
      return
    }
    fs.mkdirSync(pathMod.dirname(KB_EMBEDDER_COOLDOWN_FILE), { recursive: true })
    writeAtomic(KB_EMBEDDER_COOLDOWN_FILE, JSON.stringify({ downUntil, downReason, savedAt: Date.now() }, null, 2))
  } catch {
    /* 落盘失败不影响进程内冷却（冷却仍生效，只是跨重启会丢） */
  }
}

/** 测试注入点（与 kb-search 的 __setSearchDeps 同范式）；传 null 恢复生产形态 */
export function __setKbEmbedderDeps(d: Partial<KbEmbedderDeps> | null): void {
  deps = d || {}
}
/** 清冷却与向量缓存（测试隔离用；顺带关掉落盘，绝不碰生产档） */
export function __resetKbEmbedderState(): void {
  downUntil = 0
  downReason = ''
  vecCache.clear()
  stateLoaded = true
  persistEnabled = false
}

export interface KbModelEmbedder {
  embed: (text: string) => Promise<number[]>
  model: string
  url: string
}

export function getKbModelEmbedder(): KbModelEmbedder | { unavailable: string } {
  loadPersistedCooldown()
  const now = deps.now ? deps.now() : Date.now()
  if (now < downUntil) {
    return { unavailable: `${downReason}（冷却中，剩 ${Math.ceil((downUntil - now) / 1000)}s）` }
  }
  const { url, model } = embedConfig()
  return {
    model,
    url,
    embed: async (text: string): Promise<number[]> => {
      const key = `${model}::${text}`
      const hit = vecCache.get(key)
      if (hit) return hit
      try {
        const v = await embedOnce(text)
        if (vecCache.size >= CACHE_MAX) {
          const oldest = vecCache.keys().next().value
          if (oldest !== undefined) vecCache.delete(oldest)
        }
        vecCache.set(key, v)
        return v
      } catch (e) {
        downUntil = (deps.now ? deps.now() : Date.now()) + COOLDOWN_MS
        downReason = e instanceof Error ? e.message : String(e)
        persistCooldown()
        throw e
      }
    },
  }
}

async function embedOnce(text: string): Promise<number[]> {
  const { url, model } = embedConfig()
  const doFetch = deps.fetchImpl || fetch
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS
  const res = await doFetch(`${url}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: text }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}（embedding 端点 ${url}）`)
  const j = (await res.json()) as { data?: Array<{ embedding?: unknown }> }
  const v = j?.data?.[0]?.embedding
  if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new Error('响应缺 data[0].embedding 数字向量')
  }
  return v
}

/**
 * 检索统一入口：有真模型 ⇒ 注入语义层；没有（或冷却中）⇒ 语义层诚实跳过并
 * 把原因写进 DEGRADED —— rankDocs 的 Jaccard/literal 兜底照常工作。
 * routes-knowledge 与 knowledge-runtime 的 semantic 分支共读这一个口（§0 硬规则 2）。
 */
export async function rankWithKbEmbedder(
  docs: RankDoc[],
  q: string,
  opts: RankOpts = {},
): Promise<RankResult> {
  const em = getKbModelEmbedder()
  if (em && 'embed' in em) return rankDocs(docs, q, { ...opts, embed: em.embed })
  const r = await rankDocs(docs, q, opts)
  const why = em && 'unavailable' in em ? `（${em.unavailable}）` : ''
  r.degraded.unshift(`未接真 embedding${why}：哈希向量不冒充语义，语义层跳过`)
  return r
}
