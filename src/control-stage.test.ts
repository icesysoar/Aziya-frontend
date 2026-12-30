// @vitest-environment jsdom
/**
 * control-stage.test.ts — 预览舞台 / dock / 检查器三件套的契约测试。
 * 定位靠 data-cs-* / data-csd 之外的 data-cs-insp 稳定属性；
 * 控件类型走「未登记 → 灰块占位」路径，复合徽标临时登记一个测试类型。
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ControlStage from './core-control-stage.vue'
import PaletteDock from './ui-ControlPaletteDock.vue'
import Inspector from './ui-ControlInspector.vue'
import { registerControlType } from './core-control-registry.ts'
import type { ControlTypeDef, PlacedControl, PropDescriptor } from './core-control-registry.ts'

/** 假 dataTransfer：jsdom 不实现 DataTransfer，塞一个同形状的最小替身。 */
function makeDataTransfer(entries: Record<string, string> = {}) {
  const data: Record<string, string> = { ...entries }
  return {
    data,
    setData(key: string, value: string) { data[key] = value },
    getData(key: string) { return data[key] ?? '' },
    effectAllowed: '',
    dropEffect: '',
  }
}

function placed(over: Partial<PlacedControl> & { id: string }): PlacedControl {
  return { typeId: 'demo', slot: 'top', order: 0, span: 1, props: {}, ...over }
}

const TEMPLATE = { top: 2, stage: true, bottom: 1 }

function mountStage(over: Record<string, unknown> = {}) {
  return mount(ControlStage, {
    props: { placed: [], template: TEMPLATE, ...over },
  })
}

describe('core-control-stage 舞台', () => {
  it('渲染 top/stage/bottom 三区', () => {
    const wrapper = mountStage()
    const zones = wrapper.findAll('[data-cs-zone]').map((z) => z.attributes('data-cs-zone'))
    expect(zones).toEqual(['top', 'stage', 'bottom'])
  })

  it('stage 关闭时该区隐藏（cs-zone-off）', () => {
    const wrapper = mountStage({ template: { top: 2, stage: false, bottom: 1 } })
    const stage = wrapper.find('[data-cs-zone="stage"]')
    expect(stage.classes()).toContain('cs-zone-off')
  })

  it('span 1/2/4 映射 25%/50%/100% 宽度，并按 order 排布', () => {
    const wrapper = mountStage({
      placed: [
        placed({ id: 'c', order: 2, span: 4 }),
        placed({ id: 'a', order: 0, span: 1 }),
        placed({ id: 'b', order: 1, span: 2 }),
      ],
    })
    expect(wrapper.find('[data-cs-item="a"]').attributes('style')).toContain('width: 25%')
    expect(wrapper.find('[data-cs-item="b"]').attributes('style')).toContain('width: 50%')
    expect(wrapper.find('[data-cs-item="c"]').attributes('style')).toContain('width: 100%')
    const ids = wrapper.find('[data-cs-zone="top"]').findAll('[data-cs-item]')
      .map((el) => el.attributes('data-cs-item'))
    expect(ids).toEqual(['a', 'b', 'c'])
  })

  it('未知类型渲染灰色占位块（显示 typeId）且标记 unknown，不报错', () => {
    const wrapper = mountStage({ placed: [placed({ id: 'x1', typeId: 'no-such-type' })] })
    const item = wrapper.find('[data-cs-item="x1"]')
    expect(item.classes()).toContain('cs-item-unknown')
    expect(item.text()).toContain('no-such-type')
  })

  it('点选控件 emit select(id)', async () => {
    const wrapper = mountStage({ placed: [placed({ id: 'sel-1' })] })
    await wrapper.find('[data-cs-item="sel-1"]').trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual(['sel-1'])
  })

  it('dragstart 带实例 id；落到目标区 emit move', async () => {
    const wrapper = mountStage({ placed: [placed({ id: 'drag-1', slot: 'top' })] })
    const dt = makeDataTransfer()
    await wrapper.find('[data-cs-item="drag-1"]').trigger('dragstart', { dataTransfer: dt })
    expect(dt.data['application/x-control-instance']).toBe('drag-1')

    const dropDt = makeDataTransfer({ 'application/x-control-instance': 'drag-1' })
    await wrapper.find('[data-cs-zone="stage"]').trigger('drop', { dataTransfer: dropDt })
    expect(wrapper.emitted('move')?.[0]).toEqual(['drag-1', 'stage'])
  })

  it('落到另一个控件上 emit reorder(movedId, targetId)', async () => {
    const wrapper = mountStage({
      placed: [placed({ id: 'm1', slot: 'top', order: 0 }), placed({ id: 'm2', slot: 'top', order: 1 })],
    })
    const dt = makeDataTransfer({ 'application/x-control-instance': 'm1' })
    await wrapper.find('[data-cs-item="m2"]').trigger('drop', { dataTransfer: dt })
    expect(wrapper.emitted('reorder')?.[0]).toEqual(['m1', 'm2'])
  })

  it('选中时显示 1/2/4 切换按钮，点击 emit resize', async () => {
    const wrapper = mountStage({
      placed: [placed({ id: 'rs-1' })],
      selectedId: 'rs-1',
    })
    const btns = wrapper.findAll('[data-cs-resize]').map((b) => b.text())
    expect(btns).toEqual(['1', '2', '4'])
    await wrapper.find('[data-cs-resize="4"]').trigger('click')
    expect(wrapper.emitted('resize')?.[0]).toEqual(['rs-1', 4])
  })

  it('未选中控件不渲染 resize 按钮', () => {
    const wrapper = mountStage({ placed: [placed({ id: 'no-sel' })], selectedId: null })
    expect(wrapper.find('[data-cs-resize="1"]').exists()).toBe(false)
  })

  it('复合控件角上标子项数徽标', () => {
    registerControlType({
      id: 'test-composite-kind',
      label: '复合样例',
      defaultSlot: 'stage',
      defaultSpan: 2,
      composite: true,
      propDescriptors: [
        { key: 'a', type: 'string', label: '甲' },
        { key: 'b', type: 'boolean', label: '乙' },
      ],
    })
    const wrapper = mountStage({ placed: [placed({ id: 'comp-1', typeId: 'test-composite-kind' })] })
    const item = wrapper.find('[data-cs-item="comp-1"]')
    expect(item.text()).toContain('复合样例')
    expect(item.find('[data-cs-badge]').text()).toBe('2')
  })
})

