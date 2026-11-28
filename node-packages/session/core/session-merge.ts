/**
 * session-merge.ts — 会话文档冲突时的**消息级合并**（多窗口共用一份 data/sessions）
 * ============================================================================
 * 2026-10-22 接管实战实测：主窗与壳浏览器/内置浏览器同时打开时，A 窗把接管回复
 * 写进会话，B 窗拿着一份「还没有这条回复」的旧快照 PUT 撞 409；旧重试逻辑
 * 拉回服务端最新版后**只取了 version，却仍用本地旧 messages 重写** ⇒ 刚写进去的
 * 接管回复被整份覆盖、从账上消失（outbox 已 drain，话再也找不回）。
 *
 * 这里只做一件事：同一会话两份消息表按 id 合并，**只增不减**。
 *  - 同一 id：正文取更长的那份，工具卡按 id 合并（终态优先），takeover 取已定稿；
 *  - 服务端多出来的消息直接补进来；
 *  - 排序按 timestamp，保持时间线。
 * 不处理删除：删除由显式的 DELETE 口负责，不在冲突合并里猜。
 */

type AnyMsg = {
  id?: unknown
  role?: unknown
  timestamp?: unknown
  content?: unknown
  thinking?: unknown
  usage?: unknown
  takeover?: { working?: boolean; [k: string]: unknown } | null
  toolCalls?: Array<{ id?: unknown; status?: unknown; [k: string]: unknown }> | null
  [k: string]: unknown
}

const TERMINAL = new Set(['success', 'failed', 'stopped'])

function mergeCalls(local: AnyMsg['toolCalls'], server: AnyMsg['toolCalls']): AnyMsg['toolCalls'] {
  if (!Array.isArray(server) || !server.length) return local
  const out = Array.isArray(local) ? local.slice() : []
  for (const s of server) {
    if (!s || s.id === undefined) continue
    const at = out.findIndex((x) => String(x?.id) === String(s.id))
    if (at < 0) { out.push(s); continue }
    const l = out[at]
    const lTerminal = TERMINAL.has(String(l?.status))
    const sTerminal = TERMINAL.has(String(s?.status))
    // 终态优先：旧窗口手里那张还在 running，服务端已经 success/failed/stopped ⇒ 用服务端
    if (!lTerminal && sTerminal) out[at] = { ...l, ...s }
    else if (lTerminal && !sTerminal) { /* 本地终态更完整，保留 */ }
    else out[at] = { ...l, ...s }
  }
  return out
}

function sameId(l: AnyMsg, s: AnyMsg): boolean {
  return l && s && l.id !== undefined && String(l.id) === String(s.id)
}

/** 合并两份消息表（local 优先保字段，服务端补缺与终态）。纯函数，零 I/O。 */
export function mergeSessionMessages(local: AnyMsg[], server: AnyMsg[]): AnyMsg[] {
  const out: AnyMsg[] = Array.isArray(local) ? local.slice() : []
  for (const s of Array.isArray(server) ? server : []) {
    const at = out.findIndex((l) => sameId(l, s))
    if (at < 0) { out.push(s); continue }
    const l = out[at]
    const merged: AnyMsg = { ...l }
    // 正文 / 思考：更长的那份是「多说了几句」的那份（接管定稿正文字数必然大于空过程回合）
    if (String(s.content ?? '').length > String(l.content ?? '').length) merged.content = s.content
    if (String(s.thinking ?? '').length > String(l.thinking ?? '').length) merged.thinking = s.thinking
    if (s.usage && !l.usage) merged.usage = s.usage
    const calls = mergeCalls(l.toolCalls, s.toolCalls)
    if (calls) merged.toolCalls = calls
    if (s.takeover || l.takeover) {
      const working = l.takeover?.working === true && s.takeover?.working === true
      merged.takeover = { ...(l.takeover || {}), ...(s.takeover || {}), working }
    }
    out[at] = merged
  }
  return out.sort((a, b) => Number(a.timestamp ?? 0) - Number(b.timestamp ?? 0))
}
