/**
 * use-orchestration.ts — Super Agent 编排的宿主接线（方案第 ③④⑤ 步的胶水层）。
 * ============================================================================
 * 这一层只做「把状态机接到会话与投递上」，判据一律回状态机，不在这里另写一套：
 *  · 拆活确认 → `createTicket` 落一张票（票与指派挂编排会话文档，`Session.orchestration`）；
 *  · 派单 → `deliverToSessionCard(queue)`：**不 switchSession**，用户正看的会话不被抢走；
 *    显式 `sessionId` 由 session-card 的 startRound 带进 `runNodeSubgraph`；
 *  · 轮次开始 → `beginAssignment`（pending→running，**一轮只认一张**，排队的那张等下一轮再开跑）；
 *  · 轮末回传 → `reportAssignment`，往编排会话落一条带 `orchestration` 痕的消息；
 *  · 全部交回（`reviewReady`）→ 对编排会话再投一次 queue，起一轮对账。
 *
 * 模型口径：对账轮就是编排会话的一次**普通轮次**（走 runNodeSubgraph），所以 `meta.model` 点名照样生效，
 * 不经过接待员那档 intake 小模型。
 */

import { useSessionStore, createSessionForAgent } from '../../session/core/session-store.ts'
import { deliverToSessionCard, noteRoundEnded } from '../../session/core/session-card.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import { agentsList } from './agent-agents.ts'
import { checkChatModelAvailable } from '../../llm/core/llm-providers.ts'
import { resolveChatModel } from '../../llm/core/llm-provider-models.ts'
import { RECONCILE_MARKER, parseReconcileConclusion, type ReconcileItem } from '../../agent/core/core-reconcile.ts'
// 派单携带的技能：裁剪/格式化的唯一实现（本条链路只消费，不另写第二把尺）
import {
  dispatchSkillLabels,
  formatDispatchSkillPrompt,
  normalizeDispatchSkills,
  skillsMissingBody,
} from '../../skill/core/skill-dispatch.ts'
import {
  createTicket,
  beginAssignment,
  reportAssignment,
  reviewReady,
  endTicket,
  markAttention,
  reclaimStale,
  staleAssignments,
  STALE_ASSIGNMENT_MS,
  type OrchestrationState,
  type ReportState,
  type Ticket,
  type Assignment,
} from '../../agent/core/core-orchestration.ts'
/** 临时会话的编排者标识：它不是名册里的助手，只是一条接待会话 */
const TEMP_ORCHESTRATOR_AGENT = 'temp-intake'

export interface PlanTask {
  agentId: string
  task: string
  /** 这一条任务随身带的技能（`{name, body}`，来源任意；落票前统一归一，见 createTicketForPlan） */
  skills?: unknown
}

export interface CreateTicketOutcome {
  ok: boolean
  ticketId?: string
  assignmentIds?: string[]
  reason?: string
}

export interface DispatchOutcome {
  ok: boolean
  reason?: string
  /** 被预检拦下时：本该跑的那颗模型（回执里要说清「哪颗不可用」） */
  model?: string
}

/** 派单起轮前的模型预检结果（P0-2）：ok:false ⇒ 不投递，直接按 failed 回执 */
export interface DispatchModelCheck {
  ok: boolean
  reason?: string
  model?: string
  /** roster / session-user / session-legacy / none */
  source?: string
}

export interface OrchestrationOptions {
  /**
   * 派单起轮前的模型可用性预检。缺省走真实名册 + 提供方清单；
   * 单测注入一个假实现即可，不必起后端。
   */
  checkDispatchModel?: (input: { agentId: string; sessionId: string }) => Promise<DispatchModelCheck> | DispatchModelCheck
  /**
   * P6：派单起的助手会话要绑到哪个工作根。缺省问后端 `/api/env` 的 projectRoot；
   * 单测注入一个固定根，不必起后端。
   */
  resolveWorkspaceRoot?: () => Promise<string>
  /**
   * P3（2026-11-08）：派单要投给哪颗起点节点（目标会话那张聊天输入板）。
   * 此前载荷只有 `{ sessionId }`，起点全靠 `App.vue` 自己从画布兜底解析 —— 契约里没写、
   * 下游各自猜。宿主注入这个解析器，把起点**显式放进载荷**；解析不到就留空（下游仍可兜底）。
   */
  resolveStartNodeId?: (sessionId: string) => string
}

