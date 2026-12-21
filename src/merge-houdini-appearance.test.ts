/**
 * merge-houdini-appearance.test.ts — 核心「合并」节点外观 1:1 对齐 Houdini Sop/merge。
 *
 * 一手证据（本机 Houdini 21.0.440，非文档转述）：
 *   houdini/default.nodeshapes:54      ["Sop/merge", "cigar"]
 *   houdini/default.nodecolors         无 Sop/merge 条目 ⇒ 原版不染色
 *   houdini/config/NodeShapes/cigar.json 11 进 / 11 出锚点、4 旗标块、icon [[0.38,0.03],[0.62,0.27]]
 *   houdini/config/NodeShapeFlags/sop.json 槽 0/1/2/3 = bypass/lock/template/display
 *
 * 形状几何数据由 src/scripts/gen-node-shapes.ts 逐点抄自上面那份 cigar.json，
 * 本测试锁的是「核心合并节点确实接上这份数据」，不是重抄一遍坐标。
 */
import { describe, expect, it } from 'vitest'
import { shapeForType, isExplicitShapeType, SHAPE_CIGAR } from './node-shape-map.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { nodeTypeColorOf, resolveNodeColor } from './node-type-color.ts'
import { NODE_COLOR_MAP } from './node-color-map.ts'
import { nodeDefs } from './core-nodes.ts'
import { NODE_TYPE_ICON_MAP, TYPE_ICON_GLYPHS } from './node-icon-catalog.ts'
import { portAnchorsOf } from './node-port-anchors.ts'

const T = '合并'
const def = () => (nodeDefs as Record<string, Record<string, unknown>>)[T]

describe('合并节点 = Houdini Sop/merge 外观 1:1', () => {
  it('A1 形状：合并精确登记为 cigar（不是 tilted 兜底）', () => {
    expect(SHAPE_CIGAR).toBe('cigar')
    expect(isExplicitShapeType(T)).toBe(true)
    expect(shapeForType(T)).toBe('cigar')
    expect(shapeForNodeType(T)).toBe('cigar')
  })

  it('A2 cigar 几何保留一手锚点：11 进 / 11 出 / 4 旗标块 / 角度逐点', () => {
    const g = NODE_SHAPES.cigar
    expect(g.inputs.length).toBe(11)
    expect(g.outputs.length).toBe(11)
    expect(g.flags.length).toBe(4)
    // cigar.json inputs[0] = [0.1004, 0.3568, 102.6]；生成器归一 y 后角度不变
    expect(g.inputs[0][0]).toBeCloseTo(0.1004, 4)
    expect(g.inputs[0][2]).toBeCloseTo(102.6, 1)
    expect(g.outputs[0][2]).toBeCloseTo(-102.6, 1)
    // 端口锚点从形状派生，不是恒定 90°
    expect(portAnchorsOf('cigar', 'input').length).toBe(11)
    expect(portAnchorsOf('cigar', 'input')[0].angle).toBeCloseTo(102.6, 1)
  })

  it('A3 颜色：Houdini 原版无 Sop/merge 色条目 ⇒ 不自定义染色', () => {
    expect(NODE_COLOR_MAP['Sop/merge']).toBeUndefined()
    expect(nodeTypeColorOf(T)).toBeNull()
    expect(def().color).toBeUndefined()
    expect(resolveNodeColor({ defColor: def().color, type: T })).toBeNull()
  })

  it('A4 图标：用壳目录已有的 graph 字形，不再自画 merge 弧线（用户 2026-12-21）', () => {
    expect(NODE_TYPE_ICON_MAP[T]).toBe('graph')
    expect(TYPE_ICON_GLYPHS).toHaveProperty('graph')
    expect(TYPE_ICON_GLYPHS).not.toHaveProperty('merge')
  })
})
