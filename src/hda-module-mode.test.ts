// @vitest-environment jsdom
// hda-module-mode.test.ts — HDA blueprint: canvas stack replacement + filtered left + single app appearance right
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import HdaModuleStack from './ui-HdaModuleStack.vue'
import RightPanel from './ui-RightPanel.vue'
import { NodePagePanel } from './node-content.ts'
import NodeLibraryPanel from './ui-NodeLibraryPanel.vue'
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts'
import { clearModuleSpecs, registerModuleSpec, type ModuleSpec } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import { h6SessionListSubgraph, H6_SESSION_LIST_APPEARANCE } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'

const ROOT = path.join(__dirname, '..')
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

function setup(topNodes: any[], topEdges: any[] = []) {
  const nodes = ref<any[]>(JSON.parse(JSON.stringify(topNodes)))
  const edges = ref<any[]>(JSON.parse(JSON.stringify(topEdges)))
  const workflowName = ref('workbuddy')
  const statuses: string[] = []
  const vm = useSubgraphNavigation({
    nodes, edges, workflowName,
    batchUpdate: (fn: () => void) => fn(),
    setStatus: (t: string) => statuses.push(t),
  })
  return { vm, nodes, edges, workflowName, statuses }
}

function hdaNode() {
  const sub = h6SessionListSubgraph()
  return {
    id: 'wb_list_1', type: 'canonical::session-list::1',
    data: { title: '对话列表', subgraph: sub, widgetValues: { title: '对话列表' }, inputs: sub.inputs, outputs: sub.outputs },
  }
}

const fnSpec = (id: string, over: Partial<ModuleSpec> = {}): ModuleSpec => ({
  id, kind: 'function', title: id,
  inputs: [{ name: 'INPUT', type: 'STRING', required: false }],
  outputs: [{ name: 'OUT', type: 'STRING' }],
  defaults: { value: id },
  ...over,
})

let disposeAppearance: (() => void) | null = null
beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.removeItem('aziya.hda-canvas-view.v1')
  clearModuleSpecs()
  registerModuleSpec(fnSpec('fn.add'))
  registerModuleSpec(fnSpec('fn.second'))
  for (const mod of H6_APPEARANCE_MODULES) registerModuleSpec(mod)
  deleteDisposers()
  disposeAppearance = registerNodeAppearance('canonical::session-list::1', H6_SESSION_LIST_APPEARANCE)
})
afterEach(() => {
  clearModuleSpecs()
  deleteDisposers()
  document.body.innerHTML = ''
})
function deleteDisposers() {
  if (disposeAppearance) { disposeAppearance(); disposeAppearance = null }
}