describe('ui-ControlPaletteDock 停靠面板', () => {
  const library: ControlTypeDef[] = [
    { id: 'kind-a', label: '选项甲', defaultSlot: 'top', defaultSpan: 1 },
    { id: 'kind-b', label: '选项乙', defaultSlot: 'stage', defaultSpan: 2 },
  ]

  it('渲染页签条与库页条目', () => {
    const wrapper = mount(PaletteDock, { props: { page: 'library', library, placed: [] } })
    const tabs = wrapper.findAll('[data-cs-tab]').map((t) => t.attributes('data-cs-tab'))
    expect(tabs).toEqual(['library', 'placed'])
    expect(wrapper.findAll('[data-cs-lib-item]').map((el) => el.attributes('data-cs-lib-item')))
      .toEqual(['kind-a', 'kind-b'])
  })

  it('点页签 emit update:page', async () => {
    const wrapper = mount(PaletteDock, { props: { page: 'library', library, placed: [] } })
    await wrapper.find('[data-cs-tab="placed"]').trigger('click')
    expect(wrapper.emitted('update:page')?.[0]).toEqual(['placed'])
  })

  it('库条目 dragstart 写入 application/x-control-type；pick 按钮 emit pick', async () => {
    const wrapper = mount(PaletteDock, { props: { page: 'library', library, placed: [] } })
    const dt = makeDataTransfer()
    await wrapper.find('[data-cs-lib-item="kind-b"]').trigger('dragstart', { dataTransfer: dt })
    expect(dt.data['application/x-control-type']).toBe('kind-b')
    await wrapper.find('[data-cs-pick="kind-a"]').trigger('click')
    expect(wrapper.emitted('pick')?.[0]).toEqual(['kind-a'])
  })

  it('已放置页点选 emit select；显示当前选中', async () => {
    const placedList = [placed({ id: 'p1' }), placed({ id: 'p2', slot: 'stage', order: 1 })]
    const wrapper = mount(PaletteDock, { props: { page: 'placed', library, placed: placedList, selectedId: 'p2' } })
    expect(wrapper.find('[data-cs-placed-item="p2"]').classes()).toContain('csd-card-on')
    await wrapper.find('[data-cs-placed-item="p1"]').trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual(['p1'])
  })

  it('两页空态各有一行提示', () => {
    const lib = mount(PaletteDock, { props: { page: 'library', library: [], placed: [] } })
    expect(lib.find('[data-cs-empty="library"]').exists()).toBe(true)
    const ph = mount(PaletteDock, { props: { page: 'placed', library, placed: [] } })
    expect(ph.find('[data-cs-empty="placed"]').exists()).toBe(true)
  })
})

