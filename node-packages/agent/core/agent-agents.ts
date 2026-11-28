import type { ConnectionConfig, Agent } from '../../../src/core-types.ts'
import { restFetch, type ApiResult } from '../../net/core/net-rest.ts'
// ：专责清单解析收在 workflow-ownership 单点（执行侧裁决读同一函数）
// 后缀带上 .ts：vite/esbuild 两种写法都兜得住，原生 Node 直接装载（离盘审计件走这条路）只认带后缀的那一种。
import { parseOwnedWorkflows, type OwnedWorkflow } from '../../../src/wf-workflow-ownership.ts'
// b：危险工具白名单的解析口径与执行侧裁决同源（`decideToolCall` 读的是同一个形状）
import { parseToolsAllow } from '../../tool/core/tool-perms.ts'
// 身份简介的取数口径（）：identity 可能是对象，四处各自 String()/trim() 会给出
// 「[object Object]」/ 空串 / TypeError 三种错，收在 agent-identity.ts 一处。
import { identityText, signatureOf } from './agent-identity.ts'
// 既有 import 路径（`signatureOf` 从 lib/agents 取）保持不变 —— 这行只是转发，不留第二份实现
export { identityText, signatureOf } from './agent-identity.ts'
function ownedFromConfig(cfg: any): { owned: OwnedWorkflow[]; dropped: unknown[] } {
  return parseOwnedWorkflows(cfg?.workflows?.owned)
}

interface AgentsListResp {
  agents?: Agent[]
}
interface KnowledgeListResp {
  files?: unknown[]
}

export function agentsList(cfg: ConnectionConfig): Promise<Agent[]> {
  return restFetch(cfg, '/api/agents').then((r) => (r as AgentsListResp).agents ?? [])
}

/**
 * 接管（2026-09-27）：读某位助手的接管状态。
 * `drain:true` 会把待答收件箱取走并清空 —— 那是外部控制者的用法，
 * 界面只在展示时读，不传 drain（否则用户点开档案卡就把别人排队的问题清掉了）。
 */
export function agentTakeoverGet(cfg: ConnectionConfig, id: string, drain = false): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover${drain ? '?drain=1' : ''}`) as Promise<ApiResult>
}

/**
 * 解除接管。**不传 leaseId = 人类在界面上无条件解除** —— 这条不对称是刻意的安全底线：
 * 外部 agent 能把助手占走，但不能把用户锁在自己之外（凭据校验只在「带凭据来」时生效）。
 */
export function agentTakeoverRelease(cfg: ConnectionConfig, id: string, leaseId = ''): Promise<ApiResult> {
  const q = leaseId ? `?leaseId=${encodeURIComponent(leaseId)}` : ''
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover${q}`, { method: 'DELETE' }) as Promise<ApiResult>
}

/**
 * 浏览器交件（单聊接管）：她正被代持 ⇒ 这条不该由她自己答，投待答收件箱。
 * 失败必须让调用方知道 —— 「投递交件没成功，却把用户的气泡留在屏幕上」等于让用户
 * 以为话已送到（§1.6 不许用表面成功冒充实底）。
 *
 * ⚠ 实测（2026-09-27）：这里的 `body` 曾经是 `JSON.stringify(body)` —— 而 `restFetch`
 * 对非 raw 请求体**已经** stringify 一次，于是真机上服务端收到的是一个「字符串」而非对象，
 * `json.sessionId` 恒 undefined ⇒ 每一次浏览器交件都被 400「sessionId 不能为空」打回，
 * 单聊分流形同虚设（用户侧只见「转交给接管者失败」横幅）。**传对象，别传字符串**。
 */
export function agentTakeoverInbound(
  cfg: ConnectionConfig, id: string, body: { sessionId: string; body: string; images?: { name: string; url: string; dataUrl?: string }[] },
): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover/inbound`, {
    method: 'POST', body,
  }) as Promise<ApiResult>
}

/** 浏览器取回待投递的代答（`drainOutbound=1` 取走即清，避免同一条上屏两次） */
export function agentTakeoverOutbound(cfg: ConnectionConfig, id: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover?drainOutbound=1`) as Promise<ApiResult>
}

