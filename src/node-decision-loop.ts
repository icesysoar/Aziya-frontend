// node-decision-loop.ts — 「决策循环」节点执行器：子图=回合体，按 loop-protocol 判停/预算/中断
import { runContainerSubgraph } from './node-subgraph-run.ts'
import { runDecisionLoop } from './loop-protocol.ts'
import type { LoopProtocolAction, LoopStopVerdict } from './loop-protocol.ts'

export const DECISION_LOOP_TYPE = '决策循环'

// 结构判据：节点 data 或节点定义声明 loopProtocol=decision（不按型号特判）
export function isDecisionLoopNode(node: unknown, def?: unknown): boolean {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (data?.loopProtocol === 'decision') return true
  return !!def && typeof def === 'object' && (def as Record<string, unknown>).loopProtocol === 'decision'
}

// 判停判据从回合体输出读：DONE/STOP 真值或 decision=stop/done/exit
export function readLoopStopVerdict(outputs: Record<string, unknown> | null | undefined): LoopStopVerdict {
  if (!outputs || typeof outputs !== 'object') return { stop: false }
  for (const key of ['DONE', 'STOP', 'done', 'stop']) {
    if (outputs[key] === true || outputs[key] === 'true') {
      const reason = outputs.stopReason ?? outputs.STOP_REASON
      return { stop: true, reason: typeof reason === 'string' && /^(done|budget|interrupt|timeout)$/.test(reason) ? reason as never : 'done' }
    }
  }
  const decision = outputs.decision ?? outputs.DECISION
  if (typeof decision === 'string' && ['stop', 'done', 'exit'].includes(decision.trim().toLowerCase())) return { stop: true, reason: 'done' }
  return { stop: false }
}

interface DecisionLoopCtx {
  __currentNode?: { data?: Record<string, unknown> }
  signal?: AbortSignal | null
  log?: (m: string) => void
  warn?: (m: string) => void
}

// 决策循环节点执行器：签名与引擎执行器一致 (inputs, widgetValues, ctx)
export async function runDecisionLoopNode(
  inputs: Record<string, unknown> | null | undefined,
  widgetValues: Record<string, unknown> | null | undefined,
  ctx: DecisionLoopCtx | null | undefined,
): Promise<Record<string, unknown>> {
  const vals = (inputs || {}) as Record<string, unknown>
  const wv = (widgetValues || {}) as Record<string, unknown>
  const sub = ctx?.__currentNode?.data?.subgraph
  if (!sub || typeof sub !== 'object' || Array.isArray(sub)) throw new Error('决策循环：缺少子图内容（data.subgraph）')
  const goal = String(wv.goal ?? vals.GOAL ?? vals.goal ?? '')
  const maxIterations = Math.max(1, Math.floor(Number(wv.maxIterations ?? vals.maxIterations ?? wv.count ?? 3) || 3))
  const maxMs = Number(wv.maxMs ?? wv.budgetMs ?? 0)
  const interrupted = (): boolean => vals.INTERRUPT === true || vals.INTERRUPT === 'true' || vals.interrupt === true
  const actions: LoopProtocolAction[] = []
  const result = await runDecisionLoop({
    goal,
    budget: { maxIterations, ...(maxMs > 0 ? { maxMs } : {}) },
    signal: ctx?.signal || null,
    isInterrupted: interrupted,
    onAction: (action) => { actions.push(action); ctx?.log?.(`[决策循环] ${action}`) },
    runTurn: async ({ iteration, previous }) => {
      const prevOut = previous && typeof previous === 'object' && 'OUT' in previous ? previous.OUT : previous
      const seed = {
        ...vals,
        IN: previous ? prevOut : vals.IN,
        i: iteration,
        INDEX: iteration,
        ITERATION: iteration,
        GOAL: goal,
      }
      const res = await runContainerSubgraph(seed, wv, ctx as never)
      return (res || {}) as Record<string, unknown>
    },
    checkStop: ({ output }) => readLoopStopVerdict(output),
  })
  ctx?.log?.(`[决策循环] 结束：${result.iterations} 轮，原因=${result.stopReason}`)
  return {
    OUT: result.outputs && 'OUT' in result.outputs ? result.outputs.OUT : (result.outputs || null),
    iterations: result.iterations,
    stopReason: result.stopReason,
    stopped: result.stopReason !== 'budget',
    actions,
  }
}
