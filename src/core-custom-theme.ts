/**
 * custom-theme.ts — 自定义皮肤的数据形状、取色与落色（扩展）
 * ============================================================================
 * 为什么单独一枚叶子：
 *   ① 主题 store（顶栏/设置下拉）、设置面板（拾色器/保存主题）、开机回放三方都要读同一份
 *      “用户存了哪些皮肤” —— 各写一份解析就是第二真相源；
 *   ② 它不 import store / Vue，避免 theme.ts 与 SettingsModal.vue 互相依赖。
 *
 * 颜色 token 对齐真实消费点（2026-10-20 现读）：
 *   --an-background 页面/画布底色 · --an-card 卡片/面板底色 · --an-header 顶栏底色
 *   --an-input 输入与次级底色 · --an-primary 主色 · --an-card-foreground 正文
 *   --an-muted-foreground 次要文字 · --an-border 边框 · --lite-node-default-bgcolor 节点底
 * ⚠ `--bg-color` 只被最外层 #app 读，改它看不到页面变化 —— 写页面底色时同步写它做兼容。
 */
import { readHydratedUserSetting, rememberHydratedUserSetting, pushUserSettingsKeyNow } from './core-user-settings.ts'
export interface CustomTheme {
  id: string
  name: string
  /** 基底皮肤：warm-paper / bolt-dark / auto 解析后的具体 id */
  base: string
  dark: boolean
  /** 推导出来的那一套 token（旧数据只有这一格，照旧能用） */
  colors: Record<string, string>
  /** 用户真正调的五个色位；有它就按档推导，colors 只是当前档的快照 */
  palette?: ThemePalette
  /** 分档细节覆盖（只覆盖用户单独调过的那几格） */
  overrides?: ThemeOverrides
}

/**
 * 拾色器可调的 token（顺序 = 面板上的显示顺序）。
 * 2026-10-20 用户点名「节点本体、节点里的参数控件、各个菜单也要统一调色」⇒
 * 把 ComfyUI 那一族同名 token（--comfy-input-bg / --comfy-menu-bg / --descrip-text …）
 * 一起纳进来：它们才是右栏参数面板、节点控件与弹层菜单真正吃的那几格。
 * 半透明的悬浮层（--content-bg / --interface-panel-*-surface）刻意不进名单：
 * 那是叠在底色上的透明层，涂成实色就把层级糊平了。
 */
export const THEME_COLOR_KEYS = [
  '--an-primary',
  '--an-background',
  '--an-card',
  '--an-header',
  '--an-input',
  '--an-card-foreground',
  '--an-muted-foreground',
  '--an-border',
  '--lite-node-default-bgcolor',
  '--comfy-menu-bg',
  '--comfy-menu-secondary-bg',
  '--comfy-input-bg',
  '--input-bg',
  '--an-code-bg',
  '--input-text',
  '--descrip-text',
] as const

export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number]

/** 调色板分组：4 个主色 + 强调色；组内细节勾选后才单独铺开 */
export interface ThemeColorGroup {
  key: string
  label: string
  desc: string
  /** 主拾色器代表的 token（默认取它的当前值） */
  main: ThemeColorKey
  /** 改主色时一起写的 token；勾「分别调色」后可逐个覆盖 */
  tokens: ThemeColorKey[]
}

export const THEME_COLOR_GROUPS: ThemeColorGroup[] = [
  {
    key: 'surface',
    label: '主背景（最大那块：白 / 黑）',
    desc: '应用壳与画布底色、卡片面板、顶栏、菜单底色',
    main: '--an-background',
    tokens: ['--an-background', '--an-card', '--an-header', '--comfy-menu-bg'],
  },
  {
    key: 'secondary',
    label: '次级底色（浅灰 / 深灰）',
    desc: '节点参数控件、输入框、代码块、弹层次级条、画布节点本体',
    main: '--an-input',
    tokens: ['--an-input', '--comfy-input-bg', '--comfy-menu-secondary-bg', '--an-code-bg', '--lite-node-default-bgcolor'],
  },
  {
    key: 'text',
    label: '主文字（黑 / 白）',
    desc: '正文与控件里的字；边框默认跟着它走，可展开单独调',
    main: '--an-card-foreground',
    tokens: ['--an-card-foreground', '--input-text', '--an-border'],
  },
  {
    key: 'muted',
    label: '副文字（灰）',
    desc: '说明文字、时间戳、占位符',
    main: '--an-muted-foreground',
    tokens: ['--an-muted-foreground', '--descrip-text'],
  },
  {
    key: 'accent',
    label: '强调色',
    desc: '按钮、链接、选中态的主色',
    main: '--an-primary',
    tokens: ['--an-primary'],
  },
]

