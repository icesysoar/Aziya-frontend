// @ts-nocheck
// · 编排层（subagent 调度）
// 职责：按各自 agentConfig 决定「谁应答、说什么 prompt」，**生成一律委派给执行引擎的
// LLM调用 节点图**（-10 S10：消灭第二套 LLM 编排硬编码——本层不再持有直连流式通道）。
// 稳定性：单 agent 生成失败（抛错或无输出）不影响其他成员 → 失败方走显式降级提示（quality-03 去假）。
// 依赖：context 层（纯函数 prompt 投影）+ execution-engine（唯一 LLM 通道），不反向依赖。
//
// -20（按参考项目把群聊做成"真运行"）三件新增：
//   ① 发言权交回模型：三个频道工具（channel_reply 才能入群 / channel_pass 弃权 /
//      channel_read_context 补读被窗口截掉的更早消息），此前是"正文自动入群 + 空输出判失败"，
//      成员既不能安静也读不到窗口外的事；
//   ② 跨轮不失忆：phone-sessions 按 `group:<频道>:<成员>` 复用近几轮（参考 30 分钟 phone session 同语义）；
//   ③ 身份护栏与成员表进 prompt（"你只代表你自己" + 全成员名单，不再只给有派单说明书的人）。
// 只打字不调工具的收尾走**一次**补交轮（repair，参考 channel-router.ts:47,578-608 同法），
// 补交后仍不表态 = 判弃权（静默），不再发"生成失败"的假气泡。

import type { ChannelMessage, AgentConfig } from '../../../src/core-context.ts'
import { buildAgentSystemPrompt, buildAgentUserPrompt, resolveWakeSet } from '../../../src/core-context.ts'
import { createChannelTools, buildChannelProtocol } from './bridge-channel-tools.ts'
// 群成员摸不到渲染层，所以 app_* 那一族整族不进她的工具集（名单取那一族自己那份，不抄第二份）
import { APP_TOOL_NAMES } from '../../agent/core/core-app-tools.ts'
import { phoneKey, getPhoneHistory, appendPhoneUser, appendPhoneAssistant, type PhoneTurn } from '../../net/core/net-phone-sessions.ts'
// ：本轮注入登记哨兵（计量样本：命中=gene 桶 / 零命中=基线 / 无装配=不送）
// ：同哨兵扩了胶囊复用登记（routing 计量：命中才送 —— 复用没有对照组）
import { takeGeneUsage, takeCapsuleUsage } from '../../experience/core/experience-gene-usage.ts'
// Batch 3 () M2′：群聊窗口压缩实现已入 agent 包；这里只消费钩子与跨进程互斥锁。
import { compactGroupHistory, GROUP_COMPACT_KEEP_RECENT, GROUP_COMPACT_FALLBACK_WINDOW } from '../../agent/core/core-group-compaction.ts'
import { acquireCompactionLock, releaseCompactionLock } from '../../agent/core/core-compaction-lock.ts'
// 群里「她正在动哪件手」的内存态单点（不落盘；读口在 routes-channels）
import { markMemberWorking, clearMemberWorking, reportMemberTool, appendMemberText } from '../../chat/core/core-member-activity.ts'
import { parseToolsAllow } from '../../tool/core/tool-perms.ts'
// 本轮"真干活"工具名（筛掉频道/任务/信箱板面工具）—— onSuccess 记录的 steps 来源（判据只住 experience-core 一处）
import { workToolsOf } from '../../experience/core/experience-core.ts'
// 「上游答了错」还是「一个字节都没拿到」这两档的尺子（判据在 llm-error-data 那一处，不另立）
import { isRateLimited, statusInText } from '../../llm/core/llm-error-data.ts'
// 负载闸那句拒因的认法（字面量与措辞同处定义，见 load-gate.ts 的 LOAD_GATE_MARK）
import { isLoadGateRefusal } from '../../../src/core-load-gate.ts'
import { nowStamp } from '../../../src/core-time-stamp.ts'
import { isLoopPlaceholder } from '../../../src/core-loop-placeholder.ts'
import type { MemberGenerate, MemberOutcome } from '../../../src/core-ticker.ts'
/** 构造一条 agent 消息（统一结构，避免散落拼接）。toolsUsed = 本轮它真调过的工具，
 *  随消息 origin 入库 → 群气泡上能看见"他查了什么"（看不见过程的群聊会被误判成"没在用工具"） */
function makeAgentMessage(
  memberId: string,
  agentName: string,
  body: string,
  toolsUsed?: Array<{ name: string; ok: boolean }>,
  /** 过程本体：逐轮轨迹 + 思考 + 那批工具卡记录（与单聊同一份形状，界面上同一套渲染） */
  proc?: { calls?: Array<Record<string, unknown>>; trajectory?: Array<Record<string, unknown>>; thinking?: string },
): ChannelMessage {
  const calls = proc?.calls || []
  const trajectory = proc?.trajectory || []
  return {
    sender: memberId,
    timestamp: nowStamp(),
    body,
    origin: {
      kind: 'agent',
      agentId: memberId,
      agentName,
      ...(toolsUsed && toolsUsed.length ? { toolsUsed } : {}),
      // 三格都「没过程就不写」：写空数组会让界面上多一条"她动了手但什么都没做"的行
      ...(calls.length ? { toolCalls: calls } : {}),
      ...(trajectory.length ? { trajectory } : {}),
      ...(proc?.thinking ? { thinking: proc.thinking } : {}),
    },
  }
}

/**
 * 生成失败时的显式降级提示（不发假内容）。
 * -5 (S5)：档案 `customErrorMessage`（AstrBot custom_error_message 报错人设）有值 →
 * 用户可见文案整体替换为人设句（引擎 reason 只进日志不进气泡）；缺省 → 走下面那两条分支。
 *
 * `used` 这一格是 2026-10-24 补的：用户看到满屏「未配置模型服务」就来问「覆写没生效」，
 * 而真相是覆写**生效了**、被打的那一台提供方自己回了 503。措辞必须把「问的是哪颗模型、
 * 它来自频道覆写还是她的档案」写在气泡上，否则这一屏失败读不出方向。
 * 判「上游答了错」用 `statusInText`（分类判据在 lib/llm-error-data.ts 那一处，不另立第二把尺子）。
 */
