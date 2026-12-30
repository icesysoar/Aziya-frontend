/**
 * hda-slot-registry.ts — HDA 四类插槽登记表与作者声明解析（S9）。
 *
 * 四类插槽（闭表白名单，全部派生自上游唯一真相源，不另立副本）：
 *   · 面板槽 panel     ：HDA_ALLOWED_PANEL_VARIANTS（规范四槽 ∪ 官方面板九型）
 *   · 端口槽 port      ：AUTHOR_DATA_FLOW_TARGETS（T3 通用事件字段 ∪ point 属性名）
 *   · 外观槽 appearance：HDA_SEMANTIC_TOKEN_ROLES（语义 / 强调色）+ HDA_METRIC_WHITELIST.keys（度量）
 *   · 行为槽 behavior  ：AUTHOR_WORKFLOWS（六个工作流闭表，附事件类型与需求 id）
 *
 * 事实来源：
 *   · src/author-metadata-schema.ts（S4：作者极简清单校验与归一化）
 *   · src/hda-appearance-registry.ts（H1/H2/H8：四档面板变体 / 度量 / 壳语义 token）
 *   · src/blueprint-hda.ts（蓝图 HDA 的 appearanceProfile 绑定口径）
 *
 * 纪律：纯函数、确定性、入参只读、输出深度冻结；求值期零 IO / 零 DOM / 零时钟 / 零随机；
 * 颜色与度量只引用壳语义 token 与壳白名单，零硬编码色值、零私有 CSS 变量；越权一律判红不静默降级。
 */
import {
  AUTHOR_DATA_FLOW_TARGETS,
  AUTHOR_WORKFLOWS,
  parseAuthorManifest,
  type AuthorDataFlowMapping,
  type AuthorManifest,
  type AuthorManifestInput,
} from './author-metadata-schema.ts'
import {
  HDA_ALLOWED_PANEL_VARIANTS,
  HDA_APPEARANCE_PROFILES,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_PROFILE_ACCENT_TOKENS,
  HDA_SEMANTIC_TOKEN_ROLES,
  HDA_SHARED_SEMANTIC_TOKENS,
  isAllowedHdaMetric,
  isAllowedHdaPanelVariant,
  resolveHdaSemanticToken,
  type HdaAppearanceProfileId,
  type HdaPanelVariant,
} from './hda-appearance-registry.ts'
import { normalizeBlueprintAppearance } from './blueprint-hda.ts'

/** 四类插槽闭表（顺序即归并顺序） */
export const HDA_SLOT_KINDS = ['panel', 'port', 'appearance', 'behavior'] as const
export type HdaSlotKind = (typeof HDA_SLOT_KINDS)[number]

/** 面板槽白名单：规范四槽 ∪ 官方面板九型 */
export const HDA_PANEL_SLOT_IDS: readonly string[] = HDA_ALLOWED_PANEL_VARIANTS
/** 端口槽白名单：T3 通用事件字段 ∪ point 属性名 */
export const HDA_PORT_SLOT_IDS: readonly string[] = AUTHOR_DATA_FLOW_TARGETS
/** 外观槽白名单：语义角色（含 accent）与度量键，均以槽类型前缀定界 */
export const HDA_APPEARANCE_SLOT_IDS: readonly string[] = Object.freeze([
  ...HDA_SEMANTIC_TOKEN_ROLES.map((role) => 'semantic:' + role),
  ...HDA_METRIC_WHITELIST.keys.map((key) => 'metric:' + key),
])
/** 行为槽白名单：六个工作流 */
export const HDA_BEHAVIOR_SLOT_IDS: readonly string[] = AUTHOR_WORKFLOWS

const APPEARANCE_SLOT_SET: ReadonlySet<string> = new Set(HDA_APPEARANCE_SLOT_IDS)
const BEHAVIOR_SLOT_SET: ReadonlySet<string> = new Set(HDA_BEHAVIOR_SLOT_IDS)
const PORT_SLOT_SET: ReadonlySet<string> = new Set(HDA_PORT_SLOT_IDS)
const CANONICAL_SLOT_SET: ReadonlySet<string> = new Set(HDA_CANONICAL_SLOTS)
const SHELL_SEMANTIC_TOKEN_SET: ReadonlySet<string> = new Set([
  ...Object.values(HDA_SHARED_SEMANTIC_TOKENS),
  ...Object.values(HDA_PROFILE_ACCENT_TOKENS),
])
const SHELL_VAR_RE = /^var\(--an-[a-z0-9-]+\)$/

/** 静态闭表判据：槽类与槽 id 必须同时命中白名单；未知一律 false，不猜。 */
export function isAllowedHdaSlot(kind: unknown, id: unknown): boolean {
  if (typeof id !== 'string') return false
  switch (kind) {
    case 'panel': return isAllowedHdaPanelVariant(id)
    case 'port': return PORT_SLOT_SET.has(id)
    case 'appearance': return APPEARANCE_SLOT_SET.has(id)
    case 'behavior': return BEHAVIOR_SLOT_SET.has(id)
    default: return false
  }
}

