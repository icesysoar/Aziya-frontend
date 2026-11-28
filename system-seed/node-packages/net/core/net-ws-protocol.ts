// ws-protocol.ts — 与 IcesyAgent server/ws-protocol.ts 对齐的契约类型（唯一契约层）
// 接管模式的名单唯一住运行时注册表（纯数据、零 I/O）；这里只引它，不抄第二份字面量集合
import type { TakeoverModeId } from '../../takeover/core/takeover-modes.ts'
export interface ServerEvent {
  type: string
  [key: string]: any
}

// Client → Server
export interface PromptMessage {
  type: 'prompt'
  text: string
  sessionId?: string | null
  sessionPath: string
  images?: MediaAttachment[]
  videos?: MediaAttachment[]
  audios?: MediaAttachment[]
  skills?: string[]
  uiContext?: UiContext | null
  clientMessageId?: string
}

export interface MediaAttachment {
  mimeType: string
  data?: string // base64（data url 去掉前缀）
  url?: string
}

export interface UiContext {
  currentViewed?: string | null
  activeFile?: string | null
  activePreview?: string | null
  pinnedFiles?: string[]
}

// 工具调用块（UI 渲染用）
export interface ToolCall {
  id?: string
  name: string
  status: 'running' | 'success' | 'failed'
  details?: {
    input?: any
    output?: any
    result?: any
    [k: string]: any
  } | string
}

// 引用卡片（消息级）
export interface QuoteRef {
  sender: string
  text: string
}

// ── ContentBlock 联合类型（对齐原版 AssistantMessage ContentBlockView）──
export type ContentBlock =
  | { type: 'text'; source: string; html?: string }
  | { type: 'thinking'; text: string; sealed?: boolean }
  | { type: 'mood'; yuan: string; text: string }
  | { type: 'tool_group'; tools: ToolCall[]; collapsed?: boolean }
  | { type: 'file'; name: string; mime?: string; url?: string; data?: string; expired?: boolean; ext?: string; filePath?: string; fileId?: string; label?: string; status?: string }
  | { type: 'screenshot'; url?: string; label?: string; base64?: string; mimeType?: string }
  | { type: 'media_generation'; status: 'pending'|'running'|'done'|'failed'|'aborted'; mediaType: 'image'|'video'; kind?: 'image'|'video'; url?: string; error?: string; reason?: string; prompt?: string; taskId?: string }
  | { type: 'interlude'; text: string; detailMarkdown?: string; previewSessionPath?: string; previewSessionId?: string; previewAgentId?: string; taskId?: string; sourceLabel?: string; status?: string }
  | { type: 'interactive_card'; cardType: string; payload: Record<string, any>; cardId?: string; title?: string; code?: string }
  | { type: 'session_confirmation'; prompt: string; acceptLabel?: string; denyLabel?: string }
  | { type: 'settings_update'; title: string; fields: Record<string, any>; key?: string; summary?: string; status?: string; changes?: Array<{ key: string; label: string; before: string; after: string }> }
  | { type: 'settings_confirm'; confirmId?: string; settingKey: string; cardType: 'toggle'|'list'|'text'; currentValue: string; proposedValue: string; options?: string[]; optionLabels?: Record<string, string>; label: string; description?: string; status: 'pending'|'confirmed'|'rejected'|'timeout' }
  | { type: 'plugin_card'; pluginId: string; content: string; card?: Record<string, any>; route?: string; title?: string }
  | { type: 'subagent_card'; agentName: string; status: string; detail?: string; taskId?: string; task?: string; taskTitle?: string; agentId?: string; streamKey?: string; streamStatus?: string; summary?: string; label?: string; reuseInstance?: string }
  | { type: 'workflow_inline'; workflowId: string; title: string; steps: string[]; taskId?: string; taskTitle?: string; streamStatus?: string; startedAt?: number; finishedAt?: number; summary?: string }
  | { type: 'skill'; skillName: string; skillFilePath?: string; installedSkillSource?: Record<string, any> }
  | { type: 'cron_confirm'; confirmId?: string; title?: string; description?: string; status: string; jobData?: Record<string, any>; operation?: string; detail?: Record<string, any>; target?: { id?: string } }
  | { type: 'suggestion_card'; title?: string; description?: string; status: string; kind?: string; detail?: Record<string, any>; jobData?: Record<string, any> }

