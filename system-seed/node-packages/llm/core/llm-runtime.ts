// @ts-nocheck
// LLM 调用层（Y1/AB.1.1/ui-50/系列）——自 server.ts 纯搬运拆出，行为零改动。
// 外部态仅 providersStore / providerPresets（const 对象、原地变更、从不重绑定），经 createLlmRuntime 注入闭包；
// ollamaModelsCache 等 let 态随块迁入闭包，单例调用点唯一（server.ts 模块级一次构造）。
// 上游失败原因已改随调用传递（见 callRealLlm 的 opts.upstream），不再是模块级 let。
import { pickLlmCallShape } from './llm-protocols.ts'
// P6h：「这一轮没有可选模型」那句实话的措辞单点（本文件三个入口与 routes-llm 共读）
import { noModelSelectedText } from './llm-shape.ts'
import { providerModelsOf, providerModelRowOf, normalizeProviderBaseUrl, parseTokenField, explicitContextOf } from './llm-provider-models.ts'
import { resolveContextWindow, localContextTarget } from '../../../src/core-context-window.ts'
// P3：空闲看门狗与阈值是**一处实现**（与前端 App.vue 的回合判活共读同一片叶子）——
// 每条流各写一份超时，迟早一边拿总闸掐死合法长流、另一边根本没弦可上（本卡修的就是这一对）。
import { readWithIdle, UPSTREAM_IDLE_MS } from '../../../src/core-stream-liveness-policy.ts'
import { estimateTokens } from '../../../src/core-token-estimate.ts'
import { splitContextBreakdown } from '../../llm/core/core-context-breakdown.ts'
import { watchPrefixReuse } from '../../../src/core-prefix-reuse-watch.ts'
import { describeLlmFailure } from './llm-error-data.ts'
// P4：上游请求的有限重试只包住「拿响应头」那一段（首字节之后绝不重发）。
// 判据与退避住 llm-upstream-retry.ts 一处，本文件只负责在各自的 fetch 口用它。
import { fetchUpstreamWithRetry } from './llm-upstream-retry.ts'
import { shapeApiIsDemo, demoReply, normalizeToolCalls, upstreamErrText, logUpstreamFailure, toAnthropicTools, toOllamaMessages, toAnthropicMessages } from './llm-shape.ts'
// openai-responses：请求 body/事件状态机住独立纯逻辑层（可单测，不触网）
import { buildResponsesBody, createResponsesStreamMapper, parseResponsesResult, describeDroppedReasoning } from './llm-openai-responses.ts'
// 2026-10-31：占位名谓词**本体**搬到 lib/model-roles.ts（知识库节点用同一把尺判「人到底点没点名模型」）。
// 本文件只留这个名字的本地别名（调用点那行文本 `isPlaceholderName(inputs.model) && inputs.role` 有锁钉着），
// 别名之外不再有第二份判定 —— 抄一份迟早漂移（多认一个名字，角色表就再也查不到了）。
import { isPlaceholderModelName } from './llm-model-roles.ts'
// M3 模型分档路由（吸收 EvoX）：纯判定 + 配置存取 + 接线；默认惰性（未配置时字节级不覆写）
import { applyRouterModel } from '../../routes/core/routes-router-apply.ts'
import { isPlanModeActive } from '../../task/core/task-plan-store.ts'
/**
 * 单轮产出预算（第4件「限制单轮产出」，2026-10-23）。
 * 调用方可带 `max_tokens`；**不带 = null = 各 provider 的既有行为一字不变**。
 * 带了的夹在 64..8192：下限防"1 token 的假回复"，上限沿用原来 Anthropic 那三处硬编码的值。
 * 判据只住这一处 —— 以前 8192 散在三处、而 OpenAI/Ollama 两支根本没有上限。
 * ⚠ 必须住在**顶层**：本文件其余函数都在 createLlmRuntime 工厂里，工厂内不能写 export。
 */
export function resolveMaxTokens(raw: unknown): number | null {
  if (raw == null || raw === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.max(64, Math.min(8192, Math.round(n)))
}

// 2026-10-01 提示词增强（prompt-enhancer 包）：后端执行器与 /api/agent/llm 共用**同一运行时
// 实例**（§1.6「执行语义只此一份」）—— execLlm 是本工厂闭包内的函数，工厂产物经此模块级
// 引用外露：server.ts 首次 createLlmRuntime 即登记，包执行器在冷路径 import 取同一实例。
let lastLlmRuntime: Record<string, unknown> | null = null
export function getLastLlmRuntime(): Record<string, unknown> | null {
  return lastLlmRuntime
}

/**
 * 粗估 token 数。尺子本体在 `src/lib/token-estimate.ts`（2026-10-23 从前端的压缩门那边
 * 收拢过来的一把，中文 1.5 字/token、其余 4 字/token，数值是按引擎亲口报的
 * `prompt_tokens` 量的）。这里只留名字：全仓有十几处按 `estTokens` 用它，且它同时喂
 * 「超窗裁剪」和界面上那份用量明细 —— 换尺子只能换那一处，不许在这里再写第二份。
 */
export function estTokens(v: unknown): number {
  return estimateTokens(v)
}

/**
 * 超窗就裁最老的历史。
 * 为什么是裁、不是把窗口调大：agent 会话只会一直长，调大只是把报错往后推一条消息；
 * 而窗口每大一档，KV 缓存就多吃的显存会把层挤回 CPU —— 从「报错」变成「慢到不能用」，更难查。
 * 三条边界：
 *  ① system 钉在头上不动（那是身份，裁了模型就不认识自己了）；
 *  ② 最后一条（这一发正要问的）永远留 —— 它自己就超窗的话，裁谁都没用，让上游去说「这一条太大」；
 *  ③ 带 tool_calls 的 assistant 与它后面那串 tool 回复**成对走**，只留一条孤儿 tool 消息上游会 400。
 * `limit<=0` 一律不裁：0 在这里的意思是「不知道窗口多大」，拿一个猜的数去删别人的历史比报错更糟。
 */
export function trimToWindow(messages: unknown[], limit: number, reserve = 1024): { messages: unknown[]; dropped: number } {
  const list = Array.isArray(messages) ? messages.slice() : []
  const of = (ms: unknown[]) => ms.reduce((n, m) => {
    const x = m as { content?: unknown, tool_calls?: unknown, reasoning_content?: unknown }
    return n + estTokens(x?.content) + estTokens(x?.tool_calls || '') + estTokens(x?.reasoning_content || '')
  }, 0)
  if (!limit || limit <= 0) return { messages: list, dropped: 0 }
  const budget = Math.max(256, limit - reserve)
  let dropped = 0
  while (list.length > 1 && of(list) > budget) {
    const at = list.findIndex((m) => (m as { role?: string })?.role !== 'system')
    if (at < 0 || at === list.length - 1) break
    let take = 1
    const head = list[at] as { role?: string, tool_calls?: unknown }
    if (head?.role === 'assistant' && Array.isArray(head.tool_calls) && head.tool_calls.length) {
      while (at + take < list.length && (list[at + take] as { role?: string })?.role === 'tool') take++
    }
    list.splice(at, take)
    dropped += take
  }
  return { messages: list, dropped }
}

// 窗口读数的探测缓存。**放在模块级**：设置一保存（routes-desk 的 PUT /api/config）就要整份作废，
// 而那个保存口拿不到某一个 runtime 实例的闭包 —— 放在工厂里就永远清不掉（2026-10-23 实测就是这么卡的）。
const _ctxLimitCache = new Map<string, number>()
// 2026-11-07：设置窗口与实际载入不一致时**只报一次日志**（每个 model+两个数一组），
// 不弹横幅 —— 用户裁定"设置是请求参数，回读实际值；不一致时明说设置 X、实际 Y"。
const _ctxMismatchWarned = new Set<string>()
function warnCtxMismatch(providerId: string, model: string, want: number, actual: number): void {
  const key = `${providerId}::${model}::${want}::${actual}`
  if (_ctxMismatchWarned.has(key)) return
  _ctxMismatchWarned.add(key)
  console.warn(`[mock] 窗口：设置 ${want} tok，实际载入 ${actual} tok。显示/裁剪按**实际生效值** ${actual}；要么调小设置，要么给引擎腾出显存`)
}

export function createLlmRuntime(deps: any) {
  // `discoveredIdsOf`（可选）：某一位提供方**此刻由实时发现拿到的**模型 id（读缓存，不发请求）。
  // 为什么运行时要它：`providersStore` 里那份 `models` 是「用户保存过的那一份」，而 summary 给下拉的是
  // 「存着的 ∪ 实时发现的」。llama.cpp 单模型这种形状 —— 服务起来后目录看得见、pill 里选得到，
  // 盘上那份却是空的 ⇒ 名字进 `modelToProvider` 就落进下面的 Ollama 兜底，
  // 用户看到的是「我选了它但它说 Ollama 没这个模型」。注入而不是自建第二份缓存（§0 硬规则 2）。
  const { providersStore, providerPresets, discoveredIdsOf, llamaOwnsModel, llamaCtxOf, roleModelOf } = deps

  /**
   * 本地这一档超窗时裁最老的历史。
   * 只有「窗口拿得到真读数」的那几位才裁：我们自己那台 llama.cpp（`llamaCtxOf` = 这一槽实际载了
   * 多大），以及跑在回环上、会自己在 /models 里报 max_model_len 的引擎（LocalEngine 这一类）。
   * 别家（在线、Ollama 报不出）拿不到就**不裁** —— 拿一个猜的数去删人的对话历史，比让上游报错更糟。
   */
  async function trimForLocalLlama(model: string, providerId: string | undefined, msgs: unknown[]): Promise<{ messages: unknown[]; dropped: number; limit: number }> {
    const stored = providersStore?.[providerId || ''] || providerPresets?.[providerId || '']
    if (!isLoopbackBaseUrl(String(stored?.base_url || ''))) return { messages: msgs, dropped: 0, limit: 0 }
    const limit = await resolveContextLimit(model, providerId || '')
    // 读数为 0 就意味着「裁历史」整条形同没写（槽没载上、注入没接上、端口对不上），
    // 而界面上只会表现为「还是那个 400」—— 这种静默失灵必须自己出声。
    if (!limit) console.warn(`[mock] 本地窗口读数拿不到（provider=${providerId} model=${model}）⇒ 这一发不会被裁，超窗会被上游弹回`)
    const r = trimToWindow(msgs, limit)
    if (r.dropped) console.log(`[mock] 本地窗口 ${limit} 装不下这一发，裁掉最老的 ${r.dropped} 条历史（system 与这一问不动）`)
    return { ...r, limit }
  }

  /**
   * 单轮产出预算。顺序：调用方带的 `max_tokens` > 设置里那位提供方这一行的「最大输出 token 数」> null。
   * 为什么要读那一格：它此前和「上下文窗口」一样是**假开关**（全仓没有读者），于是不带预算的
   * 一发就吃引擎自己的默认上限 —— 三值 27B 在思考模式下一句「说三个字」吐了 3,725 tokens，
   * 145 tok/s 下用户看到的是 25 秒，而引擎明明是快的。
   * 人不填就一律不变（null = 各 provider 既有行为一字不动），填了也只兜"调用方没指定"的那些发。
   */
  function outputBudget(raw: unknown, providerId: string | undefined, model: string): number | null {
    const direct = resolveMaxTokens(raw)
    if (direct) return direct
    const stored = providersStore?.[providerId || ''] || providerPresets?.[providerId || '']
    return resolveMaxTokens(providerModelRowOf(stored, String(model || ''))?.maxOutput)
  }

// ---------- 工作流执行器（对话工作流端到端跑通）----------
// 拓扑执行「对话」页工作流：用户输入 → LLM调用 → 聊天输出
function modelToProvider(model) {
  if (!model) return 'openai'
  // ：第一个问题应该是「有没有哪一位提供方（没被禁用的）清单里真写着这个名字」——
  // 那是配置给的事实，比按名字前缀猜、也比"本机 Ollama 活着就归它"都更该先赢。
  // Ollama 的本地模型本来就在它自己的清单里，所以本地体验一字不变；
  // 变的是在线/自建那几位的模型：以前只要 11434 有响应，`deepseek-chat`、`sensenova-*`
  // 这类名字就会被判给 Ollama（再叠加 pickDefaultModel 的换名，就是"接上了但never 用它跑"）。
  for (const [pid, p] of Object.entries(providersStore)) {
    if (!p || p.enabled === false) continue
    if (providerModelsOf(p).some((m) => m.id === model)) return pid
    // ：存着的那份没这个名字时，再问一次「它的实时目录里有没有」—— 这一步缺了，
    // 只靠实时发现的本地服务（llama.cpp 单模型）就会被下面的 Ollama 兜底整段抢走。
    if (typeof discoveredIdsOf === 'function' && discoveredIdsOf(pid).some((mid) => mid === model)) return pid
  }
  // 盘上真有这么一颗 .gguf ⇒ 它是**我们自己那台本地 llama.cpp** 的，必须在这里就认下：
  // 名册现在列的是盘上真文件名（`qwen3.5-uncensored-4b.gguf` 这种），那些名字不在任何提供方
  // 存着的清单里，也不在实时发现缓存里（那一扇还没起来），掉到下面就是被「前缀猜」判给 qwen、
  // 或被「11434 配了就归 Ollama」抢走 —— 又是「我选了它，它去问别人要」那一族。
  if (typeof llamaOwnsModel === 'function' && llamaOwnsModel(model)) {
    for (const [pid, p] of Object.entries(providersStore)) {
      if (p && p.enabled !== false && String(p.base_url || '').includes('/api/llama/p/')) return pid
    }
  }
  if (/^gpt|^o1|^o3/i.test(model)) return 'openai'
  if (/^claude/i.test(model)) return 'anthropic'
  // 本地优先 (Y1): Ollama 已发现模型(或 11434 已配置)时, 非 gpt/claude 一律走本地 Ollama。
  // 这样 llama3 / qwen / deepseek-r1:8b / gemma 等本地模型名都能正确路由到 11434,
  // 而非被 deepseek/qwen 前缀误判为在线供应商。显式供应商选择留待 Y3 模型选择器。
  if (ollamaModelsCache && ollamaModelsCache.length) return 'ollama'
  if (providersStore.ollama && /11434/.test(providersStore.ollama.base_url || '')) return 'ollama'
  if (/^deepseek/i.test(model)) return 'deepseek'
  if (/^qwen/i.test(model)) return 'qwen'
  if (/^euler|^ollama/i.test(model)) return 'ollama'
  return 'openai'
}

// ---------- 本地模型（Ollama）发现与默认模型选择 (Y1: 让 Agent 直接跑本地大模型) ----------
// 对齐: 缓存模型**对象**（含 Ollama /api/tags 的 capabilities —— completion/tools/thinking/vision/embedding），
// 前端据此把「纯嵌入模型」（如 nomic-embed-text）从对话模型下拉里排除，避免"选了不能用"。
let ollamaModelsCache = null
let ollamaDiscovering = null
async function discoverOllamaModels() {
  // Z8.3 修复(测试员四轮复测实测触发): 空数组 [] 为 truthy, 原判 `if (ollamaModelsCache)`
  // 会把"某次探测失败"永久缓存为空列表, 即使 Ollama 已恢复也不再重试。
  // 同理 ollamaDiscovering 这个已 resolved 的 promise 也会把空结果永久固化 → 用 finally 复位。
  if (ollamaModelsCache && ollamaModelsCache.length) return ollamaModelsCache
  if (ollamaDiscovering) return ollamaDiscovering
  ollamaDiscovering = (async () => {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 1500)
      const r = await fetch('http://localhost:11434/api/tags', { signal: ctrl.signal })
      clearTimeout(t)
      if (!r.ok) return []
      const j = await r.json()
      const models = (j.models || [])
        .map((m) => ({
          id: m.name,
          name: m.name,
          // capabilities 缺失时给空数组（老版本 Ollama 不返回该字段）
          capabilities: Array.isArray(m.capabilities) ? m.capabilities : [],
        }))
        .filter((m) => m.id)
      if (models.length) ollamaModelsCache = models
      return models
    } catch {
      return []
    } finally {
      ollamaDiscovering = null
    }
  })()
  return ollamaDiscovering
}

