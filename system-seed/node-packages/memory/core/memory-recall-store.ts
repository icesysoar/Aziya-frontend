/**
 * memory-recall-store.ts — 记忆召回流水的落盘单点（M5，）
 * 事件流 `.aziya/memory-state/memory-recall.jsonl`（append-only，与 capsule-routing 同款）。
 * 逐行 JSON + 坏行跳过；读口按 agentId 折叠成 hit/inject 计数（判据住 lib/memory-recall.ts）。
 */
import { MEMORY_RECALL_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import {
  normalizeMemoryRecallEvent,
  foldMemoryRecall,
  type MemoryRecallEvent,
} from './memory-recall.ts'
export function readMemoryRecall() {
  const { items, badLines: parseBad } = readJsonl<Record<string, unknown>>(MEMORY_RECALL_FILE)
  const good: MemoryRecallEvent[] = []
  let schemaBad = 0
  for (const it of items) {
    const e = normalizeMemoryRecallEvent(it)
    if (e) good.push(e)
    else schemaBad += 1
  }
  const folded = foldMemoryRecall(good)
  return {
    byAgent: folded.byAgent,
    totals: folded.totals,
    events: good.length,
    badLines: parseBad + schemaBad,
  }
}

/** 入账一批召回事件：逐条 normalize（非法如实拒收并计数），合法才追加落盘。 */
export function recordMemoryRecall(
  inputs: Array<Record<string, unknown> | undefined | null>,
): { ok: boolean; appended: number; rejected: number; error?: string } {
  const list = Array.isArray(inputs) ? inputs : []
  const good: MemoryRecallEvent[] = []
  let rejected = 0
  for (const raw of list) {
    const e = normalizeMemoryRecallEvent(raw)
    if (e) good.push(e)
    else rejected += 1
  }
  if (!good.length) return { ok: rejected === 0, appended: 0, rejected }
  try {
    appendJsonl(MEMORY_RECALL_FILE, good)
    return { ok: true, appended: good.length, rejected }
  } catch (e) {
    return {
      ok: false,
      appended: 0,
      rejected,
      error: `记忆召回流水落盘失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

/** 发送链路里的火-and-forget：记召回读数，绝不抛、绝不阻断（记忆是增益项，不是依赖项）。 */
export function recordRecallBestEffort(inputs: Array<Record<string, unknown> | undefined | null>): void {
  try {
    recordMemoryRecall(inputs)
  } catch {
    /* 读数记不了也不影响发送；静默降级（与 assembleMemorySection 同一口径）。 */
  }
}