function degradeMessage(
  agentName: string,
  reason: string,
  customErrorMessage?: string,
  used?: { model?: string; from?: string },
): string {
  const custom = String(customErrorMessage || '').trim()
  if (custom) return `【${agentName}】${custom}`
  const which = used?.model
    ? `这一轮问的是「${used.model}」（${used.from || '她的档案'}）`
    : '这一轮没定到模型'
  // 「一颗模型都没传到引擎」= 档案没选 + 频道没覆写，两处都空。旧文案把这事说成
  // 「核对那一位 provider」——把人支去查一个根本没被问到的提供方（2026-10-24 实测：
  // 名册里新加的两位档案 `chatModel` 是空串，就叫这个名字）。下一步动作完全不同，必须分开说。
  if (!used?.model) {
    return `【${agentName}】这一轮没跑成：她档案里还没选模型，频道也没覆写 —— 两处选一颗就能跑`
      + `（设置 → 她那一页选模型；或频道设置里做模型覆写）。${reason}`
  }
  if (isRateLimited(reason, statusInText(reason))) {
    return `【${agentName}】这一轮没跑成：${which}被限流/没了余量 —— 上游每分钟配额打满，自动退避重试也没排上。` +
      `这不是应用里没配置，也不必改密钥：等一会儿再说话，或在频道设置里换一位此刻没打满的提供方。${reason}`
  }
  if (statusInText(reason) > 0) {
    return `【${agentName}】这一轮没跑成：${which}，那一位提供方答了错 —— 是它自己那侧的问题，不是应用里没配置。${reason}`
  }
  return `【${agentName}】这一轮没跑成：${which}，没拿到可用回复。请在设置→模型服务核对那一位 provider。${reason}`
}

/**
 * 降级气泡 = 「她这一轮没跑成」的**通知**，不是她的发言。打上 `origin.degrade` 让 ticker
 * 分得开这两件事：成员那一格要写「这轮没跑成」（不是「刚回了话」），同一个错在同一频道里
 * 只说一次（2026-10-24 实拍：引擎死了 ⇒ 10 位成员各贴一条一模一样的红字）。
 */
function makeDegradeMessage(memberId: string, agentName: string, body: string): ChannelMessage {
  const msg = makeAgentMessage(memberId, agentName, body)
  ;(msg.origin as Record<string, unknown>).degrade = true
  return msg
}

/**
 * 被窗口截掉的更早消息（channel_read_context 的补读源）。
 * 判据 = 投递窗口首条在整表里的位置往前数 dropped 条；
 * 找不到（消息被删/重排）→ 给空数组，工具会如实回"没有更早的被截消息"。
 */
export function pickEarlier(messages: ChannelMessage[], unread: ChannelMessage[], dropped: number): ChannelMessage[] {
  if (!dropped || dropped < 1 || !unread?.length) return []
  const first = messages.indexOf(unread[0])
  if (first < 1) return []
  return messages.slice(Math.max(0, first - dropped), first)
}

/* ── P1②：主动插话的「专家领域命中」选人（纯函数，宿主注入 ticker 钩子消费） ──
 * 参考 IcesyAgent core/agent.ts:1693 的语义：「其他助手或用户讨论了你专家领域内的话题」
 * 是主动发言的触发条件之一。我们此前的主动轮是均匀随机点醒 —— 群里聊到炒股，被点醒的
 * 可能是小说写手。这里做轻量关键词加权：命中者进专家池优先，池子空才回落全员均匀。
 * 零 LLM 零 IO：词表从成员派单说明书（publicDescription）与身份自述（identity）提取。
 */

/**
 * 从专家领域文本提取有效词：CJK 连续段（≥2 字）切成相邻二字滑窗（「后端工程师」→
 * 后端/端工/工程/程师，语义词「后端」「工程」能命中，「端工」「程师」是无害噪音 ——
 * 消息正文里出现的概率低到可以忽略），拉丁词取整词（≥2 字符）。全部去重保序。
 */
export function extractExpertiseWords(text: string): string[] {
  const out: string[] = []
  const push = (w: string) => { if (w && !out.includes(w)) out.push(w) }
  const t = String(text || '')
  for (const m of t.matchAll(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,}/gu)) {
    const seg = m[0]
    for (let i = 0; i + 2 <= seg.length; i++) push(seg.slice(i, i + 2))
  }
  for (const m of t.matchAll(/[A-Za-z][A-Za-z0-9_-]+/gu)) {
    if (m[0].length >= 2) push(m[0])
  }
  return out
}

/**
 * 专家加权选人：candidates = [{id, expertise}]（expertise 是拼好的领域文本），
 * recentBodies = 最近频道消息正文。命中数 > 0 的成员组成专家池；专家池非空 → 只在
 * 池内随机，空 → 全员均匀（无档案 ≠ 不许说话，旧随机语义兜底）。candidates 为空
 * 返回空串（调用方回落）。rand 注入保持可预演（与 ticker 的 rand 纪律同源）。
 */
export function pickExpertMember(
  candidates: Array<{ id: string; expertise: string }>,
  recentBodies: string[],
  rand: () => number = Math.random,
): string {
  const list = Array.isArray(candidates) ? candidates : []
  if (!list.length) return ''
  const bodies = (Array.isArray(recentBodies) ? recentBodies : []).map((b) => String(b || '')).join('\n')
  const scored = list.map((c) => {
    let hits = 0
    for (const w of extractExpertiseWords(c.expertise)) {
      if (w && bodies.includes(w)) hits++
    }
    return { id: String(c.id || ''), hits }
  })
  const pool = scored.filter((s) => s.hits > 0)
  const chosen = pool.length ? pool : scored
  return chosen[Math.min(chosen.length - 1, Math.floor(rand() * chosen.length))].id
}

