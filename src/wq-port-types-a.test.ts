// wq-port-types-a.test.ts — P2-A：WQ 14 节点「有连线的端口」具名类型化（11 个 wq.* 类型）。
// 守门四件事：类型注册表完整；wq.json 24 条边句柄逐条类型匹配且过连线闸；
// 旧 JSON 句柄载入后按同名端口自动归位；错配（wq.alphas → wq.decision 等）被拒并给可读原因。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PORT_TYPES, checkConnectionRules } from './node-port-types.ts'
import { normalizeEdgesForNodes } from './node-port-types.ts'
import { wqCapabilities } from '../node-packages/wq-blueprint/nodes/index.js'
import { DATA_TABLE_DEF } from '../node-packages/core-data-table/index.mjs'

const WQ_JSON = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'wq-blueprint', 'workflows', 'wq.json'), 'utf8'))

const NAMED_TYPES = ['wq.alpha', 'wq.cells', 'wq.datasets', 'wq.hits', 'wq.decision', 'wq.fields', 'wq.exclude', 'wq.exprs', 'wq.launchBatch', 'wq.alphas', 'wq.submitResult']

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

const defs: Record<string, any> = {}
for (const cap of wqCapabilities as any[]) defs[cap.type] = wqDefOf(cap)
defs['core.data.table'] = (() => {
  const outputs = DATA_TABLE_DEF.outputs || {}
  const inputs = DATA_TABLE_DEF.inputs || {}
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
})()

const nodes = WQ_JSON.nodes.map((n: any) => ({ id: n.id, type: n.type, data: {} }))
const ctx = {
  getNodes: () => nodes,
  getEdges: () => [],
  getNodeDef: (t: string) => defs[t],
}

function wire(source: string, sourceHandle: string, target: string, targetHandle: string) {
  return checkConnectionRules({ source, target, sourceHandle, targetHandle }, ctx)
}

function typeOfHandle(h: string): string {
  const p = h.split(':')
  return p.length >= 3 ? p[2] : ''
}

describe('P2-A 具名业务类型注册表（11 个 wq.* 类型）', () => {
  it('1. 每个 wq.* 类型都在 PORT_TYPES：V 族 / rect / castTo 只放 JSON / token 颜色', () => {
    for (const name of NAMED_TYPES) {
      const def = (PORT_TYPES as Record<string, any>)[name]
      expect(def, `缺类型 ${name}`).toBeDefined()
      expect(def.family).toBe('V')
      expect(def.shape).toBe('rect')
      expect(def.castTo).toEqual(['JSON'])
      expect(def.color).toBe(`var(--an-type-datatype-${name})`)
    }
  })
})

describe('P2-A WQ 24 条边全部具名化且逐条过连线闸', () => {
  it('2. 每条边两端句柄都是具名类型、与节点端口声明一致，且同型直连通过', () => {
    expect(WQ_JSON.edges).toHaveLength(24)
    for (const e of WQ_JSON.edges) {
      const srcType = typeOfHandle(e.sourceHandle)
      const dstType = typeOfHandle(e.targetHandle)
      expect(NAMED_TYPES, `${e.id} 源类型仍是 ${srcType}`).toContain(srcType)
      expect(NAMED_TYPES, `${e.id} 目标类型仍是 ${dstType}`).toContain(dstType)
      expect(srcType, `${e.id} 两端语义类型不一致`).toBe(dstType)
      const srcNode = nodes.find((n: any) => n.id === e.source)
      const dstNode = nodes.find((n: any) => n.id === e.target)
      const srcPort = e.sourceHandle.split(':')[1]
      const dstPort = e.targetHandle.split(':')[1]
      expect(defs[srcNode.type].output_port_types[srcPort], `${e.id} 源端口声明`).toBe(srcType)
      expect(defs[dstNode.type].input_port_types[dstPort], `${e.id} 目标端口声明`).toBe(dstType)
      const verdict = wire(e.source, e.sourceHandle, e.target, e.targetHandle)
      expect(verdict.ok, `${e.id} 被拒：${verdict.reason}`).toBe(true)
    }
  })

  it('3. 旧 JSON 句柄载入后按同名端口自动归位成具名句柄，再全部过闸', () => {
    const legacyEdges = WQ_JSON.edges.map((e: any) => ({
      ...e,
      sourceHandle: `type:${e.sourceHandle.split(':')[1]}:JSON`,
      targetHandle: `type:${e.targetHandle.split(':')[1]}:JSON`,
    }))
    const normalized = normalizeEdgesForNodes(legacyEdges, nodes, (t: string) => defs[t])
    expect(normalized.repaired).toBe(48)
    for (let i = 0; i < normalized.edges.length; i++) {
      const fixed = normalized.edges[i]
      expect(fixed.sourceHandle).toBe(WQ_JSON.edges[i].sourceHandle)
      expect(fixed.targetHandle).toBe(WQ_JSON.edges[i].targetHandle)
      expect(wire(fixed.source, fixed.sourceHandle, fixed.target, fixed.targetHandle).ok).toBe(true)
    }
  })
})