describe('ui-ControlInspector 属性检查器', () => {
  const descriptors: PropDescriptor[] = [
    { key: 'title', type: 'string', label: '标题' },
    { key: 'body', type: 'text', label: '正文' },
    { key: 'count', type: 'number', label: '数量', min: 1, max: 9, step: 1 },
    { key: 'on', type: 'boolean', label: '开启' },
    { key: 'level', type: 'enum', label: '档位', options: [
      { value: 'a', label: '选项甲' }, { value: 'b', label: '选项乙' },
    ] },
    { key: 'tint', type: 'color', label: '颜色' },
    { key: 'rows', type: 'items', label: '子项' },
  ]
  const type: ControlTypeDef = {
    id: 'kind-insp', label: '样例控件', defaultSlot: 'stage', defaultSpan: 1, propDescriptors: descriptors,
  }
  const placedItem = placed({
    id: 'in-1',
    typeId: 'kind-insp',
    props: { title: '旧标题', body: '旧正文', count: 3, on: true, level: 'a', tint: '#ff0000', rows: [] },
  })

  function mountInspector(over: Record<string, unknown> = {}) {
    return mount(Inspector, { props: { type, placed: placedItem, ...over } })
  }

  function lastPatch(wrapper: ReturnType<typeof mountInspector>): Record<string, unknown> {
    const events = wrapper.emitted('update-props')
    if (!events?.length) return {}
    return (events[events.length - 1][0] as Record<string, unknown>)
  }

  it('placed 或 type 为 null 时显示空态', () => {
    const a = mount(Inspector, { props: { type: null, placed: null } })
    expect(a.find('[data-csi-empty]').exists()).toBe(true)
    const b = mountInspector({ placed: null })
    expect(b.find('[data-csi-empty]').exists()).toBe(true)
  })

  it('按描述符渲染各类控件', () => {
    const wrapper = mountInspector()
    expect(wrapper.find('[data-csi-field="title"] input[type="text"]').exists()).toBe(true)
    expect(wrapper.find('[data-csi-field="body"] textarea').exists()).toBe(true)
    const num = wrapper.find('[data-csi-field="count"] input[type="number"]')
    expect(num.exists()).toBe(true)
    expect(num.attributes('min')).toBe('1')
    expect(num.attributes('max')).toBe('9')
    expect(num.attributes('step')).toBe('1')
    expect(wrapper.find('[data-csi-field="on"] input[type="checkbox"]').exists()).toBe(true)
    expect(wrapper.find('[data-csi-field="level"] select').exists()).toBe(true)
    expect(wrapper.find('[data-csi-field="tint"] input[type="color"]').exists()).toBe(true)
    expect(wrapper.find('[data-csi-items="rows"]').exists()).toBe(true)
  })

  it('改 string 值 emit 以当前值为底的 patch', async () => {
    const wrapper = mountInspector()
    await wrapper.find('[data-csi-input="title"]').setValue('新标题')
    expect(lastPatch(wrapper)).toEqual({ title: '新标题' })
  })

  it('boolean / number / enum 各自 emit 正确类型', async () => {
    const wrapper = mountInspector()
    await wrapper.find('[data-csi-input="on"]').setValue(false)
    expect(lastPatch(wrapper)).toEqual({ on: false })
    await wrapper.find('[data-csi-input="count"]').setValue('5')
    expect(lastPatch(wrapper)).toEqual({ count: 5 })
    const select = wrapper.find('[data-csi-input="level"]')
    await select.setValue('b')
    expect(lastPatch(wrapper)).toEqual({ level: 'b' })
  })

  it('items：添加子项 emit 完整数组', async () => {
    const wrapper = mountInspector()
    await wrapper.find('[data-csi-item-add]').trigger('click')
    expect(lastPatch(wrapper)).toEqual({ rows: [{ label: '子项 1', enabled: true }] })
  })

  it('items：删除 / 上移下移 emit 重排后的完整数组', async () => {
    const withRows = placed({
      id: 'in-2',
      typeId: 'kind-insp',
      props: {
        rows: [
          { label: '甲', enabled: true },
          { label: '乙', enabled: false },
          { label: '丙', enabled: true },
        ],
      },
    })
    const wrapper = mount(Inspector, { props: { type, placed: withRows } })

    await wrapper.find('[data-csi-item-remove="1"]').trigger('click')
    expect(lastPatch(wrapper)).toEqual({ rows: [{ label: '甲', enabled: true }, { label: '丙', enabled: true }] })

    const w2 = mount(Inspector, { props: { type, placed: withRows } })
    await w2.find('[data-csi-item-down="0"]').trigger('click')
    expect(lastPatch(w2)).toEqual({
      rows: [{ label: '乙', enabled: false }, { label: '甲', enabled: true }, { label: '丙', enabled: true }],
    })

    const w3 = mount(Inspector, { props: { type, placed: withRows } })
    await w3.find('[data-csi-item-enabled="1"]').setValue(true)
    expect(lastPatch(w3)).toEqual({
      rows: [
        { label: '甲', enabled: true },
        { label: '乙', enabled: true },
        { label: '丙', enabled: true },
      ],
    })
  })
})
describe('T6 舞台：4+1+4 停靠槽显隐与吸附', () => {
  it('空停靠槽默认隐藏；dragover 时显形并出现空位吸附提示', async () => {
    const wrapper = mountStage({ template: { top: 4, stage: true, bottom: 4 } })
    expect(wrapper.find('[data-cs-zone="top"]').attributes('data-cs-zone-hidden')).toBe('true')
    expect(wrapper.find('[data-cs-zone="bottom"]').attributes('data-cs-zone-hidden')).toBe('true')
    expect(wrapper.find('[data-cs-slot-ghost]').exists()).toBe(false)

    await wrapper.find('[data-cs-stage]').trigger('dragover')
    expect(wrapper.find('[data-cs-stage]').attributes('data-cs-dragging')).toBe('true')
    expect(wrapper.find('[data-cs-zone="top"]').attributes('data-cs-zone-hidden')).toBe('false')
    // 4 槽模板、空布局 → 上下各 4 个空位吸附提示
    expect(wrapper.findAll('[data-cs-slot-ghost]')).toHaveLength(8)
  })

  it('从控件库拖入（x-control-type）落到停靠槽 emit add(typeId, slot)', async () => {
    const wrapper = mountStage({ template: { top: 4, stage: true, bottom: 4 } })
    const dt = makeDataTransfer({ 'application/x-control-type': 'demo.action-button' })
    await wrapper.find('[data-cs-zone="bottom"]').trigger('drop', { dataTransfer: dt })
    expect(wrapper.emitted('add')?.[0]).toEqual(['demo.action-button', 'bottom'])
    expect(wrapper.find('[data-cs-stage]').attributes('data-cs-dragging')).toBe('false')
  })

  it('九宫格参考默认关闭，开启后渲染 3×3；缩放写入 zoom', () => {
    const off = mountStage()
    expect(off.find('[data-cs-guide]').exists()).toBe(false)

    const on = mountStage({ guide: true, scale: 1.2 })
    expect(on.find('[data-cs-guide]').exists()).toBe(true)
    expect(on.find('[data-cs-guide]').findAll('span')).toHaveLength(9)
    expect(on.find('[data-cs-stage]').attributes('style')).toContain('zoom: 1.2')
  })
})

