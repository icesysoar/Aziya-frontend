import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ATTRIBUTE_TYPES,
  PRIMITIVES,
  PRIMITIVE_NAMES,
  applyPrimitive,
  deleteAttribute,
  readAttribute,
  type DataCarrier,
  type PrimitiveName,
} from './core-data-carrier.ts'

function carrier(init: Partial<DataCarrier> = {}): DataCarrier {
  return { __carrier__: 'aziya.geo.v1', levels: {}, ...init }
}

function typeOf(c: DataCarrier, level: string, element: number, name: string): unknown {
  const meta = (c as Record<string, unknown>)['__attributeTypes__'] as Record<string, string> | undefined
  return meta?.[`${level}:${level === 'detail' ? 0 : element}:${name}`]
}

function snapshot(c: DataCarrier): string {
  const meta = (c as Record<string, unknown>)['__attributeTypes__']
  return JSON.stringify({ carrier: c, meta })
}

describe('create 原语', () => {
  it('在指定 level/element/name 创建新属性并记录类型元数据，不污染属性键', () => {
    const input = carrier()
    const out = applyPrimitive(input, 'create', { level: 'point', element: 3, name: 'mass', type: 'int' })
    expect(readAttribute(out, 'point', 3, 'mass')).toEqual({ value: 0, foundAt: 'point' })
    expect(typeOf(out, 'point', 3, 'mass')).toBe('int')
    expect(Object.keys(out)).toEqual(['__carrier__', 'levels'])
    expect(Object.keys(out.levels.point?.[3] ?? {})).toEqual(['mass'])
    expect(input).toEqual(carrier())
  })

  it('带初值创建 vector 属性，元数据非枚举且输入 carrier 不变', () => {
    const input = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    const before = snapshot(input)
    const out = PRIMITIVES.create(input, { level: 'point', element: 0, name: 'vel', type: 'vector', value: [4, 5, 6] })
    expect(readAttribute(out, 'point', 0, 'vel')).toEqual({ value: [4, 5, 6], foundAt: 'point' })
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(typeOf(out, 'point', 0, 'vel')).toBe('vector')
    expect(Object.getOwnPropertyDescriptor(out, '__attributeTypes__')?.enumerable).toBe(false)
    expect(out).not.toBe(input)
    expect(snapshot(input)).toBe(before)
  })

  it('重复创建同名属性（本层已存在）报错', () => {
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    expect(() => PRIMITIVES.create(c, { level: 'point', element: 0, name: 'P', type: 'vector' }))
      .toThrow(/已存在/)
  })

  it('细盖粗回退已存在同名时创建报错，非法类型判错', () => {
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    expect(() => PRIMITIVES.create(c, { level: 'vertex', element: 0, name: 'P', type: 'vector' }))
      .toThrow(/已存在/)
    expect(() => PRIMITIVES.create(c, { level: 'point', element: 0, name: 'x', type: 'dict' as never }))
      .toThrow(/dict/)
  })
})

describe('delete 原语', () => {
  it('删除指定层属性后回退到粗层，且只删目标层键', () => {
    const c = carrier({ levels: { point: { 0: { Cd: [1, 0, 0] } }, vertex: { 0: { Cd: [0, 1, 0] } } } })
    const out = PRIMITIVES.delete(c, { level: 'vertex', element: 0, name: 'Cd' })
    expect(readAttribute(out, 'vertex', 0, 'Cd')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
    expect(out.levels.vertex?.[0]).toEqual({})
    expect(c.levels.vertex?.[0]).toEqual({ Cd: [0, 1, 0] })
  })

  it('无此元素或无此属性不报错，返回拷贝', () => {
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3] } } } })
    const out1 = PRIMITIVES.delete(c, { level: 'point', element: 99, name: 'P' })
    const out2 = PRIMITIVES.delete(c, { level: 'vertex', element: 0, name: 'missing' })
    expect(out1).not.toBe(c)
    expect(out1).toEqual(c)
    expect(out2).toEqual(c)
  })

  it('删除同步清理类型元数据，受控单点 deleteAttribute 可独立调用', () => {
    const created = PRIMITIVES.create(carrier(), { level: 'detail', element: 0, name: 'seed', type: 'int', value: 7 })
    expect(typeOf(created, 'detail', 0, 'seed')).toBe('int')
    const out = PRIMITIVES.delete(created, { level: 'detail', element: 0, name: 'seed' })
    expect(typeOf(out, 'detail', 0, 'seed')).toBeUndefined()
    expect(readAttribute(out, 'detail', 0, 'seed')).toEqual({ value: undefined, foundAt: null })
    const copy = carrier({ levels: { point: { 1: { a: 1, b: 2 } } } })
    deleteAttribute(copy, 'point', 1, 'a')
    expect(copy.levels.point?.[1]).toEqual({ b: 2 })
  })
})

