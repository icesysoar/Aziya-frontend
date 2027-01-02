// @vitest-environment jsdom
// T4 右栏外观预览区接入板块外观编辑器与写回同源：
// appPreviewOf / blueprintAppPreviewOf / modulePreview 携带 blockAppearance；
// RightPanel 参数页真实节点区把真实 node（含 blockAppearance）交给 NodePagePanel；Board 按描述符渲染并随写回重算；
// 外观预览区挂载 BlockAppearanceEditor，编辑经既有 update-node-meta 写回，不动 h6PresetId / h6Mix。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, h, defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { NodePagePanel } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'
import { useUiStore } from './ui-store.ts'
import { buildInitialStageLayout } from './hda-app-stage-model.ts'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import { nodeCapability } from './shell-package-runtime.ts'
import RightPanel from './ui-RightPanel.vue'
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts'
import { appPreviewOf, blueprintAppPreviewOf } from './hda-module-appearance-preview.ts'
import { chainFromSubgraph } from './hda-module-compose.ts'
import { clearModuleSpecs, registerModuleSpec } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import { register as registerCanonicalSync } from '../node-packages/h6-canonical-nodes/index.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import {
  h6SessionListSubgraph,
  h6ComposerSubgraph,
  H6_SESSION_LIST_APPEARANCE,
  H6_CONVERSATION_APPEARANCE,
  H6_COMPOSER_APPEARANCE,
  H6_CONTEXT_APPEARANCE,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]

function hdaNode(id = 'wb_list_1') {
  const sub = h6SessionListSubgraph()
  return {
    id, type: 'canonical::session-list::1',
    data: { title: '对话列表', subgraph: sub, widgetValues: { title: '对话列表' }, inputs: sub.inputs, outputs: sub.outputs },
  }
}

function hdaComposerNode(id = 'wb_composer_1') {
  const sub = h6ComposerSubgraph()
  return {
    id, type: 'canonical::composer::1',
    data: { title: '输入栏', subgraph: sub, widgetValues: { title: '输入栏' }, inputs: sub.inputs, outputs: sub.outputs },
  }
}

function setup(topNodes: any[]) {
  const nodes = ref<any[]>(JSON.parse(JSON.stringify(topNodes)))
  const edges = ref<any[]>([])
  const workflowName = ref('workbuddy')
  const vm = useSubgraphNavigation({
    nodes, edges, workflowName,
    batchUpdate: (fn: () => void) => fn(),
    setStatus: () => {},
  })
  return { vm, nodes, edges }
}

function createBoards() {
  return createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode() {},
  } as never) as Record<string, any>
}

const noopRenderAppBlock = () => h('div', { class: 'app-preview-mock' })

let disposers: Array<() => void> = []
beforeEach(() => {
  setActivePinia(createPinia())
  try { localStorage.removeItem('aziya.hda-canvas-view.v1') } catch { /* no storage */ }
  clearModuleSpecs()
  for (const mod of H6_APPEARANCE_MODULES) registerModuleSpec(mod as any)
  disposers = [
    registerNodeAppearance('canonical::session-list::1', H6_SESSION_LIST_APPEARANCE),
    registerNodeAppearance('canonical::conversation::1', H6_CONVERSATION_APPEARANCE),
    registerNodeAppearance('canonical::composer::1', H6_COMPOSER_APPEARANCE),
    registerNodeAppearance('canonical::context::1', H6_CONTEXT_APPEARANCE),
  ]
})
afterEach(() => {
  clearModuleSpecs()
  for (const d of disposers) d()
  disposers = []
})

const DESCRIPTOR = {
  controls: { agent: { visible: false } },
  text: { placeholder: '描述符占位' },
}

describe('T4 描述符同源：appPreviewOf / blueprintAppPreviewOf / modulePreview', () => {
  it('1. appPreviewOf 带 opts.blockAppearance 时产出块携带该描述符；未传时不携带', () => {
    const chain = chainFromSubgraph(h6ComposerSubgraph(), {
      hostType: 'canonical::composer::1', appearanceId: 'workbuddy', autoProvided: true,
    })
    const withAp = appPreviewOf(chain, H6_APPEARANCE_MODULES, { blockAppearance: DESCRIPTOR })
    expect(withAp.ok).toBe(true)
    expect(withAp.blocks).toHaveLength(1)
    expect(withAp.blocks[0].type).toBe('canonical::composer::1')
    expect(withAp.blocks[0].blockAppearance).toEqual(DESCRIPTOR)

    const plain = appPreviewOf(chain, H6_APPEARANCE_MODULES)
    expect(plain.ok).toBe(true)
    expect(plain.blocks).toHaveLength(1)
    expect(plain.blocks[0].blockAppearance).toBeUndefined()

    const nullAp = appPreviewOf(chain, H6_APPEARANCE_MODULES, { blockAppearance: null })
    expect(nullAp.blocks[0].blockAppearance).toBeUndefined()
  })

  it('2. blueprintAppPreviewOf 从 node.data.blockAppearance 读取描述符带入预览块', () => {
    const hda = hdaComposerNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'workbuddy'
    ;(hda.data as Record<string, unknown>).blockAppearance = DESCRIPTOR
    const preview = blueprintAppPreviewOf(hda, H6_APPEARANCE_MODULES)
    expect(preview?.ok).toBe(true)
    expect(preview?.blocks).toHaveLength(1)
    expect(preview?.blocks[0].type).toBe('canonical::composer::1')
    expect(preview?.blocks[0].blockAppearance).toEqual(DESCRIPTOR)

    const plain = hdaComposerNode('wb_composer_2')
    ;(plain.data as Record<string, unknown>).h6PresetId = 'workbuddy'
    const noAp = blueprintAppPreviewOf(plain, H6_APPEARANCE_MODULES)
    expect(noAp?.blocks).toHaveLength(1)
    expect(noAp?.blocks[0].blockAppearance).toBeUndefined()
  })

  it('3. modulePreview 场景携带当前容器节点描述符，切换预设仍保留描述符', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).blockAppearance = DESCRIPTOR
    ;(hda.data as Record<string, unknown>).h6PresetId = 'workbuddy'
    const s = setup([hda])
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    expect(s.vm.modulePreview.value?.ok).toBe(true)
    expect(s.vm.modulePreview.value?.presetId).toBe('neutral')
    expect(s.vm.modulePreview.value?.blocks).toHaveLength(1)
    expect(s.vm.modulePreview.value?.blocks[0].blockAppearance).toEqual(DESCRIPTOR)
  })
})

  const previewOf = (blockAppearance?: unknown) => ({
    ok: true, issues: [], presetId: 'workbuddy',
    blocks: [{
      type: 'canonical::composer::1', label: 'WorkBuddy 输入', presetId: 'workbuddy', widgetValues: {},
      ...(blockAppearance !== undefined ? { blockAppearance } : {}),
    }],
  })

