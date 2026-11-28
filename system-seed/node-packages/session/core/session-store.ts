/**
 * session-store.ts — 会话管理 (服务端落盘同步 + localStorage 离线兜底)
 * ============================================================================
 * 功能:
 *   - 新建 / 切换 / 删除 / 重命名 会话
 *   - 每个会话独立消息历史
 *   - 持久化真相源 = mock 后端 data/sessions/ 每会话一文档（Phase C，
 *     开机水合 + 节流写回）；localStorage (key: 'openaziya_sessions') 降为
 *     离线兜底缓存（首启自动把存量迁移上传）
 *   - 会话列表可放侧栏顶部
 * ============================================================================
 */

import { ref, watch, computed, type Ref, type ComputedRef } from 'vue'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch, type RestOpts } from '../../net/core/net-rest.ts'
import { logger } from '../../../src/core-logger.ts'
import { mergeSessionLists, diffAgainstSnapshot, diffIncremental, quickSig, heavySigOf } from './session-sync.ts'
import { POPOUT_HASHES } from '../../../src/sys-boot-entry.ts'
import { mergeSessionMessages } from './session-merge.ts'
import { putFeedback, removeFeedback } from '../../chat/core/chat-message-feedback.ts'
// 会话类型判定唯一出口（不许在本文件再读旧标记 —— temp-voice ⑤ 锁钉着）
import { sessionKindOf, resolveSessionTarget, type SessionTarget } from './session-target.ts'
import { SUPER_AGENT_KIND } from '../../../src/dev-temp-session.ts'
// 会话级分支那一族（C 批）：三格的语义 + 抄历史的判据一处，服务端那条口与本存储共读这一份
import {
  buildForkDoc, cloneForkMessages, forkFieldsOf, planFork,
  type SessionForkFields, type SessionKind,
} from './session-fork.ts'
// platform-08-1 V6: 工具调用展示契约（与 ToolCallCard / 轨迹视图同源，禁止各自造形状）
import type { ToolCallRecord, TrajectoryTurn } from '../../tool/core/tool-call-record.ts'
// 「会话即任务卡」：卡与投递账挂在会话文档上（同一条事件流），形状与判据只住 session-card.ts
import type { SessionCard } from './session-card.ts'
// Super Agent 编排账：票据/指派同样挂在编排会话文档上（形状与判据只住 orchestration.ts）
import type { OrchestrationState, ReportState } from '../../agent/core/core-orchestration.ts'
import type { SessionCompaction } from '../../agent/core/core-context-compaction.ts'
import type { MessageFeedbackItem, MessageRating } from '../../chat/core/chat-message-feedback.ts'
// 手动 bash 的审批痕（形状与三态判据住 runtime/agent/approval.ts，这里只负责追加进会话文档）
import type { ApprovalAudit } from '../../takeover/core/takeover-approval.ts'
// Super Agent 工作台状态：判据与形状只住在 runtime/workbench/state.ts 一处（不再留占位副本）
import type { WorkbenchState } from '../../../src/core-state.ts'
/** 会话文档里最多留多少条审批痕（只丢最旧；与消息列表同一条「不许无限膨胀」纪律） */
const SESSION_AUDIT_MAX = 50

/**
 * ★ 2026-11-08：这扇窗要不要**拥有**会话库（水合 / 写回 / 深侦听）。
 *
 * 病（用户报「设置、日志、浏览器、仓库四扇窗一起开就很卡」）：
 * 五扇窗是**同一份包指到不同 hash** 的第二颗渲染进程，而 `App.vue` 静态 import 本模块
 * ⇒ **模块求值那一刻就 `syncToServer()`**，于是每扇窗都各自：
 *   · 拉一遍 `/api/sessions/store` —— 现读 **43.1MB / 32 份**；
 *   · JSON.parse 727ms + 首遍深代理 372ms ≈ **1.1s 纯主线程 CPU**（真数据实测）；
 *   · 常驻 0.6~1GB 内存（三份 reactive 副本）；
 *   · 再挂一份整库深侦听（非流式改动 356ms/次）。
 * 而设置 / 仓库 / 日志 / 内置浏览器这四块面板**零引用会话库**（逐个 grep 过）——
 * 这些开销 100% 是白烧的。
 *
 * 判据只认 hash（与主进程拼 URL 读的是同一张 POPOUT_HASHES 表，不另写一份）：
 * 四扇独立窗一律不做会话宿主；主窗（hash 为空/不匹配）照旧。
 * ⚠ 将来哪扇 popout 真要用会话：**别在这里加白名单分支**——先问「这扇窗该不该长成
 * 会话宿主」，是就把 hash 从 POPOUT_HASHES 里摘出去（那是"它不是 popout"的语义）。
 */
function isPopoutWindow(): boolean {
  if (typeof window === 'undefined') return false
  const path = String(window.location?.hash || '').replace(/^#/, '').split('?')[0].replace(/\/+$/, '')
  const seg = path.split('/')[1] || ''
  return (Object.values(POPOUT_HASHES) as readonly string[]).includes(seg)
}
/** 本窗是不是会话宿主（只有主窗是）。false ⇒ 不水合、不写回、不挂侦听。 */
const SESSIONS_HOST = !isPopoutWindow()
/** 诊断/单测用：本窗是不是会话宿主（false = popout 窗，不水合/不写回/不挂侦听） */
export function sessionStoreHost(): boolean { return SESSIONS_HOST }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  nodeId?: string
  nodeType?: string
  model?: string
  timestamp: number
  streaming?: boolean
  /** AA3.1: 生成被中断标记（用于 AI 回复尾加「已停止」灰标） */
  interrupted?: boolean
  /** AA3.2: 流式思考积累文本（ReasoningRow 折叠展示） */
  thinking?: string
  /** AA3.4: 用户消息附件名清单（文档注入） */
  attachments?: string[]
  /** 「会话即任务卡」的 inject 档：这条是补充上下文（不触发新一轮），带投递 id 可回溯。
   *  刻意只加痕不改形状 —— 它仍按 user 消息进历史，界面后续可据此标「注入」而不是「你」说。 */
  injected?: { deliveryId: string }
  /** 插话送达标记（2026-11-15 用户报「不知道有没有看到」）：onSteeringDelivered 落牌，
   *  界面据此在气泡下摆一行「已插话」—— 屏上可见「这句已进模型上下文」。 */
  steered?: boolean
  /** Super Agent 编排：这条消息是助手回传（带票/指派痕，供编排者对账与事后回溯）。
   *  与 injected 同一条纪律：只加痕不改形状，它仍是一条普通消息。 */
  orchestration?: { ticketId: string; assignmentId: string; report?: ReportState }
  /** （对齐 TRAE）：用户消息携带的技能名标签（模板注入 system_prompt，气泡只显示技能名） */
  skillNames?: string[]
  /** ui-61: 随消息附上的图片（url = 已上传的 /media 路径；未上传时是 data URL）*/
  images?: { name: string; url: string }[]
  /**
   * 接管（，2026-09-27；收拢）：这条助手消息是外部控制者**借她的口**说的话。
   * 单聊会话文档只有浏览器写（300ms 整档 PUT），所以代答必须由浏览器落盘；
   * 这个字段就是那趟投递回来后留下的痕 —— 气泡上标「借其口」，事后也查得清。
   *
   * `working` = 控制者**还在这一回合里**（`upsertTakeoverTurn` 的归并靶子），正文定稿即摘；
   * `tool` = 最近一次操作的工具名，只进「借其口」的悬浮说明 —— 过程本身看 `toolCalls`，
   * 与未接管用的是同一个字段、同一张 ToolCallCard。
   *
   * 删掉了并立的 `takeoverProcess`：控制者的过程与普通代答本来就是**同一条消息的两半**，
   * 用两种形状表达一件事 = §0 硬规则 2 的反例，也正是用户 2026-09-28 否掉的「特殊的形式」
   * （那条虚线「接管操作」行）。盘上历史消息里残留的该键既无生产者也无消费者。
   */
  takeover?: { controllerName: string; controllerKind?: string; agentId?: string; leaseId?: string; tool?: string; working?: boolean }
  /** V2: 本回复自动调用的技能名清单（气泡尾徽章展示） */
  skillCalls?: string[]
  /** V4: 失败类别（backend=后端不可达/model=模型配置问题/generic=其他）→ 气泡内错误卡 */
  errorKind?: 'backend' | 'model' | 'generic'
  /** platform-08-1 V6: 本轮工具调用记录（气泡内 ToolCallCard 渲染 + 轨迹视图 TOOL 行）
   *  形状 = runtime/agent/tool-call-record.ts 的 ToolCallRecord（全链路唯一契约） */
  toolCalls?: ToolCallRecord[]
  /** b（对齐 dsh trajectory）：逐轮轨迹 —— 思考与工具调用按发生顺序交错，
   *  气泡内按序渲染「思考行 → 工具卡片 → 思考行 → …」，而不是把工具汇总到消息尾部。
   *  形状住 runtime/agent/tool-call-record.ts 的 TrajectoryTurn 一处（那里写了为什么不在这里重抄）：
   *  逐轮的 llmMs/toolMs/usage 都在那条上，轨迹视图靠它分辨「慢在模型」还是「慢在工具」。 */
  trajectory?: TrajectoryTurn[]
  /** 本轮实际喂给模型的工具契约（名字 → JSON Schema）。轨迹详情抽屉的 Schema 页吃它；
   *  刻意不从注册表现查 —— 历史轨迹要显示**当时**那份契约，被白名单/群聊档位裁过的痕迹才可信。 */
  toolSchemas?: Record<string, unknown>
  /** 上下文压缩检查点（吸收 DSH 的 compact-checkpoint）：这一条**是**某次压缩产出的摘要时，
   *  带那一档的 id。有它才不用再靠正文前缀认摘要（前缀认法留给盘上那批老数据）。 */
  checkpointId?: string
  /** ui-42: 真实 LLM 响应计量 (usage-expanded 契约) —— 本地 Ollama 无 cache 字段 → 该格不渲染 */
  usage?: {
    input?: number
    output?: number
    cacheTokens?: number
    /** 缓存写入 token（Anthropic cache_creation_input_tokens）；provider 没报就不写 */
    cacheWriteTokens?: number
    reasoning?: number
    model?: string
    durationMs?: number
    /** 工具调用件数（**不是**「步」；步 = rounds。两处读数各说各的事） */
    steps?: number
    /** 内核循环步数 = LLM 往返次数 —— lib/chat-stats 里「步」的唯一来源 */
    rounds?: number
    /** 参与折叠的真请求数（rounds 缺席时的降级读数：只数到报过 usage 的步） */
    requests?: number
    /**
     * 这一回合**是怎么结束的**（内核实测，不是猜的）：completed / max_turns / aborted / error。
     * 为什么值得占一格：被轮次上限截断的回合活可能只干了一半 —— 界面上若只说「完成」，
     * 用户就会拿这半截当成品（§1.6「没做完不许说成做完了」的界面版）。
     */
    stopped?: 'completed' | 'max_turns' | 'aborted' | 'error'
    contextTokens?: number
    /** ui-50: 上下文用量明细（dsh 式「上下文已用 X% ~Y/Z + 分类明细」浮层数据源）。
     *  used 优先取上游真实 prompt_tokens，breakdown 为字符数/3 估算（source 标注来源）。 */
    context?: {
      limit: number
      used: number
      source?: 'upstream' | 'estimated'
      breakdown?: { system: number; tools?: number; messages: number }
      /** 本回合内核**运行中**压缩掉的条数（0/缺省 = 没压过）。界面据它在对话里画那一行痕 */
      compacted?: number
      compactedMode?: 'llm' | 'extractive'
    }
  }
}

