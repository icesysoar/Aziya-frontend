import { describe, expect, it } from 'vitest'
import { DEFAULT_NETWORK_CONTEXT, adaptNodeDefinition } from './node-runtime-contract.ts'
import { NodeCookCache, cacheKeyFor, cloneOutputs, stableFingerprint } from './node-cook-cache.ts'

function definition(cacheable = true, timeDependent = false) {
  return adaptNodeDefinition('pure/node', {
    cacheable,
    timeDependent,
    input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} },
    output_name: ['OUT'],
    input_port_types: { IN: 'DATA' },
    output_port_types: { OUT: 'DATA' },
  })
}

function key(overrides: Record<string, unknown> = {}): string {
  const value = cacheKeyFor({
    namespace: 'graph',
    nodeId: 'a',
    nodeType: 'pure/node',
    context: DEFAULT_NETWORK_CONTEXT,
    definition: definition(),
    parameters: { value: 1 },
    inputs: { IN: 'x' },
    scope: 'wf:page',
    ...overrides,
  })
  if (!value) throw new Error('expected a cache key')
  return value
}

describe('node cook cache', () => {
  it('fingerprints plain data stably and rejects cyclic or executable values', () => {
    expect(stableFingerprint({ b: 2, a: [1, 'x'] })).toBe(stableFingerprint({ a: [1, 'x'], b: 2 }))
    expect(stableFingerprint([1, 2])).not.toBe(stableFingerprint([2, 1]))
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(stableFingerprint(cyclic)).toBeNull()
    expect(stableFingerprint({ fn: () => 1 })).toBeNull()
  })

  it('clones cached outputs so downstream mutation cannot corrupt the cache', () => {
    const source = { OUT: { list: [1, 2] } }
    const cloned = cloneOutputs(source)
    expect(cloned).toEqual(source)
    expect(cloned).not.toBe(source)
    ;(cloned!.OUT as { list: number[] }).list.push(3)
    expect(source.OUT.list).toEqual([1, 2])
  })

  it('changes the key when parameters, inputs, definition, subgraph or scope change', () => {
    const base = key()
    expect(base).not.toBeNull()
    expect(key({ parameters: { value: 2 } })).not.toBe(base)
    expect(key({ inputs: { IN: 'y' } })).not.toBe(base)
    expect(key({ definition: definition(true, true) })).not.toBe(base)
    expect(key({ subgraph: { nodes: [] } })).not.toBe(base)
    expect(key({ scope: 'wf:other' })).not.toBe(base)
  })

  it('keeps node revision across key changes and evicts the old key', () => {
    const cache = new NodeCookCache()
    const firstKey = key()!
    const first = cache.commit(firstKey, 'graph', 'a', { OUT: 1 }, 3)!
    const secondKey = key({ parameters: { value: 2 } })!
    const second = cache.commit(secondKey, 'graph', 'a', { OUT: 2 }, 4)!
    expect(first).toMatchObject({ revision: 1, cookCount: 1 })
    expect(second).toMatchObject({ revision: 2, cookCount: 2 })
    expect(cache.get(firstKey)).toBeUndefined()
    expect(cache.get(secondKey)).toEqual(second)
  })

  it('invalidates a node and all data descendants only in the same namespace', () => {
    const cache = new NodeCookCache()
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'a', target: 'ignored', targetHandle: 'widget:value' },
    ]
    for (const namespace of ['graph', 'other']) {
      for (const nodeId of ['a', 'b', 'c', 'ignored']) {
        cache.commit(key({ namespace, nodeId }), namespace, nodeId, { OUT: nodeId }, 1)
      }
    }
    cache.invalidate('a', edges, 'graph')
    expect(cache.get(key({ namespace: 'graph', nodeId: 'a' }))).toBeUndefined()
    expect(cache.get(key({ namespace: 'graph', nodeId: 'b' }))).toBeUndefined()
    expect(cache.get(key({ namespace: 'graph', nodeId: 'c' }))).toBeUndefined()
    expect(cache.get(key({ namespace: 'graph', nodeId: 'ignored' }))).toBeDefined()
    expect(cache.get(key({ namespace: 'other', nodeId: 'a' }))).toBeDefined()
  })
})
