// 票 05 补做：WorkBuddy 真包执行器 + 真图 cook（executeGraph）+ 只读输入口 / 动作出口 / 必连提示
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))
vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: true, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))

import { executeGraph } from './core-execution-engine.ts'
import { register as registerWorkbuddy } from '../node-packages/workbuddy-workflow/index.mjs'

const SCENE = JSON.parse(readFileSync(new URL('../node-packages/workbuddy-workflow/workflows/workbuddy.json', import.meta.url), 'utf8'))

function loadPackage() {
  const defs = new Map<string, any>()
  let panels: Record<string, (p: any) => unknown> = {}
  const published: Array<{ nodeId: string; outputs: Record<string, unknown> }> = []
  registerWorkbuddy({
    h: (comp: unknown, props: unknown) => ({ comp, props }),
    defineComponent: (o: any) => o,
    controls: {},
    panels: new Proxy({}, { get: (_t, k: string) => (p: any) => { panels[k] = p; return { panel: k, props: p } } }),
    registerNode: (d: any) => defs.set(d.type, d),
    log: { info: () => {} },
    publishOutputs: (nodeId: string, outputs: Record<string, unknown>) => published.push({ nodeId, outputs }),
  } as any)
  return { defs, published, panelsRef: () => panels }
}

function nodeDefOf(d: any) {
  const optional: Record<string, [string, Record<string, unknown>]> = {}
  for (const [k, w] of Object.entries(d.widgets || {})) {
    optional[k] = [String((w as any).type || 'text').toUpperCase(), { label: k, default: (w as any).default }]
  }
  const required: Record<string, [string, Record<string, unknown>]> = {}
  for (const [k, p] of Object.entries(d.inputs || {})) {
    if ((p as any).required) required[k] = [String((p as any).type || 'STRING').toUpperCase(), { widget_type: 'none' }]
  }
  return {
    name: d.type, display_name: d.title, category: d.category,
    input: { required, optional },
    input_order: { required: Object.keys(required), optional: Object.keys(optional) },
    output: Object.keys(d.outputs || {}),
    output_name: Object.keys(d.outputs || {}),
  }
}

