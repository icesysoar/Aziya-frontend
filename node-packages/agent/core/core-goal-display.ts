/**
 * goal-display.ts — 目标的显示判据（对话板横幅与输入栏管理浮层共用一份）
 * ============================================================================
 * 为什么单提一支：状态中文、回合口径、默认上限三样在两个板块各写一份必然漂。
 * 本文件零依赖，**不能** import `runtime/agent/goal-store.ts` —— 那份顶层 import fs，
 * 进前端打包图会把 Node 模块带进渲染层。引擎那侧的默认上限反过来从这里取。
 */
export interface GoalReading {
  id?: string
  objective: string
  status: string
  turnsUsed: number
  maxTurns?: number
  timeUsedSeconds: number
}

/**
 * 引擎硬上限默认值；goal-store 的 GOAL_HARD_TURN_LIMIT_DEFAULT 从这里取。
 * 参照物 bundle `Act` 是 100，本仓 2026-11-07 抬到 **256**：对齐 DSH 的 `maxGoalRounds=256`
 * （`packages/goal/goal/src/index.ts:240,251`）。token / 墙钟保险丝不在这条线上，各自照旧生效。
 */
export const GOAL_TURN_LIMIT_FALLBACK = 256

/**
 * 目标的**默认回合预算** = 20（参照物设置里那一格：默认 20，可选 5/10/15/20/50/100）。
 * 三条入口共用这一个数：输入栏那两颗（口令与面板）、**批准计划顺手立起来的那一笔**。
 * 只此一处定义 —— 界面上写死一份、引擎里再写死一份，两处迟早漂成"从面板立 20、批完计划变 100"。
 * 它和上面的 `GOAL_TURN_LIMIT_FALLBACK` 是两件事：那个是**硬上限默认**（没显式给预算时引擎兜底的上限口径），
 * 这个是**人建立目标时给的预算**。
 */
export const GOAL_UI_TURNS_DEFAULT = 20

export function goalTurnLimitOf(g: { maxTurns?: number } | null | undefined): number {
  const n = Number(g?.maxTurns)
  return Number.isSafeInteger(n) && n > 0 ? n : GOAL_TURN_LIMIT_FALLBACK
}

export function goalTurnsTextOf(g: { turnsUsed: number; maxTurns?: number } | null | undefined): string {
  if (!g) return ''
  return `${Math.max(0, Number(g.turnsUsed) || 0)}/${goalTurnLimitOf(g)} 回合`
}

const GOAL_STATUS_LABELS: Record<string, string> = {
  // 措辞现读本机 Qoder CN 0.4.11 的 chatSession.goal.*（目标条那一格的状态词就是这句话，
  // 不是「进行中」那种引擎口径 —— 屏上说的是这件事，不是那个枚举）
  active: '目标',
  paused: '已暂停的目标',
  blocked: '已阻塞的目标',
  usage_limited: '用量受限的目标',
  budget_limited: '预算受限的目标',
  complete: '已完成的目标',
}

/**
 * 时长那一格（照参照物的 $42）：秒 → `5小时1分31秒` / `1分31秒` / `31秒`。
 * 只在天/分/秒三档里挑最靠上的那一档说，不足一分钟也报秒 —— 不折成「41s」那种工程口径。
 */
export function goalElapsedTextOf(totalSeconds: number): string {
  const i = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const h = Math.floor(i / 3600)
  const m = Math.floor((i % 3600) / 60)
  const s = i % 60
  if (h > 0) return `${h}小时${m}分${s}秒`
  if (m > 0) return `${m}分${s}秒`
  return `${s}秒`
}

/** 名单外**原样返回**：不认识的值不折进任何结论（与 jobs-view 的 jobStatusTextOf 同一条纪律） */
export function goalStatusTextOf(status: string): string {
  const s = String(status || '').trim()
  return GOAL_STATUS_LABELS[s] || s
}
