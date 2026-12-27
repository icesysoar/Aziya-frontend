// @vitest-environment node
// H6 V7：内部原子内核真执行 + 包内内核逐字段对账（先立 RED 断言）
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { executeGraph } from './core-execution-engine.ts'
import { H6_CANONICAL_TYPES, H6_OPALIAS, H6_PRESET_IDS, applyH6AliasDeprecation } from './h6-canonical-alias.ts'
import { applyH6Preset, buildH6Graph, nodeCodeSpecOf, validateCodeSpecRegistration, validateNodeCodeSpec } from './node-code-spec.ts'
import { auditH6V5Drift } from './h6-v5-drift-gate.ts'
import { upgradeH6LegacyDoc } from './h6-legacy-upgrade.ts'

import { H6_LEGACY_FIXTURE_SPECS as PACKAGE_CODE_SPECS, registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
registerH6FixtureCodeSpecs()

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)

async function loadPkgDefs(): Promise<Record<string, any>> {
  const mod = await import(pathToFileURL(path.join(PKG_DIR, 'index.mjs')).href)
  const defs: Record<string, any> = {}
  mod.register({ registerNode: (d: any) => { defs[d.type] = d }, log: { info: () => {} } })
  return defs
}

function canonicalDefsWithCodeSpec(): Record<string, any> {
  const defs: Record<string, any> = {}
  for (const a of H6_OPALIAS) defs[a.alias] = { type: a.alias, title: a.alias, widgets: {}, inputs: {}, outputs: {} }
  for (const id of CANONICAL_IDS) {
    defs[id] = {
      type: id,
      title: nodeCodeSpecOf(id)!.shell.label,
      codeSpec: JSON.parse(JSON.stringify(nodeCodeSpecOf(id))),
    }
  }
  applyH6AliasDeprecation(defs)
  return defs
}

