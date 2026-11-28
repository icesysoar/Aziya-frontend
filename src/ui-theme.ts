import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
// (Phase H): 皮肤键上盘
import {
  pushUserSettingsKeyNow,
  readHydratedUserSetting,
  rememberHydratedUserSetting,
  forgetHydratedUserSetting,
  clearHydratedUserSettings,
} from './core-user-settings.ts'
import { clearCanvasTokens } from '../node-packages/common/canvas-tokens.ts'
import {
  type CustomTheme,
  readCustomThemes,
  sanitizeCustomThemes,
  applyThemeColors,
  clearThemeColors,
  syncCustomColorsForMode,
  themeColorsFor,
  BUILTIN_SKINS,
  findBuiltinSkin,
  builtinColorsFor,
  builtinTwinOf,
} from './core-custom-theme.ts'
export interface ThemeMeta {
  id: string
  name: string
  mode: string
  bg: string
  dark: boolean
}

/**
 * 主题清单（2026-09-22 收敛）：alpha-theme/alpha-design-tokens 的 CSS 层面对
 * 原 12 套皮肤只渲染两种实际效果 —— 默认暗色一组 + 11 个浅色 id 共享同一组
 * 浅色变量（同一选择器组），下拉 13 项实际只有明/暗两种视觉。按产品本意
 * （App.vue 已有明暗双态切换按钮）收敛为 3 项；废弃 id 在 store 初始化时
 * 自动迁移：dark→bolt-dark，其余（light/paper/midnight/... ）→ DEFAULT 明档。
 *
 * 2026-10-21 用户：「统一用 3 个字来显示配色」⇒ 明调/暗调 换成 暖纸白 / 曜石黑。
 * ⚠ 只改屏上那一格（name），**id 一个字不动**：id 存在 hana-theme 与每颗自定义皮肤的
 * base 里，改 id 就是洗他的运行数据，而且启动内联脚本那段按 id 判明暗（boot-guard 锁）。
 * 第三档「跟随系统」不是配色是一档模式，不参与三字命名。
 */
export const THEMES: ThemeMeta[] = [
  { id: 'auto', name: '跟随系统', mode: 'Auto', bg: 'linear-gradient(135deg,#0A0A0B 0 50%,#111113 50% 100%)', dark: false },
  { id: 'warm-paper', name: '暖纸白', mode: '浅色', bg: '#F5EFE4', dark: false },
  { id: 'bolt-dark', name: '曜石黑', mode: '深色', bg: '#0A0A0B', dark: true },
]

/** 对齐原版：默认明档那一套（暖纸白） */
export const DEFAULT_THEME = 'warm-paper'

/** 深色皮肤强制关闭纸质纹理（原版 paperTextureBlockedThemeIds） */
const PAPER_BLOCKED = new Set(['midnight', 'midnight-contrast', 'bolt-dark'])

/** 深色皮肤 id（不在此表 = 明调，驱动 .light-theme 类同步） */
const DARK_THEME_IDS = new Set(['midnight', 'midnight-contrast', 'bolt-dark', 'dark'])

/**
 * 「此刻这一档是不是深色」的唯一读法。
 * 为什么要把这张私有的表开一个口：白板网址卡里的推文嵌入要按深浅换主题参数
 * （参照物现读 app.js 偏移 1956980：`document.body.hasClass("theme-dark")` 决定 `theme=dark|light`），
 * 而**在别处再列一遍深色 id 就是第二份判据** —— 加一档皮肤时必然有一处漏掉。
 */
export function isDarkThemeId(id: string): boolean {
  return DARK_THEME_IDS.has(String(id || ''))
}

const LS_KEY = 'hana-theme' // 与原版 storageKey 一致，便于迁移

function readStored(): string {
  // 水合值优先：它是盘上（settings/user-settings.json）本轮开机读到的真相；
  // localStorage 可能是上一轮没写进去的旧值（写失败是静默的）。
  const hydrated = readHydratedUserSetting(LS_KEY)
  if (hydrated !== null) return hydrated
  try {
    return localStorage.getItem(LS_KEY) || ''
  } catch {
    return ''
  }
}

function isKnown(id: string): boolean {
  return THEMES.some((t) => t.id === id) || !!findBuiltinSkin(id)
}

