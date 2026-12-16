// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  isKnownSlot, isMenuContext, isMenuItemKind, isNodeMode, listMenuContributions,
  MENU_CONTEXTS, MENU_SLOTS, menuContributionsFor, NODE_MODES, officialSlots,
  registerMenuContribution, slotsFor, unregisterMenuContributionsByPkg, validateMenuContribution,
  type MenuContributionInput,
} from './node-mode-slots.ts'

afterEach(() => {
  for (const pkg of ['slots-fixture', 'slots-other']) unregisterMenuContributionsByPkg(pkg)
})

const contribution = (over: Partial<MenuContributionInput> = {}): MenuContributionInput => ({
  word: 'slots-fixture.action', context: 'node', slot: 'flags', kind: 'action', label: '夹具动作', ...over,
})

describe('模式与槽位注册表', () => {
  it('模式/上下文/条目类型是封闭集合，官方槽位表覆盖三个上下文', () => {
    expect(NODE_MODES).toEqual(['observe', 'edit', 'cook'])
    expect(MENU_CONTEXTS).toEqual(['node', 'edge', 'pane'])
    expect(isNodeMode('cook')).toBe(true)
    expect(isNodeMode('run')).toBe(false)
    expect(isMenuContext('edge')).toBe(true)
    expect(isMenuContext('canvas')).toBe(false)
    expect(isMenuItemKind('submenu')).toBe(true)
    expect(isMenuItemKind('button')).toBe(false)
    expect(officialSlots().map((x) => x.context)).toEqual(['node', 'edge', 'pane'])
    for (const context of MENU_CONTEXTS) expect(MENU_SLOTS[context].length).toBeGreaterThan(0)
  })

  it('slotsFor 给出当前模式下该上下文的槽位，模式切换会改变可见槽位', () => {
    const editSlots = slotsFor('edit', 'node').map((s) => s.id)
    const observeSlots = slotsFor('observe', 'node').map((s) => s.id)
    expect(editSlots).toContain('params')
    expect(editSlots).toContain('flags')
    expect(observeSlots).not.toContain('params')
    expect(observeSlots).toContain('product')
    expect(slotsFor('cook', 'node').map((s) => s.id)).toContain('execute')
    expect(slotsFor('edit', 'edge').map((s) => s.id)).toContain('connection')
    expect(slotsFor('edit', 'pane').map((s) => s.id)).toContain('layout')
  })
})

describe('包贡献校验（正反样本）', () => {
  it('合法贡献通过；越界槽位/前缀缺失/非法 kind/空 label 判红', () => {
    expect(validateMenuContribution('slots-fixture', contribution())).toEqual([])
    expect(validateMenuContribution('slots-fixture', contribution({ word: 'other.action' }))[0]).toContain('包前缀')
    expect(validateMenuContribution('slots-fixture', contribution({ slot: 'not-a-slot' }))[0]).toContain('官方槽位表')
    expect(validateMenuContribution('slots-fixture', contribution({ kind: 'button' as never }))[0]).toContain('kind')
    expect(validateMenuContribution('slots-fixture', contribution({ label: '' }))[0]).toContain('label')
    expect(validateMenuContribution('slots-fixture', contribution({ context: 'pane' }))[0]).toContain('官方槽位表')
  })

  it('modes 超出槽位可见模式判红，合法子集通过', () => {
    expect(validateMenuContribution('slots-fixture', contribution({ modes: ['observe'] }))[0]).toContain('可见模式')
    expect(validateMenuContribution('slots-fixture', contribution({ modes: ['edit'] }))).toEqual([])
    expect(isKnownSlot('node', 'flags')).toBe(true)
    expect(isKnownSlot('edge', 'flags')).toBe(false)
  })
})

describe('贡献登记与删包即净', () => {
  it('登记后可查；模式/节点类型过滤生效；注销与包卸载都不留残影', () => {
    const dispose = registerMenuContribution('slots-fixture', contribution({ nodeTypes: ['fixture.node'] }))
    registerMenuContribution('slots-other', { word: 'slots-other.link', context: 'edge', slot: 'custom', kind: 'link', label: '外部链接' })

    expect(menuContributionsFor('edit', 'node').map((c) => c.word)).toContain('slots-fixture.action')
    expect(menuContributionsFor('observe', 'node').map((c) => c.word)).not.toContain('slots-fixture.action')
    expect(menuContributionsFor('edit', 'node', 'other.node')).toEqual([])
    expect(menuContributionsFor('edit', 'node', 'fixture.node')).toHaveLength(1)
    expect(listMenuContributions().some((c) => c.pkg === 'slots-other')).toBe(true)

    dispose()
    expect(menuContributionsFor('edit', 'node')).toEqual([])
    expect(unregisterMenuContributionsByPkg('slots-other')).toBe(1)
    expect(listMenuContributions()).toEqual([])
  })

  it('同名贡献跨包前缀隔离；旧注销函数不误删同词新注册', () => {
    const first = registerMenuContribution('slots-fixture', contribution({ word: 'slots-fixture.shared' }))
    const second = registerMenuContribution('slots-other', { word: 'slots-other.shared', context: 'node', slot: 'custom', kind: 'action', label: '同名不同包' })
    expect(listMenuContributions().filter((c) => c.word.endsWith('.shared'))).toHaveLength(2)
    first()
    expect(listMenuContributions().map((c) => c.word)).toContain('slots-other.shared')
    second()
  })
})
