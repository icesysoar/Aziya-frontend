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
    // 2026-12-19 统一口径：5 口沿 cigar 导轨以固定一格节距居中取 3..7 格（rail 中点两侧对称），
    // 不再铺满整条弧（旧 12-18 口径首口 0.1004），也不再连续取格造成偶数口偏左
    const xs = anchors.map((a) => a!.x)
    const all = portAnchorsOf('cigar', 'input')
    expect(xs[0]).toBeCloseTo(all[3].x, 6)
    expect(xs[4]).toBeCloseTo(all[7].x, 6)
    // 左右对称：组中心贴导轨中点（导轨原文有 2e-4 级取整抖动，容差 0.002）
    expect(Math.abs((xs[0] + xs[4]) / 2 - (all[0].x + all[all.length - 1].x) / 2)).toBeLessThan(0.002)
    const gap = xs[1] - xs[0]
    expect(gap).toBeGreaterThan(0.08)
    expect(gap).toBeLessThan(0.085)
  })

  it('wq/gate 1 入 3 出：出线角度逐口不同且左右对称（约 -93.9 / -89.2 / -84.4）', () => {
    const outs = [0, 1, 2].map((i) => anchorForPort('diamond', 'output', i, 3))
    for (const o of outs) expect(o).not.toBeNull()
    const angles = outs.map((o) => o!.angle)
    expect(new Set(angles.map((a) => a.toFixed(1))).size).toBe(3)
    // 3 口居中占 3.5/4.5/5.5 格（diamond 导轨 M=10 中点 4.5）：左右关于导轨角度中点对称
    expect(angles[0]).toBeCloseTo(-93.93, 1)
    expect(angles[1]).toBeCloseTo(-89.17, 1)
    expect(angles[2]).toBeCloseTo(-84.41, 1)
    const outAll = portAnchorsOf('diamond', 'output')
    const railAngleMid = (outAll[0].angle + outAll[outAll.length - 1].angle) / 2 // ≈ -89.2
    expect(Math.abs((angles[0] + angles[2]) / 2 - railAngleMid)).toBeLessThan(0.2)
    // 输入口也吃弧线：单口取导轨中点插值（89.17°，不是硬写 90，也不再偏到左侧整格 91.5°）
    const in0 = anchorForPort('diamond', 'input', 0, 1)
    expect(in0).not.toBeNull()
    expect(in0!.angle).toBeCloseTo(89.17, 1)
    expect(in0!.angle).not.toBe(90)
  })

  it('wq/scope 的 4 个输入口角度跨度 ≥ 10°（弧线在画布上看得出来）', () => {
    const ins = [0, 1, 2, 3].map((i) => anchorForPort('diamond', 'input', i, 4))!
    for (const a of ins) expect(a).not.toBeNull()
    const angles = ins.map((a) => a!.angle)
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThanOrEqual(10)
    // 2026-12-19 统一口径：4 口居中占 diamond 导轨 3..6 格（左右对称，中点=导轨中点），
    // 不再铺满整条弧（旧 12-18 口径首口 0.105）
    const xs = ins.map((a) => a!.x)
    const all = portAnchorsOf('diamond', 'input')
    expect(xs[0]).toBeCloseTo(all[3].x, 6)
    expect(xs[3]).toBeCloseTo(all[6].x, 6)
    expect(Math.abs((xs[0] + xs[3]) / 2 - (all[0].x + all[all.length - 1].x) / 2)).toBeLessThan(0.002)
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