/**
 * 调色板（用户意图）与明暗推导 —— 用户 2026-10-20 两轮定稿：**明档逐字用所选色**；
 * **暗档同色相、同饱和，只把明度降 20 个点**。原先那两张系数表（饱和 × 明度层级）把用户选的色
 * 洗成近白近灰 =「褪色」那一维，已整块删掉 —— 层级由用户所选色决定，要哪几格不一样就展开单独调（覆盖优先）。
 * 关掉自定义 = 完全不推导，回到 CSS 里的默认档。
 */
const THEME_PALETTE_KEYS = ['surface', 'secondary', 'text', 'muted', 'accent'] as const
export type ThemePaletteKey = (typeof THEME_PALETTE_KEYS)[number]
export type ThemePalette = Partial<Record<ThemePaletteKey, string>>
/** 分档细节覆盖：只覆盖用户真的单独调过的那几格，其余仍走推导（否则切档又糊成一团） */
export type ThemeOverrides = { light: Record<string, string>; dark: Record<string, string> }

/**
 * 色位 → token。
 * ⚠ 「主背景」这一格必须管到 `--an-background`：那才是屏上**最大**的一块（App.vue 的应用壳
 * 与画布都吃它）。2026-10-20 用户点的「改不动最大的那块」就是它当时被分到「次级」里去了。
 */
const PALETTE_TOKENS: Record<ThemePaletteKey, ThemeColorKey[]> = {
  surface: ['--an-background', '--an-card', '--an-header', '--comfy-menu-bg'],
  secondary: ['--an-input', '--lite-node-default-bgcolor', '--comfy-input-bg', '--input-bg', '--comfy-menu-secondary-bg', '--an-code-bg'],
  text: ['--an-card-foreground', '--input-text'],
  muted: ['--an-muted-foreground', '--descrip-text'],
  accent: ['--an-primary'],
}
/** 边框不占一个色位：它没有对应的拾色器，所以由「主文字」那一格出一枚淡版（见 BORDER_ALPHA） */
const BORDER_TOKEN: ThemeColorKey = '--an-border'
/**
 * 边框 = 该档正文色的淡版（α 取样式表默认档的量级：`--border-color: rgba(0,0,0,.10)` / 暗档 .10，
 * 但 1px 的线在半透明下太轻，这里给 .18 —— 与旧版「明档 L .86 / 暗档 L .28」的观感同级）。
 * 唯一没走「逐字」的一格：用户没为边框选过色，直接拿正文色当边框会把每个面板都描成黑边
 * （旧注释留着的这条判据仍然成立）。要精确控制就展开「主文字」那一组，边框有自己的拾色器。
 */
const BORDER_ALPHA = 0.18

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

/** #rgb / #rrggbb / rgb() → HSL（0..1）。认不出来回 null，调用方保留原值而不是猜一个 */
export function hexToHsl(input: string): { h: number; s: number; l: number } | null {
  const hex = toHexColor(input)
  if (!hex) return null
  const n = hex.slice(1)
  const r = parseInt(n.slice(0, 2), 16) / 255
  const g = parseInt(n.slice(2, 4), 16) / 255
  const b = parseInt(n.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (max === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return { h, s, l }
}

/** HSL → #RRGGBB */
function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 1) + 1) % 1
  const sat = clamp01(s)
  const lig = clamp01(l)
  const f = (n: number) => {
    const k = (n + hue * 12) % 12
    const a = sat * Math.min(lig, 1 - lig)
    return lig - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))
  }
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0')
  return ('#' + hex(f(0)) + hex(f(8)) + hex(f(4))).toUpperCase()
}

/** 暗档相对明档降多少明度（HSL 那条 0..1 的刻度上降 0.2，就是拾色器 100 格里降 20 格） */
const DARK_LIGHTNESS_DROP = 0.2

