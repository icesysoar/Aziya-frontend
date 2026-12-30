import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getControlType,
  listControlTypes,
  parseLayout,
  registerControlType,
  serializeLayout,
  __resetControlTypesForTest,
} from './core-control-registry.ts'
import type { ControlTypeDef, PlacedControl } from './core-control-registry.ts'

const BUTTON_DEF: ControlTypeDef = {
  id: 'test-button',
  label: '按钮',
  defaultSlot: 'top',
  defaultSpan: 1,
}

afterEach(() => {
  __resetControlTypesForTest()
})

describe('core-control-registry：注册 / 覆盖 / 快照', () => {
  it('1. 注册后 getControlType 可取回，listControlTypes 是只读快照', () => {
    expect(registerControlType(BUTTON_DEF)).toBe(true)
    expect(getControlType('test-button')?.label).toBe('按钮')
    expect(getControlType('nope')).toBeNull()
    const snap = listControlTypes()
    expect(snap.map((d) => d.id)).toEqual(['test-button'])
    // 改快照不回写注册表
    ;(snap as ControlTypeDef[]).push({ ...BUTTON_DEF, id: 'fake' })
    expect(listControlTypes()).toHaveLength(1)
  })

  it('2. 重复登记同 id：后来者覆盖，且经 ctx.warn 告警；无 ctx 走 console.warn', () => {
    const warn = vi.fn()
    registerControlType(BUTTON_DEF)
    const overridden: ControlTypeDef = { ...BUTTON_DEF, label: '按钮·覆盖版', defaultSpan: 4 }
    expect(registerControlType(overridden, { warn })).toBe(true)
    expect(getControlType('test-button')?.label).toBe('按钮·覆盖版')
    expect(getControlType('test-button')?.defaultSpan).toBe(4)
    expect(listControlTypes()).toHaveLength(1) // 覆盖不重复计数
    expect(warn).toHaveBeenCalledTimes(1)

    // 无 ctx：走 console.warn
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    registerControlType(BUTTON_DEF)
    expect(consoleSpy).toHaveBeenCalledTimes(1)
    consoleSpy.mockRestore()
  })

  it('3. 非法定义被拒：无 id / 非法 defaultSlot 不登记', () => {
    expect(registerControlType({ ...BUTTON_DEF, id: '' })).toBe(false)
    expect(registerControlType({ ...BUTTON_DEF, id: 'bad-slot', defaultSlot: 'middle' as never })).toBe(false)
    expect(getControlType('bad-slot')).toBeNull()
  })

  it('4. defaultSpan 非法时回落 1，合法值原样保留', () => {
    registerControlType({ ...BUTTON_DEF, id: 'odd-span', defaultSpan: 3 as never })
    expect(getControlType('odd-span')?.defaultSpan).toBe(1)
  })

  it('5. 带 defaultValue 的描述符登记后可从 getControlType 读回', () => {
    const def: ControlTypeDef = {
      ...BUTTON_DEF,
      id: 'test-with-default',
      propDescriptors: [
        { key: 'text', label: '文案', type: 'string', defaultValue: '默认文案' },
        { key: 'shape', label: '形状', type: 'enum', defaultValue: 'circle', options: [{ value: 'circle', label: 'circle' }] },
      ],
    }
    expect(registerControlType(def)).toBe(true)
    const got = getControlType('test-with-default')
    expect(got?.propDescriptors?.[0]).toMatchObject({ key: 'text', defaultValue: '默认文案' })
    expect(got?.propDescriptors?.[1]?.defaultValue).toBe('circle')
  })

  it('6. 未提供 defaultValue 的描述符读回时为 undefined', () => {
    registerControlType({
      ...BUTTON_DEF,
      id: 'test-no-default',
      propDescriptors: [{ key: 'n', label: '数量', type: 'number' }],
    })
    expect(getControlType('test-no-default')?.propDescriptors?.[0]?.defaultValue).toBeUndefined()
  })
})

describe('core-control-registry：parseLayout / serializeLayout 清洗', () => {
  it('7. 非数组返回 null；空数组返回空表', () => {
    expect(parseLayout(null)).toBeNull()
    expect(parseLayout('nope')).toBeNull()
    expect(parseLayout(undefined)).toBeNull()
    expect(parseLayout([])).toEqual([])
  })

  it('8. 非法项丢弃：缺 id / 缺 typeId / 非法 slot / 非法 span 一律剔除', () => {
    const raw = [
      { id: 'ok', typeId: 'test-button', slot: 'top', order: 0, span: 1 },
      { typeId: 'test-button', slot: 'top', order: 1, span: 1 }, // 缺 id
      { id: 'a', slot: 'top', order: 2, span: 1 }, // 缺 typeId
      { id: 'b', typeId: 'test-button', slot: 'middle', order: 3, span: 1 }, // 非法 slot
      { id: 'c', typeId: 'test-button', slot: 'top', order: 4, span: 3 }, // 非法 span
      { id: 'd', typeId: 'test-button', slot: 'top', order: 5, span: 2, props: { text: 'hi' } },
    ]
    const cleaned = parseLayout(raw)
    expect(cleaned).not.toBeNull()
    expect(cleaned!.map((c) => c.id)).toEqual(['ok', 'd'])
    expect(cleaned![1].props).toEqual({ text: 'hi' })
  })

  it('9. 未知 typeId 保留原样：清洗只负责形状，不认识类型也不丢', () => {
    const cleaned = parseLayout([{ id: 'x', typeId: 'some-future-type', slot: 'stage', order: 0, span: 4 }])
    expect(cleaned).toHaveLength(1)
    expect(cleaned![0].typeId).toBe('some-future-type')
  })

  it('10. order 规整：按原 order 排序后每 slot 从 0 起连续整数', () => {
    const raw = [
      { id: 'c3', typeId: 't', slot: 'top', order: 30, span: 1 },
      { id: 'c1', typeId: 't', slot: 'top', order: 10, span: 1 },
      { id: 's1', typeId: 't', slot: 'stage', order: 0, span: 2 },
      { id: 'c2', typeId: 't', slot: 'top', order: 20, span: 1 },
    ]
    const cleaned = parseLayout(raw)!
    expect(cleaned.filter((c) => c.slot === 'top').map((c) => c.id)).toEqual(['c1', 'c2', 'c3'])
    expect(cleaned.filter((c) => c.slot === 'top').map((c) => c.order)).toEqual([0, 1, 2])
    expect(cleaned.find((c) => c.slot === 'stage')!.order).toBe(0)
  })

  it('11. 缺 order 排最后（不与有序项抢位），props 非对象时归一为空表', () => {
    const raw = [
      { id: 'a', typeId: 't', slot: 'top', order: 0, span: 1, props: 42 },
      { id: 'b', typeId: 't', slot: 'top', span: 1 },
    ]
    const cleaned = parseLayout(raw)!
    expect(cleaned.map((c) => c.id)).toEqual(['a', 'b'])
    expect(cleaned[0].props).toEqual({})
  })

  it('12. serializeLayout：同一套判据，输入非数组时回落空表', () => {
    const list: PlacedControl[] = [
      { id: 'ok', typeId: 't', slot: 'top', order: 5, span: 2, props: {} },
      { id: 'bad', typeId: 't', slot: 'top', order: 0, span: 99 as unknown as 2, props: {} },
    ]
    const out = serializeLayout(list)
    expect(out.map((c) => c.id)).toEqual(['ok'])
    expect(out[0].order).toBe(0)
    expect(serializeLayout(null as never)).toEqual([])
  })
})