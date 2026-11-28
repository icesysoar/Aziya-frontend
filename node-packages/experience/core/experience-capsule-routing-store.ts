/**
 * capsule-routing-store.ts — 胶囊 routing 复用的落盘单点（）
 * ============================================================================
 * 事件流：`.aziya/memory-state/capsule-routing.jsonl`（append-only 事件行）——
 *   {at, capsuleId, domain, agentId}
 * 读口折叠出每枚胶囊的复用次数（foldCapsuleRouted，纯函数在 experience-core —— 本文件只读写，
 * 与 gene-stats-store 同一分工）。样本来源（两处真实信号，全部不编）：
 *   单聊 / 画布回合收尾（App.vue → POST /api/capsules/routed）
 *   群成员应答（scheduler → server 直写，与 gene-stats 的群聊侧同一条路数）
 * 只记真实发生的复用（装配命中 / 手动复用）；零命中不记 —— 复用没有对照组。
 */
import { CAPSULE_ROUTING_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import {
  normalizeCapsuleRoutingEvent,
  foldCapsuleRouted,
  type CapsuleRoutingEvent,
} from './experience-core.ts'
/** 读全部复用事件（写入序 = 时间序；滞老判据读时吃这一份原始流） */
export function readCapsuleRoutingEvents(): { events: CapsuleRoutingEvent[]; badLines: number } {
  const { items, badLines } = readJsonl<CapsuleRoutingEvent>(CAPSULE_ROUTING_FILE)
  return { events: items, badLines }
}

/** 入账一批复用事件：逐条 normalize（非法如实拒收并计数），合法的追加落盘 */
export function recordCapsuleRouting(
  inputs: Array<Partial<CapsuleRoutingEvent>>,
): { ok: boolean; appended: number; rejected: number; error?: string } {
  const list = Array.isArray(inputs) ? inputs : []
  const good: CapsuleRoutingEvent[] = []
  let rejected = 0
  for (const raw of list) {
    const e = normalizeCapsuleRoutingEvent(raw)
    if (e) good.push(e)
    else rejected += 1
  }
  if (!good.length) return { ok: rejected === 0, appended: 0, rejected }
  try {
    appendJsonl(CAPSULE_ROUTING_FILE, good)
    return { ok: true, appended: good.length, rejected }
  } catch (e) {
    return { ok: false, appended: 0, rejected, error: `复用事件落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 折叠读：每枚胶囊的复用次数（面板「被复用 N 次」与 /api/capsules join 的共同数据源） */
export function readCapsuleRoutedCounts(): { counts: Record<string, number>; events: number; badLines: number } {
  const { events, badLines } = readCapsuleRoutingEvents()
  return { counts: foldCapsuleRouted(events), events: events.length, badLines }
}