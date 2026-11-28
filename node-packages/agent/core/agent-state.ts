/**
 * agent-state.ts — 会话级目标/清单管理器的**唯一**取用处
 * ============================================================================
 * 为什么要一张表而不是每次 new：目标与清单都是**跨轮**状态，而每一轮重新 new 一份
 * 就等于每轮都从盘上重读并重算 —— 模型刚 create_goal 完、下一轮的提醒就查不到它。
 * 这张表按 sessionId 复用同一个实例，内存态才是那一份"此刻的账"，盘上是它的持久化副本。
 *
 * 三个消费者必须拿同一个实例：工具执行侧（goal-tools / task-list-tools）、
 * 循环侧的每轮提醒注入（agent-loop）、界面读数侧（routes-agent-state）。
 */

import { GoalManager } from '../../agent/core/core-goal-store.ts'
import { TaskStore, type TaskNudgeCounters } from '../../session/core/session-task-store.ts'
import { getPlanManager } from '../../task/core/task-plan-store.ts'
const goalManagers = new Map<string, GoalManager>()
const taskStores = new Map<string, TaskStore>()

/**
 * 注册表的上限（资源管控）。一开场就聊几十个会话、或桌面端连着开几天，
 * 这三张表按会话只增不减 ⇒ 内存跟着会话数一路长，而没有任何一条读数在报它。
 *
 * 淘汰为什么安全：两台引擎都是**写穿**的 —— `GoalManager.setGoal` 每次都落盘，
 * `TaskStore` 一张卡一个文件；读取侧默认 `refresh({fresh:true})` 或首次装载会重读盘。
 * 所以被淘汰的那个会话下次再取到的是**同一本账**，只是换了一个实例。
 *
 * ⚠ 唯一真的会重置的是「催更计数器」：它只有内存态（没落盘）。被挤掉之后那个会话的
 *   回合数从 0 起 ⇒ 代价是那条「该更新清单了」的提醒晚几个回合才再来一次，
 *   不是丢任何数据。上限取 64：一个进程里同时在用的会话远不到这个数。
 */
export const SESSION_CACHE_MAX = 64

/** 取用即刷新位次；超过上限就从最久没被取用的那一头挤掉 */
function keepRecent<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > SESSION_CACHE_MAX) {
    const oldest = map.keys().next()
    if (oldest.done) break
    map.delete(oldest.value)
  }
}

/** 三张表现各有几个会话（给锁与读数用；不参与任何判定） */
export function agentStateCacheSizes(): { goals: number; tasks: number; nudges: number } {
  return { goals: goalManagers.size, tasks: taskStores.size, nudges: nudgeCounters.size }
}

export function getGoalManager(sessionId?: string): GoalManager {
  const key = sessionId || 'default'
  const m = goalManagers.get(key) || new GoalManager(key)
  keepRecent(goalManagers, key, m)
  return m
}

export function getTaskStore(sessionId?: string): TaskStore {
  const key = sessionId || 'default'
  const s = taskStores.get(key) || new TaskStore(key)
  keepRecent(taskStores, key, s)
  return s
}

/**
 * 计划模式那一格的状态机（2026-10-10 ）。
 * 注册表**住在 `plan-store.ts` 里**而不是这张表里，所以这里只是一条 re-export：
 * 同一个 Map 造两份 ⇒ 同一个会话就有两个 PlanStateManager，而「这一轮到底在不在计划模式」
 * 恰恰是那种两个答案会真的分开的状态（工具侧读一份、循环侧改另一份，界面上看着都对）。
 * 名字放在这张表里是因为三个消费者都从这儿取（工具执行侧 / 循环侧的每回合附属件 / 界面读数）。
 */
export { getPlanManager }

// 「计划」催更计数器的**形状**住在 `task-store.ts`（判据与推进函数都在那儿，一处一份）。
// 这里只存"每个会话当前数到几"这一份内存态。
// 为什么挂在注册表而不是循环里的一份局部变量：那两个计数器是**跨回合**累计的
// （`turnsSinceLastUpdate` 数的是"离上次动清单过了几个回合"）。放在一次 run 的局部变量里
// 就是每发一条消息都从 0 起数 ⇒ 那条提醒永远不会出现，而那正是它唯一的用途。
const nudgeCounters = new Map<string, TaskNudgeCounters>()

export function getTaskNudgeCounters(sessionId?: string): Partial<TaskNudgeCounters> {
  return nudgeCounters.get(sessionId || 'default') || {}
}

export function setTaskNudgeCounters(sessionId: string | undefined, next: TaskNudgeCounters): void {
  keepRecent(nudgeCounters, sessionId || 'default', next)
}
