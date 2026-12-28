// @vitest-environment node
// H6 V12：后端预检认 HDA 原子执行器（定义随包、渲染与执行归壳；旧 codeSpecs 通道已退役）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { executeGraph } from './core-execution-engine.ts'
import { H6_CANONICAL_TYPES } from './h6-canonical-alias.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { loadShellPackageCodeSpecs } from './sys-shell-code-specs.ts'
import { loadShellPackageServers } from './sys-shell-package-server.ts'
import { EXECUTOR_MAP } from '../node-packages/executor-loader.ts'
import { assembleRunners, missingTypesInGraph } from '../node-packages/task/core/task-run-surface.ts'
import { workflowReadiness } from '../node-packages/task/core/task-run-readiness.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)
const ATOM_IDS = [
  'core.input.collect',
  'core.branch.gate',
  'core.widget.resolve',
  'core.object.merge',
  'core.output.publish',
  'core.json.stringify',
  'core.log.append',
  'core.bypass.shortCircuit',
  'core.store.set',
]
const PKG_ROOT = path.join(ROOT, 'node-packages')
const PKG_DIR = path.join(PKG_ROOT, 'h6-canonical-nodes')
const manifest = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as {
  id: string
  server?: string
  types: string[]
}
const workflow = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'workflows', 'h6-canonical.json'), 'utf8')) as {
  nodes: Array<Record<string, unknown>>
  edges: Array<Record<string, unknown>>
}

/** 合法旧轨 codeSpec（仅作坏包样本里的越权/非法载荷，不再从包内读取） */
const VALID_LEGACY_SPEC = {
  internalName: 'canonical::composer::1',
  shell: { shape: 'tilted', label: '输入栏', parmInterface: { order: [] } },
  graph: { nodes: [{ id: 'in', prim: 'core.input.collect', shape: 'squared' }], links: [] },
  presets: {},
}

function loadDefs(): Record<string, Record<string, unknown>> {
  const defs: Record<string, Record<string, unknown>> = {}
  registerCanonical({
    log: { info() {}, warn() {}, error() {} },
    manifest: { id: manifest.id },
    registerNode(def: Record<string, unknown>) { defs[String(def.type)] = def },
  } as never)
  return defs
}

function hydrateWorkflowNodes(): Array<Record<string, unknown>> {
  const defs = loadDefs()
  return workflow.nodes.map((n) => {
    const def = defs[String(n.type)]
    const sub = JSON.parse(JSON.stringify(def?.subgraph || {})) as { inputs?: unknown[]; outputs?: unknown[] }
    return {
      ...n,
      data: {
        ...((n.data as Record<string, unknown>) || {}),
        subgraph: sub,
        inputs: JSON.parse(JSON.stringify(sub.inputs || [])),
        outputs: JSON.parse(JSON.stringify(sub.outputs || [])),
      },
    }
  })
}

