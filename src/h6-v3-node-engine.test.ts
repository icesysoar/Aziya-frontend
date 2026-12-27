import { describe, expect, it } from 'vitest'
import { executeGraph } from './core-execution-engine.ts'
import { applyBypass } from './node-bypass.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { portAnchorsOf } from './node-port-anchors.ts'
import { getHoudiniPath } from './node-houdini-edge.ts'
import { H6_CANONICAL_TYPES, H6_PRESET_IDS, H6_OPALIAS, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { applyParmInterfaceLayers } from './houdini-parm-interface.ts'

import { registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
registerH6FixtureCodeSpecs()

const specModule = () => import('./node-code-spec.ts' as string)
const primModule = () => import('./engine-primitives.ts' as string)

const CORE_PRIMS = [
  'core.input.collect', 'core.widget.resolve', 'core.promote.resolve',
  'core.branch.gate', 'core.bypass.shortCircuit', 'core.object.merge',
  'core.store.set', 'core.output.publish', 'core.log.append', 'core.legacy.code',
]
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)

describe('H6 V3 RED: HDA 外壳 + 原子内核 + 节点引擎', () => {
  it('基线：4 规范身份 / 5 预设 / 24 opalias 与 36 形状真值未漂移', () => {
    expect(CANONICAL_IDS).toHaveLength(4)
    expect(H6_PRESET_IDS).toEqual(['fifth', 'workbuddy', 'deepseek', 'trae', 'evox'])
    expect(H6_OPALIAS).toHaveLength(24)
    for (const a of H6_OPALIAS) expect(resolveH6CanonicalType(a.alias)?.canonical).toBe(a.canonical)
    expect(Object.keys(NODE_SHAPES)).toHaveLength(36)
    for (const s of ['tilted', 'squared', 'circle', 'tabbed_left', 'diamond', 'subnet_input']) {
      expect(NODE_SHAPES[s]).toBeTruthy()
    }
  })

  it('判据1 正：4 规范 HDA 的 NodeCodeSpec 全通过校验，原子白名单封闭', async () => {
    const { validateNodeCodeSpec, nodeCodeSpecOf, ENGINE_PRIMITIVE_IDS }: any = await specModule()
    for (const id of CANONICAL_IDS) {
      const spec = nodeCodeSpecOf(id)
      expect(spec, `missing spec ${id}`).toBeTruthy()
      expect(validateNodeCodeSpec(spec).ok, `invalid spec ${id}`).toBe(true)
    }
    for (const prim of CORE_PRIMS) expect(ENGINE_PRIMITIVE_IDS).toContain(prim)
    expect(ENGINE_PRIMITIVE_IDS.every((p: string) => p.startsWith('core.'))).toBe(true)
  })

  it('判据1 负：非法 prim / 36 表外形状 / promotedFrom 断链 / 环 各判红', async () => {
    const { validateNodeCodeSpec, nodeCodeSpecOf }: any = await specModule()
    const base = nodeCodeSpecOf('canonical::composer::1')
    const clone = () => JSON.parse(JSON.stringify(base))
    const badPrim = clone(); badPrim.graph.nodes[0].prim = 'pkg.custom.eval'
    const badShape = clone(); badShape.shell.shape = 'octagon'
    const badPromote = clone(); badPromote.graph.exposedInputs = [{ id: 'IN', promotedFrom: 'missing_node.x' }]
    const badCycle = clone(); badCycle.graph.links = [
      { source: 'a', target: 'b' }, { source: 'b', target: 'a' },
    ]
    expect(validateNodeCodeSpec(badPrim).ok).toBe(false)
    expect(validateNodeCodeSpec(badShape).ok).toBe(false)
    expect(validateNodeCodeSpec(badPromote).ok).toBe(false)
    expect(validateNodeCodeSpec(badCycle).ok).toBe(false)
  })

  it('判据2 正：5 套外壳预设切换，4 个 HDA 的 graph 节点/边/prim 全等', async () => {
    const { applyH6Preset, nodeCodeSpecOf }: any = await specModule()
    for (const id of CANONICAL_IDS) {
      const base = nodeCodeSpecOf(id)
      const sig = (g: any) => JSON.stringify([
        g.nodes.map((n: any) => [n.id, n.prim]),
        g.links.map((l: any) => [l.source, l.target, l.sourcePort ?? '', l.targetPort ?? '']),
      ])
      for (const preset of H6_PRESET_IDS) {
        const patched = applyH6Preset(base, preset)
        expect(sig(patched.graph), `${id}@${preset}`).toBe(sig(base.graph))
        expect(patched.internalName).toBe(base.internalName)
      }
    }
  })

  it('判据2 负：预设里改内核节点数或写 graph 覆盖 → 判红', async () => {
    const { applyH6Preset, nodeCodeSpecOf, validateNodeCodeSpec }: any = await specModule()
    const base = nodeCodeSpecOf('canonical::composer::1')
    const mutated = JSON.parse(JSON.stringify(base))
    mutated.presets = { workbuddy: { graph: { nodes: [] } } }
    expect(() => applyH6Preset(mutated, 'workbuddy')).toThrow()
    expect(validateNodeCodeSpec(mutated).ok).toBe(false)
  })

  it('判据3 正：真 executeGraph cook 引擎原子，show_attach=false 触发真 bypass 短路', async () => {
    const { buildH6Graph, nodeCodeSpecOf }: any = await specModule()
    const base = buildH6Graph(nodeCodeSpecOf('canonical::composer::1'), 'fifth')
    const off = buildH6Graph(nodeCodeSpecOf('canonical::composer::1'), 'fifth', { show_attach: false })
    expect(off.nodes.length).toBe(base.nodes.length)
    expect(off.edges.length).toBe(base.edges.length)
    const attach = off.nodes.find((n: any) => n.data?.prim === 'core.bypass.shortCircuit' && n.data?.atomKey === 'attach')
    expect(attach?.data?.bypass).toBe(true)
    expect(applyBypass(off.nodes, off.edges).bypassed).toContain(attach.id)
    const res = await executeGraph(off.nodes, off.edges)
    expect(res.errors).toEqual([])
    expect(res.results.size).toBeGreaterThan(0)
    const published = [...res.results.values()].at(-1) || {}
    expect(JSON.stringify(published)).not.toContain('附件')
  })

  it('判据3 负：删节点冒充 bypass、只改外壳不改内核 → 判红', async () => {
    const { buildH6Graph, nodeCodeSpecOf }: any = await specModule()
    const spec = nodeCodeSpecOf('canonical::composer::1')
    const base = buildH6Graph(spec, 'fifth')
    const deleted = JSON.parse(JSON.stringify(base))
    deleted.nodes = deleted.nodes.filter((n: any) => n.data?.atomKey !== 'attach')
    expect(buildH6Graph(spec, 'fifth', { show_attach: false }).nodes.length).toBe(base.nodes.length)
    expect(deleted.nodes.length).toBeLessThan(base.nodes.length)
    const { validateH6BypassInvariant }: any = await specModule()
    expect(validateH6BypassInvariant(base, deleted).ok).toBe(false)
  })

  it('判据4：三态同体读同一 shell.parmInterface，参数树差异 = 0', async () => {
    const { h6TristateParmsOf, nodeCodeSpecOf }: any = await specModule()
    const spec = nodeCodeSpecOf('canonical::composer::1')
    const parms = [{ key: 'placeholder', label: '占位' }, { key: 'show_attach', label: '附件' }]
    const fromSpec = h6TristateParmsOf(spec, 'fifth', parms)
    const viaLayers = applyParmInterfaceLayers(parms, [spec.shell.parmInterface])
    expect(fromSpec.map((p: any) => [p.key, p.label, p.hidden])).toEqual(
      viaLayers.map((p: any) => [p.key, p.label, p.hidden]),
    )
  })

  it('判据5：原子外形全在 NODE_SHAPES(36)，顶入底出锚点，皮带无贝塞尔 C', async () => {
    const { buildH6Graph, nodeCodeSpecOf }: any = await specModule()
    for (const id of CANONICAL_IDS) {
      const g = buildH6Graph(nodeCodeSpecOf(id), 'fifth')
      for (const n of g.nodes) {
        const shape = n.data?.shape
        expect(NODE_SHAPES[shape], `${id}:${n.id}:${shape}`).toBeTruthy()
        const ins = portAnchorsOf(shape, 'input')
        const outs = portAnchorsOf(shape, 'output')
        expect(ins.length).toBeGreaterThan(0)
        expect(outs.length).toBeGreaterThan(0)
        expect(ins[0].y).toBeLessThan(outs[0].y)
      }
      for (let i = 0; i < g.edges.length; i++) {
        const [d] = getHoudiniPath({ sourceX: 100, sourceY: 40, targetX: 100 + i * 7, targetY: 180 })
        expect(d).not.toMatch(/\sC[-\d]/)
      }
    }
  })

  it('判据6：core.legacy.code 包装老 def.execute，真 cook 逐字段相等且 errors=0', async () => {
    const { runEnginePrimitive }: any = await primModule()
    const legacyDef = { execute: (inputs: any, widgets: any) => ({ OUT: `${widgets.prefix || ''}:${inputs.IN || ''}` }) }
    const got = await runEnginePrimitive('core.legacy.code', { IN: 'x' }, { prefix: 'p', __legacyExecute: legacyDef.execute }, {})
    expect(got).toEqual(legacyDef.execute({ IN: 'x' }, { prefix: 'p' }))
    const res = await executeGraph([
      { id: 'n1', type: 'legacy.demo', data: { nodeType: 'legacy.demo', widgetValues: { prefix: 'p', __legacyExecute: legacyDef.execute } } },
    ], [], {
      executors: {
        'legacy.demo': (inputs: any, widgets: any) => runEnginePrimitive('core.legacy.code', inputs, widgets, {}),
      },
    })
    expect(res.errors).toEqual([])
    expect(res.results.get('n1')).toEqual({ OUT: 'p:' })
  })

  it('判据7：引擎原子目录白名单封闭，受控 IO 只走壳接口，禁裸 fetch/写文件', async () => {
    const { ENGINE_PRIMITIVE_IDS, validatePrimitiveIo }: any = await primModule()
    expect(ENGINE_PRIMITIVE_IDS.includes('core.http.request')).toBe(true)
    expect(ENGINE_PRIMITIVE_IDS.includes('core.store.set')).toBe(true)
    expect(validatePrimitiveIo('core.http.request', { __fetch: 'global.fetch' }).ok).toBe(false)
    expect(validatePrimitiveIo('core.http.request', { __fetch: 'ctx.fetchJson' }).ok).toBe(true)
    expect(validatePrimitiveIo('core.store.set', { __write: 'fs.writeFileSync' }).ok).toBe(false)
    expect(validatePrimitiveIo('core.store.set', { __write: 'ctx.storage' }).ok).toBe(true)
  })

  it('判据8：装载期接缝允许 codeSpec/subgraph 与 execute 二选一，禁止双执行器', async () => {
    const { validateCodeSpecRegistration }: any = await specModule()
    expect(validateCodeSpecRegistration({ type: 'canonical::composer::1', codeSpec: {} }).ok).toBe(true)
    expect(validateCodeSpecRegistration({ type: 'demo.container', subgraph: {} }).ok).toBe(true)
    expect(validateCodeSpecRegistration({ type: 'demo.legacy', execute: () => ({}) }).ok).toBe(true)
    expect(validateCodeSpecRegistration({ type: 'demo.bad', codeSpec: {}, execute: () => ({}) }).ok).toBe(false)
    expect(validateCodeSpecRegistration({ type: 'demo.bad2', subgraph: {}, execute: () => ({}) }).ok).toBe(false)
  })
})
