// @ts-nocheck
// T7：cook 路径单点接入 step_particles 的验收用例（不改动 T2 特征化用例）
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
import { readAttribute } from './core-data-carrier.ts'
import { events_to_carrier } from './core-particle-schema.ts'
import { step_particles, step_particles_many } from './core-particle-solver.ts'
import { createSimulationClock } from './core-simulation-clock.ts'
import { NodeCookCache } from './node-cook-cache.ts'

const DT = 0.25

function node(id: string, type = id, data: Record<string, unknown> = {}) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } }
}

function edge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}

function particleCarrier() {
  return events_to_carrier(
    [{ kind: 'input', prompt: '把火焰调成红色', age: 0, P: [0, 0, 0], v: [1, 0, 0], weight: 1 }],
    { workflow: 'chat', step: 1 },
  )
}

function ageOf(carrier: unknown): number {
  return readAttribute(carrier, 'point', 0, 'age').value
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T7 · 无 __carrier__ 老输出逐字节走原路', () => {
  it('不传 dt 时 inputs 与输出零属性增加、JSON 逐字节一致', async () => {
    const seen: Array<{ keys: string[]; names: string[]; json: string }> = []
    const result = await executeGraph(
      [node('a1', 'a'), node('a2', 'a'), node('b', 'b')],
      [edge('a1', 'b'), edge('a2', 'b')],
      {
        inputSeeds: { b: { SEED: { k: 1 } } },
        executors: {
          a: async (_inputs: unknown, _widgets: unknown, ctx: any) => ({ OUT: ctx.nodeId === 'a1' ? 'x' : [1, 2] }),
          b: async (inputs: Record<string, unknown>) => {
            seen.push({
              keys: Object.keys(inputs),
              names: Object.getOwnPropertyNames(inputs),
              json: JSON.stringify(inputs),
            })
            return { OUT: inputs.IN, EXTRA: { n: 1 } }
          },
        },
      },
    )
    expect(seen).toEqual([{ keys: ['IN', 'SEED'], names: ['IN', 'SEED'], json: '{"IN":["x",1,2],"SEED":{"k":1}}' }])
    expect(Object.getOwnPropertyNames(result.results.get('b'))).toEqual(['OUT', 'EXTRA'])
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":["x",1,2],"EXTRA":{"n":1}}')
  })

  it('传 dt 但输入无载体时仍零属性增加、零行为变化', async () => {
    const seen: Array<{ names: string[]; json: string }> = []
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b')],
      [edge('a', 'b')],
      {
        dt: DT,
        executors: {
          a: async () => ({ OUT: 'plain' }),
          b: async (inputs: Record<string, unknown>) => {
            seen.push({ names: Object.getOwnPropertyNames(inputs), json: JSON.stringify(inputs) })
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(seen).toEqual([{ names: ['IN'], json: '{"IN":"plain"}' }])
    expect(Object.getOwnPropertyNames(result.results.get('b'))).toEqual(['OUT'])
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":"plain"}')
    expect(result.results.get('b').__carrier__).toBeUndefined()
  })
})

describe('T7 · cook 链接入 step_particles', () => {
  it('载体经过 cook 后 point.age 按 dt 推进一次（多节点链不重复步进），且上游原载体不被污染', async () => {
    const c = particleCarrier()
    const seenAges: number[] = []
    const seenNames: string[][] = []
    const seenDesc: Array<PropertyDescriptor | undefined> = []
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b'), node('d', 'd')],
      [edge('a', 'b'), edge('b', 'd')],
      {
        dt: DT,
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => {
            seenNames.push(Object.getOwnPropertyNames(inputs))
            seenDesc.push(Object.getOwnPropertyDescriptor(inputs, '__carrier__'))
            seenAges.push(ageOf(carrierOfInputs(inputs)!.carriers[0]))
            expect(ageOf((inputs as any).__carrier__.carriers[0])).toBe(DT)
            return { OUT: inputs.IN }
          },
          d: async (inputs: Record<string, unknown>) => {
            seenAges.push(ageOf(carrierOfInputs(inputs)!.carriers[0]))
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seenAges).toEqual([DT, DT]) // 整轮只推进一个 dt
    expect(seenNames).toEqual([['IN', '__carrier__']])
    expect(seenDesc[0]?.enumerable).toBe(false)
    expect(JSON.stringify({ IN: result.results.get('b').OUT })).toBe(JSON.stringify({ IN: step_particles(c, DT) }))
    expect(ageOf(c)).toBe(0) // 纯函数：上游载体未被原地改写
    const out = result.results.get('d').OUT
    expect(ageOf(out)).toBe(DT)
    expect(readAttribute(out, 'point', 0, 'P')).toEqual({ value: [DT, 0, 0], foundAt: 'point' })
    expect(result.results.get('d').__carrier__).toBeDefined()
    expect(ageOf(result.results.get('d').__carrier__)).toBe(DT)
    expect(Object.keys(result.results.get('d'))).toEqual(['OUT'])
    expect(Object.getOwnPropertyDescriptor(result.results.get('b'), '__carrier__')?.enumerable).toBe(false)
  })

  it('相同输入与 dt 确定性重放逐字节一致，并与 step_particles 等价', async () => {
    const run = () =>
      executeGraph(
        [node('a', 'a'), node('b', 'b')],
        [edge('a', 'b')],
        {
          dt: DT,
          executors: {
            a: async () => ({ OUT: particleCarrier() }),
            b: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
          },
        },
      )
    const first = await run()
    const second = await run()
    expect(JSON.stringify(first.results)).toBe(JSON.stringify(second.results))
    expect(JSON.stringify(first.results.get('b').OUT)).toBe(
      JSON.stringify(step_particles(particleCarrier(), DT)),
    )
  })

  it('随 SimulationClock 逐帧推进，age 按 dt 累积且与 step_particles_many 等价', async () => {
    const clock = createSimulationClock({ fps: 4 })
    let carrier = particleCarrier()
    const ages: number[] = []
    for (let i = 0; i < 3; i++) {
      clock.advance(1)
      const result = await executeGraph(
        [node('a', 'a'), node('b', 'b')],
        [edge('a', 'b')],
        {
          dt: 1 / clock.fps,
          frame: clock.frame,
          inputSeeds: { a: { IN: carrier } },
          executors: {
            a: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
            b: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
          },
        },
      )
      carrier = result.results.get('b').OUT
      ages.push(ageOf(carrier))
    }
    expect(ages).toEqual([0.25, 0.5, 0.75])
    expect(JSON.stringify(carrier)).toBe(JSON.stringify(step_particles_many(particleCarrier(), 3, 0.25)))
  })

  it('缺省 dt 不破坏原缓存语义；带 dt 的缓存命中与重放一致且不同 dt 不串味', async () => {
    mocks.defs.a = { cacheable: true, timeDependent: false, input: { required: {}, optional: {} }, output_name: ['OUT'] }
    mocks.defs.b = { cacheable: true, timeDependent: false, input: { required: {}, optional: {} }, output_name: ['OUT'] }
    const cookCache = new NodeCookCache()
    const bCalls = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }))
    const makeOpts = (extra: Record<string, unknown>) => ({
      cookCache,
      inputSeeds: { a: { IN: particleCarrier() } },
      executors: { a: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }), b: bCalls },
      ...extra,
    })
    const nodes = [node('a', 'a'), node('b', 'b')]
    const edges = [edge('a', 'b')]

    await executeGraph(nodes, edges, makeOpts({}))
    await executeGraph(nodes, edges, makeOpts({}))
    expect(bCalls).toHaveBeenCalledTimes(1) // 未传 dt：缓存命中如旧
    expect(ageOf((await executeGraph(nodes, edges, makeOpts({}))).results.get('b').OUT)).toBe(0)

    const runWithDt = (dt: number) => executeGraph(nodes, edges, makeOpts({ dt }))
    const r1 = await runWithDt(DT)
    const r2 = await runWithDt(DT)
    expect(ageOf(r1.results.get('b').OUT)).toBe(DT)
    expect(JSON.stringify(r1.results.get('b'))).toBe(JSON.stringify(r2.results.get('b')))
    const r3 = await runWithDt(0.5)
    expect(ageOf(r3.results.get('b').OUT)).toBe(0.5)
  })
})
