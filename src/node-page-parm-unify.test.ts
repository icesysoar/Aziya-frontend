// @vitest-environment jsdom
// 三处同一棵参数树：感叹号节点页（浮窗）与应用模式面板（DockNodePanel 共用 NodePagePanel/NodeContent）
// 参数区必须走壳的唯一参数编辑器（HoudiniParamEditor）并吃同一份 data.parmInterface 覆盖。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { NodePagePanel, setHoudiniParamEditorComponent, setNodeContentHost } from './node-content.ts'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { replaceHdaParmDoc } from './hda-parm-interface-store.ts'

const DEF = {
  name: 'demo.parm',
  display_name: '参数示例',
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

function mkNode(extra: Record<string, any> = {}) {
  return {
    id: 'p1', type: 'demo.parm',
    data: { title: '参数示例', widgetValues: { text: 'hi', count: 2, flag: false }, ...extra },
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  replaceHdaParmDoc({})
  setHoudiniParamEditorComponent(HoudiniParamEditor)
  setNodeContentHost({ getNodeDef: (t: string) => (t === 'demo.parm' ? DEF : null) })
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('感叹号节点页 / 应用模式面板 · 参数渲染统一', () => {
  it('节点页配置表单改走 HoudiniParamEditor（.hpe 行 + data-port），不再用旧配置表单行', async () => {
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node: mkNode(), embedded: false } })
    await nextTick()
    expect(w.findAll('.hpe-row').length).toBeGreaterThan(0)
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'count', 'flag'])
    expect(w.findAll('.node-content__field').length).toBe(0)
    w.unmount()
  })

  it('应用模式面板（embedded）与节点页同一渲染器、同一棵树', async () => {
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node: mkNode(), embedded: true } })
    await nextTick()
    expect(w.findAll('.alpha-node-page__head').length).toBe(0)
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['text', 'count', 'flag'])
    w.unmount()
  })

  it('三处共用合并口径：类型级顺序/标签 + 实例级 hidden 生效，实例级越权 label/order 收紧', async () => {
    replaceHdaParmDoc({
      'demo.parm': { order: ['count', 'flag', 'text'], entries: { count: { label: '次数覆盖' } } },
    })
    const node = mkNode({
      parmInterface: {
        order: ['flag', 'text', 'count'],
        entries: { count: { label: '实例越权改名' }, text: { hidden: true } },
      },
    })
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node, embedded: true } })
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['count', 'flag'])
    const countRow = w.findAll('.hpe-row').find((r) => r.find('.hpe-cell[data-port="count"]').exists())
    expect(countRow?.find('.hpe-row__label').text()).toContain('次数覆盖')
    expect(countRow?.find('.hpe-row__label').text()).not.toContain('实例越权改名')
    w.unmount()
  })

  it('在节点页改参数：写回 node.data.widgetValues 并广播修订号（节点态/应用态同帧同步）', async () => {
    const node = mkNode()
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node, embedded: true } })
    await nextTick()
    const ed = w.findComponent(HoudiniParamEditor)
    expect(ed.exists()).toBe(true)
    ed.vm.$emit('set', 'text', '节点页改的')
    await nextTick()
    expect((node.data.widgetValues as Record<string, unknown>).text).toBe('节点页改的')
    w.unmount()
  })

  it('三层覆盖（包声明 < 类型级 HDA 定义 < 实例覆盖）在节点页同样生效', async () => {
    replaceHdaParmDoc({
      'demo.parm': { order: ['flag', 'count', 'text'], entries: { count: { label: '类型层名' } } },
    })
    const defWithDecl = { ...DEF, parmInterface: { entries: { text: { label: '包声明名' } } } }
    setNodeContentHost({ getNodeDef: (t: string) => (t === 'demo.parm' ? defWithDecl : null) })
    const node = mkNode({ parmInterface: { entries: { flag: { hidden: true } } } })
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node, embedded: true } })
    await nextTick()
    expect(w.findAll('.hpe-cell').map((el) => el.attributes('data-port'))).toEqual(['count', 'text'])
    expect(w.text()).toContain('类型层名')
    expect(w.text()).toContain('包声明名')
    w.unmount()
  })

  it('未注册渲染器（后端/离屏）退回旧配置表单，不白屏', async () => {
    setHoudiniParamEditorComponent(null)
    const w = mount(NodePagePanel, { attachTo: document.body, props: { node: mkNode(), embedded: true } })
    await nextTick()
    expect(w.findAll('.node-content__field').length).toBeGreaterThan(0)
    w.unmount()
    setHoudiniParamEditorComponent(HoudiniParamEditor)
  })
})

describe('结构守卫 · 三处入口同一渲染器与同一覆盖层', () => {
  const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')
  it('node-content 用注入的 HoudiniParamEditor + 三层合并覆盖；sys-main 注册渲染器；右栏吃同一份合并覆盖', () => {
    const nc = read('node-content.ts')
    expect(nc).toContain('setHoudiniParamEditorComponent')
    expect(nc).toContain('houdiniParmsOfNodeDef(')
    expect(nc).toContain('applyParmInterface(')
    expect(nc).toContain('mergeParmInterfacesByScope(def?.parmInterface, hdaTypeParmInterface(type), d.parmInterface)')
    expect(read('sys-main.ts')).toContain('setHoudiniParamEditorComponent(HoudiniParamEditor)')
    const rp = read('ui-RightPanel.vue')
    expect(rp).toContain('mergeParmInterfacesByScope(defParmInterface.value, typeParmInterface.value, instanceParmInterface.value)')
    expect(rp).toContain('saveHdaTypeParmInterface(')
    expect(read('sys-main.ts')).toContain('hydrateHdaParmInterfaces()')
  })
})
