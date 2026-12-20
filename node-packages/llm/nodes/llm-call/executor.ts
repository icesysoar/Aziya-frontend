/**
 * llm-call/executor.ts — 后端冷路径执行器（浏览器侧实现在 call-llm.ts）
 * ============================================================================
 * 不新建第二个 LLM 运行时：sys-server 首次 createLlmRuntime 已把实例登记在
 * node-packages/llm/core/llm-runtime.ts 的模块级引用里，这里取同一个实例的 execLlm。
 * 这样后端节点、/api/agent/llm、深度记忆蒸馏走的是同一份执行语义。
 */
import type { ExecutorCtx, ExecutorNode } from '../../../executor-types.ts'
import { getLastLlmRuntime } from '../../core/llm-runtime.ts'

export const runtime = 'node'
export const requires = ['llm']
export const type = 'LLM调用'

type ExecResult = {
  content?: unknown
  text?: unknown
  tool_calls?: unknown
  usage?: unknown
  reasoning_content?: unknown
  error?: unknown
}

function merged(node: ExecutorNode | undefined, inputs: Record<string, unknown>): Record<string, unknown> {
  const wv = (node?.data?.widgetValues || {}) as Record<string, unknown>
  // 连线值优先：computeInputs 已经把端口值放进 inputs，未连的口才留在 wv。
  return { ...wv, ...inputs }
}

export default async function run(
  node: ExecutorNode,
  inputs: Record<string, unknown>,
  ctx: ExecutorCtx,
): Promise<{ RESPONSE: string; META: Record<string, unknown> }> {
  const v = merged(node, inputs)
  const rt = getLastLlmRuntime() as unknown as { execLlm: (p: Record<string, unknown>) => Promise<unknown> } | null
  if (!rt || typeof rt.execLlm !== 'function') {
    throw new Error('LLM 运行时尚未初始化：后端需先 createLlmRuntime 再登记节点执行器')
  }

  const maxTokens = Number(v.max_tokens ?? 0)
  const payload: Record<string, unknown> = {
    model: String(v.model || ''),
    provider: v.provider || undefined,
    system_prompt: String(v.system_prompt ?? '你是一个有用的助手。'),
    user_prompt: String(v.user_prompt ?? ''),
    temperature: v.temperature ?? 0.7,
    role: String(v.role || 'chat'),
    ...(maxTokens > 0 ? { max_tokens: maxTokens } : {}),
    ...(Array.isArray(v.messages) ? { messages: v.messages } : {}),
  }

  const out = (await rt.execLlm(payload)) as string | ExecResult | null
  if (out && typeof out === 'object' && out.error) throw new Error(String(out.error))
  const content = typeof out === 'string'
    ? out
    : String((out && (out.content ?? out.text)) ?? '')

  ctx?.log?.(`[${type}] 后端 LLM 返回 ${content.length} 字`)
  return {
    RESPONSE: content,
    META: {
      ...(out && typeof out === 'object'
        ? {
            usage: out.usage ?? null,
            tool_calls: out.tool_calls ?? [],
            reasoning_content: out.reasoning_content ?? '',
          }
        : { usage: null, tool_calls: [], reasoning_content: '' }),
      role: String(v.role || 'chat'),
    },
  }
}