function mountWithRealBoard(node: any, extraProps: Record<string, unknown> = {}) {
  const reg: Record<string, any> = {}
  const { register: registerCanonical } = requireCanonical as { register: (ctx: any) => void }
  registerCanonical({ h, defineComponent, panels: shellWorkbenchPanels, controls: {}, manifest: { id: 'h6-canonical-nodes', types: TYPES }, log: { info() {}, warn() {}, error() {} }, publishOutputs() {}, registerNode(d: Record<string, any>) { reg[String(d.type)] = d } })
  const cap: any = nodeCapability(reg['canonical::composer::1'], { id: 'h6-canonical-nodes' } as never)
  const disposeCap = registerNodeCapability(cap)
  const disposeBoard = registerUsageRenderer(cap.usage.block, cap.__shellBoard)
  useUiStore().setAppLayout(buildInitialStageLayout([node]))
  const w = mount(RightPanel, {
    props: {
      nodes: [{ ...node, selected: true }], nodeDefs: {}, panelMode: 'node',
      blueprintSelf: { node, appPreview: null },
      ...extraProps,
    },
  })
  return { w, cleanup: async () => { w.unmount(); disposeBoard(); if (typeof disposeCap === 'function') disposeCap() } }
}
const requireCanonical = { register: registerCanonicalSync }

describe('T4 参数页真实节点区与 Board 渲染同源（真身 node，不造合成节点）', () => {
  it('4. 参数页把真实节点（含 data.blockAppearance 与 h6PresetId）直接交给 NodePagePanel，不新建合成节点', async () => {
    const node = { ...hdaComposerNode('real_comp_4'), data: { ...hdaComposerNode('real_comp_4').data, h6PresetId: 'workbuddy', blockAppearance: DESCRIPTOR } }
    const { w, cleanup } = mountWithRealBoard(node, { blueprintSelf: { node, appPreview: previewOf(DESCRIPTOR) } })
    await flushPromises()
    const np = w.findComponent(NodePagePanel)
    expect(np.props('node')?.id).toBe('real_comp_4')
    expect(String(np.props('node')?.id).startsWith('hda-app-preview:')).toBe(false)
    expect(np.props('node')?.data?.blockAppearance).toEqual(DESCRIPTOR)
    expect(np.props('node')?.data?.h6PresetId).toBe('workbuddy')
    await cleanup()

    const plainNode = { ...hdaComposerNode('real_comp_plain'), data: { ...hdaComposerNode('real_comp_plain').data, h6PresetId: 'workbuddy' } }
    const second = mountWithRealBoard(plainNode, { blueprintSelf: { node: plainNode, appPreview: previewOf() } })
    await flushPromises()
    expect(second.w.findComponent(NodePagePanel).props('node')?.data).not.toHaveProperty('blockAppearance')
    await second.cleanup()
  })

  it('5. 参数页真实 Board 随节点 data.blockAppearance 变化即时重算（隐藏 agent / 改 placeholder）', async () => {
    const base = hdaComposerNode('real_comp_5')
    const node = { ...base, data: { ...base.data, h6PresetId: 'workbuddy', blockAppearance: DESCRIPTOR } }
    const { w, cleanup } = mountWithRealBoard(node, { blueprintSelf: { node, appPreview: previewOf(DESCRIPTOR) } })
    await flushPromises(); await nextTick(); await flushPromises()
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.find('[data-h6-block-appearance="composer"]').exists()).toBe(true)
    expect(w.find('[data-composer-agent]').exists()).toBe(false)
    expect(w.find('[data-rsp-real-app-stage] textarea').attributes('placeholder')).toBe('描述符占位')

    const nextNode = { ...node, data: { ...node.data, blockAppearance: { text: { placeholder: '第二版占位' } } } }
    await w.setProps({ nodes: [{ ...nextNode, selected: true }], blueprintSelf: { node: nextNode, appPreview: previewOf({ text: { placeholder: '第二版占位' } }) } })
    await flushPromises(); await nextTick()
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('real_comp_5')
    expect(w.find('[data-composer-agent]').exists()).toBe(true)
    expect(w.find('[data-rsp-real-app-stage] textarea').attributes('placeholder')).toBe('第二版占位')
    await cleanup()
  })
})
