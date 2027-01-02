// core-diy-parts.ts — 通用「零件换装」内核（面向所有节点，零业务专属判断）
// 职责：
//   · 按 DOM 标签/role/class 特征把任意节点界面里的元素归为 8 类通用零件（按钮/输入框/卡片/文字/标签/图标/行/容器）；
//   · 提供纯壳 --an-* token 的色板（中文语义名，界面只出色块不让用户背 token）；
//   · 每类零件的内置「皮肤」= 一组纯造型声明（颜色只写 var(--an-*)），一键套用即换整套零件样式；
//   · 用户可把任意调好的一组声明存为「我的零件皮肤」，跨零件、跨节点复用（localStorage 持久化）；
//   · 通用整块面板造型套装（圆润/极简/硬核/胶囊），与具体业务无关。

import { normalizeDiyAppearance, scopeDiySelectorBranch, type DiyAppearanceSpec } from './core-diy-appearance.ts'

export type DiyPartKind = 'button' | 'input' | 'card' | 'text' | 'tag' | 'icon' | 'row' | 'box'

export const PART_KIND_LABEL: Record<DiyPartKind, string> = {
  button: '按钮',
  input: '输入框',
  card: '卡片区块',
  text: '文字',
  tag: '标签徽标',
  icon: '图标',
  row: '列表行',
  box: '区域容器',
}

const STATE_CLASSES = new Set([
  'is-active', 'active', 'is-selected', 'selected', 'is-open', 'open', 'is-hover', 'hover',
  'is-focus', 'focus', 'is-dragging', 'dragging', 'is-disabled', 'disabled', 'is-collapsed', 'collapsed',
  'is-complete', 'is-running', 'is-dropping', 'is-drop',
])

function stableClasses(el: Element): string[] {
  return Array.from(el.classList || [])
    .map((c) => String(c).trim())
    .filter((c) => /^[a-zA-Z_-][a-zA-Z0-9_-]{0,48}$/.test(c) && !STATE_CLASSES.has(c) && !c.startsWith('v-'))
    .slice(0, 2)
}

/** 零件分类：先按明确语义（标签/role），再按类名特征，最后按文本/结构启发，全部通用规则 */
export function detectPartKind(el: Element | null): DiyPartKind {
  if (!el || !el.tagName) return 'box'
  const tag = el.tagName.toLowerCase()
  const role = String(el.getAttribute('role') || '').toLowerCase()
  const cls = stableClasses(el).join(' ').toLowerCase() + ' ' + String(el.className || '').toLowerCase()

  if (tag === 'input' || tag === 'textarea' || tag === 'select' || role === 'textbox' || el.getAttribute('contenteditable') === 'true') return 'input'
  if (tag === 'button' || role === 'button' || /(?:^|[\s_-])(btn|button)(?:[\s_-]|$)/.test(cls)) return 'button'
  if (tag === 'svg' || tag === 'img' || tag === 'path' || role === 'img' || /icon|glyph/.test(cls)) return 'icon'
  if (/^h[1-6]$/.test(tag)) return 'text'
  if (/badge|tag|chip|pill/.test(cls) && tag !== 'section') return 'tag'
  if (tag === 'li' || role === 'listitem' || /(?:^|[\s_-])(row|item|list-row|session-item)(?:[\s_-]|$)/.test(cls)) return 'row'
  if (tag === 'section' || tag === 'article' || tag === 'fieldset' || /card|panel|frame|box|block/.test(cls)) return 'card'
  if (tag === 'span' || tag === 'p' || tag === 'label' || tag === 'strong' || tag === 'em' || tag === 'small' || tag === 'a') {
    return (el.textContent || '').trim().length <= 8 && tag === 'span' ? 'tag' : 'text'
  }
  return 'box'
}

