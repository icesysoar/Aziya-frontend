// @vitest-environment node
/**
 * Houdini HDA 1:1 核心数据模型（2026-12-25）
 * 覆盖 SPEC §4.1 / §4.5：双版本（typeVersion 进内部名 / upgradeVersion 兼容升级）、
 * 定义新元数据（icon/source）、内部名解析、HDA 注册表多版本并存、保存不自动改版本。
 */
import { describe, expect, it } from 'vitest'
import {
  blueprintAssetIdentityOf, blueprintInternalNameOf, parseBlueprintInternalName,
  hdaTypeIdOfDef, hdaTypeRefOf, increaseMajorTypeVersion, increaseMinorVersion,
  initialBlueprintHdaMeta, readBlueprintHdaMeta, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import {
  getHdaType, latestHdaTypes, listHdaTypes, resetHdaTypeRegistry, resolveHdaRef,
  hdaDocRef, upsertHdaType,
} from './hda-type-registry.ts'
import { canonicalBlueprintDef, findBlueprintDef } from './node-blueprint-ref.ts'
import { handleWorkflowMetaRoutes } from '../node-packages/routes/core/routes-workflow.ts'

function baseDef(extra: Record<string, unknown> = {}) {
  return {
    id: 'bp_city', name: '城市清理', display_name: '城市清理', category: '用户', version: 2,
    inputs: [{ id: 'in_1', label: '城市' }],
    outputs: [{ id: 'out_1', label: '结果' }],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [],
    ...extra,
  }
}

describe('HDA 1:1 · 定义元数据与内部名（SPEC §4.1）', () => {
  it('元数据落 params.__hda 并经形状判据往返不丢（typeVersion/upgradeVersion/icon/source）', () => {
    const hda = withBlueprintHdaMeta(baseDef(), {
      ...initialBlueprintHdaMeta('team', '1.2.0'),
      typeVersion: 3, icon: 'boxes', source: 'workflow',
    })
    const round = canonicalBlueprintDef(JSON.parse(JSON.stringify(hda)))!
    expect(round).toBeTruthy()
    const meta = readBlueprintHdaMeta(round)
    expect(meta).toMatchObject({
      namespace: 'team', typeVersion: 3, upgradeVersion: 2, assetVersion: '1.2.0',
      icon: 'boxes', source: 'workflow',
    })
    expect(round.display_name).toBe('城市清理')
    expect(round.category).toBe('用户')
    // 旧定义无新字段：按默认回落，不报错
    const legacy = readBlueprintHdaMeta(baseDef())
    expect(legacy).toMatchObject({ namespace: 'user', typeVersion: 1, upgradeVersion: 2, icon: '', source: 'user' })
  })

  it('内部名 = 归属::名字[::typeVersion]，解析往返且非法判 null', () => {
    expect(blueprintInternalNameOf({ namespace: 'user', typeVersion: 1 }, '城市清理')).toBe('user::城市清理')
    expect(blueprintInternalNameOf({ namespace: 'team', typeVersion: 2 }, '城市清理')).toBe('team::城市清理::2')
    expect(parseBlueprintInternalName('user::城市清理')).toEqual({ namespace: 'user', name: '城市清理', typeVersion: 1 })
    expect(parseBlueprintInternalName('team::城市清理::2')).toEqual({ namespace: 'team', name: '城市清理', typeVersion: 2 })
    expect(parseBlueprintInternalName('没有归属')).toBeNull()
    expect(parseBlueprintInternalName('user::')).toBeNull()
    expect(parseBlueprintInternalName('user::名字::0')).toBeNull()
    expect(parseBlueprintInternalName('user::名字::x')).toBeNull()
  })

  it('typeVersion 进 HDA 类型 id：v1 保持旧 id，破坏性改版得到独立类型 id', () => {
    expect(hdaTypeIdOfDef(baseDef())).toBe('user::城市清理')
    const v2 = withBlueprintHdaMeta(baseDef(), { ...initialBlueprintHdaMeta('user', '1.0.0'), typeVersion: 2 })
    expect(hdaTypeIdOfDef(v2)).toBe('user::城市清理::2')
    expect(hdaTypeRefOf(v2)).toEqual({ $hdaRef: 'user::城市清理::2', version: 2 })
    const ident = blueprintAssetIdentityOf(v2)
    expect(ident.typeVersion).toBe(2)
    expect(ident.internalName).toBe('user::城市清理::2')
  })
})

describe('HDA 1:1 · 两套版本分工（SPEC §4.5）', () => {
  it('兼容升级（Increase Minor）：同 id / 同类型名，upgradeVersion 与资产版本 +1，旧内容封历史', () => {
    const v1 = withBlueprintHdaMeta(baseDef({ version: 1 }), initialBlueprintHdaMeta('user', '1.0.0'))
    const r = increaseMinorVersion(v1)
    expect(r.ok).toBe(true)
    const next = r.def as Record<string, unknown>
    expect(next.id).toBe('bp_city')
    expect(hdaTypeIdOfDef(next)).toBe('user::城市清理')
    const meta = readBlueprintHdaMeta(next)
    expect(meta.upgradeVersion).toBe(2)
    expect(meta.typeVersion).toBe(1)
    expect(meta.assetVersion).toBe('1.0.1')
    expect(meta.history).toHaveLength(1)
    expect(meta.history[0]).toMatchObject({ version: 1, assetVersion: '1.0.0' })
  })

  it('破坏性改版（Increase Major）：内部名 typeVersion+1，新定义独立 id，旧定义原样保留', () => {
    const v1 = withBlueprintHdaMeta(baseDef({ version: 2 }), initialBlueprintHdaMeta('team', '1.2.0'))
    const before = JSON.stringify(v1)
    const r = increaseMajorTypeVersion(v1)
    expect(r.ok).toBe(true)
    const next = r.def as Record<string, unknown>
    expect(next.id).not.toBe('bp_city')
    expect(JSON.stringify(v1)).toBe(before) // 原定义一个字节不动
    const meta = readBlueprintHdaMeta(next)
    expect(meta).toMatchObject({ namespace: 'team', typeVersion: 2, upgradeVersion: 1, assetVersion: '1.0.0' })
    expect(meta.history).toEqual([])
    expect(hdaTypeIdOfDef(next)).toBe('team::城市清理::2')
    expect(hdaTypeIdOfDef(v1)).toBe('team::城市清理')
    expect((next.nodes as unknown[]).length).toBe(1)
    expect(r.previousTypeId).toBe('team::城市清理')
    expect(r.typeId).toBe('team::城市清理::2')
  })

  it('保存定义本身不改版本：只有显式升级动作才推进版本', () => {
    const v1 = withBlueprintHdaMeta(baseDef({ version: 1 }), initialBlueprintHdaMeta('user', '1.0.0'))
    const resealed = withBlueprintHdaMeta(baseDef({ version: 1, display_name: '只改标签' }), readBlueprintHdaMeta(v1))
    expect(readBlueprintHdaMeta(resealed).upgradeVersion).toBe(1)
    expect(readBlueprintHdaMeta(resealed).assetVersion).toBe('1.0.0')
  })
})

describe('HDA 1:1 · 注册表多版本并存与解析（SPEC §4.5）', () => {
  it('v1 / v2 是各自独立的类型：旧引用仍解析旧版，新引用解析新版，默认列表取最高版', () => {
    resetHdaTypeRegistry()
    const v1 = withBlueprintHdaMeta(baseDef({ version: 1 }), initialBlueprintHdaMeta('user', '1.0.0'))
    const r = increaseMajorTypeVersion(v1)
    const v2 = r.def as Record<string, unknown>
    // 注册表不在这里自动装载，直接按类型 id 注册（等价 node-blueprint-manager.syncHdaTypeFromDef）
    upsertHdaType({ id: hdaTypeRefOf(v1)!.$hdaRef, version: 1, definition: v1 as never })
    upsertHdaType({ id: hdaTypeRefOf(v2)!.$hdaRef, version: 1, definition: v2 as never })
    expect(listHdaTypes().map((t) => t.id).sort()).toEqual(['user::城市清理', 'user::城市清理::2'])
    expect(getHdaType('user::城市清理')?.id).toBe('user::城市清理')
    expect(getHdaType('user::城市清理::2')?.id).toBe('user::城市清理::2')
    expect(getHdaType('user::城市清理::2')?.typeVersion).toBe(2)
    expect(getHdaType('user::城市清理')?.name).toBe('城市清理')
    expect(getHdaType('user::城市清理::2')?.name).toBe('城市清理')
    const oldHit = resolveHdaRef(hdaDocRef('user::城市清理', 1))
    expect(oldHit.ok && oldHit.typeId).toBe('user::城市清理')
    const newHit = resolveHdaRef(hdaDocRef('user::城市清理::2', 1))
    expect(newHit.ok && newHit.typeId).toBe('user::城市清理::2')
    const latest = latestHdaTypes()
    expect(latest.map((t) => t.id)).toEqual(['user::城市清理::2'])
    expect(latestHdaTypes({ allVersions: true }).map((t) => t.id).sort()).toEqual(['user::城市清理', 'user::城市清理::2'])
  })

  it('findBlueprintDef 认内部名（带/不带 typeVersion），不带版本默认最高版', () => {
    const v1 = withBlueprintHdaMeta(baseDef({ version: 1 }), initialBlueprintHdaMeta('user', '1.0.0'))
    const v2 = increaseMajorTypeVersion(v1).def as Record<string, unknown>
    const defs = { bp_city: v1, [String(v2.id)]: v2 }
    expect(findBlueprintDef(defs, 'user::城市清理')?.id).toBe(v2.id)
    expect(findBlueprintDef(defs, 'user::城市清理::1')?.id).toBe('bp_city')
    expect(findBlueprintDef(defs, 'user::城市清理::2')?.id).toBe(v2.id)
  })
})

describe('HDA 1:1 · 服务端保存/同步不自动改版本、元数据不丢', () => {
  function routeCtx(store: Record<string, unknown>, method: string, path: string, json: Record<string, unknown>) {
    const out: { code?: number; body?: Record<string, unknown> } = {}
    const ctx = {
      method, path, q: new Map(), json,
      res: {},
      send: (_res: unknown, code: number, obj: Record<string, unknown>) => { out.code = code; out.body = obj },
      objectInfoPayload: () => ({}),
      subgraphsStore: store,
      persistSubgraphs: () => {},
      WORKFLOWS_ROOT: '', pageWorkflows: {}, getPageWf: () => null,
    }
    handleWorkflowMetaRoutes(ctx as never)
    return out
  }

  it('同一份定义重复 sync 版本不自动 +1，__hda 元数据完整保留', () => {
    const store: Record<string, unknown> = {}
    const def = withBlueprintHdaMeta(baseDef({ version: 2 }), {
      ...initialBlueprintHdaMeta('team', '1.2.0'), typeVersion: 2, icon: 'boxes', source: 'workflow',
    })
    routeCtx(store, 'POST', '/api/subgraph/sync', { id: 'bp_city', name: '城市清理', definition: def })
    const saved = store.bp_city as Record<string, unknown>
    const meta1 = readBlueprintHdaMeta(saved)
    expect(meta1).toMatchObject({ namespace: 'team', typeVersion: 2, upgradeVersion: 2, assetVersion: '1.2.0', icon: 'boxes', source: 'workflow' })
    routeCtx(store, 'POST', '/api/subgraph/sync', { id: 'bp_city', name: '城市清理', definition: def })
    expect((store.bp_city as Record<string, unknown>).version).toBe(2)
    expect(readBlueprintHdaMeta(store.bp_city)).toMatchObject({ typeVersion: 2, upgradeVersion: 2 })
  })

  it('/api/subgraph/defs 的 name_index 指向同名类型里最高 typeVersion 的那份', () => {
    const v1 = withBlueprintHdaMeta(baseDef({ id: 'bp_v1', version: 1 }), initialBlueprintHdaMeta('user', '1.0.0'))
    const v2 = withBlueprintHdaMeta(baseDef({ id: 'bp_v2', version: 1 }), { ...initialBlueprintHdaMeta('user', '1.0.0'), typeVersion: 2 })
    const store: Record<string, unknown> = { bp_v1: v1, bp_v2: v2 }
    const out = routeCtx(store, 'GET', '/api/subgraph/defs', {})
    const names = (out.body as { name_index: Record<string, string> }).name_index
    expect(names['城市清理']).toBe('bp_v2')
  })
})
