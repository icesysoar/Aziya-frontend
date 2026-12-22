/**
 * A02 整图数据搬家 · 裸数据转换
 * 样本只取 docs/aziya-baseline-manifest.json 中 usable=true && wip=false 的工作流图。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { toPlainGraph, isPlainGraphData, PLAIN_GRAPH_VERSION } from './graph-plain.ts'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usableGraphs = manifest.workflows.filter((w: any) => w.usable === true && w.wip === false && w.graph)

function deepReactive<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  return new Proxy(value as object, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver)
      return v && typeof v === 'object' ? deepReactive(v) : v
    },
  }) as T
}

describe('A02 整图数据搬家', () => {
  it('样本只来自 manifest 中 usable=true && wip=false 的工作流图（A00 基线 4 张）', () => {
    expect(usableGraphs.length).toBeGreaterThanOrEqual(4)
    expect(usableGraphs.every((w: any) => w.source === 'a00-baseline')).toBe(true)
  })

  it('每张可用样本图转裸数据：可 structuredClone、JSON 往返一致、无界面对象', () => {
    for (const wf of usableGraphs) {
      const plain = toPlainGraph(wf.graph.nodes, wf.graph.edges)
      expect(plain.version).toBe(PLAIN_GRAPH_VERSION)
      expect(plain.nodes.length).toBe(wf.graph.nodes.length)
      expect(plain.edges.length).toBe(wf.graph.edges.length)
      expect(() => structuredClone(plain)).not.toThrow()
      expect(JSON.parse(JSON.stringify(plain))).toEqual(plain)
      expect(isPlainGraphData(plain)).toBe(true)
      for (const n of plain.nodes) {
        expect(typeof n.id).toBe('string')
        expect(typeof n.nodeType).toBe('string')
        expect(typeof n.position.x).toBe('number')
        expect(typeof n.position.y).toBe('number')
        expect(typeof n.collapsed).toBe('boolean')
        expect(isPlainGraphData(n.widgetValues)).toBe(true)
      }
    }
  })

  it('A00 arraySrc-merge 样本逐字段保留：节点/连线/参数/端口', () => {
    const wf = usableGraphs.find((w: any) => w.id === 'a00-arraySrc-merge')
    const plain = toPlainGraph(wf.graph.nodes, wf.graph.edges)
    expect(plain.nodes).toEqual([
      { id: 'src', type: 'ArraySrc', nodeType: 'ArraySrc', widgetValues: { value: '1,2,3' }, data: {}, position: { x: 0, y: 0 }, collapsed: false },
      { id: 'merge', type: '合并', nodeType: '合并', widgetValues: {}, data: {}, position: { x: 0, y: 0 }, collapsed: false },
    ])
    expect(plain.edges).toEqual([
      { id: 'src->merge', source: 'src', target: 'merge', sourceHandle: 'OUTPUT', targetHandle: 'IN' },
    ])
  })

  it('读穿 Vue 响应式 Proxy：structuredClone 不再抛 DataCloneError，参数/嵌套数组为普通对象', () => {
    const nodes = deepReactive([
      {
        id: 'src', type: 'ArraySrc', position: { x: 10, y: 20 }, selected: true, dragging: false,
        dimensions: { width: 120, height: 40 }, computedPosition: { x: 10, y: 20 }, zIndex: 3,
        handleBounds: { source: [], target: [] },
        data: { nodeType: 'ArraySrc', widgetValues: { value: 'a,b', nested: { list: [1, { k: 2 }] } }, events: { click() {} } },
      },
      {
        id: 'merge', type: '合并', position: { x: 200, y: 20 },
        data: { nodeType: '合并', widgetValues: {}, bypass: true, frozen: true, frozenResults: { MERGED: ['a'] }, input_order: { required: ['IN'] } },
      },
    ])
    const edges = deepReactive([
      { id: 'e1', source: 'src', target: 'merge', sourceHandle: 'OUTPUT', targetHandle: 'IN', selected: true, style: { stroke: 'red' }, sourceNode: { id: 'src' } },
    ])
    const plain = toPlainGraph(nodes, edges)
    expect(() => structuredClone(plain)).not.toThrow()
    expect(plain.nodes[0].widgetValues).toEqual({ value: 'a,b', nested: { list: [1, { k: 2 }] } })
    expect(plain.nodes[0].data).toEqual({})
    expect(plain.nodes[1].data).toEqual({
      bypass: true, frozen: true, frozenResults: { MERGED: ['a'] }, input_order: { required: ['IN'] },
    })
    expect(plain.edges[0]).toEqual({
      id: 'e1', source: 'src', target: 'merge', sourceHandle: 'OUTPUT', targetHandle: 'IN',
    })
    expect(isPlainGraphData(plain)).toBe(true)
  })

  it('剥掉界面对象/函数/undefined：结果只含 JSON 可表达数据，且与输入互不共享引用', () => {
    const input = {
      nodes: [{
        id: 'n1', type: '合并', position: { x: 1, y: 2 }, collapsed: true,
        selected: true, events: { onNodeClick() {} }, dimensions: { width: 1, height: 2 },
        data: {
          nodeType: '合并', title: '布局标题',
          widgetValues: { keep: 'ok', fn() {}, sym: Symbol('s'), undef: undefined, arr: [1, undefined, () => 1], date: new Date('2026-01-02T03:04:05.000Z') },
          muted: false,
        },
      }],
      edges: [{ id: 'e', source: 'n1', target: 'n1', sourceHandle: 'MERGED', targetHandle: 'IN', sourceNode: {}, markerEnd: 'arrow' }],
    }
    const plain = toPlainGraph(input.nodes, input.edges)
    expect(JSON.parse(JSON.stringify(plain))).toEqual(plain)
    expect(plain.nodes[0].collapsed).toBe(true)
    expect(plain.nodes[0].widgetValues).toEqual({ keep: 'ok', arr: [1, null, null], date: '2026-01-02T03:04:05.000Z' })
    expect(plain.nodes[0].data).toEqual({ muted: false })
    expect('selected' in plain.nodes[0]).toBe(false)
    expect('events' in plain.nodes[0]).toBe(false)
    expect('dimensions' in plain.nodes[0]).toBe(false)
    expect('sourceNode' in plain.edges[0]).toBe(false)
    // 互不共享引用
    ;(plain.nodes[0].widgetValues as any).keep = 'changed'
    input.nodes[0].data.widgetValues.keep = 'input-changed'
    expect((plain.nodes[0].widgetValues as any).keep).toBe('changed')
    expect(input.nodes[0].data.widgetValues.keep).toBe('input-changed')
  })

  it('isPlainGraphData 拒绝非裸数据（函数/Date/Map/类实例）', () => {
    expect(isPlainGraphData({ a: 1, b: [1, 'x', null], c: { d: true } })).toBe(true)
    expect(isPlainGraphData({ a: () => 1 })).toBe(false)
    expect(isPlainGraphData({ a: new Date() })).toBe(false)
    expect(isPlainGraphData({ a: new Map() })).toBe(false)
    class Box { x = 1 }
    expect(isPlainGraphData({ a: new Box() })).toBe(false)
    expect(isPlainGraphData([1, 2, 3])).toBe(true)
  })
})