/** 人类可读零件名：按钮「发送」、文字「对话」等；容器文字太长时只报零件类型 */
export function partLabelOf(el: Element | null, kind?: DiyPartKind): string {
  const k = kind || detectPartKind(el)
  const base = PART_KIND_LABEL[k]
  if (!el) return base
  const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim()
  if (!txt || k === 'icon') return base
  if ((k === 'button' || k === 'text' || k === 'tag') && txt.length <= 16) return `${base}「${txt}」`
  return base
}

/**
 * 「所有同类零件」选择器：优先用稳定 tag.class（去掉 :nth-of-type），退化到父容器类下的 tag 或纯 tag。
 * 结果必须通过作用域编译器检查且能在 rootEl 内匹配到元素，否则回退纯 tag。
 */
export function groupSelectorForElement(el: Element | null, rootEl: Element | null): string {
  if (!el || !el.tagName || !rootEl) return ''
  const tag = el.tagName.toLowerCase()
  if (el === rootEl) return ''
  const classes = stableClasses(el)
  const azEl = el.getAttribute('data-az-el')
  const candidates: string[] = []
  if (azEl && azEl.includes('.')) {
    const prefix = azEl.slice(0, azEl.lastIndexOf('.'))
    candidates.push(`[data-az-el^="${prefix.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}."]`)
  }
  if (classes.length >= 2) candidates.push(`${tag}.${classes.join('.')}`)
  if (classes.length) candidates.push(`${tag}.${classes[0]}`)
  const parent = el.parentElement
  if (parent && parent !== rootEl && stableClasses(parent).length) {
    candidates.push(`${parent.tagName.toLowerCase()}.${stableClasses(parent)[0]} > ${tag}`)
  }
  candidates.push(tag)

  let firstValid = ''
  let bestGroup = ''
  for (const c of candidates) {
    if (!scopeDiySelectorBranch(c, 'probe')) continue
    try {
      const n = rootEl.querySelectorAll(c).length
      if (n >= 1 && !firstValid) firstValid = c
      if (n >= 2) { bestGroup = c; break }
    } catch { /* 继续试下一个候选 */ }
  }
  return bestGroup || firstValid || tag
}

/* ── 壳语义色板（只列在主题 CSS 里真实定义的 --an-* token，界面画色块 + 中文名） ── */
export interface DiyTokenSwatch {
  token: string
  label: string
  value: string
}
function swatch(token: string, label: string): DiyTokenSwatch {
  return { token, label, value: `var(${token})` }
}

export const DIY_SURFACE_SWATCHES: DiyTokenSwatch[] = [
  swatch('--an-background', '底层背景'),
  swatch('--an-surface', '面板表面'),
  swatch('--an-card', '卡片面'),
  swatch('--an-bg-soft', '柔和底'),
  swatch('--an-muted', '弱化层'),
  swatch('--an-hover', '悬停层'),
  swatch('--an-popover', '浮层'),
  swatch('--an-primary-soft', '淡强调'),
  swatch('--an-primary', '主题强调'),
]

export const DIY_TEXT_SWATCHES: DiyTokenSwatch[] = [
  swatch('--an-foreground', '主文字'),
  swatch('--an-card-foreground', '卡片正文'),
  swatch('--an-muted-foreground', '次要说明'),
  swatch('--an-primary', '主题强调'),
  swatch('--an-primary-foreground', '强调底上字'),
]

export const DIY_BORDER_SWATCHES: DiyTokenSwatch[] = [
  swatch('--an-border', '标准描边'),
  swatch('--an-border-strong', '加深描边'),
  swatch('--an-border-hover', '亮描边'),
  swatch('--an-primary', '主题描边'),
]

/* ── 零件皮肤 ── */
export interface DiyPartSkin {
  id: string
  name: string
  kind: DiyPartKind | 'all'
  desc?: string
  group: 'builtin' | 'custom'
  decls: Record<string, string>
}

type SkinSeed = { id: string; name: string; decls: Record<string, string> }

