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

  it('anchorForPort：端口数 ≤ 锚点数时居中采样；超出回落 null（渲染侧走旧等距）', () => {
    // tilted 11 锚点放 3 端口 → 居中取 anchor[4..6]，不是前 3 个（否则全挤左）
    const all = portAnchorsOf('tilted', 'input')
    const a0 = anchorForPort('tilted', 'input', 0, 3)
    expect(a0).not.toBeNull()
    expect(a0!.x).toBeCloseTo(all[4].x, 6)
    expect(anchorForPort('tilted', 'input', 2, 3)!.x).toBeCloseTo(all[6].x, 6)
    // 居中对称：3 端口组的中心锚点 ≈ 全部锚点组的中心
    expect(anchorForPort('tilted', 'input', 1, 3)!.x).toBeCloseTo(all[5].x, 6)
    // 端口数超过形状锚点数 → null
    expect(anchorForPort('tilted', 'input', 11, 12)).toBeNull()
    expect(anchorForPort('bone', 'input', 0, 9)).toBeNull() // bone 只有 8 锚点
  })

  it('真实节点少输入不挤左边：2 端口居中落在牌中（x≈0.42/0.50 而非 0.115/0.19）', () => {
    const a0 = anchorForPort('tilted', 'input', 0, 2)!
    const a1 = anchorForPort('tilted', 'input', 1, 2)!
    expect(a0.x).toBeGreaterThan(0.35)
    expect(a1.x).toBeLessThan(0.65)
    expect(a0.x).toBeLessThan(a1.x)
  })

  it('未知形状 / 无锚点形状（shop）→ 空表与 null，绝不抛', () => {
    expect(portAnchorsOf('__no_such_shape__', 'input')).toEqual([])
    expect(portAnchorCount('shop', 'output')).toBe(0)
    expect(anchorForPort('shop', 'input', 0, 1)).toBeNull()
    expect(anchorForPort(null, 'input', 0, 1)).toBeNull()
  })

  it('anchorHandleStyle：x → 横向百分比定位，angle → CSS 变量（连线方向消费），y 不写进点位置', () => {
    const anchor: PortAnchor = { x: 0.24, y: -0.06, angle: 90 }
    const style = anchorHandleStyle(anchor)
    expect(style.left).toBe('24%')
    expect(style['--an-port-angle']).toBe('90deg')
    // y 是 Houdini 牌外坐标，不落到 handle 的 top/left（避免点跑出板）
    expect(style.top).toBeUndefined()
  })

  it('接线验收：createHandle 消费端口锚点（opt-in 第 9 参，默认不传零变化）', () => {
    const src = readFileSync('src/node-widget-renderers.ts', 'utf8')
    expect(src).toMatch(/createHandle\([^)]*anchor/s)
    expect(src).toContain('--an-port-angle')
    expect(src).toContain('anchorHandleStyle')
  })

  it('生产接线：node-registry 真把形状锚点传给 createHandle（opt-in data.portAnchors）', () => {
    const src = readFileSync('src/node-registry.ts', 'utf8')
    expect(src).toMatch(/import\s*\{[^}]*anchorForPort[^}]*\}\s*from\s*'\.\/node-port-anchors\.ts'/)
    const anchorPasses = src.match(/anchorForPort\(_shapeName,\s*'(input|output)'/g) || []
    expect(anchorPasses.length).toBeGreaterThanOrEqual(2)
    // 启用判据：显式 portAnchors 或 锚点白名单类型（2026-12-17 拆判据：精确登记形状 ≠ 启锚点）
    expect(src).toMatch(/_portAnchorsOn\s*=\s*_data\.portAnchors\s*===\s*true\s*\|\|\s*isAnchorEnabledType\(nodeName\)/)
  })
})
