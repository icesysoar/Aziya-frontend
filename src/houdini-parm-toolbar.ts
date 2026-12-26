/**
 * houdini-parm-toolbar.ts — 参数编辑器工具栏齿轮菜单 / Info / 表达式语言的纯逻辑
 * ============================================================================
 * 参照 Houdini 21 `help/network.zip!parms.txt:252-287`（工具栏顺序）与 `== Gear menu ==`：
 *  - 齿轮菜单：Edit Parameter Interface（节点实例的备用参数）/ 预设 / 删除脚本；
 *  - Info：与网络里节点中键信息窗同一份数据；
 *  - Expression language：HScript / Python，控制「以后写新表达式」用哪种语法。
 *
 * 这里只放可单测的纯函数；界面在 ui-RightPanel.vue，删除时执行在 composable-use-drag-and-keys.ts。
 * 表达式求值器（core-expr-eval）只有受限数值表达式 + ch('参数名') 一族，**不执行任意 Python**；
 * 所以删除脚本与表达式语言都按这一条既有边界实现（见各函数注释），不假装有完整脚本沙箱。
 */

import { evalParamExpressionWith } from './core-expr-eval.ts'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

// ─── 工具栏菜单项（唯一真相源：界面按它渲染，守卫测试也读它） ────────────────

export interface ParmGearItem {
  id: 'edit-parameter-interface' | 'presets' | 'delete-script'
  label: string
  hint: string
}

export const PARM_GEAR_ITEMS: readonly ParmGearItem[] = [
  { id: 'edit-parameter-interface', label: '编辑参数界面…', hint: 'Edit Parameter Interface：为本节点实例增删备用参数（spare parms）' },
  { id: 'presets', label: '预设…', hint: 'Presets：保存当前参数值 / 应用 / 删除预设' },
  { id: 'delete-script', label: '编辑删除脚本…', hint: 'Edit Deletion Script：节点被删除时执行的受限表达式脚本' },
]

// ─── 表达式语言偏好（HScript / Python） ─────────────────────────────────────

export type ExprLanguage = 'hscript' | 'python'
export const EXPR_LANGUAGE_STORAGE_KEY = 'aziya.parm.expressionLanguage.v1'

export function normalizeExprLanguage(raw: unknown): ExprLanguage {
  return raw === 'python' ? 'python' : 'hscript'
}

export function loadExprLanguage(storage: StorageLike | null | undefined): ExprLanguage {
  try {
    return normalizeExprLanguage(storage?.getItem(EXPR_LANGUAGE_STORAGE_KEY))
  } catch {
    return 'hscript'
  }
}

export function saveExprLanguage(storage: StorageLike | null | undefined, lang: ExprLanguage): ExprLanguage {
  const next = normalizeExprLanguage(lang)
  try { storage?.setItem(EXPR_LANGUAGE_STORAGE_KEY, next) } catch { /* 存不了就只用当前会话 */ }
  return next
}

/** 工具栏钮上的短标记与完整说明（title / aria-label 用；不伪装支持不存在的求值器） */
export function exprLanguageLabel(lang: ExprLanguage): string {
  return lang === 'python' ? 'Python' : 'HScript'
}

export function exprLanguageShort(lang: ExprLanguage): string {
  return lang === 'python' ? 'Py' : 'HS'
}

export function exprLanguageHint(lang: ExprLanguage): string {
  return lang === 'python'
    ? '表达式语言：Python（新表达式按 Python 语法书写；当前求值器仅支持 HScript 风格数值表达式，切换只记录偏好）'
    : '表达式语言：HScript（新表达式按 HScript 语法书写；求值走受限表达式 ch()/四则）'
}

/** 表达式输入框占位提示随语言切换（界面里真看得见的那一格） */
export function exprPlaceholderOf(lang: ExprLanguage): string {
  return lang === 'python' ? '= Python 表达式（求值仍为受限表达式）' : '= HScript 表达式'
}

// ─── 预设（按节点类型存在用户偏好里） ───────────────────────────────────────

export interface ParmPreset {
  name: string
  values: Record<string, unknown>
}

export function presetStorageKey(typeKey: string): string {
  return 'aziya.parmPresets.v1:' + String(typeKey || 'node')
}

