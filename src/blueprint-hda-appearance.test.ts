// @vitest-environment node
// H3：蓝图元数据支持外观档与保存/同步往返（纯函数、确定性、加法改动）
import { describe, expect, it } from 'vitest'
import {
  BLUEPRINT_HDA_PARAM_KEY, blueprintAssetIdentityOf, blueprintInternalNameOf,
  hdaTypeIdOfDef, increaseMajorTypeVersion, increaseMinorVersion,
  initialBlueprintHdaMeta, normalizeBlueprintAppearance, readBlueprintHdaMeta,
  sealBlueprintHdaDef, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import { HDA_APPEARANCE_PROFILE_IDS, isHdaAppearanceProfileId } from './hda-appearance-registry.ts'
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { handleWorkflowMetaRoutes } from '../node-packages/routes/core/routes-workflow.ts'

function baseDef(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'bp_appearance', name: '外观蓝图', display_name: '外观蓝图', category: '用户', version: 2,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [],
    ...extra,
  }
}

function withAppearance(id: string, typeVersion = 1, assetVersion = '1.0.0') {
  return withBlueprintHdaMeta(baseDef(), {
    ...initialBlueprintHdaMeta('user', assetVersion),
    typeVersion,
    appearanceProfile: normalizeBlueprintAppearance(id)!,
  })
}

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

describe('H3 · normalizeBlueprintAppearance 与 H1 档名闭表一致', () => {
  it('1. 四档合法值原样归一，非法值一律 null（不猜、不回落成假档）', () => {
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      expect(normalizeBlueprintAppearance(id)).toBe(id)
      expect(isHdaAppearanceProfileId(normalizeBlueprintAppearance(id))).toBe(true)
    }
    for (const bad of ['fifth', 'deepseek', 'neutral', 'DSH', 'dsh ', '', ' ', null, undefined, 1, {}, [], true]) {
      expect(normalizeBlueprintAppearance(bad)).toBeNull()
    }
    const input = Object.freeze({ id: 'dsh' })
    expect(normalizeBlueprintAppearance(input)).toBeNull()
    expect(JSON.stringify(input)).toBe('{"id":"dsh"}')
  })
})