describe('rename 原语', () => {
  it('保留值、删旧键、在指定层写新键', () => {
    const c = carrier({ levels: { point: { 0: { P: [1, 2, 3], id: 5 } } } })
    const out = PRIMITIVES.rename(c, { level: 'point', element: 0, oldName: 'P', newName: 'pos' })
    expect(readAttribute(out, 'point', 0, 'pos')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: undefined, foundAt: null })
    expect(out.levels.point?.[0]).toEqual({ id: 5, pos: [1, 2, 3] })
    expect(c.levels.point?.[0]).toEqual({ P: [1, 2, 3], id: 5 })
  })

  it('旧名不存在或新旧同名时返回不变拷贝，保留类型元数据', () => {
    const created = PRIMITIVES.create(carrier(), { level: 'point', element: 2, name: 'a', type: 'float', value: 1.5 })
    const before = snapshot(created)
    const out1 = PRIMITIVES.rename(created, { level: 'point', element: 2, oldName: 'missing', newName: 'b' })
    const out2 = PRIMITIVES.rename(created, { level: 'point', element: 2, oldName: 'a', newName: 'a' })
    expect(out1).toEqual(created)
    expect(out2).toEqual(created)
    expect(snapshot(created)).toBe(before)
    const out3 = PRIMITIVES.rename(created, { level: 'point', element: 2, oldName: 'a', newName: 'b' })
    expect(typeOf(out3, 'point', 2, 'b')).toBe('float')
    expect(typeOf(out3, 'point', 2, 'a')).toBeUndefined()
  })

  it('新名已存在则报错，不静默覆盖', () => {
    const c = carrier({ levels: { point: { 0: { a: 1, b: 2 } } } })
    expect(() => PRIMITIVES.rename(c, { level: 'point', element: 0, oldName: 'a', newName: 'b' }))
      .toThrow(/已存在/)
  })
})

describe('cast 原语', () => {
  it('按 7 类型闭表完成互转（含 vector/vector2/vector4/array/string）', () => {
    let c = PRIMITIVES.create(carrier(), { level: 'point', element: 0, name: 'x', type: 'int', value: 3 })
    c = PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'x', type: 'float' })
    expect(readAttribute(c, 'point', 0, 'x')).toEqual({ value: 3, foundAt: 'point' })
    expect(typeOf(c, 'point', 0, 'x')).toBe('float')
    c = PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', value: [1, 2, 3] })
    c = PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'x', type: 'string' })
    expect(readAttribute(c, 'point', 0, 'x').value).toBe('[1,2,3]')
    c = PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'x', type: 'array' })
    expect(readAttribute(c, 'point', 0, 'x').value).toEqual([1, 2, 3])
    c = PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'x', type: 'vector' })
    expect(readAttribute(c, 'point', 0, 'x').value).toEqual([1, 2, 3])
    expect(() => PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'x', type: 'vector2' })).toThrow(/cast/)
    c = PRIMITIVES.set(c, { level: 'point', element: 0, name: 'y', value: [1, 2] })
    expect(PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'y', type: 'vector2' }).levels.point?.[0]?.y)
      .toEqual([1, 2])
    c = PRIMITIVES.set(c, { level: 'point', element: 0, name: 'z', value: [1, 2, 3, 4] })
    expect(PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'z', type: 'vector4' }).levels.point?.[0]?.z)
      .toEqual([1, 2, 3, 4])
    expect(ATTRIBUTE_TYPES).toContain('vector4')
  })

  it('非法类型判错且带类型名，闭表固定 7 类', () => {
    expect(ATTRIBUTE_TYPES).toEqual(['int', 'float', 'vector', 'vector2', 'vector4', 'string', 'array'])
    const c = carrier({ levels: { point: { 0: { a: 1 } } } })
    expect(() => PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'a', type: 'dict' as never }))
      .toThrow(/dict/)
  })

  it('转换失败给明确错误，不静默变 0，且不改输入', () => {
    const c = carrier({ levels: { point: { 0: { a: 'abc', b: [1, 2] } } } })
    const before = snapshot(c)
    expect(() => PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'a', type: 'int' }))
      .toThrow(/cast/)
    expect(() => PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'b', type: 'vector' }))
      .toThrow(/cast/)
    expect(() => PRIMITIVES.cast(c, { level: 'point', element: 0, name: 'missing', type: 'float' }))
      .toThrow(/不存在/)
    expect(snapshot(c)).toBe(before)
  })

  it('int 拒非整数浮点，string→numeric 与 vector→string→vector 往返', () => {
    let c = PRIMITIVES.set(carrier(), { level: 'detail', element: 0, name: 'f', value: 1.5, type: 'float' })
    expect(() => PRIMITIVES.cast(c, { level: 'detail', element: 0, name: 'f', type: 'int' })).toThrow(/cast/)
    c = PRIMITIVES.set(c, { level: 'detail', element: 0, name: 's', value: '42', type: 'string' })
    expect(PRIMITIVES.cast(c, { level: 'detail', element: 0, name: 's', type: 'int' }).levels.detail?.[0]?.s).toBe(42)
    c = PRIMITIVES.set(c, { level: 'detail', element: 0, name: 'v', value: [1, 2, 3, 4], type: 'vector4' })
    c = PRIMITIVES.cast(c, { level: 'detail', element: 0, name: 'v', type: 'string' })
    expect(PRIMITIVES.cast(c, { level: 'detail', element: 0, name: 'v', type: 'vector4' }).levels.detail?.[0]?.v)
      .toEqual([1, 2, 3, 4])
  })
})