function resolve(id: string): string {
  if (id === 'auto') {
    const prefersDark =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : false
    return prefersDark ? 'bolt-dark' : 'warm-paper'
  }
  return id
}

/**
 * nodes-66: 归一化任意已存 id → 具体皮肤 id (auto 解析 + 旧值 dark→bolt-dark、light/paper→明档)。
 * 2026-10-21 内置配色加在这一处：skin-* 不是 CSS 里的一档，它 = **基底那一档 + 一套色位**，
 * 所以 DOM 那一层永远落在它的 base 上（色位由 applyThemeColors 内联覆盖，两条口共用同一条判据）。
 */
export function resolveTheme(id: string): string {
  const sk = findBuiltinSkin(id)
  if (sk) return resolveTheme(sk.base)
  if (id === 'dark') return 'bolt-dark'
  if (id === 'light' || id === 'paper') return 'warm-paper'
  return resolve(id)
}

/** nodes-66: 主题 DOM 唯一写入源 —— data-theme + 明暗类 + 纸质纹理开关一次同步 */
export function applyThemeToDom(concrete: string): void {
  const root = document.documentElement
  root.setAttribute('data-theme', concrete)
  root.classList.toggle('light-theme', !DARK_THEME_IDS.has(concrete))
  root.classList.toggle('paper-theme', concrete === 'paper')
  root.classList.toggle('no-paper-texture', PAPER_BLOCKED.has(concrete))
  clearCanvasTokens()
  syncShellTheme(!DARK_THEME_IDS.has(concrete) ? 'light' : 'dark')
}

/** 只刷新壳的原生标题栏配色（自定义色改了 --an-header 时用；不碰 data-theme） */
export function refreshShellTheme(): void {
  let id = ''
  try { id = document.documentElement.getAttribute('data-theme') || '' } catch { /* 非浏览器 */ }
  syncShellTheme(isDarkThemeId(id) ? 'dark' : 'light')
}

/**
 * 壳的**原生边框/标题栏**跟着皮肤走（用户 2026-10-08：独立设置窗内容换成明调浅色，
 * 标题栏却还是暗的 —— 上下不一致；接着又点「顶部配色跟我们原来的不符合」）。
 * Windows 上原生标题栏不能直接染色，能染的是 Electron 的 `titleBarOverlay`（配合
 * `titleBarStyle:'hidden'`：条带由我们画、那三颗按钮仍由系统画）。
 * ★ 颜色**不在主进程抄一份**：这里现读 `:root` 上那两个随皮肤换档的变量，量到什么报什么 ——
 *   色表的真相源始终是 CSS 那一处（`--an-header` / `--an-header-foreground`），
 *   主进程里写死一个 hex 就是第二份真相，早晚跟皮肤对不上。
 * 非 Electron（浏览器里跑）没有这一层 ⇒ 可选链，不报错也不假装做了。
 */
/**
 * 切色的「读计算值 + 报给壳」推到下一帧再干
 * ============================================================================
 * 2026-10-21 用户报「统一后切换颜色卡卡的」，实测根因：`getComputedStyle(root)` 会**同步**
 * 冲掉待处理的样式失效 —— 一次切色里 `applyThemeToDom` 与 `refreshShellTheme` 各读一遍，
 * 等于把整棵树（实测 1.6 万节点）的样式重算付了两三遍，每遍 ~430ms，全压在点击处理里。
 * 改成：所有变量先写完，下一帧再读一遍、报一次。读数口径不变（仍然是"量到什么报什么"），
 * 只是不再在一次交互里反复量。
 */
let shellSyncMode: 'light' | 'dark' | null = null
let shellSyncScheduled = false

function flushShellTheme(): void {
  shellSyncScheduled = false
  const mode = shellSyncMode || 'light'
  shellSyncMode = null
  const cs = getComputedStyle(document.documentElement)
  const w = window as unknown as {
    electron?: { setWindowTheme?: (p: Record<string, string>) => void }
  }
  w.electron?.setWindowTheme?.({
    mode,
    bg: cs.getPropertyValue('--an-header').trim() || (mode === 'dark' ? '#1f1f21' : '#ffffff'),
    fg: cs.getPropertyValue('--an-header-foreground').trim() || (mode === 'dark' ? '#ffffff' : '#1f1f21'),
    // 带子多高 = 系统那三颗按钮多大（用户 2026-10-08：按钮挤、比例小）。
    // 同一个变量两处用：CSS 画这条，壳按它给 overlay 定高 —— 不在主进程再写一个 48。
    h: cs.getPropertyValue('--popbar-h').trim() || '40px',
  })
}