/** P6：项目根的唯一取处 —— 问后端 `/api/env` 的 projectRoot（不猜路径、不硬写仓库名） */
async function defaultResolveWorkspaceRoot(): Promise<string> {
  const r = (await restFetch(buildConnectionConfig(), '/api/env', { timeout: 4000 })) as { projectRoot?: unknown } | null
  return String(r?.projectRoot || '').trim()
}

export interface RoundEndInput {
  kind: 'completed' | 'failed' | 'aborted'
  error?: string
}

/** 对账轮收口的结果：`settled=false` 一律带一句缘由；票**没**被改写成别的结局 */
export interface SettleOutcome {
  settled: boolean
  reason: string
  /** 判出缺项时，缺哪几条（同时写进票的 `attention`） */
  missing?: string[]
}

interface TicketLocation {
  sessionId: string
  state: OrchestrationState
  ticket: Ticket
}

interface RunningLocation extends TicketLocation {
  assignment: Assignment
}

/**
 * 本轮基线：每轮起跑那一刻会话的最后一条消息。回传摘要与对账结论都只认它**之后**的消息，
 * 这就是「10 月的旧话不许当本轮产出」的机器判据 —— 没有基线就当本轮零产出，绝不回扫历史。
 */
interface RoundBaseline {
  at: number
  lastId: string
}

/** 本轮观测（只统计基线之后、role=assistant 的消息） */
interface RoundOutput {
  assistantMessages: number
  toolCalls: number
  /** 本轮最后一条非空助手正文（原文，最多 8000 字） */
  text: string
}

function trim(text: unknown, max: number): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

/**
 * 编排者标识：会话点名过 agent（`meta.launchAgentId`）就用它；临时会话没有绑定助手 ⇒ 用固定哨兵。
 * 收口/重试的权限判据（人 / 本票编排者）读的就是这一格。
 */
function orchestratorAgentOf(meta: Record<string, unknown> | undefined): string {
  return String(meta?.launchAgentId || '').trim() || TEMP_ORCHESTRATOR_AGENT
}

