/**
 * core-appearance-template-store.ts — T3 板块外观模板库（存 / 列 / 删 / 套）
 * ============================================================================
 * 照 src/core-custom-theme.ts 的 sanitizeCustomThemes 手写清洗，照 src/core-user-settings.ts
 * 的 USER_SYNC_KEYS 落盘管道读写（本模块零 localStorage 直连、零新依赖）。
 *
 * 模板不限板块类型（规格第 4 节拍板：没有 scope 字段，不含 base）：
 * 任何模板可套到任何板块；套用时逐项比对目标板块认得的键，认不得的键一律丢掉，
 * 并把被丢键名逐条列进 ApplyAppearanceTemplateResult.droppedKeys，绝不静默吞掉。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）
import {
  BEHAVIOR_STATES,
  COMPOSER_CONTROL_IDS,
  COMPOSER_SLOT_IDS,
  CONTENT_MAP_KEYS,
  DEPRECATED_ELEMENT_FIELDS,
  ELEMENT_IDS,
  MENU_ORDER_KEYS,
  cleanLayers,
  normalizeBlockAppearance,
  skinTierOf,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import {
  readUserSettingRaw,
  writeUserSettingRaw,
  type UserSyncKey,
} from './core-user-settings.ts'

/** 落盘键：登记在 USER_SYNC_KEYS 里，类型即编译期注册检查 */
export const APPEARANCE_TEMPLATES_STORAGE_KEY: UserSyncKey = 'openaziya.appearanceTemplates'

const MAX_TEMPLATES = 64
const MAX_ID_LEN = 120
const MAX_NAME_LEN = 120
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const COMMON_KEYS = new Set(['geometry', 'style', 'text', 'order', 'items'])
const CONTENT_TEXT_KEYS = [
  'placeholder', 'sendLabel', 'approvalLabel', 'agentLabel', 'modelLabel', 'footer',
  'title', 'emptyText', 'searchPlaceholder', 'searchShortcut', 'newLabel',
  'projectName', 'barLabel', 'emptyTitle', 'emptyDetail',
] as const

/** 模板形状：不含 base，不限板块类型 */
export interface AppearanceTemplate {
  id: string
  name: string
  descriptor: Record<string, unknown>
}

/** 存模板入参；scope 仅为兼容历史调用方，不落盘 */
export interface AppearanceTemplateInput {
  id: string
  name: string
  descriptor: unknown
  scope?: string
}

export interface ApplyAppearanceTemplateResult {
  ok: boolean
  descriptor: Record<string, unknown> | null
  /** 目标板块认得并保留下来的顶层键名 */
  appliedKeys: string[]
  /** 认不得或校验不通过的键名（点名到具体条目，如 layout.slots.col1.control=send） */
  droppedKeys: string[]
  reason?: string
}

export type AppearanceBlockKey = 'sessionList' | 'conversation' | 'composer' | 'context'

interface BlockWhitelist {
  parts: readonly string[]
  controls: readonly string[]
  menus: readonly string[]
  elements: readonly string[]
  content: readonly string[]
  composerSlots: boolean
}

const APPEARANCE_BLOCK_ALIASES: Record<string, AppearanceBlockKey> = {
  'canonical::session-list::1': 'sessionList',
  'canonical::sessionlist::1': 'sessionList',
  sessionlist: 'sessionList',
  'session-list': 'sessionList',
  'canonical::conversation::1': 'conversation',
  conversation: 'conversation',
  'canonical::composer::1': 'composer',
  composer: 'composer',
  'canonical::context::1': 'context',
  context: 'context',
}

export function resolveAppearanceBlockKey(input: unknown): AppearanceBlockKey {
  return APPEARANCE_BLOCK_ALIASES[String(input ?? '').trim().toLowerCase()] ?? 'conversation'
}

const elementsWithPrefix = (...prefixes: string[]): string[] =>
  (ELEMENT_IDS as readonly string[]).filter((id) => prefixes.some((p) => id.startsWith(p)))

