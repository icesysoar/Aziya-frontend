// @vitest-environment jsdom
/**
 * 守卫（真应用布局舞台）：右栏「参数」页恢复舞台，但舞台 = ui.appLayout 同源布局 + 图内真实节点对象。
 * - 不再合成 hda-app-preview: 假 id、不再写 controlLayout/controlStage 假槽位；
 * - 舞台模块矩形由 appLayout branch size 权重决定，调整分隔条写回 ui.appLayout；
 * - 选中舞台模块时下方参数编辑器改该真实节点的参数（update-widget 真实 id）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import AppLayoutStage from './ui-AppLayoutStage.vue'
import { NodePagePanel } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'
import { useUiStore } from './ui-store.ts'
import { buildInitialStageLayout, computeStageGeometry } from './hda-app-stage-model.ts'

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
  const ui = useUiStore()
  const pool = (extra.nodes as any[]) || [node]
  const { appLayout, ...restExtra } = extra
  ui.setAppLayout((appLayout !== undefined ? appLayout : buildInitialStageLayout(pool)) as any)
  return mount(RightPanel, {
    props: {
      nodes: pool,
      nodeDefs: {},
      panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
      ...restExtra,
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
  try { localStorage.clear() } catch { /* ignore */ }
})

describe('参数页真应用布局舞台：同源 ui.appLayout + 真实节点，无假预览', () => {
  it('1. 页签为 参数/信息/设置；参数页默认挂单蓝图板块 DIY 舞台，整体布局二级切换挂真 appLayout 舞台', async () => {
    const w = mountPanel()
    expect(w.findAll('.rsp-tab').map((b) => b.text())).toEqual(['参数', 'DIY', '信息', '设置'])
    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.find('[data-rsp-blueprint-stage]').exists()).toBe(true)
    expect(w.find('[data-rsp-real-app-stage]').exists()).toBe(true)
    expect(w.findComponent(AppLayoutStage).exists()).toBe(false)
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    expect(w.findComponent(AppLayoutStage).exists()).toBe(true)
    expect(w.find('[data-rsp-style-pane]').exists()).toBe(false)
    expect(w.find('[data-hda-app-preview]').exists()).toBe(false)

    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).toContain("from './ui-AppLayoutStage.vue'")
    expect(src).not.toContain('ui-HdaStage.vue')
    expect(src).not.toContain('ui-AppearanceStudio.vue')
    expect(src).not.toContain('ui-BlockAppearanceEditor.vue')
    expect(src).not.toContain('hda-app-preview:')
    expect(src).not.toContain('controlLayout:')
    w.unmount()
  })

  it('2. 默认舞台只放对应蓝图板块；切整体布局后模块为图内真实节点（真实 id、真数据）', async () => {
    const a = { id: 'mod_a', type: 'canonical::composer::1', selected: false, data: { title: '模块A', widgetValues: { placeholder: 'A' } } }
    const b = { id: 'mod_b', type: 'canonical::composer::1', selected: false, data: { title: '模块B', widgetValues: { placeholder: 'B' } } }
    const container = hdaNode({ title: '蓝图容器' })
    const layout = buildInitialStageLayout([a, b])
    const w = mountPanel(container, { nodes: [a, b, container], appLayout: layout })
    expect(w.findComponent(AppLayoutStage).exists()).toBe(false)
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    const stage = w.findComponent(AppLayoutStage)
    expect(stage.exists()).toBe(true)
    const nps = w.findAllComponents(NodePagePanel)
    expect(nps.length).toBe(2)
    const ids = nps.map((np) => np.props('node')?.id).sort()
    expect(ids).toEqual(['mod_a', 'mod_b'])
    for (const np of nps) {
      expect(np.props('embedded')).toBe(true)
      expect(String(np.props('node')?.id).startsWith('hda-app-preview:')).toBe(false)
    }
    expect(computeStageGeometry(useUiStore().appLayout).leaves).toHaveLength(2)
    w.unmount()
  })

  it('3. 舞台选中模块后参数编辑器写回该真实节点 id，且绝不写 controlLayout/controlStage', async () => {
    const mod = { id: 'mod_real_9', type: 'canonical::composer::1', selected: false, data: { title: '真实模块', widgetValues: { placeholder: '旧值' } } }
    const container = hdaNode()
    const w = mountPanel(container, { nodes: [mod, container], appLayout: buildInitialStageLayout([mod]) })
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    await w.find('[data-als-leaf]').trigger('click')
    await w.vm.$nextTick()
    expect(w.find('[data-rsp-stage-module-params]').exists()).toBe(true)
    const editors = w.findAllComponents(HoudiniParamEditor)
    expect(editors).toHaveLength(1)
    editors[0].vm.$emit('set', 'placeholder', '舞台改后的参数')
    await w.vm.$nextTick()
    const emits = (w.emitted('update-widget') || []) as any[]
    expect(emits.at(-1)).toEqual(['mod_real_9', 'placeholder', '舞台改后的参数'])
    const meta = (w.emitted('update-node-meta') || []) as any[]
    expect(meta.some((m) => 'controlLayout' in (m[1] || {}) || 'controlStage' in (m[1] || {}))).toBe(false)
    w.unmount()
  })

  it('4. 旧图残留的 controlLayout 不决定舞台位置；舞台矩形只认 appLayout 的 branch size', async () => {
    const container = hdaNode({
      controlLayout: [{ id: 'x', typeId: 'x', slot: 'bottom', order: 0, span: 1, props: {} }],
      controlStage: { scale: 1.4, guide: true },
    })
    const layout = buildInitialStageLayout([container], { width: 1000, height: 700 })
    const w = mountPanel(container, { appLayout: layout })
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    const leaf = w.find('[data-als-leaf]')
    expect(leaf.attributes('data-rect-w')).toBe('1000')
    expect(leaf.attributes('data-rect-h')).toBe('700')
    expect(w.emitted('update-node-meta')).toBeUndefined()
    w.unmount()
  })

  it('5. 真实节点的 controlParts 原样随真实节点对象进舞台模块，不另起零件面板', () => {
    const parts = [{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 10, y: -4 }]
    const w = mountPanel(hdaNode({ controlParts: parts }))
    expect(w.findComponent(NodePagePanel).props('node')?.data?.controlParts).toEqual(parts)
    expect(w.find('[data-rsp-part-params]').exists()).toBe(false)
    w.unmount()
  })

  it('6. 下钻蓝图未选内部节点时，舞台按 appLayout 渲染蓝图容器真身', () => {
    const container = hdaNode({ subgraph: { name: 'bp', inputs: [], outputs: [], nodes: [], links: [] } })
    const inner = { id: 'inner_1', type: 'core.log.append', selected: false, data: { widgetValues: { message: '内部日志' } } }
    const w = mountPanel(container, { nodes: [inner], appLayout: buildInitialStageLayout([container]) })
    expect(w.text()).toContain('蓝图属性')
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('hda_ctl_1')
    w.unmount()
  })

  it('7. 选中内部普通节点时只显示该内部节点参数，不挂蓝图舞台', () => {
    const container = hdaNode()
    const inner = { id: 'inner_1', type: 'core.log.append', selected: true, data: { widgetValues: { message: '内部日志' } } }
    const w = mountPanel(container, { nodes: [inner], appLayout: buildInitialStageLayout([inner]) })
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.find('[data-rsp-real-app-stage]').exists()).toBe(false)
    expect(w.text()).not.toContain('蓝图属性')
    w.unmount()
  })

  it('8. 切到信息页时舞台退场且不重复挂节点内容预览', async () => {
    const w = mountPanel()
    await w.findAll('.rsp-tab').find((b) => b.text() === '信息')!.trigger('click')
    expect(w.find('.rsp-tab.is-on').text()).toBe('信息')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.find('.rsp-nodeview').exists()).toBe(false)
    expect(w.find('.rsp-info-table').exists()).toBe(true)
    w.unmount()
  })

  it('9. ui.appLayout 为空时：默认蓝图舞台仍可用；切应用整体布局给空态与初始化按钮，点击后用真实节点生成 appLayout', async () => {
    const ui = useUiStore()
    const realNode = hdaNode({ subgraph: { name: 'bp', inputs: [], outputs: [], nodes: [], links: [] } })
    const w = mount(RightPanel, {
      props: {
        nodes: [realNode],
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: realNode, appPreview: preview },
      },
      attachTo: document.body,
    })
    expect(ui.appLayout).toBeNull()
    expect(w.find('[data-rsp-blueprint-stage]').exists()).toBe(true)
    expect(w.find('[data-bds-canvas]').attributes('data-diy-scope')).toBe('hda_ctl_1')
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    expect(w.find('[data-als-empty]').exists()).toBe(true)
    await w.find('[data-als-init]').trigger('click')
    expect(ui.appLayout).toBeTruthy()
    expect(w.find('[data-als-empty]').exists()).toBe(false)
    expect(w.findAllComponents(NodePagePanel).length).toBeGreaterThan(0)
    w.unmount()
  })
})
