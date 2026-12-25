// blueprint-type-properties.ts — HDA 1:1 类型属性窗口（SPEC §4.4）的判据层
// Basic：Label / 图标 / 分类（Tab 菜单归属）/ Version / 最小最大输入口；内部名只读不可改。
// Parameters：参数接口条目增删改（标签/分组/隐藏禁用条件/帮助/Import 来源）。Apply/Accept 后由调用方落库。
import {
  blueprintInternalNameOf, readBlueprintHdaMeta, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import {
  createStandaloneParam, promoteWidgetToDefinition, readPromotedParams, revokePromotedParam,
  writePromotedParams, type PromotedParamDef,
} from './node-promote.ts'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const positiveIntOrNull = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 && Math.floor(n) === n ? n : null
}

export interface BlueprintTypePropertiesBasic {
  /** 显示标签（写 display_name；内部名用 name，不随 Label 变） */
  label: string
  icon: string
  category: string
  /** 兼容升级版本（定义顶层 version / upgradeVersion） */
  version: number
  minInputs?: number
  maxInputs?: number
  /** 只读内部名：归属::名字[::typeVersion] */
  internalName: string
}

export function readTypeProperties(def: unknown): BlueprintTypePropertiesBasic {
  const src = isObj(def) ? def : {}
  const meta = readBlueprintHdaMeta(src)
  const name = String(src.name || src.display_name || src.id || '').trim()
  const basic: BlueprintTypePropertiesBasic = {
    label: String(src.display_name || src.name || src.id || ''),
    icon: meta.icon || '',
    category: String(src.category || '用户'),
    version: Number(src.version) || 1,
    internalName: blueprintInternalNameOf(meta, name),
  }
  if (typeof src.minInputs === 'number' && Number.isFinite(src.minInputs)) basic.minInputs = src.minInputs
  if (typeof src.maxInputs === 'number' && Number.isFinite(src.maxInputs)) basic.maxInputs = src.maxInputs
  return basic
}

export interface TypePropertiesBasicPatch {
  label?: string
  icon?: string
  category?: string
  version?: number | string
  minInputs?: number | string | null
  maxInputs?: number | string | null
}

/** Basic 页提交：改 Label/图标/分类/Version/最小最大输入口；内部名不可改（传进来也忽略）。 */
export function applyTypePropertiesBasic(def: unknown, patch: TypePropertiesBasicPatch): Record<string, unknown> {
  const base: Record<string, unknown> = isObj(def) ? clone(def) : {}
  const out: Record<string, unknown> = { ...base }
  if (patch.label !== undefined) {
    const label = String(patch.label).trim()
    if (label) out.display_name = label
  }
  if (patch.category !== undefined) {
    const cat = String(patch.category).trim()
    if (cat) out.category = cat
  }
  if (patch.version !== undefined) {
    const v = positiveIntOrNull(patch.version)
    if (v === null) throw new Error('Version 必须是正整数：' + String(patch.version))
    out.version = v
  }
  for (const key of ['minInputs', 'maxInputs'] as const) {
    if (!(key in patch)) continue
    const raw = patch[key]
    if (raw === null || raw === undefined || raw === '') { delete out[key]; continue }
    const n = positiveIntOrNull(raw)
    if (n === null) throw new Error(key + ' 必须是正整数：' + String(raw))
    out[key] = n
  }
  if (typeof out.minInputs === 'number' && typeof out.maxInputs === 'number' && out.minInputs > out.maxInputs) {
    throw new Error(`最小输入口（${out.minInputs}）不能大于最大输入口（${out.maxInputs}）`)
  }
  // 图标写进 params.__hda.icon；元数据其余字段原样保留
  if (patch.icon !== undefined) {
    const meta = readBlueprintHdaMeta(out)
    const next = withBlueprintHdaMeta(out, { ...meta, icon: String(patch.icon ?? '').trim() })
    return next
  }
  return out
}

/** 写参数接口列表（唯一参数写口；拆轴后不碰 inputs 端口）。 */
export function applyTypePropertiesParams(def: unknown, params: PromotedParamDef[]): Record<string, unknown> {
  const base = isObj(def) ? def : {}
  return writePromotedParams(base as Record<string, unknown>, params)
}

/** 新建一个参数（不绑定内部节点）。 */
export function addStandaloneParamInDef(def: unknown, input: { key?: string; label?: string; type?: string; defaultValue?: unknown; group?: string; help?: string }): { def: Record<string, unknown>; param: PromotedParamDef | null; added: boolean } {
  return createStandaloneParam(isObj(def) ? def : {}, input)
}

