/**
 * utf8-tail.ts — 从 Buffer 尾部取「最近 N 字节」并安全解码
 * ============================================================================
 * 直接 `buf.subarray(buf.length - n).toString('utf8')` 有一个真 bug：起点若落在**多字节字符中间**，
 * 那段残缺字节会被解码成 U+FFFD（界面上就是「验��报告」——3 字节的汉字被从第 2 字节切开）。
 * 这里把起点右移到下一个字符边界：宁可少几个字节，也不吐乱码。
 */

/** 续字节（UTF-8 continuation）判定：0b10xxxxxx */
function isContinuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80
}

/** 取 Buffer 末尾至多 maxBytes 字节，并在 UTF-8 字符边界上解码 */
export function utf8Tail(buf: Buffer, maxBytes: number): string {
  if (buf.length <= 0) return ''
  let start = Math.max(0, buf.length - Math.max(0, Math.floor(maxBytes)))
  while (start < buf.length && isContinuation(buf[start])) start++
  return buf.subarray(start).toString('utf8')
}

/** 取 Buffer 开头至多 maxBytes 字节，并在 UTF-8 字符边界上解码（末尾残字一并丢掉） */
export function utf8Head(buf: Buffer, maxBytes: number): string {
  if (buf.length <= 0) return ''
  let end = Math.min(buf.length, Math.max(0, Math.floor(maxBytes)))
  // 末尾若停在多字节字符中间，往回退到起点（最多 3 字节），而不是解出 U+FFFD
  for (let i = 0; i < 4 && end > 0 && end < buf.length && isContinuation(buf[end]); i++) end--
  return buf.subarray(0, end).toString('utf8')
}