/** 预设按什么归组：蓝图引用按蓝图 id（同名不同类型不串），普通节点按类型 */
export function presetTypeKeyOf(node: unknown): string {
  const n = (node || {}) as { type?: unknown; data?: Record<string, unknown> }
  const bp = typeof n.data?.blueprintId === 'string' ? n.data.blueprintId.trim() : ''
  if (bp) return 'bp:' + bp
  const t = String(n.type || n.data?.nodeType || '').trim()
  return t || 'node'
}

function isJsonScalar(v: unknown): boolean {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
}

/** 当前节点参数值快照：只收可序列化的纯值；排除内部键（__variant__ 等 __ 前缀） */
export function snapshotPresetValues(
  widgetValues: Record<string, unknown> | null | undefined,
  allowedKeys?: readonly string[] | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const allow = allowedKeys && allowedKeys.length ? new Set(allowedKeys) : null
  for (const [k, v] of Object.entries(widgetValues || {})) {
    if (!k || k.startsWith('__')) continue
    if (allow && !allow.has(k)) continue
    if (!isJsonScalar(v)) continue
    out[k] = v
  }
  return out
}

export function loadParmPresets(storage: StorageLike | null | undefined, typeKey: string): ParmPreset[] {
  try {
    const raw = storage?.getItem(presetStorageKey(typeKey))
    if (!raw) return []
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    const out: ParmPreset[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const name = typeof (item as { name?: unknown }).name === 'string' ? (item as { name: string }).name.trim() : ''
      const valuesRaw = (item as { values?: unknown }).values
      if (!name || !valuesRaw || typeof valuesRaw !== 'object' || Array.isArray(valuesRaw)) continue
      const values: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(valuesRaw as Record<string, unknown>)) {
        if (k && isJsonScalar(v)) values[k] = v
      }
      out.push({ name, values })
    }
    return out
  } catch {
    return []
  }
}

function writePresets(storage: StorageLike | null | undefined, typeKey: string, presets: ParmPreset[]): boolean {
  try { storage?.setItem(presetStorageKey(typeKey), JSON.stringify(presets)); return true } catch { return false }
}

export interface PresetSaveResult {
  ok: boolean
  presets: ParmPreset[]
  reason?: string
}

/** 保存当前参数值为预设；同名覆盖（Houdini Save Preset 同款） */
export function saveParmPreset(
  storage: StorageLike | null | undefined,
  typeKey: string,
  name: string,
  values: Record<string, unknown>,
): PresetSaveResult {
  const cleanName = String(name ?? '').trim()
  const presets = loadParmPresets(storage, typeKey)
  if (!cleanName) return { ok: false, presets, reason: '预设名字不能为空' }
  const cleanValues = snapshotPresetValues(values)
  if (!Object.keys(cleanValues).length) return { ok: false, presets, reason: '当前节点没有可保存的参数值' }
  const next = presets.filter((p) => p.name !== cleanName)
  next.push({ name: cleanName, values: cleanValues })
  next.sort((a, b) => a.name.localeCompare(b.name))
  if (!writePresets(storage, typeKey, next)) return { ok: false, presets, reason: '预设写不进本地存储' }
  return { ok: true, presets: next }
}

export function deleteParmPreset(
  storage: StorageLike | null | undefined,
  typeKey: string,
  name: string,
): { ok: boolean; presets: ParmPreset[]; reason?: string } {
  const presets = loadParmPresets(storage, typeKey)
  const next = presets.filter((p) => p.name !== name)
  if (next.length === presets.length) return { ok: false, presets, reason: '没有这个预设' }
  if (!writePresets(storage, typeKey, next)) return { ok: false, presets, reason: '预设写不进本地存储' }
  return { ok: true, presets: next }
}

export function findParmPreset(
  storage: StorageLike | null | undefined,
  typeKey: string,
  name: string,
): ParmPreset | null {
  return loadParmPresets(storage, typeKey).find((p) => p.name === name) || null
}

/** 应用预设时要逐个写回的键值对（字符串键，保序） */
export function presetWriteEntries(preset: ParmPreset | null | undefined): Array<[string, unknown]> {
  if (!preset || typeof preset !== 'object' || !preset.values) return []
  return Object.entries(preset.values)
}

