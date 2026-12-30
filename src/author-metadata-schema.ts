/**
 * author-metadata-schema.ts — 作者极简清单 Schema（纯函数、确定性、零副作用）。
 *
 * 一份清单只声明四件事：需求清单、数据流转映射、外观档选择、白名单覆盖。
 * 事实来源（唯一真相源，不复制规则）：
 *   · 六个工作流闭表与六类事件闭表：src/core-particle-schema.ts
 *   · 六个工作流字段分派口径：src/core-workflow-adapters.ts
 *   · 四套原版 HDA 外观档 / 面板变体 / 度量 / 语义 token 白名单：src/hda-appearance-registry.ts
 *   · 外观全归壳、档外硬编码色值与私有 CSS 变量判红：node-packages/PACKAGE-CONTRACT.md §9.4.1
 *
 * 纪律：入参只读不改，求值期零 IO / 零 DOM / 零时钟 / 零随机；输出深度冻结；
 * 不写硬编码色值、不定义私有 CSS 变量，颜色只引用壳语义 token；越权一律判红不静默降级。
 */
import {
  PARTICLE_EVENT_KINDS,
  PARTICLE_WORKFLOWS,
  type ParticleEventKind,
  type ParticleWorkflow,
} from './core-particle-schema.ts'
import {
  HDA_ALLOWED_PANEL_VARIANTS,
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_METRIC_WHITELIST,
  HDA_SEMANTIC_TOKEN_ROLES,
  isAllowedHdaMetric,
  isAllowedHdaPanelVariant,
  isHdaAppearanceProfileId,
  resolveHdaSemanticToken,
  type HdaAppearanceProfileId,
  type HdaPanelVariant,
} from './hda-appearance-registry.ts'

/** 六个工作流闭表（与 T3 粒子 / 适配层同源） */
export const AUTHOR_WORKFLOWS: readonly ParticleWorkflow[] = PARTICLE_WORKFLOWS

/** 四套原版外观档闭表（与 HDA 外观档登记表同源） */
export const AUTHOR_APPEARANCE_PROFILES: readonly HdaAppearanceProfileId[] = HDA_APPEARANCE_PROFILE_IDS

/** 数据流转目标白名单：T3 通用事件字段 ∪ aziya.geo.v1 point 属性名 */
export const AUTHOR_DATA_FLOW_TARGETS: readonly string[] = Object.freeze([
  'id', 'kind', 'workflow', 'step', 'ts', 'age', 'weight',
  'name', 'payload', 'v', 'Cd', 'P',
])
const FLOW_TARGET_SET: ReadonlySet<string> = new Set(AUTHOR_DATA_FLOW_TARGETS)
const WORKFLOW_SET: ReadonlySet<string> = new Set(PARTICLE_WORKFLOWS)
const KIND_SET: ReadonlySet<string> = new Set(PARTICLE_EVENT_KINDS)
const WORKFLOW_PROFILE_SET: ReadonlySet<string> = new Set(HDA_APPEARANCE_PROFILE_IDS)
const PANEL_VARIANT_SET: ReadonlySet<string> = new Set(HDA_ALLOWED_PANEL_VARIANTS)
const SEMANTIC_ROLE_SET: ReadonlySet<string> = new Set(HDA_SEMANTIC_TOKEN_ROLES)
const METRIC_KEY_SET: ReadonlySet<string> = new Set(HDA_METRIC_WHITELIST.keys)

/** 白名单覆盖允许的四格，多一格即判红 */
export const AUTHOR_WHITELIST_OVERRIDE_KEYS: readonly string[] = Object.freeze([
  'panelVariants', 'metrics', 'semanticRoles', 'accentToken',
])
const OVERRIDE_KEY_SET: ReadonlySet<string> = new Set(AUTHOR_WHITELIST_OVERRIDE_KEYS)

const SOURCE_PATH_RE = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*|\[\d+\])*$/i
const REQUIREMENT_ID_RE = /^[a-z][a-z0-9._-]*$/i

export interface AuthorRequirement {
  /** 需求短 id，清单内唯一 */
  readonly id: string
  /** 一句话需求描述 */
  readonly text: string
}

export interface AuthorDataFlowMapping {
  /** 工作流原始事件字段路径（点分 / 数组下标） */
  readonly source: string
  /** T3 通用事件字段或 point 属性名（白名单） */
  readonly target: string
  /** T3 六类事件闭表 */
  readonly kind: ParticleEventKind
}

export interface AuthorWhitelistOverridesInput {
  /** 面板变体，必须落在壳白名单内 */
  readonly panelVariants?: readonly string[]
  /** 度量键 / 枚举 / 壳度量 token，必须过 isAllowedHdaMetric */
  readonly metrics?: Readonly<Record<string, string>>
  /** 语义色角色，必须在本档壳语义角色闭表内 */
  readonly semanticRoles?: readonly string[]
  /** 强调色，只能是本档壳语义 token */
  readonly accentToken?: string | null
}

