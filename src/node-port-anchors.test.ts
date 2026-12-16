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

  it('anchorForPort：端口数 ≤ 锚点数时逐口取形状锚点；超出回落 null（渲染侧走旧等距）', () => {
    const a0 = anchorForPort('tilted', 'input', 0, 3)
    expect(a0).not.toBeNull()
    expect(a0!.x).toBeCloseTo(portAnchorsOf('tilted', 'input')[0].x, 6)
    expect(anchorForPort('tilted', 'input', 2, 3)).not.toBeNull()
    // 形状只有 11 个锚点，第 12 个端口没有锚点 → null
    expect(anchorForPort('tilted', 'input', 11, 12)).toBeNull()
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
    expect(src).toMatch(/_portAnchorsOn\s*=\s*_data\.portAnchors\s*===\s*true/)
  })
})