/**
 * 发起接管（P2-B，2026-09-29）：**界面自己也能当一个接管者**，不再只有外部进程能进。
 * 请求体与外部控制者走的是同一个端点、同一个形状（人机同一契约）—— 界面这条路刻意不
 * 开第二条「内部专用」口，否则两边的语义迟早分叉。
 *
 * `leaseId` **只在这一次响应里出现**（内核设计 ），所以调用方必须当场把它交给
 * `takeover-credential.ts` 存住 —— 丢了就既不能续期也不能代答，只能「人类解除 + 重来」。
 *
 * 三个会如实回错误的入口：400（名字不合格 / 模式名不对）、409（已被别人接管，拒因点名持有者）。
 * `restFetch` 对非 raw 请求体只 stringify 一次 ⇒ **传对象**（那条坑就埋在这里）。
 */
export function agentTakeoverAcquire(
  cfg: ConnectionConfig, id: string,
  body: {
    /**
     * `name` 可省：报了已登记的 id 时**让服务端从登记表取那一份名字**（用户在界面上改过名，
     * 客户端再抄一份就是第二真相）。省掉不等于「没有名字」—— 既没登记又没给名会被 400 拒。
     */
    controller: { id: string; name?: string; kind?: string }
    note?: string; ttlSeconds?: number; mode?: string
  },
): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover`, { method: 'POST', body }) as Promise<ApiResult>
}

/**
 * 以她的名义说话（代答 / 主动发起 / 过程上报），进**出件箱**等浏览器取回上屏。
 * 浏览器仍是会话文档的唯一写者，所以界面当接管者时也必须走这条路，而不是就地塞一条气泡 ——
 * 否则「同一条消息在两个窗口长得一样」这件事就不成立了（§1.6 人机同一契约）。
 */
export function agentTakeoverReply(
  cfg: ConnectionConfig, id: string,
  body: { leaseId: string; sessionId?: string; body: string; title?: string; initiate?: boolean },
): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover/reply`, { method: 'POST', body }) as Promise<ApiResult>
}

/**
 * 续期（）。**两种凭据二选一**，与外部控制者用的是同一个端点、同一个形状：
 * `leaseId`（本次接管那一次响应给的凭据）或 `controllerId + token`（登记时给的口令）。
 * 界面只在「这份约是本窗口发起的」时拿得到 leaseId，所以按钮对他人发起的约必须禁用并说清原因 ——
 * 而不是替用户去猜一个身份（那正是 批评过的「身份即凭据」）。
 */
export function agentTakeoverRenew(
  cfg: ConnectionConfig, id: string,
  body: { leaseId?: string; controllerId?: string; token?: string; ttlSeconds?: number },
): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/takeover/renew`, { method: 'POST', body }) as Promise<ApiResult>
}

/**
 * 接管者登记处（）：注册一次、以后免填，且「只续自己的约」的凭据就在这一次。
 * `token` **只出现在登记成功的这一次响应里**（盘上只有哈希，仓里没有找回口）——
 * 调用方必须当场显示一次并提示保存，此后任何读口都拿不到它。
 */
export function takeoverControllers(cfg: ConnectionConfig): Promise<ApiResult> {
  return restFetch(cfg, '/api/takeover/controllers') as Promise<ApiResult>
}

/**
 * 改一条登记（）：显示名 / 备注 / 档案三样，给哪样改哪样。
 * 刻意**没有**「登记一位接管者」的前端口 —— 登记是接管者自己那侧的动作（他要拿到那份只给一次的
 * 口令），用户在界面上只管已经登记的人（任务账 那条裁定；负向锁盯着这条不许复活）。
 */
export function takeoverControllerPatch(cfg: ConnectionConfig, id: string, patch: {
  name?: string; note?: string; profile?: Record<string, unknown>
}): Promise<ApiResult> {
  return restFetch(cfg, `/api/takeover/controllers/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }) as Promise<ApiResult>
}

export function takeoverUnregister(cfg: ConnectionConfig, id: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/takeover/controllers/${encodeURIComponent(id)}`, { method: 'DELETE' }) as Promise<ApiResult>
}

/**
 * ：头像上传（二进制上行 → 后端落盘为真图片文件 → 返回根相对路径 `/media/...`）。
 * 返回的空串表示后端未给出路径（调用方须保留原值，不得写入空头像）。
 */
export function agentAvatarUpload(cfg: ConnectionConfig, agentId: string, blob: Blob): Promise<string> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(agentId)}/avatar`, {
    method: 'PUT',
    rawBody: true,
    headers: { 'Content-Type': blob.type || 'image/jpeg' },
    body: blob,
    timeout: 20000,
  }).then((r) => String((r as { yuan?: string } | null)?.yuan || ''))
}

