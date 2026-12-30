// S14：外观档生成器用例（按作者极简元数据，从 H1/H8 四套原版基线生成档位）
// 事实来源：
//   · src/author-metadata-schema.ts（S4：极简清单与四格白名单覆盖）
//   · src/hda-appearance-registry.ts（H1/H2/H8：四套原版档、度量/面板/壳语义 token 白名单）
//   · src/hda-slot-registry.ts（S9：四类插槽闭表解析）
//   · src/hda-appearance-consumer.test.ts（H4/H9：呈现层白名单判据）
//
// 纪律：纯函数、确定性、零 IO / 零 DOM / 零时钟；越权一律判红不静默降级；
// 输出只含壳语义 token 与白名单度量，零硬编码色值、零私有 CSS 变量、不改三层解耦。
import { describe, expect, it } from 'vitest'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_PANEL_VARIANT_IDS,
  HDA_PROFILE_ACCENT_TOKENS,
  HDA_SEMANTIC_TOKEN_ROLES,
  isAllowedHdaMetric,
  isAllowedHdaPanelVariant,
  loadHdaProfile,
  validateHdaAppearanceProfile,
  type HdaAppearanceProfileId,
} from './hda-appearance-registry.ts'
import { parseAuthorManifest, type AuthorManifestInput } from './author-metadata-schema.ts'
import { resolveHdaSlots } from './hda-slot-registry.ts'
import { isShellTokenColor } from './node-appearance-contract.ts'
import { generateSkinProfile, validateSkinProfileGeneration } from './hda-appearance-generator.ts'

const SHELL_TOKEN_RE = /^var\(--an-[a-z0-9-]+\)$/
const PRIVATE_OR_RAW_COLOR_RE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i
const CSS_DECLARATION_RE = /(?:^|[;{}])\s*[a-z-]+\s*:\s*[^;{}]+[;}]|(?:\d+(?:\.\d+)?px\b)/i
const FORBIDDEN_DECOUPLING_KEYS = ['shape', 'flags', 'x', 'y', 'angle', 'port_positions', 'color', 'bgColor']

/** 作者极简清单：只声明四件事，外观档与 workflow 一一对应 */
function manifestOf(profileId: HdaAppearanceProfileId, overrides?: AuthorManifestInput['whitelistOverrides']): AuthorManifestInput {
  return {
    workflow: profileId,
    requirements: [{ id: 'r.skin', text: '按原版外观基线生成档位' }],
    dataFlow: [{ source: 'step', target: 'step', kind: 'message' }],
    appearance: profileId,
    ...(overrides !== undefined ? { whitelistOverrides: overrides } : {}),
  }
}

function assertWhitelistClean(profile: ReturnType<typeof generateSkinProfile>) {
  expect(profile.accentToken).toBe(HDA_PROFILE_ACCENT_TOKENS[profile.profileId])
  expect(isShellTokenColor(profile.accentToken)).toBe(true)
  expect(profile.accentToken).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)

  expect(Object.keys(profile.semanticTokens)).toContain('accent')
  for (const [role, token] of Object.entries(profile.semanticTokens)) {
    expect(HDA_SEMANTIC_TOKEN_ROLES, `${profile.profileId}.${role}`).toContain(role)
    expect(token, `${profile.profileId}.${role}`).toMatch(SHELL_TOKEN_RE)
    expect(isShellTokenColor(token)).toBe(true)
    expect(token).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
  }

  expect(Object.keys(profile.metrics).length).toBeGreaterThan(0)
  expect(HDA_METRIC_WHITELIST.keys).toEqual(expect.arrayContaining(Object.keys(profile.metrics)))
  for (const [key, value] of Object.entries(profile.metrics)) {
    expect(isAllowedHdaMetric(key, value), `${profile.profileId}.${key}=${value}`).toBe(true)
  }

  expect(profile.panelVariants.length).toBeGreaterThan(0)
  for (const variant of profile.panelVariants) {
    expect(isAllowedHdaPanelVariant(variant), `${profile.profileId}:${variant}`).toBe(true)
  }

  // 完整档描述符复用 H1 登记判据；用户可见呈现字符串零裸色值、零私有变量
  expect(validateHdaAppearanceProfile(profile)).toEqual([])
  const serialized = JSON.stringify(profile)
  expect(serialized).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
  expect(serialized).not.toMatch(CSS_DECLARATION_RE)
  for (const key of FORBIDDEN_DECOUPLING_KEYS) {
    expect(Object.prototype.hasOwnProperty.call(profile, key), `顶层不得声明 ${key}`).toBe(false)
  }
}