// 选默认模型: 明确指定的非默认模型原样透传; 否则本地 Ollama 优先, 没有则回退常见默认名
// 二轮修复(问题1): 思考型模型(qwen3.5-uncensored 等)在 OpenAI 兼容层下会把
// token 全花在推理段导致正文为空(实测"无输出"降级)——回退选型时跳过已知问题模式,
// 优先常规 instruct 模型; 全部命中则退回首个(不静默变好, 只是提高可用概率)。
const SWARM_MODEL_BLACKLIST = [/uncensored/i, /-thinking\b/i, /think\b/i]
function isProblematicOllamaModel(id) {
  return SWARM_MODEL_BLACKLIST.some((re) => re.test(id))
}

/**
 * P6a：本地模型的两个字段以前**一个字都没发过**，于是「本地模型基本跑不动」有两笔实账：
 *
 * ① `num_ctx` —— Ollama 用它自己的缺省窗口（2048 是历史缺省），而 agent 对话**第一轮就要 9–10k**
 *    （31 件工具契约 ≈6.0k + 人格/记忆/基因/胶囊段 ≈2.8k，任务账 的诊断段有实测数）。
 *    系统提示与工具契约被静默截断，模型于是"看起来不会调工具"。
 *    窗口值不猜：**取 `/api/show` 的 `*.context_length`**（`resolveContextLimit` 早就在读了，
 *    这是唯一真相源），取不到就**不发这一格**（发一个编造的窗口比不发更坏：Ollama 会照它分配
 *    KV 缓存，直接决定这台机器会不会被 OOM 打死）。
 * ② `keep_alive` —— 没发过 ⇒ 模型可能在两次调用之间被卸载，下一次重新加载要几十秒，
 *    而这笔时间是从回合预算里扣的（本地比在线更容易「中断」就是这个原因）。
 *    `15m` 是**策略**而不是观测值（一句话：一轮对话里两次调用最多隔多久），
 *    因此可以整族改这一处；它不是「我量到 Ollama 需要 15 分钟」。
 *
 * 2026-11-07 修订（用户口径：「不要由程序替他定上限」）：代码不再内置 12288 的天花板。
 * 发了多少窗口，Ollama 就按多少分配 KV —— 27B / 128K 会真按 128K 分配，装不下就 OOM，
 * 这是用户的显存账，程序不替他决定。仍保留**显式**环境变量 `AZIYA_OLLAMA_NUM_CTX` 作为
 * 用户自选的夹值（设了才夹，没设就按真窗口发），不再是隐式默认。
 */
const OLLAMA_KEEP_ALIVE = '15m'
function numCtxCeiling(): number {
  const v = Number(process.env.AZIYA_OLLAMA_NUM_CTX)
  return Number.isFinite(v) && v > 0 ? v : 0
}

/** 是不是本机 Ollama 那一路（`resolveContextLimit` 与请求体合并共读这一条判据，两处各写一份迟早不一样） */
function isOllamaEndpoint(stored: any): boolean {
  const baseUrl = String((stored && stored.base_url) || '')
  const api = String((stored && stored.api) || '')
  return /ollama/i.test(api) || /11434/.test(baseUrl)
}

/**
 * 这一位该给 Ollama 附带的两个字段。`options` 只在**真取到窗口**时长出来 ——
 * 取不到就是 `{keep_alive}`，绝不塞一个 2048/32768 进去冒充读到的值。
 *
 * `over`（）：调用方显式点名时覆盖 —— 节点上「上下文长度」→ num_ctx、
 * 「生成后自动卸载模型」→ keep_alive:'0'。只在**传了**的时候覆盖，没传的一切照旧
 * （运行时自己 resolveContextLimit 那一份仍是默认真相，不因为多了节点口子就把默认行为改了）。
 */
async function ollamaRequestExtras(
  model: string,
  providerId: string,
  over?: { num_ctx?: unknown; keep_alive?: unknown },
): Promise<{ keep_alive: string; options?: { num_ctx: number } }> {
  const extras: { keep_alive: string; options?: { num_ctx: number } } = { keep_alive: OLLAMA_KEEP_ALIVE }
  const window = await resolveContextLimit(model, providerId)
  if (window > 0) {
    const ceil = numCtxCeiling()
    // ceil=0 = 用户没设夹值 ⇒ 按真窗口发（程序不替他定上限）
    extras.options = { num_ctx: ceil > 0 ? Math.min(window, ceil) : window }
  }
  const ctx = Number(over?.num_ctx)
  if (Number.isFinite(ctx) && ctx > 0) extras.options = { ...(extras.options || {}), num_ctx: Math.trunc(ctx) }
  if (over?.keep_alive != null && String(over.keep_alive).trim() !== '') extras.keep_alive = String(over.keep_alive).trim()
  return extras
}

/**
 * 把 extras 并进请求体。**兼容口（/v1）带一次性降级**：
 * 这两个字段是 Ollama 的扩展而不是 OpenAI 的标准字段，自建的兼容端点可能把它们当非法字段判 4xx。
 * 那种情况下宁可退回原形状再问一次（照本文件 `think` 参数那一处既有的降级手法），
 * 而不是让本地链路因为「我们多发了一格」直接失败 —— 退回来路要在日志里说清，不静默。
 */
/** 把 extras 并进请求体：`keep_alive` 直挂顶层，`num_ctx` 进 `options`（原有的 options 一字不丢） */
function withOllamaExtras(bodyObj: any, extras: any): any {
  if (!extras) return bodyObj
  return {
    ...bodyObj,
    keep_alive: extras.keep_alive,
    ...(extras.options ? { options: { ...(bodyObj.options || {}), ...extras.options } } : {}),
  }
}

/**
 * 兼容口（/v1/chat/completions）专用的**一次性降级**发送。
 * 为什么只有兼容口需要：`keep_alive` / `options.num_ctx` 是 Ollama 的扩展字段而不是 OpenAI 标准字段，
 * 自建的兼容端点可能把它们当非法字段判 4xx。那种情况下退回原形状再问一次（照本文件 `think` 参数
 * 那一处既有手法），而不是让本地链路因为「我们多发了一格」直接失败。被拒的原因留一行日志 ——
 * 静默降级与静默失败同样是说不出话。原生口（/api/chat）不需要它：那两个字段在原生口是正式字段。
 */
async function sendWithExtrasDowngrade(send: (obj: any) => Promise<any>, bodyObj: any, extras: any, label: string): Promise<any> {
  if (!extras) return send(bodyObj)
  const resp = await send(withOllamaExtras(bodyObj, extras))
  if (resp && !resp.ok && resp.status >= 400 && resp.status < 500) {
    console.warn(`[mock] ${label} 带 keep_alive/num_ctx 被拒（HTTP ${resp.status}）=> 这一位大概不认这两个扩展字段，去掉再问一次`)
    return send(bodyObj)
  }
  return resp
}

/**
 * 占位模型名谓词的**本地别名**（判定本体只有一份：lib/model-roles.ts 的 isPlaceholderModelName）。
 * 为什么留这一层别名而不直接改调用点：`model-roles.test.ts` 用源码锚点钉着
 * `isPlaceholderName(inputs.model) && inputs.role` 这行（它守的是「角色查表真的发生了」这件事）。
 * 名字留着、判定收走 —— 两边都不必各写一遍。
 */
function isPlaceholderName(model) {
  return isPlaceholderModelName(model)
}

async function pickDefaultModel(requested) {
  // 占位模型名(gpt-4o/claude 等无对应 provider 配置) → 走本地 Ollama 回退
  // （isPlaceholderName：与 execLlm 的角色查表同把尺 —— 谓词只此一份，两处别抄漂）
  const isPlaceholder = isPlaceholderName(requested)
  // ：非占位就是**人点名要的那个**，原样返回，不做任何本地探测。
  // 旧写法先 await discoverOllamaModels() 再判断 ⇒ 即使用户已明确指定在线模型，
  // 也会先等 11434 探测（或 1500ms 超时），造成「还要加载一下默认模型」的延迟。
  if (!isPlaceholder) return requested
  /**
   * 第十一步（用户 2026-10-27：「现在我们不需要设置默认模型了」）：
   * 这里**不再读**设置里那一格。回落链从此只有一层人填的东西 —— 上面 `execLlm` 那侧按**角色**查表
   * （chat / tool / macro / vision / intake），角色也空着才落到探测；「会话当前选的那颗」由调用方
   * 自己带进来（输入栏、档案卡、群成员各自知道自己这条会话用的是谁），不需要一份全局缺省去替它想。
   * 原来这一格排在探测**之前**，是因为 实测到「配好的提供方就在旁边却先去打 11434」——
   * 那个病真正的答案是「谁调用谁把自己那条会话的模型带进来」，不是「再存一份全局第一顺位」，
   * 而后者正是用户这次要撤掉的东西。盘上那份 `default-model.json` 不删（只不再读 provider/model，
   * `roles` 那一格仍在用 —— 五角色就住在同一个文件里）。
   */
  const local = await discoverOllamaModels()
  const ids = local.map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean)
  if (ids.length) {
    const healthy = ids.filter((id) => !isProblematicOllamaModel(id))
    if (healthy.length) return healthy[0]
    return ids[0]
  }
  /**
   * P6h：**这里原来兜一个 `'llama3'`，删掉了。**
   * 走到这一行的条件是「这一轮没点名模型」**且**「Ollama 探测成功但清单是空的」——
   * 也就是这台机器上**一个模型都没拉**。此时拿一个具体的模型名去打它，等于替用户
   * 假设「你肯定装过 llama3」（多数机器上没有），失败以后错误里写的还是
   * `模型「llama3」调用失败` —— 一句关于一个没人点过的东西的话（§1.6）。
   * 返回空串让上面两个入口各自说清：没有模型可选，并且给出可执行的两条出路。
   */
  return ''
}

