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

  it('anchorForPort：N≤M 等距取写死锚点（Houdini 原版锚点，不插值）', () => {
    // tilted 11 锚点放 3 端口 → j=floor((i+0.5)*11/3)=1,5,9 → 直接取 a1/a5/a9 原版锚点
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 3)
    expect(a0).not.toBeNull()
    expect(a0!.x).toBeCloseTo(all[1].x, 6) // 0.176
    expect(anchorForPort('tilted', 'input', 2, 3)!.x).toBeCloseTo(all[9].x, 6) // 0.8241
    // 中口 = 导轨中点 a5 = 0.5
    expect(anchorForPort('tilted', 'input', 1, 3)!.x).toBeCloseTo(all[5].x, 6)
  })

  it('N > M 同样在导轨内等分（半格内缩，首尾不顶到导轨端点）', () => {
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 12)!
    const a11 = anchorForPort('tilted', 'input', 11, 12)!
    // t=0.4167 与 t=9.5833：内缩半格处，不是端点
    expect(a0.x).toBeCloseTo(all[0].x + (5 / 12) * (all[1].x - all[0].x), 6)
    expect(a11.x).toBeCloseTo(all[9].x + (7 / 12) * (all[10].x - all[9].x), 6)
    // 附着高度与角度取模板同高度（tilted 平顶：y/angle 恒定）
    expect(a0.y).toBeCloseTo(all[0].y, 6)
    expect(a0.angle).toBeCloseTo(90, 6)
    // bone 9 端口（模板 8）：内缩半格，位于 bone 自己的跨内
    const b0 = anchorForPort('bone', 'input', 0, 9)!
    const b8 = anchorForPort('bone', 'input', 8, 9)!
    expect(b0.x).toBeGreaterThan(0.2037)
    expect(b8.x).toBeLessThan(0.7964)
    // circle 15 端口：沿弧线插值 —— 角度单调、y 跟弧走（不是平直线）
    const c = portAnchorsOf('circle', 'input')
    const c0 = anchorForPort('circle', 'input', 0, 15)!
    const c14 = anchorForPort('circle', 'input', 14, 15)!
    expect(c0.angle).toBeLessThan(c[0].angle)
    expect(c14.angle).toBeGreaterThan(c[c.length - 1].angle)
    expect(c0.angle).toBeGreaterThan(c14.angle) // 单调递减（朝上→朝上偏右）
    expect(c0.y).not.toBeCloseTo(c14.y, 3)      // 弧线两端高度不同
  })

  it('无锚点表形状（shop/vop/cop）回退标准模板（tilted 锚点表，同规则）', () => {
    const std = portAnchorsOf('tilted', 'input')
    const s0 = anchorForPort('shop', 'input', 0, 2)!
    // 2 端口/M=11 → j=floor(0.5*11/2)=2 → std[2] 原版锚点
    expect(s0.x).toBeCloseTo(std[2].x, 6)
    const s11 = anchorForPort('vop', 'input', 0, 12)!
    // N>M 兜底：t=(0.5/12)*10=0.4167 → 沿导轨插值
    expect(s11.x).toBeCloseTo(std[0].x + (5 / 12) * (std[1].x - std[0].x), 6)
  })

  it('少输入对称外展：2 端口落写死锚点 a2/a8（x=0.257/0.743，组中心=0.5）', () => {
    const a0 = anchorForPort('tilted', 'input', 0, 2)!
    const a1 = anchorForPort('tilted', 'input', 1, 2)!
    expect(a0.x).toBeCloseTo(0.257, 4)
    expect(a1.x).toBeCloseTo(0.743, 4)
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
    // 2026-12-21 锚点圆心落位：CSS 读 --an-anchor-top（与 top 同值）
    expect(style['--an-anchor-top']).toBe('-20.000%')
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
