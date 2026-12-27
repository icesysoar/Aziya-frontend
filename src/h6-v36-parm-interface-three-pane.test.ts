// @vitest-environment jsdom
// h6-v36-parm-interface-three-pane.test.ts — 编辑参数界面：Houdini 三栏（可用类型 / 已使用 / 外形预览）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { hdaTypeParmInterface, replaceHdaParmDoc } from './hda-parm-interface-store.ts'
import { setHdaParmTransport } from './hda-parm-interface-sync.ts'

const DEF = {
  input: {
    required: {
      text: ['STRING', { label: '文本' }],
      count: ['INT', { label: '次数', default: 1 }],
    },
    optional: { flag: ['BOOLEAN', { label: '开关' }] },
  },
  input_order: { required: ['text', 'count'], optional: ['flag'] },
  output: ['STRING'], output_name: ['text'],
}

function makeNode() {
  return {
    id: 'n1', type: 'demo.parm', selected: true, position: { x: 0, y: 0 },
    data: { title: '参数节点', widgetValues: { text: 'hi', count: 2, flag: false } },
  }
}

const q = (sel: string) => document.body.querySelector(sel) as HTMLElement | null
async function click(el: HTMLElement | null) {
  if (!el) throw new Error('click target not found')
  el.click()
  await nextTick()
}
async function openIface(w: any) {
  await click(w.find('[data-parm-gear]').element as HTMLElement)
  await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
  replaceHdaParmDoc({})
  setHdaParmTransport(async () => undefined)
})
afterEach(() => { document.body.innerHTML = ''; setHdaParmTransport(null); vi.restoreAllMocks() })

describe('V36 编辑参数界面三栏结构', () => {
  it('1. 三栏同屏：左可用类型 / 中已使用 / 右外形预览，顺序固定', async () => {
    const w = mount(RightPanel, {
      attachTo: document.body,
      props: { nodes: [makeNode()], nodeDefs: { 'demo.parm': DEF }, panelMode: 'node' },
    })
    await nextTick()
    await openIface(w)
    const panes = Array.from(document.body.querySelectorAll('[data-parm-iface-pane]')).map((el) => el.getAttribute('data-parm-iface-pane'))
    expect(panes).toEqual(['available', 'used', 'preview'])
    expect(q('[data-spare-empty]')).toBeTruthy()
    expect(Array.from(document.body.querySelectorAll('[data-spare-type-choice]')).map((el) => el.getAttribute('data-spare-type-choice'))).toEqual(['number', 'string', 'toggle'])
    w.unmount()
  })

  it('2. 左栏选类型：点击字符串后该项为选中态，新增备用参数仍走原写口', async () => {
    const w = mount(RightPanel, {
      attachTo: document.body,
      props: { nodes: [makeNode()], nodeDefs: { 'demo.parm': DEF }, panelMode: 'node' },
    })
    await nextTick()
    await openIface(w)
    await click(q('[data-spare-type-choice="string"]'))
    expect(q('[data-spare-type-choice="string"]')?.getAttribute('aria-pressed')).toBe('true')
    const name = q('[data-spare-name]') as HTMLInputElement
    const label = q('[data-spare-label]') as HTMLInputElement
    const def = q('[data-spare-default]') as HTMLInputElement
    name.value = 'note'; name.dispatchEvent(new Event('input', { bubbles: true }))
    label.value = '备注'; label.dispatchEvent(new Event('input', { bubbles: true }))
    def.value = 'hello'; def.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    await click(q('[data-spare-add]'))
    const ev = w.emitted('update-node-meta') || []
    expect((ev[ev.length - 1] as any)?.[1]).toEqual({ spareParams: [{ key: 'note', label: '备注', type: 'string', defaultValue: 'hello' }] })
    w.unmount()
  })

  it('3. 右栏预览吃最终参数树：隐藏/排序/标签覆盖都在预览里即时体现', async () => {
    const w = mount(RightPanel, {
      attachTo: document.body,
      props: { nodes: [makeNode()], nodeDefs: { 'demo.parm': DEF }, panelMode: 'node' },
    })
    await nextTick()
    await openIface(w)
    const cells = () => Array.from(document.body.querySelectorAll('[data-parm-preview-cell]')).map((el) => el.getAttribute('data-parm-preview-cell'))
    expect(cells()).toEqual(['text', 'count', 'flag'])
    await click(q('[data-parm-iface-move="down:text"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ order: ['count', 'text', 'flag'] })
    expect(cells()).toEqual(['count', 'text', 'flag'])
    await click(q('[data-parm-iface-toggle="hidden:count"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ order: ['count', 'text', 'flag'], entries: { count: { hidden: true } } })
    expect(cells()).toEqual(['text', 'flag'])
    w.unmount()
  })
})
