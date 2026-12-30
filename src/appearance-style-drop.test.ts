// @vitest-environment jsdom
/**
 * appearance-style-drop.test.ts — B：外观页样式拖拽源 → 顶部舞台套用。
 * 覆盖：外观页列出预设/模板拖拽源；拖到舞台写入 blockAppearance；舞台显示已套用样式芯片。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h } from 'vue'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { saveAppearanceTemplate } from './core-appearance-template-store.ts'

const COMPOSER = 'canonical::composer::1'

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

function mountPanel() {
  const node = { id: 'hda_style_1', type: COMPOSER, selected: true, data: { title: '输入框', widgetValues: {} } }
  const preview = {
    ok: true, issues: [], presetId: 'fifth',
    blocks: [{ type: COMPOSER, label: '输入框', presetId: 'fifth', widgetValues: {} }],
  }
  return mount(RightPanel, {
    props: {
      nodes: [node], nodeDefs: {}, panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
      renderAppBlock: (_b: unknown) => h('div', { 'data-app-block': 'mock' }),
    },
    attachTo: document.body,
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('B 外观页样式拖入舞台', () => {
  it('1. 外观页有 DeepSeek 亮/暗预设与已存模板的拖拽源，并带拖拽载荷', async () => {
    saveAppearanceTemplate({ id: 'tpl-x', name: '我的模板', descriptor: { text: { placeholder: '模板占位' } } })
    const w = mountPanel()
    await w.findAll('.rsp-tab')[0].trigger('click')
    expect(w.find('[data-rsp-style-sources]').exists()).toBe(true)
    expect(w.find('[data-rsp-style-preset="light"]').attributes('draggable')).toBe('true')
    expect(w.find('[data-rsp-style-preset="dark"]').attributes('draggable')).toBe('true')
    const tpl = w.find('[data-rsp-style-template="tpl-x"]')
    expect(tpl.exists()).toBe(true)
    expect(tpl.attributes('draggable')).toBe('true')

    const dt = makeDataTransfer()
    await tpl.trigger('dragstart', { dataTransfer: dt })
    expect(dt.data['application/x-style-template']).toBe('tpl-x')
    const dt2 = makeDataTransfer()
    await w.find('[data-rsp-style-preset="light"]').trigger('dragstart', { dataTransfer: dt2 })
    expect(dt2.data['application/x-style-preset']).toBe('light')
    w.unmount()
  })

  it('2. 预设拖到舞台 → 写回 blockAppearance（亮/暗两套不同 token）且舞台显示已套用芯片', async () => {
    const lightPanel = mountPanel()
    await lightPanel.findAll('.rsp-tab')[0].trigger('click')
    await lightPanel.find('[data-cs-zone="stage"]').trigger('drop', { dataTransfer: makeDataTransfer({ 'application/x-style-preset': 'light' }) })
    await lightPanel.vm.$nextTick()
    const lightEvents = (lightPanel.emitted('update-node-meta') || []) as any[]
    expect(lightEvents.length).toBeGreaterThan(0)
    const light = lightEvents[lightEvents.length - 1]
    expect(light[0]).toBe('hda_style_1')
    expect(light[1].blockAppearance.parts.brand).toBe('DeepSeek')
    expect(light[1].blockAppearance.tokens.surface).toBeTruthy()
    expect(lightPanel.find('[data-cs-style-active]').text()).toContain('DeepSeek 亮')
    lightPanel.unmount()

    const darkPanel = mountPanel()
    await darkPanel.findAll('.rsp-tab')[0].trigger('click')
    const dt = makeDataTransfer()
    await darkPanel.find('[data-rsp-style-preset="dark"]').trigger('dragstart', { dataTransfer: dt })
    const dropDt = makeDataTransfer({ 'application/x-style-preset': dt.data['application/x-style-preset'] })
    await darkPanel.find('[data-cs-zone="stage"]').trigger('drop', { dataTransfer: dropDt })
    await darkPanel.vm.$nextTick()

    const events = (darkPanel.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[0]).toBe('hda_style_1')
    expect(last[1].blockAppearance.tokens.surface).toBeTruthy()
    expect(last[1].blockAppearance.tokens.surface).not.toBe(light[1].blockAppearance.tokens.surface)
    expect(darkPanel.find('[data-cs-style-active]').text()).toContain('DeepSeek 暗')
    darkPanel.unmount()
  })

  it('3. 模板拖到舞台 → 套用模板描述符（只保留目标板块认得的键）并显示模板名芯片', async () => {
    saveAppearanceTemplate({ id: 'tpl-y', name: '模板乙', descriptor: { text: { placeholder: '模板占位' } } })
    const w = mountPanel()
    await w.findAll('.rsp-tab')[0].trigger('click')
    const dropDt = makeDataTransfer({ 'application/x-style-template': 'tpl-y' })
    await w.find('[data-cs-zone="stage"]').trigger('drop', { dataTransfer: dropDt })

    const events = (w.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[0]).toBe('hda_style_1')
    expect(last[1].blockAppearance.text.placeholder).toBe('模板占位')
    expect(w.find('[data-cs-style-active]').text()).toBe('模板乙')
    w.unmount()
  })
})
