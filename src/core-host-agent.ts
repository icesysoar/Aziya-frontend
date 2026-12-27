// core-host-agent.ts — REQ-02 原版受管内核代理框架（contract-11 纯加法，r21）
// 方法白名单按原版 go-api-methods-exact.txt 一手证据登记；
// 凭据由壳持有、不出包；内核未接入时如实返回 kernel_unavailable，绝不伪造方法结果。
import { randomUUID } from 'node:crypto'
import { discoverGateway } from './core-evox-gateway.ts'
import { createKernelStream, type KernelStreamSubscription } from './core-host-stream.ts'
import { createSessionStream, SESSION_ID_RE, type SessionStreamOptions, type SessionStreamSubscription } from './core-host-session-stream.ts'

export interface HostAgentCall {
  apiClass: string
  method: string
  params?: unknown
  timeoutMs?: number
}

export interface KernelRouteRequest {
  method: 'GET' | 'POST'
  path: string
  body?: unknown
  timeoutMs?: number
}

export interface HostAgentResult {
  ok: boolean
  value?: unknown
  status?: number
  category?: 'method_not_allowed' | 'route_not_allowed' | 'kernel_unavailable' | 'kernel_error' | 'kernel_timeout'
  reason?: string
  callId: string
}

export interface SessionSnapshotRequest {
  /** 仅取最近 N 个 turn（原版 fetchSnapshotTurns） */
  turns?: number
  /** 仅取尾部（原版 fetchSnapshotLegacyTail） */
  tail?: number
  maxEvents?: number
}

export interface SessionEventsRequest {
  /** 游标 `${epoch}:${seq}` */
  after: string
  limit?: number
  untilSeq?: number
}

export interface SessionHistoryRequest {
  /** 游标 `${epoch}:${seq}` */
  before: string
  limit?: number
  untilSeq?: number
  pageMode?: string
  includeTerminal?: boolean
}

export interface SessionCommandFrame {
  /** 原版命令面帧类型（r34 真机实测）：prompt / abort / set_mode / set_plan_mode / set_approval_mode / set_swarm_mode / set_model；r39 真机：approval_response */
  type: 'prompt' | 'abort' | 'set_mode' | 'set_plan_mode' | 'set_approval_mode' | 'set_swarm_mode' | 'set_model' | 'approval_response'
  text?: string
  mode?: string
  model?: string
  id?: string
  approved?: boolean
  /** r40：计划模式回复格式（原版 planReplyFormat / 内核 prompt 选项 chat_plan_format） */
  chat_plan_format?: 'html' | 'markdown'
}

export interface SessionCreateRequest {
  surface: 'chat' | 'code' | 'cowork'
  /** code/cowork 必填：原版要求绝对工作区目录 */
  workspace?: string
  /** 原版可选初始态（透传，壳不解释） */
  initial?: unknown
  humanActionCards?: unknown
  timeoutMs?: number
}

export interface HostAgentApi {
  call: (req: HostAgentCall) => Promise<HostAgentResult>
  request: (req: KernelRouteRequest) => Promise<HostAgentResult>
  /** r28：订阅原版全局事件流 /api/agent/events（帧经 r15 emit 推 evox.kernel.event / evox.kernel.state） */
  subscribeEvents: (opts?: { retryMs?: number }) => KernelStreamSubscription
  /** r29：原版会话事件读路径（snapshot/events/history/projection status，只读 GET） */
  sessionSnapshot: (sessionId: string, opts?: SessionSnapshotRequest) => Promise<HostAgentResult>
  sessionEvents: (sessionId: string, opts: SessionEventsRequest) => Promise<HostAgentResult>
  sessionHistory: (sessionId: string, opts: SessionHistoryRequest) => Promise<HostAgentResult>
  sessionProjectionStatus: (sessionId: string) => Promise<HostAgentResult>
  /** r29：订阅原版会话级事件流 /api/agent/sessions/{id}/join?epoch=&seq=（帧推 evox.kernel.session.event / evox.kernel.session.state） */
  subscribeSessionEvents: (opts: SessionStreamOptions) => SessionStreamSubscription
  /** r34：原版命令面（POST /api/agent/sessions/{id}/commands，真机实测 202/200，信封由壳生成） */
  sessionCommand: (sessionId: string, frame: SessionCommandFrame, opts?: { timeoutMs?: number }) => Promise<HostAgentResult>
  /** r34：命令回执查询（GET /api/agent/sessions/{id}/commands/{command_id}） */
  sessionCommandStatus: (sessionId: string, commandId: string) => Promise<HostAgentResult>
  /** r34：懒创建会话（POST /api/agent/sessions，原版「新对话点击不建会话、首条发送才 CreateSession」） */
  sessionCreate: (req: SessionCreateRequest) => Promise<HostAgentResult>
  capabilities: () => {
    connected: boolean
    endpoint: string | null
    kernelVersion: string | null
    tokenAuthorized: boolean
    routes: string[]
    sessionRoutes: string[]
    classes: Record<string, number>
    methodCount: number
    sessionCommandRoutes: string[]
  }
}

