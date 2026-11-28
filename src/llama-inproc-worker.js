/**
 * llama-inproc-worker.js — 内置 llama.cpp 加载器的 worker 进程本体（B 路线，用户 2026-10-26 裁定）。
 * 职责只有执行、不做策略：逐谁/何时载/窗口多大/要不要后备全在后端 llama-inproc.ts（决策）+ llama-inproc-protocol.ts（判据），这里收到的永远是明确指令。
 * 这样 worker 保持为可独立 node 直跑的 .mjs（打包走 voice-local-worker 同款 external 通道，不进 esbuild bundle、不依赖 TS 钩子），策略改动不碰它。
 * 与 ComfyUI 对应：进程内载模型 = nodes.py 的 Llama(**llama_kwargs)；显存共存 = residents 表；装不下驱逐 LRU 由后端决策、这里照单 unload。
 * 崩溃隔离：模型把进程带崩只死 worker，8787 后端毫发无损，管理器自动重拉。依赖 node-llama-cpp；没装不崩 —— 请求收到 ENGINE_UNAVAILABLE，后端透明落回 llama-server.exe 旧路。
 */
import fs from 'node:fs'
/** 空闲几秒自动卸载（把显存还给系统）。后端在 spawn 时用 env 递进来；0 = 一直驻留 */
const IDLE_SECONDS = Number(process.env.LLAMA_INPROC_IDLE_SECONDS || 0)

/** residents 表 = 我们的 current_loaded_models：model → 运行时句柄 + 记账 */
const residents = new Map()

/**
 * 元数据读不出时的保守 KV 系数（字节/token）—— 与 llama-inproc-protocol.ts 的同名常数同值。
 * 真实系数由后端按 GGUF 架构算好随 load 指令递进来（req.kvBytesPerToken）。
 * 2026-11-07 用户裁定：旧值 512 把 KV 低估了一到两个数量级，这里只作兜底，不再当真值。
 */
const DEFAULT_KV_BYTES_PER_TOKEN = 128 * 1024

let engine = null            // getLlama() 的实例（懒建，首次 load 才碰依赖）
let engineTried = false
let seqCounter = 0
const streams = new Map()    // chat 的在途 seq（取消用）
const idleTimers = new Map()
/** 每颗模型「正在生成」的请求数（空闲卸载与装载驱逐都要看它，见 refreshIdleTimer） */
const activeChats = new Map()

function send(frame) { if (process.send) process.send(frame) }
function log(...args) { console.log('[llama-inproc-worker]', ...args) }

async function getEngine() {
  if (engine) return engine
  const mod = await import('node-llama-cpp')
  engine = await mod.getLlama({ gpu: 'auto' })
  engineTried = true
  return engine
}

async function engineVram() {
  try {
    if (engine && typeof engine.getVramState === 'function') {
      const v = engine.getVramState()
      return { used: Number(v.used) || 0, total: Number(v.total) || 0, ok: true }
    }
  } catch { /* 引擎没报读数的口 ⇒ 后端退化成估算尺 */ }
  return { used: 0, total: 0, ok: false }
}

function refreshIdleTimer(model) {
  if (idleTimers.has(model)) { clearTimeout(idleTimers.get(model)); idleTimers.delete(model) }
  if (!(IDLE_SECONDS > 0)) return
  idleTimers.set(model, setTimeout(() => {
    // 2026-10-30 实测的竞态：空闲卸载与**正在生成的那一发**撞上 ⇒ 客户端收到
    // `llama_inproc_failed: Object is disposed`，整张图在第一个 LLM 节点就中止。
    // 有在途聊天就顺延，不卸。
    if ((activeChats.get(model) || 0) > 0) { refreshIdleTimer(model); return }
    if (residents.has(model)) { log('空闲自动卸载：', model); unloadModel(model).catch(() => {}) }
  }, IDLE_SECONDS * 1000))
}

