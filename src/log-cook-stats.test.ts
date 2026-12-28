// @vitest-environment node
/**
 * log-cook-stats.test.ts — T07：跨轮 Cook 聚合（Avg/Min/Max/Count 四统计）
 * 数据源口径：core-node-status 的 NodeRuntimeInfo（duration/cookCount）与 run-records 的
 * RunNodeRecord.durationMs；聚合结果只作日志窗第三页「Cook 统计」，不混排进六列表格。
 */
import { describe, expect, it } from 'vitest'
import { aggregateCookStats, cookStatsFromRunRecords, type CookSample } from './core-cook-stats.ts'

describe('T07 · Cook 聚合四字段（avg/min/max/count）', () => {
  it('单节点跨轮聚合：count=轮数，avg/min/max 为耗时统计', () => {
    const samples: CookSample[] = [
      { nodeId: 'a', durationMs: 10 },
      { nodeId: 'a', durationMs: 20 },
      { nodeId: 'a', durationMs: 30 },
    ]
    const stats = aggregateCookStats(samples)
    expect(stats).toHaveLength(1)
    expect(stats[0].nodeId).toBe('a')
    expect(stats[0].count).toBe(3)
    expect(stats[0].avgMs).toBe(20)
    expect(stats[0].minMs).toBe(10)
    expect(stats[0].maxMs).toBe(30)
  })

  it('多节点各自聚合、按 nodeId 稳定排序', () => {
    const stats = aggregateCookStats([
      { nodeId: 'b', durationMs: 5 },
      { nodeId: 'a', durationMs: 7 },
      { nodeId: 'b', durationMs: 15 },
    ])
    expect(stats.map((s) => s.nodeId)).toEqual(['a', 'b'])
    expect(stats[0]).toMatchObject({ count: 1, avgMs: 7, minMs: 7, maxMs: 7 })
    expect(stats[1]).toMatchObject({ count: 2, avgMs: 10, minMs: 5, maxMs: 15 })
  })

  it('坏样本不进统计：durationMs 缺失/负数/NaN 跳过，空输入返回空表', () => {
    const stats = aggregateCookStats([
      { nodeId: 'a', durationMs: null },
      { nodeId: 'a', durationMs: -3 },
      { nodeId: 'a' },
      { nodeId: '', durationMs: 5 },
      { nodeId: 'a', durationMs: 4 },
    ])
    expect(stats).toHaveLength(1)
    expect(stats[0]).toMatchObject({ nodeId: 'a', count: 1, avgMs: 4 })
    expect(aggregateCookStats([])).toEqual([])
    expect(aggregateCookStats(null)).toEqual([])
  })

  it('cookCount 累计（NodeRuntimeInfo 口径）：与耗时轮数分开计', () => {
    const stats = aggregateCookStats([
      { nodeId: 'a', durationMs: 10, cookCount: 2 },
      { nodeId: 'a', durationMs: 10, cookCount: 3 },
    ])
    expect(stats[0].cookCount).toBe(5)
    expect(stats[0].count).toBe(2)
  })
})

describe('T07 · run-records 数据源接入', () => {
  it('cookStatsFromRunRecords 把逐轮 RunNodeRecord.durationMs 摊平成样本', () => {
    const records = [
      { id: 'r1', nodes: [{ nodeId: 'a', durationMs: 10 }, { nodeId: 'b', durationMs: 20 }] },
      { id: 'r2', nodes: [{ nodeId: 'a', durationMs: 30 }, { nodeId: 'c', durationMs: null }] },
    ]
    const stats = aggregateCookStats(cookStatsFromRunRecords(records as never))
    const byId = Object.fromEntries(stats.map((s) => [s.nodeId, s]))
    expect(byId.a).toMatchObject({ count: 2, avgMs: 20, minMs: 10, maxMs: 30 })
    expect(byId.b).toMatchObject({ count: 1, avgMs: 20 })
    expect(byId.c).toBeUndefined()
  })

  it('空记录 / 坏记录不抛：返回空样本', () => {
    expect(cookStatsFromRunRecords([])).toEqual([])
    expect(cookStatsFromRunRecords(null as never)).toEqual([])
    expect(cookStatsFromRunRecords([{} as never])).toEqual([])
  })
})
