import { describe, expect, it } from 'vitest'
import {
  applyPrimitive,
  carrierMetaOf,
  cloneCarrier,
  isDataCarrier,
  packCarrierEnvelope,
  readAttribute,
  readGroup,
  readGroupNames,
  unpackCarrierEnvelope,
  type DataCarrier,
} from './core-data-carrier.ts'

/** 构造「根标记 __carrier__ 为非枚举」的载体（老数据/外部序列化可能长这样） */
function nonEnumerableRootCarrier(): DataCarrier {
  const v: Record<string, unknown> = { levels: { point: { 0: { P: [1, 2, 3] } } } }
  Object.defineProperty(v, '__carrier__', {
    value: 'aziya.geo.v1',
    enumerable: false,
    configurable: true,
    writable: true,
  })
  return v as unknown as DataCarrier
}

/** 带类型表 + 组表的完整载体（经公开原语造出，非枚举元数据齐备） */
function richCarrier(): DataCarrier {
  const base: DataCarrier = {
    __carrier__: 'aziya.geo.v1',
    levels: { point: { 0: { P: [1, 2, 3] }, 1: { P: [4, 5, 6] } } },
  }
  const created = applyPrimitive(base, 'create', { level: 'point', element: 0, name: 'id', type: 'int', value: 7 })
  return applyPrimitive(created, 'group', { level: 'point', groupName: 'g1', elements: [1] })
}

/** 令载体根标记改为非枚举（模拟外部序列化/老数据形态） */
function withNonEnumerableRootMarker(carrier: DataCarrier): DataCarrier {
  const v = carrier as unknown as Record<string, unknown>
  const value = v.__carrier__
  delete v.__carrier__
  Object.defineProperty(v, '__carrier__', { value, enumerable: false, configurable: true, writable: true })
  return carrier
}

describe('载体克隆保真：非枚举根标记', () => {
  it('非枚举根标载体经 applyPrimitive("set") 后仍是载体，属性值更新', () => {
    const src = nonEnumerableRootCarrier()
    expect(isDataCarrier(src)).toBe(true)
    const out = applyPrimitive(src, 'set', {
      level: 'point',
      element: 0,
      name: 'P',
      value: [4, 5, 6],
      type: 'vector',
    })
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [4, 5, 6], foundAt: 'point' })
  })

  it('非枚举根标载体经 cloneCarrier 后 isDataCarrier true、readAttribute 一致、标记仍非枚举', () => {
    const src = nonEnumerableRootCarrier()
    const out = cloneCarrier(src)
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(Object.getOwnPropertyDescriptor(out, '__carrier__')?.enumerable).toBe(false)
    expect(out).not.toBe(src)
    // 可枚举根标的普通载体：标记保持可枚举
    const plain: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [1, 2, 3] } } } }
    const plainOut = cloneCarrier(plain)
    expect(isDataCarrier(plainOut)).toBe(true)
    expect(Object.getOwnPropertyDescriptor(plainOut, '__carrier__')?.enumerable).toBe(true)
  })
})

describe('载体信封 pack / unpack 往返保真', () => {
  it('pack → JSON.stringify → JSON.parse → unpack：载体判定/属性/类型表/组表全保真', () => {
    const src = richCarrier()
    const env = packCarrierEnvelope(src)
    expect(JSON.parse(JSON.stringify(env))).toEqual(env)
    const parsed: unknown = JSON.parse(JSON.stringify(env))
    const back = unpackCarrierEnvelope(parsed)
    expect(back).not.toBeNull()
    expect(isDataCarrier(back)).toBe(true)
    expect(readAttribute(back as DataCarrier, 'point', 0, 'P')).toEqual(readAttribute(src, 'point', 0, 'P'))
    expect(readAttribute(back as DataCarrier, 'point', 0, 'id')).toEqual(readAttribute(src, 'point', 0, 'id'))
    expect(carrierMetaOf(back as DataCarrier)).toEqual(carrierMetaOf(src))
    expect(carrierMetaOf(back as DataCarrier).types).toEqual({ 'point:0:id': 'int' })
    expect(readGroupNames(back as DataCarrier, 'point')).toEqual(readGroupNames(src, 'point'))
    expect(readGroup(back as DataCarrier, 'point', 'g1')).toEqual(readGroup(src, 'point', 'g1'))
    // 元数据仍是生成端约定的非枚举形态
    expect(Object.getOwnPropertyDescriptor(back as DataCarrier, '__attributeTypes__')?.enumerable).toBe(false)
    expect(Object.getOwnPropertyDescriptor(back as DataCarrier, '__groups__')?.enumerable).toBe(false)
  })

  it('信封经 structuredClone 后 unpack 依然保真（不依赖非枚举元数据存活）', () => {
    const src = withNonEnumerableRootMarker(richCarrier())
    const env = packCarrierEnvelope(src)
    const cloned: unknown = structuredClone(env)
    const back = unpackCarrierEnvelope(cloned)
    expect(back).not.toBeNull()
    expect(isDataCarrier(back)).toBe(true)
    expect(readAttribute(back as DataCarrier, 'point', 1, 'P')).toEqual(readAttribute(src, 'point', 1, 'P'))
    expect(carrierMetaOf(back as DataCarrier)).toEqual(carrierMetaOf(src))
    expect(readGroupNames(back as DataCarrier)).toEqual(readGroupNames(src))
    expect(readGroup(back as DataCarrier, 'point', 'g1')).toEqual([1])
    // structuredClone 的副本可继续走原语链，不丢标
    const next = applyPrimitive(back as DataCarrier, 'set', { level: 'point', element: 0, name: 'id', value: 9, type: 'int' })
    expect(isDataCarrier(next)).toBe(true)
    expect(readAttribute(next, 'point', 0, 'id')).toEqual({ value: 9, foundAt: 'point' })
  })
})

describe('信封/元数据反例与边界', () => {
  it('unpackCarrierEnvelope 对 {}、[]、null、字符串、裸载体一律返回 null', () => {
    expect(unpackCarrierEnvelope({})).toBeNull()
    expect(unpackCarrierEnvelope([])).toBeNull()
    expect(unpackCarrierEnvelope(null)).toBeNull()
    expect(unpackCarrierEnvelope('aziya.geo.v1')).toBeNull()
    expect(unpackCarrierEnvelope(42)).toBeNull()
    expect(unpackCarrierEnvelope(undefined)).toBeNull()
    expect(unpackCarrierEnvelope({ __carrier__: 'aziya.geo.v1', levels: {} })).toBeNull()
    expect(unpackCarrierEnvelope({ __aziyaCarrierEnvelope__: 'other', body: { __carrier__: 'aziya.geo.v1', levels: {} } })).toBeNull()
  })

  it('carrierMetaOf 对无元数据载体返回空 types/groups；快照为纯数据且不外泄内部引用', () => {
    const bare: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [1, 2, 3] } } } }
    expect(carrierMetaOf(bare)).toEqual({ types: {}, groups: {} })
    const src = richCarrier()
    const snap = carrierMetaOf(src)
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap)
    snap.groups.point!.g1.push(999)
    expect(readGroup(src, 'point', 'g1')).toEqual([1])
  })
})
