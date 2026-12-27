// @vitest-environment jsdom
// 票 04 补做：WorkBuddy 四只节点逐只三态参数树（画布内容页 / 感叹号节点页 / 右栏）+ 逐字段三分类对账 + 参数界面覆盖
// 节点定义直接取真实包 register()，不手抄假 def；DOM 断言只认用户可见 .hpe-cell[data-port]。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import RightPanel from './ui-RightPanel.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { NodeContent, NodePagePanel, setHoudiniParamEditorComponent, setNodeContentHost } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'
import { replaceHdaParmDoc } from './hda-parm-interface-store.ts'
import { workbuddyChatAdapter } from './chat-adapters/workbuddy.ts'
import { register as registerWorkbuddy } from '../node-packages/workbuddy-workflow/index.mjs'

function loadPackageDefs(): Map<string, any> {
  const defs = new Map<string, any>()
  registerWorkbuddy({
    h: () => null,
    defineComponent: (o: unknown) => o,
    controls: {},
    panels: {},
    registerNode: (d: any) => defs.set(d.type, d),
    log: { info: () => {} },
  } as any)
  return defs
}
const PACKAGE_DEFS = loadPackageDefs()
const ADAPTER = workbuddyChatAdapter()
const PACKAGE_TO_UI: Readonly<Record<string, string>> = Object.fromEntries(
  ADAPTER.nodes.map((n) => [n.baseline, n.node]),
)

function toNodeDef(d: any) {
  const optional: Record<string, [string, Record<string, unknown>]> = {}
  for (const [k, w] of Object.entries(d.widgets || {})) {
    const meta = w as { type?: string; default?: unknown }
    optional[k] = [String(meta.type || 'text').toUpperCase(), { label: k, default: meta.default }]
  }
  return {
    name: d.type,
    display_name: d.title,
    category: d.category,
    input: { required: {}, optional },
    input_order: { required: [], optional: Object.keys(optional) },
    output: Object.keys(d.outputs || {}),
    output_name: Object.keys(d.outputs || {}),
  }
}
function nodeOf(d: any) {
  return {
    id: `n_${d.type}`,
    type: d.type,
    selected: true,
    position: { x: 0, y: 0 },
    data: { title: d.title, widgetValues: { ...(d.defaults || {}) }, form: 'app' },
  }
}
function capabilityOf(d: any) {
  return {
    type: d.type,
    canvas: { title: d.title, icon: d.icon, category: d.category, widgets: d.widgets },
    app: { panel: { title: d.title } },
    // 真机外置包 usage.block = shell:<manifest.id>:<type>
    usage: { block: `shell:workbuddy-workflow:${d.type}` },
    data: { defaults: d.defaults || {} },
  }
}
const parmKeysOf = (root: Element | null | undefined) =>
  Array.from(root?.querySelectorAll('.hpe-cell[data-port]') || []).map((el) => el.getAttribute('data-port') || '')

