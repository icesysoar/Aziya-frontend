// @vitest-environment jsdom
// hda-blueprint-views.test.ts — HDA blueprint dual views ('graph' | 'stack') regression skeleton (RED)
// Naming contract: hdaCanvasView / setHdaCanvasView on useSubgraphNavigation; `canvasView` is forbidden.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h, ref } from 'vue'
import { mount } from '@vue/test-utils'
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

function hdaNode(id = 'wb_list_1', subgraphId = 'h6_session_list') {
  const sub = h6SessionListSubgraph()
  if (subgraphId !== 'h6_session_list') sub.id = subgraphId
  return {
    id, type: 'canonical::session-list::1',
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

/** Dynamic access keeps RED phase typecheck at 0; failure reason is purely "功能未实现". */
function viewOf(vm: any): 'graph' | 'stack' {
  const state = vm?.hdaCanvasView
  if (!state || typeof state !== 'object' || !('value' in state)) {
    throw new Error('功能未实现：useSubgraphNavigation 未导出 hdaCanvasView')
  }
  return state.value as 'graph' | 'stack'
}
function setView(vm: any, view: 'graph' | 'stack'): void {
  const setter = vm?.setHdaCanvasView
  if (typeof setter !== 'function') {
    throw new Error('功能未实现：useSubgraphNavigation 未导出 setHdaCanvasView')
  }
  setter(view)
}
function leftAllowedLine(): string {
  return read('src/node-canvas-panel.ts').split(/\r?\n/).find((l) => l.includes('allowedNodeTypes:')) || ''
}

let disposeAppearance: (() => void) | null = null
beforeEach(() => {
  setActivePinia(createPinia())
  try { localStorage.removeItem('aziya.hda-canvas-view.v1') } catch { /* 无存储环境 */ }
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

describe('HDA blueprint graph/stack views (a-e)', () => {
  it('a. entering HDA defaults to graph view (np-canvas wiring graph), not stack', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(s.vm.inHdaBlueprint.value).toBe(true)
    expect(s.vm.moduleChain.value?.modules).toHaveLength(5)
    expect(viewOf(s.vm)).toBe('graph')
  })

  it('b. stack/graph/stack round-trip keeps the same moduleChain data', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(viewOf(s.vm)).toBe('graph')

    setView(s.vm, 'stack')
    expect(viewOf(s.vm)).toBe('stack')
    const snapshot = JSON.parse(JSON.stringify(s.vm.moduleChain.value))
    expect(snapshot?.modules?.length).toBe(5)

    setView(s.vm, 'graph')
    expect(viewOf(s.vm)).toBe('graph')
    setView(s.vm, 'stack')
    expect(viewOf(s.vm)).toBe('stack')
    expect(JSON.parse(JSON.stringify(s.vm.moduleChain.value))).toEqual(snapshot)
  })

  it('c. left-library filter applies only to stack view; graph view keeps full node library', async () => {
    const hda = hdaNode()
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(viewOf(s.vm)).toBe('graph')

    // Canvas contract: allowedNodeTypes must be gated by hdaCanvasView, no longer by inHdaBlueprint alone.
    const panel = read('src/node-canvas-panel.ts')
    const leftPass = leftAllowedLine()
    expect(panel).toContain('hdaCanvasView')
    expect(leftPass).not.toMatch(/inHdaBlueprint\.value\s*\?/)

    const usable = (s.vm as any).usableModules().map((m: any) => m.id) as string[]
    expect(usable.length).toBeGreaterThan(0)
    const byCategory = { 通用: ['fn.add', 'fn.second', 'demo.extra'] }
    const nodeDefs = {
      'fn.add': { display_name: '加' },
      'fn.second': { display_name: '次' },
      'demo.extra': { display_name: '额外' },
    }
    // graph 档：allowedNodeTypes 为 undefined ⇒ 完整节点库
    const full = mount(NodeLibraryPanel, { props: { byCategory, nodeDefs, onDragStart: () => {}, allowedNodeTypes: undefined } })
    expect(full.text()).toContain('demo.extra')
    full.unmount()
    // stack 档：allowedNodeTypes = usableModules ids ⇒ 仅留可用模块
    const filtered = mount(NodeLibraryPanel, { props: { byCategory, nodeDefs, onDragStart: () => {}, allowedNodeTypes: usable } })
    expect(filtered.text()).toContain('fn.add')
    expect(filtered.text()).not.toContain('demo.extra')
    filtered.unmount()

    setView(s.vm, 'stack')
    expect(viewOf(s.vm)).toBe('stack')
    expect((s.vm as any).usableModules().map((m: any) => m.id)).toEqual(usable)
  })

  it('d. non-blueprint graph stays unchanged: graph view, no moduleChain, no left filter', () => {
    const s = setup([{ id: 'n1', type: 'demo.node', data: { label: '普通' } }])
    expect(s.vm.inHdaBlueprint.value).toBe(false)
    expect(viewOf(s.vm)).toBe('graph')
    expect(s.vm.moduleChain.value).toBeNull()
    expect((s.vm as any).usableModules()).toEqual([])
    expect(leftAllowedLine()).toContain(': null')
  })

  it('e. view is remembered per container: A stack -> exit -> B graph -> exit -> A stack', async () => {
    const a = hdaNode('wb_list_a', 'h6_session_list_a')
    const b = hdaNode('wb_list_b', 'h6_session_list_b')
    const s = setup([a, b])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(a))
    expect(viewOf(s.vm)).toBe('graph')
    setView(s.vm, 'stack')
    expect(viewOf(s.vm)).toBe('stack')
    s.vm.exitSubgraphFromEvent()

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(b))
    expect(viewOf(s.vm)).toBe('graph')
    s.vm.exitSubgraphFromEvent()

    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(a))
    expect(viewOf(s.vm)).toBe('stack')
  })
})
