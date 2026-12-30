// @vitest-environment jsdom
/**
 * 守卫：右栏顶部 HDA 预览舞台摆真实应用区块（三合一），外观/外观预览两页已移除，
 * 拖动/缩放写回 node.data.controlLayout / controlStage，参数统一进「参数」页。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import HdaStage from './ui-HdaStage.vue'

const ROOT = path.join(__dirname, '..')

function hdaNode(data: Record<string, unknown> = {}) {
  return {
    id: 'hda_ctl_1',
    type: 'canonical::composer::1',
    selected: true,
    data: { title: '输入栏', widgetValues: { placeholder: '给 Agent 说点什么…' }, ...data },
  }
}

const preview = {
  ok: true,
  issues: [],
  presetId: 'fifth',
  blocks: [{
    type: 'canonical::composer::1',
    label: '输入栏',
    presetId: 'fifth',
    widgetValues: { placeholder: '给 Agent 说点什么…' },
    parms: [{ key: 'placeholder', label: '占位文案', value: '给 Agent 说点什么…', control: 'text' }],
  }],
}

function mountPanel(node = hdaNode()): VueWrapper<any> {
  return mount(RightPanel, {
    props: {
      nodes: [node],
      nodeDefs: {},
      panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
      renderAppBlock: (_b: unknown) => h('div', { 'data-app-block': 'mock' }, '真实输入栏'),
    },
    attachTo: document.body,
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('右栏精简：去掉外观与外观预览，参数统一进参数页', () => {
  it('1. 页签只剩 参数/信息/设置；顶部舞台常驻且渲染真实区块，不再有旧外观两页的任何内容', async () => {
    const w = mountPanel()
    expect(w.findAll('.rsp-tab').map((b) => b.text())).toEqual(['参数', '信息', '设置'])
    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.find('[data-hs-stage]').exists()).toBe(true)
    expect(w.find('[data-rsp-style-pane]').exists()).toBe(false)
    expect(w.find('[data-hda-app-preview]').exists()).toBe(false)
    expect(w.find('[data-cs-stage]').exists()).toBe(false)
    expect(w.text()).not.toContain('DeepSeek 亮')
    expect(w.text()).not.toContain('外观预览')

    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).not.toContain('ui-AppearanceStudio.vue')
    expect(src).not.toContain('ui-BlockAppearanceEditor.vue')
    expect(src).not.toContain('dshComposerDefaultLayout')
    expect(src).not.toContain('data-rsp-style-pane')
    w.unmount()
  })

  it('2. 舞台默认按真实区块类型落槽（输入栏→底部停靠），区块内容由真实渲染器给出', () => {
    const w = mountPanel()
    const item = w.find('[data-hs-zone="bottom"] [data-hs-item="canonical::composer::1"]')
    expect(item.exists()).toBe(true)
    expect(item.find('[data-app-block="mock"]').text()).toBe('真实输入栏')
    expect(item.find('[data-hs-handle]').exists()).toBe(true)
    w.unmount()
  })

  it('3. 已保存的 controlLayout 恢复；拖动换槽/改宽写回 controlLayout（真实区块为摆放对象）', async () => {
    const saved = [
      { id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'stage', order: 0, span: 2, props: {} },
    ]
    const w = mountPanel(hdaNode({ controlLayout: saved }))
    const item = w.find('[data-hs-zone="stage"] [data-hs-item="canonical::composer::1"]')
    expect(item.exists()).toBe(true)
    expect(item.attributes('data-hs-span')).toBe('2')

    await item.trigger('click')
    await w.find('[data-hs-resize="4"]').trigger('click')
    let events = (w.emitted('update-node-meta') || []) as any[]
    let patch = events[events.length - 1]
    expect(patch[0]).toBe('hda_ctl_1')
    expect(patch[1].controlLayout[0].span).toBe(4)

    w.findComponent(HdaStage).vm.$emit('move', 'canonical::composer::1', 'bottom')
    await w.vm.$nextTick()
    events = (w.emitted('update-node-meta') || []) as any[]
    patch = events[events.length - 1]
    expect(patch[1].controlLayout[0].slot).toBe('bottom')
    w.unmount()
  })

  it('4. 舞台缩放与九宫格开关写回 controlStage（默认 100% / 关）', async () => {
    const w = mountPanel()
    const scale = w.find('[data-rsp-stage-scale]')
    expect((scale.element as HTMLInputElement).value).toBe('1')
    expect((w.find('[data-rsp-stage-guide]').element as HTMLInputElement).checked).toBe(false)
    expect(w.find('[data-hs-guide]').exists()).toBe(false)

    await w.find('[data-rsp-stage-guide]').setValue(true)
    const events = (w.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[1].controlStage).toEqual({ scale: 1, guide: true })
    expect(w.find('[data-hs-guide]').exists()).toBe(true)
    w.unmount()
  })
})

describe('参数页统一', () => {
  it('5. 未选区块时参数页 = NodePagePanel；选中舞台区块后只显示该区块的真实参数', async () => {
    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).toContain("from './node-content.ts'")
    expect(src).toContain('NodePagePanel')

    const w = mountPanel()
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(true)
    expect(w.find('[data-rsp-control-params]').exists()).toBe(false)

    await w.find('[data-hs-item="canonical::composer::1"]').trigger('click')
    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(false)
    expect(w.find('[data-rsp-control-params]').exists()).toBe(true)
    expect(w.find('[data-rsp-control-params]').text()).toContain('区块参数 · 输入栏')
    w.unmount()
  })
})
