// @vitest-environment jsdom
/**
 * composer-control-layout.test.ts — A：真实 composer 版面消费 node.data.controlLayout。
 * 覆盖：无布局保持旧路径不变；布局三区/顺序/span；控件 props
 * （输入框占位、菜单子项增删改排序与启用项、标题/进度/统计）驱动真实 DOM；
 * 下拉菜单点击回传；右栏改动 → 真实版面回环。
 */
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import RightPanel from './ui-RightPanel.vue'

const COMPOSER = 'canonical::composer::1'

function baseComposer(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    value: '',
    placeholder: '默认占位',
    onInput: () => {},
    send: { label: '发送', onSend: () => {} },
    menu: [{ id: 't1', label: '工具' }],
    onMenuSelect: () => {},
    autoApprove: { label: '自动审批', menu: [{ id: 'a1', label: '原审批A' }], onMenuSelect: () => {} },
    model: { label: '模型', menu: [{ id: 'm1', label: '原模型' }], onMenuSelect: () => {} },
    microphone: { title: '语音', onClick: () => {} },
    ...over,
  }
}

/** 直接驱动壳工作台渲染器：controlLayout 走 composer 参数（与 boards 透传的字段一致）。 */
function renderComposer(over: Record<string, unknown> = {}) {
  return mount(defineComponent({
    render: () => shellWorkbenchPanels.agentChat({ title: 'T', messages: [], composer: baseComposer(over) } as never) as never,
  }))
}

const CUSTOM_LAYOUT = [
  { id: 'ct-1', typeId: 'dsh.task-title', slot: 'top', order: 0, span: 4, props: { text: '任务甲', truncateLength: 40 } },
  { id: 'cp-1', typeId: 'dsh.percent', slot: 'top', order: 1, span: 1, props: { text: '55%' } },
  { id: 'ci-1', typeId: 'dsh.input', slot: 'stage', order: 0, span: 4, props: { placeholder: '新输入框占位', rows: 3 } },
  {
    id: 'ca-1', typeId: 'dsh.auto-review', slot: 'bottom', order: 0, span: 2,
    props: {
      items: [
        { label: '审查A', icon: 'shield', enabled: true, isDefault: false },
        { label: '审查B', icon: 'shield', enabled: false, isDefault: false },
        { label: '审查C', icon: 'shield', enabled: true, isDefault: true },
        { label: '审查D', icon: 'shield', enabled: true, isDefault: false },
      ],
      value: '审查C',
    },
  },
  {
    id: 'cm-1', typeId: 'dsh.model-select', slot: 'bottom', order: 1, span: 2,
    props: {
      items: [
        { label: '模型甲', icon: 'model', enabled: true, isDefault: false },
        { label: '模型乙', icon: 'model', enabled: true, isDefault: true },
      ],
      value: '模型乙',
    },
  },
  { id: 'cs-1', typeId: 'dsh.send', slot: 'bottom', order: 2, span: 1, props: { shape: 'circle' } },
  { id: 'cr-1', typeId: 'dsh.stat-rounds', slot: 'bottom', order: 3, span: 1, props: { text: '轮次 9' } },
]

