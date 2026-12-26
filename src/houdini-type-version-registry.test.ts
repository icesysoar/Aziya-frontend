// @vitest-environment node
// R2：点分版本进 HDA 注册表 + 发现层/定义查找按段数值排序（2.10 > 2.9、19.1.3 > 2.0）
import { beforeEach, describe, expect, it } from 'vitest'
import {
  getHdaType, hdaDocRef, hdaTypeIdOf, latestHdaTypes, resetHdaTypeRegistry, upsertHdaType,
  type HdaType,
} from './hda-type-registry.ts'
import {
  blueprintAssetIdentityOf, compareBlueprintTypeVersions, hdaTypeIdOfDef, hdaTypeRefOf,
  initialBlueprintHdaMeta, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import { blueprintEntriesFromDefs, resetBlueprintDiscoveryPreferences } from './blueprint-discovery.ts'
import { findBlueprintDef } from './node-blueprint-ref.ts'

function defOf(id: string, name: string, typeVersion: string | number, marker = '') {
  const base = {
    id, name, display_name: name, category: '用户', version: 1,
    inputs: [{ id: 'in1', label: '输入' }], outputs: [{ id: 'out1', label: '输出' }],
    nodes: [{ id: 'n_' + marker, type: 'demo.city', position: { x: 0, y: 0 }, data: { marker } }],
    links: [],
  }
  return withBlueprintHdaMeta(base, { ...initialBlueprintHdaMeta('user', '1.0.0'), typeVersion })
}

describe('R2 · 点分版本注册表与排序', () => {
  beforeEach(() => {
    resetHdaTypeRegistry()
    resetBlueprintDiscoveryPreferences()
  })

  it('注册表接受点分版本 id 与 typeVersion：保段不丢 .0，非法版本明确报错', () => {
    expect(hdaTypeIdOf('user', '城市清理', '2.0')).toBe('user::城市清理::2.0')
    expect(hdaTypeIdOf('user', '城市清理', '19.1.3')).toBe('user::城市清理::19.1.3')
    const t = upsertHdaType({ id: 'user::城市清理::2.0', version: 1, definition: defOf('bp_d', '城市清理', '2.0', 'a') })
    expect(t.id).toBe('user::城市清理::2.0')
    expect(t.typeVersion).toBe('2.0')
    expect(getHdaType('user::城市清理::2.0')?.typeVersion).toBe('2.0')
    expect(hdaDocRef('user::城市清理::2.0', 1)).toEqual({ $hdaRef: 'user::城市清理::2.0', version: 1 })
    const byTv = upsertHdaType({ id: 'user::地形', typeVersion: '19.1.3', version: 1, definition: {} })
    expect(byTv.id).toBe('user::地形::19.1.3')
    expect(byTv.typeVersion).toBe('19.1.3')
    expect(() => hdaDocRef('user::城市清理::2.x', 1)).toThrow(/归属::名字/)
    expect(() => upsertHdaType({ id: 'user::盆地', typeVersion: '2.x', version: 1 })).toThrow(/版本/)
  })

  it('同名多版本取最高：2.10 > 2.9，19.1.3 > 2.0；比较器按段数值', () => {
    const defs = [
      defOf('bp_29', '清理', '2.9', '29'),
      defOf('bp_210', '清理', '2.10', '210'),
      defOf('bp_20', '城市', '2.0', '20'),
      defOf('bp_1913', '城市', '19.1.3', '1913'),
    ]
    for (const d of defs) upsertHdaType({ id: hdaTypeIdOfDef(d), version: 1, definition: d })
    expect(compareBlueprintTypeVersions('2.10', '2.9')).toBeGreaterThan(0)
    expect(compareBlueprintTypeVersions('2.0', 2)).toBe(0)
    expect(compareBlueprintTypeVersions('19.1.3', '2.0')).toBeGreaterThan(0)
    const latest = latestHdaTypes()
    const ids = latest.map((t) => t.id).sort()
    expect(ids).toEqual(['user::城市::19.1.3', 'user::清理::2.10'])
    // 显式列出全部版本仍有 4 份
    expect(latestHdaTypes({ allVersions: true }).length).toBe(4)
  })

  it('点分定义能产出 $hdaRef 并同步进注册表（不再返回 null）；发现层默认取最高版', () => {
    const dotted = defOf('bp_29', '清理', '2.9', '29')
    const newer = defOf('bp_210', '清理', '2.10', '210')
    expect(hdaTypeRefOf(dotted)).toEqual({ $hdaRef: 'user::清理::2.9', version: 1 })
    expect(hdaTypeRefOf(newer)).toEqual({ $hdaRef: 'user::清理::2.10', version: 1 })
    const ident = blueprintAssetIdentityOf(newer)
    expect(ident.typeId).toBe('user::清理::2.10')
    expect(ident.typeRef).toEqual({ $hdaRef: 'user::清理::2.10', version: 1 })
    for (const d of [dotted, newer]) {
      const ref = hdaTypeRefOf(d)!
      const t: HdaType = upsertHdaType({ id: ref.$hdaRef, version: ref.version, definition: d })
      expect(t.id).toBe(ref.$hdaRef)
    }
    const defs = { bp_29: dotted, bp_210: newer }
    const entries = blueprintEntriesFromDefs(defs, { allVersions: true })
    expect(entries.find((e) => e.id === 'bp_210')?.isCurrent).toBe(true)
    expect(entries.find((e) => e.id === 'bp_29')?.isCurrent).toBe(false)
    // 定义查找：两段默认取最高 2.10；三段点分精确取 2.9
    expect(findBlueprintDef(defs, 'user::清理::2.10')?.id).toBe('bp_210')
    expect(findBlueprintDef(defs, 'user::清理::2.9')?.id).toBe('bp_29')
    expect(findBlueprintDef(defs, 'user::清理')?.id).toBe('bp_210')
  })
})
