/**
 * lib/nv-llm.ts — 小说域（nv.*）单轮模型调用口径
 * ============================================================================
 * 五个 nv 包共用的一份「怎么问模型」实现（宪法 §0 硬规则 2：不得五处各写一遍）：
 *   · 走后端 `POST /api/agent/llm`（与 llm-call / kb-compile 同一通道，按 providers.json 路由）；
 *   · 模型优先级 = 节点 widget > 全局选中模型（`openaziya.currentModel`）> 留空（后端按本地可用挑）；
 *   · 失败即抛错并带上后端 `error` 原文 —— 后端已不回退演示回复，本层也绝不拿占位文本伪装成功。
 * `nvExtractJson` 为纯函数（模型常把 JSON 包在 ``` 围栏或前后加话），单测直跑。
 * ============================================================================
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { restFetch } from '../../net/core/net-rest.ts'
const GLOBAL_MODEL_KEY = 'openaziya.currentModel'
/** 后端把这些名字当占位符处理（会改选本地可用模型），故不视作节点显式选择 */
const PLACEHOLDER_MODELS = new Set(['', 'gpt-4o', 'claude'])

export interface NvLlmArgs {
  system: string
  user: string
  /** 节点 widget 值；留空即跟随全局 */
  model?: string | null
  provider?: string | null
  temperature?: number | string
}

export interface NvLlmResult {
  text: string
  /** 后端实际使用的模型（usage.model），回写产物用于溯源 */
  model: string
}

export function nvModelOrDefault(widgetModel?: string | null): string {
  const w = String(widgetModel || '').trim()
  if (w && !PLACEHOLDER_MODELS.has(w)) return w
  if (typeof localStorage !== 'undefined') {
    try {
      const g = String(localStorage.getItem(GLOBAL_MODEL_KEY) || '').trim()
      if (g && !PLACEHOLDER_MODELS.has(g)) return g
    } catch {
      /* 存储不可达 → 交给后端挑本地模型 */
    }
  }
  return ''
}

/** 单轮调用；模型不可用/空回复 → 抛错（调用方把 message 原样填进产物 error 字段） */
export async function nvLlmCall(cfg: ConnectionConfig, args: NvLlmArgs): Promise<NvLlmResult> {
  const res = (await restFetch(cfg, '/api/agent/llm', {
    method: 'POST',
    timeout: 180_000,
    body: {
      model: nvModelOrDefault(args.model),
      provider: args.provider || undefined,
      system_prompt: args.system,
      user_prompt: args.user,
      temperature: args.temperature ?? 0.8,
    },
  })) as Record<string, unknown>
  const text = String(res?.response ?? res?.RESPONSE ?? '')
  if (!text.trim()) {
    const upstream = String(res?.error ?? '').trim()
    throw new Error(upstream ? `模型调用失败：${upstream}` : '模型返回空内容（未取到 response）')
  }
  const usage = (res?.usage || {}) as Record<string, unknown>
  return { text, model: String(usage.model || nvModelOrDefault(args.model) || '(后端默认)') }
}

/** 从模型回复里剥出第一个**配平**的 JSON 载荷（容忍 ``` 围栏与前后寒暄）。
 *  真机实测：qwen 系会在 JSON 后追一段说明或再吐一个对象，
 *  「首括号→末括号」的粗切会把两段拼成一份非法 JSON ⇒ 解析失败并静默降级。 */
export function nvExtractJson<T = Record<string, unknown>>(text: string): T {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = (fenced ? fenced[1] : text).trim()
  const start = (() => {
    const a = body.indexOf('{')
    const b = body.indexOf('[')
    if (a < 0) return b
    if (b < 0) return a
    return Math.min(a, b)
  })()
  if (start < 0) throw new Error(`模型未返回 JSON（前 80 字：${body.slice(0, 80)}）`)
  const open = body[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < body.length; i++) {
    const ch = body[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) {
        const slice = body.slice(start, i + 1)
        try {
          return JSON.parse(slice) as T
        } catch {
          try {
            return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')) as T
          } catch (e) {
            throw new Error(`模型 JSON 解析失败：${e instanceof Error ? e.message : String(e)}`, { cause: e })
          }
        }
      }
    }
  }
  throw new Error(`模型 JSON 不完整（开括号后未配平，前 80 字：${body.slice(0, 80)}）`)
}

/** 要求 JSON 输出的调用；解析失败时把原文前 120 字带进错误，便于 Board 直接展示 */
export async function nvLlmJson<T>(cfg: ConnectionConfig, args: NvLlmArgs & { label?: string }): Promise<{ data: T; model: string }> {
  const { text, model } = await nvLlmCall(cfg, args)
  try {
    return { data: nvExtractJson<T>(text), model }
  } catch (e) {
    const label = args.label ? `${args.label}：` : ''
    throw new Error(`${label}${e instanceof Error ? e.message : String(e)}（模型=${model}）`, { cause: e })
  }
}
