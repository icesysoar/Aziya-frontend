/**
 * 端口锚点分布（2026-12-19 改版，用户拍板「Houdini 原版写死锚点什么样我们就什么样」）：
 *   · N ≤ M：从 M 个写死锚点等距取整数索引 j=floor((i+0.5)·M/N)，端口直接返回 anchors[j]，
 *     x/y/angle 全是 Houdini NodeShapes/*.json 原值，不插值。
 *   · N > M：沿锚点导轨线性插值压缩（原版不会发生的兜底）。
 * 原版取证：36 个形状 JSON 逐个写死锚点（rect 11 / squared 4 / bone 8 / circle 10…）；
 * 满配 N=M 时端口必须逐点落在锚点上——这是「按原版」的硬判据（见 node-port-source-truth.test.ts）。
 * 撤回的旧拟合公式 t=(i+0.5)/N×(M-1)：N=M 时首尾内缩半格（squared 首锚点差 10% 板宽），
 * 所谓「0px 误差」是 4 自由度拟合 3 点的过拟合，不成立。
 */
import { describe, expect, it } from 'vitest'
import { anchorForPort, portAnchorsOf } from './node-port-anchors.ts'

const rails: Array<[string, 'input' | 'output']> = [
  ['rect', 'input'], ['rect', 'output'],
  ['tilted', 'input'], ['tilted', 'output'],
  ['bone', 'input'], ['bone', 'output'],
  ['cigar', 'input'], ['cigar', 'output'],
  ['diamond', 'input'], ['diamond', 'output'],
  ['circle', 'input'], ['circle', 'output'],
]

