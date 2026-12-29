// @vitest-environment jsdom
// 元素级混搭渲染锁：描述符 elements 经 resolveElementAppearance(ELEMENT_STYLES) 落到
// agentChat 的 data-az-el / data-az-el-shape / 内联样式；无描述符时一个标记都不出现。
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import {
  COMPOSER_CONTROL_IDS,
  COMPOSER_SLOT_IDS,
  MENU_ORDER_KEYS,
  normalizeBlockAppearance,
  normalizeComposerLayout,
  normalizeMenuOrder,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import { PRESET_LAYOUTS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'
import { listIconPool } from './workbench-icon-pool.ts'
import IconPickerDialog from './ui-IconPickerDialog.vue'
import MenuOrderPanel from './ui-MenuOrderPanel.vue'

const TYPES = ['canonical::composer::1']

function createSuite() {
  const boards = createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode() {},
  } as never) as Record<string, any>
  const render = (descriptor?: unknown) => {
    const data: Record<string, unknown> = { h6PresetId: 'fifth', widgetValues: {} }
    if (descriptor !== undefined) data.blockAppearance = descriptor
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: TYPES[0], nodeType: TYPES[0], title: '输入栏', widgetValues: {} },
      node: { id: 'h6_node', type: TYPES[0], data },
      widgetValues: {}, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    return mount(defineComponent({ render: () => h(boards.composer, props) }))
  }
  return { render }
}