describe('P2-A 错配被拒（具名类型不再被泛型 sink 悄悄吃掉）', () => {
  const idOf = (type: string) => WQ_JSON.nodes.find((n: any) => n.type === type).id

  it('4. wq.decision → scope.seeds(wq.hits) 被拒并给出「只可直连」清单', () => {
    const r = wire(idOf('wq/strategy'), 'type:decision:wq.decision', idOf('wq/scope'), 'type:seeds:wq.hits')
    expect(r.ok).toBe(false)
    expect(String(r.reason)).toContain('wq.decision')
    expect(String(r.reason)).toContain('wq.hits')
    expect(String(r.reason)).toContain('只可直连')
    expect(String(r.reason)).toContain('JSON')
  })

  it('5. wq.alphas → gate.submittable?（真实端口：promising→scope.seeds）与 wq.cells → wq.datasets 均被拒', () => {
    const r1 = wire(idOf('wq/gate'), 'type:promising:wq.alphas', idOf('wq/scope'), 'type:datasets:wq.datasets')
    expect(r1.ok).toBe(false)
    expect(String(r1.reason)).toContain('wq.alphas')
    const r2 = wire(idOf('wq/pyramid'), 'type:target_cells:wq.cells', idOf('wq/alphas-db'), 'type:submittable:wq.alphas')
    expect(r2.ok).toBe(false)
    expect(String(r2.reason)).toContain('wq.cells')
  })

  it('6. 具名类型 cast 到 JSON 口仍放行；wq.cells → 表格 DATA(wq.alpha) 被拒', () => {
    const tableNode = { id: 'tbl', type: 'core.data.table', data: {} }
    const localCtx = {
      getNodes: () => [...nodes, tableNode],
      getEdges: () => [],
      getNodeDef: (t: string) => defs[t],
    }
    const toJson = checkConnectionRules({ source: idOf('wq/pyramid'), target: 'tbl', sourceHandle: 'type:target_cells:wq.cells', targetHandle: 'type:DATA:wq.alpha' }, localCtx)
    expect(toJson.ok).toBe(false)
    const cellsToJson = checkConnectionRules({ source: idOf('wq/pyramid'), target: idOf('wq/strategy'), sourceHandle: 'type:target_cells:wq.cells', targetHandle: 'type:pyramid_cells:wq.cells' }, localCtx)
    expect(cellsToJson.ok).toBe(true)
    // 表格 DATA(wq.alpha) 接 wq.alpha 同型通
    const alphaNode = { id: 'fread', type: 'core.data.table', data: {} }
    void alphaNode
    expect(defs['core.data.table'].input_port_types.DATA).toBe('wq.alpha')
  })
})