// 单条聊天消息
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string // assistant 累积正文 / user 文本
  thinking: string // 累积思考（reasoning）
  mood: string // 情绪 / 表情
  toolCalls: ToolCall[]
  blocks?: ContentBlock[] // 新版块模型（优先于扁平字段）
  status: 'complete' | 'streaming' | 'error'
  error?: string
  attachments?: MediaAttachment[]
  quoted?: QuoteRef | null // 引用某条消息
  pinned?: boolean // 用户置顶（本地）
  reactions?: string[] // 表情回应（本地）
  createdAt: number
}

// 会话元信息
export interface SessionMeta {
  sessionId: string
  sessionPath: string
  title: string
  agentId?: string
  agentName?: string
  createdAt: number
  updatedAt?: number
  archived?: boolean
  pinned?: boolean
}

// 连接配置（UI 收集 / 启动器注入）
export interface ConnectionConfig {
  wsUrl: string // 不含 /ws，如 ws://127.0.0.1:8787
  httpBase: string // REST 基址，如 http://127.0.0.1:8787
  token: string
  autoConnect?: boolean // 启动器注入：true 时应用启动即自动连接
  /** 这一次请求要打到哪一枚仓库（用户 2026-10-16 第 1 条：两张画布的同一域节点要能各挂各的库）。
   *  没给 = 用界面那枚全局库位，行为逐字不变。 */
  kbVaultId?: string | null
  /** 这一枚库**能不能写**：由带 `kbVaultId` 的那一方一起交来（清单那一格的读数），
   *  不许去读全局那枚库的只读位 —— 那是另一枚库的说法。缺省按最保守的一档（只读）。 */
  kbVaultReadonly?: boolean
}

// ===== Desk（书桌 / 工作台） =====
export interface DeskFile {
  name: string
  isDir: boolean
  size?: number
  mtime?: string
}

export interface DeskSearchResult {
  name: string
  relativePath: string
  parentSubdir: string
  isDir: boolean
  size?: number
  mtime?: string
}

// ===== Channels（多 Agent 频道） =====
// -7 (MS-4 S7)：频道级设置组。消费点 = 真实链路（ticker guard 上限 /
// scheduler generate 的 model+system），非面板自嗨的假控件；proactive 由 S3 落链，
// toolMode 由 -16 (S16) 落链（成员回复工具档位），均为入库后直接消费同一字段，
// 不再二改 schema。
export interface ChannelProactive {
  /** S3 主动插话总开关 */
  enabled?: boolean
  /** 检查间隔（毫秒，>0；缺省 31min 对齐 IcesyAgent triggerReminder） */
  intervalMs?: number
  /** 到点概率（0~1，缺省 1） */
  probability?: number
  /** S3 插话指令（≤500 字，空/缺省 = 默认插话指令；scheduler 主动轮拼进 system） */
  prompt?: string
}

export interface ChannelSettings {
  /**
   * 工具权限档（-16 S16 真消费）：auto=默认放行 | noTools=禁用工具走单轮 |
   * ask=危险工具诚实拒绝（群聊无交互审批宿主，不弹批准框）。
   */
  toolMode?: 'auto' | 'full' | 'noTools' | 'ask'
  /** 唤醒链轮次上限；缺省 = 动态默认 max(1,成员数)×系数（ticker guardLimitOf 覆写） */
  guardLimit?: number
  /** 成员回答字数上限（0/缺省=不限；scheduler 拼「回答约束」段进 system） */
  reChars?: number
  /** 成员回答字数下限（0/缺省=不限；P2 复刻 IcesyAgent replyMinChars，与上限同段消费） */
  replyMinChars?: number
  /** 频道级模型覆写：优先于成员 agent.chatModel */
  modelOverride?: string
  /**
   * 覆写那一格所属的**供应商**（与 modelOverride 成对，缺任一格 = 覆写不成立）。
   * 为什么要单独存：只给模型名时后端只能按名字反推供应商（`llm-runtime.modelToProvider` 那一判据），
   * 而**跨供应商存在同名模型** —— 反推错了就把请求打到错的 base 上，且这一轮看起来"正常失败"。
   * 界面从模型候选下拉里选，选出来天然是 `{id, provider}` 二元组（与单聊/档案卡同一份候选判据）。
   */
  modelOverrideProvider?: string
  /** S3 主动插话配置（本卡仅存设置，S3 落链消费） */
  proactive?: ChannelProactive
  /** Batch 3 ()：单频道在途上限（0/缺省 = 常量 8）；单频道突发排队保护 */
  inflightChannelMax?: number
  /** Batch 3 ()：去重窗口秒数（0/缺省 = 常量 600）；同一 (channel, msgId) 在此窗口内只触发一次 */
  dedupTtlSec?: number
}

