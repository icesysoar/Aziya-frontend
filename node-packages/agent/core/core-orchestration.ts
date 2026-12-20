/**
 * orchestration.ts — Super Agent 的票据 / 指派状态机（方案第 ① 步，纯函数、无 IO）。
 * ============================================================================
 * 这一层只回答「一张票据此刻在哪一步、谁能把它推到下一步」，**不碰盘、不碰会话、不碰 UI**；
 * 读写注入留给宿主（下一批接线）。形状照抄原型 `core/model.ts` 的 Ticket / Assignment /
 * ReportState，按我们这边只需要五档展示态做了收敛。
 *
 * 四条纪律：
 * ① 一切写都走 `mutate` 这**一个口**：先克隆、再改、再返回。入参票据一个字段都不被就地改掉，
 *    调用方拿旧引用做比较时不会被无声改写骗过去。
 * ② 非法转移**返回** `{ ok:false, reason }`，不抛字符串；reason 是给人看的一句话。
 * ③ 身份判据在函数里，不在提示词里：worker 只能交自己那张 assignment 的报告；收口 / 重试只有
 *    编排者或人能做。判据失败与状态不对是两类拒绝，reason 分开写。
 * ④ 阶段是**推导**出来的（`deriveStage`），不落字段 —— 两个真相源迟早对不上。
 *
 * 原型优先级（`core/stage.ts:9`）：ended > delivery > answer > review > blocked/failed > queued > idle > working。
 * 我们收敛成五档：
 *   ended → `ended`；delivery/answer（有人在等人接话/投递）→ `blocked`；review → `review`；
 *   blocked/failed → `blocked`；queued → `working`；idle（还没有任何指派）→ `intake`；working → `working`。
 */

import type { DispatchSkill } from '../../skill/core/skill-dispatch.ts'
export type TicketStage = 'intake' | 'working' | 'review' | 'blocked' | 'ended'

export type AssignmentState = 'pending' | 'running' | 'ended'

/** 原型 `model.ts:216` 的六档原样搬来：progress/waiting 是「还在跑」，其余四档结束这次指派 */
export type ReportState = 'progress' | 'waiting' | 'ready' | 'blocked' | 'failed' | 'dropped'

/** 指派结束的缘由：四档报告结局 + 票据被收口时连带关掉的那一种 */
export type AssignmentEndReason = ReportState | 'ticket-ended'

export type TicketOutcome = 'completed' | 'merged' | 'closed' | 'dropped' | 'stopped'

export type ActorKind = 'orchestrator' | 'human' | 'worker'

/** 改状态的人：收口/重试认 orchestrator（且必须是这张票的编排者）或 human；报告只认 worker */
export interface Actor {
  kind: ActorKind
  /** worker 报告时必填（与 assignment.agentId 对齐）；orchestrator 收口时必填（与票上的编排者对齐） */
  agentId?: string
}

export interface AssignmentReport {
  state: ReportState
  summary: string
  at: number
}

export interface Assignment {
  id: string
  ticketId: string
  agentId: string
  sessionId: string
  state: AssignmentState
  /** 派单正文（拆活时那条任务原文）；派单/重试时原样投给助手 */
  brief?: string
  /** 这次派单**随票**携带的技能（每条指派各一份，克隆时深拷贝；与档案「可用技能」清单无关） */
  skills?: DispatchSkill[]
  /** 投递幂等键：缺省 = 指派 id；重试会换成 `<id>#r<n>`，否则重投同一张会被 session-card 判成第二次活 */
  deliveryId: string
  createdAt: number
  startedAt?: number
  endedAt?: number
  endedReason?: AssignmentEndReason
  report?: AssignmentReport
  /** 已经重试过几次（0 = 还没重试；上限见 RETRY_LIMIT） */
  retryCount: number
}

export interface TicketEnd {
  at: number
  by: 'orchestrator' | 'human'
  outcome: TicketOutcome
  reason?: string
}

/**
 * 「卡住、等人」的记档：对账判出缺项时落一笔，票的阶段由 `deriveStage` 推成 blocked。
 * 它不是收口（票还活着，可以重派/重跑），只是把「哪几条没过」钉在账上，免得人靠聊天记录找。
 */
export interface TicketAttention {
  at: number
  by: 'orchestrator' | 'human'
  /** 给人看的一句话（例如「对账判出缺项」） */
  reason: string
  /** 缺哪几条：一条一项，形如 `asg_x：缺错误处理后的截图` */
  missing: string[]
}

