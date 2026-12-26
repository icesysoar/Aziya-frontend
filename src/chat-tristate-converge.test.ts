// @vitest-environment jsdom
// 01 失败断言：复现「右键属性 ↔ 节点内容」不一致（聊天类节点在画布内容页 / 感叹号节点页 / 右栏属性栏）
// 唯一接缝：三态一体渲染入口。只断言用户可见 DOM，不读内部私有变量。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import RightPanel from './ui-RightPanel.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { NodeContent, NodePagePanel, setHoudiniParamEditorComponent, setNodeContentHost } from './node-content.ts'
import { registerNodeCapability } from './node-capability.ts'
import { replaceHdaParmDoc } from './hda-parm-interface-store.ts'

const PARMS: Record<string, [string, Record<string, unknown>]> = {
  empty_text: ['STRING', { label: '欢迎语', default: '开始与 Agent 对话' }],
  placeholder: ['STRING', { label: '输入提示', default: '发消息或创建任务' }],
  send_label: ['STRING', { label: '发送按钮', default: '发送' }],
}
const CHAT_DEF = {
  name: 'wb.conversation-content',
  display_name: '对话内容',
  category: 'WorkBuddy',
  input: { required: {}, optional: PARMS },
  input_order: { required: [], optional: Object.keys(PARMS) },
  output: ['STRING'], output_name: ['SESSION'],
}
const PLAIN_DEF = {
  name: 'demo.parm',
  display_name: '参数示例',
  input: { required: {}, optional: PARMS },
  input_order: { required: [], optional: Object.keys(PARMS) },
  output: ['STRING'], output_name: ['text'],
}

function chatNode() {
  return {
    id: 'c1', type: 'wb.conversation-content', selected: true, position: { x: 0, y: 0 },
    data: { title: '对话内容', widgetValues: { empty_text: '开始与 Agent 对话', placeholder: '发消息或创建任务', send_label: '发送' } },
  }
}
function plainNode() {
  return {
    id: 'p1', type: 'demo.parm', selected: true, position: { x: 0, y: 0 },
    data: { title: '参数示例', widgetValues: { empty_text: '开始与 Agent 对话', placeholder: '发消息或创建任务', send_label: '发送' } },
  }
}
function parmKeysOf(root: Element | null): string[] {
  return Array.from(root?.querySelectorAll('.hpe-cell[data-port]') || []).map((el) => el.getAttribute('data-port') || '')
}
function mountRight(node: any) {
  return mount(RightPanel, {
    attachTo: document.body,
    props: { nodes: [node], nodeDefs: { [node.type]: node.type === 'wb.conversation-content' ? CHAT_DEF : PLAIN_DEF }, panelMode: 'node' },
  })
}

let disposeCap: false | (() => void) = false
beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
  replaceHdaParmDoc({})
  setHoudiniParamEditorComponent(HoudiniParamEditor)
  setNodeContentHost({ getNodeDef: (t: string) => (t === 'wb.conversation-content' ? CHAT_DEF : t === 'demo.parm' ? PLAIN_DEF : null) })
  disposeCap = registerNodeCapability({
    type: 'wb.conversation-content',
    canvas: { title: '对话内容', icon: 'comment', category: 'WorkBuddy', widgets: PARMS },
    app: { panel: { title: '对话内容' } },
    usage: { block: 'agent-chat' },
    data: { defaults: {} },
  })
})
afterEach(() => {
  if (disposeCap) disposeCap()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('01 失败断言 · 三态一体渲染入口对聊天类节点的一致性', () => {
  it('基线：普通节点三处入口参数树一致，且右栏不另挂节点内容预览', async () => {
    const node = plainNode()
    const c = mount(NodeContent, { attachTo: document.body, props: { node } })
    const p = mount(NodePagePanel, { attachTo: document.body, props: { node } })
    const r = mountRight(node)
    await nextTick()
    const keys = parmKeysOf(document.body)
    expect(keys.length).toBeGreaterThan(0)
    expect(new Set(keys).size).toBe(3)
    expect(document.body.querySelectorAll('.rsp-nodeview').length).toBe(0)
    c.unmount(); p.unmount(); r.unmount()
  })

  it('RED：右栏对聊天节点同时存在参数编辑器与独立的节点内容预览（两套界面）', async () => {
    const r = mountRight(chatNode())
    await nextTick()
    const paramKeys = parmKeysOf(document.body)
    expect(paramKeys).toEqual(['empty_text', 'placeholder', 'send_label'])
    // 切到信息页，右栏把同一颗节点的 NodeContent 作为第二套界面单独摆出来
    const infoTab = Array.from(document.body.querySelectorAll('.rsp-tab')).find((el) => el.textContent?.includes('信息')) as HTMLElement | null
    expect(infoTab).toBeTruthy()
    infoTab!.click()
    await nextTick()
    const nodeviewExists = document.body.querySelectorAll('.rsp-nodeview').length > 0
    expect({ paramKeys, nodeviewExists }).toEqual({ paramKeys: ['empty_text', 'placeholder', 'send_label'], nodeviewExists: false })
    r.unmount()
  })

  it('RED：聊天节点在画布内容页 / 感叹号节点页与右栏参数树不一致，内容呈现面不显示这些参数', async () => {
    const node = chatNode()
    const c = mount(NodeContent, { attachTo: document.body, props: { node } })
    const p = mount(NodePagePanel, { attachTo: document.body, props: { node } })
    const r = mountRight(node)
    await nextTick()
    // 三处入口应呈现同一棵参数树（键集合差异为 0）
    const cKeys = parmKeysOf(c.element)
    const pKeys = parmKeysOf(p.element)
    const rKeys = parmKeysOf(r.element)
    const all = Array.from(new Set([...cKeys, ...pKeys, ...rKeys]))
    const diff = all.filter((k) => !(cKeys.includes(k) && pKeys.includes(k) && rKeys.includes(k))).length
    expect({ cKeys, pKeys, rKeys, diff }).toEqual({ cKeys: rKeys, pKeys: rKeys, rKeys, diff: 0 })
    c.unmount(); p.unmount(); r.unmount()
  })
})
