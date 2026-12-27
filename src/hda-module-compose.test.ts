// @vitest-environment node
// hda-module-compose.test.ts — T02 chain parse/roundtrip, auto-wire, reorder, remove, compose
import { afterEach, describe, expect, it } from 'vitest'
import {
  chainFromSubgraph,
  composeSubgraph,
  insertModuleAt,
  markAutoProvided,
  removeModule,
  reorderModule,
  subgraphFromChain,
  type ModuleChain,
} from './hda-module-compose.ts'
import { clearModuleSpecs, registerModuleSpec, type ModuleSpec } from './hda-module-spec.ts'
import {
  h6ComposerSubgraph, h6ConversationSubgraph, h6ContextSubgraph, h6SessionListSubgraph,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const spec = (id: string, over: Partial<ModuleSpec> = {}): ModuleSpec => ({
  id,
  kind: 'function',
  title: id,
  inputs: [{ name: 'INPUT', type: 'STRING', required: false }],
  outputs: [{ name: 'OUT', type: 'STRING' }],
  defaults: { value: id },
  ...over,
})

function seedSpecs() {
  registerModuleSpec(spec('mod.a'))
  registerModuleSpec(spec('mod.b'))
  registerModuleSpec(spec('mod.c'))
  registerModuleSpec(spec('mod.multiIn', {
    inputs: [
      { name: 'LEFT', type: 'STRING', required: false },
      { name: 'RIGHT', type: 'STRING', required: false },
    ],
  }))
  registerModuleSpec(spec('mod.multiOut', {
    outputs: [
      { name: 'OUT1', type: 'STRING' },
      { name: 'OUT2', type: 'STRING' },
    ],
  }))
  registerModuleSpec(spec('mod.num', {
    inputs: [{ name: 'INPUT', type: 'NUMBER', required: false }],
    outputs: [{ name: 'OUT', type: 'NUMBER' }],
  }))
}

const node = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  position: { x: 10, y: 20 },
  data: { nodeType: type, widgetValues: { value: id }, ...extra },
})

function linearSubgraph() {
  return {
    id: 'sg1',
    name: '链',
    version: 2,
    inputs: [],
    outputs: [{ id: 'OUT', type: 'STRING' }],
    paramInterface: [{ key: 'value', label: '值' }],
    groups: [{ id: 'g1' }],
    nodes: [node('a', 'mod.a'), node('b', 'mod.b')],
    links: [{
      id: 'l1', source: 'a', target: 'b',
      sourceHandle: 'type:OUT:STRING', targetHandle: 'type:INPUT:STRING',
    }],
  }
}

afterEach(() => clearModuleSpecs())