describe('HDA blueprint auto module stack', () => {
  it('1. entering HDA activates module stack and single-slot app preview automatically', async () => {
    const plain = setup([{ id: 'n1', type: 'demo.node', data: { label: '普通' } }])
    expect(plain.vm.inHdaBlueprint.value).toBe(false)
    expect(plain.vm.moduleChain.value).toBeNull()

    const s = setup([hdaNode()])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hdaNode()))
    expect(s.vm.inHdaBlueprint.value).toBe(true)
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    expect(s.vm.moduleMode.value).toBe(false)
    expect(s.vm.moduleChain.value?.modules).toHaveLength(5)
    expect(s.vm.moduleChain.value?.modules.every((m) => m.autoProvided)).toBe(true)
    expect(s.vm.modulePreview.value?.ok).toBe(true)
    expect(s.vm.modulePreview.value?.blocks).toHaveLength(1)
    expect(s.vm.modulePreview.value?.blocks[0].type).toBe('canonical::session-list::1')
    const chain = s.vm.moduleChain.value
    s.vm.setHdaCanvasView('stack')
    expect(s.vm.hdaCanvasView.value).toBe('stack')
    expect(s.vm.moduleChain.value).toBe(chain)
    expect(s.vm.modulePreview.value?.blocks[0].type).toBe('canonical::session-list::1')
    s.vm.setHdaCanvasView('bogus' as any)
    expect(s.vm.hdaCanvasView.value).toBe('graph')
  })

  it('2. entering and exiting without edits keeps nodes, links and params unchanged', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    const before = JSON.parse(JSON.stringify(hda.data.subgraph))
    s.vm.exitSubgraphFromEvent()
    const after = (s.nodes.value as any[]).find((n) => n.id === 'wb_list_1')?.data?.subgraph
    expect(after.nodes).toHaveLength(before.nodes.length)
    const edgeSig = (links: any[]) => links.map((l) => ({ source: l.source, target: l.target, sourceHandle: l.sourceHandle, targetHandle: l.targetHandle }))
    expect(edgeSig(after.links)).toEqual(edgeSig(before.links))
    expect(after.paramInterface).toEqual(before.paramInterface)
    expect(after.outputs).toEqual(before.outputs)
    expect(s.vm.moduleChain.value).toBeNull()
    expect(s.vm.modulePreview.value).toBeNull()
  })

  it('3. add module auto-wires, reorders, removes and writes back to the same subgraph', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(s.vm.addModuleAt('fn.add', 1)).toBe(true)
    let chain = s.vm.moduleChain.value!
    expect(chain.modules).toHaveLength(6)
    expect(chain.modules[1].autoProvided).toBe(true)
    expect(chain.links.some((l) => l.target === chain.modules[1].id)).toBe(true)
    expect(s.vm.addModuleAt('fn.second', 2)).toBe(true)
    expect(s.vm.moveModuleTo(2, 0)).toBe(true)
    chain = s.vm.moduleChain.value!
    expect(chain.modules[0].moduleId).toBe('fn.second')
    expect(chain.links.map((l) => [l.source, l.target])).toEqual(chain.modules.slice(0, -1).map((m, i) => [m.id, chain.modules[i + 1].id]))
    const removeId = chain.modules[1].id
    expect(s.vm.removeModuleById(removeId)).toBe(true)
    expect(s.vm.moduleChain.value!.modules.some((m) => m.id === removeId)).toBe(false)
    expect(s.vm.moduleIssues.value).toEqual([])
    s.vm.exitSubgraphFromEvent()
    const kept = (s.nodes.value as any[])[0].data.subgraph
    expect(kept.nodes).toHaveLength(6)
    expect(kept.nodes.some((n: any) => n.data?.autoProvided === true)).toBe(true)
  })

  it('4. 容器节点预设标记驱动模块预览单块与标签（整套切换菜单已撤，只读标记）', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'workbuddy'
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    // workbuddy 预设已退役（只剩中性底子）：预览回落到唯一在册的 neutral 模块，
    // 标签走该模块 session-list 目标的默认标签（presets 表里没有 neutral 条目 → default）
    expect(s.vm.modulePreview.value?.presetId).toBe('neutral')
    expect(s.vm.modulePreview.value?.blocks).toHaveLength(1)
    expect(s.vm.modulePreview.value?.blocks[0].label).toBe('会话列表')
    s.vm.exitSubgraphFromEvent()
    const container = (s.nodes.value as any[])[0]
    expect(container.data.h6PresetId).toBe('workbuddy')
  })

  it('5. shell guards: no separate module-mode switch, left/right sidebars stay, preview lands in right panel', () => {
    const panel = read('src/node-canvas-panel.ts')
    expect(panel).not.toContain('data-hda-mode-switch')
    expect(panel).not.toContain('画布（普通节点）')
    expect(panel).not.toContain('ui-HdaModuleMode.vue')
    expect(panel).toContain('ui-HdaModuleStack.vue')
    expect(panel).toContain('showLeftPanel.value && !appCanvasActive.value')
    expect(panel).toContain('showRightPanel.value && !appCanvasActive.value')
    expect(panel).toContain('blueprintSelf: blueprintSelf.value')
    expect(panel).toContain('appPreview: blueprintSelf.value?.appPreview ?? modulePreview.value')
    expect(panel).toContain('allowedNodeTypes:')
    const right = read('src/ui-RightPanel.vue')
    expect(right).not.toContain("from './ui-HdaStage.vue'")
    expect(right).toContain('data-rsp-real-app-stage')
    expect(right).toContain('ui-AppLayoutStage.vue')
    expect(right).not.toContain('hda-app-preview:')
    expect(right).not.toContain('<NodePagePanel :node="subjectNode" embedded />')
    expect(right).not.toContain('ui-AppearanceStudio.vue')
    expect(right).not.toContain('data-hda-app-preview')
    const left = read('src/ui-NodeLibraryPanel.vue')
    expect(left).toContain('allowedNodeTypes')
    const css = read('src/node-alpha-node-layout-fix.css')
    expect(css).toContain('.hda-module-stack')
    expect(css).not.toMatch(/\.hda-module-stack[^{}]*\{[^{}]*#[0-9a-fA-F]{3,8}/)
  })

  it('9. canvas view memory is per container id, sanitized and persisted, and never leaks across containers', async () => {
    const a = { ...hdaNode(), id: 'hda_a' }
    const b = { ...hdaNode(), id: 'hda_b' }
    const s = setup([a, b])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')

    s.vm.setHdaCanvasView('stack')
    expect(s.vm.hdaCanvasView.value).toBe('graph')

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(a))
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    s.vm.setHdaCanvasView('stack')
    expect(s.vm.hdaCanvasView.value).toBe('stack')
    expect(JSON.parse(localStorage.getItem('aziya.hda-canvas-view.v1')!)).toEqual({ hda_a: 'stack' })
    const chainA = s.vm.moduleChain.value

    s.vm.exitSubgraphFromEvent()
    expect(s.vm.moduleChain.value).toBeNull()
    expect(s.vm.moduleMode.value).toBe(false)
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    expect(JSON.parse(localStorage.getItem('aziya.hda-canvas-view.v1')!)).toEqual({ hda_a: 'stack' })

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(b))
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    expect(s.vm.moduleChain.value?.modules).toHaveLength(5)
    s.vm.setHdaCanvasView('invalid' as any)
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    s.vm.exitSubgraphFromEvent()

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(a))
    expect(s.vm.hdaCanvasView.value).toBe('stack')
    expect(s.vm.moduleChain.value?.modules).toHaveLength(chainA!.modules.length)
  })
})

