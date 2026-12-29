// @vitest-environment jsdom
/**
 * T5 板块外观编辑器 · 四层收拢（结构 / 形态 / 内容 / 行为）+ 模板存取套用：
 * 一件事只有一个入口；删除清单（基底预设下拉 / 元素级来源 / 元素级 position / 皮肤自由文本框）；
 * 样式作为形态层逃生舱保留；保持 parts / controls / 槽位 / 菜单 / 元素几何与样式 / 图标可达。
 */
import { afterEach, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import {
  BEHAVIOR_STATES,
  SKIN_ENUMS,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import { restWriteGuard } from '../node-packages/net/core/net-rest-write-guard.ts'
import {
  APPEARANCE_TEMPLATES_STORAGE_KEY,
  applyAppearanceTemplate,
  listAppearanceTemplates,
  saveAppearanceTemplate,
} from './core-appearance-template-store.ts'
import { clearHydratedUserSettings } from './core-user-settings.ts'
import BlockAppearanceEditor from './ui-BlockAppearanceEditor.vue'

function resetStore() {
  clearHydratedUserSettings()
  localStorage.clear()
  restWriteGuard.current = () => ({ ok: true })
}

beforeEach(resetStore)
afterEach(() => { restWriteGuard.current = undefined; resetStore() })

function mountEditor(props: Record<string, unknown> = {}) {
  return mount(BlockAppearanceEditor, { props: { blockType: 'composer', ...props } })
}

function lastUpdate(wrapper: ReturnType<typeof mountEditor>): any {
  const events = wrapper.emitted('update') as unknown[][] | undefined
  if (!events || !events.length) return undefined
  const last = events[events.length - 1]
  return last ? last[0] : undefined
}

function sectionOf(wrapper: ReturnType<typeof mountEditor>, selector: string): string | null {
  const el = wrapper.find(selector).element as Element | undefined
  if (!el) return null
  const section = el.closest('[data-bae-section]')
  return section ? section.getAttribute('data-bae-section') : null
}

describe('T5 四层入口与删除清单', () => {
  it('1. 只有结构/形态/内容/行为四个入口，旧八区与删除清单控件均不存在', () => {
    const wrapper = mountEditor({ blockType: 'composer', presetId: 'workbuddy' })
    const sections = wrapper.findAll('[data-bae-section]').map((s) => s.attributes('data-bae-section'))
    expect(sections).toEqual(['structure', 'form', 'content', 'behavior'])
    expect(wrapper.text()).toContain('结构')
    expect(wrapper.text()).toContain('形态')
    expect(wrapper.text()).toContain('内容')
    expect(wrapper.text()).toContain('行为')

    // 删除清单：界面上必须找不到原控件
    expect(wrapper.find('[data-bae-base]').exists()).toBe(false)
    expect(wrapper.find('input[data-bae-skin]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-element-from]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-element-side]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-element-align]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-up]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-down]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="base"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="parts"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="controls"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="composer-layout"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="composer-menus"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="elements"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="geometry"]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-section="style"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('2. 按第 5 节迁移表逐行核对：每一项有且只有一个入口且落在正确层', () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        layout: { slots: [{ id: 'col1', control: 'plus' }] },
        elements: { 'composer.btn.send': { shape: 'circle', geometry: { height: '40px' }, text: { label: '走' } } },
        menus: { tools: [{ id: 'attach', label: '附件' }] },
      },
    })
    const expected: Array<[string, string]> = [
      ['[data-bae-part="composer"]', 'structure'],
      ['[data-bae-visible="composer.send"]', 'structure'],
      ['[data-composer-slot-grid]', 'structure'],
      ['[data-bae-menu-add="tools"]', 'structure'],
      ['[data-bae-menu-id="tools.0"]', 'structure'],
      ['[data-bae-element-visible="composer.btn.send"]', 'structure'],
      ['[data-bae-skin-tier]', 'form'],
      ['[data-bae-align]', 'form'],
      ['[data-bae-gap]', 'form'],
      ['[data-bae-padding]', 'form'],
      ['[data-bae-height]', 'form'],
      ['[data-bae-radius]', 'form'],
      ['[data-bae-element-shape="composer.btn.send"]', 'form'],
      ['[data-bae-element-height="composer.btn.send"]', 'form'],
      ['[data-bae-css]', 'form'],
      ['[data-bae-label="composer.send"]', 'content'],
      ['[data-bae-icon="composer.send"]', 'content'],
      ['[data-bae-menu-label="tools.0"]', 'content'],
      ['[data-bae-element-text-label="composer.btn.send"]', 'content'],
      ['[data-bae-behavior-enabled="hover"]', 'behavior'],
      ['[data-bae-behavior-enabled="active"]', 'behavior'],
    ]
    for (const [selector, layer] of expected) {
      expect(wrapper.find(selector).exists(), `${selector} 应存在`).toBe(true)
      expect(sectionOf(wrapper, selector), `${selector} 应只在 ${layer} 层`).toBe(layer)
      expect(wrapper.findAll(selector).length, `${selector} 只能有一个入口`).toBe(1)
    }
    wrapper.unmount()
  })

  it('3. 皮肤改为形态层具名档位，旧自由文本清退且无自由文本框', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    const select = wrapper.find('[data-bae-skin-tier]')
    expect(select.element.tagName).toBe('SELECT')
    expect(select.findAll('option').map((o) => o.attributes('value'))).toEqual(['', ...SKIN_ENUMS])
    expect(select.attributes('data-bae-legacy-skin')).toBeUndefined()
    await select.setValue('spacious')
    expect(lastUpdate(wrapper).skin).toBe('spacious')
    await select.setValue('standard')
    expect(lastUpdate(wrapper).skin).toBe('standard')
    wrapper.unmount()

    const legacy = mountEditor({ blockType: 'composer', value: { skin: 'asdf' } })
    const legacySelect = legacy.find('[data-bae-skin-tier]')
    expect(legacySelect.attributes('data-bae-legacy-skin')).toBeUndefined()
    expect(legacySelect.findAll('option').map((o) => o.attributes('value'))).toEqual(['', ...SKIN_ENUMS])
    await legacySelect.setValue('compact')
    expect(lastUpdate(legacy).skin).toBe('compact')
    legacy.unmount()
  })

  it('4. 样式作为形态层逃生舱，显式标注裸 CSS 覆盖形态滑杆', () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    const escape = wrapper.find('[data-bae-style-escape]')
    expect(escape.exists()).toBe(true)
    expect(sectionOf(wrapper, '[data-bae-style-escape]')).toBe('form')
    expect(wrapper.find('[data-bae-style-warning]').text()).toContain('用了裸 CSS，形态层的滑杆就盖不住它')
    expect(wrapper.find('[data-bae-css]').exists()).toBe(true)
    expect(wrapper.find('[data-bae-var-add]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('T5 结构层', () => {
  it('5. 4 种板块（canonical 身份）各渲染自己的控件表与显隐，不串台', async () => {
    const tables: Array<[string, string, string[]]> = [
      ['canonical::composer::1', 'composer', ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'footer']],
      ['canonical::session-list::1', 'sessionList', ['search', 'new', 'nav', 'footer']],
      ['canonical::conversation::1', 'conversation', ['header', 'welcome', 'ideShortcuts', 'empty']],
      ['canonical::context::1', 'context', ['quickActions', 'files', 'tools', 'tabs', 'empty']],
    ]
    const allIds = ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'search', 'new', 'nav', 'footer', 'header', 'welcome', 'ideShortcuts', 'empty', 'quickActions', 'files', 'tools', 'tabs']
    for (const [blockType, short, ids] of tables) {
      const wrapper = mountEditor({ blockType })
      expect(wrapper.find('[data-block-appearance-editor]').attributes('data-bae-block')).toBe(short)
      for (const id of ids) {
        expect(wrapper.find(`[data-bae-control="${short}.${id}"]`).exists(), `${short}.${id} 应渲染`).toBe(true)
        expect(wrapper.find(`[data-bae-visible="${short}.${id}"]`).exists(), `${short}.${id} 显隐`).toBe(true)
      }
      for (const id of allIds.filter((x) => !ids.includes(x))) {
        expect(wrapper.find(`[data-bae-control="${short}.${id}"]`).exists(), `${short}.${id} 不应串台`).toBe(false)
      }
      await wrapper.find(`[data-bae-visible="${short}.${ids[0]}"]`).setValue(false)
      expect(lastUpdate(wrapper).controls[ids[0]].visible).toBe(false)
      wrapper.unmount()
    }
  })

  it('6. 部件按板块列适用子集，落在 parts', async () => {
    const wb = mountEditor({ blockType: 'composer' })
    expect(wb.find('[data-bae-part="composer"]').exists()).toBe(true)
    expect(wb.find('[data-bae-part="actions"]').exists()).toBe(true)
    expect(wb.find('[data-bae-part="welcome"]').exists()).toBe(false)
    expect(wb.find('[data-bae-part="head"]').exists()).toBe(false)
    await wb.find('[data-bae-part="composer"]').setValue('pill')
    await wb.find('[data-bae-part="actions"]').setValue('vertical')
    await wb.find('[data-bae-part="density"]').setValue('compact')
    await wb.find('[data-bae-part="radius"]').setValue('lg')
    await wb.find('[data-bae-part="brand"]').setValue('MyShell')
    await wb.find('[data-bae-part="footer"]').setValue(true)
    const payload = lastUpdate(wb)
    expect(payload.parts).toMatchObject({
      composer: 'pill', actions: 'vertical', density: 'compact', radius: 'lg', brand: 'MyShell', footer: true,
    })
    expect(payload.parts.head).toBeUndefined()
    wb.unmount()

    const ctx = mountEditor({ blockType: 'context' })
    expect(ctx.find('[data-bae-part="empty"]').exists()).toBe(true)
    expect(ctx.find('[data-bae-part="composer"]').exists()).toBe(false)
    expect(ctx.find('[data-bae-part="nav"]').exists()).toBe(false)
    ctx.unmount()
  })

  it('7. C1 槽位网格写 layout.slots 且保留既有 layout 字段与 order，绝不触碰 elements', async () => {
    const order = ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'footer']
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        order,
        layout: { align: 'center', gap: 8, slots: [{ id: 'col1', control: 'plus' }, { id: 'col2', control: 'send' }] },
        elements: { 'composer.btn.send': { shape: 'pill' } },
      },
    })
    expect(wrapper.find('[data-composer-slot-grid]').exists()).toBe(true)
    expect(wrapper.find('[data-composer-slot="col1"] [data-composer-slot-control="plus"]').exists()).toBe(true)
    await wrapper.find('[data-composer-slot-clear="col1"]').trigger('click')
    const payload = lastUpdate(wrapper)
    expect(payload.order).toEqual(order)
    expect(payload.layout.align).toBe('center')
    expect(payload.layout.gap).toBe(8)
    expect(payload.elements).toEqual({ 'composer.btn.send': { shape: 'pill' } })
    expect(payload.layout.slots).toEqual([
      { id: 'col1' }, { id: 'col2', control: 'send' }, { id: 'col3' }, { id: 'col4' }, { id: 'col5' }, { id: 'col6' },
    ])
    wrapper.unmount()

    const fresh = mountEditor({ blockType: 'conversation' })
    expect(fresh.find('[data-composer-slot-grid]').exists()).toBe(false)
    fresh.unmount()
  })

  it('8. 菜单项增/删/id 在结构层，C2 菜单顺序面板接线保留', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { menus: { tools: [{ id: 'attach', label: '附件' }] } },
    })
    expect(wrapper.find('[data-menu-panel]').exists()).toBe(true)
    expect(sectionOf(wrapper, '[data-menu-panel]')).toBe('structure')
    await wrapper.find('[data-bae-menu-add="tools"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('[data-bae-menu-item^="tools."]').length).toBe(2)
    await wrapper.find('[data-bae-menu-id="tools.1"]').setValue('skill')
    await wrapper.find('[data-bae-menu-label="tools.1"]').setValue('技能')
    expect(lastUpdate(wrapper).menus.tools[1].id).toBe('skill')
    await wrapper.find('[data-bae-menu-remove="tools.1"]').trigger('click')
    expect(lastUpdate(wrapper).menus.tools).toEqual([{ id: 'attach', label: '附件' }])
    wrapper.unmount()

    const sl = mountEditor({ blockType: 'sessionList' })
    expect(sl.find('[data-bae-menu-add]').exists()).toBe(false)
    sl.unmount()
  })

  it('9. 元素行在结构层添加/移除与显隐，不写 layout', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-element-picker]').setValue('composer.btn.send')
    await wrapper.find('[data-bae-element-add]').trigger('click')
    const row = wrapper.find('[data-bae-element="composer.btn.send"]')
    expect(row.exists()).toBe(true)
    expect(sectionOf(wrapper, '[data-bae-element="composer.btn.send"]')).toBe('structure')
    expect(lastUpdate(wrapper)).toBeNull()

    await wrapper.find('[data-bae-element-visible="composer.btn.send"]').setValue(false)
    expect(lastUpdate(wrapper)).toEqual({ elements: { 'composer.btn.send': { visible: false } } })
    expect(lastUpdate(wrapper).layout).toBeUndefined()
    await wrapper.find('[data-bae-element-remove="composer.btn.send"]').trigger('click')
    expect(wrapper.find('[data-bae-element="composer.btn.send"]').exists()).toBe(false)
    expect(lastUpdate(wrapper)).toBeNull()
    wrapper.unmount()
  })
})

