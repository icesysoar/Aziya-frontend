// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteHdaType, getHdaType, hdaDocRef, hdaTypeIdOf, isHdaDocRef, listHdaTypes,
  ownersOfHdaType, registerHdaType, releaseHdaRef, resetHdaTypeRegistry,
  resolveHdaRef, retainHdaRef, trackHdaDocRefs, updateHdaType, upsertHdaType,
} from './hda-type-registry.ts'
import {
  blueprintAssetIdentityOf, hdaTypeIdOfDef, hdaTypeRefOf,
  initialBlueprintHdaMeta, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import {
  compactWorkflow, expandWorkflow, getBlueprintDef, loadBlueprintDefs, syncBlueprint,
} from './node-blueprint-manager.ts'

const nodesOf = (def: unknown): any[] => ((def as any)?.nodes as any[]) || []

function legacyBlueprint(name = '旧流程', city = '北京', version = 2) {
  return {
    id: 'bp_old', name, display_name: name, category: '用户', version,
    inputs: [{ id: 'in_1', label: '城市', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } }],
    outputs: [], links: [],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city } } }],
  }
}

describe('D1 · HDA 资产类型注册表', () => {
  beforeEach(() => resetHdaTypeRegistry())

  it('类型 id = 归属::名字，注册后可查可列；同 id 重复注册判红', () => {
    expect(hdaTypeIdOf('user', 'myNode')).toBe('user::myNode')
    expect(hdaTypeIdOf('', 'myNode')).toBe('user::myNode')
    expect(hdaTypeIdOf('Team', '  Flow A  ')).toBe('team::Flow A')
    expect(() => hdaTypeIdOf('user', '')).toThrow(/不能为空/)
    const t = registerHdaType({ namespace: 'user', name: 'myNode', version: 1, definition: { nodes: [{ id: 'n1' }] } })
    expect(t.id).toBe('user::myNode')
    expect(t.namespace).toBe('user')
    expect(t.name).toBe('myNode')
    expect(t.version).toBe(1)
    expect(getHdaType('user::myNode')?.definition).toEqual({ nodes: [{ id: 'n1' }] })
    expect(getHdaType('user', 'myNode')?.id).toBe('user::myNode')
    expect(listHdaTypes().map((x) => x.id)).toEqual(['user::myNode'])
    expect(() => registerHdaType({ namespace: 'user', name: 'myNode', version: 1, definition: { nodes: [{ id: 'n1' }] } })).toThrow(/重复/)
    expect(() => registerHdaType({ namespace: 'user', name: 'myNode', version: 2 })).toThrow(/重复/)
    registerHdaType({ namespace: 'team', name: 'myNode', version: 1 })
    expect(listHdaTypes().map((x) => x.id).sort()).toEqual(['team::myNode', 'user::myNode'])
    expect(() => registerHdaType({ namespace: 'user', name: '' })).toThrow(/不能为空/)
    expect(() => registerHdaType({ namespace: 'user', name: 'badver', version: 0 })).toThrow(/版本/)
  })

  it('文档只存引用：改定义后两个引用实例都解析到新内容，版本递增并标 outdated', () => {
    registerHdaType({ namespace: 'user', name: 'myNode', version: 1, definition: { nodes: [{ id: 'n1', type: 'demo.a' }], label: 'v1' } })
    const ref = hdaDocRef('user::myNode', 1)
    expect(ref).toEqual({ $hdaRef: 'user::myNode', version: 1 })
    expect(hdaDocRef('user::myNode')).toEqual({ $hdaRef: 'user::myNode', version: 1 })
    expect(isHdaDocRef(ref)).toBe(true)
    expect(isHdaDocRef({ $hdaRef: 'user::myNode', version: 0 })).toBe(false)
    expect(isHdaDocRef({ nodes: [{ id: 'n1' }] })).toBe(false)
    expect(() => hdaDocRef('no-namespace', 1)).toThrow(/归属::名字/)
    const instanceA: Record<string, any> = { id: 'instA', data: { hdaRef: { ...ref } } }
    const instanceB: Record<string, any> = { id: 'instB', data: { hdaRef: { ...ref } } }
    expect(JSON.stringify(instanceA)).not.toContain('demo.a')
    const before = resolveHdaRef(instanceA.data.hdaRef)
    expect(before.ok).toBe(true)
    expect(before.outdated).toBe(false)
    expect(before.requestedVersion).toBe(1)
    expect(before.version).toBe(1)
    expect((before.definition as any).label).toBe('v1')
    const updated = updateHdaType('user::myNode', { nodes: [{ id: 'n1', type: 'demo.a' }], label: 'v2' })
    expect(updated.version).toBe(2)
    const afterA = resolveHdaRef(instanceA.data.hdaRef)
    const afterB = resolveHdaRef(instanceB.data.hdaRef)
    expect(afterA.ok && afterB.ok).toBe(true)
    expect((afterA.definition as any).label).toBe('v2')
    expect((afterB.definition as any).label).toBe('v2')
    expect(afterA.version).toBe(2)
    expect(afterA.outdated).toBe(true)
    expect(afterA.type?.version).toBe(2)
    expect(instanceA.data.hdaRef).toEqual(ref)
    expect(instanceB.data.hdaRef).toEqual(ref)
    expect(resolveHdaRef({ $hdaRef: 'user::nope', version: 1 })).toMatchObject({ ok: false, reason: 'unknown-type' })
    expect(resolveHdaRef({ $hdaRef: 'user::myNode', version: 1 })).toMatchObject({ ok: true, typeId: 'user::myNode' })
    expect(resolveHdaRef({ foo: 1 })).toMatchObject({ ok: false, reason: 'bad-ref' })
  })

  it('被文档/实例引用时删除判红，释放引用后才允许删除', () => {
    registerHdaType({ namespace: 'user', name: 'locked', version: 1, definition: { nodes: [] } })
    const ref = hdaDocRef('user::locked', 1)
    expect(retainHdaRef('inst-1', ref)).toBe(true)
    trackHdaDocRefs('doc-1', { nodes: [{ id: 'r1', data: { hdaRef: ref } }, { id: 'r2', data: { hdaRef: { $hdaRef: 'team::other', version: 1 } } }] })
    expect(ownersOfHdaType('user::locked')).toEqual(['doc-1', 'inst-1'])
    const blocked = deleteHdaType('user::locked')
    expect(blocked.ok).toBe(false)
    expect((blocked as any).reason).toBe('in-use')
    expect((blocked as any).owners).toEqual(['doc-1', 'inst-1'])
    expect(getHdaType('user::locked')).not.toBeNull()
    releaseHdaRef('inst-1')
    trackHdaDocRefs('doc-1', { nodes: [{ id: 'r2', data: { hdaRef: { $hdaRef: 'team::other', version: 1 } } }] })
    expect(ownersOfHdaType('user::locked')).toEqual([])
    expect(deleteHdaType('user::locked')).toEqual({ ok: true })
    expect(getHdaType('user::locked')).toBeNull()
    expect(deleteHdaType('user::locked')).toEqual({ ok: false, reason: 'not-found' })
  })

  it('upsert 同步：同内容幂等，同版本改内容升版，旧版本不覆盖高版本', () => {
    const first = upsertHdaType({ id: 'team::sync', version: 1, definition: { nodes: [{ id: 'n1' }] } })
    expect(first.id).toBe('team::sync')
    expect(first.version).toBe(1)
    const same = upsertHdaType({ id: 'team::sync', version: 1, definition: { nodes: [{ id: 'n1' }] } })
    expect(same.version).toBe(1)
    const changed = upsertHdaType({ id: 'team::sync', version: 1, definition: { nodes: [{ id: 'n1' }, { id: 'n2' }] } })
    expect(changed.version).toBe(2)
    const newer = upsertHdaType({ id: 'team::sync', version: 5, definition: { nodes: [{ id: 'n3' }] } })
    expect(newer.version).toBe(5)
    const stale = upsertHdaType({ id: 'team::sync', version: 2, definition: { nodes: [{ id: 'old' }] } })
    expect(stale.version).toBe(5)
    expect((stale.definition as any).nodes).toEqual([{ id: 'n3' }])
    expect(() => updateHdaType('team::sync', {}, { version: 5 })).toThrow(/版本/)
    expect(() => updateHdaType('team::missing', {})).toThrow(/不存在/)
  })

  it('蓝图定义桥接：身份带类型 id，hdaTypeRefOf 只产出引用（旧定义无 __hda 亦可）', () => {
    const legacy = legacyBlueprint('老流程', '北京', 2)
    expect(hdaTypeIdOfDef(legacy)).toBe('user::老流程')
    expect(hdaTypeRefOf(legacy)).toEqual({ $hdaRef: 'user::老流程', version: 2 })
    const ident = blueprintAssetIdentityOf(legacy)
    expect(ident.assetId).toBe('user:bp_old')
    expect(ident.typeId).toBe('user::老流程')
    expect(ident.typeRef).toEqual({ $hdaRef: 'user::老流程', version: 2 })
    const hda = withBlueprintHdaMeta({ ...legacy, version: 3, name: '新流程', display_name: '展示名' }, initialBlueprintHdaMeta('team', '1.0.0'))
    expect(hdaTypeIdOfDef(hda)).toBe('team::新流程')
    expect(hdaTypeRefOf(hda)).toEqual({ $hdaRef: 'team::新流程', version: 3 })
    expect(hdaTypeRefOf({})).toBeNull()
  })
})

