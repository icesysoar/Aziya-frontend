// @vitest-environment node
/**
 * houdini-asset-dep-recovery.test.ts — 票 04 / G9：蓝图资产级缺依赖（缺了标红、补齐自动恢复）
 * 验收：
 *  1) 卸载某份蓝图依赖的节点包 → 资产条目从可用变红（status 不可用）并列出缺失包名；
 *     打开前检查返回可读原因不抛错；重新装回 → 同一份清单自动转回可用（无需重启/重开图）。
 *  2) 依赖声明（节点 type 引用 + HDA 元数据 dependencies）里的版本后缀（`::2` / `::2.0` / `@1.2`）
 *     不参与身份判定，同名不同版本不算缺失；recoverMissingAssetDeps 按已安装集合真实重算可用/缺失/原因；
 *     blueprint-azpkg 既有分发校验语义不被改坏。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  assetDependenciesOf, assetDepStateOf, blueprintDepOpenCheckOf, missingAssetDepsOf, recoverMissingAssetDeps,
} from './blueprint-dep-recovery.ts'
import {
  blueprintDependenciesOf, blueprintDependencyStem, hdaDependenciesOf, validateDistributedBlueprint,
} from './blueprint-azpkg.ts'
import { assetLibraryEntries } from './node-blueprint-manager.ts'
import { resetBlueprintDiscoveryPreferences } from './blueprint-discovery.ts'
import { resetHdaTypeRegistry } from './hda-type-registry.ts'
import { nodeRegistry } from './node-package-registry.ts'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts'

function makeBlueprint(id: string, name: string, opts: {
  types?: string[]; deps?: string[]; namespace?: string; assetVersion?: string
} = {}) {
  const types = opts.types || ['demo.city']
  const def = {
    id,
    name,
    display_name: name,
    category: '用户',
    version: 1,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [{ id: 'out_1', label: '输出' }],
    nodes: types.map((t, i) => ({ id: i + 1, type: t, data: {} })),
    links: [],
  }
  const meta = {
    ...initialBlueprintHdaMeta(opts.namespace || 'user', opts.assetVersion || '1.0.0'),
    ...(opts.deps ? { dependencies: opts.deps } : {}),
  }
  return withBlueprintHdaMeta(def as Record<string, unknown>, meta as never)
}

describe('G9 · 蓝图资产级缺依赖：卸载标红 / 补齐自动恢复 / 版本后缀不参与身份', () => {
  const registered = new Set<string>()
  let seq = 0

  function registerFakePackage(id: string, types: string[]): void {
    const nodeDefs: Record<string, unknown> = {}
    for (const t of types) nodeDefs[t] = { name: t }
    nodeRegistry.registerPackage({
      manifest: { id, version: '1.0.0', types } as never,
      nodeDefs,
    } as never)
    registered.add(id)
  }

  beforeEach(() => {
    resetHdaTypeRegistry()
    resetBlueprintDiscoveryPreferences()
    seq++
  })

  afterEach(() => {
    for (const id of [...registered]) {
      try { nodeRegistry.unregisterPackage(id) } catch { /* 已卸载 */ }
    }
    registered.clear()
  })

  it('卸载蓝图依赖的节点包→资产条目不可用并列出缺失包名、打开返回可读原因；重装→自动恢复可用', () => {
    const cityPkg = `dep-city-${seq}`
    const libPkg = `dep-lib-${seq}`
    registerFakePackage(cityPkg, ['demo.city::2.0'])
    registerFakePackage(libPkg, ['lib.foo::1', 'lib.bar'])

    const defs = {
      bp_city: makeBlueprint('bp_city', '城市资产', {
        types: ['demo.city::2'], deps: ['lib.foo::2.0', 'lib.bar@1.2'],
      }),
      bp_need_other: makeBlueprint('bp_need_other', '缺包资产', { types: ['other.tool'] }),
    }

    // 版本后缀不参与身份判定：节点 type 引用与 HDA dependencies 都归一到干名
    expect(blueprintDependencyStem('demo.city::2.0')).toBe('demo.city')
    expect(blueprintDependencyStem('lib.bar@1.2')).toBe('lib.bar')
    expect(blueprintDependenciesOf(defs.bp_city)).toEqual(['demo.city'])
    expect(hdaDependenciesOf(defs.bp_city)).toEqual(['lib.foo', 'lib.bar'])
    expect(assetDependenciesOf(defs.bp_city)).toEqual(['demo.city', 'lib.bar', 'lib.foo'])

    // 初始清单：依赖齐全的资产可用（别处同名不同版本不算缺失）；缺 other.tool 的条目直接标红
    let rows = assetLibraryEntries(defs)
    let city = rows.find((r: any) => r.id === 'bp_city') as any
    expect(city).toMatchObject({ available: true, status: '可用', availabilityReason: '', missingDeps: [], openable: true, openNotice: '' })
    let other = rows.find((r: any) => r.id === 'bp_need_other') as any
    expect(other).toMatchObject({ available: false, status: '不可用', missingDeps: ['other.tool'], missingPackages: ['other.tool'], openable: false })
    expect(other.availabilityReason).toContain('缺少节点包：other.tool')
    expect(other.openNotice).toContain('无法打开蓝图「缺包资产」')
    expect(other.openNotice).toContain('other.tool')

    // 打开前函数层检查：齐全可开；缺包返回可读原因且不抛错
    expect(blueprintDepOpenCheckOf(defs.bp_city, new Set(['demo.city::7.0', 'lib.foo@0.1', 'lib.bar::9'])))
      .toMatchObject({ ok: true, reason: '', missing: [] })
    const blockedOpen = blueprintDepOpenCheckOf(defs.bp_city, new Set([libPkg, cityPkg, 'lib.foo::1', 'lib.bar']))
    expect(blockedOpen.ok).toBe(false)
    expect(blockedOpen.missing).toEqual(['demo.city'])
    expect(blockedOpen.reason).toContain('缺少节点包：demo.city')
    expect(blockedOpen.notice).toContain('无法打开蓝图「城市资产」')

    // 卸载某份蓝图依赖的节点包：下一次刷新清单即从可用变红并列出缺失包名
    expect(nodeRegistry.unregisterPackage(cityPkg)).toBe(true)
    rows = assetLibraryEntries(defs)
    city = rows.find((r: any) => r.id === 'bp_city') as any
    expect(city.available).toBe(false)
    expect(city.status).toBe('不可用')
    expect(city.missingDeps).toEqual(['demo.city'])
    expect(city.availabilityReason).toContain('缺少节点包：demo.city')
    expect(city.openable).toBe(false)
    expect(city.openNotice).toContain('无法打开蓝图「城市资产」')
    expect(city.openNotice).toContain('demo.city')
    const state = assetDepStateOf(defs.bp_city, new Set(['lib.foo', 'lib.bar', libPkg]))
    expect(state).toMatchObject({ available: false, status: '不可用', missing: ['demo.city'] })
    expect(state.recoveryReason).toContain('缺少节点包：demo.city')
    expect(state.recoveryReason).toContain('自动恢复')

    // 重新装上缺失包：同一份 defs 再算清单自动转回可用（无需重启/重开图）
    registerFakePackage(cityPkg, ['demo.city::2.0'])
    rows = assetLibraryEntries(defs)
    city = rows.find((r: any) => r.id === 'bp_city') as any
    expect(city).toMatchObject({
      available: true, status: '可用', availabilityReason: '', missingDeps: [], missingPackages: [], openable: true, openNotice: '',
    })
    expect(blueprintDepOpenCheckOf(defs.bp_city, new Set(['demo.city', 'lib.foo', 'lib.bar'])))
      .toMatchObject({ ok: true, reason: '', missing: [] })
    // 另一份缺包资产仍保持标红，不受影响
    other = rows.find((r: any) => r.id === 'bp_need_other') as any
    expect(other).toMatchObject({ available: false, status: '不可用' })
    expect(other.missingDeps).toEqual(['other.tool'])
  })

  it('recoverMissingAssetDeps 按已安装集合重算可用/缺失/缺失包名/恢复原因；版本后缀不参与身份且分发校验语义不变', () => {
    const def = makeBlueprint('bp_ver', '版本资产', {
      types: ['demo.city::2'], deps: ['lib.foo::2.0', 'lib.bar@1.2'],
    })
    const defs = {
      bp_ver: def,
      bp_broken: { id: 'bp_broken', name: '坏资产', display_name: '坏资产', version: 1, nodes: [], links: [] },
    }

    // 空已安装集合：依赖全缺（按干名列出），条目不可用并带恢复/打开原因
    const none = recoverMissingAssetDeps(defs, new Set())
    const missRow = none.byKey.bp_ver!
    expect(missRow).toMatchObject({
      id: 'bp_ver', defKey: 'bp_ver', definitionValid: true, available: false, status: '不可用',
      missing: ['demo.city', 'lib.bar', 'lib.foo'], missingPackages: ['demo.city', 'lib.bar', 'lib.foo'],
    })
    expect(missRow.reason).toBe('缺少节点包：demo.city、lib.bar、lib.foo')
    expect(missRow.availabilityReason).toBe(missRow.reason)
    expect(missRow.recoveryReason).toContain('自动恢复')
    expect(missRow.openNotice).toContain('无法打开蓝图「版本资产」')
    expect(none.missingByKey.bp_ver).toEqual(['demo.city', 'lib.bar', 'lib.foo'])
    expect(none.byId.bp_ver!.id).toBe('bp_ver')

    // 已安装包/类型带不同版本后缀仍满足同一身份：不算缺失
    const installedDiffVersion = new Set(['demo.city::999.0', 'lib.foo@9.1', 'lib.bar::1'])
    expect(missingAssetDepsOf(def, installedDiffVersion)).toEqual([])
    expect(missingAssetDepsOf(def, new Set(['demo.city::2']))).toEqual(['lib.bar', 'lib.foo'])
    const ready = recoverMissingAssetDeps(defs, installedDiffVersion)
    expect(ready.byKey.bp_ver).toMatchObject({
      available: true, status: '可用', missing: [], missingPackages: [], reason: '', availabilityReason: '', openNotice: '',
    })
    expect(ready.byKey.bp_ver!.recoveryReason).toContain('依赖齐全')
    // 定义读坏（无节点无接口）的条目仍不可用，不被依赖齐全掩盖
    expect(ready.byKey.bp_broken).toMatchObject({ definitionValid: false, available: false, status: '不可用' })
    expect(ready.byKey.bp_broken!.reason).toContain('定义缺少节点与接口内容')
    expect(ready.byKey.bp_broken!.openNotice).toContain('无法打开蓝图「坏资产」')

    // 既有分发校验语义不变：未声明内部依赖仍报错；声明带版本后缀的同一依赖视为已声明且可用
    const undeclared = validateDistributedBlueprint(makeBlueprint('bp_undeclared', '未声明', { types: ['demo.city::2'], namespace: 'acme' }))
    expect(undeclared.ok).toBe(false)
    expect(undeclared.errors.some((e) => e.includes('未声明内部依赖类型：demo.city'))).toBe(true)
    const declared = makeBlueprint('bp_declared', '已声明', {
      types: ['demo.city::2'], deps: ['demo.city::2.0'], namespace: 'acme',
    })
    const okCheck = validateDistributedBlueprint(declared, { availableTypes: ['demo.city::3.0', 'lib.other@2'] })
    expect(okCheck.ok).toBe(true)
    expect(okCheck.dependencies).toEqual(['demo.city'])
    const missingType = validateDistributedBlueprint(declared, { availableTypes: ['lib.other'] })
    expect(missingType.ok).toBe(false)
    expect(missingType.errors.some((e) => e.includes('缺少依赖的节点类型') && e.includes('demo.city'))).toBe(true)
  })

  it('真机接线：已装清单必须读壳节点定义表（_nodesDef），否则 gate 关掉全部误报可用；节点类型到齐后自动转回可用', async () => {
    // 隔离实例实测：NodeRegistry.listPackages() 与 nodeGraph.recordsLoaded() 均为空，已装类型只存在于
    // 壳 node-registry 的 _nodesDef；旧实现清单 size=0 ⇒ gate 关 ⇒ 资产库所有行「可用」。这里用真实
    // loadNodeDefs（stub /object_info）验证：清单来自 _nodesDef，缺类型标红、类型补齐自动恢复。
    const { vi } = await import('vitest')
    vi.resetModules()
    const mkDef = (name: string) => ({
      name, display_name: name, category: '通用', description: 'x', color: '#4F8CFF',
      input: { required: {}, optional: {} }, output: ['DATA'], output_name: ['OUT'],
      input_port_types: {}, output_port_types: { OUT: 'DATA' },
    })
    const def = {
      id: 'bp_shell_wire', name: '壳表接线蓝图', display_name: '壳表接线蓝图', category: '用户', version: 1,
      inputs: [{ id: 'in_1', label: '输入' }], outputs: [{ id: 'out_1', label: '输出' }],
      nodes: [{ id: 'n1', type: 'wire.needpkg', data: {} }], links: [],
    }
    let objectInfo: Record<string, unknown> = { 'wire.have': mkDef('wire.have') }
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => objectInfo }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const reg = await import('./node-registry.ts')
      await reg.loadNodeDefs(true)
      expect(reg.registeredNodeTypeIds()).toContain('wire.have')
      const mgr = await import('./node-blueprint-manager.ts')
      let rows = mgr.assetLibraryEntries({ bp_shell_wire: def }) as any[]
      let row = rows.find((r) => r.id === 'bp_shell_wire')
      expect(row.available).toBe(false)
      expect(row.status).toBe('不可用')
      expect(row.missingPackages).toEqual(['wire.needpkg'])
      expect(row.availabilityReason).toContain('缺少节点包：wire.needpkg')

      // 节点类型补齐（下一次 /object_info 带回 wire.needpkg）→ 同一份 defs 再算清单转回可用
      objectInfo = { 'wire.have': mkDef('wire.have'), 'wire.needpkg': mkDef('wire.needpkg') }
      await reg.loadNodeDefs(true)
      rows = mgr.assetLibraryEntries({ bp_shell_wire: def }) as any[]
      row = rows.find((r) => r.id === 'bp_shell_wire')
      expect(row.available).toBe(true)
      expect(row.status).toBe('可用')
      expect(row.missingPackages).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  }, 15000)
})
