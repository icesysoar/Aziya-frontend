/**
 * 票 03 · 合并执行器接几何内核（几何优先 + 旧值兼容）
 * 只测对外行为：执行器返回值与 bypass 边表，不碰内核内部实现。
 */
import { describe, expect, it } from 'vitest'
import { NODE_EXECUTORS } from './node-executors.ts'
import { applyBypass } from './node-bypass.ts'
import { MERGE_MAX_INPUTS } from './core-nodes.ts'
import { isGeometry, type Geometry } from './geometry-kernel.ts'

const merge = NODE_EXECUTORS['合并'] as (inputs: Record<string, unknown>) => Record<string, unknown>

function g(points: [number, number, number][], faces: number[][] = [], attrs?: Record<string, unknown>): Geometry {
  return {
    points: points.map((P) => ({ P })),
    primitives: faces.map((vertices) => ({ vertices })),
    ...(attrs ? { attributes: attrs } : {}),
  }
}

describe('票03 · 几何输入走内核 (H1/H3/H5)', () => {
  it('M1 两个几何输入 → 单一 Geometry：点保序、面索引按前序点数偏移、点属性并集补 0', () => {
    const a: Geometry = {
      points: [{ P: [0, 0, 0], cd: 1 }],
      primitives: [{ vertices: [0, 1] }],
      attributes: { kind: 'a' },
    }
    const b: Geometry = {
      points: [{ P: [1, 0, 0] }],
      primitives: [{ vertices: [0, 1] }],
    }
    const r = merge({ IN: [a, b] }).MERGED as Geometry
    expect(isGeometry(r)).toBe(true)
    expect(r.points.map((p) => p.P)).toEqual([[0, 0, 0], [1, 0, 0]])
    expect(r.points.map((p) => p.cd)).toEqual([1, 0])
    expect(r.primitives.map((p) => p.vertices)).toEqual([[0, 1], [1, 2]])
    expect(r.attributes).toEqual({ kind: 'a' })
  })

  it('M1b 三几何输入顺序敏感：交换顺序结果不同', () => {
    const a = g([[0, 0, 0]])
    const b = g([[1, 0, 0]])
    const c = g([[2, 0, 0]])
    const r1 = merge({ IN: [a, b, c] }).MERGED as Geometry
    const r2 = merge({ IN: [c, b, a] }).MERGED as Geometry
    expect(r1.points.map((p) => p.P)).toEqual([[0, 0, 0], [1, 0, 0], [2, 0, 0]])
    expect(r2.points.map((p) => p.P)).toEqual([[2, 0, 0], [1, 0, 0], [0, 0, 0]])
  })
})

describe('票03 · 单输入 / 空输入 / 上限 (H2/H6)', () => {
  it('M2 单几何输入 no-op：返回同一引用', () => {
    const single = g([[0, 0, 0]])
    expect(merge({ IN: [single] }).MERGED).toBe(single)
  })

  it('M3 空输入 → undefined', () => {
    expect(merge({ IN: [] }).MERGED).toBeUndefined()
    expect(merge({}).MERGED).toBeUndefined()
  })

  it('M4 几何输入 10000 条 → 报错（上限沿用单一真源）', () => {
    const many = Array.from({ length: MERGE_MAX_INPUTS + 1 }, () => g([[0, 0, 0]]))
    expect(() => merge({ IN: many })).toThrow()
  })
})

describe('票03 · 兼容分支：几何优先，旧值不变', () => {
  it('M5 几何 + 旧对象 → 单一流按首次出现位置排列，几何不被旧属性并集改写', () => {
    const geo = g([[0, 0, 0]])
    const legacy = { a: 1 }
    const r = merge({ IN: [geo, legacy] }).MERGED as unknown[]
    expect(Array.isArray(r)).toBe(true)
    expect(isGeometry(r[0])).toBe(true)
    expect(r[0]).toBe(geo)
    expect(r[1]).toEqual({ a: 1 })
  })

  it('M5b 反序：旧对象在前，几何在后', () => {
    const geo = g([[0, 0, 0]])
    const legacy = { a: 1 }
    const r = merge({ IN: [legacy, geo] }).MERGED as unknown[]
    expect(r[0]).toEqual({ a: 1 })
    expect(r[1]).toBe(geo)
  })

  it('M5c 多几何合一条流元素；旧对象沿用旧逻辑逐项展开，不改变形状', () => {
    const g1 = g([[0, 0, 0]])
    const g2 = g([[1, 0, 0]])
    const r = merge({ IN: [g1, { a: 1 }, g2, { b: 2 }] }).MERGED as unknown[]
    expect(r).toHaveLength(3)
    expect(isGeometry(r[0])).toBe(true)
    expect((r[0] as Geometry).points).toHaveLength(2)
    expect(r.slice(1)).toEqual([{ a: 1, b: 0 }, { a: 0, b: 2 }])
  })

  it('M6 旧数组路径不变（回归保护）', () => {
    expect(merge({ IN: [[1, 2], [3, 4]] }).MERGED).toEqual([1, 2, 3, 4])
  })
})

describe('票03 · bypass 只导首条对几何源进线成立 (H4)', () => {
  const node = (id: string, type: string) => ({ id, type, data: { nodeType: type } })
  const edge = (source: string, target: string, i: number) => ({
    id: `e${i}`, source, target, sourceHandle: 'GEO', targetHandle: 'IN',
  })

  it('M7 三个几何源 → 合并 bypass → 下游只收第一条', () => {
    const nodes = [node('a', '几何源'), node('b', '几何源'), node('c', '几何源'),
      { id: 'm', type: '合并', data: { nodeType: '合并', bypass: true } }, node('d', '分裂')]
    const edges = [edge('a', 'm', 1), edge('b', 'm', 2), edge('c', 'm', 3), edge('m', 'd', 4)]
    const r = applyBypass(nodes, edges)
    const intoDownstream = r.edges.filter((e) => e.target === 'd')
    expect(intoDownstream).toHaveLength(1)
    expect(intoDownstream[0].source).toBe('a')
  })
})
