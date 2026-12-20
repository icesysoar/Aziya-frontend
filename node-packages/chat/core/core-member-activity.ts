'use strict'
/**
 * member-activity.ts — 群聊「成员正在动哪件手」的内存态单点（进程重启即清零）。
 * ============================================================================
 * 病根：群成员的一次回复是后端 ticker 里跑的一整轮工具环，跑完才把消息落到频道。
 * 于是本地大模型那 90s+ 里界面只有三个点 —— 单聊早就有「排队中 / 执行中 / 已中断」逐件收口，
 * 群里一个字都没有（用户据此判「她什么都没做」，而真相是她正在做，宪法 §1.6 的反面）。
 *
 * 口径五条（写给下一个改这里的人）：
 * ① **内存态、不落盘**。频道文档每 2s 整份快照写盘（`channels-store.ts` 无字段白名单），
 *    把瞬时进度挂到消息上就是往用户的 `.aziya/channels/` 里写半截状态 —— 崩一次留一条
 *    永远「执行中」的假消息。所以这一格与消息本体分开，读口现取现给。
 * ② **读口判陈旧**。崩溃/被杀的轮次没人来 clear，所以 `STALE_MS` 之外的条目在读取时直接丢，
 *    不靠写者记得收尾（同 `assistant-activity.ts` 那条「启动即空 + 读口带时刻」的兜底形状）。
 * ③ 一件调用一行，按 callId 原位覆盖：名到 → 派发 → 收口是**同一行**三次改状态，
 *    不是三行（dsh 按 callId 归并同一条判据；本仓的触发点见 tool-preparing-wire）。
 * ④ 只数这一轮：一次回复结束就整条摘掉，最终那份痕迹由消息自己的 `origin.toolCalls` 说
 *    （两处各留一份历史 = 两份迟早对不上）。
 * ⑤ 不做并发仲裁：同频道多个成员同时在跑就各给各的条目，谁先谁说第二行，不排序不合并。
 */
import type { ToolCallStatus } from '../../tool/core/tool-call-record.ts'
/** 超过这么久没人再动 ⇒ 按「这一轮已经不在了」处理（读时丢弃，不写回） */
export const STALE_MS = 180_000

export interface MemberCallRow {
  id: string
  name: string
  status: ToolCallStatus
  /** 第一次见到这条调用的时刻（ms） */
  at: number
  /** 最后一次改状态的时刻（ms）—— 判陈旧靠这一格，不是 since */
  lastAt: number
}

export interface MemberActivityRow {
  channel: string
  memberId: string
  /** 这一轮开始时刻（ms）—— 界面那行「已经 42s」靠它 */
  since: number
  /** 最近一次任何变化（ms）—— 判陈旧靠它，不靠 since */
  lastAt: number
  calls: MemberCallRow[]
  /** 「说过一句 → 动了这批手 → 又说一句」的时序（对齐 dsh 的 assistant blocks）：内部存 id */
  parts: Array<MemberPartRef>
}

interface MemberPartRef {
  kind: 'say' | 'tools'
  /** kind === 'say' 的正文 */
  text: string
  /** kind === 'tools' 那批调用（按首次点名顺序） */
  ids: string[]
}

/** 读口给界面的时序：工具那一段直接给行本体，界面不必再拿 id 去翻一遍 */
export type MemberProcessPart =
  | { kind: 'say'; text: string }
  | { kind: 'tools'; calls: MemberCallRow[] }

export interface MemberActivitySnapshotRow extends Omit<MemberActivityRow, 'parts'> {
  parts: MemberProcessPart[]
}

const rows = new Map<string, MemberActivityRow>()
const key = (channel: string, memberId: string) => `${channel}\u0000${memberId}`

/** 只给没超时的条目；顺手把过期的从表里摘掉（不摘就是永不释放的内存 + 假「在跑」） */
function live(k: string, nowMs: number): MemberActivityRow | null {
  const r = rows.get(k)
  if (!r) return null
  if (nowMs - r.lastAt > STALE_MS) {
    rows.delete(k)
    return null
  }
  return r
}

