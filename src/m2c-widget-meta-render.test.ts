// @vitest-environment jsdom
// M2-c：契约 §13.2 的 hint / disablewhen / group / bind 在生产渲染器 createWidget 上真正生效（画布与属性栏共用这一处）
import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import { mount } from '@vue/test-utils'
import { createWidget } from './node-widget-renderers.ts'

function mountWidget(widget: unknown[], values: Record<string, unknown> = {}, opts: {
  connected?: (n: string, w: string) => boolean
  locked?: boolean
} = {}) {
  const vnode = createWidget(
    { name: 'mode', widget, type: 'STRING' },
    values,
    'n1',
    opts.connected || (() => false),
    '#2D9089',
    !!opts.locked,
  )
  // 直接看 VNode props：既能验渲染层真消费，也能验元数据没污染控件 props
  return { vnode: vnode as any, el: mount({ render: () => vnode! }).element as HTMLElement }
}

describe('M2-c hint：悬浮提示落到渲染出的控件（help 优先，不覆盖）', () => {
  it('只有 hint → 控件根节点带 title=hint', () => {
    const { el } = mountWidget(['STRING', { widget_type: 'text', hint: '选择运行模式' }])
    expect(el.getAttribute('title')).toBe('选择运行模式')
  })

  it('同时给了 help 与 hint → help 优先，不覆盖', () => {
    const { el } = mountWidget(['STRING', { widget_type: 'text', hint: 'hint 词', help: '正式帮助' }])
    expect(el.getAttribute('title')).toBe('正式帮助')
  })

  it('没给 hint/help → 不凭空加 title（既有渲染形状不变）', () => {
    const { el } = mountWidget(['STRING', { widget_type: 'text' }])
    expect(el.getAttribute('title')).toBeNull()
  })

  it('directory 控件的 title 是对话框标题，不能被 hint 顶掉', () => {
    const { vnode } = mountWidget(['STRING', { widget_type: 'directory', hint: '悬浮词', title: '选择目录' }])
    expect(vnode.props.title).not.toBe('悬浮词')
  })
})

describe('M2-c disablewhen：条件禁用（同节点 widget 严格相等，与连线/锁态叠加）', () => {
  it('单条件命中 → 控件 disabled；不命中 → 可用', () => {
    const widget = ['INT', { widget_type: 'int', disablewhen: [{ key: 'mode', equals: 'B' }] }]
    expect(mountWidget(widget, { mode: 'B' }).vnode.props.disabled).toBe(true)
    expect(mountWidget(widget, { mode: 'A' }).vnode.props.disabled).toBe(false)
  })

  it('多条件 AND：全命中才禁用', () => {
    const widget = ['INT', { widget_type: 'int', disablewhen: [{ key: 'a', equals: 1 }, { key: 'b', equals: 'x' }] }]
    expect(mountWidget(widget, { a: 1, b: 'x' }).vnode.props.disabled).toBe(true)
    expect(mountWidget(widget, { a: 1, b: 'y' }).vnode.props.disabled).toBe(false)
  })

  it('严格相等（Object.is）："0" 不命中 0', () => {
    const widget = ['INT', { widget_type: 'int', disablewhen: { key: 'a', equals: 0 } }]
    expect(mountWidget(widget, { a: 0 }).vnode.props.disabled).toBe(true)
    expect(mountWidget(widget, { a: '0' }).vnode.props.disabled).toBe(false)
  })

  it('与连线/锁态叠加，任一命中即禁用', () => {
    const widget = ['INT', { widget_type: 'int', disablewhen: [{ key: 'mode', equals: 'B' }] }]
    expect(mountWidget(widget, { mode: 'A' }, { locked: true }).vnode.props.disabled).toBe(true)
    expect(mountWidget(widget, { mode: 'B' }, { locked: false }).vnode.props.disabled).toBe(true)
    expect(mountWidget(widget, { mode: 'A' }, { connected: () => true }).vnode.props.disabled).toBe(true)
  })

  it('仍显示（不是隐藏）：disablewhen 命中时 VNode 不为 null', () => {
    const { vnode } = mountWidget(['INT', { widget_type: 'int', disablewhen: { key: 'mode', equals: 'B' } }], { mode: 'B' })
    expect(vnode).toBeTruthy()
  })
})

describe('M2-c group / bind：分组落属性、绑定不进控件 props', () => {
  it('group 落到 data-group；hint / disablewhen / group / bind 全不混进控件 props', () => {
    const { vnode } = mountWidget(['STRING', {
      widget_type: 'text',
      hint: '提示词',
      group: '基础',
      bind: 'node.tx',
      disablewhen: { key: 'mode', equals: 'B' },
    }], { mode: 'A' })
    expect(vnode.props['data-group']).toBe('基础')
    for (const key of ['hint', 'disablewhen', 'group', 'bind']) {
      expect(key in vnode.props, key).toBe(false)
    }
  })

  it('没有 group 时不写 data-group（存量形状不变）', () => {
    const { vnode } = mountWidget(['STRING', { widget_type: 'text' }])
    expect('data-group' in vnode.props).toBe(false)
  })
})
