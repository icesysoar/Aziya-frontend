/**
 * P3 · 载体在合并/分裂/子图边界的透传验收
 * 只测对外行为：四层并集、几何↔载体往返、分裂与边界透传，不碰内部结构。
 */
import { describe, expect, it } from 'vitest'
import {
  type Geometry,
  carrierFromGeometry,
  geometryFromCarrier,
  isGeometry,
  mergeBoundaryValues,
  mergeCarriers,
  mergeGeometries,
  splitBoundaryValue,
  splitCarrier,
} from './geometry-kernel.ts'
import { isDataCarrier, readAttribute, type DataCarrier } from './core-data-carrier.ts'
import { MERGE_MAX_INPUTS } from './core-nodes.ts'

function carrier(init: Partial<DataCarrier> = {}): DataCarrier {
  return { __carrier__: 'aziya.geo.v1', levels: {}, ...init }
}

function geo(
  points: { P: [number, number, number]; [k: string]: unknown }[],
  primitives: { vertices: number[]; [k: string]: unknown }[] = [],
  attributes?: Record<string, unknown>,
): Geometry {
  return {
    points,
    primitives,
    ...(attributes ? { attributes } : {}),
  }
}

function mustMergeCarriers(inputs: DataCarrier[]): DataCarrier {
  const r = mergeCarriers(inputs)
  if (!r) throw new Error('多输入载体合并返回 undefined')
  return r
}

describe('P3 · mergeCarriers 四层属性并集语义', () => {
  it('C1 四层属性取并集、缺失补 0、元素序号按前序累加偏移、topology 同步偏移', () => {
    const a = carrier({
      levels: {
        detail: { 0: { source: 'A' } },
        point: { 0: { P: [0, 0, 0], Cd: [1, 0, 0] } },
        primitive: { 0: { mat: 3 } },
        vertex: { 0: { uv: [0, 0] }, 1: { uv: [1, 0] } },
      },
      topology: { vertexPoint: { 0: 0, 1: 0 }, vertexPrim: { 0: 0, 1: 0 } },
    })
    const b = carrier({
      levels: {
        detail: { 0: { frame: 7 } },
        point: { 0: { P: [1, 0, 0], N: [0, 0, 1] } },
        primitive: { 0: { name: 'b' } },
        vertex: { 0: { tangent: [1, 0, 0] } },
      },
      topology: { vertexPoint: { 0: 0 }, vertexPrim: { 0: 0 } },
    })
    const beforeA = JSON.stringify(a)
    const beforeB = JSON.stringify(b)
    const m = mustMergeCarriers([a, b])

    expect(isDataCarrier(m)).toBe(true)
    expect(m.levels.detail?.[0]).toEqual({ source: 'A', frame: 7 })
    expect(m.levels.point?.[0]).toEqual({ P: [0, 0, 0], Cd: [1, 0, 0], N: 0 })
    expect(m.levels.point?.[1]).toEqual({ P: [1, 0, 0], N: [0, 0, 1], Cd: 0 })
    expect(m.levels.primitive?.[0]).toEqual({ mat: 3, name: 0 })
    expect(m.levels.primitive?.[1]).toEqual({ name: 'b', mat: 0 })
    expect(m.levels.vertex?.[0]).toEqual({ uv: [0, 0], tangent: 0 })
    expect(m.levels.vertex?.[1]).toEqual({ uv: [1, 0], tangent: 0 })
    expect(m.levels.vertex?.[2]).toEqual({ tangent: [1, 0, 0], uv: 0 })
    expect(m.topology?.vertexPoint).toEqual({ 0: 0, 1: 0, 2: 1 })
    expect(m.topology?.vertexPrim).toEqual({ 0: 0, 1: 0, 2: 1 })
    expect(JSON.stringify(a)).toBe(beforeA)
    expect(JSON.stringify(b)).toBe(beforeB)
  })

  it('C2 单输入返回深拷贝、空输入 undefined、超上限报错', () => {
    const one = carrier({ levels: { detail: { 0: { tag: 'only' } }, point: { 0: { P: [1, 2, 3] } } } })
    const copy = mergeCarriers([one])
    expect(copy).toEqual(one)
    expect(copy).not.toBe(one)
    copy!.levels.detail![0].tag = 'mutated'
    expect(readAttribute(one, 'detail', 0, 'tag')).toEqual({ value: 'only', foundAt: 'detail' })
    expect(mergeCarriers([])).toBeUndefined()
    const many = Array.from({ length: MERGE_MAX_INPUTS + 1 }, () => one)
    expect(() => mergeCarriers(many)).toThrow(/9999/)
  })

  it('C3 三输入保序与增量偏移：点/面/顶点/detail 四层口径对齐 mergeGeometries', () => {
    const a = carrier({
      levels: { detail: { 0: { k: 'a' } }, point: { 0: { P: [0, 0, 0] } }, primitive: { 0: { name: 'p0' } } },
      topology: { vertexPoint: { 0: 0 }, vertexPrim: { 0: 0 } },
    })
    const b = carrier({
      levels: { detail: { 0: { k: 'b' } }, point: { 0: { P: [1, 0, 0] }, 1: { P: [2, 0, 0] } }, primitive: { 0: { mat: 9 } } },
      topology: { vertexPoint: { 0: 0, 1: 1 }, vertexPrim: { 0: 0, 1: 0 } },
    })
    const c = carrier({
      levels: { detail: { 0: { extra: 1 } }, point: { 0: { P: [3, 0, 0] } }, primitive: { 0: { name: 'p2' } } },
      topology: { vertexPoint: { 0: 0 }, vertexPrim: { 0: 0 } },
    })
    const m = mustMergeCarriers([a, b, c])
    expect(m.levels.detail?.[0]).toEqual({ k: 'a', extra: 1 })
    expect(Object.keys(m.levels.point!).map(Number)).toEqual([0, 1, 2, 3])
    expect(m.levels.point?.[3]?.P).toEqual([3, 0, 0])
    expect(m.levels.primitive?.[0]).toEqual({ name: 'p0', mat: 0 })
    expect(m.levels.primitive?.[1]).toEqual({ mat: 9, name: 0 })
    expect(m.levels.primitive?.[2]).toEqual({ name: 'p2', mat: 0 })
    expect(m.topology?.vertexPoint).toEqual({ 0: 0, 1: 1, 2: 2, 3: 3 })
    expect(m.topology?.vertexPrim).toEqual({ 0: 0, 1: 1, 2: 1, 3: 2 })
  })
})

