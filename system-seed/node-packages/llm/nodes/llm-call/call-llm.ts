/**
 * llm-call/call-llm.ts — 浏览器侧 LLM 执行语义（节点包内唯一实现）
 * ============================================================================
 * 复用 core-engine-network 的 streamAgentLlm：鉴权、SSE 解析、工具参数攒全、
 * 空闲看门狗与成本熔断都在那里；本文件只做「节点输入 → 请求参数 → 端口值」的形状转换。
 */
import { streamAgentLlm } from '../../../../src/core-engine-network.ts'

export interface CallLlmResult {
  RESPONSE: string
  META: Record<string, unknown>
}

function merged(wv: Record<string, unknown> | undefined, inputs: Record<string, unknown> | undefined): Record<string, unknown> {
  return { ...(wv || {}), ...(inputs || {}) }
}

export async function callLlmPorts(
  inputs: Record<string, unknown>,
  wv: Record<string, unknown>,
  ctx: Record<string, unknown>,
): Promise<CallLlmResult> {
  const v = merged(wv, inputs)
  const system = String(v.system_prompt ?? '你是一个有用的助手。')
  const user = String(v.user_prompt ?? '')
  const messages = Array.isArray(v.messages) && v.messages.length
    ? v.messages
    : [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]
  const maxTokens = Number(v.max_tokens ?? 0)

  const res = await streamAgentLlm(
    {
      model: String(v.model || ''),
      provider: v.provider || undefined,
      temperature: v.temperature ?? 0.7,
      messages,
      ...(maxTokens > 0 ? { maxTokens } : {}),
    },
    {
      onDelta: (delta: string) => {
        const fn = ctx?.onDelta
        if (typeof fn === 'function') fn(delta)
      },
      signal: (ctx?.signal as AbortSignal | undefined) || undefined,
    },
  )

  const content = String(res?.content ?? '')
  return {
    RESPONSE: content,
    META: {
      usage: (res as { usage?: unknown })?.usage ?? null,
      tool_calls: (res as { tool_calls?: unknown })?.tool_calls ?? [],
      role: String(v.role || 'chat'),
    },
  }
}