/**
 * -1：为 ticker 调度内核构造「成员应答工厂」（MemberGenerate）。
 *
 * -10 (MS-4 S10)：**成员回复 = 节点图的一次执行** —— prompt 规则层
 * （@沉默/主动轮/persona/频道覆写/增量投递）留在本文件（纯投影，不碰 LLM），
 * 生成通道唯一 = execution-engine `LLM调用` 节点（与单聊同源：persona/基因段/
 * 检查点装配、鉴权、超时降级全走引擎既有管道），从而消灭旧版「for 循环直调
 * 流式通道」第二套编排（全量逐成员直调入口已随本卡删除）。
 * @param onGraphLog 图执行日志冒泡口（宿主接 console → 判据「图执行痕迹」）
 * @param onFailure ：成员应答**真失败**（引擎抛错 / 模型不可达降级）冒泡口 ——
 *   宿主据此入经验库（自进化环的群聊入账点）。自己弃权（pass）与未被唤醒（null）
 *   不是失败，不走此口；正常降级提示仍照旧入群（入账不改气泡行为）。
 * @param onSample ：计量样本冒泡口（EMA）—— 有注入基因按基因记、零命中记基线、
 *   一次装配都没有则不送（无观测 ≠ 失败）；pass/null 无应答不送样本。
 * @param onCapsuleRouted ：胶囊复用冒泡口（routing）—— 本轮装配命中过哪几枚胶囊；
 *   零复用不送（复用没有对照组）；pass/null 无应答不送、但登记照样清（防串下一轮）。
 */
/**
 * 「这一轮是不是派活回执」——私聊里对方刚交差（任务板上有一条 **done** 且 assignee = 刚说话的人），
 * 而当前成员不是刚说话的那位 ⇒ 这一轮必须回一句确认，不许弃权（用户 2026-10-25 裁定）。
 *
 * 为什么按「任务板 + 最后说话人」判，而不是在私聊里另存一个"待确认"标记：
 * ① 任务板已经是这条链的真相源（谁派的、谁交的、成没成都在上面），再存一份就是两本账；
 * ② 标记要在"对方交差"那一刻写、在"发起人回话"那一刻清，两个写点都在不同进程路径上，
 *    漏清一次就永远强制回话 —— 而按现状判，发起人一回，最后说话人就变成他，条件自然不再成立。
 * ③ 群聊不适用（只有一对一的派活才有"回执"这回事）。
 */
export function workAckTaskOf(input: {
  isAgentDm: boolean
  memberId: string
  lastSender: string
  tasks: Array<{ id?: string; status?: string; assignee?: string; title?: string }> | null | undefined
}): { id: string; title: string } | null {
  if (!input.isAgentDm) return null
  const me = String(input.memberId || '')
  const last = String(input.lastSender || '')
  if (!last || !me || last === me) return null
  const t = (input.tasks || []).find((x) => String(x?.status || '') === 'done' && String(x?.assignee || '') === last)
  return t ? { id: String(t.id || ''), title: String(t.title || '') } : null
}

