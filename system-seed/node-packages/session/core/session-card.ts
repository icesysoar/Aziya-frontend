/**
 * session-card.ts — 「会话即任务卡」的状态机与三档投递（方案第 1 步）。
 * ============================================================================
 * 一件会话一张卡：todo / working / blocked / done。blocked 必须带三问（卡在哪、试过什么、
 * 需要用户做什么），空着一个都拒 —— 只写「阻塞」两个字的卡等于把决定踢回给人。
 *
 * 三档投递不是三个同义按钮：
 *   steer  = 进当前这一轮（复用 steering-bus，内核下一轮 LLM 请求前灌入）；
 *   queue  = 本轮跑完再起新一轮（复用 chat-queue-store 与 App 的收尾接续）；
 *   inject = 只补上下文，不触发新一轮（落成一条带 injected 痕的会话消息）。
 *
 * 落点纪律：卡不另起存储 —— 它挂在会话文档上（`Session.card`），与新消息同一条事件流、
 * 同一套乐观锁与写回。本文件只管判据与编排，读 / 写 / 起轮 / 入队全由宿主注入。
 *
 * 幂等：每次投递带唯一 deliveryId，账在卡上（`card.deliveries`）；重投直接回 duplicate，
 * 不再碰任何一路副作用。串行：同一会话的投递走一条 promise 链，两个投递不会同时改同一份卡。
 */

export type SessionCardState = 'todo' | 'working' | 'blocked' | 'done'

export type DeliveryMode = 'steer' | 'queue' | 'inject'

/** 投递真落地后写回卡上的结果档（界面据此说清「这句话去了哪」） */
export type DeliveryEffect = 'steer_current_round' | 'queued_next_round' | 'started_new_round' | 'context_only'

/** 阻塞三问：每一问都必须有非空答案（判据在 `blockedReasonProblem`） */
export interface BlockedReason {
  /** 卡在哪：报错原文或进行到哪一步 */
  stuckAt: string
  /** 试过什么：已经跑过的路径，避免下一步原地重来 */
  tried: string
  /** 需要用户做什么：人话、可执行 */
  needUser: string
}

export interface DeliveryRecord {
  deliveryId: string
  mode: DeliveryMode
  effect: DeliveryEffect
  at: number
  /** queue 落成的队列条目 id / inject 落成的消息 id；steer 等内核取走才有，留空 */
  landedAs?: string
}

export interface SessionCard {
  state: SessionCardState
  blockedReason?: BlockedReason
  updatedAt: number
  /** 最近一次状态迁移（只留一笔：面板要显示「怎么变成现在这样」） */
  lastTransition?: { from: SessionCardState; to: SessionCardState; at: number; by: string }
  /** 幂等账（封顶 DELIVERY_LEDGER_MAX 条，新的在后） */
  deliveries: DeliveryRecord[]
}

/** 幂等窗口：一张卡记最近 200 次投递（再老的 id 允许重投，换来会话文档不被投递账撑爆） */
const DELIVERY_LEDGER_MAX = 200

const ALLOWED_TRANSITIONS: Record<SessionCardState, readonly SessionCardState[]> = {
  todo: ['working', 'blocked', 'done'],
  working: ['blocked', 'done', 'todo'],
  blocked: ['working', 'todo'],
  done: ['working', 'todo'],
}

export interface SessionCardHost {
  /** 会话文档在不在（不在就拒投，绝不把投递记成成功而消息无处可落） */
  hasSession: (sessionId: string) => boolean
  read: (sessionId: string) => SessionCard | undefined
  write: (sessionId: string, card: SessionCard) => void
  isRunning: (sessionId: string) => boolean
  /** steer 进当前一轮 */
  steer: (item: { id: string; sessionId: string; text: string }) => void | Promise<void>
  /** queue 押进会话队列，返回队列条目 id */
  enqueue: (payload: Record<string, unknown>, sessionId: string, text: string) => string | Promise<string>
  /** 空闲时 queue = 立刻起一轮（宿主走正常发送链路） */
  startRound: (payload: Record<string, unknown>) => void | Promise<void>
  /** inject 落成一条补充上下文消息，返回消息 id */
  appendContext: (sessionId: string, deliveryId: string, text: string) => string | Promise<string>
  /** 收尾时还有没有没发的排队消息（有就保持 working，等下一轮接上） */
  hasPendingQueue: (sessionId: string) => boolean
  now: () => number
}

