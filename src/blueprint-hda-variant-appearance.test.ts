// @vitest-environment node
// H7：一份 HDA 四变体绑定四档（先写失败测试，再写实现）
// 口径：同一 HDA 的四个变体与 H1 四档闭表一一对应；切档只改外观元数据与 H6 呈现注入，
//       不触发内部子图重算、不改 typeVersion / 资产身份 / 执行缓存键；纯函数、确定性、加法改动。
import { describe, expect, it } from 'vitest'
import {
  BLUEPRINT_HDA_APPEARANCE_KEY, BLUEPRINT_HDA_PARAM_KEY,
  bindVariantAppearance, contentSnapshotOfDef, hdaTypeIdOfDef,
  hdaVariantInstanceIdOf, initialBlueprintHdaMeta, readBlueprintHdaMeta,
  variantAppearanceBindingsOf, withBlueprintHdaMeta, withBlueprintVariants,
} from './blueprint-hda.ts'
import { HDA_APPEARANCE_PROFILE_IDS, isHdaAppearanceProfileId } from './hda-appearance-registry.ts'
import { injectScopedProfile } from './ui-hda-appearance-injector.ts'
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { DEFAULT_NETWORK_CONTEXT, adaptNodeDefinition } from './node-runtime-contract.ts'
import { cacheKeyFor, stableFingerprint } from './node-cook-cache.ts'
import { handleWorkflowMetaRoutes } from '../node-packages/routes/core/routes-workflow.ts'

function fourVariantDef(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const base = {
    id: 'bp_hda_four', name: '四变体HDA', display_name: '四变体HDA', category: '用户', version: 2,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [{ id: 'out_1', label: '输出' }],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [{ id: 'l1', source: { nodeId: 'n1', portId: 'out_1' }, target: { nodeId: 'n2', portId: 'in_1' } }],
    ...extra,
  }
  return withBlueprintVariants(
    withBlueprintHdaMeta(base, { ...initialBlueprintHdaMeta('user', '1.2.0'), typeVersion: 2 }),
    [
      { id: 'v.dsh', name: 'DSH 变体', widgetValues: { city: '北京' } },
      { id: 'v.workbuddy', name: 'WorkBuddy 变体', widgetValues: { city: '上海' } },
      { id: 'v.evox', name: 'EvoX 变体', widgetValues: { city: '深圳' } },
      { id: 'v.trae', name: 'Trae 变体', widgetValues: { city: '杭州' } },
    ],
  )
}

function subgraphFingerprint(def: Record<string, unknown>): string | null {
  return stableFingerprint(contentSnapshotOfDef(def))
}

function cookCacheKey(def: Record<string, unknown>): string | null {
  return cacheKeyFor({
    namespace: 'graph',
    nodeId: String(def.id),
    nodeType: 'bp_hda_four',
    context: DEFAULT_NETWORK_CONTEXT,
    definition: adaptNodeDefinition('bp_hda_four', {
      cacheable: true,
      timeDependent: false,
      input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} },
      output_name: ['OUT'],
      input_port_types: { IN: 'DATA' },
      output_port_types: { OUT: 'DATA' },
    }),
    parameters: {},
    inputs: { IN: 'x' },
    subgraph: contentSnapshotOfDef(def),
    scope: 'wf:page',
  })
}

