// @vitest-environment jsdom
// H6 V19：4 类规范节点 HDA 防漂移守卫（20 组合签名恒定 / 合法形状 / 无旧轨残留 / 可判红）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { H6_PRESET_IDS } from './h6-canonical-alias.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { validatePromotedFrom } from './node-promote.ts'
import { hydrateHdaDoc } from './hda-definition-registry.ts'
import { executeGraph } from './core-execution-engine.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { loadShellPackageServers } from './sys-shell-package-server.ts'
import { EXECUTOR_MAP } from '../node-packages/executor-loader.ts'
import { assembleRunners, missingTypesInGraph } from '../node-packages/task/core/task-run-surface.ts'
import { workflowReadiness } from '../node-packages/task/core/task-run-readiness.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as {
  id: string
  types: string[]
  server?: string
  workflows?: string[]
}
const CANONICAL_TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]
const EXPECTED: Record<string, { nodes: number; links: number; atoms: string[] }> = {
  'canonical::session-list::1': {
    nodes: 5,
    links: 4,
    atoms: ['core.input.collect', 'core.branch.gate', 'core.widget.resolve', 'core.object.merge', 'core.output.publish'],
  },
  'canonical::conversation::1': {
    nodes: 6,
    links: 5,
    atoms: ['core.input.collect', 'core.widget.resolve', 'core.object.merge', 'core.json.stringify', 'core.output.publish', 'core.log.append'],
  },
  'canonical::composer::1': {
    nodes: 10,
    links: 11,
    atoms: ['core.input.collect', 'core.branch.gate', 'core.bypass.shortCircuit', 'core.object.merge', 'core.store.set', 'core.output.publish', 'core.log.append'],
  },
  'canonical::context::1': {
    nodes: 5,
    links: 4,
    atoms: ['core.input.collect', 'core.widget.resolve', 'core.object.merge', 'core.output.publish'],
  },
}
const FORBIDDEN_LEGACY_FIELDS = ['codeSpec', 'widgets', 'inputs', 'outputs', 'execute', 'parmInterface', 'shape', 'flags']
const LEGACY_FILES = ['code-specs.mjs']
const SHAPES = ['tilted', 'squared', 'circle', 'tabbed_left', 'diamond']

export interface GuardReport {
  ok: boolean
  issues: string[]
  defs: Record<string, any>
  combos: number
}

function canonDefs(ctx: Record<string, any> = {}): Record<string, any> {
  const defs: Record<string, any> = {}
  registerCanonical({
    log: { info() {}, warn() {}, error() {} },
    manifest: MANIFEST,
    ...ctx,
    registerNode(def: Record<string, any>) {
      if (def && typeof def === 'object') defs[String(def.type)] = def
    },
  } as never)
  return defs
}

/** 判据主体：允许传入篡改后的 defs 供红样本验证 */
export function auditHdaVariants(defs: Record<string, any>, types: readonly string[] = MANIFEST.types): string[] {
  const issues: string[] = []
  for (const type of CANONICAL_TYPES) {
    const def = defs[type]
    if (!def) { issues.push(`missing-canonical:${type}`); continue }
    for (const key of FORBIDDEN_LEGACY_FIELDS) {
      if (def[key] !== undefined) issues.push(`legacy-field:${type}:${key}`)
    }
    const sub = def.subgraph
    if (!sub || typeof sub !== 'object') { issues.push(`missing-subgraph:${type}`); continue }
    const nodes = Array.isArray(sub.nodes) ? sub.nodes : []
    const links = Array.isArray(sub.links) ? sub.links : []
    const want = EXPECTED[type]
    if (nodes.length !== want.nodes) issues.push(`node-count-drift:${type}:${nodes.length}!=${want.nodes}`)
    if (links.length !== want.links) issues.push(`edge-count-drift:${type}:${links.length}!=${want.links}`)
    const nodeIds = new Set<string>()
    for (const n of nodes) {
      const id = String(n?.id ?? '')
      const t = String(n?.type ?? '')
      if (!id) issues.push(`node-id-missing:${type}`)
      if (nodeIds.has(id)) issues.push(`node-id-dup:${type}:${id}`)
      nodeIds.add(id)
      if (!want.atoms.includes(t)) issues.push(`atom-type-drift:${type}:${id}:${t}`)
      if (!types.includes(t)) issues.push(`atom-unregistered:${type}:${id}:${t}`)
      if (!defs[t]) issues.push(`atom-def-missing:${type}:${id}:${t}`)
    }
    for (const l of links) {
      const s = String(l?.source ?? '')
      const t = String(l?.target ?? '')
      if (!nodeIds.has(s) || !nodeIds.has(t)) issues.push(`dangling-link:${type}:${l?.id ?? ''}`)
    }
    for (const v of validatePromotedFrom(def)) issues.push(`promoted-broken:${type}:${v.id}:${v.reason}`)
    const app = def.appearance
    if (!app || typeof app !== 'object') { issues.push(`missing-appearance:${type}`); continue }
    const presets = app.presets && typeof app.presets === 'object' ? app.presets : {}
    for (const preset of H6_PRESET_IDS) {
      const p = presets[preset]
      if (!p) { issues.push(`missing-preset:${type}@${preset}`); continue }
      if (!SHAPES.includes(String(p.shape)) || !NODE_SHAPES[String(p.shape)]) issues.push(`unknown-shape:${type}@${preset}:${String(p.shape)}`)
      if (!p.label || typeof p.label !== 'string') issues.push(`missing-label:${type}@${preset}`)
    }
  }
  return issues
}

