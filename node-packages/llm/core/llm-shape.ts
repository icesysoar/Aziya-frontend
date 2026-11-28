// @ts-nocheck
// platform-07 / platform-08-1 V6: LLM 协议适配层（纯函数，从 mock-server.ts 提取，便于单测）
// 对外一律 OpenAI 形状；openai / ollama-native / anthropic 差异在本层吸收。
// 本模块不依赖 mock-server 的模块级可变状态（providersStore / ollamaModelsCache），
// 调用方（callRealLlm / streamReal* / handle）经 import 引用，单向依赖。

// platform-07: 是否为 demo provider (免密钥演示, 消除 mock 环境无 provider 时的恒定"1 个错误")
function shapeApiIsDemo(providerId, stored) {
  if (providerId === 'demo') return true
  return !!stored && typeof stored.api === 'string' && stored.api === 'demo'
}

// platform-07: demo provider 的 固定演示回复 (仅由 demo 选择/兜底触发, 非真实 provider 伪装成功)
function demoReply(system, user) {
  const input = String(user || '').trim()
  return `这是 Demo 演示模式的回复（未配置真实 LLM provider）。${input ? `你发送了：「${input}」` : '可前往“设置 → 模型服务”配置真实 provider。'}`
}

/**
 * P6h：「这一轮没有可选模型」的那句实话（措辞单点，抄三份迟早漂移）。
 * 触发条件是**三条同时成立**：请求没点名模型，角色表里那一类活也没指定（第十一步起
 * 「设置里的默认模型」这一档整枚撤除，中间那一顺位没了），且本机 Ollama 探测成功但清单为空。
 * 旧写法在这里兜一个 `'llama3'` 去打 Ollama —— 那是替用户假设「你肯定装过它」，
 * 而失败时错误里写的还是`模型「llama3」调用失败`：一句关于没人点过的东西的话（§1.6）。
 * 出路给两条，且都可执行。
 */
function noModelSelectedText() {
  return '没有可用模型：这一轮没有点名模型，角色表里那一类活也没指定，而本机 Ollama 里一个已拉取的模型都没有。'
    + '我不会替你猜一个（以前兜的是 llama3，而清单为空恰恰说明它多半没装）。'
    + '两条出路：先 `ollama pull` 一个模型，或在 设置→模型→本地模型→模型与用途 给那一类活指定一颗'
    + '（日常聊天也可以直接在输入栏那颗模型上选）。'
}

/** 归一 tool_calls：补 id（Ollama 不返回 id）并过滤非法项；空 → undefined（不携带字段） */
function normalizeToolCalls(raw, prefix = 'call') {
  if (!Array.isArray(raw)) return undefined
  const out = []
  let i = 0
  for (const c of raw) {
    const fn = c && (c.function || c.fn)
    const name = fn && fn.name
    if (!name) continue
    out.push({
      id: String((c && c.id) || `${prefix}_${i++}`),
      type: 'function',
      function: { name: String(name), arguments: fn.arguments != null ? fn.arguments : '{}' },
    })
  }
  return out.length ? out : undefined
}

// platform-08-2: 上游非 2xx 的**响应体**必须透传 —— 此前流式分支只回 `上游 HTTP ${status}`，
// 用户/排查者拿不到真实原因（实测踩中：Ollama 500 的原文是
// `Jinja Exception: No user query found in messages.`，不透传就无法定位「messages 被谁丢了」）。
// 读体失败不炸（连接被重置时 body 可能不可读），统一截断 ≤200 字。
async function upstreamErrText(resp) {
  try {
    return String(await resp.text()).slice(0, 200)
  } catch {
    return ''
  }
}

/** platform-08-2: 上游非 2xx 时落终端日志（provider/model/status/body），与前端错误帧同源 */
function logUpstreamFailure(kind, provider, model, resp, body) {
  console.error(`[mock] 上游调用失败 (${kind}) provider=${provider} model=${model} HTTP ${resp.status}${body ? `：${body}` : ''}`)
}

/** OpenAI 工具声明 → Anthropic tools（input_schema 即 parameters） */
function toAnthropicTools(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined
  return tools
    .map((t) => t && t.function)
    .filter((f) => f && f.name)
    .map((f) => ({ name: f.name, description: f.description || '', input_schema: f.parameters || { type: 'object', properties: {} } }))
}

/** data URL → Anthropic image block（非法载荷降级为文本占位，不中断整个请求） */
function imageBlockFromDataUrl(dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || ''))
  if (!m) return { type: 'text', text: '[unsupported image payload omitted]' }
  return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }
}

/** OpenAI content parts → Anthropic content blocks（text / image） */
function partsToAnthropicBlocks(parts) {
  return (parts || []).map((p) => {
    if (p && p.type === 'text') return { type: 'text', text: String(p.text ?? '') }
    if (p && p.type === 'image_url') return imageBlockFromDataUrl(p.image_url && p.image_url.url)
    return { type: 'text', text: '[unknown content part omitted]' }
  })
}

/** OpenAI 形状 messages → Ollama /api/chat messages（content parts → 纯文本 + images 裸 base64） */
function toOllamaMessages(messages) {
  return (messages || []).filter(Boolean).map((m) => {
    if (!Array.isArray(m.content)) return m
    const texts = []
    const images = []
    for (const p of m.content) {
      if (p && p.type === 'text') texts.push(String(p.text ?? ''))
      else if (p && p.type === 'image_url') {
        const mm = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(String((p.image_url && p.image_url.url) || ''))
        if (mm) images.push(mm[1])
      }
    }
    return { ...m, content: texts.join('\n'), ...(images.length ? { images } : {}) }
  })
}

/** OpenAI 形状 messages → Anthropic messages（system 外提；tool 轮折叠为 user.tool_result） */
function toAnthropicMessages(messages) {
  const out = []
  let pendingToolResults = []
  const flushToolResults = () => {
    if (pendingToolResults.length) {
      out.push({ role: 'user', content: pendingToolResults })
      pendingToolResults = []
    }
  }
  for (const m of messages || []) {
    if (!m) continue
    if (m.role === 'system') continue // system 由调用方单独传递
    if (m.role === 'tool') {
      // V8: content 支持多模态 parts（read_image 回灌）→ tool_result.content 用 blocks
      const blocks = Array.isArray(m.content) ? partsToAnthropicBlocks(m.content) : String(m.content ?? '')
      pendingToolResults.push({
        type: 'tool_result',
        tool_use_id: String(m.tool_call_id || ''),
        content: blocks,
      })
      continue
    }
    flushToolResults()
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const blocks = []
      if (m.content) {
        if (Array.isArray(m.content)) blocks.push(...partsToAnthropicBlocks(m.content))
        else blocks.push({ type: 'text', text: String(m.content) })
      }
      for (const c of m.tool_calls) {
        let input = {}
        try { input = typeof c.function?.arguments === 'string' ? JSON.parse(c.function.arguments) : (c.function?.arguments || {}) } catch { input = {} }
        blocks.push({ type: 'tool_use', id: String(c.id || `toolu_${blocks.length}`), name: String(c.function?.name || ''), input })
      }
      out.push({ role: 'assistant', content: blocks })
      continue
    }
    out.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: Array.isArray(m.content) ? partsToAnthropicBlocks(m.content) : String(m.content ?? ''),
    })
  }
  flushToolResults()
  return out
}

export {
  shapeApiIsDemo,
  demoReply,
  noModelSelectedText,
  normalizeToolCalls,
  upstreamErrText,
  logUpstreamFailure,
  toAnthropicTools,
  imageBlockFromDataUrl,
  toOllamaMessages,
  toAnthropicMessages,
}