export interface AuthorManifestInput {
  readonly workflow: ParticleWorkflow
  readonly requirements: readonly AuthorRequirement[]
  readonly dataFlow: readonly AuthorDataFlowMapping[]
  /** 四套原版档之一；chat / orca 无外观档，须显式声明 null */
  readonly appearance: HdaAppearanceProfileId | null
  readonly whitelistOverrides?: AuthorWhitelistOverridesInput | null
}

export interface AuthorWhitelistOverrides {
  readonly panelVariants: readonly HdaPanelVariant[]
  readonly metrics: Readonly<Record<string, string>>
  readonly semanticRoles: readonly string[]
  readonly accentToken: string | null
}

export interface AuthorManifest {
  readonly workflow: ParticleWorkflow
  readonly requirements: readonly AuthorRequirement[]
  readonly dataFlow: readonly AuthorDataFlowMapping[]
  readonly appearance: HdaAppearanceProfileId | null
  readonly whitelistOverrides: AuthorWhitelistOverrides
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

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

/**
 * 全量校验作者极简清单，返回全部错误（空数组 = 合规）；纯函数不改入参。
 */
export function validateAuthorManifest(raw: AuthorManifestInput | null | undefined): string[] {
  const errors: string[] = []
  if (!isPlainObject(raw)) return ['清单必须是普通对象']

  const workflow = raw.workflow
  if (!nonEmpty(workflow)) {
    errors.push('缺 workflow（六个工作流闭表必填）')
  } else if (!WORKFLOW_SET.has(workflow)) {
    errors.push(`workflow 不在六个工作流闭表：${workflow}`)
  }

  // appearance 是显式必填字段：四套原版档绑定对应工作流，chat / orca 显式 null
  if (!Object.prototype.hasOwnProperty.call(raw, 'appearance')) {
    errors.push('缺 appearance（外观档选择必填，无档须显式 null）')
  }
  const appearance = raw.appearance
  let validAppearance: HdaAppearanceProfileId | null = null
  if (appearance !== null && appearance !== undefined) {
    if (!isHdaAppearanceProfileId(appearance)) {
      errors.push(`未知外观档：${String(appearance)}`)
    } else if (!WORKFLOW_PROFILE_SET.has(workflow as string)) {
      errors.push(`workflow ${String(workflow)} 无 HDA 外观档，appearance 必须为 null`)
    } else if (appearance !== workflow) {
      errors.push(`appearance 与 workflow 不一致：${workflow} ≠ ${appearance}`)
    } else {
      validAppearance = appearance
    }
  } else if (appearance === undefined) {
    // 已由上面的缺字段错误记录，不重复报
  } else if (WORKFLOW_PROFILE_SET.has(workflow as string)) {
    errors.push(`workflow ${String(workflow)} 必须选择对应外观档 appearance`)
  }

  // 需求清单：非空、项内字段齐全、id 唯一
  if (!Array.isArray(raw.requirements) || raw.requirements.length === 0) {
    errors.push('requirements 必须是非空需求列表')
  } else {
    const seen = new Set<string>()
    for (let i = 0; i < raw.requirements.length; i++) {
      const item = raw.requirements[i]
      if (!isPlainObject(item)) {
        errors.push(`requirements[${i}] 必须是普通对象`)
        continue
      }
      const id = typeof item.id === 'string' ? item.id.trim() : ''
      const text = typeof item.text === 'string' ? item.text.trim() : ''
      if (!REQUIREMENT_ID_RE.test(id)) errors.push(`requirements[${i}].id 非法：${String(item.id)}`)
      if (!nonEmpty(item.text)) errors.push(`requirements[${i}].text 必填`)
      if (id) {
        if (seen.has(id)) errors.push(`requirements id 重复：${id}`)
        seen.add(id)
      }
    }
  }

  // 数据流转映射：非空、source / target / kind 均落闭表、source 不重复
  if (!Array.isArray(raw.dataFlow) || raw.dataFlow.length === 0) {
    errors.push('dataFlow 必须是非空数据流转映射列表')
  } else {
    const seen = new Set<string>()
    for (let i = 0; i < raw.dataFlow.length; i++) {
      const item = raw.dataFlow[i]
      if (!isPlainObject(item)) {
        errors.push(`dataFlow[${i}] 必须是普通对象`)
        continue
      }
      const src = item.source
      if (typeof src !== 'string' || !SOURCE_PATH_RE.test(src.trim())) {
        errors.push(`dataFlow[${i}].source 非法：${String(src)}`)
      } else {
        const key = src.trim()
        if (seen.has(key)) errors.push(`dataFlow source 重复：${key}`)
        seen.add(key)
      }
      if (typeof item.target !== 'string' || !FLOW_TARGET_SET.has(item.target)) {
        errors.push(`dataFlow[${i}].target 不在白名单：${String(item.target)}`)
      }
      if (typeof item.kind !== 'string' || !KIND_SET.has(item.kind)) {
        errors.push(`dataFlow[${i}].kind 不在六类事件闭表：${String(item.kind)}`)
      }
    }
  }

  // 白名单覆盖：只准四格，且全部落在壳白名单内；无外观档时禁覆盖
  const overrides = raw.whitelistOverrides
  if (overrides !== undefined && overrides !== null) {
    if (!isPlainObject(overrides)) {
      errors.push('whitelistOverrides 必须是普通对象')
    } else {
      for (const key of Object.keys(overrides)) {
        if (!OVERRIDE_KEY_SET.has(key)) errors.push(`未知覆盖键：${key}`)
      }
      const hasAny = AUTHOR_WHITELIST_OVERRIDE_KEYS.some((k) => overrides[k] !== undefined)
      if (hasAny && validAppearance === null) {
        errors.push('appearance 为 null 时不允许白名单覆盖')
      }
      if (validAppearance !== null) {
        const expectedAccent = resolveHdaSemanticToken(validAppearance, 'accent')
        if (overrides.panelVariants !== undefined) {
          const variants = overrides.panelVariants
          if (!Array.isArray(variants) || variants.length === 0) {
            errors.push('panelVariants 必须是非空白名单列表')
          } else {
            const seen = new Set<string>()
            for (const v of variants) {
              if (!isAllowedHdaPanelVariant(v)) errors.push(`panelVariants 越权：${String(v)}`)
              if (seen.has(String(v))) errors.push(`panelVariants 重复：${String(v)}`)
              seen.add(String(v))
            }
          }
        }
        if (overrides.metrics !== undefined) {
          const metrics = overrides.metrics
          if (!isPlainObject(metrics) || Object.keys(metrics).length === 0) {
            errors.push('metrics 必须是非空度量对象')
          } else {
            for (const [key, value] of Object.entries(metrics)) {
              if (!METRIC_KEY_SET.has(key) || !isAllowedHdaMetric(key, value)) {
                errors.push(`metrics 越权：${key}=${String(value)}`)
              }
            }
          }
        }
        if (overrides.semanticRoles !== undefined) {
          const roles = overrides.semanticRoles
          if (!Array.isArray(roles) || roles.length === 0) {
            errors.push('semanticRoles 必须是非空语义角色列表')
          } else {
            const seen = new Set<string>()
            for (const role of roles) {
              if (typeof role !== 'string' || !SEMANTIC_ROLE_SET.has(role) || resolveHdaSemanticToken(validAppearance, role) === null) {
                errors.push(`semanticRoles 越权：${String(role)}`)
              }
              if (seen.has(String(role))) errors.push(`semanticRoles 重复：${String(role)}`)
              seen.add(String(role))
            }
          }
        }
        if (overrides.accentToken !== undefined) {
          if (typeof overrides.accentToken !== 'string' || overrides.accentToken !== expectedAccent) {
            errors.push(`accentToken 必须是本档壳语义 token：${String(overrides.accentToken)}`)
          }
        }
      }
    }
  }

  return errors
}

/**
 * 纯函数解析作者极简清单：校验通过后返回深度冻结的归一化清单；不改入参、不写全局状态。
 * 任一必填字段缺失或白名单越权即抛错，不做静默降级。
 */
export function parseAuthorManifest(raw: AuthorManifestInput | null | undefined): AuthorManifest {
  const errors = validateAuthorManifest(raw)
  if (errors.length) throw new Error('作者极简清单判红：' + errors.join('；'))
  const input = raw as AuthorManifestInput
  const appearance = (input.appearance ?? null) as HdaAppearanceProfileId | null
  const ov = input.whitelistOverrides ?? {}
  return deepFreeze({
    workflow: input.workflow,
    requirements: input.requirements.map((r) => ({ id: r.id.trim(), text: r.text.trim() })),
    dataFlow: input.dataFlow.map((f) => ({ source: f.source.trim(), target: f.target, kind: f.kind })),
    appearance,
    whitelistOverrides: {
      panelVariants: ov.panelVariants ? [...ov.panelVariants] as HdaPanelVariant[] : [],
      metrics: ov.metrics ? { ...ov.metrics } : {},
      semanticRoles: ov.semanticRoles ? [...ov.semanticRoles] : [],
      accentToken: ov.accentToken !== undefined
        ? ov.accentToken
        : (appearance !== null ? resolveHdaSemanticToken(appearance, 'accent') : null),
    },
  })
}
