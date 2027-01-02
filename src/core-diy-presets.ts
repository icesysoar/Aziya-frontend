// core-diy-presets.ts — DIY 外观造型方案库（内置纯数据方案 + 用户自定义方案持久化）
// 纪律：
//   · 引擎（core-diy-appearance.ts）不含任何 agent 专属分支；方案只是 DiyAppearanceSpec 数据。
//   · 颜色全部由壳控制：方案只引用 var(--an-*) 壳语义 token（跟随当前壳明暗主题），零 hex / 零自造色。
//   · DSH / WorkBuddy / Trae / EvoX 方案差异体现在结构、圆角、间距、尺寸、排版与元素显隐上。

import { normalizeDiyAppearance, type DiyAppearanceSpec } from './core-diy-appearance.ts'
import {
  TRAE_ORIGINAL_METRICS,
  WORKBUDDY_ORIGINAL_METRICS,
  EVOX_ORIGINAL_METRICS,
} from './hda-appearance-registry.ts'

export interface DiyPreset {
  id: string
  name: string
  group: 'builtin' | 'custom'
  spec: DiyAppearanceSpec | null
  description?: string
}

/** DSH 原版 1:1 造型方案（颜色全走壳语义 token，明/暗切换交给壳主题） */
function buildDshShapeSpec(): DiyAppearanceSpec {
  return {
    version: 1,
    tokens: {
      '--an-card': 'var(--an-background)',
      '--an-bg-soft': 'var(--an-muted)',
      '--an-wb-surface': 'var(--an-background)',
      '--an-wb-card': 'var(--an-card)',
    },
    root: {
      background: 'var(--an-background)',
      color: 'var(--an-card-foreground)',
      'font-family': "var(--an-font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif)",
      'font-size': 'var(--an-text-sm)',
      'line-height': '1.5',
    },
    rules: {
      '[data-az-el="composer.frame"], .composer-card, [class*="composerFrame"]': {
        background: 'var(--an-card)',
        border: '1px solid var(--an-border)',
        'border-radius': '20px',
        padding: '12px 14px',
        'max-width': '820px',
      },
      '[data-az-el="composer.input"], textarea': {
        background: 'var(--an-card)',
        'border-radius': '8px',
        // 原版 DSH composer 实测 font-size 14px / line-height 24px（排版参数，颜色仍走壳 token）
        'font-size': '14px',
        'line-height': '24px',
      },
      '[data-az-el^="composer.btn"], .composer-btn': {
        'border-radius': 'var(--an-radius-pill)',
      },
      '[data-az-el="session.item"], .session-item': {
        'border-radius': '8px',
        padding: '8px 12px',
        'margin-bottom': '2px',
      },
      '[data-az-region="startPage"], [data-az-el="conversation.welcome"]': {
        padding: '48px 24px 24px',
        'max-width': '820px',
        margin: '0 auto',
        'text-align': 'center',
      },
      '[data-az-el="conversation.suggestion"]': {
        background: 'var(--an-bg-soft)',
        border: '1px solid var(--an-border)',
        'border-radius': '12px',
        padding: '12px 16px',
      },
      // 原版 DSH 气泡实测 14px/22px、padding 10px 16px、border-radius 19.4446px
      '.bubble, .message-bubble, .chat-message': {
        'font-size': '14px',
        'line-height': '22px',
        padding: '10px 16px',
        'border-radius': '19.4446px',
      },
      '::-webkit-scrollbar': { width: '6px', height: '6px' },
      '::-webkit-scrollbar-thumb': {
        background: 'var(--an-border)',
        'border-radius': 'var(--an-radius-pill)',
      },
    },
  }
}

function buildTraeShapeSpec(): DiyAppearanceSpec {
  return {
    version: 1,
    rules: {
      'button, [role="button"], .card, .panel': {
        'border-radius': TRAE_ORIGINAL_METRICS['trae.inspect-row.radius'],
      },
      '[data-az-el="session.item"], .session-item, .inspect-row': {
        gap: TRAE_ORIGINAL_METRICS['trae.inspect-row.gap'],
        padding: TRAE_ORIGINAL_METRICS['trae.inspect-row.padding'],
        'font-size': TRAE_ORIGINAL_METRICS['trae.inspect-row.font-size'],
        'border-radius': TRAE_ORIGINAL_METRICS['trae.inspect-row.radius'],
      },
      '[data-az-el="composer.frame"]': {
        padding: '8px 10px',
        'border-radius': 'var(--an-radius-sm)',
      },
    },
  }
}

function buildWorkbuddyShapeSpec(): DiyAppearanceSpec {
  return {
    version: 1,
    rules: {
      '[data-az-el="session.item"], .session-item, .panel-row': {
        gap: WORKBUDDY_ORIGINAL_METRICS['wb.panel.gap'],
        padding: WORKBUDDY_ORIGINAL_METRICS['wb.panel.padding'],
        'border-radius': WORKBUDDY_ORIGINAL_METRICS['wb.panel.radius'],
      },
      '[data-az-el="composer.frame"]': {
        'border-radius': WORKBUDDY_ORIGINAL_METRICS['wb.panel.radius'],
        padding: WORKBUDDY_ORIGINAL_METRICS['wb.panel.padding'],
      },
      button: { 'border-radius': WORKBUDDY_ORIGINAL_METRICS['wb.panel.radius'] },
    },
  }
}

