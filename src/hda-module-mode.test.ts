// @vitest-environment jsdom
// hda-module-mode.test.ts — T04/T05/T06 module mode toggle, auto-wire, preview, panes and guard
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import HdaModuleMode from './ui-HdaModuleMode.vue'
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

describe('T04 module mode entry and roundtrip', () => {
  it('1. only enters inside an HDA blueprint and exposes module chain + preview', async () => {
    const plain = setup([{ id: 'n1', type: 'demo.node', data: { label: '普通' } }])
    expect(plain.vm.inHdaBlueprint.value).toBe(false)
    expect(plain.vm.enterModuleMode()).toBe(false)

    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(s.vm.inHdaBlueprint.value).toBe(true)
    expect(s.vm.enterModuleMode()).toBe(true)
    expect(s.vm.moduleMode.value).toBe(true)
    expect(s.vm.moduleChain.value?.modules).toHaveLength(5)
    expect(s.vm.moduleChain.value?.modules.every((m) => m.autoProvided)).toBe(true)
    expect(s.vm.modulePreview.value?.ok).toBe(true)
    expect(s.vm.modulePreview.value?.shape).toBe('tabbed_left')
  })

  it('2. switching canvas/module without edits keeps nodes, links and params unchanged', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    const before = JSON.parse(JSON.stringify(hda.data.subgraph))
    s.vm.enterModuleMode()
    s.vm.exitModuleMode()
    expect(s.vm.moduleMode.value).toBe(false)
    s.vm.exitSubgraphFromEvent()
    const after = (s.nodes.value as any[]).find((n) => n.id === 'wb_list_1')?.data?.subgraph
    expect(after.nodes).toHaveLength(before.nodes.length)
    const edgeSig = (links: any[]) => links.map((l) => ({ source: l.source, target: l.target, sourceHandle: l.sourceHandle, targetHandle: l.targetHandle }))
    expect(edgeSig(after.links)).toEqual(edgeSig(before.links))
    expect(after.paramInterface).toEqual(before.paramInterface)
    expect(after.outputs).toEqual(before.outputs)
  })

  it('3. exiting the blueprint resets module mode state', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.enterModuleMode()
    s.vm.exitSubgraphFromEvent()
    expect(s.vm.moduleMode.value).toBe(false)
    expect(s.vm.moduleChain.value).toBeNull()
    expect(s.nodes.value.map((n: any) => n.id)).toEqual(['wb_list_1'])
  })

  it('4. html guards: breadcrumb toggle exists, canvas hides flow/panes in module mode', () => {
    const panel = read('src/node-canvas-panel.ts')
    expect(panel).toContain('data-hda-mode-switch')
    expect(panel).toContain('画布（普通节点）')
    expect(panel).toContain('模块模式')
    expect(panel).toContain('(moduleMode.value && moduleChain.value)')
    expect(panel).toContain('showLeftPanel.value && !appCanvasActive.value && !moduleMode.value')
    expect(panel).toContain('showRightPanel.value && !appCanvasActive.value && !moduleMode.value')
  })
})

