// hda-appearance-registry.ts — 四套原版 HDA 外观档唯一真相源（H1）
// 纯函数、确定性、零 IO / 零 DOM 副作用；颜色与度量只准引用壳语义 token 名（var(--an-*)）。
// 事实来源：
//   · 四套原版工作流：DSH/workflows/dsh.json、WorkBuddy/workflows/workbuddy.json、
//     EvoX/workflows/evox.json、Trae/workflows/trae-solo.json
//   · 官方面板九型：src/workbench-panel-types.ts::WORKBENCH_PANELS / src/workbench-panels.ts::shellWorkbenchPanels
//   · 规范 HDA 四槽：src/h6-canonical-alias.ts::H6_CANONICAL_TYPES、node-packages/h6-canonical-nodes/parts.mjs::SLOTS
//   · 面板变体枚举 / 度量键：node-packages/h6-canonical-nodes/block-appearance.mjs::PART_ENUMS / LAYOUT_SIZE_KEYS / GEOMETRY_*_ENUMS / SKIN_ENUMS
//   · 度量 token：src/node-alpha-design-tokens.css、src/ui-typography.css
//   · 语义 token：src/workbench-tokens.css、src/node-alpha-design-tokens.css；判据复用 src/node-appearance-contract.ts
import { isShellTokenColor } from './node-appearance-contract.ts'

/** 四套原版档名闭表（唯一真相源；旧 preset `deepseek` 对应 `dsh`，`fifth` 不在此表） */
export const HDA_APPEARANCE_PROFILE_IDS = ['dsh', 'workbuddy', 'evox', 'trae'] as const
export type HdaAppearanceProfileId = (typeof HDA_APPEARANCE_PROFILE_IDS)[number]

const PROFILE_ID_SET: ReadonlySet<string> = new Set(HDA_APPEARANCE_PROFILE_IDS)

/** HDA 规范四槽（四套原版工作流共同对应） */
export const HDA_CANONICAL_SLOTS = ['sessionList', 'conversation', 'composer', 'context'] as const
export type HdaCanonicalSlot = (typeof HDA_CANONICAL_SLOTS)[number]

/** 官方面板变体白名单：壳九型（与 WORKBENCH_PANELS 一一对应） */
export const HDA_PANEL_VARIANT_IDS = [
  'workbench.sourceControl', 'workbench.editor', 'workbench.agentChat',
  'workbench.explorer', 'workbench.terminal', 'workbench.taskList',
  'workbench.context', 'workbench.review', 'workbench.engine',
] as const
export type HdaPanelVariantId = (typeof HDA_PANEL_VARIANT_IDS)[number]
export type HdaPanelVariant = HdaCanonicalSlot | HdaPanelVariantId

/** 允许登记的面板变体白名单 = 规范四槽 ∪ 官方面板九型 */
export const HDA_ALLOWED_PANEL_VARIANTS: readonly string[] = Object.freeze([
  ...HDA_CANONICAL_SLOTS,
  ...HDA_PANEL_VARIANT_IDS,
])

/** 度量白名单：键 / 枚举值 / 壳度量 token 三张闭表，禁止裸像素与私有变量 */
export const HDA_METRIC_WHITELIST = Object.freeze({
  keys: Object.freeze([
    'density', 'radius', 'skin',
    'head', 'welcome', 'composer', 'actions', 'empty',
    'gap', 'padding', 'maxWidth', 'width', 'height',
  ]),
  enums: Object.freeze({
    density: Object.freeze(['compact', 'normal', 'spacious']),
    radius: Object.freeze(['none', 'sm', 'md', 'lg', 'xl', 'pill']),
    skin: Object.freeze(['compact', 'standard', 'spacious']),
    head: Object.freeze(['default', 'title', 'tabs', 'menu', 'none']),
    welcome: Object.freeze(['hero', 'compact', 'ide', 'none']),
    composer: Object.freeze(['card', 'flat', 'ide', 'pill']),
    actions: Object.freeze(['inline', 'vertical', 'cards', 'progress']),
    empty: Object.freeze(['center', 'left', 'hidden']),
  }),
  sizeKeys: Object.freeze(['gap', 'padding', 'maxWidth', 'width', 'height']),
  tokens: Object.freeze([
    '--an-space-0', '--an-space-1', '--an-space-2', '--an-space-3', '--an-space-4',
    '--an-space-5', '--an-space-15', '--an-space-25', '--an-space-6', '--an-space-8',
    '--an-radius-2xs', '--an-radius-xs', '--an-radius-sm', '--an-radius-ms',
    '--an-radius-m', '--an-radius-mm', '--an-radius-md', '--an-radius-s',
    '--an-radius-lg', '--an-radius-xl', '--an-radius-pill',
    '--an-text-xs', '--an-text-sm', '--an-text-base', '--an-text-base2',
    '--an-text-lg', '--an-text-xl', '--an-text-2xl', '--an-text-3xl',
    '--an-widget-h-sm', '--an-widget-h-md', '--an-widget-h', '--an-widget-h-lg',
  ]),
})
export const HDA_METRIC_TOKENS: readonly string[] = HDA_METRIC_WHITELIST.tokens
const METRIC_KEY_SET: ReadonlySet<string> = new Set(HDA_METRIC_WHITELIST.keys)
const METRIC_TOKEN_SET: ReadonlySet<string> = new Set(HDA_METRIC_TOKENS)
const SHELL_VAR_RE = /^var\((--an-[a-z0-9-]+)\)$/