export function syncShellTheme(mode: 'light' | 'dark'): void {
  shellSyncMode = mode
  if (shellSyncScheduled) return
  shellSyncScheduled = true
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flushShellTheme)
  else setTimeout(flushShellTheme, 0)
}

export function readStoredTheme(): string {
  return readStored()
}

export function persistTheme(id: string): void {
  // 内存镜像先写：localStorage 写失败（存储后端只读/配额）时，本会话与紧随其后的刷新
  // 仍以用户刚点的这一档为准；下一次开机再由水合从盘上取。
  rememberHydratedUserSetting(LS_KEY, id)
  try {
    localStorage.setItem(LS_KEY, id)
  } catch {
    /* ignore */
  }
  // (Phase H): 皮肤真相源上盘（settings/user-settings.json），localStorage 降兜底。
  // 2026-10-20：主题改用立即上推 —— 防抖窗口内刷新会让开机水合把用户刚点的档覆盖回旧值。
  pushUserSettingsKeyNow('hana-theme')
}

export const useThemeStore = defineStore('theme', () => {
  /** 用户存下来的皮肤（存在 alpha_settings_v1.customThemes，经设置中枢同步上盘） */
  const customThemes = ref<CustomTheme[]>(readCustomThemes())
  const customOf = (id: string): CustomTheme | null => customThemes.value.find((t) => t.id === id) || null

  const stored = readStored()
  // 兼容旧值（light/dark/system 等）→ 映射到具体皮肤；用户自定义皮肤的 id 原样保留
  let initial = stored
  if (!customOf(initial) && !isKnown(initial)) {
    if (initial === 'dark') initial = 'bolt-dark'
    else initial = DEFAULT_THEME
  }
  const current = ref<string>(initial)

  /**
   * 下拉里可选的皮肤 = 三档基底 + 内置配色 + 用户存的皮肤（ComfyUI 式：存完就能选）。
   * 2026-10-21：内置配色摆在基底之后、自定义之前 —— 用户那三枚升上来之后不再算「自定义」。
   * 与内置同名又同色的那颗自定义皮肤不在这里出现第二次（builtinTwinOf：判据在叶子那一处，
   * 盘上他的数据一个字不动，色位一旦调得不一样就自己回到下拉里）。
   */
  const allThemes = computed<ThemeMeta[]>(() => [
    ...THEMES,
    ...BUILTIN_SKINS.map((s) => {
      const dark = isDarkThemeId(resolveTheme(s.base))
      return {
        id: s.id,
        name: s.name,
        mode: dark ? '深色' : '浅色',
        bg: builtinColorsFor(s, dark)['--an-background'] || (dark ? '#0A0A0B' : '#F5EFE4'),
        dark,
      }
    }),
    ...customThemes.value
      .filter((t) => !builtinTwinOf(t))
      .map((t) => ({
        id: t.id,
        name: t.name,
        mode: t.dark ? '自定义 · 深色' : '自定义 · 浅色',
        bg: t.colors['--an-background'] || (t.dark ? '#0A0A0B' : '#F5EFE4'),
        dark: t.dark,
      })),
  ])

  /** 这颗 id 是不是一枚「配色」（用户存的或内置的）；是就交回它挂的基底 */
  function skinBaseOf(id: string): string | null {
    const ct = customOf(id)
    if (ct) return ct.base
    const sk = findBuiltinSkin(id)
    return sk ? sk.base : null
  }
  /** 那一枚配色在该档下该落的整套 token（存好的那颗按档推导，内置的同一把尺） */
  function skinColorsOf(id: string, dark: boolean): Record<string, string> | null {
    const ct = customOf(id)
    if (ct) return themeColorsFor(ct, dark)
    const sk = findBuiltinSkin(id)
    return sk ? builtinColorsFor(sk, dark) : null
  }

  function apply(): void {
    const base = skinBaseOf(current.value)
    const concrete = resolveTheme(base || current.value)
    const colors = base ? skinColorsOf(current.value, isDarkThemeId(concrete)) : null
    // 先落色、再回放 DOM：applyThemeToDom 会把 --an-header 的计算值同步给原生标题栏，
    // 顺序反了标题栏读到的还是上一档（切换到自定义皮肤时看得最明显）。
    if (colors) applyThemeColors(colors)
    applyThemeToDom(concrete)
  }

  function setTheme(id: string): void {
    if (skinBaseOf(id)) {
      current.value = id
      persistTheme(id)
      apply()
      return
    }
    if (!isKnown(id)) return
    const wasDark = isDark(current.value)
    current.value = id
    persistTheme(id)
    const concrete = resolveTheme(id)
    const nowDark = isDarkThemeId(concrete)
    // 开着自定义色切明暗 = 在用户那套色上重新推导一档（不这么做，自定义色会把明暗吃掉）
    const derived = wasDark !== nowDark ? syncCustomColorsForMode(nowDark) : null
    if (!derived) clearThemeColors()
    applyThemeToDom(concrete)
    if (derived) applyThemeColors(derived)
  }

  /** 设置面板保存/删除用户皮肤后同步进来（不落盘，落盘由 saveSettings 负责） */
  function setCustomThemes(list: CustomTheme[]): void {
    customThemes.value = sanitizeCustomThemes(list)
    if (!customOf(current.value) && !isKnown(current.value)) {
      current.value = DEFAULT_THEME
      apply()
    }
  }

  /** 当前档实际是不是深色（自定义/内置配色按它的基底判；顶栏图标与切换按钮共用这一处） */
  function isDark(id: string = current.value): boolean {
    return isDarkThemeId(resolveTheme(skinBaseOf(id) || id))
  }

  // 跟随系统时，系统主题变化自动刷新
  if (typeof window !== 'undefined' && window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (current.value === 'auto') apply()
    })
  }

  apply()
  return { THEMES, allThemes, customThemes, current, setTheme, setCustomThemes, isDark, apply }
})