/** 外部传入 defs 用审计；默认从包 register 收集 */
export function hdaVariantInvariantGuard(ctx: Record<string, any> = {}): GuardReport {
  const defs = ctx?.defs && typeof ctx.defs === 'object' ? ctx.defs : canonDefs(ctx)
  const issues = auditHdaVariants(defs)
  return { ok: issues.length === 0, issues, defs, combos: CANONICAL_TYPES.length * H6_PRESET_IDS.length }
}

function subgraphSignature(sub: Record<string, any>): string {
  const nodes = Array.isArray(sub?.nodes) ? sub.nodes : []
  const links = Array.isArray(sub?.links) ? sub.links : []
  const atomTypes = Array.from(new Set(nodes.map((n: any) => String(n?.type ?? '')))).sort()
  return JSON.stringify({
    atoms: atomTypes,
    atomCount: nodes.length,
    edgeCount: links.length,
    nodes: nodes.map((n: any) => [String(n?.id ?? ''), String(n?.type ?? '')]),
    links: links.map((l: any) => [String(l?.source ?? ''), String(l?.target ?? '')]),
  })
}

async function withRegisteredPackage<T>(fn: (defs: Record<string, any>) => T | Promise<T>): Promise<T> {
  const defs = canonDefs()
  await registerShellPackage(MANIFEST.id, { manifest: MANIFEST as never, register: registerCanonical as never } as never)
  try {
    return await fn(defs)
  } finally {
    unregisterShellPackage(MANIFEST.id)
  }
}