const BLOCK_WHITELISTS: Record<AppearanceBlockKey, BlockWhitelist> = {
  sessionList: {
    parts: ['head', 'density', 'radius', 'brand', 'nav', 'footer', 'barLabel'],
    controls: ['search', 'new', 'nav', 'footer'],
    menus: [],
    elements: elementsWithPrefix('session.', 'window.', 'tabs.'),
    content: ['title', 'emptyText', 'searchPlaceholder', 'searchShortcut', 'newLabel', 'projectName', 'barLabel', 'emptyTitle', 'emptyDetail', ...CONTENT_MAP_KEYS],
    composerSlots: false,
  },
  conversation: {
    parts: ['head', 'welcome', 'actions', 'empty', 'density', 'radius', 'brand', 'footer', 'barLabel'],
    controls: ['header', 'welcome', 'ideShortcuts', 'empty'],
    menus: [],
    elements: elementsWithPrefix('conversation.', 'window.', 'tabs.'),
    content: ['title', 'emptyText', 'emptyTitle', 'emptyDetail', 'placeholder', 'approvalLabel', 'agentLabel', 'modelLabel', 'footer', 'barLabel', ...CONTENT_MAP_KEYS],
    composerSlots: false,
  },
  composer: {
    parts: ['composer', 'actions', 'density', 'radius', 'brand', 'footer', 'barLabel'],
    controls: [...COMPOSER_CONTROL_IDS, 'footer'],
    menus: MENU_ORDER_KEYS,
    elements: elementsWithPrefix('composer.', 'menu.', 'window.', 'tabs.'),
    content: ['placeholder', 'sendLabel', 'approvalLabel', 'agentLabel', 'modelLabel', 'footer', ...CONTENT_MAP_KEYS],
    composerSlots: true,
  },
  context: {
    parts: ['head', 'empty', 'density', 'radius', 'brand', 'barLabel'],
    controls: ['quickActions', 'files', 'tools', 'tabs', 'empty'],
    menus: [],
    elements: elementsWithPrefix('context.', 'window.', 'tabs.'),
    content: ['title', 'barLabel', 'emptyTitle', 'emptyDetail', 'searchPlaceholder', ...CONTENT_MAP_KEYS],
    composerSlots: false,
  },
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cleanToken(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text && text.length <= max ? text : undefined
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 恢复 normalizeComposerLayout 滤掉的原始槽位条目：
 * 模板库要「套的时候点名报告不认的键」，若存的时候就把越界槽位洗没了，套用时无从提示。
 * 只收形状安全的 id/control 字符串，按 id 去重（先到先得），危险键一概不收。
 */
function recoverRawSlots(raw: unknown): Array<{ id: string; control?: string }> {
  if (!isPlainObject(raw) || !isPlainObject(raw.layout) || !Array.isArray(raw.layout.slots)) return []
  const out: Array<{ id: string; control?: string }> = []
  const seenIds = new Set<string>()
  for (const entry of raw.layout.slots.slice(0, 64)) {
    if (!isPlainObject(entry)) continue
    const id = cleanToken(entry.id, 32)
    if (!id || seenIds.has(id) || DANGEROUS_KEYS.has(id)) continue
    seenIds.add(id)
    const control = cleanToken(entry.control, 32)
    if (control && !DANGEROUS_KEYS.has(control)) out.push({ id, control })
    else out.push({ id })
  }
  return out
}

/** 手写清洗（对齐 sanitizeCustomThemes）：归一化后剥 base 与废弃元素字段；坏数据返回 null 不抛 */
function cleanDescriptor(raw: unknown): Record<string, unknown> | null {
  try {
    const normalized = normalizeBlockAppearance(raw ?? null)
    if (!isPlainObject(normalized)) return null
    const out: Record<string, unknown> = cloneJson(normalized) as Record<string, unknown>
    delete out.base
    if (isPlainObject(out.elements)) {
      for (const [id, entry] of Object.entries(out.elements)) {
        if (!isPlainObject(entry)) continue
        for (const field of DEPRECATED_ELEMENT_FIELDS) delete entry[field]
        if (!Object.keys(entry).length) delete out.elements[id]
      }
      if (!Object.keys(out.elements).length) delete out.elements
    }
    const layers = cleanLayers({ content: out.content, behavior: out.behavior })
    if (layers) Object.assign(out, cloneJson(layers))
    else { delete out.content; delete out.behavior }
    const slots = recoverRawSlots(raw)
    if (slots.length) out.layout = { ...(isPlainObject(out.layout) ? out.layout : {}), slots }
    return Object.keys(out).length ? out : null
  } catch {
    return null
  }
}

/** 照 sanitizeCustomThemes 写法手写的清单清洗：坏档、重复 id、空描述符全丢；同 id 后者覆盖前者 */
export function sanitizeAppearanceTemplates(input: unknown): AppearanceTemplate[] {
  if (!Array.isArray(input)) return []
  const byId = new Map<string, AppearanceTemplate>()
  for (const raw of input) {
    if (!isPlainObject(raw)) continue
    const id = cleanToken(raw.id, MAX_ID_LEN)
    const name = cleanToken(raw.name, MAX_NAME_LEN)
    if (!id || !name || DANGEROUS_KEYS.has(id)) continue
    const descriptor = cleanDescriptor(raw.descriptor)
    if (!descriptor) continue
    byId.set(id, { id, name, descriptor })
    if (byId.size >= MAX_TEMPLATES) break
  }
  return [...byId.values()]
}

function readTemplates(): AppearanceTemplate[] {
  try {
    const raw = readUserSettingRaw(APPEARANCE_TEMPLATES_STORAGE_KEY)
    return raw ? sanitizeAppearanceTemplates(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function writeTemplates(list: AppearanceTemplate[]): void {
  try {
    writeUserSettingRaw(APPEARANCE_TEMPLATES_STORAGE_KEY, JSON.stringify(list))
  } catch { /* 落盘不阻断：内存镜像仍生效，由既有管道统一兜底 */ }
}

/** 存模板（同 id 覆盖，幂等）；返回 null = 输入非法 */
export function saveAppearanceTemplate(input: AppearanceTemplateInput): AppearanceTemplate | null {
  try {
    const id = cleanToken(input?.id, MAX_ID_LEN)
    const name = cleanToken(input?.name, MAX_NAME_LEN)
    if (!id || !name || DANGEROUS_KEYS.has(id)) return null
    const descriptor = cleanDescriptor(input?.descriptor)
    if (!descriptor) return null
    const template: AppearanceTemplate = { id, name, descriptor }
    const list = readTemplates()
    const idx = list.findIndex((t) => t.id === id)
    if (idx < 0) list.push(template)
    else list[idx] = template
    writeTemplates(list)
    return template
  } catch {
    return null
  }
}

/** 列模板（读侧清洗，坏数据给空数组不抛） */
export function listAppearanceTemplates(): AppearanceTemplate[] {
  return readTemplates()
}

/** 删模板（幂等：不存在返回 false） */
export function deleteAppearanceTemplate(id: string): boolean {
  const key = cleanToken(id, MAX_ID_LEN)
  if (!key) return false
  const list = readTemplates()
  const next = list.filter((t) => t.id !== key)
  if (next.length === list.length) return false
  writeTemplates(next)
  return true
}

/** 逐项过滤对象键，把不认的键名点名送进 droppedKeys */
function filterRecord(
  raw: unknown,
  allowed: readonly string[],
  prefix: string,
  droppedKeys: string[],
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined
  const set = new Set(allowed)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (DANGEROUS_KEYS.has(key) || !set.has(key)) {
      droppedKeys.push(`${prefix}.${key}`)
      continue
    }
    out[key] = cloneJson(value)
  }
  return Object.keys(out).length ? out : undefined
}

/** 逐项比对输入栏槽位白名单；认不得的槽位 id / 控件 id 点名丢弃 */
function filterLayoutSlots(
  raw: unknown,
  wl: BlockWhitelist,
  droppedKeys: string[],
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key !== 'slots' || DANGEROUS_KEYS.has(key)) {
      droppedKeys.push(`layout.${key}`)
      continue
    }
    if (!wl.composerSlots) {
      const slots = Array.isArray(value) ? value : []
      let named = false
      for (const entry of slots) {
        if (!isPlainObject(entry)) continue
        const control = cleanToken(entry.control, 32)
        if (control) {
          droppedKeys.push(`layout.slots.${String(entry.id ?? '')}.control=${control}`)
          named = true
        }
      }
      if (!named) droppedKeys.push('layout.slots')
      continue
    }
    const slots: Array<{ id: string; control?: string }> = []
    const seenSlots = new Set<string>()
    const seenControls = new Set<string>()
    for (const entry of Array.isArray(value) ? value : []) {
      if (!isPlainObject(entry)) continue
      const id = cleanToken(entry.id, 32)
      if (!id || DANGEROUS_KEYS.has(id) || !(COMPOSER_SLOT_IDS as readonly string[]).includes(id)) {
        const control = cleanToken(entry.control, 32)
        droppedKeys.push(control ? `layout.slots.${String(entry.id ?? '')}.control=${control}` : `layout.slots.${String(entry.id ?? '')}`)
        continue
      }
      if (seenSlots.has(id)) { droppedKeys.push(`layout.slots.${id}`); continue }
      const control = cleanToken(entry.control, 32)
      if (control === undefined) { seenSlots.add(id); slots.push({ id }); continue }
      if (DANGEROUS_KEYS.has(control) || !(COMPOSER_CONTROL_IDS as readonly string[]).includes(control)) {
        droppedKeys.push(`layout.slots.${id}.control=${control}`)
        seenSlots.add(id)
        slots.push({ id })
        continue
      }
      if (seenControls.has(control)) {
        droppedKeys.push(`layout.slots.${id}.control=${control}`)
        seenSlots.add(id)
        slots.push({ id })
        continue
      }
      seenSlots.add(id)
      seenControls.add(control)
      slots.push({ id, control })
    }
    if (slots.length) out.slots = slots
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * 套模板：不限板块类型；逐项比对目标板块白名单，认不得的键丢掉并列出键名。
 * 纯函数，不写盘 —— 调用方（T5 编辑器）拿 descriptor 更新目标板块并显示 droppedKeys。
 */
export function applyAppearanceTemplate(
  templateIdOrTemplate: string | AppearanceTemplate,
  targetBlockType: string,
): ApplyAppearanceTemplateResult {
  const template = typeof templateIdOrTemplate === 'string'
    ? readTemplates().find((t) => t.id === templateIdOrTemplate.trim()) || null
    : sanitizeAppearanceTemplates([templateIdOrTemplate])[0] || null
  if (!template) {
    return { ok: false, descriptor: null, appliedKeys: [], droppedKeys: [], reason: '模板不存在' }
  }
  const wl = BLOCK_WHITELISTS[resolveAppearanceBlockKey(targetBlockType)]
  const droppedKeys: string[] = []
  const out: Record<string, unknown> = {}
  const src = template.descriptor

  for (const [key, value] of Object.entries(src)) {
    if (DANGEROUS_KEYS.has(key)) { droppedKeys.push(key); continue }
    switch (key) {
      case 'base':
        droppedKeys.push('base')
        break
      case 'skin':
        if (typeof value === 'string' && skinTierOf(value)) out.skin = value
        else droppedKeys.push('skin')
        break
      case 'parts': {
        const part = filterRecord(value, wl.parts, 'parts', droppedKeys)
        if (part) out.parts = part
        break
      }
      case 'controls': {
        const controls = filterRecord(value, wl.controls, 'controls', droppedKeys)
        if (controls) out.controls = controls
        break
      }
      case 'menus': {
        const menus = filterRecord(value, wl.menus, 'menus', droppedKeys)
        if (menus) out.menus = menus
        break
      }
      case 'elements': {
        const elements = filterRecord(value, wl.elements, 'elements', droppedKeys)
        if (elements) out.elements = elements
        break
      }
      case 'content': {
        const content = filterRecord(value, wl.content, 'content', droppedKeys)
        if (content) out.content = content
        break
      }
      case 'behavior': {
        const behavior = filterRecord(value, BEHAVIOR_STATES, 'behavior', droppedKeys)
        if (behavior) out.behavior = behavior
        break
      }
      case 'layout': {
        const layout = filterLayoutSlots(value, wl, droppedKeys)
        if (layout) out.layout = layout
        break
      }
      default:
        if (COMMON_KEYS.has(key)) out[key] = cloneJson(value)
        else droppedKeys.push(key)
    }
  }
  return { ok: true, descriptor: out, appliedKeys: Object.keys(out), droppedKeys }
}
