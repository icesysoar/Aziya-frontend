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

import { executeGraph, carrierOfInputs } from './core-execution-engine.ts'
import { stepDop, stepDopFrames, DOP_SOLVER_VERSION } from './core-dop-solver.ts'
import { step_particles } from './core-particle-solver.ts'
import { readAttribute } from './core-data-carrier.ts'
import { registerCodeNodeType } from './core-code-node-pool.ts'

function geo(tag: string) {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: {
      detail: { 0: { tag } },
      point: { 0: { P: [0, 0, 0], v: [1, 0, 0], age: 0, life: 10, weight: 1 } },
    },
    topology: { vertexPoint: { 0: 0 } },
  }
}

function node(id: string, type = 'test', data: Record<string, unknown> = {}) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } }
}

function edge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('S7 stepDop 单点接入 cook 链', () => {
  it('dt 有效时以 stepDop 推进载体并写 DOP 记账属性，上游原载体不变', async () => {
    const c0 = geo('dop')
    const before = JSON.stringify(c0)
    const dt = 0.25
    let seen: any = null
    const result = await executeGraph(
      [node('a', 'a'), node('cook', 'cook')],
      [edge('a', 'cook')],
      {
        dt,
        dop: true,
        executors: {
          a: async () => ({ OUT: c0 }),
          cook: async (inputs: Record<string, unknown>) => {
            seen = {
              keys: Object.keys(inputs),
              names: Object.getOwnPropertyNames(inputs),
              carrierDescriptor: Object.getOwnPropertyDescriptor(inputs, '__carrier__'),
              carrier: inputs.IN,
              view: carrierOfInputs(inputs),
            }
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seen.keys).toEqual(['IN'])
    expect(seen.names).toEqual(['IN', '__carrier__'])
    expect(seen.carrierDescriptor?.enumerable).toBe(false)
    expect(JSON.stringify(c0)).toBe(before)
    expect(seen.carrier).toEqual(stepDop(c0, dt))
    expect(seen.carrier).not.toBe(c0)
    expect(seen.view).toEqual({ byPort: { IN: [seen.carrier] }, carriers: [seen.carrier] })
    expect(readAttribute(seen.carrier, 'detail', 0, 'dop.step')).toEqual({ value: 1, foundAt: 'detail' })
    expect(readAttribute(seen.carrier, 'detail', 0, 'dop.time')).toEqual({ value: dt, foundAt: 'detail' })
    expect(readAttribute(seen.carrier, 'detail', 0, 'dop.version')).toEqual({ value: DOP_SOLVER_VERSION, foundAt: 'detail' })
    expect(readAttribute(seen.carrier, 'detail', 0, 'count')).toEqual({ value: 1, foundAt: 'detail' })
    expect(result.results.get('cook')?.OUT).toBe(seen.carrier)
  })

  it('整轮共享 stepped 集合：多节点 cook 链只推进一步', async () => {
    const c0 = geo('dedup')
    const dt = 0.5
    const seen: any[] = []
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b'), node('c', 'c')],
      [edge('a', 'b'), edge('b', 'c')],
      {
        dt,
        dop: true,
        inputSeeds: { a: { IN: c0 } },
        executors: {
          a: async (inputs: Record<string, unknown>) => {
            seen.push(inputs.IN)
            return { OUT: inputs.IN }
          },
          b: async (inputs: Record<string, unknown>) => {
            seen.push(inputs.IN)
            return { OUT: inputs.IN }
          },
          c: async (inputs: Record<string, unknown>) => {
            seen.push(inputs.IN)
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seen.length).toBe(3)
    expect(seen[0]).toBe(seen[1])
    expect(seen[1]).toBe(seen[2])
    expect(seen[0]).toEqual(stepDop(c0, dt))
    expect(readAttribute(seen[2], 'detail', 0, 'dop.step')).toEqual({ value: 1, foundAt: 'detail' })
  })

  it('未显式开 dop 时默认保持 T7 step_particles 逐字节语义', async () => {
    const c0 = geo('t7-default')
    const dt = 0.25
    let seen: any = null
    const result = await executeGraph(
      [node('a', 'a'), node('cook', 'cook')],
      [edge('a', 'cook')],
      {
        dt,
        executors: {
          a: async () => ({ OUT: c0 }),
          cook: async (inputs: Record<string, unknown>) => {
            seen = inputs.IN
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(JSON.stringify(seen)).toBe(JSON.stringify(step_particles(c0, dt)))
    expect(readAttribute(seen, 'detail', 0, 'dop.step').foundAt).toBeNull()
  })

  it('载体已带 DOP 记账时自动续用 stepDop，dop:false 可强制回落 T7', async () => {
    const c0 = stepDopFrames(geo('carry'), 0, 0.25)[0]
    const dt = 0.25
    let seen: any = null
    const result = await executeGraph(
      [node('a', 'a'), node('cook', 'cook')],
      [edge('a', 'cook')],
      {
        dt,
        executors: {
          a: async () => ({ OUT: c0 }),
          cook: async (inputs: Record<string, unknown>) => {
            seen = inputs.IN
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seen).toEqual(stepDop(c0, dt))
    expect(readAttribute(seen, 'detail', 0, 'dop.step')).toEqual({ value: 1, foundAt: 'detail' })

    let fallback: any = null
    await executeGraph(
      [node('a', 'a'), node('cook', 'cook')],
      [edge('a', 'cook')],
      {
        dt,
        dop: false,
        executors: {
          a: async () => ({ OUT: c0 }),
          cook: async (inputs: Record<string, unknown>) => {
            fallback = inputs.IN
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(JSON.stringify(fallback)).toBe(JSON.stringify(step_particles(c0, dt)))
  })

  it('无 dt 时 cook 链不写任何 DOP 属性，也不改载体身份', async () => {
    const c0 = geo('no-dt')
    let seen: any = null
    const result = await executeGraph(
      [node('a', 'a'), node('cook', 'cook')],
      [edge('a', 'cook')],
      {
        executors: {
          a: async () => ({ OUT: c0 }),
          cook: async (inputs: Record<string, unknown>) => {
            seen = inputs.IN
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seen).toBe(c0)
    expect(Object.keys(c0.levels.detail[0])).toEqual(['tag'])
    expect(readAttribute(c0, 'detail', 0, 'dop.step').foundAt).toBeNull()
    expect(readAttribute(c0, 'detail', 0, 'dop.version').foundAt).toBeNull()
  })

  it('无 carrier 的老输出逐字节走原路、零属性增加（即使 dt 有效）', async () => {
    const received: Array<{ keys: string[]; names: string[]; json: string }> = []
    const executor = vi.fn(async (inputs: Record<string, unknown>) => {
      received.push({
        keys: Object.keys(inputs),
        names: Object.getOwnPropertyNames(inputs),
        json: JSON.stringify(inputs),
      })
      return { OUT: inputs.IN }
    })
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b')],
      [edge('a', 'b')],
      {
        dt: 0.5,
        dop: true,
        inputSeeds: { b: { SEED: { k: 1 } } },
        executors: {
          a: async () => ({ OUT: 'x' }),
          b: executor,
        },
      },
    )
    expect(received).toEqual([{ keys: ['IN', 'SEED'], names: ['IN', 'SEED'], json: '{"IN":"x","SEED":{"k":1}}' }])
    expect(Object.getOwnPropertyNames(result.results.get('b'))).toEqual(['OUT'])
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":"x"}')
  })
})

describe('S12 通用代码节点池单点接入 executeGraph', () => {
  it('shell.code.* 由内置闭表执行，多节点串联与 widget 参数生效', async () => {
    const result = await executeGraph(
      [
        node('trim', 'shell.code.text.trim'),
        node('split', 'shell.code.text.split', { widgetValues: { separator: '|' } }),
      ],
      [edge('trim', 'split', 'text', 'text')],
      { inputSeeds: { trim: { text: '  a|b|c  ' } } },
    )
    expect(result.errors).toEqual([])
    expect(result.results.get('trim')).toEqual({ text: 'a|b|c' })
    expect(result.results.get('split')).toEqual({ items: ['a', 'b', 'c'] })
  })

  it('shell.code.math.clamp 消费 widgetValues 作为参数且不引入额外输出属性', async () => {
    const result = await executeGraph(
      [node('clamp', 'shell.code.math.clamp', { widgetValues: { min: 2, max: 5 } })],
      [],
      { inputSeeds: { clamp: { value: 9 } } },
    )
    expect(result.errors).toEqual([])
    expect(Object.getOwnPropertyNames(result.results.get('clamp'))).toEqual(['value'])
    expect(JSON.stringify(result.results.get('clamp'))).toBe('{"value":5}')
  })

  it('注入执行器优先于通用池；自定义池经 opts.codeNodePool 生效', async () => {
    const custom = registerCodeNodeType({
      type: 'shell.code.json.upper',
      encoding: 'json',
      title: '大写',
      description: '纯函数大写测试节点',
      inputs: { text: 'STRING' },
      outputs: { text: 'STRING' },
      widgets: {},
      execute: (inputs) => ({ text: String(inputs.text).toUpperCase() }),
    })
    const result = await executeGraph(
      [node('u', 'shell.code.json.upper')],
      [],
      { inputSeeds: { u: { text: 'ok' } }, codeNodePool: custom },
    )
    expect(result.errors).toEqual([])
    expect(result.results.get('u')).toEqual({ text: 'OK' })

    const overridden = await executeGraph(
      [node('u', 'shell.code.json.upper')],
      [],
      {
        inputSeeds: { u: { text: 'ok' } },
        codeNodePool: custom,
        executors: { 'shell.code.json.upper': async () => ({ text: 'injected' }) },
      },
    )
    expect(overridden.results.get('u')).toEqual({ text: 'injected' })
  })

  it('未登记类型不进入通用池，仍走原透传兜底', async () => {
    const result = await executeGraph(
      [node('x', 'shell.code.text.unregistered')],
      [],
      { inputSeeds: { x: { IN: 'raw' } } },
    )
    expect(result.errors).toEqual([])
    expect(result.results.get('x')).toEqual({ OUTPUT: 'raw' })
  })
})
