// @ts-nocheck
/**
 * routes-llm.ts — 工具执行 / LLM 调用 / Python / SSE 流式 路由 (mock/server.ts handle 链拆出)
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 机械变换: 1) return send( → return rsend(;
 * 2) 分支顶层裸 `return` (异步自发响应后终止 handle) → `return true`;
 *    闭包内 6+ 空格缩进的 return 原样保留。
 * 尾段原有「助理级知识库 (scope=agent)」兜底分支, 2026-09-28 接管实测确认它遮蔽了
 * routes-knowledge.ts 的权威实现 (形状退化 + 空私有库回落整库), 已删除 —— 知识库域只此一家。
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import pathMod from 'node:path'
import { createAgentTools } from '../../agent/core/agent-tools.ts'
import { decideToolCall, isExternalToolCall, parseToolsAllow, APP_LOOP_VIA } from '../../tool/core/tool-perms.ts'
// 应用自己的聊天循环已在 agent-loop 里跑过同一对点（请求带 via=app-chat-loop），此处不再跑第二遍。
import { postToolPayload, preToolPayload } from '../../skill/core/skill-hook-protocol.ts'
import { hooksConfigSnapshot, runHookPoint } from '../../skill/core/skill-hook-runtime.ts'
// 工具协作式截止的判据与执行件（本文件是 HTTP 工具面，agent-loop 是会话面 ——
// 两个面共读同一处，不各写一份超时）。⚠ 本文件带 `@ts-nocheck`，**漏 import 类型闸看不见**，
// 所以「用了这四个符号就必须 import 它」被写成锁（tool-deadline ⑤-4）。
import { deadlineOf, deadlineSignal, toolTimeoutText, withToolDeadline } from '../../tool/core/tool-registry.ts'
import { pickLlmCallShape } from '../../llm/core/llm-protocols.ts'
// P6h：「没有可选模型」那句话只有一个写法（与 llm-runtime 的三个入口共读 llm-shape 单点）
import { noModelSelectedText } from '../../llm/core/llm-shape.ts'
// 心跳间隔与两处空闲阈值同住一片叶子 —— 「多久没动静算死了」和「多久该喊一声我还活着」
// 是同一把尺子的两面，分在两个文件里迟早一个改了另一个忘。
import { SSE_HEARTBEAT_MS } from '../../../src/core-stream-liveness-policy.ts'
import { injectMemorySection } from '../../memory/core/memory-assembly.ts'
// 终止原因与错误分类是**数据**（不是一行待解析的人话）；判据住在这一片叶子，
// 前端还原帧的时候读的是同一份词表（两边各写一套分类迟早不一样）。
import { decorateFrame, describeLlmFailure, llmErrorKind, statusInText } from '../../llm/core/llm-error-data.ts'
// 接管视图单点：改名后的显示名从这里盖，推送里不许再出现裸 viewOf 的旧名
import { viewTakeover } from '../../takeover/core/takeover-registry.ts'
// （2026-11-01）：聊天域治理段 —— /api/agent/tool 是全部工作工具的唯一执行点，
// 闸与账放这里 = 双宿主一份实现（§1.6）；TaskMonitor「待人工」节吃本模块的 GET 端点。
import {
  chatActionsStore, chatGovernanceLedger, chatToolActionKey,
  enqueueChatToolAction, governanceSummary, patchChatActionStage, sweepChatGovernanceExpired,
} from '../../chat/core/chat-governance.ts'
// 阶段派生只有一份纯函数（lib/chat-governance.ts），路由只调用不建表
import { deriveChatActionStage } from '../../chat/core/chat-governance-policy.ts'
// M2 压缩摘要走 M3 的 mid 档（吸收 EvoX summaryModel.router_tier）
import { isPlaceholderModelName } from '../../llm/core/llm-model-roles.ts'
// C1 Auto 选模档：model=Auto 时由壳路由到当前可用模型，并在响应头/SSE 首帧回报实际模型
import { isAutoModelName } from '../../llm/core/llm-auto-model.ts'
// P1-10 插件工具：已启用插件的 HTTP 工具声明 → /api/agent/tools 发现 + /api/agent/tool 执行
import { makePluginAgentTool } from '../../../src/core-plugin-tools.ts'
import { loadRouterConfig } from './routes-router-config.ts'
import { modelForTier } from './routes-router-tier.ts'
// 待授权超时下界复用 approval.ts 那一处判据（全仓不各写一份「30 分钟」）。
import { DEFAULT_APPROVAL_TIMEOUT_MS } from '../../takeover/core/takeover-approval.ts'
// dev-env（对齐 TraeCode 开发环境）：/api/exec/python 执行面读设置页选择 —— 解析纯函数 +
// 盘上镜像读法都取单点实现（handleLlmRoutes 是同步路由，必须同步读盘）
import { parseDevEnvDoc } from '../../../src/dev-env-store.ts'
import { USER_SETTINGS_FILE, PRIVATE_ROOT, SESSIONS_ROOT } from '../../../src/core-runtime-data.ts'
import { sessionFileNameOf } from '../../session/core/session-sessions-store.ts'
import { resolveToolCwd } from '../../tool/core/tool-cwd.ts'
import { loadUserSettings } from '../../../src/core-settings-store.ts'
// 操作条与工作流胶囊圆点轮询同一个读口（GET /api/run/activity），不另开推送通道。
import { setAssistantActivity } from '../../agent/core/agent-assistant-activity.ts'
import { assignTakeoverTones, takeoverControllerKey } from '../../takeover/core/takeover.ts'
/** LLM/工具执行域路由; 命中并已发送响应返回 true */
/**
 * 工具返回值 → HTTP 响应字段（2026-09-28 补 `structured`）。
 *
 * 为什么要有结构位：外部控制者拿到的历来只有一句人话 —— `subagent_job` 的返回是
 * 「子代理已启动 job_id=job_xxx（描述）。用 job_output(job_id="job_xxx", wait=true) …」，
 * 想拿任务号只能**正则人话**。我自己就在这条上摔过一次（`\\S+` 把紧跟其后的全宽括号一起
 * 吞掉，75 次轮询全打在「未知任务」上 —— 而端点的报错一直是对的）。
 * 人话保留（给人看的），结构位另给一件（给程序读的）：工具想被程序驱动就声明
 * `__structured`，本函数只负责透传，不在这里编第二套字段语义。
 */
export function packToolResult(out: unknown): { text: string; structured?: unknown; ok?: boolean } {
  const o = out as { __text?: unknown; __structured?: unknown; __ok?: unknown } | null
  const text =
    o && typeof o === 'object' && typeof o.__text === 'string' ? o.__text : JSON.stringify(o ?? null)
  const structured = o && typeof o === 'object' ? o.__structured : undefined
  // ok:true（工具没抛错嘛），控制器于是把「没输出」读成「跑完了但没产出」——§1.6。
  // 只在显式 `__ok: false` 时改写；非零退出码不算失败（那是 bash 自己声明的语义）。
  const selfFailed = !!o && typeof o === 'object' && o.__ok === false
  // 结构位必须是**普通对象**：数组/字符串一律不透传，否则客户端按字段名读会读到 undefined，
  // 而"字段读不到"比"没有结构位"更难查
  const shaped = structured && typeof structured === 'object' && !Array.isArray(structured)
  const base = shaped ? { text, structured } : { text }
  return selfFailed ? { ...base, ok: false } : base
}

/**
 * 技能注入取证（任务 D2）：把「技能正文拼进 system 尾部」这件事变成可读的证据行。
 *
 * 为什么记在这里：本文件的 `/api/agent/llm` 与 `/api/agent/llm/stream` 是前端所有 LLM 请求的
 * **唯一入口**，`system_prompt` 与 `messages[role=system]` 在这里是**原样**的（拼装发生在
 * call-llm.ts，之后没有再加工）。两条腿都覆盖：无工具走 `system_prompt`，工具循环走 `messages[0]`。
 *
 * 只记「技能名 + 正文长度 + 注入位置」，**不记正文**（模板里可能有用户私有内容）。
 * 读法：后端终端日志 grep `[skill-inject]`；同一事实可在请求体里复核（system 尾部即
 * `【技能 名】\n正文`，与 call-llm.ts 的拼装格式同形）。
 */
