/**
 * core-cook-stats.ts — 跨轮 Cook 聚合（Avg/Min/Max/Count 四统计）
 * ============================================================================
 * 对齐 Houdini Node Info 的 PerfStats 口径（cookAvg / cookMin / cookMax / 次数），
 * 但数据源是本仓已有的两份：
 *   1. core-node-status 的 NodeRuntimeInfo（status / cookCount / revision / cached / duration）；
 *   2. task-run-records 的 RunNodeRecord.durationMs（逐轮逐节点实测耗时）。
 * 产出只作日志窗第三页「Cook 统计」，绝不混排进六列事件日志表格（1408 举证裁定）。
 * 纯函数、无 Vue 依赖、无副作用；坏样本只跳过，不编造数值。
 */

/** 一条 Cook 样本：某节点某一轮的耗时读数（毫秒）与可选的引擎 cook 计数。 */
export interface CookSample {
  nodeId: string
  durationMs?: number | null
  cookCount?: number | null
}

/** 单节点聚合结果：count=有有效耗时的轮数；avg/min/max 为耗时统计；cookCount 为引擎计数累计。 */
export interface CookStat {
  nodeId: string
  count: number
  avgMs: number
  minMs: number
  maxMs: number
  cookCount: number
}

/**
 * 跨轮聚合：按 nodeId 分组，对有效耗时（有限非负数）求 count/avg/min/max。
 * 无效样本（durationMs 缺失 / 负数 / NaN）不进统计也不计轮数；
 * 一条有效耗时都没有的节点不出现在结果里（读不到 ≠ 0 毫秒）。
 */
export function aggregateCookStats(samples: Iterable<CookSample> | null | undefined): CookStat[] {
  const byNode = new Map<string, { durations: number[]; cooks: number }>()
  for (const s of samples ?? []) {
    if (!s || typeof s !== 'object') continue
    const nodeId = String((s as CookSample).nodeId ?? '').trim()
    if (!nodeId) continue
    let rec = byNode.get(nodeId)
    if (!rec) { rec = { durations: [], cooks: 0 }; byNode.set(nodeId, rec) }
    const rawDuration = (s as CookSample).durationMs
    if (rawDuration == null) continue
    const d = Number(rawDuration)
    if (Number.isFinite(d) && d >= 0) rec.durations.push(d)
    const c = Number((s as CookSample).cookCount)
    if (Number.isFinite(c) && c > 0) rec.cooks += c
  }
  const out: CookStat[] = []
  const ids = [...byNode.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  for (const nodeId of ids) {
    const rec = byNode.get(nodeId)!
    if (!rec.durations.length) continue
    const durations = rec.durations
    const sum = durations.reduce((x, y) => x + y, 0)
    out.push({
      nodeId,
      count: durations.length,
      avgMs: sum / durations.length,
      minMs: Math.min(...durations),
      maxMs: Math.max(...durations),
      cookCount: rec.cooks,
    })
  }
  return out
}

/**
 * 从 run-records（RunRecord[]）摊平出 Cook 样本：只取逐节点 durationMs；
 * 结构不对的记录/节点直接跳过（旧记录、坏数据都不抛错）。
 */
export function cookStatsFromRunRecords(records: unknown): CookSample[] {
  const out: CookSample[] = []
  if (!Array.isArray(records)) return out
  for (const r of records) {
    if (!r || typeof r !== 'object') continue
    const nodes = (r as { nodes?: unknown }).nodes
    if (!Array.isArray(nodes)) continue
    for (const n of nodes) {
      if (!n || typeof n !== 'object') continue
      const nodeId = String((n as { nodeId?: unknown }).nodeId ?? '')
      if (!nodeId) continue
      out.push({ nodeId, durationMs: (n as { durationMs?: unknown }).durationMs as number | null | undefined })
    }
  }
  return out
}