/** 壳共享语义 token 映射（角色 → var(--an-*)；不含硬编码色值与私有变量） */
export const HDA_SHARED_SEMANTIC_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  surface: 'var(--an-wb-surface)',
  surfaceSoft: 'var(--an-wb-surface-soft)',
  card: 'var(--an-wb-card)',
  border: 'var(--an-wb-border)',
  borderStrong: 'var(--an-wb-border-strong)',
  text: 'var(--an-wb-text)',
  textMuted: 'var(--an-wb-text-muted)',
  textSubtle: 'var(--an-wb-text-subtle)',
  hover: 'var(--an-wb-hover)',
  selected: 'var(--an-wb-selected)',
  inputBg: 'var(--an-wb-input-bg)',
  inputBorder: 'var(--an-wb-input-border)',
  inputPlaceholder: 'var(--an-wb-input-placeholder)',
  commitBg: 'var(--an-wb-commit-bg)',
  commitFg: 'var(--an-wb-commit-fg)',
  accentFg: 'var(--an-wb-accent-fg)',
  success: 'var(--an-wb-success)',
  warning: 'var(--an-wb-warning)',
  danger: 'var(--an-wb-danger)',
  emptyText: 'var(--an-wb-empty-text)',
  tabbarBg: 'var(--an-wb-tabbar-bg)',
  codeBg: 'var(--an-wb-code-bg)',
  divider: 'var(--an-divider)',
  primary: 'var(--an-primary)',
  foreground: 'var(--an-foreground)',
  background: 'var(--an-background)',
  mutedForeground: 'var(--an-muted-foreground)',
  cardForeground: 'var(--an-card-foreground)',
})

/** 四档强调色语义 token：workbench-tokens.css 已定义的原版元素签名强调色 */
export const HDA_PROFILE_ACCENT_TOKENS: Readonly<Record<HdaAppearanceProfileId, string>> = Object.freeze({
  dsh: 'var(--an-el-deepseek-accent)',
  workbuddy: 'var(--an-el-workbuddy-accent)',
  evox: 'var(--an-el-evox-accent)',
  trae: 'var(--an-el-trae-accent)',
})

/** 完整语义角色白名单（共享角色 + accent） */
export const HDA_SEMANTIC_TOKEN_ROLES: readonly string[] = Object.freeze([
  ...Object.keys(HDA_SHARED_SEMANTIC_TOKENS),
  'accent',
])
const SEMANTIC_ROLE_SET: ReadonlySet<string> = new Set(HDA_SEMANTIC_TOKEN_ROLES)
const SEMANTIC_TOKEN_SET: ReadonlySet<string> = new Set([
  ...Object.values(HDA_SHARED_SEMANTIC_TOKENS),
  ...Object.values(HDA_PROFILE_ACCENT_TOKENS),
])

export interface HdaAppearanceProfileInput {
  readonly id: HdaAppearanceProfileId
  readonly label: string
  readonly workflow: string
  readonly page: string
  readonly sourcePanels: readonly string[]
  readonly panelVariants: readonly HdaPanelVariant[]
  readonly metrics: Readonly<Record<string, string>>
  readonly accentToken: string
}

export interface HdaAppearanceProfile {
  readonly id: HdaAppearanceProfileId
  readonly label: string
  readonly workflow: string
  readonly page: string
  readonly sourcePanels: readonly string[]
  readonly panelVariants: readonly HdaPanelVariant[]
  readonly metrics: Readonly<Record<string, string>>
  readonly accentToken: string
  readonly semanticTokens: Readonly<Record<string, string>>
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item)
    } else {
      for (const item of Object.values(value as Record<string, unknown>)) deepFreeze(item)
    }
    Object.freeze(value)
  }
  return value
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

