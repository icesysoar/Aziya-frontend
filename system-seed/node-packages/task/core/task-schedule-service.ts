/**
 * schedule-service.ts — G12 的 tick（定时代跑调度器，对 DSH 的 scheduler tick）。
 * ============================================================================
 * 每轮（默认 60s，1-min 守卫）扫一次盘上 `.aziya/memory-state/schedules.json`，
 * 对 `active && scheduledAt <= 现在` 的每条：
 *   ① 投递（可选回调 `deliver`；本后端**没有**会话卡宿主 —— 会话卡宿主只活在渲染层，
 *      故 `deliver` 缺省/无能力时只是如实记一句「到点，等客户端起回合」，§E 32/33 预期差（架构））；
 *   ② `reschedule`（从这次触发时刻起算下一次；COUNT/UNTIL 无未来 → `active:false`）。
 *
 * 设计：`runScheduleTick` 是同步、可注入的纯 tick（测试直接调，不起定时器）；
 * `startScheduleTick` 只是把它挂上 `setInterval`。`now`/`deliver`/`log` 全注入，
 * 默认值只给生产用，测试注入可控时钟。
 */
import { listSchedules, reschedule, type ScheduleRecord } from './task-schedule-store.ts'
export interface ScheduleTickDeps {
  /** 两轮之间 ms；<1000 会被拉回 1000（1-min 守卫默认 60000） */
  intervalMs?: number
  /** 注入时钟（测试可固定/推进） */
  now?: () => number
  /**
   * 一条到点就回调一次。本侧无会话卡宿主 ⇒ 实现只许「记一条到点」，
   * 不许假装「已把回合投出去」（§1.6：读失败≠没有、投递失败≠没投递）。
   */
  deliver?: (record: ScheduleRecord, info?: { fromTs: number }) => void
  log?: (msg: string) => void
}

const DEFAULT_LOG = (msg: string) => console.info(`[schedule] ${msg}`)

/** 同步跑一轮（无定时器）。返回本轮处理/用尽/投递条数。 */
export function runScheduleTick(deps: ScheduleTickDeps = {}): {
  processed: number
  delivered: number
  exhausted: number
} {
  const tickAt = (deps.now ?? (() => Date.now()))()
  const { ok, list, error } = listSchedules()
  if (!ok) throw new Error(`list 失败：${error ?? ''}`)
  const due = list.filter((r) => r.active && r.scheduledAt <= tickAt)
  let delivered = 0
  let exhausted = 0
  for (const r of due) {
    try {
      deps.deliver?.(r, { fromTs: tickAt })
      delivered += 1
    } catch {
      /* 投递失败不拦 reschedule：下一轮再试，但**不**假装这次投递成功 */
    }
    const res = reschedule(r.id, tickAt)
    if (res.ok && res.done) exhausted += 1
  }
  return { processed: due.length, delivered, exhausted }
}

/** 挂定时器。只起一个 `setInterval`；`stop()` 清掉。异常不炸进程（tick 是后台节拍）。 */
export function startScheduleTick(deps: ScheduleTickDeps = {}): { stop: () => void } {
  const intervalMs = Math.max(1000, deps.intervalMs ?? 60_000)
  const log = deps.log ?? DEFAULT_LOG
  log(`tick 启动（${intervalMs}ms；默认投递=记到点，会话起回合归客户端，§E 32/33）`)
  const timer = setInterval(() => {
    try {
      const r = runScheduleTick(deps)
      if (r.processed) log(`本轮处理 ${r.processed} 条（投递 ${r.delivered} / 用尽 ${r.exhausted}）`)
    } catch (e) {
      log(`tick 本轮异常：${(e as Error)?.message || String(e)}`)
    }
  }, intervalMs)
  return {
    stop: () => clearInterval(timer),
  }
}