async function unloadModel(model) {
  const r = residents.get(model)
  if (!r) return
  // 有在途生成就不拆：拆了对方会拿到 `Object is disposed`（2026-10-30 实测）
  if ((activeChats.get(model) || 0) > 0) throw new Error(`模型 ${model} 正在生成，暂不能卸载`)
  residents.delete(model)
  if (idleTimers.has(model)) { clearTimeout(idleTimers.get(model)); idleTimers.delete(model) }
  try { await r.context?.dispose?.() } catch { /* 已没了 */ }
  try { await r.model?.dispose?.() } catch { /* 已没了 */ }
}

async function doLoad(id, req) {
  const t0 = Date.now()
  // 先逐（后端算好的单子，照单全卸——策略不在这里）
  for (const name of Array.isArray(req.evictFirst) ? req.evictFirst : []) {
    if (residents.has(name)) { await unloadModel(name); send({ id, type: 'evicted', evicted: [name] }) }
  }
  if (residents.has(req.model)) {
    residents.get(req.model).lastUsedAt = Date.now()
    refreshIdleTimer(req.model)
    return send({ id, type: 'ready', residents: residentsSnapshot() })
  }
  let llama
  try {
    llama = await getEngine()
  } catch (e) {
    return send({ id, type: 'error', code: 'ENGINE_UNAVAILABLE', error:
      'node-llama-cpp 没装好（' + String(e && e.message || e) + '）。装法：npm i node-llama-cpp，再 npx node-llama-cpp download --cuda。装好前聊天自动走 llama-server.exe 旧路，不受影响。' })
  }
  if (!req.modelPath || !fs.existsSync(req.modelPath)) {
    return send({ id, type: 'error', code: 'MODEL_NOT_FOUND', error: `模型文件不在：${req.modelPath}` })
  }
  const model = await llama.loadModel({ modelPath: req.modelPath })
  const context = await model.createContext({
    ...(Number(req.ctxSize) > 0 ? { contextSize: Math.trunc(Number(req.ctxSize)) } : {}),
    ...(req.gpuLayers != null && Number.isFinite(Number(req.gpuLayers)) ? { gpuLayers: Math.trunc(Number(req.gpuLayers)) } : {}),
  })
  const actualCtx = Number(context.getContextSize?.() || req.ctxSize || 0)
  const _tmpl = String(model.fileInfo?.metadata?.tokenizer?.chat_template || '')
  residents.set(req.model, { model, context, ctxSize: actualCtx, fileBytes: req.fileBytes || 0, kvBytesPerToken: Number(req.kvBytesPerToken) > 0 ? Number(req.kvBytesPerToken) : DEFAULT_KV_BYTES_PER_TOKEN, lastUsedAt: Date.now(), chatTemplate: _tmpl })
  refreshIdleTimer(req.model)
  const v = await engineVram()
  log(`已驻留：${req.model}（ctx ${actualCtx}，载入 ${Date.now() - t0}ms，显存账本=${v.ok ? 'engine' : 'estimate'}）`)
  send({ id, type: 'ready', residents: residentsSnapshot(), freeVramBytes: v.ok ? Math.max(0, v.total - v.used) : null, totalVramBytes: v.ok ? v.total : null, accounting: v.ok ? 'engine-vram' : 'estimate' })
}

function residentsSnapshot() {
  // 键才是模型名：驻留表里 `model` 那格放的是 **node-llama-cpp 的 LlamaModel 实例**
  // （卸载时要 `r.model.dispose()`，见 unloadModel）。此前这里写 `model: r.model`
  // 把实例塞进回包 —— process.send 走 JSON 序列化，GgufInsights 的
  // `_configurationResolver ↔ _ggufInsights` 一环自引用，整帧发不出去
  // （2026-10-30 实测：`已驻留` 之后紧跟「载入失败，落回 llama-server 旧路：
  // Converting circular structure to JSON」，于是每一发都白载一遍再退回旧路）。
  return [...residents.entries()].map(([name, r]) => ({
    model: name, ctxSize: r.ctxSize, fileBytes: r.fileBytes || 0,
    kvBytesPerToken: r.kvBytesPerToken || DEFAULT_KV_BYTES_PER_TOKEN,
    estVramBytes: Math.max(0, Math.round((r.fileBytes || 0) + r.ctxSize * (r.kvBytesPerToken || DEFAULT_KV_BYTES_PER_TOKEN))),
    lastUsedAt: r.lastUsedAt,
  }))
}

