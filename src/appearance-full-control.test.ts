// @vitest-environment jsdom
// 全量可调外观守卫：字段定义 → 编译 → 真实版面 DOM 标记 → 编辑器控件 → DSH 预设，四端同源
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import {
  APPEARANCE_CSS_PROPS,
  APPEARANCE_REGIONS,
  APPEARANCE_TOKEN_SPECS,
  ELEMENT_IDS,
  compileAppearanceCss,
  normalizeBlockAppearance,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import { DSH_APPEARANCE, DSH_TOKENS_DARK, DSH_TOKENS_LIGHT, dshAppearanceOf } from './core-dsh-appearance-preset.mjs'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import AppearanceStudio from './ui-AppearanceStudio.vue'

const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]
const MAP: Record<string, string> = {
  'canonical::session-list::1': 'sessionList',
  'canonical::conversation::1': 'conversation',
  'canonical::composer::1': 'composer',
  'canonical::context::1': 'context',
}

function renderBlock(type: string, descriptor: unknown) {
  const boards = createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode() {},
  } as never) as Record<string, any>
  const widgetValues = {}
  const props = {
    block: { id: 'n1', nodeId: 'n1', blockType: type, nodeType: type, title: '规范节点', widgetValues },
    node: { id: 'n1', type, data: { h6PresetId: 'fifth', widgetValues, blockAppearance: descriptor } },
    widgetValues, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
  }
  return mount(defineComponent({ render: () => h(boards[MAP[type]], props) }))
}

describe('全量可调外观 · 描述符与编译器', () => {
  it('1. 全部视觉 token 均编译为板块作用域 CSS 变量', () => {
    const tokens = Object.fromEntries((APPEARANCE_TOKEN_SPECS as ReadonlyArray<{ key: string; cssVar: string; kind: string }>)
      .map((s) => [s.key, s.kind === 'color' ? '#4176e6' : '12px']))
    const css = compileAppearanceCss(normalizeBlockAppearance({ tokens }), 'conversation')
    for (const spec of APPEARANCE_TOKEN_SPECS as ReadonlyArray<{ cssVar: string }>) {
      expect(css).toContain(`${spec.cssVar}:`)
    }
    expect(css).toContain('[data-h6-block-appearance="conversation"]')
  })

  it('2. 全部区域与元素 CSS 属性白名单均能编译进规则，hover/active 状态独立产出', () => {
    const cssDecl = Object.fromEntries((APPEARANCE_CSS_PROPS as ReadonlyArray<{ prop: string; kind: string; options?: string[] }>)
      .map((s) => {
        if (s.kind === 'color') return [s.prop, '#4176e6']
        if (s.kind === 'number') return [s.prop, '0.8']
        if (s.kind === 'enum') return [s.prop, (s.options || ['none'])[0]]
        if (s.prop === 'box-shadow') return [s.prop, '0 2px 8px #000000']
        if (s.prop === 'filter' || s.prop === 'backdrop-filter') return [s.prop, 'none']
        return [s.prop, '12px']
      }))
    const regions = Object.fromEntries((APPEARANCE_REGIONS as ReadonlyArray<{ id: string }>).map((r) => [r.id, { css: cssDecl }]))
    const elements = Object.fromEntries((ELEMENT_IDS as readonly string[]).map((id) => [id, { css: cssDecl, hover: { opacity: '0.9' }, active: { opacity: '0.7' } }]))
    const css = compileAppearanceCss({ regions, elements }, 'composer')
    for (const r of APPEARANCE_REGIONS as ReadonlyArray<{ id: string }>) {
      expect(css).toContain(`[data-az-region="${r.id}"]`)
    }
    for (const id of ELEMENT_IDS as readonly string[]) {
      expect(css).toContain(`[data-az-el="${id}"]`)
    }
    for (const spec of APPEARANCE_CSS_PROPS as ReadonlyArray<{ prop: string }>) {
      expect(css).toContain(`${spec.prop}:`)
    }
    expect(css).toContain(':hover{opacity:0.9}')
    expect(css).toContain(':active{opacity:0.7}')
  })

  it('3. 危险 CSS 值被清洗拒绝，空描述符不产样式节点', () => {
    const dirty = normalizeBlockAppearance({
      tokens: { surface: '#ffffff; color: red', accent: 'url(https://evil.test/x)' },
      elements: { 'composer.frame': { css: { color: 'red; } body { display:none', padding: '12px' } } },
    })
    expect(dirty?.tokens).toBeUndefined()
    expect((dirty?.elements as Record<string, any> | undefined)?.['composer.frame']?.css).toEqual({ padding: '12px' })
    expect(compileAppearanceCss(null, 'composer')).toBe('')
    expect(compileAppearanceCss({}, 'composer')).toBe('')
  })

  it('4. DeepSeek harness 预设完整且可切换亮/暗，编译后含真实 DSH 色值与圆角', () => {
    expect(DSH_APPEARANCE?.tokens).toBeDefined()
    expect(DSH_APPEARANCE?.regions).toBeDefined()
    expect(DSH_APPEARANCE?.elements).toBeDefined()
    expect(DSH_TOKENS_LIGHT.accent).toBe('#4176e6')
    expect(DSH_TOKENS_DARK.accent).toBe('#7aaaff')
    const light = dshAppearanceOf('conversation', { theme: 'light', normalize: normalizeBlockAppearance })
    const dark = dshAppearanceOf('conversation', { theme: 'dark', normalize: normalizeBlockAppearance })
    expect(normalizeBlockAppearance(light)).toEqual(light)
    expect(normalizeBlockAppearance(dark)).toEqual(dark)
    const css = compileAppearanceCss(light, 'conversation')
    expect(css).toContain('--an-wb-accent:#4176e6')
    expect(css).toContain('--an-radius-panel:28px')
    expect(css).toContain('[data-az-region="startPage"]')
  })
})

