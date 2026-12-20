/**
 * openai-responses.ts — OpenAI Responses 协议（`POST /v1/responses`）纯逻辑层
 * 与 openai-chat 的差别：① 请求用 `input` item 数组 + 扁平 function tools；
 * ② 流式是具名 `response.*` 序列，工具参数靠 delta 攒，**只有 `output_item.done`
 * （或终态 `response.completed`）的 arguments 权威**，半截 JSON 必错，故只攒不发；
 * ③ reasoning 回灌要 item id / encrypted_content，本仓没有该回灌位 ⇒ 显式丢弃并记账。
 * 纯函数/纯状态机：不触网、不读模块级状态，便于单测喂假 SSE。
 */

export interface ResponsesToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ResponsesUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
}

export interface ResponsesStreamSink {
  /** 正文增量 */
  text?: (delta: string) => void
  /** 工具名到位（参数尚未成形，只是让界面早点出「排队中」） */
  toolNamed?: (index: number, id: string, name: string) => void
  /** 工具参数**整段**到位（只在 item done 时发一次，绝不发半截） */
  toolArgs?: (index: number, id: string, args: string) => void
  /** 非致命说明（丢弃 reasoning、incomplete 等），默认 console.warn */
  warn?: (message: string) => void
}

export interface ResponsesStreamOutcome {
  ended: boolean
  toolCalls?: ResponsesToolCall[]
  usage?: ResponsesUsage
  droppedReasoningItems: number
  droppedReasoningChars: number
}

interface ToolSlot {
  index: number
  callId: string
  name: string
  args: string
  done: boolean
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const part of content) {
    const p = part as { type?: string; text?: unknown }
    if (p && (p.type === 'output_text' || p.type === 'text' || p.type === 'input_text' || p.type === 'reasoning_text' || p.type === 'summary_text')) {
      out += String(p.text ?? '')
    }
  }
  return out
}

/** 统一记录 dropped reasoning（数量 + 字符数），调用方可据此落日志 */
export function describeDroppedReasoning(items: number, chars: number): string {
  return `丢弃 reasoning 条目 ${items} 个（${chars} 字）：Responses 协议的 reasoning 需以 item id/encrypted_content 回灌，本仓没有对应回灌位，故不入 assistant 历史`
}

/**
 * 非流式响应 → 本仓 chat 形状。
 * output 里同时可能有 reasoning / message / function_call 三类 item。
 */
export function parseResponsesResult(data: any): {
  content: string
  tool_calls?: ResponsesToolCall[]
  usage?: ResponsesUsage
  droppedReasoningItems: number
  droppedReasoningChars: number
} {
  const output = Array.isArray(data?.output) ? data.output : []
  let content = ''
  const toolCalls: ResponsesToolCall[] = []
  let droppedReasoningItems = 0
  let droppedReasoningChars = 0
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'message') {
      content += textOfContent(item.content)
    } else if (item.type === 'function_call') {
      toolCalls.push({
        id: String(item.call_id || item.id || `fcall_${toolCalls.length}`),
        type: 'function',
        function: { name: String(item.name || ''), arguments: String(item.arguments ?? '{}') },
      })
    } else if (item.type === 'reasoning') {
      droppedReasoningItems += 1
      droppedReasoningChars += textOfContent(item.content).length + textOfContent(item.summary).length
    }
  }
  const u = data?.usage
  return {
    content,
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    ...(u
      ? {
          usage: {
            prompt_tokens: u.input_tokens,
            completion_tokens: u.output_tokens,
            total_tokens: u.total_tokens,
          },
        }
      : {}),
    droppedReasoningItems,
    droppedReasoningChars,
  }
}

/** OpenAI chat 形状的 messages → Responses `input` item 数组（system 外提为 instructions） */
export function toResponsesInput(messages: any[], extraSystem?: string): { instructions: string; input: any[] } {
  const systems: string[] = []
  if (extraSystem) systems.push(String(extraSystem))
  const input: any[] = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue
    const role = String(m.role || '')
    if (role === 'system' || role === 'developer') {
      const t = textOfContent(m.content)
      if (t) systems.push(t)
      continue
    }
    if (role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: String(m.tool_call_id || ''),
        output: typeof m.content === 'string' ? m.content : textOfContent(m.content),
      })
      continue
    }
    if (role === 'assistant') {
      const t = textOfContent(m.content)
      if (t) input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t }] })
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const fn = c && c.function
        if (!fn || !fn.name) continue
        input.push({
          type: 'function_call',
          call_id: String(c.id || ''),
          name: String(fn.name),
          arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
        })
      }
      continue
    }
    // user（含多模态 parts）
    if (Array.isArray(m.content)) {
      const parts: any[] = []
      for (const p of m.content) {
        if (p && p.type === 'text') parts.push({ type: 'input_text', text: String(p.text ?? '') })
        else if (p && p.type === 'image_url') {
          const url = p.image_url && (p.image_url.url || p.image_url)
          if (url) parts.push({ type: 'input_image', image_url: String(url) })
        }
      }
      input.push({ type: 'message', role: 'user', content: parts })
    } else {
      input.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text: String(m.content ?? '') }] })
    }
  }
  return { instructions: systems.filter(Boolean).join('\n\n'), input }
}

