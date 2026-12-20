/**
 * order-age.ts — 「这笔挂着多久了」的纯函数（第 2 轮改进）
 * ============================================================================
 * 2026-10-29 的事实：4 笔单从上午挂到收盘（`已报`）最后被判**废单**。盘中看板只写「已报」，
 * 人不知道它已经挂了 3 小时 —— 这一格就是把"挂了多久"摊出来，超过阈值加个提醒。
 * 只算挂单（终态不提醒）；时间单位兼容秒 / 毫秒 / 字符串。
 */
export function orderAgeMin(time: unknown, now: number = Date.now()): number | null {
  let t = Number(time)
  if (!Number.isFinite(t) || t <= 0) {
    const s = String(time ?? '')
    t = Number(s)
    if (!Number.isFinite(t) || t <= 0) return null
  }
  // 妙想回的是**秒**（10 位）；13 位当毫秒
  const ms = t > 1e12 ? t : t * 1000
  const d = now - ms
  if (d < 0) return null
  return Math.floor(d / 60000)
}

/** 纯函数：挂单提醒那一句（不足阈值给空串，别在每行都糊一句"1 分"） */
export function staleOrderText(time: unknown, state: string, now: number = Date.now(), thresholdMin = 30): string {
  if (/已成|废单|已撤/.test(String(state ?? ''))) return ''
  const m = orderAgeMin(time, now)
  if (m == null || m < thresholdMin) return ''
  return m >= 60 ? `已挂 ${Math.floor(m / 60)} 小时 ${m % 60} 分` : `已挂 ${m} 分`
}
