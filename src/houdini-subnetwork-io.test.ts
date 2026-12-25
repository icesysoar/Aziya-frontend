// @vitest-environment node
// houdini-subnetwork-io.test.ts — Houdini 21 原版 subnet/HDA 内部逐口伪节点守门
import { describe, expect, it } from 'vitest'
import {
  buildInterfaceView, stripInterfaceView, isInterfaceNodeId, interfaceNodeId,
  interfaceNodeDirOf, applyInterfaceConnect, applyInterfaceDisconnect,
  addInterfacePort, SG_INPUT_NODE_ID, SG_OUTPUT_NODE_ID, SGIO_TILE_W, SGIO_TILE_STEP,
} from './node-subgraph-interface.ts'

const sub = () => ({
  inputs: [
    { id: 'in1', name: '图片', type: 'IMAGE', from: { nodeId: 'n1', handle: 'in:image' } },
    { id: 'in2', name: '提示词', type: 'STRING', from: { nodeId: 'n2', handle: 'in:prompt' } },
  ],
  outputs: [
    { id: 'out1', name: '结果', type: 'IMAGE', from: { nodeId: 'n2', handle: 'out:image' } },
  ],
  nodes: [
    { id: 'n1', type: 'demo.load', position: { x: 40, y: 40 }, data: { label: '载入' } },
    { id: 'n2', type: 'demo.join', position: { x: 40, y: 160 }, data: { label: '合成' } },
  ],
  links: [],
})