export function userAvatarUpload(cfg: ConnectionConfig, blob: Blob): Promise<string> {
  return restFetch(cfg, '/api/user/avatar', {
    method: 'PUT',
    rawBody: true,
    headers: { 'Content-Type': blob.type || 'image/jpeg' },
    body: blob,
    timeout: 20000,
  }).then((r) => String((r as { yuan?: string } | null)?.yuan || ''))
}

export interface AgentConfig {
  agent?: { name?: string; yuan?: string; chatModel?: string; style?: AgentStyle }
  identity?: string
  ishiki?: string
  /**
   * -4 (MS-4 S4) 派单说明书（对标 AstrBot HandoffTool.public_description）：
   * 给主 LLM 读的「何时派给我」一句话；装配点 = runtime/agent/system-prompt.ts
   * 派单段（列表透出见 GET /api/agents，防 N+1 逐员拉档案）。
   */
  publicDescription?: string
  /**
   * -5 (MS-4 S5) 人格三件（对标 AstrBot persona_mgr v3，均可空）：
   *  - `moodImitationDialogs`（AstrBot mood_imitation_dialogs，v3「第七维」语气模仿样本）
   *    → `# 语气模仿样本` 段进 persona（学腔调句式，不照抄内容）
   *  - `beginDialogs`（AstrBot begin_dialogs 预设开场，一行一条）
   *    → `# 预设开场` 段进 persona（首条发言风格参照）
   *  - `customErrorMessage`（AstrBot custom_error_message 报错人设）
   *    → **不进 prompt**；生成失败时替换用户可见的降级文案（真消费点=multi-agent/scheduler.ts）
   */
  moodImitationDialogs?: string
  beginDialogs?: string[]
  customErrorMessage?: string
  pins?: string[]
  memory?: { enabled: boolean }
  experience?: { enabled: boolean }
  /**
   * (MS-4 B1): 经验基因段开关。缺省（无该键）= 开启；显式 false = 关闭
   * —— 装配口 `node-packages/llm-call/gene-loader.ts`（persona 经 resolveGeneEnabled 归一）。
   */
  gene?: { enabled?: boolean }
  skills?: { enabled: string[] }
  knowledge?: { enabled: boolean }
  tools?: { disabled: string[]; allow?: string[] }
  [k: string]: unknown
}

export interface AgentStyle {
  temperature?: number
  replyLength?: 'short' | 'medium' | 'long'
  useEmoji?: boolean
}

/**
 * V2：助手档案**展示视图唯一口径**（右栏「助手信息」与设置「助手」必须同值）。
 * ============================================================================
 * 两份接口的关系：`GET /api/agents` 给列表态（`agent.json`），`GET /api/agents/:id/config`
 * 给详情态 —— 后端响应里 `agent` 块已按 `{...roster, ...cfg.agent}` 合并（见 server.ts
 * `/api/agents/:id/config` GET），所以 **`cfg.agent.*` 才是两态的合并真相源**，roster 只在
 * 详情接口不可达时兜底。此前两处面板各读各的（设置页的模型读 roster、右栏的头像读 cfg.agent），
 * 任一处漏读即表现为「同一助手两个界面不一样」—— 收进本函数后不可能再分叉。
 */
export interface AgentProfileView {
  id: string
  /** 界面名（中文可） */
  name: string
  /** 英文名 = id = `data/agents/<id>/` 文件夹名（口径，界面不显示但档案可见） */
  englishName: string
  /** 头像原值（四形态之一，渲染前经 agent-avatar 判定） */
  avatar: string
  chatModel: string
  /** 个性签名 = identity 首个非空行（去 markdown 标题符）；无内容 = 空串，占位由界面自定 */
  signature: string
  identity: string
  ishiki: string
  publicDescription: string
  moodImitationDialogs: string
  beginDialogs: string[]
  customErrorMessage: string
  style: { temperature: number; replyLength: 'short' | 'medium' | 'long'; useEmoji: boolean }
  memory: boolean
  experience: boolean
  knowledge: boolean
  skillsEnabled: string[]
  toolsDisabled: string[]
  /**
   * b（2026-09-27）：档案 `tools.allow` —— 危险工具的**可批准范围**。
   * `null` = 未设（不限制，与存量 8 位一致）；数组（**含空**）= 只有列出的危险工具还能被批准。
   * 必须与「没配」区分开显示，否则用户看不出自己是「放开」还是「配了个空名单」。
   */
  toolsAllow: string[] | null
  /** 档案里读不懂的白名单条目数（>0 要在界面上说出来，静默丢配置比丢更糟） */
  toolsAllowDropped: number
  /** 正向授权：该助手负责的工作流（主责/协助）；解析口径与后端裁决同一个函数 */
  workflowsOwned: OwnedWorkflow[]
  /** 档案里读不懂的条目数（>0 必须在界面上说出来，不能静默丢用户的配置） */
  workflowsOwnedDropped: number
  pins: string[]
}