/**
 * 一枚所选色在指定档下的样子。
 * 明档**逐字不动**（用户 2026-10-20：「我里面调的色是什么颜色，就应该是什么颜色」）；
 * 暗档只改明度一档：色相与饱和一个字不动 —— 上一版动的是饱和度，所以他读到的"褪色"就是这一维。
 */
function slotColorFor(base: string, dark: boolean): string {
  const hex = toHexColor(base)
  if (!hex || !dark) return hex
  const hsl = hexToHsl(hex)
  if (!hsl) return hex
  return hslToHex(hsl.h, hsl.s, clamp01(hsl.l - DARK_LIGHTNESS_DROP))
}

/** 该档下边框那一格：正文色的淡版（半透明，理由见 BORDER_ALPHA 那段） */
function borderColorFor(base: string, dark: boolean): string {
  const v = slotColorFor(base, dark)
  return rgbaOf(v, BORDER_ALPHA) || v
}

/**
 * 推导整套 token = 色位 × 档 + 细节覆盖。
 * 没存色位（老数据只存了九个十六进制）⇒ 原样返回那九个：兼容，且不拿推导覆盖用户已存的值。
 */
export function deriveThemeColors(
  palette: ThemePalette | null | undefined,
  overrides: Partial<ThemeOverrides> | null | undefined,
  dark: boolean,
  fallbackColors?: Record<string, string> | null,
): Record<string, string> {
  const keys = THEME_PALETTE_KEYS.filter((k) => palette && palette[k])
  if (!keys.length) return { ...(fallbackColors || {}) }
  const out: Record<string, string> = {}
  for (const key of keys) {
    const base = (palette as ThemePalette)[key] as string
    for (const token of PALETTE_TOKENS[key]) out[token] = slotColorFor(base, dark)
  }
  if (palette?.text) out[BORDER_TOKEN] = borderColorFor(palette.text, dark)
  const mode = dark ? 'dark' : 'light'
  const ov = overrides?.[mode] || {}
  for (const [token, value] of Object.entries(ov)) {
    if (typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value.trim())) out[token] = value.trim()
  }
  return out
}

/** 反推色位：把「此刻屏幕上真的这九个色」折回五个色位（「从当前皮肤取色」用） */
export function paletteFromColors(colors: Record<string, string>): ThemePalette {
  const out: ThemePalette = {}
  for (const key of THEME_PALETTE_KEYS) {
    // 取该色位下**第一个有值**的格（老皮肤可能只存了其中几格）
    const v = PALETTE_TOKENS[key].map((t) => colors[t]).find(Boolean)
    if (v) out[key] = v
  }
  return out
}

/**
 * 一颗皮肤在指定档下该用哪套颜色。
 *   · 存了色位 ⇒ 按档推导（新皮肤本来就是这个模型）；
 *   · 老数据只存了九个十六进制 ⇒ **用它自己的档时原样**（不然用户存的粉色会被推成近白，
 *     等于我们擅自改了他的皮肤），只有切到另一档时才从它那套色反推出色位再推导。
 */
export function themeColorsFor(
  theme: Pick<CustomTheme, 'colors' | 'palette' | 'overrides' | 'dark'>,
  dark: boolean,
): Record<string, string> {
  if (theme.palette && Object.keys(theme.palette).length) {
    return deriveThemeColors(theme.palette, theme.overrides, dark, theme.colors)
  }
  // 老皮肤只存了当年那几格十六进制：先按它的色反推一遍（补上后来才纳管的节点参数控件、菜单那几格），
  // 再用它自己存的值覆盖回去 ⇒ 用户看得见的手感一字不变，但新 token 不再漏色。
  const derived = deriveThemeColors(paletteFromColors(theme.colors || {}), theme.overrides, dark, theme.colors)
  if (dark === !!theme.dark) return { ...derived, ...(theme.colors || {}) }
  return derived
}

/**
 * 内置配色（用户 2026-10-21：「我做了 3 个自定义的样式，帮我统一成默认配色 ——
 * 不再作为自定义样式，而是变成默认里面的选项」）
 * ============================================================================
 * 三枚色位逐字取自他调好的那三份（现读 settings/user-settings.json 的 customThemes），
 * 名字也留用他要的三个。存的是**明档**那一套色位，暗档仍走 slotColorFor（同色相、只降明度
 * 20 格）—— 与自定义皮肤同一条推导，不另造第二把尺。
 * 与自定义皮肤只差两条：① 定义在代码里（跟着仓库走，换机器就有）；② 不可删、编辑不写回它。
 */
