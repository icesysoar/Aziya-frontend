import { describe, expect, it } from 'vitest'
import {
  applyPrimitive,
  asCarrier,
  carrierMetaOf,
  isDataCarrier,
  readAttribute,
  readGroup,
  readGroupNames,
  type DataCarrier,
} from './core-data-carrier.ts'
import { DEFAULT_NETWORK_CONTEXT, adaptNodeDefinition } from './node-runtime-contract.ts'
import { cacheKeyFor, cloneOutputs, stableFingerprint } from './node-cook-cache.ts'

/** 双点基础载体：levels = { detail: {}, point: { 0: {value:0}, 1: {value:1} } } */
function baseCarrier(): DataCarrier {
  const carrier = asCarrier([0, 1])
  if (!carrier) throw new Error('asCarrier 应能包裹数组')
  return carrier
}

describe('node cook cache 载体克隆与指纹', () => {
  it('cloneOutputs 克隆载体输出：属性、元数据快照与组表全部保真', () => {
    const withAttr = applyPrimitive(baseCarrier(), 'create', {
      level: 'point',
      element: 0,
      name: 'P',
      type: 'vector',
      value: [1, 2, 3],
    })
    const carrier = applyPrimitive(withAttr, 'group', { level: 'point', groupName: 'g1', elements: [0] })

    const cloned = cloneOutputs({ OUT: carrier })
    expect(cloned).not.toBeNull()
    const out = cloned!.OUT

    expect(out).not.toBe(carrier)
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out as DataCarrier, 'point', 0, 'P').value).toEqual([1, 2, 3])
    // 元数据快照（类型表 + 组表）与源 deep equal
    expect(carrierMetaOf(out as DataCarrier)).toEqual(carrierMetaOf(carrier))
    // 组表可读回，且克隆体与源的组表引用不共享
    expect(readGroup(out as DataCarrier, 'point', 'g1')).toEqual([0])
    expect(readGroupNames(out as DataCarrier)).toEqual(['g1'])
  })

  it('非枚举根标记的载体经 cloneOutputs 后仍被识别为载体（标记不丢）', () => {
    const carrier = applyPrimitive(baseCarrier(), 'create', {
      level: 'point',
      element: 0,
      name: 'id',
      type: 'int',
      value: 7,
    })
    Object.defineProperty(carrier, '__carrier__', {
      value: 'aziya.geo.v1',
      enumerable: false,
      configurable: true,
      writable: true,
    })
    expect(isDataCarrier(carrier)).toBe(true)

    const cloned = cloneOutputs({ OUT: carrier })
    expect(cloned).not.toBeNull()
    const out = cloned!.OUT
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out as DataCarrier, 'point', 0, 'id').value).toBe(7)
    expect(Object.prototype.propertyIsEnumerable.call(out, '__carrier__')).toBe(false)
  })

  it('stableFingerprint 纳入载体元数据：levels 相同而组表/类型表不同则指纹不同', () => {
    const bare = baseCarrier()
    const grouped = applyPrimitive(bare, 'group', { level: 'point', groupName: 'g1', elements: [0] })
    const groupedOther = applyPrimitive(bare, 'group', { level: 'point', groupName: 'g2', elements: [0] })

    // 前提：三者可枚举键（levels）完全一致
    expect(Object.keys(grouped).sort()).toEqual(Object.keys(bare).sort())
    expect(JSON.stringify((grouped as Record<string, unknown>).levels)).toBe(
      JSON.stringify((bare as Record<string, unknown>).levels),
    )

    expect(stableFingerprint(grouped)).not.toBeNull()
    // 含组表的载体 ≠ 无元数据版本
    expect(stableFingerprint(grouped)).not.toBe(stableFingerprint(bare))
    // 组名不同 → 指纹不同
    expect(stableFingerprint(grouped)).not.toBe(stableFingerprint(groupedOther))
    // 同一载体重复调用确定
    expect(stableFingerprint(grouped)).toBe(stableFingerprint(grouped))

    // 组表键序不影响指纹（稳定键序）
    const g1ThenG2 = applyPrimitive(grouped, 'group', { level: 'point', groupName: 'g2', elements: [1] })
    const g2ThenG1 = applyPrimitive(applyPrimitive(bare, 'group', { level: 'point', groupName: 'g2', elements: [1] }), 'group', {
      level: 'point',
      groupName: 'g1',
      elements: [0],
    })
    expect(stableFingerprint(g1ThenG2)).toBe(stableFingerprint(g2ThenG1))

    // 类型表不同（值同为 5 的 int 与 float）→ 指纹不同
    const typedInt = applyPrimitive(bare, 'create', { level: 'point', element: 0, name: 'P', type: 'int', value: 5 })
    const typedFloat = applyPrimitive(bare, 'create', { level: 'point', element: 0, name: 'P', type: 'float', value: 5 })
    expect(stableFingerprint(typedInt)).not.toBeNull()
    expect(stableFingerprint(typedInt)).not.toBe(stableFingerprint(typedFloat))
  })

  it('cacheKeyFor 对 inputs 中元数据不同的载体给出不同缓存键', () => {
    const definition = adaptNodeDefinition('pure/node', {
      cacheable: true,
      timeDependent: false,
      input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} },
      output_name: ['OUT'],
      input_port_types: { IN: 'DATA' },
      output_port_types: { OUT: 'DATA' },
    })
    const bare = baseCarrier()
    const grouped = applyPrimitive(bare, 'group', { level: 'point', groupName: 'g1', elements: [0] })
    const keyOf = (inputs: Record<string, unknown>): string | null =>
      cacheKeyFor({
        namespace: 'graph',
        nodeId: 'a',
        nodeType: 'pure/node',
        context: DEFAULT_NETWORK_CONTEXT,
        definition,
        parameters: {},
        inputs,
        scope: 'wf:page',
      })
    const bareKey = keyOf({ IN: bare })
    const groupedKey = keyOf({ IN: grouped })
    expect(bareKey).not.toBeNull()
    expect(groupedKey).not.toBeNull()
    expect(groupedKey).not.toBe(bareKey)
  })

  it('普通非载体输出保持老行为：深拷等值不同引用，指纹语义不变', () => {
    const source = { OUT: 1 }
    const cloned = cloneOutputs(source)
    expect(cloned).toEqual(source)
    expect(cloned).not.toBe(source)

    const nested = { OUT: { list: [1, 2], at: new Date(0) } }
    const clonedNested = cloneOutputs(nested)!
    expect(clonedNested).toEqual(nested)
    expect(clonedNested).not.toBe(nested)
    expect(clonedNested.OUT).not.toBe(nested.OUT)

    const fp = stableFingerprint({ OUT: 1 })
    expect(typeof fp).toBe('string')
    expect(fp).toBe('{"OUT":1}')

    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(stableFingerprint(cyclic)).toBeNull()
    expect(stableFingerprint({ fn: () => 1 })).toBeNull()
    expect(cloneOutputs({ fn: () => 1 })).toBeNull()
    expect(cloneOutputs(cyclic)).toBeNull()

    // 元数据为空的裸载体：指纹与同形普通对象一致（不改变既有可序列化行为）
    const bare = baseCarrier()
    const plainTwin = {
      __carrier__: 'aziya.geo.v1',
      levels: { detail: {}, point: { 0: { value: 0 }, 1: { value: 1 } } },
    }
    expect(stableFingerprint(bare)).toBe(stableFingerprint(plainTwin))
    expect(stableFingerprint(bare)).toBe('{"__carrier__":"aziya.geo.v1","levels":{"detail":{},"point":{"0":{"value":0},"1":{"value":1}}}}')
  })
})