describe('T05 module mode operations and three panes', () => {
  it('5. add module auto-wires, marks autoProvided, updates subgraph and preview', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.enterModuleMode()
    expect(s.vm.addModuleAt('fn.add', 1)).toBe(true)
    const chain = s.vm.moduleChain.value!
    expect(chain.modules).toHaveLength(6)
    expect(chain.modules[1].autoProvided).toBe(true)
    expect(chain.links.some((l) => l.target === chain.modules[1].id)).toBe(true)
    expect(s.vm.moduleIssues.value).toEqual([])
    s.vm.exitSubgraphFromEvent()
    const kept = (s.nodes.value as any[])[0].data.subgraph
    expect(kept.nodes).toHaveLength(6)
    expect(kept.nodes.some((n: any) => n.data?.autoProvided === true)).toBe(true)
  })

  it('6. reorder and remove keep chain valid and reconnect links', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.enterModuleMode()
    expect(s.vm.addModuleAt('fn.add', 1)).toBe(true)
    expect(s.vm.addModuleAt('fn.second', 2)).toBe(true)
    expect(s.vm.moveModuleTo(2, 0)).toBe(true)
    const chain = s.vm.moduleChain.value!
    expect(chain.modules[0].moduleId).toBe('fn.second')
    expect(chain.links.map((l) => [l.source, l.target])).toEqual(chain.modules.slice(0, -1).map((m, i) => [m.id, chain.modules[i + 1].id]))
    const removeId = chain.modules[1].id
    expect(s.vm.removeModuleById(removeId)).toBe(true)
    expect(s.vm.moduleChain.value!.modules.some((m) => m.id === removeId)).toBe(false)
    expect(s.vm.moduleIssues.value).toEqual([])
  })

  it('7. selecting one of the 5 appearance sets updates preview and host preset', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.enterModuleMode()
    expect(s.vm.selectHdaAppearance('workbuddy')).toBe(true)
    expect(s.vm.modulePreview.value?.shape).toBe('squared')
    expect(s.vm.modulePreview.value?.label).toBe('WorkBuddy 会话')
    expect(s.vm.modulePreview.value?.skin).toBe('spacious')
    s.vm.exitSubgraphFromEvent()
    const container = (s.nodes.value as any[])[0]
    expect(container.data.h6PresetId).toBe('workbuddy')
    expect(container.data.subgraph.appearanceId).toBe('appearance:workbuddy')
  })

  it('8. three-pane component renders only usable modules, preview, and emits operations', async () => {
    const chain = {
      modules: [{ id: 'in', moduleId: 'core.input.collect', type: 'core.input.collect', title: '输入收集', autoProvided: true, widgetValues: {}, data: {} }],
      links: [], extra: {}, hostType: 'canonical::session-list::1', appearanceId: 'workbuddy',
    }
    const modules: any[] = [
      fnSpec('fn.add'),
      fnSpec('fn.bad', { inputs: [{ name: 'IN', type: 'NO_SUCH_PORT', required: false }] }),
      { id: 'appearance:workbuddy', kind: 'appearance', title: 'WorkBuddy', presetId: 'workbuddy', skin: 'spacious' },
    ]
    const preview = { ok: true, issues: [], shape: 'squared', label: 'WorkBuddy 会话', skin: 'spacious', parmInterface: { order: ['search'] }, parms: [{ key: 'search', label: '搜索' } as any] }
    const w = mount(HdaModuleMode, { props: { chain, modules, preview, issues: [] } })
    const panes = w.findAll('[data-hda-module-pane]').map((el) => el.attributes('data-hda-module-pane'))
    expect(panes).toEqual(['available', 'stack', 'preview'])
    expect(w.find('[data-hda-module-item="fn.add"]').exists()).toBe(true)
    expect(w.find('[data-hda-module-item="fn.bad"]').exists()).toBe(false)
    expect(w.find('[data-hda-module-item="appearance:workbuddy"]').exists()).toBe(false)
    expect(w.find('[data-hda-preview-shape]').text()).toBe('squared')
    await w.find('[data-hda-module-add="fn.add"]').trigger('click')
    expect(w.emitted('add-module')?.at(-1)).toEqual(['fn.add', 1])
    await w.find('[data-hda-module-remove="in"]').trigger('click')
    expect(w.emitted('remove-module')?.at(-1)).toEqual(['in'])
    await w.find('[data-appearance-choice="workbuddy"]').trigger('click')
    expect(w.emitted('select-appearance')?.at(-1)).toEqual(['workbuddy'])
    w.unmount()
  })

  it('9. component drag/drop emits add at index and move from/to', async () => {
    const chain = {
      modules: [
        { id: 'a', moduleId: 'fn.add', type: 'fn.add', title: 'A', autoProvided: true, widgetValues: {}, data: {} },
        { id: 'b', moduleId: 'fn.second', type: 'fn.second', title: 'B', autoProvided: true, widgetValues: {}, data: {} },
      ],
      links: [], extra: {},
    }
    const modules = [fnSpec('fn.add'), fnSpec('fn.second'), fnSpec('fn.third')] as any[]
    const w = mount(HdaModuleMode, { props: { chain, modules, preview: { ok: true, issues: [], shape: 'rect', label: 'x', skin: 'standard' }, issues: [] } })
    const dataTransfer = { data: '', setData(_k: string, v: string) { this.data = v }, getData() { return this.data }, effectAllowed: '' }
    await w.find('[data-hda-module-item="fn.third"]').trigger('dragstart', { dataTransfer })
    await w.find('[data-hda-module-row="b"]').trigger('drop', { dataTransfer })
    expect(w.emitted('add-module')?.at(-1)).toEqual(['fn.third', 1])
    await w.find('[data-hda-module-row="b"]').trigger('dragstart', { dataTransfer })
    await w.find('[data-hda-module-row="a"]').trigger('drop', { dataTransfer })
    expect(w.emitted('move-module')?.at(-1)).toEqual([1, 0])
    w.unmount()
  })
})

describe('T06 unavailable-node guard', () => {
  it('10. unusable port module stays out of usable list and source guards exist', () => {
    const panel = read('src/node-canvas-panel.ts')
    expect(panel).toContain('ui-HdaModuleMode.vue')
    const css = read('src/node-alpha-node-layout-fix.css')
    expect(css).toContain('.hda-module-mode')
    expect(css).not.toMatch(/\.hda-module-mode[^{}]*\{[^{}]*#[0-9a-fA-F]{3,8}/)
  })
})
