// @ts-nocheck
/**
 * engine-network.ts — 执行引擎的出站网络与流式 LLM 通道
 * ============================================================================
 * 从 execution-engine.ts 拆出（超行数文件治理，纯代码搬移不改行为）:
 *   - engineAuthHeaders: Node 宿主 (mock 后端) 自带鉴权头
 *   - fetchWithTimeout: 超时/用户中止语义分离的 fetch
 *   - abortOnError: 执行错误汇总中断
 *   - streamLlm / streamAgentLlm: 后端 /api/agent/llm/stream SSE 消费
 * ============================================================================
 */

import { getHttpBase, authHeaders } from './core-connection-config.ts';
// P3：读循环的空闲上限与后端共读**同一处实现**（判据在 stream-liveness-policy）。
// 这里取 FRONTEND_TURN_IDLE_MS 而不是后端那个值，是为了让后端先说话 —— 它知道是哪个
// 上游、卡在哪一步；前端抢在前头只能报一句没信息的「流断了」。
import { readWithIdle, FRONTEND_TURN_IDLE_MS } from './core-stream-liveness-policy.ts';
// A2：错误帧还原成 Error 时把 kind/code/outcome 一起带上 —— 旧写法 `new Error(String(obj.error))`
// 把结构在这一行丢掉，于是上层永远分不出「后端不可达」与「模型配置坏了」（它俩的下一步动作相反）。
import { frameError } from '../node-packages/llm/core/llm-error-data.ts';
// 第4件：成本熔断。这一处是**唯一漏斗** —— 聊天主循环、收尾轮、子代理、群聊成员生成、
// 无头定时/心跳档全从 streamAgentLlm 出站，所以闸装在这里，一处就够（装在各派发口会写出五份）。
import { deniedText, guardDispatch, observeFailure, observeSuccess } from './core-cost-breaker.ts';
import { logger } from './core-logger.ts';

// ─── 网络与错误工具（D2：超时 / 中断 / 注入） ─────────────────────────────

/**
 * -10 (S10)：Node 宿主鉴权自给 —— 浏览器端 mock token 由 main.ts 的
 * window.fetch 补丁统一注入，但 Node 进程（mock 后端复用本引擎跑群聊成员应答图）
 * 没有该补丁 → LLM 出站 fetch 必须自带 Authorization（否则 platform-22 鉴权门必 401）。
 * 浏览器端幂等共存：补丁只在请求头缺失时注入。
 */
export function engineAuthHeaders(): Record<string, string> {
  return authHeaders()
}

/**
 * 带超时的 fetch：用 AbortController 在 timeoutMs 后中断请求。
 *
 * platform-08-2（用户实测「Agent 不调工具、只输出文本」的根因之一）：
 * **超时 ≠ 用户中止**。原实现两者都抛 `AbortError`，而 `agent-loop` 把 `AbortError`
 * 一律判成「用户主动中止」→ 工具循环以 `turns:0, stopped:'aborted'` 收场 → 用户只看到
 * 占位「[工具循环 0 轮完成：模型未给出正文]」，**真实原因（超时）被完全抹平**。
 * 现在：本函数自己的计时器触发 → 抛 `Error(name='TimeoutError')`（消息含 URL 与秒数）；
 * 外部 signal 中止 → 原样抛 `AbortError`（「停止生成」语义不变）。
 *
 * @param {string} url
 * @param {Object} [options] fetch 选项（不可含 signal，本函数内部接管）
 * @param {number} [timeoutMs=8000] 超时毫秒；超时抛 `TimeoutError`
 * @param {AbortSignal} [externalSignal] 外部中断信号 (如用户停止生成)，触发时一并 abort
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000, externalSignal) {
  const controller = new AbortController();
  // 计时器是否已触发 = 本次失败是不是「超时」；外部中止另算（见下方 externalAborted）
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  let onExternalAbort;
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else onExternalAbort = () => controller.abort();
    externalSignal.addEventListener('abort', onExternalAbort);
  }
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e) {
    // 只有「自身超时」且「外部未中止」才算 TimeoutError —— 用户点停止时不能让文案变成超时
    if (timedOut && !(externalSignal && externalSignal.aborted)) {
      const err = new Error(`请求超时（${Math.round(timeoutMs / 1000)}s 内未收到响应）：${url}`);
      err.name = 'TimeoutError';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
    if (onExternalAbort) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * 错误中断：当 throwOnError 为真且 errors 非空时抛出汇总错误，
 * 否则静默返回（默认不阻断流水线）。
 * @param {Array<{nodeId:string,nodeType?:string,error:string}>} errors
 * @param {boolean} [throwOnError=false]
 */
export function abortOnError(errors, throwOnError = false) {
  if (throwOnError && errors && errors.length > 0) {
    const summary = errors
      .map((e) => `${e.nodeId || '?'}: ${e.error}`)
      .join('; ');
    throw new Error(`工作流执行失败 (${errors.length} 个节点): ${summary}`);
  }
}


