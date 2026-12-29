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

import { executeGraph, topologicalSort } from './core-execution-engine.ts'
import { NodeCookCache } from './node-cook-cache.ts'
import { createSimulationClock } from './core-simulation-clock.ts'

function node(id: string, type = 'test', data: Record<string, unknown> = {}): { id: string; type: string; position: { x: number; y: number }; data: Record<string, any> } {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } as Record<string, any> }
}

function edge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('executeGraph baseline semantics', () => {
  it('keeps Kahn order stable by node array order and detects cycles', () => {
    const nodes = [node('c'), node('a'), node('b')]
    const edges = [edge('a', 'c'), edge('b', 'c')]
    expect(topologicalSort(nodes, edges)).toEqual({ order: ['a', 'b', 'c'], cycle: [] })
    expect(topologicalSort(nodes, [...edges, edge('c', 'a')]).cycle.sort()).toEqual(['a', 'c'])
  })

  it('passes upstream outputs and widget values to legacy executors', async () => {
    const seen: unknown[] = []
    const executors = {
      a: async (_inputs: unknown, widgets: Record<string, unknown>) => ({ OUT: widgets.value }),
      b: async (inputs: Record<string, unknown>) => {
        seen.push(inputs.IN)
        return { OUT: inputs.IN }
      },
    }
    const result = await executeGraph(
      [node('a', 'a', { widgetValues: { value: 7 } }), node('b', 'b')],
      [edge('a', 'b')],
      { executors },
    )
    expect(result.results.get('b')).toEqual({ OUT: 7 })
    expect(seen).toEqual([7])
  })

  it('runs only the target and its full ancestor closure', async () => {
    const calls: string[] = []
    const executors = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, async () => {
      calls.push(id)
      return { OUT: id }
    }]))
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b'), node('c', 'c'), node('d', 'd')],
      [edge('a', 'b'), edge('b', 'c'), edge('a', 'd')],
      { executors, targetIds: ['c'] },
    )
    expect(result.order).toEqual(['a', 'b', 'c'])
    expect(calls).toEqual(['a', 'b', 'c'])
  })

  it('splices bypassed nodes and does not execute them', async () => {
    const bypassed = vi.fn(async () => ({ OUT: 'wrong' }))
    const downstream = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }))
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b', { bypass: true }), node('c', 'c')],
      [edge('a', 'b'), edge('b', 'c')],
      { executors: { a: async () => ({ OUT: 'right' }), b: bypassed, c: downstream } },
    )
    expect(bypassed).not.toHaveBeenCalled()
    expect(downstream).toHaveBeenCalledWith({ IN: 'right' }, {}, expect.any(Object))
    expect(result.bypassed).toEqual(['b'])
    expect(result.results.get('c')).toEqual({ OUT: 'right' })
  })

  it('removes muted nodes and their edges without splicing a replacement', async () => {
    const muted = vi.fn(async () => ({ OUT: 'wrong' }))
    const downstream = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: Object.keys(inputs) }))
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b', { muted: true }), node('c', 'c')],
      [edge('a', 'b'), edge('b', 'c')],
      { executors: { a: async () => ({ OUT: 'right' }), b: muted, c: downstream } },
    )
    expect(muted).not.toHaveBeenCalled()
    expect(downstream).toHaveBeenCalledWith({}, {}, expect.any(Object))
    expect(result.results.get('c')).toEqual({ OUT: [] })
  })

  it('returns frozen snapshots without invoking the executor', async () => {
    const executor = vi.fn(async () => ({ OUT: 'fresh' }))
    const result = await executeGraph(
      [node('a', 'a', { frozen: true, frozenResults: { OUT: 'snapshot' } })],
      [],
      { executors: { a: executor } },
    )
    expect(executor).not.toHaveBeenCalled()
    expect(result.results.get('a')).toEqual({ OUT: 'snapshot' })
  })

  it('recursively executes subgraphs through the same engine', async () => {
    const inner = node('inner', 'inner')
    const outer = node('outer', 'container', {
      subgraph: {
        inputs: [],
        outputs: [{ id: 'OUT', name: 'OUT', from: { kind: 'port', nodeId: 'inner', handle: 'OUT' } }],
        nodes: [inner],
        links: [],
      },
    })
    const result = await executeGraph([outer], [], {
      executors: { inner: async () => ({ OUT: 'inner-value' }) },
    })
    expect(result.results.get('outer')).toEqual({ OUT: 'inner-value' })
  })

  it('exposes a runtime snapshot while preserving legacy executor arguments', async () => {
    mocks.defs.runtime = {
      input: { required: {}, optional: { label: ['STRING', { default: 'default' }] } },
      output_name: ['OUT'],
      output_port_types: { OUT: 'STRING' },
    }
    let seen: any
    const result = await executeGraph(
      [node('a', 'runtime', { widgetValues: { label: 'custom' } })],
      [],
      {
        executors: {
          runtime: async (inputs: Record<string, unknown>, widgets: Record<string, unknown>, ctx: any) => {
            seen = { inputs, widgets, runtime: ctx.runtime }
            return { OUT: widgets.label }
          },
        },
      },
    )
    expect(seen.inputs).toEqual({})
    expect(seen.widgets).toEqual({ label: 'custom' })
    expect(seen.runtime.context.id).toBe('dag')
    expect(seen.runtime.definition.type).toBe('runtime')
    expect(seen.runtime.parameters).toEqual({ label: 'custom' })
    expect(seen.runtime.evaluation).toMatchObject({ status: 'done', cookCount: 1, outputs: { OUT: 'custom' } })
    expect(result.results.get('a')).toEqual({ OUT: 'custom' })
  })

  it('enforces required pure-data inputs before calling the executor', async () => {
    mocks.defs.required = {
      input: { required: { IN: ['DATA', { widget_type: 'none' }] } },
      input_port_types: { IN: 'DATA' },
      output_port_types: { OUT: 'DATA' },
    }
    const executor = vi.fn(async () => ({ OUT: 'wrong' }))
    const result = await executeGraph([node('a', 'required')], [], { executors: { required: executor } })
    expect(executor).not.toHaveBeenCalled()
    expect(result.errors[0]).toMatchObject({ nodeId: 'a', reason: 'required-input-unwired', port: 'IN' })
  })

  it('stops downstream execution after a hard error', async () => {
    const downstream = vi.fn(async () => ({ OUT: 'wrong' }))
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b')],
      [edge('a', 'b')],
      { executors: { a: async () => { throw new Error('boom') }, b: downstream } },
    )
    expect(downstream).not.toHaveBeenCalled()
    expect(result.errors).toHaveLength(1)
    expect(result.results.get('a')).toEqual({})
    expect(result.results.has('b')).toBe(false)
  })

  it('expands fanout inputs element by element', async () => {
    const downstream = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }))
    const result = await executeGraph(
      [node('a', 'a'), node('b', 'b')],
      [edge('a', 'b')],
      {
        executors: {
          a: async () => ({ OUT: [1, 2], __fanout: [1, 2] }),
          b: downstream,
        },
      },
    )
    expect(downstream).toHaveBeenCalledTimes(2)
    expect(downstream.mock.calls.map((call) => call[0].IN)).toEqual([1, 2])
    expect(result.results.get('b')).toEqual({ OUT: 2 })
  })
})

