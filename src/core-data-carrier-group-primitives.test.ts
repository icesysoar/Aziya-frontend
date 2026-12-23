// @ts-nocheck
// U3：group / blast / transform 三原语 + 几何并集语义守卫 + executeGraph 真 cook 组合
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  availability: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async (type: string) => mocks.availability[type] ?? { declared: false, available: true },
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))
vi.mock('./node-executors.ts', () => ({
  NODE_EXECUTORS: { _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }) },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({ kindOfError: () => ({ errorKind: 'unknown' }) }))

import * as carrierModule from './core-data-carrier.ts'
import * as kernelModule from './geometry-kernel.ts'
import type { AttributeLevel, DataCarrier, PrimitiveName } from './core-data-carrier.ts'
import { executeGraph } from './core-execution-engine.ts'
import { mergeCarriers, checkMergeCarrierSemantics, assertMergeCarrierSemantics } from './geometry-kernel.ts'

type U3Params = carrierModule.PrimitiveParams & {
  groupName?: string
  groupNames?: string[]
  match?: string
  matchAttribute?: string
  range?: [number, number]
  elements?: number[]
  condition?: string
  scale?: number | number[]
  offset?: number | number[]
  invert?: boolean
  deleteGroup?: boolean
}
type U3PrimitiveName = PrimitiveName | 'group' | 'blast' | 'transform'

const carrierApi = carrierModule as unknown as {
  groupPrimitive: (c: DataCarrier, p: U3Params) => DataCarrier
  blastPrimitive: (c: DataCarrier, p: U3Params) => DataCarrier
  transformPrimitive: (c: DataCarrier, p: U3Params) => DataCarrier
  readGroup: (c: DataCarrier, level: AttributeLevel, groupName: string) => number[]
  readGroupNames: (c: DataCarrier, level?: AttributeLevel) => string[]
  PRIMITIVES: Readonly<Record<U3PrimitiveName, (c: DataCarrier, p: U3Params) => DataCarrier>>
  applyPrimitive: (c: DataCarrier, name: U3PrimitiveName, p: U3Params) => DataCarrier
}
const { groupPrimitive, blastPrimitive, transformPrimitive, readGroup, readGroupNames, PRIMITIVES, applyPrimitive, readAttribute } = carrierApi

function baseCarrier(): DataCarrier {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: {
      detail: { 0: { seed: 7, tag: 'demo' } },
      point: {
        0: { P: [0, 0, 0], mass: 1, name: 'a' },
        1: { P: [1, 0, 0], mass: 3, name: 'b' },
        2: { P: [2, 0, 0], mass: 5, name: 'c' },
        3: { P: [3, 0, 0], mass: 2, name: 'd' },
      },
      primitive: { 0: { name: 'tri0' }, 1: { name: 'tri1' } },
      vertex: { 0: { uv: [0, 0] }, 1: { uv: [1, 0] }, 2: { uv: [0, 1] } },
    },
    topology: {
      vertexPoint: { 0: 0, 1: 1, 2: 2, 3: 0, 4: 1, 5: 3 },
      vertexPrim: { 0: 0, 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 },
      primitiveVertices: [[0, 1, 2], [0, 1, 3]],
    },
  } as DataCarrier
}

function snapshot(c: DataCarrier): string {
  return JSON.stringify({ carrier: c, groups: readGroupNames(c) })
}