export interface HdaPanelSlot {
  readonly kind: 'panel'
  readonly id: HdaPanelVariant
  readonly variant: HdaPanelVariant
  readonly profileId: HdaAppearanceProfileId
  readonly canonical: boolean
}

export interface HdaPortSlot {
  readonly kind: 'port'
  readonly id: string
  readonly target: string
  readonly source: string
  readonly eventKind: AuthorDataFlowMapping['kind']
}

export interface HdaSemanticAppearanceSlot {
  readonly kind: 'appearance'
  readonly id: string
  readonly slotType: 'semantic'
  readonly role: string
  readonly token: string
}

export interface HdaAccentAppearanceSlot {
  readonly kind: 'appearance'
  readonly id: 'semantic:accent'
  readonly slotType: 'accent'
  readonly role: 'accent'
  readonly token: string
}

export interface HdaMetricAppearanceSlot {
  readonly kind: 'appearance'
  readonly id: string
  readonly slotType: 'metric'
  readonly key: string
  readonly token: string
}

export type HdaAppearanceSlot =
  | HdaSemanticAppearanceSlot
  | HdaAccentAppearanceSlot
  | HdaMetricAppearanceSlot

export interface HdaBehaviorSlot {
  readonly kind: 'behavior'
  readonly id: AuthorManifest['workflow']
  readonly eventKinds: readonly AuthorDataFlowMapping['kind'][]
  readonly requirementIds: readonly string[]
}

export type HdaSlot = HdaPanelSlot | HdaPortSlot | HdaAppearanceSlot | HdaBehaviorSlot

export interface HdaSlotResolution {
  readonly workflow: AuthorManifest['workflow']
  readonly appearanceProfile: HdaAppearanceProfileId | null
  readonly panelSlots: readonly HdaPanelSlot[]
  readonly portSlots: readonly HdaPortSlot[]
  readonly appearanceSlots: readonly HdaAppearanceSlot[]
  readonly behaviorSlots: readonly HdaBehaviorSlot[]
  readonly slots: Readonly<Record<HdaSlotKind, readonly HdaSlot[]>>
  readonly all: readonly HdaSlot[]
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function assertShellSemanticToken(profileId: HdaAppearanceProfileId, role: string, token: unknown): string {
  if (typeof token !== 'string' || !SHELL_VAR_RE.test(token) || !SHELL_SEMANTIC_TOKEN_SET.has(token)) {
    throw new Error(`外观槽语义 token 越权（须为本档壳语义 token）：${profileId}:${role} → ${String(token)}`)
  }
  return token
}

function resolvePanelSlots(manifest: AuthorManifest, profileId: HdaAppearanceProfileId | null): HdaPanelSlot[] {
  if (profileId === null) return []
  const overrides = manifest.whitelistOverrides.panelVariants
  const variants: readonly string[] = overrides.length > 0
    ? overrides
    : HDA_APPEARANCE_PROFILES[profileId].panelVariants
  return variants.map((variant) => {
    if (!isAllowedHdaSlot('panel', variant)) throw new Error(`面板槽越权：${String(variant)}`)
    return {
      kind: 'panel' as const,
      id: variant as HdaPanelVariant,
      variant: variant as HdaPanelVariant,
      profileId,
      canonical: CANONICAL_SLOT_SET.has(variant),
    }
  })
}

function resolvePortSlots(manifest: AuthorManifest): HdaPortSlot[] {
  const seen = new Set<string>()
  return manifest.dataFlow.map((entry) => {
    if (!isAllowedHdaSlot('port', entry.target)) throw new Error(`端口槽越权：${entry.target}`)
    if (seen.has(entry.target)) throw new Error(`端口槽目标重复：${entry.target}`)
    seen.add(entry.target)
    return {
      kind: 'port' as const,
      id: entry.target,
      target: entry.target,
      source: entry.source,
      eventKind: entry.kind,
    }
  })
}

function resolveAppearanceSlots(manifest: AuthorManifest, profileId: HdaAppearanceProfileId | null): HdaAppearanceSlot[] {
  if (profileId === null) return []
  const ov = manifest.whitelistOverrides
  const out: HdaAppearanceSlot[] = []

  const roles: readonly string[] = ov.semanticRoles.length > 0
    ? ov.semanticRoles
    : HDA_SEMANTIC_TOKEN_ROLES.filter((role) => role !== 'accent')
  for (const role of roles) {
    if (!isAllowedHdaSlot('appearance', 'semantic:' + role)) throw new Error(`外观槽语义角色越权：${role}`)
    if (role === 'accent') continue // accent 由唯一的强调色槽承载，避免同 id 双槽
    const token = assertShellSemanticToken(profileId, role, resolveHdaSemanticToken(profileId, role))
    out.push({ kind: 'appearance', id: 'semantic:' + role, slotType: 'semantic', role, token })
  }

  const metrics: Readonly<Record<string, string>> = Object.keys(ov.metrics).length > 0
    ? ov.metrics
    : HDA_APPEARANCE_PROFILES[profileId].metrics
  // 度量槽按上游白名单键序归一，避免对象键序影响解析结果
  const metricOrder: readonly string[] = HDA_METRIC_WHITELIST.keys
  const metricKeys = Object.keys(metrics).sort(
    (a, b) => metricOrder.indexOf(a) - metricOrder.indexOf(b),
  )
  for (const key of metricKeys) {
    const value = metrics[key]!
    if (!isAllowedHdaSlot('appearance', 'metric:' + key) || !isAllowedHdaMetric(key, value)) {
      throw new Error(`外观槽度量越权：${key}=${String(value)}`)
    }
    out.push({ kind: 'appearance', id: 'metric:' + key, slotType: 'metric', key, token: value })
  }

  const expectedAccent = resolveHdaSemanticToken(profileId, 'accent')
  const accentToken = assertShellSemanticToken(profileId, 'accent', ov.accentToken)
  if (accentToken !== expectedAccent) {
    throw new Error(`外观槽强调色与本档不一致：${profileId} → ${accentToken}`)
  }
  out.push({ kind: 'appearance', id: 'semantic:accent', slotType: 'accent', role: 'accent', token: accentToken })
  return out
}

function resolveBehaviorSlots(manifest: AuthorManifest): HdaBehaviorSlot[] {
  if (!isAllowedHdaSlot('behavior', manifest.workflow)) {
    throw new Error(`行为槽工作流越权：${manifest.workflow}`)
  }
  const eventKinds: AuthorDataFlowMapping['kind'][] = []
  const seen = new Set<string>()
  for (const entry of manifest.dataFlow) {
    if (!seen.has(entry.kind)) {
      seen.add(entry.kind)
      eventKinds.push(entry.kind)
    }
  }
  return [{
    kind: 'behavior',
    id: manifest.workflow,
    eventKinds,
    requirementIds: manifest.requirements.map((r) => r.id),
  }]
}

/**
 * 已归一化清单（S4 输出深度冻结且四格覆盖齐全）可原样再解析：
 * 把空的覆盖集合还原成「未声明」，避免四格结构被当成显式空白名单判红。
 * 未冻结的原始输入原样交给 S4 校验，不放松任何原始声明约束。
 */
function toManifestInput(raw: AuthorManifestInput | AuthorManifest | null | undefined): AuthorManifestInput | null | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.isFrozen(raw)) return raw
  const ov = (raw as AuthorManifest).whitelistOverrides
  if (!ov || typeof ov !== 'object' || Array.isArray(ov) || !Object.isFrozen(ov)) return raw
  if (!('panelVariants' in ov && 'metrics' in ov && 'semanticRoles' in ov && 'accentToken' in ov)) return raw
  return {
    ...raw,
    whitelistOverrides: {
      panelVariants: ov.panelVariants.length > 0 ? ov.panelVariants : undefined,
      metrics: Object.keys(ov.metrics).length > 0 ? ov.metrics : undefined,
      semanticRoles: ov.semanticRoles.length > 0 ? ov.semanticRoles : undefined,
      accentToken: ov.accentToken === null ? undefined : ov.accentToken,
    },
  }
}

