// core-execution-engine-frame-cache.test.ts —— D3：timeDependent 节点的帧维度缓存（Houdini 同帧复用、换帧重算）。
// 口径：只有显式传 opts.frame 才启用；未传 frame 的老调用保持「timeDependent 一律不缓存」原行为。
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
  NODE_EXECUTORS: {},
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'
import { NodeCookCache, cacheKeyFor } from './node-cook-cache.ts'
import { adaptNodeDefinition, DEFAULT_NETWORK_CONTEXT } from './node-runtime-contract.ts'

function node(id: string, type: string, data: Record<string, unknown> = {}) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } as Record<string, unknown> }
}

function defOf(timeDependent: boolean) {
  return {
    cacheable: true,
    timeDependent,
    input: { required: {}, optional: {} },
    output_name: ['OUT'],
    output_port_types: { OUT: 'NUMBER' },
  }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('timeDependent 节点帧维度缓存（D3）', () => {
  it('显式传 frame：同帧二次运行命中缓存（执行器只调一次，日志有缓存命中）', async () => {
    mocks.defs['tsrc'] = defOf(true)
    const executor = vi.fn(async (_inputs: Record<string, unknown>, _widgets: Record<string, unknown>, ctx: { frame?: unknown }) => ({ OUT: Number(ctx?.frame ?? -1) }))
    const nodes = [node('a', 'tsrc')]
    const cookCache = new NodeCookCache()
    const first = await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache, frame: 5 })
    const second = await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache, frame: 5 })
    expect(first.results.get('a')).toEqual({ OUT: 5 })
    expect(second.results.get('a')).toEqual({ OUT: 5 })
    expect(executor).toHaveBeenCalledTimes(1)
    expect(second.logs.some((line) => line.includes('缓存命中'))).toBe(true)
  })

  it('换帧号必须重算（不误用上一帧缓存）', async () => {
    mocks.defs['tsrc'] = defOf(true)
    const executor = vi.fn(async (_inputs: Record<string, unknown>, _widgets: Record<string, unknown>, ctx: { frame?: unknown }) => ({ OUT: Number(ctx?.frame ?? -1) }))
    const nodes = [node('a', 'tsrc')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache, frame: 5 })
    const r6 = await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache, frame: 6 })
    expect(r6.results.get('a')).toEqual({ OUT: 6 })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('非时间依赖节点不因 frame 变化失效（frame 不进它们的缓存键）', async () => {
    mocks.defs['static'] = defOf(false)
    const executor = vi.fn(async () => ({ OUT: 42 }))
    const nodes = [node('a', 'static')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { static: executor }, cookCache, frame: 5 })
    await executeGraph(nodes, [], { executors: { static: executor }, cookCache, frame: 6 })
    expect(executor).toHaveBeenCalledTimes(1)
  })

  it('未传 frame 时 timeDependent 保持旧行为：不缓存（两次都执行）', async () => {
    mocks.defs['tsrc'] = defOf(true)
    const executor = vi.fn(async () => ({ OUT: 1 }))
    const nodes = [node('a', 'tsrc')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache })
    await executeGraph(nodes, [], { executors: { tsrc: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('cacheKeyFor：timeDependent 定义按 frame 分键；非时间依赖忽略 frame', () => {
    const mk = (timeDependent: boolean, frame?: unknown) => cacheKeyFor({
      namespace: 'g', nodeId: 'a', nodeType: 'x', context: DEFAULT_NETWORK_CONTEXT,
      definition: adaptNodeDefinition('x', defOf(timeDependent)),
      parameters: {}, inputs: {}, frame,
    }) as string
    expect(mk(true, 1)).not.toBe(mk(true, 2))
    expect(mk(true, 1)).toBe(mk(true, 1))
    expect(mk(false, 1)).toBe(mk(false, 2))
    expect(mk(false, 1)).toBe(mk(false))
  })
})