describe('P3 · 几何 ↔ 载体往返不丢', () => {
  it('C4 carrierFromGeometry / geometryFromCarrier 四层属性与拓扑完整往返', () => {
    const g = geo(
      [
        { P: [0, 0, 0], Cd: [1, 0, 0], id: 10 },
        { P: [1, 0, 0], Cd: [0, 1, 0], id: 11 },
      ],
      [
        { vertices: [0, 1], mat: 3, name: 'faceA' },
        { vertices: [1, 0], mat: 4 },
      ],
      { source: 'test', frame: 7 },
    )
    const c = carrierFromGeometry(g)
    expect(isDataCarrier(c)).toBe(true)
    expect(isGeometry(g)).toBe(true)
    expect(c.levels.detail?.[0]).toEqual({ source: 'test', frame: 7 })
    expect(c.levels.point?.[0]).toEqual({ P: [0, 0, 0], Cd: [1, 0, 0], id: 10 })
    expect(c.levels.primitive?.[0]).toEqual({ mat: 3, name: 'faceA' })
    expect(c.topology?.vertexPoint).toEqual({ 0: 0, 1: 1, 2: 1, 3: 0 })
    expect(c.topology?.vertexPrim).toEqual({ 0: 0, 1: 0, 2: 1, 3: 1 })
    expect(geometryFromCarrier(c)).toEqual(g)
  })

  it('C5 载体合并与老几何合并结果同构（几何路径逐字节不变）', () => {
    const a = geo([{ P: [0, 0, 0], Cd: [1, 0, 0] }], [{ vertices: [0, 0], mat: 2 }], { src: 'A' })
    const b = geo([{ P: [1, 0, 0], N: [0, 0, 1] }], [{ vertices: [0, 0], name: 'B' }], { frame: 5 })
    const geoMerged = mergeGeometries([a, b])!
    const carrierMerged = geometryFromCarrier(
      mustMergeCarriers([carrierFromGeometry(a), carrierFromGeometry(b)]),
    )
    expect(carrierMerged.points).toEqual(geoMerged.points)
    expect(carrierMerged.primitives).toEqual(geoMerged.primitives)
    expect(Object.keys(carrierMerged.attributes!)).toEqual(Object.keys(geoMerged.attributes!))
    expect(carrierMerged.attributes?.src).toBe('A')
    expect(carrierMerged.attributes?.frame).toBe(5)
    expect(geoMerged.points.map((p) => p.P)).toEqual([[0, 0, 0], [1, 0, 0]])
    expect(geoMerged.primitives.map((p) => p.vertices)).toEqual([[0, 0], [1, 1]])
    expect(geoMerged.attributes).toEqual({ src: 'A', frame: 0 })
  })
})

