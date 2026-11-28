/**
 * stock-board/format.ts — 炒股展示格式化助手（对齐参考系统 A股红涨绿跌 + mono 数字）
 * ============================================================================
 * 纯函数，供 st-* 十个 Board 与 useBoardResult 共用。不依赖 Vue，可单测。
 * ============================================================================
 */

/**
 * A股涨跌色 class：>0 红涨、<0 绿跌、0/NaN 不带色。
 * 起这两个类名指向**共用皮肤**（cap-board-skin.css 的 `.azb__num--rise / --fall`），
 * 不再是私有那份 `sb-up / sb-dn` —— 病灶是真的：`st-risk` 自己 scoped 里把这两枚**反过来**定义了一遍
 * （sb-dn 红、sb-up 绿），于是同一块应用里亏钱的票在那块板上是红色。颜色只许有一处定义。
 */
export function trendCls(v: number | null | undefined): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n === 0) return ''
  return n > 0 ? 'azb__num--rise' : 'azb__num--fall'
}

/** 带符号百分比（参考 +1.52% 风格，NaN → '—'） */
export function fmtPct(v: number | null | undefined, digits = 2): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${(n * 100).toFixed(digits)}%`
}

/** 金额千分位（NaN → '—'） */
export function fmtNum(v: number | null | undefined, digits = 0): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/**
 * 金额（F-11）：一律两位小数 + 千分位。
 * 此前同一屏里「可用资金 85308」与「买入 129,206 / 剩余 506,497」混着 0 位与千分位，
 * 看不出是不是同一口径的数和同一精度。金额只走这一个格式化。
 */
export function fmtMoney(v: number | null | undefined): string {
  return fmtNum(v, 2)
}

/** 价格（保留 3 位，NaN → '—'） */
export function fmtPrice(v: number | null | undefined): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return n.toFixed(3)
}

/**
 * 回撤百分比（与 fmtPct 同一号口径：负值 '-12.34%'、正值带 '+'、非数字 '—'）。
 * 回撤调用方一律传负值；四舍五入到 0 的极小值收成 '0.00%'，不出现肉眼误读的 '-0.00%'。
 */
export function fmtDd(v: number | null | undefined, digits = 2): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  const p = n * 100
  const fixed = p.toFixed(digits)
  if (parseFloat(fixed) === 0) return `${(0).toFixed(digits)}%`
  return `${p > 0 ? '+' : ''}${fixed}%`
}

/**
 * 回撤深浅分档（与 trendCls 同一命名族：0 / 非数字不带类）。
 * 只按幅度分档、不看符号（回撤的正负是记账口径，深浅看绝对值）：
 * ＜10% 不给额外类（保留调用处现有底色）、10%~20% → dd-mid、≥20% → dd-deep。
 */
export function ddCls(v: number | null | undefined): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n === 0) return ''
  const d = Math.abs(n)
  if (d < 0.10) return ''
  return d < 0.20 ? 'azb__num--dd-mid' : 'azb__num--dd-deep'
}