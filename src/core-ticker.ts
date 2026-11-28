// @ts-nocheck
// -1 (MS-4 S1) · 群聊 ticker 调度内核 —— bookmark 增量投递
// ============================================================================
// 移植 IcesyAgent channel-ticker 的「调度灵魂」（协议对齐，不搬代码）：
//   ① per-member bookmark：成员被唤醒时只投递「其上次已读之后」的未读增量（旁观记忆），
//      而非全量历史投影；投递窗口 ≤deliveryLimit 条，超出取最新并记 droppedUnreadCount。
//   ② 送达滑动窗口合并：windowMs 内连续到达的多条消息合并为一轮唤醒，
//      每成员每轮只收到一次投递（不重复投递）。
//   ③ bookmark 推进纪律：仅「显式决策」推进——回复了才推进；
//      generate 返回 null（@未指向的静默跳过）或抛错（=abort 语义）不推进，下轮重投不丢。
//   ④ guard limit 防失控：单条活动链的唤醒轮数上限 = max(1,成员数)×guardLimitPerMember，
//      超限触发 `guard_limit` 事件告警并拒后续轮；链静默 quietMs 后预算回血。
//      （默认 12/成员 对齐 IcesyAgent DEFAULT_AGENT_PHONE_GUARD_LIMIT_PER_MEMBER；
//       设置面存取归 S7 频道设置组，ticker 消费——本卡先以默认值运行。）
//
// 设计约束：本模块**无 IO、时钟可注入**——generate（成员应答）与 now（毫秒时钟）由宿主注入，
// mock 后端注入 createTickerGenerate（S10 起成员应答 = 引擎节点图一次执行），
// 单测注入 fake 完成「谁被投递/何时投递」的调度级断言。

import type { ChannelMessage } from './core-context.ts'
import { isLoadGateRefusal } from './core-load-gate.ts'
/** 调度侧消费的最小频道视图（与 mock 内存对象结构一致） */
/** 私聊里两位助手最多连说几轮就收口（等人开口才重新计数）—— 参照物 dm-router 的 MAX_ROUNDS 那一格 */
export const DM_MAX_HOPS = 3
/**
 * 同一对私聊里，两条助手回话之间至少隔多久 —— 参照物那一半没吸收的 `COOLDOWN_MS`
 * （`hub/dm-router.ts:52`，它每次回话后给反方向打点再交换角色）。只有跳数上限时两位助手是
 * **立刻**互相回话：2026-10-24 实测那一位提供方 6 发里 4 发 429，互喂正是最快把分钟配额
 * 烧光、把私聊变成一串降级气泡的形状。这是"慢一点"，不是"不回了"：到点自动续上。
 */
export const DM_PACE_MS = 10_000
/**
 * 断点续跑的「还算新鲜」窗口：开机时只补敲**最近这段时间内还有动静**的频道。
 * 参照物 ticker 有 checkpoint 恢复（`channel-ticker.ts:359/:687`）——那边把在途投递写盘再续；
 * 我们的 bookmark 只在「下次有人说话」时重投，后端一重启，正在处理的那一轮就停在半路。
 * 这里补的是**开机那一下**：老频道（几小时没人说话）不补，免得每次开机把历史频道全叫一遍。
 */
export const RESUME_WINDOW_MS = 10 * 60_000

// ============================================================================
// Batch 3 () · 群聊在途治理：在途闸 / 去重 / 内容分级
// 落点唯一 = 本文件既有调度内核（不新建 per-sender 队列，违宪法 §0 硬规则 2）。
// 闸值常量，缺省与现状兼容（未达上限行为不变）。
// ============================================================================
/** 全局在途上限（同时处于 running 的频道数）—— 突发保护，避免资源耗尽 */
export const GLOBAL_INFLIGHT_MAX = 64
/** 单频道在途上限（排队中的轮次深度）—— 单频道突发保护 */
export const PER_CHANNEL_INFLIGHT_MAX = 8
/** 去重集合上限（超过即淘汰最旧键）—— 防无界增长 */
export const DEDUP_CAP = 1024
/** 去重键 TTL（毫秒）—— 超过则淘汰，旧键自然过期 */
export const DEDUP_TTL_MS = 10 * 60_000
/** 背压提示冷却（毫秒）—— 同一波突发只提示一次，不逐条刷屏 */
export const BACKPRESSURE_NOTIFY_TTL_MS = 5_000

/** 内容分级（allowlist：只有 'text' 触发 agent 回合） */
export type MessageClass = 'text' | 'emoji' | 'system' | 'recall' | 'protocol'

/**
 * 内容分级判据（allowlist，不是 catch-all）：
 * - system sender / origin.kind='task' / taskRef → protocol（委派卡等协议消息，不触发）
 * - 撤回文案或 system 空 body → recall（不触发）
 * - 纯表情（无文字）→ emoji（不触发）
 * - 其余 → text（触发 agent 回合）
 */
export function classifyMessage(msg: ChannelMessage): MessageClass {
  const sender = String(msg?.sender || '')
  const originKind = String((msg as { origin?: { kind?: string } })?.origin?.kind || '')
  if (sender === 'system' || originKind === 'task' || (msg as { taskRef?: unknown })?.taskRef) return 'protocol'
  const body = String(msg?.body || '')
  if (/^(撤回|已撤回|你撤回了|对方撤回了)/.test(body) || (!body && sender === 'system')) return 'recall'
  // 纯表情：只有 emoji/变体选择符/零宽/空白，不含任何文字字符
  if (body && /^[\p{Emoji}\p{Extended_Pictographic}\s\u200d\u200b\u200c\u2060\ufe0f\u20e3]+$/u.test(body)) return 'emoji'
  return 'text'
}

export interface TickerChannel {
  name: string
  members: string[]
  messages: ChannelMessage[]
  /** 私聊那一族（恒两方）：跳数上限只对它生效，群里多人对话不该被这条闸掐住 */
  isDM?: boolean
  /**
   * -7 (S7) 频道设置（真相源 = src/types.ts ChannelSettings；
   * 本模块不引 UI 层别名，按结构同构声明）。ticker 消费 guardLimit，
   * scheduler generate 消费 modelOverride/reChars。
   */
  settings?: {
    toolMode?: 'auto' | 'full' | 'noTools' | 'ask'
    guardLimit?: number
    reChars?: number
    modelOverride?: string
    proactive?: { enabled?: boolean; intervalMs?: number; probability?: number; prompt?: string }
    /** Batch 3 ()：单频道在途上限（0/缺省 = 常量 PER_CHANNEL_INFLIGHT_MAX） */
    inflightChannelMax?: number
    /** Batch 3 ()：去重窗口秒数（0/缺省 = 常量 DEDUP_TTL_MS） */
    dedupTtlSec?: number
  }
  /**
   * 成员已读光标（真相源 = 频道文档，src/types.ts ChannelReadCursor 结构同构声明）。
   * 开机/首见时由 ensureState 水合成内存 bookmark；推进时经宿主 onBookmark 投影写回，
   * 随既有差量刷盘整档落盘 —— 后端重启不再把读过的历史重投一遍。
   */
  cursors?: Record<string, { msgId?: string; ts?: string; index: number }>
}

