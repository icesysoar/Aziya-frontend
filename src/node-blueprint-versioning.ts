// 票 07：把子图自己的参数面板规格、版本与旧版快照封进定义，随工作流一起走。
import { readWidgetSpec } from './node-widget-spec.ts'
import type { WidgetSpec } from './node-widget-spec.ts'
import { handlePortNameOf } from './node-port-types.ts'

export interface BlueprintParamDef {
  input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> }
  input_order?: { required?: string[]; optional?: string[] }
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const positiveVersion = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

function sourceOf(port: Record<string, unknown>): { nodeId: string; key: string } | null {
  const promoted = port.promotedFrom as { nodeId?: unknown; widgetKey?: unknown } | undefined
  if (promoted && promoted.nodeId != null && promoted.widgetKey != null) {
    return { nodeId: String(promoted.nodeId), key: String(promoted.widgetKey) }
  }
  const from = port.from as { nodeId?: unknown; handle?: unknown } | undefined
  if (from && from.nodeId != null && from.handle != null) {
    const key = handlePortNameOf(String(from.handle)) || String(from.handle)
    return key ? { nodeId: String(from.nodeId), key } : null
  }
  return null
}

function widgetTypeOf(spec: WidgetSpec | null | undefined): string {
  const meta = (Array.isArray(spec) ? spec[1] : null) as Record<string, unknown> | undefined
  return String(meta?.widget_type ?? '')
}

/** 只收能填的控件；读不到规格的口不摆假控件。 */
export function collectBlueprintParams(
  sub: unknown,
  opts: { specOf?: (type: unknown, key: string) => WidgetSpec | null } = {},
): { def: BlueprintParamDef; defaults: Record<string, unknown> } {
  const src = (sub && typeof sub === 'object' && !Array.isArray(sub)) ? sub as Record<string, unknown> : {}
  const inner = arr(src.nodes) as Array<Record<string, unknown>>
  const required: Record<string, unknown> = {}
  const optional: Record<string, unknown> = {}
  const reqOrder: string[] = []
  const optOrder: string[] = []
  const defaults: Record<string, unknown> = {}
  const seen = new Set<string>()
  const specOf = opts.specOf || readWidgetSpec
  for (const port of arr(src.inputs)) {
    const p = (port && typeof port === 'object') ? port as Record<string, unknown> : {}
    const source = sourceOf(p)
    if (!source || seen.has(source.key)) continue
    const node = inner.find((x) => String(x?.id ?? '') === source.nodeId)
    if (!node) continue
    const type = String(node.type ?? (node.data as Record<string, unknown> | undefined)?.nodeType ?? '')
    const spec = specOf(type, source.key)
    if (!spec || widgetTypeOf(spec) === 'none') continue
    seen.add(source.key)
    const meta = (Array.isArray(spec) ? spec[1] : {}) as Record<string, unknown>
    const widget = clone(spec)
    if (meta.required === true) { required[source.key] = widget; reqOrder.push(source.key) }
    else { optional[source.key] = widget; optOrder.push(source.key) }
    const wv = (node.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
    if (wv && Object.prototype.hasOwnProperty.call(wv, source.key)) defaults[source.key] = clone(wv[source.key])
  }
  return {
    def: { input: { required, optional }, input_order: { required: reqOrder, optional: optOrder } },
    defaults,
  }
}

const hasOrder = (v: unknown): boolean => !!(v && typeof v === 'object' && (v as { input_order?: unknown }).input_order)

/** 封成可独立搬运的版本：参数规格、默认值、版本号、结构版本一起写进去。 */
export function sealBlueprintDef(raw: unknown, opts: { specOf?: (type: unknown, key: string) => WidgetSpec | null } = {}): Record<string, unknown> {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {}
  const body = (src.subgraph && typeof src.subgraph === 'object') ? src.subgraph as Record<string, unknown> : src
  const collected = collectBlueprintParams(body, opts)
  const srcParams = (src.params && typeof src.params === 'object' ? src.params : {}) as Record<string, unknown>
  const hdaSlot = srcParams.__hda ? { __hda: clone(srcParams.__hda) } : {}
  const params = hasOrder(src.params) ? clone(src.params) as BlueprintParamDef : { ...collected.def, ...hdaSlot }
  const defaults = { ...collected.defaults, ...((src.defaults && typeof src.defaults === 'object') ? src.defaults as Record<string, unknown> : {}) }
  return { ...clone(src), params, defaults, version: positiveVersion(src.version), schema: 1 }
}

/** 深冻旧版内容：只能读，要改必须先 clone。 */
export function readonlySnapshot(def: unknown): Record<string, unknown> {
  const snap = clone(def && typeof def === 'object' ? def : {})
  const freeze = (v: unknown, seen: Set<unknown>): void => {
    if (!v || typeof v !== 'object' || seen.has(v)) return
    seen.add(v)
    for (const child of Object.values(v as Record<string, unknown>)) freeze(child, seen)
    Object.freeze(v)
  }
  freeze(snap, new Set())
  return snap as Record<string, unknown>
}

function paramEntries(def: unknown): Array<{ key: string; widget: unknown }> {
  const o = (def && typeof def === 'object') ? def as Record<string, any> : {}
  const out: Array<{ key: string; widget: unknown }> = []
  const seen = new Set<string>()
  const push = (key: unknown, widget: unknown): void => {
    const k = String(key ?? '')
    if (!k || seen.has(k)) return
    seen.add(k)
    out.push({ key: k, widget })
  }
  for (const k of arr(o.input_order?.required)) push(k, o.input?.required?.[String(k)])
  for (const k of arr(o.input_order?.optional)) push(k, o.input?.optional?.[String(k)])
  for (const [k, v] of Object.entries((o.input?.required && typeof o.input.required === 'object') ? o.input.required as Record<string, unknown> : {})) push(k, v)
  for (const [k, v] of Object.entries((o.input?.optional && typeof o.input.optional === 'object') ? o.input.optional as Record<string, unknown> : {})) push(k, v)
  return out
}

function widgetLabel(entry: { key: string; widget: unknown }): string {
  const meta = Array.isArray(entry.widget) ? entry.widget[1] : null
  const label = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).label : ''
  return typeof label === 'string' && label ? label : entry.key
}