/** 没点名模型、本地又没有已拉取模型时的那句实话：措辞单点在 `llm-shape.ts`（抄两份迟早漂移），
 *  本文件与 mock/routes-llm.ts 的三个入口共读。 */

function resolveLlmEndpoint(model, explicitProvider) {
  // Z2.3: 显式 provider 优先（调用方 payload 携带），否则按清单/前缀回退（Y1 行为兜底）
  const provider = explicitProvider && (providersStore[explicitProvider] || providerPresets[explicitProvider])
    ? explicitProvider
    : modelToProvider(model)
  const preset = providerPresets[provider]
  const stored = providersStore[provider]
  // ：原来这里是 `if (!preset) return { baseUrl: 'https://api.openai.com/v1' }` ——
  // **不在那 6 张模板里的提供方（也就是所有自建的那一位）地址被整个忽略**，请求直接打到
  // api.openai.com，而界面看起来是"我配好了但它不认"。现在先看盘上配的地址，再看模板，
  // 都没有才落回 OpenAI 那个历史缺省（并把 provider 一起带出去，让上层说得出是谁）。
  const baseUrl = (stored && stored.base_url) || process.env.LLM_BASE_URL || (preset && preset.base_url) || 'https://api.openai.com/v1'
  return { baseUrl, provider }
}

// Gemini 消息转换: OpenAI 形 messages → Gemini contents + systemInstruction
// （Gemini 不允许 contents 里出现 role:'system'，system 必须走 systemInstruction；
//  tool_calls → functionCall 部件，tool 结果 → functionResponse 部件）
function geminiContents(messages, system) {
  let sys = system || ''
  const contents = []
  for (const m of messages || []) {
    const role = m && m.role
    if (role === 'system') { if (!sys) sys = typeof m.content === 'string' ? m.content : ''; continue }
    const parts = []
    const text = typeof m.content === 'string' ? m.content : (m.content ? String(m.content) : '')
    if (text) parts.push({ text })
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        let args = {}
        try { args = typeof tc.function?.arguments === 'string' ? JSON.parse(tc.function.arguments) : (tc.function?.arguments || {}) } catch { args = {} }
        parts.push({ functionCall: { name: tc.function?.name, args } })
      }
    }
    if (role === 'tool') {
      parts.length = 0
      parts.push({ functionResponse: { name: m.name || 'tool', response: { result: text || '' } } })
      contents.push({ role: 'user', parts })
      continue
    }
    const gRole = role === 'assistant' ? 'model' : 'user'
    contents.push({ role: gRole, parts })
  }
  return { contents, systemInstruction: sys ? { parts: [{ text: sys }] } : undefined }
}

// 真实模型调用 (AB.1.1: 按 provider.api 协议分发)。
//   未配置任何 api_key 时返回 null, 由上层回退到离线模拟 (无密钥环境可演示)。

// ─── platform-08-1 V6: 工具调用（tool-calling）契约适配层 ────────────────────
// 统一约定：**对外一律 OpenAI 形状**（前端 agent-loop 只认一种协议），
// 各家 provider 的形状差异全部在本层吸收（openai / ollama-native / anthropic）。
//   OpenAI  ：tools=[{type:'function',function:{name,description,parameters}}]
//             req.messages[].tool_calls=[{id,type:'function',function:{name,arguments:'JSON 字符串'}}]
//             resp.choices[0].message.{content,tool_calls}
//   Ollama  ：tools 同 OpenAI；resp.message.{content,tool_calls}（arguments 为**对象**，原样保留由前端兼容）
//   Anthropic：tools=[{name,description,input_schema}]；resp.content[{type:'text'|'tool_use'}]
//             回灌须 role:'user' + content[{type:'tool_result',tool_use_id,content}]

/**
 * 真实模型调用（AB.1.1 协议分发 + platform-08-1 V6 工具调用）。
 * @param opts.messages 完整消息序列（OpenAI 形状，含 tool_calls / role:'tool' 回灌轮）；缺省退回 system+user
 * @param opts.tools    OpenAI 风格工具声明；给定时按 provider 协议透传/转换
 * @returns { content, tool_calls?, usage? } | null（null = 无可用真实 provider，由上层兜底）
 */