/** 临时目录装载包后端执行器 → 装进壳执行器表 → 回调 → 无论成败还原表并删临时目录 */
async function withLoadedExecutors<T>(
  fn: (executors: Record<string, (inputs: Record<string, unknown>, ctx: unknown) => unknown>) => T | Promise<T>,
): Promise<{ value: T; installed: string[] }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v12-pkg-'))
  const installed: string[] = []
  const prev: Record<string, unknown> = {}
  try {
    fs.cpSync(PKG_DIR, path.join(tmp, manifest.id), { recursive: true })
    const loaded = await loadShellPackageServers(tmp)
    expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
    expect(Object.keys(loaded.executors).sort()).toEqual(ATOM_IDS.slice().sort())
    for (const [type, fn] of Object.entries(loaded.executors)) {
      prev[type] = (EXECUTOR_MAP as Record<string, unknown>)[type]
      EXECUTOR_MAP[type] = ((_node: unknown, inputs: Record<string, unknown>, ctx: unknown) =>
        (fn as (i: Record<string, unknown>, c: unknown) => unknown)(inputs, ctx)) as never
      installed.push(type)
    }
    const value = await fn(loaded.executors as never)
    return { value, installed }
  } finally {
    for (const type of installed) {
      if (prev[type] === undefined) delete (EXECUTOR_MAP as Record<string, unknown>)[type]
      else (EXECUTOR_MAP as Record<string, unknown>)[type] = prev[type]
    }
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

describe('H6 V12 后端预检认 HDA 原子执行器', () => {
  it('1. 包提供后端入口 server.mjs：只导出 9 个 core.* 原子执行器、无 codeSpecs 导出，manifest 声明 server 且契约通过', async () => {
    expect(manifest.server, 'manifest 未声明 server.mjs').toBe('server.mjs')
    const file = path.join(PKG_DIR, 'server.mjs')
    expect(fs.existsSync(file), '缺 server.mjs').toBe(true)
    const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`) as Record<string, unknown>
    expect('codeSpecs' in mod, 'server.mjs 不应再导出 codeSpecs').toBe(false)
    expect(mod.codeSpecs).toBeUndefined()
    expect(mod.executors && typeof mod.executors === 'object' && !Array.isArray(mod.executors)).toBe(true)
    const execs = mod.executors as Record<string, unknown>
    expect(Object.keys(execs).sort(), 'server.mjs 执行器应恰为 9 个 core.* 原子').toEqual(ATOM_IDS.slice().sort())
    for (const type of Object.keys(execs)) {
      expect(type.startsWith('core.'), `${type} 不属于 core.* 原子`).toBe(true)
      expect(manifest.types, `执行器类型 ${type} 未在 manifest.types 声明`).toContain(type)
      expect(typeof execs[type], `${type} 执行器不是函数`).toBe('function')
    }
    for (const id of CANONICAL_IDS) expect(execs[id], `容器型 ${id} 不应由后端执行器导出`).toBeUndefined()
    const contract = checkPackageContract(PKG_DIR)
    expect(contract.ok, contract.errors.join(' | ')).toBe(true)
  })

  it('2. 旧 codeSpecs 通道对 HDA 型不再下发：加载返回 failed=[] 且 codeSpecs={}', async () => {
    const res = await loadShellPackageCodeSpecs(PKG_ROOT, ['h6-canonical-nodes'])
    expect(res.failed).toEqual([])
    expect(res.codeSpecs).toEqual({})
    expect(Object.keys(res.codeSpecs)).toHaveLength(0)
  })

  it('3. 后端加载器拒绝越权/非法 codeSpecs：未声明类型与不合法 spec 不进入执行表', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-codespec-'))
    try {
      const badTypeDir = path.join(tmp, 'bad-type')
      fs.mkdirSync(badTypeDir, { recursive: true })
      fs.writeFileSync(path.join(badTypeDir, 'package.json'), JSON.stringify({ specVersion: 2, id: 'bad-type', server: 'server.mjs', types: ['canonical::composer::1'] }))
      fs.writeFileSync(path.join(badTypeDir, 'server.mjs'), `export const executors = {}\nexport const codeSpecs = { 'canonical::conversation::1': ${JSON.stringify(VALID_LEGACY_SPEC)} }\n`)
      const badSpecDir = path.join(tmp, 'bad-spec')
      fs.mkdirSync(badSpecDir, { recursive: true })
      fs.writeFileSync(path.join(badSpecDir, 'package.json'), JSON.stringify({ specVersion: 2, id: 'bad-spec', server: 'server.mjs', types: ['canonical::composer::1'] }))
      fs.writeFileSync(path.join(badSpecDir, 'server.mjs'), `export const executors = {}\nexport const codeSpecs = { 'canonical::composer::1': { internalName: 'canonical::composer::1', shell: { shape: 'not-a-shape', label: 'x' }, graph: { nodes: [], links: [] } } }\n`)
      const res = await loadShellPackageCodeSpecs(tmp, ['bad-type', 'bad-spec'])
      expect(res.codeSpecs).toEqual({})
      expect(res.failed.map((f) => f.slug).sort()).toEqual(['bad-spec', 'bad-type'])
      expect(res.failed.some((f) => f.error.includes('manifest.types'))).toBe(true)
      expect(res.failed.some((f) => f.error.includes('codeSpecs.canonical::composer::1'))).toBe(true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('4. 接入后端原子执行器后预检不再报缺执行器：hydrate 后 missingExecutors 为空且就绪，未 hydrate 时 4 个容器型仍算缺', async () => {
    const hydrated = hydrateWorkflowNodes()
    await withLoadedExecutors(async () => {
      const { map } = assembleRunners()
      for (const id of ATOM_IDS) expect(typeof map[id], `${id} 未进执行器表`).toBe('function')
      for (const id of CANONICAL_IDS) expect(typeof map[id], `${id} 不应有执行器`).toBe('undefined')
      const missing = missingTypesInGraph(hydrated, map)
      expect(missing, `规范工作流缺执行器：${missing.join(', ')}`).toEqual([])
      const dep = workflowReadiness(hydrated, { missingExecutors: missing })
      expect(dep.ready).toBe(true)
      expect(dep.blockedBy).toEqual([])
      // 结构性判别只在带 data.subgraph 时生效：显式剥掉接口段的同批节点仍要求 4 个规范容器执行器
      const unhydrated = workflow.nodes.map((n) => {
        const data = (n.data || {}) as Record<string, unknown>
        const { subgraph: _sub, ...rest } = data
        return { ...n, data: rest }
      })
      const rawMissing = missingTypesInGraph(unhydrated, map)
      expect(rawMissing.slice().sort()).toEqual(CANONICAL_IDS.slice().sort())
    }).then(({ installed }) => {
      for (const type of installed) expect((EXECUTOR_MAP as Record<string, unknown>)[type], `${type} 清理后仍在表`).toBeUndefined()
    })
  })

  it('5. 后端执行器真跑规范工作流：4 容器经内部原子执行无错误、有结果，卸载后执行器表还原', async () => {
    const hydrated = hydrateWorkflowNodes()
    const { value: started, installed } = await withLoadedExecutors(async () => {
      const { map } = assembleRunners()
      const started: Array<[string, string | undefined]> = []
      const res = await executeGraph(hydrated as never, workflow.edges as never, {
        executors: map as never,
        onNodeStart: (nodeId: string, nodeType?: string) => { started.push([nodeId, nodeType]) },
      } as never)
      expect(res.errors, JSON.stringify(res.errors)).toEqual([])
      for (const node of hydrated) {
        expect(res.results.has(String(node.id)), `${String(node.id)} 无结果`).toBe(true)
      }
      // 真跑而非占位：内部原子也被调度（onNodeStart 收到 core.* 节点），且发布原子留下发布值
      expect(started.some(([, type]) => typeof type === 'string' && type.startsWith('core.')), '未调度内部原子').toBe(true)
      expect(started.some(([id, type]) => id === 'in' && type === 'core.input.collect'), '内部输入收集原子未启动').toBe(true)
      expect(started.some(([, type]) => type === 'core.output.publish'), '内部输出发布原子未启动').toBe(true)
      const published = Array.from(res.results.values()).filter((r) => r && typeof r === 'object' && Object.keys(r as Record<string, unknown>).length > 0)
      expect(published.length, '4 容器均无结果值').toBeGreaterThanOrEqual(4)
      return started
    })
    expect(started.length).toBeGreaterThan(4)
    for (const type of installed) expect((EXECUTOR_MAP as Record<string, unknown>)[type], `${type} 清理后仍在表`).toBeUndefined()
  })
})
