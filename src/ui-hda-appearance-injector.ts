// ui-hda-appearance-injector.ts — H6：壳按档注入 HDA 外观样式，并以 HDA 实例 id 严格隔离作用域
//
// 口径唯一真源：
//   · src/hda-appearance-registry.ts（H1 四档闭表 / 度量与语义白名单、H2 DSH 原版度量 / token 映射 / 原生控件例外）
//   · scripts/aziya-gates.mjs::checkHdaAppearanceGate（H5 按档白名单放行、档外三类判红）
//   · DSH/.build/shell-dsh-tokens.css + DSH/scripts/dsw-to-an.mjs + DSH/src/styles/*-original.css（DSH 1:1 事实来源）
//
// 纪律：纯函数优先；输出结构化 CSS 文本与声明集；每条选择器都带 [data-hda-instance-id="<id>"]；
//       不写裸色值 / 未登记私有变量；原生控件例外严格限定 H2 登记范围；不改节点板三层解耦与老工作流逐字节行为。
import {
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_SHARED_SEMANTIC_TOKENS,
  isHdaAppearanceProfileId,
  loadDshProfile,
  loadHdaProfile,
  resolveHdaSemanticToken,
  validateHdaAppearanceProfile,
  type DshNativeControlExceptionScope,
  type HdaAppearanceProfile,
} from './hda-appearance-registry.ts'
import { checkHdaAppearanceGate } from '../scripts/aziya-gates.mjs'

import {
  HDA_APPEARANCE_ACCENT_ATTR, HDA_APPEARANCE_PROFILE_ATTR, HDA_APPEARANCE_SLOT_ATTR,
  HDA_APPEARANCE_STYLE_ATTR, HDA_INSTANCE_SCOPE_ATTR, isHdaInstanceId,
} from './ui-hda-appearance-attrs.ts'

export {
  HDA_APPEARANCE_ACCENT_ATTR, HDA_APPEARANCE_PROFILE_ATTR, HDA_APPEARANCE_SLOT_ATTR,
  HDA_APPEARANCE_STYLE_ATTR, HDA_INSTANCE_SCOPE_ATTR, isHdaInstanceId,
}

const SHELL_VAR_RE = /^var\((--an-[a-z0-9-]+)\)$/
const BANNED_VALUE_RE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i

// ---- S15：明/暗/高对比随壳切换（纯加法；仅引用 H1 已登记的壳语义 token） ----
export const HDA_APPEARANCE_THEME_ATTR = 'data-hda-appearance-theme'

export const HDA_APPEARANCE_THEME_MODES = Object.freeze(['light', 'dark', 'high-contrast'] as const)
export type HdaAppearanceThemeMode = (typeof HDA_APPEARANCE_THEME_MODES)[number]
export type HdaAppearanceThemeOption = 'shell' | HdaAppearanceThemeMode

// 壳主题 id ↔ 三档模式：与 workbench-tokens.css 的 [data-theme] 分组、ui-theme.ts::DARK_THEME_IDS 同源
const SHELL_LIGHT_THEME_IDS: readonly string[] = Object.freeze([
  'light', 'paper', 'warm-paper', 'new-warm-paper',
  'grass-aroma', 'contemplation', 'absolutely', 'delve', 'deep-think', 'coral',
])
const SHELL_DARK_THEME_IDS: readonly string[] = Object.freeze(['bolt-dark', 'dark', 'midnight', 'midnight-contrast'])
const SHELL_HIGH_CONTRAST_THEME_ID = 'high-contrast'

export function isHdaAppearanceThemeMode(raw: unknown): raw is HdaAppearanceThemeMode {
  return typeof raw === 'string' && (HDA_APPEARANCE_THEME_MODES as readonly string[]).includes(raw)
}

export function isHdaAppearanceThemeOption(raw: unknown): raw is HdaAppearanceThemeOption {
  return raw === 'shell' || isHdaAppearanceThemeMode(raw)
}