async function callRealLlm(model, system, user, temperature, provider, opts: any = {}) {
  // stream-01 P4: 上游失败原因改随本次调用传递（原为模块级 `let lastLlmUpstreamError`，
  // 并发 LLM 调用时 A 的失败原因会被拼进 B 的回复文案）。调用方可传 opts.upstream 取回。
  const upstream: { error: string } = opts.upstream || { error: '' }
  const { baseUrl, provider: providerId } = resolveLlmEndpoint(model, provider)
  // 预算要等 providerId 出来再算（放在上一行就是「用自己初始化自己」那一类 TDZ 崩法，
  // 2026-10-23 离盘活后端抓到：非流式那一发直接回 Cannot access 'providerId' before initialization）
  const maxTokens = outputBudget(opts.maxTokens, providerId, model)
  const stored = providersStore[providerId]
  const apiKey = (stored && stored.api_key) || process.env.LLM_API_KEY
  const optional = (stored || providerPresets[providerId])?.auth_type === 'optional'
  if (shapeApiIsDemo(providerId, stored)) return { content: demoReply(system, user) }
  if (!apiKey && !optional) return null
  const shape = pickLlmCallShape(stored || providerPresets[providerId])
  if (shape.warn) console.warn(`[mock] 未知 API 协议 "${shape.unknown}", 回退 OpenAI 兼容 (Bogus API, fallback)`)
  // V6: 调用方给完整 messages（工具回环续轮）就用它；否则按存量单轮契约重建两条
  const tools = Array.isArray(opts.tools) && opts.tools.length ? opts.tools : null
  const built = (Array.isArray(opts.messages) && opts.messages.length)
    ? opts.messages
    : [
        ...(system ? [{ role: 'system', content: system }] : []),
        ...(user ? [{ role: 'user', content: user }] : []),
      ]
  // 本地那台超窗就先裁历史（别家原样通过，见 trimForLocalLlama）
  const messages = (await trimForLocalLlama(model, providerId, built)).messages
  const temp = Number(temperature) || 0.7
  const commonHeaders = apiKey ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey } : { 'Content-Type': 'application/json' }
  try {
    if (shape.api === 'google') {
      // Gemini 真实调用: base_url 形如 .../v1beta, 拼 /models/{model}:generateContent?key=
      const base = baseUrl.replace(/\/$/, '')
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const { contents, systemInstruction } = geminiContents(messages, system)
      const geminiTools = tools
        ? [{ functionDeclarations: tools.map((t) => ({ name: t.function?.name || t.name, description: t.function?.description || '', parameters: t.function?.parameters || {} })) }]
        : undefined
      const gctrl = new AbortController()
      const gtimer = setTimeout(() => gctrl.abort(), 120000)
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents,
            ...(systemInstruction ? { systemInstruction } : {}),
            ...(geminiTools ? { tools: geminiTools } : {}),
            generationConfig: { temperature: temp, ...(maxTokens ? { maxOutputTokens: maxTokens } : {}) },
          }),
          signal: gctrl.signal,
        })
        clearTimeout(gtimer)
        if (!resp.ok) {
          const body = await resp.text().catch(() => '')
          let msg = ''
          try { msg = JSON.parse(body)?.error?.message || '' } catch { msg = body }
          upstream.error = `Gemini HTTP ${resp.status}${msg ? '：' + String(msg).slice(0, 200) : ''}`
          console.error('[mock] Gemini 调用失败:', upstream.error)
          return null
        }
        const data = await resp.json()
        if (data?.error) {
          upstream.error = `Gemini：${data.error.message || JSON.stringify(data.error).slice(0, 200)}`
          console.error('[mock] Gemini 调用失败:', upstream.error)
          return null
        }
        const parts = (data?.candidates?.[0]?.content?.parts) || []
        const text = parts.filter((p) => typeof p.text === 'string').map((p) => p.text).join('')
        const fns = parts.filter((p) => p.functionCall).map((p, i) => ({ id: 'g' + i, function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } }))
        return {
          content: text,
          tool_calls: normalizeToolCalls(fns, 'gcall'),
          usage: data?.usageMetadata
            ? { prompt_tokens: data.usageMetadata.promptTokenCount, completion_tokens: data.usageMetadata.candidatesTokenCount }
            : undefined,
        }
      } catch (e) {
        clearTimeout(gtimer)
        console.error('[mock] Gemini 调用超时或异常', e && e.message)
        return null
      }
    }
    if (shape.api === 'ollama-native') {
      // Ollama 原生 /api/chat (base_url 常为 .../v1, 需剥掉 v1 回到根)
      const root = baseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '')
      const url = root + '/api/chat'
      // : 60s → 180s —— 用户实测「大模型（35B 量化）选了用不了」，冷加载常超过 60s 被误判失败
      // 2026-10-29 实拍（视频页那颗「Qwen 图像推理」）：27B 第一次拉起来要一分多钟，
      // 那一次 fetch 会先抛（undici 给的是 Headers Timeout / fetch failed），而**模型这时已经加载完了**——
      // 同一句请求第二次 4.5 秒就回（直连 Ollama 量过）。所以这一档自己再问一次，
      // 而不是把「服务没起」与「冷加载慢」混成同一句 ①②③ 让用户自己猜。
      // 预算按**每一把**算（不是整轮）：重试口吃的就是这一把 fetchImpl。
      const COLD_LOAD_ATTEMPT_MS = 180000
      const fetchAttempt = (u, i) => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), COLD_LOAD_ATTEMPT_MS)
        return fetch(u, { ...i, signal: ctrl.signal }).finally(() => clearTimeout(t))
      }
      const retryOpts = {
        fetchImpl: fetchAttempt,
        maxAttempts: 2,
        baseMs: 1500,
        label: 'Ollama 单轮/本地冷加载',
        log: (m) => console.warn(m),
      }
      try {
        // b: 请求 `think:true` 让推理模型返回 message.thinking（思维链）——
        // Ollama 的 OpenAI 兼容层**不返回** thinking，只有原生 /api/chat 有，这是"看不到思考过程"的根因。
        // P6a：原生口的 keep_alive 与 options.num_ctx 都是正式字段，直接给（无需降级）。
        const extras = await ollamaRequestExtras(model, providerId, opts)
        const buildBody = (withThink: boolean) =>
          JSON.stringify(withOllamaExtras({
            model,
            // 与流式那支同一个判据（:932 也走 toOllamaMessages）：content parts 必须落成
            // Ollama 认的「纯文本 + images 裸 base64」。字符串 content 时该函数是 no-op，
            // 所以今天逐字节不变，但缺了它，带图的单轮调用到 Ollama 就是一堆没人认的 parts。
            messages: toOllamaMessages(messages),
            stream: false,
            options: { temperature: temp, ...(maxTokens ? { num_predict: maxTokens } : {}) },
            ...(tools ? { tools } : {}),
            ...(withThink ? { think: true } : {}),
          }, extras))
        let resp = await fetchUpstreamWithRetry(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // V6: tools 与 OpenAI 同形（Ollama ≥0.3 原生支持 function calling）
          body: buildBody(true),
        }, retryOpts)
        // 非推理模型（如 qwen2.5）不支持 think 参数会被拒 → 去掉 think 再试一次（优雅降级）
        if (!resp.ok && resp.status >= 400 && resp.status < 500) {
          resp = await fetchUpstreamWithRetry(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: buildBody(false),
          }, retryOpts)
        }
        if (!resp.ok) {
          const body = await resp.text().catch(() => '')
          let msg = ''
          try { msg = JSON.parse(body)?.error || '' } catch { msg = body }
          upstream.error = `Ollama HTTP ${resp.status}${msg ? '：' + String(msg).slice(0, 200) : ''}`
          console.error('[mock] Ollama 调用失败:', upstream.error)
          return null
        }
        const data = await resp.json()
        const msg = data?.message || {}
        // 空回复是异常：模型 200 回来却一个字都不给（实测过：上下文开太大时它会这样静默地空手而归），
        // 这一行把「这轮到底发了多少字、要了多大窗口、它为什么停」落进后端日志 —— 否则界面只剩 ①②③。
        if (!msg.content && !msg.thinking && !msg.reasoning_content) {
          console.warn('[mock][ollama] 空回复', JSON.stringify({
            url, model, done: data?.done_reason,
            num_ctx: extras && extras.options ? extras.options.num_ctx : undefined,
            msgs: messages.length, chars: messages.reduce((n, m) => n + String(m && m.content || '').length, 0),
            eval: data?.eval_count, promptEval: data?.prompt_eval_count,
          }))
        }
        return {
          content: msg.content || '',
          tool_calls: normalizeToolCalls(msg.tool_calls, 'ocall'),
          // : Ollama 的思维链字段为 message.thinking（部分模型用 reasoning_content）——
          // 前端把它随 assistant 消息回传，避免 tool-call 轮丢失推理（对齐 dsh serialize 语义）
          reasoning_content: msg.thinking || msg.reasoning_content || undefined,
          usage: { prompt_tokens: data?.prompt_eval_count, completion_tokens: data?.eval_count },
        }
      } catch (e) {
        // 这一支从前只 console.error 到服务端控制台然后 return null ⇒ 调用方那句
        // 「上游返回：」永远是空的，用户只剩 ①②③ 三选一自己猜（在 openai 那一支修过同一件事）。
        const msg = e instanceof Error ? e.message : String(e)
        upstream.error = describeLlmFailure(e, { url, model, label: 'Ollama 单轮' })
          || `请求没发出去：${msg}（地址 ${url}）`
        console.error('[mock] Ollama 调用超时或异常', msg, url)
        return null
      }
    }
    if (shape.api === 'anthropic') {
      // Anthropic /v1/messages (system 单独字段; x-api-key + anthropic-version)
      const url = normalizeProviderBaseUrl(baseUrl) + '/messages'
      // V6: system 可能只存在于 messages 里（工具回环由前端提交完整序列）→ 提取后合并，
      // 否则 Anthropic 分支会把 system 提示词整条丢掉。
      const sysFromMessages = messages.filter((m: any) => m?.role === 'system').map((m: any) => String(m.content || '')).join('\n\n')
      const anthropicSystem = [system, sysFromMessages].filter(Boolean).join('\n\n')
      const resp = await fetch(url, {
        method: 'POST',
        headers: apiKey
          ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
          : { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          // 与流式那支（streamLlmWithToolsInner 的 anthropic 分支）同一个上限：此前非流式写死
          // 1024，长回复被上游从中间砍断而界面毫无信号（一条链两个档位 = 漂移）。
          // 2026-10-23：改成「调用方给的预算，缺省仍是 8192」—— 缺省行为一字不变。
          max_tokens: maxTokens ?? 8192,
          // gemini/ollama/openai 兼容三支都带 temp，唯这一支漏 ⇒ 节点上的「温度」与助手档案
          // 温度对 Anthropic 静默失效。
          temperature: temp,
          system: anthropicSystem || undefined,
          // V6: messages 走 Anthropic 原生形状转换（含 tool_use / tool_result 折叠）
          messages: tools || messages.some((m: any) => m?.tool_calls || m?.role === 'tool')
            ? toAnthropicMessages(messages)
            : messages,
          stream: false,
          ...(tools ? { tools: toAnthropicTools(tools) } : {}),
        }),
      })
      if (!resp.ok) {
        const body = await resp.text().catch(() => '')
        upstream.error = `Anthropic HTTP ${resp.status}：${String(body).slice(0, 200)}`
        console.error('[mock] Anthropic 调用失败:', upstream.error)
        return null
      }
      const data = await resp.json()
      const blocks = Array.isArray(data?.content) ? data.content : []
      const text = blocks.filter((b: any) => b?.type === 'text').map((b: any) => b?.text || '').join('')
      const toolUses = blocks.filter((b: any) => b?.type === 'tool_use')
      return {
        content: text,
        tool_calls: normalizeToolCalls(
          toolUses.map((b: any) => ({ id: b.id, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } })),
          'tucall',
        ),
        usage: data?.usage
          ? { prompt_tokens: data.usage.input_tokens, completion_tokens: data.usage.output_tokens }
          : undefined,
      }
    }
    if (shape.api === 'openai-responses') {
      // OpenAI Responses：POST {base}/responses，input/tools 都是 Responses 原生形状。
      // 放在 chat 分支**之前**：协议自己的请求形状不能落到 /chat/completions 上。
      const url = normalizeProviderBaseUrl(baseUrl) + '/responses'
      try {
        const bodyObj = buildResponsesBody({
          model,
          messages,
          tools: tools || undefined,
          toolChoice: opts.tool_choice,
          temperature: temp,
          maxTokens,
          stream: false,
        })
        const resp = await fetchUpstreamWithRetry(url, {
          method: 'POST',
          headers: commonHeaders,
          body: JSON.stringify(bodyObj),
        }, { label: 'LLM/Responses' })
        if (!resp.ok) {
          const body = await upstreamErrText(resp)
          logUpstreamFailure('单轮/responses', providerId || modelToProvider(model), model, resp, body)
          upstream.error = `HTTP ${resp.status}${body ? '：' + body.slice(0, 300) : ''}`
          return null
        }
        const data = await resp.json()
        const parsed = parseResponsesResult(data)
        if (parsed.droppedReasoningItems > 0) {
          console.warn(`[mock][responses] ${describeDroppedReasoning(parsed.droppedReasoningItems, parsed.droppedReasoningChars)}`)
        }
        return {
          content: parsed.content,
          tool_calls: parsed.tool_calls,
          usage: parsed.usage,
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        upstream.error = describeLlmFailure(e, { url, model, label: 'Responses 单轮' })
          || `请求没发出去：${msg}（地址 ${url}）`
        console.error('[mock] Responses 调用超时或异常', msg, url)
        return null
      }
    }
    // openai 兼容 (默认 /chat/completions)
    // 先过单点归一：用户粘的常常是 curl 示例里那条**整端点**（`.../v1/chat/completions`，SenseNova 就是），
    // 直接再拼一次会打到 `/chat/completions/chat/completions` = 404，而界面只说「配好了但它不认」。
    const url = normalizeProviderBaseUrl(baseUrl) + '/chat/completions'
    // 2026-10-29 实拍（视频页「Qwen 图像推理」，走的就是这一支）：27B 在这台机上冷加载跑一次
    // 要一两分钟，旧的整轮 120 秒一刀切 ⇒ 每次开图第一轮都判「模型调用失败」。
    // 实测同一句请求模型热了之后 42.5 秒就回，所以：**每一把给 240 秒、整轮最多问两次**。
    const COLD_LOAD_ATTEMPT_MS = 240000
    const fetchAttempt = (u, i) => {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), COLD_LOAD_ATTEMPT_MS)
      return fetch(u, { ...i, signal: ctrl.signal }).finally(() => clearTimeout(t))
    }
    const retryOpts = {
      fetchImpl: fetchAttempt,
      maxAttempts: 2,
      baseMs: 1500,
      label: 'LLM/兼容口/本地冷加载',
      log: (m) => console.warn(m),
    }
    try {
      // P6a：扩展字段只对**指向本机 Ollama 的那一位**发；在线那几位形状一字不变。
      const baseInit = { method: 'POST', headers: { ...commonHeaders, Connection: 'close' } }
      // 思考开关（2026-11-08）：只有「调用方显式给了 + 目标是回环上的非 Ollama 服务」才发。
      // 在线那几位不认这个键（会被 400 回来），Ollama 的兼容层也不吃 —— 发给它们等于改请求形状。
      // 键名用 chat_template_kwargs：8091 的 LocalEngine 实测认它（同一问 1500 tok 内从「正文空」变成 1252 字）。
      const thinkCfg = (opts.thinking === undefined || !isLoopbackBaseUrl(baseUrl) || isOllamaEndpoint(stored))
        ? {}
        : { chat_template_kwargs: { enable_thinking: opts.thinking === true } }
      const bodyObj: any = { model, messages, temperature: temp, stream: false, ...(maxTokens ? { max_tokens: maxTokens } : {}), ...(tools ? { tools, tool_choice: opts.tool_choice || 'auto' } : {}), ...thinkCfg }
      const resp = await sendWithExtrasDowngrade(
        (obj) => fetchUpstreamWithRetry(url, { ...baseInit, body: JSON.stringify(obj) }, retryOpts),
        bodyObj,
        isOllamaEndpoint(stored) ? await ollamaRequestExtras(model, providerId, opts) : null,
        'LLM/兼容口',
      )
      if (!resp.ok) {
        // 槽死了（应用重启后内存槽表清空）由**代理口自己**重拉（server.ts 的 healLlamaSlot）——
        // 挂在这里只管单轮，流式那条口够不着，正是 2026-10-22 实拍那串 403 的形状。
        // ：这一支此前只 `console.error` 到**服务端控制台**然后 return null ——
        // 上游给的真因（实测 llama.cpp：`image input is not supported - hint: ... provide the mmproj`）
        // 到这里就断了，而 :662 那句通用文案里明明留着「上游返回：」的位子（只有
        // Gemini/Ollama/Anthropic 三支会填）。用户看到的是「请依次检查①②③」三选一，
        // 而答案就在被丢掉的那 200 字节里。
        const body = await upstreamErrText(resp)
        logUpstreamFailure('单轮/openai兼容', providerId || modelToProvider(model), model, resp, body)
        upstream.error = `HTTP ${resp.status}${body ? '：' + body.slice(0, 300) : ''}`
        return null
      }
      const data = await resp.json()
      const msg = data?.choices?.[0]?.message || {}
      return {
        content: msg.content || '',
        tool_calls: normalizeToolCalls(msg.tool_calls),
        // : DeepSeek / GLM 等推理模型在 tool-call 轮要求回传 reasoning_content
        reasoning_content: msg.reasoning_content || undefined,
        usage: data?.usage,
      }
    } catch (e) {
      // 「服务没起」与「等超时」是两件事，分开说：前者 fetch 直接抛（实测 8081 掉线时
      // Node 给的是 `fetch failed`，连端口都不报），所以把地址一起带上才有用。
      const msg = e instanceof Error ? e.message : String(e)
      // 两次都等满 240 秒才回来的超时，要说得比「稍后重试」更像人话：本地 27B 冷加载 +
      // 大上下文在这台机（24GB）上真的会超 —— 2026-10-29 实测：num_ctx=23296 时 240 秒都不回，
      // 调到 8192 后 42.5 秒出正文。所以把「调小上下文/换小模型」写进原因，别让用户三选一。
      const timedOut = /aborted|Headers Timeout|timeout/i.test(msg)
      upstream.error = timedOut
        ? `等了 ${Math.round(COLD_LOAD_ATTEMPT_MS / 1000)} 秒 ×2 都没回（本地大模型的上下文开得太大或显存在别处用着；把「上下文长度」调到 8192 或换小一点的模型再试）`
        : describeLlmFailure(e, { url, model, label: '单轮调用' }) || `请求没发出去：${msg}（地址 ${url}）`
      console.error('[mock] LLM 调用超时或异常', msg, url, timedOut ? '（两次都超时）' : '')
      return null
    }
  } catch (e) {
    console.error('[mock] LLM 调用异常', e && e.message)
    return null
  }
}

// quality-03 V1 去假: 无 provider 时显式抛结构化错误 (不再生成离线模板回复)
// ─── ui-50: 上下文用量明细（供前端「上下文」浮层）────────────────────────────
// dsh 的浮层展示「已用百分比 ~已用/上限 + 系统提示词/工具定义/对话消息分类明细」。
// 数据口径（诚实标注）：**已用**优先用上游返回的真实 prompt_tokens；**上限**查模型 context_length；
// **分类明细**按字符数/3 估算（本地各协议无分项计量，故为估算值，前端会标注「估算」）。
/**
 * 「本机这一档」。只有跑在回环地址上的服务，窗口才是它**自己报的**（下面那份 /models），
 * 所以只有这一档允许我们替它裁历史；在线那几位报的数不代表它一定会拒，不许照着删人聊天记录。
 */
function isLoopbackBaseUrl(bu: string): boolean {
  const s = String(bu || '')
  if (s.includes('/api/llama/p/')) return true
  try {
    const host = new URL(s).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
  } catch { return false }
}

