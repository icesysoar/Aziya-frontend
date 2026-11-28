// @ts-nocheck
// · 上下文构造层
// 职责：把单个 agent 的「身份配置」派生为独立 system/user prompt（群历史投影 + 身份注入），
//       并解析消息中的 @提及。本层不调 LLM、不编排，只产出纯文本，便于单测与复用。
// 设计：context（本文）= prompt 构造，scheduler = 编排；两层单向依赖，互不持有对方状态。
// -5 (S5)：语气模仿/预设开场段的渲染委托 runtime/agent/system-prompt.ts（单聊/群聊唯一实现）。
import { buildMoodImitationSection, buildBeginDialogsSection } from './sys-system-prompt.ts'
// 第2件：群聊人格段同样过那一把体量闸（判据一处，不在这里写第二份预算）
import { assembleBudgetedPrompt, type PromptPart } from './core-prompt-budget.ts'
// ：身份简介的唯一取数口（零依赖纯函数，mock 侧可安全 import）
import { identityText } from '../node-packages/agent/core/agent-identity.ts'
import { archiveParts, pinsSection, skillsSection } from './core-prompt-parts.ts'
/** 群内一条消息 */
export interface ChannelMessage {
  sender: string
  timestamp: string
  body: string
  /** 引用消息（用户转发/引用时由前端带入，agent 消息不填） */
  quote?: { sender: string; body: string }
  /** 新一次主动私聊的开头（dm 工具写的那条）—— ticker 数连续发言时在这里断开，见 ticker.runRound */
  dmOpener?: boolean
  /** 标记该消息来自哪个 agent（群成员=独立 agent，互不串上下文） */
  origin?: {
    /** 'agent' 她自己说的 | 'external_control' 外部控制者借她的口说的 | 'task' 委派卡片 */
    kind: string
    agentId: string
    agentName: string
    toolsUsed?: Array<{ name: string; ok: boolean }>
    /**
     * 过程本体（2026-10-07 与单聊对齐）：逐轮轨迹 + 思考 + 那批工具卡记录。
     * 形状就是 runtime/agent 的 TrajectoryTurn / ToolCallRecord，这里刻意按结构松接
     * （`Array<Record<string, unknown>>`）—— 这两份类型住在一侧叶子，引过来会让
     * 群聊调度层反向依赖执行层，而引擎给出来的本来就已经是那个形状。
     * 界面上「有就说得出、没有就整格不出现」的那条纪律由写侧（scheduler）保证。
     */
    toolCalls?: Array<Record<string, unknown>>
    trajectory?: Array<Record<string, unknown>>
    thinking?: string
    /**
     * 接管（2026-09-27）：`kind === 'external_control'` 时必带 —— 这三件进的是**长期聊天记录**，
     * 于是事后能查清这句是谁代发的、属于哪一次接管。与名册上的 `Agent.takeover` 视图是两个东西
     * （后者是"此刻状态"，会随解除消失）。
     */
    leaseId?: string
    controllerName?: string
    controllerKind?: string
  }
  /**
   * -11 (S11)：蜂群委派任务的内联卡片锚点（origin.kind='task' 消息专属）。
   * 只存写入时状态快照作回落；实时状态真相源唯一 = swarm roster（WS swarm_update）。
   */
  taskRef?: { taskId: string; title: string; assignee: string; status: string }
}

/**
 * 单个 agent 的身份配置（仅列出当前编排实际消费字段）。
 * 注：experience / knowledge 仍未消费故不进类型（避免误导）；
 *     memory / tools 自 -16 起由 scheduler 真消费，已入类型。
 */