describe('T5 形态层', () => {
  it('10. 整块对齐/间距/内边距/高度/圆角写入 layout 与 geometry', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-align]').setValue('center')
    await wrapper.find('[data-bae-gap]').setValue('12')
    await wrapper.find('[data-bae-padding]').setValue('8px 12px')
    await wrapper.find('[data-bae-radius]').setValue('pill')
    await wrapper.find('[data-bae-height]').setValue('44px')
    const payload = lastUpdate(wrapper)
    expect(payload.layout).toEqual({ align: 'center', gap: 12, padding: '8px 12px' })
    expect(payload.geometry).toEqual({ radius: 'pill', height: '44px' })
    wrapper.unmount()

    const custom = mountEditor({ blockType: 'composer' })
    await custom.find('[data-bae-radius-custom]').setValue('10px')
    expect(lastUpdate(custom).geometry).toEqual({ radius: '10px' })
    await custom.find('[data-bae-radius]').setValue('xl')
    expect(lastUpdate(custom).geometry).toEqual({ radius: 'xl' })
    custom.unmount()
  })

  it('11. 元素形状与几何在形态层，写 elements[id] 且不写 layout', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { elements: { 'composer.btn.send': { visible: true } } },
    })
    const shapeSelect = wrapper.find('[data-bae-element-shape="composer.btn.send"]')
    expect(shapeSelect.exists()).toBe(true)
    await shapeSelect.setValue('pill')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].shape).toBe('pill')
    await wrapper.find('[data-bae-element-height="composer.btn.send"]').setValue('40px')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].geometry).toEqual({ height: '40px' })
    await wrapper.find('[data-bae-element-width="composer.btn.send"]').setValue('220px')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].geometry).toEqual({ height: '40px', width: '220px' })
    expect(lastUpdate(wrapper).layout).toBeUndefined()
    wrapper.unmount()
  })

  it('12. CSS 变量/裸 CSS 与元素级 CSS 在逃生舱，危险片段归一化剔除', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { elements: { 'composer.btn.send': { visible: true } } },
    })
    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="0"]').setValue('--an-surface')
    await wrapper.find('[data-bae-var-value="0"]').setValue('var(--an-card)')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-surface': 'var(--an-card)' })
    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="1"]').setValue('--an-gap')
    await wrapper.find('[data-bae-var-value="1"]').setValue('8px')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-surface': 'var(--an-card)', '--an-gap': '8px' })
    await wrapper.find('[data-bae-var-key="0"]').setValue('--an-panel')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-panel': 'var(--an-card)', '--an-gap': '8px' })
    await wrapper.find('[data-bae-var-remove="0"]').trigger('click')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-gap': '8px' })

    const textarea = wrapper.find('[data-bae-css]')
    expect(textarea.attributes('placeholder') || '').toContain('本板块')
    await textarea.setValue('.card { color: var(--an-card-foreground); }')
    expect(lastUpdate(wrapper).style.css).toBe('.card { color: var(--an-card-foreground); }')
    await textarea.setValue('.x { color: var(--an-card-foreground); } </style><script>alert(1)</script>')
    const css = lastUpdate(wrapper).style.css
    expect(css).toContain('.x { color: var(--an-card-foreground); }')
    expect(css).not.toMatch(/<\/style|<script/i)

    await wrapper.find('[data-bae-element-css="composer.btn.send"]').setValue('.send { opacity: 0.8; } </style>')
    const elementCss = lastUpdate(wrapper).elements['composer.btn.send'].style.css
    expect(elementCss).toContain('.send { opacity: 0.8; }')
    expect(elementCss).not.toMatch(/<\/style|<script/i)
    wrapper.unmount()
  })
})

