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

import { executeGraph, carrierOfInputs, applyCarrierWrites } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute, writeAttribute } from './core-data-carrier.ts'

function geo(tag: string) {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: { detail: { 0: { tag } } },
    topology: { vertexPoint: { 0: 0, 1: 0 }, vertexPrim: { 0: 0, 1: 0 } },
  }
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

describe('P2 载体回写契约', () => {
  it('__carrierWrites__ 经 writeAttribute 落盘，细盖粗覆盖链只在 readAttribute 解析，写指令不残留', async () => {
    const c = geo('base')
    let seenKeys: string[] = []
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => {
            seenKeys = Object.keys(inputs)
            return {
              OUT: inputs.IN,
              __carrierWrites__: [
                { level: 'detail', element: 9, name: 'Cd', value: [1, 1, 1] },
                { level: 'point', element: 0, name: 'Cd', value: [2, 2, 2] },
                { level: 'vertex', element: 0, name: 'Cd', value: [3, 3, 3] },
                { level: 'detail', element: 7, name: 'name', value: 'from-detail' },
              ],
            }
          },
        },
      },
    )
    const nb = result.results.get('b')
    const written = nb.__carrier__
    expect(seenKeys).toEqual(['IN'])
    expect(Object.keys(nb)).toEqual(['OUT'])
    expect(Object.getOwnPropertyNames(nb)).toEqual(['OUT', '__carrier__'])
    expect(Object.getOwnPropertyDescriptor(nb, '__carrier__')?.enumerable).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(nb, '__carrierWrites__')).toBe(false)
    expect(isDataCarrier(written)).toBe(true)
    expect(readAttribute(written, 'vertex', 0, 'Cd')).toEqual({ value: [3, 3, 3], foundAt: 'vertex' })
    expect(readAttribute(written, 'point', 0, 'Cd')).toEqual({ value: [2, 2, 2], foundAt: 'point' })
    expect(readAttribute(written, 'detail', 0, 'Cd')).toEqual({ value: [1, 1, 1], foundAt: 'detail' })
    expect(readAttribute(written, 'vertex', 1, 'Cd')).toEqual({ value: [2, 2, 2], foundAt: 'point' })
    expect(readAttribute(written, 'vertex', 0, 'name')).toEqual({ value: 'from-detail', foundAt: 'detail' })
    expect(readAttribute(c, 'vertex', 0, 'Cd')).toEqual({ value: undefined, foundAt: null })
  })

  it('写入基于输入载体深拷贝，不污染上游 results 与其他下游', async () => {
    const c = geo('shared')
    const result = await executeGraph(
      [node('a'), node('b'), node('d')],
      [edge('a', 'b'), edge('a', 'd')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => ({
            OUT: inputs.IN,
            __carrierWrites__: [{ level: 'detail', element: 0, name: 'tag', value: 'written-by-b' }],
          }),
          d: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    const na = result.results.get('a')
    const nb = result.results.get('b')
    const nd = result.results.get('d')
    expect(readAttribute(na.OUT, 'detail', 0, 'tag')).toEqual({ value: 'shared', foundAt: 'detail' })
    expect(readAttribute(nb.__carrier__, 'detail', 0, 'tag')).toEqual({ value: 'written-by-b', foundAt: 'detail' })
    expect(readAttribute(nd.__carrier__, 'detail', 0, 'tag')).toEqual({ value: 'shared', foundAt: 'detail' })
    expect(nb.__carrier__).not.toBe(c)
    expect(nd.__carrier__).not.toBe(c)
    expect(nb.__carrier__).not.toBe(nd.__carrier__)
  })

  it('执行器新产出 __carrier__ 优先于透传，写指令只经 writeAttribute 落在其上', async () => {
    const inC = geo('in')
    const made = geo('made')
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: inC }),
          b: async () => ({
            OUT: made,
            __carrier__: made,
            __carrierWrites__: [{ level: 'point', element: 0, name: 'P', value: [1, 2, 3] }],
          }),
        },
      },
    )
    const nb = result.results.get('b')
    expect(nb.__carrier__).toBe(made)
    expect(readAttribute(nb.__carrier__, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    expect(readAttribute(inC, 'point', 0, 'P')).toEqual({ value: undefined, foundAt: null })
    expect(Object.prototype.hasOwnProperty.call(nb, '__carrierWrites__')).toBe(false)
  })

  it('输入有载体但既无 __carrier__ 也无 __carrierWrites__ 时透传副本', async () => {
    const c = geo('pass')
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
    expect(nb.__carrier__).toEqual(c)
    expect(nb.__carrier__).not.toBe(c)
    expect(Object.keys(nb)).toEqual(['OUT'])
    expect(Object.getOwnPropertyNames(nb)).toEqual(['OUT', '__carrier__'])
    expect(Object.getOwnPropertyDescriptor(nb, '__carrier__')?.enumerable).toBe(false)
    writeAttribute(nb.__carrier__, 'detail', 0, 'tag', 'mutated-copy')
    expect(readAttribute(c, 'detail', 0, 'tag')).toEqual({ value: 'pass', foundAt: 'detail' })
  })

  it('无 __carrier__ 输入且无 __carrier__ 输出时 normalized 与改前逐字节一致', async () => {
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
    expect(nb.__carrier__).toBeUndefined()
  })

  it('applyCarrierWrites 只经 writeAttribute：detail 固定 0，非法 level 与空指令安全', () => {
    const c = geo('pure')
    applyCarrierWrites(c, [
      { level: 'detail', element: 42, name: 'instance', value: 'v1' },
      { level: 'point', element: 3, name: 'Cd', value: [0.1, 0.2, 0.3] },
      { level: 'bogus', element: 0, name: 'bad', value: 1 },
    ])
    expect(readAttribute(c, 'detail', 0, 'instance')).toEqual({ value: 'v1', foundAt: 'detail' })
    expect(Object.keys(c.levels.detail)).toEqual(['0'])
    expect(readAttribute(c, 'point', 3, 'Cd')).toEqual({ value: [0.1, 0.2, 0.3], foundAt: 'point' })
    expect(readAttribute(c, 'point', 3, 'bad')).toEqual({ value: undefined, foundAt: null })
    applyCarrierWrites(c, [])
    applyCarrierWrites(c, null)
    expect(c.levels.point[3]).toEqual({ Cd: [0.1, 0.2, 0.3] })
  })

  it('多源载体以第 0 个为基准；无载体输入时 __carrierWrites__ 不残留也不造载体', async () => {
    const c1 = geo('first')
    const c2 = geo('second')
    const r1 = await executeGraph(
      [node('a1'), node('a2'), node('b')],
      [edge('a1', 'b'), edge('a2', 'b')],
      {
        executors: {
          a1: async () => ({ OUT: c1 }),
          a2: async () => ({ OUT: c2 }),
          b: async (inputs: Record<string, unknown>) => ({
            OUT: inputs.IN,
            __carrierWrites__: [{ level: 'detail', element: 0, name: 'tag', value: 'from-first' }],
          }),
        },
      },
    )
    const nb = r1.results.get('b')
    expect(carrierOfInputs({ IN: nb.OUT })).toEqual({ byPort: { IN: [c1, c2] }, carriers: [c1, c2] })
    expect(readAttribute(nb.__carrier__, 'detail', 0, 'tag')).toEqual({ value: 'from-first', foundAt: 'detail' })
    expect(Object.values(nb.__carrier__.levels.detail)[0].tag).toBe('from-first')
    expect(readAttribute(c1, 'detail', 0, 'tag')).toEqual({ value: 'first', foundAt: 'detail' })
    expect(readAttribute(c2, 'detail', 0, 'tag')).toEqual({ value: 'second', foundAt: 'detail' })

    const r2 = await executeGraph(
      [node('b')],
      [],
      {
        executors: {
          b: async () => ({ OUT: 'plain', __carrierWrites__: [{ level: 'detail', element: 0, name: 'x', value: 1 }] }),
        },
      },
    )
    expect(r2.results.get('b')).toEqual({ OUT: 'plain' })
  })
})