async function doChat(req) {
  const r = residents.get(req.model)
  if (!r) return send({ id: req.id, type: 'error', code: 'MODEL_NOT_LOADED', error: `模型 ${req.model} 还没驻留——先 load 再 chat（这是协议顺序，不是错误）` })
  r.lastUsedAt = Date.now()
  refreshIdleTimer(req.model)
  activeChats.set(req.model, (activeChats.get(req.model) || 0) + 1)
  const { LlamaChat, JinjaTemplateChatWrapper } = await import('node-llama-cpp')
  const seq = r.context.getSequence()
  // 2026-10-30：这族模型是「思考型」——默认包装器把输出全判成 thought 段、正文恒空
  // （QwenTE 那一步因此报「模型调用失败」）。用 GGUF 自带的 Jinja 模板 + reasoning 开关，
  // 对应 llama-server 的 chat_template_kwargs.enable_thinking。
  let chatWrapper
  const enableThinking = req.enable_thinking === true
  if (r.chatTemplate) {
    try { chatWrapper = new JinjaTemplateChatWrapper({ template: r.chatTemplate, reasoning: enableThinking }) } catch { chatWrapper = undefined }
  }
  const chat = new LlamaChat({ contextSequence: seq, ...(chatWrapper ? { chatWrapper } : {}) })
  // 带 tools 时用 functions 形参：**只给描述、不给 handler** ⇒ 模型生成的调用原样返回
  // （stopReason=functionCalls），进程内绝不替前端执行（2026-10-30 探针实测）。
  const functions = toolsToFunctions(req.tools)
  const sid = `s${++seqCounter}`
  streams.set(req.id, { seq, sid })
  let outTokens = 0
  try {
    const res = await chat.generateResponse(toHistory(req.messages), {
      ...(functions ? { functions } : {}),
      ...(Number(req.maxTokens) > 0 ? { maxTokens: Math.trunc(Number(req.maxTokens)) } : {}),
      ...(Number(req.temperature) > 0 ? { temperature: Number(req.temperature) } : {}),
      onTextChunk: (chunk) => {
        if (!chunk) return
        outTokens++
        send({ id: req.id, type: 'delta', delta: chunk })
      },
    })
    const calls = Array.isArray(res.functionCalls) ? res.functionCalls : []
    if (calls.length) {
      send({
        id: req.id,
        type: 'toolcalls',
        toolCalls: calls.map((c, i) => ({
          id: `call_${req.id}_${i}`,
          type: 'function',
          function: { name: String(c.functionName || ''), arguments: JSON.stringify(c.params ?? {}) },
        })),
      })
    }
    const thoughts = (Array.isArray(res.fullResponse) ? res.fullResponse : [])
      .filter((x) => x && x.type === 'segment' && x.segmentType === 'thought')
      .map((x) => x.text || '').join('')
    send({
      id: req.id,
      type: 'done',
      stopReason: calls.length ? 'tool_calls' : 'stop',
      ...(thoughts ? { reasoning: thoughts } : {}),
      usage: { promptTokens: 0, completionTokens: outTokens },
    })
  } catch (e) {
    send({ id: req.id, type: 'error', code: 'BAD_REQUEST', error: String(e && e.message || e) })
  } finally {
    streams.delete(req.id)
    try { seq.dispose() } catch { /* 已没了 */ }
    activeChats.set(req.model, Math.max(0, (activeChats.get(req.model) || 1) - 1))
    refreshIdleTimer(req.model)
    void sid
  }
}

