/**
 * src/lib/llm-model-choices.ts — 「主模型 / 视觉投影mmproj」两格的下拉来源（浏览器侧，零目录枚举）
 * ============================================================================
 * 为什么住在 lib 而不是某个节点包里：认这个清单的口子有**三处** —— 画布那颗
 * （`workflow-engine/node-widget-renderers.ts`）、蓝图壳详情面板（`capabilities/CapabilityPanel.vue`）、
 * 使用态那块板（`krea2-replica/Board.vue`）。写进任何一个包里，另外两个就得跨包反向 import 它，
 * 于是「一个能力两份描述」换个形式回来。记的就是这类重复的代价。
 *
 * 两份清单各是什么：
 *   · `main` —— 本机 `models/LLM` 里**不是投影件**的那些 .gguf，并上 providers 里真在 serve 的模型名。
 *     两种来源都合法：前者由我们自己拉起并持有的运行时载（`mock/llama-runtime.ts`，端口 8190），
 *     后者走已有的 HTTP 模型服务。句柄里记下来源，推理那一手才知道该打哪一扇。
 *   · `mmproj` —— 投影件档，前面永远挂一个「无」（= 纯文本模型，与原版那颗的缺省一致）。
 *
 * 「哪枚算投影件」不在这里判：那是文件清单的属性，判据在后端 `mock/comfy-models.ts` 的
 * `splitLlmFiles` 一处，本模块只读它算好的两份（前端再写一遍正则 = 下一颗「图片档拿不到视觉塔」）。
 */
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
export interface LlmModelChoices { main: string[]; mmproj: string[] }

const EMPTY: LlmModelChoices = { main: [], mmproj: [] }

async function getJson(base: string, path: string, token: string): Promise<Record<string, unknown> | null> {
  try {
    const qs = token ? `?token=${encodeURIComponent(token)}` : ''
    const res = await fetch(`${base}${path}${qs}`)
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch {
    return null
  }
}

/** 一次会话内缓存（同 comfy-models-client 的失效口径：失败不缓存，装了新模型刷新页面就能选到） */
let cache: LlmModelChoices | null = null
let inflight: Promise<LlmModelChoices> | null = null

export async function fetchLlmModelChoices(): Promise<LlmModelChoices> {
  if (cache) return cache
  if (inflight) return inflight
  inflight = (async () => {
    const cfg = buildConnectionConfig()
    const base = String(cfg.httpBase || '').replace(/\/+$/, '')
    if (!base) return EMPTY
    const token = String(cfg.token || '')
    const [split, summary] = await Promise.all([
      getJson(base, '/api/comfy/models/split-llm', token),
      getJson(base, '/api/providers/summary', token),
    ])
    const local = Array.isArray(split?.main) ? (split!.main as unknown[]).map(String) : []
    const mm = Array.isArray(split?.mmproj) ? (split!.mmproj as unknown[]).map(String) : ['无']
    const providers = (summary?.providers || {}) as Record<string, { models?: Array<{ id?: unknown } | unknown>; enabled?: boolean }>
    const served: string[] = []
    for (const p of Object.values(providers)) {
      if (!p || p.enabled === false) continue
      for (const m of p.models || []) {
        const id = typeof m === 'string' ? m : String((m as { id?: unknown })?.id || '')
        if (id) served.push(id)
      }
    }
    return { main: [...new Set([...local, ...served])].sort(), mmproj: mm }
  })()
  try {
    const r = await inflight
    // 只缓存真读到东西的那一次 —— 后端没起时缓存一份空表，就变成「刷新也选不到模型」
    if (r.main.length || r.mmproj.length) cache = r
    return r
  } finally {
    inflight = null
  }
}

/** 测试与「我刚往 models/LLM 丢了新模型」的手动刷新用 */
