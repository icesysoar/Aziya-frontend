import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  portAnchorsOf,
  portAnchorCount,
  anchorForPort,
  anchorHandleStyle,
  type PortAnchor,
} from './node-port-anchors.ts'

describe('node-port-anchors — 形状表带角度锚点的消费层', () => {
  it('逐形状配数量：tilted 11 输入锚点 / bone 8 输入锚点（不是统一等距）', () => {
    expect(portAnchorCount('tilted', 'input')).toBe(11)
    expect(portAnchorCount('bone', 'input')).toBe(8)
    expect(portAnchorCount('tilted', 'output')).toBe(11)
  })

  it('锚点是带角度的三元组 [x, y, angle]，不是只有 x', () => {
    const a = portAnchorsOf('bulge', 'input')
    expect(a.length).toBeGreaterThan(1)
    expect(a[0]).toHaveProperty('x')
    expect(a[0]).toHaveProperty('y')
    expect(a[0]).toHaveProperty('angle')
    // bulge 输入沿弧线分布，角度逐点不同（证明角度是真数据，不是常数占位）
    expect(a[0].angle).not.toBe(a[1].angle)
  })

  it('anchorForPort：端口数 ≤ 锚点数时居中采样（Houdini 对称口径）', () => {
    // tilted 11 锚点放 3 端口 → 居中取 anchor[4..6]，不是前 3 个（否则全挤左）
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 3)
    expect(a0).not.toBeNull()
    expect(a0!.x).toBeCloseTo(all[4].x, 6)
    expect(anchorForPort('tilted', 'input', 2, 3)!.x).toBeCloseTo(all[6].x, 6)
    // 居中对称：3 端口组的中心锚点 ≈ 全部锚点组的中心
    expect(anchorForPort('tilted', 'input', 1, 3)!.x).toBeCloseTo(all[5].x, 6)
  })

  it('anchorForPort v2：N > M 沿模板插值压缩在表跨内（2026-12-18 用户 1:1 拍板；Houdini 端口不溢出牌体）', () => {
    // tilted 12 端口：首尾钉在锚点表跨度两端，中点对称，间距均匀 = span/(N-1)
    const all = portAnchorsOf('tilted', 'input')
    const x0 = all[0].x, x1 = all[all.length - 1].x
    const a0 = anchorForPort('tilted', 'input', 0, 12)!
    const a11 = anchorForPort('tilted', 'input', 11, 12)!
    expect(a0.x).toBeCloseTo(x0, 6)
    expect(a11.x).toBeCloseTo(x1, 6)
    const step = (x1 - x0) / 11
    // 模板原文本身有微小不均匀（0.8241/0.9051），故按文档化算法锁：index 空间分段线性插值
    const t6 = 6 * (all.length - 1) / 11
    const i0 = Math.floor(t6), frac = t6 - i0
    expect(anchorForPort('tilted', 'input', 6, 12)!.x).toBeCloseTo(all[i0].x + (all[i0 + 1].x - all[i0].x) * frac, 9)
    expect(anchorForPort('tilted', 'input', 6, 12)!.x).toBeCloseTo(x0 + 6 * step, 3) // 且落在表跨内的均匀压缩邻域
    // 附着高度与角度取模板同高度（tilted 平顶：y/angle 恒定）
    expect(a0.y).toBeCloseTo(all[0].y, 6)
    expect(a0.angle).toBeCloseTo(90, 6)
    // bone 9 端口（模板只有 8）：压缩在 bone 自己的窄跨 0.2037..0.7964 内
    const b0 = anchorForPort('bone', 'input', 0, 9)!
    const b8 = anchorForPort('bone', 'input', 8, 9)!
    expect(b0.x).toBeCloseTo(0.2037, 6)
    expect(b8.x).toBeCloseTo(0.7964, 6)
    // circle 15 端口：沿弧线插值 —— 角度从首锚点单调滑到末锚点，y 跟弧走（不是平直线）
    const c = portAnchorsOf('circle', 'input')
    const c0 = anchorForPort('circle', 'input', 0, 15)!
    const c14 = anchorForPort('circle', 'input', 14, 15)!
    expect(c0.angle).toBeCloseTo(c[0].angle, 4)
    expect(c14.angle).toBeCloseTo(c[c.length - 1].angle, 4)
    expect(c0.angle).toBeGreaterThan(c14.angle) // 147° → 30° 单调
    expect(c0.y).not.toBeCloseTo(c14.y, 3)      // 弧线两端高度不同
  })

  it('anchorForPort v2：无锚点表形状（shop/vop/cop）回退标准模板（Houdini 通用默认牌，11 锚点）', () => {
    const std = portAnchorsOf('tilted', 'input')
    const s0 = anchorForPort('shop', 'input', 0, 2)!
    // 2 端口居中：模板中点 0.5 两侧各半格 = std[4]/std[5] 的中点
    expect(s0.x).toBeCloseTo((std[4].x + std[5].x) / 2, 6)
    const s11 = anchorForPort('vop', 'input', 0, 12)!
    expect(s11.x).toBeCloseTo(std[0].x, 6) // 12 端口沿标准模板压缩
  })

  it('真实节点少输入不挤左边、也不偏左：2 端口对称落在牌中线两侧（x≈0.4595/0.5405）', () => {
    const a0 = anchorForPort('tilted', 'input', 0, 2)!
    const a1 = anchorForPort('tilted', 'input', 1, 2)!
    expect(a0.x).toBeGreaterThan(0.35)
    expect(a1.x).toBeLessThan(0.65)
    expect(a0.x).toBeLessThan(a1.x)
    expect((a0.x + a1.x) / 2).toBeCloseTo(0.5, 6)
  })

  it('未知形状 → null；真无表的 shop 经 anchorForPort 回标准模板（portAnchorsOf 本身仍返回空表）', () => {
    expect(portAnchorsOf('__no_such_shape__', 'input')).toEqual([])
    expect(portAnchorCount('shop', 'output')).toBe(0)
    expect(anchorForPort(null, 'input', 0, 1)).toBeNull()
    expect(anchorForPort('__no_such_shape__', 'input', 0, 1)).toBeNull() // 未知形状名不回模板（防画布炸）
  })

  it('anchorHandleStyle：x → left、y → top（牌外坐标按牌高占比落位）、angle → CSS 变量', () => {
    const anchor: PortAnchor = { x: 0.24, y: -0.06, angle: 90 }
    const style = anchorHandleStyle(anchor)
    expect(style.left).toBe('24%')
    expect(style['--an-port-angle']).toBe('90deg')
    // 2026-12-18 全形状启用：y 真正落到 top（-0.06 / 0.3 = 牌高 20%，牌外上方）
    expect(style.top).toBe('-20.000%')
  })

  it('接线验收：createHandle 消费端口锚点（左右边 zone 弃锚点回等距）', () => {
    const src = readFileSync('src/node-widget-renderers.ts', 'utf8')
    expect(src).toMatch(/createHandle\([^)]*anchor/s)
    expect(src).toContain('anchorHandleStyle')
    // 左右边守卫：锚点坐标系只服务上下边
    expect(src).toMatch(/anchorOnTB/)
  })

  it('生产接线：node-registry 真把形状锚点传给 createHandle（2026-12-18 全形状启用，白名单退役）', () => {
    const src = readFileSync('src/node-registry.ts', 'utf8')
    expect(src).toMatch(/import\s*\{[^}]*anchorForPort[^}]*\}\s*from\s*'\.\/node-port-anchors\.ts'/)
    const anchorPasses = src.match(/anchorForPort\(_shapeName,\s*'(input|output)'/g) || []
    expect(anchorPasses.length).toBeGreaterThanOrEqual(2)
    // 全形状启用：不再有 _portAnchorsOn / isAnchorEnabledType 门
    expect(src).not.toMatch(/_portAnchorsOn|isAnchorEnabledType/)
  })
})