/** OpenAI tools → node-llama-cpp functions（**不含 handler**：调用只返回、不执行） */
function toolsToFunctions(tools) {
  if (!Array.isArray(tools) || !tools.length) return null
  const out = {}
  for (const t of tools) {
    const f = t && t.function
    const name = f && f.name
    if (!name) continue
    out[String(name)] = {
      description: String(f.description || ''),
      params: f.parameters && typeof f.parameters === 'object'
        ? f.parameters
        : { type: 'object', properties: {} },
    }
  }
  return Object.keys(out).length ? out : null
}

function toHistory(messages) {
  const list = Array.isArray(messages) ? messages : []
  // 工具结果按 tool_call_id 先收齐：node-llama-cpp 的历史里，结果挂在**那条 assistant 的
  // functionCall** 上（`result` 字段），不是单独一条消息。
  const toolResults = new Map()
  for (const m of list) {
    if (m && m.role === 'tool' && m.tool_call_id != null) {
      toolResults.set(String(m.tool_call_id), typeof m.content === 'string' ? m.content : '')
    }
  }
  const out = []
  for (const m of list) {
    const role = String(m?.role || '')
    const text = typeof m?.content === 'string' ? m.content : ''
    if (role === 'system') { if (text) out.push({ type: 'system', text }); continue }
    if (role === 'user') { if (text) out.push({ type: 'user', text }); continue }
    if (role !== 'assistant' && role !== 'model') continue // tool 消息已折叠进 functionCall.result
    const calls = Array.isArray(m?.tool_calls) ? m.tool_calls : []
    // node-llama-cpp 的 model 项 `response` 必须是**数组**（squashChatHistoryItems 会
    // `...item.response` / `.filter`）；这里此前塞字符串，模型一旦「只出正文、不带工具」
    // 下一发就 `item.response.filter is not a function`（2026-11-07 实测第 20 轮崩）。
    if (!calls.length) { if (text) out.push({ type: 'model', response: [text] }); continue }
    const response = []
    if (text) response.push(text)
    calls.forEach((tc, i) => {
      let params = {}
      try { params = JSON.parse(String(tc?.function?.arguments || '{}')) } catch { params = {} }
      const resultText = toolResults.get(String(tc?.id ?? ''))
      let result
      if (resultText !== undefined) {
        try { result = JSON.parse(resultText) } catch { result = resultText }
      }
      response.push({
        type: 'functionCall',
        name: String(tc?.function?.name || ''),
        params,
        ...(i === 0 ? { startsNewChunk: true } : {}),
        ...(resultText !== undefined ? { result } : {}),
      })
    })
    out.push({ type: 'model', response })
  }
  return out
}

function lastUserText(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (m && typeof m.content === 'string' && m.content.trim()) return m.content
  }
  return ''
}

void lastUserText

process.on('message', async (req) => {
  if (!req || typeof req.id !== 'string') return
  try {
    switch (req.op) {
      case 'hello':
        return send({ id: req.id, type: 'ready', residents: residentsSnapshot() })
      case 'status': {
        const v = await engineVram()
        return send({ id: req.id, type: 'status', residents: residentsSnapshot(), freeVramBytes: v.ok ? Math.max(0, v.total - v.used) : null, totalVramBytes: v.ok ? v.total : null, accounting: v.ok ? 'engine-vram' : 'estimate' })
      }
      case 'load':
        return await doLoad(req.id, req)
      case 'unload':
        await unloadModel(req.model)
        return send({ id: req.id, type: 'ready', residents: residentsSnapshot() })
      case 'cancel': {
        const s = streams.get(req.cancelOf)
        if (s) { try { s.seq.dispose() } catch { /* 已没了 */ } }
        return send({ id: req.id, type: 'ready' })
      }
      case 'chat':
        return await doChat(req)
      default:
        return send({ id: req.id, type: 'error', code: 'BAD_REQUEST', error: `不认识的 op：${req.op}` })
    }
  } catch (e) {
    send({ id: req.id, type: 'error', code: 'BAD_REQUEST', error: String(e && e.message || e) })
  }
})

log('worker 起来了（pid ' + process.pid + '，空闲睡眠 ' + (IDLE_SECONDS > 0 ? IDLE_SECONDS + 's' : '关') + '）')