/**
 * 一手证据：本机 `evox.exe --evox-cli gateway start` + 真机 GET 探测（532 候选 → 76 非404，
 * .scratch/r27-routes-probe.txt）。只登记实测存在且语义只读的 GET 路由；
 * `/api/local-token` 会吐出本机令牌，故意不入册；带拼接噪声的路径不入册。
 */
export const KERNEL_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST'; path: string }> = [
  // 会话 / 存储 / 计划
  { method: 'GET', path: '/api/health' },
  { method: 'GET', path: '/api/config' },
  { method: 'GET', path: '/api/models' },
  { method: 'GET', path: '/api/sessions' },
  { method: 'GET', path: '/api/sessions/rows' },
  { method: 'GET', path: '/api/session-storage' },
  { method: 'GET', path: '/api/session-trash' },
  { method: 'GET', path: '/api/plans' },
  { method: 'GET', path: '/api/scheduled-tasks' },
  { method: 'GET', path: '/api/agent/events' },
  { method: 'GET', path: '/api/agent/tasks/running' },
  // 演化 / 记忆
  { method: 'GET', path: '/api/evolution' },
  { method: 'GET', path: '/api/evolution/events' },
  { method: 'GET', path: '/api/evolution/genes' },
  { method: 'GET', path: '/api/evolution/graph' },
  { method: 'GET', path: '/api/evolution/capsules' },
  { method: 'GET', path: '/api/evolution/asset-map' },
  { method: 'GET', path: '/api/evolution/pack-advice' },
  { method: 'GET', path: '/api/evolution/savings' },
  { method: 'GET', path: '/api/memory/recall' },
  { method: 'GET', path: '/api/memory/events' },
  { method: 'GET', path: '/api/memory/highlights' },
  { method: 'GET', path: '/api/memory/profile' },
  { method: 'GET', path: '/api/memory/embedder' },
  { method: 'GET', path: '/api/memory/recycle-bin' },
  { method: 'GET', path: '/api/recall' },
  { method: 'GET', path: '/api/recall/governance' },
  // 蜂群 / 扩展 / 自治
  { method: 'GET', path: '/api/swarm' },
  { method: 'GET', path: '/api/swarm/consent' },
  { method: 'GET', path: '/api/swarm/emergence' },
  { method: 'GET', path: '/api/swarm/events' },
  { method: 'GET', path: '/api/swarm/tasks' },
  { method: 'GET', path: '/api/swarm/lan' },
  { method: 'GET', path: '/api/swarm/lan/events' },
  { method: 'GET', path: '/api/extensions' },
  { method: 'GET', path: '/api/mcp/servers' },
  { method: 'GET', path: '/api/mcp/enterprise/status' },
  { method: 'GET', path: '/api/skills' },
  { method: 'GET', path: '/api/engines' },
  { method: 'GET', path: '/api/autonomy-backlog' },
  { method: 'GET', path: '/api/remote-uplink' },
  // 写操作（已实测存在，POST）
  { method: 'POST', path: '/api/evolution/commands/validate' },
  { method: 'POST', path: '/api/evolution/commands/execute' },
]