/** 壳 data-theme id → 明/暗/高对比模式；未知 id 返回 null，不猜 */
export function resolveHdaAppearanceThemeMode(shellThemeId: unknown): HdaAppearanceThemeMode | null {
  if (typeof shellThemeId !== 'string') return null
  if (shellThemeId === SHELL_HIGH_CONTRAST_THEME_ID) return 'high-contrast'
  if (SHELL_DARK_THEME_IDS.includes(shellThemeId)) return 'dark'
  if (SHELL_LIGHT_THEME_IDS.includes(shellThemeId)) return 'light'
  return null
}

// 三档主题声明全部取自 H1 壳语义 token 白名单（零硬编码色值 / 零私有 CSS 变量）
const THEME_MODE_DECLARATIONS: Readonly<Record<HdaAppearanceThemeMode, readonly (readonly [string, string])[]>> = Object.freeze({
  light: Object.freeze([
    ['background', HDA_SHARED_SEMANTIC_TOKENS.surface],
    ['color', HDA_SHARED_SEMANTIC_TOKENS.text],
    ['border-color', HDA_SHARED_SEMANTIC_TOKENS.border],
  ] as const),
  dark: Object.freeze([
    ['background', HDA_SHARED_SEMANTIC_TOKENS.card],
    ['color', HDA_SHARED_SEMANTIC_TOKENS.text],
    ['border-color', HDA_SHARED_SEMANTIC_TOKENS.borderStrong],
  ] as const),
  'high-contrast': Object.freeze([
    ['background', HDA_SHARED_SEMANTIC_TOKENS.surface],
    ['color', HDA_SHARED_SEMANTIC_TOKENS.foreground],
    ['border-color', HDA_SHARED_SEMANTIC_TOKENS.borderStrong],
    ['outline-color', HDA_SHARED_SEMANTIC_TOKENS.primary],
  ] as const),
})

type GateDeclaration = Record<string, unknown>

export interface ScopedCssDeclaration {
  readonly property: string
  readonly value: string
  readonly gate: GateDeclaration | null
}

export interface ScopedCssRule {
  readonly selector: string
  readonly declarations: readonly ScopedCssDeclaration[]
}

export interface NativeControlExceptionDeclaration {
  readonly node: string
  readonly component: string
  readonly renderAlias: string
  readonly tag: string
}

export interface ScopedInjectionOptions {
  readonly profileId: unknown
  readonly instanceId: unknown
  /** 目标宿主元素；传入时打上实例 id 与档位标记，不改动其他属性 */
  readonly host?: Element | null
  /** 目标 document；缺省取全局 document（无 DOM 时纯函数生成 CSS，不产生副作用） */
  readonly document?: Document | null
  /**
   * S15 随壳主题模式（纯加法；缺省不附加主题规则，既有行为逐字节不变）：
   * · 'shell'：一次注入明/暗/高对比三态规则，随壳 documentElement[data-theme] 自动切换；
   * · 'light' | 'dark' | 'high-contrast'：仅注入对应壳主题族的规则；
   * · 其他取值一律判红，不注入任何样式。
   */
  readonly themeMode?: unknown
}

export interface ScopedInjectionResult {
  readonly ok: boolean
  readonly profileId: string
  readonly instanceId: string
  readonly scopeSelector: string
  /** 本次请求的主题模式；缺省为 null（沿用既有 H6/H9 行为） */
  readonly themeMode: HdaAppearanceThemeOption | null
  /** 只读壳 documentElement[data-theme] 解析出的当前模式；无 DOM 或未知 id 为 null */
  readonly shellThemeMode: HdaAppearanceThemeMode | null
  readonly css: string
  readonly styleElement: HTMLStyleElement | null
  readonly declarations: readonly GateDeclaration[]
  readonly nativeControlExceptions: Readonly<Record<string, DshNativeControlExceptionScope>>
  readonly gate: { readonly ok: boolean; readonly allow: readonly string[]; readonly violations: readonly GateDeclaration[] }
  readonly errors: readonly string[]
}