// 本机服务的窗口会随它的启动参数变（改一行 bat 就换一档），所以这份缓存必须带 TTL ——
// 60 秒，与模型发现那一份同口径；问不到只记「这次不知道」，下次照问。
const _declaredWin = new Map<string, { n: number; at: number }>()
/**
 * 一条 `/models` 行里「窗口是多少」的**唯一读法**。
 *
 * 2026-11-12 实测（8090 LocalEngine）：它把窗口放在 **`meta.context_window`**（bonsai2-27b=262144、
 * gsq-prop=229376），而旧实现只读 `max_model_len / context_window / meta.n_ctx` ⇒ 全落空 ⇒
 * `/api/env/context-limit` 恒回 0 ⇒ 界面写「未知」。用户明明在设置里填过，读到的却是未知。
 *
 * 字段名单对齐 DSH 的发现口径（`contextWindow | context_window | context_length |
 * max_input_tokens | limit.context`），另补本仓已经遇到过的引擎形状（max_model_len / meta.n_ctx）。
 * 只认**正数**：0/空/undefined 都读作「这一行没报」，绝不拿缺省档冒充读数。
 */
function declaredWindowOfRow(row: any): number {
  if (!row || typeof row !== 'object') return 0
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {}
  const limit = row.limit && typeof row.limit === 'object' ? row.limit : {}
  const candidates = [
    row.contextWindow, row.context_window, row.context_length, row.max_input_tokens, row.max_model_len,
    meta.contextWindow, meta.context_window, meta.context_length, meta.max_model_len, meta.n_ctx,
    limit.context,
  ]
  for (const v of candidates) {
    const n = Number(v) || 0
    if (n > 0) return Math.trunc(n)
  }
  return 0
}

/**
 * 问本机引擎「这颗模型此刻的窗口是多少」。
 * `model` 必须传：同一台引擎常常同时列多颗模型，窗口各不相同（LocalEngine 就是 262144 / 229376 两颗）——
 * 只按 base_url 取第一条会把 A 的窗口画到 B 上，那是另一种假读数。缓存键因此带模型名。
 */
async function declaredContextWindow(provider: any, model = ''): Promise<number> {
  const base = normalizeProviderBaseUrl(String(provider?.base_url || ''))
  if (!base) return 0
  const want = String(model || '').trim()
  const key = `${base}::${want}`
  const hit = _declaredWin.get(key)
  if (hit && Date.now() - hit.at < 60000) return hit.n
  let n = 0
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 2500)
    let r
    try { r = await fetch(`${base}/models`, { signal: ctrl.signal }) } finally { clearTimeout(t) }
    if (r.ok) {
      const j: any = await r.json()
      const rows = (j && (j.data || j.models)) || []
      // 先按 id 精确找那一颗；找不到才退回「第一份报了数的行」（单模型端点没有 id 可对）
      const exact = want ? rows.find((row: any) => String((row && (row.id || row.name)) || '') === want) : null
      n = declaredWindowOfRow(exact) || (exact ? 0 : rows.map(declaredWindowOfRow).find((v: number) => v > 0) || 0)
    }
  } catch { /* 问不到 = 不裁，绝不拿猜的数删历史 */ }
  _declaredWin.set(key, { n, at: Date.now() })
  return n
}

async function resolveContextLimit(model: string, providerId: string, forDisplay = false): Promise<number> {
  /**
   * 归属优先：调用方给的 provider 可能已经过时（换了模型、会话里还留着旧的 provider id），
   * 拿旧 id 去问窗口只会落到「没人报数 → 缺省档」。模型属于谁就问谁 —— 判据只有 modelToProvider
   * 一份（它自己会看存着的清单、实时发现、以及盘上的 gguf 归属）。
   */
  let pid = String(providerId || '')
  if (!pid || !providerModelsOf(providersStore[pid] || providerPresets[pid]).some((m) => m.id === model)) {
    const owner = modelToProvider(String(model || ''))
    if (owner) pid = owner
  }
  // 缓存按「要哪一种」分开存：显示与裁剪现在同一条判据（都没有缺省档了），
  // 键仍分开只为别让一次取数把另一档的结果串过去。
  const key = `${pid}::${model}|${forDisplay ? 'shown' : 'real'}`
  const hit = _ctxLimitCache.get(key)
  if (hit) return hit
  let limit = 0
  let declared = 0
  try {
    const stored = providersStore[pid] || providerPresets[pid]
    // 我们自己那台 llama.cpp：窗口不是模型训练长度，是**这一槽此刻实际载了多少** ——
    // 只有这个数能用来判「这一发会不会被上游 400 弹回来」。它每次重拉都可能变，所以不进缓存。
    const bu = String(stored?.base_url || '')
    /**
     * 设置页那一格（模型目录 → 上下文窗口，自由文本「如 1M / 128000」）= 用户的**输入**，两种模式都认。
     * 优先级（2026-11-07 定稿）：引擎自报 > 这一格 > **0（未知）**。
     * 原来那两档缺省（8192 / 131072）已整体删除 —— 屏上宁可说「未知」，也不拿猜的数当分母。
     */
    declared = parseTokenField(providerModelRowOf(stored, model)?.context)
    // 优先级只剩一条（lib/context-window.ts 的 resolveContextWindow）：
    // 引擎自报 > 这一格 > 0（未知）。下面每一处探测只负责把「自报值」拿到，不再各自判优先级。
    if (bu.includes('/api/llama/p/') && typeof llamaCtxOf === 'function') {
      // model 一起递过去：旧路按端口找槽，内置加载器（无端口口）按模型名查驻留表 —— 两个真相源同一扇口
      const resident = Number(await llamaCtxOf(bu, model)) || 0
      /**
       * 2026-11-07 修订（用户口径）：设置那一格是**下发给 serve/自愈的请求参数**，不是分母本身。
       * 载入后回读实际值 —— 两者不一致就明说「设置 X，实际载入 Y」，并且**显示与裁剪都按实际生效值**。
       * 没载入（resident=0）时才回落到设置值（此时设置就是即将请求的值）。
       * 之前"永远返回设置值"会把一个没生效的 256K 画在面板上，等于用用户没拿到的窗口去算预算。
       */
      // 2026-11-07 口径更正（用户明确要求）：那一格**留空**时按 **256K** 算，不再退回 GGUF 自带的
      // context_length；但 GGUF 声明的训练窗口仍是上限（越过它引擎会报错）。用户填了值就只认填的值。
      // 真正的「装不下就自动降到能跑的上限」在 serve/自愈那一道（planLocalContext）；这里只算请求值，
      // 载入后仍以 resident 回读为准（见上）。
      const ggufCtx = Number(deps.llamaGgufContextOf?.(model)) || 0
      const explicit = explicitContextOf(
        { ...(providersStore || {}), ...(providerPresets || {}) },
        model,
      )
      // 单一裁定口：留空 ⇒ min(256K, GGUF 训练窗口)；填了 ⇒ 就填的数（见 lib/context-window.ts）
      const settingsWindow = localContextTarget(explicit, ggufCtx)
      if (resident > 0) {
        if (settingsWindow > 0 && resident !== settingsWindow) warnCtxMismatch(pid, model, settingsWindow, resident)
        return resolveContextWindow({ engineCtx: resident, configuredCtx: declared }).tokens
      }
      return resolveContextWindow({ engineCtx: settingsWindow, configuredCtx: declared }).tokens
    }
    // 本机其它引擎（LocalEngine 这一类）：窗口由**服务端自己报**（它已经按自己的启动参数载入了）。
    // 不进 _ctxLimitCache（上面那份没 TTL），因为它换了启动参数这个数就变。
    // 2026-11-07：不再被设置值当上限夹回去（cap 的 Math.min），也不让设置值盖住实际读数 ——
    // 设置这一格对这类外部引擎只是「期望」，实际载入多少以回读为准；不一致就如实告警。
    if (isLoopbackBaseUrl(bu) && !isOllamaEndpoint(stored)) {
      const n = await declaredContextWindow(stored, model)
      if (n > 0) {
        if (declared > 0 && n !== declared) warnCtxMismatch(pid, model, declared, n)
        return resolveContextWindow({ engineCtx: n, configuredCtx: declared }).tokens
      }
    }
    if (isOllamaEndpoint(stored)) {
      const root = String(stored && stored.base_url || '').replace(/\/v1\/?$/, '').replace(/\/$/, '')
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 2500)
      const r = await fetch(root + '/api/show', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
        signal: ctrl.signal,
      })
      clearTimeout(t)
      if (r.ok) {
        const j: any = await r.json()
        const info = j?.model_info || {}
        for (const k of Object.keys(info)) {
          if (k.endsWith('.context_length') && typeof info[k] === 'number') { limit = info[k]; break }
        }
      }
    }
  } catch { /* 探测失败不报错给主流程：照走下面那一级（引擎自报 > 手填 > 未知） */ }
  /**
   * 走到这里 = 谁都没报数。2026-11-07 用户裁定：这一档就是 **0 = 不知道**，
   * 界面显示「上限未知 · 可在设置里为该模型填写上下文」，不再拿缺省档冒充读数。
   * 最终取值一律交给 `resolveContextWindow`（引擎自报 > 手填 > 0），显示与裁剪同一条判据。
   */
  // **只有「真探到 + 用户没手填」才进缓存**（Ollama 那条 /api/show）。三个理由：
  // 手填那一格是就地算的（便宜）；把它冻进缓存就是"改了设置分母不变，直到重启"
  // （2026-10-23 实拍：custom-1 填完仍回 8.2K，因为 8.2K 那次探测先被缓存住了）。
  // 缓存是为了省掉网络探测，不是为了冻结用户的输入。
  const win = resolveContextWindow({ engineCtx: limit, configuredCtx: declared })
  if (limit > 0 && !declared) _ctxLimitCache.set(key, win.tokens)
  return win.tokens
}

/**
 * 给界面问的那一份分母（**没有真值就回 0**，界面显示「未知」）。
 * 用户 2026-11-07 改口：8192 那种缺省档不许再冒充读数；问不到就明说问不到。
 */
async function contextLimitOf(model: string, providerId?: string): Promise<number> {
  // 只给模型名时先把它归到提供方（判据 modelToProvider 只此一份）——
  // 否则 providersStore[''] 什么都没有，界面问到的永远是「未知」。
  const p = String(providerId || '') || modelToProvider(String(model || ''))
  return resolveContextLimit(String(model || ''), p, true)
}

/**
 * 给**裁剪**问的那一份分母（自报 > 手填 > 0）。与上面那一位只差 `forDisplay`，
 * 但那一格差的是「会不会真的删掉用户的历史」：0 = 没人报过窗口，调用方据此什么都不裁。
 */
async function contextLimitForCrop(model: string, providerId?: string): Promise<number> {
  const p = String(providerId || '') || modelToProvider(String(model || ''))
  return resolveContextLimit(String(model || ''), p, false)
}

/** 组装上下文用量明细（used/limit/breakdown），provider 解析失败也不影响主流程 */
async function buildContextInfo(args: {
  model: string
  provider?: string
  system: string
  messages?: any[]
  tools?: any[]
  usage?: any
}): Promise<{ limit: number; used: number; source: 'upstream' | 'estimated'; breakdown: { system: number; tools: number; messages: number } }> {
  const msgs = Array.isArray(args.messages) ? args.messages : []
  // 分类只在这一处算（判据住 lib/context-breakdown.ts）：系统文本要**去重后数一遍**，
  // 因为流式那一腿的 `args.system` 就是从 messages[0] 反解出来的，两边各加一次会报成两倍。
  const breakdown = splitContextBreakdown({ system: args.system, messages: msgs, tools: args.tools })
  const providerId = modelToProvider(args.model)
  // 这是**给界面看的那一份**（forDisplay:true）：分母必须有，进度条才会动。
  // 拿去裁历史与发 num_ctx 的那两处仍然只认真值（:104 与 :259，都不传这个参数）。
  const limit = await resolveContextLimit(args.model, args.provider || providerId, true)
  const up = args.usage && typeof args.usage.prompt_tokens === 'number' ? args.usage.prompt_tokens : 0
  // 2026-11-07 口径对齐 DSH：工具契约已经算进 `breakdown.system`（见 lib/context-breakdown 的注释），
  // 所以求和只剩两项 —— 再把 tools 加一次就是同一批发出去的工具说明书数两遍。
  const sum = breakdown.system + breakdown.messages
  const used = up > 0 ? up : sum
  // 命中塌了要出声（不改任何行为，只写日志）：上游报了 cached_tokens 才有这一读数，
  // 非流式与流式两条腿都从这里过，所以判据只写这一处。
  if (up > 0) {
    const cached = Number(args.usage?.prompt_tokens_details?.cached_tokens ?? args.usage?.cached_tokens ?? 0) || 0
    // 归因要的是**真发出去的第 0 条**，不是调用方顺手给的那句 —— 两条腿里 messages[0] 才是上游读到的东西
    const headMsg = msgs[0]
    const headText = headMsg && headMsg.role === 'system' ? String(headMsg.content || '') : String(args.system || '')
    watchPrefixReuse(`${args.provider || providerId || '?'}::${args.model}`, { promptTokens: up, cachedTokens: cached, headText }, (line) => console.warn(line))
  }
  return { limit, limit_known: limit > 0, used, source: up > 0 ? 'upstream' : 'estimated', breakdown }
}

