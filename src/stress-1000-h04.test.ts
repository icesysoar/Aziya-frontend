// @vitest-environment node
/** H04 stress test: 1000-node auto-generated chain loads and runs without crash. */
import { describe, expect, it } from 'vitest'
import { generateStressGraph, runStress1000 } from './stress-1000-h04.ts'

describe('H04 1000 节点图压力测试', () => {
  it('自动生成 ArraySrc→数值运算→合并 链：1000 节点 / 999 连线 / 无环', () => {
    const g = generateStressGraph(1000)
    expect(g.nodes.length).toBe(1000)
    expect(g.edges.length).toBe(999)
    const counts = { ArraySrc: 0, 数值运算: 0, 合并: 0 }
    for (const n of g.nodes) {
      expect(n.id in counts === false && n.type in counts).toBe(true)
      counts[n.type as keyof typeof counts]++
    }
    expect(counts).toEqual({ ArraySrc: 333, 数值运算: 333, 合并: 334 })
  })

  it('真实序列化/加载 + 真实执行引擎跑通 1000 节点，零错误且结果数值正确', async () => {
    const r = await runStress1000(1000)
    console.log('[H04 perf]', JSON.stringify({
      nodes: r.nodeCount, edges: r.edgeCount, generateMs: r.generateMs,
      serializeMs: r.serializeMs, loadMs: r.loadMs, runMs: r.runMs, totalMs: r.totalMs,
    }))
    expect(r.issues, r.issues.join(' ; ')).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.cycleCount).toBe(0)
    expect(r.orderLength).toBe(1000)
    expect(r.resultCount).toBe(1000)
    expect(r.errorCount).toBe(0)
    expect(r.finalResult).toEqual({ MERGED: 999 })
    expect(r.totalMs).toBeGreaterThan(0)
    expect(r.totalMs).toBeLessThan(15000)
  })

  it('小图同构验证：10 节点链终点 MERGED=9', async () => {
    const r = await runStress1000(10)
    expect(r.ok).toBe(true)
    expect(r.nodeCount).toBe(10)
    expect(r.finalResult).toEqual({ MERGED: 9 })
  })
})
