/**
 * automation-notify.ts — 定时作业/心跳「跑完通知」偏好的唯一判据（对齐 IcesyAgent 的
 * when_unfocused / always 那一格）
 * ============================================================================
 * 为什么单独一处：作业与心跳都要在跑完时决定「要不要打扰人」，而「偏好值怎么归一、
 * 什么条件下发」是**同一条判据**。放在两处各写一份，早晚会有一边漏一个档位（比如
 * 一边把 when_unfocused 当成 always 发，用户被反复打扰却无从对账）。
 * 落点约定：偏好值随作业/心跳落盘（jobs.json / heartbeats.json），通知发送口由宿主注入，
 * 本模块不含任何真实通知副作用（Node 侧不碰系统通知，浏览器侧由壳注入）。
 *
 * 缺省 = none（不通知）：**不改变既有行为**。旧作业没有这一格，读出来就是 none。
 */

/** 三档偏好（与 IcesyAgent 同族）：none = 不发 · when_unfocused = 仅未聚焦时发 · always = 必发 */
export type NotifyPref = 'none' | 'when_unfocused' | 'always'
export const NOTIFY_PREFS: readonly NotifyPref[] = ['none', 'when_unfocused', 'always']

/** 偏好值归一：非法/缺省落 none（宁缺勿脏，不拿一个认不出的串当 always 乱发） */
export function normalizeNotify(v: unknown): NotifyPref {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'always' || s === 'when_unfocused' || s === 'none') return s
  return 'none'
}

/** 纯判定：always 必发；when_unfocused 仅在未聚焦时发；none 永不发 */
export function shouldNotify(pref: NotifyPref | undefined, focused: boolean): boolean {
  const p = normalizeNotify(pref)
  if (p === 'always') return true
  if (p === 'when_unfocused') return !focused
  return false
}

/** 通知载荷（宿主据此发桌面/应用内通知；只带读数，不带正文，避免把任务正文带出领域） */
export interface NotifyPayload {
  id: string
  kind: 'job' | 'heartbeat'
  name: string
  status: string
  pref: NotifyPref
  at: number
}

type NotifySink = (p: NotifyPayload) => void

/** 通知发送口（宿主注入）。缺省 null = 不发；注入后由本模块在判定通过时调用。 */
let sink: NotifySink | null = null
export function setNotifySink(fn: NotifySink | null): void { sink = fn }

/** 窗口聚焦态（缺省 true = 视为聚焦，when_unfocused 因此不发）。宿主在窗口失焦/聚焦时更新。 */
let appFocused = true
export function setAppFocused(focused: boolean): void { appFocused = !!focused }
export function isAppFocused(): boolean { return appFocused }

/**
 * 跑完通知的统一出口：**先判偏好、再判聚焦、最后才发**。缺省 none 或未注入发送口都直接
 * 返回，绝不为了「看起来在通知」而发一条没人要的通知（§1.6：不拿空动作冒充动作）。
 */
export function notifyOnComplete(p: Omit<NotifyPayload, 'pref'> & { pref?: NotifyPref }): void {
  const pref = normalizeNotify(p.pref)
  if (!shouldNotify(pref, appFocused) || !sink) return
  sink({ id: p.id, kind: p.kind, name: p.name, status: p.status, pref, at: p.at })
}