export interface AgentConfig {
  /** 模型与风格（chatModel/style.temperature 由 scheduler 读取） */
  agent?: { name?: string; chatModel?: string; style?: { temperature?: number } }
  /** 身份自述（第一人称） */
  identity?: string
  /** 性格设定 */
  ishiki?: string
  /** 长期记忆条目（pins） */
  pins?: string[]
  /** 可用技能名列表 */
  skills?: { enabled: string[] }
  /**
   * -5 (MS-4 S5) 人格三件（与 lib/agents.ts 档案 schema 同名同步，均可空）：
   *  - moodImitationDialogs（AstrBot mood_imitation_dialogs）→ `# 语气模仿样本` 段
   *  - beginDialogs（AstrBot begin_dialogs）→ `# 预设开场` 段
   *  - customErrorMessage（AstrBot custom_error_message）→ 不进 prompt；
   *    生成失败降级文案真消费点 = scheduler.degradeMessage
   */
  moodImitationDialogs?: string
  beginDialogs?: string[]
  customErrorMessage?: string
  /**
   * -16：工具黑名单（档案 `tools.disabled`）→ 引擎 ctx.agentToolsDisabled，
   * 与单聊 nodes-50 同一消费口（成员拿不到被禁工具）。
   */
  tools?: { disabled?: string[] }
  /** -16：派单说明书（同频道其余成员的该字段 → system prompt「协作助手」段） */
  publicDescription?: string
  /** B3 长期记忆段开关（scheduler 读 `memory.enabled === true` 才注入） */
  memory?: { enabled?: boolean }
}

/** 解析文本中的 @提及（agentId 或 agent 名），返回去重后的 id 列表 */

/* ── -6 (S6) 唤醒矩阵：唯一提及解析器 ─────────────────────────────
 * 判据「别名边界/最长优先/歧义不解析」的落点。群聊编排（scheduler @沉默）与
 * mock 后端委派登记共用本实现，杜绝第二套 @ 正则。保守策略：宁可不醒不可错醒。
 */