export interface DeliveryRequest {
  deliveryId: string
  sessionId: string
  mode: DeliveryMode
  text: string
  /** 原样带给 queue / 起轮那一路（图片、技能、治理上下文等，不在这一层拆开重拼） */
  payload?: Record<string, unknown>
}

export interface DeliveryResult {
  ok: boolean
  deliveryId: string
  mode: DeliveryMode
  effect?: DeliveryEffect
  duplicate?: boolean
  /** 拒的理由（人话，可直接回给调用方） */
  rejected?: string
  state: SessionCardState
  card: SessionCard
}

export interface CardStateResult {
  ok: boolean
  card?: SessionCard
  rejected?: string
}

export interface RoundEndInput {
  kind: 'completed' | 'failed' | 'aborted'
  error?: string
}

let host: SessionCardHost | null = null

export function installSessionCardHost(next: SessionCardHost | null): void {
  host = next
}

/** 面板只读这一格（写口一律走投递或状态迁移，不许面板直接改卡） */
export function readSessionCard(sessionId: string): SessionCard | undefined {
  return host ? host.read(sessionId) : undefined
}

function emptyCard(now: number): SessionCard {
  return { state: 'todo', updatedAt: now, deliveries: [] }
}

function cloneCard(card: SessionCard): SessionCard {
  return {
    ...card,
    ...(card.blockedReason ? { blockedReason: { ...card.blockedReason } } : {}),
    ...(card.lastTransition ? { lastTransition: { ...card.lastTransition } } : {}),
    deliveries: card.deliveries.map((d) => ({ ...d })),
  }
}

function nonEmpty(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/** 阻塞三问的判据（返回缺哪几问；全齐回 null） */
function blockedReasonProblem(reason: BlockedReason | undefined): string | null {
  if (!reason) return 'blocked 必须给 blockedReason（stuckAt / tried / needUser 三问都要有）'
  const missing = (['stuckAt', 'tried', 'needUser'] as const).filter((k) => !nonEmpty(reason[k]))
  return missing.length ? `blockedReason 缺${missing.join(' / ')}：阻塞不能空着` : null
}

function applyState(card: SessionCard, to: SessionCardState, at: number, by: string, reason?: BlockedReason): string | null {
  if (to === 'blocked') {
    const problem = blockedReasonProblem(reason)
    if (problem) return problem
  }
  if (to !== card.state && !ALLOWED_TRANSITIONS[card.state].includes(to)) {
    return `${card.state} → ${to} 不是合法迁移`
  }
  if (to !== card.state) {
    card.lastTransition = { from: card.state, to, at, by }
    card.state = to
  }
  if (to === 'blocked') card.blockedReason = { ...(reason as BlockedReason) }
  else delete card.blockedReason
  card.updatedAt = at
  return null
}

/**
 * 同一会话一条链：后一次投递等前一次（含它的宿主副作用）彻底结束才开跑。
 * 这就是「不允许两个投递同时写同一条会话」的机器保证，不是靠调用方自觉。
 */
const tails = new Map<string, Promise<void>>()

async function exclusive<T>(sessionId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = tails.get(sessionId) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const tail = prev.then(() => gate)
  tails.set(sessionId, tail)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (tails.get(sessionId) === tail) tails.delete(sessionId)
  }
}

function reject(req: DeliveryRequest, why: string, card?: SessionCard): DeliveryResult {
  const c = card ?? emptyCard(host ? host.now() : Date.now())
  return { ok: false, deliveryId: req.deliveryId, mode: req.mode, rejected: why, state: c.state, card: c }
}

async function mutateCard(sessionId: string, fn: (card: SessionCard, now: number) => string | null): Promise<CardStateResult> {
  const h = host
  if (!h) return { ok: false, rejected: '投递宿主未装配（installSessionCardHost 未被调用）' }
  if (!h.hasSession(sessionId)) return { ok: false, rejected: `会话不存在：${sessionId}` }
  return exclusive(sessionId, () => {
    const card = cloneCard(h.read(sessionId) ?? emptyCard(h.now()))
    const problem = fn(card, h.now())
    if (problem) return { ok: false, rejected: problem, card }
    h.write(sessionId, card)
    return { ok: true, card }
  })
}

/** 手动迁移（面板 / 后续任务卡 UI 用）：blocked 必须带三问，离开 blocked 自动清原因 */
export async function setSessionCardState(
  sessionId: string,
  to: SessionCardState,
  opts: { reason?: BlockedReason; by?: string } = {},
): Promise<CardStateResult> {
  return mutateCard(sessionId, (card, now) => applyState(card, to, now, opts.by || 'manual', opts.reason))
}

