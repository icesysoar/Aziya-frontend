// @vitest-environment node
/**
 * 票 07 / G3：类型名版本段支持 Houdini 点分写法（::2.0 / ::19.1.3）。
 * 旧整数 ::2 行为完全不变；点分版本解析出主次/多段、写回保持原串不丢段；非法版本明确拒绝并给出可读错误。
 */
import { describe, expect, it } from 'vitest'
import {
  blueprintAssetIdentityOf, blueprintInternalNameOf, hdaTypeIdOfDef,
  increaseMajorTypeVersion, initialBlueprintHdaMeta, normalizeBlueprintTypeVersion,
  parseBlueprintInternalName, parseBlueprintTypeVersion, readBlueprintHdaMeta,
  validateBlueprintTypeVersion, withBlueprintHdaMeta,
} from './blueprint-hda.ts'

function baseDef(extra: Record<string, unknown> = {}) {
  return {
    id: 'bp_city', name: '城市清理', display_name: '城市清理', category: '用户', version: 1,
    inputs: [{ id: 'in_1', label: '城市' }],
    outputs: [{ id: 'out_1', label: '结果' }],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [],
    ...extra,
  }
}

describe('票 07 · 类型名点分版本段', () => {
  it('归属::名字::2.0 解析出主次版本，并经内部名/元数据写回同一串', () => {
    const parsed = parseBlueprintInternalName('user::城市清理::2.0')
    expect(parsed).toEqual({ namespace: 'user', name: '城市清理', typeVersion: '2.0' })
    expect(parseBlueprintTypeVersion(parsed!.typeVersion)).toMatchObject({
      version: '2.0', text: '2.0', segments: [2, 0], major: 2, minor: 0, patch: null,
    })
    // 直接由解析结果序列化回去，不丢 .0 段
    expect(blueprintInternalNameOf(parsed!, parsed!.name)).toBe('user::城市清理::2.0')

    // 经 withBlueprintHdaMeta 落 params.__hda，再 readBlueprintHdaMeta 读回仍是原串
    const def = withBlueprintHdaMeta(baseDef(), { ...initialBlueprintHdaMeta('user', '1.0.0'), typeVersion: '2.0' })
    expect(readBlueprintHdaMeta(def).typeVersion).toBe('2.0')
    expect(readBlueprintHdaMeta(JSON.parse(JSON.stringify(def))).typeVersion).toBe('2.0')
    expect(hdaTypeIdOfDef(def)).toBe('user::城市清理::2.0')
    const ident = blueprintAssetIdentityOf(def)
    expect(ident.internalName).toBe('user::城市清理::2.0')
    expect(ident.typeVersion).toBe('2.0')
    expect(ident.typeId).toBe('user::城市清理::2.0')
  })

  it('::19.1.3 三段版本可解析写回；旧 ::2 解析结果与旧行为完全一致', () => {
    const p3 = parseBlueprintInternalName('team::城市清理::19.1.3')
    expect(p3).toEqual({ namespace: 'team', name: '城市清理', typeVersion: '19.1.3' })
    expect(parseBlueprintTypeVersion('19.1.3')).toMatchObject({
      text: '19.1.3', segments: [19, 1, 3], major: 19, minor: 1, patch: 3,
    })
    expect(blueprintInternalNameOf(p3!, '城市清理')).toBe('team::城市清理::19.1.3')
    const def3 = withBlueprintHdaMeta(baseDef(), { ...initialBlueprintHdaMeta('team', '1.0.0'), typeVersion: '19.1.3' })
    expect(readBlueprintHdaMeta(def3).typeVersion).toBe('19.1.3')
    expect(hdaTypeIdOfDef(def3)).toBe('team::城市清理::19.1.3')

    // 旧整数写法：解析仍得 number 2（toEqual 形状不变），序列化仍是无前导 ::2，v1 仍省略
    const old = parseBlueprintInternalName('team::城市清理::2')
    expect(old).toEqual({ namespace: 'team', name: '城市清理', typeVersion: 2 })
    expect(typeof old!.typeVersion).toBe('number')
    expect(parseBlueprintInternalName('user::城市清理')).toEqual({ namespace: 'user', name: '城市清理', typeVersion: 1 })
    expect(blueprintInternalNameOf({ namespace: 'team', typeVersion: 2 }, '城市清理')).toBe('team::城市清理::2')
    expect(blueprintInternalNameOf({ namespace: 'team', typeVersion: 1 }, '城市清理')).toBe('team::城市清理')
    const def2 = withBlueprintHdaMeta(baseDef(), { ...initialBlueprintHdaMeta('team', '1.0.0'), typeVersion: 2 })
    expect(readBlueprintHdaMeta(def2).typeVersion).toBe(2)
    expect(hdaTypeIdOfDef(def2)).toBe('team::城市清理::2')
    const bumpedInt = increaseMajorTypeVersion(def2)
    expect(bumpedInt.ok).toBe(true)
    expect(hdaTypeIdOfDef(bumpedInt.def)).toBe('team::城市清理::3')
    // 点分版本上破坏性改版只升主段并保段（19.1.3 → 20.1.3）
    const bumpedDotted = increaseMajorTypeVersion(def3)
    expect(bumpedDotted.ok).toBe(true)
    expect(hdaTypeIdOfDef(bumpedDotted.def)).toBe('team::城市清理::20.1.3')
  })

  it('非法版本（::2.x 等非数字段）被拒绝并给出可读错误，不静默当成 1', () => {
    for (const bad of ['user::名字::2.x', 'user::名字::x', 'user::名字::0', 'user::名字::2.', 'user::名字::02.0', 'user::名字::2.0.x', 'user::名字::2..0']) {
      expect(parseBlueprintInternalName(bad)).toBeNull()
    }
    expect(normalizeBlueprintTypeVersion('2.x')).toBeNull()
    expect(normalizeBlueprintTypeVersion(2.5)).toBeNull()
    const err = validateBlueprintTypeVersion('2.x')
    expect(err).toContain('2.x')
    expect(err).toContain('点分数字版本')
    expect(validateBlueprintTypeVersion('2.0')).toBe('')
    expect(() => withBlueprintHdaMeta(baseDef(), { ...initialBlueprintHdaMeta('user', '1.0.0'), typeVersion: '2.x' }))
      .toThrow(/2\.x/)
    expect(() => blueprintInternalNameOf({ namespace: 'user', typeVersion: '2.x' }, '名字')).toThrow(/2\.x/)
  })
})