describe('P3 · 分裂与边界透传', () => {
  function sampleCarrier(): DataCarrier {
    return carrier({
      levels: {
        detail: { 0: { tag: 'shared' } },
        point: { 0: { P: [0, 0, 0], Cd: [1, 0, 0] }, 1: { P: [1, 0, 0], Cd: [0, 1, 0] },
          2: { P: [2, 0, 0], Cd: [0, 0, 1] }, 3: { P: [3, 0, 0], Cd: [1, 1, 1] } },
        primitive: { 0: { mat: 3 }, 1: { mat: 7 } },
        vertex: { 0: { uv: [0, 0] }, 1: { uv: [1, 0] }, 2: { uv: [0, 1] }, 3: { uv: [1, 1] } },
      },
      topology: { vertexPoint: { 0: 0, 1: 1, 2: 2, 3: 3 }, vertexPrim: { 0: 0, 1: 0, 2: 1, 3: 1 } },
    })
  }

  it('C6 splitCarrier 按元素切分，四层与 topology 一致，合回还原原载体', () => {
    const c = sampleCarrier()
    const before = JSON.stringify(c)
    const parts = splitCarrier(c, 2)
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(isDataCarrier(part)).toBe(true)
      expect(part.levels.detail?.[0]).toEqual({ tag: 'shared' })
      expect(Object.keys(part.levels.point!)).toEqual(['0', '1'])
      expect(Object.keys(part.levels.primitive!)).toEqual(['0'])
      expect(Object.keys(part.levels.vertex!)).toEqual(['0', '1'])
      for (const [v, p] of Object.entries(part.topology!.vertexPoint!)) {
        expect(part.levels.point![Number(p)]).toBeDefined()
        expect(part.levels.vertex![Number(v)]).toBeDefined()
      }
      for (const [v, prim] of Object.entries(part.topology!.vertexPrim!)) {
        expect(part.levels.primitive![Number(prim)]).toBeDefined()
      }
    }
    expect(mustMergeCarriers(parts)).toEqual(c)
    expect(JSON.stringify(c)).toBe(before)
  })

  it('C7 合并/分裂边界优先识别载体；老几何对象路径逐字节不变', () => {
    const c1 = sampleCarrier()
    const g1 = geo([{ P: [1, 2, 3] }])
    const boundary = mergeBoundaryValues([c1, g1])
    expect(isDataCarrier(boundary)).toBe(true)
    expect((boundary as DataCarrier).levels.point?.[4]?.P).toEqual([1, 2, 3])

    const split = splitBoundaryValue(c1, 2)
    expect(split).toHaveLength(2)
    expect(split.every(isDataCarrier)).toBe(true)
    expect(mustMergeCarriers(split as DataCarrier[])).toEqual(c1)

    const legacyGeo = geo([{ P: [0, 0, 0], Cd: [1, 0, 0] }], [], { src: 'A' })
    const legacyOther = geo([{ P: [1, 0, 0] }], [], { frame: 2 })
    const legacyMerged = mergeBoundaryValues([legacyGeo, legacyOther])
    expect(isGeometry(legacyMerged)).toBe(true)
    expect(legacyMerged).toEqual(mergeGeometries([legacyGeo, legacyOther]))
    expect(splitBoundaryValue(legacyGeo, 3)).toEqual([legacyGeo, legacyGeo, legacyGeo])
    expect(splitBoundaryValue(legacyGeo, 3)[0]).toBe(legacyGeo)
  })
})
