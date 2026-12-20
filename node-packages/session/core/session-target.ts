/**
 * session-target.ts — 会话去向判定（收敛口） + 会话类型判定。
 * 收敛到唯一出口（全应用只消费它，不再各自判旧标记）。
 *
 * 两档 vocabulary，刻意分开：
 *  · `sessionKindOf` 回**数据上的类型**（standard / sideChat / superAgent）—— 写侧与读侧共读；
 *  · `resolveSessionTarget` 回**消息去向**（chat / sideChat / superAgent）—— 普通会话的去向叫
 *    `chat`（「跟助手聊天」），不是数据档的 `standard`。消费方判 superAgent 用同一枚值。
 *
 * 平滑迁移的核心（2026-11-08 实机夹具）：旧档只带 `meta.tempSession` 标记、没有 sessionKind，
 * 而新建会话会在创建处显式写 `sessionKind:'standard'`。若让 sessionKind 优先，旧档一旦被新代码
 * 建出来（带着 standard）就再也认不回 superAgent。所以**旧标记优先**：只要 legacy 标记还在，
 * 就认 superAgent，直到下一次写入把它迁成新形状（清标记 + 补 sessionKind）。
 */
import { LEGACY_TEMP_META_KEY, LEGACY_TEMP_TITLE } from '../../../src/dev-temp-session.ts'
export type SessionKind = 'standard' | 'sideChat' | 'superAgent'
export interface SessionTarget {
  kind: string
  sessionId: string
}

/**
 * 会话类型判定（判据唯一，收敛口）：
 * ① 旧档 legacy 标记还在 ⇒ superAgent（迁移未完成，标记优先于被新代码补上的 standard）；
 * ② 新数据认 sessionKind —— 合法值（standard / sideChat / superAgent）直接回；
 * ③ 没合法 sessionKind（旧档）⇒ 标题是「临时会话」才兜底成 superAgent；
 * ④ 其余（含无会话、sessionKind 为 'temp' 等非法值）⇒ standard。
 * 注意：标题**不是**类型证据 —— 显式写了 standard 的会话即便改名「临时会话」仍是 standard
 * （读侧不许盖过写侧）；只有「没有类型」的老记录才走标题兜底。
 */
export function sessionKindOf(
  doc:
    | {
      id?: string | undefined;
      sessionKind?: string | undefined;
      title?: string | undefined;
      meta?: Record<string, unknown> | undefined;
    }
    | null
    | undefined,
): SessionKind {
  if (!doc) return 'standard'
  const meta = (doc.meta || {}) as Record<string, unknown>
  // ① legacy 标记优先（写入/迁移旧标记不算判定，这里是读侧唯一兜底）
  if (meta[LEGACY_TEMP_META_KEY] === true || meta[LEGACY_TEMP_META_KEY] === 'true') return 'superAgent'
  // ② 新数据认类型值
  const kind = String(doc?.sessionKind || '')
  if (kind === 'standard' || kind === 'sideChat' || kind === 'superAgent') return kind
  // ③ 无类型的老记录才看旧标题
  if (doc.title === LEGACY_TEMP_TITLE) return 'superAgent'
  return 'standard'
}

/**
 * 会话去向判定：按目标 sid 在名单里定位那一条（不按数组第一条 / 不按 updatedAt），
 * 把数据档折成去向档（standard → chat）。找不到 ⇒ null（调用方据此「不是就不是」）。
 */
export function resolveSessionTarget(
  sessions: Array<{ id?: string, sessionKind?: string, title?: string, meta?: Record<string, unknown> }> | null | undefined,
  id?: string | null,
): SessionTarget | null {
  const list = Array.isArray(sessions) ? sessions : []
  const s = list.find((x) => String(x?.id || '') === String(id || ''))
  if (!s) return null
  const kind = sessionKindOf(s)
  return { kind: kind === 'standard' ? 'chat' : kind, sessionId: String(s.id || '') }
}