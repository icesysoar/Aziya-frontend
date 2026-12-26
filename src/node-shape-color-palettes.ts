// node-shape-color-palettes.ts - Houdini 21 organize.txt:37-139 node shape / color palettes,
// per-type defaults (Ctrl-drag) and node shape/color themes. Pure state + localStorage, no DOM.
import { reactive } from 'vue'

export type PaletteKind = 'shape' | 'color'

export const paletteState = reactive<{ open: PaletteKind | null; x: number; y: number }>({
  open: null,
  x: 120,
  y: 140,
})

export function openShapePalette(x = 120, y = 140): void {
  paletteState.open = paletteState.open === 'shape' ? null : 'shape'
  paletteState.x = x
  paletteState.y = y
}

export function openColorPalette(x = 120, y = 140): void {
  paletteState.open = paletteState.open === 'color' ? null : 'color'
  paletteState.x = x
  paletteState.y = y
}

export function toggleShapePalette(): void { openShapePalette(paletteState.x, paletteState.y) }
export function toggleColorPalette(): void { openColorPalette(paletteState.x, paletteState.y) }
export function closePalettes(): void { paletteState.open = null }

export const SHOW_SHAPES_KEY = 'alpha.showCustomNodeShapes'
export const TYPE_DEFAULT_SHAPE_KEY = 'alpha.defaultShapeByType'
export const TYPE_DEFAULT_COLOR_KEY = 'alpha.defaultColorByType'
export const SHAPE_THEME_KEY = 'alpha.nodeShapeTheme'
export const COLOR_THEME_KEY = 'alpha.nodeColorTheme'

function readJson<T>(key: string, back: T): T {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
    if (!raw) return back
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v as T : back
  } catch { return back }
}

function writeJson(key: string, value: unknown): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ }
}

export const showCustomNodeShapes = reactive<{ value: boolean }>({
  value: (() => {
    try { return typeof localStorage !== 'undefined' ? localStorage.getItem(SHOW_SHAPES_KEY) !== '0' : true } catch { return true }
  })(),
})

export function setShowCustomNodeShapes(on: boolean): void {
  showCustomNodeShapes.value = !!on
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SHOW_SHAPES_KEY, on ? '1' : '0') } catch { /* ignore */ }
}
export function toggleCustomNodeShapes(): void { setShowCustomNodeShapes(!showCustomNodeShapes.value) }

export let defaultShapeByType: Record<string, string> = readJson(TYPE_DEFAULT_SHAPE_KEY, {})
export let defaultColorByType: Record<string, string> = readJson(TYPE_DEFAULT_COLOR_KEY, {})

export function getDefaultShapeForType(type: string): string | null {
  return defaultShapeByType[String(type || '')] || null
}
export function setDefaultShapeForType(type: string, shape: string): void {
  const t = String(type || '')
  if (!t) return
  defaultShapeByType = { ...defaultShapeByType, [t]: String(shape || 'rect') }
  writeJson(TYPE_DEFAULT_SHAPE_KEY, defaultShapeByType)
}
export function setDefaultColorForType(type: string, color: string): void {
  const t = String(type || '')
  if (!t) return
  defaultColorByType = { ...defaultColorByType, [t]: String(color || '') }
  writeJson(TYPE_DEFAULT_COLOR_KEY, defaultColorByType)
}
export function clearDefaultForType(type: string): void {
  const t = String(type || '')
  if (!t) return
  const nextS = { ...defaultShapeByType }; delete nextS[t]
  const nextC = { ...defaultColorByType }; delete nextC[t]
  defaultShapeByType = nextS
  defaultColorByType = nextC
  writeJson(TYPE_DEFAULT_SHAPE_KEY, nextS)
  writeJson(TYPE_DEFAULT_COLOR_KEY, nextC)
}

export interface NodeTheme {
  name: string
  shapes: Record<string, string>
  colors: Record<string, string>
}

export function readNodeShapeTheme(): string {
  try { return (typeof localStorage !== 'undefined' && localStorage.getItem(SHAPE_THEME_KEY)) || 'default' } catch { return 'default' }
}
export function writeNodeShapeTheme(name: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SHAPE_THEME_KEY, name) } catch { /* ignore */ }
}
export function readNodeColorTheme(): string {
  try { return (typeof localStorage !== 'undefined' && localStorage.getItem(COLOR_THEME_KEY)) || 'default' } catch { return 'default' }
}
export function writeNodeColorTheme(name: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(COLOR_THEME_KEY, name) } catch { /* ignore */ }
}
export function listNodeThemes(): NodeTheme[] {
  return readJson<NodeTheme[]>('alpha.nodeThemes', [])
}
export function saveNodeTheme(name: string): NodeTheme {
  const t: NodeTheme = { name: name || 'custom', shapes: { ...defaultShapeByType }, colors: { ...defaultColorByType } }
  const all = listNodeThemes().filter((x) => x.name !== t.name)
  all.push(t)
  writeJson('alpha.nodeThemes', all)
  return t
}
export function applyNodeTheme(name: string): NodeTheme | null {
  const t = listNodeThemes().find((x) => x.name === name)
  if (!t) return null
  defaultShapeByType = { ...(t.shapes || {}) }
  defaultColorByType = { ...(t.colors || {}) }
  writeJson(TYPE_DEFAULT_SHAPE_KEY, defaultShapeByType)
  writeJson(TYPE_DEFAULT_COLOR_KEY, defaultColorByType)
  writeNodeShapeTheme(name)
  writeNodeColorTheme(name)
  return t
}

export const NODE_COLOR_SWATCHES: readonly string[] = [
  '#8c8c8c', '#e7cd2f', '#ff3300', '#c4e361', '#dd7dd7', '#308dff', '#A779FF',
  '#B151BB', '#4fc3f7', '#66bb6a', '#ffa726', '#ef5350', '#ab47bc', '#26c6da',
]