/**
 * 新助手缺省风格（2026-09-25 与参考项目 IcesyAgent 对齐：温度 0.5、表情默认开）。
 * 只作用于「config 里还没有 style 块」的助手；已写档的助手保留自己的值。
 */
export const DEFAULT_AGENT_STYLE = { temperature: 0.5, replyLength: 'medium' as const, useEmoji: true }

export function agentProfileView(agent: Agent | undefined | null, cfg: AgentConfig | null | undefined): AgentProfileView {
  const a = (cfg?.agent || {}) as Record<string, unknown>
  // 身份简介走唯一取数口（：identity 实测有对象形状，`str()` 会把它取成空串，
  // 于是档案卡显示空白、用户一存就把对象覆盖掉）。空白字符串仍按「没写」处理。
  const identity = identityText(cfg?.identity)
  const str = (...vs: unknown[]): string => {
    for (const v of vs) if (typeof v === 'string' && v.trim()) return v
    return ''
  }
  return {
    id: String(agent?.id || a.id || ''),
    name: str(a.name, agent?.name),
    englishName: str(agent?.englishName, a.englishName, agent?.id),
    avatar: str(a.yuan, agent?.yuan),
    chatModel: str(a.chatModel, (agent as Record<string, unknown> | undefined)?.chatModel),
    identity: identity.trim() ? identity : '',
    ishiki: str(cfg?.ishiki),
    signature: signatureOf(cfg?.identity),
    publicDescription: str(cfg?.publicDescription),
    moodImitationDialogs: str(cfg?.moodImitationDialogs),
    beginDialogs: Array.isArray(cfg?.beginDialogs) ? cfg.beginDialogs.map(String) : [],
    customErrorMessage: str(cfg?.customErrorMessage),
    // S4（V5）：只读 `agent.style` —— 存量顶层 style 已由落盘层归一搬进 agent 块
    // （mock/agent-store.ts `normalizeAgentDoc`），GET 响应不再有「顶层兜底」这一层。
    style: { ...DEFAULT_AGENT_STYLE, ...((a.style as AgentStyle | undefined) || {}) },
    memory: cfg?.memory?.enabled !== false,
    experience: !!cfg?.experience?.enabled,
    knowledge: cfg?.knowledge?.enabled !== false,
    skillsEnabled: Array.isArray(cfg?.skills?.enabled) ? cfg.skills.enabled.map(String) : [],
    toolsDisabled: Array.isArray(cfg?.tools?.disabled) ? cfg.tools.disabled.map(String) : [],
    toolsAllow: parseToolsAllow(cfg?.tools?.allow).allow,
    toolsAllowDropped: parseToolsAllow(cfg?.tools?.allow).dropped,
    workflowsOwned: ownedFromConfig(cfg).owned,
    workflowsOwnedDropped: ownedFromConfig(cfg).dropped.length,
    pins: Array.isArray(cfg?.pins) ? cfg.pins.map(String) : [],
  }
}

export function agentConfigGet(cfg: ConnectionConfig, id: string): Promise<AgentConfig> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/config`) as Promise<AgentConfig>
}

export function agentConfigPut(cfg: ConnectionConfig, id: string, patch: AgentConfig): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/config`, {
    method: 'PUT',
    body: patch,
  }) as Promise<ApiResult>
}