/**
 * 一条光标 → 当前消息数组里的「已读到下标」（解析优先级的唯一实现）：
 * msgId 命中 → 该条之后；否则 ts 命中最后一条同戳 → 该条之后；否则 index 钳进 [0, 长度]。
 * 纯函数零副作用，单测直接喂数组。锚全失效时宁可回落下标，也不猜「全未读」（重投风暴）
 * 或「全已读」（静默灭失）—— 两头都是本仓点过名的坏形状。
 */
export function resolveCursorIndex(
  messages: Array<{ msgId?: string; timestamp?: string }>,
  cur: { msgId?: string; ts?: string; index: number },
): number {
  const len = Array.isArray(messages) ? messages.length : 0
  if (cur && typeof cur.msgId === 'string' && cur.msgId) {
    const at = messages.findIndex((m) => m?.msgId === cur.msgId)
    if (at >= 0) return at + 1
  }
  if (cur && typeof cur.ts === 'string' && cur.ts) {
    for (let i = len - 1; i >= 0; i--) {
      if (messages[i]?.timestamp === cur.ts) return i + 1
    }
  }
  const n = Number(cur?.index)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(n, len)
}

/** 内存 bookmark → 落盘光标（下标 + 已读位置那条的 msgId/ts；锚取不到就只留下标） */
export function cursorOf(
  messages: Array<{ msgId?: string; timestamp?: string }>,
  bm: { index: number; ts: string },
): { msgId?: string; ts?: string; index: number } {
  const at = bm.index - 1
  const m = at >= 0 && Array.isArray(messages) ? messages[at] : undefined
  return {
    index: bm.index,
    ...(m?.msgId ? { msgId: String(m.msgId) } : {}),
    ...(m?.timestamp ? { ts: String(m.timestamp) } : bm.ts ? { ts: bm.ts } : {}),
  }
}

/** 一轮投递给单个成员的增量包 */
export interface Delivery {
  /** 该成员 bookmark 之后的未读消息（最多 deliveryLimit 条，取最新） */
  unread: ChannelMessage[]
  /** 未读总数超窗口时被丢弃（未附带）的条数 */
  droppedUnreadCount: number
  /**
   * 本轮的可掐信号（宿主必须一路带到发请求那一处 —— 引擎 opts.signal → ctx.signal → fetch）。
   * 不给 = 老行为（这一轮跑到自然结束）。
   */
  signal?: AbortSignal
  /**
   * -3 (S3)：true = 本轮为系统主动点醒（非用户消息触发）——
   * unread 为「最近 N 条非增量窗口」，scheduler 据此跳过 @沉默规则并注入插话指令段。
   */
  proactive?: boolean
}

/**
 * 一位成员这一轮的落点（参照物 Agent Phone 活动状态那一族的对应物）：
 * `replied` 发了言 · `passed` 自己弃权 · `silent` 没被唤醒/没表态 · `failed` 这轮生成出错。
 * 屏上此前只有「回复中 / 空闲」两档 —— "她这轮看了没回"与"她根本没被叫醒"是同一种画法，
 * 而那正是用户问"她们到底在不在干活"时答不上来的那一格。
 */
export type MemberRoundOutcome = 'replied' | 'passed' | 'silent' | 'failed' | 'deferred'

/** 结果那一档多久就不再说（拿历史冒充现况是另一类假读数） */
const MEMBER_OUTCOME_TTL_MS = 10 * 60_000

/**
 * 同一个错在同一频道里多久只说一次。为什么要有这一格：引擎/供应商死了的时候，一轮里
 * 每位成员都产出一条**只差名字**的降级气泡 ⇒ 10 位成员 = 10 条红字（2026-10-24 实拍），
 * 用户从中读出的信息量等于 1 条。第一条必须说（那是唯一的原因说明），折叠的是重复。
 */
const DEGRADE_COLLAPSE_MS = 3 * 60_000

export interface TickerEvent {
  type: 'guard_limit' | 'generate_error' | 'proactive_fire' | 'proactive_miss' | 'dm_hops_capped' | 'dm_paced' | 'degrade_repeat' | 'resumed'
    | 'backpressure' | 'dedup_hit' | 'classify_skip'
  channel: string
  at: number
  detail: Record<string, unknown>
}

/**
 * 成员应答工厂（宿主注入）三态返回（-20 对齐参考项目「模型自己决定回不回」）：
 *   · ChannelMessage → 要入群的消息，推进该成员 bookmark
 *   · 'pass'         → **成员自己弃权**（channel_pass 工具）：这轮它说了不回复，
 *                      消息算已消费 → 推进 bookmark，下轮不再拿同一堆重问它
 *   · null           → 未被唤醒/生成侧主动沉默（代码判的 @ 沉默）：不推进，下轮重投
 */
export type MemberOutcome = ChannelMessage | 'pass' | null
export type MemberGenerate = (
  memberId: string,
  delivery: Delivery,
  channel: TickerChannel,
) => Promise<MemberOutcome>

export interface TickerOptions {
  generate: MemberGenerate
  onEvent?: (e: TickerEvent) => void
  /** 每轮唤醒结束回调（mock 后端用于蜂群委派任务收口 + WS 广播） */
  onRound?: (channel: TickerChannel, replies: ChannelMessage[]) => void
  /** 毫秒时钟（单测注入） */
  now?: () => number
  /** 滑窗合并窗口（默认 450ms） */
  windowMs?: number
  /** 单成员单次送达未读上限（默认 20，对齐 IcesyAgent delivery window） */
  deliveryLimit?: number
  /** guard limit 每人轮次系数（默认 12；动态默认 = max(1,成员数)×12） */
  guardLimitPerMember?: number
  /** [0,1) 随机源（单测注入；S3 点醒掷骰 + 随机选人共用） */
  rand?: () => number
  /** S3 主动插话送达窗口（最近 N 条非增量，默认 20 对齐 IcesyAgent triggerReminder） */
  proactiveRecentLimit?: number
  /**
   * P1② 主动插话选人钩子（缺省 = 均匀随机，零行为变化）。
   * 宿主可注入「专家领域加权选人」（参考 IcesyAgent core/agent.ts:1693 的
   * 「讨论话题命中你专家领域」语义）：拿最近频道消息 + 频道成员表，宿主自己查档案打分。
   * 返回值必须命中 members 才被采纳 —— 返回无效值/抛错回落均匀随机（调度不吃脏选人）。
   * recentBodies = 最近 proactiveRecentLimit 条消息正文（含所有人，选完人后本人才被排除）。
   */
  pickProactiveMember?: (channel: TickerChannel, recentBodies: string[]) => string
  /**
   * 本轮投递顺序（参照物 getAgentOrder：被 @ 的成员先发言）。缺省 = 成员表原顺序，
   * 存量零行为变化。返回值会被消毒：只认成员表里的 id、去重、漏掉的按原顺序补在后面
   * —— 钩子写错不许把谁静默漏掉（漏掉等于那一轮没人回答他）。
   */
  orderMembers?: (channel: TickerChannel, snapshot: ChannelMessage[]) => string[]
  /**
   * 书签推进的落盘投影钩子（宿主注入）：每次 bookmark 前进就回调一次，宿主把光标写回
   * 频道文档（cursorOf 折形状）—— 落盘本体仍走既有差量刷盘，ticker 不碰 fs。
   * 不注入 = 纯内存（旧行为，零变化）。
   */
  onBookmark?: (channel: TickerChannel, memberId: string, bm: { index: number; ts: string }) => void
}

