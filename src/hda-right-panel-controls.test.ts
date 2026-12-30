// @vitest-environment jsdom
/**
 * 守卫：右栏「参数」页内 HDA 预览舞台摆真实应用区块（三合一），外观/外观预览两页已移除，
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
  it('1. 页签只剩 参数/信息/设置；舞台并入参数页且渲染真实区块，不再有旧外观两页的任何内容', async () => {
    const w = mountPanel()
    expect(w.findAll('.rsp-tab').map((b) => b.text())).toEqual(['参数', '信息', '设置'])
    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    // 舞台已并入「参数」页内容区（不再是面板顶部 #strip 里的常驻件）
    expect(w.find('.rsp-content [data-rsp-hda-stage]').exists()).toBe(true)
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

  it('4. 舞台缩放与九宫格设置写回 controlStage（默认 100% / 关 / 3×3 吸附）', async () => {
    const w = mountPanel()
    const scale = w.find('[data-rsp-stage-scale]')
    expect((scale.element as HTMLInputElement).value).toBe('1')
    expect((w.find('[data-rsp-stage-guide]').element as HTMLInputElement).checked).toBe(false)
    expect(w.find('[data-hs-guide]').exists()).toBe(false)

    await w.find('[data-rsp-stage-guide]').setValue(true)
    let events = (w.emitted('update-node-meta') || []) as any[]
    let last = events[events.length - 1]
    expect(last[1].controlStage).toEqual({
      scale: 1,
      guide: true,
      grid: { cols: 3, rows: 3, gap: 8, margin: 8, snap: true },
    })
    expect(w.find('[data-hs-guide]').exists()).toBe(true)

    // 九宫格参数可调：列数 / 间距 / 吸附开关
    const colSelect = w.findAllComponents({ name: 'AnSelect' })[0]
    colSelect.vm.$emit('update:modelValue', '4')
    await w.vm.$nextTick()
    events = (w.emitted('update-node-meta') || []) as any[]
    last = events[events.length - 1]
    expect(last[1].controlStage.grid.cols).toBe(4)
    await w.find('[data-rsp-grid-gap]').setValue('12')
    events = (w.emitted('update-node-meta') || []) as any[]
    last = events[events.length - 1]
    expect(last[1].controlStage.grid.gap).toBe(12)
    await w.find('[data-rsp-stage-snap]').setValue(false)
    events = (w.emitted('update-node-meta') || []) as any[]
    last = events[events.length - 1]
    expect(last[1].controlStage.grid.snap).toBe(false)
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

  it('6. 零件可单独拖动：偏移写回 controlParts；选中零件后参数页显示零件信息可归位', async () => {
    const w = mountPanel(hdaNode({ controlParts: [{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 10, y: -4 }] }))
    const stage = w.findComponent(HdaStage)
    expect(stage.props('parts')).toEqual({
      'canonical::composer::1::composer.btn.send': { block: 'canonical::composer::1', part: 'composer.btn.send', x: 10, y: -4 },
    })

    stage.vm.$emit('part-move', 'canonical::composer::1', 'composer.btn.tools', -8, 16)
    await w.vm.$nextTick()
    let events = (w.emitted('update-node-meta') || []) as any[]
    let patch = events[events.length - 1]
    expect(patch[0]).toBe('hda_ctl_1')
    expect(patch[1].controlParts).toEqual(expect.arrayContaining([
      { block: 'canonical::composer::1', part: 'composer.btn.tools', x: -8, y: 16 },
      { block: 'canonical::composer::1', part: 'composer.btn.send', x: 10, y: -4 },
    ]))

    stage.vm.$emit('part-select', { block: 'canonical::composer::1', part: 'composer.btn.tools' })
    await w.vm.$nextTick()
    expect(w.find('[data-rsp-part-params]').exists()).toBe(true)
    expect(w.find('[data-rsp-part-params]').text()).toContain('零件 · 更多按钮')
    expect(w.find('[data-rsp-part-offset]').text()).toContain('-8')
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(false)

    await w.find('[data-rsp-part-reset]').trigger('click')
    events = (w.emitted('update-node-meta') || []) as any[]
    patch = events[events.length - 1]
    expect(patch[1].controlParts.some((p: any) => p.part === 'composer.btn.tools')).toBe(false)
    w.unmount()
  })

  it('7. 拖零件同时写回画布上同类型的规范节点（真实三合一节点/应用态立刻跟着变）', async () => {
    const container = hdaNode()
    const inner = { id: 'inner_composer', type: 'canonical::composer::1', selected: false, data: { title: '输入栏' } }
    const other = { id: 'inner_conv', type: 'canonical::conversation::1', selected: false, data: { title: '主对话' } }
    const w = mount(RightPanel, {
      props: {
        nodes: [container, inner, other],
        nodeDefs: {},
        panelMode: 'node',
        blueprintSelf: { node: container, appPreview: preview },
        renderAppBlock: (_b: unknown) => h('div', { 'data-app-block': 'mock' }, '真实输入栏'),
      },
      attachTo: document.body,
    })
    const stage = w.findComponent(HdaStage)
    stage.vm.$emit('part-live', 'canonical::composer::1', 'composer.btn.send', 14, -6)
    await w.vm.$nextTick()
    const events = (w.emitted('update-node-meta') || []) as any[]
    const innerPatch = events.find((e) => e[0] === 'inner_composer')
    expect(innerPatch).toBeTruthy()
    expect(innerPatch[1].controlParts).toEqual([{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 14, y: -6 }])
    // 别种类型的节点不被塞别人的偏移
    expect(events.some((e) => e[0] === 'inner_conv')).toBe(false)
    w.unmount()
  })

  it('8. 信息页不再挂第二份节点内容预览：舞台已并入参数页承载真实内容', async () => {
    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).toContain('previewNode && !hasAppPreview')
    const w = mountPanel()
    await w.findAll('.rsp-tab')[1].trigger('click')
    expect(w.find('.rsp-tab.is-on').text()).toBe('信息')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.find('.rsp-nodeview').exists()).toBe(false)
    expect(w.find('.rsp-info-table').exists()).toBe(true)
    w.unmount()
  })
})