export interface Ticket {
  id: string
  title: string
  /** 验收口径：这张票做完要满足什么（原型的 mandate） */
  mandate: string
  orchestratorSessionId: string
  orchestratorAgentId: string
  createdAt: number
  updatedAt: number
  assignments: Assignment[]
  ended?: TicketEnd
  /** 有人在等：有这一笔 ⇒ 阶段 blocked，`needsAttention` 为真；重派时清掉 */
  attention?: TicketAttention
}

/** 挂在编排会话文档上的整份账（`Session.orchestration`）；version 留给以后的迁移 */
export interface OrchestrationState {
  version: 1
  tickets: Ticket[]
}

export interface AssignmentSeed {
  id: string
  agentId: string
  sessionId: string
  /** 拆活时那条任务原文（派单正文） */
  brief?: string
  /** 这一条任务随身带的技能（同一张票的其它指派各拿各的） */
  skills?: DispatchSkill[]
  /** 缺省 = id；显式给值时必须与别的指派不撞 */
  deliveryId?: string
}

export interface CreateTicketInput {
  id: string
  title: string
  mandate?: string
  orchestratorSessionId: string
  orchestratorAgentId: string
  /** 拆好的活；空数组 = 还没拆（阶段会落在 intake） */
  assignments?: AssignmentSeed[]
}

export interface EndTicketInput {
  actor: Actor
  outcome: TicketOutcome
  reason?: string
}

export interface MarkAttentionInput {
  actor: Actor
  reason: string
  missing: string[]
}

export type TicketResult = { ok: true; ticket: Ticket } | { ok: false; reason: string }

/** 一张指派最多重试两次（原型 `Evals` 的 `REQUEUES=2`） */
const RETRY_LIMIT = 2

/**
 * 指派「无进展」的回收阈值（默认 30 分钟；调用方可显式覆盖，见 `reclaimStale`）。
 *
 * 为什么是 30 分钟：一轮「合法地什么都不发生」的上限由本仓三条既有闸门圈定 ——
 * 上游空闲 180s（`lib/stream-liveness-policy.ts:UPSTREAM_IDLE_MS`）、整轮无事件 240s
 * （`FRONTEND_TURN_IDLE_MS`）、单件工具在飞 660s（`TOOL_INFLIGHT_CEILING_MS`）。
 * 即使一件 600s 的 shell 工具占满，11 分钟内也必然有轮末或 progress 报告；30 分钟是它的
 * 约 2.7 倍，到点还没动静的 `running` 基本只剩「回合已死没人收尾」这一种解释。
 */
export const STALE_ASSIGNMENT_MS = 30 * 60 * 1000

const REPORT_STATES: readonly ReportState[] = ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped']
const TICKET_OUTCOMES: readonly TicketOutcome[] = ['completed', 'merged', 'closed', 'dropped', 'stopped']

