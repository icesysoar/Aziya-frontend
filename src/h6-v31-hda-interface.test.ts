// @vitest-environment jsdom
// h6-v31-hda-interface.test.ts — HDA 外部连线物化为接口段，内部铺 Sub-Network Input
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { checkWorkflowEdges, type PortTable } from './node-graph-contract.ts'

const SPECS: Array<[string, string, () => any]> = [
  ['canonical::session-list::1', 'wb_list_1', h6SessionListSubgraph],
  ['canonical::conversation::1', 'wb_chat_1', h6ConversationSubgraph],
  ['canonical::composer::1', 'wb_input_1', h6ComposerSubgraph],
  ['canonical::context::1', 'wb_side_1', h6ContextSubgraph],
]

let useNav: typeof import('./composable-use-subgraph-navigation.ts').useSubgraphNavigation

function setup(topNodes: any[], topEdges: any[] = []) {
  const nodes = ref<any[]>(JSON.parse(JSON.stringify(topNodes)))
  const edges = ref<any[]>(JSON.parse(JSON.stringify(topEdges)))
  const workflowName = ref('workbuddy')
  const vm = useNav({
    nodes, edges, workflowName,
    batchUpdate: (fn: () => void) => fn(),
    setStatus: () => {},
  })
  return { vm, nodes, edges, workflowName }
}

beforeEach(async () => {
  setActivePinia(createPinia())
  const nav = await import('./composable-use-subgraph-navigation.ts')
  useNav = nav.useSubgraphNavigation
})