/** 实例作用域选择器（全部规则以此为前缀，绝不使用全局选择器） */
export function hdaInstanceScopeSelector(instanceId: string): string {
  if (!isHdaInstanceId(instanceId)) return ''
  return `[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`
}

function cssDecl(property: string, value: string, where: string, profileId: string): ScopedCssDeclaration | null {
  if (BANNED_VALUE_RE.test(value)) return null
  let gate: GateDeclaration | null = null
  if (property.startsWith('--')) {
    // 仅允许 H2 已登记的 DSH 原版私有变量，且必须映射到壳 --an-* token
    if (isHdaAppearanceProfileId(profileId) && profileId === 'dsh') {
      const dsh = loadDshProfile()
      const mapped = dsh.originalMetrics[property] ?? dsh.tokenMap[property]
      if (mapped === value && SHELL_VAR_RE.test(value)) {
        gate = { kind: 'private-var', name: property, mappedTo: value, where }
      } else if (!mapped) {
        return null
      }
    } else {
      return null
    }
  } else if (SHELL_VAR_RE.test(value)) {
    gate = { kind: 'color', value, where }
  }
  return { property, value, gate }
}

function rule(selector: string, entries: readonly (readonly [string, string])[], profileId: string): ScopedCssRule {
  const declarations: ScopedCssDeclaration[] = []
  for (const [property, value] of entries) {
    const d = cssDecl(property, value, selector, profileId)
    if (d) declarations.push(d)
  }
  return { selector, declarations }
}

/** 非 DSH 三档：按档描述符生成四槽位 + 强调色作用域规则（全部走 H1 语义 token） */
function slotRulesOf(profile: HdaAppearanceProfile, scope: string): ScopedCssRule[] {
  const surface = resolveHdaSemanticToken(profile.id, 'surface')!
  const text = resolveHdaSemanticToken(profile.id, 'text')!
  const border = resolveHdaSemanticToken(profile.id, 'border')!
  const accent = profile.accentToken
  const gap = profile.metrics.gap
  const padding = profile.metrics.padding
  const height = profile.metrics.height
  // 圆角按档描述符的 H1 度量白名单取值（--an-radius-sm/md/lg 等，零私有变量）
  const radiusToken = `--an-radius-${profile.metrics.radius}`
  const radius = HDA_METRIC_WHITELIST.tokens.includes(radiusToken) ? `var(${radiusToken})` : 'var(--an-radius-md)'

  const rules: ScopedCssRule[] = []
  for (const slot of HDA_CANONICAL_SLOTS) {
    const entries: Array<[string, string]> = [
      ['background', surface],
      ['color', text],
      ['border-color', border],
      ['border-radius', radius],
      ['gap', gap],
      ['padding', padding],
    ]
    if (slot === 'composer') entries.push(['min-height', height])
    rules.push(rule(`${scope} [${HDA_APPEARANCE_SLOT_ATTR}="${slot}"]`, entries, profile.id))
  }
  rules.push(rule(`${scope} [${HDA_APPEARANCE_ACCENT_ATTR}]`, [['color', accent]], profile.id))
  return rules
}

// ---- DSH 档 1:1 呈现规则（逐项抄自 DSH/src/styles/*-original.css，仅按 H2 映射替换原版 var） ----
// 全部只含 H2 已登记的 --dsh-* / --dsw-* 变量与壳 --an-* token；未登记私有变量（如
// --dsh-sidebar-paint-inset / --dsh-composer-card-max-width）不在注入范围，仍归原版样式自带。
interface DshOriginalRule {
  readonly slot: string
  readonly selector: string
  readonly entries: readonly (readonly [string, string])[]
}