describe('executeGraph frame pass-through (T4)', () => {
  it('passes opts.frame into every executor ctx and leaves it undefined when omitted', async () => {
    const seen: Array<number | undefined> = []
    const executors = {
      a: async (_inputs: Record<string, unknown>, _widgets: Record<string, unknown>, ctx: any) => {
        seen.push(ctx.frame)
        return { OUT: 1 }
      },
    }
    await executeGraph([node('a', 'a')], [], { executors })
    expect(seen).toEqual([undefined])

    const clock = createSimulationClock({ fps: 24 })
    clock.advance(10)
    await executeGraph([node('a', 'a')], [], { executors, frame: clock.frame })
    expect(seen).toEqual([undefined, 10])
    expect(clock.frame).toBe(10)
  })

  it('passes the current clock frame into subgraph inner nodes', async () => {
    const clock = createSimulationClock({ fps: 30 })
    clock.advance(7)
    const seen: unknown[] = []
    const inner = node('inner', 'inner')
    const outer = node('outer', 'container', {
      subgraph: {
        inputs: [],
        outputs: [{ id: 'OUT', name: 'OUT', from: { kind: 'port', nodeId: 'inner', handle: 'OUT' } }],
        nodes: [inner],
        links: [],
      },
    })
    await executeGraph([outer], [], {
      frame: clock.frame,
      executors: {
        inner: async (_inputs: Record<string, unknown>, _widgets: Record<string, unknown>, ctx: any) => {
          seen.push(ctx.frame)
          return { OUT: 'inner-value' }
        },
      },
    })
    expect(seen).toEqual([7])
  })
})