interface Bookmark {
  /** 已读到的消息数组下标（mock 内存数组以 index 为唯一进度真相） */
  index: number
  /** 冗余记一条已读位置消息的时间戳，供 UI/排障展示 */
  ts: string
}

interface ChannelState {
  bookmarks: Map<string, Bookmark>
  timer: ReturnType<typeof setTimeout> | null
  running: boolean
  rerun: boolean
  /**
   * 本轮的「可掐凭据」（参照物 `_doDelivery` 的 abort-and-restart）。
   * 新消息到达时 `arrive()` 会 abort 它：在跑的那次生成由 signal 一路带到 fetch 真断，
   * 本轮剩下的成员不再投递，随后立刻用**最新消息窗口**重开一轮。
   * 旧行为是排队等这一轮跑完 ⇒ 助手对着旧上下文回帖（用户看到的"她答的是上一句"）。
   */
  abort?: AbortController | null
  checks: number
  lastArrivalMs: number
  /** 私聊冷却这一段的起点（只用来给 `dm_paced` 节流：一段冷却只记一条，见 runRound 那一格） */
  pacedAt?: number
  /** 本进程里是否已经做过「开机续跑」的判断（每频道一次，不重复叫醒） */
  resumed?: boolean
  /** S3：上次主动插话尝试时刻（fire/miss 均消费间隔；0 = 启用后尚未立基线） */
  lastFireAt: number
  /** -20 送达可见性（参考顶部 ticker「正在送达 X（n/m）」）：本轮轮到谁、第几个 */
  delivering: string
  /**
   * 参照物那一族「成员这轮的结果」（viewed / replying / no_reply / error 的对应物）：
   * 一位成员一次投递的落点。为什么挂 ticker 而不挂 member-activity —— 后者有明确口径
   * 「只数这一轮、结束就整条摘掉」（它管的是"她正在动哪件手"），把结果塞进去会污染那条纪律。
   * 读口判陈旧：崩掉的轮次没人来写，不能让它永远顶着"上一轮的结果"。
   */
  outcomes?: Map<string, { outcome: MemberRoundOutcome; at: number; dropped: number }>
  /**
   * 同一频道里**上一条降级气泡**的签名与时刻（见 DEGRADE_COLLAPSE_MS）。
   * 引擎死了的时候，一轮里每位成员都会产出一条只差名字的同样错误 —— 10 位成员就是
   * 10 条红字（2026-10-24 实拍）。第一条要说（那是唯一的原因说明），后面的折叠成一行读数。
   */
  lastDegrade?: { sig: string; at: number; count: number }
  deliveredCount: number
  memberTotal: number
  /** Batch 3 ()：排队中的轮次深度（arrive 时 running 即 +1，runRound 结束时回收） */
  queued: number
  /** Batch 3：上次背压提示时刻（同一波突发只提示一次） */
  backpressureAt: number
  /** Batch 3：内容分级计数（可观测） */
  classCounts: Record<MessageClass, number>
  /** Batch 3：被去重命中的次数（可观测） */
  dedupHits: number
  /** Batch 3：触发背压的次数（可观测） */
  backpressureHits: number
}

const int = (v: unknown, dflt: number, min: number, label: string) => {
  if (v === undefined || v === null) return dflt
  const n = Number(v)
  if (!Number.isInteger(n) || n < min) throw new Error(`[ticker] ${label} 须为 ≥${min} 的整数，收到：${String(v)}`)
  return n
}

/**
 * bookmark 增量窗口计算（纯函数，可脱离 ticker 单测）：
 * 取 `from` 之后、非本人的消息；超出 limit 保留最新 limit 条并记 dropped。
 */
function computeUnread(
  messages: ChannelMessage[],
  fromIndex: number,
  memberId: string,
  limit: number,
): { unread: ChannelMessage[]; droppedUnreadCount: number } {
  const from = Math.max(0, Math.min(Number(fromIndex) || 0, messages.length))
  const unreadAll = messages.slice(from).filter((x) => x.sender !== memberId)
  const dropped = Math.max(0, unreadAll.length - limit)
  return { unread: unreadAll.slice(-limit), droppedUnreadCount: dropped }
}

/**
 * 守卫：合并窗口内重复 arrive 不叠加计时器（已有待触发轮 = 直接并入）。
 * 创建并返回一个 ticker 实例（每 mock 进程一个，多频道共享状态表）。
 */
