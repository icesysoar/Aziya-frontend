// @ts-nocheck
// P4 消费用例：executeGraph 图链上的载体消费与老输出不变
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

import { executeGraph, carrierOfInputs } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute, writeAttribute, type DataCarrier } from './core-data-carrier.ts'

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

describe('P4 图消费：载体经 executeGraph 流动 / 老输出不污染', () => {
  it('三节点消费同一载体：写入 → 识别 → 覆盖读回 → 上游与兄弟输出不被污染', async () => {
    const made: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {}, topology: { vertexPoint: { 0: 5 } } }
    const seen: string[] = []
    const result = await executeGraph(
      [node('a'), node('b'), node('d')],
      [edge('a', 'b'), edge('a', 'd')],
      {
        executors: {
          a: async () => {
            writeAttribute(made, 'detail', 0, 'seed', 42)
            writeAttribute(made, 'point', 5, 'P', [7, 7, 7])
            return { OUT: made }
          },
          b: async (inputs: Record<string, unknown>) => {
            const view = carrierOfInputs(inputs)
            const c = view?.carriers[0]
            seen.push(Object.keys(inputs).join(','))
            expect(isDataCarrier(c)).toBe(true)
            expect(readAttribute(c as DataCarrier, 'vertex', 0, 'P')).toEqual({ value: [7, 7, 7], foundAt: 'point' })
            expect(readAttribute(c as DataCarrier, 'vertex', 0, 'seed')).toEqual({ value: 42, foundAt: 'detail' })
            return {
              OUT: inputs.IN,
              __carrierWrites__: [{ level: 'vertex', element: 0, name: 'P', value: [9, 9, 9] }],
            }
          },
          d: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    const nb = result.results.get('b')
    const na = result.results.get('a')
    const nd = result.results.get('d')
    expect(seen).toEqual(['IN'])
    expect(Object.keys(nb)).toEqual(['OUT'])
    expect(isDataCarrier(nb.__carrier__)).toBe(true)
    expect(readAttribute(nb.__carrier__, 'vertex', 0, 'P')).toEqual({ value: [9, 9, 9], foundAt: 'vertex' })
    expect(readAttribute(na.OUT, 'vertex', 0, 'P')).toEqual({ value: [7, 7, 7], foundAt: 'point' })
    expect(readAttribute(nd.__carrier__, 'vertex', 0, 'P')).toEqual({ value: [7, 7, 7], foundAt: 'point' })
    expect(nb.__carrier__).not.toBe(na.OUT)
  })

  it('无 __carrier__ 的老输出图：inputs / results 键集合与 JSON 逐例不变', async () => {
    const names: string[][] = []
    const jsons: string[] = []
    const result = await executeGraph(
      [node('a'), node('b'), node('c')],
      [edge('a', 'b'), edge('b', 'c')],
      {
        executors: {
          a: async () => ({ OUT: { rows: 12 } }),
          b: async (inputs: Record<string, unknown>) => {
            names.push(Object.getOwnPropertyNames(inputs))
            jsons.push(JSON.stringify(inputs))
            expect(isDataCarrier(inputs.IN)).toBe(false)
            return { OUT: inputs.IN, meta: { region: 'US' } }
          },
          c: async (inputs: Record<string, unknown>) => {
            names.push(Object.getOwnPropertyNames(inputs))
            jsons.push(JSON.stringify(inputs))
            return { OUT: [inputs.IN.rows] }
          },
        },
      },
    )
    expect(names).toEqual([['IN'], ['IN']])
    expect(jsons).toEqual(['{"IN":{"rows":12}}', '{"IN":{"rows":12}}'])
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":{"rows":12},"meta":{"region":"US"}}')
    expect(JSON.stringify(result.results.get('c'))).toBe('{"OUT":[12]}')
    expect(result.results.get('c').__carrier__).toBeUndefined()
  })

  it('多源载体 + 老值混合时，载体按覆盖链消费而老值逐字节透传', async () => {
    const c: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { detail: { 0: { tag: 'mixed' } } } }
    let readBack: unknown = null
    const result = await executeGraph(
      [node('a1'), node('a2'), node('b')],
      [edge('a1', 'b'), edge('a2', 'b')],
      {
        executors: {
          a1: async () => ({ OUT: c }),
          a2: async () => ({ OUT: { legacy: 1 } }),
          b: async (inputs: Record<string, unknown>) => {
            const list = inputs.IN as unknown[]
            expect(list).toHaveLength(2)
            expect(isDataCarrier(list[0])).toBe(true)
            expect(isDataCarrier(list[1])).toBe(false)
            readBack = readAttribute(list[0] as DataCarrier, 'point', 0, 'tag')
            return { OUT: list }
          },
        },
      },
    )
    expect(readBack).toEqual({ value: 'mixed', foundAt: 'detail' })
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":[{"__carrier__":"aziya.geo.v1","levels":{"detail":{"0":{"tag":"mixed"}}}},{"legacy":1}]}')
  })
})
