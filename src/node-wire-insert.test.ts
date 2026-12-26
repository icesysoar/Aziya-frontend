// node-wire-insert.test.ts — S7 连线插入节点 / 拖节点到线上命中验收
import { describe, expect, it } from 'vitest'
import { splitEdgeAt, insertOnWire, dropOnEdge, distanceToPolyline } from './node-wire-insert.ts'

const edges = [
  { id: 'e1', source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in' },
  { id: 'e2', source: 'b', target: 'c' },
]

describe('splitEdgeAt', () => {
  it('把一条边拆成 source->new 与 new->target 并移除原边', () => {
    const out = splitEdgeAt(edges, 'e1', 'n9', { newIdA: 'ea', newIdB: 'eb' })
    expect(out.map((e) => e.id)).toEqual(['e2', 'ea', 'eb'])
    const ea = out.find((e) => e.id === 'ea')!
    const eb = out.find((e) => e.id === 'eb')!
    expect([ea.source, ea.target]).toEqual(['a', 'n9'])
    expect([eb.source, eb.target]).toEqual(['n9', 'b'])
    expect(ea.sourceHandle).toBe('out')
    expect(ea.targetHandle).toBeNull()
    expect(eb.targetHandle).toBe('in')
    expect(eb.sourceHandle).toBeNull()
  })

  it('找不到边时原样返回副本', () => {
    const out = splitEdgeAt(edges, 'nope', 'n1')
    expect(out).toEqual(edges)
    expect(out).not.toBe(edges)
  })

  it('不传新 id 时生成互不相同的边 id', () => {
    const out = splitEdgeAt(edges, 'e2', 'n5')
    expect(out).toHaveLength(3)
    const added = out.slice(1)
    expect(added[0].id).not.toBe(added[1].id)
  })

  it('insertOnWire 是 splitEdgeAt 的别名', () => {
    const out = insertOnWire(edges, 'e2', 'n5', { newIdA: 'x', newIdB: 'y' })
    expect(out.map((e) => e.id)).toEqual(['e1', 'x', 'y'])
  })
})

describe('distanceToPolyline / dropOnEdge', () => {
  const poly = [{ id: 'e1', points: [[0, 0], [100, 0]] as Array<[number, number]> }]

  it('点到折线水平距离', () => {
    expect(distanceToPolyline(50, 10, poly[0].points)).toBeCloseTo(10)
    expect(distanceToPolyline(-30, 0, poly[0].points)).toBeCloseTo(30)
    expect(distanceToPolyline(0, 0, [])).toBe(Infinity)
  })

  it('阈值内命中最近边，阈值外返回 null', () => {
    expect(dropOnEdge(poly, { x: 40, y: 5 }, { maxDistance: 12 })).toBe('e1')
    expect(dropOnEdge(poly, { x: 40, y: 40 }, { maxDistance: 12 })).toBeNull()
  })
})