describe('Three-pane placement', () => {
  it('6. middle canvas renders module stack only (no available list, no preview, no appearance choices)', async () => {
    const chain = {
      modules: [{ id: 'in', moduleId: 'fn.add', type: 'fn.add', title: '输入收集', autoProvided: true, widgetValues: {}, data: {} }],
      links: [], extra: {}, hostType: 'canonical::session-list::1', appearanceId: 'workbuddy',
    }
    const modules: any[] = [fnSpec('fn.add')]
    const w = mount(HdaModuleStack, { props: { chain, modules, issues: [] } })
    expect(w.find('[data-hda-module-pane="available"]').exists()).toBe(false)
    expect(w.find('[data-hda-module-pane="preview"]').exists()).toBe(false)
    expect(w.find('[data-hda-appearance-list]').exists()).toBe(false)
    expect(w.find('[data-hda-module-pane="stack"]').exists()).toBe(true)
    expect(w.find('[data-hda-module-row="in"]').exists()).toBe(true)
    await w.find('[data-hda-module-remove="in"]').trigger('click')
    expect(w.emitted('remove-module')?.at(-1)).toEqual(['in'])
    const dt = { data: '', setData(k: string, v: string) { if (k === 'application/alpha-node-type') this.data = v }, getData() { return this.data }, effectAllowed: '' }
    dt.setData('application/alpha-node-type', 'fn.add')
    await w.find('[data-hda-module-stack]').trigger('drop', { dataTransfer: dt })
    expect(w.emitted('add-module')?.at(-1)).toEqual(['fn.add', 1])
    w.unmount()
  })

  it('7. right panel default state shows real app-layout stage after init instead of 工作流概览', async () => {
    const renderAppBlock = (block: any, p: any) => h('div', { class: 'app-preview-mock', 'data-block': block.type }, p.node.data.h6PresetId)
    const real = hdaNode()
    const w = mount(RightPanel, {
      props: {
        nodes: [real], nodeDefs: {}, panelMode: 'node',
        blueprintSelf: {
          node: real,
          appPreview: {
            ok: true, issues: [], presetId: 'workbuddy',
            blocks: [{ type: 'canonical::composer::1', label: 'WorkBuddy 输入', presetId: 'workbuddy', widgetValues: {} }],
          },
        },
        renderAppBlock,
      },
    })
    expect(w.text()).not.toContain('工作流概览')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    // 默认「板块 DIY」直接渲染对应蓝图板块，不依赖 appLayout 是否已初始化
    expect(w.find('[data-rsp-blueprint-stage]').exists()).toBe(true)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('wb_list_1')
    // 切到「应用整体布局」且 appLayout 为空时给诚实空态与初始化按钮
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    expect(w.find('[data-als-empty]').exists()).toBe(true)
    await w.find('[data-als-init]').trigger('click')
    expect(w.findAllComponents(NodePagePanel).length).toBeGreaterThan(0)
    expect(w.findAll('.rsp-tab').map((e) => e.text().trim())).toEqual(['参数', 'DIY', '信息', '设置'])
    w.unmount()
  })

  it('8. left panel filters 全部节点 to allowedNodeTypes only', async () => {
    const byCategory = { 通用: ['core.input.collect', 'core.log.append', 'demo.other'] }
    const nodeDefs = {
      'core.input.collect': { display_name: '输入收集' },
      'core.log.append': { display_name: '日志追加' },
      'demo.other': { display_name: '其他' },
    }
    const w = mount(NodeLibraryPanel, {
      props: {
        byCategory, nodeDefs, onDragStart: () => {},
        allowedNodeTypes: ['core.input.collect', 'core.log.append'],
      },
    })
    await nextTick()
    expect(w.text()).toContain('core.input.collect')
    expect(w.text()).toContain('core.log.append')
    expect(w.text()).not.toContain('demo.other')
    expect(w.text()).not.toContain('快捷入口')
    w.unmount()
  })
})