describe('D1 · node-blueprint-manager 走 HDA 注册表（旧文档兼容）', () => {
  const originalFetch = globalThis.fetch
  let backendDefs: Record<string, any> = {}
  let failDefs = false
  let calls: string[] = []

  beforeEach(() => {
    resetHdaTypeRegistry()
    backendDefs = {}
    failDefs = false
    calls = []
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input)
      calls.push(url + ' ' + String(init?.method || 'GET'))
      if (url.endsWith('/api/subgraph/defs')) {
        if (failDefs) return { ok: false, status: 503, json: async () => ({ success: false }) }
        return { ok: true, status: 200, json: async () => ({ success: true, defs: JSON.parse(JSON.stringify(backendDefs)), name_index: { '旧流程': 'bp_old' } }) }
      }
      if (url.endsWith('/api/subgraph/sync')) {
        const body = JSON.parse(String(init?.body || '{}'))
        if (body && body.definition) backendDefs.bp_old = { ...backendDefs.bp_old, ...body.definition, id: 'bp_old', name: body.name || '旧流程' }
        return { ok: true, status: 200, json: async () => ({ success: true }) }
      }
      return { ok: false, status: 404, json: async () => ({ success: false }) }
    }) as unknown as typeof fetch
  })

  afterEach(() => { globalThis.fetch = originalFetch })

  it('loadBlueprintDefs 把旧蓝图登记为 HDA 类型；旧紧凑引用可展开，压缩后只留引用', async () => {
    backendDefs = { bp_old: legacyBlueprint() }
    const { defs } = await loadBlueprintDefs(true)
    expect(defs.bp_old).toBeTruthy()
    const type = getHdaType('user::旧流程')
    expect(type).not.toBeNull()
    expect(type?.version).toBe(2)
    expect(nodesOf(type?.definition).length).toBe(1)
    expect(calls.some((c) => c.includes('/api/subgraph/defs'))).toBe(true)

    const legacyWf: any = {
      last_node_id: 10, nodes: [{ id: 1, type: 'bp_old', data: {} }],
      definitions: { subgraphs: [{ id: 'bp_old', name: '旧流程', version: 2 }] },
    }
    const expanded = await expandWorkflow(legacyWf, false)
    const sg = expanded.definitions.subgraphs[0]
    expect(nodesOf(sg).length).toBe(1)
    expect(typeof nodesOf(sg)[0].id).toBe('number')

    const compacted = await compactWorkflow({
      last_node_id: 10, nodes: [{ id: 1, type: 'bp_old', data: {} }],
      definitions: { subgraphs: [JSON.parse(JSON.stringify(legacyBlueprint()))] },
    }, false)
    const csg = compacted.definitions.subgraphs[0]
    expect(csg.nodes).toBeUndefined()
    expect(csg).toMatchObject({ id: 'bp_old', name: '旧流程', version: 2 })
    expect(JSON.stringify(csg)).not.toContain('demo.city')
  })

  it('syncBlueprint 写回后两处引用解析到新定义；清单读取失败时旧定义仍从注册表可读', async () => {
    backendDefs = { bp_old: legacyBlueprint('旧流程', '北京', 2) }
    await loadBlueprintDefs(true)
    const ref = hdaTypeRefOf(legacyBlueprint('旧流程', '北京', 2))!
    expect(ref).toEqual({ $hdaRef: 'user::旧流程', version: 2 })
    const instanceA = { id: 'a', data: { hdaRef: { ...ref } } }
    const instanceB = { id: 'b', data: { hdaRef: { ...ref } } }
    expect((resolveHdaRef(instanceA.data.hdaRef).definition as any).nodes[0].data.widgetValues.city).toBe('北京')

    await syncBlueprint('bp_old', '旧流程', legacyBlueprint('旧流程', '上海', 3))
    const ra = resolveHdaRef(instanceA.data.hdaRef)
    const rb = resolveHdaRef(instanceB.data.hdaRef)
    expect(ra.ok && rb.ok).toBe(true)
    expect(ra.version).toBe(3)
    expect(ra.outdated).toBe(true)
    expect((ra.definition as any).nodes[0].data.widgetValues.city).toBe('上海')
    expect((rb.definition as any).nodes[0].data.widgetValues.city).toBe('上海')

    failDefs = true
    const failed = await loadBlueprintDefs(true)
    expect(failed.defs).toEqual({})
    expect(getBlueprintDef('bp_old')).not.toBeNull()
    expect((getBlueprintDef('旧流程') as any)?.name).toBe('旧流程')
    const wf: any = { last_node_id: 1, nodes: [], definitions: { subgraphs: [{ id: 'bp_old', name: '旧流程', version: 3 }] } }
    const expanded = await expandWorkflow(wf, false)
    expect(nodesOf(expanded.definitions.subgraphs[0]).length).toBe(1)
    const refWf: any = { last_node_id: 1, nodes: [], definitions: { subgraphs: [{ $hdaRef: 'user::旧流程', version: 2 }] } }
    const expandedRef = await expandWorkflow(refWf, false)
    expect((nodesOf(expandedRef.definitions.subgraphs[0])[0] as any).data.widgetValues.city).toBe('上海')
  })
})
