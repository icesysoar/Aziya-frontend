// 5 套外观的通用零件描述与混搭解析：纯数据，壳只认枚举不认业务预设名
import { PRESET_IDS, presetStyleOf } from './preset-styles.mjs'
import { mergeBlockAppearance, normalizeBlockAppearance } from './block-appearance.mjs'

export const SLOTS = ['sessionList', 'conversation', 'composer', 'context']

const part = (head, density, radius, extra = {}) => ({ head, density, radius, ...extra })

export const PART_PRESETS = {
  fifth: {
    sessionList: part('default', 'normal', 'md', { brand: '' }),
    conversation: part('default', 'normal', 'md', { brand: '', welcome: 'hero', composer: 'card' }),
    composer: part('default', 'normal', 'md', { brand: '', composer: 'card' }),
    context: part('default', 'normal', 'md', { brand: '', actions: 'inline', empty: 'center' }),
  },
  workbuddy: {
    sessionList: part('menu', 'spacious', 'lg', { brand: 'WorkBuddy', nav: true, footer: true, barLabel: '最近' }),
    conversation: part('default', 'spacious', 'lg', { brand: '', welcome: 'none', composer: 'card' }),
    composer: part('default', 'spacious', 'lg', { brand: '', composer: 'card' }),
    context: part('title', 'spacious', 'lg', { brand: '', actions: 'vertical', empty: 'hidden' }),
  },
  deepseek: {
    sessionList: part('title', 'compact', 'none', { brand: 'deepseek', nav: true, footer: true, barLabel: '工作区' }),
    conversation: part('tabs', 'compact', 'none', { brand: '', welcome: 'none', composer: 'flat' }),
    composer: part('tabs', 'compact', 'none', { brand: '', composer: 'flat' }),
    context: part('title', 'compact', 'none', { brand: '开始', actions: 'cards', empty: 'hidden' }),
  },
  trae: {
    sessionList: part('title', 'compact', 'sm', { brand: 'Trae 任务', nav: false, footer: false, barLabel: '项目' }),
    conversation: part('title', 'compact', 'sm', { brand: '', welcome: 'ide', composer: 'ide' }),
    composer: part('title', 'compact', 'sm', { brand: '', composer: 'ide' }),
    context: part('title', 'compact', 'sm', { brand: 'Trae 上下文', actions: 'inline', empty: 'center' }),
  },
  evox: {
    sessionList: part('menu', 'compact', 'sm', { brand: '', nav: true, footer: true, barLabel: '项目' }),
    conversation: part('title', 'compact', 'sm', { brand: '', welcome: 'none', composer: 'flat' }),
    composer: part('title', 'compact', 'sm', { brand: '', composer: 'pill' }),
    context: part('tabs', 'compact', 'sm', { brand: '进度', actions: 'progress', empty: 'center' }),
  },
}

/** h6Mix：整槽给预设名（如 { composer: 'deepseek' }），或给零件覆盖对象（如 { context: { actions: 'cards' } }） */
export function mixOf(node, widgetValues) {
  const wv = widgetValues && typeof widgetValues === 'object' ? widgetValues : {}
  const d = node && node.data && typeof node.data === 'object' ? node.data : {}
  const raw = d.h6Mix ?? wv.h6Mix
  if (!raw) return null
  const obj = typeof raw === 'string' ? (() => { try { return JSON.parse(raw) } catch { return null } })() : raw
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const out = {}
  for (const slot of SLOTS) {
    const v = obj[slot]
    if (typeof v === 'string' && PRESET_IDS.includes(v)) out[slot] = v
    else if (v && typeof v === 'object' && !Array.isArray(v)) out[slot] = { ...v }
  }
  return Object.keys(out).length ? out : null
}

export function resolveBoardStyle(presetId, mix = null, descriptor = null) {
  const baseId = PRESET_IDS.includes(presetId) ? presetId : 'fifth'
  const base = presetStyleOf(baseId)
  const out = { ...base, brand: PART_PRESETS[baseId].conversation.brand }
  for (const slot of SLOTS) {
    const raw = mix && mix[slot]
    const fromPreset = typeof raw === 'string' && PRESET_IDS.includes(raw) ? raw : null
    const override = fromPreset ? null : (raw && typeof raw === 'object' ? raw : null)
    const sourceId = fromPreset || baseId
    const sourceStyle = presetStyleOf(sourceId)[slot]
    const parts = { ...PART_PRESETS[sourceId][slot], ...(override || {}) }
    out[slot] = { ...sourceStyle, parts }
  }
  const ap = descriptor === undefined || descriptor === null ? null : normalizeBlockAppearance(descriptor)
  if (!ap) return out
  const merged = mergeBlockAppearance(ap, out)
  merged.descriptor = ap
  merged.appearance = ap
  const SLOT_KEYS = ['text', 'controls', 'menus', 'items', 'order', 'layout', 'geometry', 'style']
  for (const slot of SLOTS) {
    const slotStyle = merged[slot]
    if (!slotStyle || typeof slotStyle !== 'object') continue
    for (const key of SLOT_KEYS) {
      if (ap[key] !== undefined) slotStyle[key] = ap[key]
    }
  }
  const text = ap.text
  if (text && typeof text === 'object') {
    const put = (slot, fields) => {
      const target = merged[slot]
      if (!target || typeof target !== 'object') return
      for (const field of fields) {
        if (typeof text[field] === 'string') target[field] = text[field]
      }
    }
    put('sessionList', ['title', 'newLabel', 'searchPlaceholder', 'searchShortcut', 'projectName', 'emptyText', 'barLabel'])
    put('conversation', ['title', 'emptyText'])
    put('composer', ['placeholder', 'sendLabel', 'approvalLabel', 'agentLabel', 'modelLabel', 'footer'])
    put('context', ['title', 'emptyText', 'emptyTitle', 'emptyDetail'])
    const list = merged.sessionList
    if (list && list.parts && typeof text.barLabel === 'string') list.parts.barLabel = text.barLabel
    const ctx = merged.context
    if (ctx && typeof ctx === 'object') {
      const empty = ctx.empty && typeof ctx.empty === 'object' ? { ...ctx.empty } : {}
      if (typeof text.emptyTitle === 'string') empty.title = text.emptyTitle
      else if (typeof text.emptyText === 'string') empty.title = text.emptyText
      if (typeof text.emptyDetail === 'string') empty.detail = text.emptyDetail
      if (Object.keys(empty).length) ctx.empty = empty
    }
  }
  return merged
}
