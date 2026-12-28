// wq-port-types-b.test.ts — P2-B：WQ 14 节点「未连线端口」全部具名化（再增 6 个 wq.* 类型）。
// 守门四件事：6 个新类型已登记；14 个节点所有端口按表换成具名类型（剩余 JSON 只剩白名单）；
// 旧 JSON 句柄载入按同名端口归位成 B 档具名句柄；B 档类型同型可连、错配被拒并给可读原因。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PORT_TYPES, checkConnectionRules, normalizeEdgesForNodes } from './node-port-types.ts'
import { wqCapabilities } from '../node-packages/wq-blueprint/nodes/index.js'

const WQ_JSON = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'wq-blueprint', 'workflows', 'wq.json'), 'utf8'))

const NEW_TYPES = ['wq.state', 'wq.matrix', 'wq.pool', 'wq.lessons', 'wq.batchLedger', 'wq.variants']

/** B 档按表改名的 23 个端口：[节点类型, 方向, 端口名, 期望类型] */
const B_PORTS: Array<[string, 'in' | 'out', string, string]> = [
  ['wq/data-source', 'in', 'state_in', 'wq.state'],
  ['wq/hypothesis', 'in', 'feedback', 'wq.lessons'],
  ['wq/hypothesis', 'in', 'prior_art', 'wq.lessons'],
  ['wq/hypothesis', 'in', 'memory_lessons', 'wq.lessons'],
  ['wq/launcher', 'out', 'packets', 'wq.batchLedger'],
  ['wq/launcher', 'out', 'launch_stats', 'wq.batchLedger'],
  ['wq/launcher', 'out', 'rejected', 'wq.batchLedger'],
  ['wq/launcher', 'out', 'pending', 'wq.batchLedger'],
  ['wq/launcher', 'out', 'ledger', 'wq.batchLedger'],
  ['wq/launcher', 'out', 'watermark', 'wq.batchLedger'],
  ['wq/memory', 'out', 'state', 'wq.state'],
  ['wq/memory', 'out', 'lessons', 'wq.lessons'],
  ['wq/memory', 'out', 'lessons_structured', 'wq.lessons'],
  ['wq/pyramid', 'in', 'state_in', 'wq.state'],
  ['wq/pyramid', 'out', 'cell_quotas', 'wq.matrix'],
  ['wq/pyramid', 'out', 'budget', 'wq.matrix'],
  ['wq/pyramid', 'out', 'matrix', 'wq.matrix'],
  ['wq/pyramid', 'out', 'matrix_meta', 'wq.matrix'],
  ['wq/repair', 'out', 'variants', 'wq.variants'],
  ['wq/strategy', 'in', 'state_in', 'wq.state'],
  ['wq/vault', 'in', 'state_in', 'wq.state'],
  ['wq/vault', 'in', 'pool', 'wq.pool'],
  ['wq/vault', 'out', 'candidates', 'wq.pool'],
]

/** B 档做完后各节点仍保留 JSON 的端口（自由形态/展示型白名单） */
const JSON_LEFT: Record<string, { in: string[]; out: string[] }> = {
  'wq/strategy': { in: [], out: ['stop', 'playbook'] },
  'wq/vault': { in: [], out: ['skip', 'read'] },
  'wq/pyramid': { in: [], out: [] },
  'wq/data-source': { in: [], out: [] },
  'wq/scope': { in: [], out: [] },
  'wq/hypothesis': { in: [], out: ['diversity'] },
  'wq/launcher': { in: [], out: [] },
  'wq/digging': { in: [], out: [] },
  'wq/gate': { in: [], out: [] },
  'wq/harden': { in: [], out: [] },
  'wq/repair': { in: ['attribution'], out: [] },
  'wq/submit': { in: [], out: ['forbidden', 'grid_source'] },
  'wq/memory': { in: [], out: [] },
  'wq/alphas-db': { in: ['ingested'], out: ['ingested', 'rows', 'skipped'] },
}

