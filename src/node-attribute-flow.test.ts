import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
}))
vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: false, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({ nodeRegistry: { getNodeExecutor: () => null } }))
vi.mock('./node-executors.ts', () => ({ NODE_EXECUTORS: {} }))
vi.mock('./core-engine-network.ts', () => ({ streamLlm: vi.fn(), abortOnError: () => {} }))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({ kindOfError: () => ({ errorKind: 'unknown' }) }))

import { executeGraph } from './core-execution-engine.ts'
import { NodeCookCache } from './node-cook-cache.ts'

function node(id: string, type: string) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} } as Record<string, unknown> }
}
const edge = { id: 'a->b', source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' }

beforeEach(() => {
  mocks.defs.up = { name: 'up', cacheable: true, port_attributes: { OUT: { color: 'STRING', speed: 'NUMBER' } } }
  mocks.defs.down = { name: 'down', cacheable: true, input_attributes: { IN: ['color'] } }
})

describe('引擎最小链路：两节点属性投影', () => {
  it('下游执行器只收到 color（speed 被投影掉）', async () => {
    let seen: unknown = null
    const r = await executeGraph([node('a', 'up'), node('b', 'down')], [edge], {
      executors: {
        up: async () => ({ OUT: { color: 'red', speed: 1 } }),
        down: async (inputs: Record<string, unknown>) => { seen = inputs.IN; return { OUTPUT: inputs.IN } },
      },
      cache: false,
    })
    expect(r.errors).toEqual([])
    expect(seen).toEqual({ color: 'red' })
  })

  it('改了没消费的 speed，下游缓存命中（执行次数不增）', async () => {
    let speed = 1
    let downRuns = 0
    const cookCache = new NodeCookCache()
    const opts = () => ({
      executors: {
        up: async () => ({ OUT: { color: 'red', speed } }),
        down: async (inputs: Record<string, unknown>) => { downRuns++; return { OUTPUT: inputs.IN } },
      },
      cookCache,
    })
    await executeGraph([node('a', 'up'), node('b', 'down')], [edge], opts())
    expect(downRuns).toBe(1)
    speed = 999 // 只改没消费的字段
    await executeGraph([node('a', 'up'), node('b', 'down')], [edge], opts())
    expect(downRuns).toBe(1) // 下游命中缓存，没重跑
  })

  it('字段名写错：errors 带人话，指向端口与可用字段', async () => {
    mocks.defs.down = { name: 'down', input_attributes: { IN: ['colour'] } }
    const r = await executeGraph([node('a', 'up'), node('b', 'down')], [edge], {
      executors: { up: async () => ({ OUT: { color: 'red', speed: 1 } }), down: async () => ({ OUTPUT: 1 }) },
      cache: false,
    })
    expect(r.errors.length).toBe(1)
    expect(r.errors[0].error).toContain('colour')
    expect(r.errors[0].error).toContain('color')
  })

  it('旧节点（无声明）完全不变：整包透传', async () => {
    mocks.defs.down = { name: 'down' }
    let seen: unknown = null
    await executeGraph([node('a', 'up'), node('b', 'down')], [edge], {
      executors: {
        up: async () => ({ OUT: { color: 'red', speed: 1 } }),
        down: async (inputs: Record<string, unknown>) => { seen = inputs.IN; return { OUTPUT: inputs.IN } },
      },
      cache: false,
    })
    expect(seen).toEqual({ color: 'red', speed: 1 })
  })
})