export interface Channel {
  id: string
  name: string
  description?: string
  pinned?: boolean
  members: string[]
  lastMessage?: string
  lastSender?: string
  lastTimestamp?: string
  messageCount?: number
  newMessageCount: number
  isDM?: boolean
  /** 这条私聊的「对面那位助手」（头像/名字、「助手信息」节点按它认人）；存量种子 c2/c3 就是这一形 */
  peerId?: string
  peerName?: string
  /** -7：频道设置组（GET 列表回传 + 独立 settings 端点） */
  settings?: ChannelSettings
  /**
   * 成员「读到哪了」的光标（2026-11-16 对齐 IcesyAgent：agent 侧 channels.md 存 last-read cursor）。
   * 落盘随频道文档走（channels-store 整档序列化），开机由 ticker 水合 —— 没有它，后端一重启
   * 成员就把最近的历史当未读再答一遍（10 分钟续跑窗口只缓解不根治）。
   * msgId 是主锚（删改不漂移），ts 是次锚（历史档没有 msgId），index 只是最后兜底。
   */
  cursors?: Record<string, ChannelReadCursor>
}

/** 一位成员在一条频道里的已读光标（见 Channel.cursors 注释的三级锚） */
export interface ChannelReadCursor {
  /** 已读到的那一条的 msgId（服务端新消息都有；导入的旧档可能没有） */
  msgId?: string
  /** 已读到的那一条的时间戳（msgId 缺位时的次锚） */
  ts?: string
  /** 写入时的数组下标（锚全找不到时的兜底，水合时钳进 [0, 长度]） */
  index: number
}

export interface ChannelMessage {
  sender: string
  timestamp: string
  /**
   * 消息身份（2026-09-28）：戳只有**秒**级精度，而一条 `@A @B` 会在同一秒落下两张 system 卡片
   * ⇒ 按 (sender,timestamp) 改/删"那一条"其实一次动了多条（实测 removed:2）。
   * 新消息由服务端带 `msgId`；导入的历史档案可以没有它（那些仍按旧二元组寻址，命中多条会被拒）。
   */
  msgId?: string
  body: string
  quote?: { sender: string; body: string }
  /**
   * 「这一句是新一次主动私聊的开头」（只有主助手的 dm 工具会写它）。
   * ticker 数私聊连续发言时在这一条**断开** —— 否则上一轮已经说到跳数上限的私聊
   * 会永久叫不醒对面（新开一轮也发不出去）。
   */
  dmOpener?: boolean
  origin?:
    // toolsUsed：成员本轮真调过的工具（scheduler 从引擎 TOOL_CALLS 摘出）→ 群气泡显示"用了几个工具"
    // 后三格 = 过程本体（与单聊同一份形状：逐轮轨迹 / 思考 / 那批工具卡记录），
    // 群页与融合后的对话面据此渲染交错过程；写侧「没过程就不写」，读侧据此整格不出现。
    | {
      kind: 'agent'
      agentId: string
      agentName: string
      toolsUsed?: Array<{ name: string; ok: boolean }>
      toolCalls?: Array<Record<string, unknown>>
      trajectory?: Array<Record<string, unknown>>
      thinking?: string
    }
    /**
     * 外部控制（接管）代发：这句是外部控制者**借这位助手之口**说的（2026-09-27 实装）。
     * 该联合成员早已有声明却从无生产者，本卡把它接成真形状 ——
     * 渲染侧只读 `agentId` 定身份（见 group-chat-store `msgAgentId`），所以气泡仍归她，
     * 而 `controllerName` 让界面能标出「借其口」并在事后留痕：谁替她说的、哪一次接管。
     */
    | {
      kind: 'external_control'
      agentId: string
      agentName: string
      leaseId: string
      controllerName: string
      controllerKind: string
    }
    // -11 (S11)：@委派蜂群任务的内联卡片消息（sender='system'，走 taskRef 渲染分支）
    | { kind: 'task'; agentId: string; agentName: string }
  /** 任务卡锚点 + 写入时状态快照（实时状态真相源=swarm roster，查无才回落） */
  taskRef?: { taskId: string; title: string; assignee: string; status: string }
}