export interface Session {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  /** Y2: 置顶标记 (可选字段, 旧 localStorage 数据无此键仍可正常加载) */
  pinned?: boolean
  /** ui-29 V7: 未读计数 —— 新消息到达非活跃会话 +1, 打开/切换该会话清零;
   *  旧 localStorage 数据无此键兼容 (缺省视为 0)。 */
  unread?: number
  /** ui-44 V3: 所属工作区分组名 (DC harness 的 workspace 概念映射);
   *  空/缺省 = 未分组。组名集合由 store.groups 持有 (支持空组)。 */
  group?: string
  /** ui-45 (用户 2026-09-13「新会话应像 DC 开新窗口」): 空白会话——
   *  新建后仅在「当前选中」时显示于列表 (DC blank session 语义),
   *  首条消息落入时固化 (blank=false) 并正常入列。旧数据无此键兼容。 */
  blank?: boolean
  /** AA3.4: 会话级元数据 (权限开关等) */
  meta?: Record<string, unknown>
  /** 「会话即任务卡」的状态与投递幂等账（判据/状态机住 runtime/agent/session-card.ts）。
   *  与 messages 同一份文档 ⇒ 复用既有事件流与乐观锁，不另起第二份会话存储。旧档无此键 = todo。 */
  card?: SessionCard
  /** Super Agent 编排账（票据 + 指派，判据住 runtime/agent/orchestration.ts）。
   *  挂在**编排会话**这一份文档上：投递/回传仍走各自的会话消息，账与消息同一条事件流。
   *  旧档无此键 = 还没编排过任何东西（读口回 undefined，不补默认值）。 */
  orchestration?: OrchestrationState
  /** Super Agent 工作台状态（需求草稿 + 影子判定；S1 只追加记录，不参与会话列表/编排判定）。
   *  旧档无此键 = 还不是工作台；水合与写回沿用同一份会话文档，不另建存储。 */
  workbench?: WorkbenchState
  /** : 会话工作目录（对齐 dsh：会话级固化，作为文件工具与命令的执行根 + 写类工具的沙箱边界）。
   *  缺省 = 未指定 → 工具不限制路径（存量行为）。 */
  cwd?: string
  /** 乐观锁版本号（多人编辑防中断）：
   *  每次写回服务端时 +1；后端收到 PUT 时校验 version，不匹配则返回 409。
   *  旧数据无此键兼容（缺省视为 0，首次写回自动赋值）。 */
  version?: number
  /** 2026-10-04 归档（复刻 WorkBuddy「数据管理 → 归档的任务」）：
   *  软标记 —— 归档**不删任何数据**，只把这个会话从常驻列表里收进归档中心，
   *  可原样取消归档回到列表。旧数据无此键 = 未归档（缺省 falsy 即活会话）。 */
  archived?: boolean
  /** 归档时刻（ms）。归档中心按它倒序排；未归档为 undefined。
   *  与 updatedAt 分开：updatedAt 是会话自身的最后活动时刻，取消归档后
   *  归档中心要仍显示「你何时归档的」，而不是被后续活动改写。 */
  archivedAt?: number
  /** 上下文压缩留下的检查点（append-only，一档一条；折掉的原文留在条目里，不发给模型）。
   *  为什么单独一档而不是就地删干净：删了就没法回答「这次省了多少」，摘要写坏了也没人能回滚。 */
  compactions?: SessionCompaction[]
  /** 单条回复的赞/踩（按消息 id 记，log-only，绝不进模型历史；判据在 lib/message-feedback.ts）。
   *  刻意不挂在 ChatMessage 上：那一格整个进历史装配的输入面，挂上去就等于把评价喂给模型。 */
  feedbacks?: MessageFeedbackItem[]
  /**
   * 会话级分支（C 批，2026-10-15，取证 `docs/qoder-agent-parity-20261015.md` §4.2）：
   * 对面这一族**只有三格**，且明确没有 `parentSessionId` / `forkedFrom` / 兄弟树（那些字面量在
   * bundle 里 0 命中）。所以这里也只加这三格，**一层来源指针**：新会话知道自己从哪一条来，
   * 不知道自己有几个孩子 —— 孩子要从盘上反查（读口 GET /api/agent/session/forks），反查不是模型。
   * 三格的语义与归一化判据一处 `runtime/agent/session-fork.ts`（两侧共读，不各写一份）。
   * 旧文档没这三格 ⇒ 一律按「不是分出来的」读（`forkFieldsOf`），不猜。
   */
  originSessionId?: string | null
  /** `'standard'` = 普通会话｜`'sideChat'` = 侧边任务（与主任务同环境并行，取证 §9）｜`'superAgent'` = 前台总管 */
  sessionKind?: SessionKind
  /** 这条会话的工作区根是**从来源继承来的**，不是它自己的决定（对面拿它换 sourceWorkspacePath） */
  inheritedFromFork?: boolean
}

export interface SessionStore {
  sessions: Ref<Session[]>
  activeSessionId: Ref<string>
  messages: ComputedRef<ChatMessage[]>
  activeSession: ComputedRef<Session | undefined>
  createSession: (title?: string) => string
  switchSession: (id: string) => void
  deleteSession: (id: string) => void
  /** 2026-10-04 归档（复刻 WorkBuddy）：软标记，从常驻列表收进归档中心，数据不删 */
  archiveSession: (id: string) => void
  /** 取消归档：从归档中心原样放回常驻列表 */
  unarchiveSession: (id: string) => void
  renameSession: (id: string, title: string) => void
  togglePin: (id: string) => void
  /** ui-44 V3: 工作区分组 (DC workspace 映射) —— 组名集合与成员归属 */
  groups: Ref<string[]>
  createGroup: (name: string) => void
  renameGroup: (oldName: string, newName: string) => void
  deleteGroup: (name: string) => void
  assignGroup: (sessionId: string, group: string) => void
  addMessage: (msg: ChatMessage, sessionId?: string) => void
  updateMessage: (msgId: string, content: string, extra?: Partial<ChatMessage>, sessionId?: string) => void
  deleteMessage: (msgId: string) => void
  regenerateFrom: (index: number) => ChatMessage | undefined
  clearMessages: () => void
  replaceMessages: (list: ChatMessage[], sessionId?: string, compaction?: SessionCompaction) => void
  /** 检查点那一组换一份（恢复时要用「标了 restoredAt」的那一份覆盖）——
   *  刻意不复用 replaceMessages：一条口一个语义，否则调用方永远猜不到第三个参数改的是什么。 */
  setCompactions: (entries: SessionCompaction[], sessionId?: string) => void
  /** 给一条回复记一票（`rating: null` = 取消）；返回是否真落了新事件（重复点同一票不落）。 */
  setMessageFeedback: (messageId: string, rating: MessageRating | null, sessionId?: string) => boolean
  findSession: (id: string) => Session | undefined
  findMessage: (msgId: string) => ChatMessage | undefined
  genMsgId: (role: string) => string
  /** 「会话即任务卡」读口（旧档无卡 = undefined，由调用方按 todo 处理） */
  cardOf: (sessionId?: string) => SessionCard | undefined
  /** 卡写口：只由投递/轮次钩子调用；顺手更新 updatedAt 并触发既有写回节拍 */
  setCard: (sessionId: string, card: SessionCard) => void
  /** 编排账读口（旧档无账 = undefined，由调用方按「还没拆活」处理） */
  orchestrationOf: (sessionId?: string) => OrchestrationState | undefined
  /** 编排账写口：只由编排状态机/宿主调用；updatedAt 只前进不后退，并触发既有写回节拍 */
  setOrchestration: (sessionId: string, state: OrchestrationState) => void
  /** 工作台读口（旧档无工作台 = undefined） */
  workbenchOf: (sessionId?: string) => WorkbenchState | undefined
  /** 工作台写口：只由 L0/L1 影子记录调用；updatedAt 只前进不后退，并触发既有写回节拍 */
  setWorkbench: (sessionId: string, state: WorkbenchState) => void
  /** : 设置/清除会话工作目录（空串 = 清除） */
  setCwd: (sessionId: string, cwd: string) => void
  /** 加一个附加工作目录（真进了写口沙箱的根清单，判据见 executors/fs-common.ts）；重复或等于主根则不加成 */
  addSessionRoot: (sessionId: string, dir: string) => boolean
  /** 追加一条审批痕（当前唯一生产者 = 工作区面板的手动 bash）；会话不存在则返回 false */
  appendSessionAudit: (sessionId: string, row: ApprovalAudit) => boolean
  /** Layer 3: 标记会话正在流式生成（syncToServer 跳过写回，避免多人编辑冲突） */
  markStreamingStart: (sessionId: string) => void
  /** Layer 3: 流式结束，释放标记并立即触发一次写回 */
  markStreamingEnd: (sessionId: string) => void
}

const STORAGE_KEY = 'openaziya_sessions'
const ACTIVE_KEY = 'openaziya_active_session'
/** 分片键前缀 + 索引键（2026-11-09）：34MB 整库镜像拆成一档一个 key。
 *  `openaziya_sessions` 只作为**老格式迁移源头**保留，迁移后即删除，不再按拍重写。 */
const SHARD_PREFIX = 'openaziya_session:'
const INDEX_KEY = 'openaziya_sessions_index'

function loadSessions(): Session[] {
  // 非会话宿主窗不读兜底缓存：那 43MB 的 JSON.parse 在 popout 里同样是白烧
  if (!SESSIONS_HOST) return []
  try {
    // ① 新格式：索引（顺序）+ 每档三个分片（轻档 / messages / 其余大数组）
    const idxRaw = localStorage.getItem(INDEX_KEY)
    if (idxRaw) {
      const ids = JSON.parse(idxRaw)
      if (Array.isArray(ids) && ids.length) {
        const out: Session[] = []
        for (const id of ids) {
          const raw = localStorage.getItem(SHARD_PREFIX + String(id))
          if (!raw) continue
          const light = JSON.parse(raw) as Record<string, unknown>
          const msgRaw = localStorage.getItem(SHARD_PREFIX + String(id) + MSG_SUFFIX)
          const arrRaw = localStorage.getItem(SHARD_PREFIX + String(id) + ARR_SUFFIX)
          // ⚠ 上一版分片把正文（甚至 compactions）留在轻档里：只要轻档里还有数组就得拆一次
          const mixed = Object.values(light).some((v) => Array.isArray(v))
          if (mixed) {
            // 顺序不能反：先删旧 key 再写新份 —— 旧 key 与新份会同时占着双份正文，
            // 34MB 库按这个写法中途必撞配额（实测旧镜像迁移时踩过一次）。
            const doc = {
              ...light,
              ...(arrRaw ? JSON.parse(arrRaw) : {}),
              messages: Array.isArray(light.messages) ? light.messages : (msgRaw ? JSON.parse(msgRaw) : []),
            } as Session
            try {
              const split = splitDoc(doc)
              try {
                localStorage.removeItem(SHARD_PREFIX + doc.id)
                localStorage.setItem(SHARD_PREFIX + doc.id + MSG_SUFFIX, JSON.stringify(split.messages))
                localStorage.setItem(SHARD_PREFIX + doc.id + ARR_SUFFIX, JSON.stringify(split.others))
                localStorage.setItem(SHARD_PREFIX + doc.id, JSON.stringify(split.rest))
              } catch (e) {
                // 拆一半失败 ⇒ 把整档原样写回（宁可还是旧格式，也不许少半份）
                try { localStorage.setItem(SHARD_PREFIX + doc.id, raw) } catch { /* 尽力而为 */ }
                throw e
              }
              localHeavy.set(doc.id, heavySigOf(doc as unknown as Record<string, unknown>))
            } catch (e) { localWarn(e) }
            out.push(doc)
            continue
          }
          const doc = {
            ...light,
            ...(arrRaw ? JSON.parse(arrRaw) : {}),
            messages: msgRaw ? JSON.parse(msgRaw) : [],
          } as Session
          localHeavy.set(doc.id, heavySigOf(doc as unknown as Record<string, unknown>))
          out.push(doc)
        }
        if (out.length === ids.length) {
          // 盘上这版就是「本地已落盘」的基线：开机不该因为服务端快照还空着就整库重写一遍
          for (const s of out) localSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
          return out
        }
        // 索引在、分片不齐（迁移中途被打断 / 有人清过 key）：只要整库镜像还在，就走老格式重迁一次；
        // 整库也不在就只能用这几档，剩下的由开机水合从服务端补齐。
        if (!localStorage.getItem(STORAGE_KEY)) {
          for (const s of out) localSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
          return out
        }
      }
    }
    // ② 老格式（整库一份）：读一次 → 拆成分片 → 删掉整库键。只发生一次。
    const legacy = localStorage.getItem(STORAGE_KEY)
    if (!legacy) return []
    const arr = JSON.parse(legacy)
    if (!Array.isArray(arr)) return []
    // 先删整库键再写分片：两者内容等量，不先腾地方就会写到一半撞配额
    // （实测：旧镜像 35.4MB + 已写出的分片 5.9MB 时 QuotaExceeded，整库键留着反而写不进分片）。
    try {
      localStorage.removeItem(STORAGE_KEY)
      const written: string[] = []
      try {
        for (const s of arr) {
          // 先记 id 再写：writeShard 内部是「正文分片 → 轻档」，中途失败时这一档两份都要能被清掉
          written.push(String(s.id))
          writeShard(s)
        }
        localStorage.setItem(INDEX_KEY, JSON.stringify(arr.map((s) => s.id)))
      } catch (e) {
        // 分片写失败 ⇒ 清掉半成品、把整库原样写回：宁可留在老格式，也不留「半新半旧」两套
        for (const id of written) {
          try { localStorage.removeItem(SHARD_PREFIX + id) } catch { /* 尽力而为 */ }
          try { localStorage.removeItem(SHARD_PREFIX + id + MSG_SUFFIX) } catch { /* 尽力而为 */ }
          try { localStorage.removeItem(SHARD_PREFIX + id + ARR_SUFFIX) } catch { /* 尽力而为 */ }
        }
        try { localStorage.removeItem(INDEX_KEY) } catch { /* 尽力而为 */ }
        try { localStorage.setItem(STORAGE_KEY, legacy) } catch { /* 尽力而为 */ }
        throw e
      }
      logger.info('session-store', 'localStorage 整库镜像已拆成分片:', arr.length, '档')
    } catch (e) {
      logger.warn('session-store', '整库镜像拆分失败，暂按老格式读:', e instanceof Error ? e.message : String(e))
    }
    return arr
  } catch {
    return []
  }
}

/**
 * 开机把「上一个进程留下的在跑标记」收口（2026-10-23 用户实拍：19 个会话里 10 个永远显示"正在执行"）。
 * streaming → false；running/preparing 的工具 → stopped（与租约收口②是同一语义）。
 * 只在**服务端水合完成之后**跑：先跑会被服务端那份旧标记盖回来。
 *
 * ⚠ 带 `takeover` 痕的那一条**不归这里管**（）：接管回合的在跑卡可能属于一份**此刻还活着**的
 * 租约 —— 窗口重启、第二扇窗口开机、轻窗拉起跑这一刀，都会把别人正在跑的调用画成「已中断」，
 * 而那份约连一秒都没结束。这一类回合的收口只有一条路：`takeover-closeout` 的节拍，
 * 它先去核当下的名册（约真没了才收）。约真没了 ⇒ 节拍 5s 内一定收到，不会永远转圈。
 */
