// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  blueprintCollisionOf, blueprintDependenciesOf, makeDistributedBlueprintFile,
  mergeDistributedBlueprints, validateDistributedBlueprint, validatePackageBlueprintNamespace,
} from './blueprint-azpkg.ts'
import { readBlueprintHdaMeta } from './blueprint-hda.ts'
import { checkShellPackageManifest } from './shell-package-manifest.ts'
import { checkPackageContract } from './shell-package-contract.ts'

function def(opts: { city?: string; version?: number; assetVersion?: string; deps?: string[]; ns?: string } = {}) {
  const version = opts.version || 1
  return {
    id: 'bp_dist', name: '随包蓝图', display_name: '随包蓝图', category: '用户', version,
    inputs: [], outputs: [], links: [],
    nodes: [
      { id: 'n1', type: 'demo.city', data: { widgetValues: { city: opts.city || '北京' } } },
      { id: 'n2', type: 'shell.agent', data: { widgetValues: {} } },
    ],
    params: {
      __hda: {
        namespace: opts.ns || 'demo', assetVersion: opts.assetVersion || '1.0.0',
        history: [], variants: [], ...(opts.deps ? { dependencies: opts.deps } : {}),
      },
    },
  }
}

describe('M4-d 第三片 · 蓝图随 .azpkg 分发（R16）', () => {
  it('保留归属前缀判红：shell. 与 user. 不许分包占用', () => {
    expect(validatePackageBlueprintNamespace('demo')).toBe('')
    expect(validatePackageBlueprintNamespace('acme.sub')).toBe('')
    expect(validatePackageBlueprintNamespace('shell.agent')).toContain('壳保留')
    expect(validatePackageBlueprintNamespace('user.flow')).toContain('本机用户')
    expect(validatePackageBlueprintNamespace('bad space')).not.toBe('')
  })

  it('依赖声明与缺依赖判红：壳内置不须声明，包类型缺声明/缺装载明确点名', () => {
    const base = def()
    expect(blueprintDependenciesOf(base)).toEqual(['demo.city'])
    const noDecl = validateDistributedBlueprint(base, { availableTypes: ['demo.city'] })
    expect(noDecl.ok).toBe(false)
    expect(noDecl.errors[0]).toContain('未声明内部依赖类型：demo.city')
    const ok = validateDistributedBlueprint(def({ deps: ['demo.city'] }), { availableTypes: ['demo.city'] })
    expect(ok.ok).toBe(true)
    expect(ok.warnings).toEqual([])
    const missingType = validateDistributedBlueprint(def({ deps: ['demo.city'] }), { availableTypes: [] })
    expect(missingType.ok).toBe(false)
    expect(missingType.errors[0]).toContain('缺少依赖的节点类型，导入将悬空：demo.city')
    const reserved = validateDistributedBlueprint(def({ ns: 'shell.foo', deps: ['demo.city'] }))
    expect(reserved.ok).toBe(false)
    expect(reserved.errors.some((e) => e.includes('壳保留'))).toBe(true)
  })

  it('生成分发定义时封入归属/版本/历史/依赖元数据', () => {
    const out = makeDistributedBlueprintFile(def(), 'demo')
    const meta = readBlueprintHdaMeta(out)
    expect(meta.namespace).toBe('demo')
    expect(meta.assetVersion).toBe('1.0.0')
    expect(meta.history).toHaveLength(1)
    expect((out.params as any).__hda.dependencies).toEqual(['demo.city'])
    expect(() => makeDistributedBlueprintFile(def(), 'user')).toThrow('本机用户')
  })

  it('撞版本判据与合并：新增/相同跳过/升级入史/降级与同版冲突须 force', () => {
    const v1 = makeDistributedBlueprintFile(def({ city: '北京', version: 1, assetVersion: '1.0.0' }), 'demo')
    const v2 = makeDistributedBlueprintFile(def({ city: '上海', version: 2, assetVersion: '1.1.0' }), 'demo')
    const v1Dup = makeDistributedBlueprintFile(def({ city: '北京', version: 1, assetVersion: '1.0.0' }), 'demo')
    const v1Conflict = makeDistributedBlueprintFile(def({ city: '深圳', version: 1, assetVersion: '1.0.0' }), 'demo')
    const empty: Record<string, unknown> = {}
    expect(blueprintCollisionOf(v1, empty).status).toBe('new')
    const s1 = mergeDistributedBlueprints(empty, [v1])
    expect(s1.defs.bp_dist).toBeTruthy()
    expect(blueprintCollisionOf(v1Dup, s1.defs).status).toBe('unchanged')
    expect(blueprintCollisionOf(v1Conflict, s1.defs).status).toBe('conflict')
    const down = mergeDistributedBlueprints(mergeDistributedBlueprints(empty, [v2]).defs, [v1])
    expect(down.errors[0]).toContain('低于已装')
    expect(down.needsForce).toBe(true)
    const up = mergeDistributedBlueprints(s1.defs, [v2])
    expect(up.errors).toEqual([])
    expect(up.report[0].status).toBe('upgrade')
    const mergedMeta = readBlueprintHdaMeta(up.defs.bp_dist)
    expect(mergedMeta.assetVersion).toBe('1.1.0')
    expect(mergedMeta.history.map((h) => h.assetVersion)).toContain('1.0.0')
    const forced = mergeDistributedBlueprints(s1.defs, [v1Conflict], { force: true })
    expect(forced.errors).toEqual([])
    expect(readBlueprintHdaMeta(forced.defs.bp_dist).history).toHaveLength(1)
  })

  it('R16 契约闸：manifest 与包内蓝图文件正反样本', () => {
    const baseManifest = {
      specVersion: 2, id: 'demo', name: 'Demo', version: '1.0.0', entry: 'index.mjs',
      types: ['demo.city'], workflows: ['workflows/p.json'], blueprints: ['blueprints/b.json'],
    }
    expect(checkShellPackageManifest(baseManifest)).toEqual([])
    expect(checkShellPackageManifest({ ...baseManifest, blueprints: ['bad/b.json'] }).length).toBeGreaterThan(0)
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'azpkg-r16-'))
    const dir = path.join(tmpRoot, 'demo')
    try {
      fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
      fs.mkdirSync(path.join(dir, 'blueprints'), { recursive: true })
      fs.copyFileSync(path.resolve('node-packages/PACKAGE-CONTRACT.md'), path.join(dir, 'PACKAGE-CONTRACT.md'))
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(baseManifest))
      fs.writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'demo.city', execute: async () => ({}) }); }\n")
      fs.writeFileSync(path.join(dir, 'workflows', 'p.json'), JSON.stringify({ name: 'P', nodes: [{ id: 'n1', type: 'demo.city', position: { x: 0, y: 0 }, data: {} }], edges: [] }))
      fs.writeFileSync(path.join(dir, 'blueprints', 'b.json'), JSON.stringify(makeDistributedBlueprintFile(def(), 'demo')))
      const ok = checkPackageContract(dir)
      expect(ok.errors).toEqual([])
      expect(ok.blueprints).toEqual(['blueprints/b.json'])
      fs.writeFileSync(path.join(dir, 'blueprints', 'b.json'), JSON.stringify(def({ ns: 'shell.bad', deps: ['demo.city'] })))
      const bad = checkPackageContract(dir)
      expect(bad.ok).toBe(false)
      expect(bad.errors.some((e) => e.includes('壳保留'))).toBe(true)
      fs.writeFileSync(path.join(dir, 'blueprints', 'b.json'), JSON.stringify(def({ ns: 'demo' })))
      const noDecl = checkPackageContract(dir)
      expect(noDecl.ok).toBe(false)
      expect(noDecl.errors.some((e) => e.includes('未声明内部依赖类型'))).toBe(true)
    } finally { fs.rmSync(tmpRoot, { recursive: true, force: true }) }
  })
})