// ===== Agents（频道成员 / 知识库归属） =====
export interface Agent {
  id: string
  name: string
  /**
   * 续：英文名（ASCII slug）—— 与 id / `data/agents/<id>/` 文件夹名恒等，
   * 界面只显示 `name`（中文名）。真相源 = `data/agents/<id>/agent.json`。
   */
  englishName?: string
  yuan?: string
  isPrimary?: boolean
  hasAvatar?: boolean
  chatModel?: string
  memoryMasterEnabled?: boolean
  /** -4 (S4)：派单说明书视图字段（真相源=agentConfigs[id].publicDescription，列表端单源透出） */
  publicDescription?: string
  /** -8 (S8)：空闲徽标视图字段（真相源=mock ticker busyMembers 引用计数，非成员在生成应答时为 'idle'） */
  status?: 'busy' | 'idle'
  /**
   * 接管（2026-09-27）：外部控制者暂代这位助手说话。随名册一并透出，
   * 于是全仓各头像面不必各发一次请求才知道「她今天不是她自己」。
   * 真相源 = `src/runtime/multi-agent/takeover.ts` 的租约表（只活在进程内存，重启即解除）。
   */
  takeover?: AgentTakeoverView
}

/** 接管状态的展示视图（后端 `TakeoverStore.viewOf` 的镜像；刻意不含持有者凭据 leaseId） */
export interface AgentTakeoverView {
  active: boolean
  /**
   * 接管者的登记 id（只在真有租约时下发）。**改名之后界面必须还能认出是同一个人** ——
   * 按名字认的话，用户在登记表里改一次名就把同一条约算成两个人接手（分色键与归属键都跟着散）。
   * 它不是凭据（凭据是 leaseId / 口令），只是「是谁」的稳定指称。
   */
  controllerId?: string
  controllerName?: string
  /** mcp / skill / rest / ui …（缺省按 rest 显示） */
  controllerKind?: string
  /**
   * 接管模式（名单唯一住 `runtime/multi-agent/takeover-modes.ts` 的注册表，此处只引不抄）。
   * **只在真有租约时随名册下发**，与 `tone` 同口径。P0 只有 `delegate` 可能出现 ——
   * 分流点还没按模式分叉，所以未接线的模式在接管请求里就被拒（界面不会说出没发生的事）。
   */
  mode?: TakeoverModeId
  note?: string
  /** 剩余秒数（向上取整；无租约 = 0） */
  secondsLeft?: number
  /** 待答收件箱条数（被接管期间本来会叫醒她的消息） */
  pendingCount?: number
  /**
   * 待投递回浏览器的代答条数（后端 `viewOf` 自 就在发，此前镜像漏了这条 ⇒ 界面读不到）。
   * 关键在**它与 active 无关**：租约到期或解除后仍可能压着几条，浏览器必须继续取回（）。
   */
  outboundCount?: number
  /**
   * 两条队列满被丢弃的累计条数（**收件箱 + 出件箱之和**；0 = 一条没丢；不为零必须在界面上说出来）。
   * ⚠ 这一格是合数，别拿它单独说「收件箱丢了」—— 那两件事的下一步不同，拆开看下面两格。
   */
  droppedCount?: number
  /** 其中收件箱丢的（接管者一直没来取 ⇒ 你说的话没了） */
  pendingDroppedCount?: number
  /** 其中出件箱丢的（浏览器没在搬 ⇒ 她的动作记录进不了对话框） */
  outboundDroppedCount?: number
  /**
   * 接管分色档位（1..6；服务端在名册装配处一次算清，**按接管人分配** —— 同一接管人麾下多位助手
   * 同色、不同接管人不撞档）。见 `runtime/multi-agent/takeover.ts` 的 `assignTakeoverTones`
   * 与 `styles/alpha-design-tokens.css` 的 `--an-tone-<n>-fg/bg`。缺档时界面落回第 6 档（原危险红）。
   */
  tone?: number
}

// ===== Knowledge（知识库） =====
export interface KbAgent {
  id: string
  label: string
  count: number
}

