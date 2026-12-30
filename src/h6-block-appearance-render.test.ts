// @vitest-environment jsdom
// H6 板块外观描述符消费：应用态 Board 吃描述符（根元素 / 内联 CSS 变量 / 作用域 CSS / 文案项覆盖）
// 与输入栏控件显隐/重排（壳 agentChat composer.order）
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { behaviorStyleOf, shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import { resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'
import { PRESET_LAYOUTS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

const resolveStyle = resolveBoardStyle as (preset: string, mix?: unknown, descriptor?: unknown) => any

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

function createSuite(publishOutputs: (id: string, payload: unknown) => void = () => {}) {
  const boards = createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs,
    registerNode() {},
  } as never) as Record<string, any>
  const render = (type: string, opts: { preset?: string; mix?: unknown; descriptor?: unknown; controlLayout?: unknown } = {}) => {
    const widgetValues = {}
    const data: Record<string, unknown> = { h6PresetId: opts.preset || 'fifth', widgetValues }
    if (opts.mix !== undefined) data.h6Mix = opts.mix
    if (opts.descriptor !== undefined) data.blockAppearance = opts.descriptor
    if (opts.controlLayout !== undefined) data.controlLayout = opts.controlLayout
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: type, nodeType: type, title: '规范节点', widgetValues },
      node: { id: 'h6_node', type, data },
      widgetValues, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    const wrapper = mount(defineComponent({ render: () => h(boards[MAP[type]], props) }))
    return wrapper
  }
  return { render }
}

