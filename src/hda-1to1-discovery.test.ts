// @vitest-environment jsdom
// hda-1to1-discovery.test.ts — HDA 1:1 发现与库（SPEC §4.6）：
// 清单（内部名/Label/版本/来源/当前定义）、Tab 菜单收录蓝图（默认最高版/显示全部/按内部名与 Label 搜索）、
// 蓝图库来源列 + 当前定义 + 使用这个定义 + 跳转到当前定义。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { withBlueprintHdaMeta, initialBlueprintHdaMeta } from './blueprint-hda.ts'
import {
  blueprintDefinitionCount, blueprintEntriesFromDefs, blueprintSourceLabel,
  blueprintTabMenuItems, currentBlueprintEntryOf, resetBlueprintDiscoveryPreferences,
  useBlueprintDefinition,
} from './blueprint-discovery.ts'

function mkDef(id: string, name: string, label: string, opts: { typeVersion?: number; source?: 'user' | 'workflow'; icon?: string; category?: string; version?: number } = {}) {
  return withBlueprintHdaMeta({
    id, name, display_name: label, category: opts.category || '用户', version: opts.version ?? 1,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [{ id: 'out_1', label: '输出' }],
    nodes: [{ id: 'n1', type: 'demo.city', data: {} }],
    links: [],
  }, {
    ...initialBlueprintHdaMeta('user', '1.0.0'),
    typeVersion: opts.typeVersion ?? 1,
    source: opts.source ?? 'user',
    icon: opts.icon ?? '',
    upgradeVersion: opts.version ?? 1,
  }) as Record<string, any>
}

function sampleDefs(): Record<string, any> {
  const v1 = mkDef('bp_city_v1', '城市清理', '城市清理', { typeVersion: 1, source: 'user', version: 1 })
  const v2 = mkDef('bp_city_v2', '城市清理', '城市清洗', { typeVersion: 2, source: 'workflow', icon: 'box', version: 2 })
  const grid = mkDef('bp_grid', '网格整理', '网格整理', { typeVersion: 1, source: 'user', category: '网格' })
  return { bp_city_v1: v1, bp_city_v2: v2, bp_grid: grid }
}

describe('HDA 1:1 · 蓝图发现清单判据（SPEC §4.6）', () => {
  beforeEach(() => resetBlueprintDiscoveryPreferences())

  it('默认只列每个 namespace+干名 的当前定义（最高 typeVersion），带内部名/Label/版本/来源', () => {
    const defs = sampleDefs()
    const list = blueprintEntriesFromDefs(defs)
    expect(list.map((e) => e.id).sort()).toEqual(['bp_city_v2', 'bp_grid'])
    const city = list.find((e) => e.id === 'bp_city_v2')!
    expect(city).toMatchObject({
      namespace: 'user', name: '城市清理', internalName: 'user::城市清理::2',
      label: '城市清洗', category: '用户', typeVersion: 2, upgradeVersion: 2,
      assetVersion: '1.0.0', source: 'workflow', isCurrent: true, icon: 'box',
    })
    // 来源文案
    expect(blueprintSourceLabel('user')).toBe('用户库')
    expect(blueprintSourceLabel('workflow')).toBe('工作流带入')
    expect(blueprintSourceLabel(undefined)).toBe('用户库')
  })

  it('显示全部版本：同内部名各版本都列出，仅一个标为当前定义', () => {
    const defs = sampleDefs()
    const all = blueprintEntriesFromDefs(defs, { allVersions: true })
    const cities = all.filter((e) => e.name === '城市清理')
    expect(cities.map((e) => e.id).sort()).toEqual(['bp_city_v1', 'bp_city_v2'])
    expect(cities.filter((e) => e.isCurrent).map((e) => e.id)).toEqual(['bp_city_v2'])
    expect(cities.find((e) => e.id === 'bp_city_v1')!.internalName).toBe('user::城市清理')
    // 多候选计数与当前定义定位
    expect(blueprintDefinitionCount('bp_city_v1', defs)).toBe(2)
    expect(blueprintDefinitionCount('bp_grid', defs)).toBe(1)
    expect(currentBlueprintEntryOf('bp_city_v1', defs)!.id).toBe('bp_city_v2')
  })

  it('搜索匹配内部名与 Label（不区分大小写）；按分类/Label 排序', () => {
    const defs = sampleDefs()
    // 搜索 Label（「清理」只命中旧版 Label「城市清理」，新版已改名「城市清洗」）
    expect(blueprintEntriesFromDefs(defs, { query: 'user::城市清理::2' }).map((e) => e.id)).toEqual(['bp_city_v2'])
    expect(blueprintEntriesFromDefs(defs, { query: '城市清洗' }).map((e) => e.id)).toEqual(['bp_city_v2'])
    expect(blueprintEntriesFromDefs(defs, { query: '网格' }).map((e) => e.id)).toEqual(['bp_grid'])
    expect(blueprintEntriesFromDefs(defs, { query: '不存在' })).toEqual([])
    // 分类排序：'用户' 在 '网格' 前（zh-CN 排序稳定，至少两组各自成块）
    const cats = blueprintEntriesFromDefs(defs).map((e) => e.category)
    expect(cats.slice().sort((a, b) => a.localeCompare(b, 'zh-CN'))).toEqual(cats)
  })

  it('使用这个定义：多版本时把选中的版本设为当前定义；不存在的 id 返回 false', () => {
    const defs = sampleDefs()
    expect(useBlueprintDefinition('bp_city_v1', defs)).toBe(true)
    expect(blueprintEntriesFromDefs(defs).filter((e) => e.name === '城市清理').map((e) => e.id)).toEqual(['bp_city_v1'])
    const v1 = blueprintEntriesFromDefs(defs).find((e) => e.name === '城市清理')!
    expect(v1).toMatchObject({ id: 'bp_city_v1', isCurrent: true, internalName: 'user::城市清理' })
    expect(currentBlueprintEntryOf('bp_city_v1', defs)!.id).toBe('bp_city_v1')
    expect(useBlueprintDefinition('bp_missing', defs)).toBe(false)
    expect(useBlueprintDefinition('', defs)).toBe(false)
    // 重置会话偏好后回到最高版
    resetBlueprintDiscoveryPreferences()
    expect(blueprintEntriesFromDefs(defs).filter((e) => e.name === '城市清理').map((e) => e.id)).toEqual(['bp_city_v2'])
  })

  it('Tab 菜单条目：默认最高版，allVersions 列全部，含内部名/版本/图标/来源', () => {
    const defs = sampleDefs()
    const cur = blueprintTabMenuItems(defs)
    expect(cur.map((b) => b.id).sort()).toEqual(['bp_city_v2', 'bp_grid'])
    const city = cur.find((b) => b.id === 'bp_city_v2')!
    expect(city).toMatchObject({
      kind: 'blueprint', name: 'bp_city_v2', label: '城市清洗',
      internalName: 'user::城市清理::2', category: '用户', typeVersion: 2, icon: 'box', source: 'workflow', isCurrent: true,
    })
    const all = blueprintTabMenuItems(defs, { allVersions: true }).filter((b) => b.internalName.startsWith('user::城市清理'))
    expect(all.map((b) => b.typeVersion).sort()).toEqual([1, 2])
    expect(blueprintTabMenuItems(defs, { query: 'user::网格' }).map((b) => b.id)).toEqual(['bp_grid'])
  })
})