export interface KbFile {
  name: string
  title: string
  category?: string
  domain?: string
  /**
   * 服务端派生：这篇在库根内的**真相对目录**（Obsidian 的 folder，2026-10-09 起按文件夹分类）。
   * 库根自己 = 空串；分隔符统一 `/`。刻意与 `domain` 分开：domain 是 frontmatter 里的一个属性，
   * 而这一格回答"盘上这个文件到底躺在哪个夹里"，由扫盘得出、不落 frontmatter（两处都写就是两个真相）。
   */
  folder?: string
  status?: string
  tags: string[]
  aliases: string[]
  owner?: string
  source_agent?: string
  modified?: string
  /** 服务端派生：盘上的出生时刻（Obsidian 排序那两档 Created time）；读不到就不给这一格 */
  created?: string
  body_snippet?: string
  needs_verification?: boolean
  refined_at?: string
  half_life_days?: number
  related?: string[]
  /** 服务端派生：正文内联 #标签（区别于 frontmatter 的 tags 属性；编辑不会写回它） */
  inlineTags?: string[]
  /** 服务端派生：正文 [[双链]] 目标原文（反链面板与渲染侧断链判定用） */
  links?: string[]
  /** 服务端派生：这篇档的头部出现了哪些属性名（右侧「全部属性」的全库用量计数用；值不在这里） */
  propKeys?: string[]
}

export interface KbSearchHit {
  filename: string
  title: string
  domain?: string
  /** 这一命中住在库里哪个目录（'' = 库根）。跨目录同名档是常态，光有文件名认不出是哪一篇 ——
   *  检索后的那份清单靠它把两篇分开（判据在 `kb-store` 的 listOf，服务端两条命中都在 `routes-knowledge`）。 */
  folder?: string
  score?: number
  // nodes-72: semantic 真实现后如实分层（semantic=embedding 层 / jaccard / literal;
  // 'embedding' 为旧口径保留兼容）
  method?: 'embedding' | 'semantic' | 'jaccard' | 'literal'
  file?: string
  snippet?: string
  matchPosition?: number
}

/**
 * 知识库的一档读法。判据在 mock/knowledge-runtime.ts 的 kbOwnerMatcher 一处（别在调用方各拼一份）。
 *  · `all`    = 统一库全部 —— 用户 2026-10-20「总的知识库统一在一个地方，方便管理，我们通过标签来区分内容归属」；
 *  · `global` = 没挂 `agent:` 归属标签的那一档（= 他说的「全体」内容）；
 *  · `agent`  = 只看某一位助手名下的那几篇（工作流「知识库来源」节点的隔离档，有锁钉着）。
 */
export type KbScopeKind = 'all' | 'global' | 'agent'

// ── Stream Buffer Types ──

/** 流式事件联合类型 — 服务端 → 客户端的所有流式事件 */
export type StreamEvent =
  | { type: 'text_delta'; sessionPath: string; sessionId?: string; delta: string }
  | { type: 'thinking_start'; sessionPath: string; sessionId?: string }
  | { type: 'thinking_delta'; sessionPath: string; sessionId?: string; delta: string }
  | { type: 'thinking_end'; sessionPath: string; sessionId?: string }
  | { type: 'mood_start'; sessionPath: string; sessionId?: string; yuan?: string }
  | { type: 'mood_text'; sessionPath: string; sessionId?: string; delta: string }
  | { type: 'mood_end'; sessionPath: string; sessionId?: string }
  | { type: 'tool_start'; sessionPath: string; sessionId?: string; id?: string; name: string; input?: any }
  | { type: 'tool_end'; sessionPath: string; sessionId?: string; id?: string; name?: string; success?: boolean; details?: any }
  | { type: 'content_block'; sessionPath: string; sessionId?: string; block: ContentBlock }
  | { type: 'plugin_card'; sessionPath: string; sessionId?: string; pluginId: string; content: string }
  | { type: 'card_start'; sessionPath: string; sessionId?: string; attrs?: { type?: string; plugin?: string; route?: string; title?: string } }
  | { type: 'card_text'; sessionPath: string; sessionId?: string; delta: string }
  | { type: 'card_end'; sessionPath: string; sessionId?: string }
  | { type: 'turn_end'; sessionPath: string; sessionId?: string }
  | { type: 'compaction_start'; sessionPath: string; sessionId?: string }
  | { type: 'compaction_end'; sessionPath: string; sessionId?: string }
  | { type: 'compaction_result'; sessionPath: string; sessionId?: string; summary?: string }

/** 流状态 */
export interface StreamState {
  streaming: boolean
  messageId: string | null
  textLength: number
  thinkingLength: number
  hasContent: boolean
}

/** 缓冲区快照（调试 / 恢复用） */
export interface StreamBufferSnapshot {
  hasContent: boolean
  messageId: string | null
  text: string
  thinking: string
  mood: string
  moodYuan: string
  inThinking: boolean
  inMood: boolean
}