// ─── 备用参数（Edit Parameter Interface：仅本节点实例） ─────────────────────

export type SpareParamType = 'number' | 'string' | 'toggle'

export interface SpareParamDef {
  key: string
  label: string
  type: SpareParamType
  defaultValue: unknown
}

export interface SpareParamDraft {
  key: string
  label?: string
  type?: SpareParamType
  defaultValue?: unknown
}

const SPARE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const SPARE_TYPES: readonly SpareParamType[] = ['number', 'string', 'toggle']

export function defaultOfSpareType(type: SpareParamType): unknown {
  if (type === 'number') return 0
  if (type === 'toggle') return false
  return ''
}

export function normalizeSpareParams(raw: unknown): SpareParamDef[] {
  if (!Array.isArray(raw)) return []
  const out: SpareParamDef[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const key = typeof o.key === 'string' ? o.key.trim() : ''
    if (!SPARE_KEY_RE.test(key) || seen.has(key)) continue
    const type: SpareParamType = SPARE_TYPES.includes(o.type as SpareParamType) ? (o.type as SpareParamType) : 'string'
    const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim() : key
    const dv = o.defaultValue
    const defaultValue = type === 'number'
      ? (typeof dv === 'number' && Number.isFinite(dv) ? dv : 0)
      : type === 'toggle'
        ? (typeof dv === 'boolean' ? dv : false)
        : (typeof dv === 'string' ? dv : '')
    seen.add(key)
    out.push({ key, label, type, defaultValue })
  }
  return out
}

/** 返回空串 = 可添加；否则是给用户看的原因（不静默吞掉） */
export function spareParamError(
  defs: readonly SpareParamDef[],
  draft: SpareParamDraft,
  reservedKeys: readonly string[] = [],
): string {
  const key = String(draft?.key ?? '').trim()
  if (!key) return '参数名不能为空'
  if (!SPARE_KEY_RE.test(key)) return '参数名只能用字母、数字、下划线，且不能以数字开头'
  if (defs.some((d) => d.key === key)) return `已经有参数「${key}」了`
  if (reservedKeys.includes(key)) return `「${key}」和节点自带参数重名`
  const type = draft?.type || 'string'
  if (!SPARE_TYPES.includes(type)) return '参数类型只能是数值 / 字符串 / 开关'
  return ''
}

export interface SpareAddResult {
  ok: boolean
  defs: SpareParamDef[]
  reason?: string
  added?: SpareParamDef
}

export function addSpareParam(
  defs: readonly SpareParamDef[],
  draft: SpareParamDraft,
  reservedKeys: readonly string[] = [],
): SpareAddResult {
  const list = [...defs]
  const err = spareParamError(list, draft, reservedKeys)
  if (err) return { ok: false, defs: list, reason: err }
  const key = String(draft.key).trim()
  const type: SpareParamType = SPARE_TYPES.includes(draft.type as SpareParamType) ? (draft.type as SpareParamType) : 'string'
  const label = String(draft.label ?? '').trim() || key
  const dv = draft.defaultValue
  const defaultValue = type === 'number'
    ? (typeof dv === 'number' && Number.isFinite(dv) ? dv : (dv === '' || dv === undefined ? 0 : Number(dv) || 0))
    : type === 'toggle'
      ? (typeof dv === 'boolean' ? dv : dv === true || dv === 'true')
      : (typeof dv === 'string' ? dv : String(dv ?? ''))
  const added: SpareParamDef = { key, label, type, defaultValue }
  list.push(added)
  return { ok: true, defs: list, added }
}

export function removeSpareParam(defs: readonly SpareParamDef[], key: string): SpareParamDef[] {
  return defs.filter((d) => d.key !== key)
}

/** 备用参数当前值：widgetValues 里有就用它，否则用声明默认值 */
export function spareParamValue(def: SpareParamDef, widgetValues: Record<string, unknown> | null | undefined): unknown {
  const vals = widgetValues || {}
  if (Object.prototype.hasOwnProperty.call(vals, def.key) && vals[def.key] !== undefined) return vals[def.key]
  return def.defaultValue
}