/**
 * 两扇窗共用一份设置 ⇒ 另一扇改了皮肤/字号，这一扇必须跟着回放
 * （用户 2026-10-08：设置窗里换了主题，应用壳那边不动）。
 * `storage` 事件按规范**只在同源的其他文档**里触发，正是这件事要的那一条通道 ——
 * 所以不另起 BroadcastChannel / IPC 广播（同一件事两处机制，迟早一边通一边不通）。
 * `e.key === null`（对方 clear()）也回放：那等于"设置没了"，不接就是拿旧皮肤继续显示。
 *
 * 2026-10-20：回放 DOM 之外还要把 `store.current` 同步成盘上那一档 ——
 * 只回放 DOM 会让顶栏按钮仍按旧档判断，用户点一下等于又设回原档（表现为"切换后没变化"）。
 * 这里只同步、不再 persist/push，避免把另一扇窗刚写的值又推一遍。
 */
export function startThemeSync(replay: () => void): void {
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === LS_KEY || e.key === 'alpha_settings_v1') {
      // 另一扇窗刚写的那一档就是新的真相：先把内存镜像对齐，readStored 才不会再压回旧值
      if (e.key === null) clearHydratedUserSettings()
      else if (e.newValue === null) forgetHydratedUserSetting(e.key)
      else rememberHydratedUserSetting(e.key, e.newValue)
      try {
        const store = useThemeStore()
        // 另一扇窗可能刚存/删了皮肤：先把清单与要用的颜色对齐
        store.setCustomThemes(readCustomThemes())
        const stored = readStored()
        store.current = store.customThemes.some((t) => t.id === stored)
          ? stored
          : (isKnown(stored) ? stored : DEFAULT_THEME)
      } catch { /* pinia 尚未激活（极早期 / 单测） */ }
      // 颜色由同一个 replay 决定：它既认「存下来的皮肤」，也认临时颜色覆盖层。
      // 这里若再 clearThemeColors()，就会把另一扇窗正在调的覆盖层擦掉（2026-10-20 实测：
      // 设置窗调色后主窗必须重启才变，正是这一步把刚写的颜色清掉了）。
      replay()
      try { useThemeStore().apply() } catch { /* 同上 */ }
    }
  })
}
