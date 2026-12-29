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

const TEXT_KEYS = [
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
  const layers = cleanLayers(raw)
  if (layers) Object.assign(out, layers)

  return Object.keys(out).length ? out : null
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