/** 从内部节点提升参数（参数接口新形态，不占端口）。 */
export function promoteInternalParamInDef(def: unknown, target: { nodeId: string; widgetKey: string; label?: string; name?: string; type?: string; defaultValue?: unknown }): { def: Record<string, unknown>; added: boolean; param: PromotedParamDef | null } {
  const r = promoteWidgetToDefinition(isObj(def) ? def : {}, target)
  return { def: r.def, added: r.added, param: r.param }
}

/** 删除一个参数接口条目。 */
export function removeParamInDef(def: unknown, key: string): Record<string, unknown> {
  return revokePromotedParam(isObj(def) ? def : {}, key).def
}

export interface ParamInterfacePatch {
  label?: string
  type?: string
  defaultValue?: unknown
  group?: string
  hiddenWhen?: string
  disabledWhen?: string
  help?: string
  /** Houdini 21 参数界面树（Folder 四型 + joinnext + nolabel） */
  folder?: string
  folderType?: string
  folderGroup?: string
  joinnext?: boolean
  nolabel?: boolean
  importedFrom?: { nodeId: string; widgetKey: string } | null
}

/** 修改一个参数接口条目的元数据（标签/分组/隐藏禁用条件/帮助/Import 来源）。 */
export function updateParamInDef(def: unknown, key: string, patch: ParamInterfacePatch): Record<string, unknown> {
  const base = isObj(def) ? def : {}
  const list = readPromotedParams(base).map((p) => {
    if (p.id !== key) return p
    const next: PromotedParamDef = { ...p, promotedFrom: { ...p.promotedFrom } }
    if (patch.label !== undefined && String(patch.label).trim()) next.name = String(patch.label).trim()
    if (patch.type !== undefined && String(patch.type).trim()) next.type = String(patch.type).trim()
    if ('defaultValue' in patch) next.defaultValue = patch.defaultValue
    for (const f of ['group', 'hiddenWhen', 'disabledWhen', 'help', 'folder', 'folderType', 'folderGroup'] as const) {
      if (patch[f] === undefined) continue
      const v = String(patch[f] ?? '').trim()
      if (v) next[f] = v
      else delete next[f]
    }
    for (const f of ['joinnext', 'nolabel'] as const) {
      if (patch[f] === undefined) continue
      if (patch[f]) next[f] = true
      else delete next[f]
    }
    if (patch.importedFrom !== undefined) {
      if (patch.importedFrom && patch.importedFrom.nodeId && patch.importedFrom.widgetKey) {
        next.promotedFrom = { nodeId: patch.importedFrom.nodeId, widgetKey: patch.importedFrom.widgetKey }
        next.source = 'internal'
      } else {
        next.promotedFrom = { nodeId: '', widgetKey: '' }
        next.source = 'new'
      }
    }
    return next
  })
  return writePromotedParams(base as Record<string, unknown>, list)
}

/** 调整参数接口顺序（dir=-1 上移 / 1 下移；越界原样返回）。 */
export function moveParamInDef(def: unknown, key: string, dir: -1 | 1): Record<string, unknown> {
  const base = isObj(def) ? def : {}
  const list = readPromotedParams(base).map((p, i) => ({ ...p, order: i }))
  const idx = list.findIndex((p) => p.id === key)
  if (idx < 0) return base as Record<string, unknown>
  const j = idx + dir
  if (j < 0 || j >= list.length) return base as Record<string, unknown>
  const tmp = list[idx]
  list[idx] = list[j]
  list[j] = tmp
  const reordered = list.map((p, i) => ({ ...p, order: i }))
  return writePromotedParams(base as Record<string, unknown>, reordered)
}

/** 把 Type Properties 提交的新定义写进容器节点 data（Apply/Accept = Save Node Type 并保持解锁）。 */
export function applyTypePropertiesToNodeData(data: unknown, newDef: unknown): void {
  if (!isObj(data) || !isObj(newDef)) return
  const body = clone(newDef)
  data.subgraph = body
  data.inputs = clone(Array.isArray(body.inputs) ? body.inputs : [])
  data.outputs = clone(Array.isArray(body.outputs) ? body.outputs : [])
  if (body.display_name) data.blueprintName = String(body.display_name)
  if (body.category) data.blueprintCategory = String(body.category)
  data.bpIcon = readBlueprintHdaMeta(body).icon || ''
  data.bpDirty = false
  data.locked = false
}