function buildEvoxShapeSpec(): DiyAppearanceSpec {
  return {
    version: 1,
    rules: {
      '.root, .panel, [data-az-region]': {
        'border-radius': EVOX_ORIGINAL_METRICS['evox.root.radius'],
      },
      '[data-az-el="session.item"], .session-item': {
        padding: EVOX_ORIGINAL_METRICS['evox.sidebar.padding'],
        'border-radius': EVOX_ORIGINAL_METRICS['evox.root.radius'],
      },
      '[data-az-el="composer.frame"], .composer-card': {
        'border-radius': EVOX_ORIGINAL_METRICS['evox.composer.radius'],
        padding: EVOX_ORIGINAL_METRICS['evox.chat.padding'],
      },
      '.chat-list, [data-az-region="conversation"]': {
        gap: EVOX_ORIGINAL_METRICS['evox.chat.gap'],
      },
    },
  }
}

let cachedBuiltin: DiyPreset[] | null = null

export function listBuiltinDiyPresets(): DiyPreset[] {
  if (!cachedBuiltin) {
    cachedBuiltin = [
      {
        id: 'dsh-1to1',
        name: 'DSH 原版 1:1 造型（随壳主题）',
        group: 'builtin',
        description: '20px 输入外框、胶囊按钮、居中开始页等结构造型；颜色 100% 跟随壳当前主题',
        spec: normalizeDiyAppearance(buildDshShapeSpec()),
      },
      {
        id: 'workbuddy-default',
        name: 'WorkBuddy 造型（随壳主题）',
        group: 'builtin',
        spec: normalizeDiyAppearance(buildWorkbuddyShapeSpec()),
      },
      {
        id: 'trae-default',
        name: 'Trae 紧凑造型（随壳主题）',
        group: 'builtin',
        spec: normalizeDiyAppearance(buildTraeShapeSpec()),
      },
      {
        id: 'evox-default',
        name: 'EvoX 大圆角造型（随壳主题）',
        group: 'builtin',
        spec: normalizeDiyAppearance(buildEvoxShapeSpec()),
      },
      { id: 'shell-native', name: '壳默认外观（清除 DIY）', group: 'builtin', spec: null },
    ]
  }
  return cachedBuiltin
}

/* ── 用户自定义造型方案持久化（纯 localStorage，try/catch 容错） ── */
const CUSTOM_KEY = 'openaziya.diyAppearancePresets.v1'
const MAX_CUSTOM = 100

interface StoredCustom { id: string; name: string; spec: DiyAppearanceSpec | null }

function readStored(): StoredCustom[] {
  try {
    const raw = globalThis.localStorage?.getItem(CUSTOM_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string')
      .map((x) => ({ id: x.id, name: x.name, spec: normalizeDiyAppearance(x.spec) }))
  } catch { return [] }
}

function writeStored(list: StoredCustom[]): boolean {
  try {
    globalThis.localStorage?.setItem(CUSTOM_KEY, JSON.stringify(list))
    return true
  } catch { return false }
}

export function listCustomDiyPresets(): DiyPreset[] {
  return readStored().map((x) => ({ ...x, group: 'custom' as const }))
}

export function listAllDiyPresets(): DiyPreset[] {
  return [...listBuiltinDiyPresets(), ...listCustomDiyPresets()]
}

export function saveCustomDiyPreset(name: string, spec: unknown): { ok: boolean; preset?: DiyPreset; error?: string } {
  const cleanName = String(name || '').trim().slice(0, 80)
  if (!cleanName) return { ok: false, error: '方案名不能为空' }
  const normalized = normalizeDiyAppearance(spec)
  const list = readStored().filter((x) => x.name !== cleanName)
  const entry: StoredCustom = {
    id: `diy-${cleanName.replace(/[^\w一-龥-]+/g, '-').slice(0, 48)}-${list.length}`,
    name: cleanName,
    spec: normalized,
  }
  const next = [...list, entry].slice(-MAX_CUSTOM)
  if (!writeStored(next)) return { ok: false, error: '本地存储写入失败' }
  return { ok: true, preset: { ...entry, group: 'custom' } }
}

export function deleteCustomDiyPreset(id: string): boolean {
  const list = readStored()
  const next = list.filter((x) => x.id !== id)
  if (next.length === list.length) return false
  return writeStored(next)
}

export function parseDiyPresetJson(text: string): { ok: boolean; spec?: DiyAppearanceSpec | null; error?: string } {
  try {
    const parsed = JSON.parse(text)
    const spec = normalizeDiyAppearance(parsed && typeof parsed === 'object' && 'spec' in parsed ? (parsed as any).spec : parsed)
    return { ok: true, spec }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) }
  }
}
