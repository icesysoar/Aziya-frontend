// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  UnifiedAssetRegistry, assetVersionRegistryOf, toSharedAssetVariant,
  unifyPackageCompositeDef, unifyUserBlueprintDef,
} from './blueprint-asset-unify.ts'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta, withBlueprintVariants } from './blueprint-hda.ts'
import { validateNodeDef } from './node-def-schema.ts'

function userDef() {
  let def: Record<string, unknown> = withBlueprintHdaMeta({
    id: 'bp_u1', name: '通用流程', display_name: '通用流程', category: '用户', version: 2,
    inputs: [{ id: 'p1', label: '输入' }], outputs: [], nodes: [{ id: 'n1', type: 'demo.a' }], links: [],
    params: { input: { optional: {} }, input_order: { required: [], optional: [] } },
  }, { ...initialBlueprintHdaMeta('user', '1.1.0'), history: [
    { version: 1, assetVersion: '1.0.0', content: { inputs: [], outputs: [], nodes: [{ id: 'old', type: 'demo.a' }], links: [] } },
  ] })
  def = withBlueprintVariants(def, [{ id: 'v.fast', name: '快档', widgetValues: { speed: 9 } }])
  return def
}

function packageComposite(type = 'demo/flow') {
  return {
    type, name: '包内流程', display_name: '包内流程', category: '通用', description: '测试复合节点', color: '#4F8CFF', version: 1,
    subgraph: {
      inputs: [{ id: 'in_1', label: '输入' }], outputs: [{ id: 'out_1', label: '输出' }],
      nodes: [{ id: 'n1', type: 'demo.a' }], links: [],
      params: { __hda: {
        namespace: 'demo', assetVersion: '2.0.0', history: [],
        variants: [{ id: 'v.safe', name: '稳档', widgetValues: { speed: 1 } }],
      } },
    },
  }
}

describe('M4-d 第二片 · 用户蓝图与包内复合节点统一资产形状', () => {
  it('两种来源归一成同一形状：归属、语义版本、接口、历史、变体齐全且不改原存储', () => {
    const u = unifyUserBlueprintDef(userDef())!
    const p = unifyPackageCompositeDef(packageComposite())!
    expect(u.source).toBe('user')
    expect(p.source).toBe('package')
    for (const d of [u, p]) {
      expect(d.namespace).toBeTruthy()
      expect(d.assetVersion).toMatch(/^\d+\.\d+\.\d+$/)
      expect(Array.isArray(d.inputs) && Array.isArray(d.outputs) && Array.isArray(d.nodes) && Array.isArray(d.links)).toBe(true)
      expect(d.variants.length).toBe(1)
      expect(d.storageRef.startsWith('/api/subgraph/defs:') || d.storageRef.startsWith('nodeDefs:')).toBe(true)
    }
    expect(u.namespace).toBe('user')
    expect(p.namespace).toBe('demo')
    expect(p.assetVersion).toBe('2.0.0')
    expect(p.variants[0].id).toBe('v.safe')
    expect(packageComposite().subgraph.params.__hda.variants[0].id).toBe('v.safe')
  })

  it('存量旧蓝图无 __hda 也能归一，整数版本确定性回落', () => {
    const u = unifyUserBlueprintDef({ id: 'old', name: '旧', version: 3, inputs: [{ id: 'i' }], outputs: [], nodes: [{ id: 'n', type: 'demo.a' }], links: [] })!
    expect(u.namespace).toBe('user')
    expect(u.assetVersion).toBe('3.0.0')
    expect(u.variants).toEqual([])
    expect(u.history).toEqual([])
  })

  it('版本别名表与变体注册表共用：旧版解析到当前，未登记旧版如实报 known=false', () => {
    const u = unifyUserBlueprintDef(userDef())!
    const p = unifyPackageCompositeDef(packageComposite())!
    const reg = assetVersionRegistryOf(u)
    expect(reg.resolve('user/通用流程::1.0.0')).toMatchObject({ known: true, version: '1.1.0', upgraded: true })
    expect(reg.resolve('user/通用流程::9.9.9')).toMatchObject({ known: false })
    const shared = new UnifiedAssetRegistry({ bp_u1: userDef() }, { 'demo/flow': packageComposite() })
    const uv = shared.variantsOf('user/通用流程', '1.1.0')
    const pv = shared.variantsOf('demo/flow', '2.0.0')
    expect(uv.map((v) => v.id)).toEqual(['v.fast'])
    expect(pv.map((v) => v.id)).toEqual(['v.safe'])
    expect(shared.variantsOf('demo/flow', '1.0.0')).toEqual([])
    expect(toSharedAssetVariant(p, p.variants[0]).assetType).toBe('demo/包内流程::2.0.0')
  })

  it('同名跨来源冲突确定：用户定义优先且冲突如实登记，裸名歧义不猜', () => {
    let same: Record<string, unknown> = withBlueprintHdaMeta({
      id: 'bp_same', name: '包内流程', display_name: '包内流程', version: 1,
      inputs: [{ id: 'i' }], outputs: [], nodes: [{ id: 'n', type: 'demo.a' }], links: [],
    }, initialBlueprintHdaMeta('demo', '1.0.0'))
    same = withBlueprintVariants(same, [])
    const reg = new UnifiedAssetRegistry({ bp_same: same }, { 'demo/flow': packageComposite() })
    expect(reg.conflicts.some((c) => c.includes('覆盖包内'))).toBe(true)
    expect(reg.find('包内流程')?.source).toBe('user')
    expect(reg.find('包内流程', { source: 'package' })?.source).toBe('package')
  })

  it('包内复合节点通过 §9 结构校验，归一过程不破坏 C1–C5', () => {
    const def = packageComposite()
    expect(validateNodeDef(def).valid).toBe(true)
    expect(validateNodeDef({ ...def, subgraph: { ...def.subgraph, nodes: [] } }).valid).toBe(false)
    expect(unifyPackageCompositeDef(def)!.nodes.length).toBe(1)
  })
})