describe('T5 内容层', () => {
  it('13. 控件文案/图标与 A2 图标选择器在内容层', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-label="composer.send"]').setValue('发送吧')
    expect(lastUpdate(wrapper).controls.send.label).toBe('发送吧')
    await wrapper.find('[data-bae-icon="composer.plus"]').setValue('plus-icon')
    expect(lastUpdate(wrapper).controls.plus.icon).toBe('plus-icon')
    expect(lastUpdate(wrapper).controls.send.label).toBe('发送吧')

    await wrapper.find('[data-bae-icon-pick="composer.plus"]').trigger('click')
    const dialog = wrapper.find('[data-bae-icon-picker="composer.plus"]')
    expect(dialog.exists()).toBe(true)
    expect(sectionOf(wrapper, '[data-bae-icon-picker="composer.plus"]')).toBe('content')
    const options = dialog.findAll('[data-icon-picker-item]')
    expect(options.length).toBeGreaterThan(0)
    await options[0].trigger('click')
    expect(typeof lastUpdate(wrapper).controls.plus.icon).toBe('string')
    expect(lastUpdate(wrapper).controls.plus.icon.length).toBeGreaterThan(0)
    wrapper.unmount()

    const ctx = mountEditor({ blockType: 'context' })
    await ctx.find('[data-bae-visible="context.tabs"]').setValue(false)
    expect(lastUpdate(ctx).controls.tabs.visible).toBe(false)
    ctx.unmount()
  })

  it('14. 菜单文字（label/description/group）在内容层', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { menus: { tools: [{ id: 'attach', label: '附件' }] } },
    })
    expect((wrapper.find('[data-bae-menu-label="tools.0"]').element as HTMLInputElement).value).toBe('附件')
    await wrapper.find('[data-bae-menu-label="tools.0"]').setValue('上传附件')
    expect(lastUpdate(wrapper).menus.tools[0].label).toBe('上传附件')
    await wrapper.find('[data-bae-menu-add="tools"]').trigger('click')
    await nextTick()
    await wrapper.find('[data-bae-menu-id="tools.1"]').setValue('skill')
    await wrapper.find('[data-bae-menu-label="tools.1"]').setValue('技能')
    await wrapper.find('[data-bae-menu-desc="tools.1"]').setValue('调用技能')
    await wrapper.find('[data-bae-menu-group="tools.1"]').setValue('工具')
    let payload = lastUpdate(wrapper)
    expect(payload.menus.tools[1]).toEqual({ id: 'skill', label: '技能', description: '调用技能', group: '工具' })

    await wrapper.find('[data-bae-menu-remove="tools.1"]').trigger('click')
    payload = lastUpdate(wrapper)
    expect(payload.menus.tools).toEqual([{ id: 'attach', label: '上传附件' }])

    await wrapper.find('[data-bae-menu-add="autoMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="autoMenu.0"]').setValue('auto')
    await wrapper.find('[data-bae-menu-label="autoMenu.0"]').setValue('自动审批')
    await wrapper.find('[data-bae-menu-add="agentMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="agentMenu.0"]').setValue('default')
    await wrapper.find('[data-bae-menu-label="agentMenu.0"]').setValue('默认 Agent')
    await wrapper.find('[data-bae-menu-add="modelMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="modelMenu.0"]').setValue('hy4.1-flash')
    await wrapper.find('[data-bae-menu-label="modelMenu.0"]').setValue('Hy4.1 flash')
    await wrapper.find('[data-bae-menu-group="modelMenu.0"]').setValue('腾讯混元')
    payload = lastUpdate(wrapper)
    expect(payload.menus.autoMenu).toEqual([{ id: 'auto', label: '自动审批' }])
    expect(payload.menus.agentMenu).toEqual([{ id: 'default', label: '默认 Agent' }])
    expect(payload.menus.modelMenu).toEqual([{ id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元' }])
    wrapper.unmount()
  })

  it('15. content 层文案与图标映射（content.labels / content.icons）可编辑', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-content-key]').setValue('placeholder')
    await wrapper.find('[data-bae-content-add]').trigger('click')
    expect(wrapper.find('[data-bae-content-label="placeholder"]').exists()).toBe(true)
    await wrapper.find('[data-bae-content-label="placeholder"]').setValue('说点什么…')
    expect(lastUpdate(wrapper).content.labels.placeholder).toBe('说点什么…')
    await wrapper.find('[data-bae-content-icon="placeholder"]').setValue('chat-icon')
    expect(lastUpdate(wrapper).content.icons.placeholder).toBe('chat-icon')
    await wrapper.find('[data-bae-content-remove="placeholder"]').trigger('click')
    expect(wrapper.find('[data-bae-content-label="placeholder"]').exists()).toBe(false)
    expect(lastUpdate(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('16. 元素级文字（elements[].text）在内容层', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { elements: { 'composer.btn.send': { visible: true } } },
    })
    await wrapper.find('[data-bae-element-text-label="composer.btn.send"]').setValue('走起')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].text).toEqual({ label: '走起' })
    await wrapper.find('[data-bae-element-text-title="composer.btn.send"]').setValue('发送内容')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].text).toEqual({ label: '走起', title: '发送内容' })
    await wrapper.find('[data-bae-element-text-placeholder="composer.btn.send"]').setValue('输入')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].text).toEqual({ label: '走起', title: '发送内容', placeholder: '输入' })
    wrapper.unmount()
  })
})

