/**
 * hda-appearance-generator.ts — 作者极简元数据 → HDA 外观档生成器（S14）。
 *
 * 唯一生成路径：作者极简清单（S4）→ 四类插槽闭表解析（S9）→ 壳内置四套原版外观基线（H1/H2/H8）。
 * 白名单四格（panelVariants / metrics / semanticRoles / accentToken）内允许 DIY，
 * 越权一律判红不静默降级；三层解耦（几何层 / 语义层 / 类型层）数据均在壳内，
 * 本模块只做白名单选择与原版基线合成，不产出 CSS 声明、不写硬编码色值、不定义私有 CSS 变量。
 *
 * 纪律：纯函数、确定性、入参只读、输出深度冻结；求值期零 IO / 零 DOM / 零时钟 / 零随机。
 */
import type {
  AuthorManifest,
  AuthorManifestInput,
} from './author-metadata-schema.ts'
import {
  HDA_METRIC_WHITELIST,
  HDA_SEMANTIC_TOKEN_ROLES,
  isAllowedHdaMetric,
  isAllowedHdaPanelVariant,
  loadHdaProfile,
  resolveHdaSemanticToken,
  type DshAppearanceProfile,
  type HdaAppearanceProfile,
  type HdaAppearanceProfileId,
  type HdaMigratedAppearanceProfile,
  type HdaPanelVariant,
} from './hda-appearance-registry.ts'
import {
  resolveHdaSlots,
  type HdaSlotResolution,
} from './hda-slot-registry.ts'
import { isShellTokenColor } from './node-appearance-contract.ts'

/** 壳内置四套原版基线（H2 DSH 原版档 / H8 迁入档，均与 H1 同源） */
export type HdaSkinBaseline = HdaAppearanceProfile | DshAppearanceProfile | HdaMigratedAppearanceProfile

/** 生成的档位：兼容 H1 档描述符，附基线、DIY 标记与 S9 四类插槽解析结果 */
export interface HdaGeneratedSkinProfile extends HdaAppearanceProfile {
  /** 与 id 同值的档位标识，便于外观生成链路直接引用 */
  readonly profileId: HdaAppearanceProfileId
  /** 生成所依据的 H1/H8 原版基线（冻结） */
  readonly baseline: HdaSkinBaseline
  /** 作者是否在白名单四格内声明了有效 DIY 覆盖 */
  readonly diy: boolean
  /** 同源 S9 四类插槽解析，保证生成结果与插槽登记一致 */
  readonly slotResolution: HdaSlotResolution
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** 判据形态：返回全部错误（空数组 = 合规）；纯函数不改入参。 */
export function validateSkinProfileGeneration(raw: AuthorManifestInput | AuthorManifest | null | undefined): string[] {
  const errors: string[] = []
  let slots: HdaSlotResolution
  try {
    slots = resolveHdaSlots(raw)
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)]
  }
  const profileId = slots.appearanceProfile
  if (profileId === null) {
    errors.push('无外观档的工作流不能生成外观档')
    return errors
  }
  const baseline = loadHdaProfile(profileId)
  if (!baseline) {
    errors.push(`未加载壳内置原版基线：${profileId}`)
    return errors
  }

  // 二次核验：所有输出取值必须来自壳白名单 / 本档语义 token，杜绝裸色值与私有变量
  for (const slot of slots.panelSlots) {
    if (!isAllowedHdaPanelVariant(slot.variant)) {
      errors.push(`面板变体越权：${String(slot.variant)}`)
    }
  }
  for (const slot of slots.appearanceSlots) {
    if (slot.slotType === 'metric') {
      if (!isAllowedHdaMetric(slot.key, slot.token)) {
        errors.push(`度量越权：${slot.key}=${String(slot.token)}`)
      }
    } else {
      const role = slot.role
      if (!HDA_SEMANTIC_TOKEN_ROLES.includes(role)) {
        errors.push(`语义角色越权：${role}`)
      } else if (!isShellTokenColor(slot.token) || resolveHdaSemanticToken(profileId, role) !== slot.token) {
        errors.push(`语义 token 越权：${profileId}:${role} → ${String(slot.token)}`)
      }
    }
  }
  return errors
}

/** 作者是否在白名单四格内声明了有效覆盖（兼容原始清单与 S4 归一化清单） */
function hasDeclaredOverrides(raw: AuthorManifestInput | AuthorManifest, profileId: HdaAppearanceProfileId): boolean {
  const ov = raw.whitelistOverrides
  if (!isPlainObject(ov)) return false
  if (Array.isArray(ov.panelVariants) && ov.panelVariants.length > 0) return true
  if (isPlainObject(ov.metrics) && Object.keys(ov.metrics).length > 0) return true
  if (Array.isArray(ov.semanticRoles) && ov.semanticRoles.length > 0) return true
  return typeof ov.accentToken === 'string' && ov.accentToken !== resolveHdaSemanticToken(profileId, 'accent')
}

/**
 * 纯函数生成外观档：作者极简元数据 → H1 兼容档描述符。
 * 校验失败抛错，不做静默降级；输出深度冻结、重复调用确定性相等。
 */
export function generateSkinProfile(raw: AuthorManifestInput | AuthorManifest | null | undefined): HdaGeneratedSkinProfile {
  const errors = validateSkinProfileGeneration(raw)
  if (errors.length) throw new Error('HDA 外观档生成判红：' + errors.join('；'))
  // S9 是唯一归一化入口（兼容原始清单与 S4 冻结清单），不再重复调用 S4 判红
  const slots = resolveHdaSlots(raw)
  const profileId = slots.appearanceProfile as HdaAppearanceProfileId
  const baseline = loadHdaProfile(profileId)!

  const panelVariants: HdaPanelVariant[] = slots.panelSlots.map((slot) => slot.variant)
  const semanticTokens: Record<string, string> = {}
  for (const slot of slots.appearanceSlots) {
    if (slot.slotType !== 'metric') semanticTokens[slot.role] = slot.token
  }
  // 度量以 H1/H8 原版基线为底；仅在作者显式声明 metrics 覆盖时叠加（S9 已对覆盖值做闭表校验），
  // 不把 S9 缺省的 H1 中性度量当作覆盖去冲掉 H8 迁入档原版度量。
  const metrics: Record<string, string> = { ...baseline.metrics }
  const declaredMetrics = (raw as AuthorManifestInput | AuthorManifest).whitelistOverrides?.metrics
  if (isPlainObject(declaredMetrics) && Object.keys(declaredMetrics).length > 0) {
    for (const slot of slots.appearanceSlots) {
      if (slot.slotType === 'metric') metrics[slot.key] = slot.token
    }
  }
  // 度量键按上游白名单键序归一，避免对象键序影响生成结果
  const orderedMetrics: Record<string, string> = {}
  for (const key of HDA_METRIC_WHITELIST.keys) {
    if (Object.prototype.hasOwnProperty.call(metrics, key)) orderedMetrics[key] = metrics[key]!
  }

  return deepFreeze({
    ...baseline,
    id: profileId,
    profileId,
    workflow: slots.workflow,
    panelVariants,
    metrics: orderedMetrics,
    accentToken: semanticTokens.accent!,
    semanticTokens,
    baseline,
    diy: hasDeclaredOverrides(raw as AuthorManifestInput | AuthorManifest, profileId),
    slotResolution: slots,
  })
}