describe('Blueprint self properties routing (A1-C3, F2)', () => {
  const renderAppBlock = (block: any, p: any) =>
    h('div', { class: 'app-preview-mock', 'data-block': block.type }, p.node.data.h6PresetId)
  const preview = {
    ok: true, issues: [], presetId: 'fifth',
    blocks: [{ type: 'canonical::session-list::1', label: '会话列表', presetId: 'fifth', widgetValues: {} }],
  }
  const tabLabels = (w: any) => w.findAll('.rsp-tab').map((e: any) => e.text().trim())
  const nodeDefs = {
    'canonical::session-list::1': { widgets: { title: { type: 'text', default: '' } } },
    'core.log.append': { widgets: { message: { type: 'text', default: '' } } },
  }

  it('A1-A3. outer selected HDA node exposes 参数/信息/设置 tabs with real app-layout stage', async () => {
    const hda = hdaNode()
    const { useUiStore } = await import('./ui-store.ts')
    const { buildInitialStageLayout } = await import('./hda-app-stage-model.ts')
    useUiStore().setAppLayout(buildInitialStageLayout([hda]))
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: preview },
        renderAppBlock,
      },
    })
    expect(tabLabels(w)).toEqual(['参数', 'DIY', '信息', '设置'])
    expect(w.find('.rsp-tab.is-on').text().trim()).toBe('参数')
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('wb_list_1')
    w.unmount()
  })

  it('B1-B3. inside blueprint with no internal selection shows 蓝图属性 and real app-layout stage', async () => {
    const hda = hdaNode()
    const inner = { id: 'inner_1', type: 'core.log.append', selected: false, data: { widgetValues: { message: '内部日志' } } }
    const { useUiStore } = await import('./ui-store.ts')
    const { buildInitialStageLayout } = await import('./hda-app-stage-model.ts')
    useUiStore().setAppLayout(buildInitialStageLayout([hda]))
    const w = mount(RightPanel, {
      props: {
        nodes: [inner], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: preview },
        renderAppBlock,
      },
    })
    expect(w.text()).not.toContain('工作流概览')
    expect(w.text()).toContain('蓝图属性')
    expect(tabLabels(w)).toEqual(['参数', 'DIY', '信息', '设置'])
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('wb_list_1')
    w.unmount()
  })

  it('C1-C2. selecting an internal node shows only that node params (no appearance tab)', () => {
    const hda = hdaNode()
    const inner = { id: 'inner_1', type: 'core.log.append', selected: true, data: { widgetValues: { message: '内部日志' } } }
    const w = mount(RightPanel, {
      props: {
        nodes: [inner], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: preview },
        renderAppBlock,
      },
    })
    // 通用 DIY 页签对所有节点开放：内部子节点同样可进自己的 DIY 舞台，但参数页本身仍只显该子节点参数、不挂外层舞台
    expect(tabLabels(w)).toEqual(['参数', 'DIY', '信息', '设置'])
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(false)
    expect(w.text()).toContain('inner_1')
    expect(w.text()).not.toContain('wb_list_1')
    w.unmount()
  })

  it('C3. clearing internal selection returns to 蓝图属性', async () => {
    const hda = hdaNode()
    const inner = { id: 'inner_1', type: 'core.log.append', selected: true, data: { widgetValues: { message: '内部日志' } } }
    const w = mount(RightPanel, {
      props: {
        nodes: [inner], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: preview },
        renderAppBlock,
      },
    })
    await w.setProps({ nodes: [{ ...inner, selected: false }] })
    expect(w.text()).toContain('蓝图属性')
    expect(tabLabels(w)).toEqual(['参数', 'DIY', '信息', '设置'])
    w.unmount()
  })

  it('F2. ordinary graph without blueprintSelf keeps 工作流概览 untouched', () => {
    const w = mount(RightPanel, {
      props: { nodes: [], nodeDefs: {}, panelMode: 'node' },
    })
    expect(w.text()).toContain('工作流概览')
    expect(tabLabels(w)).toEqual(['节点'])
    w.unmount()
  })

  it('F3. blueprintAppPreviewOf derives the same single-slot preview from outer and inner HDA node', async () => {
    const { blueprintAppPreviewOf } = await import('./hda-module-appearance-preview.ts')
    const hda = hdaNode()
    const outer = blueprintAppPreviewOf(hda)
    const inner = blueprintAppPreviewOf({ ...hda, id: 'inner_container', data: { ...hda.data } })
    expect(outer?.ok).toBe(true)
    expect(outer?.blocks).toHaveLength(1)
    expect(outer?.blocks[0].type).toBe('canonical::session-list::1')
    expect(inner?.blocks).toEqual(outer?.blocks)
    expect(blueprintAppPreviewOf({ id: 'plain', type: 'demo.node', data: {} })).toBeNull()
  })
})
