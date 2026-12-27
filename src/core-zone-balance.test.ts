/* core-zone-balance.test.ts — assignBalancedZones 行为基线（2026-11-29 用户裁定：三栏数量差 ≤ 1）。
   以真实代码行为建档：候选池均衡、记录/声明/几何三个前置档、空输入与全已有栏。 */
import { describe, expect, it } from 'vitest'
import { assignBalancedZones, type ZoneCandidate } from './core-zone-balance.ts'

const OPTS = { viewportW: 1000 }

function maxDiff(counts: { left: number; center: number; right: number }): number {
  const v = [counts.left, counts.center, counts.right]
  return Math.max(...v) - Math.min(...v)
}

describe('assignBalancedZones：三栏均衡基线', () => {
  it('空输入：不丢不造，counts 全 0', () => {
    const r = assignBalancedZones([], OPTS)
    expect(r.zones.size).toBe(0)
    expect(r.balanced).toBe(0)
    expect(r.counts).toEqual({ left: 0, center: 0, right: 0 })
  })

  it('候选池均衡：10 个无记录无声明节点 → 三栏数量差 ≤ 1，且每个 id 都有栏位', () => {
    const list: ZoneCandidate[] = Array.from({ length: 10 }, (_, i) => ({
      id: `n${i}`, x: 400 + i, y: i * 10, // 全落在中部，viewportW=1000 时不进边缘带
    }))
    const r = assignBalancedZones(list, OPTS)
    expect(r.zones.size).toBe(10)
    expect(r.balanced).toBe(10)
    expect(maxDiff(r.counts)).toBeLessThanOrEqual(1)
    // 10 个节点按 left→center→right 循环补最少栏：4/3/3
    expect(r.counts).toEqual({ left: 4, center: 3, right: 3 })
  })

  it('全已有栏（recorded）：不再进候选池，按记录原样落位', () => {
    const list: ZoneCandidate[] = [
      { id: 'a', x: 100, y: 0, recorded: 'left' },
      { id: 'b', x: 100, y: 10, recorded: 'left' },
      { id: 'c', x: 900, y: 20, recorded: 'right' },
    ]
    const r = assignBalancedZones(list, OPTS)
    expect(r.balanced).toBe(0)
    expect([...r.zones.entries()]).toEqual([['a', 'left'], ['b', 'left'], ['c', 'right']])
    expect(r.counts).toEqual({ left: 2, center: 0, right: 1 })
  })

  it('声明档：declared 为 left/right 直接落位，bottom 不参与三栏计数；declared=center 落候选池', () => {
    const list: ZoneCandidate[] = [
      { id: 'l', x: 500, y: 0, declared: 'left' },
      { id: 'r', x: 500, y: 10, declared: 'right' },
      { id: 'b', x: 500, y: 20, declared: 'bottom' },
      { id: 'm', x: 500, y: 30, declared: 'center' },
    ]
    const r = assignBalancedZones(list, OPTS)
    expect(r.zones.get('l')).toBe('left')
    expect(r.zones.get('r')).toBe('right')
    expect(r.zones.get('b')).toBe('bottom')
    expect(r.balanced).toBe(1)
    expect(r.zones.get('m')).toBe('center') // 池里只有它一个，平手取左……见下条
  })

  it('几何档：中心 x 落在外侧 edge 带内直接认编排意图', () => {
    const list: ZoneCandidate[] = [
      { id: 'edgeL', x: 0, y: 0, w: 100 },   // cx=50 < 1000*0.12
      { id: 'edgeR', x: 900, y: 0, w: 100 }, // cx=950 > 1000*0.88
      { id: 'mid', x: 450, y: 0, w: 100 },   // cx=500 中部
    ]
    const r = assignBalancedZones(list, OPTS)
    expect(r.zones.get('edgeL')).toBe('left')
    expect(r.zones.get('edgeR')).toBe('right')
    expect(r.balanced).toBe(1)
  })

  it('记录优先于声明与几何；viewportW≤0 时跳过几何判定全进候选池', () => {
    const list: ZoneCandidate[] = [
      { id: 'a', x: 0, y: 0, w: 10, recorded: 'right', declared: 'left' },
      { id: 'b', x: 900, y: 0, w: 10 },
    ]
    const r = assignBalancedZones(list, { viewportW: 0 })
    expect(r.zones.get('a')).toBe('right') // ① 记录最优先
    expect(r.balanced).toBe(1)             // b 无记录，viewportW=0 ⇒ 几何档跳过，进池
    expect(r.zones.get('b')).toBeTruthy()
  })

  it('重复 id 只认第一次；坏项（无 id）被跳过', () => {
    const list: ZoneCandidate[] = [
      { id: 'dup', x: 0, y: 0, recorded: 'left' },
      { id: 'dup', x: 900, y: 0, recorded: 'right' },
      { id: '', x: 0, y: 0 },
    ]
    const r = assignBalancedZones(list, OPTS)
    expect(r.zones.size).toBe(1)
    expect(r.zones.get('dup')).toBe('left')
  })

  it('均衡是确定性的：同输入两次调用结果一致（可单测基线）', () => {
    const list: ZoneCandidate[] = Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, x: 400, y: i }))
    const a = assignBalancedZones(list, OPTS)
    const b = assignBalancedZones(list, OPTS)
    expect([...a.zones.entries()]).toEqual([...b.zones.entries()])
    expect(maxDiff(a.counts)).toBeLessThanOrEqual(1)
  })
})