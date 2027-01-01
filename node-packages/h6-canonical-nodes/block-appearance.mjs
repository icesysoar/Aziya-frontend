// 板块外观描述符契约：归一化（白名单清洗）/ 纯函数深合并 / 从节点数据读取。
// 纯 ESM：不 import 壳源码，也不 import 任何 .ts；只依赖本文件内的常量与纯函数。

const PRESET_IDS = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']

const PART_ENUMS = {
  head: ['default', 'title', 'tabs', 'menu', 'none'],
  welcome: ['hero', 'compact', 'ide', 'none'],
  composer: ['card', 'flat', 'ide', 'pill'],
  actions: ['inline', 'vertical', 'cards', 'progress'],
  empty: ['center', 'left', 'hidden'],
  density: ['compact', 'normal', 'spacious'],
  radius: ['none', 'sm', 'md', 'lg'],
}

export const TEXT_KEYS = [
  'placeholder',
  'sendLabel',
  'approvalLabel',
  'agentLabel',
  'modelLabel',
  'footer',
  'title',
  'emptyText',
  'searchPlaceholder',
  'searchShortcut',
  'newLabel',
  'projectName',
  'barLabel',
  'emptyTitle',
  'emptyDetail',
]

const ORDER_LIMIT = 24
const ORDER_ITEM_MAX = 60

const MENU_KEYS = ['tools', 'autoMenu', 'agentMenu', 'modelMenu']
const MENU_ITEM_MAX = 40

const ITEM_KEYS = ['nav', 'footer', 'quickActions', 'tabs', 'suggestions', 'ideShortcuts']
const ITEM_ITEM_MAX = 40
const ITEM_STRING_FIELDS = ['label', 'title', 'icon', 'shortcut', 'description', 'group', 'detail']
const WELCOME_TEXT_FIELDS = ['eyebrow', 'title', 'description']

const LAYOUT_ENUMS = { align: ['left', 'center', 'right'] }
const LAYOUT_SIZE_KEYS = ['gap', 'padding', 'maxWidth', 'width', 'height']

const GEOMETRY_RADIUS_ENUMS = ['none', 'sm', 'md', 'lg', 'xl', 'pill']
const GEOMETRY_DENSITY_ENUMS = ['compact', 'normal', 'spacious']

export const SKIN_ENUMS = Object.freeze(['compact', 'standard', 'spacious'])
export const DEPRECATED_ELEMENT_FIELDS = Object.freeze(['from', 'position'])
export const CONTENT_MAP_KEYS = Object.freeze(['labels', 'icons'])
export const BEHAVIOR_STATES = Object.freeze(['hover', 'active'])
const BEHAVIOR_CURSORS = ['pointer', 'default', 'not-allowed', 'grab', 'text']
const LAYER_MAP_LIMIT = 40
const LAYER_KEY_MAX = 120

const VAR_KEY_RE = /^--[a-z0-9-]+$/i
const FORBIDDEN_CSS_RE = /[;{}<>]/
const CSS_UNIT_TOKEN_RE = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|%|vh|vw|vmin|vmax|ch|ex|pt|cm|mm|in|svh|lvh|dvh)$/i
const CSS_FN_RE = /^(?:calc|clamp|min|max|var)\([^()]*\)$/i
const CSS_KEYWORD_RE = /^(?:auto|fit-content|min-content|max-content|none)$/i
const CSS_STRIP_RE = /<\/style|<script|@import/gi
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function cleanToken(value, max) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return undefined
  return trimmed
}

function isCssLengthValue(value) {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'string') return false
  const text = value.trim()
  if (!text || text.length > 60 || FORBIDDEN_CSS_RE.test(text)) return false
  if (CSS_KEYWORD_RE.test(text)) return true
  if (CSS_FN_RE.test(text)) return true
  const tokens = text.split(/\s+/)
  if (!tokens.length || tokens.length > 4) return false
  return tokens.every((token) => token === '0' || CSS_UNIT_TOKEN_RE.test(token) || CSS_FN_RE.test(token))
}

function cleanSizeValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && isCssLengthValue(value)) return value.trim()
  return undefined
}

function cleanParts(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of Object.keys(PART_ENUMS)) {
    const value = raw[key]
    if (typeof value === 'string' && PART_ENUMS[key].includes(value)) out[key] = value
  }
  for (const key of ['brand', 'barLabel']) {
    const value = raw[key]
    if (typeof value === 'string' && value.length <= 120) out[key] = value
  }
  for (const key of ['nav', 'footer']) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  return Object.keys(out).length ? out : undefined
}

function cleanText(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of TEXT_KEYS) {
    const value = raw[key]
    if (typeof value === 'string' && value.length <= 500) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

function cleanControls(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of Object.keys(raw)) {
    if (DANGEROUS_KEYS.has(key)) continue
    if (typeof key !== 'string' || key.trim() !== key || !key || key.length > 120) continue
    const item = raw[key]
    if (!isPlainObject(item)) continue
    const clean = {}
    if (typeof item.visible === 'boolean') clean.visible = item.visible
    for (const field of ['label', 'icon', 'title', 'shortcut']) {
      const value = item[field]
      if (typeof value === 'string' && value.length <= 200) clean[field] = value
    }
    if (typeof item.order === 'number' && Number.isFinite(item.order)) clean.order = item.order
    if (Object.keys(clean).length) out[key] = clean
  }
  return Object.keys(out).length ? out : undefined
}

function cleanOrder(raw) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    if (out.length >= ORDER_LIMIT) break
    const token = cleanToken(entry, ORDER_ITEM_MAX)
    if (token === undefined || seen.has(token)) continue
    seen.add(token)
    out.push(token)
  }
  return out.length ? out : undefined
}

