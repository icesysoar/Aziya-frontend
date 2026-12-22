// loop-protocol.ts — 决策循环通用协议（回合/判停/中断/预算）：图引擎循环节点与 Agent 决策层共用一份语义
export type LoopProtocolAction = 'turn_start' | 'goal_check' | 'goal_tick' | 'stop_check' | 'interrupt'
export type LoopStopReason = 'done' | 'budget' | 'interrupt' | 'timeout'

export interface LoopBudget {
  maxIterations: number
  maxMs?: number
}

export interface LoopState {
  goal: string
  iteration: number
  iterations: number
  startedAt: number
  stopReason: LoopStopReason | null
}

export interface LoopTurnContext {
  iteration: number
  goal: string
  previous: Record<string, unknown> | null
  signal?: AbortSignal | null
}

export type LoopStopVerdict = boolean | { stop?: boolean; reason?: LoopStopReason } | null | undefined

export interface LoopProtocolOptions {
  goal?: string
  budget: LoopBudget | number
  signal?: AbortSignal | null
  isInterrupted?: () => boolean
  onAction?: (action: LoopProtocolAction, state: LoopState, detail?: Record<string, unknown>) => void
  runTurn: (turn: LoopTurnContext) => Promise<Record<string, unknown> | null | undefined>
  checkStop?: (turn: { iteration: number; output: Record<string, unknown>; state: LoopState }) => LoopStopVerdict | Promise<LoopStopVerdict>
  now?: () => number
}

export interface LoopProtocolResult {
  outputs: Record<string, unknown>
  iterations: number
  stopReason: LoopStopReason
  history: Array<{ iteration: number; output: Record<string, unknown> }>
}

export function normalizeLoopBudget(budget: LoopBudget | number | undefined): LoopBudget {
  if (typeof budget === 'number') return { maxIterations: Math.max(1, Math.floor(budget) || 1) }
  const maxIterations = Math.max(1, Math.floor(Number(budget?.maxIterations) || 1))
  const maxMs = Number(budget?.maxMs) > 0 ? Number(budget?.maxMs) : undefined
  return { maxIterations, ...(maxMs ? { maxMs } : {}) }
}

// 中断判据：AbortSignal 或调用方注入的 isInterrupted 任一命中即中断
export function isLoopInterrupted(signal?: AbortSignal | null, isInterrupted?: () => boolean): boolean {
  if (signal?.aborted) return true
  try { return !!isInterrupted?.() } catch { return false }
}

// 决策循环主协议：最多 maxIterations 轮；每轮 turn → stop_check → goal_check/goal_tick；可中断、可超时
export async function runDecisionLoop(options: LoopProtocolOptions): Promise<LoopProtocolResult> {
  const now = options.now || (() => Date.now())
  const budget = normalizeLoopBudget(options.budget)
  const goal = String(options.goal ?? '')
  const state: LoopState = { goal, iteration: -1, iterations: 0, startedAt: now(), stopReason: null }
  const history: LoopProtocolResult['history'] = []
  const emit = (action: LoopProtocolAction, detail?: Record<string, unknown>): void => {
    try { options.onAction?.(action, { ...state }, detail) } catch { /* 回调异常不影响循环 */ }
  }
  let outputs: Record<string, unknown> = {}
  for (let index = 0; index < budget.maxIterations; index += 1) {
    if (isLoopInterrupted(options.signal, options.isInterrupted)) { state.stopReason = 'interrupt'; emit('interrupt'); break }
    if (budget.maxMs && now() - state.startedAt >= budget.maxMs) { state.stopReason = 'timeout'; break }
    state.iteration = index
    emit('turn_start', { index })
    let rawTurn: Record<string, unknown> | null | undefined
    try {
      rawTurn = await options.runTurn({
        iteration: index,
        goal,
        previous: history.length ? history[history.length - 1].output : null,
        signal: options.signal,
      })
    } catch (err) {
      if (options.signal?.aborted || (err as { name?: string } | null)?.name === 'AbortError') {
        state.stopReason = 'interrupt'
        emit('interrupt', { error: String((err as Error | undefined)?.message || err) })
        break
      }
      throw err
    }
    outputs = rawTurn && typeof rawTurn === 'object' ? rawTurn : {}
    state.iterations += 1
    history.push({ iteration: index, output: outputs })
    emit('stop_check', { iteration: index })
    const verdict = await options.checkStop?.({ iteration: index, output: outputs, state })
    if (verdict === true) { state.stopReason = 'done'; break }
    if (verdict && typeof verdict === 'object' && verdict.stop) { state.stopReason = verdict.reason || 'done'; break }
    if (isLoopInterrupted(options.signal, options.isInterrupted)) { state.stopReason = 'interrupt'; emit('interrupt'); break }
    if (budget.maxMs && now() - state.startedAt >= budget.maxMs) { state.stopReason = 'timeout'; break }
    emit('goal_check', { iteration: index })
    emit('goal_tick', { iteration: index })
  }
  if (!state.stopReason) state.stopReason = 'budget'
  state.iteration = state.iterations
  return { outputs, iterations: state.iterations, stopReason: state.stopReason, history }
}