describe('T5 行为层', () => {
  it('17. 悬停与点击态可配置，写入 behavior.hover / behavior.active', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    expect(BEHAVIOR_STATES).toEqual(['hover', 'active'])
    for (const state of BEHAVIOR_STATES) {
      expect(wrapper.find(`[data-bae-behavior="${state}"]`).exists()).toBe(true)
      await wrapper.find(`[data-bae-behavior-enabled="${state}"]`).setValue(true)
      await wrapper.find(`[data-bae-behavior-opacity="${state}"]`).setValue('0.85')
      await wrapper.find(`[data-bae-behavior-scale="${state}"]`).setValue('1.05')
      await wrapper.find(`[data-bae-behavior-transition="${state}"]`).setValue('120ms ease')
      await wrapper.find(`[data-bae-behavior-cursor="${state}"]`).setValue(state === 'hover' ? 'pointer' : 'grab')
      await wrapper.find(`[data-bae-behavior-var-add="${state}"]`).trigger('click')
      await wrapper.find(`[data-bae-behavior-var-key="${state}.0"]`).setValue('--an-hover-bg')
      await wrapper.find(`[data-bae-behavior-var-value="${state}.0"]`).setValue('var(--an-wb-hover)')
    }
    const behavior = lastUpdate(wrapper).behavior
    expect(behavior.hover).toEqual({
      enabled: true, opacity: 0.85, scale: 1.05, transition: '120ms ease', cursor: 'pointer',
      vars: { '--an-hover-bg': 'var(--an-wb-hover)' },
    })
    expect(behavior.active).toEqual({
      enabled: true, opacity: 0.85, scale: 1.05, transition: '120ms ease', cursor: 'grab',
      vars: { '--an-hover-bg': 'var(--an-wb-hover)' },
    })
    wrapper.unmount()
  })

  it('18. 非法行为取值被归一化剔除，不产生输出', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-behavior-opacity="hover"]').setValue('2')
    await wrapper.find('[data-bae-behavior-scale="active"]').setValue('9')
    await wrapper.find('[data-bae-behavior-var-add="hover"]').trigger('click')
    await wrapper.find('[data-bae-behavior-var-key="hover.0"]').setValue('bad-key')
    await wrapper.find('[data-bae-behavior-var-value="hover.0"]').setValue('1px')
    expect(lastUpdate(wrapper)).toBeNull()
    expect(lastUpdate(wrapper)?.behavior).toBeUndefined()
    wrapper.unmount()
  })
})

