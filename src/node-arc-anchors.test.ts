import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { shapeForNodeType } from './node-shape-registry.ts'
import { isExplicitShapeType, isAnchorEnabledType, EXACT_SHAPE_BY_TYPE } from './node-shape-map.ts'
import { anchorForPort, anchorHandleStyle, portAnchorsOf } from './node-port-anchors.ts'

/*
 * 弧线出线 · 真实节点试跑
 * 用本仓真实存在的 wq 多口节点（端口数取自 node-packages/wq-blueprint/nodes/<名>/register.js
 * 的 spec.inputs / spec.outputs）套上 Houdini 的弧线锚点形状：
 *   wq/memory 5 入 3 出 → cigar   （Houdini 语义：合并/混合类，这里=汇聚 5 路结果）
 *   wq/gate   1 入 3 出 → diamond （Houdini 语义：分支/选择类，这里=1 路闸门分 3 路）
 *   wq/scope  4 入 2 出 → diamond （选择/范围类）
 * 断言的是真实形状锚点的角度确实非 90、逐口不同（弧线出线），不是合成样本。
 */
describe('弧线出线：真实多口节点套弧线形状', () => {
  it('真实节点按语义领到弧线形状（形状表精确登记 = 一处配置）', () => {
    expect(shapeForNodeType('wq/memory')).toBe('cigar')
    expect(shapeForNodeType('wq/gate')).toBe('diamond')
    expect(shapeForNodeType('wq/scope')).toBe('diamond')
    expect(isExplicitShapeType('wq/memory')).toBe(true)
    expect(isExplicitShapeType('wq/gate')).toBe(true)
    expect(isExplicitShapeType('wq/scope')).toBe(true)
  })

  it('wq/memory 的 5 个输入口全有锚点，位置落牌内、角度逐口递减（左右对称弧线）', () => {
    const anchors = [0, 1, 2, 3, 4].map((i) => anchorForPort('cigar', 'input', i, 5))
    for (const a of anchors) {
      expect(a).not.toBeNull()
      expect(a!.x).toBeGreaterThan(0)
      expect(a!.x).toBeLessThan(1)
    }
    const angles = anchors.map((a) => a!.angle)
    // 主角度 94.2 → 83.6：逐口严格递减，首尾都不在 90
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeLessThan(angles[i - 1])
    expect(Math.abs(angles[0] - 90)).toBeGreaterThan(1)
    expect(Math.abs(angles[4] - 90)).toBeGreaterThan(1)
    // 位置也真的不是等距 12% 那套
    const xs = anchors.map((a) => a!.x)
    const gap = xs[1] - xs[0]
    expect(gap).toBeLessThan(0.12)
  })

  it('wq/gate 1 入 3 出：出线角度逐口不同（-96.3 / -91.5 / -86.8）', () => {
    const outs = [0, 1, 2].map((i) => anchorForPort('diamond', 'output', i, 3))
    for (const o of outs) expect(o).not.toBeNull()
    const angles = outs.map((o) => o!.angle)
    expect(new Set(angles.map((a) => a.toFixed(1))).size).toBe(3)
    // 外-中-外对称：首尾离开 -90 各有 4 度以上，中间不偏
    expect(angles[0]).toBeLessThan(-95)
    expect(Math.abs(angles[1] + 90)).toBeLessThan(2)
    expect(angles[2]).toBeGreaterThan(-88)
    // 输入口也吃弧线（diamond 的 1 口取居中锚点 91.5°，不是硬写 90）
    const in0 = anchorForPort('diamond', 'input', 0, 1)
    expect(in0).not.toBeNull()
    expect(Math.abs(in0!.angle - 90)).toBeGreaterThan(1)
  })

  it('wq/scope 的 4 个输入口角度跨度 ≥ 10°（弧线在画布上看得出来）', () => {
    const ins = [0, 1, 2, 3].map((i) => anchorForPort('diamond', 'input', i, 4))!
    for (const a of ins) expect(a).not.toBeNull()
    const angles = ins.map((a) => a!.angle)
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThanOrEqual(10)
    // 位置居中对称：4 口不贴左，两侧极限值差 < 0.3
    const xs = ins.map((a) => a!.x)
    expect(xs[0]).toBeGreaterThan(0.3)
    expect(xs[3]).toBeLessThan(0.7)
  })

  it('锚点 → handle 样式：left 是百分比、角度进 --an-port-angle（不是硬写 90）', () => {
    const a = anchorForPort('cigar', 'input', 0, 5)!
    const style = anchorHandleStyle(a)
    expect(style.left).toBe(`${a.x * 100}%`)
    expect(style['--an-port-angle']).toBe(`${a.angle}deg`)
    expect(style['--an-port-angle']).not.toBe('90deg')
    expect(portAnchorsOf('cigar', 'input').length).toBe(11)
  })

  it('接线验收：wq 真实节点写进 EXACT_SHAPE_BY_TYPE 精确登记，渲染链无需改', () => {
    expect(EXACT_SHAPE_BY_TYPE['wq/memory']).toBe('cigar')
    expect(EXACT_SHAPE_BY_TYPE['wq/gate']).toBe('diamond')
    expect(EXACT_SHAPE_BY_TYPE['wq/scope']).toBe('diamond')
    // wq 三型在锚点白名单里（自动启用）；node-registry 判据改用白名单，形状扩面不外扩锚点
    expect(isAnchorEnabledType('wq/memory')).toBe(true)
    const registry = readFileSync('src/node-registry.ts', 'utf8')
    expect(registry).toMatch(/isAnchorEnabledType\(nodeName\)/)
  })
})