export interface MentionMember {
  id: string
  name?: string
}
export interface MentionResult {
  /** 被 @ 命中的成员 id（按文本出现顺序去重） */
  mentioned: string[]
  /**
   * 文本里是否出现了**点到本群某个人**的 @（含歧义目标 —— 歧义仍然静默，那是「叫了人但叫不准」）。
   *
   * 2026-09-28 改判：以前只要有个 @ 就算「像在叫人」，于是
   *   · 「结论发给 someone@example.com」 —— 邮箱里那个 @ 让**全群**静默（谁都不答，
   *     而 @沉默规则一生效就没人接话），实测回复 0 条；
   *   · 打错的 `@王五`（这位不在群里）同样让全群装死。
   * 两种都不是「用户在指派某位成员」，却拿到了比不写 @ 更差的结果 —— 用户看到的正是
   * 「我在群里 @ 了，她为什么不回」。改为：**解析不到任何成员别名的 @ 不算线索**，
   * 消息按「没点名」处理（谁觉得相关谁答）。歧义（同长度别名映射到多人）仍算线索。
   */
  hadMention: boolean
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const LATIN_END_RE = /[A-Za-z0-9]$/
const LATIN_WORD_RE = /[A-Za-z0-9_-]/
/** 邮箱本地部分允许的字：出现在 @ **左边**就说明这是地址不是人名（中文/空白前缀不算） */
const EMAIL_LOCAL_TAIL_RE = /[A-Za-z0-9._%+\-]/

/**
 * 成员别名表（去重保序）：id、全名、CJK 前缀段、拉丁后缀段。
 * '夏梓亚Aziya' → ['夏梓亚Aziya','夏梓亚','Aziya']（id 另计）。
 */
function memberAliases(m: MentionMember): string[] {
  const out: string[] = []
  const push = (s: unknown) => {
    const v = String(s || '').trim()
    if (v && !out.includes(v)) out.push(v)
  }
  push(m && m.id)
  const name = String((m && m.name) || '').trim()
  push(name)
  if (name) {
    const cjk = name.match(/^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/)
    if (cjk) push(cjk[0])
    const latin = name.match(/[A-Za-z0-9_][A-Za-z0-9_-]*$/)
    if (latin) push(latin[0])
  }
  return out
}

/** 精确别名解析（quote.sender 等单 token 场景）：唯一命中返回 id，歧义/无中返回 null */
export function resolveAliasExact(token: string, members: MentionMember[]): string | null {
  const t = String(token || '').trim()
  if (!t) return null
  const ids = new Set<string>()
  for (const m of members || []) {
    if (memberAliases(m).some((a) => a === t)) ids.add(m.id)
  }
  return ids.size === 1 ? [...ids][0] : null
}

/**
 * @提及解析（唤醒判定唯一入口）：对每个 `@`，按**别名长度降序**取首个
 * startsWith 命中；拉丁结尾别名要求右边界（下一字符不得是 [A-Za-z0-9_-]）；
 * 同长度别名映射到不同成员 → 歧义不解析（仍算线索 → 全员沉默，"叫了人但叫不准"）。
 *
 * 两条让 @ **不成立**的边界（2026-09-28，见 MentionResult.hadMention 的改判理由）：
 *   · 左边还贴着邮箱地址允许的字 → 这是 `a@b.com`，不是叫人；
 *   · 右边解析不到任何成员别名 → 打错的名字 / `@all`，按「没点名」处理而不是让全群装死。
 */
export function resolveMentions(text: string, members: MentionMember[]): MentionResult {
  const t = String(text || '')
  const table: { alias: string; id: string }[] = []
  for (const m of members || []) {
    for (const a of memberAliases(m)) table.push({ alias: a, id: m.id })
  }
  const byLen = [...table].sort((a, b) => b.alias.length - a.alias.length)
  const mentioned: string[] = []
  let hadMention = false
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '@') continue
    // 邮箱里的 @ 从一开始就不是在叫人：左边还贴着地址允许的字（字母/数字/._%+-）就整条跳过。
    // 代价是一个紧跟 ASCII 字母的人名（"OK@夏梓亚"）会被当成地址 —— 中文与空白前缀不受影响。
    if (i > 0 && EMAIL_LOCAL_TAIL_RE.test(t[i - 1])) continue
    const rest = t.slice(i + 1)
    // 「@ 」后接空白/标点不算叫人意图（保持旧 ASCII 正则的触发面）
    if (!rest || (!/\p{L}|\p{N}|_/u.test(rest[0]) && !CJK_RE.test(rest[0]))) continue
    let hits: string[] = []
    let hitLen = 0
    for (const e of byLen) {
      if (!rest.startsWith(e.alias)) continue
      const next = rest[e.alias.length]
      if (LATIN_END_RE.test(e.alias) && next !== undefined && LATIN_WORD_RE.test(next)) continue
      if (!hits.length) hitLen = e.alias.length
      if (e.alias.length !== hitLen) break // 已过最长档：低长度别名不参与本 occurrence 竞争
      hits.push(e.id)
    }
    const uniq = [...new Set(hits)]
    // 只有**真点到了本群的人**（哪怕点得不唯一）才算线索；点了个不存在的名字不算。
    if (uniq.length) hadMention = true
    if (uniq.length === 1 && !mentioned.includes(uniq[0])) mentioned.push(uniq[0])
  }
  return { mentioned, hadMention }
}

/**
 * 本轮投递顺序（参照物 `hub/channel-router.ts` 的 getAgentOrder 那一格）：
 * 被 @ 的成员前置，其余保持频道成员表原顺序；最后一条不是用户发言 ⇒ 原顺序。
 * 纯函数、零 I/O：宿主把名册传进来（ticker 只认 id，名字在 agentConfigs 里）。
 */
export function orderMembersByMention(
  members: string[],
  roster: MentionMember[],
  lastMessage: { sender?: string; body?: string } | null,
): string[] {
  const base = Array.isArray(members) ? members.slice() : []
  if (!lastMessage || String(lastMessage.sender || '') !== 'user') return base
  const { mentioned } = resolveMentions(String(lastMessage.body || ''), roster)
  const first = mentioned.filter((id) => base.includes(id))
  if (!first.length) return base
  return [...first, ...base.filter((id) => !first.includes(id))]
}

