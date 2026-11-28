/**
 * prefix-reuse-watch.ts — 把「这一轮有没有白吞历史」变成一行有归因的日志
 * 实测（2026-10-23）：引擎 reuse 判据 = 上一轮 messages 是这一轮的**逐字前缀**（按条对齐），
 * 只加一轮命中 61–98%、改第 0 条一个数字命中 **0**；而我们的第 0 条确有按本轮检索的段，
 * 连续 5 轮里 4 对相邻轮有 **1 对**逐字不同 ⇒ 塌方真会发生。故把「命中率塌没塌」与
 * 「第 0 条变没变」各自量一遍再合起来说。
 * ⚠ 不许在第 0 条没变时硬说它是原因（读数不许过度标注）；本模块不改任何行为。
 */

export interface ReuseReading {
  promptTokens: number
  cachedTokens: number
  /** 这一轮发出去的第 0 条（system）正文；只用来做逐字对比，不进日志原文 */
  headText?: string
}

type Sink = (line: string) => void

/** 逐字对比用的小哈希（djb2）：只要"变没变"，不要密码学强度，也不许拿去当身份标识 */
function headFingerprint(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(16)
}

const lastByTarget = new Map<string, ReuseReading & { hitRatio: number; fp: string }>()

const DROP_FROM = 0.5
const DROP_TO = 0.08
const MIN_PROMPT_TOKENS = 2048

/**
 * 记一次读数并按需出声。
 * @param key 目标标识（提供方 + 模型 —— 同一台引擎的同一颗模型才算同一条序列）
 * @returns 是否出了声（给单测断言用，也方便调用方不改文案就能验）
 */
export function watchPrefixReuse(key: string, r: ReuseReading, log: Sink): boolean {
  const prompt = Number(r.promptTokens) || 0
  const cached = Math.max(0, Number(r.cachedTokens) || 0)
  const headText = typeof r.headText === 'string' ? r.headText : ''
  const fp = headText ? headFingerprint(headText) : ''
  if (prompt < MIN_PROMPT_TOKENS) return false
  const hit = cached / prompt
  const prev = lastByTarget.get(key)
  lastByTarget.set(key, { promptTokens: prompt, cachedTokens: cached, hitRatio: hit, fp })
  if (!prev || !(prev.hitRatio >= DROP_FROM && hit <= DROP_TO)) return false

  const headChanged = !!fp && !!prev.fp && fp !== prev.fp
  const headSame = !!fp && !!prev.fp && fp === prev.fp
  const cause = headChanged
    ? '原因量到了：第 0 条（system）这一轮逐字变了 —— 我们的装配里有按本轮问题检索的段（基因/胶囊/简报计数），' +
      '而引擎按"上一轮整个 messages 序列是这一轮的逐字前缀"匹配，第 0 条一变后面全不 reuse。'
    : headSame
      ? '第 0 条逐字没变 —— **不是**装配变动造成的，别按那个方向治（另找：尺寸门槛 / anchor 注册 / 换槽）。'
      : '这一路没带第 0 条正文回来，归因**判不出**（只报现象，不编原因）。'
  log(
    `[前缀命中] ${key}：上一轮 ${Math.round(prev.hitRatio * 100)}%（${prev.cachedTokens}/${prev.promptTokens} tok）` +
      `→ 本轮 ${Math.round(hit * 100)}%（${cached}/${prompt}）—— 这一轮把 ${prompt - cached} tok 从头重新吞了一遍。${cause}`,
  )
  return true
}

/** 单测/换进程时用得上：别把上一段的读数带进下一段 */
export function resetPrefixReuseWatch(): void {
  lastByTarget.clear()
}

export function lastPrefixReuseReading(key: string): (ReuseReading & { hitRatio: number; fp: string }) | undefined {
  return lastByTarget.get(key)
}