const DSH_ORIGINAL_RULES: readonly DshOriginalRule[] = Object.freeze([
  // DSH/src/styles/dsh-sidebar-original.css :: .dsh-sess .root（会话列表槽）
  {
    slot: 'sessionList',
    selector: '.dsh-sess .root',
    entries: [
      ['--dsh-sidebar-inline-padding', 'var(--an-space-2)'],
      ['--dsh-sidebar-row-padding', 'var(--an-space-3)'],
      ['--dsh-sidebar-label-gap', 'var(--an-space-15)'],
      ['display', 'flex'],
      ['flex-direction', 'column'],
      ['height', '100%'],
      ['padding', '6px var(--dsh-sidebar-inline-padding)'],
      ['box-sizing', 'border-box'],
      ['background', 'var(--an-card)'],
      ['color', 'var(--an-foreground)'],
      ['font-size', '14px'],
    ],
  },
  // DSH/src/styles/dsh-chat-original.css :: .dsh-chat .convRoot（会话主区槽）
  {
    slot: 'conversation',
    selector: '.dsh-chat .convRoot',
    entries: [
      ['position', 'relative'],
      ['display', 'flex'],
      ['flex-direction', 'column'],
      ['height', '100%'],
      ['min-width', '0'],
      ['background', 'var(--an-card)'],
    ],
  },
  // DSH/src/styles/dsh-chat-original.css :: .dsh-chat .header
  {
    slot: 'conversation',
    selector: '.dsh-chat .header',
    entries: [
      ['display', 'grid'],
      ['grid-template-columns', 'auto minmax(0, 1fr)'],
      ['flex', 'none'],
      ['box-sizing', 'border-box'],
      ['min-height', '76px'],
      ['padding', '10px 28px 0 20px'],
      ['border-bottom', '0.5px solid var(--an-border)'],
    ],
  },
  // DSH/src/styles/dsh-chat-original.css :: .dsh-chat .mdBody
  {
    slot: 'conversation',
    selector: '.dsh-chat .mdBody',
    entries: [
      ['--dsh-assistant-block-gap', 'var(--an-space-4)'],
      ['display', 'flex'],
      ['flex-direction', 'column'],
      ['gap', 'var(--dsh-assistant-block-gap)'],
    ],
  },
  // DSH/src/styles/dsh-chat-original.css :: .dsh-chat .composerStack
  {
    slot: 'conversation',
    selector: '.dsh-chat .composerStack',
    entries: [
      ['--dsh-composer-stack-gap', 'var(--an-space-15)'],
      ['display', 'flex'],
      ['flex-direction', 'column'],
      ['gap', 'var(--dsh-composer-stack-gap)'],
    ],
  },
  // DSH/src/styles/dsh-inputbar-original.css :: .dsh-in .root / .dock / .notice（输入栏槽）
  {
    slot: 'composer',
    selector: '.dsh-in .root',
    entries: [['display', 'flex'], ['flex-direction', 'column'], ['align-items', 'center']],
  },
  {
    slot: 'composer',
    selector: '.dsh-in .dock',
    entries: [
      ['display', 'flex'],
      ['align-items', 'center'],
      ['justify-content', 'center'],
      ['gap', '12px'],
      ['max-width', '100%'],
      ['padding-top', '4px'],
    ],
  },
  {
    slot: 'composer',
    selector: '.dsh-in .notice',
    entries: [
      ['width', '100%'],
      ['margin-bottom', '6px'],
      ['padding', '4px 8px'],
      ['border-radius', 'var(--an-radius-md)'],
      ['background', 'var(--an-hover)'],
      ['color', 'var(--an-muted-foreground)'],
      ['font-size', '12px'],
      ['line-height', '18px'],
    ],
  },
  // DSH/src/styles/dsh-trajectory-original.css :: .dsh-tl .root / .inner（上下文/轨迹槽）
  {
    slot: 'context',
    selector: '.dsh-tl .root',
    entries: [
      ['position', 'sticky'],
      ['top', '0'],
      ['z-index', '4'],
      ['box-sizing', 'border-box'],
      ['width', '100%'],
      ['flex', 'none'],
      ['min-height', 'var(--an-widget-h-lg)'],
      ['border-bottom', '0.5px solid var(--an-border)'],
      ['background', 'var(--an-card)'],
    ],
  },
  {
    slot: 'context',
    selector: '.dsh-tl .inner',
    entries: [
      ['display', 'flex'],
      ['align-items', 'center'],
      ['box-sizing', 'border-box'],
      ['width', '100%'],
      ['min-height', 'var(--an-widget-h-lg)'],
      ['flex-wrap', 'wrap'],
      ['padding', '4px 6px'],
      ['gap', '4px 8px'],
    ],
  },
])