const BUILTIN_SKIN_SEEDS: Record<DiyPartKind, SkinSeed[]> = {
  button: [
    { id: 'btn-primary', name: '主题实心', decls: { 'background-color': 'var(--an-primary)', color: 'var(--an-primary-foreground)', border: 'none', 'border-radius': '8px', padding: '6px 14px', 'font-weight': '600' } },
    { id: 'btn-pill-soft', name: '胶囊浅底', decls: { 'background-color': 'var(--an-primary-soft)', color: 'var(--an-primary)', border: 'none', 'border-radius': '999px', padding: '6px 14px', 'font-weight': '500' } },
    { id: 'btn-outline', name: '细线描边', decls: { 'background-color': 'var(--an-card)', color: 'var(--an-card-foreground)', border: '1px solid var(--an-border-strong)', 'border-radius': '8px', padding: '5px 12px' } },
    { id: 'btn-tile', name: '圆润厚块', decls: { 'background-color': 'var(--an-bg-soft)', color: 'var(--an-foreground)', border: '1px solid var(--an-border)', 'border-radius': '14px', padding: '10px 16px', 'box-shadow': '0 2px 6px var(--an-border)' } },
    { id: 'btn-hard', name: '硬核直角', decls: { 'background-color': 'var(--an-muted)', color: 'var(--an-foreground)', border: '1px solid var(--an-border-strong)', 'border-radius': '0px', padding: '5px 10px', 'letter-spacing': '0.5px' } },
    { id: 'btn-ghost', name: '轻巧扁钮', decls: { 'background-color': 'var(--an-bg-soft)', color: 'var(--an-primary)', border: 'none', 'border-radius': '6px', padding: '4px 8px' } },
  ],
  input: [
    { id: 'in-soft', name: '柔和填充', decls: { 'background-color': 'var(--an-bg-soft)', color: 'var(--an-foreground)', border: '1px solid var(--an-border)', 'border-radius': '10px', padding: '8px 12px' } },
    { id: 'in-pill', name: '胶囊搜索框', decls: { 'background-color': 'var(--an-card)', color: 'var(--an-foreground)', border: '1px solid var(--an-border)', 'border-radius': '999px', padding: '8px 16px' } },
    { id: 'in-underline', name: '极简底线', decls: { 'background-color': 'var(--an-background)', color: 'var(--an-foreground)', border: 'none', 'border-bottom': '1px solid var(--an-border-strong)', 'border-radius': '0px', padding: '6px 2px' } },
    { id: 'in-frame', name: '硬朗方框', decls: { 'background-color': 'var(--an-card)', color: 'var(--an-foreground)', border: '1px solid var(--an-border-strong)', 'border-radius': '2px', padding: '7px 10px' } },
    { id: 'in-accent', name: '主题色框', decls: { 'background-color': 'var(--an-card)', color: 'var(--an-foreground)', border: '2px solid var(--an-primary)', 'border-radius': '8px', padding: '6px 10px' } },
  ],
  card: [
    { id: 'card-elevated', name: '悬浮卡片', decls: { 'background-color': 'var(--an-card)', border: '1px solid var(--an-border)', 'border-radius': '14px', padding: '14px 16px', 'box-shadow': '0 4px 14px var(--an-border)' } },
    { id: 'card-soft', name: '柔和色块', decls: { 'background-color': 'var(--an-bg-soft)', border: 'none', 'border-radius': '12px', padding: '12px 14px' } },
    { id: 'card-outline', name: '细线分栏', decls: { 'background-color': 'var(--an-card)', border: '1px solid var(--an-border-strong)', 'border-radius': '6px', padding: '10px 12px' } },
    { id: 'card-hard', name: '直角工业面', decls: { 'background-color': 'var(--an-surface)', border: '1px solid var(--an-border)', 'border-radius': '0px', padding: '8px 10px' } },
    { id: 'card-compact', name: '紧凑小块', decls: { 'background-color': 'var(--an-bg-soft)', border: '1px solid var(--an-border)', 'border-radius': '8px', padding: '6px 8px' } },
  ],
  text: [
    { id: 'txt-title', name: '醒目大标题', decls: { 'font-size': '20px', 'font-weight': '700', 'line-height': '1.3', color: 'var(--an-foreground)' } },
    { id: 'txt-subtitle', name: '小节标题', decls: { 'font-size': '15px', 'font-weight': '600', color: 'var(--an-card-foreground)' } },
    { id: 'txt-muted', name: '次要灰字', decls: { 'font-size': '12px', 'font-weight': '400', color: 'var(--an-muted-foreground)', 'line-height': '1.5' } },
    { id: 'txt-accent', name: '主题强调字', decls: { color: 'var(--an-primary)', 'font-weight': '600' } },
    { id: 'txt-code', name: '代码小药丸', decls: { 'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': '12px', 'background-color': 'var(--an-bg-soft)', 'border-radius': '6px', padding: '2px 6px' } },
  ],
  tag: [
    { id: 'tag-accent', name: '实心主题标', decls: { 'background-color': 'var(--an-primary)', color: 'var(--an-primary-foreground)', 'border-radius': '999px', padding: '2px 10px', 'font-size': '12px' } },
    { id: 'tag-soft', name: '淡底圆角标', decls: { 'background-color': 'var(--an-primary-soft)', color: 'var(--an-primary)', 'border-radius': '8px', padding: '2px 8px', 'font-size': '12px' } },
    { id: 'tag-outline', name: '描边小标签', decls: { 'background-color': 'var(--an-card)', color: 'var(--an-muted-foreground)', border: '1px solid var(--an-border-strong)', 'border-radius': '6px', padding: '1px 8px', 'font-size': '12px' } },
    { id: 'tag-square', name: '方角徽标', decls: { 'background-color': 'var(--an-muted)', color: 'var(--an-foreground)', 'border-radius': '2px', padding: '2px 6px', 'font-size': '12px' } },
  ],
  icon: [
    { id: 'icon-tile', name: '圆角图标座', decls: { 'background-color': 'var(--an-bg-soft)', 'border-radius': '10px', padding: '6px', color: 'var(--an-primary)' } },
    { id: 'icon-circle', name: '圆形图标座', decls: { 'background-color': 'var(--an-primary-soft)', 'border-radius': '999px', padding: '6px', color: 'var(--an-primary)' } },
    { id: 'icon-muted', name: '低调弱图标', decls: { color: 'var(--an-muted-foreground)', padding: '2px' } },
  ],
  row: [
    { id: 'row-card', name: '独立行卡片', decls: { 'background-color': 'var(--an-card)', border: '1px solid var(--an-border)', 'border-radius': '10px', padding: '8px 12px', 'margin-bottom': '6px' } },
    { id: 'row-soft', name: '柔和圆角行', decls: { 'background-color': 'var(--an-bg-soft)', 'border-radius': '8px', padding: '8px 10px' } },
    { id: 'row-divider', name: '底线分隔行', decls: { 'background-color': 'var(--an-background)', border: 'none', 'border-bottom': '1px solid var(--an-border)', 'border-radius': '0px', padding: '8px 4px' } },
    { id: 'row-pill', name: '胶囊选中行', decls: { 'background-color': 'var(--an-primary-soft)', color: 'var(--an-primary)', 'border-radius': '999px', padding: '6px 14px' } },
  ],
  box: [
    { id: 'box-card', name: '圆角面板', decls: { 'background-color': 'var(--an-card)', border: '1px solid var(--an-border)', 'border-radius': '12px', padding: '10px 12px' } },
    { id: 'box-soft', name: '浅底区域', decls: { 'background-color': 'var(--an-bg-soft)', 'border-radius': '10px', padding: '10px 12px' } },
    { id: 'box-compact', name: '紧凑排布', decls: { padding: '4px 6px', gap: '4px' } },
    { id: 'box-hard', name: '工业边框盒', decls: { 'background-color': 'var(--an-surface)', border: '1px solid var(--an-border-strong)', 'border-radius': '0px', padding: '8px' } },
  ],
}