export interface BuiltinSkin {
  id: string
  name: string
  /** 基底档：色位没纳管的那些 token 仍从它取 */
  base: string
  palette: ThemePalette
}

export const BUILTIN_SKINS: BuiltinSkin[] = [
  { id: 'skin-rose', name: '猛男粉', base: 'warm-paper', palette: { surface: '#FEBEBE', secondary: '#FEECEC', text: '#FE9595', muted: '#AE1919', accent: '#B54F4F' } },
  { id: 'skin-sky', name: '天空蓝', base: 'warm-paper', palette: { surface: '#BEE2FE', secondary: '#ECF7FE', text: '#2198F2', muted: '#002347', accent: '#85C0FF' } },
  { id: 'skin-mint', name: '清新绿', base: 'warm-paper', palette: { surface: '#E1FEF2', secondary: '#D6FFE9', text: '#00B35F', muted: '#2E682C', accent: '#03AA62' } },
]

export function findBuiltinSkin(id: string): BuiltinSkin | null {
  const s = String(id || '')
  return BUILTIN_SKINS.find((k) => k.id === s) || null
}

/** 一枚内置配色在该档下的整套 token（细节覆盖留给「临时调整」那一层，内置自己不带） */
export function builtinColorsFor(skin: BuiltinSkin, dark: boolean): Record<string, string> {
  return deriveThemeColors(skin.palette, null, dark)
}

/**
 * 这颗存下来的皮肤是否已被某枚内置收下 ⇒ 下拉里只留一份。
 * 判据取「同名 + 五个色位逐个相等」：只按名字会把他后来又调过的那颗藏掉（等于丢他的东西），
 * 只按色位会把「同色另取一名」的那颗藏掉（他要的其实是另一颗）。
 * 色位从 palette 取；老数据没有色位就从那九格十六进制反推（paletteFromColors 同一把尺）。
 */
export function builtinTwinOf(theme: Pick<CustomTheme, 'name' | 'colors' | 'palette'>): BuiltinSkin | null {
  const p: ThemePalette = theme.palette && Object.keys(theme.palette).length ? theme.palette : paletteFromColors(theme.colors || {})
  const hit = BUILTIN_SKINS.find((s) =>
    s.name === theme.name &&
    THEME_PALETTE_KEYS.every((k) => {
      const got = p[k] ? toHexColor(p[k] as string) : ''
      const want = s.palette[k] ? toHexColor(s.palette[k] as string) : ''
      return !!got && got === want
    }),
  )
  return hit || null
}

/** 设置文档里与自定义色有关的那几格（其余键原样带回，不许整份重写别人的东西） */
export interface CustomColorSettings {
  theme?: string
  customPalette?: ThemePalette
  customOverrides?: ThemeOverrides
  customColors?: Record<string, string>
}

/**
 * 切明暗档时把自定义色**重新推导**一遍并写回设置文档（返回推导结果；没开自定义回 null）。
 * 为什么必须在这一处做：顶栏那颗钮不经过设置面板，若只在设置面板里重算，
 * 用户从顶栏切明暗就会看到「我的颜色把明暗吃掉了」—— 这正是 2026-10-20 点的那条。
 */
export function syncCustomColorsForMode(dark: boolean): Record<string, string> | null {
  const doc = parseSettings()
  if (doc.theme !== 'custom') return null
  const colors = deriveThemeColors(
    doc.customPalette as ThemePalette | undefined,
    doc.customOverrides as ThemeOverrides | undefined,
    dark,
    doc.customColors as Record<string, string> | undefined,
  )
  // 已经是这一档的推导结果 ⇒ 不再写盘（applySavedTheme 一次启动会跑好几遍）
  if (JSON.stringify(colors) === JSON.stringify((doc.customColors as Record<string, string>) || {})) return colors
  const merged = { ...doc, customColors: colors }
  const raw = JSON.stringify(merged)
  rememberHydratedUserSetting(STORAGE_KEY, raw)
  try { localStorage.setItem(STORAGE_KEY, raw) } catch { /* 存储后端只读：内存镜像仍然生效 */ }
  pushUserSettingsKeyNow('alpha_settings_v1')
  return colors
}

