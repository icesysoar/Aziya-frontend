/**
 * fs-segment.ts — 「id → 文件名安全段」的唯一实现（白名单直用，其余 `_enc_`+base64url）。
 * ============================================================================
 * 助手目录名、频道文件名、会话文件名、工作流页文件名、知识库 owner 目录五处各写过一份
 * 同一个正则与同一条编码式；分叉的后果不是风格 —— 同一份 id 在一处直用、另一处加 `_enc_`，
 * 重启后就读不到自己刚写的那份档。判据只住这一份。
 */
const PLAIN = /^[A-Za-z0-9_-]{1,64}$/

/** 白名单 id 原样返回；其余编码成 `_enc_`+base64url（字母数字与 `-`/`_`，天然文件名安全）。 */
export function safeFileSegment(id: string): string {
  return PLAIN.test(id) ? id : '_enc_' + Buffer.from(id, 'utf-8').toString('base64url')
}
