/**
 * context-window.ts — 「这颗模型的上下文窗口是多少」的**唯一裁定口**（2026-11-07 用户裁定）。
 *
 * 为什么要有这一片叶子：此前这条链散在 `resolveContextLimit`（`mock/llm-runtime.ts`）、
 * `settingsContextOf`、`ggufContextLengthOfFile` 三处，取值顺序与兜底各说各话 ——
 * 同一颗模型，面板、裁剪、`/api/llama/serve` 可能拿到三个不同的数。
 * 现在全链只剩一条规则：**引擎/端点自报 > 模型配置/设置那一格 > 0（未知）**。
 * `/api/env/context-limit`、`/api/llama/serve`、界面读数都从这一口取。
 *
 * 对齐 DeepSeek harness（E:\WorkBuddy\Agent\deepseek-harness）的实际来源：
 * - 端点清单：`packages/llm/llm-pi-ai/src/discovery.ts` 只认
 *   `contextWindow | context_window | context_length | max_input_tokens | limit.context`；
 * - 采纳后写进模型配置 `contextWindow`（用户实测 `~/.dsh/profiles/web/cordis.patch.yml`
 *   里 `bonsai2-27b` 就是 262144，来源是 LocalEngine `/v1/models` 的 `context_window`）；
 * - 没有配置也没有端点元数据时，DSH 用 `DEFAULT_CONTEXT_WINDOW = 1_000_000`。
 *
 * ⚠ 最后那条缺省我们**不抄**：用户 2026-11-07 明确「取不到真值时显示未知」，
 * 8192 / 131072 / 1M 这类缺省档都会把猜的数显示得像真数（用户实拍 8.2K 就是 8192 冒充的）。
 * 本文件也**不按 model id / provider id 特判**：谁报了数就用谁的，没有就是没有。
 */
import { DEFAULT_LOCAL_CONTEXT_TOKENS } from '../node-packages/llm/core/llm-provider-models.ts'
export type ContextWindowSource = 'engine' | 'config' | 'unknown'

export interface ContextWindowInputs {
  /**
   * 引擎 / 端点 / 模型文件自报的窗口：
   * `/v1/models` 的 `context_window`、Ollama `/api/show` 的 `*.context_length`、
   * 内置 llama 的 `residents[].ctxSize`、GGUF 头的 `<arch>.context_length`。
   */
  engineCtx?: unknown
  /** 模型配置 / 设置页「上下文窗口」那一格（`providers.json` 的 `context`）。 */
  configuredCtx?: unknown
}

function positiveInt(v: unknown): number {
  const n = Math.trunc(Number(v) || 0)
  return n > 0 ? n : 0
}

/**
 * 唯一裁定口。优先级与 DSH 一致：引擎自报 > 模型配置 > 未知。
 * 返回 `source` 是为了让日志能说清「这个数是哪儿来的」，界面本身只分「有 / 未知」。
 */
export function resolveContextWindow(inputs: ContextWindowInputs): { tokens: number; source: ContextWindowSource } {
  const engine = positiveInt(inputs.engineCtx)
  if (engine > 0) return { tokens: engine, source: 'engine' }
  const configured = positiveInt(inputs.configuredCtx)
  if (configured > 0) return { tokens: configured, source: 'config' }
  return { tokens: 0, source: 'unknown' }
}

/**
 * 内置 llama.cpp 的「留空目标」：用户填了 ⇒ 就填的那个数；留空 ⇒ min(256K 缺省, GGUF 训练窗口)。
 * `serve`、自愈、设置页显示三处共读这一处，不许再各写一个 `Math.min`。
 * 这不是第二套优先级：它只是把「没有引擎自报时该请求多少」这一步收成一行，
 * 真正载入后仍以 `residents[].ctxSize` 回读为准（见 `resolveContextLimit`）。
 */
export function localContextTarget(
  explicitCtx: unknown,
  ggufCtx: unknown,
  defaultTokens: unknown = DEFAULT_LOCAL_CONTEXT_TOKENS,
): number {
  const explicit = positiveInt(explicitCtx)
  if (explicit > 0) return explicit
  const fallback = positiveInt(defaultTokens) || DEFAULT_LOCAL_CONTEXT_TOKENS
  const gguf = positiveInt(ggufCtx)
  return gguf > 0 ? Math.min(fallback, gguf) : fallback
}