/** 每一轮开跑前调一次（不论这一轮是用户发的、排队的还是插队的） */
export async function noteRoundStarted(sessionId: string): Promise<void> {
  await mutateCard(sessionId, (card, now) => {
    if (card.state === 'working') return null
    return applyState(card, 'working', now, 'round')
  })
}

/**
 * 每一轮收尾调一次。判定顺序：
 * ① failed → blocked（自动写三问，报错原文进 stuckAt）；② 还有排队 → 保持 working；
 * ③ completed → done；④ aborted（用户停）→ todo（没做完，也没卡住）。
 */
export async function noteRoundEnded(sessionId: string, input: RoundEndInput): Promise<SessionCard | null> {
  const result = await mutateCard(sessionId, (card, now) => {
    if (input.kind === 'failed') {
      const error = nonEmpty(input.error) || '本轮执行抛出未命名异常'
      return applyState(card, 'blocked', now, 'round-failed', {
        stuckAt: error.slice(0, 300),
        tried: '已按当前提示词与工具链执行到出错位置',
        needUser: '请检查上面的报错，决定重试、换模型或补充输入后再继续',
      })
    }
    if (input.kind === 'aborted') return applyState(card, 'todo', now, 'round-aborted')
    if (host?.hasPendingQueue(sessionId)) return applyState(card, 'working', now, 'round-followup')
    return applyState(card, 'done', now, 'round-completed')
  })
  return result.card ?? null
}

/**
 * 投递入口（唯一）。三种 mode 的判据与副作用都在这一个函数里，调用方不再各判一遍。
 * 拒绝时账一动不动（不写卡、不碰总线/队列），所以同一 id 可以在条件满足后重投。
 */
export async function deliverToSessionCard(req: DeliveryRequest): Promise<DeliveryResult> {
  const h = host
  const sid = nonEmpty(req.sessionId)
  const id = nonEmpty(req.deliveryId)
  const text = String(req.text ?? '')
  if (!h) return reject(req, '投递宿主未装配（installSessionCardHost 未被调用）')
  if (!sid || !id) return reject(req, 'deliveryId / sessionId 不能为空（幂等靠 deliveryId，串行靠 sessionId）')
  if (req.mode !== 'steer' && req.mode !== 'queue' && req.mode !== 'inject') return reject(req, `未知投递档：${String(req.mode)}`)
  if (!text.trim()) return reject(req, '投递正文为空')
  if (!h.hasSession(sid)) return reject(req, `会话不存在：${sid}`)

  return exclusive(sid, async () => {
    const card = cloneCard(h.read(sid) ?? emptyCard(h.now()))
    const seen = card.deliveries.find((d) => d.deliveryId === id)
    if (seen) {
      // 重投：一分副作用都不再触发，只把第一次的结果原样回读
      return { ok: true, duplicate: true, deliveryId: id, mode: seen.mode, effect: seen.effect, state: card.state, card }
    }

    const running = h.isRunning(sid)
    let effect: DeliveryEffect
    let landedAs: string | undefined
    if (req.mode === 'steer') {
      if (!running) return reject(req, 'steer 只进当前正在跑的那一轮：这个会话现在空闲，请改用 queue（等收尾起新一轮）或 inject（只补上下文）', card)
      await h.steer({ id, sessionId: sid, text })
      effect = 'steer_current_round'
    } else if (req.mode === 'queue') {
      if (running) {
        landedAs = await h.enqueue(req.payload ?? {}, sid, text)
        effect = 'queued_next_round'
      } else {
        effect = 'started_new_round'
      }
    } else {
      landedAs = await h.appendContext(sid, id, text)
      effect = 'context_only'
    }

    const now = h.now()
    card.deliveries = [...card.deliveries, { deliveryId: id, mode: req.mode, effect, at: now, ...(landedAs ? { landedAs } : {}) }]
      .slice(-DELIVERY_LEDGER_MAX)
    if (req.mode !== 'inject') {
      const problem = applyState(card, 'working', now, 'delivery')
      if (problem) return reject(req, problem, card)
    }
    card.updatedAt = now
    // 先落卡再起轮：起轮会同步回调 noteRoundStarted，它读到的必须是已带上本次投递账的卡
    h.write(sid, card)
    if (req.mode === 'queue' && !running) {
      await h.startRound({ ...(req.payload ?? {}), port: 'TEXT', value: text, sessionId: sid })
    }
    return { ok: true, deliveryId: id, mode: req.mode, effect, state: card.state, card }
  })
}