/** 构造单个 agent 的 system prompt：身份 + 性格 + 长期记忆 + 可用技能 + 发言约束 */
/**
 * 唤醒集（S6 唤醒矩阵的唯一口径，2026-09-27 从 scheduler 的 generate 入口原样搬来）。
 *
 * 为什么搬出来：接管（takeover）要在后端拦下「这个成员本轮该由外部替它说话」，
 * 而它必须知道**这条消息本来会不会叫醒这位助手** —— 不叫醒就不该进待答收件箱，
 * 否则收件箱会被一堆助手本来就该沉默的消息灌满。在调用方再抄一份 @ 判定就是第二套口径，
 * 于是把这段抽成共用的纯函数：`scheduler` 与 `takeover` 分流器读同一个答案。
 *
 * 规则未改一字：@ 命中 ∪ 引用（quote.sender = @ 等效）；主动轮不受此约束；
 * `hadClue` 为真而本员不在唤醒集 = 静默。
 */
export function resolveWakeSet(input: {
  currentMessage: string
  /** 本轮用户消息引用的那位发言人（`quote.sender`）；引用 = @ 等效 */
  quotedSender?: string
  members: MentionMember[]
  proactive?: boolean
}): { wakeSet: Set<string>; mentioned: string[]; hadClue: boolean; quoteMemberId: string | null } {
  if (input.proactive) return { wakeSet: new Set(), mentioned: [], hadClue: false, quoteMemberId: null }
  const { mentioned, hadMention } = resolveMentions(String(input.currentMessage || ''), input.members)
  const wakeSet = new Set(mentioned)
  const quoted = input.quotedSender ? resolveAliasExact(String(input.quotedSender), input.members) : null
  if (quoted) wakeSet.add(quoted)
  return { wakeSet, mentioned, hadClue: hadMention || Boolean(quoted), quoteMemberId: quoted }
}

export function buildAgentSystemPrompt(cfg: AgentConfig): string {
  // 逐段带身份键交给同一把闸；分隔符沿用旧的单换行（已有锁逐字断言这段正文，不改它）。
  // pins 是这段里唯一没有自身上限的数组 —— 它以前只会把整段撑大，现在会在超预算时先于
  // 身份与发言规则让路（顺序住 prompt-budget.ts，不在这里各写一份）。
  const parts: PromptPart[] = []
  // ：identity 实测有对象形状，旧写法 `cfg.identity.trim()` 直接 TypeError ⇒ 她在群里
  // 每一轮都炸、永远说不出话。取数走唯一口径（空即没有，不编内容）。
  const identity = identityText(cfg.identity).trim()
  const mood = buildMoodImitationSection(cfg.moodImitationDialogs)
  const begins = buildBeginDialogsSection(cfg.beginDialogs)
  // 存在性只从 `lib/prompt-parts.ts` 那一格读（此前这里自己写一份 if，与单聊 persona 各说各话）
  const keys = archiveParts({
    identity,
    ishiki: cfg.ishiki,
    pins: cfg.pins,
    skillsEnabled: cfg.skills?.enabled,
    mood: cfg.moodImitationDialogs,
    beginDialogs: cfg.beginDialogs,
    memoryEnabled: cfg.memory?.enabled,
  })
  if (keys.includes('identity')) parts.push({ key: 'identity', text: identity })
  if (keys.includes('personality')) parts.push({ key: 'personality', text: `\n## 性格\n${String(cfg.ishiki).trim()}` })
  if (keys.includes('pins')) parts.push({ key: 'pins', text: pinsSection(cfg.pins) })
  if (keys.includes('skills')) parts.push({ key: 'skills', text: skillsSection(cfg.skills?.enabled) })
  // -5 (S5): 语气模仿/预设开场段 —— 与单聊 persona 共用 system-prompt.ts 唯一渲染实现
  if (keys.includes('mood')) parts.push({ key: 'mood', text: `\n${mood}` })
  if (keys.includes('beginDialogs')) parts.push({ key: 'beginDialogs', text: `\n${begins}` })
  parts.push({
    key: 'guidelines',
    text: '\n你是群聊中的一名成员。请用第一人称、符合你身份的口吻发言，不要以“助手”自称。',
  })
  return assembleBudgetedPrompt(parts, { sep: '\n' }).text
}

/**
 * 构造单个 agent 的 user prompt。
 * 两种形态：
 *  - 旧版全量投影（不传 delivery）：近 12 条群历史 —— 保留兼容（-10 起编排侧恒传 delivery，此形态仅单测直调）。
 *  - -1 增量投递（传 delivery）：`<system_reminder>` 包裹「该成员上次已读之后」的
 *    未读增量（旁观记忆），超出送达窗口的丢弃数以提示行说明。
 */