describe('T5 模板存 / 取 / 套用', () => {
  it('19. 存模板与取模板按钮：命名模板落盘，取模板刷新下拉', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { parts: { composer: 'pill' }, skin: 'spacious' },
    })
    expect(wrapper.find('[data-bae-template-save]').exists()).toBe(true)
    expect(wrapper.find('[data-bae-template-list]').exists()).toBe(true)
    expect(wrapper.find('[data-bae-template-apply]').exists()).toBe(true)
    await wrapper.find('[data-bae-template-name]').setValue('我的输入栏')
    await wrapper.find('[data-bae-template-save]').trigger('click')
    expect(localStorage.getItem(APPEARANCE_TEMPLATES_STORAGE_KEY)).toContain('我的输入栏')
    expect(listAppearanceTemplates()).toHaveLength(1)

    await wrapper.find('[data-bae-template-list]').trigger('click')
    const select = wrapper.find('[data-bae-template-select]')
    expect(select.findAll('option').length).toBeGreaterThan(0)
    expect(select.findAll('option').map((o) => o.text())).toContain('我的输入栏')
    wrapper.unmount()
  })

  it('20. 套用跨板块模板：应用目标板块可用项，并点名列出被丢弃键', async () => {
    saveAppearanceTemplate({
      id: 'tpl-composer-cut',
      name: '跨板块模板',
      descriptor: {
        skin: 'compact',
        parts: { composer: 'pill' },
        layout: { slots: [{ id: 'col1', control: 'send' }] },
        controls: { send: { visible: false } },
        behavior: { hover: { enabled: true, opacity: 0.9 } },
      },
    })
    const wrapper = mountEditor({ blockType: 'sessionList' })
    await wrapper.find('[data-bae-template-list]').trigger('click')
    await wrapper.find('[data-bae-template-select]').setValue('tpl-composer-cut')
    await wrapper.find('[data-bae-template-apply]').trigger('click')
    const payload = lastUpdate(wrapper)
    expect(payload.skin).toBe('compact')
    expect(payload.behavior).toEqual({ hover: { enabled: true, opacity: 0.9 } })
    expect(payload.parts).toBeUndefined()
    expect(payload.layout).toBeUndefined()
    expect(payload.controls).toBeUndefined()

    const dropped = wrapper.find('[data-bae-template-dropped]')
    expect(dropped.exists()).toBe(true)
    const keys = dropped.findAll('[data-bae-dropped-key]').map((el) => el.attributes('data-bae-dropped-key'))
    expect(keys).toContain('parts.composer')
    expect(keys).toContain('controls.send')
    expect(keys).toContain('layout.slots.col1.control=send')
    wrapper.unmount()
  })

  it('21. 套用无丢弃项时不显示丢弃清单，且 props.value 回声不覆盖刚套用的草稿', async () => {
    saveAppearanceTemplate({ id: 'tpl-clean', name: '干净模板', descriptor: { skin: 'spacious', behavior: { active: { enabled: true } } } })
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-template-list]').trigger('click')
    await wrapper.find('[data-bae-template-select]').setValue('tpl-clean')
    await wrapper.find('[data-bae-template-apply]').trigger('click')
    expect(lastUpdate(wrapper).skin).toBe('spacious')
    expect(wrapper.find('[data-bae-template-dropped]').exists()).toBe(false)
    await wrapper.setProps({ value: lastUpdate(wrapper) })
    await nextTick()
    expect((wrapper.find('[data-bae-skin-tier]').element as HTMLSelectElement).value).toBe('spacious')
    wrapper.unmount()
  })
})

