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

import { executeGraph, collectInputs, carrierOfInputs } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute, writeAttribute } from './core-data-carrier.ts'
import { NodeCookCache } from './node-cook-cache.ts'

function geo(tag: string) {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: { detail: { 0: { tag } }, point: { 0: { P: [0, 0, 0] } } },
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

describe('collectInputs / carrierOfInputs 识别载体', () => {
  it('识别边输入载体：保留载体值本身且老输入键集合不变', () => {
    const c = geo('edge')
    const inputs = collectInputs(
      node('b'),
      [edge('a', 'b')],
      new Map([['a', { OUT: c }]]),
      null,
    )
    expect(isDataCarrier(c)).toBe(true)
    expect(Object.keys(inputs)).toEqual(['IN'])
    expect(inputs.IN).toBe(c)
    expect(inputs.__carrier__).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(carrierOfInputs(inputs)).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(readAttribute(c, 'point', 0, 'P')).toEqual({ value: [0, 0, 0], foundAt: 'point' })
  })

  it('识别 seeds 注入的载体，且 seeds 覆盖同端口的边值', () => {
    const c = geo('seed')
    const inputs = collectInputs(node('b'), [], new Map(), { IN: c })
    expect(Object.keys(inputs)).toEqual(['IN'])
    expect(inputs.IN).toBe(c)
    expect(carrierOfInputs(inputs)).toEqual({ byPort: { IN: [c] }, carriers: [c] })

    const overridden = collectInputs(
      node('b'),
      [edge('a', 'b')],
      new Map([['a', { OUT: 'legacy' }]]),
      { IN: c },
    )
    expect(overridden.IN).toBe(c)
    expect(carrierOfInputs(overridden)).toEqual({ byPort: { IN: [c] }, carriers: [c] })
  })

  it('多源混合（载体 + 老值）不破坏单值→数组展平语义', () => {
    const c = geo('mixed')
    const inputs = collectInputs(
      node('b'),
      [edge('a1', 'b'), edge('a2', 'b'), edge('a3', 'b')],
      new Map([['a1', { OUT: c }], ['a2', { OUT: 'legacy' }], ['a3', { OUT: 42 }]]),
      null,
    )
    expect(Object.keys(inputs)).toEqual(['IN'])
    expect(inputs.IN).toEqual([c, 'legacy', 42])
    expect(carrierOfInputs(inputs)).toEqual({ byPort: { IN: [c] }, carriers: [c] })
  })

  it('多源全为载体时按同一展平规则收集全部载体', () => {
    const c1 = geo('c1')
    const c2 = geo('c2')
    const inputs = collectInputs(
      node('b'),
      [edge('a1', 'b'), edge('a2', 'b')],
      new Map([['a1', { OUT: c1 }], ['a2', { OUT: c2 }]]),
      null,
    )
    expect(inputs.IN).toEqual([c1, c2])
    expect(carrierOfInputs(inputs)).toEqual({ byPort: { IN: [c1, c2] }, carriers: [c1, c2] })
  })

  it('executeGraph 边输入/边输出全程保留载体身份供 P2 消费', async () => {
    const c = geo('flow')
    let seen: any = null
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b'), node('d', 'd')],
      [edge('a', 'b'), edge('b', 'd')],
      {
        executors: {
          a: async () => ({ OUT: c }),
          b: async (inputs: Record<string, unknown>) => {
            seen = { keys: Object.keys(inputs), inputs, view: carrierOfInputs(inputs) }
            writeAttribute(inputs.IN as any, 'detail', 0, 'visited', true)
            return { OUT: inputs.IN }
          },
          d: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        },
      },
    )
    expect(seen.keys).toEqual(['IN'])
    expect(seen.inputs.IN).toBe(c)
    expect(seen.view).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(result.results.get('d')).toEqual({ OUT: c })
    expect(readAttribute(c, 'detail', 0, 'visited')).toEqual({ value: true, foundAt: 'detail' })
  })

  it('executeGraph 的 inputSeeds 载体注入同样被识别', async () => {
    const c = geo('graph-seed')
    let seen: any = null
    const result = await executeGraph(
      [node('b', 'b')],
      [],
      {
        inputSeeds: { b: { IN: c } },
        executors: {
          b: async (inputs: Record<string, unknown>) => {
            seen = { keys: Object.keys(inputs), inputs, view: carrierOfInputs(inputs) }
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(seen.keys).toEqual(['IN'])
    expect(seen.inputs.IN).toBe(c)
    expect(seen.view).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(result.results.get('b')).toEqual({ OUT: c })
  })

  it('carrierOfInputs 对半截标记和老输入返回 null', () => {
    expect(carrierOfInputs({ IN: 'plain', OTHER: 7 })).toBeNull()
    expect(carrierOfInputs({ __carrier__: 'aziya.geo.v1', IN: 'plain' })).toBeNull()
    expect(carrierOfInputs({ IN: { __carrier__: 'aziya.geo.v1' } })).toBeNull()
    expect(carrierOfInputs({ IN: [1, { __carrier__: 'other', levels: {} }] })).toBeNull()
    expect(carrierOfInputs(null)).toBeNull()
  })
})

describe('无 __carrier__ 的老输入逐字节不变', () => {
  it('collectInputs 单源/多源/种子结果与原路一致且无额外属性', () => {
    const single = collectInputs(node('b'), [edge('a', 'b')], new Map([['a', { OUT: 'v' }]]), null)
    expect(Object.keys(single)).toEqual(['IN'])
    expect(Object.getOwnPropertyNames(single)).toEqual(['IN'])
    expect(JSON.stringify(single)).toBe('{"IN":"v"}')
    expect(carrierOfInputs(single)).toBeNull()

    const multi = collectInputs(
      node('b'),
      [edge('a1', 'b'), edge('a2', 'b'), edge('a3', 'b')],
      new Map([['a1', { OUT: 'v1' }], ['a2', { OUT: [2, 3] }], ['a3', { OUT: 'v3' }]]),
      { EXTRA: 9 },
    )
    expect(Object.getOwnPropertyNames(multi)).toEqual(['IN', 'EXTRA'])
    expect(JSON.stringify(multi)).toBe('{"IN":["v1",2,3,"v3"],"EXTRA":9}')
    expect(carrierOfInputs(multi)).toBeNull()
  })

  it('executeGraph 老执行器收到的 inputs 键集合与内容逐字节一致', async () => {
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
      [node('a1', 'a'), node('a2', 'a'), node('b', 'b')],
      [edge('a1', 'b'), edge('a2', 'b')],
      {
        inputSeeds: { b: { SEED: { k: 1 } } },
        executors: {
          a: async (_inputs: unknown, _widgets: unknown, ctx: any) => ({ OUT: ctx.nodeId === 'a1' ? 'x' : [1, 2] }),
          b: executor,
        },
      },
    )
    expect(received).toEqual([{ keys: ['IN', 'SEED'], names: ['IN', 'SEED'], json: '{"IN":["x",1,2],"SEED":{"k":1}}' }])
    expect(result.results.get('b')).toEqual({ OUT: ['x', 1, 2] })
    expect(JSON.stringify(result.results.get('b'))).toBe('{"OUT":["x",1,2]}')
  })
})

// T2 RED 证据：.scratch/verify-aziya/091319-T2-red/red.log（目标断言 expected false to be true）
// 当前行为特征化：对话输入尚未映射成 aziya.geo.v1 的 point 属性；T7 接线后需强化为消费断言
// readAttribute(seen[0].view.carriers[0], 'point', 0, 'prompt') === dialogue
describe('对话输入 → point 属性 → 引擎消费（T2 特征化 / T7 接线后需强化）', () => {
  it('对话输入按裸字符串过 cook 链；point 属性载体在当前引擎链路中可被识别与读取', async () => {
    const dialogue = '把火焰调成红色'
    mocks.defs.chat = { cacheable: true, timeDependent: false, input: { required: {}, optional: {} }, output_name: ['OUT'] }
    mocks.defs.cook = { cacheable: true, timeDependent: false, input: { required: {}, optional: {} }, output_name: ['OUT'] }
    const cookCache = new NodeCookCache()
    const seen: any[] = []
    const graphNodes = [node('chat', 'chat'), node('cook', 'cook')]
    const graphEdges = [edge('chat', 'cook')]
    const opts = {
      // 当前运行口（inputSeedsForRun）把对话输入经 inputSeeds 投递为 { INPUT: 字符串 }
      inputSeeds: { chat: { INPUT: dialogue } },
      cookCache,
      executors: {
        chat: async (inputs: Record<string, unknown>) => ({ OUT: inputs.INPUT }),
        cook: async (inputs: Record<string, unknown>) => {
          seen.push({ keys: Object.keys(inputs), view: carrierOfInputs(inputs) })
          return { OUT: inputs.INPUT }
        },
      },
    }
    const first = await executeGraph(graphNodes, graphEdges, opts)
    expect(first.errors).toEqual([])
    expect(seen[0].keys).toEqual(['IN'])
    expect(seen[0].view).toBeNull()
    await executeGraph(graphNodes, graphEdges, opts)
    expect(seen.length).toBe(1) // 重跑命中 cook 缓存，不重复执行

    // 当前已支持的 point 属性识别正向断言：载体入边后 collectInputs / carrierOfInputs / cook 链保留并可读取
    const c = geo('dialogue-point')
    writeAttribute(c, 'point', 0, 'prompt', dialogue)
    expect(readAttribute(c, 'point', 0, 'prompt')).toEqual({ value: dialogue, foundAt: 'point' })
    const cInputs = collectInputs(node('cook'), graphEdges, new Map([['chat', { OUT: c }]]), null)
    expect(cInputs.IN).toBe(c)
    expect(carrierOfInputs(cInputs)).toEqual({ byPort: { IN: [c] }, carriers: [c] })

    const carrierSeen: any[] = []
    const carrierCache = new NodeCookCache()
    await executeGraph(graphNodes, graphEdges, {
      inputSeeds: { chat: { IN: c } },
      cookCache: carrierCache,
      executors: {
        chat: async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }),
        cook: async (inputs: Record<string, unknown>) => {
          carrierSeen.push({ keys: Object.keys(inputs), view: carrierOfInputs(inputs) })
          return { OUT: inputs.IN }
        },
      },
    })
    expect(carrierSeen[0].keys).toEqual(['IN'])
    expect(carrierSeen[0].view).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(readAttribute(carrierSeen[0].view.carriers[0], 'point', 0, 'prompt'))
      .toEqual({ value: dialogue, foundAt: 'point' })
  })
})
