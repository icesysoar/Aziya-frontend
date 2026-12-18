/**
 * 端口沿弧铺开（2026-12-18 用户实拍「接口挤在节点上面、没随外观调整」）。
 * 场景：n_tasks 手动设 shape=circle，2 个输出口（SESSION/CWD）。
 * 原版 NodeShapes 的 inputs/outputs 定义整条可用弧；端口应沿弧铺到两端，
 * 而不是取弧正中连续几个（那样两颗点挤在圆底、两条线从同一处发出）。
 * 原版 C++ 的采样细节未公开 → 「均匀铺满整条弧」为推断，真机目视由用户判定。
 */
import { describe, expect, it } from 'vitest'
import { anchorForPort, portAnchorsOf } from './node-port-anchors.ts'

describe('端口沿形状弧线铺开', () => {
  it('circle 2 输出口落在弧两端（红箭头位置），不再挤在圆底中间', () => {
    const all = portAnchorsOf('circle', 'output')
    const a0 = anchorForPort('circle', 'output', 0, 2)!
    const a1 = anchorForPort('circle', 'output', 1, 2)!
    // 端点锚点：x 0.185 / 0.8088，分布在圆左右下缘
    expect(a0.x).toBeCloseTo(all[0].x, 6)
    expect(a1.x).toBeCloseTo(all[all.length - 1].x, 6)
    // 不再挤在中间：两口横向跨度必须明显大于「取中间连续两个」的 0.0815
    expect(a1.x - a0.x).toBeGreaterThan(0.5)
  })

  it('circle 3 输出口：首、中、尾三点沿弧均匀铺开', () => {
    const all = portAnchorsOf('circle', 'output')
    const p = [0, 1, 2].map((i) => anchorForPort('circle', 'output', i, 3)!)
    expect(p[0].x).toBeCloseTo(all[0].x, 6)
    expect(p[2].x).toBeCloseTo(all[all.length - 1].x, 6)
    // 中点落在弧参数 t=(M-1)/2 的插值处（M=10 → t=4.5，即 all[4] 与 all[5] 之间），非整点
    const t = (all.length - 1) / 2
    const i0 = Math.floor(t), frac = t - i0
    const midX = all[i0].x + (all[i0 + 1].x - all[i0].x) * frac
    expect(p[1].x).toBeCloseTo(midX, 6)
  })

  it('直边形状 tilted 2 输入口仍居中（历史裁定：不挤左边、不铺两端）', () => {
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 2)!
    const a1 = anchorForPort('tilted', 'input', 1, 2)!
    // 直边走居中采样：start=floor((11-2)/2)=4 → anchor[4]/[5]
    expect(a0.x).toBeCloseTo(all[4].x, 6)
    expect(a1.x).toBeCloseTo(all[5].x, 6)
    expect(a0.x).toBeGreaterThan(0.35)
    expect(a1.x).toBeLessThan(0.65)
  })

  it('单端口取弧中点，不偏到某一端', () => {
    const all = portAnchorsOf('circle', 'output')
    const a = anchorForPort('circle', 'output', 0, 1)!
    expect(a.x).toBeCloseTo(all[Math.floor((all.length - 1) / 2)].x, 6)
  })

  it('端口数恰好等于锚点数：逐点一一对应', () => {
    const all = portAnchorsOf('circle', 'output')
    for (let i = 0; i < all.length; i++) {
      expect(anchorForPort('circle', 'output', i, all.length)!.x).toBeCloseTo(all[i].x, 6)
    }
  })

  it('不回归：端口数超锚点数仍插值压缩在表跨内', () => {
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