/** 把 DSH 原版声明中的已登记私有 var 逐项替换为 H2 壳 token（与 DSH/scripts/dsw-to-an.mjs 同源） */
function mapDshVars(value: string, dsh: {
  readonly originalMetrics: Readonly<Record<string, string>>
  readonly tokenMap: Readonly<Record<string, string>>
}): string {
  return value.replace(/var\((--[a-z0-9-]+)(?:,[^)]*)?\)/gi, (whole, name: string) =>
    dsh.originalMetrics[name] ?? dsh.tokenMap[name] ?? whole,
  )
}

function dshRulesOf(scope: string, dsh: HdaAppearanceProfile & {
  readonly originalMetrics: Readonly<Record<string, string>>
  readonly tokenMap: Readonly<Record<string, string>>
}): ScopedCssRule[] {
  const rootEntries: Array<[string, string]> = []
  for (const name of Object.keys(dsh.originalMetrics).sort()) rootEntries.push([name, dsh.originalMetrics[name]])
  for (const name of Object.keys(dsh.tokenMap).sort()) rootEntries.push([name, dsh.tokenMap[name]])
  const rules: ScopedCssRule[] = [rule(scope, rootEntries, 'dsh')]
  for (const src of DSH_ORIGINAL_RULES) {
    const mapped: Array<[string, string]> = src.entries.map(([prop, value]) => [prop, mapDshVars(value, dsh)])
    rules.push(rule(`${scope} ${src.selector}`, mapped, 'dsh'))
  }
  return rules
}

function nativeControlDeclarationsOf(profileId: unknown): NativeControlExceptionDeclaration[] {
  if (!isHdaAppearanceProfileId(profileId) || profileId !== 'dsh') return []
  const exceptions = loadDshProfile().nativeControlExceptions
  const out: NativeControlExceptionDeclaration[] = []
  for (const [node, scope] of Object.entries(exceptions)) {
    for (const component of scope.components) {
      for (const tag of scope.tags) {
        out.push({ node, component, renderAlias: scope.renderAlias, tag })
      }
    }
  }
  return out
}

/** 原生控件例外判定：仅 DSH 档内 H2 登记的编译面板 / _dshH 别名 / 表单标签 */
export function isNativeControlException(
  profileId: unknown,
  node: unknown,
  component: unknown,
  renderAlias: unknown,
  tag: unknown,
): boolean {
  if (!isHdaAppearanceProfileId(profileId) || profileId !== 'dsh') return false
  const exceptions: Readonly<Record<string, DshNativeControlExceptionScope>> = loadDshProfile().nativeControlExceptions
  if (typeof node !== 'string' || typeof component !== 'string' || typeof tag !== 'string') return false
  const scope = exceptions[node]
  return !!scope && scope.renderAlias === renderAlias && scope.components.includes(component) && scope.tags.includes(tag)
}

/** 生成结构化作用域规则集合（纯函数；档外返回空集合） */
export function scopedProfileRulesOf(profileId: unknown, instanceId: unknown): readonly ScopedCssRule[] {
  const scope = hdaInstanceScopeSelector(String(instanceId ?? ''))
  if (!scope || !isHdaAppearanceProfileId(profileId)) return []
  const profile = loadHdaProfile(profileId)
  if (!profile || validateHdaAppearanceProfile(profile).length > 0) return []
  const rules = slotRulesOf(profile, scope)
  if (profile.id === 'dsh') rules.unshift(...dshRulesOf(scope, loadDshProfile()))
  return rules
}

