/**
 * beijing-time.ts — 渲染层那一份「盘上时刻 → 北京钟」（）
 * ============================================================================
 * 为什么要有这一格：妙想那几个读口的 `asOf` 是 **UTC**（今天之前还是 `toISOString().slice(0,19)`
 * 把 Z 截掉的裸串），而屏幕上摊给人看的必须是北京钟 —— 直接 `slice(11,19)` 会把「13:58 读的那一次盘」
 * 显示成「05:58」，看着像凌晨有人动过账户（2026-10-29 实测，我自己这一版刚踩）。
 * 判据一句话：**盘上是 UTC，屏幕要说北京钟**；后端那一份同判据在 `src/mock/stock-day-report.ts:beijingParts`
 * （两层各一份是因为渲染包不吃 `src/mock`，不是第二套口径）。
 * 读不出合法日期就原样给 —— 不拿「现在」凑一个读数时刻。
 * 锁：`stock-ui-skin` 的 beijingHms 那一组（裸串 / 带 Z / 坏串 + 两块板都吃这一份、不许再自己 slice）。
 */

/** 把裸 UTC（无时区后缀）补成可解析的 UTC 串 */
function asUtc(iso: string): string {
  const raw = String(iso ?? '').trim()
  return /T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw) ? `${raw}Z` : raw
}

/** HH:MM:SS（北京）。解析不出来 ⇒ 原样给秒位，不猜 */
export function beijingHms(iso: unknown): string {
  const raw = String(iso ?? '').trim()
  if (!raw) return ''
  const d = new Date(asUtc(raw))
  if (!Number.isFinite(d.getTime())) return raw.slice(11, 19)
  return d.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

/** YYYY-MM-DD HH:MM:SS（北京），给要把日期一起说的地方（账户板的「读到 …」） */
export function beijingStamp(iso: unknown): string {
  const raw = String(iso ?? '').trim()
  if (!raw) return ''
  const d = new Date(asUtc(raw))
  if (!Number.isFinite(d.getTime())) return raw
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

/**
 * MM-DD HH:mm（北京），给表格数字列对齐用的**短戳**（自动化任务的「下次运行」列）。
 * 原子化（2026-11-21 goal「重复节点原子化」）：原在 st-mainstation/automation-jobs.ts
 * 手抄一份（吃毫秒、出短戳，与本文件的 iso 全戳是两个读数），收编到北京钟家族：
 * 盘上时刻 → 北京钟的读数原子只住这一份，不许再各写一份 Intl 装配。
 */
export function beijingShortStamp(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(ms))
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}