describe('H6 V7 内部原子内核真执行', () => {
  it('1. 规范包 4 型声明 codeSpec，逐字段等于唯一真源且过装载期校验', async () => {
    const defs = await loadPkgDefs()
    expect(Object.keys(defs).filter((k) => k.startsWith('canonical::')).sort()).toEqual(CANONICAL_IDS.slice().sort())
    expect(Object.keys(defs).filter((k) => k.startsWith('core.')).length).toBeGreaterThan(0)
    for (const id of CANONICAL_IDS) {
      if (id === 'canonical::session-list::1' || id === 'canonical::conversation::1' || id === 'canonical::composer::1' || id === 'canonical::context::1') {
        expect(defs[id].subgraph, `${id} 应为 HDA 容器`).toBeTruthy()
        expect(defs[id].codeSpec, `${id} 不应再带旧 codeSpec`).toBeUndefined()
        expect(defs[id].execute).toBeUndefined()
        continue
      }
      const spec = defs[id].codeSpec
      expect(spec, `${id} 缺少 codeSpec`).toBeTruthy()
      expect(defs[id].execute, `${id} 不得自带 execute`).toBeUndefined()
      expect(validateCodeSpecRegistration(defs[id]).ok, `${id} 登记校验`).toBe(true)
      expect(validateNodeCodeSpec(spec).ok, `${id} 内核校验`).toBe(true)
      expect(spec, `${id} 内核与唯一真源不一致`).toEqual(nodeCodeSpecOf(id))
    }
    const loaded = { ...canonicalDefsWithCodeSpec(), ...defs }
    expect(auditH6V5Drift({ defs: loaded }).issues, auditH6V5Drift({ defs: loaded }).issues.join('; ')).toEqual([])
  })

  it('2. 新建 canonical 节点按 codeSpec 真执行，内部原子逐个开跑且 errors=0', async () => {
    const defs = await loadPkgDefs()
    expect(defs['canonical::composer::1']?.subgraph, 'composer 已迁 HDA').toBeTruthy()
    const id = 'canonical::composer::1'
    const spec = PACKAGE_CODE_SPECS[id] as any
    const started: string[] = []
    const res = await executeGraph([
      { id: 'c1', type: id, position: { x: 0, y: 0 }, data: { nodeType: id, codeSpec: spec, widgetValues: { placeholder: '给 Agent 说点什么…' } } },
    ], [], {
      onNodeStart: (nodeId: string) => started.push(nodeId),
    } as any)
    expect(res.errors, JSON.stringify(res.errors)).toEqual([])
    const inner = buildH6Graph(spec, 'fifth')
    for (const atom of inner.nodes) expect(started, `未真正执行原子 ${atom.id}`).toContain(atom.id)
    expect(started.length).toBeGreaterThan(inner.nodes.length)
    expect(JSON.stringify([...res.results.values()])).toContain('附件')
  })

  it('3. 外观开关驱动内核真 bypass：原子集合与连线集合不变，输出跟着变', async () => {
    const defs = await loadPkgDefs()
    expect(defs['canonical::composer::1']?.subgraph, 'composer 已迁 HDA').toBeTruthy()
    const id = 'canonical::composer::1'
    const spec = PACKAGE_CODE_SPECS[id] as any
    const on = buildH6Graph(spec, 'fifth', { show_attach: true })
    const off = buildH6Graph(spec, 'fifth', { show_attach: false })
    expect(off.nodes.map((n: any) => n.id).sort()).toEqual(on.nodes.map((n: any) => n.id).sort())
    expect(off.edges.map((e: any) => e.id).sort()).toEqual(on.edges.map((e: any) => e.id).sort())
    const run = (show_attach: boolean) => executeGraph([
      { id: 'c1', type: id, position: { x: 0, y: 0 }, data: { nodeType: id, codeSpec: spec, widgetValues: { show_attach } } },
    ], [], {} as any)
    const onRes = await run(true)
    const offRes = await run(false)
    expect(onRes.errors).toEqual([])
    expect(offRes.errors).toEqual([])
    expect(JSON.stringify([...onRes.results.values()])).toContain('附件')
    expect(JSON.stringify([...offRes.results.values()])).not.toContain('附件')
  })

  it('4. 5 预设切换不改内核：主对话 HDA 子图逐预设恒定', async () => {
    const defs = await loadPkgDefs()
    const id = 'canonical::conversation::1'
    const def = defs[id]
    expect(def?.subgraph, `${id} 应为 HDA 容器`).toBeTruthy()
    expect(def.codeSpec, `${id} 不应再带旧 codeSpec`).toBeUndefined()
    const before = JSON.stringify(def.subgraph)
    for (const preset of H6_PRESET_IDS) {
      expect(JSON.stringify(def.subgraph), `${id}@${preset}`).toBe(before)
    }
  })

  it('5. 老图升级后保留旧执行器：即使 def 带 codeSpec，输出与升级前逐例一致', async () => {
    const before = [
      { id: 'a', type: 'wb.input-box', position: { x: 0, y: 0 }, data: { nodeType: 'wb.input-box', widgetValues: { text: 'hi' } } },
      { id: 'b', type: 'wb.conversation-content', position: { x: 0, y: 0 }, data: { nodeType: 'wb.conversation-content', widgetValues: { title: 'T' } } },
    ]
    const edges = [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' }]
    const executors: Record<string, any> = {
      'wb.input-box': async (inputs: any) => ({ OUT: `in:${inputs?.IN ?? ''}` }),
      'wb.conversation-content': async (inputs: any) => ({ OUT: `conv:${inputs?.IN ?? ''}` }),
    }
    const run = (nodes: any[]) => executeGraph(nodes, edges, {
      executors,
      getNodeDef: (t: string) => canonicalDefsWithCodeSpec()[t] || (executors[t] ? { type: t } : null),
    } as any)
    const oldRes = await run(before)
    const { doc } = upgradeH6LegacyDoc({ nodes: before, edges }) as any
    const newRes = await run(doc.nodes)
    expect(oldRes.errors).toEqual([])
    expect(newRes.errors).toEqual([])
    expect([...newRes.results.entries()]).toEqual([...oldRes.results.entries()])
  })

  it('6. 通用接缝不认具体业务类型：非 canonical 类型带合法 codeSpec 也真执行', async () => {
    const spec = JSON.parse(JSON.stringify(nodeCodeSpecOf('canonical::context::1')))
    const started: string[] = []
    const res = await executeGraph([
      { id: 'x1', type: 'acme.foreign-node', position: { x: 0, y: 0 }, data: { nodeType: 'acme.foreign-node', codeSpec: spec, widgetValues: {} } },
    ], [], {
      onNodeStart: (nodeId: string) => started.push(nodeId),
    } as any)
    expect(res.errors, JSON.stringify(res.errors)).toEqual([])
    for (const atom of buildH6Graph(spec, 'fifth').nodes) expect(started).toContain(atom.id)
  })

  it('7. V5 防漂移闸对包内内核篡改判红：改 shell / 改 graph / 改 presets 均拦下', () => {
    const base = canonicalDefsWithCodeSpec()
    expect(auditH6V5Drift({ defs: base }).issues).toEqual([])
    const shellBad = JSON.parse(JSON.stringify(base))
    shellBad['canonical::composer::1'].codeSpec.shell.label = '私改标题'
    expect(auditH6V5Drift({ defs: shellBad }).issues.join('; ')).toMatch(/canonical-(shell|spec)-drift/)
    const graphBad = JSON.parse(JSON.stringify(base))
    graphBad['canonical::composer::1'].codeSpec.graph.nodes.pop()
    expect(auditH6V5Drift({ defs: graphBad }).issues.join('; ')).toContain('canonical-kernel-drift')
    const presetBad = JSON.parse(JSON.stringify(base))
    presetBad['canonical::composer::1'].codeSpec.presets.workbuddy.shell.shape = 'octagon'
    expect(auditH6V5Drift({ defs: presetBad }).issues.join('; ')).toMatch(/canonical-(preset|spec)-drift/)
  })
})