/** 供 H5 契约闸审的档内声明集合（CSS 声明 + 语义/度量/面板变体 + 原生控件例外） */
export function scopedProfileDeclarations(profileId: unknown, instanceId: unknown): GateDeclaration[] {
  const scope = hdaInstanceScopeSelector(String(instanceId ?? ''))
  if (!scope || !isHdaAppearanceProfileId(profileId)) return []
  const profile = loadHdaProfile(profileId)
  if (!profile) return []
  const where = `H6:${profile.id}:${String(instanceId)}`
  const declarations: GateDeclaration[] = []
  for (const ruleSpec of scopedProfileRulesOf(profile.id, instanceId)) {
    for (const d of ruleSpec.declarations) {
      if (d.gate) declarations.push(d.gate)
    }
  }
  declarations.push({ kind: 'semantic', role: 'accent', value: profile.accentToken, where })
  for (const [key, value] of Object.entries(profile.metrics)) {
    declarations.push({ kind: 'metric', key, value, where })
  }
  for (const variant of profile.panelVariants) {
    declarations.push({ kind: 'panel-variant', variant, where })
  }
  for (const exception of nativeControlDeclarationsOf(profile.id)) {
    declarations.push({ kind: 'native-control', ...exception, where })
  }
  return declarations
}

function stringifyRules(rules: readonly ScopedCssRule[]): string {
  return rules.map((r) => {
    const body = r.declarations.map((d) => `  ${d.property}: ${d.value};`).join('\n')
    return `${r.selector} {\n${body}\n}`
  }).join('\n')
}

/** 纯函数生成按实例 id 作用域化的 CSS 文本；档外或契约闸判红一律返回空串 */
export function buildScopedProfileCss(profileId: unknown, instanceId: unknown): string {
  const scope = hdaInstanceScopeSelector(String(instanceId ?? ''))
  if (!scope || !isHdaAppearanceProfileId(profileId)) return ''
  const profile = loadHdaProfile(profileId)
  if (!profile || validateHdaAppearanceProfile(profile).length > 0) return ''
  const declarations = scopedProfileDeclarations(profile.id, instanceId)
  const verdict = checkHdaAppearanceGate({ profileId: profile.id, declarations })
  if (!verdict.ok) return ''
  const rules = scopedProfileRulesOf(profile.id, instanceId)
  if (rules.length === 0 || rules.some((r) => r.declarations.length === 0 || !r.selector.startsWith(scope))) return ''
  return stringifyRules(rules)
}

function shellThemeIdsOf(mode: HdaAppearanceThemeMode): readonly string[] {
  return mode === 'light' ? SHELL_LIGHT_THEME_IDS
    : mode === 'dark' ? SHELL_DARK_THEME_IDS
    : [SHELL_HIGH_CONTRAST_THEME_ID]
}

/** :where() 条件零特异性；每条选择器仍以实例作用域开头，且随壳 data-theme 切换自动生效 */
function shellThemeWhereOf(mode: HdaAppearanceThemeMode): string {
  return `:where(${shellThemeIdsOf(mode).map((id) => `:root[data-theme="${id}"] *`).join(', ')})`
}

function themeModesOf(option: HdaAppearanceThemeOption): readonly HdaAppearanceThemeMode[] {
  return option === 'shell' ? HDA_APPEARANCE_THEME_MODES : [option]
}

/** 纯函数生成按实例 id 作用域化的随壳主题规则（档外 / 非法模式返回空集合） */
export function scopedProfileThemeRulesOf(
  profileId: unknown, instanceId: unknown, themeMode: HdaAppearanceThemeOption,
): readonly ScopedCssRule[] {
  const scope = hdaInstanceScopeSelector(String(instanceId ?? ''))
  if (!scope || !isHdaAppearanceProfileId(profileId) || !isHdaAppearanceThemeOption(themeMode)) return []
  const profile = loadHdaProfile(profileId)
  if (!profile || validateHdaAppearanceProfile(profile).length > 0) return []
  const rules: ScopedCssRule[] = []
  for (const mode of themeModesOf(themeMode)) {
    const where = shellThemeWhereOf(mode)
    for (const slot of HDA_CANONICAL_SLOTS) {
      rules.push(rule(
        `${scope}${where} [${HDA_APPEARANCE_SLOT_ATTR}="${slot}"]`,
        [...THEME_MODE_DECLARATIONS[mode]],
        profile.id,
      ))
    }
    rules.push(rule(`${scope}${where} [${HDA_APPEARANCE_ACCENT_ATTR}]`, [['color', profile.accentToken]], profile.id))
  }
  return rules
}

