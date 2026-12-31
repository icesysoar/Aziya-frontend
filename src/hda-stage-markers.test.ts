// @vitest-environment jsdom
/**
 * 守卫：预览输入栏在拆零件模式下每个按钮/文字/输入框都带 data-az-el 标记（平时无描述符不出现标记）；
 * 舞台按标记生成独立零件手柄，拖动后发出相对位移。
 */
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import HdaStage from './ui-HdaStage.vue'

function renderComposer(over: Record<string, unknown> = {}) {
  const composer: Record<string, unknown> = {
    value: '',
    placeholder: '占位',
    onInput: () => {},
    send: { label: '发送', onSend: () => {} },
    menu: [{ id: 't1', label: '工具' }],
    onMenuSelect: () => {},
    autoApprove: { label: '自动审批', menu: [{ id: 'a1', label: 'A' }], onMenuSelect: () => {} },
    agent: { label: 'Agent', menu: [{ id: 'g1', label: 'G' }], onMenuSelect: () => {} },
    model: { label: '模型', menu: [{ id: 'm1', label: 'M' }], onMenuSelect: () => {} },
    microphone: { title: '语音', onClick: () => {} },
    ...over,
  }
  return mount(defineComponent({
    render: () => shellWorkbenchPanels.agentChat({ title: 'T', messages: [], composer } as never) as never,
  }))
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => { document.body.innerHTML = '' })

describe('预览拆零件标记', () => {
  it('previewParts=true：输入框与各按钮都带 data-az-el 标记；缺省时一个都没有', () => {
    const plain = renderComposer()
    expect(plain.findAll('[data-az-el]')).toHaveLength(0)
    plain.unmount()

    const w = renderComposer({ previewParts: true })
    for (const id of ['composer.frame', 'composer.input', 'composer.row', 'composer.btn.tools', 'composer.btn.auto', 'composer.btn.agent', 'composer.btn.model', 'composer.btn.mic', 'composer.btn.send']) {
      expect(w.find(`[data-az-el="${id}"]`).exists(), id).toBe(true)
    }
    // 标记模式不改变外观：不带样式属性
    expect(w.find('[data-az-el="composer.btn.send"]').attributes('style')).toBeUndefined()
    w.unmount()
  })

  it('真实面板吃零件偏移：无描述符也打标记并落 translate 位移', () => {
    const w = renderComposer({ partOffsets: [{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 12, y: -5 }] })
    const send = w.find('[data-az-el="composer.btn.send"]')
    expect(send.exists()).toBe(true)
    expect((send.attributes('style') || '').replace(/:\s+/g, ':')).toContain('translate:12px -5px')
    // 未偏移的元素不因别人有偏移而冒出标记
    expect(w.find('[data-az-el="composer.btn.mic"]').exists()).toBe(false)
    w.unmount()
  })

  it('h6 板把 node.data.controlParts 透传给面板（真实节点/应用态同吃）', () => {
    const boards = createH6Boards({
      h, defineComponent,
      panels: shellWorkbenchPanels,
      controls: {},
      manifest: { id: 'h6-canonical-nodes', types: ['canonical::composer::1'] },
      log: { info() {}, warn() {}, error() {} },
      publishOutputs() {},
      registerNode() {},
    } as never) as Record<string, any>
    const data = {
      h6PresetId: 'fifth',
      widgetValues: {},
      blockAppearance: { base: 'fifth', elements: { 'composer.btn.send': { shape: 'pill' } } },
      controlParts: [{ block: 'canonical::composer::1', part: 'composer.btn.send', x: 9, y: 3 }],
    }
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: 'canonical::composer::1', nodeType: 'canonical::composer::1', title: '输入栏', widgetValues: {} },
      node: { id: 'h6_node', type: 'canonical::composer::1', data },
      widgetValues: {}, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    const w = mount(defineComponent({ render: () => h(boards.composer, props) }))
    const send = w.find('[data-az-el="composer.btn.send"]')
    expect(send.exists()).toBe(true)
    expect((send.attributes('style') || '').replace(/:\s+/g, ':')).toContain('translate:9px 3px')
    w.unmount()
  })
})