export function skillInjectionEvidence(body) {
  const parts = []
  const scan = (raw, where) => {
    const text = typeof raw === 'string' ? raw : ''
    if (!text) return
    // 只认「整行就是技能标题」的那种（正文里偶发提到 `【技能 x】` 不算一段）
    const re = /^【技能 ([^】\n]+)】$/gm
    const found = []
    let m
    while ((m = re.exec(text))) {
      const lineStart = m.index
      const lineEnd = m.index + m[0].length
      found.push({ name: m[1], lineStart, bodyStart: lineEnd + (text[lineEnd] === '\n' ? 1 : 0) })
    }
    if (!found.length) return
    const names = []
    const lens = []
    found.forEach((f, i) => {
      const bodyEnd = i + 1 < found.length ? found[i + 1].lineStart : text.length
      names.push(f.name)
      lens.push(text.slice(f.bodyStart, bodyEnd).trim().length)
    })
    parts.push(`names=${names.join(',')} lens=${lens.join(',')} at=${where} total=${text.length}`)
  }
  scan(body && body.system_prompt, 'system_prompt')
  const messages = Array.isArray(body && body.messages) ? body.messages : []
  messages.forEach((msg, i) => {
    if (msg && msg.role === 'system') scan(msg.content, `messages[${i}].content`)
  })
  return parts.join(' | ')
}

/** 有一条技能段就写一行（不含正文）；没有技能段的请求保持安静 */
function logSkillInjection(body) {
  const evidence = skillInjectionEvidence(body)
  if (evidence) console.log(`[skill-inject] ${evidence}`)
}

/**
 * P0-1 工具调用幂等重放缓存（仅当调用方显式带 `idempotencyKey` 时启用）：
 * 重连/超时后同一 key + 同工具同参数的重试直接回放上次终态结果，不重复执行命令副作用。
 * 5 分钟 TTL、上限 200 条；不同工具/参数共用 key 视为冲突不合用（各自执行）。
 */
const toolIdemCache = new Map<string, { at: number; sig: string; result: Record<string, unknown> }>()
const TOOL_IDEM_TTL_MS = 5 * 60 * 1000
const TOOL_IDEM_MAX = 200
function toolIdemGet(key: string, sig: string): Record<string, unknown> | null {
  if (!key) return null
  const hit = toolIdemCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > TOOL_IDEM_TTL_MS) { toolIdemCache.delete(key); return null }
  if (hit.sig !== sig) return null
  return hit.result
}
function toolIdemPut(key: string, sig: string, result: Record<string, unknown>): void {
  if (!key) return
  toolIdemCache.set(key, { at: Date.now(), sig, result })
  if (toolIdemCache.size <= TOOL_IDEM_MAX) return
  for (const [k, v] of toolIdemCache) if (Date.now() - v.at > TOOL_IDEM_TTL_MS) toolIdemCache.delete(k)
  while (toolIdemCache.size > TOOL_IDEM_MAX) {
    const first = toolIdemCache.keys().next().value
    if (first === undefined) break
    toolIdemCache.delete(first)
  }
}