/** 供 H5 契约闸审的随壳主题声明集合（全部为档内壳语义色 token） */
export function scopedProfileThemeDeclarations(
  profileId: unknown, instanceId: unknown, themeMode: HdaAppearanceThemeOption,
): GateDeclaration[] {
  const declarations: GateDeclaration[] = []
  for (const r of scopedProfileThemeRulesOf(profileId, instanceId, themeMode)) {
    for (const d of r.declarations) if (d.gate) declarations.push(d.gate)
  }
  return declarations
}

/** 纯函数生成随壳主题作用域 CSS 文本；档外 / 非法模式 / 契约闸判红一律返回空串 */
export function buildScopedProfileThemeCss(
  profileId: unknown, instanceId: unknown, themeMode: HdaAppearanceThemeOption,
): string {
  const scope = hdaInstanceScopeSelector(String(instanceId ?? ''))
  if (!scope || !isHdaAppearanceProfileId(profileId) || !isHdaAppearanceThemeOption(themeMode)) return ''
  const declarations = scopedProfileThemeDeclarations(profileId, instanceId, themeMode)
  const verdict = checkHdaAppearanceGate({ profileId, declarations })
  if (!verdict.ok) return ''
  const rules = scopedProfileThemeRulesOf(profileId, instanceId, themeMode)
  if (rules.length === 0 || rules.some((r) => r.declarations.length === 0 || !r.selector.startsWith(scope))) return ''
  return stringifyRules(rules)
}

// ---- DOM 注入（按 document 隔离的 style 元素注册表；同 id 幂等） ----
const STYLE_REGISTRY = new WeakMap<Document, Map<string, HTMLStyleElement>>()

function registryOf(doc: Document): Map<string, HTMLStyleElement> {
  let map = STYLE_REGISTRY.get(doc)
  if (!map) {
    map = new Map()
    STYLE_REGISTRY.set(doc, map)
  }
  return map
}

function styleOf(doc: Document, instanceId: string): HTMLStyleElement | null {
  const registry = registryOf(doc)
  const cached = registry.get(instanceId)
  if (cached && cached.isConnected) return cached
  const found = doc.head.querySelector<HTMLStyleElement>(
    `style[${HDA_APPEARANCE_STYLE_ATTR}][${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`,
  )
  if (found) registry.set(instanceId, found)
  return found ?? null
}

/** 移除指定 HDA 实例的作用域样式（只删本实例，不影响其他实例） */
export function removeScopedProfile(instanceId: unknown, targetDocument?: Document | null): boolean {
  if (!isHdaInstanceId(instanceId)) return false
  const doc = targetDocument ?? (typeof document !== 'undefined' ? document : null)
  if (!doc) return false
  const style = styleOf(doc, instanceId)
  registryOf(doc).delete(instanceId)
  if (!style) return false
  style.remove()
  return true
}

/**
 * 壳按档注入样式并以 HDA 实例 id 隔离作用域。
 * · profileId 必须在 H1 四档闭表内，且全部声明经 H5 checkHdaAppearanceGate 放行；
 * · 每个选择器均以 [data-hda-instance-id="<id>"] 为前缀，不同实例互不串扰；
 * · 同 id 重复注入幂等（复用同一 style 元素、CSS 逐字节一致）；
 * · S15 可选 themeMode：'shell' / 明/暗/高对比，只加壳语义 token 主题规则，随壳 data-theme 切换；
 * · 无 DOM 时退化为纯函数生成，不产生任何全局副作用。
 */