describe('executeGraph incremental cooking', () => {
  function sourceDef(cacheable = true, timeDependent = false) {
    mocks.defs.source = {
      cacheable,
      timeDependent,
      input: { required: {}, optional: { value: ['NUMBER', { default: 0 }] } },
      output_name: ['OUT'],
      output_port_types: { OUT: 'NUMBER' },
    }
  }

  function pureDef(type: string, cacheable = true, timeDependent = false) {
    mocks.defs[type] = {
      cacheable,
      timeDependent,
      input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} },
      output_name: ['OUT'],
      input_port_types: { IN: 'DATA' },
      output_port_types: { OUT: 'DATA' },
    }
    return type
  }

  it('reuses a pure node result on an unchanged second run', async () => {
    sourceDef()
    const executor = vi.fn(async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => ({ OUT: Number(widgets.value) * 2 }))
    const nodes = [node('a', 'source', { widgetValues: { value: 2 } })]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    const second = await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(1)
    expect(second.results.get('a')).toEqual({ OUT: 4 })
    expect(second.logs.some((line) => line.includes('缓存命中'))).toBe(true)
  })

  it('recooks a changed node and its descendants but keeps an unrelated branch cached', async () => {
    sourceDef()
    pureDef('pure-b')
    pureDef('pure-c')
    pureDef('pure-d')
    mocks.defs['pure-d'] = { ...(mocks.defs.source as Record<string, unknown>) }
    const a = vi.fn(async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => ({ OUT: Number(widgets.value) }))
    const b = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: Number(inputs.IN) + 1 }))
    const c = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: Number(inputs.IN) + 1 }))
    const d = vi.fn(async () => ({ OUT: 99 }))
    const nodes = [
      node('a', 'source', { widgetValues: { value: 1 } }),
      node('b', 'pure-b'),
      node('c', 'pure-c'),
      node('d', 'pure-d'),
    ]
    const edges = [edge('a', 'b'), edge('b', 'c')]
    const executors = { source: a, 'pure-b': b, 'pure-c': c, 'pure-d': d }
    const cookCache = new NodeCookCache()
    const first = await executeGraph(nodes, edges, { executors, cookCache })
    expect(first.results.get('b')).toEqual({ OUT: 2 })
    nodes[0].data.widgetValues.value = 3
    const second = await executeGraph(nodes, edges, { executors, cookCache })
    expect(second.results.get('b')).toEqual({ OUT: 4 })
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(2)
    expect(c).toHaveBeenCalledTimes(2)
    expect(d).toHaveBeenCalledTimes(1)
  })

  it('does not cache nodes that did not opt in', async () => {
    sourceDef(false)
    const executor = vi.fn(async () => ({ OUT: 1 }))
    const nodes = [node('a', 'source')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('does not cache time-dependent nodes', async () => {
    sourceDef(true, true)
    const executor = vi.fn(async () => ({ OUT: 1 }))
    const nodes = [node('a', 'source')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('invalidates cached success after a failed recook', async () => {
    sourceDef()
    let calls = 0
    const executor = vi.fn(async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => {
      calls += 1
      if (calls === 2) throw new Error('boom')
      return { OUT: widgets.value }
    })
    const nodes = [node('a', 'source', { widgetValues: { value: 1 } })]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    nodes[0].data.widgetValues.value = 2
    const failed = await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(failed.errors).toHaveLength(1)
    nodes[0].data.widgetValues.value = 1
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(3)
  })

  it('invalidates cached success after an aborted recook', async () => {
    sourceDef()
    const controller = new AbortController()
    let calls = 0
    const executor = vi.fn(async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => {
      calls += 1
      if (calls === 2) {
        controller.abort()
        const error = new Error('stopped')
        error.name = 'AbortError'
        throw error
      }
      return { OUT: widgets.value }
    })
    const nodes = [node('a', 'source', { widgetValues: { value: 1 } })]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    nodes[0].data.widgetValues.value = 2
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache, signal: controller.signal })
    nodes[0].data.widgetValues.value = 1
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(3)
  })

  it('does not reuse an old cache entry after freezing and unfreezing', async () => {
    sourceDef()
    const executor = vi.fn(async () => ({ OUT: 'fresh' }))
    const nodes = [node('a', 'source')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    nodes[0].data.frozen = true
    nodes[0].data.frozenResults = { OUT: 'snapshot' }
    const frozen = await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(frozen.results.get('a')).toEqual({ OUT: 'snapshot' })
    delete nodes[0].data.frozen
    delete nodes[0].data.frozenResults
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('caches pure nodes inside a subgraph without caching the container itself', async () => {
    sourceDef()
    const inner = node('inner', 'source', { widgetValues: { value: 5 } })
    const outer = node('outer', 'container', {
      subgraph: {
        inputs: [],
        outputs: [{ id: 'OUT', name: 'OUT', from: { kind: 'port', nodeId: 'inner', handle: 'OUT' } }],
        nodes: [inner],
        links: [],
      },
    })
    const executor = vi.fn(async () => ({ OUT: 10 }))
    const cookCache = new NodeCookCache()
    await executeGraph([outer], [], { executors: { source: executor }, cookCache })
    const second = await executeGraph([outer], [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(1)
    expect(second.results.get('outer')).toEqual({ OUT: 10 })
  })

  it('invalidates a muted node so unmuting it recooks instead of reviving stale output', async () => {
    sourceDef()
    pureDef('pure')
    const a = vi.fn(async () => ({ OUT: 1 }))
    const b = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: Number(inputs.IN) + 1 }))
    const nodes = [node('a', 'source'), node('b', 'pure')]
    const edges = [edge('a', 'b')]
    const executors = { source: a, pure: b }
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, edges, { executors, cookCache })
    nodes[1].data.muted = true
    const muted = await executeGraph(nodes, edges, { executors, cookCache })
    expect(muted.results.has('b')).toBe(false)
    delete nodes[1].data.muted
    const restored = await executeGraph(nodes, edges, { executors, cookCache })
    expect(restored.results.get('b')).toEqual({ OUT: 2 })
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('keeps all fanout variants cached across runs', async () => {
    sourceDef(false)
    pureDef('pure')
    const source = vi.fn(async () => ({ OUT: [1, 2], __fanout: [1, 2] }))
    const pure = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }))
    const nodes = [node('a', 'source'), node('b', 'pure')]
    const edges = [edge('a', 'b')]
    const executors = { source, pure }
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, edges, { executors, cookCache })
    await executeGraph(nodes, edges, { executors, cookCache })
    expect(source).toHaveBeenCalledTimes(2)
    expect(pure).toHaveBeenCalledTimes(2)
  })

  it('supports disabling the cache for one run', async () => {
    sourceDef()
    const executor = vi.fn(async () => ({ OUT: 1 }))
    const nodes = [node('a', 'source')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache, cache: false })
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache, cache: false })
    expect(executor).toHaveBeenCalledTimes(2)
  })

  it('does not cache unserializable outputs', async () => {
    sourceDef()
    const executor = vi.fn(async () => ({ OUT: () => 1 }))
    const nodes = [node('a', 'source')]
    const cookCache = new NodeCookCache()
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    await executeGraph(nodes, [], { executors: { source: executor }, cookCache })
    expect(executor).toHaveBeenCalledTimes(2)
  })
})