function cleanMenuList(raw) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  for (const entry of raw) {
    if (out.length >= MENU_ITEM_MAX) break
    if (!isPlainObject(entry)) continue
    const id = cleanToken(entry.id, 120)
    if (id === undefined) continue
    const label = entry.label
    if (typeof label !== 'string' || !label.trim() || label.length > 200) continue
    const item = { id, label }
    for (const field of ['visible', 'disabled']) {
      if (typeof entry[field] === 'boolean') item[field] = entry[field]
    }
    for (const field of ['description', 'group', 'provider', 'variant']) {
      const value = entry[field]
      if (typeof value === 'string' && value.length <= 200) item[field] = value
    }
    const context = entry.context
    if (typeof context === 'number' && Number.isFinite(context)) item.context = context
    else if (typeof context === 'string' && context.length <= 200) item.context = context
    out.push(item)
  }
  return out.length ? out : undefined
}

function cleanMenus(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of MENU_KEYS) {
    const list = cleanMenuList(raw[key])
    if (list) out[key] = list
  }
  return Object.keys(out).length ? out : undefined
}

function cleanItemArray(raw, depth) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  for (const entry of raw) {
    if (out.length >= ITEM_ITEM_MAX) break
    const item = cleanItem(entry, depth)
    if (item) out.push(item)
  }
  return out.length ? out : undefined
}

function cleanWelcome(raw, depth) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const field of WELCOME_TEXT_FIELDS) {
    const value = raw[field]
    if (typeof value === 'string' && value.length <= 500) out[field] = value
  }
  if (depth < 2 && Array.isArray(raw.suggestions)) {
    const suggestions = cleanItemArray(raw.suggestions, depth + 1)
    if (suggestions) out.suggestions = suggestions
  }
  return Object.keys(out).length ? out : undefined
}

function cleanItem(raw, depth) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  const id = cleanToken(raw.id, 120)
  if (id !== undefined) out.id = id
  for (const field of ITEM_STRING_FIELDS) {
    const value = raw[field]
    if (typeof value === 'string' && value.length <= 500) out[field] = value
  }
  const badge = raw.badge
  if (typeof badge === 'string' && badge.length <= 200) out.badge = badge
  else if (typeof badge === 'number' && Number.isFinite(badge)) out.badge = badge
  if (depth < 2 && Array.isArray(raw.suggestions)) {
    const suggestions = cleanItemArray(raw.suggestions, depth + 1)
    if (suggestions) out.suggestions = suggestions
  }
  if (depth < 2 && isPlainObject(raw.welcome)) {
    const welcome = cleanWelcome(raw.welcome, depth + 1)
    if (welcome) out.welcome = welcome
  }
  return Object.keys(out).length ? out : undefined
}

function cleanItems(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of ITEM_KEYS) {
    const list = cleanItemArray(raw[key], 0)
    if (list) out[key] = list
  }
  return Object.keys(out).length ? out : undefined
}

function cleanLayout(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of Object.keys(LAYOUT_ENUMS)) {
    const value = raw[key]
    if (typeof value === 'string' && LAYOUT_ENUMS[key].includes(value)) out[key] = value
  }
  for (const key of LAYOUT_SIZE_KEYS) {
    const value = cleanSizeValue(raw[key])
    if (value !== undefined) out[key] = value
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'slots')) {
    const composerLayout = normalizeComposerLayout(raw)
    if (composerLayout) out.slots = composerLayout.slots
  }
  return Object.keys(out).length ? out : undefined
}

function cleanGeometry(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  const radius = raw.radius
  if (typeof radius === 'number' && Number.isFinite(radius)) out.radius = radius
  else if (typeof radius === 'string') {
    const trimmed = radius.trim()
    if (GEOMETRY_RADIUS_ENUMS.includes(trimmed) || isCssLengthValue(trimmed)) out.radius = trimmed
  }
  const density = raw.density
  if (typeof density === 'string' && GEOMETRY_DENSITY_ENUMS.includes(density)) out.density = density
  const height = cleanSizeValue(raw.height)
  if (height !== undefined) out.height = height
  return Object.keys(out).length ? out : undefined
}

function sanitizeCss(raw) {
  let text = String(raw)
  for (;;) {
    const next = text.replace(CSS_STRIP_RE, '')
    if (next === text) return text
    text = next
  }
}

function cleanStyle(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  if (isPlainObject(raw.vars)) {
    const vars = {}
    for (const key of Object.keys(raw.vars)) {
      if (!VAR_KEY_RE.test(key)) continue
      const value = raw.vars[key]
      if (typeof value !== 'string') continue
      if (value.length > 200 || FORBIDDEN_CSS_RE.test(value)) continue
      vars[key] = value
    }
    if (Object.keys(vars).length) out.vars = vars
  }
  if (typeof raw.css === 'string') {
    const css = sanitizeCss(raw.css)
    if (css.length <= 8000) out.css = css
  }
  return Object.keys(out).length ? out : undefined
}

// ---- 四层扩展：content（文案与图标）/ behavior（悬停与点击态）；与 layout / elements 完全隔离 ----

export function skinTierOf(raw) {
  const token = cleanToken(raw, 60)
  return token !== undefined && SKIN_ENUMS.includes(token) ? token : null
}

function cleanLayerMap(raw, maxValue) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  let count = 0
  for (const key of Object.keys(raw)) {
    if (count >= LAYER_MAP_LIMIT) break
    if (DANGEROUS_KEYS.has(key)) continue
    if (!key || key.trim() !== key || key.length > LAYER_KEY_MAX) continue
    const value = cleanToken(raw[key], maxValue)
    if (value === undefined) continue
    out[key] = value
    count += 1
  }
  return Object.keys(out).length ? out : undefined
}

function cleanContent(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of TEXT_KEYS) {
    const value = raw[key]
    if (typeof value === 'string' && value.length <= 500) out[key] = value
  }
  for (const key of CONTENT_MAP_KEYS) {
    const map = cleanLayerMap(raw[key], key === 'icons' ? 120 : 500)
    if (map) out[key] = map
  }
  return Object.keys(out).length ? out : undefined
}

function cleanBehaviorVars(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  let count = 0
  for (const key of Object.keys(raw)) {
    if (count >= LAYER_MAP_LIMIT) break
    if (DANGEROUS_KEYS.has(key) || !VAR_KEY_RE.test(key)) continue
    const value = raw[key]
    if (typeof value !== 'string' || value.length > 200 || FORBIDDEN_CSS_RE.test(value)) continue
    out[key] = value
    count += 1
  }
  return Object.keys(out).length ? out : undefined
}