function menuTexts(root: Element, key: string): string[] {
  const menu = root.querySelector(`[data-composer-menu="${key}"]`)
  if (!menu) return []
  return Array.from(menu.querySelectorAll('button')).map((b) => (b.textContent || '').trim()).filter(Boolean)
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('A 真实 composer 消费 controlLayout', () => {
  it('1. 无 controlLayout：旧路径渲染不变（工具行存在，不出现控件编排区）', () => {
    const w = renderComposer()
    expect(w.find('[data-composer-controls]').exists()).toBe(false)
    expect(w.find('.an-wb-chat__tools').exists()).toBe(true)
    expect(w.find('textarea.an-wb-chat__input').exists()).toBe(true)
    w.unmount()
  })

  it('2. 有 controlLayout：top/stage/bottom 三区按 order 渲染，span 映射宽度', () => {
    const w = renderComposer({ controlLayout: CUSTOM_LAYOUT })
    const root = w.element as HTMLElement
    expect(root.querySelector('[data-composer-controls]')).not.toBeNull()
    expect(root.querySelector('.an-wb-chat__tools')).toBeNull()

    const topIds = Array.from(root.querySelectorAll('[data-composer-ctl-zone="top"] [data-composer-ctl]'))
      .map((el) => el.getAttribute('data-composer-ctl'))
    expect(topIds).toEqual(['dsh.task-title', 'dsh.percent'])
    expect((root.querySelector('[data-composer-ctl="dsh.task-title"]') as HTMLElement).textContent).toContain('任务甲')
    expect((root.querySelector('[data-composer-ctl="dsh.task-title"]') as HTMLElement).style.width).toBe('100%')
    expect((root.querySelector('[data-composer-ctl="dsh.percent"]') as HTMLElement).style.width).toBe('25%')
    expect((root.querySelector('[data-composer-ctl="dsh.percent"]') as HTMLElement).textContent).toContain('55%')

    const stage = root.querySelector('[data-composer-ctl-zone="stage"] [data-composer-ctl="dsh.input"]') as HTMLElement
    expect(stage).not.toBeNull()
    expect(stage.style.width).toBe('100%')
    const input = stage.querySelector('textarea.an-wb-chat__input') as HTMLTextAreaElement
    expect(input.getAttribute('placeholder')).toBe('新输入框占位')
    expect(input.getAttribute('rows')).toBe('3')

    const bottomIds = Array.from(root.querySelectorAll('[data-composer-ctl-zone="bottom"] [data-composer-ctl]'))
      .map((el) => el.getAttribute('data-composer-ctl'))
    expect(bottomIds).toEqual(['dsh.auto-review', 'dsh.model-select', 'dsh.send', 'dsh.stat-rounds'])
    expect((root.querySelector('[data-composer-ctl="dsh.stat-rounds"]') as HTMLElement).textContent).toContain('轮次 9')
    w.unmount()
  })

  it('3. 菜单子项改动即时进真实下拉：增删改排序/启用过滤/默认选中', () => {
    const w = renderComposer({ controlLayout: CUSTOM_LAYOUT })
    const root = w.element as HTMLElement

    // 按钮文案取选中项（props.value）
    expect((root.querySelector('[data-composer-approve]') as HTMLElement).textContent).toContain('审查C')
    expect((root.querySelector('[data-composer-model]') as HTMLElement).textContent).toContain('模型乙')

    const approveMenu = menuTexts(root, 'approve')
    expect(approveMenu).toEqual(['审查A', '审查C', '审查D'])
    expect(approveMenu.join(' ')).not.toContain('审查B')
    const modelMenu = menuTexts(root, 'model')
    expect(modelMenu.join(' ')).toContain('模型甲')
    expect(modelMenu.join(' ')).toContain('模型乙')
    w.unmount()
  })

  it('4. 点击下拉菜单项走 control 选择回调（发布 kind + 选中文案）', async () => {
    const picked: Array<[string, string]> = []
    const w = renderComposer({
      controlLayout: CUSTOM_LAYOUT,
      onControlMenuSelect: (kind: string, label: string) => picked.push([kind, label]),
    })
    const root = w.element as HTMLElement
    const item = Array.from(root.querySelectorAll('[data-composer-menu="approve"] button'))
      .find((b) => (b.textContent || '').includes('审查A')) as HTMLButtonElement | undefined
    expect(item).toBeTruthy()
    item!.click()
    expect(picked).toEqual([['auto', '审查A']])
    w.unmount()
  })

  it('5. 未知控件类型渲染占位而不崩', () => {
    const w = renderComposer({
      controlLayout: [
        { id: 'unk-1', typeId: 'x.unknown-widget', slot: 'top', order: 0, span: 1, props: {} },
        { id: 'ci-1', typeId: 'dsh.input', slot: 'stage', order: 0, span: 4, props: {} },
      ],
    })
    const unknown = (w.element as HTMLElement).querySelector('[data-composer-ctl-unknown="x.unknown-widget"]')
    expect(unknown).not.toBeNull()
    expect(unknown!.textContent).toContain('x.unknown-widget')
    w.unmount()
  })

  it('6. 回环：右栏改自动审查子项文案 → 写回 controlLayout → 真实 composer 下拉即时显示新文案', async () => {
    const node = { id: 'hda_ctl_1', type: COMPOSER, selected: true, data: { title: '输入框', widgetValues: {}, h6PresetId: 'fifth' } }
    const preview = {
      ok: true, issues: [], presetId: 'fifth',
      blocks: [{ type: COMPOSER, label: '输入框', presetId: 'fifth', widgetValues: {} }],
    }
    const panel = mount(RightPanel, {
      props: {
        nodes: [node], nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node, appPreview: preview },
        renderAppBlock: (_b: unknown) => h('div', { 'data-app-block': 'mock' }),
      },
      attachTo: document.body,
    })
    await panel.find('[data-cs-item="dsh-default-7"]').trigger('click')
    await panel.find('[data-csi-item-label="0"]').setValue('新审查项')
    const events = (panel.emitted('update-node-meta') || []) as any[]
    const layout = events[events.length - 1][1].controlLayout as any[]
    expect(layout.find((c) => c.id === 'dsh-default-7').props.items[0].label).toBe('新审查项')
    panel.unmount()

    const w = renderComposer({ controlLayout: layout })
    const approveMenu = menuTexts(w.element as HTMLElement, 'approve')
    expect(approveMenu[0]).toBe('新审查项')
    w.unmount()
  })
})
