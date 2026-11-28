/**
 * steering-bus.ts — 「推送」这一条路的内存信箱：把用户在**这一轮还在跑**时按下推送的那句话，
 * 交给内核在**下一轮 LLM 请求之前**作为一条 user 消息灌进去（对齐 dsh 的 steer 语义）。
 * ============================================================================
 * 为什么不是直接调 runNodeSubgraph 再跑一轮：那会等整轮结束（用户按的是「现在就说」）；
 * 也不是 abort 后重来：那会把已经跑完的工具与说过的话作废。
 * 内核每一轮开头本来就会拉工作区指令 / 后台任务通知（instruction-bus / job-notice-bus 两条同形），
 * 这一格是第三条：**只有当前正在跑的那一轮能取到它**，取走即空（不重复灌）。
 *
 * 边界三条：
 * ① 按会话分桶：A 会话里推的话绝不进 B 会话的下一轮。
 * ② 只交给内核一次：`take` 即清；没人取（那一轮已经结束）由宿主在收尾时退回队列。
 * ③ 只运正文：带图/带文档的那一条不支持「插话」（模型那一轮的用户消息形状已经定了），
 *    界面会把「推送」在那种条目上收起来，而不是悄悄只发正文。
 */

export interface SteeringItem {
  /** 队列条目的 id（宿主据此把那一枚 chip 从队列里摘掉） */
  id: string
  sessionId: string
  text: string
}

const queues = new Map<string, SteeringItem[]>()

/** 用户按下「推送」⇒ 进信箱，等内核下一轮开头取走 */
export function pushSteering(item: SteeringItem): void {
  if (!item.text.trim()) return
  const list = queues.get(item.sessionId) || []
  list.push({ ...item })
  queues.set(item.sessionId, list)
}

/** 内核每一轮开头调用：取走这 个会话全部的插话（取走即清） */
export function takeSteering(sessionId: string | undefined): SteeringItem[] {
  const key = String(sessionId || '')
  if (!key) return []
  const list = queues.get(key) || []
  if (!list.length) return []
  queues.delete(key)
  return list
}

/** 收尾兜底：这一轮没轮到的插话退回宿主（它们会在本轮结束后作为下一条消息发出） */
export function drainSteering(sessionId: string | undefined): SteeringItem[] {
  return takeSteering(sessionId)
}

/** 测试与自检用 */
export function __resetSteering(): void {
  queues.clear()
}
