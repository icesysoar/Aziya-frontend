/**
 * T3-D1：delegate 结果编解码的载体信封。
 * 委托结果经 encodeGraphDelegateResult → JSON 文本 → decodeGraphDelegateResult 往返，
 * 载体（含非枚举 __attributeTypes__ / __groups__ / 根标）必须完整还原为可继续走原语链的 DataCarrier。
 */
import { describe, expect, it } from 'vitest'
import { decodeGraphDelegateResult, encodeGraphDelegateResult, type GraphDelegateRunResult } from './graph-delegate.ts'
import {
  applyPrimitive,
  carrierMetaOf,
  isDataCarrier,
  readAttribute,
  readGroup,
  readGroupNames,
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

/** 按 decode 期望的最小完整结果结构构造结果 */
function makeResult(out: unknown): GraphDelegateRunResult {
  return {
    results: [['n1', { OUT: out }]],
    logs: ['[Engine] 完成 n1'],
    errors: [],
    order: ['n1'],
    bypassed: [],
    fragments: [],
    statuses: { n1: '完成' },
  }
}

describe('delegate 结果编解码 · 载体信封', () => {
  it('带组表与类型元数据的载体经 encode → decode 往返：载体判定/属性/元数据/组表全保真', () => {
    const src = richCarrier()
    const decoded = decodeGraphDelegateResult(encodeGraphDelegateResult(makeResult(src)))
    expect(decoded.results[0][0]).toBe('n1')
    const raw = decoded.results[0][1].OUT
    expect(isDataCarrier(raw)).toBe(true)
    const out = raw as DataCarrier
    // 信封已解包为载体本体，不残留信封键
    expect(Object.prototype.hasOwnProperty.call(out, '__aziyaCarrierEnvelope__')).toBe(false)
    expect(Boolean(out.__carrier__)).toBe(true)
    expect(readAttribute(out, 'point', 0, 'P')).toEqual(readAttribute(src, 'point', 0, 'P'))
    expect(readAttribute(out, 'point', 0, 'id')).toEqual(readAttribute(src, 'point', 0, 'id'))
    expect(carrierMetaOf(out)).toEqual(carrierMetaOf(src))
    expect(carrierMetaOf(out).types).toEqual({ 'point:0:id': 'int' })
    expect(readGroupNames(out, 'point')).toEqual(readGroupNames(src, 'point'))
    expect(readGroupNames(out, 'point')).toEqual(['g1'])
    expect(readGroup(out, 'point', 'g1')).toEqual(readGroup(src, 'point', 'g1'))
    expect(readGroup(out, 'point', 'g1')).toEqual([1])
  })

  it('非枚举根标载体经 encode → decode 往返后仍是载体，属性值一致', () => {
    const src = nonEnumerableRootCarrier()
    expect(isDataCarrier(src)).toBe(true)
    const decoded = decodeGraphDelegateResult(encodeGraphDelegateResult(makeResult(src)))
    const raw = decoded.results[0][1].OUT
    expect(isDataCarrier(raw)).toBe(true)
    expect(readAttribute(raw as DataCarrier, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
  })

  it('非载体普通对象的 undefined / NaN / Infinity / -Infinity 编码行为不回归', () => {
    const raw: GraphDelegateRunResult = {
      results: [['m', { MERGED: undefined, X: Number.NaN, POS: Number.POSITIVE_INFINITY, NEG: Number.NEGATIVE_INFINITY, N: 1, L: [undefined, Number.NaN, Number.POSITIVE_INFINITY, 2] }]],
      logs: ['a', 'b'],
      errors: [],
      order: ['m'],
      bypassed: [],
      fragments: [],
      statuses: { m: '完成' },
    }
    const encoded = encodeGraphDelegateResult(raw)
    expect(typeof encoded).toBe('string')
    expect(() => JSON.parse(encoded)).not.toThrow()
    const decoded = decodeGraphDelegateResult(encoded)
    const out = decoded.results[0][1]
    expect(Object.prototype.hasOwnProperty.call(out, 'MERGED')).toBe(true)
    expect(out.MERGED).toBeUndefined()
    expect(Number.isNaN(out.X as number)).toBe(true)
    expect(out.POS).toBe(Number.POSITIVE_INFINITY)
    expect(out.NEG).toBe(Number.NEGATIVE_INFINITY)
    expect(out.N).toBe(1)
    expect(out.L).toEqual([undefined, Number.NaN, Number.POSITIVE_INFINITY, 2])
    expect(decoded.logs).toEqual(['a', 'b'])
    expect(decoded.order).toEqual(['m'])
    expect(decoded.statuses).toEqual({ m: '完成' })
  })

  it('decode 对无信封普通 JSON 按原样还原，信封只被 unpack 不当普通对象', () => {
    // 1) 纯普通 JSON（无信封）：逐字段原样还原
    const plain = {
      results: [['n1', { OUT: { a: 1, b: ['x', { c: true }] }, N: null }]],
      logs: ['l1'],
      errors: [],
      order: ['n1'],
      bypassed: [],
      fragments: [],
      statuses: { n1: '完成' },
    }
    const decodedPlain = decodeGraphDelegateResult(JSON.stringify(plain))
    expect(decodedPlain).toEqual(plain)

    // 2) 带信封标记但非法的对象：unpack 返回 null → 保持普通对象原样，不被当成载体
    const fakeWrongMark = { __aziyaCarrierEnvelope__: 'other', body: {}, meta: {} }
    const fakeBadBody = { __aziyaCarrierEnvelope__: 'aziya.geo.v1', body: {}, meta: {} }
    const bad = {
      results: [['n1', { OUT: fakeWrongMark, BAD: fakeBadBody }]],
      logs: [],
      errors: [],
      order: [],
      bypassed: [],
      fragments: [],
      statuses: {},
    }
    const decodedBad = decodeGraphDelegateResult(JSON.stringify(bad))
    expect(decodedBad.results[0][1].OUT).toEqual(fakeWrongMark)
    expect(decodedBad.results[0][1].BAD).toEqual(fakeBadBody)
    expect(isDataCarrier(decodedBad.results[0][1].OUT)).toBe(false)

    // 3) encode 输出是合法 JSON 字符串且可 JSON.parse，解出的顶层含 results 数组
    const encoded = encodeGraphDelegateResult(makeResult(richCarrier()))
    expect(typeof encoded).toBe('string')
    const reparsed = JSON.parse(encoded) as { results: unknown }
    expect(Array.isArray(reparsed.results)).toBe(true)
  })
})