describe('端口锚点：N≤M 取写死锚点 / N>M 插值兜底', () => {
  it('circle 2 输入口 = 写死锚点 a2/a7（x 0.3033 / 0.6927，isooffset 实拍最优整数解）', () => {
    const all = portAnchorsOf('circle', 'input')
    const a0 = anchorForPort('circle', 'input', 0, 2)!
    const a1 = anchorForPort('circle', 'input', 1, 2)!
    // j=floor(0.5*10/2)=2 / floor(1.5*10/2)=7 → 直接取 a2/a7 原版锚点
    expect(a0.x).toBeCloseTo(all[2].x, 6)
    expect(a1.x).toBeCloseTo(all[7].x, 6)
    expect(a0.x).toBeCloseTo(0.3033, 4)
    expect(a1.x).toBeCloseTo(0.6927, 4)
    expect(a0.angle).toBeCloseTo(all[2].angle, 6)
    expect(a1.angle).toBeCloseTo(all[7].angle, 6)
  })

  it('circle 2 输出口：写死锚点 a2/a7，角度逐口不同', () => {
    const all = portAnchorsOf('circle', 'output')
    const a0 = anchorForPort('circle', 'output', 0, 2)!
    const a1 = anchorForPort('circle', 'output', 1, 2)!
    expect(a0.x).toBeCloseTo(all[2].x, 6)
    expect(a1.x).toBeCloseTo(all[7].x, 6)
    expect(a0.angle).toBeCloseTo(all[2].angle, 6)
    expect(a1.angle).toBeCloseTo(all[7].angle, 6)
    expect(a0.angle).not.toBeCloseTo(a1.angle, 1)
  })

  it('单端口取中间写死锚点（circle → a5；tilted 奇格 → a5；bone 偶格 → a4）', () => {
    const c = portAnchorsOf('circle', 'output')
    const one = anchorForPort('circle', 'output', 0, 1)!
    expect(one.x).toBeCloseTo(c[5].x, 6)
    expect(one.angle).toBeCloseTo(c[5].angle, 6)
    expect(one.y).toBeCloseTo(c[5].y, 6)
    expect(anchorForPort('tilted', 'input', 0, 1)!.x).toBeCloseTo(0.5, 6)
    const b = portAnchorsOf('bone', 'input')
    expect(anchorForPort('bone', 'input', 0, 1)!.x).toBeCloseTo(b[4].x, 6)
  })

  it('直边 tilted 2 输出口：a2/a8 → x=0.257/0.743（y/angle 恒定）', () => {
    const all = portAnchorsOf('tilted', 'output')
    const a0 = anchorForPort('tilted', 'output', 0, 2)!
    const a1 = anchorForPort('tilted', 'output', 1, 2)!
    expect(a0.x).toBeCloseTo(all[2].x, 6)
    expect(a1.x).toBeCloseTo(all[8].x, 6)
    expect((a0.x + a1.x) / 2).toBeCloseTo(0.5, 6)
    expect(a0.y).toBe(a1.y)
    expect(a0.angle).toBe(270)
    expect(a1.angle).toBe(270)
    // bone M=8：j=2/6
    const b = portAnchorsOf('bone', 'output')
    expect(anchorForPort('bone', 'output', 0, 2)!.x).toBeCloseTo(b[2].x, 6)
    expect(anchorForPort('bone', 'output', 1, 2)!.x).toBeCloseTo(b[6].x, 6)
  })

  it('直边 3 端口：tilted a1/a5/a9 = 0.176 / 0.5 / 0.8241', () => {
    const all = portAnchorsOf('tilted', 'input')
    const p = [0, 1, 2].map((i) => anchorForPort('tilted', 'input', i, 3)!)
    expect(p[0].x).toBeCloseTo(all[1].x, 6)
    expect(p[1].x).toBeCloseTo(all[5].x, 6)
    expect(p[2].x).toBeCloseTo(all[9].x, 6)
  })

  it('任意形状任意 N≤M：端口落在写死锚点上、组对称、单调不减', () => {
    for (const [shape, dir] of rails) {
      const all = portAnchorsOf(shape, dir)
      const M = all.length
      const mid = (all[0].x + all[M - 1].x) / 2
      for (let n = 1; n <= Math.min(8, M); n++) {
        const xs = Array.from({ length: n }, (_, i) => anchorForPort(shape, dir, i, n)!.x)
        // 每个端口都必须是某个写死锚点（原值）
        for (const x of xs) expect(all.some((a) => Math.abs(a.x - x) < 1e-9)).toBe(true)
        // N=1 单口取中间锚点（可能偏置半个锚点格），对称判据只对 N≥2 生效
        if (n >= 2) expect(Math.abs((xs[0] + xs[n - 1]) / 2 - mid)).toBeLessThan(0.05)
        for (let i = 1; i < n; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1])
      }
    }
  })

  it('N = M：端口逐点落在原版写死锚点（首尾不内缩）', () => {
    for (const [shape, dir] of rails) {
      const all = portAnchorsOf(shape, dir)
      for (let i = 0; i < all.length; i++) {
        const got = anchorForPort(shape, dir, i, all.length)!
        expect(got.x).toBeCloseTo(all[i].x, 6)
        expect(got.y).toBeCloseTo(all[i].y, 6)
        expect(got.angle).toBeCloseTo(all[i].angle, 6)
      }
    }
  })

  it('N > M：沿导轨插值压缩兜底（首尾内缩、组中心对称）', () => {
    for (const [shape, dir] of rails) {
      const all = portAnchorsOf(shape, dir)
      const M = all.length
      const N = M + 4
      const first = anchorForPort(shape, dir, 0, N)!.x
      const last = anchorForPort(shape, dir, N - 1, N)!.x
      const x0 = all[0].x
      const x1 = all[M - 1].x
      expect(first).toBeGreaterThan(Math.min(x0, x1))
      expect(last).toBeLessThan(Math.max(x0, x1))
      if (x1 > x0) expect(first - x0).toBeCloseTo(x1 - last, 3)
      for (let i = 1; i < N; i++) {
        expect(anchorForPort(shape, dir, i, N)!.x).toBeGreaterThanOrEqual(anchorForPort(shape, dir, i - 1, N)!.x - 1e-9)
      }
    }
  })
})