export function createTickerGenerate(
  agentConfigs: { [id: string]: AgentConfig },
  agents: { id: string; name: string }[],
  onGraphLog?: (msg: string) => void,
  onFailure?: (info: { memberId: string; channel: string; kind: 'model_error' | 'graph_error'; reason: string }) => void,
  onSample?: (info: { memberId: string; channel: string; geneIds: string[]; tokens?: number; goal: 0 | 1 }) => void,
  onCapsuleRouted?: (info: { memberId: string; channel: string; capsuleIds: string[] }) => void,
  /**
   * 本轮**成功**冒泡口（真交差才触发）：显式 channel_reply 入群 或 task_done 真交差 都算成功。
   * 此前只有失败才落经验（reportSample 0 / onSample 0），成功没落 ⇒ 基因签名空转、自净化无活料。
   * 宿主（server）据此把 steps（workToolsOf 筛过的工具名）与结果写进经验/进化事件。
   */
  onSuccess?: (info: {
    memberId: string
    channel: string
    reply: string
    taskDone: { taskId: string; note: string } | null
    toolsUsed: string[]
    tokensUsed?: number
    unread: Array<{ sender: string; body: string }>
  }) => void,
  /**
   * 蜂群任务板的接入（由 server 实现：scope=频道名、读写 swarmStore、改完广播）。
   * 不给 ⇒ 任务板那三件工具根本不存在（零行为变化）。这一层继续保持**无 I/O**，
   * 而且身份在这里就绑好：成员只能认领自己的活、只能交自己认领的（dsh 的 owner/writeScopes
   * 同一条 spirit —— 让模型自己填 agentId 就是让它能替别人认领）。
   */
  swarmBoardFor?: (channelName: string, members: string[], memberId: string) => ({
    boardName: string
    read: () => { tasks?: Array<{ id: string; title: string; status: string; assignee?: string; deps?: string[]; result?: unknown }> } | null
    claim: (taskId: string) => { ok: boolean; reason?: string }
    complete: (taskId: string, note: string) => { ok: boolean; reason?: string }
  } | undefined),
  /**
   * 群聊记忆写侧冒泡口（P0 复刻参考项目 _memorySummarize）：成员**真的发言了**才调——
   * 显式 channel_reply 与「打字兜底按正文入群」都算发言；pass / null / 降级气泡不算。
   * 宿主（server）据此用一次裸 LLM 调用把对话压缩进该成员长期记忆；fire-and-forget，
   * 返回 void、不许把它 await 进调度链（本地大模型摘要要几十秒，等它 = 卡住下一成员送达）。
   * unread 只递 sender/body 精简形状 —— origin/taskRef 等富字段是气泡渲染的事，不外泄。
   */
  onMemorySummarize?: (info: { memberId: string; channel: string; reply: string; unread: Array<{ sender: string; body: string }> }) => void,
  /**
   * Batch 3 () M2′：群聊窗口压缩的 LLM 调用注入（与单聊 compactWithLlm 同型）。
   * 不给 ⇒ 压缩链路整段跳过（零行为变化）；给了 ⇒ 每轮组上下文前判阈值，达阈值则把
   * 该成员的电话历史折成「三段摘要 + 最近 N 轮」再喂给引擎。阈值复用 compaction-gate
   * 推导式（不造第二套阈值表），互斥用 in-process 布尔（不为不存在的跨进程模型加锁文件）。
   */
  onGroupCompact?: (msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>) => Promise<string>,
): MemberGenerate {
  const nameById = new Map(agents.map((a) => [a.id, a.name]))
  return async (memberId, delivery, channel): Promise<MemberOutcome> => {
    const cfg = agentConfigs[memberId] || ({} as AgentConfig)
    const agentName = nameById.get(memberId) || memberId
    // -3 (S3)：主动轮 = ticker 系统点醒（非用户消息触发），豁免 @沉默规则
    const isProactive = !!(delivery && delivery.proactive)
    // -11 (S11)：任务卡片消息零泄漏进 agent 上下文——唯一过滤点在 generate 入口
    // （runRound 增量投递与 S3 主动轮非增量窗口两路同经此点）；bookmark 是数组下标语义，
    // 卡片照常占位推进，不受本过滤影响。
    const unread = (delivery.unread || []).filter((m) => !m.taskRef)
    // 「当前用户消息」取本轮未读里最后一条 user 消息（无则退回最后一条未读的 body）
    const lastUser = [...unread].reverse().find((m) => m.sender === 'user')
    const currentUserMsg = (lastUser || unread[unread.length - 1])?.body || ''
    // -6 (S6) 唤醒矩阵：唤醒集 = resolveMentions 的 @ 命中 ∪ 当前用户消息
    // quote.sender 命中的成员（引用 = @ 等效）；有唤醒线索而不在集内 → 静默 null。
    const channelMembers = ((channel && channel.members) || []).map((id: string) => ({ id, name: nameById.get(id) }))
    const quote = !isProactive && lastUser ? (lastUser as { quote?: { sender: string; body: string } }).quote : undefined
    // S6 唤醒矩阵口径已抽到 `resolveWakeSet`（接管分流器与这里必须读同一个答案）
    const { mentioned: atIds, hadClue, wakeSet, quoteMemberId } = resolveWakeSet({
      currentMessage: currentUserMsg,
      quotedSender: quote?.sender,
      members: channelMembers,
      proactive: isProactive,
    })
    if (!isProactive && hadClue && !wakeSet.has(memberId)) return null
    const mentioned = atIds.includes(memberId)

    // -7 (S7)：频道级覆写 —— reChars/replyMinChars>0 时把「回答字数约束」段拼进 persona 尾部；
    // modelOverride 优先于成员自身 chatModel（缺省/空串 = 不覆写，零行为变化）。
    const chSettings = (channel && (channel as { settings?: { reChars?: number; replyMinChars?: number; modelOverride?: string; modelOverrideProvider?: string; toolMode?: string; guardLimit?: number; proactive?: { prompt?: string } } }).settings) || {}
    const reChars = Number(chSettings.reChars) || 0
    const minChars = Number(chSettings.replyMinChars) || 0
    const chName = String((channel as { name?: string } | undefined)?.name || 'channel')
    // 成员表（含无派单说明书者 —— 参考是全名单注入，我们此前只给"有说明书的人"，
    // 结果成员之间互相看不见，谈不上"不抢答"）
    const roster = channelMembers.map((m: { id: string; name?: string }) => ({
      name: m.name || nameById.get(m.id) || m.id,
      self: m.id === memberId,
    }))
    const earlier = pickEarlier((channel && (channel as { messages?: ChannelMessage[] }).messages) || [], unread, Number(delivery.droppedUnreadCount) || 0)
    // 工具档位先算（协议段要照着它告诉模型"你手上有什么"）：
    //   auto（缺省）→ 只读类；full → 全量工作工具；noTools → 只留频道三工具（纯说话）
    //   ask → 工具集与 auto 相同，但联网那一维一起挡掉（见下面 perms 那三行）
    // 助手↔助手私聊（两方、无 'user'）= 干活通道，缺省给全量工具：存量频道文档里没有 settings.toolMode
    // 的那些（2026-10-25 之前建的）不能因为缺一格就退化成"只能聊天、交不了任务"。
    const isAgentDm = !!(channel as { isDM?: boolean } | undefined)?.isDM
      && ((channel as { members?: string[] }).members || []).length >= 2
      && !((channel as { members?: string[] }).members || []).includes('user')
    const toolMode = String(chSettings.toolMode || (isAgentDm ? 'full' : 'auto'))
    const groupToolPolicy: 'read' | 'none' | 'full' =
      toolMode === 'full' ? 'full' : toolMode === 'noTools' ? 'none' : 'read'
    /**
     * 任务板三件只在**这一档能干活**时给：`noTools` 是「纯说话」，把认领入口塞给一个
     * 干不了活的成员 = 她认领了却交不了，板上永远挂着一条 doing 的僵尸（比不给她更糟）。
     */
    const swarm = groupToolPolicy === 'none' || !swarmBoardFor
      ? undefined
      : swarmBoardFor(chName, channelMembers.map((m: { id: string }) => m.id), memberId)
    // 派活回执：对方刚交差、而这一轮轮到派活方 ⇒ 必须回一句（用户 2026-10-25 裁定）。
    // 判据读的是任务板（唯一真相源）+ 最后说话人，不另存待确认标记。
    const channelMessages = ((channel as { messages?: ChannelMessage[] }).messages) || []
    const ackTask = workAckTaskOf({
      isAgentDm,
      memberId,
      lastSender: String(channelMessages[channelMessages.length - 1]?.sender || ''),
      tasks: (swarm?.read()?.tasks || []) as Array<{ id?: string; status?: string; assignee?: string; title?: string }>,
    })
    const { tools: channelTools, box } = createChannelTools({
      memberName: agentName,
      memberId,
      roster,
      delivered: unread,
      earlier,
      ...(swarm ? { swarm } : {}),
      ...(ackTask ? { mustReply: true } : {}),
    })

    let persona = buildAgentSystemPrompt(cfg)
    persona += '\n\n' + buildChannelProtocol({
      memberName: agentName,
      roster,
      delivered: unread.length,
      dropped: earlier.length,
      mentioned,
      proactive: isProactive,
      guardLimit: Number(chSettings.guardLimit) || 0,
      toolPolicy: groupToolPolicy,
      announcement: String((channel as { description?: string }).description || ''),
      ...(swarm ? { board: swarm.boardName } : {}),
      ...(channelTools.some((t: { name?: string }) => t.name === 'channel_post') ? { crossChannel: true } : {}),
      ...(ackTask ? { mustAck: { taskTitle: ackTask.title } } : {}),
      ...(isAgentDm ? { direct: true } : {}),
    })
    if (reChars > 0 || minChars > 0) {
      // P2①（复刻 IcesyAgent replyMinChars/replyMaxChars 双向）：下限管"别敷衍"，上限管"别刷屏"
      const bounds = [
        ...(minChars > 0 ? [`不少于 ${minChars} 字`] : []),
        ...(reChars > 0 ? [`不超过 ${reChars} 字`] : []),
      ]
      persona += `\n\n# 频道回答约束\n回答${bounds.join('、')}，先给结论。`
    }
    // S3 主动插话指令注入（真消费点）：频道自定义 prompt 优先，空/缺省走默认插话指令
    if (isProactive) {
      const custom = String((chSettings.proactive && chSettings.proactive.prompt) || '').trim()
      persona +=
        `\n\n# 频道主动插话\n` +
        (custom ||
          '你被系统点醒查看群聊近况。请基于下方近期讨论判断：确有增量价值就用 channel_reply 插一句观点/提醒/提问，否则 channel_pass。')
    }
    const user = buildAgentUserPrompt(channel.messages, currentUserMsg, mentioned, {
      unread,
      droppedUnreadCount: delivery.droppedUnreadCount,
      proactive: isProactive || undefined,
      // S6 引用投影：仅当被引用者可解析为成员时随行（quote.sender='user'/未知 → 零行为变化）
      ...(quoteMemberId && quote && String(quote.body || '').trim()
        ? { quote: { who: nameById.get(quoteMemberId) || quote.sender, body: quote.body }, quoteWake: quoteMemberId === memberId }
        : {}),
    })

    // ── S10：一次最小图执行（单节点 LLM调用；输入=增量 prompt + persona + 基因段） ──
    // -16：**工具环与单聊同源** —— 摘掉旧版硬编码 `enable_tools:false`。
    // -21（用户实测「35B 本地模型显存拉满却不吐字」）：群成员是来**说话**的，
    // 不是来干活的。旧 `auto` 把 22 项工作工具（含 write/edit/bash/装卸节点包）全塞给成员，
    // 本地模型一头扎进工具环，一轮要跑几十秒到几分钟。现按参考的电话档语义收窄：
    //   auto（缺省）→ 只给只读类（read/glob/grep/read_image/web_fetch/web_search/skill/now）
    //   full        → 全量工作工具（旧 auto 行为，想在群里真干活的自己开）
    //   noTools     → 只留频道三工具（纯说话，最快）
    //   ask         → 同 auto，且危险工具本就写类已被排除（群聊无审批宿主，语义保留给单聊一致）
    // 频道三工具恒在 —— 它们是发言/弃权的唯一通道，与工具档位无关。
    const perms = toolMode === 'ask'
      ? { allowTools: false, allowNetwork: false }
      : { allowTools: toolMode === 'full', allowNetwork: toolMode !== 'noTools' }
    // 群里恒挡掉这三件：ask_user_question（无问答卡宿主，调了只会拿到诚实错误）、
    // subagent（会话侧前台件）与 subagent_job（后端 job 化件）—— 子代理再跑一遍全量工具环
    // = 显存与时间的二次黑洞。2026-09-28 委派件拆成两个名字之后**必须两个都剔**：
    // 只按旧名剔一个，群成员照样能从静态表里拿到 `subagent_job`，递归黑洞重新开一条路。
    //
    // 再加 app_* 那一族（用户 2026-10-24 截图那一格）：群成员的这一轮跑在 **Node 宿主进程内**，
    // 而画布状态只注册在渲染层（App.vue 的 AppShellHost）⇒ 这一族在群里**必然**回
    // 「应用壳宿主未注册」。既然结构上不可能成功，就不该把它放进她的工具集里让她去试错 ——
    // 每试一次，她的对话里就多一张红色失败卡（"执行工具 N 次，失败 M 次"那个计数正是这么涨的）。
    // 名单取 app-tools.ts 那份 APP_TOOL_NAMES，不在这里第二次抄名单。
    const groupDeny = Array.from(new Set([
      ...(Array.isArray((cfg as { tools?: { disabled?: string[] } }).tools?.disabled)
        ? (cfg as { tools: { disabled: string[] } }).tools.disabled : []),
      'ask_user_question', 'subagent', 'subagent_job',
      ...APP_TOOL_NAMES,
    ]))
    // S4 派单说明书（与单聊 App.vue dispatchPeers 同装配口，引擎内渲染）：同频道其余成员档案
    const dispatchPeers = channelMembers
      .filter((m: { id: string }) => m.id && m.id !== memberId)
      .map((m: { id: string; name?: string }) => ({
        name: m.name || nameById.get(m.id) || m.id,
        publicDescription: String((agentConfigs[m.id] || {}).publicDescription || '').trim(),
      }))
      .filter((p: { publicDescription: string }) => p.publicDescription)
    const { executeGraph } = await import('../../../src/core-execution-engine.ts')
    const chOverride = String(chSettings.modelOverride || '').trim()
    const model = chOverride || (cfg?.agent?.chatModel ? String(cfg.agent.chatModel) : undefined)
    // 这一颗是谁定的，要说得出（失败气泡靠它，见 degradeMessage）
    const modelFrom = chOverride ? '频道覆写' : '她的档案'
    // 覆写那一格是**成对**的：只有频道真的覆写了模型时才带供应商。回落成员自己的 chatModel 时
    // 不带（由后端按名字反推，与单聊 `llmIdentityOf` 同一形状）—— 判据只此一份，不在这里抄第二份。
    const modelProvider = chOverride
      ? (String(chSettings.modelOverrideProvider || '').trim() || undefined)
      : undefined
    const graphNodes = [
      {
        id: `llm-${memberId}`,
        type: 'LLM调用',
        // 工具环恒开：频道三工具（发言/弃权/补读）就挂在环上，关掉等于剥夺发言权；
        // "少给工作工具"由 agentToolsDisabled 按档位排除，不是整个环关掉。
        // 轮数预算跟着档位走（2026-10-23 接管实测：旧写法把**所有**档位都硬写成 6 轮，
        // 于是 `full` 档下一个四步任务跑到 turns=6 就 `stopped=max_turns` —— 八件工具全绿
        // 却交不了活。那颗开关的文案是「想在群里真干活的自己开」，只放开工具面不放开轮数
        // = 半个开关。现在：noTools 2 轮（纯说话）、auto/ask 6 轮（群成员主要是说话，
        // 别在群里空转烧 token）、**full 不传这一格**，让节点吃它自己的缺省 25 ——
        // 缺省的唯一真相源是 `llm-call/node.json`，这里不抄第二份数字。
        data: {
          nodeType: 'LLM调用',
          widgetValues: {
            enable_tools: true,
            ...(toolMode === 'full' ? {} : { max_turns: toolMode === 'noTools' ? 2 : 6 }),
            system_prompt: '',
          },
        },
      },
    ]
    const pKey = phoneKey(chName, memberId)
    // 跨轮复用：本轮之前的近几轮（不含本轮消息 —— 本轮正文恒为最后一条 user）
    let history = getPhoneHistory(pKey)
    // ── Batch 3 () M2′：群聊窗口压缩 ──
    // 组上下文前判阈值：达阈值则把该成员电话历史折成「三段摘要 + 最近 N 轮」再喂引擎。
    // 压缩产物**不写回 phone store**（store 自己有 PHONE_MAX_TURNS 上界，写回会丢原文）；
    // 这里只替换本轮的 chatHistory 入参，下一轮仍从 store 读全量再判一次。
    // onGroupCompact 未注入 ⇒ 整段跳过（零行为变化，与现状兼容）。
    if (onGroupCompact && history.length > GROUP_COMPACT_KEEP_RECENT) {
      // 跨进程互斥（M2②）：同一成员电话历史同一时刻只允许一次压缩在途；
      // 拿不到锁 = 另实例（或多开窗口）正压同会话 ⇒ 跳过本轮，绝不阻塞本轮对话
      // （压缩是优化不是必需，失败不改变发送语义）。
      const lease = acquireCompactionLock(pKey)
      if (lease.ok) {
        try {
          const compactRes = await compactGroupHistory(history, {
            callLlm: onGroupCompact,
            contextWindow: GROUP_COMPACT_FALLBACK_WINDOW,
            now: Date.now(),
          })
          if (compactRes.mode === 'llm') {
            onGraphLog?.(`[compact] ${memberId}@${chName}: 折叠 ${compactRes.folded} 轮 → 摘要+最近 ${compactRes.turns.length - 1} 轮 (firstKept=${compactRes.firstKeptEntryId})`)
            history = compactRes.turns as PhoneTurn[]
          }
        } finally {
          releaseCompactionLock(pKey)
        }
      } else {
        const holder = lease.holder
        onGraphLog?.(`[compact] ${memberId}@${chName}: 该成员已有压缩在途（pid=${holder?.pid ?? '?'}, since=${holder?.at || '未知'}），跳过本轮`)
      }
    }

    /** ：把本轮计量样本交给宿主（有注入基因 → 按基因逐个；装配过零命中 → 基线；没装配 → 不送） */
    const reportSample = (goal: 0 | 1, tokens?: number) => {
      const u = takeGeneUsage(pKey)
      if (u && u.touched) onSample?.({ memberId, channel: chName, geneIds: u.geneIds, ...(typeof tokens === 'number' ? { tokens } : {}), goal })
      // ：同拍带走本轮胶囊复用（有复用才送；与基因样本互不依赖 —— 两条计量各有各的门）
      const capIds = takeCapsuleUsage(pKey)
      if (capIds && capIds.length) onCapsuleRouted?.({ memberId, channel: chName, capsuleIds: capIds })
    }

    /** 一次图执行；返回模型自述文本（可能为空）、引擎错误、工具痕迹与真实用量（__USAGE 冒泡） */
    async function runOnce(input: string, extraHistory: Array<{ role: string; content: string }>): Promise<{ text: string; error: string; tools: Array<{ name: string; ok: boolean }>; usage?: number }> {
      // 群里那 90s+ 不能只剩三个点：这一轮的开始/进度/收口写进内存态单点（不落盘），
      // 界面按频道轮询读它 —— 见 runtime/multi-agent/member-activity.ts 的口径五条。
      markMemberWorking(chName, memberId)
      let out: any
      try {
        out = await runGraphOnce(input, extraHistory)
      } finally {
        clearMemberWorking(chName, memberId)
      }
      return out
    }

    async function runGraphOnce(input: string, extraHistory: Array<{ role: string; content: string }>): Promise<{ text: string; error: string; tools: Array<{ name: string; ok: boolean }>; usage?: number }> {
      const { results, logs, errors } = await executeGraph(graphNodes, [], {
        userMessage: input,
        // 本轮的可掐信号（ticker 随 delivery 带进来）：新消息到达时它被 abort，
        // 引擎 opts.signal → ctx.signal → fetch 一路吃到底 —— 缺这一格，"掐断"就只是界面上的说法
        ...(delivery.signal ? { signal: delivery.signal } : {}),
        // persona 经引擎替换默认「编码助手」身份段（与单聊 nodes-50 同一装配口）
        agentPrompt: persona,
        // 档案 style.temperature → 引擎 ctx（与单聊 V2 同口径）
        agentTemperature: cfg?.agent?.style?.temperature,
        // B1 基因段：近期未读作检索 signals（S10×B4 汇合判据的注入点）
        geneSignals: unread.slice(-6).map((m) => String(m.body || '').slice(0, 400)).filter(Boolean),
        // B3 记忆段：成员档案 memory.enabled 显式 true 才开；引擎装配口按 agentId（下方同传）
        // 拉该成员长期记忆 Top5 进 system prompt（与单聊同一消费链，杜绝第二套装配）
        agentId: memberId,
        agentMemoryEnabled: (cfg as { memory?: { enabled?: boolean } }).memory?.enabled === true,
        // -16: 单聊 ctx 已传而群聊漏传的三件 —— 权限档 / 会话作用域 / 工具黑名单
        perms,
        sessionId: pKey,
        // 工作目录必须显式给：不给则工具落到 process.cwd() 兜底、而**模型不知道自己在哪**，
        // 于是它把绝对路径塞进 pattern → 匹配不上 → "我看不了目录"（2026-09-25 群聊实测）。
        // 引擎的 system prompt 装配口会把 cwd 写进「工作目录」段，模型据此用相对路径。
        cwd: typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : undefined,
        agentToolsDisabled: groupDeny,
        // b: 群成员同样吃档案级可批准白名单（前端单聊那条路在 agent-persona.ts 里同源读取）
        agentToolsAllow: parseToolsAllow((cfg as { tools?: { allow?: unknown } }).tools?.allow).allow,
        // 群成员的工具档位（read/none/full）—— 由引擎侧按名单过滤，见 call-llm
        groupToolPolicy,
        ...(dispatchPeers.length ? { dispatchPeers } : {}),
        ...(model ? { llmModel: model, ...(modelProvider ? { llmProvider: modelProvider } : {}) } : {}),
        // -20: 三个频道工具（进程内 handler）+ 该成员在本频道的近几轮历史
        extraTools: channelTools,
        chatHistory: [...history, ...extraHistory],
        log: () => {},
        // 引擎把内核每一次工具状态变化冒泡到这里（同一份 onToolProgress 单聊喂的是气泡，
        // 群聊喂的是这一格内存态）—— 没有这一行，群成员的一轮就只剩三个点在转。
        onToolProgress: (rec: any) => { reportMemberTool(chName, memberId, rec) },
        // 模型正在吐的正文也进这一格：群里这一轮要到 channel_reply 才落成消息，
        // 不接这一条，用户在她说出口之前看到的仍然只有三个点（单聊早就逐字上了）。
        // 增量按到达顺序接在现况的时序尾巴上，工具一来就封段 —— 界面于是能画成
        // 「说一句 → 动两下手 → 再说一句」，而不是把话攒成一段、工具全堆在下面。
        onDelta: (delta: string) => { appendMemberText(chName, memberId, delta) },
      })
      for (const l of logs || []) onGraphLog?.(l)
      const err = errors && errors[0]
      // executeGraph results = Map<nodeId, { portName: value }>（引擎 L1107）
      const nodeOut = results instanceof Map ? results.get(`llm-${memberId}`) : results?.[`llm-${memberId}`]
      // 工具痕迹（引擎 TOOL_CALLS = {name,status,...}）→ 挂到消息 origin，群里才看得见"他查了什么"
      const rawCalls = Array.isArray((nodeOut as { TOOL_CALLS?: unknown[] })?.TOOL_CALLS) ? (nodeOut as { TOOL_CALLS: unknown[] }).TOOL_CALLS : []
      // ：真实用量（引擎 __USAGE 冒泡；与单聊 Usage 胶囊同源）→ 计量样本的成本字段
      const rawUsage = (nodeOut as { __USAGE?: { prompt_tokens?: number; completion_tokens?: number } })?.__USAGE
      const usage = rawUsage ? (Number(rawUsage.prompt_tokens) || 0) + (Number(rawUsage.completion_tokens) || 0) : 0
      // 逐轮轨迹与思考（引擎 TRAJECTORY / THINKING，与单聊那两面同源）——
      // 群里此前只留一句展平的 toolsUsed，于是「她想了什么、按什么顺序动的」在这一页根本看不见，
      // 而单聊那条 ruling（2026-10-01：气泡按实际操作顺序交错）本来就是**两种视图同一份数据**的事。
      const rawTraj = Array.isArray((nodeOut as { TRAJECTORY?: unknown[] })?.TRAJECTORY) ? (nodeOut as { TRAJECTORY: unknown[] }).TRAJECTORY : []
      const rawThinking = String((nodeOut as { THINKING?: unknown })?.THINKING || '')
      return {
        text: String((nodeOut as { RESPONSE?: string })?.RESPONSE || '').trim(),
        error: err ? String((err as { error?: string }).error || err) : '',
        tools: rawCalls.map((c) => {
          const r = (c || {}) as { name?: string; status?: string }
          return { name: String(r.name || '?'), ok: r.status !== 'failed' && r.status !== 'error' }
        }),
        ...(usage > 0 ? { usage } : {}),
        // 展示用的那份原样带上（引擎给的就是 ToolCallRecord / TrajectoryTurn 的形状，
        // 单聊那张卡与轨迹视图吃的也是同一份）—— 不在这里重新展平一遍，展平就是第二次定义
        calls: rawCalls as Array<Record<string, unknown>>,
        trajectory: rawTraj as Array<Record<string, unknown>>,
        thinking: rawThinking,
      }
    }

    let text = ''
    let lastError = ''
    let tokensUsed: number | undefined
    const toolsUsed: Array<{ name: string; ok: boolean }> = []
    // 过程本体（补交轮也算进去：那一轮同样是她在干活，不是"没发生"）
    const proc: { calls: Array<Record<string, unknown>>; trajectory: Array<Record<string, unknown>>; thinking: string } =
      { calls: [], trajectory: [], thinking: '' }
    try {
      const r = await runOnce(user, [])
      text = r.text
      lastError = r.error
      toolsUsed.push(...r.tools)
      proc.calls = r.calls || []
      proc.trajectory = r.trajectory || []
      proc.thinking = r.thinking || ''
      if (typeof r.usage === 'number') tokensUsed = (tokensUsed || 0) + r.usage
      if (box.reply || box.passed) { /* 模型已表态，正常路径 */ }
      else if (text && !isLoopPlaceholder(text)) {
        // 只打字没表态 → 一次补交轮（参考 channel-router.ts:578-608 repair 同法）
        onGraphLog?.(`[repair] ${memberId} 未调用频道工具，补交一轮${ackTask ? '（派活回执：只能 reply）' : ''}`)
        const r2 = await runOnce(
          ackTask
            ? '这一轮是派活回执：对方已交差，你必须调用 channel_reply 回一句确认或下一步；channel_pass 会被拒。不要再打字。'
            : '你上一条输出没有通过 channel_reply 发送，群里没人看到。请二选一：调用 channel_reply 把要说的话发出，或调用 channel_pass 弃权本轮。不要再打字。',
          [{ role: 'assistant', content: text }],
        )
        text = r2.text || text
        lastError = r2.error || lastError
        toolsUsed.push(...r2.tools)
        proc.calls = proc.calls.concat(r2.calls || [])
        proc.trajectory = proc.trajectory.concat(r2.trajectory || [])
        proc.thinking = [proc.thinking, r2.thinking].filter(Boolean).join('\n\n')
        if (typeof r2.usage === 'number') tokensUsed = (tokensUsed || 0) + r2.usage
      }
    } catch (e) {
      const reason = String((e && e.message) || e)
      // 负载闸拦下的一轮**不是她坏了**：不贴气泡、不入经验库、不推进书签 ——
      // 抛回 ticker 的「抛错 = 这一轮没跑成，下一轮重投」语义（与 automation-scheduler
      // 记 skipped 不进连续失败计数那条同一口径）。2026-10-24 实拍：机器压满时
      // WQ 群里那句说的是「请在设置→模型服务核对 provider」，把人支去查一个没坏的东西。
      if (isLoadGateRefusal(reason)) throw e
      if (String(cfg?.customErrorMessage || '').trim()) onGraphLog?.(`[degrade] ${memberId}: ${reason}`)
      // ：图执行抛错 = 真失败（入经验库）；降级气泡照旧入群，行为不变
      onFailure?.({ memberId, channel: chName, kind: 'graph_error', reason })
      // ：失败也是计量观测（goal=0；有注入基因则记在它们头上）
      reportSample(0, tokensUsed)
      return makeDegradeMessage(memberId, agentName, degradeMessage(agentName, reason, cfg?.customErrorMessage, { model, from: modelFrom }))
    }

    // ── 三态裁决：显式 reply > 显式 pass > 真异常降级 > **打字兜底** > 静默 ──
    const rememberRead = () => appendPhoneUser(pKey, unread.map((m) => `${m.sender}: ${m.body}`).join('\n'))
    if (box.reply) {
      rememberRead()
      appendPhoneAssistant(pKey, box.reply)
      reportSample(1, tokensUsed)
      // 本轮真交差（显式 reply 入群 或 task_done）才触发 —— 此前只有失败才落经验，成功没落
      onSuccess?.({
        memberId,
        channel: chName,
        reply: box.reply,
        taskDone: box.taskDone ?? null,
        toolsUsed: workToolsOf(toolsUsed.map((t) => t && t.name)),
        tokensUsed: tokensUsed || undefined,
        unread: unread.map((m) => ({ sender: m.sender, body: m.body })),
      })
      // 群聊记忆写侧：真的发了言才产记忆（fire-and-forget，宿主侧自担失败）
      onMemorySummarize?.({ memberId, channel: chName, reply: box.reply, unread: unread.map((m) => ({ sender: m.sender, body: m.body })) })
      return makeAgentMessage(memberId, agentName, box.reply, toolsUsed, proc)
    }
    if (box.passed) {
      rememberRead()
      onGraphLog?.(`[pass] ${memberId}${box.passReason ? `: ${box.passReason}` : ''}`)
      // 弃权 = 无应答观测，不送计量样本（但已经登记的注入记录要清掉，避免串到下一轮）
      takeGeneUsage(pKey)
      takeCapsuleUsage(pKey)
      return 'pass'
    }
    // 真异常（模型不可达/超时）→ 如实降级，不静默吞掉
    if (lastError) {
      // 同上：负载闸的拒绝走抛错那条（不贴气泡、不推进书签、下一轮重投）
      if (isLoadGateRefusal(lastError)) throw new Error(lastError)
      if (String(cfg?.customErrorMessage || '').trim()) onGraphLog?.(`[degrade] ${memberId}: ${lastError}`)
      // ：模型级失败（不可达/超时/鉴权）入经验库 —— 与图抛错分开记，提炼时各成一类
      onFailure?.({ memberId, channel: chName, kind: 'model_error', reason: lastError })
      reportSample(0, tokensUsed)
      return makeDegradeMessage(memberId, agentName, degradeMessage(agentName, lastError, cfg?.customErrorMessage, { model, from: modelFrom }))
    }
    // 兜底：模型答了话但没走 channel_reply（本地中小模型常见，补交一轮后仍不调工具）。
    // 此时**把正文当作它的发言**——协议是给会用工具的模型上纪律，不是让不会用的模型永远闭嘴，
    // 否则用户看到的就是"显存拉满、一个字都不出"（2026-09-25 实测 35B 模型即此症状）。
    const usable = String(text || '').trim()
    if (usable && !isLoopPlaceholder(usable)) {
      onGraphLog?.(`[fallback] ${memberId} 未调用 channel_reply，按正文入群`)
      rememberRead()
      appendPhoneAssistant(pKey, usable)
      reportSample(1, tokensUsed)
      onSuccess?.({
        memberId,
        channel: chName,
        reply: usable,
        taskDone: box.taskDone ?? null,
        toolsUsed: workToolsOf(toolsUsed.map((t) => t && t.name)),
        tokensUsed: tokensUsed || undefined,
        unread: unread.map((m) => ({ sender: m.sender, body: m.body })),
      })
      // 打字兜底入群同样是「它在群里说了话」——记忆冒泡与显式 reply 同一口径
      onMemorySummarize?.({ memberId, channel: chName, reply: usable, unread: unread.map((m) => ({ sender: m.sender, body: m.body })) })
      return makeAgentMessage(memberId, agentName, usable, toolsUsed, proc)
    }
    onGraphLog?.(`[silent] ${memberId} 未表态且无可用正文，本轮不发言`)
    takeGeneUsage(pKey) // 无应答观测：清登记（不送样本，也不留给下一轮）
    takeCapsuleUsage(pKey) // ：胶囊登记同一条纪律
    return 'pass'
  }
}
