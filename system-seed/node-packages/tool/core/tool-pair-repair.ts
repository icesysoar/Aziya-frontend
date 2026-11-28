/**
 * tool-pair-repair.ts — 工具调用配对序修复。
 *
 * 上游（OpenAI 兼容 / Gemini 转 OpenAI 形）要求：每条 `role:'tool'` 回执
 * （function_call_output）必须**紧跟着**它匹配的 assistant 那条 `tool_calls`
 * （function_call），同一次调用里的多条回执按调用顺序紧跟。
 *
 * 运行中 LLM 压缩（compactWithLlm / prepareCompaction）会换顺序、把某些回执折掉，
 * 就可能留下三类畸形，任一都会让上游直接 400
 * (invalid_tool_history: "function_call_output call_id X does not immediately follow its assistant function_call")：
 *   ① 孤儿回执：回执的 call_id 没有对应 assistant 调用（调用被折走了）；
 *   ② 孤儿调用：assistant 带着 tool_call，但其回执被折掉；
 *   ③ 顺序错位/夹了别的消息：回执不在调用右下一格。
 *
 * 本函数一次清平三类：
 *   - 回执按所属 assistant 的 tool_calls **重排到紧接其调用**（处理错位与夹消息）；
 *   - 没有匹配 assistant 的孤儿回执**丢弃**；
 *   - 结果丢失的 tool_call 从 tool_calls 里**抽掉**（不向上游送孤儿调用）。
 *
 * 幂等：对已正确配对的数组输出不变。不改正文 content，只动顺序与结构。
 * 只读入参结构（不原地改），返回新数组。
 */
export interface ToolPairMessage {
  role?: unknown
  content?: unknown
  tool_calls?: unknown[]
  tool_call_id?: unknown
}

function callIdOf(call: { id?: unknown; function?: { id?: unknown } }): string {
  return String(call?.id ?? call?.function?.id ?? '')
}

export function repairToolPairing<T extends ToolPairMessage = ToolPairMessage>(
  messages: T[]
): T[] {
  if (!Array.isArray(messages) || !messages.length) return messages
  const byCallId = new Map<string, T[]>()
  const nonTool: T[] = []
  for (const m of messages) {
    const tid = (m as ToolPairMessage).tool_call_id
    if (m.role === 'tool' && tid != null && String(tid) !== '') {
      const key = String(tid)
      const bucket = byCallId.get(key) ?? []
      bucket.push(m)
      byCallId.set(key, bucket)
    } else {
      nonTool.push(m)
    }
  }
  const out: T[] = []
  for (const m of nonTool) {
    if (m?.role !== 'assistant') {
      out.push(m)
      continue
    }
    const tcs = (m as ToolPairMessage).tool_calls
    if (!Array.isArray(tcs) || !tcs.length) {
      out.push(m)
      continue
    }
    const kept: unknown[] = []
    const resultsToPush: T[] = []
    for (const c of tcs) {
      const cid = callIdOf(c as { id?: unknown; function?: { id?: unknown } })
      if (!cid) continue
      const results = byCallId.get(cid)
      if (results?.length) {
        kept.push(c)
        for (const r of results) resultsToPush.push(r)
        byCallId.set(cid, [])
      }
      // 无回执的 tool_call：从 tool_calls 抽掉，避免向上游送孤儿调用
    }
    if (kept.length !== tcs.length) {
      const clone = { ...(m as ToolPairMessage), tool_calls: kept } as T
      out.push(clone)
      for (const r of resultsToPush) out.push(r)
    } else {
      out.push(m)
      for (const r of resultsToPush) out.push(r)
    }
  }
  return out
}
