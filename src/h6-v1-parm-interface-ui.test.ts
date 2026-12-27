// @vitest-environment jsdom
// H6 V1 · 右栏实例作用域 UI 收紧 + 类型级写仍生效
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

function makeNode(over: Record<string, any> = {}) {
  return {
    id: 'n1', type: 'demo.parm', selected: true, position: { x: 0, y: 0 },
    data: { title: '参数节点', widgetValues: { text: 'hi', count: 2, flag: false } },
    ...over,
  }
}
function mountPanel(node: any = makeNode()) {
  return mount(RightPanel, {
    attachTo: document.body,
    props: { nodes: [node], nodeDefs: { 'demo.parm': DEF }, panelMode: 'node' },
  })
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
function lastMeta(w: any): Record<string, any> {
  const ev = w.emitted('update-node-meta') || []
  return ev[ev.length - 1]?.[1] || {}
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
  replaceHdaParmDoc({})
  setHdaParmTransport(async () => undefined)
})
afterEach(() => { document.body.innerHTML = ''; setHdaParmTransport(null); vi.restoreAllMocks() })

describe('H6 V1 · 实例作用域 UI 收紧', () => {
  it('实例作用域禁用顺序/标签/分组入口，仅隐藏开关可写且不越过白名单', async () => {
    const w = mountPanel()
    await nextTick()
    await openIface(w)
    await click(q('[data-parm-iface-scope="instance"]'))
    expect((q('[data-parm-iface-field="label:count"]') as HTMLInputElement)?.disabled).toBe(true)
    expect((q('[data-parm-iface-field="folder:count"]') as HTMLInputElement)?.disabled).toBe(true)
    expect((q('[data-parm-iface-move="down:text"]') as HTMLButtonElement)?.disabled).toBe(true)
    expect((q('[data-parm-iface-toggle="hidden:count"]') as HTMLButtonElement)?.disabled).not.toBe(true)
    await click(q('[data-parm-iface-toggle="hidden:count"]'))
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { hidden: true } } })
    w.unmount()
  })

  it('类型级作用域仍可改顺序 / 标签 / 分组', async () => {
    const w = mountPanel()
    await nextTick()
    await openIface(w)
    expect(q('[data-parm-iface-scope="type"]')?.getAttribute('aria-pressed')).toBe('true')
    expect((q('[data-parm-iface-field="label:count"]') as HTMLInputElement)?.disabled).not.toBe(true)
    await click(q('[data-parm-iface-move="down:text"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ order: ['count', 'text', 'flag'] })
    w.unmount()
  })

  it('老节点 data.parmInterface 带越权 label/order，渲染层只吃合法 hidden', async () => {
    const node = makeNode({
      data: {
        title: '参数节点',
        widgetValues: { text: 'hi', count: 2, flag: false },
        parmInterface: { order: ['flag', 'text', 'count'], entries: { count: { label: '越权改名', hidden: true } } },
      },
    })
    const w = mountPanel(node)
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'flag'])
    expect(w.text()).not.toContain('越权改名')
    w.unmount()
  })
})
