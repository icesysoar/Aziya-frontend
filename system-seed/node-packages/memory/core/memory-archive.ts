/**
 * memory-archive.ts — 记忆体量红线的判据本体（第2件的存储侧那一半）
 * ============================================================================
 * 注入侧已经有 32KB 的闸（prompt-budget），但那是「每轮带多少」；盘上的文件没人管：
 * agent memory 的旧口径是「磁盘上不过期即不删、MVP 不做定时清扫」，写侧只靠滚动 200 条上限。
 * 本模块补另一半：**文件超线就按「最旧优先」搬进归档，主文件留一行指针，一条都不丢**。
 *
 * 三条口径（都是可核验的，不是嘱咐）：
 *  · 只搬不丢：被搬走的条目整条追加进归档 JSONL，主文件只少不多；
 *  · 至少留一条：哪怕单条自己就超线，也留最新那条在主文件（空文件比超线更难解释）；
 *  · 搬完必须真的落回线内：算出 keep 之后复算一次，没落进去就再搬（有界循环，不死循环）。
 * 本模块零 IO（序列化由调用方注入），两个记忆库共用同一把尺子。
 */

/** 单个记忆文件的上限 32KB。2026-10-23 本机读数：最大一份是用户记忆 12.1KB / 25 条，
 *  助手记忆 1.2–4.1KB —— 取当前最大量的两倍多，今天一刀不搬，某份开始野蛮生长时当场搬。 */
export const MEMORY_FILE_MAX_BYTES = 32 * 1024

export interface ArchivePlan<T> {
  /** 留在主文件里的（按原顺序） */
  keep: T[]
  /** 要搬进归档的（按时间从旧到新） */
  archive: T[]
  /** 搬完主文件的序列化字节数（调用方注入的 serialize 量的） */
  bytesAfter: number
  bytesBefore: number
}

/**
 * 给定全部条目与序列化函数，算出「留哪些、搬哪些」。
 * @param entries 条目（顺序由调用方保证）
 * @param serialize 把一个条目数组折成主文件正文（与真实写盘同一份序列化）
 * @param opts.maxBytes 线（缺省 MEMORY_FILE_MAX_BYTES）
 * @param opts.keepMin 至少留几条（缺省 1）
 * @param opts.dropFrom 从哪一头搬。⚠ **两个库的存储顺序相反**（2026-10-23 核实）：
 *   助手记忆 `long-term.json` 是**新→旧**（从尾部搬最旧，`'end'`）；
 *   用户记忆 `user-memory.json` 是**旧→新**（从头部搬最旧，`'start'`）。
 *   用错方向会把最新的搬走、把最旧的留在主文件 —— 而且文件看着更小了，很能骗过人。
 */
export function planArchiveBySize<T>(
  entries: T[],
  serialize: (keep: T[]) => string,
  opts: { maxBytes?: number; keepMin?: number; dropFrom?: 'end' | 'start' } = {},
): ArchivePlan<T> {
  const maxBytes = Number.isFinite(Number(opts.maxBytes)) && Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MEMORY_FILE_MAX_BYTES
  const keepMin = Math.max(1, Math.floor(Number(opts.keepMin)) || 1)
  const dropFrom = opts.dropFrom === 'start' ? 'start' : 'end'
  const all = Array.isArray(entries) ? entries.slice() : []
  const bytesBefore = byteLen(serialize(all))
  if (bytesBefore <= maxBytes) return { keep: all, archive: [], bytesAfter: bytesBefore, bytesBefore }
  const archive: T[] = []
  const keep = all.slice()
  // 至少留 keepMin 条：从被搬的那一头一条条取，取到进线为止
  while (keep.length > keepMin && byteLen(serialize(keep)) > maxBytes) {
    archive.push((dropFrom === 'start' ? keep.shift() : keep.pop()) as T)
  }
  // 两种方向取出来的都天然是**旧→新**（追加进 JSONL 后即时间序）：
  //   新→旧 数组上 pop() 先得到最旧的；旧→新 数组上 shift() 也先得到最旧的。不需要再反转。
  return { keep, archive, bytesAfter: byteLen(serialize(keep)), bytesBefore }
}

/** 归档文件按「旧→新」追加，读回来时天然是时间序；这里只负责把条目折成 JSONL 行 */
export function archiveLines(entries: unknown[]): string {
  return entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '')
}

/** 归档文件名：按搬走那一刻的月份分卷（同月多次搬 = 同一个文件继续追加） */
export function archiveFileName(base: string, date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  return `${base}-${y}${m}.jsonl`
}

function byteLen(s: string): number {
  return s.length ? new TextEncoder().encode(s).length : 0
}