function nonEmpty(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function reject(reason: string): TicketResult {
  return { ok: false, reason }
}

function isReportState(v: unknown): v is ReportState {
  return typeof v === 'string' && (REPORT_STATES as readonly string[]).includes(v)
}

function isTicketOutcome(v: unknown): v is TicketOutcome {
  return typeof v === 'string' && (TICKET_OUTCOMES as readonly string[]).includes(v)
}

/** progress / waiting 是「人还活着，只是顺带说一句」——不结束这次指派 */
function endsAssignment(state: ReportState): boolean {
  return state === 'ready' || state === 'blocked' || state === 'failed' || state === 'dropped'
}

function cloneAssignment(a: Assignment): Assignment {
  return {
    ...a,
    ...(a.report ? { report: { ...a.report } } : {}),
    ...(a.skills ? { skills: a.skills.map((s) => ({ ...s })) } : {}),
  }
}

function cloneTicket(t: Ticket): Ticket {
  return {
    ...t,
    ...(t.ended ? { ended: { ...t.ended } } : {}),
    ...(t.attention ? { attention: { ...t.attention, missing: [...t.attention.missing] } } : {}),
    assignments: t.assignments.map(cloneAssignment),
  }
}

/**
 * 唯一写口：克隆 → 改副本 → 回新票据。`updatedAt` 由这里统一盖章，调用处不再各写一遍。
 * 校验必须在调用它之前做完（这里只负责「写」，不负责「该不该写」）。
 */
function mutate(ticket: Ticket, now: number, change: (next: Ticket) => void): TicketResult {
  const next = cloneTicket(ticket)
  change(next)
  next.updatedAt = now
  return { ok: true, ticket: next }
}

/** 收口/重试的资格：人，或这张票的那位编排者（别的编排者也不行） */
function mayCloseTicket(ticket: Ticket, actor: Actor): boolean {
  if (actor.kind === 'human') return true
  return actor.kind === 'orchestrator' && nonEmpty(actor.agentId) === ticket.orchestratorAgentId
}

/** 建票（拆活结果落成 assignments；一开始全部 pending，等 beginAssignment 才开跑） */
export function createTicket(input: CreateTicketInput, now: number): TicketResult {
  if (!nonEmpty(input.id)) return reject('建票必须给 id')
  if (!nonEmpty(input.title)) return reject('建票必须给标题')
  if (!nonEmpty(input.orchestratorSessionId)) return reject('建票必须指定编排会话')
  if (!nonEmpty(input.orchestratorAgentId)) return reject('建票必须指定编排者')

  const seeds = input.assignments ?? []
  const assignmentIds = new Set<string>()
  const deliveryIds = new Set<string>()
  const assignments: Assignment[] = []
  for (const seed of seeds) {
    if (!nonEmpty(seed.id)) return reject('指派必须给 id')
    if (!nonEmpty(seed.agentId)) return reject(`指派 ${seed.id} 必须指定助手`)
    if (!nonEmpty(seed.sessionId)) return reject(`指派 ${seed.id} 必须指定目标会话`)
    if (assignmentIds.has(seed.id)) return reject(`指派 id 重复：${seed.id}`)
    const deliveryId = nonEmpty(seed.deliveryId) || seed.id
    if (deliveryIds.has(deliveryId)) return reject(`投递 id 重复：${deliveryId}`)
    assignmentIds.add(seed.id)
    deliveryIds.add(deliveryId)
    assignments.push({
      id: seed.id,
      ticketId: input.id,
      agentId: seed.agentId,
      sessionId: seed.sessionId,
      state: 'pending',
      ...(nonEmpty(seed.brief) ? { brief: nonEmpty(seed.brief) } : {}),
      ...(seed.skills?.length ? { skills: seed.skills.map((s) => ({ ...s })) } : {}),
      deliveryId,
      createdAt: now,
      retryCount: 0,
    })
  }

  return {
    ok: true,
    ticket: {
      id: input.id,
      title: nonEmpty(input.title),
      mandate: nonEmpty(input.mandate),
      orchestratorSessionId: nonEmpty(input.orchestratorSessionId),
      orchestratorAgentId: nonEmpty(input.orchestratorAgentId),
      createdAt: now,
      updatedAt: now,
      assignments,
    },
  }
}

/** 开跑：pending → running（宿主把消息投出去之前/之后调一次，重复调会被拒） */
export function beginAssignment(ticket: Ticket, assignmentId: string, now: number): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不能再开跑`)
  const a = ticket.assignments.find((x) => x.id === assignmentId)
  if (!a) return reject(`没有这张指派：${assignmentId}`)
  if (a.state !== 'pending') return reject(`指派 ${assignmentId} 当前是 ${a.state}，只有 pending 能开跑`)

  return mutate(ticket, now, (next) => {
    const target = next.assignments.find((x) => x.id === assignmentId)!
    target.state = 'running'
    target.startedAt = now
  })
}

/** 交报告：worker 只能交自己那张；progress/waiting 不结束指派，其余四档结束 */
export function reportAssignment(
  ticket: Ticket,
  assignmentId: string,
  actor: Actor,
  report: { state: ReportState; summary: string },
  now: number,
): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不再收报告`)
  const a = ticket.assignments.find((x) => x.id === assignmentId)
  if (!a) return reject(`没有这张指派：${assignmentId}`)
  if (a.state !== 'running') return reject(`指派 ${assignmentId} 当前是 ${a.state}，只有 running 能交报告`)

  if (actor.kind !== 'worker') return reject(`越权：报告只能由执行者交回，${actor.kind} 不能代交`)
  if (nonEmpty(actor.agentId) !== a.agentId) {
    return reject(`越权：指派属于 ${a.agentId}，${nonEmpty(actor.agentId) || '(未署名)'} 不能代交`)
  }

  if (!isReportState(report.state)) return reject(`不认识的报告状态：${String(report.state)}`)
  const summary = nonEmpty(report.summary)
  if (!summary) return reject('报告不能空着：summary 必须有内容')

  return mutate(ticket, now, (next) => {
    const target = next.assignments.find((x) => x.id === assignmentId)!
    target.report = { state: report.state, summary, at: now }
    if (endsAssignment(report.state)) {
      target.state = 'ended'
      target.endedAt = now
      target.endedReason = report.state
    }
    /**
     * 卡点自动解除：这张票上的 attention 若是「长时间无进展」留下的，而现在最后一张指派
     * 也真交回了、且每张报告都是 ready ⇒ 等人这档理由已经不成立。
     * 不会误清对账缺项那一笔：那种 attention 要求所有指派先 ended，之后不会再有 running 指派交报告。
     */
    if (next.attention && next.assignments.every((x) => x.state === 'ended' && x.report?.state === 'ready')) {
      delete next.attention
    }
  })
}

