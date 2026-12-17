// @vitest-environment jsdom
// 第 5 步：菜单贡献 → 画布菜单项的转换（不按模式筛，全显示，用户 2026-12-17 定）。
import { describe, expect, it, vi } from 'vitest'
import { contributionMenuItems } from './contribution-menu-items.ts'
import type { MenuContribution } from './node-mode-slots.ts'

const c = (over: Partial<MenuContribution> = {}): MenuContribution => ({
  word: 'demo.say', context: 'node', slot: 'custom', kind: 'action', label: '打个招呼',
  modes: ['observe', 'edit', 'cook'], nodeTypes: ['demo/t'], pkg: 'demo', at: 1, ...over,
})

describe('贡献 → 菜单项转换', () => {
  it('按 context 过滤；nodeTypes 限定时只对匹配类型显示', () => {
    expect(contributionMenuItems([c()], 'node', 'demo/t', vi.fn()).map((i) => i!.label)).toEqual(['打个招呼'])
    expect(contributionMenuItems([c()], 'node', 'other/t', vi.fn())).toEqual([])
    expect(contributionMenuItems([c()], 'edge', 'demo/t', vi.fn())).toEqual([])
  })

  it('未限定 nodeTypes 的贡献对所有类型显示；不按 modes 筛（全显示降级）', () => {
    const any = c({ nodeTypes: undefined, modes: ['observe'] })
    expect(contributionMenuItems([any], 'node', 'whatever', vi.fn()).map((i) => i!.label)).toEqual(['打个招呼'])
  })

  it('点击菜单项 → 用 word + 当前 nodeId 调注入的 invoke，不直接摸后端', () => {
    const invoke = vi.fn()
    const item = contributionMenuItems([c()], 'node', 'demo/t', invoke, 'n1')[0]!
    item.action!()
    expect(invoke).toHaveBeenCalledWith('demo.say', { nodeId: 'n1' })
  })

  it('三类形态都转成菜单项；submenu/link 也带 word 走同一通道', () => {
    const kinds = [c({ word: 'demo.a', kind: 'action', label: 'A' }), c({ word: 'demo.s', kind: 'submenu', label: 'S' }), c({ word: 'demo.l', kind: 'link', label: 'L' })]
    expect(contributionMenuItems(kinds, 'node', 'demo/t', vi.fn()).map((i) => i!.label)).toEqual(['A', 'S', 'L'])
  })
})