function cleanBehaviorState(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  const vars = cleanBehaviorVars(raw.vars)
  if (vars) out.vars = vars
  if (typeof raw.opacity === 'number' && Number.isFinite(raw.opacity) && raw.opacity >= 0 && raw.opacity <= 1) out.opacity = raw.opacity
  if (typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale >= 0.5 && raw.scale <= 2) out.scale = raw.scale
  const transition = cleanToken(raw.transition, 60)
  if (transition !== undefined && !FORBIDDEN_CSS_RE.test(transition)) out.transition = transition
  if (typeof raw.cursor === 'string' && BEHAVIOR_CURSORS.includes(raw.cursor)) out.cursor = raw.cursor
  return Object.keys(out).length ? out : undefined
}

function cleanBehavior(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const state of BEHAVIOR_STATES) {
    const clean = cleanBehaviorState(raw[state])
    if (clean) out[state] = clean
  }
  return Object.keys(out).length ? out : undefined
}

export function cleanLayers(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  const content = cleanContent(raw.content)
  if (content) out.content = content
  const behavior = cleanBehavior(raw.behavior)
  if (behavior) out.behavior = behavior
  return Object.keys(out).length ? out : undefined
}

// ---- 元素级外观（每个按钮/菜单/窗口部位单独 DIY，可跨预设混搭） ----

export const ELEMENT_IDS = Object.freeze([
  'window.frame', 'window.header', 'window.footer',
  'session.list', 'session.item', 'session.nav',
  'conversation.welcome', 'conversation.empty', 'conversation.suggestion',
  'composer.frame', 'composer.row', 'composer.input',
  'composer.btn.attach', 'composer.btn.model', 'composer.btn.tools',
  'composer.btn.agent', 'composer.btn.send', 'composer.btn.mic', 'composer.btn.auto',
  'menu.tools', 'menu.tools.item', 'menu.tools.sub',
  'menu.model', 'menu.model.item', 'menu.model.group', 'menu.model.sub',
  'menu.agent', 'menu.agent.item', 'menu.agent.sub',
  'menu.auto', 'menu.auto.item',
  'tabs.main', 'tabs.item',
  'context.panel', 'context.action',
])

const SHAPES_FRAME = ['card', 'flat', 'pill', 'underline']
const SHAPES_BTN = ['circle', 'square', 'pill', 'ghost', 'text']
const SHAPES_MENU = ['panel', 'floating', 'grouped']
const SHAPES_MENU_ITEM = ['row', 'chip', 'plain']
const SHAPES_ROW = ['row', 'card', 'chip']
const SHAPES_SOFT = ['soft', 'plain', 'chip']
const SHAPES_PANEL = ['panel', 'plain', 'floating']
const SHAPES_TAB = ['underline', 'pill', 'plain']

export const ELEMENT_SHAPE_ENUMS = Object.freeze(Object.fromEntries(ELEMENT_IDS.map((id) => {
  let shapes
  if (id.startsWith('window.') || id === 'composer.frame' || id === 'conversation.welcome') shapes = SHAPES_FRAME
  else if (id.startsWith('composer.btn.')) shapes = SHAPES_BTN
  else if (id.startsWith('menu.') && !id.includes('.item') && !id.includes('.group') && !id.includes('.sub')) shapes = SHAPES_MENU
  else if (id.startsWith('tabs.')) shapes = SHAPES_TAB
  else if (id.includes('.item') || id.includes('.group') || id.includes('.sub')) shapes = SHAPES_MENU_ITEM
  else if (id === 'composer.row' || id === 'tabs.main') shapes = SHAPES_ROW
  else if (id === 'composer.input' || id === 'session.list' || id === 'context.panel') shapes = SHAPES_SOFT
  else if (id.startsWith('session.') || id.startsWith('conversation.')) shapes = SHAPES_PANEL
  else shapes = SHAPES_PANEL
  return [id, Object.freeze(shapes)]
})))

const ELEMENT_TEXT_FIELDS = ['label', 'title', 'placeholder']

