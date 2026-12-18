/**
 * 端口锚点分布（2026-12-19 实测定稿，统一一条公式）：
 *   N 个端口把形状锚点导轨（M 格，x/y/angle 曲线）等分成 N 段、每段中点放一个口：
 *     t(i) = (i + 0.5) / N × (M - 1)
 * 实测依据：真 Houdini 21 isooffset（circle）截图三点 = 0.0px 误差：
 *   - 2 个输入口落在 t=2.25 / 6.75 → x 0.3219 / 0.6743（不是弧端 0.185/0.8088，也不是相邻两格）
 *   - 1 个输出口落在 t=4.5 → x 0.49855（a4/a5 中点插值）
 * 旧口径对照：端点铺开误差 ±21px（用户报「间距很大」）；直边居中取格两口仅差一格 21px
 * （用户报「还是有差别」）。直边/弧形同一公式。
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

describe('端口锚点：N 段等分导轨、端口落段中点（Houdini 实测定稿）', () => {
  it('circle 2 输入口 = Houdini isooffset 实拍位置（x 0.3219 / 0.6743，t=2.25/6.75）', () => {
    const all = portAnchorsOf('circle', 'input')
    const a0 = anchorForPort('circle', 'input', 0, 2)!
    const a1 = anchorForPort('circle', 'input', 1, 2)!
    // 实拍拟合：Houdini 圆节点 2 输入点相对圆心偏移 ±35px、圆宽 113px → x≈0.32/0.67
    expect(a0.x).toBeCloseTo(0.3219, 3)
    expect(a1.x).toBeCloseTo(0.6743, 3)
    // 插值来源：a2→a3 的 25%、a6→a7 的 75%
    expect(a0.x).toBeCloseTo(all[2].x + 0.25 * (all[3].x - all[2].x), 6)
    expect(a1.x).toBeCloseTo(all[6].x + 0.75 * (all[7].x - all[6].x), 6)
    expect(a0.angle).toBeCloseTo(all[2].angle + 0.25 * (all[3].angle - all[2].angle), 6)
    expect(a1.angle).toBeCloseTo(all[6].angle + 0.75 * (all[7].angle - all[6].angle), 6)
    // 不是旧端点口径（0.185/0.8088）
    expect(a0.x).toBeGreaterThan(all[0].x + 0.1)
    expect(a1.x).toBeLessThan(all[9].x - 0.1)
  })

  it('circle 2 输出口：x 0.3219 / 0.67425，角度逐口不同', () => {
    const a0 = anchorForPort('circle', 'output', 0, 2)!
    const a1 = anchorForPort('circle', 'output', 1, 2)!
    expect(a0.x).toBeCloseTo(0.321925, 5)
    expect(a1.x).toBeCloseTo(0.67425, 5)
    expect((a0.x + a1.x) / 2).toBeCloseTo(0.4981, 3)
    expect(a0.angle).toBeCloseTo(-113.63, 1)
    expect(a1.angle).toBeCloseTo(-56.48, 1)
  })

  it('单端口恒在导轨参数中点 (M-1)/2（circle 输出 = a4/a5 中点 0.49855，实拍一致）', () => {
    const c = portAnchorsOf('circle', 'output')
    const one = anchorForPort('circle', 'output', 0, 1)!
    expect(one.x).toBeCloseTo((c[4].x + c[5].x) / 2, 6) // 0.49855
    expect(one.angle).toBeCloseTo((c[4].angle + c[5].angle) / 2, 6)
    expect(one.y).toBeCloseTo((c[4].y + c[5].y) / 2, 6)
    // 直边单口：tilted 奇数格中点 a5=0.5；bone 偶数格中点 a3/a4 插值
    expect(anchorForPort('tilted', 'input', 0, 1)!.x).toBeCloseTo(0.5, 6)
    const b = portAnchorsOf('bone', 'input')
    expect(anchorForPort('bone', 'input', 0, 1)!.x).toBeCloseTo((b[3].x + b[4].x) / 2, 6)
  })

  it('直边 tilted 2 输出口：t=2.5/7.5 → x=0.2975/0.7025（等距外展，y/angle 恒定）', () => {
    const a0 = anchorForPort('tilted', 'output', 0, 2)!
    const a1 = anchorForPort('tilted', 'output', 1, 2)!
    expect(a0.x).toBeCloseTo(0.2975, 4)
    expect(a1.x).toBeCloseTo(0.7025, 4)
    expect((a0.x + a1.x) / 2).toBeCloseTo(0.5, 6)
    expect(a0.y).toBe(a1.y)
    expect(a0.angle).toBe(270)
    expect(a1.angle).toBe(270)
    // bone M=8：t=1.75/5.25
    const b0 = anchorForPort('bone', 'output', 0, 2)!
    const b1 = anchorForPort('bone', 'output', 1, 2)!
    expect(b0.x).toBeCloseTo(0.351825, 4)
    expect(b1.x).toBeCloseTo(0.648175, 4)
  })

  it('直边 3 端口：tilted x = 0.23 / 0.5 / 0.770033', () => {
    const p = [0, 1, 2].map((i) => anchorForPort('tilted', 'input', i, 3)!)
    expect(p[0].x).toBeCloseTo(0.23, 5)
    expect(p[1].x).toBeCloseTo(0.5, 6)
    expect(p[2].x).toBeCloseTo(0.770033, 4)
  })

  it('任意形状任意 N：组中心 = 导轨中点、位置单调不减（无左右偏置）', () => {
    for (const [shape, dir] of rails) {
      const all = portAnchorsOf(shape, dir)
      const M = all.length
      const mid = (all[0].x + all[M - 1].x) / 2
      for (let n = 1; n <= Math.min(8, M); n++) {
        const xs = Array.from({ length: n }, (_, i) => anchorForPort(shape, dir, i, n)!.x)
        // 导轨自身取整抖动约 2e-4/格，首尾端口对称容差 0.002
        expect(Math.abs((xs[0] + xs[n - 1]) / 2 - mid)).toBeLessThan(0.002)
        for (let i = 1; i < n; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1])
      }
    }
  })

  it('直边等参数间隔：相邻端口 x 增量相等；弧形角度近似均匀递增', () => {
    for (const shape of ['rect', 'tilted', 'bone']) {
      for (const dir of ['input', 'output'] as const) {
        for (const n of [3, 4, 5]) {
          const xs = Array.from({ length: n }, (_, i) => anchorForPort(shape, dir, i, n)!.x)
          const gaps = xs.slice(1).map((x, i) => x - xs[i])
          expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.002)
        }
      }
    }
    // 弧形：按导轨参数等分 → 相邻角度增量近似均匀（锚点角本身取整差 ≤6°）
    for (const shape of ['circle', 'cigar', 'diamond']) {
      for (const dir of ['input', 'output'] as const) {
        const angles = Array.from({ length: 4 }, (_, i) => anchorForPort(shape, dir, i, 4)!.angle)
        const d = angles.slice(1).map((a, i) => a - angles[i])
        expect(Math.max(...d) - Math.min(...d)).toBeLessThan(6)
      }
    }
  })

  it('N = M：每格外缩半格（首尾不落导轨端格，组中心仍对称）', () => {
    const all = portAnchorsOf('circle', 'output')
    const first = anchorForPort('circle', 'output', 0, all.length)!
    const last = anchorForPort('circle', 'output', all.length - 1, all.length)!
    // t=0.45 与 t=8.55：分别落在 a0→a1、a8→a9 的 45% / 55%
    expect(first.x).toBeCloseTo(all[0].x + 0.45 * (all[1].x - all[0].x), 6)
    expect(last.x).toBeCloseTo(all[8].x + 0.55 * (all[9].x - all[8].x), 6)
    expect(first.x).toBeGreaterThan(all[0].x)
    expect(last.x).toBeLessThan(all[9].x)
  })

  it('N > M：仍在导轨内等分（半格内缩，不再把首尾顶在导轨两端）', () => {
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
      // 首尾内缩量相等（半格），组中心 = 导轨中点
      if (x1 > x0) {
        expect(first - x0).toBeCloseTo(x1 - last, 3)
      }
      for (let i = 1; i < N; i++) {
        expect(anchorForPort(shape, dir, i, N)!.x).toBeGreaterThanOrEqual(anchorForPort(shape, dir, i - 1, N)!.x - 1e-9)
      }
    }
  })
})
