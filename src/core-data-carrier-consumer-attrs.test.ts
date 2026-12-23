// P4 消费用例：属性消费者只用 isDataCarrier / readAttribute / writeAttribute
import { describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, writeAttribute, type DataCarrier } from './core-data-carrier.ts'

function geo(): DataCarrier {
  return { __carrier__: 'aziya.geo.v1', levels: {} }
}

describe('P4 属性消费：读写 / 覆盖链 / 拓扑归属', () => {
  it('写四层后从 vertex 读，细盖粗链逐层退让且 foundAt 准确', () => {
    const c = geo()
    writeAttribute(c, 'detail', 0, 'Cd', [0, 0, 1])
    writeAttribute(c, 'primitive', 4, 'Cd', [0, 1, 0])
    writeAttribute(c, 'point', 2, 'Cd', [1, 0, 0])
    expect(isDataCarrier(c)).toBe(true)
    expect(readAttribute(c, 'vertex', 2, 'Cd')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
    writeAttribute(c, 'vertex', 2, 'Cd', [1, 1, 1])
    expect(readAttribute(c, 'vertex', 2, 'Cd')).toEqual({ value: [1, 1, 1], foundAt: 'vertex' })
    expect(readAttribute(c, 'vertex', 7, 'Cd')).toEqual({ value: [0, 0, 1], foundAt: 'detail' })
    writeAttribute(c, 'point', 2, 'Cd', [9, 0, 0])
    expect(readAttribute(c, 'vertex', 2, 'Cd')).toEqual({ value: [1, 1, 1], foundAt: 'vertex' })
  })

  it('topology 分别映射 vertex→point 与 vertex→primitive，detail 归 0', () => {
    const c: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      levels: {
        point: { 11: { P: [11, 0, 0] } },
        primitive: { 3: { name: 'prim-3' } },
        detail: { 0: { seed: 7 } },
      },
      topology: { vertexPoint: { 2: 11 }, vertexPrim: { 2: 3 } },
    }
    expect(readAttribute(c, 'vertex', 2, 'P')).toEqual({ value: [11, 0, 0], foundAt: 'point' })
    expect(readAttribute(c, 'vertex', 2, 'name')).toEqual({ value: 'prim-3', foundAt: 'primitive' })
    expect(readAttribute(c, 'vertex', 2, 'seed')).toEqual({ value: 7, foundAt: 'detail' })
    expect(readAttribute(c, 'vertex', 9, 'P')).toEqual({ value: undefined, foundAt: null })
  })

  it('显式 falsy 覆盖值（0 / false / null / 空串）不向粗层穿透', () => {
    const c = geo()
    writeAttribute(c, 'detail', 0, 'a', 100)
    writeAttribute(c, 'detail', 0, 'b', true)
    writeAttribute(c, 'point', 0, 'a', 0)
    writeAttribute(c, 'point', 0, 'b', false)
    writeAttribute(c, 'vertex', 0, 'c', null)
    writeAttribute(c, 'vertex', 0, 'd', '')
    expect(readAttribute(c, 'vertex', 0, 'a')).toEqual({ value: 0, foundAt: 'point' })
    expect(readAttribute(c, 'vertex', 0, 'b')).toEqual({ value: false, foundAt: 'point' })
    expect(readAttribute(c, 'vertex', 0, 'c')).toEqual({ value: null, foundAt: 'vertex' })
    expect(readAttribute(c, 'vertex', 0, 'd')).toEqual({ value: '', foundAt: 'vertex' })
  })

  it('老输出不是载体，写属性不得污染老输出（只认标记不擅自加 levels）', () => {
    const legacy = { OUT: { rows: 12 }, meta: { region: 'US' } }
    const before = JSON.stringify(legacy)
    expect(isDataCarrier(legacy)).toBe(false)
    writeAttribute(legacy as unknown as DataCarrier, 'detail', 0, 'Cd', [1, 0, 0])
    expect(JSON.stringify(legacy)).toBe(before)
    expect(Object.getOwnPropertyNames(legacy)).toEqual(['OUT', 'meta'])
  })

  it('伪 levels 不是载体；未知 level 读取不回落成 vertex', () => {
    expect(isDataCarrier({ __carrier__: 'aziya.geo.v1', levels: new Date() })).toBe(false)
    expect(isDataCarrier({ __carrier__: 'aziya.geo.v1', levels: [1, 2] })).toBe(false)
    const c = geo()
    writeAttribute(c, 'vertex', 0, 'P', [1, 2, 3])
    expect(readAttribute(c, 'bogus' as never, 0, 'P')).toEqual({ value: undefined, foundAt: null })
  })
})
