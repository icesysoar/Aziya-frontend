/**
 * agent-activity.ts — 「这一轮此刻在不在跑」的唯一判据（会话列表的转圈、过程头「正在执行中」共读）
 * 用户 2026-10-23：会话列表必须能看出哪一条正在干活。三条都算「在跑」，缺一条就会漏：
 *  ① `streaming`：我们自己的回合（正文还在流）；
 *  ② 有 `running`/`preparing` 的工具：**接管上报的过程不走流式**，只看 ① 会把接管那一轮说成做完；
 *  ③ `takeover.working`：租约侧标的「这一回合有人在替她做」（收口前那一小段只有这个标记）。
 * 判据只在这一处 —— 侧栏、过程折叠头、秒表都读它，别各写一份。
 */
export type ActivityMessage = {
  streaming?: boolean
  toolCalls?: unknown
  trajectory?: unknown
  takeover?: { working?: boolean }
} | null | undefined

const isRunning = (c: any): boolean => !!c && (c.status === 'running' || c.status === 'preparing')

/** 这一条消息里还有没有在跑的工具（running / preparing），含逐轮轨迹里的那一批 */
export function hasRunningTool(m: ActivityMessage): boolean {
  const traj = Array.isArray(m?.trajectory) ? (m!.trajectory as any[]) : []
  for (const t of traj) if (Array.isArray(t?.toolCalls) && t.toolCalls.some(isRunning)) return true
  const flat = Array.isArray(m?.toolCalls) ? (m!.toolCalls as any[]) : []
  return flat.some(isRunning)
}

/** 在跑的那几件里最早的 `startedAt`（毫秒）；没有就 0（秒数从"这一件开始跑"算起最准） */
export function runningSince(m: ActivityMessage): number {
  const at = (c: any): number => (isRunning(c) && Number.isFinite(Number(c.startedAt)) ? Number(c.startedAt) : 0)
  const traj = Array.isArray(m?.trajectory) ? (m!.trajectory as any[]) : []
  const cand: number[] = []
  for (const t of traj) for (const c of (Array.isArray(t?.toolCalls) ? t.toolCalls : [])) cand.push(at(c))
  for (const c of (Array.isArray(m?.toolCalls) ? (m!.toolCalls as any[]) : [])) cand.push(at(c))
  const live = cand.filter((n) => n > 0)
  return live.length ? Math.min(...live) : 0
}

/** 这一条消息是不是"正在跑"（流式 / 有工具在跑 / 接管侧标了 working） */
export function isTurnLive(m: ActivityMessage): boolean {
  if (!m) return false
  return m.streaming === true || m.takeover?.working === true || hasRunningTool(m)
}

/**
 * 这个会话此刻有没有在跑的回合（侧栏那一枚呼吸点读它）。
 * **只看最后一条** —— 历史里留着 streaming/running 的那些是上一个进程崩/关掉时没清掉的陈旧标记
 * （2026-10-23 实测：19 个会话里 10 个都带着），按"任何一条"判会让整列都闪。
 */
export function isSessionLive(s: { messages?: unknown } | null | undefined): boolean {
  const list = Array.isArray(s?.messages) ? (s!.messages as any[]) : []
  return list.length ? isTurnLive(list[list.length - 1]) : false
}
