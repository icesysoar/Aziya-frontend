// @vitest-environment jsdom
/**
 * 守卫（2027-01-01 Houdini 原版口径）：右栏「参数」页对 HDA 蓝图直接呈现真实参数与真实节点界面，
 * 不再叠合成预览舞台（假 node id / 丢图输入 / stage 槽位不写应用布局）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { NodePagePanel } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'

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

function mountPanel(node = hdaNode(), extra: Record<string, unknown> = {}): VueWrapper<any> {
  return mount(RightPanel, {
    props: {
      nodes: [node],
      nodeDefs: {},
      panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
      ...extra,
    },
    attachTo: document.body,
  })
}

let disposeCap: (() => void) | false | null = null
beforeEach(() => {
  setActivePinia(createPinia())
  disposeCap = registerNodeCapability({
    type: 'canonical::composer::1',
    canvas: { title: '输入栏', icon: 'puzzle', category: '测试', widgets: {} },
    app: { panel: { title: '输入栏', fields: [{ key: 'placeholder', label: '占位文案', type: 'text' }] } },
    usage: { block: 'shell:test-hda-rp:canonical::composer::1' },
    data: { defaults: { placeholder: '给 Agent 说点什么…' } },
  } as never)
})
afterEach(() => {
  if (typeof disposeCap === 'function') disposeCap()
  disposeCap = null
  document.body.innerHTML = ''
})

describe('参数页按 Houdini 原版：真实参数 + 真实节点界面，无假预览舞台', () => {
  it('1. 页签只剩 参数/信息/设置；参数页没有假舞台与舞台缩放/槽位控件', () => {
    const w = mountPanel()
    expect(w.findAll('.rsp-tab').map((b) => b.text())).toEqual(['参数', '信息', '设置'])
    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.find('[data-hs-stage]').exists()).toBe(false)
    expect(w.find('[data-rsp-stage-scale]').exists()).toBe(false)
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(true)
    expect(w.find('[data-rsp-style-pane]').exists()).toBe(false)
    expect(w.find('[data-hda-app-preview]').exists()).toBe(false)
    expect(w.text()).not.toContain('外观预览')

    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).not.toContain('ui-HdaStage.vue')
    expect(src).not.toContain('ui-AppearanceStudio.vue')
    expect(src).not.toContain('ui-BlockAppearanceEditor.vue')
    expect(src).not.toContain('hda-app-preview:')
    expect(src).not.toContain('data-rsp-style-pane')
    w.unmount()
  })

  it('2. 参数页界面块就是真实节点本身（NodePagePanel embedded，真实 id），且全右栏只出现一次', () => {
    // 与应用模式 ui-DockNodePanel.vue 同一个组件、同一份 props 口径
    const dockSrc = readFileSync(path.join(ROOT, 'src/ui-DockNodePanel.vue'), 'utf8')
    expect(dockSrc).toContain('<NodePagePanel v-if="node" :node="node" embedded />')

    const w = mountPanel()
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    const np = w.findComponent(NodePagePanel)
    expect(np.props('node')?.id).toBe('hda_ctl_1')
    expect(np.props('node')?.type).toBe('canonical::composer::1')
    expect(np.props('embedded')).toBe(true)
    expect(String(np.props('node')?.id).startsWith('hda-app-preview:')).toBe(false)
    w.unmount()
  })

  it('3. HDA 蓝图的真实 HoudiniParamEditor 不被预览吞掉；改参数写回真实节点 id（不碰假 controlLayout/controlStage）', async () => {
    const w = mountPanel(hdaNode({ controlLayout: [{ id: 'x', typeId: 'x', slot: 'stage', order: 0, span: 4, props: {} }] }))
    const ed = w.findComponent(HoudiniParamEditor)
    expect(ed.exists()).toBe(true)
    ed.vm.$emit('set', 'placeholder', '改后的真实占位')
    await w.vm.$nextTick()
    const wEmit = w.emitted('update-widget') || []
    expect(wEmit[wEmit.length - 1]).toEqual(['hda_ctl_1', 'placeholder', '改后的真实占位'])
    // 绝不因假舞台/预览写出 controlLayout 或 controlStage
    const meta = (w.emitted('update-node-meta') || []) as any[]
    expect(meta.some((m) => 'controlLayout' in (m[1] || {}) || 'controlStage' in (m[1] || {}))).toBe(false)
    w.unmount()
  })

  it('4. 旧图里残留的 controlLayout / controlStage 不触发假舞台渲染，也不在挂载时污染写回', () => {
    const w = mountPanel(hdaNode({
      controlLayout: [{ id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'top', order: 0, span: 2, props: {} }],
      controlStage: { scale: 1.4, guide: true, grid: { cols: 4, rows: 4, gap: 12, margin: 16, snap: false } },
    }))
    expect(w.find('[data-hs-stage]').exists()).toBe(false)
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(true)
    expect(w.emitted('update-node-meta')).toBeUndefined()
    w.unmount()
  })

  it('5. 已有 controlParts 经真实节点原样进界面区（不拷丢字段、不另起假节点），不再显示零件舞台面板', () => {
    const parts = [{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 10, y: -4 }]
    const w = mountPanel(hdaNode({ controlParts: parts }))
    expect(w.findComponent(NodePagePanel).props('node')?.data?.controlParts).toEqual(parts)
    expect(w.find('[data-rsp-part-params]').exists()).toBe(false)
    expect(w.find('[data-rsp-control-params]').exists()).toBe(false)
    w.unmount()
  })
})

describe('参数页统一与蓝图主体回落', () => {
  it('6. 下钻蓝图内未选内部节点时，真实界面区回落到蓝图容器真身', () => {
    const container = hdaNode({ subgraph: { name: 'bp', inputs: [], outputs: [], nodes: [], links: [] } })
    const inner = { id: 'inner_1', type: 'core.log.append', selected: false, data: { widgetValues: { message: '内部日志' } } }
    const w = mountPanel(container, { nodes: [inner], blueprintSelf: { node: container, appPreview: preview } })
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('hda_ctl_1')
    expect(w.text()).toContain('蓝图属性')
    expect(w.text()).not.toContain('inner_1')
    w.unmount()
  })

  it('7. 选中内部节点时只显示该内部节点参数，不挂 HDA 真实界面块', () => {
    const container = hdaNode()
    const inner = { id: 'inner_1', type: 'core.log.append', selected: true, data: { widgetValues: { message: '内部日志' } } }
    const w = mountPanel(container, { nodes: [inner], blueprintSelf: { node: container, appPreview: preview } })
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(false)
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.text()).not.toContain('wb_list_1')
    w.unmount()
  })

  it('8. 信息页不再重复挂第二份节点内容预览（参数页已直接呈现真实界面）', async () => {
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
