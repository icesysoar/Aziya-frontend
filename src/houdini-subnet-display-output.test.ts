// @vitest-environment node
// 票 09 / G4：子网（容器 data.subgraph）对外输出由内部点亮 display 旗的节点决定；
// 手动拉了出口接口 / 没点旗 / 顶层全图运行 一律保持既有行为。
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { isDisplayFlag, resolveRunTarget, resolveSubnetOutput, withSubnetDisplayOutputs } from './node-display-flag.ts'
import { runContainerSubgraph } from './node-subgraph-run.ts'
import { useNodeOperations } from './composable-use-node-operations.ts'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'

function innerNode(id: string, display?: boolean) {
  return {
    id,
    type: 'test-exec',
    position: { x: 0, y: 0 },
    data: { nodeType: 'test-exec', ...(display ? { display: true } : {}) },
  }
}

function containerNode(subgraph: Record<string, unknown>) {
  return { id: 'c1', type: '容器', position: { x: 0, y: 0 }, data: { label: '子网', subgraph } }
}

/** 测试夹具里的内部节点只有一口 OUT；显示旗节点点谁就交谁的值 */
const firstPort = () => ({ name: 'OUT', type: 'STRING' })

async function runPreparedSubnet(subgraph: Record<string, unknown>) {
  const c = containerNode(subgraph)
  const { nodes, applied } = withSubnetDisplayOutputs([c], firstPort)
  const prepared = nodes[0] as any
  const out = await runContainerSubgraph({}, {}, {
    __currentNode: prepared,
    edges: [],
    runGraph: async () => ({
      results: new Map<string, Record<string, unknown>>([
        ['a', { OUT: 'A-值' }],
        ['b', { OUT: 'B-值' }],
      ]),
      logs: [],
      errors: [],
    }),
  })
  return { out, applied }
}

describe('G4 子网 display 旗决定对外输出', () => {
  it('子网内两颗节点分别点亮显示旗标，运行后对外取值随所选节点变化', async () => {
    const subA = { nodes: [innerNode('a', true), innerNode('b')], links: [], inputs: [], outputs: [] }
    const subB = { nodes: [innerNode('a'), innerNode('b', true)], links: [], inputs: [], outputs: [] }

    expect(resolveSubnetOutput(subA)).toEqual(['a'])
    expect(resolveSubnetOutput(subB)).toEqual(['b'])

    const runA = await runPreparedSubnet(subA)
    const runB = await runPreparedSubnet(subB)
    expect(runA.applied.map(x => x.sourceNodeId)).toEqual(['a'])
    expect(runB.applied.map(x => x.sourceNodeId)).toEqual(['b'])
    expect(runA.out).toEqual({ OUT: 'A-值' })
    expect(runB.out).toEqual({ OUT: 'B-值' })
    // 原始子图一字未动（派生只发生在本次运行用的副本上）
    expect((subA.outputs as unknown[]).length).toBe(0)
  })

  it('点亮第二颗时第一颗的显示旗标自动熄灭（互斥），存盘重开仍是同一颗亮', () => {
    const nodes = ref<any[]>([innerNode('a'), innerNode('b')])
    const ops = useNodeOperations({ nodes, edges: ref([]), showRightPanel: ref(false) } as any)

    expect(ops.onToggleNodeFlag('a', 'display')).toBe(true)
    expect(resolveSubnetOutput({ nodes: nodes.value, outputs: [] })).toEqual(['a'])

    expect(ops.onToggleNodeFlag('b', 'display')).toBe(true)
    expect(isDisplayFlag(nodes.value[0])).toBe(false)
    expect(isDisplayFlag(nodes.value[1])).toBe(true)
    expect(nodes.value.filter(isDisplayFlag).map((n: any) => n.id)).toEqual(['b'])

    // 存盘 → 重开：仍是同一颗亮，子网出口仍认它
    const saved = serializeNodes(nodes.value)
    const loaded = deserializeVueFlowWorkflow({ nodes: saved, edges: [] })
    expect(loaded.nodes.filter((n: any) => isDisplayFlag(n)).map((n: any) => n.id)).toEqual(['b'])
    const reopened = { nodes: loaded.nodes, outputs: [] }
    expect(resolveSubnetOutput(reopened)).toEqual(['b'])
    const { nodes: prepared, applied } = withSubnetDisplayOutputs([containerNode(reopened)], firstPort)
    expect(applied.map(x => x.sourceNodeId)).toEqual(['b'])
    expect((prepared[0].data as any).subgraph.outputs[0].from.nodeId).toBe('b')

    // 再点一次 b 熄灭 → 网内无旗 → 退回既有运行逻辑
    expect(ops.onToggleNodeFlag('b', 'display')).toBe(false)
    expect(resolveSubnetOutput({ nodes: nodes.value, outputs: [] })).toEqual([])
  })

  it('未点显示旗标、或已手动拉出口接口时行为与现在一致，顶层全图运行不被内部旗劫持', async () => {
    // ① 没点任何旗：resolveSubnetOutput 为空，派生不改节点表，容器输出照旧为空
    const subNone = { nodes: [innerNode('a'), innerNode('b')], links: [], inputs: [], outputs: [] }
    expect(resolveSubnetOutput(subNone)).toEqual([])
    const list = [containerNode(subNone)]
    const none = withSubnetDisplayOutputs(list, firstPort)
    expect(none.nodes).toBe(list)
    expect(none.applied).toEqual([])
    expect((await runPreparedSubnet(subNone)).out).toEqual({})

    // ② 用户已手动拉了出口接口（outputs 有 from 落点）：即便内部点亮了 display 旗，仍按既有出口行为走
    const manualPort = { id: 'res', name: 'res', type: 'STRING', from: { nodeId: 'a', handle: 'type:OUT:STRING' } }
    const subManual = { nodes: [innerNode('a'), innerNode('b', true)], links: [], inputs: [], outputs: [manualPort] }
    expect(resolveSubnetOutput(subManual)).toEqual([])
    const manualList = [containerNode(subManual)]
    expect(withSubnetDisplayOutputs(manualList, firstPort).nodes).toBe(manualList)
    const manualRun = await runPreparedSubnet(subManual)
    expect(manualRun.applied).toEqual([])
    expect(manualRun.out).toEqual({ res: 'A-值' })

    // ③ 顶层全图运行：只看顶层节点自身的 display 旗，子网内部有旗不会顶替顶层运行目标
    const withInnerDisplay = { nodes: [innerNode('a', true), innerNode('b')], links: [], inputs: [], outputs: [] }
    expect(resolveRunTarget([containerNode(withInnerDisplay)])).toBeUndefined()
    expect(resolveRunTarget([containerNode(withInnerDisplay), { id: 'top', data: { display: true } }])).toEqual(['top'])
  })
})