function widgetType(entry: { key: string; widget: unknown }): string {
  const meta = Array.isArray(entry.widget) ? entry.widget[1] : null
  return meta && typeof meta === 'object' ? String((meta as Record<string, unknown>).widget_type ?? '') : ''
}

function portNames(list: unknown): string[] {
  return arr(list).map((p) => {
    const o = (p && typeof p === 'object') ? p as Record<string, unknown> : {}
    return String(o.label ?? o.name ?? o.id ?? '').trim()
  }).filter(Boolean)
}

export interface BlueprintVersionDiff {
  from: number
  to: number
  changes: string[]
  upgraded: boolean
  downgraded: boolean
}

/** 人话列出版本会改什么；没可见变化时也明说，不用「已升级」糊过去。 */
export function blueprintVersionDiff(oldDef: unknown, newDef: unknown): BlueprintVersionDiff {
  const from = positiveVersion((oldDef as Record<string, unknown> | undefined)?.version)
  const to = positiveVersion((newDef as Record<string, unknown> | undefined)?.version)
  const changes: string[] = [`版本 v${from} → v${to}`]
  const o = (oldDef && typeof oldDef === 'object') ? oldDef as Record<string, unknown> : {}
  const n = (newDef && typeof newDef === 'object') ? newDef as Record<string, unknown> : {}
  const oldParams = new Map(paramEntries(o.params).map((e) => [e.key, e]))
  const newParams = new Map(paramEntries(n.params).map((e) => [e.key, e]))
  const added = [...newParams.keys()].filter((k) => !oldParams.has(k))
  const removed = [...oldParams.keys()].filter((k) => !newParams.has(k))
  if (added.length) changes.push('新增参数：' + added.map((k) => widgetLabel(newParams.get(k)!)).join('、'))
  if (removed.length) changes.push('移除参数：' + removed.map((k) => widgetLabel(oldParams.get(k)!)).join('、'))
  for (const [k, e] of newParams) {
    const before = oldParams.get(k)
    if (before && widgetType(before) !== widgetType(e)) {
      changes.push(`参数「${widgetLabel(e)}」的控件从 ${widgetType(before) || '未知'} 改成 ${widgetType(e) || '未知'}`)
    }
  }
  const oldIn = portNames(o.inputs)
  const newIn = portNames(n.inputs)
  const inAdded = newIn.filter((p) => !oldIn.includes(p))
  const inRemoved = oldIn.filter((p) => !newIn.includes(p))
  if (inAdded.length) changes.push('新增输入口：' + inAdded.join('、'))
  if (inRemoved.length) changes.push('移除输入口：' + inRemoved.join('、'))
  const oldOut = portNames(o.outputs)
  const newOut = portNames(n.outputs)
  const outAdded = newOut.filter((p) => !oldOut.includes(p))
  const outRemoved = oldOut.filter((p) => !newOut.includes(p))
  if (outAdded.length) changes.push('新增输出口：' + outAdded.join('、'))
  if (outRemoved.length) changes.push('移除输出口：' + outRemoved.join('、'))
  const oldCount = arr(o.nodes).length
  const newCount = arr(n.nodes).length
  if (oldCount !== newCount) changes.push(`内部节点 ${oldCount} → ${newCount}`)
  if (changes.length === 1) changes.push('参数和接口都没变，换的是内部连线或默认值')
  return { from, to, changes, upgraded: to > from, downgraded: to < from }
}