export function isHdaAppearanceProfileId(raw: unknown): raw is HdaAppearanceProfileId {
  return typeof raw === 'string' && PROFILE_ID_SET.has(raw)
}

export function isAllowedHdaPanelVariant(raw: unknown): boolean {
  return typeof raw === 'string' && HDA_ALLOWED_PANEL_VARIANTS.includes(raw)
}

/** 度量白名单校验：键在白名单、枚举值在对应枚举、尺寸值只认白名单壳度量 token */
export function isAllowedHdaMetric(key: unknown, value: unknown): boolean {
  if (typeof key !== 'string' || !METRIC_KEY_SET.has(key)) return false
  if (typeof value !== 'string') return false
  const enums = (HDA_METRIC_WHITELIST.enums as Record<string, readonly string[] | undefined>)[key]
  if (enums) return enums.includes(value)
  const m = SHELL_VAR_RE.exec(value.trim())
  return !!m && METRIC_TOKEN_SET.has(m[1])
}

/** 语义角色 → 壳语义 token；未知档名或角色返回 null，不猜 */
export function resolveHdaSemanticToken(profileId: unknown, role: unknown): string | null {
  if (!isHdaAppearanceProfileId(profileId) || typeof role !== 'string' || !SEMANTIC_ROLE_SET.has(role)) return null
  return role === 'accent' ? HDA_PROFILE_ACCENT_TOKENS[profileId] : HDA_SHARED_SEMANTIC_TOKENS[role] ?? null
}

/** 语义角色 → 壳语义 token 名（不含 var() 包裹）；未知返回 null */
export function resolveHdaSemanticTokenName(profileId: unknown, role: unknown): string | null {
  const ref = resolveHdaSemanticToken(profileId, role)
  if (ref === null) return null
  const m = SHELL_VAR_RE.exec(ref)
  return m ? m[1] : null
}