describe('T5 重置 / 同步 / 归一化 / 隔离', () => {
  it('22. 重置清空内部状态并 emit update(null)', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        controls: { microphone: { visible: false, label: '语音' } },
        style: { vars: { '--an-gap': '4px' }, css: '.a{}' },
      },
    })
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(false)
    await wrapper.find('[data-bae-reset]').trigger('click')
    const events = wrapper.emitted('update') as unknown[][]
    expect(events[events.length - 1]).toEqual([null])
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('')
    expect(wrapper.find('[data-bae-template-dropped]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('23. props.value 变化后四层显示同步（显隐/文案/几何/皮肤/CSS/行为/元素）', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        skin: 'compact',
        controls: { microphone: { visible: false, label: '语音输入' } },
        geometry: { radius: 'md' },
        style: { vars: { '--an-gap': '4px' }, css: '.x { color: var(--an-primary); }' },
        behavior: { hover: { enabled: true, opacity: 0.7 } },
        elements: { 'menu.model': { shape: 'floating', visible: false } },
      },
    })
    expect((wrapper.find('[data-bae-skin-tier]').element as HTMLSelectElement).value).toBe('compact')
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(false)
    expect((wrapper.find('[data-bae-label="composer.microphone"]').element as HTMLInputElement).value).toBe('语音输入')
    expect((wrapper.find('[data-bae-radius]').element as HTMLSelectElement).value).toBe('md')
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('.x { color: var(--an-primary); }')
    expect((wrapper.find('[data-bae-var-key="0"]').element as HTMLInputElement).value).toBe('--an-gap')
    expect((wrapper.find('[data-bae-behavior-enabled="hover"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.find('[data-bae-behavior-opacity="hover"]').element as HTMLInputElement).value).toBe('0.7')
    expect((wrapper.find('[data-bae-element-shape="menu.model"]').element as HTMLSelectElement).value).toBe('floating')

    await wrapper.setProps({
      value: {
        skin: 'spacious',
        controls: { microphone: { visible: true, label: '说话' } },
        geometry: { radius: '10px', height: '40px' },
        layout: { align: 'right' },
        style: { vars: { '--an-surface': 'var(--an-card)' }, css: '.y { color: var(--an-muted-foreground); }' },
        behavior: { active: { scale: 1.1 } },
        elements: { 'menu.model': { shape: 'panel', visible: true } },
      },
    })
    await nextTick()
    expect((wrapper.find('[data-bae-skin-tier]').element as HTMLSelectElement).value).toBe('spacious')
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.find('[data-bae-label="composer.microphone"]').element as HTMLInputElement).value).toBe('说话')
    expect((wrapper.find('[data-bae-radius-custom]').element as HTMLInputElement).value).toBe('10px')
    expect((wrapper.find('[data-bae-height]').element as HTMLInputElement).value).toBe('40px')
    expect((wrapper.find('[data-bae-align]').element as HTMLSelectElement).value).toBe('right')
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('.y { color: var(--an-muted-foreground); }')
    expect((wrapper.find('[data-bae-var-key="0"]').element as HTMLInputElement).value).toBe('--an-surface')
    expect((wrapper.find('[data-bae-behavior-scale="active"]').element as HTMLInputElement).value).toBe('1.1')
    expect((wrapper.find('[data-bae-element-shape="menu.model"]').element as HTMLSelectElement).value).toBe('panel')
    wrapper.unmount()
  })

  it('24. 非法输入归一化后不进输出（非法变量名 / 非法 gap / 未知字段）', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="0"]').setValue('bad-key')
    await wrapper.find('[data-bae-var-value="0"]').setValue('1px')
    expect(lastUpdate(wrapper)).toBeNull()
    expect(lastUpdate(wrapper)?.style).toBeUndefined()
    await wrapper.find('[data-bae-gap]').setValue('10px; color:red')
    expect(lastUpdate(wrapper)).toBeNull()
    await wrapper.find('[data-bae-radius-custom]').setValue('2xl')
    expect(lastUpdate(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('25. layout 与 elements 两段互不引用、互不写入', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-element-picker]').setValue('composer.btn.send')
    await wrapper.find('[data-bae-element-add]').trigger('click')
    await wrapper.find('[data-bae-element-height="composer.btn.send"]').setValue('40px')
    expect(lastUpdate(wrapper)).toEqual({ elements: { 'composer.btn.send': { geometry: { height: '40px' } } } })
    expect(lastUpdate(wrapper).layout).toBeUndefined()

    await wrapper.find('[data-bae-gap]').setValue('8')
    expect(lastUpdate(wrapper).layout).toEqual({ gap: 8 })
    expect(lastUpdate(wrapper).elements).toEqual({ 'composer.btn.send': { geometry: { height: '40px' } } })
    wrapper.unmount()
  })

  it('26. 模板 store 与 applyAppearanceTemplate 契约可用', () => {
    expect(applyAppearanceTemplate('不存在', 'composer').ok).toBe(false)
    expect(saveAppearanceTemplate({ id: '', name: '', descriptor: {} })).toBeNull()
  })
})