describe('票 05 · WorkBuddy 真 cook / 只读输入口 / 动作出口 / 必连提示', () => {
  it('四节点真 cook：activeSession → SESSION → STREAM → SUMMARY 贯通，会话消息行为不变', async () => {
    const { defs } = loadPackage()
    // 取包内真实 store：conversation-list 的 execute 闭包持有它；通过触发一次拿到会话快照
    const listDef = defs.get('wb.conversation-list')!
    const executors = Object.fromEntries([...defs].map(([t, d]) => [t, d.execute]))
    mocks.defs = Object.fromEntries([...defs].map(([t, d]) => [t, nodeDefOf(d)]))
    const nodes = SCENE.nodes.map((n: any) => ({ ...n, data: { ...n.data } }))
    const edges = SCENE.edges.map((e: any) => ({ ...e }))
    // 先 cook 一次：对话列表 execute 会创建初始会话（与原版一致）
    const first = await executeGraph(nodes, edges, { executors })
    expect(first.errors).toEqual([])
    const active = first.results.get('wb_list_1')?.activeSession
    expect(active).toBeTruthy()
    expect(Array.isArray(active.messages)).toBe(true)
    // 向同一包 store 写一条用户消息，再 cook 一次：内容流与汇总同步带出这条消息
    const msg = { id: 'm1', role: 'user', content: '你好', at: 1 }
    active.messages.push(msg)
    const second = await executeGraph(nodes, edges, { executors })
    expect(second.errors).toEqual([])
    expect(second.results.get('wb_content_1')?.STREAM.map((m: any) => m.content)).toContain('你好')
    expect(second.results.get('wb_side_1')?.SUMMARY.messageCount).toBe(1)
    // 包内 store 与 cook 结果同源：再触发 list execute 拿到的就是带这条消息的会话
    expect(listDef.execute().activeSession.messages[0].content).toBe('你好')
  })

  it('必连输入口未连时抛 required-input-unwired（Houdini opmininputs）', async () => {
    const { defs } = loadPackage()
    const executors = Object.fromEntries([...defs].map(([t, d]) => [t, d.execute]))
    mocks.defs = Object.fromEntries([...defs].map(([t, d]) => [t, nodeDefOf(d)]))
    const nodes = SCENE.nodes.map((n: any) => ({ ...n, data: { ...n.data } }))
    // 只断开 e3（content → side 的 SESSION 必连口），其余边保留
    const edges = SCENE.edges.filter((e: any) => e.id !== 'e3_content_to_side_session').map((e: any) => ({ ...e }))
    const res = await executeGraph(nodes, edges, { executors })
    expect(res.errors.some((e: any) => e.reason === 'required-input-unwired' && /SESSION/.test(String(e.error || e.message)))).toBe(true)
  })

  it('内容呈现只读消费 inputs，属性改动后同步；发送 / 建议 / 快捷动作均经出口发布', () => {
    const { defs, published } = loadPackage()
    const contentDef = defs.get('wb.conversation-content')!
    const sideDef = defs.get('wb.side-panel')!
    const store = { snapshot: () => ({ sessions: [], activeSessionId: '' }), subscribe: () => () => {}, newSession: () => {} }
    const session = { name: '会话A', messages: [{ id: 'm1', role: 'user', content: 'hi', at: 1 }] }
    const nodeA = { id: 'wb_content_1', type: 'wb.conversation-content', data: { widgetValues: { title: '对话内容', empty_text: '欢迎A', placeholder: '提示A', send_label: '发送A' } } }
    const nodeB = { ...nodeA, data: { widgetValues: { ...nodeA.data.widgetValues, empty_text: '欢迎B', placeholder: '提示B', send_label: '发送B' } } }
    // 用 props 直接驱动：render 内通过 this.widgetValues / this.inputs 读，不另取默认值
    const renderWith = (def: any, comp: any, props: Record<string, unknown>) => {
      const vm = { ...(comp.data ? comp.data() : {}), ...props, ...(comp.methods || {}) }
      return comp.render.call(vm)
    }
    const compA = contentDef.renderBoard({ node: nodeA, widgetValues: nodeA.data.widgetValues }).comp
    const compB = contentDef.renderBoard({ node: nodeB, widgetValues: nodeB.data.widgetValues }).comp
    const emptyInputs = { SESSION: { name: '空会话', messages: [] }, MESSAGE: '' }
    const pA = renderWith(contentDef, compA, { node: nodeA, widgetValues: nodeA.data.widgetValues, inputs: emptyInputs, snap: store.snapshot(), draft: undefined, store })
    const pB = renderWith(contentDef, compB, { node: nodeB, widgetValues: nodeB.data.widgetValues, inputs: emptyInputs, snap: store.snapshot(), draft: undefined, store })
    const argsA = pA.props || pA
    const argsB = pB.props || pB
    expect(argsA.welcome.eyebrow).toBe('欢迎A')
    expect(argsB.welcome.eyebrow).toBe('欢迎B') // 属性改动立即同步，无第二个配置来源
    expect(argsA.composer.placeholder).toBe('提示A')
    expect(argsB.composer.placeholder).toBe('提示B')
    expect(argsA.composer.send.label).toBe('发送A')
    expect(argsB.composer.send.label).toBe('发送B')
    // 会话/消息只读来自 inputs.SESSION，不从 store 另取
    const pC = renderWith(contentDef, compA, { node: nodeA, widgetValues: nodeA.data.widgetValues, inputs: { SESSION: session, MESSAGE: '' }, snap: store.snapshot(), draft: 'hello', store })
    expect(pC.props?.messages?.[0]?.content || pC.messages?.[0]?.content).toBe('hi')
    // 发送、建议均走 publishOutputs（动作出口）
    ;(pC.props || pC).composer.send.onSend()
    expect(published.some((x) => x.nodeId === 'wb_content_1' && (x.outputs as any).lastAction === 'dialogue' && (x.outputs as any).STREAM?.text === 'hello')).toBe(true)
    ;(pA.props || pA).onSuggestion('s1', '复述一下')
    expect(published.some((x) => x.nodeId === 'wb_content_1' && (x.outputs as any).STREAM?.kind === 'suggestion' && (x.outputs as any).STREAM?.text === '复述一下' && (x.outputs as any).lastAction === 's1')).toBe(true)
    // 快捷动作走 side-panel 出口，载荷来自只读 inputs
    const sideComp = sideDef.renderBoard({ node: { id: 'wb_side_1', data: { widgetValues: { title: '右侧栏' } } }, widgetValues: { title: '右侧栏' } }).comp
    const sideVm = { ...(sideComp.data ? sideComp.data() : {}), ...sideComp.methods,
      node: { id: 'wb_side_1' }, widgetValues: { title: '右侧栏' },
      inputs: { SESSION: { name: '会话A' }, STREAM: session.messages }, snap: store.snapshot(), store }
    sideVm.quickAction('open_terminal')
    const quick = published.find((x) => x.nodeId === 'wb_side_1' && (x.outputs as any).lastAction === 'open_terminal')
    expect(quick).toBeTruthy()
    expect((quick!.outputs as any).SUMMARY).toMatchObject({ sessionName: '会话A', messageCount: 1 })
  })
})
