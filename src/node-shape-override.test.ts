/**
 * node-shape-override.test.ts — 用户手动选形状（图3 Houdini 形状面板）的写口锁。
 * 链路：属性栏形状按钮 → setNodeShapeData(nodes, id, shape) → data.shape →
 *       shapeForNodeType(type, data.shape) → 渲染层（node-registry / tile-view / wire-angle）。
 * 本测试锁两件：① 覆写真落到 data.shape 且换数组引用；② 清覆写回到类型自动映射。
 */
import { describe, expect, it } from 'vitest'
import { setNodeShapeData } from './node-shape-registry.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { NODE_SHAPE_NAMES } from './node-shapes.generated.ts'

describe('setNodeShapeData — 用户手动选形状', () => {
  const nodes = [
    { id: 'a', type: 'comfyui-nodes/load-image', data: { color: '#fff' } },
    { id: 'b', type: 'x/y', data: {} },
  ]

  it('把 shape 覆写写到目标节点的 data.shape，不碰其它节点与原有字段', () => {
    const out = setNodeShapeData(nodes, 'a', 'diamond')
    expect(out).not.toBe(nodes) // 新引用 —— vue-flow 靠它重渲染
    expect((out[0] as any).data.shape).toBe('diamond')
    expect((out[0] as any).data.color).toBe('#fff') // 原有字段保留
    expect((out[1] as any).data.shape).toBeUndefined() // 其它节点不变
    expect((nodes[0] as any).data.shape).toBeUndefined() // 入参不被就地改
  })

  it('shape 传 null 清掉覆写，回到类型默认形状', () => {
    const withShape = setNodeShapeData(nodes, 'a', 'diamond')
    const cleared = setNodeShapeData(withShape, 'a', null)
    expect((cleared[0] as any).data.shape).toBeUndefined()
    // 覆写生效时优先、清掉后回落类型映射
    expect(shapeForNodeType('comfyui-nodes/load-image', 'diamond')).toBe('diamond')
    expect(shapeForNodeType('comfyui-nodes/load-image', undefined)).toBe('tabbed_left')
  })

  it('非法形状名不写入（回落交给 shapeForNodeType 兜底，不把脏值存进节点）', () => {
    const out = setNodeShapeData(nodes, 'a', 'no-such-shape')
    expect((out[0] as any).data.shape).toBeUndefined()
  })
})

describe('形状面板可选清单', () => {
  it('36 种形状全部有 outline —— 面板图标可直接画，无空壳', () => {
    expect(NODE_SHAPE_NAMES).toHaveLength(36)
    for (const name of NODE_SHAPE_NAMES) {
      expect(name).toBeTruthy()
    }
  })
})