/**
 * r29：会话级只读子路由（一手实测：GET snapshot 200、projection/status 200、events/history 需正确 epoch 游标否则 409）。
 * join 是流式入口，只经 subscribeSessionEvents 内部连接，不开放给一次性 request。
 */
export const SESSION_READ_ROUTES: ReadonlyArray<{ method: 'GET'; path: string }> = [
  { method: 'GET', path: '/api/agent/sessions/{id}/snapshot' },
  { method: 'GET', path: '/api/agent/sessions/{id}/events' },
  { method: 'GET', path: '/api/agent/sessions/{id}/history' },
  { method: 'GET', path: '/api/agent/sessions/{id}/projection/status' },
]

const SESSION_READ_RE = /^\/api\/agent\/sessions\/[A-Za-z0-9_-]{1,80}\/(snapshot|events|history|projection\/status)$/
const SESSION_COMMAND_RE = /^\/api\/agent\/sessions\/[A-Za-z0-9_-]{1,80}\/commands$/
const SESSION_COMMAND_STATUS_RE = /^\/api\/agent\/sessions\/[A-Za-z0-9_-]{1,80}\/commands\/[A-Za-z0-9_-]{1,120}$/
const PLAN_MODES = new Set(['execute', 'plan'])
const APPROVAL_MODES = new Set(['default', 'risk-gated', 'accept-edits', 'plan', 'auto', 'bypass', 'custom'])
const SWARM_MODES = new Set(['off', 'auto', 'force'])
const SURFACES = new Set(['chat', 'code', 'cowork'])
const ABS_DIR_RE = /^(?:[A-Za-z]:[\\/]|\/)/

/** r34：命令帧白名单校验（取值枚举来自真机 400 响应：plan execute|plan；approval 6 档+custom；swarm off|auto|force） */
export function validateSessionCommandFrame(frame: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; reason: string } {
  const f = frame && typeof frame === 'object' ? frame as Record<string, unknown> : null
  if (!f) return { ok: false, reason: 'frame 需为对象' }
  const type = String(f.type || '')
  if (type === 'prompt') {
    const text = String(f.text ?? '')
    if (!text.trim()) return { ok: false, reason: 'prompt 需要非空 text' }
    if (text.length > 262144) return { ok: false, reason: 'prompt text 超过 256KiB 上限' }
    // r40：计划文档输出格式（原版 chatPlanFormat / 内核 prompt 选项 chat_plan_format，实测内核记录 chat_plan_format 事件并注入 HTML 计划提示）
    const planFormat = f.chat_plan_format === undefined ? '' : String(f.chat_plan_format)
    if (planFormat && planFormat !== 'html' && planFormat !== 'markdown') {
      return { ok: false, reason: 'chat_plan_format 仅允许 html|markdown' }
    }
    return { ok: true, value: planFormat ? { type, text, chat_plan_format: planFormat } : { type, text } }
  }
  if (type === 'abort') return { ok: true, value: { type } }
  if (type === 'set_mode') {
    const mode = String(f.mode ?? '')
    if (!mode || mode.length > 64) return { ok: false, reason: 'set_mode 需要 mode' }
    return { ok: true, value: { type, mode } }
  }
  if (type === 'set_plan_mode') {
    const mode = String(f.mode ?? '')
    if (!PLAN_MODES.has(mode)) return { ok: false, reason: 'set_plan_mode mode 仅允许 execute|plan' }
    return { ok: true, value: { type, mode } }
  }
  if (type === 'set_approval_mode') {
    const mode = String(f.mode ?? '')
    if (!APPROVAL_MODES.has(mode)) return { ok: false, reason: 'set_approval_mode mode 仅允许 default|risk-gated|accept-edits|plan|auto|bypass|custom' }
    return { ok: true, value: { type, mode } }
  }
  if (type === 'set_swarm_mode') {
    const mode = String(f.mode ?? '')
    if (!SWARM_MODES.has(mode)) return { ok: false, reason: 'set_swarm_mode mode 仅允许 off|auto|force' }
    return { ok: true, value: { type, mode } }
  }
  if (type === 'set_model') {
    const model = String(f.model ?? '')
    if (!model || model.length > 200) return { ok: false, reason: 'set_model 需要 model' }
    return { ok: true, value: { type, model } }
  }
  // r39：内核审批回执帧（真机 400 校验：missing field `id`；审批请求事件 id 即该值）
  if (type === 'approval_response') {
    const id = String(f.id ?? '')
    if (!id || id.length > 200) return { ok: false, reason: 'approval_response 需要 id' }
    if (typeof f.approved !== 'boolean') return { ok: false, reason: 'approval_response 需要布尔 approved' }
    return { ok: true, value: { type, id, approved: f.approved } }
  }
  return { ok: false, reason: `未登记的命令帧类型 ${type || '(空)'}` }
}

