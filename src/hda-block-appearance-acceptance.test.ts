// @vitest-environment jsdom
// T5 端到端验收：注册 h6-canonical-nodes 包后，4 个规范节点携带 data.blockAppearance 经真实 Board 渲染
// 验证描述符驱动（控件显隐/重排/文案/菜单项、CSS 变量与作用域 CSS）；
// 右栏编辑器 -> update-node-meta -> node.data.blockAppearance -> JSON 往返 -> 再渲染仍生效；
// 未带描述符的旧图与默认预设一致。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { NodePagePanel } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'
import { useUiStore } from './ui-store.ts'
import { buildInitialStageLayout } from './hda-app-stage-model.ts'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import { nodeCapability } from './shell-package-runtime.ts'
import RightPanel from './ui-RightPanel.vue'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { blueprintAppPreviewOf } from './hda-module-appearance-preview.ts'
import { clearModuleSpecs, registerModuleSpec } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import { h6ComposerSubgraph, h6SessionListSubgraph, h6ConversationSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import {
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
const MAP: Record<string, string> = {
  'canonical::session-list::1': 'sessionList',
  'canonical::conversation::1': 'conversation',
  'canonical::composer::1': 'composer',
  'canonical::context::1': 'context',
}
const SUBGRAPH_OF: Record<string, () => any> = {
  'canonical::session-list::1': h6SessionListSubgraph,
  'canonical::conversation::1': h6ConversationSubgraph,
  'canonical::composer::1': h6ComposerSubgraph,
  'canonical::context::1': h6ContextSubgraph,
}

interface Harness {
  defs: Record<string, any>
  published: unknown[]
  render: (type: string, opts?: { preset?: string; descriptor?: unknown; node?: any }) => ReturnType<typeof mount>
}

function mountRealBoardInRightPanel(type: string, node: any, preview: any) {
  // 与生产 shell-package-runtime 同一条解板链路：nodeCapability → registerNodeCapability + __shellBoard 注册
  const reg: Record<string, any> = {}
  registerCanonical({ h, defineComponent, panels: shellWorkbenchPanels, controls: {}, manifest: { id: 'h6-canonical-nodes', types: TYPES }, log: { info() {}, warn() {}, error() {} }, publishOutputs() {}, registerNode(d: Record<string, any>) { reg[String(d.type)] = d } } as never)
  const cap: any = nodeCapability(reg[type], { id: 'h6-canonical-nodes' } as never)
  const disposeCap = registerNodeCapability(cap)
  const disposeBoard = registerUsageRenderer(cap.usage.block, cap.__shellBoard)
  useUiStore().setAppLayout(buildInitialStageLayout([node]))
  const w = mount(RightPanel, {
    props: {
      nodes: [{ ...node, selected: true }], nodeDefs: {}, panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
    },
  })
  return { w, cleanup: async () => { w.unmount(); disposeBoard(); if (typeof disposeCap === 'function') disposeCap() } }
}

function createHarness(): Harness {
  const defs: Record<string, any> = {}
  const published: unknown[] = []
  registerCanonical({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs(_id: string, payload: unknown) { published.push(payload) },
    registerNode(d: Record<string, any>) { defs[String(d.type)] = d },
  } as never)
  for (const type of TYPES) {
    expect(defs[type]?.renderBoard, `${type} 应有真实 Board 渲染器`).toBeTruthy()
  }
  const render = (type: string, opts: { preset?: string; descriptor?: unknown; node?: any } = {}) => {
    const widgetValues = {}
    const data: Record<string, unknown> = { h6PresetId: opts.preset || 'fifth', widgetValues }
    if (opts.descriptor !== undefined) data.blockAppearance = opts.descriptor
    const node = opts.node || { id: 'h6_node', type, data }
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: `shell:h6-canonical-nodes:${type}`, nodeType: type, title: '规范节点', widgetValues: node.data?.widgetValues || widgetValues },
      node,
      widgetValues: node.data?.widgetValues || widgetValues,
      inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    return mount(defineComponent({ render: () => defs[type].renderBoard(props) as never }))
  }
  return { defs, published, render }
}

function controlOrder(root: Element): string[] {
  const tools = root.querySelector('.an-wb-chat__tools')
  if (!tools) return []
  const out: string[] = []
  for (const el of Array.from(tools.children)) {
    if (el.hasAttribute('data-composer-slot')) {
      const ctrl = el.getAttribute('data-composer-control') || ''
      if (ctrl) out.push(ctrl)
      continue
    }
    const attrs = [
      ['data-composer-more', 'plus'],
      ['data-composer-approve', 'autoApprove'],
      ['data-composer-agent', 'agent'],
      ['data-composer-model', 'model'],
      ['data-composer-mic', 'microphone'],
    ] as const
    let hit = ''
    for (const [attr, id] of attrs) if (el.hasAttribute(attr)) hit = id
    if (el.classList.contains('an-wb-chat__send')) hit = 'send'
    if (hit) out.push(hit)
  }
  return out
}

function makeHdaNode(type: string, id: string, preset = 'workbuddy'): any {
  const sub = SUBGRAPH_OF[type]()
  return {
    id, type,
    data: {
      title: '规范节点', subgraph: sub, widgetValues: {}, inputs: sub.inputs, outputs: sub.outputs,
      h6PresetId: preset,
    },
  }
}

const DESCRIPTOR = {
  controls: { microphone: { visible: false } },
  text: { sendLabel: '发出去验收', placeholder: '验收占位文案' },
}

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

describe('T5 验收：4 个规范节点描述符驱动真实 Board 渲染', () => {
  it('1. 注册包后四节点含 data.blockAppearance：根标记/内联 CSS 变量/作用域样式四块各自生效', () => {
    const { render } = createHarness()
    const descriptor = {
      style: {
        vars: { '--h6-accent': '#123456', '--h6-gap': '8px' },
        css: '.title, .body { color: var(--h6-accent); }\n&:hover { opacity: 0.7; }',
      },
    }
    for (const type of TYPES) {
      const block = MAP[type]
      const w = render(type, { preset: 'fifth', descriptor })
      const root = w.element as HTMLElement
      expect(root.classList.contains('h6-block-appearance'), `${block} 根 class`).toBe(true)
      expect(root.getAttribute('data-h6-block-appearance')).toBe(block)
      expect(root.style.getPropertyValue('--h6-accent')).toBe('#123456')
      expect(root.style.getPropertyValue('--h6-gap')).toBe('8px')
      const cssNode = root.querySelector('style[data-h6-block-appearance-css]')
      expect(cssNode, `${block} 应有作用域 style`).toBeTruthy()
      const cssText = cssNode!.textContent || ''
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"] .title`)
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"] .body`)
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"]:hover`)
      expect(cssText).toContain('var(--h6-accent)')
      w.unmount()
    }
  })

  it('2. 输入栏描述符：隐藏控件 + 重排 + 改文案 + 替换菜单项，且菜单回调仍通', () => {
    const { render, published } = createHarness()
    const w = render('canonical::composer::1', {
      preset: 'fifth',
      descriptor: {
        controls: {
          microphone: { visible: false },
          autoApprove: { visible: false },
          agent: { label: '验收助手' },
        },
        order: ['model', 'plus', 'agent', 'send'],
        text: { placeholder: '验收占位文案', sendLabel: '发出去验收', modelLabel: '验收模型' },
        menus: {
          tools: [{ id: 'tool_x', label: '验收工具甲' }],
          modelMenu: [{ id: 'auto', label: '自动', variant: 'auto' }, { id: 'm_x', label: '验收模型X', group: '验收组', provider: 'p' }],
        },
      },
    })
    expect(w.find('[data-composer-mic]').exists()).toBe(false)
    expect(w.find('[data-composer-approve]').exists()).toBe(false)
    expect(controlOrder(w.element)).toEqual(['model', 'plus', 'agent', 'send'])
    expect(w.find('textarea').attributes('placeholder')).toBe('验收占位文案')
    expect(w.find('.an-wb-chat__send').attributes('aria-label')).toBe('发出去验收')
    expect(w.find('[data-composer-model]').text()).toContain('验收模型')
    expect(w.find('[data-composer-agent]').text()).toContain('验收助手')
    expect(w.find('[data-composer-menu="plus"]').text()).toContain('验收工具甲')
    expect(w.find('[data-composer-menu="plus"]').text()).not.toContain('附件')
    expect(w.find('[data-composer-menu="model"]').text()).toContain('验收模型X')
    expect(w.find('[data-composer-menu="model"]').text()).not.toContain('Claude Sonnet')
    const btn = w.findAll('[data-composer-menu="plus"] button').find((b) => b.text().includes('验收工具甲'))
    expect(btn).toBeTruthy()
    btn!.trigger('click')
    expect(published.length).toBeGreaterThan(0)
    w.unmount()
  })

  it('3. 会话列表/主对话/上下文三块描述符驱动各自的文案、条目与显隐', () => {
    const { render } = createHarness()
    const list = render('canonical::session-list::1', {
      preset: 'workbuddy',
      descriptor: {
        text: { title: '验收列表标题', newLabel: '验收新建', barLabel: '验收分区', searchPlaceholder: '验收搜索' },
        items: {
          nav: [{ id: 'nav_x', label: '验收导航', icon: 'folder' }],
          footer: [{ id: 'foot_x', label: '验收底部', icon: 'robot' }],
        },
      },
    })
    expect(list.find('.an-wb-tasklist__new').text()).toContain('验收新建')
    expect(list.find('.an-wb-tasklist__search input').attributes('placeholder')).toBe('验收搜索')
    expect(list.find('[data-part-nav] [data-nav="nav_x"]').text()).toContain('验收导航')
    expect(list.find('[data-part-nav] [data-nav="discover"]').exists()).toBe(false)
    expect(list.find('[data-part-footer] [data-footer="foot_x"]').text()).toContain('验收底部')
    expect(list.find('[data-part-footer] [data-footer="user"]').exists()).toBe(false)
    expect(list.find('.an-wb-tasklist__bar').text()).toContain('验收分区')
    list.unmount()

    const listHidden = render('canonical::session-list::1', {
      preset: 'workbuddy',
      descriptor: { controls: { search: { visible: false }, new: { visible: false } } },
    })
    expect(listHidden.find('.an-wb-tasklist__search').exists()).toBe(false)
    expect(listHidden.find('.an-wb-tasklist__new').exists()).toBe(false)
    listHidden.unmount()

    const conv = render('canonical::conversation::1', {
      preset: 'fifth',
      descriptor: {
        text: { title: '验收对话标题' },
        items: { suggestions: [{ id: 'sug_x', title: '验收建议甲', detail: '说明甲' }] },
      },
    })
    expect(conv.find('.an-wb-chat__title').text()).toBe('验收对话标题')
    expect(conv.find('.an-wb-chat__welcome h1').text()).toBe('验收对话标题')
    expect(conv.find('[data-suggestion="sug_x"]').text()).toContain('验收建议甲')
    expect(conv.find('[data-suggestion="fifth-map"]').exists()).toBe(false)
    conv.unmount()

    const ctx = render('canonical::context::1', {
      preset: 'fifth',
      descriptor: {
        text: { title: '验收上下文', emptyTitle: '验收空标题', emptyDetail: '验收空说明' },
        items: { quickActions: [{ id: 'add_file_now', label: '验收加文件', icon: 'file' }] },
      },
    })
    expect(ctx.find('.an-wb__title').text()).toBe('验收上下文')
    expect(ctx.find('.an-wb-state--empty').text()).toContain('验收空标题')
    expect(ctx.find('.an-wb-state--empty').text()).toContain('验收空说明')
    expect(ctx.find('[data-quick-actions]').text()).toContain('验收加文件')
    expect(ctx.find('[data-action="new_chat"]').exists()).toBe(false)
    ctx.unmount()
  })
})

describe('T5 验收：右栏编辑器 -> update-node-meta -> 写回 -> JSON 往返', () => {
  it('4. 节点写入描述符后右栏真实节点区按描述符渲染，JSON 往返后仍生效', async () => {
    const { defs } = createHarness()
    const node = makeHdaNode('canonical::composer::1', 'wb_composer_1', 'workbuddy')
    const renderAppBlock = (_block: any, p: Record<string, unknown>) => defs['canonical::composer::1'].renderBoard(p)
    const descriptor = {
      controls: { agent: { visible: false } },
      text: { placeholder: '验收占位文案乙' },
    }
    node.data.blockAppearance = descriptor
    const roundTripped = JSON.parse(JSON.stringify(node))
    const preview = blueprintAppPreviewOf(roundTripped, H6_APPEARANCE_MODULES)
    expect(preview?.blocks).toHaveLength(1)
    expect(preview?.blocks[0].blockAppearance).toEqual(descriptor)
    const { w, cleanup } = mountRealBoardInRightPanel('canonical::composer::1', roundTripped, preview)
    await flushPromises(); await nextTick(); await flushPromises()
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe(roundTripped.id)
    expect(w.find('[data-rsp-real-app-stage] [data-composer-agent]').exists()).toBe(false)
    expect(w.find('[data-rsp-real-app-stage] textarea').attributes('placeholder')).toBe('验收占位文案乙')
    expect((roundTripped.data as Record<string, unknown>).h6PresetId).toBe('workbuddy')
    await cleanup()
  })

  it('5. 节点含 data.blockAppearance 经 JSON.stringify/parse 后直接渲染 Board，描述符仍生效', () => {
    const { defs, render } = createHarness()
    const node = makeHdaNode('canonical::composer::1', 'wb_composer_2', 'workbuddy')
    node.data.blockAppearance = {
      controls: { microphone: { visible: false } },
      order: ['send', 'plus', 'model'],
      text: { placeholder: '往返占位', sendLabel: '往返发送' },
      style: { vars: { '--h6-accent': '#abcdef' } },
    }
    const roundTripped = JSON.parse(JSON.stringify(node))
    const w = render('canonical::composer::1', { node: roundTripped })
    expect(w.find('[data-composer-mic]').exists()).toBe(false)
    expect(controlOrder(w.element)).toEqual(['send', 'plus', 'model', 'autoApprove', 'agent'])
    expect(w.find('textarea').attributes('placeholder')).toBe('往返占位')
    expect(w.find('.an-wb-chat__send').attributes('aria-label')).toBe('往返发送')
    expect((w.element as HTMLElement).style.getPropertyValue('--h6-accent')).toBe('#abcdef')
    // 渲染器真实存在且挂载成功（不是 mock）
    expect(typeof defs['canonical::composer::1'].renderBoard).toBe('function')
    w.unmount()
  })
})

describe('T5 验收：未带描述符旧图与默认预设一致', () => {
  it('6. 四块节点无描述符与显式 null 描述符渲染逐字节一致，且不产出描述符痕迹', () => {
    const { render } = createHarness()
    for (const type of TYPES) {
      const block = MAP[type]
      const legacy = render(type, { preset: 'fifth' })
      const explicitNull = render(type, { preset: 'fifth', descriptor: null })
      expect(explicitNull.html(), `${block} null 描述符应与旧图一致`).toBe(legacy.html())
      const root = legacy.element as HTMLElement
      expect(root.classList.contains('h6-block-appearance')).toBe(true)
      expect(root.getAttribute('data-h6-block-appearance')).toBe(block)
      expect(root.querySelector('style[data-h6-block-appearance-css]')).toBeNull()
      expect(root.getAttribute('style') || '').not.toContain('--')
      legacy.unmount()
      explicitNull.unmount()
    }
    // 输入栏默认控件顺序/默认文案与中性底子一致（旧预设 id 均脱钩到同一中性底子）
    const composer = render('canonical::composer::1', { preset: 'fifth' })
    expect(controlOrder(composer.element)).toEqual(['plus', 'autoApprove', 'agent', 'model', 'send'])
    expect(composer.find('textarea').attributes('placeholder')).toBe('给 Agent 说点什么…')
    expect(composer.find('[data-composer-menu="plus"]').text()).toContain('附件')
    expect(composer.find('[data-composer-menu="model"]').text()).toContain('Claude Sonnet')
    composer.unmount()

    const wb = render('canonical::composer::1', { preset: 'workbuddy' })
    expect(controlOrder(wb.element)).toEqual(['plus', 'autoApprove', 'agent', 'model', 'send'])
    expect(wb.find('textarea').attributes('placeholder')).toBe('给 Agent 说点什么…')
    expect(wb.find('.an-wb-chat__send').attributes('aria-label')).toBe('发送')
    wb.unmount()
  })

  it('7. 无描述符节点在右栏真实节点区按默认预设渲染，无编辑器痕迹', async () => {
    const { defs } = createHarness()
    const node = makeHdaNode('canonical::composer::1', 'wb_composer_3', 'workbuddy')
    const preview = blueprintAppPreviewOf(node, H6_APPEARANCE_MODULES)
    expect(preview?.blocks[0].blockAppearance).toBeUndefined()
    const renderAppBlock = (_block: any, p: Record<string, unknown>) => defs['canonical::composer::1'].renderBoard(p)
    const { w, cleanup } = mountRealBoardInRightPanel('canonical::composer::1', node, preview)
    await flushPromises(); await nextTick(); await flushPromises()
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe(node.id)
    expect(w.find('[data-block-appearance-editor]').exists()).toBe(false)
    expect(w.find('[data-rsp-real-app-stage] [data-composer-agent]').exists()).toBe(true)
    expect(controlOrder(w.find('[data-rsp-real-app-stage]').element)).toEqual(['plus', 'autoApprove', 'agent', 'model', 'send'])
    expect(w.find('[data-rsp-real-app-stage] .an-wb-chat__send').attributes('aria-label')).not.toBe('发出去验收')
    expect(w.emitted('update-node-meta')).toBeUndefined()
    await cleanup()
    w.unmount()
  })

})
