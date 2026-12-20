/**
 * chat-queue-store.ts — 运行中发出的下一条消息（队列）的唯一真相源。
 * ============================================================================
 * 用户 2026-10-25 的口径：「我准备好下一句后可以直接发出去；发出去以后可以手动点『推送』，
 * 或者默认等这一轮跑完自动接上」。两件事需要同一份数据，而且是**界面上看得见**的一份：
 *  - 队列 chip（可删除、可推送）读它；
 *  - App 在本轮收尾时按会话取第一条接上（`takeFirst`）。
 * 所以它不能像从前那样只是 App 里的一个模块数组 —— 那样输入栏画不出来，用户只能靠一条 toast 猜。
 *
 * 三条边界：
 * ① 按会话分桶：A 会话排的话绝不在 B 会话里发出去。
 * ② `pushing` = 已按「推送」、内核还没取走；这一格开着时**不许**再被自动发一遍（会重复）。
 * ③ 载荷原样保存：图片 / 文档 / 技能都靠它，不在这里拆开重拼（重拼就是第二份发送形状）。
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
export interface QueuedChatMessage {
  id: string
  sessionId: string
  /** 给人看的那一句（chip 上显示 / 去重与计量都用它） */
  text: string
  /** 原样的 node-event 载荷（含 images / skillPrompt 等） */
  payload: Record<string, unknown>
  createdAt: number
  pushing: boolean
}

export const useChatQueueStore = defineStore('chatQueue', () => {
  const items = ref<QueuedChatMessage[]>([])
  let seq = 0

  function enqueue(payload: Record<string, unknown>, sessionId: string, text: string): string {
    const id = `cq-${Date.now()}-${++seq}`
    items.value = [...items.value, { id, sessionId, text, payload, createdAt: Date.now(), pushing: false }]
    return id
  }

  function remove(id: string): void {
    items.value = items.value.filter((it) => it.id !== id)
  }

  function setPushing(id: string, on: boolean): void {
    items.value = items.value.map((it) => (it.id === id ? { ...it, pushing: on } : it))
  }

  function listFor(sessionId: string): QueuedChatMessage[] {
    return items.value.filter((it) => it.sessionId === sessionId)
  }

  /** 本轮收尾时接一条（只接一条：它自己会再排队，也不会一次倒出整摞） */
  function takeFirst(sessionId: string): QueuedChatMessage | null {
    const it = items.value.find((x) => x.sessionId === sessionId && !x.pushing)
    if (!it) return null
    items.value = items.value.filter((x) => x.id !== it.id)
    return it
  }

  /** 只在测试/清场时用 */
  function clear(): void {
    items.value = []
  }

  return { items, enqueue, remove, setPushing, listFor, takeFirst, clear }
})