/**
 * P5（2026-11-08）：水合时被收口掉的孤儿轮，要把「哪些会话受影响」交给编排层。
 * 重载/断连后本窗口是新进程，这些轮次已经不可能再产出 ⇒ 必须按失败收口，
 * 不能因为「最后一条 assistant 消息还挂着、正文为空」被当成成功。
 * 回调晚注册（水合早于 App 装配）时先把 id 攒着，注册那一刻补发。
 */
export type StaleTurnSweepHandler = (sessionIds: string[]) => void
let staleTurnSweepHandler: StaleTurnSweepHandler | null = null
let pendingSweptSessionIds: string[] = []
export function setStaleTurnSweepHandler(fn: StaleTurnSweepHandler | null): void {
  staleTurnSweepHandler = fn
  if (fn && pendingSweptSessionIds.length) {
    const ids = pendingSweptSessionIds
    pendingSweptSessionIds = []
    try { fn(ids) } catch { /* 编排层自己的账：水合不因它失败 */ }
  }
}
function notifyStaleTurnSweep(sessionIds: string[]): void {
  if (!sessionIds.length) return
  if (!staleTurnSweepHandler) {
    pendingSweptSessionIds = [...new Set([...pendingSweptSessionIds, ...sessionIds])]
    return
  }
  try { staleTurnSweepHandler(sessionIds) } catch { /* 同 setStaleTurnSweepHandler */ }
}

function sweepStaleLiveTurnsDetailed(): { touched: number; sessionIds: string[] } {
  let touched = 0
  const sessionIds: string[] = []
  for (const s of sessions.value) {
    let sessionHit = false
    for (const m of (s.messages || [])) {
      if (!m || typeof m !== 'object') continue
      if (m.takeover) continue // 接管回合归收口节拍管，它认名册
      let hit = false
      if (m.streaming) { m.streaming = false; hit = true }
      const sweepCalls = (list: Array<{ status?: string }>) => {
        for (const c of list) if (c && (c.status === 'running' || c.status === 'preparing')) { c.status = 'stopped'; hit = true }
      }
      if (Array.isArray(m.toolCalls)) sweepCalls(m.toolCalls as Array<{ status?: string }>)
      if (Array.isArray(m.trajectory)) {
        for (const t of m.trajectory as Array<{ toolCalls?: Array<{ status?: string }> }>) {
          const tc = t && t.toolCalls
          if (Array.isArray(tc)) sweepCalls(tc)
        }
      }
      if (hit) { touched++; sessionHit = true }
    }
    if (sessionHit) sessionIds.push(s.id)
  }
  // 收口结果要走到编排层：重载后的孤儿轮一律 failed（P5）
  notifyStaleTurnSweep(sessionIds)
  return { touched, sessionIds }
}

export function sweepStaleLiveTurns(): number {
  return sweepStaleLiveTurnsDetailed().touched
}

/**
 * P8（2026-11-08）：水合末段的**顺序即判据** —— 先按服务端内容对齐快照，再跑收口。
 *
 * 快照代表「盘上那份」；收口（清流式/工具在跑标记 + 把孤儿会话交给编排层产生 failed 回执）
 * 是本窗口的本地改动，必须落在快照之后，下一拍的 diff 才看得见。
 * 反过来（收口 → 快照）会把回执与票状态一起算成「已同步」：助手会话因为随后标脏还能写回，
 * 编排会话却被永久吞掉 —— 实测盘上一直停在 `running`，最后被 30 分钟陈旧回收兜成 `blocked`。
 * 导出给单测钉这个顺序（生产只有 `hydrateFromServer` 调用）。
 */
export function finalizeHydration(list: Session[]): { touched: number; sessionIds: string[] } {
  markAllSynced(list)
  const swept = sweepStaleLiveTurnsDetailed()
  markSweptDirty(swept.sessionIds)
  return swept
}

/**
 * 诊断/单测用：这个会话此刻有没有「还没写回服务端」的改动。
 * 判据与 `runSync` 的脏检测同一份快照（`syncedDocs` vs 当前文档），不是另起一套。
 */
export function sessionPendingWrite(sessionId: string): boolean {
  const s = sessions.value.find((x) => x.id === sessionId)
  if (!s) return false
  return syncedDocs.get(sessionId) !== JSON.stringify(s)
}

/**
 * localStorage 兜底：**一档一个 key**（2026-11-09）。
 * CPU profile 实测：整库镜像 34.31MB / 28 档时，`JSON.stringify(整库)` 1078ms +
 * `setItem(整库)` 804ms —— 这两笔占「切助手」那趟主线程的 47%。切成按档分片后，
 * 切会话/切助手只改一两档 ⇒ 只写那一两档（索引 2KB）。
 * 可靠性不放低：关页 flush、页面隐藏、离线兜底三条仍写全量（见 saveSessions / persistTick）。
 */
let localStoreDisabled = false
/** 已落盘那版的指纹（与服务端快照 `syncedDocs` 分开记：离线时「服务端没收到」≠「本地也没写」） */
const localSigs = new Map<string, string>()
/**
 * 分片再拆一刀：`messages`（和 compactions 这类 append-only 大数组）单独一个 key。
 * 实测（活跃那档 3.31MB）`messages` 占 3.39MB、其余字段 <1KB —— 切助手只改 `meta.launchAgentId` 一格，
 * 拆开之后这次写盘从「3.31MB stringify + setItem ~1.1s」降到「1KB 写一次」。
 * 读回时两半拼回同一份文档，内容语义不变（迁移用例锁死）。
 */
const MSG_SUFFIX = ':m'
/** 已落盘那版的**重字段**指纹（重字段没变 ⇒ 正文分片不用重写） */
const localHeavy = new Map<string, string>()

function localWarn(e: unknown) {
  localStoreDisabled = true
  logger.warn('session-store', '会话写 localStorage 失败（配额满或被禁用），本进程不再重试；仅内存与服务端保留:', e instanceof Error ? e.message : String(e))
}

/** 其余数组分片键（如 `compactions`，实测一档 13.8MB）；`messages` 用上面的 MSG_SUFFIX */
const ARR_SUFFIX = ':x'

/** 一档拆三份：轻档（无数组）+ messages + 其余数组 */
function splitDoc(s: Session): { rest: Record<string, unknown>; messages: unknown[]; others: Record<string, unknown> } {
  const rest: Record<string, unknown> = {}
  const others: Record<string, unknown> = {}
  let messages: unknown[] = []
  const src = s as unknown as Record<string, unknown>
  for (const k of Object.keys(src)) {
    const v = src[k]
    if (!Array.isArray(v)) { rest[k] = v; continue }
    if (k === 'messages') messages = v
    else others[k] = v
  }
  return { rest, messages, others }
}

/** 写一档：大数组只在重字段变了时写；轻档最后写（它是「这一档整体到哪一版」的提交标记 ——
 *  正文分片写失败而轻档先落了，开机会拼出「新的元数据 + 旧的正文」，反过来则只会整档留在旧版本）。 */
function writeShard(s: Session) {
  const { rest, messages, others } = splitDoc(s)
  const heavy = heavySigOf(s as unknown as Record<string, unknown>)
  if (localHeavy.get(s.id) !== heavy) {
    localStorage.setItem(SHARD_PREFIX + s.id + MSG_SUFFIX, JSON.stringify(messages))
    localStorage.setItem(SHARD_PREFIX + s.id + ARR_SUFFIX, JSON.stringify(others))
    localHeavy.set(s.id, heavy)
  }
  localStorage.setItem(SHARD_PREFIX + s.id, JSON.stringify(rest))
  localSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
}

/** 全量写分片：只给关页兜底与测试闸用（34MB 一次，不能每拍做） */
function saveSessions(list: Session[]) {
  if (localStoreDisabled) return
  try {
    for (const s of list) writeShard(s)
    localStorage.setItem(INDEX_KEY, JSON.stringify(list.map((s) => s.id)))
  } catch (e) { localWarn(e) }
}
/** 增量写：这一拍真的变了的档才写；索引只在增删/换序时重写 */
function saveSessionsIncremental(dirty: Session[], removed: string[]) {
  if (localStoreDisabled) return
  try {
    let touched = false
    for (const s of dirty) {
      const sig = quickSig(s as unknown as Record<string, unknown>)
      if (localSigs.get(s.id) === sig) continue // 本地已是这一版（本轮只是服务端没收到）
      writeShard(s)
      touched = true
    }
    for (const id of removed) {
      localStorage.removeItem(SHARD_PREFIX + id)
      localStorage.removeItem(SHARD_PREFIX + id + MSG_SUFFIX)
      localStorage.removeItem(SHARD_PREFIX + id + ARR_SUFFIX)
      localSigs.delete(id)
      localHeavy.delete(id)
      touched = true
    }
    if (touched) localStorage.setItem(INDEX_KEY, JSON.stringify(sessions.value.map((s) => s.id)))
  } catch (e) { localWarn(e) }
}

function loadActiveId(): string {
  // 与 package-enablement.ts 同一口径: 本模块被板块 Board.vue 引到，而 Board 由 node-packages
  // 的 eager glob 静态拉进节点包装载链 —— 纯 Node(vitest environment:node) 下没有 localStorage，
  // 不兜就会在模块求值期抛错、拖垮整条注册链 (迁 chat-dialog 时实测)。
  if (typeof localStorage === 'undefined') return ''
  return localStorage.getItem(ACTIVE_KEY) || ''
}

function saveActiveId(id: string) {
  try { localStorage.setItem(ACTIVE_KEY, id) } catch (e) { logger.warn('session-store', '活跃会话 id 写 localStorage 失败:', e instanceof Error ? e.message : String(e)) }
}

function genId(): string {
  return 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
}