describe('H3 · 外观档字段纳入保存/同步往返白名单', () => {
  it('2. 四档逐一经 withBlueprintHdaMeta / JSON / canonicalBlueprintDef 往返不丢档位，typeVersion 不变', () => {
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      const def = withAppearance(id, 2)
      expect((def.params as any)[BLUEPRINT_HDA_PARAM_KEY].appearanceProfile).toBe(id)
      const round = canonicalBlueprintDef(JSON.parse(JSON.stringify(def)))!
      expect(round).toBeTruthy()
      expect(readBlueprintHdaMeta(round).appearanceProfile).toBe(id)
      expect(readBlueprintHdaMeta(round).typeVersion).toBe(2)
      expect(hdaTypeIdOfDef(round)).toBe('user::外观蓝图::2')
      expect(blueprintAssetIdentityOf(round).typeVersion).toBe(2)
    }
  })

  it('3. 切换外观档只改档位字段，不产生新 typeVersion 或新类型 id', () => {
    const dsh = withAppearance('dsh', 2, '1.2.0')
    const before = JSON.stringify(dsh)
    const trae = withBlueprintHdaMeta(dsh, { ...readBlueprintHdaMeta(dsh), appearanceProfile: 'trae' })
    expect(JSON.stringify(dsh)).toBe(before)
    expect(readBlueprintHdaMeta(trae).appearanceProfile).toBe('trae')
    expect(readBlueprintHdaMeta(trae).typeVersion).toBe(2)
    expect(hdaTypeIdOfDef(trae)).toBe(hdaTypeIdOfDef(dsh))
    expect(blueprintInternalNameOf(readBlueprintHdaMeta(trae), '外观蓝图')).toBe('user::外观蓝图::2')
    // 切回原档同样不升版
    const back = withBlueprintHdaMeta(trae, { ...readBlueprintHdaMeta(trae), appearanceProfile: 'dsh' })
    expect(readBlueprintHdaMeta(back).appearanceProfile).toBe('dsh')
    expect(readBlueprintHdaMeta(back).typeVersion).toBe(2)
  })

  it('4. 保存/同步往返 1 次档位一致、typeVersion 不变；切档二次同步仍不升版', () => {
    const store: Record<string, unknown> = {}
    const def = withAppearance('workbuddy', 2, '1.2.0')
    const out = routeCtx(store, 'POST', '/api/subgraph/sync', {
      id: 'bp_appearance', name: '外观蓝图', definition: def,
    })
    expect(out.code).toBe(200)
    const saved = canonicalBlueprintDef(store.bp_appearance as Record<string, unknown>, 'bp_appearance')!
    expect(readBlueprintHdaMeta(saved).appearanceProfile).toBe('workbuddy')
    expect(readBlueprintHdaMeta(saved).typeVersion).toBe(2)
    expect((saved.params as any)[BLUEPRINT_HDA_PARAM_KEY].appearanceProfile).toBe('workbuddy')

    const switched = withBlueprintHdaMeta(saved as unknown as Record<string, unknown>, {
      ...readBlueprintHdaMeta(saved), appearanceProfile: 'evox',
    })
    const out2 = routeCtx(store, 'POST', '/api/subgraph/save', {
      id: 'bp_appearance', name: '外观蓝图', subgraph: switched,
    })
    expect(out2.code).toBe(200)
    const saved2 = canonicalBlueprintDef(store.bp_appearance as Record<string, unknown>, 'bp_appearance')!
    expect(readBlueprintHdaMeta(saved2).appearanceProfile).toBe('evox')
    expect(readBlueprintHdaMeta(saved2).typeVersion).toBe(2)
    expect(readBlueprintHdaMeta(saved2).upgradeVersion).toBe(2)
    expect(hdaTypeIdOfDef(saved2)).toBe('user::外观蓝图::2')
  })

  it('5. 显式升版动作保留外观档；非法档名写入判红、坏槽位读取回落不抛', () => {
    const def = withAppearance('trae')
    const resealed = sealBlueprintHdaDef(def, { ...def, version: 3 }, {})
    expect(readBlueprintHdaMeta(resealed).appearanceProfile).toBe('trae')
    expect(readBlueprintHdaMeta(def).appearanceProfile).toBe('trae')
    expect(readBlueprintHdaMeta(def).typeVersion).toBe(1)
    expect(readBlueprintHdaMeta(increaseMinorVersion(def).def!).appearanceProfile).toBe('trae')
    expect(readBlueprintHdaMeta(increaseMajorTypeVersion(def).def!).appearanceProfile).toBe('trae')

    expect(() => withBlueprintHdaMeta(def, { ...readBlueprintHdaMeta(def), appearanceProfile: 'fifth' as any }))
      .toThrow(/外观档/)
    const broken = JSON.parse(JSON.stringify(def))
    broken.params[BLUEPRINT_HDA_PARAM_KEY].appearanceProfile = 'fifth'
    expect(readBlueprintHdaMeta(broken).appearanceProfile).toBeUndefined()
    expect(readBlueprintHdaMeta(broken).typeVersion).toBe(1)
  })

  it('6. 老蓝图无外观档字段时行为逐字节不变（不新增键、不改写槽位）', () => {
    const legacy = baseDef()
    const meta = readBlueprintHdaMeta(legacy)
    expect(meta.appearanceProfile).toBeUndefined()
    expect('appearanceProfile' in meta).toBe(false)
    const written = withBlueprintHdaMeta(legacy, { ...initialBlueprintHdaMeta('user', '1.0.0') })
    const slot = (written.params as any)[BLUEPRINT_HDA_PARAM_KEY]
    expect('appearanceProfile' in slot).toBe(false)
    expect(JSON.stringify(written)).toBe(JSON.stringify({
      ...legacy,
      params: {
        __hda: {
          namespace: 'user', typeVersion: 1, upgradeVersion: 2,
          assetVersion: '1.0.0', icon: '', source: 'user', history: [], variants: [],
        },
      },
    }))
  })
})
