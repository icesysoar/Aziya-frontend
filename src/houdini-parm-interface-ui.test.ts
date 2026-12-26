// @vitest-environment jsdom
// HDA 式「编辑参数界面」：布局覆盖层接线（右栏参数树 + 弹窗产出 data.parmInterface）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'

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

beforeEach(() => { setActivePinia(createPinia()); localStorage.clear(); document.body.innerHTML = '' })
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('HDA 编辑参数界面 · 布局覆盖', () => {
  it('弹窗按声明顺序列出全部参数；上移/下移改顺序并落 data.parmInterface.order', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    expect(q('[data-parm-dialog="spare"]')).toBeTruthy()
    const rows = Array.from(document.body.querySelectorAll('[data-parm-iface-row]')).map((el) => el.getAttribute('data-parm-iface-row'))
    expect(rows).toEqual(['text', 'count', 'flag'])
    // 顶部参数不能上移
    expect((q('[data-parm-iface-move="up:text"]') as HTMLButtonElement).disabled).toBe(true)
    await click(q('[data-parm-iface-move="down:text"]'))
    expect(lastMeta(w).parmInterface).toEqual({ order: ['count', 'text', 'flag'] })
    await click(q('[data-parm-iface-move="up:flag"]'))
    expect(lastMeta(w).parmInterface).toEqual({ order: ['text', 'flag', 'count'] })
    w.unmount()
  })

  it('无标签 / 同行 / 隐藏 开关写进 entries；标签与分组输入改名，清空回退声明', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    await click(q('[data-parm-iface-toggle="hidden:count"]'))
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { hidden: true } } })
    await click(q('[data-parm-iface-toggle="nolabel:count"]'))
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { nolabel: true } } })
    await click(q('[data-parm-iface-toggle="joinnext:count"]'))
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { joinnext: true } } })
    await change(q('[data-parm-iface-field="label:count"]'), '次数（改）')
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { label: '次数（改）' } } })
    await change(q('[data-parm-iface-field="folder:count"]'), '重复/次数')
    expect(lastMeta(w).parmInterface).toEqual({ entries: { count: { folder: '重复/次数' } } })
    await change(q('[data-parm-iface-field="folder:count"]'), '')
    expect(lastMeta(w).parmInterface).toEqual({})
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