function controlOrder(root: Element): string[] {
  const tools = root.querySelector('.an-wb-chat__tools')
  if (!tools) return []
  const out: string[] = []
  for (const el of Array.from(tools.children)) {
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

describe('H6 板块外观描述符：应用态 Board 消费与输入栏控件重排', () => {
  it('1. 不传描述符：resolveBoardStyle 与现状逐字段一致，不夹带描述符字段', () => {
    const plain = resolveBoardStyle('fifth', null) as any
    const withNull = resolveBoardStyle('fifth', null, null) as any
    expect(withNull).toEqual(plain)
    expect(Object.keys(plain).sort()).toEqual(['badge', 'brand', 'composer', 'context', 'conversation', 'sessionList', 'skin'].sort())
    expect(plain).not.toHaveProperty('descriptor')
    expect(plain).not.toHaveProperty('appearance')
    expect(plain).not.toHaveProperty('text')
    expect(plain.composer.parts).toEqual({ head: 'default', density: 'normal', radius: 'md', brand: '', composer: 'card' })
  })

  it('2. 不传描述符：按中性底子默认槽位布局渲染（六槽与五控件齐全）', () => {
    const { render } = createSuite()
    const wb = render('canonical::composer::1', { preset: 'workbuddy' })
    const slots = Array.from((wb.element as HTMLElement).querySelectorAll<HTMLElement>('.an-wb-chat__tools [data-composer-slot]'))
    expect(slots.map((el) => el.getAttribute('data-composer-slot'))).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(slots.map((el) => el.getAttribute('data-composer-control') || '')).toEqual(['plus', 'autoApprove', 'agent', 'model', '', 'send'])
    expect(wb.find('.an-wb-chat__footer').exists()).toBe(false)
    // 壳渲染器本身：空数组 order 也保持默认顺序兼容
    const empty = mount(defineComponent({ render: () => shellWorkbenchPanels.agentChat({
      title: 'T', messages: [], composer: {
        value: '', placeholder: 'P', order: [],
        menu: [{ id: 'a', label: 'A' }],
        onMore: () => {},
        autoApprove: { label: '自动' },
        agent: { label: 'Agent' },
        model: { label: 'M' },
        microphone: { title: '语音' },
        send: { label: '发送', onSend: () => {} },
      } as never,
    }) as never }))
    expect(controlOrder(empty.element)).toEqual(['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send'])
    empty.unmount(); wb.unmount()
  })

  it('3. 描述符隐藏输入栏控件：六控件与 footer 均不渲染', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'workbuddy',
      descriptor: {
        controls: {
          plus: { visible: false },
          autoApprove: { visible: false },
          agent: { visible: false },
          model: { visible: false },
          microphone: { visible: false },
          send: { visible: false },
          footer: { visible: false },
        },
      },
    })
    expect(w.find('[data-composer-more]').exists()).toBe(false)
    expect(w.find('[data-composer-approve]').exists()).toBe(false)
    expect(w.find('[data-composer-agent]').exists()).toBe(false)
    expect(w.find('[data-composer-model]').exists()).toBe(false)
    expect(w.find('[data-composer-mic]').exists()).toBe(false)
    expect(w.find('.an-wb-chat__send').exists()).toBe(false)
    expect(w.find('.an-wb-chat__footer').exists()).toBe(false)
    expect(w.find('[data-composer-menu="plus"]').exists()).toBe(false)
    w.unmount()
  })

  it('4. 描述符重排输入栏控件：未列出补后、未知忽略、重复去重', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'workbuddy',
      descriptor: { order: ['send', 'microphone', 'bogus', 'plus', 'send'] },
    })
    expect(controlOrder(w.element)).toEqual(['send', 'plus', 'autoApprove', 'agent', 'model'])
    // 隐藏与重排叠加：隐藏项不占位
    const w2 = render('canonical::composer::1', {
      preset: 'workbuddy',
      descriptor: { order: ['model', 'plus'], controls: { send: { visible: false }, autoApprove: { visible: false } } },
    })
    expect(controlOrder(w2.element)).toEqual(['model', 'plus', 'agent'])
    w.unmount(); w2.unmount()
  })

  it('5. 描述符改输入栏标签/图标/标题与占位/底部文案', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'fifth',
      descriptor: {
        text: {
          placeholder: '新占位文案',
          sendLabel: '发出去',
          approvalLabel: '全自动审批',
          agentLabel: '编码助手',
          modelLabel: '极速模型',
          footer: '12 tokens',
        },
        controls: {
          autoApprove: { icon: 'lock', title: '审批标题' },
          microphone: { title: '按住说话', icon: 'mic' },
          agent: { label: '领航员', icon: 'robot' },
        },
      },
    })
    expect(w.find('textarea').attributes('placeholder')).toBe('新占位文案')
    expect(w.find('.an-wb-chat__send').attributes('aria-label')).toBe('发出去')
    expect(w.find('[data-composer-approve]').text()).toContain('全自动审批')
    expect(w.find('[data-composer-agent]').text()).toContain('领航员')
    expect(w.find('[data-composer-model]').text()).toContain('极速模型')
    expect(w.find('.an-wb-chat__footer').text()).toContain('12 tokens')
    w.unmount()
  })

  it('6. 描述符整体替换四组菜单数组', () => {
    const published: unknown[] = []
    const { render } = createSuite((_id, payload) => published.push(payload))
    const w = render('canonical::composer::1', {
      preset: 'fifth',
      descriptor: {
        menus: {
          tools: [{ id: 't1', label: '自定义工具甲' }],
          autoMenu: [{ id: 'a1', label: '审批甲' }],
          agentMenu: [{ id: 'g1', label: '助手甲' }],
          modelMenu: [{ id: 'auto', label: '自动', variant: 'auto' }, { id: 'm1', label: '模型甲', group: '组甲', provider: 'p' }],
        },
      },
    })
    expect(w.find('[data-composer-menu="plus"]').text()).toContain('自定义工具甲')
    expect(w.find('[data-composer-menu="plus"]').text()).not.toContain('附件')
    expect(w.find('[data-composer-menu="approve"]').text()).toContain('审批甲')
    expect(w.find('[data-composer-menu="agent"]').text()).toContain('助手甲')
    expect(w.find('[data-composer-menu="model"]').text()).toContain('模型甲')
    expect(w.find('[data-composer-menu="model"]').text()).not.toContain('Claude Sonnet')
    // 菜单条目回调仍通：点 plus 菜单自定义项
    const btn = w.findAll('[data-composer-menu="plus"] button').find((b) => b.text().includes('自定义工具甲'))
    expect(btn).toBeTruthy()
    btn!.trigger('click')
    expect(published.length).toBeGreaterThan(0)
    w.unmount()
  })

  it('7. 会话列表描述符：文案覆盖、导航/底部替换、搜索与新建显隐', () => {
    const { render } = createSuite()
    const w = render('canonical::session-list::1', {
      preset: 'workbuddy',
      descriptor: {
        text: {
          title: '自定义列表标题',
          newLabel: '开新局',
          searchPlaceholder: '搜点什么',
          searchShortcut: 'Ctrl+F',
          projectName: '我的项目',
          emptyText: '空空如也',
          barLabel: '分区',
        },
        items: {
          nav: [{ id: 'n1', label: '导航甲', icon: 'folder' }],
          footer: [{ id: 'f1', label: '底部甲', icon: 'robot' }],
        },
      },
    })
    expect(w.find('.an-wb-tasklist__new').text()).toContain('开新局')
    expect(w.find('.an-wb-tasklist__search input').attributes('placeholder')).toBe('搜点什么')
    expect(w.find('.an-wb-tasklist__search').text()).toContain('Ctrl+F')
    expect(w.find('[data-part-nav] [data-nav="n1"]').text()).toContain('导航甲')
    expect(w.find('[data-part-nav] [data-nav="discover"]').exists()).toBe(false)
    expect(w.find('[data-part-footer] [data-footer="f1"]').text()).toContain('底部甲')
    expect(w.find('[data-part-footer] [data-footer="user"]').exists()).toBe(false)
    // 无会话时项目区不渲染，空态文案可见
    expect(w.text()).toContain('空空如也')
    expect(w.find('.an-wb-tasklist__bar').text()).toContain('分区')

    const hidden = render('canonical::session-list::1', {
      preset: 'workbuddy',
      descriptor: { controls: { search: { visible: false }, new: { visible: false } } },
    })
    expect(hidden.find('.an-wb-tasklist__search').exists()).toBe(false)
    expect(hidden.find('.an-wb-tasklist__new').exists()).toBe(false)
    w.unmount(); hidden.unmount()
  })

  it('8. 主对话描述符：标题/空态/IDE 快捷/欢迎文案覆盖', () => {
    const { render } = createSuite()
    const hero = render('canonical::conversation::1', {
      preset: 'fifth',
      descriptor: {
        text: { title: '新对话标题' },
        items: {
          suggestions: [{ id: 's1', title: '建议甲', detail: '说明甲' }],
        },
      },
    })
    expect(hero.find('.an-wb-chat__title').text()).toBe('新对话标题')
    expect(hero.find('.an-wb-chat__welcome h1').text()).toBe('新对话标题')
    expect(hero.find('[data-suggestion="s1"]').text()).toContain('建议甲')
    expect(hero.find('[data-suggestion="fifth-map"]').exists()).toBe(false)

    const empty = render('canonical::conversation::1', {
      preset: 'workbuddy',
      descriptor: {
        text: { title: '空态标题', emptyText: '自定义空态文案' },
        items: { ideShortcuts: [{ label: '快捷甲', shortcut: 'Ctrl+J', description: '说明' }] },
      },
    })
    expect(empty.find('.an-wb-chat__title').text()).toBe('空态标题')
    expect(empty.find('.an-wb-chat__welcome h1').text()).toBe('空态标题')
    expect(empty.find('[data-wb-ide-shortcuts]').text()).toContain('快捷甲')
    expect(empty.find('[data-wb-ide-shortcuts]').text()).toContain('Ctrl+J')
    hero.unmount(); empty.unmount()
  })

  it('9. 上下文侧栏描述符：标题/空态/快捷动作/标签页/文件与工具显隐', async () => {
    const { render } = createSuite()
    const w = render('canonical::context::1', {
      preset: 'fifth',
      descriptor: {
        text: { title: '上下文标题', emptyTitle: '没有东西', emptyDetail: '先加点文件' },
        items: {
          quickActions: [
            { id: 'add_file_now', label: '加文件', icon: 'file' },
            { id: 'run_tool_now', label: '跑工具', icon: 'terminal' },
          ],
        },
      },
    })
    expect(w.find('.an-wb__title').text()).toBe('上下文标题')
    expect(w.find('.an-wb-state--empty').text()).toContain('没有东西')
    expect(w.find('.an-wb-state--empty').text()).toContain('先加点文件')
    expect(w.find('[data-quick-actions]').text()).toContain('加文件')
    expect(w.find('[data-action="new_chat"]').exists()).toBe(false)

    const tabs = render('canonical::context::1', {
      preset: 'fifth',
      descriptor: { items: { tabs: [{ id: 'ctx', label: '上下文页' }, { id: 'more', label: '更多页' }] } },
    })
    expect(tabs.find('.an-wb-context').text()).toContain('上下文页')
    expect(tabs.find('.an-wb-context').text()).toContain('更多页')

    // 隐藏文件与工具：触发动作后不出现文件卡/活动行
    const hidden = render('canonical::context::1', {
      preset: 'fifth',
      descriptor: {
        controls: { files: { visible: false }, tools: { visible: false } },
        items: {
          quickActions: [
            { id: 'add_file_now', label: '加文件', icon: 'file' },
            { id: 'run_tool_now', label: '跑工具', icon: 'terminal' },
          ],
        },
      },
    })
    await hidden.find('[data-action="add_file_now"]').trigger('click')
    await hidden.find('[data-action="run_tool_now"]').trigger('click')
    expect(hidden.find('.an-wb-filecard').exists()).toBe(false)
    expect(hidden.find('.an-wb-activity').exists()).toBe(false)
    expect(hidden.find('.an-wb-context__meta').text()).toContain('0 次工具')
    w.unmount(); tabs.unmount(); hidden.unmount()
  })

  it('10. 四块根元素带 data-h6-block-appearance、内联 CSS 变量与作用域 CSS 标签', () => {
    const { render } = createSuite()
    for (const type of TYPES) {
      const w = render(type, {
        preset: 'fifth',
        descriptor: {
          style: {
            vars: { '--h6-accent': '#123456', '--h6-gap': '8px' },
            css: '.card, .title { color: red; }\n&:hover { opacity: 0.8; }',
          },
        },
      })
      const block = MAP[type]
      const root = w.element as HTMLElement
      expect(root.classList.contains('h6-block-appearance'), `${block} 根元素 class`).toBe(true)
      expect(root.getAttribute('data-h6-block-appearance')).toBe(block)
      const styleAttr = root.getAttribute('style') || ''
      expect(styleAttr).toContain('height: 100%')
      expect(root.style.getPropertyValue('--h6-accent')).toBe('#123456')
      expect(root.style.getPropertyValue('--h6-gap')).toBe('8px')
      expect(root.style.flexDirection).toBe('column')
      const cssNode = root.querySelector('style[data-h6-block-appearance-css]')
      expect(cssNode, `${block} 作用域 CSS 标签`).toBeTruthy()
      const cssText = cssNode!.textContent || ''
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"] .card`)
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"] .title`)
      expect(cssText).toContain(`[data-h6-block-appearance="${block}"]:hover`)
      expect(cssText).toContain('color: red')
      w.unmount()
    }
  })

  it('11. 空/非法 style.css 不输出 style 标签；无描述符时根元素只有基础内联样式', () => {
    const { render } = createSuite()
    const empty = render('canonical::composer::1', {
      preset: 'fifth',
      descriptor: { style: { css: '   ' } },
    })
    const root = empty.element as HTMLElement
    expect(root.querySelector('style[data-h6-block-appearance-css]')).toBeNull()
    const baseStyle = root.getAttribute('style') || ''
    expect(baseStyle).toContain('height: 100%')
    expect(baseStyle).toContain('min-height: 0')
    expect(baseStyle).toContain('display: flex')
    expect(baseStyle).toContain('flex-direction: column')
    expect(baseStyle).not.toContain('--')
    const plain = render('canonical::composer::1', { preset: 'fifth' })
    expect((plain.element as HTMLElement).getAttribute('data-h6-block-appearance')).toBe('composer')
    expect((plain.element as HTMLElement).querySelector('style[data-h6-block-appearance-css]')).toBeNull()
    empty.unmount(); plain.unmount()
  })

  it('12. 描述符与 h6PresetId / h6Mix 叠加：保留预设与混搭，仅覆盖描述符字段', () => {
    const mixed = resolveStyle('deepseek', { composer: 'evox' }, {
      text: { placeholder: '描述符占位' },
      order: ['send', 'plus'],
      controls: { agent: { visible: false } },
    }) as any
    expect(mixed.skin).toBe('standard')
    expect(mixed.badge).toBe('本壳')
    expect(mixed.composer.parts.composer).toBe('card')
    expect(mixed.composer.placeholder).toBe('描述符占位')
    expect(mixed.composer.modelLabel).toBe('Hy4.1 flash')
    expect(mixed.conversation.emptyText).toBe('开始与 Agent 对话')
    expect(mixed.order).toEqual(['send', 'plus'])
    expect(mixed.descriptor).toBeTruthy()
    expect(mixed.appearance).toBeTruthy()

    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'deepseek',
      mix: { composer: 'evox' },
      descriptor: { text: { placeholder: '描述符合并占位' }, order: ['send', 'plus'], controls: { agent: { visible: false } } },
    })
    expect(w.find('textarea').attributes('placeholder')).toBe('描述符合并占位')
    expect(w.find('[data-composer-model]').text()).toContain('Hy4.1 flash')
    expect(w.find('[data-composer-agent]').exists()).toBe(false)
    expect(controlOrder(w.element)).toEqual(['send', 'plus', 'autoApprove', 'model'])
    w.unmount()
  })

  it('13. 非法描述符被归一化忽略：返回值与无描述符一致', () => {
    const plain = resolveStyle('fifth', null) as any
    expect(resolveStyle('fifth', null, 'not-an-object')).toEqual(plain)
    expect(resolveStyle('fifth', null, { unknown: 1, controls: { x: 'bad' }, style: { vars: { '--x': '1;2' } } })).toEqual(plain)
  })

  it('14. 描述符 layout.slots 经 boards 转发：按槽位渲染、空格占位、压过 order', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'workbuddy',
      descriptor: {
        order: ['send', 'plus'],
        layout: {
          slots: [
            { id: 'col3', control: 'model' },
            { id: 'col1', control: 'plus' },
            { id: 'col5', control: 'send' },
            { id: 'col2', control: 'bogus' },
          ],
        },
      },
    })
    const slots = Array.from((w.element as HTMLElement).querySelectorAll<HTMLElement>('.an-wb-chat__tools [data-composer-slot]'))
    expect(slots.map((el) => el.getAttribute('data-composer-slot'))).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(slots.map((el) => el.getAttribute('data-composer-control') || '')).toEqual(['plus', '', 'model', '', 'send', ''])
    expect(w.find('[data-composer-slot="col2"] [data-composer-slot-empty]').exists()).toBe(true)
    expect(w.findAll('[data-composer-control]').map((e) => e.attributes('data-composer-control'))).toEqual(['plus', 'model', 'send'])
    expect(w.findAll('.an-wb-chat__tools > .an-wb__spacer').length).toBe(0)
    w.unmount()
  })

  it('15. 未给 layout.slots：boards 按中性底子转发 PRESET_LAYOUTS 固定槽位（五预设入口收敛）', () => {
    const presetIds = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']
    const expected = ['plus', 'autoApprove', 'agent', 'model', '', 'send']
    const layouts = PRESET_LAYOUTS as Record<string, { slots: Array<{ id: string; control?: string }> }>
    for (const preset of presetIds) {
      const { render } = createSuite()
      const w = render('canonical::composer::1', { preset })
      const slots = Array.from((w.element as HTMLElement).querySelectorAll<HTMLElement>('.an-wb-chat__tools [data-composer-slot]'))
      expect(slots.map((el) => el.getAttribute('data-composer-slot')), `${preset} 槽位`).toEqual(layouts.fifth.slots.map((s) => s.id))
      expect(slots.map((el) => el.getAttribute('data-composer-control') || ''), `${preset} 控件落位`).toEqual(expected)
      expect(Array.from((w.element as HTMLElement).querySelectorAll<HTMLElement>('[data-composer-control]')).map((el) => el.getAttribute('data-composer-control')), `${preset} 无重复`).toEqual(expected.filter(Boolean))
      w.unmount()
    }
  })

  it('16. 未给 layout 且描述符给 order：保留旧兼容路径', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', { preset: 'workbuddy', descriptor: { order: ['send', 'plus'] } })
    expect(controlOrder(w.element)).toEqual(['send', 'plus', 'autoApprove', 'agent', 'model'])
    expect(w.findAll('[data-composer-slot]').length).toBe(0)
    w.unmount()
  })

  it('17. 描述符菜单顺序与显隐/禁用经 boards 转发：过滤 visible:false、保序、透传 disabled', () => {
    const { render } = createSuite()
    const w = render('canonical::composer::1', {
      preset: 'fifth',
      descriptor: {
        menus: {
          tools: [
            { id: 't2', label: '工具乙' },
            { id: 't1', label: '工具甲', visible: false },
            { id: 't3', label: '工具丙', disabled: true },
            { id: 't4', label: '工具丁' },
          ],
          autoMenu: [
            { id: 'a2', label: '审批乙' },
            { id: 'a1', label: '审批甲', visible: false },
            { id: 'a3', label: '审批丙', disabled: true },
          ],
          agentMenu: [
            { id: 'g2', label: '助手乙' },
            { id: 'g1', label: '助手甲', disabled: true },
            { id: 'g3', label: '助手丙', visible: false },
          ],
          modelMenu: [
            { id: 'm2', label: '模型乙', group: '组乙' },
            { id: 'm1', label: '模型甲', group: '组甲', visible: false },
            { id: 'm3', label: '模型丙', group: '组丙', disabled: true },
          ],
        },
      },
    })
    const actions = (menu: string) => w.findAll(`[data-composer-menu="${menu}"] [data-action]`).map((e) => e.attributes('data-action'))
    expect(actions('plus')).toEqual(['t2', 't3', 't4'])
    expect(actions('approve')).toEqual(['a2', 'a3'])
    expect(actions('agent')).toEqual(['g2', 'g1'])
    expect(actions('model')).toEqual(['m2', 'm3'])
    expect(w.find('[data-composer-menu="plus"] [data-action="t3"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-composer-menu="approve"] [data-action="a3"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-composer-menu="agent"] [data-action="g1"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-composer-menu="model"] [data-action="m3"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-composer-menu="plus"] [data-action="t1"]').exists()).toBe(false)
    expect(w.find('[data-composer-menu="model"] [data-action="m1"]').exists()).toBe(false)
    w.unmount()
  })

  it('18. behaviorStyleOf 空输入/无行为层/全禁用一律返回空串', () => {
    expect(behaviorStyleOf(undefined)).toBe('')
    expect(behaviorStyleOf(null)).toBe('')
    expect(behaviorStyleOf('not-an-object')).toBe('')
    expect(behaviorStyleOf({})).toBe('')
    expect(behaviorStyleOf({ behavior: null })).toBe('')
    expect(behaviorStyleOf({ behavior: {} })).toBe('')
    expect(behaviorStyleOf({ behavior: { hover: { enabled: false }, active: { enabled: false } } })).toBe('')
  })

  it('19. 行为层悬停/点击态落到四块真实板块 DOM/CSS；无 behavior 时无任何行为节点', () => {
    const descriptor = {
      behavior: {
        hover: { enabled: true, opacity: 0.86, scale: 1.02, transition: 'all 180ms ease', cursor: 'pointer', vars: { '--an-wb-hover': 'var(--an-wb-accent)' } },
        active: { enabled: true, opacity: 0.72, scale: 0.98, transition: 'all 90ms ease', cursor: 'grab', vars: { '--an-wb-selected': 'var(--an-wb-hover)' } },
      },
    }
    const css = behaviorStyleOf(descriptor)
    expect(css).toContain('[data-h6-behavior]:hover')
    expect(css).toContain('[data-h6-behavior]:active')
    expect(css).toContain('--an-h6-hover-opacity: 0.86')
    expect(css).toContain('--an-h6-active-scale: 0.98')
    expect(css).toContain('cursor: pointer')
    expect(css).toContain('cursor: grab')

    const { render } = createSuite()
    for (const type of TYPES) {
      const w = render(type, { preset: 'fifth', descriptor })
      const root = w.element as HTMLElement
      const panel = root.querySelector<HTMLElement>('[data-h6-behavior]')
      expect(panel, `${MAP[type]} 行为标记`).toBeTruthy()
      const node = root.querySelector<HTMLStyleElement>('style[data-h6-behavior-css]')
      expect(node, `${MAP[type]} 行为 CSS 标签`).toBeTruthy()
      const text = node!.textContent || ''
      expect(text).toContain(`[data-h6-behavior="${panel!.getAttribute('data-h6-behavior')}"]:hover`)
      expect(text).toContain(`[data-h6-behavior="${panel!.getAttribute('data-h6-behavior')}"]:active`)
      expect(text).toContain('opacity: var(--an-h6-hover-opacity)')
      expect(text).toContain('opacity: var(--an-h6-active-opacity)')
      expect(text).toContain('transform: scale(var(--an-h6-hover-scale))')
      expect(text).toContain('transform: scale(var(--an-h6-active-scale))')
      expect(text).toContain('cursor: pointer')
      expect(text).toContain('cursor: grab')
      expect(root.querySelector('style[data-h6-block-appearance-css]')).toBeNull()
      w.unmount()
    }
    const plain = render('canonical::composer::1', { preset: 'fifth' })
    expect((plain.element as HTMLElement).querySelector('[data-h6-behavior]')).toBeNull()
    expect((plain.element as HTMLElement).querySelector('style[data-h6-behavior-css]')).toBeNull()
    plain.unmount()
  })

  it('20. 行为层变量与底色全部走 --an-* 变量，不写死色值', () => {
    const css = behaviorStyleOf({
      behavior: {
        hover: { opacity: 0.9, vars: { '--an-wb-hover': 'var(--an-wb-accent)' } },
        active: { opacity: 0.7, vars: { '--an-wb-selected': 'var(--an-wb-hover)' } },
      },
    })
    expect(css).toContain('--an-h6-hover-opacity: 0.9')
    expect(css).toContain('--an-h6-active-opacity: 0.7')
    expect(css).toContain('--an-wb-hover: var(--an-wb-accent)')
    expect(css).toContain('--an-wb-selected: var(--an-wb-hover)')
    expect(css).toContain('var(--an-wb-hover)')
    expect(css).toContain('var(--an-wb-selected)')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).not.toMatch(/rgba?\(/i)
  })

  it('21. 非法/危险 CSS 与变量名不穿透到行为层输出与真实板块', () => {
    const descriptor = {
      behavior: {
        hover: {
          enabled: true,
          opacity: 0.9,
          transition: 'all 1s; } body { display: none',
          cursor: 'expression(alert(1))',
          vars: {
            '--an-wb-selected': 'var(--an-wb-accent)',
            '--an-wb-hover': 'url(javascript:alert(1))',
            '--an-wb-text': 'red; background: url(javascript:evil)',
            color: 'red',
            '--evil': 'x',
            '--an-inject': '@import url(https://evil.test/x.css)',
          },
        },
        active: { enabled: false },
      },
    }
    const css = behaviorStyleOf(descriptor)
    expect(css).toContain('opacity: var(--an-h6-hover-opacity)')
    expect(css).toContain('--an-wb-selected: var(--an-wb-accent)')
    for (const bad of ['javascript:', 'url(', 'expression(', '@import', '<script', '</style', 'color: red', '--evil:', 'display: none; }']) {
      expect(css).not.toContain(bad)
    }
    const { render } = createSuite()
    const w = render('canonical::composer::1', { preset: 'fifth', descriptor })
    const text = (w.element as HTMLElement).querySelector('style[data-h6-behavior-css]')?.textContent || ''
    expect(text).toContain('var(--an-wb-accent)')
    for (const bad of ['javascript:', 'url(', 'expression(', '@import', '<script', '</style', 'color: red', '--evil:', 'display: none; }']) {
      expect(text).not.toContain(bad)
    }
    w.unmount()
  })

  it('A 板块节点 data.controlLayout 透传给真实 composer：控件 props 驱动版面（无布局时不出现）', () => {
    const { render } = createSuite()
    const bare = render('canonical::composer::1', { preset: 'fifth' })
    expect(bare.find('[data-composer-controls]').exists()).toBe(false)
    bare.unmount()

    const w = render('canonical::composer::1', {
      preset: 'fifth',
      controlLayout: [
        {
          id: 'ca-1', typeId: 'dsh.auto-review', slot: 'bottom', order: 0, span: 4,
          props: {
            items: [
              { label: '板块审查甲', enabled: true, isDefault: true },
              { label: '板块审查乙', enabled: true },
            ],
            value: '板块审查甲',
          },
        },
        { id: 'ci-1', typeId: 'dsh.input', slot: 'stage', order: 0, span: 4, props: { placeholder: '板块占位', rows: 2 } },
      ],
    })
    const root = w.element as HTMLElement
    expect(root.querySelector('[data-composer-controls]')).not.toBeNull()
    expect((root.querySelector('textarea.an-wb-chat__input') as HTMLTextAreaElement).getAttribute('placeholder')).toBe('板块占位')
    const menu = root.querySelector('[data-composer-menu="approve"]') as HTMLElement | null
    expect(menu).not.toBeNull()
    expect(menu!.textContent).toContain('板块审查甲')
    expect(menu!.textContent).toContain('板块审查乙')
    w.unmount()
  })
})