describe('T02.1 chainFromSubgraph / subgraphFromChain', () => {
  it('1. canonical 4 subgraphs roundtrip with zero differences', () => {
    for (const raw of [h6SessionListSubgraph(), h6ConversationSubgraph(), h6ComposerSubgraph(), h6ContextSubgraph()]) {
      const chain = chainFromSubgraph(raw)
      expect(subgraphFromChain(chain)).toEqual(raw)
    }
  })

  it('2. preserves widgetValues, params and raw node fields on roundtrip', () => {
    const raw = linearSubgraph() as any
    raw.nodes[0].data.extra = { keep: true }
    raw.nodes[1].data.widgetValues = { value: 'custom', flag: false }
    const chain = chainFromSubgraph(raw)
    expect(chain.modules.map((m) => m.id)).toEqual(['a', 'b'])
    expect(chain.modules[1].widgetValues).toEqual({ value: 'custom', flag: false })
    expect(subgraphFromChain(chain)).toEqual(raw)
  })

  it('3. orders nodes topologically even when array is shuffled', () => {
    const raw = linearSubgraph()
    raw.nodes = [node('b', 'mod.b'), node('a', 'mod.a')]
    const chain = chainFromSubgraph(raw)
    expect(chain.modules.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('4. parses autoProvided from node data and option override', () => {
    const raw = linearSubgraph() as any
    raw.nodes[0].data.autoProvided = true
    const parsed = chainFromSubgraph(raw)
    expect(parsed.modules[0].autoProvided).toBe(true)
    expect(parsed.modules[1].autoProvided).toBe(false)
    const all = chainFromSubgraph(raw, { autoProvided: true })
    expect(all.modules.every((m) => m.autoProvided)).toBe(true)
    expect(markAutoProvided(parsed).modules.every((m) => m.autoProvided)).toBe(true)
  })

  it('5. reads appearanceId from subgraph or options', () => {
    const raw = linearSubgraph() as Record<string, unknown>
    raw.appearanceId = 'appearance:workbuddy'
    expect(chainFromSubgraph(raw).appearanceId).toBe('appearance:workbuddy')
    expect(chainFromSubgraph(linearSubgraph(), { appearanceId: 'fifth' }).appearanceId).toBe('fifth')
  })
})

describe('T02.2 insert / reorder / remove auto-wiring', () => {
  it('6. insert at end auto-connects previous and marks autoProvided', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const r = insertModuleAt(chain, 'mod.c', 2)
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'b', 'mod.c'])
    expect(r.modules[2].autoProvided).toBe(true)
    const links = r.links.map((l) => [l.source, l.target, l.sourceHandle, l.targetHandle])
    expect(links).toEqual([
      ['a', 'b', 'type:OUT:STRING', 'type:INPUT:STRING'],
      ['b', 'mod.c', 'type:OUT:STRING', 'type:INPUT:STRING'],
    ])
    expect(composeSubgraph(r).issues).toEqual([])
  })

  it('7. insert in middle reconnects both neighbours', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const r = insertModuleAt(chain, 'mod.c', 1)
    expect(r.ok).toBe(true)
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'mod.c', 'b'])
    expect(r.links.map((l) => [l.source, l.target])).toEqual([['a', 'mod.c'], ['mod.c', 'b']])
    expect(composeSubgraph(r).ok).toBe(true)
  })

  it('8. insert into empty chain creates standalone module', () => {
    seedSpecs()
    const empty = chainFromSubgraph({ nodes: [], links: [] })
    const r = insertModuleAt(empty, 'mod.a', 0)
    expect(r.ok).toBe(true)
    expect(r.modules).toHaveLength(1)
    expect(r.links).toEqual([])
    expect(subgraphFromChain(r).nodes).toHaveLength(1)
  })

  it('9. ambiguous handles stop and list every handle', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const r = insertModuleAt(chain, 'mod.multiIn', 1)
    expect(r.ok).toBe(false)
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'b'])
    expect(r.links).toEqual(chain.links)
    const msg = r.issues.join(';')
    expect(msg).toContain('ambiguous-handle:a->mod.multiIn')
    expect(msg).toContain('type:OUT:STRING->type:LEFT:STRING')
    expect(msg).toContain('type:OUT:STRING->type:RIGHT:STRING')
  })

  it('10. multi-output source ambiguity also stops', () => {
    seedSpecs()
    const raw = {
      nodes: [node('m', 'mod.multiOut'), node('b', 'mod.b')],
      links: [{ id: 'l1', source: 'm', target: 'b', sourceHandle: 'type:OUT1:STRING', targetHandle: 'type:INPUT:STRING' }],
    }
    const chain = chainFromSubgraph(raw)
    const r = insertModuleAt(chain, 'mod.a', 1)
    expect(r.ok).toBe(false)
    expect(r.issues.join(';')).toContain('ambiguous-handle:m->mod.a')
    expect(r.modules.map((m) => m.id)).toEqual(['m', 'b'])
  })

  it('11. incompatible port types stop without changes', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const r = insertModuleAt(chain, 'mod.num', 1)
    expect(r.ok).toBe(false)
    expect(r.issues.join(';')).toContain('incompatible:a->mod.num')
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('12. reorder recomputes the whole chain and keeps valid handles', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const grown = insertModuleAt(chain, 'mod.c', 2)
    const r = reorderModule(grown, 'mod.c', 0)
    expect(r.ok).toBe(true)
    expect(r.modules.map((m) => m.id)).toEqual(['mod.c', 'a', 'b'])
    expect(r.links.map((l) => [l.source, l.target])).toEqual([['mod.c', 'a'], ['a', 'b']])
    expect(composeSubgraph(r).issues).toEqual([])
  })

  it('13. remove reconnects neighbours', () => {
    seedSpecs()
    const chain = insertModuleAt(chainFromSubgraph(linearSubgraph()), 'mod.c', 1)
    const r = removeModule(chain, 'mod.c')
    expect(r.ok).toBe(true)
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'b'])
    expect(r.links.map((l) => [l.source, l.target])).toEqual([['a', 'b']])
    expect(composeSubgraph(r).ok).toBe(true)
  })

  it('14. remove last module removes dangling links', () => {
    seedSpecs()
    const chain = insertModuleAt(chainFromSubgraph(linearSubgraph()), 'mod.c', 2)
    const r = removeModule(chain, 2)
    expect(r.ok).toBe(true)
    expect(r.modules.map((m) => m.id)).toEqual(['a', 'b'])
    expect(r.links).toHaveLength(1)
    expect(composeSubgraph(r).issues).toEqual([])
  })

  it('15. insert unknown module id still uses an explicit generic module spec', () => {
    seedSpecs()
    const chain = chainFromSubgraph(linearSubgraph())
    const r = insertModuleAt(chain, 'unknown.module', 2)
    expect(r.ok).toBe(true)
    expect(r.modules[2].type).toBe('unknown.module')
    expect(r.links[1].target).toBe('unknown.module')
  })
})

