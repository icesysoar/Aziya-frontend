// @ts-nocheck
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
  NODE_EXECUTORS: {
    _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }),
  },
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'
import { carrierMetaOf, isDataCarrier, readAttribute, readGroup, readGroupNames } from './core-data-carrier.ts'

/** 非枚举根标载体：__carrier__ / 组表 / 类型表都按引擎实际形状用 defineProperty 非枚举挂载 */
function nonEnumCarrier(tag: string) {
  const c: Record<string, unknown> = {
    levels: {
      detail: { 0: { tag } },
      point: { 0: { P: [1, 2, 3] } },
    },
    topology: { vertexPoint: { 0: 0 }, vertexPrim: { 0: 0 } },
  }
  Object.defineProperty(c, '__carrier__', {
    value: 'aziya.geo.v1', enumerable: false, configurable: true, writable: true,
  })
  Object.defineProperty(c, '__groups__', {
    value: { point: { grpA: [0], grpB: [0] } }, enumerable: false, configurable: true, writable: true,
  })
  Object.defineProperty(c, '__attributeTypes__', {
    value: { 'point:0:P': 'vector', 'detail:0:tag': 'string' }, enumerable: false, configurable: true, writable: true,
  })
  return c
}

function node(id: string, type = id) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} } }
}

function edge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T4-D1 引擎 cloneCarrier 改用载体模块导出', () => {
  it('非枚举根标载体经透传路径克隆后仍是载体且属性值正确', async () => {
    const c = nonEnumCarrier('pass')
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    const nb = result.results.get('b')
    const out = nb.__carrier__
    expect(isDataCarrier(out)).toBe(true)
    expect(out.__carrier__).toBe('aziya.geo.v1')
    expect(Object.getOwnPropertyDescriptor(out, '__carrier__')?.enumerable).toBe(false)
    expect(out).not.toBe(c)
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(readAttribute(out, 'detail', 0, 'tag')).toEqual({ value: 'pass', foundAt: 'detail' })
    expect(readAttribute(c, 'detail', 0, 'tag')).toEqual({ value: 'pass', foundAt: 'detail' })
  })

  it('非枚举根标载体经写回路径仍保留根标且写指令生效', async () => {
    const c = nonEnumCarrier('base')
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => ({
            OUT: inputs.IN,
            __carrierWrites__: [{ level: 'point', element: 0, name: 'Cd', value: [9, 8, 7] }],
          }),
        },
      },
    )
    const nb = result.results.get('b')
    const out = nb.__carrier__
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out, 'point', 0, 'Cd')).toEqual({ value: [9, 8, 7], foundAt: 'point' })
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(readAttribute(c, 'point', 0, 'Cd')).toEqual({ value: undefined, foundAt: null })
    expect(Object.prototype.hasOwnProperty.call(nb, '__carrierWrites__')).toBe(false)
  })

  it('载体元数据（组表/类型表）经引擎克隆路径前后一致且保持非枚举', async () => {
    const c = nonEnumCarrier('meta')
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    const out = result.results.get('b').__carrier__
    expect(carrierMetaOf(out)).toEqual(carrierMetaOf(c))
    expect(carrierMetaOf(out).groups).toEqual({ point: { grpA: [0], grpB: [0] } })
    expect(carrierMetaOf(out).types).toEqual({ 'point:0:P': 'vector', 'detail:0:tag': 'string' })
    expect(readGroup(out, 'point', 'grpA')).toEqual([0])
    expect(readGroupNames(out)).toEqual(['grpA', 'grpB'])
    expect(Object.keys(out)).toEqual(['levels', 'topology'])
    expect(Object.getOwnPropertyDescriptor(out, '__groups__')?.enumerable).toBe(false)
    expect(Object.getOwnPropertyDescriptor(out, '__attributeTypes__')?.enumerable).toBe(false)
  })

  it('非载体简单图执行结果与改前逐值一致（老行为不回归）', async () => {
    const names: string[][] = []
    const jsons: string[] = []
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: 'legacy' }),
          b: async (inputs: Record<string, unknown>) => {
            names.push(Object.getOwnPropertyNames(inputs))
            jsons.push(JSON.stringify(inputs))
            return { OUT: inputs.IN, EXTRA: { n: 1 } }
          },
        },
      },
    )
    const nb = result.results.get('b')
    expect(names).toEqual([['IN']])
    expect(jsons).toEqual(['{"IN":"legacy"}'])
    expect(Object.getOwnPropertyNames(nb)).toEqual(['OUT', 'EXTRA'])
    expect(JSON.stringify(nb)).toBe('{"OUT":"legacy","EXTRA":{"n":1}}')
    expect(nb.OUT).toBe('legacy')
    expect(nb.EXTRA).toEqual({ n: 1 })
    expect(nb.__carrier__).toBeUndefined()
  })
})