/** 登记判据：返回全部错误（空数组 = 合规），纯函数不改入参 */
export function validateHdaAppearanceProfile(input: HdaAppearanceProfileInput | null | undefined): string[] {
  const errors: string[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['档描述符缺失']
  if (!isHdaAppearanceProfileId(input.id)) errors.push(`未知档名：${String(input.id)}`)
  for (const field of ['label', 'workflow', 'page'] as const) {
    if (!nonEmpty(input[field])) errors.push(`缺 ${field}`)
  }
  if (!Array.isArray(input.sourcePanels) || input.sourcePanels.length === 0 || input.sourcePanels.some((p) => !nonEmpty(p))) {
    errors.push('sourcePanels 必须是非空原版面板节点名列表')
  }
  if (!Array.isArray(input.panelVariants) || input.panelVariants.length === 0) {
    errors.push('panelVariants 必须是非空白名单列表')
  } else {
    const seen = new Set<string>()
    for (const v of input.panelVariants) {
      if (!isAllowedHdaPanelVariant(v)) errors.push(`面板变体不在白名单：${String(v)}`)
      if (seen.has(String(v))) errors.push(`面板变体重复：${String(v)}`)
      seen.add(String(v))
    }
  }
  if (!input.metrics || typeof input.metrics !== 'object' || Array.isArray(input.metrics)) {
    errors.push('metrics 缺失')
  } else {
    for (const [key, value] of Object.entries(input.metrics)) {
      if (!isAllowedHdaMetric(key, value)) errors.push(`度量越权：${key}=${String(value)}`)
    }
  }
  const expectedAccent = isHdaAppearanceProfileId(input.id) ? HDA_PROFILE_ACCENT_TOKENS[input.id] : null
  if (!isShellTokenColor(input.accentToken) || !SEMANTIC_TOKEN_SET.has(input.accentToken) || input.accentToken !== expectedAccent) {
    errors.push(`accent 必须是本档壳语义 token：${String(input.accentToken)}`)
  }
  return errors
}

/** 纯函数登记：校验通过后返回冻结的完整档描述符；不改入参、不写全局状态 */
export function registerHdaAppearanceProfile(input: HdaAppearanceProfileInput): HdaAppearanceProfile {
  const errors = validateHdaAppearanceProfile(input)
  if (errors.length) throw new Error('HDA 外观档登记判红：' + errors.join('；'))
  return deepFreeze({
    id: input.id,
    label: input.label,
    workflow: input.workflow,
    page: input.page,
    sourcePanels: [...input.sourcePanels],
    panelVariants: [...input.panelVariants],
    metrics: { ...input.metrics },
    accentToken: input.accentToken,
    semanticTokens: { ...HDA_SHARED_SEMANTIC_TOKENS, accent: input.accentToken },
  })
}

const NEUTRAL_BASELINE_METRICS: Readonly<Record<string, string>> = Object.freeze({
  density: 'normal',
  radius: 'md',
  skin: 'standard',
})

const profileSource = (src: HdaAppearanceProfileInput): HdaAppearanceProfileInput => Object.freeze(src)

/** 四档原始登记输入（唯一真相源；内置表与 registerHdaAppearanceProfile 同源） */
export const HDA_APPEARANCE_PROFILE_SOURCES: readonly HdaAppearanceProfileInput[] = Object.freeze([
  profileSource({
    id: 'dsh',
    label: 'DSH 工作流',
    workflow: 'DSH/workflows/dsh.json',
    page: 'dsh-workflow',
    sourcePanels: ['dsh.start', 'dsh.chat', 'dsh.input', 'dsh.sessions', 'dsh.engine', 'dsh.carrier.frame'],
    panelVariants: [...HDA_CANONICAL_SLOTS],
    metrics: { ...NEUTRAL_BASELINE_METRICS },
    accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh,
  }),
  profileSource({
    id: 'workbuddy',
    label: 'WorkBuddy 四板块',
    workflow: 'WorkBuddy/workflows/workbuddy.json',
    page: 'workbuddy',
    sourcePanels: ['wb.conversation-list', 'wb.input-box', 'wb.conversation-content', 'wb.side-panel'],
    panelVariants: [...HDA_CANONICAL_SLOTS, 'workbench.taskList', 'workbench.agentChat', 'workbench.context'],
    metrics: { ...NEUTRAL_BASELINE_METRICS },
    accentToken: HDA_PROFILE_ACCENT_TOKENS.workbuddy,
  }),
  profileSource({
    id: 'evox',
    label: 'EvoX 工作流',
    workflow: 'EvoX/workflows/evox.json',
    page: 'evox',
    sourcePanels: ['evox.sidebar', 'evox.chat', 'evox.files'],
    panelVariants: [...HDA_CANONICAL_SLOTS],
    metrics: { ...NEUTRAL_BASELINE_METRICS },
    accentToken: HDA_PROFILE_ACCENT_TOKENS.evox,
  }),
  profileSource({
    id: 'trae',
    label: 'Trae 工作台',
    workflow: 'Trae/workflows/trae-solo.json',
    page: 'trae-solo',
    sourcePanels: [
      'trae.tasks', 'trae.explorer', 'trae.git', 'trae.editor', 'trae.chat',
      'trae.context', 'trae.review', 'trae.engine', 'trae.terminal', 'trae.docs',
    ],
    panelVariants: [...HDA_CANONICAL_SLOTS, ...HDA_PANEL_VARIANT_IDS],
    metrics: { ...NEUTRAL_BASELINE_METRICS },
    accentToken: HDA_PROFILE_ACCENT_TOKENS.trae,
  }),
])

/** 四档内置登记表（冻结；由 registerHdaAppearanceProfile 生成，保证唯一真相源） */
export const HDA_APPEARANCE_PROFILES: Readonly<Record<HdaAppearanceProfileId, HdaAppearanceProfile>> = deepFreeze(
  Object.fromEntries(HDA_APPEARANCE_PROFILE_SOURCES.map((src) => [src.id, registerHdaAppearanceProfile(src)])) as Record<HdaAppearanceProfileId, HdaAppearanceProfile>,
)

export function getHdaAppearanceProfile(id: unknown): HdaAppearanceProfile | null {
  return isHdaAppearanceProfileId(id) ? HDA_APPEARANCE_PROFILES[id] : null
}

export function listHdaAppearanceProfiles(): readonly HdaAppearanceProfile[] {
  return HDA_APPEARANCE_PROFILE_IDS.map((id) => HDA_APPEARANCE_PROFILES[id])
}

// ---- H2：DSH 原版档（第一档；纯加法，不动 H1 闭表与四档内置表） ----
// 事实来源：
//   · DSH/.build/shell-dsh-tokens.css（--dsh-* 原版度量 px 真值）
//   · DSH/scripts/dsw-to-an.mjs（DSW_TO_AN：--dsw-* → 壳 --an-* 语义映射）
//   · DSH/README.md（R13 原版内容编辑器原生控件按用户令保留，h 调用别名 `_dshH`，bridge 同一实现）
//   · DSH/src/index.ts + DSH/src/compiled/index.ts（四块编译原版面板与原生控件实际消费组件）
//   · node-packages/h6-canonical-nodes/preset-styles.mjs::PRESET_LAYOUTS.deepseek（旧 preset 形态兼容键）

/** DSH 原版度量 → 壳度量白名单 token（px 真值见 DSH/.build/shell-dsh-tokens.css 与 src/node-alpha-design-tokens.css） */
export const DSH_ORIGINAL_METRICS: Readonly<Record<string, string>> = Object.freeze({
  // 12px：--dsh-chat-flow-gap / --dsh-sidebar-row-padding → --an-space-3 (.75rem)
  '--dsh-chat-flow-gap': 'var(--an-space-3)',
  '--dsh-sidebar-row-padding': 'var(--an-space-3)',
  // 16px：--dsh-assistant-block-gap → --an-space-4 (1rem)
  '--dsh-assistant-block-gap': 'var(--an-space-4)',
  // 8px：--dsh-composer-dock-inset / --dsh-sidebar-inline-padding → --an-space-2 (.5rem)
  '--dsh-composer-dock-inset': 'var(--an-space-2)',
  '--dsh-sidebar-inline-padding': 'var(--an-space-2)',
  // 6px：--dsh-composer-stack-gap / --dsh-sidebar-label-gap → --an-space-15 (.375rem)
  '--dsh-composer-stack-gap': 'var(--an-space-15)',
  '--dsh-sidebar-label-gap': 'var(--an-space-15)',
  // 32px：--dsh-trajectory-toolbar-height → --an-widget-h-lg
  '--dsh-trajectory-toolbar-height': 'var(--an-widget-h-lg)',
  // 圆角 / 字号 / 焦点环：DSW_TO_AN 原条
  '--dsw-radius-xs': 'var(--an-radius-sm)',
  '--dsw-radius-md': 'var(--an-radius-md)',
  '--dsw-radius-lg': 'var(--an-radius-lg)',
  '--dsw-radius-xl': 'var(--an-radius-xl)',
  '--dsw-radius-panel': 'var(--an-radius-lg)',
  '--dsw-focus-ring-width': 'var(--an-space-0)',
  '--dsw-font-xxxs-11': 'var(--an-text-xs)',
  '--dsw-font-xxs-12': 'var(--an-text-sm)',
  '--dsw-font-xs-13': 'var(--an-text-base)',
  '--dsw-font-markdown-h1': 'var(--an-text-2xl)',
  '--dsw-font-markdown-h2': 'var(--an-text-xl)',
  '--dsw-font-markdown-h3': 'var(--an-text-lg)',
})

/** DSH 原版设计系统 token → 壳语义 token（DSW_TO_AN 真实子集；零硬编码色、零私有变量） */
export const DSH_TOKEN_MAP: Readonly<Record<string, string>> = Object.freeze({
  // 文本 / 前景
  '--dsw-alias-label-primary': 'var(--an-foreground)',
  '--dsw-alias-label-secondary': 'var(--an-muted-foreground)',
  '--dsw-alias-label-tertiary': 'var(--an-muted-foreground)',
  '--dsw-alias-label-caption': 'var(--an-muted-foreground)',
  '--dsw-alias-label-dimmed': 'var(--an-muted-foreground)',
  '--dsw-alias-label-primary-dimmed': 'var(--an-muted-foreground)',
  '--dsw-alias-hovercard-label-primary': 'var(--an-foreground)',
  '--dsw-alias-hovercard-label-secondary': 'var(--an-muted-foreground)',
  '--dsw-alias-hovercard-label-tertiary': 'var(--an-muted-foreground)',
  '--dsw-alias-menu-icon': 'var(--an-muted-foreground)',
  '--dsw-alias-switch-thumb': 'var(--an-primary-foreground)',
  '--dsw-alias-state-warn-label': 'var(--an-warning)',
  '--dsw-alias-state-idle-primary': 'var(--an-muted-foreground)',
  '--dsw-alias-chart-system': 'var(--an-muted-foreground)',
  // 背景 / 表面
  '--dsw-alias-bg-base': 'var(--an-card)',
  '--dsw-alias-bg-layer-1': 'var(--an-card)',
  '--dsw-alias-bg-layer-2': 'var(--an-bg-soft)',
  '--dsw-alias-bg-layer-3': 'var(--an-bg-soft)',
  '--dsw-alias-bg-skeleton': 'var(--an-bg-soft)',
  '--dsw-alias-card-fill': 'var(--an-card)',
  '--dsw-alias-card-fill-hover': 'var(--an-hover)',
  '--dsw-alias-settings-card-fill': 'var(--an-card)',
  '--dsw-alias-settings-card-stroke': 'var(--an-border)',
  '--dsw-alias-markdown-code-block': 'var(--an-code-bg)',
  '--dsw-alias-markdown-code-block-banner': 'var(--an-code-bg)',
  '--dsw-alias-markdown-inline-code': 'var(--an-code-bg)',
  '--dsw-alias-hovercard-bg': 'var(--an-popover)',
  '--dsw-alias-tooltip-bg': 'var(--an-tooltip-bg)',
  '--dsw-specific-sidebar-fill': 'var(--an-card)',
  '--dsw-specific-input-major': 'var(--an-card)',
  '--dsw-specific-selector': 'var(--an-input)',
  // 边框 / 分隔线
  '--dsw-alias-border-l1': 'var(--an-border)',
  '--dsw-alias-border-l2': 'var(--an-border)',
  '--dsw-alias-border-l3': 'var(--an-border)',
  '--dsw-alias-border-l4': 'var(--an-border)',
  '--dsw-alias-separator-primary': 'var(--an-divider)',
  '--dsw-alias-state-danger-border': 'var(--an-error)',
  // 交互态与语义状态色
  '--dsw-alias-interactive-bg-hover': 'var(--an-hover)',
  '--dsw-alias-interactive-bg-active': 'var(--an-hover)',
  '--dsw-alias-interactive-bg-hover-danger': 'var(--an-error)',
  '--dsw-alias-state-business-primary': 'var(--an-primary)',
  '--dsw-alias-state-success-primary': 'var(--an-success)',
  '--dsw-alias-state-error-primary': 'var(--an-error)',
  '--dsw-alias-state-warn-primary': 'var(--an-warning)',
  // 品牌 / 按钮 / 图表
  '--dsw-alias-brand-primary': 'var(--an-primary)',
  '--dsw-alias-button-primary-fill': 'var(--an-primary)',
  '--dsw-alias-button-info-fill': 'var(--an-primary)',
  '--dsw-alias-link': 'var(--an-primary)',
  '--dsw-alias-trajectory-accent': 'var(--an-primary)',
  '--dsw-alias-chart-messages': 'var(--an-primary)',
  '--dsw-alias-chart-tools': 'var(--an-warning)',
  '--dsw-focus-ring-color': 'var(--an-primary)',
  '--dsw-static-deepseek-500': 'var(--an-primary)',
})

export interface DshNativeControlExceptionScope {
  /** DSH 原版编译脚本内的 h 调用别名（DSH/src/lib/vue-bridge.ts 同一实现） */
  readonly renderAlias: string
  /** 保留的原生表单标签（仅 input / select / textarea） */
  readonly tags: readonly string[]
  /** DSH/src/compiled/index.ts 实际导出的原版编译组件基名 */
  readonly components: readonly string[]
}

/** R13 原生控件例外范围：只覆盖 DSH 原版内容编辑器编译面板，不覆盖 ctx.controls.* 参数控件与引擎/载体节点 */
export const DSH_NATIVE_CONTROL_EXCEPTIONS: Readonly<Record<string, DshNativeControlExceptionScope>> = deepFreeze({
  'dsh.chat': {
    renderAlias: '_dshH',
    tags: ['input', 'select', 'textarea'],
    components: [
      'dshChat__Board', 'dshChat__ComposerBanners', 'dshChat__ConnectorArgsRows',
      'dshChat__ConnectorDraftRows', 'dshChat__ConnectorServerForm', 'dshChat__ConnectorsPanel',
      'dshChat__ScheduleManager', 'dshChat__ScheduleRuleControls', 'dshChat__ScheduleRuleSelect',
    ],
  },
  'dsh.input': {
    renderAlias: '_dshH',
    tags: ['input', 'textarea'],
    components: ['dshInput__Board', 'dshInput__FeedbackPanel', 'dshInput__GoalBar', 'dshInput__QuestionPanel'],
  },
  'dsh.sessions': {
    renderAlias: '_dshH',
    tags: ['input'],
    components: ['dshSessions__Board', 'dshSessions__DeepseekImportDialog'],
  },
  'dsh.start': {
    renderAlias: '_dshH',
    tags: ['input', 'select', 'textarea'],
    components: [
      'dshStart__Board', 'dshStart__TerminalPanel', 'dshStart__TimelineAnnotations',
      'dshStart__TimelineTaskTree', 'dshStart__TimelineTreeTransfer', 'diag__SessionInspector',
    ],
  },
})

/** DSH 第一档完整描述符：H1 已登记四档字段 + 原版度量 / token 映射 / 原生控件例外 / 旧 preset 对应键 */
export interface DshAppearanceProfile extends HdaAppearanceProfile {
  readonly originalMetrics: Readonly<Record<string, string>>
  readonly tokenMap: Readonly<Record<string, string>>
  readonly nativeControlExceptions: Readonly<Record<string, DshNativeControlExceptionScope>>
  readonly legacyPresetId: string
}

/** 纯函数加载 DSH 原版档：确定性、零 IO / 零 DOM 副作用、不改 H1 内置表，新旧形态并存 */
export function loadDshProfile(): DshAppearanceProfile {
  return deepFreeze({
    ...HDA_APPEARANCE_PROFILES.dsh,
    metrics: Object.freeze({
      ...HDA_APPEARANCE_PROFILES.dsh.metrics,
      gap: 'var(--an-space-3)',
      padding: 'var(--an-space-2)',
      height: 'var(--an-widget-h-lg)',
    }),
    originalMetrics: { ...DSH_ORIGINAL_METRICS },
    tokenMap: { ...DSH_TOKEN_MAP },
    nativeControlExceptions: { ...DSH_NATIVE_CONTROL_EXCEPTIONS },
    legacyPresetId: 'deepseek',
  })
}

// ---- H8：Trae / WorkBuddy / EvoX 三档迁入壳（纯加法；只读参考三档原版样式/token/度量） ----
// 事实来源：
//   · Trae/src/styles.ts（contract-6 临时控件 inspect-row：gap 7px / padding 5px 9px / radius 5px / font 11.5px）
//   · WorkBuddy/src/*（四板块无包内 CSS，全量消费壳官方面板与 --an-wb-* 语义 token）
//   · EvoX/src/styles/evox.css、EvoX/.build/an-preview-tokens.css（radius 10px / composer 20px / sidebar padding 5px 9px 8px）
// 纪律：颜色只用语义 token 名（var(--an-*)），零硬编码色值、零私有 CSS 变量；不改 H1 闭表与 H2 DSH 档。

/** 迁入档原版度量 → H1 壳度量白名单 token（键为语义度量名，非 CSS 私有变量） */
export const TRAE_ORIGINAL_METRICS: Readonly<Record<string, string>> = Object.freeze({
  'trae.inspect-row.gap': 'var(--an-space-2)',
  'trae.inspect-row.padding': 'var(--an-space-1)',
  'trae.inspect-row.radius': 'var(--an-radius-sm)',
  'trae.inspect-row.font-size': 'var(--an-text-xs)',
  'trae.inspect-row.badge-radius': 'var(--an-radius-pill)',
  'trae.inspect-row.badge-padding': 'var(--an-space-1)',
})

export const WORKBUDDY_ORIGINAL_METRICS: Readonly<Record<string, string>> = Object.freeze({
  'wb.panel.gap': 'var(--an-space-3)',
  'wb.panel.padding': 'var(--an-space-2)',
  'wb.composer.height': 'var(--an-widget-h)',
  'wb.panel.radius': 'var(--an-radius-md)',
})

export const EVOX_ORIGINAL_METRICS: Readonly<Record<string, string>> = Object.freeze({
  'evox.root.radius': 'var(--an-radius-lg)',
  'evox.composer.radius': 'var(--an-radius-xl)',
  'evox.sidebar.padding': 'var(--an-space-2)',
  'evox.chat.gap': 'var(--an-space-4)',
  'evox.chat.padding': 'var(--an-space-3)',
  'evox.trajectory.height': 'var(--an-widget-h-lg)',
})

/** 迁入档原版消费的语义色角色 → 壳语义 token（全部 --an-*，零裸色值） */
export const TRAE_TOKEN_MAP: Readonly<Record<string, string>> = Object.freeze({
  primary: 'var(--an-primary)',
  border: 'var(--an-border)',
  hover: 'var(--an-hover)',
  foreground: 'var(--an-card-foreground)',
  success: 'var(--an-success)',
  primaryForeground: 'var(--an-primary-foreground)',
  accent: 'var(--an-el-trae-accent)',
})

export const WORKBUDDY_TOKEN_MAP: Readonly<Record<string, string>> = Object.freeze({
  surface: 'var(--an-wb-surface)',
  card: 'var(--an-wb-card)',
  border: 'var(--an-wb-border)',
  text: 'var(--an-wb-text)',
  textMuted: 'var(--an-wb-text-muted)',
  hover: 'var(--an-wb-hover)',
  inputBg: 'var(--an-wb-input-bg)',
  accent: 'var(--an-el-workbuddy-accent)',
})

export const EVOX_TOKEN_MAP: Readonly<Record<string, string>> = Object.freeze({
  foreground: 'var(--an-foreground)',
  textSoft: 'var(--an-text-soft)',
  mutedForeground: 'var(--an-muted-foreground)',
  divider: 'var(--an-divider)',
  hover: 'var(--an-hover)',
  primary: 'var(--an-primary)',
  border: 'var(--an-border)',
  bgSoft: 'var(--an-bg-soft)',
  card: 'var(--an-card)',
  danger: 'var(--an-danger)',
  success: 'var(--an-success)',
  warning: 'var(--an-warning)',
  background: 'var(--an-background)',
  accent: 'var(--an-el-evox-accent)',
})

export interface HdaMigratedAppearanceProfile extends HdaAppearanceProfile {
  readonly originalMetrics: Readonly<Record<string, string>>
  readonly tokenMap: Readonly<Record<string, string>>
  readonly legacyPresetId: string
}

const MIGRATED_PROFILE_DATA: Readonly<Record<Exclude<HdaAppearanceProfileId, 'dsh'>, {
  readonly metrics: Readonly<Record<string, string>>
  readonly originalMetrics: Readonly<Record<string, string>>
  readonly tokenMap: Readonly<Record<string, string>>
  readonly legacyPresetId: string
}>> = Object.freeze({
  trae: Object.freeze({
    metrics: Object.freeze({
      density: 'compact', radius: 'sm', skin: 'compact',
      gap: 'var(--an-space-2)', padding: 'var(--an-space-1)', height: 'var(--an-widget-h-lg)',
    }),
    originalMetrics: TRAE_ORIGINAL_METRICS,
    tokenMap: TRAE_TOKEN_MAP,
    legacyPresetId: 'trae',
  }),
  workbuddy: Object.freeze({
    metrics: Object.freeze({
      density: 'normal', radius: 'md', skin: 'standard',
      gap: 'var(--an-space-3)', padding: 'var(--an-space-2)', height: 'var(--an-widget-h)',
    }),
    originalMetrics: WORKBUDDY_ORIGINAL_METRICS,
    tokenMap: WORKBUDDY_TOKEN_MAP,
    legacyPresetId: 'workbuddy',
  }),
  evox: Object.freeze({
    metrics: Object.freeze({
      density: 'spacious', radius: 'lg', skin: 'spacious',
      gap: 'var(--an-space-4)', padding: 'var(--an-space-3)', height: 'var(--an-widget-h-lg)',
    }),
    originalMetrics: EVOX_ORIGINAL_METRICS,
    tokenMap: EVOX_TOKEN_MAP,
    legacyPresetId: 'evox',
  }),
})

/** 纯函数加载迁入档：确定性、零 IO / 零 DOM 副作用、不改 H1 四档内置表与 DSH H2 档 */
export function loadMigratedProfile<K extends Exclude<HdaAppearanceProfileId, 'dsh'>>(
  id: K,
): HdaMigratedAppearanceProfile {
  const data = MIGRATED_PROFILE_DATA[id]
  if (!data || !isHdaAppearanceProfileId(id)) throw new Error(`未登记迁入档：${String(id)}`)
  const base = HDA_APPEARANCE_PROFILES[id]
  const errors = validateHdaAppearanceProfile({
    ...base,
    metrics: data.metrics,
  })
  if (errors.length) throw new Error('HDA 外观档登记判红：' + errors.join('；'))
  return deepFreeze({
    ...base,
    metrics: { ...data.metrics },
    originalMetrics: { ...data.originalMetrics },
    tokenMap: { ...data.tokenMap },
    legacyPresetId: data.legacyPresetId,
  })
}

/** 四档统一加载口：DSH 走 H2 原版档，其余三档走 H8 迁入档；档外返回 null 不猜 */
export function loadHdaProfile(id: unknown): HdaAppearanceProfile | DshAppearanceProfile | HdaMigratedAppearanceProfile | null {
  if (!isHdaAppearanceProfileId(id)) return null
  return id === 'dsh' ? loadDshProfile() : loadMigratedProfile(id)
}

export function loadTraeProfile(): HdaMigratedAppearanceProfile { return loadMigratedProfile('trae') }
export function loadWorkbuddyProfile(): HdaMigratedAppearanceProfile { return loadMigratedProfile('workbuddy') }
export function loadEvoXProfile(): HdaMigratedAppearanceProfile { return loadMigratedProfile('evox') }
