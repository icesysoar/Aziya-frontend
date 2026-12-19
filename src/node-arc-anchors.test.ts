import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { shapeForNodeType } from './node-shape-registry.ts'
import { isExplicitShapeType, EXACT_SHAPE_BY_TYPE } from './node-shape-map.ts'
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
    // 2026-12-19 改版：原版写死锚点、等距取整 j=floor((i+0.5)·M/N)，不插值；
    // 5 口/M=11 → j=1,3,5,7,9 正好逐格对应 a1/a3/a5/a7/a9：x 0.1788→0.8351，角度 99.69→78.08
    const xs = anchors.map((a) => a!.x)
    const all = portAnchorsOf('cigar', 'input')
    expect(xs[0]).toBeCloseTo(all[1].x, 6)
    expect(xs[1]).toBeCloseTo(all[3].x, 6)
    expect(xs[2]).toBeCloseTo(all[5].x, 6)
    expect(xs[3]).toBeCloseTo(all[7].x, 6)
    expect(xs[4]).toBeCloseTo(all[9].x, 6)
    expect(angles[0] - angles[4]).toBeGreaterThan(20) // 跨度 21.6°
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1])
  })

  it('wq/gate 1 入 3 出：3 个输出口落 diamond 写死锚点 a1/a5/a8（-105.93 / -86.79 / -72.42）', () => {
    const outs = [0, 1, 2].map((i) => anchorForPort('diamond', 'output', i, 3))
    for (const o of outs) expect(o).not.toBeNull()
    const angles = outs.map((o) => o!.angle)
    const outAll = portAnchorsOf('diamond', 'output')
    // 3 口/M=10 → j=1,5,8：等距取整，直接返回原版锚点（不是插值）
    expect(angles[0]).toBeCloseTo(outAll[1].angle, 1) // -105.93
    expect(angles[1]).toBeCloseTo(outAll[5].angle, 1) // -86.79
    expect(angles[2]).toBeCloseTo(outAll[8].angle, 1) // -72.42
    expect(Math.abs(angles[0] - angles[2])).toBeGreaterThan(25) // 跨度 33.5°
    // 输入口也吃弧线：单口取中间锚点 a5（86.79°，原版写死，不插值）
    const in0 = anchorForPort('diamond', 'input', 0, 1)
    expect(in0).not.toBeNull()
    const inAll = portAnchorsOf('diamond', 'input')
    expect(in0!.angle).toBeCloseTo(inAll[5].angle, 1) // 86.79
    expect(in0!.angle).not.toBe(90)
  })

  it('wq/scope 的 4 个输入口角度跨度 ≥ 10°（弧线在画布上看得出来）', () => {
    const ins = [0, 1, 2, 3].map((i) => anchorForPort('diamond', 'input', i, 4))!
    for (const a of ins) expect(a).not.toBeNull()
    const angles = ins.map((a) => a!.angle)
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThanOrEqual(10)
    // 2026-12-19 改版：4 口/M=10 → j=1,3,6,8，直接落原版写死锚点（等距取整，不插值）
    const xs = ins.map((a) => a!.x)
    const all = portAnchorsOf('diamond', 'input')
    expect(xs[0]).toBeCloseTo(all[1].x, 6)
    expect(xs[1]).toBeCloseTo(all[3].x, 6)
    expect(xs[2]).toBeCloseTo(all[6].x, 6)
    expect(xs[3]).toBeCloseTo(all[8].x, 6)
    // 组中心 ≈ 导轨中点；首尾不顶到导轨端点（写死锚点内缩）
    expect(Math.abs((xs[0] + xs[3]) / 2 - (all[0].x + all[9].x) / 2)).toBeLessThan(0.002)
    expect(xs[0]).toBeGreaterThan(all[0].x)
    expect(xs[3]).toBeLessThan(all[9].x)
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
    // 2026-12-18 全形状启用：白名单退役，注册层不再有 isAnchorEnabledType 门
    const registry = readFileSync('src/node-registry.ts', 'utf8')
    expect(registry).not.toMatch(/isAnchorEnabledType/)
    expect(registry).toMatch(/anchorForPort\(_shapeName/)
  })
})