/** 细节行的中文名（组内展开时显示；漏了就用 token 名本身） */
export const THEME_COLOR_LABELS: Record<string, string> = {
  '--an-card': '卡片 / 面板底色',
  '--an-header': '顶栏底色',
  '--an-background': '应用壳 / 画布底色',
  '--an-input': '输入框 / 次级底色',
  '--lite-node-default-bgcolor': '画布节点底色',
  '--comfy-menu-bg': '菜单底色',
  '--comfy-menu-secondary-bg': '菜单次级底色',
  '--comfy-input-bg': '节点参数控件底色',
  '--input-bg': '输入控件底色',
  '--an-code-bg': '代码块底色',
  '--an-card-foreground': '正文文字',
  '--input-text': '控件文字',
  '--an-border': '边框',
  '--an-muted-foreground': '次要文字 / 浅灰',
  '--descrip-text': '说明文字',
  '--an-primary': '强调色',
}

/**
 * 只在写/清两侧都认的别名（老组件仍读这些名字）
 * ============================================================================
 * 这一族不是「顺手多写几格」，是**同一枚色的两个名字**：定义侧本来就写成一串派生
 * （`--an-card: var(--card)`、`--bg-card: var(--card)`、`--an-background` 与 `--bg` 同值），
 * 而我们只写 `--an-*` 那一支 ⇒ 凡直接消费裸名的地方继续吃样式表里的默认值。
 * 2026-10-20 实拍的那一条就是这个形状：设置窗那扇的侧栏/内容之间的空带是
 * `.alpha-settings-dialog { background: var(--card, var(--an-card…)) }`，侧栏自己是 transparent，
 * 所以它露出来的是 `--card` = 亮档 `#ffffff` —— 用户把主背景调成粉色，唯独那一竖条不动。
 * 同一条路上还有 `.app-root: var(--bg)`、`.app-toolbar: var(--card)`、菜单 `.alpha-context-menu: var(--card)/var(--text)/var(--border-color)`。
 * 只收**不透明**的：`--content-hover-bg` / `--hover` / `--border-subtle` / `--an-bg-soft` 这些是半透明叠层，
 * 写成实色会把「悬停比静止深一层」那一维抹平，故意不收。
 */
const ALIASES: Record<string, string[]> = {
  '--an-background': ['--bg-color', '--base-background', '--bg'],
  '--an-card': ['--card', '--bg-card', '--interface-panel-bg'],
  '--an-header': ['--header-bg'],
  '--comfy-menu-bg': ['--an-popover'],
  '--an-card-foreground': ['--text', '--an-header-foreground', '--an-input-foreground'],
  '--an-muted-foreground': ['--text-muted'],
  '--an-border': ['--border-color', '--border'],
}

/**
 * 强调色派生层（半透明底 + 同色相提亮一档 + 裸名）
 * ============================================================================
 * 样式表里这些格子按 `rgba(45, 144, 137, α)` 写死了品牌青绿，所以我们写的
 * `--an-primary` 管不到它们 —— 2026-10-20 实拍：粉色皮肤上设置窗左侧「选中的分类」
 * 那一行还是青绿底，`.alpha-settings__category--active` 读的就是 --an-primary-bg。
 * α 逐个取样式表现值（--an-primary-tint 明档 .10 / 暗档 .14，这里折中 .12：
 * 只有开了自定义色才写，默认品牌档一个像素不动，不必为差 .04 再造一条明暗判据）。
 * 为什么不用 color-mix(in srgb, var(--an-primary) 10%, transparent) 直接改样式表
 * （那样连默认档都自洽、也不必写清成对）：hover 那一档会从 #36a89f 挪到别的数，
 * 而消费处的 `var(--x, 兜底字面量)` 与 R16 那本对账都按现值钉着 —— 为了不再造第二把
 * 尺子，宁可在这里按现值算一遍。
 */