export function injectScopedProfile(options: ScopedInjectionOptions): ScopedInjectionResult {
  const profileId = options?.profileId
  const instanceId = options?.instanceId
  const id = isHdaInstanceId(instanceId) ? instanceId : ''
  const rawProfile = String(profileId ?? '')
  const hasThemeMode = options?.themeMode !== undefined
  const validThemeMode = isHdaAppearanceThemeOption(options?.themeMode) ? options.themeMode : null
  const themeDeclarations = hasThemeMode && validThemeMode
    ? scopedProfileThemeDeclarations(profileId, id, validThemeMode)
    : []
  const declarations = id ? [...scopedProfileDeclarations(profileId, id), ...themeDeclarations] : []
  const verdict = checkHdaAppearanceGate({ profileId, declarations })
  const errors: string[] = []
  if (!id) errors.push(`HDA 实例 id 非法：${String(instanceId)}`)
  if (hasThemeMode && !validThemeMode) errors.push(`HDA 主题模式非法：${String(options?.themeMode)}`)
  if (!verdict.ok) errors.push(...verdict.violations.map((v) => String(v.message ?? '')))
  const baseCss = errors.length ? '' : buildScopedProfileCss(profileId, id)
  const themeCss = errors.length || !validThemeMode ? '' : buildScopedProfileThemeCss(profileId, id, validThemeMode)
  const css = errors.length ? '' : baseCss + (themeCss ? `\n${themeCss}` : '')
  if (!css && errors.length === 0) errors.push('作用域样式生成失败')

  const doc = options?.document ?? (typeof document !== 'undefined' ? document : null)
  const shellThemeMode = resolveHdaAppearanceThemeMode(doc?.documentElement?.getAttribute?.('data-theme') ?? null)

  const base = {
    profileId: rawProfile,
    instanceId: id,
    scopeSelector: hdaInstanceScopeSelector(id),
    themeMode: hasThemeMode ? validThemeMode : null,
    shellThemeMode,
    declarations,
    nativeControlExceptions: isHdaAppearanceProfileId(profileId) && profileId === 'dsh'
      ? loadDshProfile().nativeControlExceptions
      : {},
    gate: {
      ok: verdict.ok && errors.length === 0,
      allow: verdict.allow,
      violations: verdict.violations,
    },
    errors,
  }

  if (!css) return { ...base, ok: false, css: '', styleElement: null }

  const themeAttrValue = validThemeMode ? String(validThemeMode) : ''
  if (!doc) return { ...base, ok: true, css, styleElement: null }

  let styleElement = styleOf(doc, id)
  if (!styleElement) {
    styleElement = doc.createElement('style')
    styleElement.setAttribute(HDA_APPEARANCE_STYLE_ATTR, '')
    styleElement.setAttribute(HDA_INSTANCE_SCOPE_ATTR, id)
    styleElement.setAttribute(HDA_APPEARANCE_PROFILE_ATTR, rawProfile)
    doc.head.appendChild(styleElement)
    registryOf(doc).set(id, styleElement)
  }
  styleElement.setAttribute(HDA_APPEARANCE_PROFILE_ATTR, rawProfile)
  if (themeAttrValue) styleElement.setAttribute(HDA_APPEARANCE_THEME_ATTR, themeAttrValue)
  else styleElement.removeAttribute(HDA_APPEARANCE_THEME_ATTR)
  if (styleElement.textContent !== css) styleElement.textContent = css

  const host = options?.host
  if (host) {
    host.setAttribute(HDA_INSTANCE_SCOPE_ATTR, id)
    host.setAttribute(HDA_APPEARANCE_PROFILE_ATTR, rawProfile)
    if (themeAttrValue) host.setAttribute(HDA_APPEARANCE_THEME_ATTR, themeAttrValue)
    else host.removeAttribute(HDA_APPEARANCE_THEME_ATTR)
  }
  return { ...base, ok: true, css, styleElement }
}