describe('Houdini 21 · HDA 内部逐口伪节点', () => {
  it('每个外部输入口一块 Sub-Network Input #N、每个输出口一块 Sub-Network Output #N', () => {
    const view = buildInterfaceView(sub() as any, {})
    const tiles = view.nodes.filter((n) => (n.data as any)?.single === true)
    expect(tiles.map((n) => n.id)).toEqual(['__sg_input__:1', '__sg_input__:2', '__sg_output__:1'])
    expect(tiles.map((n) => (n.data as any).label)).toEqual([
      'Sub-Network Input #1', 'Sub-Network Input #2', 'Sub-Network Output #1',
    ])
    expect(tiles.map((n) => (n.data as any).index)).toEqual([1, 2, 1])
    for (const t of tiles) {
      expect((t.data as any).ports).toHaveLength(1)
      expect(Number((t.data as any).width)).toBe(SGIO_TILE_W)
    }
    // 竖排步距固定，且 #1 在上、输出在下
    expect(Math.abs(tiles[0].position.y - tiles[1].position.y)).toBe(SGIO_TILE_STEP)
    expect(tiles[0].position.y).toBeLessThan(tiles[1].position.y)
    expect(tiles[2].position.y).toBeGreaterThan(160)
  })

  it('派生线从对应 #N 块出发/到达；聚合的「连入 / 连出」占位块不再渲染', () => {
    const view = buildInterfaceView(sub() as any, {})
    const ids = new Set(view.nodes.map((n) => n.id))
    expect(ids.has(SG_INPUT_NODE_ID)).toBe(false)
    expect(ids.has(SG_OUTPUT_NODE_ID)).toBe(false)
    expect(view.nodes.every((n) => (n.data as any)?.single === true)).toBe(true)
    expect(view.nodes).toHaveLength(3)
    expect(view.edges.map((e) => [e.source, e.target])).toEqual([
      ['__sg_input__:1', 'n1'],
      ['__sg_input__:2', 'n2'],
      ['n2', '__sg_output__:1'],
    ])
    const innerIds = new Set(sub().nodes.map((n) => n.id))
    for (const e of view.edges) {
      for (const end of [e.source, e.target]) {
        expect(isInterfaceNodeId(end) ? ids.has(end) : innerIds.has(end)).toBe(true)
      }
    }
  })

  it('接口数量只跟接口段里的实际端口走（没有端口就没有伪节点）', () => {
    const empty = buildInterfaceView({ inputs: [], outputs: [], nodes: [], links: [] } as any, {})
    expect(empty.nodes).toEqual([])
    expect(empty.edges).toEqual([])
    const one = buildInterfaceView({ inputs: [{ id: 'a', name: 'A', type: 'DATA' }], outputs: [], nodes: [], links: [] } as any, {})
    expect(one.nodes.map((n) => (n.data as any).label)).toEqual(['Sub-Network Input #1'])
  })

  it('新增接口 = 先摆一块未连线的伪节点，再从它连到内部节点就绑上', () => {
    const s = sub() as any
    s.inputs = []
    s.outputs = []
    const added = addInterfacePort(s, 'in')
    expect(added.ok).toBe(true)
    expect(added.portId).toBe('in')
    expect(added.inputs).toHaveLength(1)
    expect((added.inputs[0] as any).from).toBeUndefined()
    s.inputs = added.inputs

    // 未落点的格也有一块板（Houdini：伪节点先摆出来，再拉线）
    const view = buildInterfaceView(s, {})
    expect(view.nodes.map((n) => (n.data as any).label)).toEqual(['Sub-Network Input #1'])
    const tile = view.nodes[0]
    const port = ((tile.data as any).ports || [])[0]
    expect(port).toBeTruthy()
    expect(port.visible).toBe(true)
    expect(port.label).toBe('in')

    // 从这块板拉线到内部节点的插座 ⇒ 记下落点
    const r = applyInterfaceConnect(s, {
      source: tile.id, sourceHandle: 'sg-out:in', target: 'n1', targetHandle: 'in:image',
    }, { innerNodes: s.nodes, socketOf: () => true, widgetOf: () => false })
    if (!r.changed) throw new Error(r.reason)
    expect((r.inputs[0] as any).from).toEqual({ nodeId: 'n1', handle: 'in:image' })
    s.inputs = r.inputs
    const bound = buildInterfaceView(s, {})
    expect(bound.edges.map((e) => [e.source, e.target])).toEqual([['__sg_input__:1', 'n1']])

    // 输出侧同理
    const outAdd = addInterfacePort(s, 'out')
    expect(outAdd.ok).toBe(true)
    s.outputs = outAdd.outputs
    const outTile = buildInterfaceView(s, {}).nodes.find((n) => interfaceNodeDirOf(n.id) === 'out')!
    const r2 = applyInterfaceConnect(s, {
      source: 'n2', sourceHandle: 'out:image', target: outTile.id, targetHandle: 'sg-in:out',
    }, { innerNodes: s.nodes, socketOf: () => true, widgetOf: () => false })
    if (!r2.changed) throw new Error(r2.reason)
    expect((r2.outputs[0] as any).from).toEqual({ nodeId: 'n2', handle: 'out:image' })
  })

  it('逐口 id 全被认作派生接口块，写回时幂等剥净', () => {
    const view = buildInterfaceView(sub() as any, {})
    for (const n of view.nodes) expect(isInterfaceNodeId(n.id)).toBe(true)
    expect(interfaceNodeDirOf('__sg_input__:3')).toBe('in')
    expect(interfaceNodeDirOf('__sg_output__:9')).toBe('out')
    expect(interfaceNodeDirOf('n1')).toBe(null)
    expect(interfaceNodeId('in', 4)).toBe('__sg_input__:4')
    const once = stripInterfaceView([...sub().nodes, ...view.nodes], [...view.edges])
    expect(once.nodes).toEqual(sub().nodes)
    expect(once.edges).toEqual([])
    expect(stripInterfaceView(once.nodes, once.edges)).toEqual(once)
  })

  it('逐口块 id 上改线 / 断线仍走接口段同一处判据', () => {
    const s = sub() as any
    const r = applyInterfaceConnect(s, {
      source: '__sg_input__:1', sourceHandle: 'sg-out:in1', target: 'n1', targetHandle: 'in:image',
    })
    if (!r.changed) throw new Error(r.reason)
    s.inputs = r.inputs
    const d = applyInterfaceDisconnect(s, {
      source: '__sg_input__:1', target: 'n1', sourceHandle: 'sg-out:in1', targetHandle: 'in:image',
    })
    expect(d.removed ?? d.cleared).toBe('in1')
  })
})