let disposers: Array<() => void> = []
beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
  replaceHdaParmDoc({})
  setHoudiniParamEditorComponent(HoudiniParamEditor)
  const nodeDefs: Record<string, any> = {}
  for (const [type, d] of PACKAGE_DEFS) nodeDefs[type] = toNodeDef(d)
  setNodeContentHost({ getNodeDef: (t: string) => nodeDefs[t] || null })
  disposers = []
  for (const [type, d] of PACKAGE_DEFS) {
    const dispose = registerNodeCapability(capabilityOf(d))
    if (dispose) disposers.push(dispose)
  }
})
afterEach(() => {
  for (const dispose of disposers) dispose()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('票 04 · WorkBuddy 四节点逐只三态参数树与逐字段三分类对账', () => {
  it('逐字段三分类对账：包真实 widgets / inputs / outputs 与契约声明一一对应，无同名双源', () => {
    expect(PACKAGE_DEFS.size).toBe(4)
    expect(PACKAGE_TO_UI['wb.conversation-content']).toBe('wb.conversation-content')
    expect(PACKAGE_TO_UI['wb.side-panel']).toBe('wb.context-panel')
    expect(PACKAGE_TO_UI['wb.input-box']).toBe('wb.composer')
    expect(PACKAGE_TO_UI['wb.conversation-list']).toBe('wb.conversation-list')
    const CLOSED_TYPES = new Set(['text', 'number', 'toggle', 'select'])
    for (const [baseline, uiNode] of Object.entries(PACKAGE_TO_UI)) {
      const d = PACKAGE_DEFS.get(baseline)
      expect(d, `missing package def ${baseline}`).toBeTruthy()
      const decl = ADAPTER.nodes.find((n) => n.node === uiNode)!.decl
      const widgetKeys = Object.keys(d.widgets)
      const inputKeys = Object.keys(d.inputs)
      const outputKeys = Object.keys(d.outputs)
      // 参数 / 只读输入口 / 输出口三桶互斥，无同名双源
      expect(widgetKeys.filter((k) => inputKeys.includes(k))).toEqual([])
      expect(widgetKeys.filter((k) => outputKeys.includes(k))).toEqual([])
      // 输入口与透传出口可同名（如 SESSION 进、SESSION 透传），但可调参数不得与任一口同名
      // 全部可调项进参数声明面，类型词落在控件词表闭表内
      for (const w of Object.values(d.widgets)) expect(CLOSED_TYPES.has((w as any).type)).toBe(true)
      expect(decl.params).toEqual(widgetKeys)
      expect(decl.inputs).toEqual(inputKeys)
      expect(decl.outputs).toEqual(outputKeys)
      expect(decl.callbacks!.every((k) => !widgetKeys.includes(k) && !inputKeys.includes(k))).toBe(true)
    }
  })

  for (const [type, d] of PACKAGE_DEFS) {
    it(`三处入口参数树差异=0 / 无双表单：${type}`, async () => {
      const node = nodeOf(d)
      const nodeDefs: Record<string, any> = {}
      for (const [t, def] of PACKAGE_DEFS) nodeDefs[t] = toNodeDef(def)
      setNodeContentHost({ getNodeDef: (t: string) => nodeDefs[t] || null })
      const c = mount(NodeContent, { attachTo: document.body, props: { node } })
      const p = mount(NodePagePanel, { attachTo: document.body, props: { node } })
      const r = mount(RightPanel, { attachTo: document.body, props: { nodes: [node], nodeDefs, panelMode: 'node' } })
      await nextTick()
      const cKeys = parmKeysOf(c.element)
      const pKeys = parmKeysOf(p.element)
      const rKeys = parmKeysOf(r.element)
      const all = Array.from(new Set([...cKeys, ...pKeys, ...rKeys]))
      const diff = all.filter((k) => !(cKeys.includes(k) && pKeys.includes(k) && rKeys.includes(k)))
      const expected = Object.keys(d.widgets)
      expect({ cKeys, pKeys, rKeys, diff, expected, nodeview: document.body.querySelectorAll('.rsp-nodeview').length })
        .toEqual({ cKeys: expected, pKeys: expected, rKeys: expected, diff: [], expected, nodeview: 0 })
      c.unmount(); p.unmount(); r.unmount()
    })

    it(`参数界面覆盖对四只节点生效且值语义不变：${type}`, async () => {
      const node = nodeOf(d)
      const label = '面板标题↺'
      const override = { entries: { [Object.keys(d.widgets)[0]]: { label } } }
      replaceHdaParmDoc({ [type]: override })
      const nodeDefs: Record<string, any> = {}
      for (const [t, def] of PACKAGE_DEFS) nodeDefs[t] = toNodeDef(def)
      setNodeContentHost({ getNodeDef: (t: string) => nodeDefs[t] || null })
      const c = mount(NodeContent, { attachTo: document.body, props: { node } })
      const p = mount(NodePagePanel, { attachTo: document.body, props: { node } })
      const r = mount(RightPanel, { attachTo: document.body, props: { nodes: [node], nodeDefs, panelMode: 'node' } })
      await nextTick()
      for (const root of [c.element, p.element, r.element]) {
        const labels = Array.from((root as Element).querySelectorAll('.hpe-row__text')).map((e) => (e as Element).textContent)
        expect(labels).toContain(label)
      }
      expect(node.data.widgetValues).toEqual(d.defaults)
      c.unmount(); p.unmount(); r.unmount()
    })
  }
})