/** 打开旧工作流时：库里版本更新 ⇒ 给出「会改什么」的提示，不悄悄换掉。 */
export function blueprintUpgradeNotice(data: unknown, latest: unknown): BlueprintVersionDiff | null {
  const d = (data && typeof data === 'object') ? data as Record<string, unknown> : {}
  const l = (latest && typeof latest === 'object') ? latest as Record<string, unknown> : null
  if (!l) return null
  const sub = (d.subgraph && typeof d.subgraph === 'object') ? d.subgraph as Record<string, unknown> : {}
  const from = positiveVersion(d.bpVersion || sub.version)
  const to = positiveVersion(l.version)
  if (to <= from) return null
  const pinned = (d.bpPinned && typeof d.bpPinned === 'object') ? d.bpPinned as Record<string, unknown> : sub
  const diff = blueprintVersionDiff({ ...pinned, version: from }, l)
  return diff.upgraded ? diff : null
}

/** 写回定义的统一写口（候选 4）：节点版本 = 定义版本，旧版封只读快照，params 同步，提示清掉。 */
export function writeBackBlueprintVersion(
  data: Record<string, unknown>,
  written: unknown,
): { ok: boolean; note: string } {
  const next = (written && typeof written === 'object') ? written as Record<string, unknown> : {}
  const version = positiveVersion(next.version)
  const oldVersion = positiveVersion(data.bpVersion || (data.subgraph as Record<string, unknown> | undefined)?.version)
  const oldContent = (data.subgraph && typeof data.subgraph === 'object') ? data.subgraph : {}
  if (!data.bpPinned) data.bpPinned = readonlySnapshot({ ...oldContent, version: oldVersion })
  data.bpVersion = version
  if (data.subgraph && typeof data.subgraph === 'object') (data.subgraph as Record<string, unknown>).version = version
  if (next.params) data.bpParams = clone(next.params)
  const hda = (next.params as Record<string, unknown> | undefined)?.__hda as Record<string, unknown> | undefined
  if (hda && typeof hda === 'object') {
    data.bpAssetVersion = hda.assetVersion
    data.bpNamespace = hda.namespace
    data.bpHistory = clone(hda.history)
  }
  data.bpUpgrade = null
  data.bpRolledBack = false
  return { ok: true, note: `已写回 v${version}（旧版 v${oldVersion} 留了只读快照，可回退）` }
}

/** 点「升级」或「回退」时改节点数据；升级前把当前内容留成只读快照。 */
export function applyBlueprintVersionChoice(
  data: Record<string, unknown>,
  choice: 'upgrade' | 'rollback',
  latest: unknown = null,
  assetVersion = '',
): { ok: boolean; note: string } {
  if (choice === 'rollback') {
    const hit = assetVersion && Array.isArray(data.bpHistory)
      ? (data.bpHistory as Array<Record<string, unknown>>).find((h) => String(h?.assetVersion) === assetVersion)
      : null
    const pinned = hit?.content || data.bpPinned
    if (!pinned || typeof pinned !== 'object') return { ok: false, note: '这份蓝图没有旧版快照，回退不了' }
    const old = pinned as Record<string, unknown>
    data.subgraph = clone({ ...old, version: positiveVersion(old.version) })
    data.bpVersion = positiveVersion(old.version)
    if (typeof hit?.assetVersion === 'string') data.bpAssetVersion = hit.assetVersion
    if (old.params) data.bpParams = clone(old.params)
    data.bpUpgrade = null
    data.bpRolledBack = true
    return { ok: true, note: `已回退到 v${data.bpVersion}（旧版快照只读，这一页的改动不会写回它）` }
  }
  if (!latest || typeof latest !== 'object') return { ok: false, note: '拿不到新版蓝图，升级没做' }
  const next = latest as Record<string, unknown>
  const current = (data.bpPinned && typeof data.bpPinned === 'object')
    ? data.bpPinned
    : (data.subgraph && typeof data.subgraph === 'object') ? data.subgraph : {}
  if (!data.bpPinned) data.bpPinned = readonlySnapshot({ ...current, version: positiveVersion(data.bpVersion || (current as Record<string, unknown>).version) })
  data.subgraph = clone({ ...next, version: positiveVersion(next.version) })
  data.bpVersion = positiveVersion(next.version)
  const hda = (next.params as Record<string, unknown> | undefined)?.__hda as Record<string, unknown> | undefined
  if (hda && typeof hda.assetVersion === 'string') data.bpAssetVersion = hda.assetVersion
  if (next.params) data.bpParams = clone(next.params)
  data.bpUpgrade = null
  data.bpRolledBack = false
  return { ok: true, note: `已升级到 v${data.bpVersion}（旧版还留着只读快照，可随时回退）` }
}