describe('H6 V19 4 类规范节点 HDA 防漂移守卫', () => {
  it('1. 4 个规范节点均为 HDA 复合容器：无旧轨字段、内部图原子与边数符合预期、提升来源 0 断链', () => {
    const report = hdaVariantInvariantGuard()
    expect(report.issues, report.issues.join(' | ')).toEqual([])
    expect(report.ok).toBe(true)
    expect(report.combos).toBe(20)
    for (const type of CANONICAL_TYPES) {
      const def = report.defs[type]
      expect(def?.subgraph, `${type} 缺子图`).toBeTruthy()
      for (const key of FORBIDDEN_LEGACY_FIELDS) expect(def[key], `${type}.${key}`).toBeUndefined()
      const sub = def.subgraph
      expect(sub.nodes).toHaveLength(EXPECTED[type].nodes)
      expect(sub.links).toHaveLength(EXPECTED[type].links)
      expect(validatePromotedFrom(def), `${type} 提升来源断链`).toEqual([])
    }
  })

  it('2. 4 类 × 5 预设 = 20 组合内部图签名恒定，5 个形状名均属真实形状表且非法形状回落 tilted', async () => {
    await withRegisteredPackage(async (defs) => {
      let combos = 0
      for (const type of CANONICAL_TYPES) {
        const def = defs[type]
        const baseSig = subgraphSignature(def.subgraph)
        const baseRaw = JSON.stringify(def.subgraph)
        for (const preset of H6_PRESET_IDS) {
          combos++
          const view = h6ShellAppearanceOf(type, { h6PresetId: preset })
          expect(view, `${type}@${preset} 无外观`).toBeTruthy()
          expect(view?.presetId).toBe(preset)
          expect(SHAPES, `${type}@${preset} 形状`).toContain(view!.shape)
          expect(NODE_SHAPES[view!.shape], `${type}@${preset} 形状不在真实表`).toBeTruthy()
          expect(subgraphSignature(def.subgraph), `${type}@${preset} 内部图签名漂移`).toBe(baseSig)
          expect(JSON.stringify(def.subgraph), `${type}@${preset} 定义被预设改写`).toBe(baseRaw)
          const illegal = h6ShellAppearanceOf(type, { h6PresetId: preset, shape: 'not-a-shape' })
          expect(illegal?.shape, `${type}@${preset} 非法形状未回落`).toBe('tilted')
        }
      }
      expect(combos).toBe(20)
    })
  })

  it('3. 守卫可判红人为注入违规：加回旧字段、非法形状、动内部图各 1 例', () => {
    const base = canonDefs()
    expect(auditHdaVariants(base)).toEqual([])
    const addParm = JSON.parse(JSON.stringify(base))
    addParm['canonical::composer::1'].parmInterface = { order: ['placeholder'] }
    expect(auditHdaVariants(addParm).join(';')).toContain('legacy-field:canonical::composer::1:parmInterface')

    const addCodeSpec = JSON.parse(JSON.stringify(base))
    addCodeSpec['canonical::conversation::1'].codeSpec = { internalName: 'canonical::conversation::1' }
    expect(auditHdaVariants(addCodeSpec).join(';')).toContain('legacy-field:canonical::conversation::1:codeSpec')

    const badShape = JSON.parse(JSON.stringify(base))
    badShape['canonical::session-list::1'].appearance.presets.trae.shape = 'octagon'
    expect(auditHdaVariants(badShape).join(';')).toContain('unknown-shape:canonical::session-list::1@trae:octagon')

    const mutatedGraph = JSON.parse(JSON.stringify(base))
    mutatedGraph['canonical::context::1'].subgraph.nodes.pop()
    const graphIssues = auditHdaVariants(mutatedGraph).join(';')
    expect(graphIssues).toContain('node-count-drift:canonical::context::1:4!=5')
    expect(graphIssues).toContain('dangling-link:canonical::context::1')

    const report = hdaVariantInvariantGuard({ defs: addParm })
    expect(report.ok).toBe(false)
    expect(report.issues.join(';')).toContain('legacy-field:canonical::composer::1:parmInterface')
  })

  it('4. 旧轨文件与导出已清理：包内无 code-specs，应用态 Board 由 HDA 包提供，server 无 codeSpecs 导出', async () => {
    for (const file of LEGACY_FILES) {
      expect(fs.existsSync(path.join(PKG_DIR, file)), `旧文件仍存在: ${file}`).toBe(false)
    }
    const serverMod = await import(`${pathToFileURL(path.join(PKG_DIR, MANIFEST.server || 'server.mjs')).href}?t=${Date.now()}`) as Record<string, unknown>
    expect(serverMod.codeSpecs, 'server.mjs 不应再导出 codeSpecs').toBeUndefined()
    const execs = serverMod.executors as Record<string, unknown>
    expect(execs && typeof execs === 'object').toBe(true)
    for (const [type, fn] of Object.entries(execs || {})) {
      expect(MANIFEST.types, `server.mjs 执行器类型 ${type} 未在 manifest.types`).toContain(type)
      expect(typeof fn).toBe('function')
    }
    expect(fs.existsSync(path.join(PKG_DIR, 'boards.mjs')), '应用态 Board 缺失').toBe(true)
    expect(fs.existsSync(path.join(PKG_DIR, 'preset-styles.mjs')), '原版预设样式数据缺失').toBe(true)
    const indexSrc = fs.readFileSync(path.join(PKG_DIR, 'index.mjs'), 'utf8')
    expect(indexSrc).not.toMatch(/CODE_SPECS|code-specs|codeSpec\b/)
    expect(indexSrc).toMatch(/createH6Boards|renderBoard/)
    const expectedTypes = new Set([...CANONICAL_TYPES, ...Object.keys(execs || {})])
    expect(MANIFEST.types.slice().sort()).toEqual([...expectedTypes].sort())
    expect(checkPackageContract(PKG_DIR).errors, checkPackageContract(PKG_DIR).errors.join(' | ')).toEqual([])
  })

  it('5. 后端预检：规范工作流 4 节点 3 边可运行、无缺失执行器、就绪无阻塞；前端真执行 4 容器零错误', async () => {
    const wfFile = MANIFEST.workflows?.[0] || 'workflows/h6-canonical.json'
    const wf = JSON.parse(fs.readFileSync(path.join(PKG_DIR, wfFile), 'utf8')) as { nodes: any[]; edges: any[] }
    expect(wf.nodes).toHaveLength(4)
    expect(wf.edges).toHaveLength(3)
    expect(wf.nodes.map((n) => n.type).sort()).toEqual(CANONICAL_TYPES.slice().sort())
    const defs = canonDefs()
    const hydratedNodes = wf.nodes.map((n) => {
      const def = defs[n.type]
      const sub = JSON.parse(JSON.stringify(def.subgraph))
      return {
        ...n,
        data: {
          ...n.data,
          subgraph: sub,
          inputs: JSON.parse(JSON.stringify(sub.inputs || [])),
          outputs: JSON.parse(JSON.stringify(sub.outputs || [])),
        },
      }
    })

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v19-pkg-'))
    const installed: string[] = []
    try {
      fs.cpSync(PKG_DIR, path.join(tmp, MANIFEST.id), { recursive: true })
      const loaded = await loadShellPackageServers(tmp)
      expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
      for (const [type, fn] of Object.entries(loaded.executors)) {
        EXECUTOR_MAP[type] = ((_node: unknown, inputs: Record<string, unknown>, ctx: unknown) =>
          (fn as (i: Record<string, unknown>, c: unknown) => unknown)(inputs, ctx)) as never
        installed.push(type)
      }
      const { map } = assembleRunners()
      const missing = missingTypesInGraph(hydratedNodes, map as never)
      expect(missing, `规范工作流缺执行器：${missing.join(', ')}`).toEqual([])
      const readiness = workflowReadiness(hydratedNodes, { missingExecutors: missing })
      expect(readiness.ready).toBe(true)
      expect(readiness.blockedBy).toEqual([])
    } finally {
      for (const type of installed) delete (EXECUTOR_MAP as Record<string, unknown>)[type]
      fs.rmSync(tmp, { recursive: true, force: true })
    }

    await withRegisteredPackage(async () => {
      const nodes = hydratedNodes.map((n) => ({
        ...n,
        data: { ...n.data, widgetValues: { ...(n.data?.widgetValues || {}) } },
      }))
      const res = await executeGraph(nodes as never, wf.edges as never, {} as never)
      expect(res.errors, JSON.stringify(res.errors)).toEqual([])
      for (const n of nodes) expect(res.results.get(n.id), `${n.id} 无结果`).toBeTruthy()
    })
  })

  it('后端 server.mjs 下发 HDA 定义并水合读图节点，预检与画布同口径', async () => {
    const wf = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'workflows', 'h6-canonical.json'), 'utf8'))
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v19-hda-server-'))
    try {
      fs.cpSync(PKG_DIR, path.join(tmp, MANIFEST.id), { recursive: true })
      const loaded = await loadShellPackageServers(tmp)
      expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
      expect(Object.keys(loaded.hdaDefinitions).sort()).toEqual([...CANONICAL_TYPES].sort())
      const hydrated = hydrateHdaDoc({ nodes: wf.nodes }, { definitions: loaded.hdaDefinitions })
      const nodes = hydrated.nodes as Array<Record<string, unknown>>
      expect(nodes).toHaveLength(4)
      for (const n of nodes) expect((n.data as Record<string, unknown>)?.subgraph).toBeTruthy()
      const installed: string[] = []
      for (const [type, fn] of Object.entries(loaded.executors)) {
        EXECUTOR_MAP[type] = ((_node: unknown, inputs: Record<string, unknown>, ctx: unknown) =>
          (fn as (i: Record<string, unknown>, c: unknown) => unknown)(inputs, ctx)) as never
        installed.push(type)
      }
      try {
        const { map } = assembleRunners()
        expect(missingTypesInGraph(nodes, map as never)).toEqual([])
      } finally {
        for (const type of installed) delete (EXECUTOR_MAP as Record<string, unknown>)[type]
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