describe('T02.3 composeSubgraph validation', () => {
  it('16. compose returns subgraph and catches dangling links', () => {
    seedSpecs()
    const chain: ModuleChain = chainFromSubgraph(linearSubgraph())
    chain.links.push({ id: 'bad', source: 'a', target: 'missing' })
    const r = composeSubgraph(chain)
    expect(r.ok).toBe(false)
    expect(r.issues.join(';')).toContain('dangling-link:bad:a->missing')
    expect(Array.isArray((r.subgraph as { nodes?: unknown }).nodes)).toBe(true)
  })

  it('17. compose catches duplicate node ids, duplicate links and self loop', () => {
    const chain = chainFromSubgraph({ nodes: [node('a', 'mod.a')], links: [] })
    chain.modules.push({ ...chain.modules[0] })
    chain.links.push({ id: 'x', source: 'a', target: 'a' }, { id: 'x', source: 'a', target: 'a' })
    const issues = composeSubgraph(chain).issues.join(';')
    expect(issues).toContain('duplicate-node-id:a')
    expect(issues).toContain('duplicate-link-id:x')
    expect(issues).toContain('self-link:x')
  })

  it('18. chained insert/reorder/remove keeps compose issues empty', () => {
    seedSpecs()
    let chain: ModuleChain = chainFromSubgraph(linearSubgraph(), { autoProvided: true })
    const first = insertModuleAt(chain, 'mod.c', 1)
    expect(first.ok).toBe(true)
    chain = first
    const second = insertModuleAt(chain, 'mod.a', 0)
    expect(second.ok).toBe(true)
    chain = second
    const third = reorderModule(chain, 3, 1)
    expect(third.ok).toBe(true)
    chain = third
    const removed = removeModule(chain, 1)
    expect(removed.ok).toBe(true)
    const out = composeSubgraph(removed)
    expect(out.issues).toEqual([])
    for (const m of removed.modules) expect(m.autoProvided).toBe(true)
  })
})