// 2026-10-01 提示词增强（prompt-enhancer 包）：后端执行器与本路由共用同一调用实现
// （§1.6「执行语义只此一份」）—— 原 ctx 注入保留不变，此处补具名导出供包执行器 import。
async function execLlm(inputs) {
  // 五角色分工（2026-10-24 吸收收尾）：请求没点名**具体**模型（占位名/空）且带了 role 时查映射表；
  // 表里这一格也没配 = 空串回落 inputs.model —— 映射全空时行为与今天逐字节相同（硬底线）。
  // 人显式点名的具体模型角色无权覆盖（：非占位就是人点名要的那个，原样透传）。
  const roleModel = isPlaceholderName(inputs.model) && inputs.role ? (roleModelOf ? roleModelOf(String(inputs.role)) : '') : ''
  const requestedModel = roleModel || inputs.model

  // M3 模型分档路由（吸收 EvoX）：已配置且**未显式点名具体模型**时才选档；
  // 惰性（未配 / 三档无 modelId）时 governed=false ⇒ 原样走 pickDefaultModel，行为字节级不变。
  // plan 后钉死走 isPlanModeActive + 进程内 pinMap（同 cost-breaker 进程内语义，重启即清）。
  const routerRes = applyRouterModel({
    inputs: { model: requestedModel, role: inputs.role, sessionId: inputs.sessionId, messages: inputs.messages },
    isPlanModeActive,
  })
  let model: any
  let provider: any = inputs.provider
  if (routerRes.governed) {
    model = routerRes.model || await pickDefaultModel(requestedModel)
    provider = routerRes.provider || provider
    // 读数（router_decision）：落统一日志，reason/escalated_from 可追溯
    console.log('[router_decision]', {
      sessionId: inputs.sessionId,
      tier: routerRes.decision.tier,
      model,
      provider,
      reason: routerRes.decision.reason,
      escalatedFrom: routerRes.decision.escalatedFrom ?? null,
      pinned: routerRes.decision.pinned,
    })
  } else {
    model = await pickDefaultModel(requestedModel)
  }
  // P6h：没点名模型而本机又没拉过任何一个 ⇒ 如实失败，**不拿一个没人点过的模型名去打 Ollama**。
  // 旧写法在这里兜 'llama3'，失败时错误里写的还是「模型「llama3」调用失败」—— 一句关于
  // 没人点过的东西的话，而真实原因（这台机器一个模型都没拉）一个字都没说（§1.6）。
  if (!model) {
    console.warn(`[mock] LLM 调用没有可选模型 (provider=${inputs?.provider || 'default'}) —— 不再兜 llama3`)
    return { content: '', error: noModelSelectedText(), ok: false }
  }
  // V6: 工具回环续轮时正文在 messages 里，system_prompt/user_prompt 可能缺省 → 不再强塞默认 system 提示词
  const hasMessages = Array.isArray(inputs.messages) && inputs.messages.length > 0
  const system = inputs.system_prompt || (hasMessages ? '' : '你是一个有用的助手。')
  const user = inputs.user_prompt || ''
  const temperature = inputs.temperature != null ? inputs.temperature : '0.7'
  // V6: messages/tools 透传 —— 有 tools 时真实 provider 才可能返回 tool_calls
  // : 上游真实失败原因（Ollama 的 "requires more system memory / GPU" 之类）随本次
  // 调用收集，失败时拼进错误文案；stream-01 P4: 由模块级 let 改为此处局部 holder，防并发串文案
  const upstream = { error: '' }
  let real = await callRealLlm(model, system, user, temperature, provider, {
    messages: inputs.messages,
    tools: inputs.tools,
    tool_choice: inputs.tool_choice,
    // ：节点侧显式点名的两个 Ollama 扩展字段（缺省不传 = 行为一字不变）
    num_ctx: inputs.num_ctx,
    keep_alive: inputs.keep_alive,
    // 单轮产出预算（调用方可带；不带 = null = 各支既有行为）
    maxTokens: inputs.max_tokens,
    // 思考开关（2026-11-08）：三态透传；undefined = 不塞这个键 = 各支行为一字不变
    thinking: inputs.enable_thinking,
    upstream,
  })
  // 思维模型预算自救：content 空 + reasoning 非空 + 调用方带了预算上限 ⇒
  // 十有八九是思维链把预算吃光了（glm-5.3 实测：300 token 全花在 reasoning，正文空）。
  // 放大四倍重试一次；仍空就按原样返回（reasoning 照旧透传给前端，的口径不变）。
  if (
    real && typeof real === 'object' && !real.content && real.reasoning_content &&
    Number(inputs.max_tokens) > 0
  ) {
    try {
      const retried = await callRealLlm(model, system, user, temperature, provider, {
        messages: inputs.messages,
        tools: inputs.tools,
        tool_choice: inputs.tool_choice,
        num_ctx: inputs.num_ctx,
        keep_alive: inputs.keep_alive,
        maxTokens: Number(inputs.max_tokens) * 4,
        // 自救这一发必须沿用同一个思考开关：否则第一次「关思考」，重试却把思考打开，白放大
        thinking: inputs.enable_thinking,
        upstream,
      })
      if (retried && typeof retried === 'object' && retried.content) {
        console.warn(`[mock] 思维模型预算自救：max_tokens=${inputs.max_tokens} 被思维链吃光，放大重试后拿到正文`)
        real = retried
      }
    } catch { /* 自救失败照旧返回，不多打一次错 */ }
  }
  // 有文本 / 有工具请求 / **有思维链** → 原样返回（工具请求不吞，交给前端 agent-loop 执行）
  // 修：thinking 模型（qwen3.5 / GLM 等）在终轮常把结论放在 reasoning 里、content 为空，
  // 原先只认 content → 被误判为"未配置 provider"而回退 Demo 回复（实测踩中）。
  if (
    real &&
    typeof real === 'object' &&
    (real.content || (Array.isArray(real.tool_calls) && real.tool_calls.length) || real.reasoning_content)
  ) {
    // ui-50: 附带上下文用量明细（查询失败也不影响主流程）
    try {
      const context = await buildContextInfo({
        model,
        provider,
        system,
        messages: inputs.messages,
        tools: inputs.tools,
        usage: real.usage,
      })
      return { ...real, context }
    } catch {
      return real
    }
  }
  // （用户 2026-09-14 口径：「把那些 demo 演示回复的东西做成真实的，去掉这些假的」）：
  // **不再回退 Demo 演示回复** —— 模型不可用时明确报错，前端在气泡里显示真实原因，
  // 而不是伪装成一段"这是 Demo 演示模式的回复"（那会让人误判为功能正常、只是模型在胡言）。
  const reason =
    `模型「${model}」调用失败。请依次检查：` +
    `① 该模型在服务端（Ollama / 供应商）是否真的可用；` +
    `② 服务是否可达（地址与密钥）；` +
    `③ 是否超时（大模型首次加载可能超过 1 分钟，稍后重试或换更小的模型）。` +
    (upstream.error ? `\n上游返回：${upstream.error}` : '')
  console.warn(`[mock] LLM 调用失败 (model=${model}, provider=${inputs?.provider || 'default'}) —— 返回明确错误，不再回退演示回复`)
  return { content: '', error: reason, ok: false }
}

/**
 * 两条取消来源合成一个 signal：① 客户端走了（routes-llm 的 `upstream.signal`）
 * ② 本函数自己的空闲超时（`streamCtrl`）。少接一条 = 对应那一路只「不再读」而上游照跑，
 * 用户按了停止而模型继续吐字继续计费。环境缺 AbortSignal.any 时手工桥接（Node 20.3 起有）。
 */
function linkSignals(a?: AbortSignal | null, b?: AbortSignal | null): AbortSignal | undefined {
  if (!a) return b || undefined
  if (!b) return a
  const anyFn = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any
  if (typeof anyFn === 'function') return anyFn([a, b])
  const c = new AbortController()
  const kill = () => { if (!c.signal.aborted) c.abort() }
  if (a.aborted || b.aborted) kill()
  a.addEventListener('abort', kill, { once: true })
  b.addEventListener('abort', kill, { once: true })
  return c.signal
}

/**
 * Responses 协议的 SSE 读循环（单轮流式与工具循环共用这一份，避免两处各写一套判活）。
 * 返回 `{ error }` = 流断了 / 上游 error 事件；`{ cancelled }` = 用户中止；`{}` = 正常 EOF。
 * 工具调用只在 mapper 收到 `response.output_item.done` 后才成形，所以半路断流不会留下半截调用。
 */
async function pumpResponsesSse(resp, isCancelled, mapper, onAbort?: () => void) {
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    if (isCancelled()) return { cancelled: true }
    let chunk
    try {
      chunk = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
    } catch (e) {
      // 与 chat 侧同一口径：静默太久与流断了要分开说，并放掉上游连接。
      // abort 本身不抛（与 chat 侧的 `streamCtrl.abort()` 一样裸调用，不另包一层吞异常）
      if (onAbort) onAbort()
      const msg = e && e.message ? e.message : String(e)
      return { error: (e && e.name === 'TimeoutError' ? '上游静默太久：' : '上游流中断：') + msg }
    }
    if (chunk.done) break
    buf += decoder.decode(chunk.value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const line of lines) {
      const t = line.trim()
      if (!t || t.startsWith(':') || t.startsWith('event:')) continue
      if (!t.startsWith('data:')) continue
      const payload = t.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      let evt
      try { evt = JSON.parse(payload) } catch { continue }
      const r = mapper.handleEvent(evt)
      if (r && r.error) return { error: r.error }
      if (r && r.end) return { ended: true }
    }
  }
  return {}
}