describe('set 原语', () => {
  it('常量赋值经 writeAttribute 落在指定层', () => {
    const c = carrier({ levels: { detail: { 0: { k: 1 } } } })
    const out = PRIMITIVES.set(c, { level: 'point', element: 4, name: 'k', value: [9, 8, 7], type: 'vector' })
    expect(readAttribute(out, 'point', 4, 'k')).toEqual({ value: [9, 8, 7], foundAt: 'point' })
    expect(typeOf(out, 'point', 4, 'k')).toBe('vector')
    expect(c.levels.point).toBeUndefined()
  })

  it('表达式赋值走受限求值器（不 eval / 不 new Function）', () => {
    const c = carrier()
    const out = PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', expression: 'a * 2 + 1', vars: { a: 5 } })
    expect(readAttribute(out, 'point', 0, 'x')).toEqual({ value: 11, foundAt: 'point' })
    expect(typeOf(out, 'point', 0, 'x')).toBe('float')
  })

  it('表达式拒绝宿主标识符与代码 gadget', () => {
    const c = carrier()
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', expression: 'process' }))
      .toThrow(/禁止访问/)
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', expression: 'process.exit(1)' }))
      .toThrow(/非法字符|禁止访问/)
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', expression: 'constructor.constructor("return 1")()' }))
      .toThrow(/非法字符|禁止访问/)
  })

  it('缺失赋值源、非法表达式、非法类型均报错且不改输入', () => {
    const c = carrier()
    const before = snapshot(c)
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x' })).toThrow(/set/)
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', expression: '1 +' })).toThrow(/表达式/)
    expect(() => PRIMITIVES.set(c, { level: 'point', element: 0, name: 'x', value: 1, type: 'dict' as never }))
      .toThrow(/dict/)
    expect(snapshot(c)).toBe(before)
  })
})

describe('原语表与 applyPrimitive 派发', () => {
  it('PRIMITIVES 冻结且键集等于 PRIMITIVE_NAMES', () => {
    expect(Object.isFrozen(PRIMITIVES)).toBe(true)
    expect(PRIMITIVE_NAMES).toEqual(['create', 'delete', 'rename', 'cast', 'set'])
    expect(Object.keys(PRIMITIVES)).toEqual([...PRIMITIVE_NAMES])
  })

  it('串联执行：五条原语逐条传递 carrier', () => {
    let c = carrier()
    c = applyPrimitive(c, 'create', { level: 'point', element: 0, name: 'a', type: 'int', value: 2 })
    c = applyPrimitive(c, 'set', { level: 'point', element: 0, name: 'a', expression: 'a * 3', vars: { a: 2 } })
    c = applyPrimitive(c, 'cast', { level: 'point', element: 0, name: 'a', type: 'float' })
    c = applyPrimitive(c, 'rename', { level: 'point', element: 0, oldName: 'a', newName: 'b' })
    c = applyPrimitive(c, 'delete', { level: 'point', element: 0, name: 'b' })
    expect(readAttribute(c, 'point', 0, 'b')).toEqual({ value: undefined, foundAt: null })
    expect(c.levels.point?.[0]).toEqual({})
  })

  it('未知原语名报错并带原语名', () => {
    expect(() => applyPrimitive(carrier(), 'bogus' as PrimitiveName, {})).toThrow(/bogus/)
  })
})

describe('静态断言：写入单点与唯一删除单点', () => {
  const src = fs.readFileSync(path.resolve(__dirname, 'core-data-carrier.ts'), 'utf8')

  function fnBody(name: string): string {
    const start = src.indexOf(`export function ${name}(`)
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf('\n}', start)
    expect(end).toBeGreaterThan(start)
    return src.slice(start, end + 2)
  }

  it('五个原语函数体不直写 levels、不直接 delete，写入只走 writeAttribute', () => {
    for (const fn of ['createPrimitive', 'deletePrimitive', 'renamePrimitive', 'castPrimitive', 'setPrimitive']) {
      const body = fnBody(fn)
      expect(body, `${fn} 不得直写 levels`).not.toMatch(/\blevels\b/)
      expect(body, `${fn} 不得直接 delete`).not.toMatch(/\bdelete\s+\w/)
      if (fn !== 'deletePrimitive') expect(body, `${fn} 须走 writeAttribute`).toContain('writeAttribute(')
    }
  })

  it('deleteAttribute 是唯一删除单点，且原语删除只经它', () => {
    expect(src.match(/\bdelete\s+\w+\[[^\]]+\]/g)).toEqual(['delete rec[name]'])
    expect(fnBody('deletePrimitive')).toContain('deleteAttribute(')
    expect(fnBody('renamePrimitive')).toContain('deleteAttribute(')
  })
})