function wqDefOf(cap: any): any {
  const inputs = cap?.canvas?.ports?.input || {}
  const outputs = cap?.canvas?.ports?.output || {}
  const required: Record<string, unknown> = {}
  const optional: Record<string, unknown> = {}
  for (const [name, p] of Object.entries<any>(inputs)) {
    if (p?.required === false) optional[name] = { type: p.type }
    else required[name] = { type: p.type }
  }
  return {
    input: { required, optional },
    input_port_types: Object.fromEntries(Object.entries<any>(inputs).map(([n, p]) => [n, p?.type])),
    output_name: Object.keys(outputs),
    output_port_types: Object.fromEntries(Object.entries<any>(outputs).map(([n, p]) => [n, p?.type])),
  }
}

const capsByType: Record<string, any> = {}
const defs: Record<string, any> = {}
for (const cap of wqCapabilities as any[]) {
  capsByType[cap.type] = cap
  defs[cap.type] = wqDefOf(cap)
}
const nodes = WQ_JSON.nodes.map((n: any) => ({ id: n.id, type: n.type, data: {} }))
const idOf = (type: string) => WQ_JSON.nodes.find((n: any) => n.type === type).id
const ctx = {
  getNodes: () => nodes,
  getEdges: () => [],
  getNodeDef: (t: string) => defs[t],
}
function wire(sourceType: string, sourceHandle: string, targetType: string, targetHandle: string) {
  return checkConnectionRules({ source: idOf(sourceType), target: idOf(targetType), sourceHandle, targetHandle }, ctx)
}

describe('P2-B 新增 6 个 wq.* 具名类型', () => {
  it('1. 6 个新类型都在 PORT_TYPES：V 族 / rect / castTo 只放 JSON / token 颜色', () => {
    for (const name of NEW_TYPES) {
      const def = (PORT_TYPES as Record<string, any>)[name]
      expect(def, `缺类型 ${name}`).toBeDefined()
      expect(def.family).toBe('V')
      expect(def.shape).toBe('rect')
      expect(def.castTo).toEqual(['JSON'])
      expect(def.color).toBe(`var(--an-type-datatype-${name})`)
    }
  })
})

describe('P2-B WQ 14 节点全部端口具名化（按语义确认表）', () => {
  it('2. B 档 23 个端口类型逐项与表一致', () => {
    for (const [type, dir, port, expected] of B_PORTS) {
      const got = dir === 'in' ? defs[type]?.input_port_types?.[port] : defs[type]?.output_port_types?.[port]
      expect(got, `${type} ${dir === 'in' ? '入' : '出'} ${port}`).toBe(expected)
    }
  })

  it('3. 全部 14 节点剩余 JSON 端口恰好等于白名单（无漏改、无多改）', () => {
    expect(Object.keys(capsByType).sort()).toEqual(Object.keys(JSON_LEFT).sort())
    for (const [type, expectLeft] of Object.entries(JSON_LEFT)) {
      const gotIn = Object.entries<string>(defs[type].input_port_types).filter(([, t]) => t === 'JSON').map(([n]) => n).sort()
      const gotOut = Object.entries<string>(defs[type].output_port_types).filter(([, t]) => t === 'JSON').map(([n]) => n).sort()
      expect(gotIn, `${type} 入参残留 JSON`).toEqual(expectLeft.in.slice().sort())
      expect(gotOut, `${type} 出参残留 JSON`).toEqual(expectLeft.out.slice().sort())
    }
  })
})