// ─── 流式 LLM 调用 (SSE) ──────────────────────────────────────────────────

/**
 * 向后端 /api/agent/llm/stream 发起 POST, 通过 SSE 逐 chunk 接收 AI 回复.
 * 后端: 有 API key 时透传上游 OpenAI 兼容 SSE; 无 key 时模拟逐字输出.
 *
 * @param {Object} params { model, system_prompt, user_prompt, temperature }
 * @param {Object} hooks  { onDelta: (delta:string) => void, onDone: () => void, onError: (err:Error) => void }
 * @param {string} [backendUrl] 默认 getHttpBase()（见 src/config.ts 单一真相源）
 * @returns {Promise<string>} 完整回复文本
 */
export async function streamLlm(params, hooks = {}, backendUrl = getHttpBase()) {
  // ui-47 V4: 空/无效 model 兜底 —— 解构默认值只对 undefined 生效, 显式传 ''/null 会带空 model
  // 发请求 (后端无法解析供应商 → 长挂)。绝不静默带空 model 发请求。
  const model = String(params?.model || '').trim() || 'gpt-4o';
  const { system_prompt = '', user_prompt = '', temperature = '0.7', provider } = params || {};
  const { onDelta, onDone, onError, onThinking, onUsage, signal } = hooks;
  let full = '';
  let thinking = '';
  try {
    // V2 对齐: 前端流式超时 8s → 180s —— 本地大模型冷加载(35B 量化)可达 20~40s,
    // 原 8s 会在首 token 到达前误杀请求, 表现为"转圈后报失败"。
    const resp = await fetchWithTimeout(backendUrl + '/api/agent/llm/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, system_prompt, user_prompt, temperature, provider: provider || undefined }),
    }, 180000, signal);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    if (!resp.body || typeof resp.body.getReader !== 'function') {
      // 不支持流式 — 降级为普通 JSON
      const data = await resp.json().catch(() => ({}));
      const txt = (data && (data.response || data.RESPONSE)) || '';
      if (txt) { onDelta?.(txt); full = txt; }
      onDone?.();
      return full;
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await readWithIdle(reader, FRONTEND_TURN_IDLE_MS, '前端流');
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload) continue;
        try {
          const obj = JSON.parse(payload);
          // AA3.2: deepseek-r1 等推理模型在 OpenAI 兼容 SSE 里经 delta.reasoning_content 输出思考
          const rc = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.reasoning_content;
          if (typeof rc === 'string' && rc) { thinking += rc; onThinking?.(rc); }
          if (obj.delta) { full += obj.delta; onDelta?.(obj.delta); }
          // ui-42: 计量透传 —— OpenAI 兼容流末尾 chunk 携带 usage (prompt/completion/cached tokens)
          if (obj.usage) { onUsage?.(obj.usage); }
          if (obj.done) { /* stream end */ }
          if (obj.error) { onError?.(frameError(obj)); }
        } catch (err) { logger.warn('ExecutionEngine', '跳过格式错误的 SSE chunk:', err); }
      }
    }
    onDone?.();
    return full;
  } catch (e) {
    // Z5.1: 用户主动停止 (AbortError) — 不报错误, 已输出的部分即为最终内容
    if (e && e.name === 'AbortError') {
      onDone?.();
      return full;
    }
    // platform-08-2: 超时 (TimeoutError) 既不等于用户中止、也不是「后端不可达」——
    // 不再静默把半截内容当结果返回，也不做直连 Ollama 降级（同一目标再等一轮只会白等一倍），
    // 直接把「超时 + 目标 URL」报给上层，用户才知道该等模型加载还是改配置。
    if (e && e.name === 'TimeoutError') {
      const te = e instanceof Error ? e : new Error(String(e));
      onError?.(te);
      onDone?.();
      throw te;
    }
    // platform-08-3（用户拍板「只用设置→模型服务的调用方式，不要直连本机」）:
    // 删除「网络错误 → 前端直连本机 Ollama」的旧回落（directOllamaStream）。
    // 后端不可达/网络错误 = 诚实失败：onError 上抛错误卡（V4），不再有任何本地直连。
    const msg = `模型 ${model} 流式调用失败: 后端不可达或上游异常 (${e instanceof Error ? e.message : String(e)})`;
    onError?.(new Error(msg));
    onDone?.();
    throw e instanceof Error ? e : new Error(msg);
  }
}

// ─── 流式「工具循环」LLM 调用（platform-08-1 V7，对齐 dsh 增量契约）─────────────

/**
 * 带 tools + 完整 messages 的流式 LLM 调用。
 * 与 `streamLlm` 的差别：吃 OpenAI 风格 messages + tools；正文逐 delta 经
 * `onDelta` 上抛；流末一次性返回 tool_calls / usage / reasoning_content。
 *
 * 工具参数**不做 partial 解析**（与 dsh 一致）：模型边生成边吐的是原始 JSON 字符串，
 * 半截 JSON 解析出来必然是错的 —— 执行等整个 tool_calls 收齐后由 agent-loop 消费。
 *
 * @param params { model, provider?, messages, tools?, tool_choice?, temperature? }
 * @param hooks  { onDelta?, onReasoningDelta?, onToolCallName?, onToolCallArgs?, signal? }
 * @returns { content, reasoning_content?, tool_calls?, usage? }
 */
