// @ts-nocheck
// i18n.ts — i18n 装配口（installI18n/t/setLocale/useI18n 单点）
/**
 * i18n/index.js — 轻量 i18n 框架 (PF1)
 * ----------------------------------------------------------------------------
 * 不依赖 vue-i18n, 保持可零配置运行; 提供 t(key)/setLocale(),
 * 配合 src/i18n/locale-zh-cn.ts + locale-en-us.ts 文案, 由 main.ts 全局注册 $t 到 Vue 原型,
 * SettingsModal 提供语言切换 (PF4).
 */
import { ref, computed, reactive } from 'vue'
import zhCN from './ui-locale-zh-cn.ts'
import enUS from './ui-locale-en-us.ts'
// (Phase H): 语言切换同步上盘（localStorage 降为离线兜底缓存）
import { pushUserSettingsKey } from './core-user-settings.ts'
const STORAGE_KEY = 'alpha_locale_v1'
const SUPPORTED = ['zh-CN', 'en-US']
const messages = { 'zh-CN': zhCN, 'en-US': enUS }

/** 设置页存的是简写 zh/en，i18n 内部用 zh-CN/en-US；统一在此归一（认不出返回空） */
function normalizeLocale(loc) {
  const s = String(loc || '').trim().toLowerCase()
  if (s === 'zh' || s === 'zh-cn' || s === 'zh_cn') return 'zh-CN'
  if (s === 'en' || s === 'en-us' || s === 'en_us') return 'en-US'
  return ''
}

function loadInitial() {
  try {
    const saved = normalizeLocale(localStorage.getItem(STORAGE_KEY))
    if (saved && SUPPORTED.includes(saved)) return saved
  } catch (_) { /* SSR / 无 localStorage 降级 */ }
  // 用户 2026-12-17 定调：壳默认中文（不再按浏览器语言自动切英文；要英文可在设置里手动切）
  return 'zh-CN'
}

const _locale = ref(loadInitial())

/**
 * 翻译: 支持点号路径 (a.b.c) + 兜底 key
 */
export function t(key, params?) {
  const bag = messages[_locale.value] || messages['zh-CN'] || {}
  const parts = String(key).split('.')
  let cur = bag
  for (const p of parts) {
    if (cur && Object.prototype.hasOwnProperty.call(cur, p)) cur = cur[p]
    else return key
  }
  if (typeof cur === 'string' && params) {
    return cur.replace(/\{(\w+)\}/g, (_, k) => (k in params ? String(params[k]) : `{${k}}`))
  }
  return cur
}

export function setLocale(loc) {
  const next = normalizeLocale(loc)
  if (next && SUPPORTED.includes(next)) {
    _locale.value = next
    try { localStorage.setItem(STORAGE_KEY, next) } catch (_) { /* ignore */ }
    pushUserSettingsKey('alpha_locale_v1')
  }
}

/** : 设置水合覆写 localStorage 后重放初值（模块求值期取的是水合前旧值） */
export function reloadLocale() {
  _locale.value = loadInitial()
}

/**
 * 全局注册: main.ts 调 installI18n(app) 把 $t 挂到 Vue 原型 + provide.
 * 模板内可用 {{ $t('key') }} 与组件内 const { t } = useI18n().
 */
export function installI18n(app) {
  app.config.globalProperties.$t = t
  app.config.globalProperties.$locale = _locale
  app.provide('i18n', { t, locale: _locale, setLocale })
}

export function getLocale() {
  return _locale.value
}

export function useI18n() {
  return { t, locale: _locale, setLocale }
}
