import { describe, expect, it } from 'vitest'
import {
  ATTRIBUTE_LEVELS,
  ATTRIBUTE_TYPES,
  COMMON_ATTRIBUTES,
  asCarrier,
  isDataCarrier,
  readAttribute,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'

function carrier(init: Partial<DataCarrier> = {}): DataCarrier {
  return { __carrier__: 'aziya.geo.v1', levels: {}, ...init }
}

describe('数据载体闭表', () => {
  it('四层粒度顺序 = 覆盖优先级（细→粗）', () => {
    expect(ATTRIBUTE_LEVELS).toEqual(['vertex', 'point', 'primitive', 'detail'])
  })

  it('属性类型闭表固定 7 类', () => {
    expect(ATTRIBUTE_TYPES).toEqual(['int', 'float', 'vector', 'vector2', 'vector4', 'string', 'array'])
  })

  it('通用属性注册表：关键名在、默认粒度合理', () => {
    expect(COMMON_ATTRIBUTES.P.type).toBe('vector')
    expect(COMMON_ATTRIBUTES.P.defaultLevel).toBe('point')
    expect(COMMON_ATTRIBUTES.uv.defaultLevel).toBe('vertex')
    expect(COMMON_ATTRIBUTES.name.defaultLevel).toBe('primitive')
  })
})

describe('判别 isDataCarrier（反例先于判据）', () => {
  it('老输出 {OUT:1} → 不是载体', () => {
    expect(isDataCarrier({ OUT: 1 })).toBe(false)
  })

  it('有标记但 levels 非对象 → 不是载体（半截数据不崩）', () => {
    expect(isDataCarrier({ __carrier__: 'aziya.geo.v1', levels: 'nope' })).toBe(false)
    expect(isDataCarrier({ __carrier__: 'aziya.geo.v1' })).toBe(false)
  })

  it('null / 数组 → 不是载体', () => {
    expect(isDataCarrier(null)).toBe(false)
    expect(isDataCarrier([])).toBe(false)
  })

  it('真载体 → 是载体', () => {
    expect(isDataCarrier(carrier())).toBe(true)
  })
})

describe('覆盖链 readAttribute（反例先于判据）', () => {
  it('反例1：point 有 P、vertex 没有 → 回退到 point，foundAt=point', () => {
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    expect(readAttribute(c, 'vertex', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
  })

  it('反例2：vertex 与 point 同名不同值 → 取 vertex，foundAt=vertex', () => {
    const c = carrier({
      levels: { vertex: { 0: { P: [9, 9, 9] } }, point: { 0: { P: [1, 2, 3] } } },
    })
    expect(readAttribute(c, 'vertex', 0, 'P')).toEqual({ value: [9, 9, 9], foundAt: 'vertex' })
  })

  it('反例3：detail 有全局值、其余都没有 → 回退到 detail', () => {
    const c = carrier({ levels: { detail: { 0: { seed: 42 } } } })
    expect(readAttribute(c, 'point', 3, 'seed')).toEqual({ value: 42, foundAt: 'detail' })
  })

  it('反例4：四层都没有 → foundAt=null、value=undefined（不猜默认）', () => {
    expect(readAttribute(carrier(), 'vertex', 0, 'missing')).toEqual({ value: undefined, foundAt: null })
  })

  it('topology：vertex→point 归属表生效（顶点映射到所属点读属性）', () => {
    const c = carrier({
      levels: { point: { 5: { P: [7, 7, 7] } } },
      topology: { vertexPoint: { 0: 5 } },
    })
    expect(readAttribute(c, 'vertex', 0, 'P')).toEqual({ value: [7, 7, 7], foundAt: 'point' })
  })

  it('writeAttribute 写指定层，readAttribute 能读回', () => {
    const c = carrier()
    writeAttribute(c, 'point', 2, 'Cd', [1, 0, 0])
    expect(c.levels.point?.[2]?.Cd).toEqual([1, 0, 0])
    expect(readAttribute(c, 'point', 2, 'Cd')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
  })
})

describe('兼容锁：老工作流逐例不变', () => {
  // 用户真实 5 图的节点输出都是普通对象/数组/null，无一带载体标记
  const REAL_OUTPUTS: unknown[] = [
    { OUT: { rows: 12 } },
    { out: [1, 2, 3], meta: { region: 'US' } },
    { result: 'ok' },
    null,
    [1, 2, 3],
  ]

  it('真实图输出一律不是载体 → 引擎/投影走原路', () => {
    for (const out of REAL_OUTPUTS) {
      expect(isDataCarrier(out)).toBe(false)
    }
  })

  it('写属性拒绝非载体与非法粒度，不污染老输出', () => {
    const legacy = { OUT: 1 }
    writeAttribute(legacy as unknown as DataCarrier, 'detail', 0, 'x', 1)
    expect(legacy).toEqual({ OUT: 1 })
    const c = carrier()
    writeAttribute(c, 'bogus' as never, 0, 'x', 1)
    expect(Object.keys(c.levels)).toEqual([])
  })

  it('伪 levels 与未知 level 读取不进入覆盖链', () => {
    expect(isDataCarrier({ __carrier__: 'aziya.geo.v1', levels: new Date() })).toBe(false)
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    expect(readAttribute(c, 'bogus' as never, 0, 'P')).toEqual({ value: undefined, foundAt: null })
  })
})

describe('asCarrier 兼容层', () => {
  it('裸数组 → 包成载体：detail 空、point 放数组项', () => {
    const c = asCarrier([{ a: 1 }, { a: 2 }])
    expect(c).not.toBeNull()
    expect(isDataCarrier(c)).toBe(true)
    expect(c!.levels.detail).toEqual({})
    expect(c!.levels.point).toEqual({ 0: { value: { a: 1 } }, 1: { value: { a: 2 } } })
  })

  it('真载体原样返回（同引用，不复制）', () => {
    const raw = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    expect(asCarrier(raw)).toBe(raw)
  })

  it('非法值返回 null', () => {
    for (const bad of [null, undefined, 0, 'x', {}, { a: 1 }]) {
      expect(asCarrier(bad)).toBeNull()
    }
    expect(asCarrier([])).toEqual({ __carrier__: 'aziya.geo.v1', levels: { detail: {}, point: {} } })
  })
})