/**
 * 阶段推导（只读）。顺序就是原型的优先级：
 * ended > attention(blocked) > delivery/answer(waiting) > review(ready) > blocked/failed > queued(pending) > idle > working。
 * `attention` 是对账判出缺项后落的「等人」记档：哪怕各条报告都是 ready，票也算 blocked，免得被当成能收口。
 * `dropped` 在原型里是「终结这次指派」，票据本身没结束 —— 落在 review，等编排者决定收口。
 */
export function deriveStage(ticket: Ticket): TicketStage {
  if (ticket.ended) return 'ended'
  if (ticket.attention) return 'blocked'
  const reported = ticket.assignments.map((a) => a.report?.state)
  if (reported.includes('waiting')) return 'blocked'
  if (reported.includes('ready')) return 'review'
  if (reported.includes('blocked') || reported.includes('failed')) return 'blocked'
  if (reported.includes('dropped')) return 'review'
  if (ticket.assignments.some((a) => a.state === 'pending')) return 'working'
  if (ticket.assignments.length === 0) return 'intake'
  return 'working'
}

/** 收口：只有编排者（本人）或人有资格；未结束的指派一并关掉（endedReason = ticket-ended） */
export function endTicket(ticket: Ticket, input: EndTicketInput, now: number): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不能重复收口`)
  if (!mayCloseTicket(ticket, input.actor)) {
    return reject(
      input.actor.kind === 'worker'
        ? '越权：worker 不能收口票据'
        : `越权：只有本票编排者 ${ticket.orchestratorAgentId} 或人可以收口`,
    )
  }
  if (!isTicketOutcome(input.outcome)) return reject(`不认识的收口结果：${String(input.outcome)}`)
  const reason = nonEmpty(input.reason)

  return mutate(ticket, now, (next) => {
    next.ended = {
      at: now,
      by: input.actor.kind === 'human' ? 'human' : 'orchestrator',
      outcome: input.outcome,
      ...(reason ? { reason } : {}),
    }
    for (const a of next.assignments) {
      if (a.state === 'ended') continue
      a.state = 'ended'
      a.endedAt = now
      a.endedReason = 'ticket-ended'
    }
  })
}

/**
 * 「卡住、等人」：对账判出缺项时落一笔（不收口）。资格与收口一致（本票编排者或人）。
 * 已收口的票不再接受任何写；缺项清单不能空着 —— 空清单等于「都过了」，该走 endTicket。
 */
export function markAttention(ticket: Ticket, input: MarkAttentionInput, now: number): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不能再记卡点`)
  if (!mayCloseTicket(ticket, input.actor)) {
    return reject(
      input.actor.kind === 'worker'
        ? '越权：worker 不能给票据记卡点'
        : `越权：只有本票编排者 ${ticket.orchestratorAgentId} 或人可以记卡点`,
    )
  }
  const reason = nonEmpty(input.reason)
  if (!reason) return reject('卡点必须写清缘由')
  const missing = input.missing.map((x) => nonEmpty(x)).filter(Boolean)
  if (!missing.length) return reject('缺项清单不能空着（都过了就走收口）')

  return mutate(ticket, now, (next) => {
    next.attention = {
      at: now,
      by: input.actor.kind === 'human' ? 'human' : 'orchestrator',
      reason,
      missing,
    }
  })
}

