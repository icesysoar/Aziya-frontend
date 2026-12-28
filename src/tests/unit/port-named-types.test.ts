/* port-named-types.test.ts — T5 端口具名类型：PORT_TYPES 扩 wq.alpha + portTypeCheck。 */
import { describe, expect, it } from 'vitest'
import {
  PORT_FAMILIES,
  PORT_TYPES,
  checkCompatible,
  familyOf,
  getPortColor,
  getPortShape,
  portTypeCheck,
} from '../../node-port-types.ts'

// 既有 32 类型快照：色/形状/族/castTo 规则零改动基线
const LEGACY_TYPES: Record<string, { family: string; color: string; shape: string; castTo: string[] }> = {
  Expression: { family: 'V', color: 'var(--an-type-datatype-expression)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  Settings: { family: 'V', color: 'var(--an-type-datatype-settings)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  SimID: { family: 'R', color: 'var(--an-type-datatype-simid)', shape: 'circle', castTo: ['STRING'] },
  AlphaID: { family: 'R', color: 'var(--an-type-datatype-alphaid)', shape: 'circle', castTo: ['STRING'] },
  AlphaDetail: { family: 'V', color: 'var(--an-type-datatype-alphadetail)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  SimResult: { family: 'V', color: 'var(--an-type-datatype-simresult)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  Bool: { family: 'S', color: 'var(--an-type-datatype-bool)', shape: 'diamond', castTo: ['STRING'] },
  JSON: { family: 'K', color: 'var(--an-type-datatype-json)', shape: 'rect', castTo: ['STRING'] },
  API_GET: { family: 'V', color: 'var(--an-type-datatype-api_get)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  API_POST: { family: 'V', color: 'var(--an-type-datatype-api_post)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  API_PATCH: { family: 'V', color: 'var(--an-type-datatype-api_patch)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  API_DELETE: { family: 'V', color: 'var(--an-type-datatype-api_delete)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  API_OPTIONS: { family: 'V', color: 'var(--an-type-datatype-api_options)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  DATA: { family: 'K', color: 'var(--an-type-datatype-data)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  STRING: { family: 'K', color: 'var(--an-type-datatype-string)', shape: 'rect', castTo: ['JSON', 'DATA'] },
  VerifyEvidence: { family: 'V', color: 'var(--an-type-datatype-verifyevidence)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  GateVerdict: { family: 'S', color: 'var(--an-type-datatype-gateverdict)', shape: 'diamond', castTo: ['STRING'] },
  TrustScore: { family: 'S', color: 'var(--an-type-datatype-trustscore)', shape: 'circle', castTo: ['STRING'] },
  VerifyReport: { family: 'V', color: 'var(--an-type-datatype-verifyreport)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  KbDoc: { family: 'V', color: 'var(--an-type-datatype-kbdoc)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  KbFragment: { family: 'V', color: 'var(--an-type-datatype-kbfragment)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  KbScored: { family: 'S', color: 'var(--an-type-datatype-kbscored)', shape: 'diamond', castTo: ['STRING', 'JSON'] },
  KbCard: { family: 'V', color: 'var(--an-type-datatype-kbcard)', shape: 'circle', castTo: ['STRING', 'JSON'] },
  KbQuery: { family: 'V', color: 'var(--an-type-datatype-kbquery)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  KbDocRef: { family: 'R', color: 'var(--an-type-datatype-kbdocref)', shape: 'circle', castTo: ['STRING', 'JSON'] },
  KbHits: { family: 'V', color: 'var(--an-type-datatype-kbhits)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  NovelPlan: { family: 'V', color: 'var(--an-type-datatype-novelplan)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  NovelDraft: { family: 'V', color: 'var(--an-type-datatype-noveldraft)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  NovelReport: { family: 'S', color: 'var(--an-type-datatype-novelreport)', shape: 'diamond', castTo: ['STRING', 'JSON'] },
  NovelFinal: { family: 'V', color: 'var(--an-type-datatype-novelfinal)', shape: 'rect', castTo: ['STRING', 'JSON'] },
  NovelState: { family: 'V', color: 'var(--an-type-datatype-novelstate)', shape: 'circle', castTo: ['STRING', 'JSON'] },
  StyleRef: { family: 'R', color: 'var(--an-type-datatype-styleref)', shape: 'circle', castTo: ['STRING', 'JSON'] },
}

describe('T5 具名端口类型 wq.alpha', () => {
  it('wq.alpha 已纳入 PORT_TYPES，字段完整且遵循命名约定', () => {
    const def = (PORT_TYPES as Record<string, any>)['wq.alpha']
    expect(def).toBeDefined()
    expect(def.family).toBe('V')
    expect(def.color).toBe('var(--an-type-datatype-wq.alpha)')
    expect(def.shape).toBe('rect')
    expect(Array.isArray(def.castTo)).toBe(true)
    expect(def.castTo).toEqual(['JSON'])
    expect(Object.keys(PORT_FAMILIES)).toContain(def.family)
    expect(getPortColor('wq.alpha')).toBe(def.color)
    expect(getPortShape('wq.alpha')).toBe('rect')
    expect(familyOf('wq.alpha')).toBe('V')
  })

  it('alpha→alpha 通', () => {
    const r = portTypeCheck('wq.alpha', 'wq.alpha')
    expect(r.ok).toBe(true)
    expect(r.reason).toBeUndefined()
  })

  it('alpha→text 拒并给出 reason（未知目标类型 + 不隐式转文本口）', () => {
    const rText = portTypeCheck('wq.alpha', 'text')
    expect(rText.ok).toBe(false)
    expect(typeof rText.reason).toBe('string')
    expect((rText.reason || '').length).toBeGreaterThan(0)
    const rString = portTypeCheck('wq.alpha', 'STRING')
    expect(rString.ok).toBe(false)
    expect(rString.reason).toMatch(/wq\.alpha/)
    expect(rString.reason).toMatch(/STRING/)
  })

  it('未知类型与反向（STRING→wq.alpha）拒绝并给 reason', () => {
    const rUnknownSrc = portTypeCheck('not.a.type', 'wq.alpha')
    expect(rUnknownSrc.ok).toBe(false)
    expect(String(rUnknownSrc.reason || '')).toMatch(/not\.a\.type/)
    const rBack = portTypeCheck('STRING', 'wq.alpha')
    expect(rBack.ok).toBe(false)
    expect(String(rBack.reason || '').length).toBeGreaterThan(0)
  })
})

describe('旧映射不回归（既有 32 类型色/形状/castTo 零改动）', () => {
  it('32 个既有类型逐项与基线完全一致', () => {
    expect(Object.keys(LEGACY_TYPES).length).toBe(32)
    for (const [name, expected] of Object.entries(LEGACY_TYPES)) {
      expect((PORT_TYPES as Record<string, any>)[name], name).toEqual(expected)
    }
  })

  it('PORT_TYPES 仅新增 wq.*/chat.* 具名业务类型（既有键集不丢不删）', () => {
    const keys = Object.keys(PORT_TYPES)
    for (const name of Object.keys(LEGACY_TYPES)) expect(keys, name).toContain(name)
    expect(keys).toContain('wq.alpha')
    expect(keys).toContain('chat.message')
    const extra = keys.filter((k) => !(k in LEGACY_TYPES))
    expect(extra.slice().sort()).toEqual([
      'chat.context', 'chat.message', 'chat.session',
      'wq.alpha', 'wq.alphas', 'wq.batchLedger', 'wq.cells', 'wq.datasets', 'wq.decision',
      'wq.exclude', 'wq.exprs', 'wq.fields', 'wq.hits', 'wq.launchBatch', 'wq.lessons',
      'wq.matrix', 'wq.pool', 'wq.state', 'wq.submitResult', 'wq.variants',
    ])
  })

  it('既有 checkCompatible 规则不变（exact_match / cast_allowed / 未知源拒绝）', () => {
    expect(checkCompatible('Expression', 'STRING')).toBe(true)
    expect(checkCompatible('Expression', 'Expression')).toBe(true)
    expect(checkCompatible('STRING', 'Expression')).toBe(false)
    expect(checkCompatible('STRING', 'DATA')).toBe(true)
    expect(checkCompatible('STRING', 'STRING')).toBe(true)
    expect(checkCompatible('UnknownType', 'STRING')).toBe(false)
    expect(checkCompatible('', 'STRING')).toBe(true)
  })
})
