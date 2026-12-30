// @vitest-environment jsdom
// T4 右栏外观预览区接入板块外观编辑器与写回同源：
// appPreviewOf / blueprintAppPreviewOf / modulePreview 携带 blockAppearance；
// RightPanel appBlockProps 进合成节点 node.data；Board 按描述符渲染并随写回重算；
// 外观预览区挂载 BlockAppearanceEditor，编辑经既有 update-node-meta 写回，不动 h6PresetId / h6Mix。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, h, defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts'
import { appPreviewOf, blueprintAppPreviewOf } from './hda-module-appearance-preview.ts'
import { chainFromSubgraph } from './hda-module-compose.ts'
import { clearModuleSpecs, registerModuleSpec } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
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

describe('T4 预览块与 Board 渲染同源', () => {
  const previewOf = (blockAppearance?: unknown) => ({
    ok: true, issues: [], presetId: 'workbuddy',
    blocks: [{
      type: 'canonical::composer::1', label: 'WorkBuddy 输入', presetId: 'workbuddy', widgetValues: {},
      ...(blockAppearance !== undefined ? { blockAppearance } : {}),
    }],
  })

  it('4. appBlockProps 把 block.blockAppearance 放进合成节点 node.data.blockAppearance（未设置时不放）', () => {
    const captured: Array<Record<string, any>> = []
    const renderAppBlock = (_block: any, p: Record<string, any>) => {
      captured.push(p)
      return h('div', { class: 'app-preview-mock' })
    }
    const hda = hdaNode()
    const withAp = mount(RightPanel, {
      props: {
        nodes: [], nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf(DESCRIPTOR) },
        renderAppBlock,
      },
    })
    expect(captured.length).toBeGreaterThan(0)
    expect(captured[0].node.data.blockAppearance).toEqual(DESCRIPTOR)
    expect(captured[0].node.data.h6PresetId).toBe('workbuddy')
    withAp.unmount()

    captured.length = 0
    const plain = mount(RightPanel, {
      props: {
        nodes: [], nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: hdaNode(), appPreview: previewOf() },
        renderAppBlock,
      },
    })
    expect(captured.length).toBeGreaterThan(0)
    expect(captured[0].node.data).not.toHaveProperty('blockAppearance')
    plain.unmount()
  })

  it('5. Board 渲染输出随描述符变化：隐藏 microphone / 改 placeholder，换描述符后即时重算', async () => {
    const boards = createBoards()
    const renderAppBlock = (_block: any, p: Record<string, any>) => h(boards.composer as any, p)
    const hda = hdaNode()
    const w = mount(RightPanel, {
      props: {
        nodes: [], nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf(DESCRIPTOR) },
        renderAppBlock,
      },
    })
    expect(w.find('[data-h6-block-appearance="composer"]').exists()).toBe(true)
    expect(w.find('[data-composer-agent]').exists()).toBe(false)
    expect(w.find('textarea').attributes('placeholder')).toBe('描述符占位')

    await w.setProps({
      blueprintSelf: {
        node: hda,
        appPreview: previewOf({ text: { placeholder: '第二版占位' } }),
      },
    })
    expect(w.find('[data-composer-agent]').exists()).toBe(true)
    expect(w.find('textarea').attributes('placeholder')).toBe('第二版占位')
    w.unmount()
  })
})
