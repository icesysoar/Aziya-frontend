/**
 * evolution-events-store.ts — 进化事件流的落盘单点（，B-5 feedback_envelope）
 * ============================================================================
 * 事件流：`.aziya/memory-state/evolution-events.jsonl`（append-only 事件行）——
 *   {at, type, intent, genes_used, outcome, error?}
 * 三类写点全在服务端（无 HTTP 写口，客户端经 GET /api/evolution/events 只读）：
 *   consolidate（提炼：runCycle 成功有产出 / 失败；零产出空转不记）
 *   adopt（采纳：候选 → 私有基因库；真正落库才记，与 noteAdopted 同口径）
 *   routed（胶囊复用：真落盘才记，与 noteRouted 同口径）
 * normalize / fold 纯函数在 experience-core —— 本文件只读写，与 capsule-routing-store 同一分工。
 */
import { EVOLUTION_EVENTS_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import {
  normalizeEvolutionEvent,
  type EvolutionEvent,
} from './experience-core.ts'
/** 入账一条进化事件（三写点的便捷口）：normalize 拒收如实回报，不静默丢（返回与批量口同形状，appended ∈ {0,1}） */
export function recordEvolutionEvent(
  input: Partial<EvolutionEvent> | null | undefined,
): { ok: boolean; appended: number; rejected: number; error?: string } {
  return recordEvolutionEvents([input])
}

/** 入账一批进化事件：逐条 normalize（非法如实拒收并计数），合法的追加落盘 */
export function recordEvolutionEvents(
  inputs: Array<Partial<EvolutionEvent> | null | undefined>,
): { ok: boolean; appended: number; rejected: number; error?: string } {
  const list = Array.isArray(inputs) ? inputs : []
  const good: EvolutionEvent[] = []
  let rejected = 0
  for (const raw of list) {
    const e = normalizeEvolutionEvent(raw)
    if (e) good.push(e)
    else rejected += 1
  }
  if (!good.length) return { ok: rejected === 0, appended: 0, rejected, ...(rejected ? { error: `全部 ${rejected} 条事件非法拒收` } : {}) }
  try {
    appendJsonl(EVOLUTION_EVENTS_FILE, good)
    return { ok: true, appended: good.length, rejected }
  } catch (e) {
    return { ok: false, appended: 0, rejected, error: `进化事件落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 读全部进化事件（写入序 = 时间序，旧→新；读口翻新→旧由路由层 reverse） */
export function readEvolutionEvents(): { events: EvolutionEvent[]; badLines: number } {
  const { items, badLines } = readJsonl<EvolutionEvent>(EVOLUTION_EVENTS_FILE)
  return { events: items.filter((e) => e && typeof e === 'object'), badLines }
}