/** r34：会话写子路由（特性清单；仅命令面与懒创建，均需壳侧帧校验） */
export const SESSION_WRITE_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST'; path: string }> = [
  { method: 'POST', path: '/api/agent/sessions' },
  { method: 'POST', path: '/api/agent/sessions/{id}/commands' },
  { method: 'GET', path: '/api/agent/sessions/{id}/commands/{commandId}' },
]

/** 路由闸：登记路由精确匹配；会话只读子路由按模式匹配（仅 GET）；r34 命令面与懒创建按精确形态放行 */
export function isAllowedKernelRoute(method: string, path: string): boolean {
  if (KERNEL_ROUTES.some((r) => r.method === method && r.path === path)) return true
  if (method === 'GET' && SESSION_READ_RE.test(path)) return true
  if (method === 'POST' && (path === '/api/agent/sessions' || SESSION_COMMAND_RE.test(path))) return true
  if (method === 'GET' && SESSION_COMMAND_STATUS_RE.test(path)) return true
  return false
}

/** 仅登记与真实 HTTP 路由语义一一对应的 Wails 方法；其余如实报未开放，不伪造结果 */
const METHOD_TO_ROUTE: Record<string, { method: 'GET' | 'POST'; path: string }> = {
  'SessionMetaAPI.All': { method: 'GET', path: '/api/sessions/rows' },
}

/** 一手证据：F:/Obsidian/EvoX功能吸收调研/附录/go-api-methods-exact.txt（Wails 绑定面） */
export const HOST_AGENT_METHODS: Record<string, string[]> = {
  CodeRunsAPI: ['CancelRun', 'ClearAll', 'ClearControlOwner', 'EnsureTask', 'PauseRun', 'RecordAttempt', 'ResumeRun', 'RetryRun', 'SetControlOwner', 'Snapshot', 'StartRun'],
  SessionMetaAPI: ['All', 'AssistantBind', 'AssistantMemoryCloudRead', 'AssistantMemoryCloudSet', 'AssistantReactionSet', 'AssistantReactionsRead', 'AssistantRead', 'AssistantReserve', 'AssistantReset', 'AssistantSave', 'AssistantWorkCommand', 'AssistantWorkDescribe', 'AssistantWorkList', 'AssistantWorkPage', 'AssistantWorkReadOperation', 'AssistantWorkReadProfile', 'AssistantWorkRunHistory', 'AssistantWorkSelectMain', 'AssistantWorkSnapshot', 'AssistantWorkSources', 'BindPullRequest', 'ClaimSurface', 'ClearAll', 'ClearGitStatusSystem', 'ClearPullRequest', 'Flush', 'Forget', 'GetMeta', 'IsAssistantSession', 'MarkAllRead', 'MarkGroupChatRun', 'MigrateSurfaces', 'SetArchived', 'SetCompleted', 'SetCustomName', 'SetGitStatusOverride', 'SetGitStatusSystem', 'SetHidden', 'SetIcon', 'SetInterrupted', 'SetMemoryShared', 'SetPinned', 'SetPinnedOrder', 'SetSurface', 'SetTranscriptView', 'SetUnread', 'SyncPullRequest'],
  HostedSessionAPI: ['HostedAdmission', 'HostedAnswerQuestion', 'HostedArchive', 'HostedBranches', 'HostedClose', 'HostedCreate', 'HostedDelete', 'HostedGet', 'HostedInterrupt', 'HostedList', 'HostedOpen', 'HostedPullBack', 'HostedPushBranch', 'HostedPushTaskBranch', 'HostedRepoInfo', 'HostedRepositories', 'HostedRespondApproval', 'HostedRestore', 'HostedSend', 'HostedStop'],
  WorktreeAPI: ['BranchStatus', 'CancelRun', 'ChooseDirectory', 'ChooseFile', 'CleanupTask', 'ClosePTYSession', 'Commit', 'ConfirmTaskCreate', 'CreateProject', 'CreateTask', 'Diff', 'GetChildWorktreeCreate', 'GetTaskCreate', 'GetTaskCreateMaintenance', 'ImportCodeWorktreePersistenceV1', 'Info', 'ListChildWorktreeReferences', 'ListFiles', 'ListTaskCreateRequests', 'ListTasks', 'ListWorktrees', 'MergeTask', 'OpenDirectory', 'PTYAvailable', 'ReadCodePaneLayouts', 'ReadFile', 'RecoverChildWorktreeReferences', 'RecoverCodePaneLayouts', 'RememberChildWorktreeReference', 'ResizePTYSession', 'RunCommand', 'RunCommandStream', 'SaveCodePaneLayout', 'ShellProfiles', 'Stage', 'StagedPaths', 'StandardDirectories', 'StartChildWorktreeCreate', 'StartPTYSession', 'StartTaskCreate', 'StartupDirectory', 'TaskCreateContract', 'Unstage', 'WriteFile', 'WritePTYSession'],
  EvoMapAPI: ['EvoMapAccount', 'EvoMapAccountAgents', 'EvoMapAccountUsage', 'EvoMapBountyHall', 'EvoMapEnvironment', 'EvoMapFleetHealth', 'EvoMapGatewayOverview', 'EvoMapInstanceModels', 'EvoMapPlanCatalog', 'EvoMapStatus', 'EvoMapSubscription', 'EvoMapUserID'],
}