/**
 * 纯函数解析作者声明到四类 HDA 插槽：先经 S4 清单全量校验与归一化，再按闭表逐类解析。
 * 输出深度冻结、重复调用确定性相等；任何越权或歧义（如端口槽目标重复）一律抛错，不静默降级。
 */
export function resolveHdaSlots(raw: AuthorManifestInput | AuthorManifest | null | undefined): HdaSlotResolution {
  const manifest = parseAuthorManifest(toManifestInput(raw))
  // 与蓝图 HDA 的 appearanceProfile 绑定口径同源：只按四档闭表归一，未知档不猜。
  const appearanceProfile = normalizeBlueprintAppearance(manifest.appearance)
  if (appearanceProfile !== manifest.appearance) {
    throw new Error(`外观槽外观档越权：${String(manifest.appearance)}`)
  }
  const panelSlots = resolvePanelSlots(manifest, appearanceProfile)
  const portSlots = resolvePortSlots(manifest)
  const appearanceSlots = resolveAppearanceSlots(manifest, appearanceProfile)
  const behaviorSlots = resolveBehaviorSlots(manifest)
  return deepFreeze({
    workflow: manifest.workflow,
    appearanceProfile,
    panelSlots,
    portSlots,
    appearanceSlots,
    behaviorSlots,
    slots: {
      panel: panelSlots,
      port: portSlots,
      appearance: appearanceSlots,
      behavior: behaviorSlots,
    },
    all: [...panelSlots, ...portSlots, ...appearanceSlots, ...behaviorSlots],
  })
}

/** 判据形态：返回全部错误（空数组 = 合规）；纯函数不改入参。 */
export function validateHdaSlots(raw: AuthorManifestInput | AuthorManifest | null | undefined): string[] {
  try {
    resolveHdaSlots(raw)
    return []
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)]
  }
}