describe('B 舞台：样式拖入 + 子项摘要', () => {
  it('拖入外观预设/模板载荷 emit add-style（舞台不解释载荷）', async () => {
    const wrapper = mountStage({ template: { top: 4, stage: true, bottom: 4 } })
    const presetDt = makeDataTransfer({ 'application/x-style-preset': 'dark' })
    await wrapper.find('[data-cs-zone="stage"]').trigger('drop', { dataTransfer: presetDt })
    expect(wrapper.emitted('add-style')?.[0]).toEqual([{ kind: 'preset', value: 'dark' }])

    const tplDt = makeDataTransfer({ 'application/x-style-template': 'tpl-1' })
    await wrapper.find('[data-cs-zone="top"]').trigger('drop', { dataTransfer: tplDt })
    expect(wrapper.emitted('add-style')?.[1]).toEqual([{ kind: 'template', value: 'tpl-1' }])
  })

  it('styleLabel 渲染已套用样式芯片', () => {
    const off = mountStage()
    expect(off.find('[data-cs-style-active]').exists()).toBe(false)
    const on = mountStage({ styleLabel: '预设甲' })
    expect(on.find('[data-cs-style-active]').text()).toBe('预设甲')
  })

  it('复合控件卡片摘要显示子项数量与前几项文案（随 props 变化）', () => {
    registerControlType({ id: 'test-items-kind', label: '条目菜单', defaultSlot: 'top', defaultSpan: 2, composite: true })
    const items = [
      { label: '条目一', enabled: true },
      { label: '条目二', enabled: true },
      { label: '条目三', enabled: true },
      { label: '条目四', enabled: true },
    ]
    const wrapper = mountStage({
      placed: [placed({ id: 'menu-1', typeId: 'test-items-kind', props: { items, value: '条目二' } })],
    })
    const summary = wrapper.find('[data-cs-item="menu-1"] .cs-item-props').text()
    expect(summary).toContain('value: 条目二')
    expect(summary).toContain('4 项：条目一、条目二、条目三…')

    const edited = mountStage({
      placed: [placed({ id: 'menu-1', typeId: 'test-items-kind', props: { items: items.slice(0, 2), value: '条目一' } })],
    })
    const next = edited.find('[data-cs-item="menu-1"] .cs-item-props').text()
    expect(next).toContain('2 项：条目一、条目二')
    expect(next).not.toContain('条目三')
  })
})
