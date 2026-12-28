// @vitest-environment jsdom
// 元素级混搭渲染锁：描述符 elements 经 resolveElementAppearance(ELEMENT_STYLES) 落到
// agentChat 的 data-az-el / data-az-el-shape / 内联样式；无描述符时一个标记都不出现。
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'

const TYPES = ['canonical::composer::1']

function createSuite() {
  const boards = createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode() {},
  } as never) as Record<string, any>
  const render = (descriptor?: unknown) => {
    const data: Record<string, unknown> = { h6PresetId: 'fifth', widgetValues: {} }
    if (descriptor !== undefined) data.blockAppearance = descriptor
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: TYPES[0], nodeType: TYPES[0], title: '输入栏', widgetValues: {} },
      node: { id: 'h6_node', type: TYPES[0], data },
      widgetValues: {}, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    return mount(defineComponent({ render: () => h(boards.composer, props) }))
  }
  return { render }
}

describe('元素级混搭渲染', () => {
  it('1. 无描述符：composer 板上不出现任何 data-az-el 标记', () => {
    const { render } = createSuite()
    const w = render()
    expect(w.findAll('[data-az-el]').length).toBe(0)
    w.unmount()
  })

  it('2. A 款外框 + B 款发送按钮 + C 款模型菜单：同板共存且各吃各的签名', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.frame': { shape: 'card' },
        'composer.btn.send': { from: 'workbuddy' },
        'menu.model': { from: 'deepseek' },
      },
    })
    const frame = w.find('[data-az-el="composer.frame"]')
    expect(frame.exists()).toBe(true)
    expect(frame.attributes('data-az-el-shape')).toBe('card')

    const send = w.find('[data-az-el="composer.btn.send"]')
    expect(send.exists()).toBe(true)
    expect(send.attributes('data-az-el-shape')).toBe('pill')
    expect((send.attributes('style') || '').replace(/:\s+/g, ':')).toContain('--az-el-btn-bg:var(--an-el-workbuddy-accent)')

    const menu = w.find('[data-az-el="menu.model"]')
    expect(menu.exists()).toBe(true)
    expect(menu.attributes('data-az-el-shape')).toBe('floating')

    const items = w.findAll('[data-az-el="menu.model.item"]')
    expect(items.length).toBeGreaterThan(0)
    w.unmount()
  })

  it('3. visible:false 与 geometry 走内联：model 隐藏标记、send 高度内联', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.btn.model': { visible: false },
        'composer.btn.send': { geometry: { height: '40px', radius: 'pill' } },
      },
    })
    const model = w.find('[data-az-el="composer.btn.model"]')
    expect(model.attributes('data-az-el-visible')).toBe('0')
    const send = w.find('[data-az-el="composer.btn.send"]')
    const style = (send.attributes('style') || '').replace(/:\s+/g, ':')
    expect(style).toContain('height:40px')
    expect(style).toContain('border-radius:999px')
    w.unmount()
  })

  it('4. 行/输入框/工具行也挂标记：composer.row 与 composer.input 存在', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.row': { shape: 'card' },
        'composer.input': { shape: 'soft' },
        'composer.btn.tools': { from: 'trae' },
        'composer.btn.agent': { from: 'evox' },
        'composer.btn.auto': { from: 'deepseek' },
      },
    })
    expect(w.find('[data-az-el="composer.row"]').exists()).toBe(true)
    expect(w.find('[data-az-el="composer.input"]').exists()).toBe(true)
    expect(w.find('[data-az-el="composer.btn.tools"]').attributes('data-az-el-shape')).toBe('square')
    expect(w.find('[data-az-el="composer.btn.agent"]').attributes('data-az-el-shape')).toBe('pill')
    expect(w.find('[data-az-el="composer.btn.auto"]').attributes('data-az-el-shape')).toBe('text')
    w.unmount()
  })

  it('5. position 落内联：side:right 推右、align:center 纵居中', () => {
    const { render } = createSuite()
    const w = render({
      base: 'fifth',
      elements: {
        'composer.btn.send': { position: { side: 'right', align: 'center' } },
      },
    })
    const send = w.find('[data-az-el="composer.btn.send"]')
    const style = (send.attributes('style') || '').replace(/:\s+/g, ':')
    expect(style).toContain('margin-inline-start:auto')
    expect(style).toContain('align-self:center')
    w.unmount()
  })
})