export function createChannelTicker(options: TickerOptions) {
  if (!options || typeof options.generate !== 'function') {
    throw new Error('[ticker] 必须注入 generate（成员应答工厂）')
  }
  const windowMs = int(options.windowMs, 450, 0, 'windowMs')
  const deliveryLimit = int(options.deliveryLimit, 20, 1, 'deliveryLimit')
  const guardPerMember = int(options.guardLimitPerMember, 12, 1, 'guardLimitPerMember')
  const proactiveRecentLimit = int(options.proactiveRecentLimit, 20, 1, 'proactiveRecentLimit')
  const rand = typeof options.rand === 'function' ? options.rand : Math.random
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  /** 链静默判据：连续 3 个窗口无任何到达 → guard 预算回血 */
  const quietMs = Math.max(windowMs * 3, 1000)
  /** S3 到点缺省间隔（对齐 IcesyAgent triggerReminder 默认 31min） */
  const PROACTIVE_DEFAULT_INTERVAL_MS = 31 * 60 * 1000

  const states = new Map<string, ChannelState>()
  const eventRing: TickerEvent[] = []
  const EVENT_CAP = 50
  /**
   * -8 (S8)：正在生成应答的成员引用计数（busy 徽标唯一真相源，两个 generate 调用点共同维护）。
   *
   * 键 = `${channel}\0${memberId}`（**按频道作用域**，2026-11-16 对齐 IcesyAgent 20 篇的改进）：
   * 成员在 A 频道生成时，不应在 B 频道也被读成「正在回复」。全局徽标读 `busyMembers()`（跨频道并集），
   * 本频道读 `busyMembersIn(channel)`，两档读数分开，避免「全局在忙」被当成「本频道在忙」。
   */
  const busy = new Map<string, number>()
  const busyKey = (channel: string, memberId: string): string => `${channel}\0${memberId}`
  // Batch 3 ()：在途治理全局态
  /** 去重集合：键 = `${channel}\0${msgId}`，值 = {入集时刻, 过期时刻}；有界（DEDUP_CAP + TTL 双淘汰）。
   *  exp 按**该频道**的 dedupTtlSec 计算（缺省 DEDUP_TTL_MS），不同频道可设不同窗口。 */
  const seenIds = new Map<string, { ts: number; exp: number }>()
  /** 全局在途数（处于 running 的频道数）—— 闸的观测点，复用 busy 同口径 */
  let globalInflight = 0

  function evictSeenIds(): void {
    const t = now()
    if (seenIds.size <= DEDUP_CAP) {
      // TTL 淘汰（轻量，只在超半数时扫一次，避免每次 arrive 全表扫）
      if (seenIds.size < DEDUP_CAP / 2) return
    }
    for (const [k, v] of seenIds) {
      if (t > v.exp) seenIds.delete(k)
    }
    // 仍超上限 ⇒ 淘汰最旧键（按插入序，Map 保序）
    while (seenIds.size > DEDUP_CAP) {
      const oldest = seenIds.keys().next().value
      if (oldest === undefined) break
      seenIds.delete(oldest)
    }
  }
  function seenKey(channelName: string, msgId: unknown): string {
    return `${channelName}\0${String(msgId || '')}`
  }

  function busyAdd(channel: string, memberId: string): void {
    busy.set(busyKey(channel, memberId), (busy.get(busyKey(channel, memberId)) || 0) + 1)
  }
  function busyRelease(channel: string, memberId: string): void {
    const k = busyKey(channel, memberId)
    const n = (busy.get(k) || 0) - 1
    if (n > 0) busy.set(k, n)
    else busy.delete(k)
  }

  function ensureState(ch: TickerChannel): ChannelState {
    let st = states.get(ch.name)
    if (!st) {
      st = {
        bookmarks: new Map(), timer: null, running: false, rerun: false, checks: 0, lastArrivalMs: 0, lastFireAt: 0,
        delivering: '', deliveredCount: 0, memberTotal: 0,
        queued: 0, backpressureAt: 0,
        classCounts: { text: 0, emoji: 0, system: 0, recall: 0, protocol: 0 },
        dedupHits: 0, backpressureHits: 0,
      }
      // 开机水合（对齐 IcesyAgent agent 侧 last-read cursor）：频道文档带光标 ⇒ 首见即恢复，
      // 后端重启不把读过的历史重投一遍。认不出的形状（非对象/非在册成员/锚全坏）逐条忽略，
      // 最坏回落今天的空书签行为 —— 坏光标不许把整条频道的投递拖炸（§2.9 读失败≠没有数据）。
      const cursors = ch.cursors
      if (cursors && typeof cursors === 'object' && !Array.isArray(cursors)) {
        const members = new Set(ch.members || [])
        const msgs = ch.messages || []
        for (const [memberId, cur] of Object.entries(cursors)) {
          if (!members.has(memberId)) continue
          if (!cur || typeof cur !== 'object') continue
          const index = resolveCursorIndex(msgs, cur)
          if (index <= 0) continue
          st.bookmarks.set(memberId, { index, ts: String(msgs[index - 1]?.timestamp ?? '') })
        }
      }
      states.set(ch.name, st)
    }
    return st
  }

  /**
   * 书签推进的唯一写口（宿主 onBookmark 钩子只在这一个点位触发）：
   * 六处推进点若各自直改 Map，投影钩子就会长出第二第三个漏挂的旁路 —— 那正是
   * 「重启后部分成员仍重投」的成因形状。
   */
  function setBookmark(ch: TickerChannel, st: ChannelState, memberId: string, index: number, ts: string): void {
    const bm = { index, ts }
    st.bookmarks.set(memberId, bm)
    if (options.onBookmark) {
      try {
        options.onBookmark(ch, memberId, bm)
      } catch { /* 投影钩子抛错不咬调度：下一次推进还会再写，落盘本体在刷盘器那一侧 */ }
    }
  }

  function guardLimitOf(ch: TickerChannel): number {
    // -7 (S7)：频道设置 guardLimit 显式覆写动态默认（仅 ≥1 整数有效，非法值已在 API 层消毒）
    const own = ch && ch.settings && ch.settings.guardLimit
    if (Number.isInteger(own) && (own as number) >= 1) return own as number
    return Math.max(1, ch.members.length) * guardPerMember
  }

  /** Batch 3 ()：单频道在途上限——频道设置覆写，缺省回落常量 PER_CHANNEL_INFLIGHT_MAX */
  function channelInflightMax(ch: TickerChannel): number {
    const own = ch && ch.settings && ch.settings.inflightChannelMax
    if (Number.isInteger(own) && (own as number) >= 1) return own as number
    return PER_CHANNEL_INFLIGHT_MAX
  }

  /** Batch 3 ()：去重 TTL（毫秒）——频道设置覆写（秒→毫秒），缺省回落常量 DEDUP_TTL_MS */
  function dedupTtlOf(ch: TickerChannel): number {
    const own = ch && ch.settings && ch.settings.dedupTtlSec
    if (Number.isInteger(own) && (own as number) >= 1) return (own as number) * 1000
    return DEDUP_TTL_MS
  }

  function pushEvent(e: TickerEvent) {
    eventRing.push(e)
    if (eventRing.length > EVENT_CAP) eventRing.shift()
    try {
      options.onEvent?.(e)
    } catch {
      /* 事件订阅方异常不拖垮调度 */
    }
  }

  /** 记一位成员这轮的落点（读口判陈旧，见 MEMBER_OUTCOME_TTL_MS） */
  function noteOutcome(st: ChannelState, memberId: string, outcome: MemberRoundOutcome, dropped = 0): void {
    if (!st.outcomes) st.outcomes = new Map()
    // `dropped` = 这一轮因超出送达窗口没附带给她的更早条数。模型那侧一直知道（context 里写着），
    // 屏上不知道 ⇒ 用户以为"她看到了全部"，而她其实是断着上下文回的
    st.outcomes.set(memberId, { outcome, at: now(), dropped })
  }

  /**
   * 敲一次滑窗：`windowMs` 内的多次到达并成一轮。
   * `arrive()`（人/代发说了话）与链式接话（上一轮有人回了话）共用这一处 ——
   * 两条路只差「要不要动 quiet 计数与预算」，窗口这一段完全相同，写两遍迟早有一处先漂。
   */
  function armWindow(ch: TickerChannel, st: ChannelState): void {
    if (st.timer) return // 已在窗口内 → 并入当前那一轮
    st.timer = setTimeout(() => {
      st.timer = null
      void runRound(ch).catch(() => {})
    }, windowMs)
    if (typeof (st.timer as any).unref === 'function') (st.timer as any).unref()
  }

  /** 执行一轮唤醒：逐成员算未读 → generate → 回复入群 + 推进 bookmark（null/抛错不推进） */
  async function runRound(ch: TickerChannel) {    const st = ensureState(ch)
    if (st.running) {
      st.rerun = true
      return { guardTripped: false, skipped: true }
    }
    // Batch 3 ()：在途闸——全局 + 单频道双上限。超限不丢消息，只推迟（重敲窗口稍后重试），
    // 并在同一波突发里只提示一次（backpressureAt 冷却）。消息已在 ch.messages 里，bookmark
    // 会在容量释放后自然推进，绝不静默丢。
    //
    // 两档语义不同（避免死锁）：
    //   · 全局闸（globalInflight ≥ 64）= 硬停：容量真耗尽，重敲窗口等其他频道收口后再放行。
    //     queued 只在真跑一轮时 -1，所以这里若也硬停单频道 ⇒ queued 永不下降 ⇒ 死循环。
    //   · 单频道闸（queued ≥ 8）= 预警：队列深度超阈值，发提示但**照常跑这一轮**（queued 照减），
    //     否则 queued 永不下降、永远卡在 backpressure。消息一条不丢，只是提醒用户"在排队"。
    const overGlobal = globalInflight >= GLOBAL_INFLIGHT_MAX
    const chanMax = channelInflightMax(ch)
    const overChannel = st.queued >= chanMax
    if (overGlobal || overChannel) {
      st.backpressureHits += 1
      const t = now()
      if (t - st.backpressureAt > BACKPRESSURE_NOTIFY_TTL_MS) {
        st.backpressureAt = t
        pushEvent({
          type: 'backpressure', channel: ch.name, at: t,
          detail: { globalInflight, globalMax: GLOBAL_INFLIGHT_MAX, queued: st.queued, channelMax: chanMax, overGlobal, overChannel },
        })
      }
      if (overGlobal) {
        // 全局容量耗尽 ⇒ 推迟（重敲窗口稍后再试，消息不丢）。quiesce 后 globalInflight 下降会自然放行。
        armWindow(ch, st)
        return { guardTripped: false, skipped: true }
      }
      // overChannel：只预警不硬停，继续往下跑这一轮（queued 在下面 -1）。
    }
    const limit = guardLimitOf(ch)
    // ★ 2026-11-07 实测（dm-pace ①）：`st.running = true` 原本写在这里，而下面私聊那两档闸
    //   （跳数上限 / 冷却）都在这行之后 `return`、且**不复位** running ⇒ 被 pace 过一次的频道从此
    //   永远走上面 `if (st.running)` 那条早退，重敲窗口链断在第一跳，那一侧再也不回话（实测 0 次投递）。
    //   ⇒ 占额度这三行挪到两档闸之后、真跑这一轮之前；早退那两档照旧不烧轮次预算、也不占在途额度。
    // 私聊那一族必须有跳数上限（参照物 dm-router 的 MAX_ROUNDS 那一格）：两位助手在私聊里
    // 互相回话时，每一条回复都是一条"新消息"，会再把对方唤醒 —— 没有这一闸就是一段**自我喂养的
    // 死循环**，烧的是本机模型的 token。数的是尾部**连续**的助手发言：人一开口，计数自然归零。
    if (ch.isDM) {
      let hops = 0
      for (let i = ch.messages.length - 1; i >= 0; i--) {
        const m: ChannelMessage = ch.messages[i]
        const s = String(m?.sender || '')
        if (!s || s === 'user') break
        // 新一次主动私聊（dm 工具写的那条）= 新的一条链：这一条本身清零，下面的回复照常计数。
        if (m?.dmOpener) break
        // 系统行（任务卡/委派卡）不是谁说的话：既不计数、也不断开继续往前数。
        // 把它们算进跳数，会把「对方交差 → 派活方回执」那一轮挤到上限之外 ——
        // 2026-10-25 实测：卡 + 回执 + 交差正好凑满 3 跳，最后一条回执永远发不出去。
        if (s === 'system' || m?.taskRef) continue
        hops += 1
      }
      if (hops >= DM_MAX_HOPS) {
        pushEvent({ type: 'dm_hops_capped', channel: ch.name, at: now(), detail: { hops, max: DM_MAX_HOPS } })
        return { guardTripped: false, skipped: true }
      }
      // 冷却这一闸数的是**上一条助手发言落地的时刻**（参照物给反方向打点，同一个意思的两种记法）：
      // 还没隔够就不送达，并敲一次窗口到点续上 —— 误差不超过一个 windowMs，宁可粗一点也不在这里
      // 再造第二本计时器账（这一条早退在 `st.checks` 之前，所以 paced 不烧轮次预算）。
      if (hops > 0) {
        const lastAt = Date.parse(String(ch.messages[ch.messages.length - 1]?.timestamp || ''))
        if (Number.isFinite(lastAt)) {
          const waitMs = DM_PACE_MS - (now() - lastAt)
          // 只在「差得合理」这一档才慢下来：`waitMs > DM_PACE_MS` 意味着那条时间戳来自未来
          // （时钟跳/写错），那种情况下无限重敲窗口 = 私聊永远不再回话 —— 宁可不停 pacing 也不许卡死。
          if (waitMs > 0 && waitMs <= DM_PACE_MS) {
            // 只在**这一段冷却开头**记一条（2026-10-24 实跑：整段 12 秒里敲了 27 次窗口 ⇒ 27 条
            // dm_paced 把 50 格的事件环几乎占满，真错误会被挤出去）。一段冷却 = 一条：起点只在
            // 冷却结束时清掉（下面那句 `st.pacedAt = undefined`）。
            if (st.pacedAt == null) {
              st.pacedAt = now()
              pushEvent({ type: 'dm_paced', channel: ch.name, at: now(), detail: { waitMs: Math.round(waitMs), hops } })
            }
            armWindow(ch, st)
            return { guardTripped: false, skipped: true }
          }
          st.pacedAt = undefined
        }
      }
    }
    if (st.checks >= limit) {
      const e: TickerEvent = {
        type: 'guard_limit',
        channel: ch.name,
        at: now(),
        detail: { checks: st.checks, limit, members: ch.members.length },
      }
      pushEvent(e)
      return { guardTripped: true, deliveries: 0, replied: 0, replies: [] as ChannelMessage[] }
    }
    // 真跑这一轮才占在途额度（上面三档早退既不占额度、也不置 running；try/finally 里那一减与此处成对）
    globalInflight += 1
    if (st.queued > 0) st.queued -= 1
    st.checks += 1
    st.running = true
    const ac = new AbortController()
    st.abort = ac
    const replies: ChannelMessage[] = []
    /** 这一轮里**真说出口**的句数（降级气泡不算）—— 只有它配去敲下一轮的钟 */
    let realReplies = 0
    let deliveries = 0
    /** 这一轮里因「机器忙」被负载闸拒掉的成员数（整轮都拒 ⇒ 退回本次轮次预算） */
    let deferredCount = 0
    try {
      // 轮首快照：本轮成员互相不注入彼此的新回复（与 旧全量直调编排行为对齐；
      // 同侪回复留在各自 bookmark 之后，下一轮作为旁观记忆送达）
      const snapshot = ch.messages.slice()
      const consumedIndex = snapshot.length
      const lastTs = consumedIndex ? snapshot[consumedIndex - 1].timestamp : ''
      st.memberTotal = ch.members.length
      st.deliveredCount = 0
      // 投递顺序：宿主钩子（被 @ 的成员前置）在先，消毒之后用成员表兜底 —— 钩子漏人不许静默
      const order: string[] = (() => {
        const base = ch.members.slice()
        if (!options.orderMembers) return base
        let raw: string[] = []
        try { raw = options.orderMembers(ch, snapshot) || [] } catch { return base }
        const seen = new Set<string>()
        const out: string[] = []
        for (const id of raw) {
          const v = String(id || '')
          if (!v || seen.has(v) || !base.includes(v)) continue
          seen.add(v)
          out.push(v)
        }
        for (const id of base) if (!seen.has(id)) out.push(id)
        return out
      })()
      for (const memberId of order) {
        // 被新消息掐断 → 本轮剩下的成员不再投递（rerun 会用最新消息窗口重开）
        if (ac.signal.aborted) break
        const bm = st.bookmarks.get(memberId)
        const { unread, droppedUnreadCount } = computeUnread(snapshot, bm ? bm.index : 0, memberId, deliveryLimit)
        if (unread.length === 0) continue
        deliveries += 1
        // 送达可见性：前端轮询 snapshot 就能显示「正在送达 X（n/m）」
        st.delivering = memberId
        st.deliveredCount += 1
        let out: MemberOutcome = null
        busyAdd(ch.name, memberId)
        try {
          out = await options.generate(memberId, { unread, droppedUnreadCount, signal: ac.signal }, ch)
        } catch (err) {
          // 被新消息掐断而抛的错**不是**生成失败：不许落 generate_error（那会被读成"她坏了"）
          if (ac.signal.aborted) break
          const deferred = isLoadGateRefusal(err)
          if (deferred) deferredCount += 1
          pushEvent({
            type: 'generate_error',
            channel: ch.name,
            at: now(),
            // `deferred` 让频道级那句「为什么安静」也分得清"机器忙"与"她坏了"
            // （措辞住 lib/group-chat-silence.ts，不在这里抄第二份）
            detail: { memberId, error: err instanceof Error ? err.message : String(err), ...(deferred ? { deferred: true } : {}) },
          })
          // 负载闸拒派不是"她坏了"：芯片那一格照实记成 deferred（机器忙，缓了一下），
          // 别让"机器忙"顶着"这轮没跑成"—— 那是把环境的锅算到她头上（§1.6 两头都要真）。
          noteOutcome(st, memberId, deferred ? 'deferred' : 'failed', droppedUnreadCount)
          continue // 抛错 = abort 语义：不推进，下轮重投
        } finally {
          busyRelease(ch.name, memberId)
        }
        // 掐断之前那一刻就算生成了也不入群：它读的是已经过期那份上下文
        if (ac.signal.aborted) break
        if (out === 'pass') {
          // 成员自己弃权：不发消息，但这堆消息它确实读过了 → 推进 bookmark（否则下轮重问同一批）
          setBookmark(ch, st, memberId, consumedIndex, lastTs)
          noteOutcome(st, memberId, 'passed', droppedUnreadCount)
          continue
        }
        if (!out) {
          // 未被唤醒：消息未消费、bookmark 不动，但"这一轮她没说话"是一句事实，得记下来
          noteOutcome(st, memberId, 'silent', droppedUnreadCount)
          continue
        }
        const msg = out
        // 降级气泡 = 「这一轮没跑成」的**通知**，不是她的发言：成员那一格必须同口径
        // （此前走的是 replied 那一档 ⇒ 气泡里说着失败，格子上顶着「刚回了话」）。
        // 同一个错在同一频道里只说第一条，其余折叠 —— 折叠的是重复，不是这件事（outcome 一位一记）。
        const isDegrade = !!(msg as { origin?: { degrade?: boolean } }).origin?.degrade
        if (isDegrade) {
          const t0 = now()
          const sig = String(msg.body || '').replace(/^【[^】]*】/, '').slice(0, 240)
          const prev = st.lastDegrade
          if (prev && prev.sig === sig && t0 - prev.at < DEGRADE_COLLAPSE_MS) {
            prev.count += 1
            pushEvent({ type: 'degrade_repeat', channel: ch.name, at: t0, detail: { memberId, suppressed: prev.count } })
            setBookmark(ch, st, memberId, consumedIndex, lastTs)
            noteOutcome(st, memberId, 'failed', droppedUnreadCount)
            continue
          }
          st.lastDegrade = { sig, at: t0, count: 0 }
        }
        ch.messages.push(msg)
        replies.push(msg)
        // 「真说了一句」才配喂养下一轮：降级气泡不是新信息，拿它去敲钟 = 一位提供方死了，
        // 一条人话能引出 guardLimit 轮失败生成（预算与时间都烧在同一个错上）。
        if (!isDegrade) realReplies += 1
        setBookmark(ch, st, memberId, consumedIndex, lastTs)
        noteOutcome(st, memberId, isDegrade ? 'failed' : 'replied', droppedUnreadCount)
      }
      // 整轮都被「机器忙」拒掉 ⇒ 把这次轮次预算退回去：拒派没有真派活，不该烧预算；
      // 否则忙一阵之后屏上会冒出「轮次预算已用满」，把"机器忙"说成"聊太多"。
      if (deliveries > 0 && deferredCount === deliveries && replies.length === 0) {
        st.checks = Math.max(0, st.checks - 1)
      }
      options.onRound?.(ch, replies)
    } finally {
      st.running = false
      globalInflight = Math.max(0, globalInflight - 1)
      st.abort = null
      st.delivering = ''
      if (st.rerun) {
        st.rerun = false
        void runRound(ch).catch(() => {})
      } else if (realReplies && !ac.signal.aborted) {
        // **链式接话**（参照物那条自动运行）：这一轮有人说了话 ⇒ 对其他成员那是一条新到的未读。
        // 不重新敲钟，群聊就永远停在「人问一句、大家各答一次」然后彻底安静 —— 助手之间接不起话，
        // 「让所有助手自己跑起来」这件事在界面上就永远不成立（2026-10-24 用户：还是没办法自动运行）。
        // 预算这一格是**兜底**：`st.checks` 每轮 +1、到 guardLimit 就停（缺省 成员数×12，
        // 频道「轮次上限」可调），静默超 quietMs 才回血 —— 所以链自己烧不出无限轮，
        // 但一轮链确实会连着花掉若干次生成：把它当"值不值"看的人请去调那一格，不是来改这里。
        armWindow(ch, st)
      }
    }
    return { guardTripped: false, deliveries, replied: replies.length, replies }
  }

  const api = {
    /**
     * 用户消息到达登记：滑窗合并——windowMs 内的连续到达只触发一轮唤醒。
     * 链空闲（静默超 quietMs）后 guard 预算回血。
     *
     * Batch 3 ()：在途治理入口——
     *   ① 内容分级（allowlist）：纯表情/撤回/系统协议消息不触发 agent 回合；
     *   ② 去重：键 `${channel}\0${msgId}`，有界集合（DEDUP_CAP + TTL），重复不触发；
     *   ③ 在途闸由 runRound 消费 globalInflight / queued，这里只累计 queued。
     */
    arrive(ch: TickerChannel): void {
      const st = ensureState(ch)
      const t = now()
      if (st.lastArrivalMs && t - st.lastArrivalMs > quietMs) st.checks = 0
      st.lastArrivalMs = t
      // ① 内容分级：取最新一条消息（arrive 在 push 之后被调）
      const msgs = ch.messages || []
      const last = msgs.length ? msgs[msgs.length - 1] : null
      if (last) {
        const cls = classifyMessage(last)
        st.classCounts[cls] = (st.classCounts[cls] || 0) + 1
        if (cls !== 'text') {
          pushEvent({ type: 'classify_skip', channel: ch.name, at: t, detail: { class: cls } })
          return // 非文本类不触发 agent 回合（书签不推进，下一条文本消息会自然带上）
        }
        // ② 去重：同一 (channel, msgId) 只触发一次
        const msgId = (last as { msgId?: unknown }).msgId
        if (msgId !== undefined && msgId !== null && msgId !== '') {
          const key = seenKey(ch.name, msgId)
          if (seenIds.has(key)) {
            st.dedupHits += 1
            pushEvent({ type: 'dedup_hit', channel: ch.name, at: t, detail: { msgId: String(msgId) } })
            return // 重复消息不触发 agent 回合
          }
          seenIds.set(key, { ts: t, exp: t + dedupTtlOf(ch) })
          evictSeenIds()
        }
      }
      // ③ 在途：本轮正在跑 ⇒ 排队深度 +1，并当场掐断旧轮（用最新窗口重开）
      if (st.running) {
        st.queued += 1
        st.rerun = true
        st.abort?.abort()
      }
      armWindow(ch, st)
    },
    /**
     * 开机续跑（吸收参照物 checkpoint 那一格）：只挑**最近 `RESUME_WINDOW_MS` 内还有动静**的频道补敲一次
     * 窗口；每频道在本进程只判一次，老频道与空频道都不叫醒（不制造空轮）。返回真补了的那几个名字。
     * 幂等：同一个 ticker 实例上重复调用不会重复投递（`st.resumed`）。
     */
    resume(chs: TickerChannel[]): string[] {
      const done: string[] = []
      for (const ch of chs || []) {
        if (!ch || !Array.isArray(ch.members) || !ch.members.length) continue
        const st = ensureState(ch)
        if (st.resumed) continue
        st.resumed = true
        const msgs = ch.messages || []
        if (!msgs.length) continue
        const lastAt = Date.parse(String(msgs[msgs.length - 1]?.timestamp || ''))
        if (!Number.isFinite(lastAt) || now() - lastAt > RESUME_WINDOW_MS) continue
        pushEvent({ type: 'resumed', channel: ch.name, at: now(), detail: { messages: msgs.length } })
        armWindow(ch, st)
        done.push(ch.name)
      }
      return done
    },
    /**
     * 消息被删（`ch.messages` 整条数组重建，下标全体前移）后校正书签。
     * bookmark 存的是**数组下标**（见 interface Bookmark），所以删除点之后的每一条未读都会
     * 被算成「已经读过」而永久跳过 —— 没有任何补偿口，用户只会觉得「她没看到那句」。
     * 每个成员前移的量 = 落在它书签之前的删除条数；删完越界的钳到 0（宁可重投也不漏投）。
     */
    shiftBookmarks(ch: TickerChannel, deletedIndexes: number[]): void {
      const dels = (deletedIndexes || []).filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b)
      if (!dels.length) return
      const st = states.get(ch.name)
      if (!st) return
      for (const [memberId, bm] of st.bookmarks) {
        const shift = dels.filter((i) => i < bm.index).length
        if (!shift) continue
        const next = Math.max(0, bm.index - shift)
        setBookmark(ch, st, memberId, next, ch.messages[next - 1]?.timestamp ?? '')
      }
    },
    /** 立即执行一轮唤醒（测试 / 未来 S3 主动插话复用同一投递链路） */
    tickNow(ch: TickerChannel) {
      return runRound(ch)
    },
    /**
     * -3 (S3) 主动插话检查：宿主定时器周期调用（mock = 每 5s 扫描），
     * 内核做全部决策——enabled → 到期（缺省 31min；启用后首查只立基线不开火）→
     * 频道有消息 → 随机点醒一成员 + 最近 proactiveRecentLimit 条**非增量**窗口 →
     * 掷骰（rand() < probability 才开火，缺省概率 1）→ generate → 回复入群 +
     * 仅推进被点醒成员 bookmark（其余成员下轮把这视作未读旁观记忆）→ arrive 扩散。
     * 不消耗 guard checks 预算（节流由 intervalMs 自身负责，扩散轮才走预算）。
     * fire/miss 均消费本次间隔（lastFireAt 前移）；生成抛错/沉默不前移下轮语义，
     * 但本次尝试已掷骰，故同样已前移——返回码区分结局供宿主日志。
     */
    async proactiveCheck(
      ch: TickerChannel,
    ): Promise<'disabled' | 'not_due' | 'empty' | 'missed' | 'silent' | 'error' | 'fired'> {
      const p = ch && ch.settings && ch.settings.proactive
      if (!p || p.enabled !== true) return 'disabled'
      const st = ensureState(ch)
      const t = now()
      const interval =
        Number.isInteger(p.intervalMs) && (p.intervalMs as number) >= 1
          ? (p.intervalMs as number)
          : PROACTIVE_DEFAULT_INTERVAL_MS
      if (!st.lastFireAt) {
        st.lastFireAt = t // 启用后首查 = 基线，避免刚开开关立刻开火
        return 'not_due'
      }
      if (t - st.lastFireAt < interval) return 'not_due'
      // 正常轮次正在跑 ⇒ 本次插话不开火，且**不消费间隔**（lastFireAt 不动，下轮扫描再试）。
      // 此前插话这条支路没有 st.running 闸（runRound 自己有），同一批未读会被两条 generate
      // 各答一遍 —— 症状是同一个问题在群里收到两条几乎一样的回复。
      if (st.running) return 'not_due'
      if (!ch.messages.length) return 'empty'
      if (!ch.members.length) return 'empty'
      // P1② 专家加权选人：宿主注入钩子则按「最近频道消息命中成员专家领域」加权；
      // 返回值不在成员表内（或钩子抛错）→ 回落均匀随机。缺省路径与旧版逐字节相同
      // （消费一次 rand 选人 + 一次 rand 掷骰，既有单测的 rand 序列预演不受影响）。
      const recentBodies = ch.messages.slice(-proactiveRecentLimit).map((x) => String(x.body || ''))
      let memberId = ''
      if (options.pickProactiveMember) {
        try { memberId = String(options.pickProactiveMember(ch, recentBodies) || '') } catch { memberId = '' }
      }
      if (!memberId || !ch.members.includes(memberId)) {
        memberId = ch.members[Math.min(ch.members.length - 1, Math.floor(rand() * ch.members.length))]
      }
      // 非增量窗口：无视 bookmark，取最近 N 条排除本人发的
      const others = ch.messages.filter((x) => x.sender !== memberId)
      if (!others.length) return 'empty'
      const dropped = Math.max(0, others.length - proactiveRecentLimit)
      const unread = others.slice(-proactiveRecentLimit)
      const prob = Number.isFinite(p.probability) ? Math.min(1, Math.max(0, p.probability as number)) : 1
      const rolled = rand()
      st.lastFireAt = t
      if (rolled >= prob) {
        pushEvent({
          type: 'proactive_miss',
          channel: ch.name,
          at: t,
          detail: { memberId, rolled, probability: prob },
        })
        return 'missed'
      }
      const consumedIndex = ch.messages.length
      const lastTs = ch.messages[consumedIndex - 1].timestamp
      let out: MemberOutcome = null
      busyAdd(ch.name, memberId)
      try {
        out = await options.generate(memberId, { unread, droppedUnreadCount: dropped, proactive: true }, ch)
      } catch (err) {
        pushEvent({
          type: 'generate_error',
          channel: ch.name,
          at: now(),
          detail: { memberId, error: err instanceof Error ? err.message : String(err), proactive: true },
        })
        return 'error'
      } finally {
        busyRelease(ch.name, memberId)
      }
      // 插话被点醒但成员自己弃权（channel_pass）：不打扰群里，读过的推进掉
      if (out === 'pass') {
        setBookmark(ch, st, memberId, consumedIndex, lastTs)
        return 'silent'
      }
      if (!out) return 'silent' // 主动轮正常不该 null（@沉默已豁免），诚实回报不推进
      const msg = out
      ch.messages.push(msg)
      setBookmark(ch, st, memberId, consumedIndex, lastTs)
      pushEvent({
        type: 'proactive_fire',
        channel: ch.name,
        at: now(),
        detail: { memberId, windowSize: unread.length, probability: prob },
      })
      options.onRound?.(ch, [msg])
      // expandedAfterProactiveReply：插话回复扩散唤醒同侪（下轮走正常 guard 预算）
      api.arrive(ch)
      return 'fired'
    },
    /** 显式已读（/read 端点）：指定成员或全员推进到当前末尾 */
    markRead(ch: TickerChannel, agentId?: string): void {
      const st = ensureState(ch)
      const index = ch.messages.length
      const ts = index ? ch.messages[index - 1].timestamp : ''
      const targets = agentId ? [agentId] : ch.members.slice()
      for (const t of targets) setBookmark(ch, st, t, index, ts)
    },
    /**
     * 频道被删除 ⇒ 这个键下的一切调度状态跟着消失（修法 ①，2026-09-28 落地）。
     *
     * 为什么必须显式清：`states` 按**频道名**记账，而 `removeChannelByName` 以前只删数组
     * ⇒ 删掉同名群再建一个同名群，新群继承上一世的 `bookmarks`（成员一开局就"已读完"）、
     * `checks`（唤醒预算可能早就烧光 ⇒ **这个群永远没人回话**）、`lastFireAt`。
     * 这是 A/B/A 三点实证过的（唯一变量是频道名），也是本文件当年立 的理由。
     * 撤掉未触发的窗口计时器是同一笔里必须做的：留着它，回调会拿着一份已经不属于任何
     * 频道的 `ch` 去跑一轮生成。
     */
    forget(channelName: string): boolean {
      const st = states.get(channelName)
      if (!st) return false
      if (st.timer) {
        clearTimeout(st.timer)
        st.timer = null
      }
      states.delete(channelName)
      return true
    },
    /**
     * 频道改名 ⇒ 状态**跟着搬**，不是清掉。
     * forget 的反面案例：改名后若让新名从空状态起步，每位成员的 bookmark 都归零 ⇒
     * 整段历史（最多 deliveryLimit 条）被重新投递一遍，成员会把早就答过的旧消息再答一次。
     */
    rename(channelName: string, nextName: string): boolean {
      if (!channelName || !nextName || channelName === nextName) return false
      const st = states.get(channelName)
      if (!st) return false
      states.delete(channelName)
      states.set(nextName, st)
      return true
    },
    /**
     * P1①（复刻 IcesyAgent cleanupAgentFromChannels）：成员被移出频道 ⇒ 它的已读光标
     * 跟着消失。不清的后果：同一 id 重新加回频道时会继承上一世的 bookmark —— 把它
     * 「不在群期间」漏掉的消息当成已读过，跳过投递。返回是否真删了一条。
     */
    dropMember(channelName: string, memberId: string): boolean {
      const st = states.get(channelName)
      if (!st) return false
      return st.bookmarks.delete(memberId)
    },
    /** GET /api/channels 用：{ 频道: { 成员: {index, ts} } }，仅含已建立 bookmark 的项 */
    bookmarksJson(): Record<string, Record<string, Bookmark>> {
      const out: Record<string, Record<string, Bookmark>> = {}
      for (const [name, st] of states) {
        const per: Record<string, Bookmark> = {}
        for (const [agentId, bm] of st.bookmarks) per[agentId] = { index: bm.index, ts: bm.ts }
        if (Object.keys(per).length) out[name] = per
      }
      return out
    },
    /**
     * -8 (S8)：当前正在生成应答的成员 id 集（GET /api/agents status 徽标真相源）。
     * 跨频道**并集**（去重）：成员同时在多个频道生成时，全局徽标只显示一次。
     */
    busyMembers(): string[] {
      const set = new Set<string>()
      for (const k of busy.keys()) {
        const at = k.indexOf('\0')
        if (at >= 0) set.add(k.slice(at + 1))
      }
      return [...set]
    },
    /** 本频道正在生成应答的成员 id 集：与全局 busyMembers 分开，避免把跨频道在忙读成本频道在忙 */
    busyMembersIn(channel: string): string[] {
      const out: string[] = []
      for (const [k, n] of busy) {
        if (n > 0 && k.startsWith(channel + '\0')) out.push(k.slice(k.indexOf('\0') + 1))
      }
      return out
    },
    /** 各频道正在生成应答的成员 id 集（只含真正有在途的频道），供频道列表按列读「谁在本群回话」 */
    busyMembersByChannel(): Record<string, string[]> {
      const out: Record<string, string[]> = {}
      for (const [k, n] of busy) {
        if (n <= 0) continue
        const at = k.indexOf('\0')
        if (at < 0) continue
        const channel = k.slice(0, at)
        const member = k.slice(at + 1)
        ;(out[channel] ||= []).push(member)
      }
      return out
    },
    /** 调度快照（UI 可解释等待态；S3 消费） */
    snapshot(): Array<Record<string, unknown>> {
      const out: Array<Record<string, unknown>> = []
      for (const [name, st] of states) {
        out.push({
          channel: name,
          pendingRound: !!st.timer,
          running: st.running,
          checks: st.checks,
          // Batch 3 ()：在途读数（排队深度 + 背压 + 分级 + 去重）—— UI 据此显示「排队中 / 正在回复」
          queued: st.queued,
          backpressureHits: st.backpressureHits,
          dedupHits: st.dedupHits,
          classCounts: { ...st.classCounts },
          // -20 送达可见性：正在送达谁 + 本轮进度（前端据此显示「正在送达 X（n/m）」）
          delivering: st.delivering,
          deliveredCount: st.deliveredCount,
          memberTotal: st.memberTotal,
          bookmarks: Object.fromEntries([...st.bookmarks].map(([k, v]) => [k, v.index])),
          // 每位成员这轮的落点（回复了 / 弃权 / 没说话 / 失败）。读时判陈旧 ——
          // 崩掉的轮次没人来覆盖，不卡时间就会永远顶着"上一轮的结果"当现况说
          outcomes: Object.fromEntries(
            [...(st.outcomes || [])].filter(([, v]) => now() - v.at <= MEMBER_OUTCOME_TTL_MS)
              .map(([k, v]) => [k, { outcome: v.outcome, at: v.at, dropped: v.dropped }]),
          ),
        })
      }
      return out
    },
    /**
     * Batch 3 ()：背压读数（落在现有群聊状态，不新建仪表盘/端口/节点）。
     * 至少能回答：触发了几次闸、去重命中几次、各类内容各多少、丢/合了多少。
     */
    metrics(): Record<string, unknown> {
      let totalBackpressure = 0
      let totalDedup = 0
      const classTotals: Record<MessageClass, number> = { text: 0, emoji: 0, system: 0, recall: 0, protocol: 0 }
      for (const st of states.values()) {
        totalBackpressure += st.backpressureHits
        totalDedup += st.dedupHits
        for (const k of Object.keys(classTotals) as MessageClass[]) {
          classTotals[k] += st.classCounts[k] || 0
        }
      }
      return {
        globalInflight,
        globalMax: GLOBAL_INFLIGHT_MAX,
        perChannelMax: PER_CHANNEL_INFLIGHT_MAX,
        dedupCap: DEDUP_CAP,
        dedupSize: seenIds.size,
        backpressureHits: totalBackpressure,
        dedupHits: totalDedup,
        classCounts: classTotals,
      }
    },
    /** 事件日志（guard limit 告警可查） */
    events(channel?: string): TickerEvent[] {
      return channel ? eventRing.filter((e) => e.channel === channel) : eventRing.slice()
    },
  }
  return api
}
