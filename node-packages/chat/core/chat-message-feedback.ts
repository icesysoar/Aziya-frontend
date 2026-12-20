/**
 * message-feedback.ts — 单条回复的赞/踩要**留得住**（吸收 DSH `feedback/message-feedback`）
 * 参照物的形状：`{messageId, rating, note?, category?, createdAt, updatedAt}`，log-only，
 * **绝不进模型历史**，删一条不抹掉前面那一条。我们此前那一格住在 `chat-dialog/Board.vue` 的
 * 组件 `ref` 里、按**消息下标**记账 ⇒ 刷新就没了；而压缩或删消息会把下标整体前移，
 * 那个赞会静默挪到别人身上（同一条记录说了一句谁都没说过的话）。
 * 按 id 记 + 落到会话文档，才是同一件事。并发那一头不复做一份 CAS：会话文档已有乐观锁 `version`。
 */

export type MessageRating = 'positive' | 'negative'

export interface MessageFeedbackItem {
  messageId: string
  rating: MessageRating
  createdAt: number
  updatedAt: number
  /** 取消不等于抹掉：留一行 removedAt，前面那次评过什么仍然看得见 */
  removedAt?: number
}

/** 当前有效的那一格读数（被取消过的不算） */
export function ratingOf(list: readonly MessageFeedbackItem[] | undefined, messageId: string): MessageRating | null {
  if (!messageId) return null
  for (let i = (list?.length || 0) - 1; i >= 0; i--) {
    const it = list![i]
    if (it.messageId !== messageId || it.removedAt) continue
    return it.rating
  }
  return null
}

function sameShape(a: MessageFeedbackItem, b: MessageFeedbackItem): boolean {
  return a.rating === b.rating
}

/**
 * 记一票。同一条消息同一评分 ⇒ `changed:false` 且**原数组原样交回**
 * （参照物那句"no-op 匹配不追加事件"—— 重复点一下不该多出一行，也不该推 updatedAt）。
 * DSH 那一格还带 note/category，我们屏上没有追问理由的那一步 ⇒ 不预先造没人写的字段，
 * 等有生产者再加（半成品字段比缺字段更坏：读的人以为它在被写）。
 */
export function putFeedback(
  list: readonly MessageFeedbackItem[],
  inp: { messageId: string; rating: MessageRating; now: number },
): { items: MessageFeedbackItem[]; changed: boolean } {
  if (!inp.messageId) return { items: [...list], changed: false }
  // 一条消息只有**一格**当前评价（参照物也是按 messageId 那份条目改，不是每点一次追一行）；
  // 已取消的那一行要能复活并保留它自己的 createdAt —— 否则同一 id 攒出两行，读数就得猜哪行算。
  let idx = -1
  for (let i = list.length - 1; i >= 0; i--) if (list[i].messageId === inp.messageId) { idx = i; break }
  const draft: MessageFeedbackItem = {
    messageId: inp.messageId,
    rating: inp.rating,
    createdAt: idx >= 0 ? list[idx].createdAt : inp.now,
    updatedAt: inp.now,
  }
  if (idx >= 0 && !list[idx].removedAt && sameShape(list[idx], draft)) return { items: [...list], changed: false }
  if (idx >= 0) {
    const next = [...list]
    next[idx] = draft
    return { items: next, changed: true }
  }
  return { items: [...list, draft], changed: true }
}

/** 取消那一票（互斥切换与再点一次都走这里）；没有有效票时是 no-op。 */
export function removeFeedback(
  list: readonly MessageFeedbackItem[],
  messageId: string,
  now: number,
): { items: MessageFeedbackItem[]; changed: boolean } {
  const idx = list.findIndex((it) => it.messageId === messageId && !it.removedAt)
  if (idx < 0) return { items: [...list], changed: false }
  const next = [...list]
  next[idx] = { ...next[idx], removedAt: now }
  return { items: next, changed: true }
}
