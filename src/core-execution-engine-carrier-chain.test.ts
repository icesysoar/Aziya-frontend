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
import { asCarrier, readAttribute, transformPrimitive, writeAttribute, type DataCarrier } from './core-data-carrier.ts'

function baseCarrier(): DataCarrier {
  const c = asCarrier([0])
  if (!c) throw new Error('asCarrier 失败')
  writeAttribute(c, 'point', 0, 'P', [1, 2, 3])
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

describe('载体端到端链路：写入 → 变换 → 读出（D2）', () => {
  it('a 写载体 → b 变换 → c 经 readAttribute 读出，链路值正确', async () => {
    mocks.defs = {
      a: { output_name: ['OUT'] },
      b: { input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} }, output_name: ['OUT'] },
      c: { input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} }, output_name: ['OUT'] },
    }
    const src = baseCarrier()
    const result = await executeGraph(
      [node('a'), node('b'), node('c')],
      [edge('a', 'b'), edge('b', 'c')],
      {
        executors: {
          a: async () => ({ OUT: src }),
          b: async (inputs: Record<string, unknown>) => ({
            OUT: transformPrimitive(inputs.IN as DataCarrier, { level: 'point', element: 0, name: 'P', scale: 2 }),
          }),
          c: async (inputs: Record<string, unknown>) => ({
            OUT: readAttribute(inputs.IN as DataCarrier, 'point', 0, 'P').value,
          }),
        },
      },
    )
    expect(result.results.get('c').OUT).toEqual([2, 4, 6])
    // 源载体不被变换污染
    expect(readAttribute(src, 'point', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    // b 的输出仍是载体（变换走原语返回新载体）
    expect(readAttribute(result.results.get('b').OUT as DataCarrier, 'point', 0, 'P')).toEqual({ value: [2, 4, 6], foundAt: 'point' })
  })

  it('老输出（无载体、无声明）链路逐值不变（不回归）', async () => {
    mocks.defs = {
      a: { output_name: ['OUT'] },
      b: { input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} }, output_name: ['OUT'] },
    }
    const result = await executeGraph(
      [node('a'), node('b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: 'legacy' }),
          b: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    expect(result.results.get('b').OUT).toBe('legacy')
  })
})
