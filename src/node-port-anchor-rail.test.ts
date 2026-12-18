/**
 * 端口导轨采样（2026-12-19 用户反馈「有些接口偏左、有些间距很大」后的统一规则）：
 * Houdini NodeShapes 的 inputs/outputs 只是「满配导轨」（等距）。N ≤ M 时沿导轨
 * 以固定节距（一格）**居中**取 N 个，偶数口落在牌中线两侧各半格 —— 不再整组偏左；
 * 也不再把弧形两口拉到弧两端。N > M 时全跨压缩。
 */
import { describe, expect, it } from 'vitest'
import { anchorForPort, portAnchorsOf } from './node-port-anchors.ts'

describe('端口导轨采样：固定节距居中（对称无偏置）', () => {
  it('直边 tilted 2 端口对称落在牌中线两侧（各半格，不再 0.419/0.5 整组偏左）', () => {
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 2)!
    const a1 = anchorForPort('tilted', 'input', 1, 2)!
    expect(a0.x).toBeCloseTo((all[4].x + all[5].x) / 2, 6) // 0.4595
    expect(a1.x).toBeCloseTo((all[5].x + all[6].x) / 2, 6) // 0.5405
    expect((a0.x + a1.x) / 2).toBeCloseTo(0.5, 6)
    expect(a1.x - a0.x).toBeCloseTo(all[5].x - all[4].x, 6) // 节距 = 导轨一格
  })

  it('circle 2 输出口落在圆底弧中点两侧各一格（不再被拉到弧两端 0.185/0.8088）', () => {
    const all = portAnchorsOf('circle', 'output')
    const a0 = anchorForPort('circle', 'output', 0, 2)!
    const a1 = anchorForPort('circle', 'output', 1, 2)!
    expect(a0.x).toBeCloseTo(all[4].x, 6)
    expect(a1.x).toBeCloseTo(all[5].x, 6)
    expect(a1.x - a0.x).toBeLessThan(0.1) // 一格节距，不是整弧跨度
    // 弧线仍然生效：两口角度不同、y 沿弧变化
    expect(a0.angle).toBeCloseTo(all[4].angle, 6)
    expect(a1.angle).toBeCloseTo(all[5].angle, 6)
    expect(a1.y).toBeCloseTo(all[5].y, 6)
  })

  it('任意形状、任意 N≤M：组中心 = 导轨中点，相邻间距一致（无左偏）', () => {
    for (const shape of ['rect', 'tilted', 'bone', 'cigar', 'diamond', 'circle']) {
      for (const dir of ['input', 'output'] as const) {
        const all = portAnchorsOf(shape, dir)
        const M = all.length
        const mid = (all[0].x + all[M - 1].x) / 2
        for (let n = 1; n <= Math.min(6, M); n++) {
          const xs = Array.from({ length: n }, (_, i) => anchorForPort(shape, dir, i, n)!.x)
          // 导轨原始数据本身有 1e-3 级取整抖动，对称容差按 0.002（牌宽千分之二）
          expect(Math.abs((xs[0] + xs[n - 1]) / 2 - mid)).toBeLessThan(0.002) // 组中心=导轨中点
          if (n > 2) {
            // 等节距（格号线性）：弧上相邻 x 增量差仅来自导轨取整，≤0.012
            const gaps = xs.slice(1).map((x, i) => x - xs[i])
            expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.012)
          }
        }
      }
    }
  })

  it('circle 3 输出口：首、中、尾对称，中点 = 弧中点插值', () => {
    const all = portAnchorsOf('circle', 'output')
    const p = [0, 1, 2].map((i) => anchorForPort('circle', 'output', i, 3)!)
    expect(p[0].x).toBeCloseTo((all[3].x + all[4].x) / 2, 6)
    expect(p[1].x).toBeCloseTo((all[4].x + all[5].x) / 2, 6)
    expect(p[2].x).toBeCloseTo((all[5].x + all[6].x) / 2, 6)
    expect(p[2].x - p[0].x).toBeLessThan(0.2)
  })

  it('直边 3 端口仍居中取整格（未回退）', () => {
    const all = portAnchorsOf('tilted', 'input')
    const p = [0, 1, 2].map((i) => anchorForPort('tilted', 'input', i, 3)!)
    expect(p[0].x).toBeCloseTo(all[4].x, 6)
    expect(p[1].x).toBeCloseTo(all[5].x, 6)
    expect(p[2].x).toBeCloseTo(all[6].x, 6)
  })

  it('单端口恒在导轨中点（奇数格=正中格，偶数格=中间两格插值）', () => {
    expect(anchorForPort('tilted', 'input', 0, 1)!.x).toBeCloseTo(0.5, 6)
    const c = portAnchorsOf('circle', 'output')
    expect(anchorForPort('circle', 'output', 0, 1)!.x).toBeCloseTo((c[4].x + c[5].x) / 2, 6)
    const d = portAnchorsOf('diamond', 'input')
    expect(anchorForPort('diamond', 'input', 0, 1)!.x).toBeCloseTo((d[4].x + d[5].x) / 2, 6)
  })

  it('端口数恰好等于锚点数：逐点一一对应（导轨原值不变）', () => {
    const all = portAnchorsOf('circle', 'output')
    for (let i = 0; i < all.length; i++) {
      expect(anchorForPort('circle', 'output', i, all.length)!.x).toBeCloseTo(all[i].x, 6)
    }
  })

  it('不回退：端口数超锚点数仍在表跨内均匀压缩（对称）', () => {
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 15)!
    const a14 = anchorForPort('tilted', 'input', 14, 15)!
    expect(a0.x).toBeCloseTo(all[0].x, 6)
    expect(a14.x).toBeCloseTo(all[all.length - 1].x, 6)
    for (let i = 0; i < 15; i++) {
      const x = anchorForPort('tilted', 'input', i, 15)!.x
      expect(x).toBeGreaterThanOrEqual(Math.min(all[0].x, all[all.length - 1].x) - 1e-9)
      expect(x).toBeLessThanOrEqual(Math.max(all[0].x, all[all.length - 1].x) + 1e-9)
    }
  })
})