export async function streamAgentLlm(params, hooks = {}, backendUrl = getHttpBase()) {
  const { onDelta, onReasoningDelta, onToolCallName, onToolCallArgs, signal } = hooks;
  let full = '';
  let reasoning = '';
  let toolCalls;
  let usage;
  let context;
  // 熔断中就不出站了 —— 请求本身是花钱的那一步，报错文案要点名是哪一档、什么时候可以再试
  const verdict = guardDispatch({ provider: params.provider, model: params.model });
  if (!verdict.allowed) throw new Error(deniedText(verdict));
  const resp = await fetchWithTimeout(backendUrl + '/api/agent/llm/stream', {
    method: 'POST',
    // -16: 与单轮分支同款自带鉴权头 —— 浏览器宿主靠 main.ts 的 window.fetch 补丁注入
    // Bearer，而 **Node 宿主（mock 后端里的群聊 ticker）没有该补丁** → 缺此头即 HTTP 401，
    // 群聊成员回复的工具循环第一轮就被打回「未配置模型服务或生成失败」。
    headers: { 'Content-Type': 'application/json', ...engineAuthHeaders() },
    body: JSON.stringify({
      model: params.model,
      provider: params.provider || undefined,
      temperature: params.temperature ?? '0.7',
      // 单轮产出预算（第4件）：只在调用方给了数时才带 —— 不给 = 各支既有行为不变
      ...(Number.isFinite(Number(params.maxTokens)) && Number(params.maxTokens) > 0 ? { max_tokens: Number(params.maxTokens) } : {}),
      messages: params.messages,
      // 记忆装配（A+B 记忆治理）：服务端从 payload.agentId 决定，这里原样透传
      agentId: params.agentId || undefined,
      memoryQuery: params.memoryQuery || undefined,
      ...(Array.isArray(params.tools) && params.tools.length
        ? { tools: params.tools, tool_choice: params.tool_choice || 'auto' }
        : {}),
    }),
  }, 180000, signal);
  if (!resp.ok) {
    // 非 2xx 也要把正文读干净并带进错误里：只说「HTTP 402」是把「没钱了」和「路径写错」
    // 说成同一句话，而它俩的下一步动作相反。正文同时喂给熔断登记（402 类当场停派）。
    const body = await (resp.text ? resp.text().catch(() => '') : Promise.resolve(''));
    observeFailure({ provider: params.provider, model: params.model, status: Number(resp.status), text: String(body || '') });
    throw new Error(`后端 /api/agent/llm/stream 返回 HTTP ${resp.status}${body ? `：${String(body).slice(0, 160)}` : ''}`);
  }
  // 上游接了这单 = 这一档还能干活，把旧账（含限流计数）清零
  observeSuccess({ provider: params.provider, model: params.model });
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    // 宿主不支持流式 → 降级读整段 JSON（诚实降级，不伪装逐字）
    const data = await resp.json().catch(() => ({}));
    const txt = String((data && (data.response || data.RESPONSE)) || '');
    if (txt) { full = txt; onDelta?.(txt); }
    return { content: full };
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await readWithIdle(reader, FRONTEND_TURN_IDLE_MS, '工具流');
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (!payload) continue;
      let obj;
      try { obj = JSON.parse(payload); } catch { /* ignore malformed */ continue; }
      if (obj.error) {
        // 后端把上游失败包成 200 + error 帧（它自己吞掉了状态码），所以这里既读正文也读 errorCode
        observeFailure({
          provider: params.provider,
          model: params.model,
          status: Number(obj.errorCode) || undefined,
          text: String(obj.error || ''),
        });
        throw frameError(obj);
      }
      if (obj.delta) { full += obj.delta; onDelta?.(obj.delta); }
      if (obj.reasoning_delta) { reasoning += obj.reasoning_delta; onReasoningDelta?.(obj.reasoning_delta); }
      // 点名帧：模型刚吐到这个工具名就到这里（参数还没收齐，也**不该**在这里收）。
      // 界面据此把这一行提前画成「排队中」，而不是等整段流跑完才第一次出现。
      if (obj.tool_call_named) onToolCallName?.(obj.tool_call_named);
      if (obj.tool_call_args) onToolCallArgs?.(obj.tool_call_args);
      if (obj.usage) usage = obj.usage;
      if (obj.context) context = obj.context;
      if (Array.isArray(obj.tool_calls)) toolCalls = obj.tool_calls;
    }
  }
  return {
    content: full,
    ...(reasoning ? { reasoning_content: reasoning } : {}),
    ...(toolCalls && toolCalls.length ? { tool_calls: toolCalls } : {}),
    ...(usage || context ? { usage: { ...(usage || {}), ...(context ? { context } : {}) } } : {}),
  };
}