const ACCENT_TINTS: Record<string, number> = {
  '--an-primary-bg': 0.10,
  '--an-primary-light': 0.15,
  '--an-primary-tint': 0.12,
  '--an-primary-glow': 0.4,
  '--an-primary-dark': 0.6,
}
/** 同色相提亮一档（样式表 hover = 品牌色 L 37% → 44%，差 +0.07） */
const ACCENT_RAISE: Record<string, number> = {
  '--an-primary-hover': 0.07,
  '--accent-hover': 0.07,
}
/** 与强调色同值的裸名（老组件仍在读 --accent；不透明，直接抄） */
const ACCENT_RAW = ['--accent']

function rgbaOf(hex: string, alpha: number): string {
  const n = toHexColor(hex).slice(1)
  if (n.length !== 6) return ''
  return `rgba(${parseInt(n.slice(0, 2), 16)}, ${parseInt(n.slice(2, 4), 16)}, ${parseInt(n.slice(4, 6), 16)}, ${alpha})`
}

const STORAGE_KEY = 'alpha_settings_v1'
const MAX_THEMES = 32

function parseSettings(): Record<string, unknown> {
  let raw: string | null = null
  try {
    raw = readHydratedUserSetting(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY)
  } catch {
    return {}
  }
  if (!raw) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** 归一化“用户存下来的皮肤”清单：坏档、重名、越界一律丢掉，不拿坏数据去改界面 */
export function sanitizeCustomThemes(input: unknown): CustomTheme[] {
  if (!Array.isArray(input)) return []
  const out: CustomTheme[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue
    const t = raw as Record<string, unknown>
    const id = String(t.id || '').trim()
    const name = String(t.name || '').trim()
    const base = String(t.base || '').trim()
    if (!id || !name || !base || seen.has(id)) continue
    const colors: Record<string, string> = {}
    if (t.colors && typeof t.colors === 'object' && !Array.isArray(t.colors)) {
      for (const [k, v] of Object.entries(t.colors as Record<string, unknown>)) {
        if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) colors[k] = v.trim()
      }
    }
    seen.add(id)
    const theme: CustomTheme = { id, name, base, dark: t.dark === true, colors }
    if (t.palette && typeof t.palette === 'object' && !Array.isArray(t.palette)) {
      const p: ThemePalette = {}
      for (const [k, v] of Object.entries(t.palette as Record<string, unknown>)) {
        if ((THEME_PALETTE_KEYS as readonly string[]).includes(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) (p as Record<string, string>)[k] = v.trim()
      }
      if (Object.keys(p).length) theme.palette = p
    }
    if (t.overrides && typeof t.overrides === 'object' && !Array.isArray(t.overrides)) {
      const o = t.overrides as Record<string, unknown>
      const pick = (side: unknown) => {
        const out: Record<string, string> = {}
        if (side && typeof side === 'object' && !Array.isArray(side)) {
          for (const [k, v] of Object.entries(side as Record<string, unknown>)) {
            if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) out[k] = v.trim()
          }
        }
        return out
      }
      theme.overrides = { light: pick(o.light), dark: pick(o.dark) }
    }
    out.push(theme)
    if (out.length >= MAX_THEMES) break
  }
  return out
}

/** 从本轮水合后的设置文档里取用户皮肤清单（localStorage 只是离线兜底） */
export function readCustomThemes(): CustomTheme[] {
  return sanitizeCustomThemes(parseSettings().customThemes)
}

export function findCustomTheme(id: string): CustomTheme | null {
  return readCustomThemes().find((t) => t.id === id) || null
}

/** 本次实际写过的 token —— 清的时候必须一一对应（存量里可能有旧 token） */
const appliedKeys = new Set<string>()

function rootEl(): HTMLElement | null {
  try {
    return typeof document !== 'undefined' ? document.documentElement : null
  } catch {
    return null
  }
}

/**
 * 皮肤要落在哪几个元素上
 * ============================================================================
 * `:root` 那一格不够：`src/node-editor/alpha-design-tokens.css` 把同名 token（--bg /
 * --bg-color / --comfy-menu-bg / --input-bg / --border-color / --accent …）**在
 * `.node-editor-shell` 上重新声明了一遍**（暗档一整块 + 亮档那一整块），而层叠比的是
 * 「同一个元素上的声明」—— 继承只在自家没写时才生效 ⇒ :root 的内联色传不进画布那一层。
 * 2026-10-20 实拍的形状就是：设置窗已经是皮肤色，画布那一大块还停在默认灰 #f2f2f7。
 * 写在壳的内联 style 上能压过它自己那份样式表，又不动那个文件（它有别的会话在改）。
 */