// AB.1.1: 真实流式分发 (openai / openai-responses / ollama-native / anthropic; google stub 返回 false → 模拟流)
// 返回 true 表示已处理 (含 done/error 事件), false 表示 stub 未实现需上层模拟。
async function streamRealByApi(shape, baseUrl, model, system, user, temperature, apiKey, sseWrite, isCancelled, clientSignal?: AbortSignal, maxTokens: number | null = null) {
  const temp = Number(temperature) || 0.7
  if (shape.api === 'demo') {
    // platform-07: demo provider 流式 — 逐字输出演示回复
    const text = demoReply(system, user)
    for (const ch of text) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return true }
      sseWrite({ ok: true, delta: ch })
    }
    sseWrite({ ok: true, done: true })
    return true
  }
  if (shape.api === 'google') {
    // Gemini 真实流式 (alt=sse): 解析 SSE data 行, 增量吐字, 末帧若有 functionCall 一并回传
    const base = baseUrl.replace(/\/$/, '')
    const url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`
    const gmsgs = []
    if (system) gmsgs.push({ role: 'system', content: system })
    if (user) gmsgs.push({ role: 'user', content: user })
    const { contents, systemInstruction } = geminiContents(gmsgs, system)
    const resp = await fetchUpstreamWithRetry(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents, ...(systemInstruction ? { systemInstruction } : {}), generationConfig: { temperature: temp, ...(maxTokens ? { maxOutputTokens: maxTokens } : {}) } }),
      // 客户端断开要能把上游请求掐掉（此前这支完全不挂 signal ⇒ 继续生成继续计费）
      // 客户端断开要能把上游请求掐掉（此前这支完全不挂 signal ⇒ 继续生成继续计费）
      signal: clientSignal,
    }, { isCancelled, label: 'Gemini流' })
    if (!resp.ok) {
      const body = await resp.text().catch(() => '')
      sseWrite({ ok: false, error: `Gemini HTTP ${resp.status}: ${body.slice(0, 200)}` })
      return true
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    const fnAcc = []
    while (true) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return true }
      const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const payload = t.slice(5).trim()
        if (!payload) continue
        let p
        try { p = JSON.parse(payload) } catch { continue }
        const parts = (p?.candidates?.[0]?.content?.parts) || []
        const txt = parts.filter((x) => typeof x.text === 'string').map((x) => x.text).join('')
        if (txt) sseWrite({ ok: true, delta: txt })
        for (const x of parts) if (x.functionCall) fnAcc.push(x.functionCall)
      }
    }
    if (fnAcc.length) sseWrite({ ok: true, tool_calls: normalizeToolCalls(fnAcc.map((fc, i) => ({ id: 'g' + i, function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } })), 'gcall') })
    sseWrite({ ok: true, done: true })
    return true
  }
  if (shape.api === 'ollama-native') {
    const root = baseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '')
    const url = root + '/api/chat'
    const messages = []
    if (system) messages.push({ role: 'system', content: system })
    if (user) messages.push({ role: 'user', content: user })
    const extras = await ollamaRequestExtras(model, modelToProvider(model)) // P6a（原生口正式字段）
    const resp = await fetchUpstreamWithRetry(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withOllamaExtras({ model, messages, stream: true, options: { temperature: temp, ...(maxTokens ? { num_predict: maxTokens } : {}) } }, extras)),
      signal: clientSignal,
    }, { isCancelled, label: 'Ollama流' })
    if (!resp.ok) {
      // platform-08-2: 带上游响应体 + 落日志 —— 超时类 500/404 的真实原因（如 Ollama 的
      // Jinja 模板异常、模型不存在）必须可见，否则用户只看到「上游 HTTP 500」无从归因。
      const body = await upstreamErrText(resp)
      logUpstreamFailure('单轮流式/ollama', modelToProvider(model), model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return true
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    while (true) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return true }
      const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed)
          const delta = parsed?.message?.content || ''
          if (delta) sseWrite({ ok: true, delta })
        } catch { /* ignore */ }
      }
    }
    sseWrite({ ok: true, done: true })
    return true
  }
  if (shape.api === 'anthropic') {
    const url = normalizeProviderBaseUrl(baseUrl) + '/messages'
    const msgs = []
    if (user) msgs.push({ role: 'user', content: user })
    const resp = await fetchUpstreamWithRetry(url, {
      method: 'POST',
      headers: apiKey
        ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { 'Content-Type': 'application/json' },
      // 与非流式/工具流同一档上限（那两支都是 8192）：1024 会把长回复从中间砍断而无任何信号。
      body: JSON.stringify({ model, max_tokens: maxTokens ?? 8192, system: system || undefined, messages: msgs, stream: true }),
      signal: clientSignal,
    }, { isCancelled, label: 'Anthropic流' })
    if (!resp.ok) {
      const body = await upstreamErrText(resp)
      logUpstreamFailure('单轮流式/anthropic', 'anthropic', model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return true
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    while (true) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return true }
      const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (!payload) continue
        try {
          const parsed = JSON.parse(payload)
          if (parsed?.type === 'content_block_delta' && parsed?.delta?.text) {
            sseWrite({ ok: true, delta: parsed.delta.text })
          } else if (parsed?.type === 'message_stop') {
            sseWrite({ ok: true, done: true })
            return true
          }
        } catch { /* ignore */ }
      }
    }
    sseWrite({ ok: true, done: true })
    return true
  }
  if (shape.api === 'openai-responses') {
    // OpenAI Responses 单轮流式：body 用 input 数组，事件按 response.* 具名序列解析
    const url = normalizeProviderBaseUrl(baseUrl) + '/responses'
    const messages = []
    if (system) messages.push({ role: 'system', content: system })
    if (user) messages.push({ role: 'user', content: user })
    const mapper = createResponsesStreamMapper({ text: (d) => sseWrite({ ok: true, delta: d }) })
    // streamCtrl 与 chat 侧同责：空闲超时后放掉上游连接，否则报了错还泄漏一条 socket
    const streamCtrl = new AbortController()
    let resp
    try {
      resp = await fetchUpstreamWithRetry(url, {
        method: 'POST',
        headers: apiKey
          ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey, Connection: 'close' }
          : { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(buildResponsesBody({ model, messages, temperature: temp, maxTokens, stream: true })),
        signal: linkSignals(streamCtrl.signal, clientSignal),
      }, { isCancelled, label: 'Responses流' })
    } catch (e) {
      sseWrite({ ok: false, error: `上游请求失败: ${e && e.message ? e.message : String(e)}` })
      return true
    }
    if (!resp.ok) {
      const body = await upstreamErrText(resp)
      logUpstreamFailure('单轮流式/responses', modelToProvider(model), model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return true
    }
    const pumped = await pumpResponsesSse(resp, isCancelled, mapper, () => streamCtrl.abort())
    mapper.finish() // 只为把被丢弃的 reasoning 记账落进日志
    if (pumped.error) { sseWrite({ ok: false, error: pumped.error }); return true }
    // 用户中止与 chat 侧一致：收一个干净的 done，不把半截内容当成完成
    sseWrite({ ok: true, done: true })
    return true
  }
  // openai 兼容流 (默认)
  // 同一条归一判据（单点在 provider-models.normalizeProviderBaseUrl），两处各拼一遍迟早漂
  const url = normalizeProviderBaseUrl(baseUrl) + '/chat/completions'
  const messages = []
  if (system) messages.push({ role: 'system', content: system })
  if (user) messages.push({ role: 'user', content: user })
  // P3：这里原来挂的是一条**一次性 120s 总闸**（`setTimeout(() => streamCtrl.abort(), 120000)`），
  // 掐的是「整条流总共多久」而不是「两块数据之间隔多久」⇒ 一条合法的生成长流会被自己的后端
  // 从中间砍断。它当初要治的病（上游挂起 ⇒ SSE 永不结束、前端 isRunning 锁死）由下面
  // 每次读各上一根新弦的空闲读解决，且不再误伤长流。
  // `streamCtrl` 留着不是摆设：它是 fetch 的取消句柄，空闲超时后必须靠它把上游连接放掉，
  // 否则报了错返回而连接还挂着 = 泄漏一条到 Ollama 的 socket。
  const streamCtrl = new AbortController()
  let resp
  try {
    resp = await fetchUpstreamWithRetry(url, {
      method: 'POST',
      // Connection: close — 规避 undici 对 Ollama /v1 的 keep-alive 连接 bug
      headers: apiKey ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey, Connection: 'close' } : { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ model, messages, temperature: temp, stream: true, ...(maxTokens ? { max_tokens: maxTokens } : {}) }),
      // 空闲那根弦与客户端断开合成一个取消句柄：此前只挂 streamCtrl，客户端走了上游照跑
      signal: linkSignals(streamCtrl.signal, clientSignal),
    }, { isCancelled, label: 'LLM流' })
  } catch (e) {
    sseWrite({ ok: false, error: `上游请求失败: ${e && e.message ? e.message : String(e)}` })
    return true
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '')
    sseWrite({ ok: false, error: `上游 HTTP ${resp.status}: ${txt.slice(0, 200)}` })
    return true
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    if (isCancelled()) { sseWrite({ ok: true, done: true }); return true }
    let done: boolean, value: Uint8Array
    try {
      ;({ done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流'))
    } catch (e) {
      // 空闲超时与传输错都从这里说实话：说清是「静默太久」还是「流断了」，并放掉上游连接。
      // 拿一个 `{ok:true, done:true}` 收尾就是让前端以为这一轮正常跑完了（§1.6）。
      streamCtrl.abort()
      const msg = e && e.message ? e.message : String(e)
      sseWrite({ ok: false, error: (e && e.name === 'TimeoutError' ? '上游静默太久：' : '上游流中断：') + msg })
      return true
    }
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (payload === '[DONE]') { sseWrite({ ok: true, done: true }); return true }
      try {
        const parsed = JSON.parse(payload)
        const delta = parsed?.choices?.[0]?.delta?.content || ''
        if (delta) sseWrite({ ok: true, delta })
      } catch (_) { /* ignore malformed */ }
    }
  }
  sseWrite({ ok: true, done: true })
  return true
}

/**
 * 流式 LLM 调用：带工具 + 完整 messages（对齐 dsh 增量契约），逐 delta 上抛，流末汇总 tool_calls/usage/reasoning。
 * 上抛帧：{ok,delta} / {ok,reasoning_delta} / {ok,tool_call_named:{index,id,name}} / {ok,tool_call_args:{index,id,delta}} /
 * {ok,tool_calls,usage,reasoning_content,done} / {ok:false,error}。
 * 工具参数不做 partial 解析（半截 JSON 解析出来只会错）；点名帧只带名字不入参、每槽一次，只为让界面早点出「排队中」；
 * 权威仍是流末 tool_calls，派发只认它。ollama-native 的 tool_calls 整段一次给 ⇒ 那条不发点名帧。
 */
async function streamLlmWithTools(params, sseWrite, isCancelled) {
  const temp = Number(params.temperature) || 0.7
  // 单轮产出预算（调用方可带 max_tokens；不带则认设置里那一格；再不带 = 既有行为不变）
  const maxTokens = outputBudget(params.max_tokens, params.provider || modelToProvider(params.model), params.model)
  const rawMessages = Array.isArray(params.messages) ? params.messages : []
  // 流式这一路也要裁：agent 会话长到超窗的多半就是这一条（非流式那条是工具回环续轮）
  const trim = await trimForLocalLlama(params.model, params.provider || modelToProvider(params.model), rawMessages)
  const messages = trim.messages as any[]
  const tools = Array.isArray(params.tools) && params.tools.length ? params.tools : undefined
  const toolChoice = params.tool_choice || 'auto'
  const system = String((messages.find((m) => m && m.role === 'system') || {}).content || '')
  const lastUser = String(([...messages].reverse().find((m) => m && m.role === 'user') || {}).content || '')
  const emitEnd = async (toolCalls, usage, reasoning) => {
    // ui-50: 上下文用量明细与非流式端点同源（buildContextInfo），失败不影响主流程
    let context
    try { context = await buildContextInfo({ model: params.model, provider: params.provider, system, messages, tools, usage }) } catch (e) { console.warn('[mock] 上下文用量估算失败, 降级为空:', e && e.message) }
    sseWrite({
      ok: true,
      // 裁过就要在界面上说一句 —— 偷偷删历史，用户读到的是「它忘了我说过什么」，
      // 而没有任何一行话说为什么忘（宪法 §1.6：界面不许说谎）
      ...(trim.dropped ? { trimmed: trim.dropped } : {}),
      ...(toolCalls && toolCalls.length ? { tool_calls: toolCalls } : {}),
      ...(usage ? { usage } : {}),
      ...(reasoning ? { reasoning_content: reasoning } : {}),
      ...(context ? { context } : {}),
      done: true,
    })
  }

  // ── demo provider：逐字回放演示回复（无工具语义）────────────────────────
  if (params.shape.api === 'demo') {
    for (const ch of demoReply(system, lastUser)) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return }
      sseWrite({ ok: true, delta: ch })
    }
    sseWrite({ ok: true, done: true })
    return
  }
  if (params.shape.api === 'google') {
    sseWrite({ ok: false, error: 'Gemini 流式尚未实现 (google stub)' })
    return
  }

  // ── Ollama 原生 /api/chat（NDJSON，非 SSE）────────────────────────────
  if (params.shape.api === 'ollama-native') {
    const root = params.baseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '')
    const extras = await ollamaRequestExtras(params.model, params.provider || modelToProvider(params.model)) // P6a
    const resp = await fetchUpstreamWithRetry(root + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withOllamaExtras({
        model: params.model, messages: toOllamaMessages(messages), stream: true, options: { temperature: temp, ...(maxTokens ? { num_predict: maxTokens } : {}) },
        ...(tools ? { tools } : {}),
      }, extras)),
      signal: params.signal,
    }, { isCancelled, label: '工具流/Ollama' })
    if (!resp.ok) {
      // platform-08-2: 工具循环的流式上游失败必须带原因 —— 实测「Agent 不调工具」时前端
      // 只收到「上游 HTTP 500」，真实原因是 Ollama 的 Jinja 模板异常（无 user 消息）。
      const body = await upstreamErrText(resp)
      logUpstreamFailure('工具流式/ollama', params.provider || modelToProvider(params.model), params.model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let reasoning = ''
    let toolCalls
    let usage
    while (true) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return }
      const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const t = line.trim()
        if (!t) continue
        let p
        try { p = JSON.parse(t) } catch { continue }
        const msg = p.message || {}
        const rc = msg.thinking || ''
        if (rc) { reasoning += rc; sseWrite({ ok: true, reasoning_delta: rc }) }
        if (msg.content) sseWrite({ ok: true, delta: msg.content })
        // Ollama 只在**整段 tool_calls 收齐**后一次性给出（无增量分片）
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) toolCalls = normalizeToolCalls(msg.tool_calls, 'ocall')
        if (p.prompt_eval_count != null || p.eval_count != null) {
          usage = { prompt_tokens: p.prompt_eval_count, completion_tokens: p.eval_count }
        }
      }
    }
    await emitEnd(toolCalls, usage, reasoning)
    return
  }

  // ── Anthropic /messages（SSE）─────────────────────────────────────────
  if (params.shape.api === 'anthropic') {
    const url = normalizeProviderBaseUrl(params.baseUrl) + '/messages'
    const anthTools = toAnthropicTools(tools)
    const resp = await fetchUpstreamWithRetry(url, {
      method: 'POST',
      headers: params.apiKey
        ? { 'Content-Type': 'application/json', 'x-api-key': params.apiKey, 'anthropic-version': '2023-06-01' }
        : { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: params.model, max_tokens: maxTokens ?? 8192, stream: true,
        system: system || undefined,
        messages: toAnthropicMessages(messages),
        ...(anthTools ? { tools: anthTools } : {}),
      }),
      signal: params.signal,
    }, { isCancelled, label: '工具流/Anthropic' })
    if (!resp.ok) {
      const body = await upstreamErrText(resp)
      logUpstreamFailure('工具流式/anthropic', params.provider || 'anthropic', params.model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let reasoning = ''
    let usage
    const acc = [] // { id, name, args }
    let cur = null
    while (true) {
      if (isCancelled()) { sseWrite({ ok: true, done: true }); return }
      const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const payload = t.slice(5).trim()
        if (!payload) continue
        let p
        try { p = JSON.parse(payload) } catch { continue }
        if (p.type === 'content_block_start' && p.content_block && p.content_block.type === 'tool_use') {
          cur = { id: String(p.content_block.id || `toolu_${acc.length}`), name: String(p.content_block.name || ''), args: '' }
          acc.push(cur)
          // Anthropic 在块起始就把整名给全（无增量拼写）⇒ 这正是「比流末早十几秒」的那个时刻，
          // 与 OpenAI 分支同一帧同一条口径：只报名字，参数等整段收齐（input_json_delta 只累计不解析）。
          if (cur.name) sseWrite({ ok: true, tool_call_named: { index: acc.length - 1, id: cur.id, name: cur.name } })
        } else if (p.type === 'content_block_delta' && p.delta) {
          if (p.delta.type === 'text_delta' && p.delta.text) sseWrite({ ok: true, delta: p.delta.text })
          else if (p.delta.type === 'thinking_delta' && p.delta.thinking) {
            reasoning += p.delta.thinking
            sseWrite({ ok: true, reasoning_delta: p.delta.thinking })
          } else if (p.delta.type === 'input_json_delta' && cur) {
            cur.args += String(p.delta.partial_json || '')
            if (p.delta.partial_json) {
              sseWrite({ ok: true, tool_call_args: { index: acc.length - 1, id: cur.id, delta: String(p.delta.partial_json) } })
            }
          }
        } else if (p.type === 'message_delta' && p.usage) {
          usage = { prompt_tokens: p.usage.input_tokens, completion_tokens: p.usage.output_tokens }
        } else if (p.type === 'error') {
          sseWrite({ ok: false, error: `上游错误：${(p.error && p.error.message) || 'unknown'}` })
          return
        }
      }
    }
    const toolCalls = acc.length
      ? acc.map((a) => ({ id: a.id, type: 'function', function: { name: a.name, arguments: a.args || '{}' } }))
      : undefined
    await emitEnd(toolCalls, usage, reasoning)
    return
  }

  // ── OpenAI Responses /responses（SSE，具名事件）────────────────────────
  if (params.shape.api === 'openai-responses') {
    const url = normalizeProviderBaseUrl(params.baseUrl) + '/responses'
    const mapper = createResponsesStreamMapper({
      text: (d) => sseWrite({ ok: true, delta: d }),
      // 名字一到就先报（界面据此提前画「排队中」）；参数**不随增量发**，等 item done
      toolNamed: (index, id, name) => sseWrite({ ok: true, tool_call_named: { index, id, name } }),
      toolArgs: (index, id, args) => sseWrite({ ok: true, tool_call_args: { index, id, delta: args } }),
      warn: (m) => console.warn(m),
    })
    const streamCtrl = new AbortController()
    let resp
    try {
      resp = await fetchUpstreamWithRetry(url, {
        method: 'POST',
        headers: params.apiKey
          ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + params.apiKey, Connection: 'close' }
          : { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(buildResponsesBody({
          model: params.model,
          messages,
          tools,
          toolChoice,
          temperature: temp,
          maxTokens,
          stream: true,
        })),
        signal: linkSignals(streamCtrl.signal, params.signal),
      }, { isCancelled, label: '工具流/Responses' })
    } catch (e) {
      sseWrite({ ok: false, error: `上游请求失败: ${e && e.message ? e.message : String(e)}` })
      return
    }
    if (!resp.ok) {
      const body = await upstreamErrText(resp)
      logUpstreamFailure('工具流式/responses', params.provider || modelToProvider(params.model), params.model, resp, body)
      sseWrite({ ok: false, error: `上游 HTTP ${resp.status}${body ? `：${body}` : ''}` })
      return
    }
    const pumped = await pumpResponsesSse(resp, isCancelled, mapper, () => streamCtrl.abort())
    const outcome = mapper.finish()
    if (pumped.error) {
      // 断流：只报错，不把未成形的工具调用交出去（半截 JSON 派发出去只会错）
      sseWrite({ ok: false, error: pumped.error })
      return
    }
    if (pumped.cancelled) {
      // 与 chat 侧一致：用户中止就干净收尾，不带 tool_calls
      sseWrite({ ok: true, done: true })
      return
    }
    await emitEnd(outcome.toolCalls, outcome.usage, '')
    return
  }

  // ── OpenAI 兼容 /chat/completions（SSE，默认）─────────────────────────
  const url = normalizeProviderBaseUrl(params.baseUrl) + '/chat/completions'
  // P6a：这一条是**对话主路径**。扩展字段只发给本机 Ollama，且被 4xx 拒时去掉再问一次
  // —— 在线那几位（DeepSeek / 自建 OpenAI 兼容）的请求形状一字不变。
  const oaiInit = {
    method: 'POST',
    headers: params.apiKey
      ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + params.apiKey, Connection: 'close' }
      : { 'Content-Type': 'application/json', Connection: 'close' },
    signal: params.signal,
  }
  const bodyObj: any = {
    model: params.model, messages, temperature: temp, stream: true,
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
    // 让上游在末帧给出真实 usage（OpenAI 兼容端点支持；不支持的会被忽略）
    stream_options: { include_usage: true },
    ...(tools ? { tools, tool_choice: toolChoice } : {}),
    ...(params.thinking !== undefined ? { thinking: Boolean(params.thinking) } : {}),
  }
  const resp = await sendWithExtrasDowngrade(
    (obj) => fetchUpstreamWithRetry(url, { ...oaiInit, body: JSON.stringify(obj) }, { isCancelled, label: '工具流' }),
    bodyObj,
    isOllamaEndpoint({ base_url: params.baseUrl, api: params.shape && params.shape.api })
      ? await ollamaRequestExtras(params.model, params.provider || modelToProvider(params.model))
      : null,
    '工具流/兼容口',
  )
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '')
    sseWrite({ ok: false, error: `上游 HTTP ${resp.status}: ${txt.slice(0, 200)}` })
    return
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let reasoning = ''
  let usage
  const acc = [] // 按 index 归并 tool_calls 增量分片
  const namedOnce = new Set<number>() // 已发过「点名」帧的槽位（每个只发一次）
  while (true) {
    if (isCancelled()) { sseWrite({ ok: true, done: true }); return }
    const { done, value } = await readWithIdle(reader, UPSTREAM_IDLE_MS, 'LLM流')
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const line of lines) {
      const t = line.trim()
      if (!t.startsWith('data:')) continue
      const payload = t.slice(5).trim()
      if (payload === '[DONE]') { await emitEnd(acc.length ? acc.map((a) => ({ id: a.id, type: 'function', function: { name: a.name, arguments: a.args || '{}' } })) : undefined, usage, reasoning); return }
      let p
      try { p = JSON.parse(payload) } catch { continue }
      if (p.usage) usage = p.usage
      const choice = (p.choices || [])[0]
      if (!choice) continue
      const d = choice.delta || {}
      if (d.reasoning_content) { reasoning += d.reasoning_content; sseWrite({ ok: true, reasoning_delta: d.reasoning_content }) }
      if (d.content) sseWrite({ ok: true, delta: d.content })
      if (Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          const idx = Number(tc.index) || 0
          if (!acc[idx]) acc[idx] = { id: String(tc.id || `ocall_${idx}`), name: '', args: '' }
          if (tc.id) acc[idx].id = String(tc.id)
          if (tc.function && tc.function.name) acc[idx].name += String(tc.function.name)
          if (tc.function && tc.function.arguments) {
            acc[idx].args += String(tc.function.arguments)
            // 参数增量逐字转发（dsh 的 argumentsDelta）：本仓**仍然不解析半截 JSON** ——
            // 这一帧带的是一段原始文本片段，界面把它接长显示；能不能解成对象是收齐之后的事。
            sseWrite({ ok: true, tool_call_args: { index: idx, id: acc[idx].id, delta: String(tc.function.arguments) } })
          }
          if (!namedOnce.has(idx) && acc[idx].name) {
            namedOnce.add(idx)
            sseWrite({ ok: true, tool_call_named: { index: idx, id: acc[idx].id, name: acc[idx].name } })
          }
        }
      }
    }
  }
  await emitEnd(acc.length ? acc.map((a) => ({ id: a.id, type: 'function', function: { name: a.name, arguments: a.args || '{}' } })) : undefined, usage, reasoning)
}

// 流式 LLM 调用: 有 API key 时透传上游 SSE, 无 key 时模拟逐字输出
// sseWrite(obj) — 每次调用发一个 SSE data 事件
//   { ok: true, delta: "片段" }   — 追加内容
//   { ok: true, done: true }      — 流结束
//   { ok: false, error: "..." }   — 出错
async function streamLlm(inputs, sseWrite, opts = {}) {
  const isCancelled = (opts && opts.isCancelled) || (() => false)
  const model = await pickDefaultModel(inputs.model)
  // P6h：同 execLlm —— 没有可选模型时如实中止这一条流（错误帧），不演一场「开始了」的假动作。
  if (!model) { sseWrite({ ok: false, error: noModelSelectedText(), done: true }); return }
  const system = inputs.system_prompt || '你是一个有用的助手。'
  const user = inputs.user_prompt || ''
  const temperature = inputs.temperature != null ? inputs.temperature : '0.7'

  // 先发一个 start 事件
  sseWrite({ ok: true, event: 'start', model })

  // 尝试真实流式 (AB.1.1: 按 provider.api 协议分发)
  const { baseUrl, provider } = resolveLlmEndpoint(model, inputs.provider)
  const stored = providersStore[provider]
  const apiKey = (stored && stored.api_key) || process.env.LLM_API_KEY
  const optional = (stored || providerPresets[provider])?.auth_type === 'optional'

  if (apiKey || optional) {
    const shape = pickLlmCallShape(stored || providerPresets[provider])
    if (shape.warn) console.warn(`[mock] 未知 API 协议 "${shape.unknown}", 回退 OpenAI 兼容 (Bogus API, fallback)`)
    try {
      const handled = await streamRealByApi(shape, baseUrl, model, system, user, temperature, apiKey, sseWrite, isCancelled, opts.signal, resolveMaxTokens(inputs.max_tokens))
      if (handled) return
      // google stub (handled=false) → 显式错误, 不再模拟流式 (quality-03 去假)
      sseWrite({ ok: false, error: 'Gemini 流式尚未实现 (google stub)' })
      return
    } catch (e) {
      console.error('[mock] 流式 LLM 调用异常:', e && e.message)
      sseWrite({ ok: false, error: `流式 LLM 调用失败: ${e && e.message || e}` })
      return
    }
  }

  // quality-03 V1 去假: 无 apiKey 且非 optional → 显式错误(不再生成假流式片段)
  sseWrite({ ok: false, error: `流式 LLM 未配置 api_key: provider=${provider}, model=${model}。请到设置→模型服务配置有效 provider。` })
}

  const rt = { modelToProvider, discoverOllamaModels, pickDefaultModel, resolveLlmEndpoint, execLlm, streamLlmWithTools, streamLlm, contextLimitOf, contextLimitForCrop }
  lastLlmRuntime = rt
  return rt
}

/**
 * 设置一保存就让窗口读数作废。缓存里存的不是设置，是「引擎那一次怎么答的」那一次探测；
 * 而设置文件是唯一真相 —— 用户 2026-10-23 的原话：「这些设置不能不要缓存吗？数据不是存在本地设置里吗」。
 * 做法不是删掉缓存（那会让每一轮都多打一次探测），而是**保存那一刻让它失效**（见 routes-desk 的 PUT /api/config）。
 */
export function clearContextLimitCache(): void {
  _ctxLimitCache.clear()
}