describe('H7 · 一份 HDA 四变体绑定四档', () => {
  it('1. 同一 HDA 四变体一一对应四个登记档名，纯函数、确定性、幂等', () => {
    const def = fourVariantDef()
    const before = JSON.stringify(def)
    const bound = bindVariantAppearance(def)

    expect(JSON.stringify(def)).toBe(before)
    expect(bound).not.toBe(def)
    expect(JSON.stringify(bound)).not.toBe(before)

    const bindings = variantAppearanceBindingsOf(bound)
    expect(bindings.map((b) => b.variantId)).toEqual(['v.dsh', 'v.workbuddy', 'v.evox', 'v.trae'])
    expect(bindings.map((b) => b.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    expect(new Set(bindings.map((b) => b.profileId)).size).toBe(4)
    for (const b of bindings) expect(isHdaAppearanceProfileId(b.profileId)).toBe(true)
    expect(bindings.map((b) => b.instanceId)).toEqual([
      'bp_hda_four::v.dsh', 'bp_hda_four::v.workbuddy', 'bp_hda_four::v.evox', 'bp_hda_four::v.trae',
    ])

    const slot = (bound.params as any)[BLUEPRINT_HDA_PARAM_KEY]
    expect(slot.variants.map((v: any) => v[BLUEPRINT_HDA_APPEARANCE_KEY])).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    // 不复用 H3 元级外观档字段；只挂在变体元数据上
    expect(BLUEPRINT_HDA_APPEARANCE_KEY in slot).toBe(false)
    expect(readBlueprintHdaMeta(bound).typeVersion).toBe(2)
    expect(hdaTypeIdOfDef(bound)).toBe('user::四变体HDA::2')

    const again = bindVariantAppearance(bound)
    expect(JSON.stringify(again)).toBe(JSON.stringify(bound))
    expect(variantAppearanceBindingsOf(again)).toEqual(bindings)
  })

  it('2. 切换档位只改外观元数据/呈现注入，不触发内部子图重算或改 typeVersion / 缓存键', () => {
    const bound = bindVariantAppearance(fourVariantDef())
    const beforeContent = subgraphFingerprint(bound)
    const beforeCache = cookCacheKey(bound)
    const beforeMeta = readBlueprintHdaMeta(bound)
    const beforeCss = Object.fromEntries(variantAppearanceBindingsOf(bound).map((b) => {
      const r = injectScopedProfile({ profileId: b.profileId, instanceId: b.instanceId })
      expect(r.ok).toBe(true)
      expect(r.gate.ok).toBe(true)
      return [b.variantId, r.css]
    }))

    const switched = bindVariantAppearance(bound, { variantId: 'v.dsh', profileId: 'trae' })
    const afterBindings = variantAppearanceBindingsOf(switched)
    expect(afterBindings.map((b) => b.profileId)).toEqual(['trae', 'workbuddy', 'evox', 'trae'])
    expect(afterBindings.map((b) => b.instanceId)).toEqual(variantAppearanceBindingsOf(bound).map((b) => b.instanceId))

    // 除目标变体的外观档外，其余字段（含子图定义、版本、历史、其余变体）逐字节不变
    const boundSlot = (bound.params as any)[BLUEPRINT_HDA_PARAM_KEY]
    const switchedSlot = (switched.params as any)[BLUEPRINT_HDA_PARAM_KEY]
    expect(switchedSlot.variants.map((v: any) => ({ ...v, [BLUEPRINT_HDA_APPEARANCE_KEY]: undefined })))
      .toEqual(boundSlot.variants.map((v: any) => ({ ...v, [BLUEPRINT_HDA_APPEARANCE_KEY]: undefined })))
    expect({ ...switched, params: {} }).toEqual({ ...bound, params: {} })
    expect(subgraphFingerprint(switched)).toBe(beforeContent)
    expect(cookCacheKey(switched)).toBe(beforeCache)
    expect(cookCacheKey(switched)).not.toBeNull()

    const afterMeta = readBlueprintHdaMeta(switched)
    expect(afterMeta.typeVersion).toBe(beforeMeta.typeVersion)
    expect(afterMeta.upgradeVersion).toBe(beforeMeta.upgradeVersion)
    expect(afterMeta.assetVersion).toBe(beforeMeta.assetVersion)
    expect(afterMeta.history).toEqual(beforeMeta.history)
    expect(hdaTypeIdOfDef(switched)).toBe(hdaTypeIdOfDef(bound))
    expect(hdaVariantInstanceIdOf(switched, 'v.dsh')).toBe('bp_hda_four::v.dsh')

    // 呈现注入按 H6 作用域改变目标变体 CSS，其他变体 CSS 逐字节不变
    const afterCss = Object.fromEntries(afterBindings.map((b) => {
      const r = injectScopedProfile({ profileId: b.profileId, instanceId: b.instanceId })
      expect(r.ok).toBe(true)
      expect(r.gate.ok).toBe(true)
      return [b.variantId, r.css]
    }))
    expect(afterCss['v.dsh']).not.toBe(beforeCss['v.dsh'])
    expect(afterCss['v.dsh']).toContain('[data-hda-instance-id="bp_hda_four::v.dsh"]')
    expect(afterCss['v.workbuddy']).toBe(beforeCss['v.workbuddy'])
    expect(afterCss['v.evox']).toBe(beforeCss['v.evox'])
    expect(afterCss['v.trae']).toBe(beforeCss['v.trae'])

    // 再定向切回另一变体即可恢复四档一一对应，仍不改子图与缓存键
    const swapped = bindVariantAppearance(switched, { variantId: 'v.trae', profileId: 'dsh' })
    expect(variantAppearanceBindingsOf(swapped).map((b) => b.profileId)).toEqual(['trae', 'workbuddy', 'evox', 'dsh'])
    expect(new Set(variantAppearanceBindingsOf(swapped).map((b) => b.profileId)).size).toBe(4)
    expect(subgraphFingerprint(swapped)).toBe(beforeContent)
    expect(cookCacheKey(swapped)).toBe(beforeCache)
  })

  it('3. 保存/同步往返保留四变体外观绑定与 typeVersion，切档后仍不升版', () => {
    const store: Record<string, unknown> = {}
    const bound = bindVariantAppearance(fourVariantDef())
    const out: { code?: number; body?: Record<string, unknown> } = {}
    handleWorkflowMetaRoutes({
      method: 'POST', path: '/api/subgraph/sync', q: new Map(), json: { id: 'bp_hda_four', name: '四变体HDA', definition: bound },
      res: {}, send: (_res: unknown, code: number, obj: Record<string, unknown>) => { out.code = code; out.body = obj },
      objectInfoPayload: () => ({}), subgraphsStore: store, persistSubgraphs: () => {},
      WORKFLOWS_ROOT: '', pageWorkflows: {}, getPageWf: () => null,
    } as never)
    expect(out.code).toBe(200)
    const saved = canonicalBlueprintDef(store.bp_hda_four as Record<string, unknown>, 'bp_hda_four')!
    expect(variantAppearanceBindingsOf(saved).map((b) => b.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    expect(readBlueprintHdaMeta(saved).typeVersion).toBe(2)

    const switched = bindVariantAppearance(saved as unknown as Record<string, unknown>, { variantId: 'v.evox', profileId: 'dsh' })
    expect(variantAppearanceBindingsOf(switched).map((b) => b.profileId)).toEqual(['dsh', 'workbuddy', 'dsh', 'trae'])
    expect(readBlueprintHdaMeta(switched).typeVersion).toBe(2)
  })

  it('4. 老蓝图无变体外观绑定时行为逐字节不变', () => {
    const legacy: Record<string, unknown> = {
      id: 'bp_legacy_h7', name: '老HDA', display_name: '老HDA', category: '用户', version: 2,
      inputs: [{ id: 'in_1', label: '输入' }], outputs: [],
      nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }], links: [],
    }
    const bound = bindVariantAppearance(legacy)
    expect(JSON.stringify(bound)).toBe(JSON.stringify(legacy))
    expect(variantAppearanceBindingsOf(legacy)).toEqual([])
    expect(readBlueprintHdaMeta(legacy).appearanceProfile).toBeUndefined()
    const written = withBlueprintHdaMeta(legacy, { ...initialBlueprintHdaMeta('user', '1.0.0') })
    expect((written.params as any)[BLUEPRINT_HDA_PARAM_KEY].appearanceProfile).toBeUndefined()
    expect(variantAppearanceBindingsOf(written)).toEqual([])
  })

  it('5. 非法档名 / 未知变体 / 重复档绑定 / 超四变体判红；坏槽位读回落不抛', () => {
    const bound = bindVariantAppearance(fourVariantDef())
    expect(() => bindVariantAppearance(bound, { variantId: 'v.dsh', profileId: 'fifth' })).toThrow(/外观档/)
    expect(() => bindVariantAppearance(bound, { variantId: 'v.missing', profileId: 'dsh' })).toThrow(/变体不存在/)
    const five = withBlueprintVariants(fourVariantDef(), [
      ...readBlueprintHdaMeta(fourVariantDef()).variants,
      { id: 'v.fifth', name: '第五变体', widgetValues: {} },
    ])
    expect(() => bindVariantAppearance(five)).toThrow(/最多四个变体/)

    // 默认一一绑定遇到手工写入的重复档判红，不猜档
    const duplicated: Record<string, unknown> = fourVariantDef()
    const dupSlot = (duplicated.params as any)[BLUEPRINT_HDA_PARAM_KEY]
    dupSlot.variants[0][BLUEPRINT_HDA_APPEARANCE_KEY] = 'trae'
    dupSlot.variants[1][BLUEPRINT_HDA_APPEARANCE_KEY] = 'trae'
    expect(() => bindVariantAppearance(duplicated)).toThrow(/一一对应|重复|已绑/)

    const broken = JSON.parse(JSON.stringify(bound))
    broken.params[BLUEPRINT_HDA_PARAM_KEY].variants[0][BLUEPRINT_HDA_APPEARANCE_KEY] = 'fifth'
    expect(variantAppearanceBindingsOf(broken).map((b) => b.variantId)).toEqual(['v.workbuddy', 'v.evox', 'v.trae'])
  })
})
