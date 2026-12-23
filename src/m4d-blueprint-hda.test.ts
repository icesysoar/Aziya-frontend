// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  BLUEPRINT_HDA_PARAM_KEY, blueprintAssetIdentityOf, blueprintQualifiedName,
  bumpBlueprintAssetVersion, findBlueprintHistoryVersion, initialBlueprintHdaMeta,
  readBlueprintHdaMeta, sealBlueprintHdaDef, validateBlueprintNamespace,
  withBlueprintHdaMeta, withBlueprintVariants,
} from './blueprint-hda.ts'
import {
  applyBlueprintVariantToNode, blueprintVariantsOfNode, findBlueprintDef,
  findBlueprintVariantOfNode, hydrateBlueprintRefs, stripBlueprintHydration,
} from './node-blueprint-ref.ts'
import { applyBlueprintVersionChoice, blueprintVersionDiff, collectBlueprintParams, sealBlueprintDef, writeBackBlueprintVersion } from './node-blueprint-versioning.ts'
import { planParamRows } from './node-param-plan.ts'
import { serializeNodes, deserializeNodes } from './wf-workflow-storage.ts'

function legacyDef(name = '老流程') {
  return {
    id: 'bp_legacy', name, display_name: name, category: '用户', version: 2,
    inputs: [{ id: 'in_1', label: '城市', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } }],
    outputs: [], nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }], links: [],
  }
}

function hdaDef() {
  return withBlueprintHdaMeta({ ...legacyDef('新流程'), version: 1 }, initialBlueprintHdaMeta('user', '1.0.0'))
}

function refNode(def: Record<string, unknown>) {
  return { id: 'r1', type: '容器', position: { x: 0, y: 0 }, data: { blueprintId: def.id, blueprintName: def.name, locked: true } }
}

describe('M4-d 第一片 · 蓝图资产身份与历史版本', () => {
  it('旧蓝图无 __hda 也照常水合，身份按整数版本确定性回落', () => {
    const def = legacyDef()
    const ident = blueprintAssetIdentityOf(def)
    expect(ident.assetVersion).toBe('2.0.0')
    expect(ident.namespace).toBe('user')
    expect(ident.assetId).toBe('user:bp_legacy')
    const [node] = hydrateBlueprintRefs([refNode(def)], { bp_legacy: def }) as any[]
    expect(node.data.bpHydrated).toBe(true)
    expect(node.data.bpAssetVersion).toBe('2.0.0')
    expect(node.data.bpNamespace).toBe('user')
    expect(node.data.bpVersion).toBe(2)
  })

  it('写回新版本时旧内容封进历史表，可回退任意历史版本而非只有上一版', () => {
    const v1 = hdaDef()
    const v2 = sealBlueprintHdaDef(v1, { ...v1, version: 2, nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '上海' } } }] }, { note: '改默认值' })
    const v3 = sealBlueprintHdaDef(v2, { ...v2, version: 3, nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '深圳' } } }] }, { breaking: true })
    const meta = readBlueprintHdaMeta(v3)
    expect(meta.assetVersion).toBe('1.1.0')
    expect(meta.history.map((h) => h.assetVersion)).toEqual(['1.0.0', '1.0.1'])
    expect((meta.history[0].content.nodes as any[])[0].data.widgetValues.city).toBe('北京')
    expect((findBlueprintHistoryVersion(v3, '1.0.0')?.content.nodes as any[])[0].data.widgetValues.city).toBe('北京')
    const data: Record<string, unknown> = { bpVersion: 3, bpHistory: meta.history, bpPinned: { nodes: [{ id: 'pinned' }] } }
    const r = applyBlueprintVersionChoice(data, 'rollback', null, '1.0.0')
    expect(r.ok).toBe(true)
    expect(data.bpVersion).toBe(1)
    expect(data.bpAssetVersion).toBe('1.0.0')
    expect((data.subgraph as any).nodes[0].data.widgetValues.city).toBe('北京')
    expect(data.bpRolledBack).toBe(true)
  })

  it('bpVersion 与资产版本一一对应，重复版本/非法版本/保留前缀均判红', () => {
    expect(bumpBlueprintAssetVersion('1.2.3', false)).toBe('1.2.4')
    expect(bumpBlueprintAssetVersion('1.2.3', true)).toBe('1.3.0')
    expect(() => withBlueprintHdaMeta(hdaDef(), { ...readBlueprintHdaMeta(hdaDef()), namespace: 'shell.agent' })).toThrow('保留前缀')
    expect(validateBlueprintNamespace('user.x')).toBe('')
    expect(validateBlueprintNamespace('shell.agent')).toContain('保留')
    const meta = readBlueprintHdaMeta(hdaDef())
    expect(() => withBlueprintHdaMeta(hdaDef(), { ...meta, assetVersion: 'bad' })).toThrow('非法')
    expect(() => withBlueprintHdaMeta({ ...hdaDef(), version: 3 }, { ...meta, assetVersion: '1.0.0', history: [
      { version: 1, assetVersion: '1.0.0', content: {} },
    ] })).toThrow('撞号')
    expect(() => withBlueprintHdaMeta({ ...hdaDef(), version: 3 }, { ...meta, assetVersion: '1.0.1', history: [
      { version: 1, assetVersion: '1.0.0', content: {} },
      { version: 2, assetVersion: '1.0.0', content: {} },
    ] })).toThrow('重复')
  })

  it('同名不同归属必须写全名才可命中，裸名有歧义时不猜', () => {
    const defA = withBlueprintHdaMeta({ ...hdaDef(), id: 'a', name: '同名', display_name: '同名' }, initialBlueprintHdaMeta('user', '1.0.0'))
    const defB = withBlueprintHdaMeta({ ...hdaDef(), id: 'b', name: '同名', display_name: '同名' }, initialBlueprintHdaMeta('team', '1.0.0'))
    const defs = { a: defA, b: defB }
    expect(findBlueprintDef(defs, 'a')).not.toBeNull()
    expect(findBlueprintDef(defs, '同名')).toBeNull()
    expect(findBlueprintDef(defs, 'user/同名')?.id).toBe('a')
    expect(findBlueprintDef(defs, 'team/同名')?.id).toBe('b')
    expect(findBlueprintDef(defs, '同名', { namespace: 'team' })?.id).toBe('b')
    expect(blueprintQualifiedName('team', '同名')).toBe('team/同名')
  })

  it('写回版本后 bpAssetVersion / bpHistory 同步到引用节点', () => {
    const v2 = sealBlueprintHdaDef(hdaDef(), { ...hdaDef(), version: 2 })
    const data: Record<string, unknown> = { bpVersion: 1 }
    writeBackBlueprintVersion(data, v2)
    expect(data.bpVersion).toBe(2)
    expect(data.bpAssetVersion).toBe('1.0.1')
    expect(data.bpNamespace).toBe('user')
    expect((data.bpHistory as unknown[]).length).toBe(1)
  })
})