export function useOrchestration(opts: OrchestrationOptions = {}) {
  const session = useSessionStore()

  /**
   * 缺省预检（P0-2）：名册 chatModel 第一真相源 → 会话旧值只在名册为空时兜底 → 拿真清单判可用。
   * 读名册/清单失败一律返回 ok:false（拿「读失败」冒充「可用」就是这次事故的同类变种）。
   */
  async function defaultCheckDispatchModel(input: { agentId: string; sessionId: string }): Promise<DispatchModelCheck> {
    const cfg = buildConnectionConfig()
    const s = session.findSession(input.sessionId)
    const meta = (s?.meta || {}) as Record<string, unknown>
    let rosterModel = ''
    try {
      const roster = await agentsList(cfg)
      rosterModel = String(roster.find((a) => a?.id === input.agentId)?.chatModel || '')
    } catch (e) {
      return { ok: false, reason: `读不到助手名册，无法确认 ${input.agentId} 该跑哪颗模型：${e instanceof Error ? e.message : String(e)}` }
    }
    const picked = resolveChatModel({ rosterModel, sessionMeta: meta })
    if (!picked.model) {
      return { ok: false, source: picked.source, reason: `助手 ${input.agentId} 没有可用模型：名册 chatModel 为空，会话也没有选中的模型` }
    }
    // 名册模型的供方由清单反查；只有用户显式手选 / 旧会话兜底时才沿用会话钉的那位
    const pinned = picked.source === 'roster' ? '' : String(meta.provider || '')
    const av = await checkChatModelAvailable(cfg, { model: picked.model, provider: pinned })
    return { ok: av.ok, reason: av.reason, model: picked.model, source: picked.source }
  }

  /**
   * P6（2026-11-08）：把派单目标的会话绑到项目根。
   * 实测事故：派单起的助手会话 `cwd` 为空，工具落 `C:\Users\<user>\.aziya`，读仓库文件全被沙箱拒
   *（「不在本会话的任何一个工作目录内」）。这条兜底对派单会话必须不成立。
   * 只补**没有 cwd** 的会话（已有 cwd = 用户/别处绑过，不覆盖）；别的会话一律不碰。
   * 拿不到项目根 ⇒ 不派（宁可明确失败，也不让助手退到私有根假装能干活）。
   */
  async function bindWorkspaceForAssignment(sessionId: string): Promise<{ ok: boolean; reason?: string }> {
    const s = session.findSession(sessionId)
    if (!s) return { ok: false, reason: `目标会话不存在：${sessionId}` }
    if (String(s.cwd || '').trim()) return { ok: true }
    let root = ''
    try {
      root = String((await (opts.resolveWorkspaceRoot || defaultResolveWorkspaceRoot)()) || '').trim()
    } catch { root = '' }
    if (!root) {
      return { ok: false, reason: '读不到项目根（/api/env 的 projectRoot）：派单起的助手会话不能退到会话私有根 ~/.aziya，这次先不派' }
    }
    session.setCwd(sessionId, root)
    return { ok: true }
  }

  /** 每个会话只有一轮在跑 ⇒ 基线按会话存一份，下一轮起跑即覆盖（不回读、也不清理历史） */
  const roundBaselines = new Map<string, RoundBaseline>()

  /** 在全部编排会话里找票（票 id 全局唯一；一次扫描量级 = 打开的会话数） */
  function locateTicket(ticketId: string): TicketLocation | null {
    for (const s of session.sessions.value) {
      const state = s.orchestration
      const ticket = state?.tickets.find((t) => t.id === ticketId)
      if (state && ticket) return { sessionId: s.id, state, ticket }
    }
    return null
  }

  /** 同一张票换掉其中一条指派后的新账（不可变写法：不就地改存的数组） */
  function stateWith(loc: TicketLocation, next: Ticket): OrchestrationState {
    return { ...loc.state, tickets: loc.state.tickets.map((t) => (t.id === next.id ? next : t)) }
  }

  /** 拆活确认后落票：每任务一条指派，目标会话按助手复用（没有才新建） */
  function createTicketForPlan(
    orchestratorSessionId: string,
    plan: { title: string; mandate?: string; tasks: PlanTask[] },
  ): CreateTicketOutcome {
    const s = session.findSession(orchestratorSessionId)
    if (!s) return { ok: false, reason: `编排会话不存在：${orchestratorSessionId}` }
    if (!plan.tasks.length) return { ok: false, reason: '没有可派的活' }

    // 技能跟任务走：每条任务各自归一（同一张票的其它指派各拿各的，不共享一份）。
    // 条目连名字都没有 = 没法随派单带过去 ⇒ 落票前就拒，不静默丢掉让人以为「这次没带技能」。
    const skillsByTask = plan.tasks.map((t) => (
      Array.isArray(t.skills) && t.skills.length ? normalizeDispatchSkills(t.skills) : undefined
    ))
    const unnamed = plan.tasks.findIndex((t, i) => Array.isArray(t.skills) && t.skills.length && !skillsByTask[i]?.length)
    if (unnamed >= 0) {
      return { ok: false, reason: `第 ${unnamed + 1} 条任务的技能条目没有名字（name 必填），没法随派单带过去` }
    }

    const seeds = plan.tasks.map((t, i) => ({
      id: session.genMsgId('asg'),
      agentId: t.agentId,
      sessionId: createSessionForAgent(t.agentId),
      brief: t.task,
      ...(skillsByTask[i]?.length ? { skills: skillsByTask[i]!.map((s) => ({ ...s })) } : {}),
    }))
    const now = Date.now()
    const r = createTicket({
      id: session.genMsgId('tkt'),
      title: plan.title,
      mandate: plan.mandate || '',
      orchestratorSessionId,
      orchestratorAgentId: orchestratorAgentOf(s.meta as Record<string, unknown> | undefined),
      assignments: seeds,
    }, now)
    if (!r.ok) return { ok: false, reason: r.reason }

    const state = session.orchestrationOf(orchestratorSessionId) ?? { version: 1 as const, tickets: [] }
    session.setOrchestration(orchestratorSessionId, { ...state, tickets: [...state.tickets, r.ticket] })
    return {
      ok: true,
      ticketId: r.ticket.id,
      assignmentIds: r.ticket.assignments.map((a) => a.id),
    }
  }

  /**
   * 派单：先确认这张指派还是 pending，再走 session-card 的 queue。
   * 这里**不 beginAssignment** —— 开跑要等那一轮真的起来（`markRoundStarted`），
   * 否则同一会话排着的第二张会在第一轮还没跑完时就标成 running，轮末回传会认错人。
   */
  async function dispatchAssignment(ticketId: string, assignmentId: string): Promise<DispatchOutcome> {
    const loc = locateTicket(ticketId)
    if (!loc) return { ok: false, reason: `没有这张票：${ticketId}` }
    const a = loc.ticket.assignments.find((x) => x.id === assignmentId)
    if (!a) return { ok: false, reason: `票 ${ticketId} 上没有这张指派：${assignmentId}` }
    if (a.state !== 'pending') return { ok: false, reason: `指派 ${assignmentId} 当前是 ${a.state}，不能重复派单` }
    if (loc.ticket.ended) return { ok: false, reason: `票据已收口（${loc.ticket.ended.outcome}）` }
    if (!session.findSession(a.sessionId)) return { ok: false, reason: `目标会话不存在：${a.sessionId}` }

    /**
     * 技能随派单（2026-11-08）：正文进载荷的 `skillPrompt` —— 这是 `runNodeSubgraph → executeGraph
     * → llm-call` 唯一认的正文通路；名字同时进 `skillNames`（助手会话里上屏为气泡标签）。
     * 「只有技能名、没有正文」必须在这里显式拒：这一层**没有**「按名取正文」那一步，
     * 静默投出去就是「看着通了、其实助理一个字都没看到技能」——宁可不投，也不许假通。
     */
    const skills = a.skills ?? []
    const missingBody = skillsMissingBody(skills)
    const skillPrompt = formatDispatchSkillPrompt(skills)
    if (skills.length && (missingBody.length || !skillPrompt)) {
      const names = (missingBody.length ? missingBody : skills.map((x) => x.name)).join('、') || '(未命名)'
      return {
        ok: false,
        reason: `派单带了技能名但没有正文：${names}。投递层没有「按名取正文」，这条指派保持 pending，不静默当通用技能投出去`,
      }
    }

    // P6（2026-11-08）：投递前把这条会话绑到项目根 —— 不绑就会退到私有根 ~/.aziya，助手连仓库都读不到。
    const ws = await bindWorkspaceForAssignment(a.sessionId)
    if (!ws.ok) return { ok: false, reason: ws.reason }

    // P0-2（2026-11-08）：**起轮前**预检模型可用性（名册优先）。不可用 ⇒ 直接把这张指派按 failed
    // 收掉并返回，不投递：助手会话里不留半截用户消息（用户拍板③），也绝不静默换一颗模型去跑。
    const check = await (opts.checkDispatchModel || defaultCheckDispatchModel)({ agentId: a.agentId, sessionId: a.sessionId })
    if (!check.ok) {
      const why = `派单未起轮：${check.model ? `模型 ${check.model} 不可用 —— ` : ''}${String(check.reason || '模型不可用').trim()}`
      const now = Date.now()
      const begun = beginAssignment(loc.ticket, a.id, now)
      if (begun.ok) {
        const reported = reportAssignment(
          begun.ticket, a.id, { kind: 'worker', agentId: a.agentId },
          { state: 'failed', summary: why }, now,
        )
        if (reported.ok) {
          session.setOrchestration(loc.sessionId, stateWith({ sessionId: loc.sessionId, state: loc.state, ticket: begun.ticket }, reported.ticket))
        }
      }
      return { ok: false, reason: why, model: check.model }
    }

    const text = [
      `【编排派单 · ${loc.ticket.title}】`,
      a.brief || a.id,
      loc.ticket.mandate ? `验收口径：${loc.ticket.mandate}` : '',
    ].filter(Boolean).join('\n')

    // P3（2026-11-08）：起点节点随载荷显式下发。解析不到就不写这个字段（下游仍按画布兜底），
    // 解析到了就必须出现在契约里 —— 不再让每个消费者自己猜「派单该从哪颗节点起跑」。
    const startNodeId = String(opts.resolveStartNodeId?.(a.sessionId) || '').trim()
    const d = await deliverToSessionCard({
      deliveryId: a.deliveryId,
      sessionId: a.sessionId,
      mode: 'queue',
      text,
      // session-card 会把 sessionId 带进 startRound；runNodeSubgraph 靠它投到助手会话而不切焦点
      payload: {
        sessionId: a.sessionId,
        ...(startNodeId ? { nodeId: startNodeId } : {}),
        // 技能只在这次派单真带了才随载荷走（没有 = 字段不出现，零行为变化）
        ...(skillPrompt ? { skillPrompt, skillNames: dispatchSkillLabels(skills) } : {}),
      },
    })
    if (!d.ok) return { ok: false, reason: d.rejected || '投递被拒' }
    return { ok: true }
  }

  /**
   * 一轮真的起来时把该会话最早那张 pending 指派开跑（pending→running）。
   * 同一会话的后续指派由 session-card/聊天队列自然压到下一轮，开跑时再各认一张。
   */
  function markRoundStarted(sessionId: string): void {
    // 本轮基线：先钉住「起跑这一刻的最后一条消息」，之后轮末只认它之后新增的 assistant 消息
    {
      const list = session.findSession(sessionId)?.messages || []
      const last = list[list.length - 1]
      roundBaselines.set(sessionId, { at: Date.now(), lastId: String(last?.id || '') })
    }
    for (const s of session.sessions.value) {
      const state = s.orchestration
      if (!state) continue
      for (const ticket of state.tickets) {
        if (ticket.ended) continue
        const pending = ticket.assignments
          .filter((a) => a.sessionId === sessionId && a.state === 'pending')
          .sort((a, b) => a.createdAt - b.createdAt)[0]
        if (!pending) continue
        const r = beginAssignment(ticket, pending.id, Date.now())
        if (r.ok) session.setOrchestration(s.id, stateWith({ sessionId: s.id, state, ticket }, r.ticket))
        return
      }
    }
  }

  /** 找这个助手会话里正在跑的那张指派（同一会话同时只该有一张 running） */
  function locateRunning(sessionId: string): RunningLocation | null {
    for (const s of session.sessions.value) {
      const state = s.orchestration
      if (!state) continue
      for (const ticket of state.tickets) {
        const assignment = ticket.assignments.find((a) => a.sessionId === sessionId && a.state === 'running')
        if (assignment) return { sessionId: s.id, state, ticket, assignment }
      }
    }
    return null
  }

  /**
   * 本轮产出观测（**唯一**口径）：只扫基线之后新增的 assistant 消息。
   * 没有基线 ⇒ 当本轮零产出（宁可判空转，也不拿历史消息顶替）。
   * 工具计数：消息上的 `toolCalls` 优先；没有时才数 `trajectory` 各轮（同一调用不在两处重复计）。
   */
  function roundOutput(sessionId: string): RoundOutput {
    const list = session.findSession(sessionId)?.messages || []
    const base = roundBaselines.get(sessionId)
    if (!base) return { assistantMessages: 0, toolCalls: 0, text: '' }
    // 锚点 id 找得到 ⇒ 按位置切；历史被压缩/替换过 ⇒ 用时间戳兜底（并排掉基线那一条）
    let fresh: typeof list
    if (base.lastId) {
      const idx = list.findIndex((m) => m.id === base.lastId)
      fresh = idx >= 0 ? list.slice(idx + 1) : list.filter((m) => m.id !== base.lastId && Number(m.timestamp) >= base.at)
    } else {
      fresh = list.filter((m) => Number(m.timestamp) >= base.at)
    }
    let assistantMessages = 0
    let toolCalls = 0
    let text = ''
    for (const m of fresh) {
      if (m?.role !== 'assistant') continue
      assistantMessages += 1
      const direct = Array.isArray(m.toolCalls) ? m.toolCalls.length : 0
      const traj = direct ? 0 : (Array.isArray(m.trajectory) ? m.trajectory.reduce(
        (n, t) => n + (Array.isArray(t?.toolCalls) ? t.toolCalls.length : 0), 0,
      ) : 0)
      toolCalls += direct + traj
      const body = String(m.content || '').trim()
      if (body) text = String(m.content).slice(0, 8000)
    }
    return { assistantMessages, toolCalls, text }
  }

  /**
   * 往会话里落一条系统提示（收口/缺项这类「账变了」的可见回执）。
   *
   * `dedupeId`：同一事件（同一张票的同一个卡点）只留一条。两个客户端各自的 60s 回收定时器
   * 会同时把一个 `running` 指派看成超时并各写一条（P8 实测：同一事件 3.5 秒内写了两条）。
   * 用确定性 id ⇒ 两份写回在盘上收敛成同一条，而不是逐份追加。
   */
  function appendSystem(sessionId: string, content: string, dedupeId?: string): void {
    const id = dedupeId || session.genMsgId('assistant')
    if (dedupeId && session.findMessage(id)) return
    session.addMessage({ id, role: 'system', content, timestamp: Date.now() }, sessionId)
  }

  /**
   * 轮末回传：completed+有本轮产出→ready、completed+空转→dropped、failed→failed、aborted→blocked。
   * 摘要一律只取**本轮基线之后**的正文，绝不回扫历史；回传消息落编排会话（role=user，带 orchestration 痕），
   * 票齐了再投一轮对账。这个助手会话没有在跑的指派 ⇒ 立刻返回（普通会话的轮末完全不受影响）。
   */
  async function reportFromRound(sessionId: string, input: RoundEndInput): Promise<void> {
    const loc = locateRunning(sessionId)
    if (!loc) return
    const ticket = loc.ticket
    const out = roundOutput(sessionId)
    const errText = input.error ? ` ${input.error}` : ''
    // 「空转」= 本轮没有任何新增 assistant 消息，或只有空占位（零工具 + 零正文）。
    // 判空转就报 dropped，绝不拿历史消息当本轮产出 —— 那比没有回执更坏。
    const spun = out.assistantMessages === 0 || (out.toolCalls === 0 && !out.text.trim())
    let report: ReportState
    let summary: string
    if (input.kind === 'failed') {
      report = 'failed'
      summary = trim(`${out.text}${errText}`, 400) || trim(`本轮失败，没有留下正文${errText}`, 400)
    } else if (input.kind === 'aborted') {
      report = 'blocked'
      summary = trim(`${out.text}（用户中止了本轮）${errText}`, 400) || '本轮被中止，没有留下正文'
    } else if (spun) {
      report = 'dropped'
      summary = out.assistantMessages === 0
        ? '空转：本轮没有新增任何 assistant 消息，没有任何产出'
        : '空转：本轮没有工具调用，也没有正文'
    } else {
      report = 'ready'
      summary = trim(out.text, 360) || `本轮没有留下正文（调用了 ${out.toolCalls} 件工具）`
      // 零工具是本轮的弱信号：回执摘要上必须明写，让对账轮看得见
      if (out.toolCalls === 0) summary = `${summary}（本轮无工具调用）`
    }

    const now = Date.now()
    const r = reportAssignment(
      ticket,
      loc.assignment.id,
      { kind: 'worker', agentId: loc.assignment.agentId },
      { state: report, summary },
      now,
    )
    if (!r.ok) return
    session.setOrchestration(loc.sessionId, stateWith(loc, r.ticket))

    const s = session.findSession(loc.sessionId)
    if (!s) return
    session.addMessage({
      id: session.genMsgId('assistant'),
      role: 'user',
      content: `【回传 · ${ticket.title}】${loc.assignment.agentId}：${summary}`,
      timestamp: now,
      orchestration: { ticketId: ticket.id, assignmentId: loc.assignment.id, report },
    }, loc.sessionId)

    if (!reviewReady(r.ticket)) return
    const total = r.ticket.assignments.length
    const done = r.ticket.assignments.filter((a) => a.state === 'ended').length
    // 对账结论必须是**结构化**的：把这张票的指派逐条列给对账轮，并要求最后一行给固定结论块。
    // 宿主只认这一块（runtime/agent/reconcile.ts），不靠语气/关键词猜；没有或不合契约 ⇒ 不收口。
    const sample = r.ticket.assignments
      .map((a) => `{"assignmentId":"${a.id}","covered":true}`)
      .join(',')
    const text = [
      `【对账】ticket=${r.ticket.id} 「${r.ticket.title}」${done}/${total} 张指派已全部回传，请逐条核对后收口。`,
      ...r.ticket.assignments.map((a) => `- ${a.id} | ${a.agentId} | ${trim(a.brief || '(未写任务原文)', 90)} | ${a.report?.state || '未交报告'}：${trim(a.report?.summary || '', 140) || '(空)'}`),
      '最后一行必须单独输出（纯 JSON，一行内，别包代码块）：',
      `${RECONCILE_MARKER}{"outcome":"completed","items":[${sample}]}`,
      '规则：每条指派一个 covered（boolean，true/false，不许省略）；判 false 时补 "missing":"缺什么"；只要有一条 false，outcome 就写 "blocked"，全 true 才写 "completed"。',
    ].join('\n')
    const startNodeId = String(opts.resolveStartNodeId?.(loc.sessionId) || '').trim()
    const d = await deliverToSessionCard({
      deliveryId: `${r.ticket.id}:review:${now}`,
      sessionId: loc.sessionId,
      mode: 'queue',
      text,
      // 这一轮不是「用户跟助手聊天」：显式标成对账轮，runNodeSubgraph 不把它当接待员 intake
      // P3：起点节点同样显式下发（对账轮也不许靠下游自己猜起点）
      payload: {
        sessionId: loc.sessionId,
        ...(startNodeId ? { nodeId: startNodeId } : {}),
        orchestrationReconcile: { ticketId: r.ticket.id },
      },
    })
    if (!d.ok) appendSystem(loc.sessionId, `对账轮没起来：${d.rejected || '投递被拒'}`)
  }

  /**
   * P5（2026-11-08）：客户端重载/断连留下的孤儿轮。
   * 水合时 session-store 会把上一进程的 streaming/工具在跑标记清成停止，并把受影响的会话 id 交给这里。
   * 这一轮在新窗口里已经不可能再产出 ⇒ **一律按 failed 收口**（绝不因为「消息还在、正文空」
   * 被当成 ready/success）。30 分钟的 `STALE_ASSIGNMENT_MS` 兜的是「指派无进展」，不是这种轮次。
   */
  async function reportOrphanRound(sessionId: string): Promise<void> {
    const why = '客户端重载/断连：本轮在服务端成了孤儿（流式标记残留），按失败收口'
    // P8：回执与票状态在 `reportFromRound` 里**同步**落账 —— 水合那一拍的 diff 才看得见
    // （`session-store.finalizeHydration` 的快照排在这之前）。不能等 30 分钟陈旧回收兜。
    await reportFromRound(sessionId, { kind: 'failed', error: why })
    // 同一事件的另一处痕：会话卡不能永远停在 working（正常轮末由 App 收口，孤儿轮没人收）
    await noteRoundEnded(sessionId, { kind: 'failed', error: why })
  }

  /**
   * 「拿不到可判定结论」的统一出路：只加 attention + 系统提示，把阶段推成 blocked。
   * 票还活着（可以重派/重跑），但不再无人知晓地停在 review/working。
   */
  function raiseAttention(
    loc: TicketLocation,
    t: Ticket,
    reason: string,
    detail: string,
    tag: string,
  ): SettleOutcome {
    const now = Date.now()
    const actor = { kind: 'orchestrator' as const, agentId: t.orchestratorAgentId }
    const missing = t.assignments.map((a) => `${a.id}：${detail}，未能判定是否覆盖`)
    const r = markAttention(t, { actor, reason, missing }, now)
    if (!r.ok) return { settled: false, reason: r.reason }
    session.setOrchestration(loc.sessionId, stateWith(loc, r.ticket))
    appendSystem(loc.sessionId, `${tag}「${t.title}」${detail}；票已转 blocked，等人处理。\n${missing.join('\n')}`)
    return { settled: false, reason: `${reason}：${detail}`, missing }
  }

  /**
   * 对账轮收口（**唯一**调用 endTicket 的地方）：轮末由宿主观测，不去 agent-loop 里塞钩子。
   *
   * 判据（全部来自结构化结论，不猜自然语言）：
   *  ① 票不在「待对账」（不是 reviewReady / 已 ended / 已记过卡点）⇒ 不动；
   *  ② 对账轮没跑成（aborted / failed）、本轮没有合法 `【对账结论】` 块、或块自相矛盾
   *     ⇒ **视为无结论**：落 `attention`（reason 写明缘由）+ 系统提示，票推成 blocked；
   *     只加 attention，不动既有回传、不调 endTicket —— 不能静默把票留在 review/working；
   *  ③ 逐条全 `covered=true` 且 outcome=completed ⇒ `endTicket(completed)`；
   *  ④ 有任意一条 `covered=false` ⇒ 票**不结束**，落 `attention`（写明缺哪几条）。
   */
  function settleReconcileRound(ticketId: string, input: RoundEndInput): SettleOutcome {
    const id = String(ticketId || '').trim()
    if (!id) return { settled: false, reason: '这一轮不是对账轮' }

    const loc = locateTicket(id)
    if (!loc) return { settled: false, reason: `没有这张票：${id}` }
    const t = loc.ticket
    if (t.ended) return { settled: false, reason: `票据已收口（${t.ended.outcome}），不再改账` }
    if (t.attention) return { settled: false, reason: '票上已记过卡点，等处理或重派' }
    if (!reviewReady(t)) return { settled: false, reason: '票不在待对账状态（还有指派没交回）' }

    // 对账轮本身没跑成：没有可判定产出，但仍要留痕（误报一个卡点比沉默好）
    if (input.kind !== 'completed') {
      const why = input.kind === 'aborted' ? '对账轮被中止' : `对账轮失败${input.error ? `（${input.error}）` : ''}`
      return raiseAttention(loc, t, '对账轮没跑成', why, '【对账 · 未完成】')
    }

    const parsed = parseReconcileConclusion(roundOutput(t.orchestratorSessionId).text, t.assignments.map((a) => a.id))
    if (!parsed.ok) return raiseAttention(loc, t, '对账无结论', parsed.reason, '【对账 · 无结论】')
    const { conclusion } = parsed
    const failedItems = conclusion.items.filter((i: ReconcileItem) => !i.covered)
    // outcome 与逐条判据必须一致：说 completed 却有空项、或说 blocked 却全过，都按「无结论」
    if (conclusion.outcome === 'completed' && failedItems.length) {
      return raiseAttention(loc, t, '对账结论自相矛盾', 'outcome=completed 但逐条判据里有 false', '【对账 · 无结论】')
    }
    if (conclusion.outcome === 'blocked' && !failedItems.length) {
      return raiseAttention(loc, t, '对账结论自相矛盾', 'outcome=blocked 但逐条判据全 true', '【对账 · 无结论】')
    }

    const now = Date.now()
    const actor = { kind: 'orchestrator' as const, agentId: t.orchestratorAgentId }

    if (conclusion.outcome === 'completed') {
      const r = endTicket(t, { actor, outcome: 'completed', reason: '对账逐条通过' }, now)
      if (!r.ok) return { settled: false, reason: r.reason }
      session.setOrchestration(loc.sessionId, stateWith(loc, r.ticket))
      appendSystem(loc.sessionId, `【收口】「${t.title}」对账逐条通过，票已结束（completed）。`)
      return { settled: true, reason: '已收口：completed' }
    }

    const missing = failedItems.map((i) => `${i.assignmentId}${i.missing ? `：${i.missing}` : '：未说明缺什么'}`)
    const r = markAttention(t, { actor, reason: '对账判出缺项', missing }, now)
    if (!r.ok) return { settled: false, reason: r.reason }
    session.setOrchestration(loc.sessionId, stateWith(loc, r.ticket))
    appendSystem(loc.sessionId, `【对账 · 缺项】「${t.title}」暂不收口，等处理或重派：\n${missing.join('\n')}`)
    return { settled: false, reason: '对账判出缺项，票保持 blocked', missing }
  }

  /**
   * 回收扫描（③）：把所有「running 但超过 `idleMs` 没动静」的指派记成卡点。
   * 判据在 `orchestration.ts:staleAssignments`；这里只负责遍历会话、写账、落系统提示。
   * 返回本轮实际回收了几张票（宿主/测试可以据此判断有没有动静）。
   */
  function sweepStale(now: number = Date.now(), idleMs: number = STALE_ASSIGNMENT_MS): number {
    // 先收集再逐张重定位：同一会话里有两张 stale 票时，第二次写必须基于前一次写回的新账
    const ids: string[] = []
    for (const s of session.sessions.value) {
      for (const t of s.orchestration?.tickets || []) {
        if (t.ended || t.attention) continue
        if (staleAssignments(t, now, idleMs).length) ids.push(t.id)
      }
    }
    let reclaimed = 0
    for (const id of ids) {
      const loc = locateTicket(id)
      if (!loc) continue
      const r = reclaimStale(loc.ticket, {
        actor: { kind: 'orchestrator', agentId: loc.ticket.orchestratorAgentId },
        idleMs,
      }, now)
      if (!r.ok) continue
      session.setOrchestration(loc.sessionId, stateWith(loc, r.ticket))
      appendSystem(
        loc.sessionId,
        `【回收】「${loc.ticket.title}」有指派超过 ${Math.round(idleMs / 60_000)} 分钟无进展，票已转 blocked，等人处理。`,
        // 按票去重：同一事件只写一条（两个客户端的 60s 定时器都看到 running 时不各写一条）
        `attn-reclaim-${loc.ticket.id}`,
      )
      reclaimed += 1
    }
    return reclaimed
  }

  return {
    createTicketForPlan,
    dispatchAssignment,
    markRoundStarted,
    reportFromRound,
    reportOrphanRound,
    settleReconcileRound,
    sweepStale,
  }
}
