// @vitest-environment jsdom
// HDA 式「编辑参数界面」：布局覆盖层接线（右栏参数树 + 弹窗产出 data.parmInterface）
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
    optional: {
      flag: ['BOOLEAN', { label: '开关' }],
    },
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
async function change(el: HTMLElement | null, value: string) {
  const input = el as HTMLInputElement | null
  if (!input) throw new Error('input not found')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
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

describe('HDA 编辑参数界面 · 布局覆盖', () => {
  it('弹窗按声明顺序列出全部参数；实例级不可调序，类型级上移/下移改顺序并落类型级 HDA 定义', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    expect(q('[data-parm-dialog="spare"]')).toBeTruthy()
    await click(q('[data-parm-iface-scope="instance"]'))
    const rows = Array.from(document.body.querySelectorAll('[data-parm-iface-row]')).map((el) => el.getAttribute('data-parm-iface-row'))
    expect(rows).toEqual(['text', 'count', 'flag'])
    expect((q('[data-parm-iface-move="up:text"]') as HTMLButtonElement).disabled).toBe(true)
    expect((q('[data-parm-iface-move="down:text"]') as HTMLButtonElement).disabled).toBe(true)
    await click(q('[data-parm-iface-move="down:text"]'))
    expect(w.emitted('update-node-meta')).toBeUndefined()
    // 类型级写顺序仍生效，不落 data.parmInterface
    await click(q('[data-parm-iface-scope="type"]'))
    await click(q('[data-parm-iface-move="down:text"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ order: ['count', 'text', 'flag'] })
    expect(lastMeta(w).parmInterface).toBeUndefined()
    await click(q('[data-parm-iface-move="up:flag"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ order: ['count', 'flag', 'text'] })
    w.unmount()
  })

  it('实例级仅隐藏开关可写；类型级无标签/同行/标签/分组写进 HDA 定义，清空回退声明', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    await click(q('[data-parm-iface-scope="instance"]'))
    await click(q('[data-parm-iface-toggle="hidden:count"]'))
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { hidden: true } } })
    expect((q('[data-parm-iface-toggle="nolabel:count"]') as HTMLButtonElement).disabled).toBe(true)
    expect((q('[data-parm-iface-toggle="joinnext:count"]') as HTMLButtonElement).disabled).toBe(true)
    expect((q('[data-parm-iface-field="label:count"]') as HTMLInputElement).disabled).toBe(true)
    expect((q('[data-parm-iface-field="folder:count"]') as HTMLInputElement).disabled).toBe(true)
    await click(q('[data-parm-iface-scope="type"]'))
    await click(q('[data-parm-iface-toggle="nolabel:count"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ entries: { count: { nolabel: true } } })
    await click(q('[data-parm-iface-toggle="joinnext:count"]'))
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ entries: { count: { nolabel: true, joinnext: true } } })
    await change(q('[data-parm-iface-field="label:count"]'), '次数（改）')
    expect(hdaTypeParmInterface('demo.parm')?.entries?.count.label).toBe('次数（改）')
    await change(q('[data-parm-iface-field="folder:count"]'), '重复/次数')
    expect(hdaTypeParmInterface('demo.parm')?.entries?.count.folder).toBe('重复/次数')
    await change(q('[data-parm-iface-field="folder:count"]'), '')
    expect(hdaTypeParmInterface('demo.parm')?.entries?.count.folder).toBeUndefined()
    w.unmount()
  })

  it('覆盖层在参数树里生效：顺序 / 标签覆盖 / 隐藏 / 无标签 都由同一棵树渲染', async () => {
    const node = makeNode({
      data: {
        title: '参数节点',
        widgetValues: { text: 'hi', count: 2, flag: false },
        parmInterface: {
          order: ['count', 'flag', 'text'],
          entries: { count: { label: '次数覆盖', nolabel: true }, text: { hidden: true } },
        },
      },
    })
    const w = mountPanel(node)
    await nextTick()
    const cells = w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))
    expect(cells).toEqual(['count', 'flag'])
    const row = w.find('.hpe-cell[data-port="count"]')
    expect(row.exists()).toBe(true)
    // count 行的标签被 nolabel 关掉
    const countRow = w.findAll('.hpe-row').find((r) => r.find('.hpe-cell[data-port="count"]').exists())
    expect(countRow?.find('.hpe-row__label').text()).not.toContain('次数覆盖')
    // flag 保留声明标签
    expect(w.text()).toContain('开关')
    w.unmount()
  })
})

describe('HDA 类型级定义（默认作用域）· 三层合并 · 导出包字段', () => {
  it('默认作用域 = 此类型全部节点：改动写类型级表不写 data.parmInterface，同类型另一颗立即跟着变', async () => {
    const nodeA = makeNode()
    const nodeB = makeNode({ id: 'n2', selected: false, data: { title: '参数节点B', widgetValues: { text: 'yo', count: 5, flag: true } } })
    const w = mountPanel(nodeA)
    w.setProps({ nodes: [nodeA, nodeB] })
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    expect(q('[data-parm-iface-scope="type"]')?.getAttribute('aria-pressed')).toBe('true')
    await click(q('[data-parm-iface-toggle="hidden:count"]'))
    expect(lastMeta(w).parmInterface).toBeUndefined()
    expect(hdaTypeParmInterface('demo.parm')).toEqual({ entries: { count: { hidden: true } } })
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'flag'])
    // 切换选中到同类型另一颗节点：类型级定义同样生效，节点自身 data 未被写入覆盖
    w.setProps({ nodes: [{ ...nodeA, selected: false }, { ...nodeB, selected: true }] })
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'flag'])
    expect((nodeA.data as Record<string, unknown>).parmInterface).toBeUndefined()
    expect((nodeB.data as Record<string, unknown>).parmInterface).toBeUndefined()
    w.unmount()
  })

  it('三层覆盖合并：包声明 < 类型级定义 < 节点实例覆盖', async () => {
    replaceHdaParmDoc({
      'demo.parm': { order: ['flag', 'text', 'count'], entries: { text: { label: '类型改名' } } },
    })
    const node = makeNode({
      data: {
        title: '参数节点',
        widgetValues: { text: 'hi', count: 2, flag: false },
        parmInterface: { entries: { count: { hidden: true } } },
      },
    })
    const w = mountPanel(node)
    await nextTick()
    const cells = w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))
    // 类型级定顺序与改名生效；实例级隐藏叠加生效
    expect(cells).toEqual(['flag', 'text'])
    expect(w.text()).toContain('类型改名')
    w.unmount()
  })

  it('类型级定义可导出为包字段文本（固化进 registerNode）', async () => {
    replaceHdaParmDoc({ 'demo.parm': { order: ['count', 'text', 'flag'] } })
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    await click(q('[data-parm-iface-export]'))
    const text = q('[data-parm-iface-export-text]')?.textContent || ''
    expect(text).toContain('parmInterface: {')
    expect(text).toContain('"order"')
    w.unmount()
  })

  it('清除此类型的 HDA 定义：类型级清空后回落包声明/实例层', async () => {
    replaceHdaParmDoc({ 'demo.parm': { entries: { count: { hidden: true } } } })
    const w = mountPanel()
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'flag'])
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    await click(q('[data-parm-iface-reset]'))
    expect(hdaTypeParmInterface('demo.parm')).toBeUndefined()
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'count', 'flag'])
    w.unmount()
  })
})