const SCOPE_SELECTOR = '.node-editor-shell'

function scopeEls(): HTMLElement[] {
  const out: HTMLElement[] = []
  const root = rootEl()
  if (root) out.push(root)
  try {
    for (const el of Array.from(document.querySelectorAll(SCOPE_SELECTOR))) {
      if (el !== root) out.push(el as HTMLElement)
    }
  } catch {
    /* 不在浏览器里：只有 :root（或什么都没有） */
  }
  return out
}

/** 强调色派生出来的那一族（半透明底 / 提亮档 / 裸名），值由强调色现算 */
function accentLayers(accent: string): Array<[string, string]> {
  const hex = toHexColor(accent)
  if (!hex) return []
  const out: Array<[string, string]> = []
  for (const [k, a] of Object.entries(ACCENT_TINTS)) {
    const v = rgbaOf(hex, a)
    if (v) out.push([k, v])
  }
  const hsl = hexToHsl(hex)
  if (hsl) {
    for (const [k, dl] of Object.entries(ACCENT_RAISE)) {
      out.push([k, hslToHex(hsl.h, hsl.s, clamp01(hsl.l + dl))])
    }
  }
  for (const k of ACCENT_RAW) out.push([k, hex])
  return out
}

/** 把一组颜色写到 :root 与画布那一层：拾色器实时生效与“套用已存皮肤”共用这一条 */
export function applyThemeColors(colors: Record<string, string> | null | undefined): void {
  if (!colors) return
  const props = new Map<string, string>()
  for (const [key, value] of Object.entries(colors)) {
    const v = String(value || '').trim()
    if (!v) continue
    props.set(key, v)
    for (const alias of ALIASES[key] || []) props.set(alias, v)
    if (key === '--an-primary') for (const [k, v2] of accentLayers(v)) props.set(k, v2)
  }
  if (!props.size) return
  const els = scopeEls()
  if (!els.length) return
  for (const el of els) for (const [k, v] of props) el.style.setProperty(k, v)
  for (const k of props.keys()) appliedKeys.add(k)
}

/** 固定清一遍可调 token + 本次写过的一切（含旧 token / 别名 / 强调色派生层），:root 与画布壳两层一起 */
export function clearThemeColors(): void {
  const keys = new Set<string>([...THEME_COLOR_KEYS])
  for (const aliases of Object.values(ALIASES)) for (const k of aliases) keys.add(k)
  for (const k of Object.keys(ACCENT_TINTS)) keys.add(k)
  for (const k of Object.keys(ACCENT_RAISE)) keys.add(k)
  for (const k of ACCENT_RAW) keys.add(k)
  for (const k of appliedKeys) keys.add(k)
  appliedKeys.clear()
  for (const el of scopeEls()) for (const k of keys) el.style.removeProperty(k)
}

/**
 * 把 rgb()/rgba()/#rgb 统一成 #rrggbb（input[type=color] 只认这一种）。
 * 取不到或解析不了就返回空串，由调用方保留原值 —— 不拿黑色冒充“读到的颜色”。
 */