/** OpenAI chat 工具的嵌套声明 → Responses 的扁平声明 */
export function toResponsesTools(tools: any[]): any[] | undefined {
  if (!Array.isArray(tools) || !tools.length) return undefined
  const out = tools
    .map((t) => t && t.function)
    .filter((f) => f && f.name)
    .map((f) => ({
      type: 'function',
      name: String(f.name),
      description: f.description || '',
      parameters: f.parameters || { type: 'object', properties: {} },
    }))
  return out.length ? out : undefined
}

/** 构造 `POST /v1/responses` 请求体（stream 由调用方决定） */
export function buildResponsesBody(params: {
  model: string
  messages: any[]
  system?: string
  tools?: any[]
  toolChoice?: any
  temperature?: number
  maxTokens?: number | null
  stream: boolean
}): Record<string, unknown> {
  const { instructions, input } = toResponsesInput(params.messages || [], params.system)
  const tools = toResponsesTools(params.tools || [])
  const body: Record<string, unknown> = { model: params.model, input }
  if (instructions) body.instructions = instructions
  if (tools) {
    body.tools = tools
    if (params.toolChoice) body.tool_choice = params.toolChoice
  }
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) body.temperature = params.temperature
  if (params.maxTokens) body.max_output_tokens = params.maxTokens
  body.stream = !!params.stream
  return body
}

/**
 * Responses 流式事件状态机。
 * 用法：对每条 `data:` 载荷 `mapper.handleEvent(evt)`；读到 EOF 调 `mapper.finish()` 取权威结果。
 * 关键约束：**未收到 `response.output_item.done`（或 `response.completed`）的工具槽永不进入结果**，
 * 因此流被掐断时不会留下半截工具调用。
 */
