/**
 * core-file-write-guard.ts — 受控写文件的主进程参数判据（P1 / r36）。
 * 纯函数、零依赖（渲染层与主进程共用，不 import node:path / Buffer）：
 * 绝对路径（POSIX 根 / Windows 盘符 / UNC）+ 内容必须是字符串 + UTF-8 字节数 ≤ 20MB。
 * 目录存在性 / 目标是否普通文件由主进程在落盘前再过一道（这里只判参数形态）。
 */

export const MAX_TEXT_WRITE_BYTES = 20 * 1024 * 1024

export type TextWriteVerdict = { ok: true } | { ok: false; error: string }

/** UTF-8 字节数（按码点计算代理对，不依赖 Buffer / TextEncoder） */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i++ } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** 绝对路径判定：`/…`、`X:\…`、`X:/…`、`\\server\share…` */
export function isAbsoluteWritePath(abs: unknown): boolean {
  if (typeof abs !== 'string' || abs.length === 0) return false
  if (abs.startsWith('/')) return true
  if (/^[A-Za-z]:[\\/]/.test(abs)) return true
  if (abs.startsWith('\\\\')) return true
  return false
}

/** 校验一次写文本请求：不合法时返回可读中文原因（ok:false），合法返回 { ok: true } */
export function validateTextWrite(abs: unknown, text: unknown): TextWriteVerdict {
  if (!isAbsoluteWritePath(abs)) {
    return { ok: false, error: '需要绝对路径（不支持相对路径）' }
  }
  if (typeof text !== 'string') {
    return { ok: false, error: '文件内容必须是字符串' }
  }
  if (utf8ByteLength(text) > MAX_TEXT_WRITE_BYTES) {
    return { ok: false, error: '内容超过 20MB 上限，拒绝写入' }
  }
  return { ok: true }
}
