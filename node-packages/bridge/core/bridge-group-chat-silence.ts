/**
 * group-chat-silence.ts — 「这一群安静下来了」的那一句解释（纯函数，可单测）
 * ============================================================================
 * 病：ticker 的三类事件（本轮预算用满 / 私聊跳数收口 / 某成员这轮生成出错）后端一直在记，
 * `GET /api/channels/ticker/events` 也一直回，但前端类型里只取了 `snapshot` ——
 * 于是屏上的表现是**集体沉默零解释**：用户只看到"没人说话"，分不清是"她在排队"、
 * "预算用满了要等回血"，还是"她刚才那轮坏了"。宪法 §1.6 的反面正是这一形。
 *
 * 三条口径（写给下一个改这里的人）：
 * ① 只给"没在跑"的时候用：正在送达那一行优先（进度比解释更该占这一行），
 *    所以调用方是 `if (running) 进度 else 本函数`，而不是在本函数里判优先级；
 * ② 过期事件不提（TICKER_NOTE_TTL_MS）：内存环留 50 条，不封顶就会在半小时后
 *    还在说"刚才那轮坏了"，那是拿历史冒充现况；
 * ③ 措辞里带**下一步**：光说"预算用满"等于让人去翻代码；说清"静一小会儿会自动回血、
 *    或把轮次上限调高"才是能照着做的句子。
 */

export interface TickerEventLike {
  type: string
  channel: string
  at: number
  detail?: Record<string, unknown>
}

/** 超过这个时刻的事件不再上屏（内存环是 50 条历史，不是现况） */
export const TICKER_NOTE_TTL_MS = 3 * 60_000

/**
 * 成员这一轮的落点 → 屏上那一格的话。措辞单点在这里（与进度行同一族），
 * 界面只负责挑，不许在组件里再写一份对照表。
 * 返回 '' = 没有这一档（调用方回落到"空闲"，而不是硬编一句状态）。
 */
export function memberOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'replied': return '刚回了话'
    case 'passed': return '看了，这轮她弃权'
    case 'silent': return '这轮没叫她说话'
    case 'failed': return '这轮没跑成'
    // 负载闸拒派 ≠ 她坏了：机器忙，这一轮先缓（不落降级气泡，是拖延不是失败）
    case 'deferred': return '机器忙，这轮先缓了一下'
    default: return ''
  }
}

const num = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * 取这一频道最近一条"值得解释"的事件，翻成一行话；没有就说''（调用方那行不出现）。
 * 注意只认这四种 type：新增事件种类要同时想清楚"用户看得见有什么用"，
 * 不然就是往那一行倒日志。
 */
export function tickerSilenceNote(
  channel: string,
  events: TickerEventLike[] | undefined,
  nowMs = Date.now(),
): string {
  if (!Array.isArray(events) || !events.length) return ''
  const mine = events
    .filter((e) => e && e.channel === channel)
    .filter((e) => ['guard_limit', 'dm_hops_capped', 'dm_paced', 'generate_error', 'degrade_repeat'].includes(String(e.type)))
    // 双向卡：太旧不提（历史冒充现况），"来自未来"的也不提（时钟跳/传错 nowMs 时不许常驻）
    .filter((e) => Number(e.at || 0) <= nowMs && nowMs - Number(e.at || 0) <= TICKER_NOTE_TTL_MS)
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
  const e = mine[0]
  if (!e) return ''
  const d = e.detail || {}
  if (e.type === 'guard_limit') {
    const checks = num(d.checks)
    const limit = num(d.limit)
    return `这一串的轮次预算已用满${checks != null && limit != null ? `（${checks}/${limit} 次）` : ''}：先停一停，静一小会儿会自动回血；要一直开着就把「轮次上限」调高。`
  }
  if (e.type === 'dm_hops_capped') {
    const hops = num(d.hops)
    return `私聊里两位已连说${hops != null ? ` ${hops} 轮` : ''}，先收口不打扰她们——你开口就会继续。`
  }
  if (e.type === 'dm_paced') {
    const wait = num(d.waitMs)
    return `私聊里两条回话之间要隔一会儿（还差${wait != null ? ` 约 ${Math.ceil(wait / 1000)} 秒` : '一点时间'}）再说 —— 不是不接，是给她俩留口气，也免得把提供方那一分钟的额度一次吃光。`
  }
  if (e.type === 'degrade_repeat') {
    const n = num(d.suppressed)
    return `同一个错这一轮又碰上${n != null ? ` ${n} 次` : '几次'}，只在上面贴了一条：那一位提供方此刻答不了，先把它那一侧救活。`
  }
  // 负载闸拒派（ticker 打的标记）：机器忙 ≠ 她坏了。芯片那一档同口径（见 memberOutcomeLabel）
  if (d.deferred === true) {
    const who = String(d.memberId || '某位成员')
    return `机器忙：${who} 这一轮先缓了一下（书签没推进，下一轮会重投这批）—— 这不是她坏了，等机器空下来就好。`
  }
  const who = String(d.memberId || '某位成员')
  const reason = String(d.error || '').slice(0, 120)
  return `${who} 这一轮没跑成${reason ? `：${reason}` : ''}（她的书签没推进，下一轮会重投这批）。`
}