export function createResponsesStreamMapper(sink: ResponsesStreamSink = {}) {
  const warn = sink.warn || ((m: string) => console.warn(m))
  const slots: ToolSlot[] = []
  const byItemId = new Map<string, ToolSlot>()
  const reasoningItemIds = new Set<string>()
  const reasoningChars = new Map<string, number>()
  const textDeltaItems = new Set<string>()
  let completed = false
  let usage: ResponsesUsage | undefined
  let droppedReasoningItems = 0

  function countReasoningItem(id: string) {
    if (!id || reasoningItemIds.has(id)) return
    reasoningItemIds.add(id)
    droppedReasoningItems += 1
  }

  function addReasoningChars(id: string, delta: string) {
    countReasoningItem(id)
    reasoningChars.set(id, (reasoningChars.get(id) || 0) + String(delta || '').length)
  }

  function finalizeReasoningItem(id: string, item: any) {
    countReasoningItem(id)
    const finalLen = textOfContent(item?.content).length + textOfContent(item?.summary).length
    if (finalLen > (reasoningChars.get(id) || 0)) reasoningChars.set(id, finalLen)
  }

  function ensureSlot(item: any): ToolSlot {
    const itemId = String(item?.id || item?.call_id || `fcall_${slots.length}`)
    const hit = byItemId.get(itemId)
    if (hit) return hit
    const slot: ToolSlot = {
      // 与 chat 侧同口径：0 起连续编号（output_index 会被 reasoning 占位，前端不认这个洞）
      index: slots.length,
      callId: String(item?.call_id || item?.id || itemId),
      name: String(item?.name || ''),
      args: String(item?.arguments ?? ''),
      done: false,
    }
    byItemId.set(itemId, slot)
    slots.push(slot)
    if (slot.name) sink.toolNamed?.(slot.index, slot.callId, slot.name)
    return slot
  }

  function finalizeSlot(slot: ToolSlot, args?: unknown) {
    if (typeof args === 'string') slot.args = args
    if (slot.done) return
    slot.done = true
    // 参数整段一次性交付（不是增量）：半截 JSON 对下游没有意义
    sink.toolArgs?.(slot.index, slot.callId, slot.args || '{}')
  }

  function handleEvent(evt: any): { end?: boolean; error?: string } {
    const type = String(evt?.type || '')
    if (!type) return {}
    if (type === 'error') {
      const msg = evt?.error?.message || evt?.message || (typeof evt?.error === 'string' ? evt.error : '上游错误')
      return { error: `上游错误：${msg}` }
    }
    if (type === 'response.output_item.added') {
      const item = evt?.item
      if (item?.type === 'function_call') ensureSlot(item)
      else if (item?.type === 'reasoning') countReasoningItem(String(item.id || evt?.output_index || ''))
      return {}
    }
    if (type === 'response.output_text.delta') {
      const d = String(evt?.delta ?? '')
      if (d) {
        textDeltaItems.add(String(evt?.item_id || ''))
        sink.text?.(d)
      }
      return {}
    }
    if (type === 'response.reasoning_text.delta' || type === 'response.reasoning_summary_text.delta') {
      // 没有回灌位 ⇒ 只记账，不向上抛（不静默：finish 时统一落一行日志）
      addReasoningChars(String(evt?.item_id || evt?.output_index || ''), String(evt?.delta ?? ''))
      return {}
    }
    if (type === 'response.function_call_arguments.delta') {
      const slot = byItemId.get(String(evt?.item_id || ''))
      if (slot) slot.args += String(evt?.delta ?? '')
      return {}
    }
    if (type === 'response.function_call_arguments.done') {
      const slot = byItemId.get(String(evt?.item_id || ''))
      if (slot && typeof evt?.arguments === 'string') slot.args = evt.arguments
      return {}
    }
    if (type === 'response.output_item.done') {
      const item = evt?.item
      if (item?.type === 'function_call') finalizeSlot(ensureSlot(item), item.arguments)
      else if (item?.type === 'reasoning') finalizeReasoningItem(String(item.id || evt?.output_index || ''), item)
      else if (item?.type === 'message') {
        // 少数实现只在 done 给整段文本；已逐 delta 吐过的不重复
        const id = String(item.id || '')
        if (!textDeltaItems.has(id)) {
          const t = textOfContent(item.content)
          if (t) sink.text?.(t)
        }
      }
      return {}
    }
    if (type === 'response.completed') {
      const r = evt?.response || {}
      const u = r.usage
      if (u) {
        usage = { prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens, total_tokens: u.total_tokens }
      }
      // 兜底：有的实现不发 output_item.done，只在 completed 的 output 里给整段
      for (const item of Array.isArray(r.output) ? r.output : []) {
        if (item?.type === 'function_call') finalizeSlot(ensureSlot(item), item.arguments)
        else if (item?.type === 'reasoning') finalizeReasoningItem(String(item.id || ''), item)
        else if (item?.type === 'message') {
          const id = String(item.id || '')
          if (!textDeltaItems.has(id)) {
            const t = textOfContent(item.content)
            if (t) sink.text?.(t)
          }
        }
      }
      completed = true
      return { end: true }
    }
    if (type === 'response.failed') {
      const msg = evt?.response?.error?.message || '响应失败（response.failed）'
      return { error: `上游错误：${msg}` }
    }
    if (type === 'response.incomplete') {
      // 与 chat 侧 finish_reason=length 同口径：不算错误，如实说一句，已收到的照常交付
      const reason = evt?.response?.incomplete_details?.reason || 'incomplete'
      warn(`[mock][responses] 上游未完成（${reason}），已收到的内容照常交付`)
      completed = true
      return { end: true }
    }
    return {}
  }

  function finish(): ResponsesStreamOutcome {
    let droppedChars = 0
    for (const n of reasoningChars.values()) droppedChars += n
    if (droppedReasoningItems > 0) warn(`[mock][responses] ${describeDroppedReasoning(droppedReasoningItems, droppedChars)}`)
    const doneSlots = slots.filter((s) => s.done)
    return {
      ended: completed,
      ...(doneSlots.length
        ? {
            toolCalls: doneSlots.map((s) => ({
              id: s.callId,
              type: 'function' as const,
              function: { name: s.name, arguments: s.args || '{}' },
            })),
          }
        : {}),
      ...(usage ? { usage } : {}),
      droppedReasoningItems,
      droppedReasoningChars: droppedChars,
    }
  }

  return { handleEvent, finish }
}