describe('S14 外观档生成器（H1/H8 基线 → 白名单档位）', () => {
  it('四套原版档由内置基线生成且全量通过白名单', () => {
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      const raw = manifestOf(id)
      const snapshot = JSON.stringify(raw)
      const profile = generateSkinProfile(raw)
      expect(profile.profileId).toBe(id)
      expect(profile.workflow).toBe(id)
      expect(profile.diy).toBe(false)
      expect(profile.baseline).toEqual(loadHdaProfile(id))
      expect(profile.panelVariants).toEqual(profile.baseline.panelVariants)
      expect(profile.panelVariants).toEqual(expect.arrayContaining([...HDA_CANONICAL_SLOTS]))
      expect(profile.metrics).toEqual(profile.baseline.metrics)
      expect(profile.semanticTokens).toEqual(profile.baseline.semanticTokens)
      expect(profile.accentToken).toBe(profile.baseline.accentToken)
      expect(profile.slotResolution).toEqual(resolveHdaSlots(raw))
      expect(validateSkinProfileGeneration(raw)).toEqual([])
      assertWhitelistClean(profile)
      expect(JSON.stringify(raw)).toBe(snapshot)
      expect(generateSkinProfile(raw)).toEqual(profile)
      expect(Object.isFrozen(profile)).toBe(true)
      expect(Object.isFrozen(profile.metrics)).toBe(true)
      expect(Object.isFrozen(profile.semanticTokens)).toBe(true)
      expect(Object.isFrozen(profile.panelVariants)).toBe(true)
    }
  })

  it('已归一化清单（S4 输出）可原样再生成，四档互不串扰', () => {
    const generated = HDA_APPEARANCE_PROFILE_IDS.map((id) => generateSkinProfile(parseAuthorManifest(manifestOf(id))))
    expect(generated.map((p) => p.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    expect(new Set(generated.map((p) => p.accentToken)).size).toBe(4)
    for (const profile of generated) assertWhitelistClean(profile)
  })

  it('白名单四格内允许 DIY，且生成结果与 S9 插槽解析同源', () => {
    const raw = manifestOf('workbuddy', {
      panelVariants: ['sessionList', ...HDA_PANEL_VARIANT_IDS.slice(0, 3)],
      metrics: { density: 'compact', radius: 'pill', gap: 'var(--an-space-2)' },
      semanticRoles: ['surface', 'text', 'hover', 'accent'],
      accentToken: HDA_PROFILE_ACCENT_TOKENS.workbuddy,
    })
    const profile = generateSkinProfile(raw)
    expect(profile.diy).toBe(true)
    expect(profile.panelVariants).toEqual(['sessionList', ...HDA_PANEL_VARIANT_IDS.slice(0, 3)])
    expect(profile.metrics).toEqual(expect.objectContaining({
      density: 'compact', radius: 'pill', gap: 'var(--an-space-2)',
    }))
    expect(profile.metrics).not.toHaveProperty('unlisted')
    expect(Object.keys(profile.semanticTokens).sort()).toEqual(['accent', 'hover', 'surface', 'text'])
    expect(profile.slotResolution).toEqual(resolveHdaSlots(raw))
    expect(validateSkinProfileGeneration(raw)).toEqual([])
    assertWhitelistClean(profile)
  })

  it('白名单外 DIY 一律判红：裸色值 / 裸像素 / 私有变量 / 未知变体 / 未知覆盖键', () => {
    const cases: AuthorManifestInput[] = [
      manifestOf('dsh', { metrics: { gap: '#ff0000' } }),
      manifestOf('dsh', { metrics: { padding: '12px' } }),
      manifestOf('dsh', { metrics: { maxWidth: 'var(--dsh-max-width)' } }),
      manifestOf('dsh', { accentToken: 'var(--dsh-accent)' }),
      manifestOf('dsh', { accentToken: HDA_PROFILE_ACCENT_TOKENS.trae }),
      manifestOf('dsh', { panelVariants: ['workbench.custom'] }),
      manifestOf('dsh', { semanticRoles: ['brandColor'] }),
      manifestOf('dsh', { colors: { primary: '#123456' } } as unknown as AuthorManifestInput['whitelistOverrides']),
      { ...manifestOf('dsh'), appearance: 'unknown' } as unknown as AuthorManifestInput,
      { ...manifestOf('dsh'), workflow: 'chat', appearance: null },
    ]
    for (const raw of cases) {
      expect(validateSkinProfileGeneration(raw).length, JSON.stringify(raw)).toBeGreaterThan(0)
      expect(() => generateSkinProfile(raw), JSON.stringify(raw)).toThrow()
    }
  })
})