function node(id: string) {
  return { id, type: id, position: { x: 0, y: 0 }, data: { nodeType: id, widgetValues: {} } }
}
function edge(source: string, target: string) {
  return { id: `${source}->${target}`, source, target, sourceHandle: 'OUT', targetHandle: 'IN' }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('group 原语（Houdini Group SOP 口径）', () => {
  it('按 @属性 表达式选出元素，组表非枚举且不污染 readAttribute 与已有属性键', () => {
    const input = baseCarrier()
    const before = snapshot(input)
    const out = applyPrimitive(input, 'group', {
      level: 'point', groupName: 'heavy', expression: '@mass > 2',
    })
    expect(readGroup(out, 'point', 'heavy')).toEqual([1, 2])
    expect(readAttribute(out, 'point', 1, 'mass')).toEqual({ value: 3, foundAt: 'point' })
    expect(readAttribute(out, 'point', 1, '__groups__')).toEqual({ value: undefined, foundAt: null })
    expect(Object.keys(out)).toEqual(Object.keys(input))
    expect(Object.keys(out.levels.point?.[1] ?? {})).toEqual(['P', 'mass', 'name'])
    expect(snapshot(input)).toBe(before)
    expect(out).not.toBe(input)
  })

  it('按名称模式 match 选择，支持通配与精确名', () => {
    const input = baseCarrier()
    const glob = PRIMITIVES.group(input, { level: 'point', groupName: 'bc', match: 'b*', matchAttribute: 'name' })
    expect(readGroup(glob, 'point', 'bc')).toEqual([1])
    const exact = PRIMITIVES.group(input, { level: 'point', groupName: 'c', match: 'c' })
    expect(readGroup(exact, 'point', 'c')).toEqual([2])
    expect(readGroupNames(glob, 'point')).toEqual(['bc'])
  })

  it('按范围/显式元素号选择，非法表达式报错且不改输入', () => {
    const input = baseCarrier()
    const before = snapshot(input)
    const byRange = PRIMITIVES.group(input, { level: 'point', groupName: 'r', range: [1, 3] })
    expect(readGroup(byRange, 'point', 'r')).toEqual([1, 2, 3])
    const byElems = PRIMITIVES.group(input, { level: 'primitive', groupName: 'p', elements: [1] })
    expect(readGroup(byElems, 'primitive', 'p')).toEqual([1])
    expect(() => PRIMITIVES.group(input, { level: 'point', groupName: 'x', condition: 'process.exit(1)' }))
      .toThrow(/非法字符|禁止访问/)
    expect(snapshot(input)).toBe(before)
  })
})

describe('blast 原语（Houdini Blast SOP 口径）', () => {
  it('按组删除元素与属性并同步 topology 映射，不改输入', () => {
    const input = baseCarrier()
    const before = snapshot(input)
    const grouped = PRIMITIVES.group(input, { level: 'point', groupName: 'heavy', expression: '@mass > 4' })
    const out = PRIMITIVES.blast(grouped, { level: 'point', groupName: 'heavy' })
    expect(Object.keys(out.levels.point ?? {})).toEqual(['0', '1', '2'])
    expect(readAttribute(out, 'point', 2, 'mass')).toEqual({ value: 2, foundAt: 'point' })
    expect(readAttribute(out, 'point', 2, 'P')).toEqual({ value: [3, 0, 0], foundAt: 'point' })
    expect(readAttribute(out, 'point', 3, 'mass')).toEqual({ value: undefined, foundAt: null })
    expect(out.topology?.primitiveVertices).toEqual([[0, 1, 2]])
    expect(out.topology?.vertexPoint).toEqual({ 0: 0, 1: 1, 2: 2 })
    expect(out.topology?.vertexPrim).toEqual({ 0: 0, 1: 0, 2: 0 })
    expect(readAttribute(out, 'detail', 0, 'seed')).toEqual({ value: 7, foundAt: 'detail' })
    expect(snapshot(input)).toBe(before)
  })

  it('deleteGroup 只删组定义，不动属性与拓扑', () => {
    const input = PRIMITIVES.group(baseCarrier(), { level: 'point', groupName: 'heavy', expression: '@mass > 2' })
    const out = applyPrimitive(input, 'blast', { level: 'point', groupName: 'heavy', deleteGroup: true })
    expect(readGroup(out, 'point', 'heavy')).toEqual([])
    expect(Object.keys(out.levels.point ?? {})).toEqual(['0', '1', '2', '3'])
    expect(out.topology).toEqual(input.topology)
  })

  it('conditions / range + invert 删除（Houdini Invert Selection 语义）与 primitive 层删除', () => {
    const input = baseCarrier()
    const byCond = PRIMITIVES.blast(input, { level: 'point', expression: '@mass > 2' })
    expect(Object.keys(byCond.levels.point ?? {})).toEqual(['0', '1'])
    expect(readAttribute(byCond, 'point', 1, 'mass').value).toBe(2)
    const inverted = PRIMITIVES.blast(input, { level: 'point', range: [0, 1], invert: true })
    expect(Object.keys(inverted.levels.point ?? {})).toEqual(['0', '1'])
    const byPrim = PRIMITIVES.blast(input, { level: 'primitive', elements: [0] })
    expect(Object.keys(byPrim.levels.primitive ?? {})).toEqual(['0'])
    expect(readAttribute(byPrim, 'primitive', 0, 'name')).toEqual({ value: 'tri1', foundAt: 'primitive' })
    expect(byPrim.topology?.primitiveVertices).toEqual([[0, 1, 3]])
    expect(byPrim.topology?.vertexPrim).toEqual({ 0: 0, 1: 0, 2: 0 })
  })
})

describe('transform 原语（Houdini Transform SOP 口径）', () => {
  it('对组内数值属性做 scale / offset，写入经 writeAttribute 且只动选中元素', () => {
    const input = baseCarrier()
    const before = snapshot(input)
    const grouped = PRIMITIVES.group(input, { level: 'point', groupName: 'heavy', expression: '@mass > 2' })
    const out = applyPrimitive(grouped, 'transform', {
      level: 'point', groupName: 'heavy', name: 'P', type: 'vector',
      scale: [2, 1, 1], offset: [10, 0, 0],
    })
    expect(readAttribute(out, 'point', 1, 'P')).toEqual({ value: [12, 0, 0], foundAt: 'point' })
    expect(readAttribute(out, 'point', 2, 'P')).toEqual({ value: [14, 0, 0], foundAt: 'point' })
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [0, 0, 0], foundAt: 'point' })
    expect(snapshot(input)).toBe(before)
  })

  it('表达式变换走 evalAttributeExpr，支持 @属性 引用并拒绝代码 gadget', () => {
    const input = baseCarrier()
    const grouped = PRIMITIVES.group(input, { level: 'point', groupName: 'heavy', range: [1, 2] })
    const out = PRIMITIVES.transform(grouped, {
      level: 'point', groupName: 'heavy', name: 'mass', type: 'float', expression: '@mass * 2 + 1',
    })
    expect(readAttribute(out, 'point', 1, 'mass').value).toBe(10)
    expect(readAttribute(out, 'point', 2, 'mass').value).toBe(16)
    expect(readAttribute(out, 'point', 0, 'mass').value).toBe(1)
    expect(() => PRIMITIVES.transform(input, { level: 'point', name: 'mass', expression: 'constructor.constructor("return 1")()' }))
      .toThrow(/非法字符|禁止访问/)
  })

  it('按 7 类型闭表校验：字符串/数组拒变换、非法类型报错、向量分量数对齐', () => {
    const input = baseCarrier()
    expect(() => PRIMITIVES.transform(input, { level: 'point', name: 'name', scale: 2 })).toThrow(/string|数值/)
    expect(() => PRIMITIVES.transform(input, { level: 'point', name: 'mass', scale: 2, type: 'dict' as never }))
      .toThrow(/dict/)
    expect(() => PRIMITIVES.transform(input, { level: 'point', name: 'P', scale: [2, 2] })).toThrow(/维度|长度|vector/)
    const v2 = PRIMITIVES.transform(input, { level: 'vertex', name: 'uv', scale: 2, offset: [1, 1] })
    expect(readAttribute(v2, 'vertex', 0, 'uv').value).toEqual([1, 1])
    const scalar = PRIMITIVES.transform(input, { level: 'point', name: 'mass', scale: 2, offset: 1 })
    expect(readAttribute(scalar, 'point', 0, 'mass').value).toBe(3)
  })
})