/** 一条「跑着但很久没动静」的指派：最后一次动静 = 开跑时刻，或被 progress/waiting 报告刷新的时刻 */
export interface StaleAssignment {
  assignmentId: string
  agentId: string
  /** 距最后一次动静过了多久（毫秒） */
  idleMs: number
}

/** 只读判定：running 且超过 `idleMs` 没动静的指派。ended 的票没有「回收」一说，直接回空。 */
export function staleAssignments(ticket: Ticket, now: number, idleMs: number = STALE_ASSIGNMENT_MS): StaleAssignment[] {
  if (ticket.ended) return []
  const out: StaleAssignment[] = []
  for (const a of ticket.assignments) {
    if (a.state !== 'running') continue
    const last = Math.max(Number(a.startedAt) || 0, Number(a.report?.at) || 0)
    if (!last) continue
    const idle = now - last
    if (idle > idleMs) out.push({ assignmentId: a.id, agentId: a.agentId, idleMs: idle })
  }
  return out
}

export interface ReclaimInput {
  actor: Actor
  /** 覆盖默认阈值（测试与未来设置项用；不传就走 `STALE_ASSIGNMENT_MS`） */
  idleMs?: number
}

/**
 * 回收：把超时无进展的指派记成卡点（票推成 blocked），**不改指派的结局** ——
 * 它可能仍在后台跑，替它写「已结束」就是撒谎。真交回时 `reportAssignment` 会自动解除这一笔。
 */
export function reclaimStale(ticket: Ticket, input: ReclaimInput, now: number): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不能回收`)
  const stale = staleAssignments(ticket, now, input.idleMs ?? STALE_ASSIGNMENT_MS)
  if (!stale.length) return reject('没有超时无进展的指派')
  const missing = stale.map((s) => `${s.assignmentId}：${s.agentId} 已 ${Math.round(s.idleMs / 60_000)} 分钟无进展（running）`)
  return markAttention(ticket, { actor: input.actor, reason: '指派长时间无进展', missing }, now)
}

/** 重试：仅 ended 且报告是 blocked/failed，最多两次；回到 pending 并换一个投递幂等键 */
export function retryAssignment(ticket: Ticket, assignmentId: string, actor: Actor, now: number): TicketResult {
  if (ticket.ended) return reject(`票据已收口（${ticket.ended.outcome}），不能重试`)
  if (!mayCloseTicket(ticket, actor)) {
    return reject(
      actor.kind === 'worker'
        ? '越权：worker 不能重试指派'
        : `越权：只有本票编排者 ${ticket.orchestratorAgentId} 或人可以重试`,
    )
  }
  const a = ticket.assignments.find((x) => x.id === assignmentId)
  if (!a) return reject(`没有这张指派：${assignmentId}`)
  if (a.state !== 'ended') return reject(`指派 ${assignmentId} 当前是 ${a.state}，只有 ended 能重试`)
  const outcome = a.report?.state
  if (outcome !== 'blocked' && outcome !== 'failed') {
    return reject(`指派 ${assignmentId} 的结局是 ${outcome ?? '未交报告'}，只有 blocked/failed 可重试`)
  }
  if (a.retryCount >= RETRY_LIMIT) {
    return reject(`指派 ${assignmentId} 已重试 ${a.retryCount} 次，上限 ${RETRY_LIMIT} 次`)
  }

  return mutate(ticket, now, (next) => {
    const target = next.assignments.find((x) => x.id === assignmentId)!
    target.state = 'pending'
    target.retryCount += 1
    target.deliveryId = `${target.id}#r${target.retryCount}`
    delete target.startedAt
    delete target.endedAt
    delete target.endedReason
    delete target.report
    // 重派 = 有人接管这张票了：上一轮对账落的「等人」记档作废，否则票会永远停在 blocked
    delete next.attention
  })
}

/** 面板/调度要不要亮红灯：只有「卡住」需要人，review 是编排者自己的活 */
export function needsAttention(ticket: Ticket): boolean {
  return !ticket.ended && deriveStage(ticket) === 'blocked'
}

/**
 * 对账轮的时机：所有指派都已结束、阶段落在 review。
 * `deriveStage` 单独答不了这件事 —— 它按原型优先级，只要有一张 ready 就报 review（哪怕别的还在跑）；
 * 而「起一轮对账」必须等人都交齐，否则编排者会对着一张半成品反复收口。
 */
export function reviewReady(ticket: Ticket): boolean {
  return deriveStage(ticket) === 'review' && ticket.assignments.every((a) => a.state === 'ended')
}