function cleanElementGeometry(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  const radius = raw.radius
  if (typeof radius === 'number' && Number.isFinite(radius)) out.radius = radius
  else if (typeof radius === 'string') {
    const trimmed = radius.trim()
    if (GEOMETRY_RADIUS_ENUMS.includes(trimmed) || isCssLengthValue(trimmed)) out.radius = trimmed
  }
  const density = raw.density
  if (typeof density === 'string' && GEOMETRY_DENSITY_ENUMS.includes(density)) out.density = density
  for (const key of ['height', 'width', 'gap']) {
    const value = cleanSizeValue(raw[key])
    if (value !== undefined) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

function cleanElementText(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of ELEMENT_TEXT_FIELDS) {
    const value = cleanToken(raw[key], 120)
    if (value !== undefined) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** 全量可调 CSS 属性白名单：每项 { prop, kind }，编辑器与编译器共用同一份真源 */
export const APPEARANCE_CSS_PROPS = Object.freeze([
  { prop: 'color', kind: 'color' },
  { prop: 'background', kind: 'color' },
  { prop: 'background-color', kind: 'color' },
  { prop: 'border', kind: 'text' },
  { prop: 'border-color', kind: 'color' },
  { prop: 'border-width', kind: 'length' },
  { prop: 'border-style', kind: 'enum', options: ['none', 'solid', 'dashed', 'dotted', 'double'] },
  { prop: 'border-radius', kind: 'length' },
  { prop: 'box-shadow', kind: 'text' },
  { prop: 'outline', kind: 'text' },
  { prop: 'opacity', kind: 'number' },
  { prop: 'padding', kind: 'length' },
  { prop: 'padding-top', kind: 'length' },
  { prop: 'padding-right', kind: 'length' },
  { prop: 'padding-bottom', kind: 'length' },
  { prop: 'padding-left', kind: 'length' },
  { prop: 'margin', kind: 'length' },
  { prop: 'margin-top', kind: 'length' },
  { prop: 'margin-right', kind: 'length' },
  { prop: 'margin-bottom', kind: 'length' },
  { prop: 'margin-left', kind: 'length' },
  { prop: 'gap', kind: 'length' },
  { prop: 'row-gap', kind: 'length' },
  { prop: 'column-gap', kind: 'length' },
  { prop: 'width', kind: 'length' },
  { prop: 'min-width', kind: 'length' },
  { prop: 'max-width', kind: 'length' },
  { prop: 'height', kind: 'length' },
  { prop: 'min-height', kind: 'length' },
  { prop: 'max-height', kind: 'length' },
  { prop: 'font-family', kind: 'text' },
  { prop: 'font-size', kind: 'length' },
  { prop: 'font-weight', kind: 'number' },
  { prop: 'line-height', kind: 'text' },
  { prop: 'letter-spacing', kind: 'length' },
  { prop: 'text-align', kind: 'enum', options: ['left', 'center', 'right', 'justify', 'start', 'end'] },
  { prop: 'text-decoration', kind: 'text' },
  { prop: 'white-space', kind: 'enum', options: ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'] },
  { prop: 'display', kind: 'enum', options: ['none', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'contents'] },
  { prop: 'flex-direction', kind: 'enum', options: ['row', 'row-reverse', 'column', 'column-reverse'] },
  { prop: 'flex-wrap', kind: 'enum', options: ['nowrap', 'wrap', 'wrap-reverse'] },
  { prop: 'align-items', kind: 'enum', options: ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'] },
  { prop: 'justify-content', kind: 'enum', options: ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'] },
  { prop: 'overflow', kind: 'enum', options: ['visible', 'hidden', 'auto', 'scroll', 'clip'] },
  { prop: 'position', kind: 'enum', options: ['static', 'relative', 'absolute', 'sticky', 'fixed'] },
  { prop: 'top', kind: 'length' },
  { prop: 'right', kind: 'length' },
  { prop: 'bottom', kind: 'length' },
  { prop: 'left', kind: 'length' },
  { prop: 'z-index', kind: 'number' },
  { prop: 'transform', kind: 'text' },
  { prop: 'transition', kind: 'text' },
  { prop: 'cursor', kind: 'enum', options: ['auto', 'pointer', 'default', 'text', 'grab', 'not-allowed', 'move'] },
  { prop: 'filter', kind: 'text' },
  { prop: 'backdrop-filter', kind: 'text' },
  { prop: 'fill', kind: 'color' },
  { prop: 'stroke', kind: 'color' },
])
const APPEARANCE_CSS_PROP_MAP = new Map(APPEARANCE_CSS_PROPS.map((spec) => [spec.prop, spec]))
const CSS_DANGEROUS_RE = /[;{}<>]|<\/style|<script|@import|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:|url\s*\(/i
const CSS_COLOR_RE = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla|color-mix|var)\([^()]*\)|(?:transparent|currentcolor|inherit|initial|unset|none))$/i
const CSS_BOX_SHADOW_RE = /^(?:none|(?:inset\s+)?(?:-?(?:\d+|\d*\.\d+)(?:px|rem|em|%)?\s+){2,4}(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|var)\([^()]*\)))$/i
const CSS_GENERIC_RE = /^(?:calc|clamp|min|max|var|cubic-bezier|color-mix|blur|brightness|contrast|drop-shadow)\([^()]*\)$/i

function cleanCssDeclarationValue(prop, raw) {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  if (!value || value.length > 160 || CSS_DANGEROUS_RE.test(value)) return undefined
  const spec = APPEARANCE_CSS_PROP_MAP.get(prop)
  if (!spec) return undefined
  if (spec.kind === 'enum') return spec.options.includes(value.toLowerCase()) ? value.toLowerCase() : undefined
  if (spec.kind === 'number') {
    const num = Number(value)
    return Number.isFinite(num) ? String(num) : undefined
  }
  if (spec.kind === 'length') return isCssLengthValue(value) ? value : undefined
  if (spec.kind === 'color') return CSS_COLOR_RE.test(value) ? value : undefined
  if (prop === 'box-shadow' || prop === 'filter' || prop === 'backdrop-filter') {
    return CSS_BOX_SHADOW_RE.test(value) || CSS_GENERIC_RE.test(value) || value === 'none' ? value : undefined
  }
  if (prop === 'font-family') {
    return /^[\w\s,'"-]+$/.test(value) && value.length <= 160 ? value : undefined
  }
  if (prop === 'line-height' || prop === 'transition' || prop === 'transform' || prop === 'outline' || prop === 'border' || prop === 'text-decoration') {
    return /^[\w\s,'"%./()+-]+$/.test(value) && !CSS_DANGEROUS_RE.test(value) ? value : undefined
  }
  return undefined
}

function cleanCssDeclMap(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const prop of Object.keys(raw)) {
    const value = cleanCssDeclarationValue(prop, raw[prop])
    if (value !== undefined) out[prop] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** 全量视觉 token：在板块作用域覆盖壳 --an-wb-* / --an-* 变量，真实版面逐项跟随 */
export const APPEARANCE_TOKEN_SPECS = Object.freeze([
  { key: 'surface', cssVar: '--an-wb-surface', kind: 'color', label: '主背景', group: '颜色' },
  { key: 'surfaceSoft', cssVar: '--an-wb-surface-soft', kind: 'color', label: '柔背景', group: '颜色' },
  { key: 'card', cssVar: '--an-wb-card', kind: 'color', label: '卡片背景', group: '颜色' },
  { key: 'text', cssVar: '--an-wb-text', kind: 'color', label: '主文字', group: '颜色' },
  { key: 'textMuted', cssVar: '--an-wb-text-muted', kind: 'color', label: '次文字', group: '颜色' },
  { key: 'textSubtle', cssVar: '--an-wb-text-subtle', kind: 'color', label: '弱文字', group: '颜色' },
  { key: 'border', cssVar: '--an-wb-border', kind: 'color', label: '边框', group: '颜色' },
  { key: 'borderStrong', cssVar: '--an-wb-border-strong', kind: 'color', label: '强边框', group: '颜色' },
  { key: 'hover', cssVar: '--an-wb-hover', kind: 'color', label: '悬停底色', group: '颜色' },
  { key: 'selected', cssVar: '--an-wb-selected', kind: 'color', label: '选中底色', group: '颜色' },
  { key: 'inputBg', cssVar: '--an-wb-input-bg', kind: 'color', label: '输入框底色', group: '颜色' },
  { key: 'inputBorder', cssVar: '--an-wb-input-border', kind: 'color', label: '输入框边框', group: '颜色' },
  { key: 'inputPlaceholder', cssVar: '--an-wb-input-placeholder', kind: 'color', label: '占位文字', group: '颜色' },
  { key: 'accent', cssVar: '--an-wb-accent', kind: 'color', label: '强调色', group: '颜色' },
  { key: 'accentFg', cssVar: '--an-wb-accent-fg', kind: 'color', label: '强调前景', group: '颜色' },
  { key: 'success', cssVar: '--an-wb-success', kind: 'color', label: '成功', group: '颜色' },
  { key: 'warning', cssVar: '--an-wb-warning', kind: 'color', label: '警告', group: '颜色' },
  { key: 'danger', cssVar: '--an-wb-danger', kind: 'color', label: '危险', group: '颜色' },
  { key: 'emptyText', cssVar: '--an-wb-empty-text', kind: 'color', label: '空态文字', group: '颜色' },
  { key: 'tabbarBg', cssVar: '--an-wb-tabbar-bg', kind: 'color', label: '标签栏底色', group: '颜色' },
  { key: 'tabActiveBg', cssVar: '--an-wb-tab-active-bg', kind: 'color', label: '活动标签底色', group: '颜色' },
  { key: 'badgeBg', cssVar: '--an-wb-badge-bg', kind: 'color', label: '徽标底色', group: '颜色' },
  { key: 'badgeBorder', cssVar: '--an-wb-badge-border', kind: 'color', label: '徽标边框', group: '颜色' },
  { key: 'badgeFg', cssVar: '--an-wb-badge-fg', kind: 'color', label: '徽标文字', group: '颜色' },
  { key: 'kbdBg', cssVar: '--an-wb-kbd-bg', kind: 'color', label: '键帽底色', group: '颜色' },
  { key: 'kbdBorder', cssVar: '--an-wb-kbd-border', kind: 'color', label: '键帽边框', group: '颜色' },
  { key: 'kbdFg', cssVar: '--an-wb-kbd-fg', kind: 'color', label: '键帽文字', group: '颜色' },
  { key: 'codeBg', cssVar: '--an-wb-code-bg', kind: 'color', label: '代码底色', group: '颜色' },
  { key: 'commitBg', cssVar: '--an-wb-commit-bg', kind: 'color', label: '提交键底色', group: '颜色' },
  { key: 'commitFg', cssVar: '--an-wb-commit-fg', kind: 'color', label: '提交键文字', group: '颜色' },
  { key: 'commitHint', cssVar: '--an-wb-commit-hint', kind: 'color', label: '提交提示', group: '颜色' },
  { key: 'commitDivider', cssVar: '--an-wb-commit-divider', kind: 'color', label: '提交分隔线', group: '颜色' },
  { key: 'graphLine', cssVar: '--an-wb-graph-line', kind: 'color', label: '图形线', group: '颜色' },
  { key: 'radiusXs', cssVar: '--an-radius-xs', kind: 'length', label: '圆角 XS', group: '度量' },
  { key: 'radiusSm', cssVar: '--an-radius-sm', kind: 'length', label: '圆角 SM', group: '度量' },
  { key: 'radiusMd', cssVar: '--an-radius-md', kind: 'length', label: '圆角 MD', group: '度量' },
  { key: 'radiusLg', cssVar: '--an-radius-lg', kind: 'length', label: '圆角 LG', group: '度量' },
  { key: 'radiusXl', cssVar: '--an-radius-xl', kind: 'length', label: '圆角 XL', group: '度量' },
  { key: 'radiusPanel', cssVar: '--an-radius-panel', kind: 'length', label: '面板圆角', group: '度量' },
  { key: 'space1', cssVar: '--an-space-1', kind: 'length', label: '间距 1', group: '度量' },
  { key: 'space2', cssVar: '--an-space-2', kind: 'length', label: '间距 2', group: '度量' },
  { key: 'space3', cssVar: '--an-space-3', kind: 'length', label: '间距 3', group: '度量' },
  { key: 'space4', cssVar: '--an-space-4', kind: 'length', label: '间距 4', group: '度量' },
  { key: 'space5', cssVar: '--an-space-5', kind: 'length', label: '间距 5', group: '度量' },
  { key: 'space6', cssVar: '--an-space-6', kind: 'length', label: '间距 6', group: '度量' },
  { key: 'fontSizeXs', cssVar: '--an-wb-font-size-xs', kind: 'length', label: '字号 XS', group: '排版' },
  { key: 'fontSizeSm', cssVar: '--an-wb-font-size-sm', kind: 'length', label: '字号 SM', group: '排版' },
  { key: 'fontSizeBase', cssVar: '--an-wb-font-size-base', kind: 'length', label: '字号正文', group: '排版' },
  { key: 'fontSizeLg', cssVar: '--an-wb-font-size-lg', kind: 'length', label: '字号 LG', group: '排版' },
  { key: 'fontSizeXl', cssVar: '--an-wb-font-size-xl', kind: 'length', label: '标题字号', group: '排版' },
  { key: 'fontFamily', cssVar: '--an-wb-font-family', kind: 'text', label: '正文字体', group: '排版' },
  { key: 'fontFamilyMono', cssVar: '--an-wb-font-family-mono', kind: 'text', label: '等宽字体', group: '排版' },
  { key: 'lineHeight', cssVar: '--an-wb-line-height', kind: 'text', label: '行高', group: '排版' },
  { key: 'sidebarWidth', cssVar: '--an-wb-sidebar-width', kind: 'length', label: '会话导航宽', group: '布局' },
  { key: 'contextWidth', cssVar: '--an-wb-context-width', kind: 'length', label: '上下文栏宽', group: '布局' },
  { key: 'composerMaxWidth', cssVar: '--an-wb-composer-max-width', kind: 'length', label: '输入框最大宽', group: '布局' },
  { key: 'headerHeight', cssVar: '--an-wb-header-height', kind: 'length', label: '头部高度', group: '布局' },
  { key: 'navHeight', cssVar: '--an-wb-nav-height', kind: 'length', label: '导航行高', group: '布局' },
  { key: 'composerHeight', cssVar: '--an-wb-composer-height', kind: 'length', label: '输入框高度', group: '布局' },
  { key: 'transitionMs', cssVar: '--an-wb-transition-ms', kind: 'length', label: '过渡时长', group: '动效' },
])
const TOKEN_SPEC_MAP = new Map(APPEARANCE_TOKEN_SPECS.map((spec) => [spec.key, spec]))

function cleanTokenValue(spec, raw) {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  if (!value || value.length > 160 || CSS_DANGEROUS_RE.test(value)) return undefined
  if (spec.kind === 'color') return CSS_COLOR_RE.test(value) ? value : undefined
  if (spec.kind === 'length') return isCssLengthValue(value) ? value : undefined
  return /^[\w\s,'"%./()+-]+$/.test(value) ? value : undefined
}

function cleanTokens(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const key of Object.keys(raw)) {
    const spec = TOKEN_SPEC_MAP.get(key)
    if (!spec) continue
    const value = cleanTokenValue(spec, raw[key])
    if (value !== undefined) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** 区域级全量样式：与真实面板 data-az-region 标记一一对应 */
export const APPEARANCE_REGIONS = Object.freeze([
  { id: 'startPage', label: '开始页', block: 'conversation' },
  { id: 'sessionNav', label: '会话导航', block: 'sessionList' },
  { id: 'sessionList', label: '会话列表', block: 'sessionList' },
  { id: 'conversation', label: '主对话', block: 'conversation' },
  { id: 'composer', label: '输入栏', block: 'composer' },
  { id: 'composerInput', label: '输入框', block: 'composer' },
  { id: 'composerActions', label: '输入工具行', block: 'composer' },
  { id: 'context', label: '上下文面板', block: 'context' },
  { id: 'tabs', label: '标签栏', block: 'conversation' },
  { id: 'menu', label: '下拉菜单', block: 'composer' },
])
const APPEARANCE_REGION_IDS = new Set(APPEARANCE_REGIONS.map((r) => r.id))

function cleanRegionEntry(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  if (typeof raw.visible === 'boolean') out.visible = raw.visible
  if (typeof raw.order === 'number' && Number.isFinite(raw.order)) out.order = raw.order
  const css = cleanCssDeclMap(raw.css)
  if (css) out.css = css
  return Object.keys(out).length ? out : undefined
}

function cleanRegions(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const id of Object.keys(raw)) {
    if (!APPEARANCE_REGION_IDS.has(id)) continue
    const entry = cleanRegionEntry(raw[id])
    if (entry) out[id] = entry
  }
  return Object.keys(out).length ? out : undefined
}

function cleanElementEntry(id, raw) {
  if (!isPlainObject(raw)) return undefined
  const shapes = ELEMENT_SHAPE_ENUMS[id]
  const out = {}
  if (typeof raw.from === 'string' && PRESET_IDS.includes(raw.from)) out.from = raw.from // @deprecated 来源字段仍读
  if (typeof raw.shape === 'string' && shapes.includes(raw.shape)) out.shape = raw.shape
  const geometry = cleanElementGeometry(raw.geometry)
  if (geometry) out.geometry = geometry
  const text = cleanElementText(raw.text)
  if (text) out.text = text
  if (typeof raw.visible === 'boolean') out.visible = raw.visible
  const style = cleanStyle(raw.style)
  if (style) out.style = style
  // 全量 CSS 属性与悬停/点击态：与 geometry/style 互不冲突，编译器统一并入元素规则
  const css = cleanCssDeclMap(raw.css)
  if (css) out.css = css
  const hover = cleanCssDeclMap(raw.hover)
  if (hover) out.hover = hover
  const active = cleanCssDeclMap(raw.active)
  if (active) out.active = active
  return Object.keys(out).length ? out : undefined
}

function cleanElements(raw) {
  if (!isPlainObject(raw)) return undefined
  const out = {}
  for (const id of Object.keys(raw)) {
    if (!Object.prototype.hasOwnProperty.call(ELEMENT_SHAPE_ENUMS, id)) continue
    const entry = cleanElementEntry(id, raw[id])
    if (entry) out[id] = entry
  }
  return Object.keys(out).length ? out : undefined
}

/** 元素级解析：默认底 fifth；每元素可指定 from（源预设），叠该预设的元素签名再盖用户改写 */
export function resolveElementAppearance(descriptor, presetStyles = {}) {
  const rawElements = isPlainObject(descriptor) && isPlainObject(descriptor.elements) ? descriptor.elements : null
  const elements = {}
  if (rawElements) {
    for (const id of Object.keys(rawElements)) {
      if (!isPlainObject(rawElements[id])) continue
      const entry = cleanElementEntry(id, rawElements[id]) || {}
      const from = entry.from || 'fifth'
      const preset = isPlainObject(presetStyles) && isPlainObject(presetStyles[from]) ? presetStyles[from] : null
      const signature = preset && isPlainObject(preset.elements) && isPlainObject(preset.elements[id]) ? preset.elements[id] : null
      const resolved = { from }
      const shape = entry.shape
        || (signature && typeof signature.shape === 'string' && ELEMENT_SHAPE_ENUMS[id].includes(signature.shape) ? signature.shape : undefined)
      if (shape) resolved.shape = shape
      const geometry = { ...(signature && isPlainObject(signature.geometry) ? signature.geometry : {}), ...(entry.geometry || {}) }
      if (Object.keys(geometry).length) resolved.geometry = geometry
      if (entry.text) resolved.text = entry.text
      if (entry.visible !== undefined) resolved.visible = entry.visible
      const sigVars = signature && isPlainObject(signature.vars) ? signature.vars : null
      const vars = { ...(sigVars || {}), ...(entry.style && isPlainObject(entry.style.vars) ? entry.style.vars : {}) }
      const css = (entry.style && typeof entry.style.css === 'string') ? entry.style.css
        : (signature && typeof signature.css === 'string' ? signature.css : undefined)
      const style = {}
      if (Object.keys(vars).length) style.vars = vars
      if (css) style.css = css
      if (Object.keys(style).length) resolved.style = style
      if (entry.css) resolved.css = entry.css
      if (entry.hover) resolved.hover = entry.hover
      if (entry.active) resolved.active = entry.active
      elements[id] = resolved
    }
  }
  return { elements }
}

export function normalizeBlockAppearance(raw) {
  if (!isPlainObject(raw)) return null
  const out = {}

  const skin = skinTierOf(raw.skin)
  if (skin) out.skin = skin

  const parts = cleanParts(raw.parts)
  if (parts) out.parts = parts
  const text = cleanText(raw.text)
  if (text) out.text = text
  const controls = cleanControls(raw.controls)
  if (controls) out.controls = controls
  const order = cleanOrder(raw.order)
  if (order) out.order = order
  const menus = cleanMenus(raw.menus)
  if (menus) out.menus = menus
  const items = cleanItems(raw.items)
  if (items) out.items = items
  const layout = cleanLayout(raw.layout)
  if (layout) out.layout = layout
  const geometry = cleanGeometry(raw.geometry)
  if (geometry) out.geometry = geometry
  const style = cleanStyle(raw.style)
  if (style) out.style = style
  const elements = cleanElements(raw.elements)
  if (elements) out.elements = elements
  const tokens = cleanTokens(raw.tokens)
  if (tokens) out.tokens = tokens
  const regions = cleanRegions(raw.regions)
  if (regions) out.regions = regions
  const layers = cleanLayers(raw)
  if (layers) Object.assign(out, layers)

  return Object.keys(out).length ? out : null
}

function cssDeclBlock(selector, decls, suffix = '', important = false) {
  const body = Object.keys(decls)
    .map((prop) => `${prop}:${decls[prop]}${important ? '!important' : ''}`)
    .join(';')
  return body ? `${selector}${suffix}{${body}}` : ''
}

function elementGeometryDecls(entry) {
  const geo = entry && isPlainObject(entry.geometry) ? entry.geometry : null
  if (!geo) return {}
  const out = {}
  const radius = geo.radius
  if (typeof radius === 'string') {
    if (GEOMETRY_RADIUS_ENUMS.includes(radius)) {
      // 圆角枚举 → 壳外观 token（CLAUDE.md：包不写裸 px，标准在壳 --an-radius-*）
      const map = { none: '0', sm: 'var(--an-radius-sm)', md: 'var(--an-radius-md)', lg: 'var(--an-radius-lg)', xl: 'var(--an-radius-xl)', pill: 'var(--an-radius-pill)' }
      out['border-radius'] = map[radius] || radius
    } else if (isCssLengthValue(radius)) out['border-radius'] = radius
  } else if (typeof radius === 'number' && Number.isFinite(radius)) out['border-radius'] = `${radius}px`
  for (const key of ['height', 'width', 'gap']) {
    const v = cleanSizeValue(geo[key])
    if (v !== undefined) out[key] = typeof v === 'number' ? `${v}px` : v
  }
  return out
}

/**
 * 全量外观编译：把 tokens / regions / elements 编译成限定在板块作用域内的 CSS。
 * 纯函数、无副作用；没有可编译内容时返回空串（不改变既有板块外观）。
 */
export function compileAppearanceCss(raw, block, scopeId) {
  const descriptor = normalizeBlockAppearance(raw)
  if (!descriptor) return ''
  const scopeKey = scopeId === undefined || scopeId === null ? block : scopeId
  const scope = `[data-h6-block-appearance="${String(scopeKey || 'sessionList').replace(/[^a-z0-9_-]/gi, '')}"]`
  const rules = []

  if (isPlainObject(descriptor.tokens)) {
    const decls = {}
    for (const key of Object.keys(descriptor.tokens)) {
      const spec = TOKEN_SPEC_MAP.get(key)
      if (spec) decls[spec.cssVar] = descriptor.tokens[key]
    }
    const rule = cssDeclBlock(scope, decls)
    if (rule) rules.push(rule)
  }

  if (isPlainObject(descriptor.regions)) {
    for (const id of Object.keys(descriptor.regions)) {
      const entry = descriptor.regions[id]
      if (!isPlainObject(entry)) continue
      const selector = `${scope} [data-az-region="${id}"]`
      const decls = { ...(isPlainObject(entry.css) ? entry.css : {}) }
      if (entry.visible === false) decls.display = 'none'
      if (typeof entry.order === 'number') decls.order = String(entry.order)
      const rule = cssDeclBlock(selector, decls, '', entry.visible === false)
      if (rule) rules.push(rule)
    }
  }

  if (isPlainObject(descriptor.elements)) {
    for (const id of Object.keys(descriptor.elements)) {
      const entry = descriptor.elements[id]
      if (!isPlainObject(entry)) continue
      const selector = `${scope} [data-az-el="${id}"]`
      const decls = { ...elementGeometryDecls(entry), ...(isPlainObject(entry.css) ? entry.css : {}) }
      if (entry.style && isPlainObject(entry.style.vars)) {
        for (const key of Object.keys(entry.style.vars)) {
          const value = entry.style.vars[key]
          if (VAR_KEY_RE.test(key) && typeof value === 'string' && value.length <= 200 && !FORBIDDEN_CSS_RE.test(value)) {
            decls[key] = value
          }
        }
      }
      if (entry.visible === false) decls.display = 'none'
      const rule = cssDeclBlock(selector, decls, '', entry.visible === false)
      if (rule) rules.push(rule)
      if (isPlainObject(entry.hover)) {
        const hoverRule = cssDeclBlock(selector, entry.hover, ':hover')
        if (hoverRule) rules.push(hoverRule)
      }
      if (isPlainObject(entry.active)) {
        const activeRule = cssDeclBlock(selector, entry.active, ':active')
        if (activeRule) rules.push(activeRule)
      }
    }
  }

  return rules.join('\n')
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry))
  if (isPlainObject(value)) {
    const out = {}
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue
      out[key] = cloneValue(value[key])
    }
    return out
  }
  return value
}

function mergeRecord(base, patch) {
  const out = isPlainObject(base) ? cloneValue(base) : {}
  if (!isPlainObject(patch)) return out
  for (const key of Object.keys(patch)) {
    if (DANGEROUS_KEYS.has(key)) continue
    const next = patch[key]
    if (next === undefined) continue
    if (next === null) {
      delete out[key]
      continue
    }
    const current = out[key]
    if (isPlainObject(next)) {
      const baseHadRecord = isPlainObject(current)
      const merged = mergeRecord(baseHadRecord ? current : undefined, next)
      if (baseHadRecord || Object.keys(merged).length) out[key] = merged
      else delete out[key]
    } else {
      out[key] = cloneValue(next)
    }
  }
  return out
}

export function mergeBlockAppearance(descriptor, baseStyle) {
  return mergeRecord(baseStyle, descriptor)
}

function readAppearance(value) {
  if (value === undefined || value === null) return null
  let raw = value
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return null
    try {
      raw = JSON.parse(text)
    } catch {
      return null
    }
  }
  try {
    return normalizeBlockAppearance(raw)
  } catch {
    return null
  }
}

export function blockAppearanceOf(node) {
  if (!isPlainObject(node)) return null
  const data = isPlainObject(node.data) ? node.data : null
  const dataWidgets = data && isPlainObject(data.widgetValues) ? data.widgetValues : null
  const widgets = isPlainObject(node.widgetValues) ? node.widgetValues : null
  const candidates = [
    data ? data.blockAppearance : undefined,
    dataWidgets ? dataWidgets.blockAppearance : undefined,
    widgets ? widgets.blockAppearance : undefined,
  ]
  for (const candidate of candidates) {
    const normalized = readAppearance(candidate)
    if (normalized) return normalized
  }
  return null
}

// ---- 输入栏固定槽位布局 / 菜单顺序与显隐（与 elements 皮肤段完全隔离） ----

/** 输入栏底行可入槽控件白名单（顺序即默认布局；footer 是文本行，不是控件，不入白名单） */
export const COMPOSER_CONTROL_IDS = Object.freeze([
  'plus', 'autoApprove', 'agent', 'model', 'microphone', 'send',
])

/** 固定槽位网格：6 列从左到右，槽位 id 固定枚举，每格最多放一个控件 */
export const COMPOSER_SLOT_IDS = Object.freeze([
  'col1', 'col2', 'col3', 'col4', 'col5', 'col6',
])
export const COMPOSER_SLOT_LIMIT = COMPOSER_SLOT_IDS.length
export const COMPOSER_LAYOUT_SCAN_LIMIT = 64

/** 菜单段白名单（与描述符 menus 段同名） */
export const MENU_ORDER_KEYS = Object.freeze(['tools', 'autoMenu', 'agentMenu', 'modelMenu'])
export const MENU_ORDER_LIMIT = 40
export const MENU_ORDER_SCAN_LIMIT = 256
const MENU_ORDER_ID_MAX = 60
const MENU_ORDER_LABEL_MAX = 120
const MENU_ORDER_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i

/**
 * 归一化输入栏固定槽位布局：只读 raw.slots，绝不读写 raw.elements。
 * 非法整体返回 null；无任何合法控件分配返回 null；成功返回固定 6 槽（按 col1..col6 排序，
 * 未分配控件的槽为 { id }）。一格只放一个控件，重复槽位/重复控件先到先得，非法项丢弃。
 */
export function normalizeComposerLayout(raw) {
  if (!isPlainObject(raw)) return null
  const assigned = new Map()
  const usedControls = new Set()
  if (Array.isArray(raw.slots)) {
    const scan = Math.min(raw.slots.length, COMPOSER_LAYOUT_SCAN_LIMIT)
    for (let i = 0; i < scan; i += 1) {
      const entry = raw.slots[i]
      if (!isPlainObject(entry)) continue
      const id = cleanToken(entry.id, 32)
      if (id === undefined || !COMPOSER_SLOT_IDS.includes(id)) continue
      if (assigned.has(id)) continue
      const control = cleanToken(entry.control, 32)
      if (control === undefined || !COMPOSER_CONTROL_IDS.includes(control)) continue
      if (usedControls.has(control)) continue
      assigned.set(id, control)
      usedControls.add(control)
    }
  }
  if (!assigned.size) return null
  return {
    slots: COMPOSER_SLOT_IDS.map((id) => {
      const control = assigned.get(id)
      return control === undefined ? { id } : { id, control }
    }),
  }
}

/**
 * 归一化菜单顺序与显隐：只读 MENU_ORDER_KEYS 白名单段，绝不读写 elements/layout。
 * 非法整体或无任何合法菜单项返回 null；每段按输入顺序去重（先到先得）、最多 40 项，
 * 单项只保留白名单字段 id/label/visible/disabled；菜单项 id 仅允许安全字符且拒绝危险键。
 */
export function normalizeMenuOrder(raw) {
  if (!isPlainObject(raw)) return null
  const out = {}
  for (const key of MENU_ORDER_KEYS) {
    const list = raw[key]
    if (!Array.isArray(list)) continue
    const items = []
    const seen = new Set()
    const scan = Math.min(list.length, MENU_ORDER_SCAN_LIMIT)
    for (let i = 0; i < scan && items.length < MENU_ORDER_LIMIT; i += 1) {
      const entry = list[i]
      if (!isPlainObject(entry)) continue
      const id = cleanToken(entry.id, MENU_ORDER_ID_MAX)
      if (id === undefined || !MENU_ORDER_ID_RE.test(id) || DANGEROUS_KEYS.has(id)) continue
      if (seen.has(id)) continue
      seen.add(id)
      const item = { id }
      const label = cleanToken(entry.label, MENU_ORDER_LABEL_MAX)
      if (label !== undefined) item.label = label
      if (typeof entry.visible === 'boolean') item.visible = entry.visible
      if (typeof entry.disabled === 'boolean') item.disabled = entry.disabled
      items.push(item)
    }
    if (items.length) out[key] = items
  }
  return Object.keys(out).length ? out : null
}