describe('executeGraph parameter expressions', () => {
  it('resolves data.expressions from other node widget values', async () => {
    const a = node('a', 'expr-source', { widgetValues: { x: 10 } })
    const b = node('b', 'expr-target', { widgetValues: { x: 0 }, expressions: { x: "ch('a/x') * 2" } })
    const executors = {
      'expr-source': async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => ({ OUT: widgets.x }),
      'expr-target': async (_inputs: Record<string, unknown>, widgets: Record<string, unknown>) => ({ OUT: widgets.x }),
    }
    const result = await executeGraph([a, b], [edge('a', 'b')], { executors })
    expect(result.results.get('b')).toEqual({ OUT: 20 })
  })

  it('reports expression errors as node errors and stops downstream', async () => {
    const a = node('a', 'expr-source', { widgetValues: { x: 1 } })
    const b = node('b', 'expr-target', { expressions: { x: "ch('missing/x')" } })
    const c = node('c', 'expr-target', { expressions: { x: "ch('b/x') + 1" } })
    const downstream = vi.fn(async () => ({ OUT: 1 }))
    const result = await executeGraph(
      [a, b, c],
      [edge('a', 'b'), edge('b', 'c')],
      { executors: { 'expr-source': async () => ({ OUT: 1 }), 'expr-target': downstream } },
    )
    expect(result.errors.length).toBeGreaterThanOrEqual(1)
    expect(result.errors.some((e) => e.nodeId === 'b' && String(e.error).includes('找不到节点'))).toBe(true)
    expect(downstream).toHaveBeenCalledTimes(0)
  })

  it('reports circular expression references as node errors', async () => {
    const a = node('a', 'expr-a', { expressions: { x: "ch('b/x')" } })
    const b = node('b', 'expr-b', { expressions: { x: "ch('a/x')" } })
    const result = await executeGraph(
      [a, b],
      [edge('a', 'b')],
      { executors: { 'expr-a': async () => ({ OUT: 1 }), 'expr-b': async () => ({ OUT: 1 }) } },
    )
    expect(result.errors.length).toBeGreaterThanOrEqual(1)
    expect(result.errors.some((e) => e.nodeId === 'a' && String(e.error).includes('循环引用'))).toBe(true)
  })

  it('reports runtime status through onNodeRuntime for cache hits', async () => {
    mocks.defs['expr-source'] = {
      cacheable: true,
      input: { required: {}, optional: {} },
      output_name: ['OUT'],
      output_port_types: { OUT: 'NUMBER' },
    }
    const a = node('a', 'expr-source', { widgetValues: { x: 1 } })
    const executors = {
      'expr-source': vi.fn(async () => ({ OUT: 1 })),
    }
    const cookCache = new NodeCookCache()
    const seen: any[] = []
    const onNodeRuntime = (id: string, runtime: unknown) => {
      seen.push({ id, runtime })
    }
    await executeGraph([a], [], { executors, cookCache, onNodeRuntime })
    await executeGraph([a], [], { executors, cookCache, onNodeRuntime })
    expect(seen.length).toBe(2)
    expect(seen[0].runtime.evaluation.status).toBe('done')
    expect(seen[1].runtime.evaluation.status).toBe('cached')
    expect(executors['expr-source']).toHaveBeenCalledTimes(1)
  })
})