export function handleLlmRoutes(ctx) {
  const { method, path, q, res, send, json, providersStore, providerPresets, execLlm, pickDefaultModel, resolveLlmEndpoint, streamLlmWithTools, streamLlm, agentConfigs, GLOBAL_SKILL_ROOT, takeovers, broadcastTakeover, broadcastNodeAgentOp, resolveAutoModel, pluginTools, mcpTools, mcpExecute } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---- ：治理账读数（TaskMonitor「待人工」节的 HTTP 生产者；task-monitor-sections
  // 的架构是「没有 HTTP 生产者的节不许存在」⇒ 账在隐私根，端点回概览与最近行）----
  if (method === 'GET' && path === '/api/agent/governance') {
    return rsend(res, 200, governanceSummary())
  }

  // ---- P1-10 工具发现：内置工具 + 已启用插件声明的 HTTP 工具（禁用/卸载即时消失）----
  if (method === 'GET' && path === '/api/agent/tools') {
    const builtin = createAgentTools()
    const builtinNames = new Set(builtin.map((t: { name?: string }) => String(t.name || '')))
    const decls = typeof pluginTools === 'function' ? pluginTools() : []
    const pluginList = decls
      .filter((d: { name?: string }) => !builtinNames.has(String(d.name || '')))
      .map((d: Record<string, unknown>) => ({
        name: String(d.name || ''), description: String(d.description || ''),
        parameters: d.parameters || { type: 'object', properties: {} },
        source: { type: 'plugin', id: String(d.pluginId || 'plugin'), ...(d.pluginName ? { pluginName: String(d.pluginName) } : {}) },
      }))
    const mcpDecls = typeof mcpTools === 'function' ? mcpTools() : []
    const takenNames = new Set([...builtinNames, ...pluginList.map((p) => p.name)])
    const mcpList = mcpDecls
      .filter((d: { name?: string }) => !takenNames.has(String(d.name || '')))
      .map((d: Record<string, unknown>) => ({
        name: String(d.name || ''), description: String(d.description || ''),
        parameters: d.parameters || { type: 'object', properties: {} },
        source: { type: 'mcp', id: String(d.serverId || 'mcp'), server: String(d.serverName || d.serverId || 'mcp'), tool: String(d.rawName || '') },
      }))
    return rsend(res, 200, [
      ...builtin.map((t: Record<string, unknown>) => ({
        name: String(t.name || ''), description: String(t.description || ''),
        parameters: t.parameters || t.inputSchema || { type: 'object', properties: {} },
        source: { type: 'builtin' },
      })),
      ...pluginList,
      ...mcpList,
    ])
  }

  // ---- 工具执行（：LLM 工具循环的**唯一执行点**，Node 侧真实执行）----
  // 请求体 { name, args, cwd?, perms?, sessionId? }
  // 响应   成功 { ok:true, text, ms } / 失败 { ok:false, error, ms }（HTTP 恒 200，
  // 前端据 ok 抛错 → agent-loop 转 isError 回灌给模型，与本地执行的错误语义一致）
  if (method === 'POST' && path === '/api/agent/tool') {
    const name = String((json && json.name) || '')
    const args = (json && json.args) || {}
    const perms = (json && json.perms) || undefined
    // P0-1：重连/超时重试幂等（显式 idempotencyKey）——命中直接回放终态，不重复执行
    const idemKey = typeof (json && (json.idempotencyKey ?? json.request_id)) === 'string'
      ? String(json.idempotencyKey ?? json.request_id).trim().slice(0, 160) : ''
    const idemSig = `${name}|${(() => { try { return JSON.stringify(args ?? null).slice(0, 4000) } catch { return '[unserializable]' } })()}`
    const idemHit = toolIdemGet(idemKey, idemSig)
    if (idemHit) return rsend(res, 200, { ...idemHit, idempotent_replay: true })
    // 「完全权限」档（perms.fullAccess）→ 不下发 cwd，工具不再受工作目录限制
    // （对齐 dsh danger-full-access；其余档位以用户工作区 ~/.aziya 为默认沙箱根）
    // ⚠ 解除沙箱必须是**显式**的：旧写法在「既没传 cwd 又没传 fullAccess」时也回 undefined，
    // write 直接在本机 Temp 落了个文件）。缺省一律锚定用户工作区（与装机同一格）。
    const fullAccess = perms && (perms as { fullAccess?: boolean }).fullAccess === true
    const sessionId = (json && json.sessionId) || undefined
    // 接管/外部工具面缺省沙箱根 = 会话自己的 cwd（data/sessions/<sid>.json 里的那一格）。
    const sessionCwd = (() => {
      if (!sessionId) return ''
      try {
        const doc = JSON.parse(fs.readFileSync(pathMod.join(SESSIONS_ROOT, sessionFileNameOf(String(sessionId))), 'utf-8'))
        return String(doc?.cwd || '').trim()
      } catch { return '' }
    })()
    const cwd = resolveToolCwd({ requested: json && json.cwd, sessionCwd, privateRoot: PRIVATE_ROOT, fullAccess })
    // 会话绑定助手 id（档案类工具定靶；模型参数无法覆盖此值）
    const agentId = (json && json.agentId) || undefined
    const t0 = Date.now()
    // 目标：控制者每调一件工具，被接管助手的对话框里自动出现一张卡（running → success/failed），
    // 不用控制器再手动 POST /takeover/reply 去 mirror（手动 mirror 实测踩过：同回合连发会
    // 被前端 upsertTakeoverTurn 收进同一条且 thinking 互相覆盖）。
    // 开关：只在「该助手正被接管」**且**「控制器显式给了 sessionId」时镜像。
    // 不给 sessionId 一律静默 —— 否则控制者每调一件就往某个对话框塞一条，噪音比价值大；
    // 且出件箱有上限，高频调用会撞 droppedCount（现网已见 wq-apprentice dropped=18）。
    const mirrorOn = (): boolean => {
      if (!takeovers || !agentId || !sessionId) return false
      try { return !!takeovers.isTaken(String(agentId)) } catch { return false }
    }
    // 同一次调用的两段（running → 终态）必须共用**同一个 callId**：
    // 前端 upsertTakeoverTurn 按 id 原地覆盖，两张卡才不会在屏上各说一句。
    const callId = `tk-${String(agentId || 'x').slice(0, 20)}-${t0}-${String(Math.random()).slice(2, 7)}`.slice(0, 64)
    const brief = (v: unknown, max = 1200): string => {
      try { return String(v ?? '').slice(0, max) } catch { return '' }
    }
    // details 必须是 {input,output,error} 对象：传字符串会被归一成 {}（详情全丢，2026-09-29 实测）
    // 控制器可在调工具时顺带把「这一步在想什么」传进来，与本次工具卡进**同一条 process**
    // （同一回合 = 思考 + 卡片，符合前端合并语义）。THINKING_MAX=8000，此处先夹一道。
    const mirrorThinking = (json && typeof json.thinking === 'string' && json.thinking.trim())
      ? json.thinking.trim().slice(0, 8000) : ''
    /**
     * 这次调用在后端这边的**派发时刻**。为什么要镜像里自己盖：外部控制者上报的
     * 形状里只有 duration 一个数，而进行中的那张卡片要靠 `startedAt` 走秒（未接管那边是
     * 内核 `liveStartedAt` 给的）。没有它，这条正在跑的调用在界面上既说不出什么时候开始、
     * 也不能显示已经等了多久 —— 而它其实是**我们这台后端**在跑，实测时刻就在手边。
     * running 那一段盖章，终态那一段沿用同一个值（两张卡本来就是同一张）。
     */
    let mirrorStartedAt = 0
    const mirrorCall = (status: 'preparing' | 'running' | 'success' | 'failed' | 'stopped', ms?: number, det?: { input?: string; output?: string; error?: string }, thinking?: string) => {
      if (!mirrorOn()) return
      if (status === 'preparing' || status === 'running') {
        if (!mirrorStartedAt) mirrorStartedAt = Date.now()
      }
      try {
        const r = takeovers.enqueueOutbound(String(agentId), {
          sessionId: String(sessionId),
          kind: 'process',
          tool: name,
          ...(thinking ? { thinking } : {}),
          toolCalls: [{
            id: callId,
            name: String(name).slice(0, 64),
            status,
            ...(typeof ms === 'number' ? { duration: ms } : {}),
            ...(mirrorStartedAt ? { startedAt: mirrorStartedAt } : {}),
            ...(det ? { details: det } : {}),
          }],
        })
        if (!r.ok) console.warn(`[mock] 接管 mirror 未入箱（不影响工具执行）: ${r.reason}`)
        else if (typeof broadcastTakeover === 'function') broadcastTakeover(String(agentId), viewTakeover(takeovers, String(agentId)), { hasOutbound: true })
      } catch (e) {
        console.warn(`[mock] 接管 mirror 异常（不影响工具执行）: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    const mcpAgentTools = (typeof mcpTools === 'function' ? mcpTools() : []).map((d: Record<string, unknown>) => ({
      name: String(d.name || ''),
      description: String(d.description || ''),
      parameters: d.parameters || { type: 'object', properties: {} },
      dangerous: d.dangerous !== false,
      requiresNetwork: true,
      deadlineMs: Number(d.timeoutMs) > 0 ? Number(d.timeoutMs) : undefined,
      mcpSource: { type: 'mcp' as const, id: String(d.serverId || 'mcp'), server: String(d.serverName || d.serverId || 'mcp'), tool: String(d.rawName || '') },
      async execute(args: Record<string, unknown>, callCtx?: { signal?: AbortSignal; callDeadlineAt?: number }): Promise<string> {
        if (typeof mcpExecute !== 'function') throw new Error(`MCP 执行器未接入（工具 ${String(d.name || '')}）`)
        const remain = callCtx?.callDeadlineAt ? Math.max(500, callCtx.callDeadlineAt - Date.now()) : undefined
        return mcpExecute(String(d.name || ''), args, { signal: callCtx?.signal, timeoutMs: remain })
      },
    }))
    const tools = [
      ...createAgentTools(),
      ...(typeof pluginTools === 'function' ? pluginTools().map(makePluginAgentTool) : []),
      ...mcpAgentTools,
    ]
    // 会话侧前台注入件（runner 是拿父会话模型通道的闭包，HTTP 面起不来）。外部控制者要的
    // 后台委派已改名 `subagent_job`。照旧名打过来必须如实说"这里没有这件、那件叫什么"，
    // 而不是含糊的「未知工具」—— 手册抄旧名时，一句指路能省掉一整轮排查。
    if (name === 'subagent') {
      return rsend(res, 200, {
        ok: false,
        error: '`subagent` 是会话侧前台件（由父会话的模型循环执行），HTTP 工具面没有这件',
        hint: '外部控制者请用 `subagent_job`（立即返回 job_id）+ `job_output(job_id, wait=true)` 取结论',
      })
    }
    const tool = tools.find((t) => t.name === name)
    if (!tool) {
      return rsend(res, 200, { ok: false, error: `未知工具 "${name}"（可用: ${tools.map((t) => t.name).join(', ')}）` })
    }
    /**
     * 危险工具双维闸（2026-09-27 实战复测后收紧）：
     *  ① 档案白名单 `tools.allow` —— **从服务端内存档案读，不吃请求体**（请求体里什么都能填）；
     *  ② 会话批准 `perms.allowTools` —— 界面上那个批准开关，语义照旧。
     * 判定唯一源 = `runtime/agent/tool-perms.ts`（与前端 agent-loop 同一函数，不各写一套）。
     * 注：这不是凭据分档（本后端只有一把 token，§2.12）；它把「body 里塞个 true」变成「必须先改这位
     * 助手的档案」—— 可审计、要显式操作，真边界等凭据/角色那一笔。
     */
    const allowOf = (): string[] | null => {
      const id = String(agentId || '')
      if (!id || !agentConfigs) return null // 没绑定助手 ⇒ 白名单维度不限制（会话批准仍然必需）
      return parseToolsAllow((agentConfigs[id] || {}).tools?.allow).allow
    }
    // 是数组（含空）⇒ 只许加载清单内的技能；未绑定/无档案 ⇒ undefined（skill-tool 兼容存量不限制）。
    const permittedSkillsOf = (): string[] | undefined => {
      const id = String(agentId || '')
      if (!id || !agentConfigs) return undefined
      const en = (agentConfigs[id] || {}).skills?.enabled
      return Array.isArray(en) ? (en as string[]) : undefined
    }
    const dangerous = (tool as { dangerous?: boolean }).dangerous === true
    const gate = decideToolCall({
      name,
      dangerous,
      browserControl: (tool as { browserControl?: boolean }).browserControl === true,
      requiresNetwork: (tool as { requiresNetwork?: boolean }).requiresNetwork === true,
      sessionApproved: perms && (perms as { allowTools?: boolean }).allowTools,
      networkApproved: perms && (perms as { allowNetwork?: boolean }).allowNetwork,
      allow: allowOf(),
      // 身份维度：危险件必须能指出「以谁的身份」——省略 agentId / 伪称不存在的 id
      // 都算 identityOk:false（只读件无外部副作用，不查身份）。「借没配白名单的真助手 id」
      // 仍在（那是 默认「未设=不限」的策略，fail-closed 翻转另裁）。
      identityOk: !dangerous || (!!agentId && !!agentConfigs && !!agentConfigs[String(agentId)]),
      // 原注释写的是「会话内循环走 agent-loop.ts、压根不经过这里」—— **那句是错的**：
      // 应用自己的对话循环跑在渲染进程，而全部工作工具依赖 Node，于是 `createRemoteTools`
      // （node-packages/llm-call/remote.ts）把每一次 execute 代成 POST /api/agent/tool。
      // 结果是她**在自己界面里**调 bash / write / run_python / workflow_run 也一律按进程外判，
      // 用户明明点了「允许一次」仍被回「必须先持一份未过期的接管约」（实测：同一请求持约
      // ok=true、解约后 ok=false）。不修这一格，她在自己界面里几乎动不了任何危险件。
      // 判据改成「这一笔是不是应用自己那条循环发出来的」：由 `remote.ts` 显式带
      // via='app-chat-loop' 声明。⚠ 与 §2.17 的 external-agent 同一条诚实边界：
      // **via 是声明不是认证**（全仓一把 `Bearer mock`，真边界等凭据分档 /）。
      // 不声明的进程照旧按进程外处理 —— 外部 agent 想动危险件仍须登记取约。
      external: isExternalToolCall(json && json.via),
      // 租约查询刻意复用上面 mirrorOn 用的同一个 `takeovers.isTaken()`：它**读时顺带判过期**，
      // 所以过期约自动按「没约」处理，不需要在这里再比 expiresAt（那是第二份判据的雏形）。
      leaseHeld: !!(agentId && takeovers && takeovers.isTaken(String(agentId))),
    })
    // 参数原文在闸之前就备好：三段镜像（未获批准 / running / 终态）共用同一个 callId，
    // 而终态那一条是**整条覆盖**的 —— 只带 output 不带 input，跑完那一刻这一行的
    let argText = ''
    try { argText = JSON.stringify(args ?? null) } catch { argText = '[参数无法序列化]' }
    const mirrorInput = { input: brief(argText, 1200) }
    /**
     * 外部 Hook（2026-11-13）：应用自己的聊天循环带 `via=app-chat-loop`，
     * 它已经在 agent-loop 里跑过 Pre/Post 两个点 —— 这里跳过，避免同一个工具触发两次。
     * 外部控制者没这条声明 ⇒ 在这一格跑，语义与 DSH 的工具拦截面一致。
     * PreToolUse 跑在**执行链的第一段**（路由本身是同步函数，不能在这里 await）；
     * deny/ask 都以合成结果收口 —— 外部工具面没有「能答的人」，ask 按失败关闭。
     */
    const appLoop = !isExternalToolCall(json && json.via) && json && json.via === APP_LOOP_VIA
    const hookSnapshot = appLoop ? null : hooksConfigSnapshot()
    const hookPointOn = (p: 'PreToolUse' | 'PostToolUse'): boolean =>
      !!hookSnapshot?.enabled && hookSnapshot.points.includes(p)
    const hookCallId = String((json && json.callId) || '')
    if (!gate.ok) {
      // 没过三维闸也要镜像成失败卡：控制者得看见「这一步没批准」，而不是工具静默没跑
      mirrorCall('failed', 0, { ...mirrorInput, error: brief(gate.reason || '工具未获批准', 1200) })
      return rsend(res, 200, { ok: false, error: gate.reason })
    }
    // ── 治理段（在危险闸**之后**记账：被闸拒的调用没执行，不是一条待授权的活）──
    // observe = 彩排：入账（pending=待授权）即返回，**不执行**；auto = 入账照常执行。
    // 档位由调用方随请求体带（llm-call 读节点旋钮 governance_mode 经 remote.ts 透传）；
    // 缺省/没带 = auto（现状零变化 —— observe 是显式选择的彩排档，不是默认行为）。
    // 待授权不再是**无期** —— 入账即写下界 reviewDeadlineAt（governance.timeoutMs
    // 显式给（>0）就用，缺省按 DEFAULT_APPROVAL_TIMEOUT_MS；显式 0/负数 = 不设界）。
    // 过下界的 pending 由懒结算收成 timed_out 终态（读 GET 与写本口各扫一次），
    // 「待人工」节不会把一张没人答的卡挂到永远。
    sweepChatGovernanceExpired()
    const govMode = (json && json.governance && json.governance.mode) === 'observe' ? 'observe' : 'auto'
    // 准入上下文（sender/strength/reason/ruleHits/whitelist/unlistedAddressed）随请求体带，
    // 账上八件事实（+policyVersion/stage/waitingOn）由 lib/chat-governance.ts 的唯一拼装口现算
    const govIn = (json && json.governance && typeof json.governance === 'object') ? json.governance : {}
    // 待授权不再是**无期** —— 入账即写下界 reviewDeadlineAt（governance.timeoutMs
    // 显式给（>0）就用，缺省按 DEFAULT_APPROVAL_TIMEOUT_MS；显式 0/负数 = 不设界）。
    const govTimeoutMs = Number(json && json.governance && json.governance.timeoutMs)
    const govReviewDeadlineAt = Number.isFinite(govTimeoutMs)
      ? (govTimeoutMs > 0 ? t0 + govTimeoutMs : null)
      : t0 + DEFAULT_APPROVAL_TIMEOUT_MS
    const govKey = chatToolActionKey(name, t0, String(Math.random()).slice(2, 8))
    try {
      enqueueChatToolAction(chatGovernanceLedger, {
        key: govKey, tool: name, mode: govMode,
        argsBrief: JSON.stringify(args ?? null).slice(0, 300),
        admission: govIn,
        reviewDeadlineAt: govReviewDeadlineAt,
      })
    } catch { /* 账坏不拦执行（与 同口径） */ }
    if (govMode === 'observe') {
      return rsend(res, 200, {
        ok: true,
        text: `[governance] observe 彩排：工具 ${name} 已记录待授权，本次未执行`,
        ms: 0,
        governance: { recorded: true, mode: 'observe' },
      })
    }
    // claim 提到执行前 —— 执行期间账必须是 running（queued→working），
    // 否则 stage 永远看不到「执行中」，面板上的「在等谁」是假的
    try {
      if (chatGovernanceLedger.claim(govKey)) {
        const d = deriveChatActionStage({ state: 'running', mode: govMode, tool: name })
        patchChatActionStage(chatActionsStore, govKey, { stage: d.stage, waitingOn: d.waitingOn, reason: '' })
      }
    } catch { /* 账坏不拦执行 */ }
    // 终结落账：finish 后把 stage/waitingOn/reason 刷成终态真值
    // （ok ⇒ idle + 清原因；fail ⇒ blocked + timeout/tool_error —— 派生仍走 lib 唯一函数）
    const govFinish = (okFlag: boolean, err?: string, timedOut?: boolean): void => {
      try {
        if (chatGovernanceLedger.finish(govKey, okFlag, err)) {
          const d = deriveChatActionStage({ state: okFlag ? 'done' : 'failed', mode: govMode, tool: name })
          patchChatActionStage(chatActionsStore, govKey, {
            stage: d.stage, waitingOn: d.waitingOn,
            reason: okFlag ? '' : (timedOut ? 'timeout' : 'tool_error'),
          })
        }
      } catch { /* 账坏不影响工具结果 */ }
    }
    // ① 先上 running 卡：让「她正在做这件事」立刻可见，终态到来前这张卡一直转圈
    // 思考只在 running 那条带上：终态那条用同一 callId 覆盖卡片，thinking 不会被冲掉
    mirrorCall('running', undefined, mirrorInput, mirrorThinking)
    // 请求处理函数是同步的 → 用 promise 链（工具 execute 返回 Promise）
    /**
     * P5：HTTP 工具面与**会话侧循环**共读同一件判据（`deadlineOf`／`withToolDeadline`／
     * `toolTimeoutText` 全在 `runtime/agent/tool-registry.ts`）。只接一半就是人机不同形：
     * 控制器让一件「打自己后端、而那条 fetch 本身没有超时」的工具挂住，它只能等到 HTTP 自己断，
     * 而界面里同一条调用至少在时限到了以后拿得到一句「这一轮不再等它」。
     * 时限同时以两条路交给工具本身：`callDeadlineAt`（一个时刻）+ 绑了死线的 `signal`
     *（`shell-tools` 那一类会真的 kill 子进程 —— 自己停的工具能给出**带原因**的结果，
     * 那比让我们回一句「没等到」有用）。
     */
    const execCtx: Record<string, unknown> = { cwd, perms, sessionId, agentId, agentToolsAllow: allowOf(), permittedSkillNames: permittedSkillsOf(), skillRoots: (typeof GLOBAL_SKILL_ROOT === 'string' && GLOBAL_SKILL_ROOT) ? [GLOBAL_SKILL_ROOT] : undefined,
      // 历史检索两件的靶根：会话原文住隐私根那一格，运行侧不许自己拼路径（同一族口径）
      sessionsRoot: SESSIONS_ROOT }
    // P0-1：显式 timeoutMs 可与工具声明时限叠加（取更小上限）；cancelOnDisconnect 时断连即中止
    const declaredDeadline = deadlineOf(tool as { deadlineMs?: unknown })
    const reqTimeout = Number(json && json.timeoutMs)
    const deadline = (Number.isFinite(reqTimeout) && reqTimeout > 0)
      ? Math.min(declaredDeadline ?? reqTimeout, reqTimeout)
      : declaredDeadline
    const abortCtl = new AbortController()
    if (json && json.cancelOnDisconnect === true) {
      try { res.on('close', () => { if (!res.writableEnded) abortCtl.abort() }) } catch { /* 无 close 事件的环境 */ }
    }
    if (deadline) execCtx.callDeadlineAt = t0 + deadline
    const mergedSignal = deadline ? deadlineSignal(abortCtl.signal, deadline) : abortCtl.signal
    if (mergedSignal) execCtx.signal = mergedSignal
    // PreToolUse 只对**已过硬闸**的调用发问：钩子不是拿来试一条本来就不许跑的命令的。
    const preHookTask = hookPointOn('PreToolUse')
      ? runHookPoint('PreToolUse', {
        subject: name,
        payload: preToolPayload(
          { dialect: hookSnapshot!.dialect, sessionId, cwd },
          { name, input: args, callId: hookCallId },
        ),
        ...(cwd ? { cwd } : {}),
        ...(sessionId ? { sessionId } : {}),
      })
      : Promise.resolve(null)
    withToolDeadline(preHookTask.then((pre) => {
      if (pre?.error) console.warn(`[hooks] PreToolUse 读取失败：${pre.error}`)
      if (pre?.decision === 'deny') {
        return {
          __ok: false,
          __text: `ERROR: PreToolUse 钩子拒绝：${pre.reason || '未给出理由'}`,
          __hookPreBlocked: true,
        }
      }
      if (pre?.decision === 'ask') {
        // 外部工具面没有「能答的人」—— 如实说需要确认，不擅自放行（fail-closed）
        return {
          __ok: false,
          __text: `ERROR: PreToolUse 钩子要求确认（外部工具面没有提问口）：${pre.reason || '未给出理由'}`,
          __hookPreBlocked: true,
          needsApproval: true,
        }
      }
      return tool.execute(args, execCtx as never)
    }), deadline)
      .then(async (raced) => {
        /**
         * 超时走 那条**自报失败**的窄口子（显式 `__ok:false`）。不这么写，外层
         * `{ ok: true, ...packed }` 就把「没等到」写成「跑完了，结果是这个」——
         * 而「协作式截止只停止等待、不中止执行」这句话必须让调用方读得到，
         * 否则它会拿一条不可逆的命令去「重试」。
         */
        const out = raced.timedOut ? { __ok: false, __text: toolTimeoutText(name, deadline as number) } : raced.value
        let packed = packToolResult(out)
        const preBlocked = !!(out && typeof out === 'object' && (out as { __hookPreBlocked?: boolean }).__hookPreBlocked)
        // 附加上下文挂成 `<hook_context>`，调用方（模型）下一轮读得到。
        if (hookPointOn('PostToolUse') && !preBlocked) {
          try {
            const post = await runHookPoint('PostToolUse', {
              subject: name,
              payload: postToolPayload(
                { dialect: hookSnapshot!.dialect, sessionId, cwd },
                { name, input: args, callId: hookCallId, response: packed.text },
              ),
              ...(cwd ? { cwd } : {}),
              ...(sessionId ? { sessionId } : {}),
            })
            if (post.decision === 'deny') {
              packed = { ok: false, text: `PostToolUse 钩子拦下这次结果：${post.reason || '未给出理由'}` }
            } else if (post.additionalContext.length) {
              packed = { ...packed, text: `${packed.text}\n\n<hook_context>\n${post.additionalContext.join('\n\n')}\n</hook_context>` }
            }
          } catch (e) {
            console.warn(`[hooks] PostToolUse 失败（结果照原样返回）：${e instanceof Error ? e.message : String(e)}`)
          }
        }
        const ms = Date.now() - t0
        console.log(`[mock] 工具 ${name} ✅ (${ms}ms, cwd=${cwd || '未指定'})`)
        // 接管操作可视链路：她被接管时每一次工具调用都落一条活动（带接管色档 + 接管者名），
        // 前端顶部操作条与工作流胶囊圆点读 GET /api/run/activity。读类工具也记 ——
        // 用户要看见的是「接管者在做什么」，不是只看见写操作。
        // 接管色档在这一格算一次，两处消费：活动轮询（顶部操作条/胶囊圆点）与 node_agent_op
        // 广播帧（节点环）。各算一次迟早有一处漏带 ⇒ 「条是绿的、环是琥珀的」。
        let takeoverTone: number | null = null
        try {
          if (agentId && takeovers && takeovers.isTaken(String(agentId))) {
            // 色档与名册同一分配规则（同一接管人多位助手同色、不同接管人不撞档）
            const entries = Object.keys(agentConfigs || {}).map((id) => ({
              agentId: id,
              controllerKey: takeoverControllerKey(takeovers.get(id)),
            })).filter((e) => e.controllerKey)
            const tone = assignTakeoverTones(entries).get(String(agentId)) || null
            takeoverTone = tone
            const view = viewTakeover(takeovers, String(agentId)) as { controllerName?: string } | null
            const sub = (((args as { args?: unknown })?.args) || {}) as { nodeId?: unknown; page?: unknown }
            const action = String((args as { action?: unknown })?.action || '').trim()
            const page = String((args as { page?: unknown })?.page || sub.page || '').trim() || null
            const nodeId = String(sub.nodeId || (args as { nodeId?: unknown })?.nodeId || '').trim() || null
            setAssistantActivity({
              phase: 'node', page, nodeId, actor: String(agentId),
              source: 'takeover',
              tool: name === 'app_bridge' ? (action || name) : name,
              tone,
              controllerName: view?.controllerName || null,
              agentName: String((agentConfigs as Record<string, { name?: unknown; agent?: { name?: unknown } }>)?.[String(agentId)]?.agent?.name || (agentConfigs as Record<string, { name?: unknown }>)?.[String(agentId)]?.name || agentId),
            })
          }
        } catch { /* 可视化失败不影响工具结果 */ }
        // 接管者经 app_bridge 改节点参数时，补发 node_agent_op：这条 WS 帧才是画布上
        if (name === 'app_bridge' && String((args as { action?: unknown })?.action || '') === 'app_set_node_param' && packed.ok !== false) {
          const sub = ((args as { args?: unknown })?.args || {}) as { nodeId?: unknown }
          const nodeId = String(sub.nodeId || '').trim()
          if (nodeId) {
            try { broadcastNodeAgentOp?.({ page: '', nodeId, agentId: String(agentId || ''), op: 'params', tone: takeoverTone }) } catch { /* 广播失败不影响工具结果 */ }
          }
        }
        // ② 同一个 callId 覆盖成终态。工具可自报 `__ok:false`（典型 bash 超时），那也算失败
        mirrorCall(packed.ok === false ? 'failed' : 'success', ms, packed.ok === false
          ? { ...mirrorInput, error: brief(packed.text, 1200) || '工具自报失败' }
          : { ...mirrorInput, output: brief(packed.text, 1200) })
        govFinish(packed.ok !== false, packed.ok === false ? brief(packed.text, 300) : undefined, raced.timedOut === true)
        const okPayload = { ok: true, ...packed, ms }
        toolIdemPut(idemKey, idemSig, okPayload)
        send(res, 200, okPayload)
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e)
        const ms = Date.now() - t0
        console.warn(`[mock] 工具 ${name} ❌ (${ms}ms): ${msg}`)
        mirrorCall('failed', ms, { ...mirrorInput, error: brief(msg, 1200) })
        govFinish(false, msg)
        // 工具自身失败也缓存（同 key 重试不该把同一个失败命令再跑一遍）；外部取消/断连不缓存
        if (!abortCtl.signal.aborted || json.cancelOnDisconnect !== true) {
          const failPayload = { ok: false, error: msg, ms }
          toolIdemPut(idemKey, idemSig, failPayload)
          send(res, 200, failPayload)
        }
      })
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }


  // ---- LLM 调用（节点引擎 / AgentChatView / AppShellView 通过 REST 直连）----
  // 前端 execution-engine.js 的 LLM调用 executor 向此处 POST
  // 契约（platform-08-1 V6，工具调用闭环）—— 兼容两代请求体：
  // ① 单轮（存量）：{ model, system_prompt, user_prompt, temperature }
  // ② 多轮工具（新）：{ model, messages, tools, tool_choice, temperature }
  // messages = OpenAI 风格完整序列，含 assistant.tool_calls 与 role:'tool' 回灌轮
  // 返回 { ok, response, tool_calls?, usage } —— tool_calls 仅在模型真的要求调工具时携带
  if (method === 'POST' && path === '/api/agent/llm') {
    const rawRequestedModel = String((json && json.model) || 'gpt-4o')
    const autoRequested = isAutoModelName(rawRequestedModel)
    let autoPick = null
    if (autoRequested) {
      try { autoPick = typeof resolveAutoModel === 'function' ? resolveAutoModel() : null } catch { autoPick = null }
      if (!autoPick) {
        return rsend(res, 200, {
          ok: false, response: '',
          error: 'Auto 模式没有可用模型：请先在设置→模型配置至少一个可用提供方与模型。',
          outcome: 'failed', requested_model: rawRequestedModel, auto: true,
        })
      }
    }
    const payload: any = {
      model: autoPick ? autoPick.model : rawRequestedModel,
      provider: autoPick ? autoPick.provider : ((json && json.provider) || undefined),
      requested_model: autoRequested ? rawRequestedModel : undefined,
      auto_model: autoRequested,
      system_prompt: (json && json.system_prompt) || '你是一个有用的助手。',
      user_prompt: (json && json.user_prompt) || '',
      temperature: (json && json.temperature != null) ? json.temperature : '0.7',
      // 工具调用三字段（与 OpenAI Chat Completions 同名同形，前端不做二次翻译）
      tools: Array.isArray(json && json.tools) ? json.tools : undefined,
      messages: Array.isArray(json && json.messages) ? json.messages : undefined,
      tool_choice: (json && json.tool_choice) || undefined,
      // 单轮产出预算（第4件）：白名单漏了这一格，前端传了也会被静默丢掉
      max_tokens: json && json.max_tokens != null ? json.max_tokens : undefined,
      // 思考开关（2026-11-08）：三态 —— 缺省不塞；显式布尔才透传（false = 不让思维链吃掉产出预算）。
      // 从前这一格不在白名单里，前端传了也会被静默丢掉；llama 族（本机/自建兼容口）认这个键。
      enable_thinking: (json && typeof json.enable_thinking === 'boolean') ? json.enable_thinking : undefined,
      // execLlm 查映射表；空缺回落全局缺省。显式点名了具体模型的请求角色不越权。
      role: (json && json.role) || undefined,
      // 压缩摘要请求标记（前端 compact:true），用于切到摘要专用档
      compact: !!(json && json.compact),
    }
    // 压缩摘要走 M3 路由的 summaryTier（默认 mid）。仅当该请求是摘要、且未显式点名具体模型时
    // 才覆写；该档没配 modelId ⇒ 不动（字节级回既有默认，不假选）。
    if (payload.compact && isPlaceholderModelName(payload.model)) {
      const rc = loadRouterConfig()
      const sm = modelForTier(rc, rc.summaryTier || 'mid')
      if (sm && sm.modelId) {
        payload.model = sm.modelId
        if (sm.provider) payload.provider = sm.provider
      }
    }
    logSkillInjection(payload)
    // 记忆装配（A+B 记忆治理，B3+）：服务端从请求体 agentId 装配注入。
    payload.agentId = (json && json.agentId) ? String(json.agentId) : undefined
    injectMemorySection(payload, { query: String((json && json.memoryQuery) || payload.user_prompt || ''), agentConfigs })
    const t0 = Date.now()
    const promptChars = String(payload.user_prompt || '').length + String(payload.system_prompt || '').length
    execLlm(payload)
      .then((result) => {
        // V3（测试员复测结论：统计条需 usage 数据才能端到端验证）：
        // mock 的 LLM 响应补齐**与真实 provider 同名**的计量字段，前端 App.vue:772-777 由
        // llmOut.prompt_tokens / completion_tokens 聚合 usage。
        // ⚠️ 数值为**估算**（1 token ≈ 3 字符）—— 这是 mock 层的合成计量，用于打通
        // 「响应 → usage → 统计条」链路，不代表真实模型计量；缓存位**不给**（下面 usage 里写明理由）。
        // 合成计量，用于打通「响应 → usage → 统计条」链路，不代表真实模型计量。
        // ⚠️ 修正（测试员 2026-09-14 指出链路断点）：usage 必须是 **OpenAI 风格的嵌套对象**
        // `data.usage.{...}` —— execution-engine.js:435 只读 `data.usage || data.USAGE`，
        // 放顶层会被丢弃 → __USAGE 不挂 → App.vue 拿不到 → 统计条无数据。
        // execLlm 统一返回 { content, tool_calls?, usage? }（V6）；字符串分支为旧调用点兜底
        // 模型调用失败 → 返回 ok:false + error（前端据此在气泡里显示真实原因，不再伪装成功）
        const failMsg = result && !Array.isArray(result) ? (result as { error?: string }).error : undefined
        if (failMsg) {
          // 非流式那条也给同样的两个键（流式的在 sseWrite 出口统一装饰，这里没有那个出口）
          send(res, 200, {
            ok: false, response: '', error: failMsg, error_kind: llmErrorKind(failMsg), error_code: statusInText(failMsg), outcome: 'failed',
            ...(autoRequested && autoPick ? { model: autoPick.model, provider: autoPick.provider, requested_model: rawRequestedModel, auto: true, auto_via: autoPick.via } : {}),
          })
          return
        }
        const response = typeof result === 'string' ? result : String((result && (result.content ?? result.text)) || '')
        const toolCalls = (result && !Array.isArray(result) && Array.isArray(result.tool_calls)) ? result.tool_calls : []
        const completion = Math.max(1, Math.round(response.length / 3))
        const prompt = Math.max(1, Math.round(promptChars / 3))
        send(res, 200, {
          ok: true,
          response,
          // Auto 档回报实际路由到的模型（C1）
          ...(autoRequested && autoPick ? { model: autoPick.model, provider: autoPick.provider, requested_model: rawRequestedModel, auto: true, auto_via: autoPick.via } : {}),
          // 真实模型要求调工具时**原样透传**（不回退、不吞）→
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          // 思维链透传（前端在 tool-call 轮原样回传，thinking 模型才不丢推理）
          ...(result && !Array.isArray(result) && result.reasoning_content
            ? { reasoning_content: result.reasoning_content }
            : {}),
          // 上下文用量明细（前端「上下文」浮层数据源）
          ...(result && !Array.isArray(result) && result.context ? { context: result.context } : {}),
          usage: {
            prompt_tokens: prompt,
            completion_tokens: completion,
            // mock 没有 KV 缓存这个东西，报出来的任何百分比都不是测量值 ——
            // 而界面上那一格叫「缓存命中」，用户会拿它判断该不该开缓存、哪家 provider 便宜。
            // 「没报」与「报 0」是两句话：这里整项不给，读数那一格自己会消失
            // （判据在 lib/chat-stats.ts：provider 没报 cache 位 ⇒ 那一格不渲染）。
            steps: 1,
            model: payload.model,
            durationMs: Date.now() - t0,
          },
        })
      })
      .catch((e) => {
        // 与流式那一跳同一句话：裸 `fetch failed` 要说得出发给谁、为什么没答、怎么办。
        let url = ''
        try { if (payload.model) url = resolveLlmEndpoint(payload.model, payload.provider).baseUrl } catch { /* 解析不了就不写地址 */ }
        const described = describeLlmFailure(e, { url, model: String(payload.model || ''), label: 'LLM 调用' })
        const text = described || (e && e.message)
        send(res, 200, { ok: false, response: '', error: text, error_kind: llmErrorKind(text), outcome: 'failed' })
      })
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }

  // ---- Python 节点真实执行（节点引擎 Python executor 向后端 POST）----
  // 请求体 { code: string, input?: string }
  // 用 execSync 跑用户代码（仅限本地开发 mock；真实后端须沙箱化——见 Batch F F5）
  // 语法错误 / 超时 / python 不存在 → catch 返回 error 字段，HTTP 200 前端好兜底
  if (method === 'POST' && path === '/api/exec/python') {
    const code = (json && json.code) || ''
    const input = (json && json.input) || ''
    // dev-env（对齐 TraeCode 开发环境）：优先级 = PYTHON_BIN env > 设置页「开发环境」选择 > 'python'
    // （env 既有语义不动；坏值/无文档 = 跟随系统，零行为变化）
    let bin = process.env.PYTHON_BIN || ''
    if (!bin) {
      try {
        bin = parseDevEnvDoc(loadUserSettings(USER_SETTINGS_FILE)['openaziya.devEnv']).pythonPath
      } catch {
        /* 配置读不到 = 跟随系统 */
      }
    }
    if (!bin) bin = 'python'
    let result, exitCode = 0
    try {
      const out = execSync(`"${bin}" -c "
import sys; exec(sys.stdin.read())"`, {
        input: code, timeout: 15000, encoding: 'utf8',
      })
      result = out.trim()
    } catch (e) {
      exitCode = e.status ?? -1
      result = String(e.stderr || e.message)
    }
    return rsend(res, 200, { result, stdout: result, exitCode, error: exitCode !== 0 ? result : undefined })
  }

  // 「文件读取」不走这里：示例插件通道已在 9c60fa7 断开，其遗留端点 POST /api/exec/file
  // (零调用 + 失败时返回「（示例文件内容）」假数据) 一并删除。真读盘动作 = auto.fs_read
  // → mock/routes-automation.ts 的 /api/automation/execute (automationSafePath 沙箱)。

  // ---- LLM 调用 (流式 SSE) ----
  // 前端 fetch + ReadableStream 逐 chunk 读取, 每个 chunk 为 SSE: data: {\"delta\":\"...\"}\n\n
  // 支持两种模式:
  // 1. 真实 LLM 流式 — 配置 API key/optional 时向上游 OpenAI 兼容端点请求 stream:true 转发
  // 2. 未配置 → 显式错误 (quality-03 去假, 不再离线切片模拟)
  if (method === 'POST' && path === '/api/agent/llm/stream') {
    const rawRequestedModel = String((json && json.model) || 'gpt-4o')
    const autoRequested = isAutoModelName(rawRequestedModel)
    let autoPick = null
    if (autoRequested) {
      try { autoPick = typeof resolveAutoModel === 'function' ? resolveAutoModel() : null } catch { autoPick = null }
      if (!autoPick) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'X-Aziya-Model-Requested': encodeURIComponent(rawRequestedModel),
        })
        try {
          res.write(`data: ${JSON.stringify({
            ok: false,
            error: 'Auto 模式没有可用模型：请先在设置→模型配置至少一个可用提供方与模型。',
            done: true, requested_model: rawRequestedModel, auto: true,
          })}\n\n`)
        } catch (_) { /* socket closed */ }
        try { res.end() } catch (_) {}
        return true
      }
    }
    const payload: any = {
      model: autoPick ? autoPick.model : rawRequestedModel,
      provider: autoPick ? autoPick.provider : ((json && json.provider) || undefined),
      requested_model: autoRequested ? rawRequestedModel : undefined,
      auto_model: autoRequested,
      system_prompt: (json && json.system_prompt) || '你是一个有用的助手。',
      user_prompt: (json && json.user_prompt) || '',
      temperature: (json && json.temperature != null) ? json.temperature : '0.7',
      // （对齐 dsh 增量契约）：**工具循环也走流式**。
      // 给了 messages 就走「带工具」的流式分支（正文逐字上抛、流末汇总 tool_calls）；
      messages: Array.isArray(json && json.messages) ? json.messages : undefined,
      tools: Array.isArray(json && json.tools) ? json.tools : undefined,
      tool_choice: (json && json.tool_choice) || undefined,
      max_tokens: json && json.max_tokens != null ? json.max_tokens : undefined,
      thinking: json && json.thinking != null ? Boolean(json.thinking) : true,
    }
    logSkillInjection(payload)
    // 记忆装配（A+B 记忆治理，B3+）：服务端从请求体 agentId 装配注入。
    payload.agentId = (json && json.agentId) ? String(json.agentId) : undefined
    injectMemorySection(payload, { query: String((json && json.memoryQuery) || payload.user_prompt || ''), agentConfigs })
    // SSE headers（Auto 档在响应头回报实际模型；值做 URI 编码保证 ASCII 安全）
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(autoRequested && autoPick ? {
        'X-Aziya-Model': encodeURIComponent(autoPick.model),
        'X-Aziya-Model-Requested': encodeURIComponent(rawRequestedModel),
        'X-Aziya-Model-Via': autoPick.via,
      } : {}),
    })
    const sseWrite = (obj) => {
      /**
       * A1：终帧与错误帧在**这一个出口**上补 `outcome` / `error_kind` / `error_code`。
       * 为什么写在写出口而不是各协议分支里：「这一轮是不是被客户端掐了」只有这一层看得见
       * （`clientGone`），而各个分支只知道自己跑完了；判据本身也住在 `lib/llm-error-data.ts`
       * 一处，前端还原时读的是同一份词表（不在前端再 grep 一遍文案 = 不留第二份判据）。
       * 只做加法：既有字段一字不动，旧消费端不会因为多了两个键而变。
       */
      let framed = obj
      try { framed = decorateFrame(obj, clientGone) } catch (e) {
        // 装饰失败不影响把原帧发出去（宁可少两个键，也不让一句错误因为装饰器崩了而发不出）
        console.warn('[mock][sse] 帧装饰失败，按原样发出:', e && e.message ? e.message : String(e))
      }
      try { res.write(`data: ${JSON.stringify(framed)}\n\n`) } catch (_) { /* socket closed */ }
    }
    // 客户端断开 (停止生成) → 立即结束响应, 不再向已关闭 socket 写入
    // 2 修复(测试员四轮回查): 原实现引用未传入 handle 的 `req` 导致 ReferenceError 崩溃;
    // res 的 'close' 事件同样在底层连接断开时触发, 且 res 在本作用域内可用。
    let clientGone = false
    // 客户端断开时**同时中止上游** —— 真流式下能立刻省掉剩余的 token 与算力
    const upstream = new AbortController()
    res.on('close', () => {
      clientGone = true
      try { upstream.abort() } catch (_) {}
      try { res.end() } catch (_) {}
    })
    /**
     * P3：静默期心跳。上面那行 `'Connection': 'keep-alive'` 此前只是一句**声明** ——
     * sseWrite 只在上游吐出数据时才写，于是「模型在想」与「工具在跑」那段时间这条连接
     * 一个字节都不发，中间层与浏览器自己的空闲超时就可能把它掐掉，用户看到的是
     * 「话说到一半没了」。
     *
     * 发的是 SSE **注释帧**（以 `:` 开头）：按规范它不产生任何事件，而本仓两侧读循环
     * 都跳过非 `data:` 行（`engine-network.ts` 的 SSE 消费、`llm-runtime.ts` 的 NDJSON 解析），
     * 全仓也没有一处 `EventSource` —— 所以它只是一个「还活着」的字节，不会被读成内容。
     * 顺带这些字节也让 undici/Ollama 那条连接不至于被当成空闲。
     */
    const heartbeat = setInterval(() => {
      if (clientGone) { clearInterval(heartbeat); return }
      try {
        res.write(': keep-alive\n\n')
      } catch (e) {
        /**
         * 写不动 = 连接已经没了。这不是一个可以吞掉的信号，所以这里**不**留一句注释了事：
         * 标成 clientGone（后面的收尾分支据此不再往死 socket 上写）、撤弦、留一行日志。
         * 真正的中止由 `res.on('close')` 那个监听器负责（socket 断开时它一定触发），
         * 这里刻意不重复 abort —— 两处各写一份中止，迟早只有一处被改。
         */
        clientGone = true
        clearInterval(heartbeat)
        console.warn('[mock][sse] 心跳写入失败，按客户端已断开处理:', e && e.message ? e.message : String(e))
      }
    }, SSE_HEARTBEAT_MS)
    res.on('close', () => clearInterval(heartbeat))
    /**
     * catch 那一跳要说得出「发给了谁」，而 baseUrl 在下面那个分支里才解析出来 —— 所以挂在这一层，
     * 两条腿（messages 流 / 单轮流）都能填。空模型名不猜提供方（P6h 同一口径）：
     * 解析不到就留空，那句描述会老实说「目标地址没带上来」。
     */
    const streamTarget: { url: string; model: string } = { url: '', model: String(payload.model || '') }
    if (streamTarget.model) {
      try { streamTarget.url = resolveLlmEndpoint(streamTarget.model, payload.provider).baseUrl } catch { /* 解析不了就不写这一格 */ }
    }
    const run = payload.messages
      ? (async () => {
        const model = await pickDefaultModel(payload.model)
        // `resolveLlmEndpoint('')` 会兜成一位没人点过的提供方（openai），于是那句 start 事件先报了一个
        // 不存在的模型，失败原因最后说的是那位的事。
        if (!model) { sseWrite({ ok: false, error: noModelSelectedText(), done: true }); return }
        const { baseUrl, provider } = resolveLlmEndpoint(model, payload.provider)
        streamTarget.url = baseUrl
        streamTarget.model = model
        const stored = providersStore[provider]
        const apiKey = (stored && stored.api_key) || process.env.LLM_API_KEY
        const optional = (stored || providerPresets[provider])?.auth_type === 'optional'
        sseWrite({
          ok: true,
          event: 'start',
          model,
          provider,
          ...(autoRequested ? { requested_model: rawRequestedModel, auto: true, auto_via: autoPick?.via } : {}),
        })
        if (!(apiKey || optional)) {
          // P0-3（2026-11-08）：错误帧必须带 done:true —— 缺它时前端收不到「流已结束」，
          // 这一轮会被当成正常收尾（事故里 401/缺 key 静默空转的一半原因）。
          sseWrite({ ok: false, error: `流式 LLM 未配置 api_key: provider=${provider}, model=${model}。请到设置→模型服务配置有效 provider。`, done: true })
          return
        }
        const shape = pickLlmCallShape(stored || providerPresets[provider])
        if (shape.warn) console.warn(`[mock] 未知 API 协议 "${shape.unknown}", 回退 OpenAI 兼容 (Bogus API, fallback)`)
        await streamLlmWithTools({
          shape, baseUrl, model, apiKey, signal: upstream.signal,
          provider: payload.provider,
          messages: payload.messages,
          tools: payload.tools,
          tool_choice: payload.tool_choice,
          temperature: payload.temperature,
          max_tokens: payload.max_tokens,
        }, sseWrite, () => clientGone)
      })()
      : streamLlm(payload, sseWrite, { isCancelled: () => clientGone, signal: upstream.signal })
    run
      .then(() => { if (!clientGone) { try { res.end() } catch (_) {} } })
      .catch((e) => {
        if (clientGone) return
        // 「fetch failed」到这里还是三个字，而真相是「本机那个引擎端口没人监听」——
        // 重试层已经补过一次（幂等），这一道是给**不走重试那一层**的抛错兜底：
        // 读循环半路断、协议分支自己抛的那些，同样要带得上地址与办法。
        const described = describeLlmFailure(e, { url: streamTarget.url, model: streamTarget.model, label: '流式回合' })
        sseWrite({ ok: false, error: described || (e && e.message), done: true })
        try { res.end() } catch (_) {}
      })
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }

  // 它排在 handleKnowledgeRoutes 之前（server.ts 先调本域），把 GET /api/knowledge?scope=agent
  // 整个截走，返回一份只有 5 个字段的瘦身形状，而 knowledge-store/business 侧要的
  // owner/tags/inlineTags/links 全缺 ⇒ 知识库板块在助手私有库视图下「标签面板/反链面板恒空」；
  // 且 `owned.length ? owned : kbDocs` 让**空私有库回落成整库**（agentId 随便写也回全局库）。
  // 更宽的隐患：它的条件是「任意 GET + 带 scope」，任何别的域只要带 scope 也会被它回成知识库。
  // 知识库域的唯一权威实现在 routes-knowledge.ts（完整形状 + 空库如实为空）。

  return false
}
