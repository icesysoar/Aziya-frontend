/**
 * 全仓唯一的一把 token 估算尺子（前后端共读，宪法 §0 硬规则 2「同一事实只在一处定义」）。
 * 中文 1.5 字/token、其余 4 字/token。这两个数是**量出来的**，2026-10-23 拿 bonsai2-27b
 * 引擎亲口报的 `usage.prompt_tokens` 校准：纯中文 3,480 字 → 2,254 tok（1.544 字/tok）、
 * 纯拉丁 20,000 字 → 5,687 tok（3.517 字/tok）、300,000 字中文长串 → 176,529 tok（1.70）。
 * ⚠ 别退回「一律 /3」：那会把中文低估近一倍，于是估算说装得下、上游报 `n_prompt_tokens`
 * 超 `n_ctx` ⇒ 裁历史白裁一轮，用户看到的还是 400。宁可略高估（多裁一条），不可低估。
 */

const CJK_RANGES: Array<[number, number]> = [
  [0x3000, 0x9fff], // 中日韩统一表意文字 + 标点
  [0xac00, 0xf7ff], // 谚文
  [0xff00, 0xffef], // 半角/全角 Forms
]

function cjkChars(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (CJK_RANGES.some(([lo, hi]) => c >= lo && c <= hi)) n++
  }
  return n
}

/** 粗估一份内容占多少 token（字符串按字符量，其它先 JSON 化 —— 工具定义就是这种形状） */
export function estimateTokens(v: unknown): number {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '')
  const cjk = cjkChars(s)
  return Math.max(0, Math.round(cjk / 1.5 + (s.length - cjk) / 4))
}