/** 备用参数用哪个壳控件渲染（全部落 core-registry 已有控件，不造新皮肤） */
export function spareParmControl(def: SpareParamDef): 'number' | 'text' | 'toggle' {
  if (def.type === 'number') return 'number'
  if (def.type === 'toggle') return 'toggle'
  return 'text'
}

/** 界面上备用参数行与普通参数行同一形状（HoudiniParm 的公共字段） */
export function spareParmRowOf(
  def: SpareParamDef,
  widgetValues: Record<string, unknown> | null | undefined,
): {
  key: string
  label: string
  help: string
  value: unknown
  defaultValue: unknown
  control: 'number' | 'text' | 'toggle'
  resettable: boolean
} {
  return {
    key: def.key,
    label: def.label,
    help: '备用参数（本节点实例，参数界面 \"编辑参数界面\" 添加）',
    value: spareParamValue(def, widgetValues),
    defaultValue: def.defaultValue,
    control: spareParmControl(def),
    resettable: true,
  }
}

// ─── 删除脚本（节点被删时执行的受限表达式） ─────────────────────────────────

/** Houdini 的删除脚本是 Python/HScript；本仓只跑受限数值表达式 + ch('参数名')，不执行任意代码 */
export const DELETE_SCRIPT_HINT =
  '受限表达式脚本：四则运算、括号、ch(\'参数名\') 读本节点参数，另有变量 deletedCount（本次删除的节点数）。节点被删除时执行，结果写进状态条。不是完整 Python/HScript，不执行任意代码。'

export function normalizeDeleteScript(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

export interface DeleteScriptResult {
  nodeId: string
  name: string
  script: string
  ok: boolean
  value?: number
  error?: string
}

export function deleteScriptOfNode(node: unknown): string {
  const n = (node || {}) as { data?: Record<string, unknown> }
  return normalizeDeleteScript(n.data?.deleteScript)
}

/**
 * 执行一批被删节点各自的删除脚本。
 * 变量：本节点 widgetValues 的数值 + deletedCount（本次删除数）。
 * ch('key') 只允许本节点参数（不带 '/'）；跨节点引用一律报错，不静默给 0。
 */
export function runDeleteScripts(
  nodesToDelete: readonly unknown[],
  opts: { deletedCount?: number } = {},
): DeleteScriptResult[] {
  const results: DeleteScriptResult[] = []
  const deletedCount = Number.isFinite(Number(opts.deletedCount)) ? Number(opts.deletedCount) : nodesToDelete.length
  for (const rawNode of nodesToDelete || []) {
    const n = (rawNode || {}) as { id?: unknown; data?: Record<string, unknown> }
    const script = deleteScriptOfNode(n)
    if (!script) continue
    const id = String(n.id ?? '')
    const name = String(n.data?.title || n.data?.label || n.data?.nodeType || id || '节点')
    const wv = (n.data?.widgetValues || {}) as Record<string, unknown>
    const readVar = (varName: string): number => {
      if (varName === 'deletedCount') return deletedCount
      return Number(wv[varName] ?? 0)
    }
    const resolveChannel = (path: string): number => {
      if (path.includes('/')) throw new Error(`删除脚本只读本节点参数，不能跨节点引用「${path}」`)
      const v = String(path || '').trim()
      if (!v) throw new Error('ch() 参数名为空')
      return Number(wv[v] ?? 0)
    }
    try {
      const value = evalParamExpressionWith(script, readVar, resolveChannel)
      results.push({ nodeId: id, name, script, ok: true, value })
    } catch (e) {
      results.push({ nodeId: id, name, script, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return results
}

/** 删除脚本执行结果拼成状态条一句话（有失败要单独说，不混成成功） */
export function describeDeleteScriptResults(results: readonly DeleteScriptResult[]): string {
  if (!results.length) return ''
  const okParts = results.filter((r) => r.ok).map((r) => `${r.name}=${r.value}`)
  const badParts = results.filter((r) => !r.ok).map((r) => `${r.name}失败（${r.error || '未知错误'}）`)
  const parts: string[] = []
  if (okParts.length) parts.push('删除脚本 → ' + okParts.join('，'))
  if (badParts.length) parts.push('删除脚本报错：' + badParts.join('；'))
  return parts.join(' · ')
}