function genMsgId(role: string): string {
  return `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

// ─── 单例状态 (跨组件共享) ─────────────────────────────────────────────────

const sessions = ref<Session[]>(loadSessions())
const activeSessionId = ref<string>(loadActiveId())

// ─── ui-44 V3: 工作区分组 (DC workspace 映射) ───────────────────────────────
const GROUPS_KEY = 'openaziya_session_groups'
function loadGroups(): string[] {
  try {
    const raw = localStorage.getItem(GROUPS_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : []
  } catch { return [] }
}
const groups = ref<string[]>(loadGroups())
function saveGroups() {
  try { localStorage.setItem(GROUPS_KEY, JSON.stringify(groups.value)) } catch (e) { logger.warn('session-store', '分组清单写 localStorage 失败:', e instanceof Error ? e.message : String(e)) }
}
/** 新建分组 (重名幂等) */
function createGroup(name: string) {
  const n = name.trim()
  if (!n || groups.value.includes(n)) return
  groups.value.push(n)
  saveGroups()
}
function renameGroup(oldName: string, newName: string) {
  const n = newName.trim()
  if (!n || n === oldName) return
  const i = groups.value.indexOf(oldName)
  if (i < 0) return
  if (groups.value.includes(n)) return // 重名拒绝
  groups.value[i] = n
  // 成员跟随改组名
  for (const s of sessions.value) if (s.group === oldName) s.group = n
  saveGroups()
}
/** 删除分组: 成员移出为未分组 (会话不删) */
function deleteGroup(name: string) {
  const i = groups.value.indexOf(name)
  if (i < 0) return
  groups.value.splice(i, 1)
  for (const s of sessions.value) if (s.group === name) s.group = ''
  saveGroups()
}
/** 会话移入分组 (空串 = 移出为未分组) */
function assignGroup(sessionId: string, group: string) {
  const s = sessions.value.find((x) => x.id === sessionId)
  if (!s) return
  s.group = group.trim()
  s.updatedAt = Date.now()
}

/** 新建会话 (ui-45: 默认 blank——像 DC 开新窗口, 发消息时才固化入列) */
function createSession(title = '新会话'): string {
  const now = Date.now()
  const s: Session = {
    id: genId(),
    title: title || '新会话',
    createdAt: now,
    updatedAt: now,
    messages: [],
    blank: true,
    version: 0,
    // 分支那一族的三格**显式写默认值**而不是留空：留空时「这条不是分出来的」与
    // 「这份文档是那一族之前的老档」在盘上长得一样，读的人分不开（归一化在 forkFieldsOf 一处做）
    originSessionId: null,
    sessionKind: 'standard',
    inheritedFromFork: false,
    // 2026-11-08 用户裁定：新会话默认「自动审查」档。显式种下这一位（而不是留给读时兜底），
    // 这样以后改内建默认也不会回头改掉这条会话的选择；读时兜底在 permsFromSessionMeta 一处。
    meta: { autoReview: true },
  }
  sessions.value.unshift(s)
  activeSessionId.value = s.id
  saveActiveId(s.id)
  return s.id
}

// 确保有活跃会话
function ensureActive() {
  if (!activeSessionId.value || !sessions.value.find(s => s.id === activeSessionId.value)) {
    if (sessions.value.length > 0) {
      activeSessionId.value = sessions.value[0].id
    } else {
      createSession('新会话')
    }
  }
  saveActiveId(activeSessionId.value)
}

// 初始化时确保有会话
ensureActive()

// ─── 持久化 watch ──────────────────────────────────────────────────────────

// AA3.10 长会话性能: 深 watch 每 delta 全量 JSON.stringify 落盘 → 改节流合并,
// 连续变更(如流式增量)只写一次; 卸载/关页前 flush 兜底防丢。
// : 同一节流窗口内附带服务端写回（localStorage 仍是快兜底）。
// 测试闸（两个入口都要认）：vitest CLI 一路自带 import.meta.env.VITEST；但
// src/scripts/vitest-run.ts 的编程入口（config:false）不注入它，靠启动前 process.env.VITEST
// 补位（worker 继承）。闸不开 ⇒ 测试的落盘节拍会去 fetch 真后端（报 AbortSignal 噪声）、
// 把测试会话 migrate 到活后端、同步链还会把写盘尾巴拖进下一条用例的清盘窗口。
const IS_TEST_ENV =
  (import.meta as { env?: { VITEST?: boolean } }).env?.VITEST === true ||
  (typeof process !== 'undefined' && !!process.env?.VITEST)
let saveTimer: ReturnType<typeof setTimeout> | null = null

/** 300ms 节流合并一轮落盘（localStorage 快兜底 + 服务端写回） */
function schedulePersist(): void {
  if (!SESSIONS_HOST) return
  if (saveTimer) clearTimeout(saveTimer)
  // 测试闸下同步写：定时器尾巴会跨越 resetModules 存活，把**旧模块实例**的快照在下一条
  // 用例「清盘之后、装载之前」的窗口里写回 localStorage —— 那条用例的 findTempId 就会捞到
  // 上一条用例的 Super Agent 会话（旧 meta 标记还在），ensureActive 再把活跃会话切到旧转储里别的会话上
  // （temp-voice 205 那条的偶发红）。测试里没有流式增量的合并诉求，同步写零语义损失；
  // 生产路径 300ms 防抖一字不动。
  if (IS_TEST_ENV) { saveSessions(sessions.value); syncToServer(); return }
  saveTimer = setTimeout(() => {
    persistTick()
  }, 300)
}

/**
 * 一拍的落盘（2026-11-09）：**先算一趟差（指纹快筛），本地分片与服务端写回共用这一份结果**。
 * 目的：切会话/切助手只动一两档时，不再为此 stringify 34MB 整库、也不再 setItem 34MB 整库。
 *
 * 只有 `forceFull`（切页隐藏 / 关壳 / 测试闸）才做「整库逐档 stringify 的深比对」——
 * 实测那一趟 34MB 要 ~500ms。放在点击路径上会让「每 30 拍就有一次 500ms 卡顿」，
 * 而它兜的只是「指纹没变但内容变了」这种边角（所有写路径都会拨 `updatedAt`，指纹随之变）。
 * 用户看不见的时刻做深比对，看得见的时刻只走指纹。
 */
function persistTick(forceFull = false): void {
  if (!SESSIONS_HOST) return
  const full = forceFull
  const preDiff = full
    ? diffAgainstSnapshot(sessions.value, syncedDocs, (s) => streamingSessions.has(s.id))
    : diffIncremental(sessions.value, syncedDocs, syncedSigs, (s) => streamingSessions.has(s.id))
  if (full) {
    // 全量比过之后：没变脏的档把指纹对齐（省下一拍的无谓 stringify）。
    // ⚠ 流式中的档**不许**对齐：它们被 shouldSkip 跳过、服务端快照还停在收尾前那一版，
    // 对齐指纹会让收尾后的第一次增量差分「看起来没变」—— 半截/收尾内容就再也写不回去了。
    const dirtyIds = new Set(preDiff.dirty.map((s) => s.id))
    for (const s of sessions.value) {
      if (dirtyIds.has(s.id) || streamingSessions.has(s.id)) continue
      syncedSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
    }
  }
  // 本地兜底先写（服务端这趟失败也不影响离线那份）。
  // forceFull = 切页/隐藏/关壳：把**全量**写齐（含流式中途那几档 —— 丢内容不可接受）；
  // 平时的拍只增量写这一拍真变了的档（34MB 整库写不再是每拍动作）。
  if (forceFull) saveSessions(sessions.value)
  else saveSessionsIncremental(preDiff.dirty, preDiff.removed)
  void runSync(preDiff, full)
}

/**
 * ★ 2026-11-08 性能修（用户报「本地模型一跑就卡得很厉害」的**主因**）：
 *
 * `watch(sessions, …, { deep: true })` 的 getter 是 `traverse` —— **每一次 mutation 都要把整棵
 * 会话树重走一遍**。这台机器现读会话树 **42.4MB**（单文档最大 18.7MB、11596 个节点），
 * 在 Vue 响应式代理下实测（`@vue/reactivity` + 真数据）**90~145ms / 次**；流式时一帧一次
 * （10~20 次/秒）⇒ 主线程被占满，界面就「卡」。
 *
 * 而**流式期间的写回本来就是跳过的**（`runSync` 的 Layer 3：半截文本不许覆盖他人编辑）
 * ⇒ 深侦听在流式期间做的全是无用功。所以改成：**流式期间摘掉侦听，收尾装回并补一拍落盘**。
 * 再配一条看门狗兜「异常路径没走到 markStreamingEnd」——否则整库再也不会落盘。
 */
let stopPersistWatch: (() => void) | null = null
let persistWatchdog: ReturnType<typeof setInterval> | null = null

/**
 * 一档一个深侦听（2026-11-09，profile 实据）：
 * 原来是 `watch(sessions, …, {deep:true})` —— 每次 mutation 都要把**整库 34MB** 重走一遍
 * （切助手那趟 `traverse` 259ms + `get`/`ownKeys`/`track` 合计 ~430ms，占主线程 4 成）。
 * 改成按档挂：谁被改就只走谁那棵树，代价随「被改的那一档」而不是「整个库」。
 * 增删/换对象由外层那个浅侦听（只看数组下标）负责重建。
 */
const sessionWatchStops = new Map<string, { obj: object; stop: () => void }>()

function rebuildSessionWatches(): void {
  const alive = new Set<string>()
  for (const s of sessions.value) {
    alive.add(s.id)
    const cur = sessionWatchStops.get(s.id)
    if (cur && cur.obj === s) continue
    cur?.stop()
    // 元素本身是 reactive 代理：watch(对象) 在 Vue 里就是深侦听（reactive 源强制 deep）
    sessionWatchStops.set(s.id, { obj: s, stop: watch(s, () => schedulePersist()) })
  }
  for (const [id, w] of sessionWatchStops) {
    if (alive.has(id)) continue
    w.stop()
    sessionWatchStops.delete(id)
  }
}

function teardownPersistWatch(): void {
  if (stopPersistWatch) { stopPersistWatch(); stopPersistWatch = null }
  for (const [, w] of sessionWatchStops) w.stop()
  sessionWatchStops.clear()
}

function attachPersistWatch(): void {
  if (!SESSIONS_HOST) return
  if (persistWatchdog) { clearInterval(persistWatchdog); persistWatchdog = null }
  if (stopPersistWatch) return
  rebuildSessionWatches()
  // 这一层只认「增 / 删 / 换对象」：slice 读的是数组下标，不摸档内容
  stopPersistWatch = watch(() => sessions.value.slice(), () => { rebuildSessionWatches(); schedulePersist() })
}

function detachPersistWatch(): void {
  teardownPersistWatch()
  // 测试环境不起定时器（会吊住 vitest worker）；看门狗只为生产态的异常路径存在。
  if (IS_TEST_ENV || persistWatchdog) return
  persistWatchdog = setInterval(() => {
    if (streamingSessions.size === 0) { attachPersistWatch(); schedulePersist() }
  }, 15_000)
}

const settleHidden = () => {
  if (document.visibilityState !== 'hidden') return
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  persistTick(true)
}

attachPersistWatch()

const stopActiveWatch = watch(activeSessionId, (val) => { saveActiveId(val); syncToServer() })
const stopGroupsWatch = watch(groups, () => syncToServer(), { deep: true })
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', settleHidden)

// 2026-11-08 修：以上三个 watch 都建在模块作用域，Vite 热更新重新求值本模块时会再建一套，
// 而旧那套没有任何 owner scope 替它收尸 ⇒ 每改一次这个文件就多一份「整库 traverse + 落盘」，
// 叠到几份就是空闲 CPU 的固定开销。热更前置 dispose 时先把本轮这套停掉。
const hot = (import.meta as { hot?: { dispose: (cb: () => void) => void } }).hot
hot?.dispose(() => {
  teardownPersistWatch()
  if (persistWatchdog) { clearInterval(persistWatchdog); persistWatchdog = null }
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  stopActiveWatch()
  stopGroupsWatch()
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', settleHidden)
})

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveSessions(sessions.value)
    flushKeepalive()
  })
}

// ─── 数据本地化 Phase C：服务端落盘同步 ─────────────────────────────
// 真相源 = mock 后端 data/sessions/（每会话一文档 + _meta.json）；本浏览器
// localStorage 降为离线兜底缓存。开机 GET 水合（服务端为空且本地有存量 → 自动
// migrate 上传 = 首启迁移）；变更后 300ms 节流 PUT/DELETE 写回。
// 后端不可达 = 维持纯 localStorage 旧行为，下个写回节拍自动重试水合。
// （测试闸 IS_TEST_ENV 见上方持久化 watch 处 —— SERVER_SYNC 与同步写在同一道闸上。）
const SERVER_SYNC = typeof window !== 'undefined' && !IS_TEST_ENV

function serverApi(p: string, opts: RestOpts = {}): Promise<unknown> {
  return restFetch(buildConnectionConfig(), p, { timeout: 30000, ...opts })
}

const syncedDocs = new Map<string, string>()
/** 服务端快照那一版的便宜指纹（快路：指纹相同就不 stringify 比差） */
const syncedSigs = new Map<string, string>()
/**
 * 服务端那一版的**重字段**指纹（见 session-sync 的 heavySigOf）。
 * 切助手只改 `meta.launchAgentId` 一格，重字段没变 ⇒ 本地轻档已落盘就够了，
 * 不必为此把 3MB 整档 stringify 一遍发 PUT（实测单档 stringify 459ms、setItem 1044ms 的量级）。
 * 攒到重字段也变了 / 30 拍全量 / 切页隐藏 / 关页兜底时补齐，服务端随后追上。
 */
const syncedHeavy = new Map<string, string>()
let syncedMeta = ''
/** 服务端同步不可达只 warn 一次的复位位（300ms 节拍下逐拍刷屏本身就是失真；成功后复位） */
let syncOfflineWarned = false
let serverHydrated = false
let syncInFlight = false
let syncAgain = false
/** Layer 3: 正在流式生成的会话集合 —— 流式期间跳过写回，避免半截文本覆盖他人编辑 */
const streamingSessions = new Set<string>()

interface SessionsMeta { activeSessionId?: string; groups?: string[] }
function metaPayload(): SessionsMeta {
  return { activeSessionId: activeSessionId.value, groups: groups.value }
}
function markAllSynced(list: Session[]) {
  for (const s of list) {
    syncedDocs.set(s.id, JSON.stringify(s))
    syncedSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
    syncedHeavy.set(s.id, heavySigOf(s as unknown as Record<string, unknown>))
  }
  syncedMeta = JSON.stringify(metaPayload())
}

/**
 * P5：水合收口（把上一进程的 streaming/工具在跑改成停止）只落在内存里；
 * 不把这几条重新标脏，下一拍就「无改动可写」，服务端会永远停在 streaming=true。
 */
function markSweptDirty(sessionIds: string[]) {
  for (const id of sessionIds) { syncedDocs.delete(id); syncedSigs.delete(id); syncedHeavy.delete(id) }
}

async function hydrateFromServer(): Promise<void> {
  const r = (await serverApi('/api/sessions/store')) as {
    sessions?: Session[]
    meta?: SessionsMeta | null
  }
  const server = Array.isArray(r.sessions) ? r.sessions : []
  const local = sessions.value
  if (!server.length) {
    // 服务端空 = 首次上云：把本地（可能含 localStorage 存量）整体迁移上传
    if (local.length) {
      await serverApi('/api/sessions/store/migrate', {
        method: 'POST',
        body: { sessions: local, meta: metaPayload() },
      })
    }
    serverHydrated = true
    finalizeHydration(local)
    return
  }
  const merged = mergeSessionLists(local, server)
  sessions.value = merged
  const meta = r.meta || null
  if (meta && typeof meta.activeSessionId === 'string' && merged.some((s) => s.id === meta.activeSessionId)) {
    activeSessionId.value = meta.activeSessionId
    saveActiveId(meta.activeSessionId)
  }
  if (meta && Array.isArray(meta.groups)) {
    const set = new Set<string>([...groups.value, ...meta.groups.filter((x) => typeof x === 'string' && !!x.trim())])
    groups.value = [...set]
  }
  serverHydrated = true
  // P8：顺序不可换 —— 快照必须先于收口，否则 P5 回执写过的编排会话会被当成「已同步」吞掉
  finalizeHydration(merged)
}

/** 上一拍已算好的差分（persistTick 把本地分片与服务端写回共用的那一份结果送进来，避免算两遍） */
interface SyncDiff { dirty: Session[]; removed: string[] }

async function runSync(preDiff?: SyncDiff, force = false): Promise<void> {
  if (!SERVER_SYNC) return
  if (syncInFlight) { syncAgain = true; return }
  syncInFlight = true
  try {
    if (!serverHydrated) {
      await hydrateFromServer()
      return // 水合本轮已对齐（migrate 分支写完 / merge 分支 markAllSynced）
    }
    // Layer 3: 流式中的会话跳过写回，避免半截文本覆盖他人编辑。
    // 2026-11-08 修：跳过判定提到序列化**之前**（原来是先整库 stringify 再 filter ⇒
    // 流式期间每 300ms 白烧一趟 42MB 序列化，这是「本地模型一跑就卡」的第二个源头）。
    // 2026-11-09：`persistTick` 已经算过这一趟差 ⇒ 直接复用，不再各算一遍（指纹快筛后只序列化变了的档）。
    const { dirty, removed } = preDiff
      ?? diffIncremental(sessions.value, syncedDocs, syncedSigs, (s) => streamingSessions.has(s.id))
    let lightDeferred = false
    for (const s of dirty) {
      // 只改了轻字段（切助手写 meta.launchAgentId / 改名 / 置顶 / 归档旗）：本地轻档已经落盘，
      // 服务端那份晚点补齐即可 —— 不能为它把 3MB 整档 stringify 一遍发 PUT（这一趟实测 ~300ms+）。
      // 何时一定补：重字段也变了（正常 PUT 顺带把轻字段带上）/ force（切页隐藏 / 关壳）/ 关页 keepalive。
      if (!force && syncedHeavy.get(s.id) === heavySigOf(s as unknown as Record<string, unknown>)) {
        lightDeferred = true
        continue
      }
      // 乐观锁：写盘前递增 version
      s.version = (s.version ?? 0) + 1
      // 快照必须取自「真正发出去的那一版」：PUT 在途期间同会话仍会被收尾更新
      // （App 的权威落盘就发生在 markStreamingEnd 触发本次 PUT 之后的同一个 tick），
      // 事后再 stringify 会把「没发出去的改动」记成已同步，收尾内容就永远落不了盘。
      const sent = JSON.stringify(s)
      // 指纹与发出去那一版同一时刻取：写成功才记（失败不记 ⇒ 下拍逐拍重试）
      const sentSig = quickSig(s as unknown as Record<string, unknown>)
      try {
        await serverApi(`/api/sessions/store/${encodeURIComponent(s.id)}`, { method: 'PUT', body: s })
        syncedDocs.set(s.id, sent)
        syncedSigs.set(s.id, sentSig)
        syncedHeavy.set(s.id, heavySigOf(s as unknown as Record<string, unknown>))
      } catch (e) {
        // 409 = 他人已写入：拉取服务端最新版，合并后重试
        if (String(e).includes('HTTP 409')) {
          try {
            const r = (await serverApi('/api/sessions/store')) as { sessions?: Session[] }
            const serverDoc = (Array.isArray(r.sessions) ? r.sessions : []).find(d => d.id === s.id)
            if (serverDoc) {
              // 2026-10-22 接管实测：多窗口下 A 窗刚写进去的接管回复会被 B 窗的旧快照
              // 在 409 重试里整份覆盖（只取了 version，没合并 messages）。这里先按消息 id
              // 合并（正文取更全、工具卡终态优先、working 取已定稿），再带服务端 version 重写。
              s.messages = mergeSessionMessages(s.messages as never[], (serverDoc.messages || []) as never[]) as never
              // 卡也按时刻合并：另一扇窗刚把状态推到 blocked/done，不能被本窗的旧快照盖回
              if (serverDoc.card && (!s.card || Number(serverDoc.card.updatedAt || 0) > Number(s.card.updatedAt || 0))) {
                s.card = serverDoc.card
              }
              s.updatedAt = Math.max(Number(s.updatedAt || 0), Number(serverDoc.updatedAt || 0))
              // 服务端版本更新：用服务端 version + 1 重写
              s.version = (serverDoc.version ?? 0) + 1
              const resent = JSON.stringify(s)
              await serverApi(`/api/sessions/store/${encodeURIComponent(s.id)}`, { method: 'PUT', body: s })
              syncedDocs.set(s.id, resent)
              syncedSigs.set(s.id, quickSig(s as unknown as Record<string, unknown>))
              syncedHeavy.set(s.id, heavySigOf(s as unknown as Record<string, unknown>))
            }
          } catch (e) {
            // 重试也失败：放弃本轮，下个节拍再试
            logger.warn('session-store', '乐观锁 409 重试仍失败，本轮放弃:', s.id, e instanceof Error ? e.message : String(e))
          }
        } else {
          throw e // 非 409 错误继续抛出
        }
      }
    }
    for (const id of removed) {
      await serverApi(`/api/sessions/store/${encodeURIComponent(id)}`, { method: 'DELETE' })
      syncedDocs.delete(id)
      syncedSigs.delete(id)
      syncedHeavy.delete(id)
    }
    const metaJson = JSON.stringify(metaPayload())
    if (metaJson !== syncedMeta) {
      await serverApi('/api/sessions/store/meta', { method: 'PUT', body: JSON.parse(metaJson) })
      syncedMeta = metaJson
    }
    syncOfflineWarned = false
    // 攒下的「只改轻字段」那几档：等浏览器空闲时补发（用户看屏幕时不再为它付 3MB 序列化）
    if (lightDeferred) scheduleLightFlush()
  } catch (e) {
    /* 离线/后端未起: 保持 localStorage 兜底行为, 下个节拍重试 (未水合则重试水合)。
       只 warn 一次：节拍是 300ms 级，后端不在时逐拍刷屏本身就是失真；成功后复位，再断再报。 */
    if (!syncOfflineWarned) {
      syncOfflineWarned = true
      logger.warn('session-store', '服务端同步不可达，暂走 localStorage 兜底，恢复后自动续同步:', e instanceof Error ? e.message : String(e))
    }
  } finally {
    syncInFlight = false
    if (syncAgain) { syncAgain = false; void runSync() }
  }
}
function syncToServer() { if (!SESSIONS_HOST) return; void runSync() }

/**
 * 空闲补发：轻字段改动攒下的那几档，在浏览器空闲时补一趟全量 PUT（不抢点击/输入的帧）。
 * `requestIdleCallback` 不存在的环境用 **1s 定时**兜底（不能是 4s：改名/置顶/切助手一旦延后太久，
 * 用户关壳前那点时间窗口就够它彻底丢掉）。
 */
let lightFlushQueued = false
let lightFlushWarned = false
function scheduleLightFlush(): void {
  if (lightFlushQueued) return
  lightFlushQueued = true
  const run = () => { lightFlushQueued = false; void flushDeferred() }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 })
  else setTimeout(run, 1000)
}

/**
 * 延后那一拍的服务端写回：**失败必须重试一次，仍失败就喊出来**。
 * 原来 `void runSync(...)` 把 rejection 吞进未处理拒绝 —— 用户看到「改名成功」，服务端却没有这版，
 * 换个窗口打开就回到旧名字。这类静默丢失正是本轮要根除的形状，所以：
 * ① 一次重试（网络抖动/409 分支已在内层消化）；② 仍失败 → `logger.warn` + 可见 toast（进日志）。
 */
async function flushDeferred(): Promise<void> {
  try {
    await runSync(undefined, true)
    lightFlushWarned = false
    return
  } catch {
    // 第一次失败：下一拍之前再试一次（runSync 内部已复位 syncInFlight，可直接重入）
  }
  try {
    await runSync(undefined, true)
    lightFlushWarned = false
  } catch (e) {
    logger.warn('session-store', '延后补发失败（改名/置顶/切助手可能尚未写入服务端）:', e instanceof Error ? e.message : String(e))
    if (lightFlushWarned) return
    lightFlushWarned = true
    try {
      // 懒取 store：模块求值期 pinia 可能还没装，失败也不能反过来打断落盘
      const { useToastStore } = await import('../../../src/ui-toast.ts')
      useToastStore().showToast('warning', '会话同步失败：改名/置顶/切换助手还没写入服务端，下次编辑会自动重试', 6000)
    } catch { /* 取不到 store 时至少日志里有那一条 */ }
  }
}

/** 关页兜底: 未发出的小文档用 fetch keepalive PUT（>60KB 超浏览器 keepalive 配额, 交给节流窗口） */
function flushKeepalive() {
  if (!SERVER_SYNC || !serverHydrated) return
  const cfg = buildConnectionConfig()
  try {
    for (const s of sessions.value) {
      const json = JSON.stringify(s)
      if (syncedDocs.get(s.id) === json || json.length > 60000) continue
      // 乐观锁：递增 version 后发送
      s.version = (s.version ?? 0) + 1
      const payload = JSON.stringify(s)
      fetch(`${cfg.httpBase}/api/sessions/store/${encodeURIComponent(s.id)}`, {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}) },
        body: payload,
      }).catch(() => {})
    }
  } catch (e) { logger.warn('session-store', '关页兜底 flush 失败:', e instanceof Error ? e.message : String(e)) }
}

// 开机即拉服务端（第一拍 = 水合或迁移上传）
syncToServer()

/**
 * 档案导入调用点（data-io 导入会话成功后）：重跑一次开机水合同款合并 ——
 * 服务端新出现的会话进内存列表，本地未同步的改动仍保留（mergeSessionLists 语义）。
 */
export async function refreshSessionsFromServer(): Promise<void> {
  if (!SERVER_SYNC) return
  serverHydrated = false
  await runSync()
}

// ─── （2026-09-27）：定向投递内核 + 盘上拉起兜底 ─────────────────────────
// 根因（本轮接管实测第四轮一手实证）：多窗口/多端连同一后端时，任一窗口的接管代答
// 取件循环都会 drain 出件箱；抢走者窗口内存 sessions.value 里没有目标会话时，
// 旧 addMessage 的 `if (s)` **静默丢弃** ⇒ outbound 已被 drain、不可归还 ⇒ 话永久蒸发。
// §1.6：偷走 ≠ 送达，静默等于拿空结果冒充成功。

/** 投递内核：定向写入指定会话（addMessage 与 deliverToSession 共用，禁止各写一份）。
 *  返回 false = 内存中不存在该会话（由调用方决定兜底）。 */
function pushMessageInto(msg: ChatMessage, sessionId: string): boolean {
  const s = sessions.value.find(x => x.id === sessionId)
  if (!s) return false
  s.messages.push(msg)
  s.updatedAt = Date.now()
  // ui-45: 首条消息落入 → 空白会话固化 (DC blank session 语义), 此后正常入列
  if (s.blank) s.blank = false
  // ui-29 V7: 消息落入非活跃会话 → 未读 +1 (打开/切换该会话时清零)
  if (s.id !== activeSessionId.value) {
    s.unread = (s.unread ?? 0) + 1
  }
  if (s.title === '新会话' && msg.role === 'user' && s.messages.length === 1) {
    s.title = msg.content.slice(0, 30) || '新会话'
  }
  return true
}

export type DeliverOutcome = 'delivered' | 'pulled_from_server' | 'failed'

/**
 * 找到绑定在某位助手名下的单聊会话。
 * 2026-09-28 用户实测：外部控制器接管后「没在一个窗口跟我说话，而是开了好多会话、
 * 每个只回一句」—— 盘上星痕翼(astralon)名下 6 条：真实那条 33 条消息，控制器自己
 * 新开的 5 条各只有 1-3 条（其中两条同名「WQ 挖掘 · 开工」）。
 * 机制是控制器的每一条 `initiate` 都无条件新建一条会话（而它拿不到新建的 id，
 * 下一轮只能再 initiate ⇒ 越接越多）。
 *
 * 选哪条来复用：**消息最多**的那条（同数取最近活动）。刻意不按"最新"选 ——
 * 最新的那条正是控制器自己刚开的碎片，照它复用等于把话继续倒进空窗口。
 */
export function findAgentSessionId(agentId: string): string {
  const id = String(agentId || '')
  if (!id) return ''
  // 2026-11-08（P2）：临时会话（接待员那条）**永远不算**某位助手的单聊会话。
  // 它在输入栏选过助手之后也会带上 `launchAgentId`，于是 `createSessionForAgent` 会把它当成
  // 该助手的会话复用 ⇒ 派单投进临时会话 ⇒ runNodeSubgraph 按「临时会话」把它交给接待员
  // （roles.intake / 盘上最小的本地模型），名册上那颗模型一次都没被请求到。
  const owned = sessions.value.filter((s) => (
    String(s?.meta?.launchAgentId || '') === id
      && sessionKindOf(s) !== SUPER_AGENT_KIND
  ))
  if (!owned.length) return ''
  return owned.slice().sort((a, b) =>
    (b.messages?.length || 0) - (a.messages?.length || 0) || (b.updatedAt || 0) - (a.updatedAt || 0),
  )[0].id
}

/** 会话去向判定：消费唯一出口 resolveSessionTarget（本存储不再自判旧标记/旧标题） */
export function sessionTargetOf(targetId?: string | null): SessionTarget | null {
  return resolveSessionTarget(sessions.value, targetId)
}

/**
 * 接管主动发起（，2026-09-27）：为某位助手开一个单聊会话（`meta.launchAgentId` 绑定），
 * **刻意不抢焦点** —— 她主动找用户说话不该把用户正在看的会话顶掉；未读计数由投递内核负责 +1，
 * 左栏按 updatedAt 排在今日顶部。为什么必须有这一条：代答只能回到**已存在**的会话，
 * 而「她第一次找用户说话」时那个会话根本不存在 —— 旧路只能以 'failed' 收尾，
 * 而出件箱已被取件窗口 drain、不可归还 ⇒ 话蒸发（同一条账）。
 *
 * 2026-09-28 改判：**同名复用，不无脑新建**。原本每次都 `unshift` 一条全新会话，
 * 于是控制器发 N 条 initiate 就开 N 个窗口、每个窗口只有一句话（用户原话：
 * 「它不是在一个窗口跟我说话，而是开了好多会话，然后每个只回答一句话」）。
 * 现在：该助手已有会话就投进最近活动的那一条，确实没有才新建 —— "主动发起"的语义
 * 是「她来找我」，不是「再给我开一个空窗口」。
 */
export function createSessionForAgent(agentId: string, title = ''): string {
  const existing = findAgentSessionId(agentId)
  if (existing) return existing
  const now = Date.now()
  const s: Session = {
    id: genId(),
    title: title.trim() || '新会话',
    createdAt: now,
    updatedAt: now,
    messages: [],
    // 消息立刻落入 → 由 pushMessageInto 固化；此处的 blank 只为复用 ui-45 的同一语义
    blank: true,
    sessionKind: 'standard',
    meta: { launchAgentId: String(agentId || '') },
  }
  sessions.value.unshift(s)
  return s.id
}

/**
 * 会话级分支 / 侧边任务的落地（C 批，取证 `docs/qoder-agent-parity-20261015.md` §4.2 与 §9）。
 *
 * 为什么走后端那一条口而不是这里自己抄一份历史：分支的**语义**（三格怎么填、抄哪些格、消息 id 怎么换）
 * 必须与「外部 agent 直接打 HTTP」造出来的那条是同一个读数 —— 判据一处 `runtime/agent/session-fork.ts`，
 * 两个宿主共读。后端不可达时照同一份判据就地造一份，交给那个 300ms 节拍上盘（本仓会话存储的既有兜底）。
 *
 * 焦点**刻意不在这里改**：分完切不切过去是界面那一侧的决定（分支 = 从这一刻继续做，
 * 侧边任务 = 与主任务并行、不该顶掉用户正看着的那一屏），两种档要的是两种做法。
 * 这里只交回新那条的 id，谁点谁切 —— 存储替界面决定焦点就是越界。
 */
export type ForkOutcome = { ok: true; sessionId: string; via: 'server' | 'local' } | { ok: false; error: string }

/** `restFetch` 那一类带 status/body 的失败：把后端说的那句人话取出来，取不到才回兜底那句 */
function forkFailureMessage(e: unknown): string {
  const b = (e as { body?: { error?: unknown } })?.body
  const said = b && typeof b.error === 'string' ? b.error : ''
  return said || String((e as Error)?.message || e)
}

async function forkOne(originId: string, kind: SessionKind, title?: string): Promise<ForkOutcome> {
  const origin = sessions.value.find((s) => s.id === originId)
  if (!origin) return { ok: false, error: 'origin_not_found' }
  const endpoint = kind === 'sideChat' ? '/api/agent/session/side-task' : '/api/agent/session/fork'
  if (SERVER_SYNC) {
    try {
      const r = (await serverApi(endpoint, {
        method: 'POST',
        body: { sessionId: originId, confirm: true, sessionKind: kind, ...(title ? { title } : {}) },
      })) as { ok?: boolean; session?: Session; error?: string }
      if (r?.ok && r.session) {
        const doc = r.session
        const at = sessions.value.findIndex((s) => s.id === doc.id)
        if (at >= 0) sessions.value.splice(at, 1, doc)
        else sessions.value.unshift(doc)
        // 这份文档就是服务端刚写的：同步快照，否则下一拍节流 PUT 把它当脏档原样重写一遍（version 白涨）
        syncedDocs.set(doc.id, JSON.stringify(doc))
        syncedSigs.set(doc.id, quickSig(doc as unknown as Record<string, unknown>))
        return { ok: true, sessionId: doc.id, via: 'server' }
      }
      return { ok: false, error: String(r?.error || 'fork_failed') }
    } catch (e) {
      // 「后端在、但这一跳被拒」（来源不在盘上 / 参数不对）与「后端根本不在」是两件事：
      // 前者不许退化成静默本地造一条 —— 那会出现"盘上没有而界面上有"的分支（§1.6）。
      // 判据是 restFetch 抛的那一格 status：没有它才是请求压根没出去。
      if (typeof (e as { status?: number })?.status === 'number') return { ok: false, error: forkFailureMessage(e) }
    }
  }
  const plan = planFork(originId, { sessionKind: kind, ...(title ? { title } : {}) })
  const id = genId()
  const doc = buildForkDoc(origin, plan, id, cloneForkMessages(origin.messages, id)) as unknown as Session
  sessions.value.unshift(doc)
  return { ok: true, sessionId: id, via: 'local' }
}

/** 从一条会话分出任务分支（`sessionKind:'standard'` + 一层来源指针） */
export function forkSession(originId: string, opts: { title?: string } = {}): Promise<ForkOutcome> {
  return forkOne(originId, 'standard', opts.title)
}

/** 开一条侧边任务：`sessionKind:'sideChat'`，继承来源的工作区根，`inheritedFromFork:true` */
export function startSideTask(originId: string, opts: { title?: string } = {}): Promise<ForkOutcome> {
  return forkOne(originId, 'sideChat', opts.title)
}

/** 读一条会话的分支三格（归一化判据一处 session-fork.ts；这一格只是把"从哪来"说得出口） */
export function sessionForkFields(s: Session | null | undefined): SessionForkFields {
  return forkFieldsOf((s || {}) as Record<string, unknown>)
}

/**
 * 接管期「她的一次回合」落进会话（，取代 的 `upsertTakeoverProcess`）。
 *
 * 用户 2026-09-28 的要求只有一句：**接管后的状态要跟本地运行的 Agent 一样，
 * 并且按普通的形式显示，而不是用特殊的形式显示**。未接管的一条助手消息长这样：
 *   工具卡（可多张、running→success 原地覆盖）+ 可折叠思考 + 正文 + Usage 胶囊，
 * 全在**同一条消息**上。所以接管期也必须是同一条消息、同一批字段、同一个渲染器 ——
 * 那套「虚线接管操作行」是把控制者的动作做成了第二种形状，用户否掉了。
 *
 * 回合边界照本地语义走，不另发明一套：
 *   · 上一条消息是**同一次接管（leaseId）且仍在工作**的助手消息 → 并进它（工具卡按 id 覆盖，
 *     叙述追加，思考/计量补上）；
 *   · 否则新起一条：`kind:'process'` 留 `working`（还在干活），缺省 reply 直接定稿。
 * 用户重新发一句 => 最后一条不再是那条工作中的消息，下一个过程自然开新回合，
 * 与本地「一问一答」同构，不需要任何额外标志。
 *
 * 返回 'failed' 时调用方**必须说出来** —— 出件箱已被本窗口 drain，这句话只有这里能救（）。
 */
/**
 * 一条过程条目按**轮**分组（）。
 *
 * 为什么要分轮：未接管那条气泡里的思考链是按轮交错的（`ChatMessage.trajectory` →
 * 思考行 → 工具卡 → …，`chat-dialog/Board.vue` 认 trajectory、只在没有它时回落到消息级
 * 扁平的 thinking + toolCalls）。接管期不分工轮号，五步工作就只能画成「想了一遍 + 五张卡」，
 * 顺序信息丢了 —— 而那正是「跟内部操作没区别」要的那一格。
 *
 * 轮号来源：卡片自己那个优先（一条批次里可以带不同轮的卡），其次条目那个；**两处都没有**
 * 就不分轮、也不凭空造一个（造一个 1 会让旧消费者的扁平形状凭空多出一格 trajectory）。
 */
function takeoverTrajectoryGroups(inp: {
  turn?: number
  thinking?: string
  toolCalls?: ToolCallRecord[]
}): { groups: TrajectoryTurn[]; unassigned: ToolCallRecord[] } {
  const itemTurn = Number.isFinite(Number(inp.turn)) && Number(inp.turn) >= 1 ? Math.round(Number(inp.turn)) : undefined
  const groups: TrajectoryTurn[] = []
  const unassigned: ToolCallRecord[] = []
  const groupAt = (t: number): TrajectoryTurn => {
    let g = groups.find((x) => x.turn === t)
    if (!g) { g = { turn: t, toolCalls: [] }; groups.push(g) }
    return g
  }
  for (const c of inp.toolCalls || []) {
    const t = Number.isFinite(Number(c.turn)) && Number(c.turn) >= 1 ? Math.round(Number(c.turn)) : itemTurn
    if (!t) { unassigned.push(c); continue }
    const g = groupAt(t)
    const list = g.toolCalls || []
    const i = list.findIndex((r) => String(r?.id) === String(c.id))
    if (i >= 0) list[i] = c
    else list.push(c)
    g.toolCalls = list
  }
  const th = String(inp.thinking || '').trim()
  // 只有思考、没有轮号 ⇒ 不分轮（这条会照旧落在消息级 thinking 上，扁平回退渲染得到它）
  if (th && itemTurn) groupAt(itemTurn).reasoning = th
  return { groups, unassigned }
}

/** 两组卡并成一组：同 id 覆盖（running → 终态用同一张卡，界面上不留两张在跑的），新 id 追加 */
function mergeCallsInto(list: ToolCallRecord[] | undefined, incoming: ToolCallRecord[] | undefined): ToolCallRecord[] {
  const out = Array.isArray(list) ? list.slice() : []
  for (const c of incoming || []) {
    const i = out.findIndex((r) => String(r?.id) === String(c.id))
    if (i >= 0) out[i] = c
    else out.push(c)
  }
  return out
}

/**
 * 没有轮号的那张卡放哪（补的第二步，缺这一步会**看不见卡**）。
 *
 * 一条实测会咬人的渲染规则：`chat-dialog/Board.vue` 的扁平那一支带
 * `v-if="!(m.trajectory && m.trajectory.length)"` —— 消息一旦长出逐轮轨迹，只写在
 * `m.toolCalls` 里的那几张就整块不渲染。而**自动镜像**上来的工具卡天生没有轮号
 * （`/api/agent/tool` 那一条路上没人报轮次），所以接管期最容易出现的形状恰恰是
 * 「控制者报了轮号的思考 + 镜像报的无轮号卡片」。
 *
 * 判据：有分组时它必然属于**当前这一轮**（工具不会在一轮之间自己冒出来）⇒ 并进轮号最大那一组；
 * 一组都没有时留在扁平那一格（此时界面走的就是回落支，卡照样在屏上）。
 */
function placeUnassignedCalls(groups: TrajectoryTurn[], calls: ToolCallRecord[]): TrajectoryTurn[] {
  if (!calls.length || !groups.length) return groups
  const last = groups.reduce((a, b) => (Number(b.turn) > Number(a.turn) ? b : a))
  last.toolCalls = mergeCallsInto(last.toolCalls || [], calls)
  return groups
}

/** 两段叙述并成一段：`delta` = 逐字续写（原样相接，不插空行），否则按段落分隔 */
function joinTakeoverText(prev: string, next: string, delta?: boolean): string {
  if (!String(prev || '').trim()) return next
  return delta ? `${prev}${next}` : `${prev}\n\n${next}`
}

/**
 * 把一批按轮分组并进消息的 trajectory（同轮同卡按 id 覆盖，与扁平 toolCalls 同一套合并语义）。
 * 没分轮（入参空表）时**一个字都不动** —— 已经把轨迹长出来的消息不会被一条无轮号的条目打回扁平。
 */
function mergeTakeoverTrajectory(open: ChatMessage, res: { groups: TrajectoryTurn[]; unassigned: ToolCallRecord[] }): void {
  const list: TrajectoryTurn[] = Array.isArray(open.trajectory) ? open.trajectory : []
  if (!res.groups.length) {
    // 这一条没带任何轮号：消息**已经**长出轨迹时，无轮号的卡并进当前那一轮（否则它会被
    // 扁平那一支的 v-if 挡掉 = 屏上看不见）；一条分组都没有就一个字都不动（走回落支）。
    if (res.unassigned.length && list.length) placeUnassignedCalls(list, res.unassigned)
    return
  }
  for (const g of res.groups) {
    const at = list.findIndex((x) => Number(x?.turn) === g.turn)
    if (at < 0) { list.push({ turn: g.turn, ...(g.reasoning ? { reasoning: g.reasoning } : {}), ...(g.toolCalls?.length ? { toolCalls: g.toolCalls } : {}) }); continue }
    const cur = list[at]
    const calls = mergeCallsInto(cur.toolCalls, g.toolCalls)
    list[at] = {
      ...cur,
      ...(calls.length ? { toolCalls: calls } : {}),
      ...(g.reasoning ? { reasoning: joinTakeoverText(String(cur.reasoning || ''), g.reasoning) } : {}),
    }
  }
  list.sort((a, b) => Number(a.turn) - Number(b.turn))
  placeUnassignedCalls(list, res.unassigned)
  open.trajectory = list
}

/**
 * 接管过程条目 → 消息级字段（正文 / 思考 / 工具卡 / 计量 / 逐轮轨迹 / 归属）。
 *
 * `upsertTakeoverTurn` 的新建分支与 App.vue 那条「会话不在内存、从盘上拉起再投」的兜底
 * **共读这一份**：此前两处各拼一遍字段，加 trajectory 时就会只加在一处，
 * 而另一条路上的那一回合从此没有思考链（一份事实两个表示 = §0 硬规则 2 的反例）。
 */
export function takeoverTurnFields(inp: {
  controllerName: string
  /** 回合归属（可选；没给时收口按会话 meta.launchAgentId 认） */
  agentId?: string
  leaseId: string
  kind?: 'reply' | 'process'
  tool?: string
  body?: string
  toolCalls?: ToolCallRecord[]
  thinking?: string
  usage?: ChatMessage['usage']
  /** 随件图片：接管回执带图 → 消息原生 images（渲染器 ui-61 同形状） */
  images?: { name: string; url: string }[]
  turn?: number
  delta?: boolean
}): Pick<ChatMessage, 'content' | 'thinking' | 'toolCalls' | 'usage' | 'trajectory' | 'takeover' | 'images'> {
  const res = takeoverTrajectoryGroups(inp)
  const groups = placeUnassignedCalls(res.groups, res.unassigned)
  return {
    content: String(inp?.body ?? ''),
    takeover: {
      controllerName: inp.controllerName,
      ...(inp.agentId ? { agentId: String(inp.agentId) } : {}),
      leaseId: inp.leaseId,
      ...(inp.tool ? { tool: inp.tool } : {}),
      ...(inp.kind === 'process' ? { working: true } : {}),
    },
    ...(inp.toolCalls?.length ? { toolCalls: inp.toolCalls } : {}),
    ...(inp.thinking ? { thinking: inp.thinking } : {}),
    ...(inp.usage ? { usage: inp.usage } : {}),
    ...(inp.images?.length ? { images: inp.images } : {}),
    ...(groups.length ? { trajectory: groups } : {}),
  }
}

export function upsertTakeoverTurn(inp: {
  sessionId: string
  controllerName: string
  agentId?: string
  leaseId: string
  kind?: 'reply' | 'process'
  tool?: string
  body?: string
  toolCalls?: ToolCallRecord[]
  thinking?: string
  usage?: ChatMessage['usage']
  /** 随件图片：接管回执带图 → 消息原生 images（渲染器 ui-61 同形状） */
  images?: { name: string; url: string }[]
  /** 见 takeoverTrajectoryGroups —— 没给就不长 trajectory，走消息级扁平回退 */
  turn?: number
  /** 见 takeoverTurnFields：true = 正文/思考原样续写，不插段落空行 */
  delta?: boolean
}): 'merged' | 'created' | 'failed' {
  const s = sessions.value.find((x) => x.id === String(inp?.sessionId || ''))
  if (!s) return 'failed'
  const now = Date.now()
  const body = String(inp?.body ?? '')
  const last = s.messages[s.messages.length - 1]
  const open = last && last.role === 'assistant'
    && String(last.takeover?.leaseId || '') === String(inp.leaseId || '')
    && last.takeover?.working === true ? last : undefined

  if (open) {
    // 工具卡：同 id 原地覆盖（running → success/failed 用一张卡，不是一屏各说一句），
    // 新 id 追加 —— 与未接管那边 reportToolProgress 按 rec.id 合并同构。
    if (inp.toolCalls?.length) {
      const list = Array.isArray(open.toolCalls) ? open.toolCalls : []
      for (const c of inp.toolCalls) {
        const at = list.findIndex((r) => String(r?.id) === String(c.id))
        if (at >= 0) list[at] = c
        else list.push(c)
      }
      open.toolCalls = list
    }
    // 逐轮轨迹（）：同一张卡既要挂在它那一轮上（思考链那一屏按轮读），
    // 也要留在扁平 toolCalls 里（轨迹页与旧消费者读的是那一格）—— 与未接管那边
    // 同时写两格的既有做法同形，不是这里新造的冗余。
    mergeTakeoverTrajectory(open, takeoverTrajectoryGroups(inp))
    if (body.trim()) open.content = joinTakeoverText(String(open.content || ''), body, inp.delta)
    // P2：思考**累加**而不是覆盖 —— 控制者在一个回合里想了三步，界面上就该读得到三步，
    // 而不是只剩最后一句（2026-09-29 实测：连发 process 时覆盖让中间思考凭空消失）。
    if (inp.thinking) {
      open.thinking = joinTakeoverText(String(open.thinking || ''), inp.thinking, inp.delta)
    }
    if (inp.usage) open.usage = inp.usage
    // 随件图片：merged 这一支也必须收 —— 回执通常是「同一回合的续写/定稿」，
    // 只让 created 分支带图 = 图在最长走的那条路上凭空消失（grep `open.images` 曾为 0 命中）。
    // 追加而不是覆盖：一回合里先出 1 张、再补 2 张，界面应该看到 3 张。
    if (inp.images?.length) {
      const prev = Array.isArray(open.images) ? open.images : []
      const seen = new Set(prev.map((x) => String(x?.url || '')))
      const add: { name: string; url: string }[] = []
      for (const x of inp.images) {
        const u = String(x?.url || '')
        if (!u || seen.has(u)) continue
        seen.add(u) // 同一批里重复的两条也只留一条（只查不写回 = 相邻重复会双双入列）
        add.push({ name: String(x.name || '图片'), url: u })
      }
      if (add.length) open.images = [...prev, ...add]
    }
    if (inp.tool && open.takeover) open.takeover = { ...open.takeover, tool: inp.tool }
    // 定稿：来的是正文（非 process）就摘掉 working —— 下一次过程要另起一回合，
    // 否则控制者的下一件事会继续往这句已说完的话里追加。
    // 定稿那一刻还没报终态的卡一律转 stopped：回合已经结束，屏上不该再有一张「执行中」在走秒。
    if (inp.kind !== 'process' && open.takeover) {
      closeTurnCalls(open, now)
      open.takeover = { ...open.takeover, working: undefined }
    }
    s.updatedAt = now
    return 'merged'
  }

  pushMessageInto({
    id: genMsgId('assistant'),
    role: 'assistant',
    timestamp: now,
    ...takeoverTurnFields(inp),
  } as ChatMessage, s.id)
  return 'created'
}

/** 一张仍未收口的工具卡 → stopped（被中断），并把真正跑过的时长补上 */
function closeRunningCall(c: ToolCallRecord, at: number): ToolCallRecord {
  if (!c || (c.status !== 'running' && c.status !== 'preparing')) return c
  const started = Number(c.startedAt)
  const duration = typeof c.duration === 'number'
    ? c.duration
    : Number.isFinite(started) && started > 0 ? Math.max(0, at - started) : undefined
  return { ...c, status: 'stopped', ...(duration !== undefined ? { duration } : {}) }
}

function closeRunningCalls(list: ToolCallRecord[] | undefined, at: number): ToolCallRecord[] | undefined {
  if (!Array.isArray(list) || !list.length) return list
  let changed = false
  const out = list.map((c) => {
    const next = closeRunningCall(c, at)
    if (next !== c) changed = true
    return next
  })
  return changed ? out : list
}

/** 回合收口：扁平那一格与逐轮轨迹里还在跑的卡同时转 stopped（两格都要动，屏上才没有漏网的在跑卡） */
function closeTurnCalls(m: ChatMessage, at: number): void {
  const flat = closeRunningCalls(m.toolCalls, at)
  if (flat) m.toolCalls = flat
  if (Array.isArray(m.trajectory)) {
    m.trajectory = m.trajectory.map((t) => {
      const calls = closeRunningCalls(t.toolCalls, at)
      return calls === t.toolCalls ? t : { ...t, toolCalls: calls }
    })
  }
}

/**
 * 租约结束（解除 / 自然到期）时收口这位助手名下仍未定稿的回合 —— 。
 *
 * 症状出处：接管者跑完活后静默消失，租约自然到期，她的对话里那张卡一直「执行中 · 计时在涨」。
 * 服务端不会写会话文档（浏览器才是唯一写者），所以收口只能在浏览器侧、拿 已有的
 * 到期/解除通知来做。动作与未接管那边「用户按停止」同语义：在跑/待派的卡 → stopped，
 * 回合摘掉 working，并给消息盖上 interrupted（界面上那句「已停止」）。
 *
 * `working` 不只看最后一条消息：用户插一句话会按既有回合语义另起一条，前一条仍可能挂着
 * working —— 收口时把所有仍在工作的同主回合一起收掉，否则中途插过话的那一轮永远在转圈。
 */
export function closeTakeoverTurns(agentId: string): number {
  const id = String(agentId || '')
  if (!id) return 0
  const at = Date.now()
  let closed = 0
  for (const s of sessions.value) {
    const bound = String((s?.meta as { launchAgentId?: string } | undefined)?.launchAgentId || '')
    let touched = false
    for (const m of s.messages) {
      if (!m?.takeover) continue
      const owner = String(m.takeover.agentId || bound || '')
      if (owner !== id) continue
      const working = m.takeover.working === true
      const hadLive = (m.toolCalls || []).some((c) => c.status === 'running' || c.status === 'preparing')
        || (m.trajectory || []).some((t) => (t.toolCalls || []).some((c) => c.status === 'running' || c.status === 'preparing'))
      // 已定稿的回合里仍可能在跑卡：终态镜像被多窗口弄丢时就会这样（2026-10-22 实测）。
      // 这类卡不把消息标 interrupted（回合本身已定稿），只把卡收成 stopped。
      if (!working && !hadLive) continue
      closeTurnCalls(m, at)
      if (working) {
        m.takeover = { ...m.takeover, working: undefined }
        m.interrupted = true
      }
      closed++
      touched = true
    }
    if (touched) s.updatedAt = at
  }
  return closed
}

/** 哪些助手名下还有未定稿的接管回合（takeover-closeout 决定要不要去核名册，避免每 5s 空扫） */
export function openTakeoverTurnAgents(): string[] {
  const ids = new Set<string>()
  for (const s of sessions.value) {
    const bound = String((s?.meta as { launchAgentId?: string } | undefined)?.launchAgentId || '')
    for (const m of s.messages) {
      if (m?.takeover?.working !== true) continue
      const owner = String(m.takeover.agentId || bound || '')
      if (owner) ids.add(owner)
    }
  }
  return [...ids]
}

/**
 * 定向投递（带盘上拉起兜底）：内存没有目标会话时，从 data/sessions/ 拉起再投。
 * 为什么不能只查内存：取件窗口可能从没打开过那个会话（比如后台挂着的应用窗口
 * 抢到了出件箱）——盘上文档是唯一真相源，拉起是它的正路。
 * 返回 'failed' 时调用方**必须说出来**：出件箱已被本窗口 drain，这句话只有这里能救。
 */
export async function deliverToSession(msg: ChatMessage, sessionId: string): Promise<DeliverOutcome> {
  const sid = String(sessionId || '')
  if (!sid) return 'failed'
  if (pushMessageInto(msg, sid)) return 'delivered'
  // 内存没有 → 拉盘。显式请求不走 SERVER_SYNC 门（那是给自动水合/节流写的），失败靠 catch。
  try {
    const r = (await serverApi('/api/sessions/store')) as { sessions?: Session[] }
    const doc = (Array.isArray(r.sessions) ? r.sessions : []).find((s) => String(s?.id) === sid)
    if (!doc) return 'failed'
    // 拉起竞态防御：等待期间内存里出现了同 id 会话 —— 盘上更新则用盘上版本刷新
    const idx = sessions.value.findIndex((s) => s.id === sid)
    if (idx >= 0) {
      if ((doc.updatedAt || 0) > (sessions.value[idx].updatedAt || 0)) sessions.value.splice(idx, 1, doc)
    } else {
      sessions.value.push(doc)
    }
    // 拉起内容 == 盘上内容：同步快照，防下一拍节流 PUT 把它当脏文档原样重写
    syncedDocs.set(sid, JSON.stringify(doc))
    syncedSigs.set(sid, quickSig(doc as unknown as Record<string, unknown>))
    if (!pushMessageInto(msg, sid)) return 'failed'
    return 'pulled_from_server'
  } catch {
    return 'failed'
  }
}

// ─── 导出 API ──────────────────────────────────────────────────────────────

export function useSessionStore(): SessionStore {
  const activeSession = computed(() =>
    sessions.value.find(s => s.id === activeSessionId.value)
  )

  const messages = computed<ChatMessage[]>(() => {
    const s = activeSession.value
    return s ? s.messages : []
  })

  function switchSession(id: string) {
    const s = sessions.value.find(s => s.id === id)
    if (s) {
      activeSessionId.value = id
      s.unread = 0 // ui-29 V7: 打开/切换会话 → 未读清零
      saveActiveId(id)
    }
  }

  // A（Icesy）会话关闭 → 助手记忆治理收口（fire-and-forget 打 REST 口，§1.6 人机同源）。
  // 只接 agent 会话（standard/sideChat）且有 agentId；superAgent（语音/超代）agent-agnostic 跳过。
  function autoRoundCloseHook(session: Session | null) {
    try {
      if (!session) return
      const kind = sessionKindOf(session)
      const meta = (session.meta || {}) as Record<string, unknown>
      const agentId = String(meta.launchAgentId ?? '').trim()
      if (kind === 'superAgent' || !agentId) return
      restFetch(buildConnectionConfig(), '/api/agent/memory', {
        method: 'POST',
        body: { autoRound: 'close', agentId }
      }).catch(() => {})
    } catch { /* 失败无影响 */ }
  }

  function deleteSession(id: string) {
    const idx = sessions.value.findIndex(s => s.id === id)
    if (idx === -1) return
    const closedSession = sessions.value[idx]
    sessions.value.splice(idx, 1)
    if (activeSessionId.value === id) {
      if (sessions.value.length > 0) {
        activeSessionId.value = sessions.value[0].id
      } else {
        createSession('新会话')
      }
      saveActiveId(activeSessionId.value)
    }
    autoRoundCloseHook(closedSession)
  }

  /**
   * 2026-10-04 归档（复刻 WorkBuddy「数据管理 → 归档的任务」）。
   * 软标记：只打 archived 标记，数据与 messages 一行不动，随时可原样取消归档。
   * 归档当前活跃会话时按 deleteSession 同一套逻辑把焦点让给下一个活会话 ——
   * 否则会话已收进归档、聊天窗却还停在一份看不见的会话上（点新消息才发现）。
   */
  function archiveSession(id: string) {
    const s = sessions.value.find(s => s.id === id)
    if (!s || s.archived) return
    s.archived = true
    s.archivedAt = Date.now()
    s.updatedAt = s.archivedAt
    if (activeSessionId.value === id) {
      // 只能落到「未归档」的活会话上：归档中心里的条目不配当聊天窗当前内容
      const next = sessions.value.find(x => !x.archived && x.id !== id)
      if (next) {
        activeSessionId.value = next.id
        saveActiveId(next.id)
      } else {
        createSession('新会话')
      }
    }
    autoRoundCloseHook(s)
    syncToServer()
  }

  /** 取消归档：清标记，数据原样留在盘上（不重写 messages、不改历史） */
  function unarchiveSession(id: string) {
    const s = sessions.value.find(s => s.id === id)
    if (!s || !s.archived) return
    s.archived = false
    delete s.archivedAt
    s.updatedAt = Date.now()
    syncToServer()
  }

  function renameSession(id: string, title: string) {
    const s = sessions.value.find(s => s.id === id)
    if (s) {
      s.title = title || s.title
      s.updatedAt = Date.now()
    }
  }

  /** Y2: 置顶/取消置顶会话 */
  function togglePin(id: string) {
    const s = sessions.value.find(s => s.id === id)
    if (s) {
      s.pinned = !s.pinned
      s.updatedAt = Date.now()
    }
  }

  function addMessage(msg: ChatMessage, sessionId?: string) {
    // ui-29 V7: 定向投递 —— 不传 sessionId 落活跃会话 (现状行为);
    // 传 sessionId 可落指定会话 (异步回复在用户切走后不丢、且计入未读)。
    // : 内核抽至模块级 pushMessageInto（与 deliverToSession 共用，禁止两份实现）;
    // 找不到会话仍按现状静默 —— 带 sessionId 的异步链路请改走 deliverToSession（有盘上兜底）。
    const sid = sessionId || activeSessionId.value
    pushMessageInto(msg, sid)
  }

  function updateMessage(msgId: string, content: string, extra?: Partial<ChatMessage>, sessionId?: string) {
    // ui-29 V7: 同步支持定向 —— 异步流式更新在用户切走后仍能命中原始会话
    const s = sessionId
      ? sessions.value.find(x => x.id === sessionId)
      : sessions.value.find(x => x.id === activeSessionId.value)
    if (!s) return
    const m = s.messages.find(m => m.id === msgId)
    if (m) {
      m.content = content
      if (extra) Object.assign(m, extra)
      s.updatedAt = Date.now()
    }
  }

  function clearMessages() {
    const s = sessions.value.find(s => s.id === activeSessionId.value)
    if (s) {
      s.messages = []
      s.updatedAt = Date.now()
    }
  }

  /** Z5.3: 删除单条消息 (气泡级删除) */
  function deleteMessage(msgId: string) {
    const s = sessions.value.find(s => s.id === activeSessionId.value)
    if (!s) return
    const idx = s.messages.findIndex(m => m.id === msgId)
    if (idx === -1) return
    s.messages.splice(idx, 1)
    s.updatedAt = Date.now()
  }

  /** Z5.3: 从 index 处截断并重生成 — 删除 index 及之后的消息, 返回截断前最近的用户消息供重发 */
  function regenerateFrom(index: number): ChatMessage | undefined {
    const s = sessions.value.find(s => s.id === activeSessionId.value)
    if (!s) return undefined
    if (index < 0 || index >= s.messages.length) return undefined
    s.messages = s.messages.slice(0, index) // 截断 index 及之后
    s.updatedAt = Date.now()
    for (let i = s.messages.length - 1; i >= 0; i--) {
      if (s.messages[i].role === 'user') return s.messages[i]
    }
    return undefined
  }

  /** Y5: 整体替换当前会话消息列表 (压缩上下文后写回) */
  function replaceMessages(list: ChatMessage[], sessionId?: string, compaction?: SessionCompaction) {
    // ui-29 V7 对齐 addMessage/updateMessage: 不传 sessionId 落活跃会话;
    // 异步链路（如压缩门）必须传自己那一轮的会话, 否则用户切走后会把摘要写进新会话。
    const s = sessionId
      ? sessions.value.find(x => x.id === sessionId)
      : sessions.value.find(x => x.id === activeSessionId.value)
    if (!s) return
    s.messages = [...list]
    // 检查点是**追加一档**，不是覆盖：上一档的归档里还留着再早被折掉的原文，
    // 覆盖就等于把能回滚的范围缩到最近一次（参照物那条耐久日志也是 append-only）。
    if (compaction) s.compactions = [...(s.compactions || []), compaction]
    s.updatedAt = Date.now()
  }

  function setCompactions(entries: SessionCompaction[], sessionId?: string) {
    // 恢复那一头要用「标了 restoredAt 的那一整组」覆盖，所以给一条独立的口：
    // 复用 replaceMessages 的第三格就变成"传了列表还顺便决定追加不追加"，猜不到。
    const s = sessionId
      ? sessions.value.find(x => x.id === sessionId)
      : sessions.value.find(x => x.id === activeSessionId.value)
    if (!s) return
    s.compactions = [...entries]
    s.updatedAt = Date.now()
  }

  function setMessageFeedback(messageId: string, rating: MessageRating | null, sessionId?: string): boolean {
    const s = sessionId
      ? sessions.value.find(x => x.id === sessionId)
      : sessions.value.find(x => x.id === activeSessionId.value)
    if (!s || !messageId) return false
    const now = Date.now()
    // 判据只在 leaf 那一处：这里只决定"往哪一份文档落"，不重算互斥与 no-op 的规则
    const r = rating === null
      ? removeFeedback(s.feedbacks || [], messageId, now)
      : putFeedback(s.feedbacks || [], { messageId, rating, now })
    if (!r.changed) return false
    s.feedbacks = r.items
    s.updatedAt = now
    return true
  }

  function findSession(id: string): Session | undefined {
    return sessions.value.find(s => s.id === id)
  }

  function cardOf(sessionId?: string): SessionCard | undefined {
    const sid = sessionId || activeSessionId.value
    return sessions.value.find((s) => s.id === sid)?.card
  }

  function setCard(sessionId: string, card: SessionCard) {
    const s = sessions.value.find((x) => x.id === sessionId)
    if (!s) return
    s.card = card
    // 只前进不后退：卡自己的时刻可能比会话 updatedAt 早（同一轮里的第二次写）
    s.updatedAt = Math.max(Number(s.updatedAt || 0), Number(card.updatedAt || 0))
    syncToServer()
  }

  function orchestrationOf(sessionId?: string): OrchestrationState | undefined {
    const sid = sessionId || activeSessionId.value
    return sessions.value.find((s) => s.id === sid)?.orchestration
  }

  function setOrchestration(sessionId: string, state: OrchestrationState) {
    const s = sessions.value.find((x) => x.id === sessionId)
    if (!s) return
    s.orchestration = state
    // 与 setCard 同一条节拍：账的 updatedAt 取票里最新那一张，且只前进不后退
    const latest = state.tickets.reduce((max, t) => Math.max(max, Number(t.updatedAt || 0)), 0)
    s.updatedAt = Math.max(Number(s.updatedAt || 0), latest)
    syncToServer()
  }

  function workbenchOf(sessionId?: string): WorkbenchState | undefined {
    const sid = sessionId || activeSessionId.value
    return sessions.value.find((s) => s.id === sid)?.workbench
  }

  function setWorkbench(sessionId: string, state: WorkbenchState) {
    const s = sessions.value.find((x) => x.id === sessionId)
    if (!s) return
    s.workbench = state
    // 与 setCard/setOrchestration 同一条节拍：取草稿与最后一条判定里最新的时刻，只前进不后退
    const latest = Math.max(
      Number(state.requirement?.at || 0),
      state.judgments.reduce((max, judgment) => Math.max(max, Number(judgment.at || 0)), 0),
    )
    s.updatedAt = Math.max(Number(s.updatedAt || 0), latest)
    syncToServer()
  }

/** 反斜杠统一成正斜杠（对面那一份读法也这么归一；判据住在 lib/workspace-roots.ts） */
function toSlash(v: string): string {
  return String(v || '').trim().split(String.fromCharCode(92)).join('/')
}

  /** : 设置会话工作目录（空串 = 清除回"未指定"） */
  function setCwd(sessionId: string, cwd: string) {
    const s = sessions.value.find((x) => x.id === sessionId)
    if (!s) return
    const v = toSlash(cwd)
    if (v) s.cwd = v
    else delete s.cwd
    s.updatedAt = Date.now()
  }

  /**
   * 给这一条会话加一个**附加工作目录**（取证 §6：对面是 primary + additional[]）。
   * 只写进会话文档：读法与判据都住 `lib/workspace-roots.ts` 一处，后端执行 read/write/edit
   * 时按 sessionId 现问这一份（`fs-tools.sandboxRootsFor`）⇒ 加完就真的可读可写。
   */
  function addSessionRoot(sessionId: string, dir: string): boolean {
    const s = sessions.value.find((x) => x.id === sessionId)
    const v = toSlash(dir)
    if (!s || !v) return false
    const meta = (s.meta && typeof s.meta === 'object' ? s.meta : {}) as Record<string, unknown>
    const list = Array.isArray(meta.additionalDirectories) ? meta.additionalDirectories.map(String) : []
    if (list.includes(v) || v === toSlash(s.cwd || '')) return false
    list.push(v)
    meta.additionalDirectories = list
    s.meta = meta
    s.updatedAt = Date.now()
    return true
  }

  /**
   * 追加一条审批痕（当前唯一生产者 = 工作区面板的手动 bash）。
   * 原因：这条路径没有工具卡可挂 —— 内核的痕挂在 `ToolCallRecord.approval` 上，
   * 而终端命令不在模型循环里，所以落进会话文档的 `meta.approvalAudits`，重开面板还能查到。
   * 只追加、超上限摘最旧（与会话消息同一条纪律：审计不能无限膨胀）。
   */
  function appendSessionAudit(sessionId: string, row: ApprovalAudit): boolean {
    const s = sessions.value.find((x) => x.id === sessionId)
    if (!s) return false
    const meta = (s.meta && typeof s.meta === 'object' ? s.meta : {}) as Record<string, unknown>
    const list = Array.isArray(meta.approvalAudits) ? (meta.approvalAudits as ApprovalAudit[]).slice() : []
    list.push(row)
    meta.approvalAudits = list.slice(Math.max(0, list.length - SESSION_AUDIT_MAX))
    s.meta = meta
    s.updatedAt = Date.now()
    return true
  }

  /** Layer 3: 标记会话正在流式生成（syncToServer 跳过写回，避免多人编辑冲突） */
  function markStreamingStart(sessionId: string) {
    streamingSessions.add(sessionId)
    // 性能：流式期间摘掉深侦听（见 attachPersistWatch 头注）——截至今日本来也不写回流式会话
    detachPersistWatch()
  }

  /** Layer 3: 流式结束，释放标记并立即触发一次写回 */
  function markStreamingEnd(sessionId: string) {
    streamingSessions.delete(sessionId)
    if (streamingSessions.size === 0) attachPersistWatch()
    // 收尾这一拍必须落一次（流式期间摘了侦听，最后一次正文只在内存里）：服务端写回 +
    // localStorage 兜底（后者在配额满时由 saveSessions 自己一次性关掉）。
    syncToServer()
    schedulePersist()
  }

  function findMessage(msgId: string): ChatMessage | undefined {
    for (const s of sessions.value) {
      const m = s.messages.find(m => m.id === msgId)
      if (m) return m
    }
    return undefined
  }

  return {
    sessions,
    activeSessionId,
    messages,
    activeSession,
    createSession,
    switchSession,
    deleteSession,
    archiveSession,
    unarchiveSession,
    renameSession,
    togglePin,
    groups,
    createGroup,
    renameGroup,
    deleteGroup,
    assignGroup,
    addMessage,
    updateMessage,
    deleteMessage,
    regenerateFrom,
    clearMessages,
    replaceMessages,
    setCompactions,
    setMessageFeedback,
    findSession,
    findMessage,
    genMsgId,
    cardOf,
    setCard,
    orchestrationOf,
    setOrchestration,
    workbenchOf,
    setWorkbench,
    setCwd,
    addSessionRoot,
    appendSessionAudit,
    markStreamingStart,
    markStreamingEnd,
  }
}
