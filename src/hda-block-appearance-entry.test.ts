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
  controls: { microphone: { visible: false } },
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
    expect(s.vm.modulePreview.value?.presetId).toBe('workbuddy')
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
    expect(w.find('[data-composer-mic]').exists()).toBe(false)
    expect(w.find('textarea').attributes('placeholder')).toBe('描述符占位')

    await w.setProps({
      blueprintSelf: {
        node: hda,
        appPreview: previewOf({ text: { placeholder: '第二版占位' } }),
      },
    })
    expect(w.find('[data-composer-mic]').exists()).toBe(true)
    expect(w.find('textarea').attributes('placeholder')).toBe('第二版占位')
    w.unmount()
  })
})

describe('T4 外观预览区编辑器挂载与写回', () => {
  const previewOf = (blockAppearance?: unknown) => ({
    ok: true, issues: [], presetId: 'deepseek',
    blocks: [{
      type: 'canonical::composer::1', label: 'DeepSeek 输入', presetId: 'deepseek', widgetValues: {},
      ...(blockAppearance !== undefined ? { blockAppearance } : {}),
    }],
  })
  const nodeDefs = {
    'canonical::session-list::1': { widgets: { title: { type: 'text', default: '' } } },
    'core.log.append': { widgets: { message: { type: 'text', default: '' } } },
  }

  it('6. 蓝图画布（外层选中 HDA）外观预览区出现编辑器，值随 blockAppearance 归一化并保留 5 套预设条', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'deepseek'
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf({ controls: { microphone: { visible: false } } }) },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    expect(w.find('[data-hda-app-preview]').exists()).toBe(true)
    const editors = w.findAll('[data-block-appearance-editor]')
    expect(editors).toHaveLength(1)
    expect(editors[0].attributes('data-bae-block')).toBe('composer')
    expect((editors[0].find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(false)

    w.unmount()
  })

  it('7. 编辑器控件显隐改动 -> update-node-meta，载荷 { blockAppearance }，节点 id 为蓝图节点且不动 h6PresetId', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'deepseek'
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf({ controls: { microphone: { visible: false } } }) },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    await w.find('[data-bae-visible="composer.microphone"]').setValue(true)
    const events = w.emitted('update-node-meta') || []
    expect(events.length).toBeGreaterThan(0)
    const [id, patch] = events[events.length - 1] as [string, Record<string, any>]
    expect(id).toBe('wb_list_1')
    expect(patch.blockAppearance.controls.microphone.visible).toBe(true)
    expect(patch).not.toHaveProperty('h6PresetId')
    expect(patch).not.toHaveProperty('h6Mix')
    expect((hda.data as Record<string, unknown>).h6PresetId).toBe('deepseek')
    w.unmount()
  })

  it('8. 编辑器文案改动 -> update-node-meta 载荷携带 text/controls 文案，且不重写 h6PresetId / h6Mix', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'deepseek'
    ;(hda.data as Record<string, unknown>).h6Mix = { composer: 'evox' }
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf() },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    await w.find('[data-bae-label="composer.send"]').setValue('发出去')
    const events = w.emitted('update-node-meta') || []
    expect(events.length).toBeGreaterThan(0)
    const [id, patch] = events[events.length - 1] as [string, Record<string, any>]
    expect(id).toBe('wb_list_1')
    expect(patch.blockAppearance.controls.send.label).toBe('发出去')
    expect(patch).not.toHaveProperty('h6PresetId')
    expect(patch).not.toHaveProperty('h6Mix')
    expect((hda.data as Record<string, unknown>).h6PresetId).toBe('deepseek')
    expect((hda.data as Record<string, unknown>).h6Mix).toEqual({ composer: 'evox' })
    w.unmount()
  })

  it('9. 重置为预设默认 -> update-node-meta 写 { blockAppearance: null }，回落预设', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'deepseek'
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf(DESCRIPTOR) },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    await w.find('[data-bae-reset]').trigger('click')
    const events = w.emitted('update-node-meta') || []
    expect(events.length).toBeGreaterThan(0)
    expect(events[events.length - 1]).toEqual(['wb_list_1', { blockAppearance: null }])
    expect((hda.data as Record<string, unknown>).h6PresetId).toBe('deepseek')
    w.unmount()
  })

  it('10. HDA 内部无选中场景同样挂载编辑器，改动写回 blueprintSelf.node.id', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'deepseek'
    const inner = { id: 'inner_1', type: 'core.log.append', selected: false, data: { widgetValues: { message: '内部日志' } } }
    const w = mount(RightPanel, {
      props: {
        nodes: [inner], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: previewOf() },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    expect(w.findAll('[data-block-appearance-editor]')).toHaveLength(1)
    await w.find('[data-bae-visible="composer.microphone"]').setValue(false)
    const events = w.emitted('update-node-meta') || []
    expect(events.length).toBeGreaterThan(0)
    const [id, patch] = events[events.length - 1] as [string, Record<string, any>]
    expect(id).toBe('wb_list_1')
    expect(patch.blockAppearance.controls.microphone.visible).toBe(false)
    w.unmount()
  })

  it('11. 非规范块类型 / 无可写目标时不渲染编辑器（保留外观预览本体）', () => {
    const nonCanonical = {
      ok: true, issues: [], presetId: 'fifth',
      blocks: [{ type: 'demo.node', label: '演示', presetId: 'fifth', widgetValues: {} }],
    }
    const hda = hdaNode()
    const a = mount(RightPanel, {
      props: {
        nodes: [], nodeDefs, panelMode: 'node',
        blueprintSelf: { node: hda, appPreview: nonCanonical },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    expect(a.find('[data-hda-app-preview]').exists()).toBe(true)
    expect(a.find('[data-block-appearance-editor]').exists()).toBe(false)
    a.unmount()

    const b = mount(RightPanel, {
      props: {
        nodes: [], nodeDefs, panelMode: 'node',
        appPreview: previewOf(),
        renderAppBlock: noopRenderAppBlock,
      },
    })
    expect(b.find('[data-hda-app-preview]').exists()).toBe(true)
    expect(b.find('[data-block-appearance-editor]').exists()).toBe(false)
    b.unmount()
  })

  it('12. 面板写回不触碰节点其余 data 字段且 emit 目标唯一（一次编辑只发一次 update-node-meta）', async () => {
    const hda = hdaNode()
    ;(hda.data as Record<string, unknown>).h6PresetId = 'fifth'
    ;(hda.data as Record<string, unknown>).title = '对话列表'
    const w = mount(RightPanel, {
      props: {
        nodes: [{ ...hda, selected: true }], nodeDefs, panelMode: 'node',
        blueprintSelf: {
          node: hda,
          appPreview: previewOf({
            layout: {
              align: 'center',
              slots: [
                { id: 'col1', control: 'plus' },
                { id: 'col2', control: 'model' },
              ],
            },
          }),
        },
        renderAppBlock: noopRenderAppBlock,
      },
    })
    // 旧上下移按钮已移除，composer 改由 C1 槽位网格编辑 layout.slots
    expect(w.find('[data-bae-up="composer.model"]').exists()).toBe(false)
    expect(w.find('[data-composer-slot-grid]').exists()).toBe(true)
    await w.find('[data-composer-slot-clear="col1"]').trigger('click')
    const events = w.emitted('update-node-meta') || []
    expect(events).toHaveLength(1)
    const [id, patch] = events[0] as [string, Record<string, any>]
    expect(id).toBe('wb_list_1')
    expect(patch.blockAppearance.layout.align).toBe('center')
    expect(patch.blockAppearance.layout.slots).toEqual([
      { id: 'col1' },
      { id: 'col2', control: 'model' },
      { id: 'col3' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6' },
    ])
    expect(Object.keys(patch)).toEqual(['blockAppearance'])
    expect((hda.data as Record<string, unknown>).title).toBe('对话列表')
    expect((hda.data as Record<string, unknown>).h6PresetId).toBe('fifth')
    w.unmount()
  })
})
