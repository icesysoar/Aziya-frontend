/**
 * node-shape-menu.test.ts — 画布右键「形状」子菜单的构建锁。
 * 与属性栏形状面板共用同一份写口（onSetNodeShape → setNodeShapeData → data.shape）
 * 和同一份形状清单（NODE_SHAPE_NAMES / NODE_SHAPES 的 Houdini 真 outline）。
 * 本测试锁四件：① 菜单项数量/schema 合法；② 图标由真 outline 生成；
 * ③ 生效形状打勾（与渲染层 shapeForNodeType 同口径）；④ 点选/恢复默认走同一写口。
 */
import { describe, expect, it } from 'vitest'
import { buildNodeShapeMenu, shapeIconPathD } from './node-shape-menu.ts'
import { NODE_SHAPE_NAMES, NODE_SHAPES, shapeForNodeType } from './node-shape-registry.ts'
import { validateMenuItems } from './ui-menu-schema.ts'

function items() {
  const calls: Array<[string, string | null]> = []
  const menu = buildNodeShapeMenu([
    { id: 'a', type: 'comfyui-nodes/load-image', data: { shape: 'diamond' } },
    { id: 'b', type: 'x/y', data: {} },
  ], (id, shape) => calls.push([id, shape]))
  return { menu, calls }
}

describe('画布右键形状子菜单', () => {
  it('36 形状 + 分隔线 + 恢复默认，且整份菜单通过 schema 校验', () => {
    const { menu } = items()
    expect(menu.label).toBe('形状')
    expect(menu.submenu).toHaveLength(38)
    expect(menu.submenu![36]).toBeNull()
    expect(validateMenuItems([menu])).toEqual([])
  })

  it('每颗图标来自 Houdini 真 outline（不是随便一个符号）', () => {
    const name = NODE_SHAPE_NAMES[0]
    const d = shapeIconPathD(name)
    const first = NODE_SHAPES[name].outline[0]
    expect(d).toContain('M')
    expect(d).toContain((first[0] * 20 + 2).toFixed(2))
  })

  it('勾挂在生效形状上：覆写优先，未覆写的按类型默认', () => {
    const { menu } = items()
    const single = buildNodeShapeMenu([
      { id: 'a', type: 'comfyui-nodes/load-image', data: { shape: 'diamond' } },
    ], () => {})
    const diamond = single.submenu!.find((i: any) => i && i.label === 'diamond') as any
    expect(diamond.checked).toBe(true)
    const other = single.submenu!.find((i: any) => i && i.label === 'tabbed_left') as any
    expect(other.checked).toBe(false) // 覆写压过类型默认
    // 多选不勾（避免「选区里有的这样有的那样」时勾say错话）
    expect((menu.submenu![NODE_SHAPE_NAMES.indexOf('diamond')] as any).checked).toBe(false)
    // 未覆写那颗的生效形状按类型查表（消费者与渲染同口径）
    expect(shapeForNodeType('x/y', undefined)).toBeTruthy()
  })

  it('点选形状：对整批选中节点走同一个写口', () => {
    const { menu, calls } = items()
    const target = menu.submenu!.find((i: any) => i && i.label === 'circle') as any
    target.action()
    expect(calls).toEqual([['a', 'circle'], ['b', 'circle']])
  })

  it('恢复默认形状：清覆写（写 null）；没覆写可清时禁用', () => {
    const { menu, calls } = items()
    const reset = menu.submenu![37] as any
    expect(reset.label).toContain('恢复')
    expect(reset.disabled).toBe(false) // a 有覆写
    reset.action()
    expect(calls).toEqual([['a', null], ['b', null]])

    const clean = buildNodeShapeMenu([
      { id: 'c', type: 'x/y', data: {} },
    ], (id, shape) => calls.push([id, shape]))
    expect((clean.submenu![37] as any).disabled).toBe(true)
  })
})
