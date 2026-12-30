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
})

describe('舞台零件手柄', () => {
  function stubRects() {
    const orig = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
      if (this.hasAttribute('data-hs-stage')) return { left: 0, top: 0, width: 300, height: 300, right: 300, bottom: 300, x: 0, y: 0, toJSON() {} } as DOMRect
      if (this.getAttribute('data-az-el') === 'composer.btn.send') return { left: 100, top: 100, width: 40, height: 20, right: 140, bottom: 120, x: 100, y: 100, toJSON() {} } as DOMRect
      return orig.call(this)
    }
    return () => { HTMLElement.prototype.getBoundingClientRect = orig }
  }

  it('按 data-az-el 生成手柄；拖动后发出相对位移（关闭吸附取原始位移）', async () => {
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
      const grip = w.find('[data-hs-part-grip="canonical::composer::1::composer.btn.send"]')
      expect(grip.exists()).toBe(true)
      expect(grip.attributes('data-hs-part')).toBe('composer.btn.send')
      expect(grip.attributes('title')).toContain('发送按钮')

      grip.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }))
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 112, clientY: 95 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 112, clientY: 95 }))
      await nextTick()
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
})