export function toHexColor(value: string): string {
  const v = String(value || '').trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toUpperCase()
  if (/^#[0-9a-f]{3}$/i.test(v)) return ('#' + v.slice(1).split('').map((c) => c + c).join('')).toUpperCase()
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(v)
  if (!m) return ''
  const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')
  return ('#' + hex(m[1]) + hex(m[2]) + hex(m[3])).toUpperCase()
}

/** 当前皮肤实际算出来的颜色（用于“从当前皮肤取色”与首次开启覆盖层时对齐） */
export function currentThemeColors(): Record<string, string> {
  const root = rootEl()
  const out: Record<string, string> = {}
  if (!root) return out
  let cs: CSSStyleDeclaration | null = null
  try {
    cs = getComputedStyle(root)
  } catch {
    return out
  }
  for (const key of THEME_COLOR_KEYS) {
    const raw = cs.getPropertyValue(key).trim()
    const hex = toHexColor(raw)
    if (hex) out[key] = hex
  }
  return out
}

/** 导出/导入共用的文件形状（版本 1；以后加字段只增不改） */
export interface ThemeFileV1 {
  schema: 'openaziya.theme'
  version: 1
  name: string
  base: string
  dark: boolean
  colors: Record<string, string>
  palette?: ThemePalette
  overrides?: ThemeOverrides
}

export function buildThemeFile(theme: Pick<CustomTheme, 'name' | 'base' | 'dark' | 'colors' | 'palette' | 'overrides'>): string {
  const doc: ThemeFileV1 = {
    schema: 'openaziya.theme',
    version: 1,
    name: String(theme.name || '').trim() || '未命名皮肤',
    base: String(theme.base || 'warm-paper'),
    dark: theme.dark === true,
    colors: { ...theme.colors },
  }
  // 带上色位，导出的皮肤换档才有明暗分别；只带 colors 的老文件仍能用（走 fallbackColors）
  if (theme.palette && Object.keys(theme.palette).length) doc.palette = { ...theme.palette }
  if (theme.overrides) doc.overrides = { light: { ...theme.overrides.light }, dark: { ...theme.overrides.dark } }
  return JSON.stringify(doc, null, 2)
}

export type ParsedThemeFile = { ok: true; theme: Omit<CustomTheme, 'id'> } | { ok: false; error: string }

/**
 * 解析用户选中的主题文件。只认“颜色表 + 基底”这一层：
 * 没写 schema 也收（手改的 json 常见），但 name/colors 必须说得出，坏档不拿来改界面。
 */
export function parseThemeFile(text: string): ParsedThemeFile {
  let raw: unknown
  try {
    raw = JSON.parse(String(text || ''))
  } catch {
    return { ok: false, error: '不是合法的 JSON 文件' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '文件内容不是主题对象' }
  const doc = raw as Record<string, unknown>
  const src = (doc.theme && typeof doc.theme === 'object' && !Array.isArray(doc.theme))
    ? doc.theme as Record<string, unknown>
    : doc
  const colorsIn = src.colors
  if (!colorsIn || typeof colorsIn !== 'object' || Array.isArray(colorsIn)) {
    return { ok: false, error: '文件里没有 colors 颜色表' }
  }
  const colors: Record<string, string> = {}
  for (const [k, v] of Object.entries(colorsIn as Record<string, unknown>)) {
    if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) colors[k] = v.trim()
  }
  if (!Object.keys(colors).length) return { ok: false, error: '颜色表为空（没有可用的 #RRGGBB 颜色）' }
  const base = String(src.base || 'warm-paper').trim() || 'warm-paper'
  const theme: Omit<CustomTheme, 'id'> = {
    name: String(src.name || '').trim() || '导入的皮肤',
    base,
    dark: src.dark === true,
    colors,
  }
  if (src.palette && typeof src.palette === 'object' && !Array.isArray(src.palette)) {
    const p: ThemePalette = {}
    for (const [k, v] of Object.entries(src.palette as Record<string, unknown>)) {
      if ((THEME_PALETTE_KEYS as readonly string[]).includes(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) (p as Record<string, string>)[k] = v.trim()
    }
    if (Object.keys(p).length) theme.palette = p
  }
  if (src.overrides && typeof src.overrides === 'object' && !Array.isArray(src.overrides)) {
    const o = src.overrides as Record<string, unknown>
    const pick = (side: unknown) => {
      const out: Record<string, string> = {}
      if (side && typeof side === 'object' && !Array.isArray(side)) {
        for (const [k, v] of Object.entries(side as Record<string, unknown>)) {
          if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim())) out[k] = v.trim()
        }
      }
      return out
    }
    theme.overrides = { light: pick(o.light), dark: pick(o.dark) }
  }
  return { ok: true, theme }
}

/** 导入时重名不覆盖：自动加「(导入)」「(2)」后缀 */
export function uniqueThemeName(name: string, existing: readonly string[]): string {
  const base = String(name || '').trim() || '导入的皮肤'
  const used = new Set(existing)
  if (!used.has(base)) return base
  let candidate = `${base} (导入)`
  for (let i = 2; used.has(candidate); i++) candidate = `${base} (${i})`
  return candidate
}