describe('元素级混搭渲染', () => {
  it('1. 无描述符：composer 板上不出现任何 data-az-el 标记', () => {
    const { render } = createSuite()
    const w = render()
    expect(w.findAll('[data-az-el]').length).toBe(0)
    w.unmount()
  })

  it('2. A 款外框 + B 款发送按钮 + C 款模型菜单：同板共存且各吃各的签名', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.frame': { shape: 'card' },
        'composer.btn.send': { from: 'workbuddy' },
        'menu.model': { from: 'deepseek' },
      },
    })
    const frame = w.find('[data-az-el="composer.frame"]')
    expect(frame.exists()).toBe(true)
    expect(frame.attributes('data-az-el-shape')).toBe('card')

    const send = w.find('[data-az-el="composer.btn.send"]')
    expect(send.exists()).toBe(true)
    expect(send.attributes('data-az-el-shape')).toBe('pill')
    expect((send.attributes('style') || '').replace(/:\s+/g, ':')).toContain('--az-el-btn-bg:var(--an-el-workbuddy-accent)')

    const menu = w.find('[data-az-el="menu.model"]')
    expect(menu.exists()).toBe(true)
    expect(menu.attributes('data-az-el-shape')).toBe('floating')

    const items = w.findAll('[data-az-el="menu.model.item"]')
    expect(items.length).toBeGreaterThan(0)
    w.unmount()
  })

  it('3. visible:false 与 geometry 走内联：model 隐藏标记、send 高度内联', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.btn.model': { visible: false },
        'composer.btn.send': { geometry: { height: '40px', radius: 'pill' } },
      },
    })
    const model = w.find('[data-az-el="composer.btn.model"]')
    expect(model.attributes('data-az-el-visible')).toBe('0')
    const send = w.find('[data-az-el="composer.btn.send"]')
    const style = (send.attributes('style') || '').replace(/:\s+/g, ':')
    expect(style).toContain('height:40px')
    expect(style).toContain('border-radius:999px')
    w.unmount()
  })

  it('4. 行/输入框/工具行也挂标记：composer.row 与 composer.input 存在', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.row': { shape: 'card' },
        'composer.input': { shape: 'soft' },
        'composer.btn.tools': { from: 'trae' },
        'composer.btn.agent': { from: 'evox' },
        'composer.btn.auto': { from: 'deepseek' },
      },
    })
    expect(w.find('[data-az-el="composer.row"]').exists()).toBe(true)
    expect(w.find('[data-az-el="composer.input"]').exists()).toBe(true)
    expect(w.find('[data-az-el="composer.btn.tools"]').attributes('data-az-el-shape')).toBe('square')
    expect(w.find('[data-az-el="composer.btn.agent"]').attributes('data-az-el-shape')).toBe('pill')
    expect(w.find('[data-az-el="composer.btn.auto"]').attributes('data-az-el-shape')).toBe('text')
    w.unmount()
  })

  it('5. 元素级 position 已清退：位置只走结构层 layout.slots，不落内联偏移', () => {
    const { render } = createSuite()
    const w = render({
      layout: { slots: [{ id: 'col6', control: 'send' }, { id: 'col1', control: 'plus' }] },
      elements: { 'composer.btn.send': { shape: 'circle' } },
    })
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.control)).toEqual(['plus', '', '', '', '', 'send'])
    const send = w.find('[data-az-el="composer.btn.send"]')
    expect(send.exists()).toBe(true)
    const style = (send.attributes('style') || '').replace(/:\s+/g, ':')
    expect(style).not.toContain('margin-inline-start:auto')
    expect(style).not.toContain('align-self:')
    w.unmount()
  })

  it('6. composer.layout 槽位：按 slots 顺序渲染 6 格，每个控件落在对应槽且不重复', () => {
    const w = renderLayoutChat(layoutComposer({
      slots: [
        { id: 'col1', control: 'plus' },
        { id: 'col2', control: 'autoApprove' },
        { id: 'col3', control: 'agent' },
        { id: 'col4', control: 'model' },
        { id: 'col5', control: 'microphone' },
        { id: 'col6', control: 'send' },
      ],
    }))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(seq.map((s) => s.control)).toEqual(['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send'])
    expect(w.find('[data-composer-slot="col1"] [data-composer-more]').exists()).toBe(true)
    expect(w.find('[data-composer-slot="col6"] .an-wb-chat__send').exists()).toBe(true)
    expect(w.findAll('[data-composer-more]').length).toBe(1)
    expect(w.findAll('.an-wb-chat__send').length).toBe(1)
    // 布局路径不再插入把尾部控件钉在行尾的 spacer
    expect(w.findAll('.an-wb-chat__tools > .an-wb__spacer').length).toBe(0)
    w.unmount()
  })

  it('7. composer.layout 槽位顺序按传入 slots 输出，优先于 composer.order 且顺序一致', () => {
    const w = renderLayoutChat(layoutComposer({
      slots: [
        { id: 'col6', control: 'send' },
        { id: 'col5', control: 'microphone' },
        { id: 'col4', control: 'model' },
        { id: 'col3', control: 'agent' },
        { id: 'col2', control: 'autoApprove' },
        { id: 'col1', control: 'plus' },
      ],
    }, { order: ['plus', 'model', 'send'] }))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col6', 'col5', 'col4', 'col3', 'col2', 'col1'])
    expect(seq.map((s) => s.control)).toEqual(['send', 'microphone', 'model', 'agent', 'autoApprove', 'plus'])
    const ordered = w.findAll('[data-composer-control]').map((e) => e.attributes('data-composer-control'))
    expect(ordered).toEqual(['send', 'microphone', 'model', 'agent', 'autoApprove', 'plus'])
    expect(w.findAll('.an-wb-chat__send').length).toBe(1)
    w.unmount()
  })

  it('8. 空槽渲染空位占位：无 control 或控件不可用（隐藏）时留空格', () => {
    const w = renderLayoutChat(layoutComposer({
      slots: [
        { id: 'col1', control: 'plus' },
        { id: 'col2' },
        { id: 'col3', control: 'model' },
        { id: 'col4' },
        { id: 'col5', control: 'send' },
        { id: 'col6' },
      ],
    }))
    const seq = slotSeq(w.element)
    expect(seq.length).toBe(6)
    expect(seq.map((s) => s.empty)).toEqual([false, true, false, true, false, true])
    expect(w.findAll('[data-composer-slot="col2"] [data-composer-slot-empty]').length).toBe(1)
    expect(w.findAll('[data-composer-slot="col1"] [data-composer-slot-empty]').length).toBe(0)

    const hidden = renderLayoutChat(layoutComposer({
      slots: [
        { id: 'col1', control: 'send' },
        { id: 'col2', control: 'plus' },
      ],
    }, { send: { hidden: true } }))
    const hseq = slotSeq(hidden.element)
    expect(hseq.map((s) => s.control)).toEqual(['', 'plus'])
    expect(hseq.map((s) => s.empty)).toEqual([true, false])
    hidden.unmount()
    w.unmount()
  })

  it('9. 槽位白名单与去重：未知槽/重复槽/未知控件/重复控件不渲染第二份', () => {
    const w = renderLayoutChat(layoutComposer({
      slots: [
        { id: 'col1', control: 'plus' },
        { id: 'col1', control: 'send' },
        { id: 'col2', control: 'plus' },
        { id: 'col3', control: 'bogus' },
        { id: 'col9', control: 'agent' },
        { id: 'col4', control: 'model' },
        { id: 'col5' },
      ],
    }))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5'])
    expect(seq.map((s) => s.control)).toEqual(['plus', '', '', 'model', ''])
    expect(seq.map((s) => s.empty)).toEqual([false, true, true, false, true])
    expect(w.findAll('[data-composer-more]').length).toBe(1)
    expect(w.findAll('[data-composer-model]').length).toBe(1)
    expect(w.findAll('[data-composer-agent]').length).toBe(0)
    expect(w.findAll('[data-composer-control]').length).toBe(2)
    w.unmount()
  })

  it('10. PRESET_LAYOUTS 五套预设均经 normalizeComposerLayout 幂等，且按预设槽序渲染', () => {
    const presetIds = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']
    const layouts = PRESET_LAYOUTS as Record<string, { slots: Array<{ id: string; control?: string }> }>
    for (const id of presetIds) {
      const preset = layouts[id]
      expect(preset, `${id} 应有预设布局`).toBeTruthy()
      const normalized = normalizeComposerLayout(preset) as { slots: Array<{ id: string; control?: string }> }
      expect(normalized, `${id} 应可归一化`).not.toBeNull()
      expect(normalized.slots, `${id} 归一化应幂等`).toEqual(preset.slots)
      expect(normalized.slots.map((s) => s.id)).toEqual([...COMPOSER_SLOT_IDS])

      const w = renderLayoutChat(layoutComposer(normalized))
      const seq = slotSeq(w.element)
      expect(seq.map((s) => s.id), `${id} 槽位顺序`).toEqual(preset.slots.map((s) => s.id))
      expect(seq.map((s) => s.control), `${id} 控件落位`).toEqual(preset.slots.map((s) => s.control || ''))
      const controls = w.findAll('[data-composer-control]').map((e) => e.attributes('data-composer-control'))
      expect(controls, `${id} 控件各出现一次`).toEqual(preset.slots.filter((s) => s.control).map((s) => s.control))
      w.unmount()
    }
    expect([...COMPOSER_SLOT_IDS]).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect([...COMPOSER_CONTROL_IDS]).toEqual(['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send'])
  })

  it('11. 空槽占位与非法控件过滤：normalizeComposerLayout 清洗后空槽渲染占位、非法控件不落格', () => {
    const raw = {
      slots: [
        { id: 'col1', control: 'plus' },
        { id: 'col2', control: 'bogus' },
        { id: 'col3', control: 'plus' },
        { id: 'col4', control: 'model' },
        { id: 'col9', control: 'send' },
        { id: 'col5' },
      ],
    }
    const normalized = normalizeComposerLayout(raw) as { slots: Array<{ id: string; control?: string }> }
    expect(normalized.slots).toEqual([
      { id: 'col1', control: 'plus' },
      { id: 'col2' },
      { id: 'col3' },
      { id: 'col4', control: 'model' },
      { id: 'col5' },
      { id: 'col6' },
    ])
    const w = renderLayoutChat(layoutComposer(normalized))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(seq.map((s) => s.control)).toEqual(['plus', '', '', 'model', '', ''])
    expect(seq.map((s) => s.empty)).toEqual([false, true, true, false, true, true])
    expect(w.findAll('[data-composer-control]').length).toBe(2)
    expect(w.findAll('[data-composer-more]').length).toBe(1)
    expect(w.find('[data-composer-slot="col2"] [data-composer-slot-empty]').exists()).toBe(true)
    expect(w.find('[data-composer-slot="col1"] [data-composer-slot-empty]').exists()).toBe(false)
    expect(w.find('[data-composer-slot="col6"] [data-composer-slot-empty]').exists()).toBe(true)
    w.unmount()
  })

  it('12. 一格一控件且 layout 优先于 order：重复控件先到先得，归一化布局压过 order 兼容顺序', () => {
    const normalized = normalizeComposerLayout({
      slots: [
        { id: 'col6', control: 'send' },
        { id: 'col1', control: 'plus' },
        { id: 'col3', control: 'model' },
        { id: 'col2', control: 'send' },
        { id: 'col4', control: 'agent' },
      ],
    }) as { slots: Array<{ id: string; control?: string }> }
    expect(normalized.slots.map((s) => s.control || '')).toEqual(['plus', '', 'model', 'agent', '', 'send'])
    const w = renderLayoutChat(layoutComposer(normalized, { order: ['send', 'plus', 'model'] }))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(seq.map((s) => s.control)).toEqual(['plus', '', 'model', 'agent', '', 'send'])
    expect(w.findAll('[data-composer-control]').map((e) => e.attributes('data-composer-control')))
      .toEqual(['plus', 'model', 'agent', 'send'])
    expect(w.findAll('.an-wb-chat__send').length).toBe(1)
    expect(w.findAll('[data-composer-more]').length).toBe(1)
    expect(w.findAll('.an-wb-chat__tools > .an-wb__spacer').length).toBe(0)
    w.unmount()
  })

  it('13. listIconPool(all) 合并去重：手绘在前、原版独有在后，包含两池代表图标', () => {
    const hand = listIconPool('hand')
    const orig = listIconPool('orig')
    const all = listIconPool('all')
    expect(Array.isArray(all)).toBe(true)
    expect(hand.length).toBeGreaterThan(0)
    expect(orig.length).toBeGreaterThan(0)
    expect(all.length).toBe(new Set([...hand, ...orig]).size)
    expect(new Set(all).size).toBe(all.length)
    expect(all.slice(0, hand.length)).toEqual(hand)
    expect(hand).toContain('plus')
    expect(hand).toContain('sparkle')
    expect(orig).toContain('commentAdd')
    expect(orig).toContain('desktopDownload')
    expect(all).toContain('plus')
    expect(all).toContain('sparkle')
    expect(all).toContain('commentAdd')
    expect(all).toContain('desktopDownload')
    expect(listIconPool()).toEqual(all)
    expect(listIconPool('unknown-source')).toEqual(all)
    all.push('__mutated__')
    expect(listIconPool('all')).not.toContain('__mutated__')
  })

  it('14. IconPickerDialog 只吃传入 icons：去重、搜索过滤、点击选中 emit 两路事件', async () => {
    const w = mount(IconPickerDialog, {
      props: { icons: ['plus', 'sparkle', 'commentAdd', 'model', 'plus', ''], modelValue: 'plus' },
    })
    expect(w.find('[data-icon-picker]').exists()).toBe(true)
    expect(w.findAll('[data-icon-picker-item]').map((e) => e.attributes('data-icon-picker-item')))
      .toEqual(['plus', 'sparkle', 'commentAdd', 'model'])
    expect(w.find('[data-icon-picker-item="plus"]').attributes('data-icon-selected')).toBe('true')
    expect(w.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('plus')

    await w.find('[data-icon-picker-search]').setValue('SP')
    expect(w.findAll('[data-icon-picker-item]').map((e) => e.attributes('data-icon-picker-item')))
      .toEqual(['sparkle'])
    await w.find('[data-icon-picker-search]').setValue('zzz')
    expect(w.findAll('[data-icon-picker-item]').length).toBe(0)
    expect(w.find('[data-icon-picker-empty]').exists()).toBe(true)

    await w.find('[data-icon-picker-search]').setValue('')
    expect(w.findAll('[data-icon-picker-item]').length).toBe(4)
    await w.find('[data-icon-picker-item="commentAdd"]').trigger('click')
    const updates = w.emitted('update:modelValue') as unknown[][] | undefined
    const selects = w.emitted('select') as unknown[][] | undefined
    expect(updates?.[updates.length - 1]).toEqual(['commentAdd'])
    expect(selects?.[selects.length - 1]).toEqual(['commentAdd'])
    expect(w.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('commentAdd')
    expect(w.find('[data-icon-picker-item="commentAdd"]').attributes('data-icon-selected')).toBe('true')
    expect(w.find('[data-icon-picker-item="plus"]').attributes('data-icon-selected')).toBe('false')
    await w.setProps({ icons: ['customOnly', 'commentAdd'] })
    expect(w.findAll('[data-icon-picker-item]').map((e) => e.attributes('data-icon-picker-item')))
      .toEqual(['customOnly', 'commentAdd'])
    w.unmount()
  })

  it('15. normalizeMenuOrder 白名单深清洗顺序/显隐并幂等，非法整体返回 null', () => {
    const raw = {
      tools: [
        { id: 'attach', label: '附件' },
        { id: 'skill', label: '技能', visible: false },
        { id: 'attach', label: '重复项' },
        { id: 'bad id!', label: '非法 id' },
        { id: 'command', label: '命令', disabled: true },
      ],
      autoMenu: [{ id: 'auto', label: '自动' }],
      agentMenu: [{ id: 'default', label: '默认', visible: true, disabled: false }],
      modelMenu: [{ id: 'gpt-5', label: 'GPT-5', visible: false, disabled: true }],
      toolsExtra: [{ id: 'x', label: 'X' }],
      elements: { 'composer.frame': { shape: 'card' } },
      layout: { slots: [{ id: 'col1', control: 'plus' }] },
    }
    const n1 = normalizeMenuOrder(raw) as Record<string, Array<Record<string, unknown>>>
    expect(n1).toBeTruthy()
    expect(Object.keys(n1)).toEqual(['tools', 'autoMenu', 'agentMenu', 'modelMenu'])
    expect(n1.tools?.map((it) => it.id)).toEqual(['attach', 'skill', 'command'])
    expect(n1.tools?.[1]).toEqual({ id: 'skill', label: '技能', visible: false })
    expect(n1.tools?.[2]).toEqual({ id: 'command', label: '命令', disabled: true })
    expect(n1.modelMenu?.[0]).toEqual({ id: 'gpt-5', label: 'GPT-5', visible: false, disabled: true })
    expect(n1.agentMenu?.[0]).toEqual({ id: 'default', label: '默认', visible: true, disabled: false })
    expect(n1).not.toHaveProperty('elements')
    expect(n1).not.toHaveProperty('layout')
    expect(n1).not.toHaveProperty('toolsExtra')
    expect(normalizeMenuOrder(n1)).toEqual(n1)
    expect(normalizeMenuOrder(null)).toBeNull()
    expect(normalizeMenuOrder({ tools: [{ id: 'constructor', label: 'x' }, { id: '__proto__', label: 'y' }] })).toBeNull()
    expect([...MENU_ORDER_KEYS]).toEqual(['tools', 'autoMenu', 'agentMenu', 'modelMenu'])
  })

  it('16. MenuOrderPanel 上下移/显隐/搜索开关：emit 归一化 payload 且顺序与可见性正确', async () => {
    const w = mount(MenuOrderPanel, {
      props: {
        modelValue: {
          tools: [
            { id: 'attach', label: '附件' },
            { id: 'skill', label: '技能' },
            { id: 'command', label: '命令', visible: false },
          ],
          modelMenu: [{ id: 'auto', label: '自动', disabled: true }],
        },
        search: { modelMenu: true },
      },
    })
    const ids = (key: string) => w.findAll(`[data-menu-key="${key}"] [data-menu-item-id]`).map((e) => e.attributes('data-menu-item-id'))
    expect(ids('tools')).toEqual(['attach', 'skill', 'command'])
    expect(ids('modelMenu')).toEqual(['auto'])
    expect(w.find('[data-menu-key="tools"] [data-menu-up="attach"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-menu-key="tools"] [data-menu-down="command"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-menu-key="tools"] [data-menu-visible="command"]').attributes('aria-pressed')).toBe('false')
    expect((w.find('[data-menu-search="modelMenu"]').element as HTMLInputElement).checked).toBe(true)

    await w.find('[data-menu-key="tools"] [data-menu-down="attach"]').trigger('click')
    let updates = w.emitted('update:modelValue') as unknown[][] | undefined
    let changes = w.emitted('change') as unknown[][] | undefined
    let payload = updates?.[updates.length - 1]?.[0] as Record<string, Array<Record<string, unknown>>>
    expect(payload.tools.map((it) => it.id)).toEqual(['skill', 'attach', 'command'])
    expect(payload.tools[2]).toEqual({ id: 'command', label: '命令', visible: false })
    expect(payload.modelMenu?.[0]).toEqual({ id: 'auto', label: '自动', disabled: true })
    expect(changes?.[changes.length - 1]?.[0]).toEqual(payload)
    expect(ids('tools')).toEqual(['skill', 'attach', 'command'])

    await w.find('[data-menu-key="tools"] [data-menu-up="command"]').trigger('click')
    updates = w.emitted('update:modelValue') as unknown[][] | undefined
    payload = updates?.[updates.length - 1]?.[0] as Record<string, Array<Record<string, unknown>>>
    expect(payload.tools.map((it) => it.id)).toEqual(['skill', 'command', 'attach'])
    expect(ids('tools')).toEqual(['skill', 'command', 'attach'])

    await w.find('[data-menu-key="tools"] [data-menu-visible="skill"]').trigger('click')
    updates = w.emitted('update:modelValue') as unknown[][] | undefined
    payload = updates?.[updates.length - 1]?.[0] as Record<string, Array<Record<string, unknown>>>
    expect(payload.tools.find((it) => it.id === 'skill')?.visible).toBe(false)
    expect(w.find('[data-menu-key="tools"] [data-menu-visible="skill"]').attributes('aria-pressed')).toBe('false')
    await w.find('[data-menu-key="tools"] [data-menu-visible="skill"]').trigger('click')
    updates = w.emitted('update:modelValue') as unknown[][] | undefined
    payload = updates?.[updates.length - 1]?.[0] as Record<string, Array<Record<string, unknown>>>
    expect(payload.tools.find((it) => it.id === 'skill')?.visible).toBe(true)

    await w.find('[data-menu-search="tools"]').setValue(true)
    const searches = w.emitted('update:search') as unknown[][] | undefined
    expect(searches?.[searches.length - 1]?.[0]).toEqual({
      tools: true, autoMenu: false, agentMenu: false, modelMenu: true,
    })
    w.unmount()
  })

  it('17. normalizeBlockAppearance 保留 menus visible/disabled 与 layout.slots，槽位可渲染且幂等', () => {
    const descriptor = {
      base: 'workbuddy',
      menus: {
        tools: [
          { id: 'attach', label: '附件', disabled: true },
          { id: 'skill', label: '技能', visible: false },
        ],
        modelMenu: [{ id: 'auto', label: '自动', visible: false, disabled: true }],
      },
      layout: {
        slots: [
          { id: 'col2', control: 'model' },
          { id: 'col1', control: 'plus' },
          { id: 'col3', control: 'bogus' },
          { id: 'col4', control: 'model' },
        ],
      },
    }
    const normalized = normalizeBlockAppearance(descriptor) as Record<string, any>
    expect(normalized).toBeTruthy()
    expect(normalized.menus.tools[0]).toEqual({ id: 'attach', label: '附件', disabled: true })
    expect(normalized.menus.tools[1]).toEqual({ id: 'skill', label: '技能', visible: false })
    expect(normalized.menus.modelMenu[0]).toEqual({ id: 'auto', label: '自动', visible: false, disabled: true })
    expect(normalized.layout.slots).toEqual([
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'model' },
      { id: 'col3' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6' },
    ])
    expect(normalized.layout.slots).toEqual(normalizeComposerLayout(descriptor.layout)?.slots)
    expect(normalized.elements).toBeUndefined()
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)

    const w = renderLayoutChat(layoutComposer(normalized.layout))
    const seq = slotSeq(w.element)
    expect(seq.map((s) => s.id)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(seq.map((s) => s.control)).toEqual(['plus', 'model', '', '', '', ''])
    expect(seq.filter((s) => s.empty).length).toBe(4)
    w.unmount()
  })
})

function renderLayoutChat(composer: Record<string, unknown>) {
  return mount(defineComponent({
    render: () => shellWorkbenchPanels.agentChat({ title: 'T', messages: [], composer } as never) as never,
  }))
}

function layoutComposer(layout: unknown, extra: Record<string, unknown> = {}) {
  return {
    value: '',
    placeholder: 'P',
    menu: [{ id: 'a', label: 'A' }],
    autoApprove: { label: '自动' },
    agent: { label: 'Agent' },
    model: { label: 'M' },
    microphone: { title: '语音' },
    send: { label: '发送', onSend: () => {} },
    ...extra,
    layout,
  }
}

function slotSeq(root: Element): Array<{ id: string; control: string; empty: boolean }> {
  const tools = root.querySelector('.an-wb-chat__tools')
  if (!tools) return []
  return Array.from(tools.children)
    .filter((el) => el.hasAttribute('data-composer-slot'))
    .map((el) => ({
      id: el.getAttribute('data-composer-slot') || '',
      control: el.getAttribute('data-composer-control') || '',
      empty: !!el.querySelector('[data-composer-slot-empty]'),
    }))
}