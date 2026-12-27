// @vitest-environment jsdom
// h6-v28-network-level.test.ts — HDA 蓝图同画布网络层切换（消除节点内再套画布）
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const ROOT = process.cwd()
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const SUBS = [h6SessionListSubgraph(), h6ConversationSubgraph(), h6ComposerSubgraph(), h6ContextSubgraph()]

function setup(topNodes: any[]) {
  const nodes = ref<any[]>(JSON.parse(JSON.stringify(topNodes)))
  const edges = ref<any[]>([])
  const workflowName = ref('workbuddy')
  const statuses: string[] = []
  const vm = useNav({
    nodes, edges, workflowName,
    batchUpdate: (fn: () => void) => fn(),
    setStatus: (t: string) => statuses.push(t),
  })
  return { vm, nodes, edges, workflowName, statuses }
}

let useNav: typeof import('./composable-use-subgraph-navigation.ts').useSubgraphNavigation
let isNetworkLayerSubgraph: (sub: unknown) => boolean

beforeEach(async () => {
  setActivePinia(createPinia())
  const nav = await import('./composable-use-subgraph-navigation.ts')
  useNav = nav.useSubgraphNavigation
  const container = await import('./node-subgraph-container.ts')
  isNetworkLayerSubgraph = (container as Record<string, any>).isNetworkLayerSubgraph
})

describe('H6 V28 · 同画布网络层切换', () => {
  it('1. 4 型 HDA 子图认作网络层，老容器不认', () => {
    for (const sub of SUBS) expect(isNetworkLayerSubgraph(sub), sub.name).toBe(true)
    const legacyShape = {
      id: 'h6_composer', name: '输入栏', inputs: [],
      outputs: [{ id: 'OUT', from: { nodeId: 'pub', handle: 'type:OUT:STRING' } }],
      nodes: [{ id: 'pub', type: 'core.output.publish' }], links: [],
    }
    expect(isNetworkLayerSubgraph(legacyShape), '装机版无 paramInterface 但输出绑定内部节点').toBe(true)
    expect(isNetworkLayerSubgraph({ id: 'old', nodes: [], links: [], inputs: [], outputs: [] })).toBe(false)
    expect(isNetworkLayerSubgraph(null)).toBe(false)
  })

  it('2. 下钻进入 HDA 后画布是内部原子网络，并铺 Houdini 式接口伪节点与派生线', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const { interfaceNodeDirOf } = await import('./node-subgraph-interface.ts')
    const sub = h6SessionListSubgraph()
    const hda = {
      id: 'wb_list_1', type: 'canonical::session-list::1',
      data: { title: '对话列表', subgraph: sub, widgetValues: { title: '对话列表' }, inputs: sub.inputs, outputs: sub.outputs },
    }
    const s = setup([hda])
    const detail = subgraphEnterDetail(hda)
    expect(detail?.name, '层级名取真实 HDA 名').toBe('对话列表')
    s.vm.enterSubgraphFromEvent(detail)
    const inner = s.nodes.value.filter((n: any) => interfaceNodeDirOf(n.id) === null)
    expect(inner.map((n: any) => n.id)).toEqual(['in', 'search', 'header', 'items', 'out'])
    expect(inner).toHaveLength(5)
    expect(s.nodes.value.some((n: any) => interfaceNodeDirOf(n.id) !== null), '有子图入口/出口伪节点').toBe(true)
    expect(s.edges.value.some((e: any) => String(e.source).includes('__sg_') || String(e.target).includes('__sg_')), '有派生接口线').toBe(true)
    expect(s.vm._subgraphStack.value.map((x: any) => x.name)).toEqual(['对话列表'])
    expect(s.vm.rootName.value, '顶层网络名不被子图覆盖').toBe('workbuddy')
    expect(s.workflowName.value).toBe('对话列表')
    const legacy = JSON.parse(JSON.stringify(sub))
    delete legacy.paramInterface
    const legacyHda = { ...hda, id: 'wb_input_1', data: { ...hda.data, title: '输入框', subgraph: legacy } }
    const s2 = setup([legacyHda])
    s2.vm.enterSubgraphFromEvent(subgraphEnterDetail(legacyHda))
    expect(s2.nodes.value.some((n: any) => interfaceNodeDirOf(n.id) !== null), '装机版旧形状也有伪节点').toBe(true)
  })

  it('3. 退出网络层写回实例，paramInterface/接口定义不丢，画布恢复顶层', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const sub = h6ConversationSubgraph()
    const hda = {
      id: 'wb_chat_1', type: 'canonical::conversation::1',
      data: { title: '主对话', subgraph: sub, widgetValues: {}, inputs: [], outputs: sub.outputs },
    }
    const s = setup([hda])
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.exitSubgraphFromEvent()
    expect(s.nodes.value.map((n: any) => n.id)).toEqual(['wb_chat_1'])
    expect(s.vm._subgraphStack.value).toHaveLength(0)
    expect(s.vm.rootName.value).toBe('workbuddy')
    const kept = s.nodes.value[0].data.subgraph
    expect(kept.paramInterface).toEqual(sub.paramInterface)
    expect(kept.outputs).toEqual(sub.outputs)
    expect(kept.nodes).toHaveLength(6)
    expect(kept.links).toHaveLength(5)
  })

  it('4. 老容器接口段编辑能力不回归', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const { interfaceNodeDirOf } = await import('./node-subgraph-interface.ts')
    const old = {
      id: 'c1', type: '容器',
      data: { label: '老容器', subgraph: { id: 's1', name: '老容器', inputs: [], outputs: [{ id: 'O', name: 'O', type: 'STRING' }], nodes: [{ id: 'leaf', type: 'util.text-trim', data: {}, position: { x: 0, y: 0 } }], links: [] } },
    }
    const s = setup([old])
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(old))
    expect(s.nodes.value.some((n: any) => interfaceNodeDirOf(n.id) === 'out'), '老容器仍铺接口段').toBe(true)
  })

  it('5. 画布无内嵌描边，层级由路径条表达', () => {
    const css = read('src/node-alpha-node-layout-fix.css')
    expect(css).not.toMatch(/\.np-canvas--in-subgraph::after/)
    const panel = read('src/node-canvas-panel.ts')
    expect(panel).toMatch(/rootName\.value/)
  })
})