const SENSITIVE = /(node_secret|api_?key|token|authorization|cookie|password)/i
function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE.test(k)) continue
      out[k] = stripSecrets(v)
    }
    return out
  }
  return value
}

export function createHostAgentApi(emit?: (event: string, payload?: unknown) => void): HostAgentApi {
  const classes: Record<string, number> = {}
  for (const [k, v] of Object.entries(HOST_AGENT_METHODS)) classes[k] = v.length
  const methodCount = Object.values(HOST_AGENT_METHODS).reduce((a, b) => a + b.length, 0)
  const audit = (callId: string, apiClass: string, method: string, status: string): void => {
    try { emit?.('evox.hostAgent.called', { callId, apiClass, method, status }) } catch { /* 审计失败不影响主链路 */ }
  }
  const request = async (req: KernelRouteRequest): Promise<HostAgentResult> => {
    const callId = randomUUID()
    const method = String(req?.method || 'GET') as 'GET' | 'POST'
    const route = String(req?.path || '')
    const label = `${method} ${route}`
    const qi = route.indexOf('?')
    const pathname = qi < 0 ? route : route.slice(0, qi)
    // 查询串仅允许会话只读子路由（r29）；其余路由必须精确匹配不带查询串
    const allowed = isAllowedKernelRoute(method, route) || (method === 'GET' && qi > 0 && SESSION_READ_RE.test(pathname))
    if (!allowed) {
      audit(callId, 'HTTP', label, 'route_not_allowed')
      return { ok: false, category: 'route_not_allowed', reason: `内核路由白名单未登记 ${label}`, callId }
    }
    const gw = discoverGateway()
    if (!gw) {
      audit(callId, 'HTTP', label, 'kernel_unavailable')
      return { ok: false, category: 'kernel_unavailable', reason: '未发现原版受管内核；请运行 evox.exe --evox-cli gateway start', callId }
    }
    const timeoutMs = Math.min(30_000, Math.max(500, Number(req?.timeoutMs ?? 10_000) || 10_000))
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      // 凭据仅壳读取并注入，绝不进入返回值
      if (gw.token) headers.Authorization = `Bearer ${gw.token}`
      const resp = await fetch(`${gw.origin}${route}`, {
        method, headers, signal: ctrl.signal,
        ...(method === 'POST' ? { body: JSON.stringify(stripSecrets(req?.body ?? {})) } : {}),
      })
      const payload: any = stripSecrets(await resp.json().catch(() => null))
      if (!resp.ok) {
        audit(callId, 'HTTP', label, `http_${resp.status}`)
        return { ok: false, status: resp.status, category: 'kernel_error', reason: `内核返回 HTTP ${resp.status}`, value: payload, callId }
      }
      audit(callId, 'HTTP', label, 'ok')
      return { ok: true, status: resp.status, value: payload, callId }
    } catch (err: any) {
      const category = ctrl.signal.aborted ? 'kernel_timeout' : 'kernel_unavailable'
      audit(callId, 'HTTP', label, category)
      return { ok: false, category, reason: String(err?.message || err), callId }
    } finally {
      clearTimeout(timer)
    }
  }
  const sessionPath = (sessionId: string, suffix: string): string | null => {
    if (!SESSION_ID_RE.test(String(sessionId || ''))) return null
    return `/api/agent/sessions/${encodeURIComponent(sessionId)}/${suffix}`
  }
  const readSession = (sessionId: string, suffix: string, query?: Record<string, string | number | boolean | undefined>): Promise<HostAgentResult> => {
    const base = sessionPath(sessionId, suffix)
    if (!base) {
      const callId = randomUUID()
      audit(callId, 'HTTP', `GET session/${suffix}`, 'route_not_allowed')
      return Promise.resolve({ ok: false, category: 'route_not_allowed', reason: 'sessionId 非法', callId })
    }
    const qs = query
      ? Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
      : ''
    return request({ method: 'GET', path: qs ? `${base}?${qs}` : base })
  }
  const cursorRe = /^\d+:\d+$/
  return {
    subscribeEvents: createKernelStream(emit),
    subscribeSessionEvents: createSessionStream(emit),
    sessionSnapshot: (sessionId, opts) => readSession(sessionId, 'snapshot', {
      turns: opts?.turns, tail: opts?.tail, maxEvents: opts?.maxEvents,
    }),
    sessionEvents: (sessionId, opts) => {
      if (!opts || !cursorRe.test(String(opts.after || ''))) {
        return Promise.resolve({ ok: false, category: 'route_not_allowed', reason: 'after 需为 epoch:seq 游标', callId: randomUUID() })
      }
      return readSession(sessionId, 'events', { after: String(opts.after), limit: opts.limit, untilSeq: opts.untilSeq })
    },
    sessionHistory: (sessionId, opts) => {
      if (!opts || !cursorRe.test(String(opts.before || ''))) {
        return Promise.resolve({ ok: false, category: 'route_not_allowed', reason: 'before 需为 epoch:seq 游标', callId: randomUUID() })
      }
      return readSession(sessionId, 'history', {
        before: String(opts.before), limit: opts.limit, untilSeq: opts.untilSeq,
        pageMode: opts.pageMode, ...(opts.includeTerminal ? { includeTerminal: 1 } : {}),
      })
    },
    sessionProjectionStatus: (sessionId) => readSession(sessionId, 'projection/status'),
    sessionCommand: async (sessionId, frame, opts) => {
      const callId = randomUUID()
      const path = sessionPath(sessionId, 'commands')
      if (!path) {
        audit(callId, 'SessionCommand', String(frame?.type || ''), 'route_not_allowed')
        return { ok: false, category: 'route_not_allowed', reason: 'sessionId 非法', callId }
      }
      const checked = validateSessionCommandFrame(frame)
      if (!checked.ok) {
        audit(callId, 'SessionCommand', String(frame?.type || ''), 'invalid_frame')
        return { ok: false, category: 'route_not_allowed', reason: checked.reason, callId }
      }
      const body = {
        schema_version: 1,
        command_id: randomUUID(),
        request_id: randomUUID(),
        session_id: sessionId,
        frame: checked.value,
      }
      const res = await request({ method: 'POST', path, body, timeoutMs: opts?.timeoutMs })
      audit(callId, 'SessionCommand', String(checked.value.type), res.ok ? 'ok' : String(res.category))
      return { ...res, callId }
    },
    sessionCommandStatus: (sessionId, commandId) => {
      const cid = String(commandId || '')
      const path = `/api/agent/sessions/${sessionId}/commands/${cid}`
      if (!SESSION_COMMAND_STATUS_RE.test(path)) {
        const callId = randomUUID()
        audit(callId, 'SessionCommand', 'status', 'route_not_allowed')
        return Promise.resolve({ ok: false, category: 'route_not_allowed', reason: 'sessionId 或 commandId 非法', callId })
      }
      return request({ method: 'GET', path })
    },
    sessionCreate: async (req) => {
      const callId = randomUUID()
      const surface = String(req?.surface || '')
      const workspace = typeof req?.workspace === 'string' ? req.workspace.trim() : ''
      if (!SURFACES.has(surface)) {
        audit(callId, 'SessionCommand', 'create', 'invalid_frame')
        return { ok: false, category: 'route_not_allowed', reason: 'surface 仅允许 chat|code|cowork', callId }
      }
      if (surface !== 'chat' && !ABS_DIR_RE.test(workspace)) {
        audit(callId, 'SessionCommand', 'create', 'invalid_frame')
        return { ok: false, category: 'route_not_allowed', reason: `${surface} 会话需要绝对工作区目录`, callId }
      }
      if (workspace.length > 1024 || workspace.includes('\0')) {
        audit(callId, 'SessionCommand', 'create', 'invalid_frame')
        return { ok: false, category: 'route_not_allowed', reason: 'workspace 路径非法', callId }
      }
      const body: Record<string, unknown> = {
        schema_version: 1,
        creation_request_id: randomUUID(),
        request_id: randomUUID(),
        surface,
        ...(workspace ? { workspace } : {}),
        ...(req?.initial !== undefined ? { initial: req.initial } : {}),
        ...(req?.humanActionCards !== undefined ? { human_action_cards: req.humanActionCards } : {}),
      }
      const res = await request({ method: 'POST', path: '/api/agent/sessions', body, timeoutMs: req?.timeoutMs })
      audit(callId, 'SessionCommand', 'create', res.ok ? 'ok' : String(res.category))
      return { ...res, callId }
    },
    capabilities: () => {
      const gw = discoverGateway()
      return {
        connected: Boolean(gw),
        endpoint: gw?.origin || null,
        kernelVersion: gw?.version || null,
        tokenAuthorized: Boolean(gw?.token),
        routes: KERNEL_ROUTES.map((r) => `${r.method} ${r.path}`),
        sessionRoutes: SESSION_READ_ROUTES.map((r) => `${r.method} ${r.path}`),
        sessionCommandRoutes: SESSION_WRITE_ROUTES.map((r) => `${r.method} ${r.path}`),
        classes,
        methodCount,
      }
    },
    request,
    async call(req) {
      const callId = randomUUID()
      const apiClass = String(req?.apiClass || '')
      const method = String(req?.method || '')
      const allowed = HOST_AGENT_METHODS[apiClass] || []
      if (!allowed.includes(method)) {
        audit(callId, apiClass, method, 'method_not_allowed')
        return { ok: false, category: 'method_not_allowed', reason: `原版内核白名单未登记 ${apiClass}.${method}`, callId }
      }
      const mapped = METHOD_TO_ROUTE[`${apiClass}.${method}`]
      if (!mapped) {
        audit(callId, apiClass, method, 'kernel_unavailable')
        return {
          ok: false, category: 'kernel_unavailable',
          reason: '当前原版构建未开放该 Wails 方法直连；已接通内核 HTTP 路由，请用 hostAgent.request 调用真实接口',
          callId,
        }
      }
      const res = await request({ method: mapped.method, path: mapped.path, body: req?.params, timeoutMs: req?.timeoutMs })
      audit(callId, apiClass, method, res.ok ? 'ok' : String(res.category))
      return { ...res, callId }
    },
  }
}