/** 这一轮开始了（还没有任何工具）—— 界面此刻能说「她在想」，但不能编一件工具出来 */
export function markMemberWorking(channel: string, memberId: string, at = Date.now()): MemberActivityRow {
  const k = key(channel, memberId)
  const prev = rows.get(k)
  const row: MemberActivityRow = prev
    ? { ...prev, lastAt: at }
    : { channel, memberId, since: at, lastAt: at, calls: [], parts: [] }
  rows.set(k, row)
  return row
}

/**
 * 模型正在吐的一句话（流式增量）⇒ 接在时序尾巴上。
 * 为什么这么接：单聊那边是把增量追加进气泡正文，群聊这一轮还没落成消息（频道文档只在
 * 说出口时才写），所以现况这一格必须自己留着这半句，否则界面那 90s 里还是只有三个点。
 * 与工具同一条时序：工具一来就封住这一段，下一次增量开新的一段 —— 这正是
 * 「说了一句 → 做了两件事 → 又说一句」那个形状。
 */
export function appendMemberText(
  channel: string,
  memberId: string,
  delta: string,
  at = Date.now(),
): MemberActivityRow | null {
  const text = String(delta || '')
  if (!text) return null
  const row = markMemberWorking(channel, memberId, at)
  const last = row.parts[row.parts.length - 1]
  if (last && last.kind === 'say') last.text += text
  else row.parts.push({ kind: 'say', text, ids: [] })
  return row
}

/**
 * 一条工具调用的状态变化。`rec` 取自内核冒泡（call-llm 的 onToolProgress 那份记录），
 * 刻意只取三格：多余的 duration/usage 这一屏不吃，接进来就是第二份读数口径。
 */
export function reportMemberTool(
  channel: string,
  memberId: string,
  rec: { id?: unknown; name?: unknown; status?: unknown },
  at = Date.now(),
): MemberActivityRow | null {
  const id = String(rec?.id || '')
  const name = String(rec?.name || '')
  if (!id || !name) return null
  const status = (['preparing', 'running', 'success', 'failed', 'stopped'] as string[])
    .includes(String(rec?.status)) ? (String(rec.status) as ToolCallStatus) : 'running'
  const row = markMemberWorking(channel, memberId, at)
  const at2 = row.calls.findIndex((c) => c.id === id)
  if (at2 >= 0) row.calls[at2] = { ...row.calls[at2], name, status, lastAt: at }
  else row.calls.push({ id, name, status, at, lastAt: at })
  const last = row.parts[row.parts.length - 1]
  if (last && last.kind === 'tools') {
    if (!last.ids.includes(id)) last.ids.push(id)
  } else {
    row.parts.push({ kind: 'tools', text: '', ids: [id] })
  }
  return row
}

/** 这一轮结束了（成功、失败、被中止都算）⇒ 整条摘掉，之后的历史归消息本体说 */
export function clearMemberWorking(channel: string, memberId: string): void {
  rows.delete(key(channel, memberId))
}

/** 某频道的现况快照（读时判陈旧） */
export function memberActivitySnapshot(channel: string, nowMs = Date.now()): MemberActivitySnapshotRow[] {
  const out: MemberActivitySnapshotRow[] = []
  for (const [k, r] of [...rows]) {
    if (r.channel !== channel) continue
    const alive = live(k, nowMs)
    if (!alive) continue
    const calls = alive.calls.map((c) => ({ ...c }))
    const byId = new Map(calls.map((c) => [c.id, c]))
    // 没有时序的老条目（或一条话都还没吐、也没点名工具）⇒ 退回「只有这一批工具」那一形状，
    // 不编一段不存在的正文。工具那一段按 id 现查，未登记的 id 丢掉（不给界面一行无名的空行）。
    const parts: MemberProcessPart[] = alive.parts.length
      ? alive.parts.map((p) => p.kind === 'say'
        ? { kind: 'say', text: p.text }
        : { kind: 'tools', calls: p.ids.map((id) => byId.get(id)).filter((c): c is MemberCallRow => !!c) })
      : (calls.length ? [{ kind: 'tools', calls }] : [])
    out.push({ ...alive, calls, parts })
  }
  return out
}

/** 测试与自检用：清空整表（生产代码不调 —— 收尾走 clearMemberWorking） */
export function __resetMemberActivity(): void {
  rows.clear()
}