describe('几何并集语义守卫（复用 mergeCarriers 判据）', () => {
  it('合并后属性并集 + 缺失补 0 + 输入保序不回退', () => {
    const left = carrierModule.writeAttribute ? baseCarrier() : baseCarrier()
    const right: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      levels: {
        detail: { 0: { extra: 99 } },
        point: {
          0: { P: [9, 0, 0], heat: 4, name: 'x' },
          1: { P: [9, 1, 0], heat: 8, name: 'y' },
        },
        primitive: { 0: { label: 'q0' } },
      },
      topology: { vertexPoint: { 0: 0, 1: 1, 2: 1, 3: 0 }, vertexPrim: { 0: 0, 1: 0, 2: 0, 3: 0 }, primitiveVertices: [[0, 1, 1, 0]] },
    }
    const merged = mergeCarriers([left, right]) as DataCarrier
    expect(merged).toBeDefined()
    expect(checkMergeCarrierSemantics([left, right], merged)).toEqual({ ok: true, violations: [] })
    expect(assertMergeCarrierSemantics([left, right], merged)).toBe(merged)
    expect(readAttribute(merged, 'point', 4, 'heat')).toEqual({ value: 4, foundAt: 'point' })
    expect(readAttribute(merged, 'point', 0, 'heat')).toEqual({ value: 0, foundAt: 'point' })
    expect(readAttribute(merged, 'detail', 0, 'extra')).toEqual({ value: 99, foundAt: 'detail' })
    expect(readAttribute(merged, 'detail', 0, 'seed')).toEqual({ value: 7, foundAt: 'detail' })
  })

  it('守卫能检出缺键、缺失未补 0 与顺序回退', () => {
    const a: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [0, 0, 0], a: 1 } } } }
    const b: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [1, 0, 0], b: 2 } } } }
    const merged = mergeCarriers([a, b]) as DataCarrier
    expect(checkMergeCarrierSemantics([a, b], merged).ok).toBe(true)
    const broken = kernelModule.cloneCarrierData ? kernelModule.cloneCarrierData(merged) : mergeCarriers([merged]) as DataCarrier
    carrierModule.writeAttribute(broken, 'point', 1, 'b', 999)
    expect(checkMergeCarrierSemantics([a, b], broken).ok).toBe(false)
    expect(() => assertMergeCarrierSemantics([a, b], broken)).toThrow(/并集|补 0|保序/)
  })
})