describe('HDA 1:1 · Tab 菜单收录蓝图（渲染）', () => {
  beforeEach(() => resetBlueprintDiscoveryPreferences())
  afterEach(() => { document.body.innerHTML = '' })

  it('按分类列出蓝图（Label + 内部名 + 版本），可切显示全部版本、按内部名搜索并选中放下', async () => {
    const NodeTabMenu = (await import('./ui-tab-menu.ts')).default
    const defs = sampleDefs()
    const wrapper = mount(NodeTabMenu, {
      attachTo: document.body,
      props: {
        open: false, nodeDefs: {}, byCategory: { 工具: ['demo.city'] }, blueprintDefs: defs,
        anchor: () => ({ x: 100, y: 120 }),
      },
    })
    await wrapper.setProps({ open: true })
    await nextTick()
    const items = () => wrapper.findAll('.alpha-tabmenu__item')
    // 节点 + 两份当前蓝图（默认最高版）
    expect(items().map((w) => w.attributes('data-kind'))).toEqual(['node', 'blueprint', 'blueprint'])
    const bpItems = wrapper.findAll('.alpha-tabmenu__item[data-kind="blueprint"]')
    expect(bpItems.map((w) => w.attributes('data-blueprint-id')).sort()).toEqual(['bp_city_v2', 'bp_grid'])
    const cityItem = wrapper.find('.alpha-tabmenu__item[data-blueprint-id="bp_city_v2"]')
    expect(cityItem.text()).toContain('城市清洗')
    expect(cityItem.text()).toContain('user::城市清理::2')
    expect(cityItem.text()).toContain('v2')
    // 默认不含旧版；点「显示全部版本」后旧版出现
    expect(wrapper.find('[data-blueprint-id="bp_city_v1"]').exists()).toBe(false)
    await wrapper.find('[data-action="toggle-all-versions"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-blueprint-id="bp_city_v1"]').exists()).toBe(true)
    expect(wrapper.find('[data-action="toggle-all-versions"]').attributes('aria-pressed')).toBe('true')
    // 搜索内部名定位到旧版（含干名「城市清理」同时命中 v1/v2；按定义 id 唯一命中旧版）
    await wrapper.find('.alpha-tabmenu__input').setValue('bp_city_v1')
    await nextTick()
    expect(items().map((w) => w.attributes('data-blueprint-id'))).toEqual(['bp_city_v1'])
    // 搜索内部名片段同时命中同名的全部版本
    await wrapper.find('.alpha-tabmenu__input').setValue('user::城市清理')
    await nextTick()
    expect(items().map((w) => w.attributes('data-blueprint-id')).sort()).toEqual(['bp_city_v1', 'bp_city_v2'])
    await wrapper.find('.alpha-tabmenu__input').setValue('bp_city_v1')
    await nextTick()
    // 点击选中 → pick 带 kind:'blueprint' 与定义 id + 打开那一刻的锚点
    await items()[0].trigger('click')
    const payload = wrapper.emitted('pick')?.[0]?.[0] as any
    expect(payload).toMatchObject({ kind: 'blueprint', name: 'bp_city_v1', x: 100, y: 120 })
    wrapper.unmount()
  })
})

