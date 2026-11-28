/**
 * runtime/multi-agent/phone-sessions.ts — 群聊成员的跨轮会话复用（-20）
 * ============================================================================
 * 参考项目：同一 agent + 同一频道共用一个 "phone session"，30 分钟内复用
 * （`lib/conversations/agent-phone-session.ts:20`、`hub/agent-executor.ts:404-423`），
 * 于是成员"记得自己上一轮说过什么"，不会每轮重新自我介绍。
 * 我们此前把 `sessionId: group:<频道>:<成员>` 一路传进引擎，但**没有任何人读它**
 * （只当工具态键），送给模型的永远是 system + 单条 user ⇒ 成员每轮失忆。
 * 本模块补上这个真相源：按 key 存该成员在本频道的近几轮（投给它的话 / 它发出去的话），
 * 由 scheduler 经 `ctx.chatHistory` 交给 LLM调用 节点。
 *
 * 内存态、不落盘：频道消息本身已落盘（channels-store），会话复用只是"少重播上下文"，
 * 重启后从空开始不影响正确性（下一轮重新积累）。
 */

export interface PhoneTurn { role: 'user' | 'assistant'; content: string }

const PHONE_TTL_MS = 30 * 60 * 1000
/** 每个 (频道, 成员) 最多带 12 条往返（≈6 轮），再多就丢头部 —— 上下文窗口有限 */
export const PHONE_MAX_TURNS = 12

interface PhoneEntry { turns: PhoneTurn[]; at: number }

const store = new Map<string, PhoneEntry>()

export function phoneKey(channelName: string, memberId: string): string {
  return `group:${channelName || 'channel'}:${memberId}`
}

/** 过期即弃（返回可继续用的历史；过期则清空并给空数组） */
export function getPhoneHistory(key: string, now: number = Date.now()): PhoneTurn[] {
  const e = store.get(key)
  if (!e) return []
  if (now - e.at > PHONE_TTL_MS) {
    store.delete(key)
    return []
  }
  return e.turns.slice()
}

function push(key: string, turn: PhoneTurn, now: number): void {
  if (!turn.content) return
  const e = store.get(key) || { turns: [], at: now }
  e.turns.push(turn)
  if (e.turns.length > PHONE_MAX_TURNS) e.turns.splice(0, e.turns.length - PHONE_MAX_TURNS)
  e.at = now
  store.set(key, e)
}

/** 本轮投给该成员的消息（它在群里读到的那一批）→ 记成 user 角色 */
export function appendPhoneUser(key: string, text: string, now: number = Date.now()): void {
  push(key, { role: 'user', content: String(text || '').trim() }, now)
}

/** 该成员本轮经 channel_reply 真正发出去的正文 → 记成 assistant 角色 */
export function appendPhoneAssistant(key: string, text: string, now: number = Date.now()): void {
  push(key, { role: 'assistant', content: String(text || '').trim() }, now)
}

/** 频道改名/删除/成员被移出时清掉，避免脏历史继续影响发言 */

/**
 * 上面那条承诺了「频道改名/删除时清掉」，但**全仓零生产者**（只有单测在调）——
 * 也就是说这个模块的跨轮记忆从来没有随频道生命周期走过一次。下面两个函数就是那条
 * 承诺的实现，由 routes-channels 的删除/改名两处接上（同批）。
 * 键形状只有一个生产者（`phoneKey`），所以前缀匹配就是精确匹配。
 */
function phoneKeysOfChannel(channelName: string): string[] {
  const prefix = `group:${channelName || 'channel'}:`
  return [...store.keys()].filter((k) => k.startsWith(prefix))
}

/** 频道被删除 ⇒ 它在每位成员那里的通话记录一起消失 */
export function dropChannelPhones(channelName: string): number {
  const keys = phoneKeysOfChannel(channelName)
  for (const k of keys) store.delete(k)
  return keys.length
}

/**
 * P1①（复刻 IcesyAgent cleanupAgentFromChannels 的善后）：助手被删除 ⇒ 它在**所有**
 * 频道的通话记录一起消失。不清的后果：同一 id 重新建号后，第一轮发言就带着上一世
 * 「别人的」通话记忆（键形状 group:<频道>:<成员>，成员段是最后一段，尾段匹配即精确）。
 */
export function dropMemberPhones(memberId: string): number {
  const suffix = `:${memberId}`
  const keys = [...store.keys()].filter((k) => k.startsWith('group:') && k.endsWith(suffix))
  for (const k of keys) store.delete(k)
  return keys.length
}

/** 频道改名 ⇒ 记录跟着搬（不搬就等于清空：成员会突然忘掉自己上一轮说过什么） */
export function renameChannelPhones(oldName: string, newName: string): number {
  if (!oldName || !newName || oldName === newName) return 0
  const keys = phoneKeysOfChannel(oldName)
  for (const k of keys) {
    const member = k.slice(`group:${oldName}:`.length)
    const e = store.get(k)
    if (!e) continue
    store.delete(k)
    store.set(phoneKey(newName, member), e)
  }
  return keys.length
}

export function resetAllPhones(): void {
  store.clear()
}

/** 单测/排障用快照（键 → 轮数） */
export function phoneSnapshot(): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, e] of store) out[k] = e.turns.length
  return out
}