describe('H6 V31 · HDA 接口物化与内部输入口', () => {
  it('1. 外部连线在接口段物化为输入口，内部铺 Sub-Network Input 并绑到内部首原子', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const { interfaceNodeDirOf } = await import('./node-subgraph-interface.ts')
    const sub = h6ConversationSubgraph()
    const hda = {
      id: 'wb_content_1', type: 'canonical::conversation::1',
      data: { title: '对话内容', subgraph: sub, widgetValues: {}, inputs: [], outputs: sub.outputs },
    }
    const wired = [
      { id: 'e1', source: 'wb_list_1', target: 'wb_content_1', sourceHandle: 'type:activeSession:JSON', targetHandle: 'type:SESSION:JSON' },
      { id: 'e2', source: 'wb_input_1', target: 'wb_content_1', sourceHandle: 'type:MESSAGE:STRING', targetHandle: 'type:MESSAGE:STRING' },
    ]
    const s = setup([hda], wired)
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    const ins = s.nodes.value.filter((n: any) => interfaceNodeDirOf(n.id) === 'in')
    const outs = s.nodes.value.filter((n: any) => interfaceNodeDirOf(n.id) === 'out')
    // 2027-01-01 起 conversation 的接口段带**声明口 SESSION + CHAT + SEND**（board 只读输入口真相源 = subgraphs.mjs）；
    // 物化序 = 声明口在前、外部连线物化口按接线序追加 —— SESSION/CHAT/SEND + type:SESSION #4 + type:MESSAGE #5。
    expect(ins.map((n: any) => (n.data as any).label)).toEqual(['Sub-Network Input #1', 'Sub-Network Input #2', 'Sub-Network Input #3', 'Sub-Network Input #4', 'Sub-Network Input #5'])
    expect(outs.map((n: any) => (n.data as any).label)).toEqual(['Sub-Network Output #1'])
    const derived = s.edges.value.filter((e: any) => String(e.source).startsWith('__sg_input__'))
    // 派生边只来自**物化口**（type:SESSION/MESSAGE 绑内部首原子）；声明口 SESSION/CHAT/SEND 的内部消费走 board 读侧机制，不产生内部派生边
    expect(derived).toHaveLength(2)
    for (const e of derived) expect(e.target).toBe('in')
    // 退出写回：接口段拿到声明口 + 两个物化输入口
    s.vm.exitSubgraphFromEvent()
    const iface = s.nodes.value[0].data.subgraph.inputs as any[]
    expect(iface.map((p) => p.id)).toEqual(['SESSION', 'CHAT', 'SEND', 'type:SESSION:JSON', 'type:MESSAGE:STRING'])
    expect(iface.map((p) => p.name)).toEqual(['SESSION', 'CHAT', 'SEND', 'SESSION', 'MESSAGE'])
    expect(iface.map((p) => p.type)).toEqual(['STRING', 'JSON', 'JSON', 'JSON', 'STRING'])
    // 声明口（SESSION/CHAT/SEND）无 from 绑定（内部消费走 board 读侧机制）；物化口记 from
    for (const p of iface.filter((x) => x.id !== 'SESSION' && x.id !== 'CHAT' && x.id !== 'SEND')) expect(p.from).toEqual({ nodeId: 'in', handle: 'type:INPUT:STRING' })
    // 再进：幂等，不重复长口
    const top = s.nodes.value[0]
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(top))
    expect(s.nodes.value.filter((n: any) => interfaceNodeDirOf(n.id) === 'in')).toHaveLength(5)
    s.vm.exitSubgraphFromEvent()
    expect((s.nodes.value[0].data.subgraph.inputs as any[]).length).toBe(5)
  })

  it('2. 退出写回后物化接口与提升参数都在', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const sub = h6ContextSubgraph()
    const hda = {
      id: 'wb_side_1', type: 'canonical::context::1',
      data: { title: '右侧栏', subgraph: sub, widgetValues: {}, inputs: [], outputs: sub.outputs },
    }
    const wired = [
      { id: 'e1', source: 'wb_content_1', target: 'wb_side_1', sourceHandle: 'type:SESSION:JSON', targetHandle: 'type:SESSION:JSON' },
    ]
    const s = setup([hda], wired)
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    s.vm.exitSubgraphFromEvent()
    const kept = s.nodes.value[0].data.subgraph
    expect(kept.paramInterface).toEqual(sub.paramInterface)
    expect((kept.inputs as any[]).map((p) => p.id)).toEqual(['type:SESSION:JSON'])
    expect((s.nodes.value[0].data.inputs as any[]).map((p) => p.id)).toEqual(['type:SESSION:JSON'])
    expect(s.nodes.value[0].data.outputs.length).toBe(1)
  })

  it('3. 4 型 HDA 都能把外部口绑到内部首原子，不硬造 4 个空输入口', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const { interfaceNodeDirOf } = await import('./node-subgraph-interface.ts')
    // 2027-01-01 起 board 类 HDA 的接口段带**声明输入口**（board 只读输入口真相源 = subgraphs.mjs）：
    // session-list 声明 SESSIONS、conversation 声明 SESSION + CHAT + SEND，composer/context 仍无声明口。
    const declaredInputs: Record<string, any[]> = {
      'canonical::session-list::1': [{ id: 'SESSIONS', name: 'SESSIONS', label: '会话列表', type: 'JSON' }],
      'canonical::conversation::1': [
        { id: 'SESSION', name: 'SESSION', label: '会话 ID（选中联动）', type: 'STRING' },
        { id: 'CHAT', name: 'CHAT', label: '对话消息（投影）', type: 'JSON' },
        { id: 'SEND', name: 'SEND', label: '输入栏发送（用户消息）', type: 'JSON' },
      ],
      'canonical::composer::1': [],
      'canonical::context::1': [],
    }
    for (const [type, id, make] of SPECS) {
      const sub = make()
      expect(sub.inputs).toEqual(declaredInputs[type])
      expect(sub.nodes[0].id).toBe('in')
      const hda = { id, type, data: { title: sub.name, subgraph: sub, widgetValues: {}, inputs: [], outputs: sub.outputs } }
      const s = setup([hda], [
        { id: 'e1', source: 'up', target: id, sourceHandle: 'OUT', targetHandle: 'IN' },
      ])
      s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
      expect(s.nodes.value.some((n: any) => interfaceNodeDirOf(n.id) === 'in'), type).toBe(true)
      expect(s.nodes.value.some((n: any) => interfaceNodeDirOf(n.id) === 'out'), type).toBe(true)
      s.vm.exitSubgraphFromEvent()
      const iface = s.nodes.value[0].data.subgraph.inputs as any[]
      // 声明口在前、外部连线物化口追加在后
      expect(iface, type).toHaveLength(1 + declaredInputs[type].length)
      const materialized = iface[iface.length - 1]
      expect(materialized.id, type).toBe('IN')
      expect(materialized.from, type).toEqual({ nodeId: 'in', handle: 'type:INPUT:STRING' })
    }
  })

  it('4. 老式容器不被物化（只对 HDA 网络层生效）', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const old = {
      id: 'c1', type: '容器',
      data: { label: '老容器', subgraph: { id: 's1', name: '老容器', inputs: [], outputs: [{ id: 'O', name: 'O', type: 'STRING' }], nodes: [{ id: 'leaf', type: 'util.text-trim', data: {}, position: { x: 0, y: 0 } }], links: [] } },
    }
    const s = setup([old], [
      { id: 'e1', source: 'up', target: 'c1', sourceHandle: 'OUT', targetHandle: 'IN' },
    ])
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(old))
    s.vm.exitSubgraphFromEvent()
    expect((s.nodes.value[0].data.subgraph.inputs as any[]).length).toBe(0)
  })

  it('5. 子图内空白右键菜单可构建：出现新增接口项且不抛错', async () => {
    const { useContextMenu } = await import('./composable-use-context-menu.ts')
    const contexts: { value: any } = { value: null }
    const noop = () => {}
    const menu = useContextMenu({
      nodes: { value: [] }, edges: { value: [] }, groups: { value: [] }, byCategory: { value: {} }, contextMenu: contexts,
      setStatus: noop, pushHistory: noop, addGroup: noop,
      onSetNodeColor: noop, onSetNodeShape: noop, onResetNode: noop,
      onDuplicateNodes: noop, onConvertToSubgraph: noop, onCreateInstanceContainer: noop,
      onUpdateBlueprint: noop, onReloadFromBlueprint: noop, onUnbundle: noop,
      onExplodeContainer: noop, onToggleBlueprintLock: noop,
      onToggleBypass: noop, onToggleNodeFlag: noop, onOpenNodePage: noop,
      onFreezeNode: noop, onUnfreezeNode: noop, getLastResults: () => null, onRun: noop,
      enterSubgraphFromEvent: noop, createGroupFromSelection: noop,
      onInterfaceDisconnect: () => true, inSubgraph: () => true, onInterfaceAdd: noop,
      alignSelection: noop, distributeHorizontally: noop, autoLayout: noop,
      pasteClipboard: noop, pasteAtPointer: noop, copySelection: noop, cutSelection: noop,
      flowPointAt: () => ({ x: 0, y: 0 }), getClipboard: () => null,
      onSave: noop, onSaveAsFile: noop, onExportWorkflow: noop, onImportWorkflow: noop,
    } as any)
    expect(() => menu.onPaneContextMenu({ event: { preventDefault() {}, stopPropagation() {}, clientX: 20, clientY: 20 } })).not.toThrow()
    const labels = (contexts.value?.items || []).filter(Boolean).map((it: any) => String(it.label))
    expect(labels).toContain('新增输入接口 (Sub-Network Input)')
    expect(labels).toContain('新增输出接口 (Sub-Network Output)')
    expect(labels).toContain('添加节点')
  })

  it('6. 包内预置 h6-canonical.json 的 3 条外部边都物化了 IN 接口，端口契约零硬错', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const doc = JSON.parse(readFileSync(resolve(process.cwd(), 'node-packages/h6-canonical-nodes/workflows/h6-canonical.json'), 'utf8'))
    // 复刻 shell_verify：catalog 端口表为空，容器口全认 data.subgraph.inputs/outputs
    const table: PortTable = {}
    for (const n of doc.nodes) {
      const sub = (n.data as any)?.subgraph || {}
      const t = String((n.data as any)?.nodeType || n.type)
      table[t] = {
        input: (sub.inputs || []).map((p: any) => String(p.id ?? p.name)),
        output: (sub.outputs || []).map((p: any) => String(p.id ?? p.name)),
        src: 'shell-node-catalog',
      }
    }
    expect(checkWorkflowEdges(doc, 'h6-canonical.json', table).filter((i) => i.kind !== 'type_unverifiable')).toEqual([])
    for (const n of doc.nodes.filter((n: any) => ['h6_conversation', 'h6_composer', 'h6_context'].includes(n.id))) {
      const d = n.data as any
      expect((d.subgraph.inputs || []).map((p: any) => p.id)).toContain('IN')
      expect((d.inputs || []).map((p: any) => p.id)).toEqual((d.subgraph.inputs || []).map((p: any) => p.id))
    }
  })
})