describe('HDA 1:1 · 蓝图库来源列与当前定义（渲染）', () => {
  beforeEach(() => { resetBlueprintDiscoveryPreferences(); vi.resetModules() })
  afterEach(() => { document.body.innerHTML = '' })

  it('蓝图页列内部名/版本/来源/当前定义；显示全部版本；使用这个定义切换当前定义；多候选才给跳转与使用项', async () => {
    const defs = sampleDefs()
    vi.doMock('./node-blueprint-manager.ts', () => ({
      loadBlueprintDefs: async () => ({ defs, nameIndex: {} }),
      getBlueprintDef: (id: string) => defs[id],
      deleteSubgraph: async () => {},
      syncBlueprint: async () => {},
      saveSubgraph: async () => {},
    }))
    vi.doMock('../node-packages/net/core/net-rest.ts', () => ({
      restFetch: async () => ({ workflows: [] }),
    }))
    const Panel = (await import('./ui-NodeLibraryPanel.vue')).default
    const wrapper = mount(Panel, {
      attachTo: document.body,
      props: { byCategory: {}, nodeDefs: {}, onDragStart: () => {}, templates: [], mode: 'blueprints' },
    })
    await flushPromises()
    const rows = () => wrapper.findAll('.alpha-lib__item--blueprint')
    // 默认每个定义只列当前定义（最高版）
    expect(rows().map((w) => w.attributes('data-blueprint-id')).sort()).toEqual(['bp_city_v2', 'bp_grid'])
    const cityRow = wrapper.find('.alpha-lib__item--blueprint[data-blueprint-id="bp_city_v2"]')
    expect(cityRow.text()).toContain('城市清洗')
    expect(cityRow.text()).toContain('user::城市清理::2')
    expect(cityRow.text()).toContain('v2')
    expect(cityRow.text()).toContain('工作流带入')
    expect(cityRow.text()).toContain('当前定义')
    expect(cityRow.attributes('data-bp-current')).toBe('1')
    expect(cityRow.attributes('data-bp-source')).toBe('workflow')
    // 显示全部版本 → 旧版行出现且不标当前定义
    await wrapper.find('[data-action="toggle-blueprint-versions"]').trigger('click')
    await nextTick()
    expect(rows().map((w) => w.attributes('data-blueprint-id')).sort()).toEqual(['bp_city_v1', 'bp_city_v2', 'bp_grid'])
    const oldRow = wrapper.find('.alpha-lib__item--blueprint[data-blueprint-id="bp_city_v1"]')
    expect(oldRow.attributes('data-bp-current')).toBeUndefined()
    expect(oldRow.text()).toContain('user::城市清理')
    expect(oldRow.text()).toContain('用户库')
    // 多候选蓝图右键：有「使用这个定义」「跳转到当前定义」；单候选没有
    await oldRow.trigger('contextmenu')
    await nextTick()
    expect(wrapper.text()).toContain('使用这个定义')
    expect(wrapper.text()).toContain('跳转到当前定义')
    // 点「使用这个定义」→ 旧版成为当前定义
    const useBtn = wrapper.findAll('.alpha-context-menu *').find((el) => el.text().trim() === '使用这个定义')
    expect(useBtn).toBeTruthy()
    await useBtn!.trigger('click')
    await nextTick()
    const oldAfter = wrapper.find('.alpha-lib__item--blueprint[data-blueprint-id="bp_city_v1"]')
    expect(oldAfter.attributes('data-bp-current')).toBe('1')
    expect(oldAfter.text()).toContain('当前定义')
    const newAfter = wrapper.find('.alpha-lib__item--blueprint[data-blueprint-id="bp_city_v2"]')
    expect(newAfter.attributes('data-bp-current')).toBeUndefined()
    // 单候选（网格整理）右键不应出现多候选项
    await wrapper.find('.alpha-lib__item--blueprint[data-blueprint-id="bp_grid"]').trigger('contextmenu')
    await nextTick()
    expect(wrapper.text()).not.toContain('使用这个定义')
    wrapper.unmount()
  }, 30000)
})