describe('全量可调外观 · 真实版面消费', () => {
  it('5. 四类真实板块都存在区域/元素标记，编译 CSS 与 DOM 标记一一命中', async () => {
    const dsh = dshAppearanceOf('conversation', { normalize: normalizeBlockAppearance })
    const expectedByType: Record<string, { regions: string[]; elements: string[] }> = {
      'canonical::session-list::1': { regions: ['sessionList', 'sessionNav'], elements: ['session.nav', 'session.list', 'session.item'] },
      'canonical::conversation::1': { regions: ['conversation', 'startPage'], elements: ['conversation.welcome', 'conversation.suggestion'] },
      'canonical::composer::1': { regions: ['composer', 'composerInput', 'composerActions'], elements: ['composer.frame', 'composer.input', 'composer.row'] },
      'canonical::context::1': { regions: ['context'], elements: ['context.panel', 'context.action'] },
    }
    for (const type of TYPES) {
      const descriptor = type === 'canonical::session-list::1'
        ? { ...dsh, items: { nav: [{ id: 'nav-home', label: '首页', icon: 'home' }] } }
        : dsh
      const wrapper = renderBlock(type, descriptor)
      // 会话条目只有在存在会话时才渲染，经同一 boards 实例的「新建对话」入口建一条
      if (type === 'canonical::session-list::1') {
        ;((wrapper.element as HTMLElement).querySelector('.an-wb-tasklist__new') as HTMLButtonElement | null)?.click()
        await nextTick()
      }
      const root = wrapper.element as HTMLElement
      const expected = expectedByType[type]
      for (const region of expected.regions) {
        expect(root.querySelector(`[data-az-region="${region}"]`), `${type} 缺区域 ${region}`).not.toBeNull()
      }
      for (const el of expected.elements) {
        expect(root.querySelector(`[data-az-el="${el}"]`), `${type} 缺元素 ${el}`).not.toBeNull()
      }
      const styleNode = root.querySelector('style[data-h6-block-appearance-css]')
      expect(styleNode, `${type} 缺作用域样式`).not.toBeNull()
      expect(styleNode?.textContent).toContain('--an-wb-accent:#4176e6')
    }
  })
})

describe('全量可调外观 · 编辑器控件', () => {
  it('6. 全量工作台开放全部区域/元素/token/CSS 属性，并能一键套用 DSH 预设', async () => {
    const wrapper = mount(AppearanceStudio, {
      props: { blockType: 'canonical::conversation::1', blockLabel: '主对话', value: null },
    })
    expect(wrapper.find('[data-as-dsh-light]').exists()).toBe(true)
    expect(wrapper.find('[data-as-dsh-dark]').exists()).toBe(true)
    expect(wrapper.findAll('[data-as-tab]')).toHaveLength(4)
    expect(wrapper.findAll('[data-as-region-select] option').length).toBe((APPEARANCE_REGIONS as readonly unknown[]).length)
    expect(wrapper.findAll('[data-as-region-props] [data-as-value]').length).toBeGreaterThanOrEqual(40)
    await wrapper.find('[data-as-tab="element"]').trigger('click')
    expect(wrapper.findAll('[data-as-element-select] option').length).toBe((ELEMENT_IDS as readonly unknown[]).length)
    await wrapper.find('[data-as-tab="region"]').trigger('click')

    await wrapper.find('[data-as-dsh-light]').trigger('click')
    const emitted = wrapper.emitted('update')?.[0]?.[0] as Record<string, any>
    expect(emitted.tokens.accent).toBe('#4176e6')
    expect(emitted.regions.startPage).toBeDefined()
    expect(emitted.elements['composer.btn.send']).toBeDefined()

    await wrapper.find('[data-as-tab="tokens"]').trigger('click')
    expect(wrapper.findAll('[data-as-token]')).toHaveLength((APPEARANCE_TOKEN_SPECS as readonly unknown[]).length)
    const accentInput = wrapper.find('[data-as-token-value="accent"]')
    await accentInput.setValue('#123456')
    const updated = wrapper.emitted('update')?.at(-1)?.[0] as Record<string, any>
    expect(updated.tokens.accent).toBe('#123456')
  })

  it('7. 元素级常态/悬停/点击与区域显隐均可逐项调节并上抛', async () => {
    const wrapper = mount(AppearanceStudio, {
      props: { blockType: 'canonical::composer::1', blockLabel: '输入栏', value: null },
    })
    await wrapper.find('[data-as-region-visible]').setValue(false)
    let out = wrapper.emitted('update')?.at(-1)?.[0] as Record<string, any>
    expect(out.regions.startPage.visible).toBe(false)

    await wrapper.find('[data-as-tab="element"]').trigger('click')
    await wrapper.find('[data-as-element-state="hover"]').trigger('click')
    await wrapper.find('[data-as-element-props="hover"] [data-as-value="opacity"]').setValue('0.8')
    out = wrapper.emitted('update')?.at(-1)?.[0] as Record<string, any>
    expect(out.elements['composer.frame'].hover.opacity).toBe('0.8')
  })
})