describe('舞台零件手柄', () => {
  function stubRects() {
    const orig = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
      if (this.hasAttribute('data-hs-stage')) return { left: 0, top: 0, width: 300, height: 300, right: 300, bottom: 300, x: 0, y: 0, toJSON() {} } as DOMRect
      if (this.getAttribute('data-az-el') === 'composer.btn.send') return { left: 100, top: 100, width: 40, height: 20, right: 140, bottom: 120, x: 100, y: 100, toJSON() {} } as DOMRect
      return orig.call(this)
    }
    // jsdom 无布局引擎：offsetWidth/Height 补桩，让尺寸归一比例可算
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return this.getAttribute('data-az-el') === 'composer.btn.send' ? 40 : 0 } })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.getAttribute('data-az-el') === 'composer.btn.send' ? 20 : 0 } })
    return () => {
      HTMLElement.prototype.getBoundingClientRect = orig
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight
    }
  }

  function stubStageSize(size = 300) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-hs-stage') ? size : 0 } })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-hs-stage') ? size : 0 } })
    return () => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
    }
  }

  it('按住真实元素本身即可拖动零件，实时发 part-live、松手发 part-move（关闭吸附取原始位移）', async () => {
    const restore = stubRects()
    try {
      const w = mount(HdaStage, {
        props: {
          blocks: [{ type: 'canonical::composer::1', label: '输入栏' }],
          placed: [{ id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'bottom', order: 0, span: 4, props: {} }],
          grid: { cols: 3, rows: 3, gap: 8, margin: 8, snap: false },
        },
        slots: {
          block: () => h('div', { 'data-az-el': 'composer.btn.send' }, '发送'),
        },
        attachTo: document.body,
      })
      await nextTick()
      const part = w.find('[data-az-el="composer.btn.send"]')
      expect(part.exists()).toBe(true)

      part.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }))
      await nextTick()
      // 悬停/选中的零件有描边与名称标签（不再给每个零件叠小抓手）
      const outline = w.find('[data-hs-part-outline="canonical::composer::1::composer.btn.send"]')
      expect(outline.exists()).toBe(true)
      expect(outline.text()).toContain('发送按钮')

      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 112, clientY: 95 }))
      await nextTick()
      expect(w.find('[data-hs-part-outline="canonical::composer::1::composer.btn.send"]').attributes('style')).toContain('left: 112px')
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 112, clientY: 95 }))
      await nextTick()
      const lives = (w.emitted('part-live') || []) as any[]
      expect(lives.length).toBeGreaterThan(0)
      expect(lives[lives.length - 1].slice(0, 2)).toEqual(['canonical::composer::1', 'composer.btn.send'])
      expect(lives[lives.length - 1][2]).toBe(12)
      expect(lives[lives.length - 1][3]).toBe(-5)
      const moves = (w.emitted('part-move') || []) as any[]
      expect(moves).toHaveLength(1)
      expect(moves[0].slice(0, 2)).toEqual(['canonical::composer::1', 'composer.btn.send'])
      expect(moves[0][2]).toBe(12)
      expect(moves[0][3]).toBe(-5)
      w.unmount()
    } finally {
      restore()
    }
  })

  it('拖动中 1:1 跟手不被吸附改写；松手排块落格（位置吸格点、宽高铺满该格）', async () => {
    const restoreRects = stubRects()
    const restoreSize = stubStageSize(300)
    try {
      const w = mount(HdaStage, {
        props: {
          blocks: [{ type: 'canonical::composer::1', label: '输入栏' }],
          placed: [{ id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'bottom', order: 0, span: 4, props: {} }],
          grid: { cols: 3, rows: 3, gap: 8, margin: 8, snap: true },
        },
        slots: { block: () => h('div', { 'data-az-el': 'composer.btn.send' }, '发送') },
        attachTo: document.body,
      })
      await nextTick()
      const part = w.find('[data-az-el="composer.btn.send"]')
      part.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }))
      // 拖到 (155, 95)：零件中心 (175,105) 落在格 (1,1)（x=105.33, y=105.33, w=h=89.33）
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 155, clientY: 95 }))
      await nextTick()
      // 拖动中元素严格按原始位移走（不被吸附改写）
      expect((part.element as HTMLElement).style.translate).toBe('55px -5px')
      // 排块占位：目标格高亮
      expect(w.find('[data-hs-drop-cell]').exists()).toBe(true)
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 155, clientY: 95 }))
      await nextTick()
      const moves = (w.emitted('part-move') || []) as any[]
      expect(moves).toHaveLength(1)
      // 落定：零件左上角吸到格 (1,1) 左上角（105.33-100 = 5.333）
      expect(moves[0][2]).toBeCloseTo(5.3333, 3)
      expect(moves[0][3]).toBeCloseTo(5.3333, 3)
      // 尺寸归一比例：格宽/原宽、格高/原高（铺格 scale 由面板呈现，舞台不覆盖宽高）
      expect(moves[0][4].sw).toBeCloseTo(2.2333, 3)
      expect(moves[0][4].sh).toBeCloseTo(4.4667, 3)
      // 落定动画：带过渡写到格点；舞台不覆盖宽高（尺寸归一面板 scale 呈现）
      expect((part.element as HTMLElement).style.transition).toContain('140ms')
      expect((part.element as HTMLElement).style.translate).toMatch(/^5\.3\d+px 5\.3\d+px$/)
      expect((part.element as HTMLElement).style.width).toBe('')
      expect((part.element as HTMLElement).style.height).toBe('')
      // 松手后占位格消失
      expect(w.find('[data-hs-drop-cell]').exists()).toBe(false)
      w.unmount()
    } finally {
      restoreSize()
      restoreRects()
    }
  })

  it('关闭吸附：不亮格不进格，松手坐标等于原始位移、不改宽高', async () => {
    const restoreRects = stubRects()
    const restoreSize = stubStageSize(300)
    try {
      const w = mount(HdaStage, {
        props: {
          blocks: [{ type: 'canonical::composer::1', label: '输入栏' }],
          placed: [{ id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'bottom', order: 0, span: 4, props: {} }],
          grid: { cols: 3, rows: 3, gap: 8, margin: 8, snap: false },
        },
        slots: { block: () => h('div', { 'data-az-el': 'composer.btn.send' }, '发送') },
        attachTo: document.body,
      })
      await nextTick()
      const part = w.find('[data-az-el="composer.btn.send"]')
      part.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }))
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 155, clientY: 95 }))
      await nextTick()
      expect(w.find('[data-hs-snapline="x"]').exists()).toBe(false)
      expect(w.find('[data-hs-snapline="y"]').exists()).toBe(false)
      expect(w.find('[data-hs-drop-cell]').exists()).toBe(false)
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 155, clientY: 95 }))
      await nextTick()
      const moves = (w.emitted('part-move') || []) as any[]
      expect(moves).toHaveLength(1)
      expect(moves[0][2]).toBe(55)
      expect(moves[0][3]).toBe(-5)
      expect(moves[0][4]).toBeUndefined()
      expect((part.element as HTMLElement).style.width).toBe('')
      w.unmount()
    } finally {
      restoreSize()
      restoreRects()
    }
  })
})