describe('M4-d 第一片 · 蓝图变体与参数元信息透传', () => {
  it('变体按壳端口 id 一次写齐参数，不动身份与共享定义', () => {
    let def: Record<string, unknown> = hdaDef()
    def = withBlueprintVariants(def, [
      { id: 'v.cityA', name: '北京档', widgetValues: { city: '北京' } },
      { id: 'v.cityB', name: '上海档', widgetValues: { city: '上海' } },
    ])
    const [node] = hydrateBlueprintRefs([refNode(def)], { bp_legacy: def }) as any[]
    expect(blueprintVariantsOfNode(node).map((v) => v.id)).toEqual(['v.cityA', 'v.cityB'])
    const variant = findBlueprintVariantOfNode(node, 'v.cityB')
    expect(variant?.name).toBe('上海档')
    const next = applyBlueprintVariantToNode(node, variant!)
    expect(next.data.widgetValues.in_1).toBe('上海')
    expect(next.data.variantId).toBe('v.cityB')
    expect(next.data.blueprintId).toBe(node.data.blueprintId)
    expect(next.data.bpVersion).toBe(node.data.bpVersion)
    expect(next.data.locked).toBe(true)
    expect((def.params as any)?.[BLUEPRINT_HDA_PARAM_KEY]).toBeTruthy()
  })

  it('落盘去水合与工作流存读往返后变体与历史仍在', () => {
    let def = hdaDef()
    def = withBlueprintVariants(def, [{ id: 'v.cityA', name: '北京档', widgetValues: { city: '北京' } }])
    const [hydrated] = hydrateBlueprintRefs([refNode(def)], { bp_legacy: def }) as any[]
    const applied = applyBlueprintVariantToNode(hydrated, findBlueprintVariantOfNode(hydrated, 'v.cityA')!)
    const [stripped] = stripBlueprintHydration([applied]) as any[]
    expect(stripped.data.bpHydrated).toBeUndefined()
    expect(stripped.data.variantId).toBe('v.cityA')
    expect(stripped.data.bpAssetVersion).toBe('1.0.0')
    const [saved] = serializeNodes([stripped])
    const [loaded] = deserializeNodes([saved])
    expect(loaded.data.variantId).toBe('v.cityA')
    expect(loaded.data.bpAssetVersion).toBe('1.0.0')
    expect(loaded.data.blueprintId).toBe('bp_legacy')
  })

  it('提升参数继承 hint / disablewhen / group 并在参数规划中生效', () => {
    const specOf = (type: unknown, key: string): any => {
      if (type === 'demo.city' && key === 'city') return [['北京', '上海'], {
        widget_type: 'select', label: '城市', hint: '选一个城市',
        disablewhen: { key: 'mode', equals: 'auto' }, group: '目标',
      }]
      if (type === 'demo.city' && key === 'mode') return ['手动', { widget_type: 'text', label: '模式' }]
      return null
    }
    const sub = {
      inputs: [
        { id: 'p_city', label: '城市', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } },
        { id: 'p_mode', label: '模式', promotedFrom: { nodeId: 'n1', widgetKey: 'mode' } },
      ],
      nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京', mode: '手动' } } }],
      links: [],
    }
    const collected = collectBlueprintParams(sub, { specOf })
    const rows = planParamRows(collected.def, { city: '北京', mode: 'auto' })
    const city = rows.find((r) => r.key === 'city')!
    expect((collected.def.input?.optional?.city as any)?.[1]).toMatchObject({ hint: '选一个城市', group: '目标' })
    expect(city.help).toBe('选一个城市')
    expect(city.group).toBe('目标')
    expect(city.props.disabled).toBe(true)
    const rows2 = planParamRows(collected.def, { city: '北京', mode: '手动' })
    expect(rows2.find((r) => r.key === 'city')!.props.disabled).toBe(false)
  })

  it('sealBlueprintDef 不破坏 __hda，版本差异仍能用人话列出', () => {
    const def = hdaDef()
    const sealed = sealBlueprintDef(def)
    expect(readBlueprintHdaMeta(sealed).assetVersion).toBe('1.0.0')
    expect(blueprintVersionDiff(def, { ...sealed, version: 2 }).upgraded).toBe(true)
  })
})