describe('executeGraph 真 cook 组合（对照 Houdini SOP 链语义）', () => {
  it('组合一：group → blast（按表达式成组后删除该组并保持拓扑一致）', async () => {
    const input = baseCarrier()
    const res = await executeGraph([node('src'), node('grp'), node('blast')], [edge('src', 'grp'), edge('grp', 'blast')], {
      executors: {
        src: async () => ({ OUT: input }),
        grp: async (inputs: Record<string, unknown>) => ({
          OUT: applyPrimitive(inputs.IN as DataCarrier, 'group', {
            level: 'point', groupName: 'heavy', expression: '@mass > 4',
          }),
        }),
        blast: async (inputs: Record<string, unknown>) => ({
          OUT: applyPrimitive(inputs.IN as DataCarrier, 'blast', { level: 'point', groupName: 'heavy' }),
        }),
      },
    })
    expect(res.errors).toEqual([])
    const out = res.results.get('blast').OUT as DataCarrier
    expect(Object.keys(out.levels.point ?? {})).toEqual(['0', '1', '2'])
    expect(readAttribute(out, 'point', 2, 'mass')).toEqual({ value: 2, foundAt: 'point' })
    expect(out.topology?.primitiveVertices).toEqual([[0, 1, 2]])
    expect(readAttribute(input, 'point', 2, 'mass')).toEqual({ value: 5, foundAt: 'point' })
  })

  it('组合二：group → transform（仅组内按表达式与 scale 变换，组外保持原值）', async () => {
    const input = baseCarrier()
    const res = await executeGraph([node('src'), node('grp'), node('xf')], [edge('src', 'grp'), edge('grp', 'xf')], {
      executors: {
        src: async () => ({ OUT: input }),
        grp: async (inputs: Record<string, unknown>) => ({
          OUT: applyPrimitive(inputs.IN as DataCarrier, 'group', {
            level: 'point', groupName: 'heavy', expression: '@mass > 2',
          }),
        }),
        xf: async (inputs: Record<string, unknown>) => ({
          OUT: applyPrimitive(inputs.IN as DataCarrier, 'transform', {
            level: 'point', groupName: 'heavy', name: 'P', type: 'vector',
            scale: [2, 2, 2], expression: '@mass',
          }),
        }),
      },
    })
    expect(res.errors).toEqual([])
    const out = res.results.get('xf').OUT as DataCarrier
    expect(readAttribute(out, 'point', 1, 'P').value).toEqual([5, 3, 3])
    expect(readAttribute(out, 'point', 2, 'P').value).toEqual([9, 5, 5])
    expect(readAttribute(out, 'point', 0, 'P').value).toEqual([0, 0, 0])
    expect(readGroup(out, 'point', 'heavy')).toEqual([1, 2])
  })

  it('组合三：双源合并 → group → transform（并集语义守卫 + 合并后索引变换）', async () => {
    const left = baseCarrier()
    const right: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      levels: {
        detail: { 0: { tag: 'right', extra: 11 } },
        point: {
          0: { P: [10, 0, 0], mass: 9, heat: 2, name: 'z' },
          1: { P: [11, 0, 0], mass: 1, heat: 4, name: 'w' },
        },
      },
      topology: { vertexPoint: {}, vertexPrim: {} },
    }
    const res = await executeGraph(
      [node('l'), node('r'), node('merge'), node('grp'), node('xf')],
      [edge('l', 'merge'), edge('r', 'merge'), edge('merge', 'grp'), edge('grp', 'xf')],
      {
        executors: {
          l: async () => ({ OUT: left }),
          r: async () => ({ OUT: right }),
          merge: async (inputs: Record<string, unknown>) => ({
            OUT: mergeCarriers(inputs.IN as DataCarrier[]),
          }),
          grp: async (inputs: Record<string, unknown>) => ({
            OUT: applyPrimitive(inputs.IN as DataCarrier, 'group', {
              level: 'point', groupName: 'hot', expression: '@heat > 1',
            }),
          }),
          xf: async (inputs: Record<string, unknown>) => ({
            OUT: applyPrimitive(inputs.IN as DataCarrier, 'transform', {
              level: 'point', groupName: 'hot', name: 'P', type: 'vector', scale: [0, 0, 0], offset: [100, 0, 0],
            }),
          }),
        },
      },
    )
    expect(res.errors).toEqual([])
    const merged = res.results.get('merge').OUT as DataCarrier
    expect(checkMergeCarrierSemantics([left, right], merged)).toEqual({ ok: true, violations: [] })
    const out = res.results.get('xf').OUT as DataCarrier
    expect(readGroup(out, 'point', 'hot')).toEqual([4, 5])
    expect(readAttribute(out, 'point', 4, 'P').value).toEqual([100, 0, 0])
    expect(readAttribute(out, 'point', 5, 'P').value).toEqual([100, 0, 0])
    expect(readAttribute(out, 'point', 0, 'P').value).toEqual([0, 0, 0])
    expect(readAttribute(out, 'point', 0, 'heat').value).toBe(0)
  })
})
