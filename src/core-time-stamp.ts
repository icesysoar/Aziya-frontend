/**
 * time-stamp.ts — 时间戳的唯一生产与唯一读法
 * ============================================================================
 * 为什么要单点：群频道的每条消息戳都是 `new Date().toISOString().slice(0, 19)` 造的 ——
 * 截掉尾部 `Z` 之后，串里的数字是 **UTC**，而形状 `2026-09-27T18:15:28` 按 ECMAScript
 * 属于「无偏移的 date-time」，`new Date(串)` 一律按**本地时区**解释。于是 UTC+8 机器上
 * 群里每一条消息都早 8 小时，跨日的消息还会把「今天/昨天」分隔行翻到隔壁那天。
 * （2026-09-28 隔离实例实测：真实此刻 18:15:28 UTC → 响应给 `…T18:15:28` → 前端解析成
 *   10:15:28 UTC，偏差 -480 分钟。）
 *
 * 两条口径：
 *   写侧 `nowStamp()`  带 `Z`，秒级精度沿用（历史上多处按字符串比较与展示截断，不借这次改动漂一次形状）
 *   读侧 `stampMs()`    无偏移标记 ⇒ 按 UTC 解释 —— 这条**同时**救历史数据：
 *                       盘上已有的 19 字符无 Z 串本来就是 UTC 内容，按 UTC 读就对了。
 *
 * 刻意不做的事：不改毫秒精度、不把时区名字塞进串里、不给单聊/会话文档换形状
 * （那些面各自有在途改动，本文件只提供口径，切换由各消费方自己发起并配锁）。
 */

/** 把某一 epoch 毫秒写成同形状的戳（**唯一**的形状实现处，`nowStamp` 只是它的一个调用方） */
export function stampAt(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19) + 'Z'
}

/** 现在这一刻的戳：`2026-09-28T04:12:07Z`（UTC + 秒级 + 显式 Z） */
export function nowStamp(): string {
  return stampAt(Date.now())
}

/** 串尾是否已经自带偏移信息（`Z` 或 `+08:00` / `-0800`） */
const OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i

/**
 * 把一条时间戳串读成 epoch 毫秒。
 * 无偏移标记的旧串按 **UTC** 补 `Z` 再解析（它们全部出自 `toISOString()` 截断，不是本地时间）。
 * 读不出来的返回 NaN —— 调用方自己决定怎么说实话，本函数不拿 0 冒充 1970。
 */
export function stampMs(raw: unknown): number {
  const s = String(raw ?? '').trim()
  if (!s) return Number.NaN
  const normalized = OFFSET_RE.test(s) ? s : `${s}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : Number.NaN
}

/** 可读则给 Date，不可读给 null（界面据此决定显示什么，而不是显示 Invalid Date） */
export function stampToDate(raw: unknown): Date | null {
  const ms = stampMs(raw)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/** 本地钟面时间 `HH:MM`（消息气泡上那个时刻）；不可读给空串 */
export function stampClockLocal(raw: unknown): string {
  const d = stampToDate(raw)
  if (!d) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 本地日历日序号（用来判「这条和上一条是不是同一天」）；不可读给 -1 */
export function stampDayLocal(raw: unknown): number {
  const d = stampToDate(raw)
  if (!d) return -1
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
