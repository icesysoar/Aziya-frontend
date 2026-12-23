// P4 消费用例：投影消费者按覆盖链取值，老输出走原路
import { describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, writeAttribute, type AttributeLevel, type DataCarrier } from './core-data-carrier.ts'

const LEVELS: AttributeLevel[] = ['vertex', 'point', 'primitive', 'detail']

function projectAttribute(c: DataCarrier, vertex: number, name: string): unknown {
  return readAttribute(c, 'vertex', vertex, name).value
}

function projectCarrierOrLegacy(value: unknown): unknown {
  if (!isDataCarrier(value)) return value
  const out: Record<string, Record<string, unknown>> = {}
  for (const lv of LEVELS) {
    for (const [el, rec] of Object.entries(value.levels[lv] ?? {})) {
      const key = `${lv}:${el}`
      out[key] = {}
      for (const name of Object.keys(rec)) out[key][name] = projectAttribute(value, Number(el), name)
    }
  }
  return out
}

describe('P4 投影消费：覆盖链取值 / 老输出零改', () => {
  it('投影消费者按细→粗读回多元素属性，写入覆盖后投影同步变化', () => {
    const c: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      levels: { point: { 4: { P: [1, 2, 3] } }, detail: { 0: { instance: 'box' } } },
      topology: { vertexPoint: { 0: 4 } },
    }
    expect(projectAttribute(c, 0, 'P')).toEqual([1, 2, 3])
    expect(projectAttribute(c, 0, 'instance')).toBe('box')
    expect(projectAttribute(c, 0, 'missing')).toBeUndefined()
    writeAttribute(c, 'vertex', 0, 'P', [9, 9, 9])
    expect(projectAttribute(c, 0, 'P')).toEqual([9, 9, 9])
    expect(projectAttribute(c, 5, 'P')).toBeUndefined()
    expect(projectCarrierOrLegacy(c)).toEqual({
      'vertex:0': { P: [9, 9, 9] },
      'point:4': { P: [1, 2, 3] },
      'detail:0': { instance: 'box' },
    })
  })

  it('老输出（对象 / 数组 / null）不经载体投影，JSON 与键集合逐字节一致', () => {
    const cases: unknown[] = [{ OUT: { rows: 12 } }, [1, 2, 3], null, { result: 'ok' }]
    for (const old of cases) {
      expect(isDataCarrier(old)).toBe(false)
      expect(projectCarrierOrLegacy(old)).toBe(old)
      expect(JSON.stringify(projectCarrierOrLegacy(old))).toBe(JSON.stringify(old))
      expect(Object.getOwnPropertyNames(projectCarrierOrLegacy(old) ?? {})).toEqual(
        Object.getOwnPropertyNames(old ?? {}),
      )
    }
  })
})