export interface DeliveryWindow {
  unread: ChannelMessage[]
  droppedUnreadCount: number
  /** -3 (S3)：true = 系统主动点醒轮（unread 是最近讨论而非「发言后新消息」） */
  proactive?: boolean
  /**
   * -6 (S6)：当前用户消息携带的引用投影（quote 唤醒链路的 prompt 侧）。
   * who = 被引用发言者的显示名（成员/「用户」），body = 被引用原文（渲染层截断）。
   */
  quote?: { who: string; body: string }
  /** S6：本成员正是被引用者（引用行改用第二人称措辞） */
  quoteWake?: boolean
}

/** 未读增量 → `<system_reminder>` 旁观记忆块（纯函数，单测可直接断言文本） */
function buildUnreadReminder(delivery: DeliveryWindow): string {
  const { unread, droppedUnreadCount } = delivery
  const lines = unread.map((m) => {
    const who = m.sender === 'user' ? '用户' : m.origin && m.origin.agentName ? m.origin.agentName : m.sender
    return `${who}: ${m.body}`
  })
  let block =
    delivery.proactive === true
      ? `<system_reminder>\n你被系统点醒查看本频道，以下是近期群聊讨论（最近 ${unread.length} 条）：\n${lines.join('\n')}`
      : `<system_reminder>\n你上次在本频道发言（或入频道）之后，群里新发生了 ${unread.length} 条消息，以下是你缺席期间的上下文：\n${lines.join('\n')}`
  if (droppedUnreadCount > 0) block += `\n（更早还有 ${droppedUnreadCount} 条未读因超出送达窗口未附带）`
  block += '\n</system_reminder>'
  return block
}

export function buildAgentUserPrompt(
  history: ChannelMessage[],
  currentUserMsg: string,
  mentioned: boolean,
  delivery?: DeliveryWindow | null,
): string {
  let p = ''
  if (delivery && delivery.unread && delivery.unread.length) {
    p += buildUnreadReminder(delivery) + '\n\n'
  } else {
    // -11 (S11)：兜底投影同样剔除任务卡片消息（taskRef）——卡片只归前端渲染，
    // 任何 prompt 通路零泄漏。
    const recent = history
      .filter((m) => !m.taskRef)
      .slice(-12)
      .map((m) => {
        const who = m.sender === 'user' ? '用户' : (m.origin && m.origin.agentName ? m.origin.agentName : m.sender)
        return `${who}: ${m.body}`
      })
      .join('\n')
    if (recent) p += `【群聊近期上下文】\n${recent}\n\n`
  }
  if (delivery && delivery.proactive === true) {
    // S3 主动插话轮：无「当前用户消息」，改为按插话指令决定发言（system 已带插话指令段）
    p += `【最近一条群聊消息】${currentUserMsg}\n`
    p += `\n请依据 system 中的「频道主动插话」指令，以你的身份决定是否插话以及插话内容。`
    return p
  }
  p += `【当前用户消息】${currentUserMsg}\n`
  // -6 (S6)：引用行投影（引用唤醒与纯上下文引用都渲染，被引用者用第二人称）
  if (delivery && delivery.quote && String(delivery.quote.body || '').trim()) {
    const qb = String(delivery.quote.body).trim()
    p += `（这条消息引用了${delivery.quoteWake ? '你的' : `「${delivery.quote.who}」的`}发言：「${qb.length > 200 ? qb.slice(0, 200) + '…' : qb}」）\n`
  }
  if (mentioned) {
    p += `\n（这条消息 @ 了你，请重点回应；若与你职责无关可简短回应）`
  } else if (delivery && delivery.quoteWake) {
    // S6 引用唤醒：非 @ 路径的新句式（旧「@ 了你」行契约逐字不动）
    p += `\n（这条消息引用了你的发言，请重点回应被引用的内容；若与你职责无关可简短回应）`
  } else {
    p += `\n请基于你的身份与视角回应这条用户消息；可引用群上下文，但不必重复他人已说的。`
  }
  return p
}