function cleanSkinDecls(decls: Record<string, string>): Record<string, string> {
  return normalizeDiyAppearance({ version: 1, rules: { '.diy-probe': decls } })?.rules?.['.diy-probe'] || {}
}

let cachedBuiltinSkins: DiyPartSkin[] | null = null

export function listBuiltinPartSkins(): DiyPartSkin[] {
  if (!cachedBuiltinSkins) {
    cachedBuiltinSkins = (Object.keys(BUILTIN_SKIN_SEEDS) as DiyPartKind[]).flatMap((kind) =>
      BUILTIN_SKIN_SEEDS[kind].map((s) => ({
        id: `builtin:${s.id}`,
        name: s.name,
        kind,
        group: 'builtin' as const,
        decls: cleanSkinDecls(s.decls),
      })),
    )
  }
  return cachedBuiltinSkins
}

/* ── 我的零件皮肤持久化（localStorage，纯数据） ── */
const CUSTOM_SKIN_KEY = 'openaziya.diyPartSkins.v1'
const MAX_CUSTOM_SKINS = 100

export type DiyPartSkinKindFilter = DiyPartKind | 'all'

function readCustomSkins(): Array<{ id: string; name: string; kind: DiyPartSkinKindFilter; decls: Record<string, string> }> {
  try {
    const raw = globalThis.localStorage?.getItem(CUSTOM_SKIN_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    const out: Array<{ id: string; name: string; kind: DiyPartSkinKindFilter; decls: Record<string, string> }> = []
    for (const x of arr) {
      if (!x || typeof x.id !== 'string' || typeof x.name !== 'string') continue
      const decls = cleanSkinDecls(x.decls || {})
      if (!Object.keys(decls).length) continue
      const kind: DiyPartSkinKindFilter = (x.kind in PART_KIND_LABEL) ? x.kind : 'all'
      out.push({ id: x.id, name: x.name, kind, decls })
    }
    return out
  } catch { return [] }
}

function writeCustomSkins(list: unknown[]): boolean {
  try {
    globalThis.localStorage?.setItem(CUSTOM_SKIN_KEY, JSON.stringify(list))
    return true
  } catch { return false }
}

export function listCustomPartSkins(kind?: DiyPartSkinKindFilter): DiyPartSkin[] {
  return readCustomSkins()
    .filter((x) => !kind || x.kind === kind || x.kind === 'all')
    .map((x) => ({ ...x, group: 'custom' as const }))
}

export function saveCustomPartSkin(
  name: string,
  kind: DiyPartSkinKindFilter,
  decls: Record<string, string>,
): { ok: boolean; skin?: DiyPartSkin; error?: string } {
  const cleanName = String(name || '').trim().slice(0, 40)
  if (!cleanName) return { ok: false, error: '皮肤名不能为空' }
  const cleanDecls = cleanSkinDecls(decls || {})
  if (!Object.keys(cleanDecls).length) return { ok: false, error: '当前零件还没有可调的造型，先点一个样式再存' }
  const safeKind: DiyPartSkinKindFilter = (kind in PART_KIND_LABEL) || kind === 'all' ? kind : 'all'
  const rest = readCustomSkins().filter((x) => !(x.name === cleanName && x.kind === safeKind))
  const entry = {
    id: `pskin-${Date.now().toString(36)}-${rest.length}`,
    name: cleanName,
    kind: safeKind,
    decls: cleanDecls,
  }
  if (!writeCustomSkins([...rest, entry].slice(-MAX_CUSTOM_SKINS))) return { ok: false, error: '本地存储写入失败' }
  return { ok: true, skin: { ...entry, group: 'custom' } }
}

export function deleteCustomPartSkin(id: string): boolean {
  const list = readCustomSkins()
  const next = list.filter((x) => x.id !== id)
  if (next.length === list.length) return false
  return writeCustomSkins(next)
}

export function skinsForPartKind(kind: DiyPartKind, includeCustom = true): DiyPartSkin[] {
  const builtins = listBuiltinPartSkins().filter((s) => s.kind === kind || s.kind === 'all')
  if (!includeCustom) return builtins
  return [...builtins, ...listCustomPartSkins(kind)]
}

/* ── 通用整块面板造型套装（与具体业务无关，作用于通用标签/类名） ── */
export interface DiyPanelTheme {
  id: string
  name: string
  desc: string
  preview: Record<string, string>
  spec: DiyAppearanceSpec | null
}

export function listGeneralDiyThemes(): DiyPanelTheme[] {
  const seeds: Array<{ id: string; name: string; desc: string; preview: Record<string, string>; rules: Record<string, Record<string, string>> | null }> = [
    {
      id: 'general-rounded',
      name: '圆润亲和',
      desc: '圆角按钮输入框 + 卡片式分区',
      preview: { 'border-radius': '12px', padding: '10px', 'background-color': 'var(--an-bg-soft)', border: '1px solid var(--an-border)' },
      rules: {
        'button, [role="button"]': { 'border-radius': '10px', padding: '6px 12px' },
        'input, textarea, select': { 'border-radius': '10px', padding: '7px 12px' },
        '[class*="card"], [class*="Card"], article, section': { 'border-radius': '14px', border: '1px solid var(--an-border)' },
      },
    },
    {
      id: 'general-minimal',
      name: '极简扁平',
      desc: '去描边、轻底色、干净留白',
      preview: { 'border-radius': '6px', padding: '10px', 'background-color': 'var(--an-bg-soft)', border: 'none' },
      rules: {
        button: { 'border-radius': '6px', border: 'none', 'background-color': 'var(--an-bg-soft)' },
        'input, textarea, select': { 'border-radius': '6px' },
        '[class*="card"], [class*="Card"]': { 'border-radius': '8px', border: 'none', 'background-color': 'var(--an-bg-soft)' },
      },
    },
    {
      id: 'general-hard',
      name: '硬核工业',
      desc: '直角、清晰边框、紧凑排布',
      preview: { 'border-radius': '0px', padding: '8px', 'background-color': 'var(--an-surface)', border: '1px solid var(--an-border-strong)' },
      rules: {
        'button, [role="button"]': { 'border-radius': '0px', padding: '4px 8px' },
        'input, textarea, select': { 'border-radius': '0px' },
        '[class*="card"], [class*="Card"], section': { 'border-radius': '0px', border: '1px solid var(--an-border-strong)' },
      },
    },
    {
      id: 'general-capsule',
      name: '胶囊圆润',
      desc: '大圆角胶囊按钮与圆润卡片',
      preview: { 'border-radius': '999px', padding: '8px 16px', 'background-color': 'var(--an-primary-soft)', border: 'none' },
      rules: {
        'button, [role="button"]': { 'border-radius': '999px', padding: '6px 16px' },
        'input, textarea': { 'border-radius': '999px', padding: '8px 14px' },
        '[class*="card"], [class*="Card"]': { 'border-radius': '20px' },
      },
    },
  ]
  return [
    ...seeds.map((s) => ({
      id: s.id,
      name: s.name,
      desc: s.desc,
      preview: s.preview,
      spec: normalizeDiyAppearance({ version: 1, rules: s.rules }),
    })),
    {
      id: 'shell-native-general',
      name: '壳默认',
      desc: '还原壳标准外观',
      preview: { 'border-radius': 'var(--an-radius-sm)', padding: '8px', 'background-color': 'var(--an-card)', border: '1px solid var(--an-border)' },
      spec: null,
    },
  ]
}