describe('P2-B 旧 JSON 句柄按同名端口归位成具名句柄', () => {
  it('4. memory.state/lessons → strategy.state_in / hypothesis.feedback 旧句柄归位并过闸', () => {
    const legacy = [
      { id: 'b1', source: idOf('wq/memory'), target: idOf('wq/strategy'), sourceHandle: 'type:state:JSON', targetHandle: 'type:state_in:JSON' },
      { id: 'b2', source: idOf('wq/memory'), target: idOf('wq/hypothesis'), sourceHandle: 'type:lessons:JSON', targetHandle: 'type:feedback:JSON' },
    ]
    const normalized = normalizeEdgesForNodes(legacy, nodes, (t: string) => defs[t])
    expect(normalized.repaired).toBe(4)
    expect(normalized.edges[0].sourceHandle).toBe('type:state:wq.state')
    expect(normalized.edges[0].targetHandle).toBe('type:state_in:wq.state')
    expect(normalized.edges[1].sourceHandle).toBe('type:lessons:wq.lessons')
    expect(normalized.edges[1].targetHandle).toBe('type:feedback:wq.lessons')
    for (const e of normalized.edges) {
      const r = checkConnectionRules({ source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle }, ctx)
      expect(r.ok, `${e.id} 被拒：${r.reason}`).toBe(true)
    }
  })

  it('5. vault 的 pool/candidates 与 pyramid 的 matrix 旧 JSON 句柄也能归位', () => {
    const legacy = [
      { id: 'b3', source: idOf('wq/vault'), target: idOf('wq/vault'), sourceHandle: 'type:candidates:JSON', targetHandle: 'type:pool:JSON' },
      { id: 'b5', source: idOf('wq/pyramid'), target: idOf('wq/pyramid'), sourceHandle: 'type:matrix:JSON', targetHandle: 'type:matrix:JSON' },
    ]
    const normalized = normalizeEdgesForNodes(legacy, nodes, (t: string) => defs[t])
    expect(normalized.repaired).toBe(4)
    expect(normalized.edges[0].sourceHandle).toBe('type:candidates:wq.pool')
    expect(normalized.edges[0].targetHandle).toBe('type:pool:wq.pool')
    expect(normalized.edges[1].sourceHandle).toBe('type:matrix:wq.matrix')
    expect(normalized.edges[1].targetHandle).toBe('type:matrix:wq.matrix')
  })
})

describe('P2-B 新类型连线判：同型放行、错配被拒', () => {
  it('6. wq.state / wq.lessons 同型直连通过', () => {
    const s = wire('wq/memory', 'type:state:wq.state', 'wq/strategy', 'type:state_in:wq.state')
    expect(s.ok, String(s.reason)).toBe(true)
    const l = wire('wq/memory', 'type:lessons:wq.lessons', 'wq/hypothesis', 'type:feedback:wq.lessons')
    expect(l.ok, String(l.reason)).toBe(true)
  })

  it('7. wq.state → wq.hits、wq.lessons → wq.hits 被拒并带「只可直连」', () => {
    const r1 = wire('wq/memory', 'type:state:wq.state', 'wq/scope', 'type:seeds:wq.hits')
    expect(r1.ok).toBe(false)
    expect(String(r1.reason)).toContain('wq.state')
    expect(String(r1.reason)).toContain('wq.hits')
    expect(String(r1.reason)).toContain('只可直连')
    const r2 = wire('wq/memory', 'type:lessons:wq.lessons', 'wq/scope', 'type:seeds:wq.hits')
    expect(r2.ok).toBe(false)
    expect(String(r2.reason)).toContain('wq.lessons')
  })

  it('8. wq.batchLedger / wq.variants / wq.matrix / wq.pool 跨语义被拒', () => {
    const r1 = wire('wq/launcher', 'type:ledger:wq.batchLedger', 'wq/digging', 'type:batch:wq.launchBatch')
    expect(r1.ok).toBe(false)
    expect(String(r1.reason)).toContain('wq.batchLedger')
    expect(String(r1.reason)).toContain('wq.launchBatch')
    const r2 = wire('wq/repair', 'type:variants:wq.variants', 'wq/digging', 'type:batch:wq.launchBatch')
    expect(r2.ok).toBe(false)
    expect(String(r2.reason)).toContain('wq.variants')
    const r3 = wire('wq/pyramid', 'type:cell_quotas:wq.matrix', 'wq/strategy', 'type:pyramid_cells:wq.cells')
    expect(r3.ok).toBe(false)
    expect(String(r3.reason)).toContain('wq.matrix')
    expect(String(r3.reason)).toContain('wq.cells')
    const r4 = wire('wq/vault', 'type:candidates:wq.pool', 'wq/scope', 'type:datasets:wq.datasets')
    expect(r4.ok).toBe(false)
    expect(String(r4.reason)).toContain('wq.pool')
  })
})