export function agentSetPrimary(cfg: ConnectionConfig, id: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/set-primary`, { method: 'POST' }) as Promise<ApiResult>
}

/** 名册整表排序（设置页助手卡片堆拖拽）；ids 必须是完整 id 清单 */
export function agentsOrderPut(cfg: ConnectionConfig, ids: string[]): Promise<ApiResult> {
  return restFetch(cfg, '/api/agents/order', { method: 'PUT', body: { ids } }) as Promise<ApiResult>
}

/** 深度记忆蒸馏（2026-10-24 吸收自 IcesyAgent deep-memory 的 LLM 步）：对 agent:<id> 账跑一轮拆元事实 */
export function agentMemoryDistill(cfg: ConnectionConfig, id: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/agent/memory/distill?agentId=${encodeURIComponent(id)}`, { method: 'POST' }) as Promise<ApiResult>
}

export function agentCreate(
  cfg: ConnectionConfig,
  data: { id?: string; englishName?: string; name: string; yuan?: string; chatModel?: string; identity?: string; ishiki?: string },
): Promise<ApiResult> {
  return restFetch(cfg, '/api/agents', {
    method: 'POST',
    body: data,
  }) as Promise<ApiResult>
}

export function agentDelete(cfg: ConnectionConfig, id: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }) as Promise<ApiResult>
}

/**
 * S3 (V4)：助手**整档案**导出 / 导入（两端对称，形状由服务端 `mock/agent-store.ts`
 * 的 `AgentBundle` 定义：meta + config + 私有知识库文档 + 头像 base64 字节）。
 * 前端不再自己拼包 —— 旧 `exportAgent()` 只带 roster 项 + config，头像是一条会失效的
 * 相对路径、知识库整个缺席，于是「导出」根本无法配套「导入」。
 */
export function agentBundleGet(cfg: ConnectionConfig, id: string): Promise<Record<string, unknown>> {
  return restFetch(cfg, `/api/agents/${encodeURIComponent(id)}/export`, { timeout: 30000 }) as Promise<Record<string, unknown>>
}

export interface AgentImportResult {
  ok?: boolean
  error?: string
  agent?: { id?: string; name?: string }
  /** 英文名已被占用 → 服务端改派为 `-2`/`-3`…，值为包内原 id（界面据此提示）；无占用则不给 */
  renamedFrom?: string
  knowledge?: number
  avatar?: boolean
}

export function agentBundleImport(cfg: ConnectionConfig, bundle: Record<string, unknown>): Promise<AgentImportResult> {
  return restFetch(cfg, '/api/agents/import', { method: 'POST', body: bundle, timeout: 30000 }) as Promise<AgentImportResult>
}

export function agentKnowledgeList(cfg: ConnectionConfig, agentId: string): Promise<unknown[]> {
  return restFetch(cfg, `/api/knowledge?scope=agent&agentId=${encodeURIComponent(agentId)}`).then(
    (r) => (r as KnowledgeListResp).files ?? [],
  )
}

// ─── : 助手记忆的前端包装已删（2026-10-30 死码盘点）──────────────────
// `agentMemoryGet / Append / Clear` 与它们专用的三个类型（AgentMemory / Entry / Kind）
// 在 src、docs、钩子、package.json 里**零消费者** —— 记忆这件事早就由
// 助手侧工具（task/memory 那一族）与 REST 端点自己完成，前端这一层薄壳没人调过。
// 后端 `/api/agent/memory` 不在本删范围（它是真端点，机器调用面与工具面在用）。

// ─── Y3: 枚举 provider 真实模型（优先本地 Ollama）─────────────────────────────
// Y1 后端 /api/providers/fetch-models 已能真实拉取本机 Ollama 模型列表；
// 在线 provider（已配 key）也返回其可用模型。前端用此列表填充模型下拉。
export interface ProviderModel {
  id: string
  name: string
  provider: string
  /** 对齐: Ollama /api/tags 透传的模型能力（completion/tools/thinking/vision/embedding） */
  capabilities?: string[]
}

export async function fetchModels(cfg: ConnectionConfig, provider = 'ollama'): Promise<ProviderModel[]> {
  try {
    const resp = await restFetch(cfg, '/api/providers/fetch-models', { method: 'POST', body: { name: provider } })
    const list = (resp as { models?: Array<{ id?: string; name?: string; provider?: string; capabilities?: string[] }> }).models ?? []
    return list.map((m) => ({
      id: m.id || m.name || '',
      name: m.name || m.id || '',
      provider: m.provider || provider,
      capabilities: Array.isArray(m.capabilities) ? m.capabilities : undefined,
    }))
  } catch {
    // 后端不可达/未配置 provider 时优雅降级为空（不阻断对话 UI）
    return []
  }
}
