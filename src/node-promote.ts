/**
 * node-promote.ts — 参数提升契约层 (nodes-14 §2 V2/V3)
 * ============================================================================
 * 节点 = 壳 + 内容 + 接口。接口 = 壳 `inputs[]` / `outputs[]`(子图入口/出口)。
 * 本模块负责「内部 widget → 壳输入端口」的提升(ComfyUI 式参数穿透):
 *
 *   提升      promoteWidgetToInput():  子图内某节点 widget → 壳 inputs[] 增一条,
 *                                      并标记 promotedFrom { nodeId, widgetKey }。
 *                                      幂等: 同 nodeId+widgetKey 不重复提升。
 *   撤销      revokePromotedInput():   移除壳 inputs[] 某提升端口。
 *                                      返回被移除端口 hook (调用方负责断开已挂连线并提示)。
 *   取值解析  resolvePromotedValue():  唯一解析函数 —— 连线值 > widget 自身值
 *                                      (ComfyUI 语义, 未接线时取 widget 自身值)。
 *                                      执行引擎与渲染共用, 防止两处解析漂移。
 *
 * 位置: 契约层(node-promote.ts), 不在引擎侧写按 type 特例 (P3)。
 * 数据真源: 壳 inputs[] 数组 (容器节点 data 内), 本模块全部纯函数不改外部状态。
 * ============================================================================
 */

/** 提升端口条目 (旧形态：壳 inputs[] 中带 promotedFrom 标记者；拆轴后不再新写，只读兼容) */
export interface PromotedInput {
  id: string
  label: string
  type?: string
  promotedFrom: { nodeId: string; widgetKey: string }
  name?: string
  defaultValue?: unknown
  order?: number
  [k: string]: unknown
}

/** 参数接口条目（定义 paramInterface 的运行时形状）：对外名/类型/默认值/顺序 + 元数据 + 来源。 */
export interface PromotedParamDef {
  id: string
  name: string
  type: string
  defaultValue: unknown
  order: number
  /** 提升来源 {内部节点, 控件键}；新建参数（无来源）为 {nodeId:'', widgetKey:''} */
  promotedFrom: { nodeId: string; widgetKey: string }
  /** internal = 从内部节点提升；new = 在参数界面新建（不绑定内部节点） */
  source?: 'internal' | 'new'
  /** 所属文件夹/分组 */
  group?: string
  /** 隐藏条件（满足时隐藏） */
  hiddenWhen?: string
  /** 禁用条件（满足时禁用） */
  disabledWhen?: string
  /** 参数帮助 */
  help?: string
  /** Houdini 21 参数界面树字段（Folder / joinnext / nolabel） */
  folder?: string
  folderType?: string
  folderGroup?: string
  joinnext?: boolean
  nolabel?: boolean
  /** 控件规格覆盖（新增参数或显式指定时用；缺省按内部节点 widget 规格） */
  widget?: unknown
  /** 关闭该布尔参数时把来源原子置入 bypass（外壳显示开关语义） */
  bypasses?: boolean
}

/** 新形态持久化键：参数接口（与连线端口彻底拆轴，不占 inputs/outputs） */
export const PARAM_INTERFACE_KEY = 'paramInterface'
/** 旧形态持久化键（只读兼容；写回时迁到 paramInterface） */
export const PROMOTED_PARAMS_KEY = 'promotedParams'

const isPlainObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const paramSrcKey = (nodeId: unknown, widgetKey: unknown): string => `${String(nodeId ?? '')}\u0000${String(widgetKey ?? '')}`
const hasSourceOf = (p: { nodeId?: unknown; widgetKey?: unknown } | null | undefined): boolean =>
  !!(p && String(p.nodeId ?? '').trim() && String(p.widgetKey ?? '').trim())

/** 归一一条参数接口条目（新形态 key/importedFrom 与旧形态 id/promotedFrom 都吃）。 */
function normalizePromotedParam(raw: unknown, index: number): PromotedParamDef | null {
  if (!isPlainObj(raw)) return null
  const imp = isPlainObj(raw.importedFrom) ? raw.importedFrom : (isPlainObj(raw.promotedFrom) ? raw.promotedFrom : null)
  const nodeId = String(imp?.nodeId ?? raw.sourceNodeId ?? '').trim()
  const widgetKey = String(imp?.widgetKey ?? raw.widgetKey ?? raw.sourceKey ?? '').trim()
  // 来源要么完整（内部节点+控件键），要么完全没有（新建参数）；残缺来源判非法
  if ((nodeId || widgetKey) && !(nodeId && widgetKey)) return null
  const hasSrc = !!(nodeId && widgetKey)
  const nameRaw = raw.label ?? raw.name ?? (hasSrc ? widgetKey : '') ?? raw.key ?? raw.id
  const name = String(nameRaw ?? '').trim()
  if (!name && !hasSrc) return null
  const keyRaw = String(raw.key ?? raw.id ?? raw.portId ?? '').trim()
  const id = keyRaw || name || widgetKey
  const type = String(raw.type ?? 'STRING').trim() || 'STRING'
  const orderNum = Number(raw.order)
  const order = Number.isFinite(orderNum) ? orderNum : index
  const out: PromotedParamDef = {
    id,
    name: name || widgetKey,
    type,
    defaultValue: raw.defaultValue,
    order,
    promotedFrom: hasSrc ? { nodeId, widgetKey } : { nodeId: '', widgetKey: '' },
    source: hasSrc ? 'internal' : 'new',
  }
  if (isPlainObj(raw.widget)) out.widget = clone(raw.widget)
  if (raw.bypasses === true) out.bypasses = true
  if (typeof raw.group === 'string' && raw.group.trim()) out.group = raw.group.trim()
  if (typeof raw.hiddenWhen === 'string' && raw.hiddenWhen.trim()) out.hiddenWhen = raw.hiddenWhen.trim()
  if (typeof raw.disabledWhen === 'string' && raw.disabledWhen.trim()) out.disabledWhen = raw.disabledWhen.trim()
  if (typeof raw.help === 'string' && raw.help.trim()) out.help = raw.help.trim()
  if (typeof raw.folder === 'string' && raw.folder.trim()) out.folder = raw.folder.trim()
  if (typeof raw.folderType === 'string' && raw.folderType.trim()) out.folderType = raw.folderType.trim()
  if (typeof raw.folderGroup === 'string' && raw.folderGroup.trim()) out.folderGroup = raw.folderGroup.trim()
  if (raw.joinnext === true) out.joinnext = true
  if (raw.nolabel === true) out.nolabel = true
  return out
}

/** 按 order 升序排提升参数（同序保持数组原序，稳定）。 */
export function sortPromotedParams(params: PromotedParamDef[] | null | undefined): PromotedParamDef[] {
  const list = Array.isArray(params) ? params : []
  return list.map((p, i) => ({ p, i })).sort((a, b) => (a.p.order - b.p.order) || (a.i - b.i)).map((x) => x.p)
}

/** 把旧形态（挂在 inputs[].promotedFrom 上、或 legacy promotedParams[]）迁成参数接口条目（只读兼容）。 */
function legacyParamsFromInputs(def: Record<string, unknown>): PromotedParamDef[] {
  const out: PromotedParamDef[] = []
  const inputs = Array.isArray(def.inputs) ? def.inputs : []
  inputs.forEach((raw, i) => {
    if (!isPlainObj(raw)) return
    const pf = isPlainObj(raw.promotedFrom) ? raw.promotedFrom : null
    if (!hasSourceOf(pf)) return
    out.push({
      id: String(raw.id ?? pf!.widgetKey ?? '').trim() || String(pf!.widgetKey),
      name: String(raw.label ?? raw.name ?? pf!.widgetKey ?? '').trim() || String(pf!.widgetKey),
      type: String(raw.type ?? 'STRING').trim() || 'STRING',
      defaultValue: raw.defaultValue,
      order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : i,
      promotedFrom: { nodeId: String(pf!.nodeId), widgetKey: String(pf!.widgetKey) },
      source: 'internal',
    })
  })
  return sortPromotedParams(out)
}

/** 读定义的参数接口：新形态 paramInterface → 旧 promotedParams → 旧 inputs[].promotedFrom 迁移；缺省空数组。 */
export function readPromotedParams(def: unknown): PromotedParamDef[] {
  const root = isPlainObj(def) ? def : {}
  const nested = isPlainObj(root.subgraph) ? root.subgraph : null
  const src = nested && !Array.isArray(root[PARAM_INTERFACE_KEY]) && !Array.isArray(root[PROMOTED_PARAMS_KEY]) && !Array.isArray(root.inputs)
    ? nested
    : root
  let raw: unknown[] | null = null
  if (Array.isArray(src[PARAM_INTERFACE_KEY])) raw = src[PARAM_INTERFACE_KEY] as unknown[]
  else if (Array.isArray(src[PROMOTED_PARAMS_KEY])) raw = src[PROMOTED_PARAMS_KEY] as unknown[]
  if (raw) {
    const list: PromotedParamDef[] = []
    raw.forEach((r, i) => {
      const p = normalizePromotedParam(r, i)
      if (p) list.push(p)
    })
    return sortPromotedParams(list)
  }
  return legacyParamsFromInputs(src)
}

/** 一串参数里有来源的那部分（用于索引内部节点来源；新建参数不参与来源索引，避免空键互相覆盖）。 */
export function paramSourceKeyOf(p: PromotedParamDef | null | undefined): string {
  if (!p || !hasSourceOf(p.promotedFrom)) return ''
  return paramSrcKey(p.promotedFrom.nodeId, p.promotedFrom.widgetKey)
}

/** 序列化成新形态 paramInterface 条目（唯一持久化形状）。 */
function serializeParam(p: PromotedParamDef): Record<string, unknown> {
  const out: Record<string, unknown> = {
    key: p.id,
    label: p.name,
    type: p.type,
    defaultValue: p.defaultValue,
    order: p.order,
  }
  if (hasSourceOf(p.promotedFrom)) out.importedFrom = { nodeId: p.promotedFrom.nodeId, widgetKey: p.promotedFrom.widgetKey }
  if (p.widget !== undefined) out.widget = clone(p.widget)
  if (p.group) out.group = p.group
  if (p.hiddenWhen) out.hiddenWhen = p.hiddenWhen
  if (p.disabledWhen) out.disabledWhen = p.disabledWhen
  if (p.help) out.help = p.help
  if (p.folder) out.folder = p.folder
  if (p.folderType) out.folderType = p.folderType
  if (p.folderGroup) out.folderGroup = p.folderGroup
  if (p.joinnext) out.joinnext = true
  if (p.nolabel) out.nolabel = true
  if (p.bypasses === true) out.bypasses = true
  return out
}

/** 从提升参数读外壳开关：bypasses 参数为假 → 对应内部节点进入 bypass */
export function shellBypassTogglesOf(
  subgraph: unknown,
  hostWv: Record<string, unknown> | null | undefined,
): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  const wv = isPlainObj(hostWv) ? hostWv : {}
  for (const p of readPromotedParams(subgraph)) {
    if (!p.bypasses || !p.promotedFrom.nodeId) continue
    const value = hasOwn(wv, p.id) ? wv[p.id] : undefined
    out[p.promotedFrom.nodeId] = value === false || value === 'false'
  }
  return out
}

/**
 * 写参数接口（唯一持久化写口）：
 *  - 新形态写 paramInterface[]，并清掉旧 promotedParams；
 *  - **拆轴**：提升参数不占端口 —— 不再往 inputs[] 增条，反把旧形态挂在 inputs[].promotedFrom 上的端口迁出移除。
 */
export function writePromotedParams(
  def: Record<string, unknown> | null | undefined,
  params: PromotedParamDef[] | null | undefined,
): Record<string, unknown> {
  const base: Record<string, unknown> = isPlainObj(def) ? { ...def } : {}
  const normalized: PromotedParamDef[] = []
  ;(Array.isArray(params) ? params : []).forEach((p, i) => {
    const n = normalizePromotedParam(p, i)
    if (n) normalized.push(n)
  })
  const list = sortPromotedParams(normalized)
  base[PARAM_INTERFACE_KEY] = list.map(serializeParam)
  delete base[PROMOTED_PARAMS_KEY]
  const prevInputs = Array.isArray(base.inputs) ? (base.inputs as ShellInput[]) : []
  // 旧形态端口（挂了 promotedFrom）只读兼容、写回时迁出：端口列表只描述连线口
  const nextInputs = prevInputs.filter((i) => !(isPlainObj(i) && isPlainObj(i.promotedFrom)))
  base.inputs = nextInputs
  return base
}

const internalNodesOf = (def: unknown): Record<string, unknown>[] => {
  const d = isPlainObj(def) ? def : {}
  const raw = Array.isArray(d.nodes) ? d.nodes : (isPlainObj(d.subgraph) && Array.isArray(d.subgraph.nodes) ? d.subgraph.nodes : [])
  return raw.filter(isPlainObj)
}

const hasWidgetKeyOf = (
  node: Record<string, unknown>,
  widgetKey: string,
  specOf?: (type: string, key: string) => unknown,
): boolean => {
  const data = isPlainObj(node.data) ? node.data : {}
  for (const bag of [data.widgetValues, data.widgets, node.widgets]) {
    if (isPlainObj(bag) && hasOwn(bag, widgetKey)) return true
  }
  if (specOf && typeof node.type === 'string' && specOf(node.type, widgetKey) != null) return true
  return false
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** promotedFrom 断链判据：逐条校验内部 nodeId / widgetKey 是否存在，返回违例清单（空 = 全合法） */
export interface PromotedFromViolation {
  id: string
  nodeId: string
  widgetKey: string
  reason: 'missing-node' | 'missing-widget'
}

export function validatePromotedFrom(
  def: unknown,
  options?: { specOf?: (type: string, key: string) => unknown },
): PromotedFromViolation[] {
  const nodes = internalNodesOf(def)
  const byId = new Map<string, Record<string, unknown>>()
  for (const n of nodes) if (n.id != null) byId.set(String(n.id), n)
  const out: PromotedFromViolation[] = []
  for (const p of readPromotedParams(def)) {
    if (!hasSourceOf(p.promotedFrom)) continue
    const { nodeId, widgetKey } = p.promotedFrom
    const node = byId.get(nodeId)
    if (!node) { out.push({ id: p.id, nodeId, widgetKey, reason: 'missing-node' }); continue }
    if (!hasWidgetKeyOf(node, widgetKey, options?.specOf)) {
      out.push({ id: p.id, nodeId, widgetKey, reason: 'missing-widget' })
    }
  }
  return out
}

const promoteTargetViolation = (def: Record<string, unknown>, target: PromoteTarget): PromotedFromViolation['reason'] | null => {
  const nodes = internalNodesOf(def)
  if (!nodes.length) return null
  const nodeId = String(target.nodeId ?? '').trim()
  const widgetKey = String(target.widgetKey ?? '').trim()
  const node = nodes.find((n) => String(n.id ?? '') === nodeId)
  if (!node) return 'missing-node'
  return hasWidgetKeyOf(node, widgetKey) ? null : 'missing-widget'
}

/** 提升并写进定义（paramInterface 一次落盘，不占端口；断链目标当场拒绝）。 */
export function promoteWidgetToDefinition(
  def: Record<string, unknown> | null | undefined,
  target: PromoteTarget,
): { def: Record<string, unknown>; added: boolean; param: PromotedParamDef | null; inputs: ShellInput[] } {
  const base: Record<string, unknown> = isPlainObj(def) ? { ...def } : {}
  const inputs0 = Array.isArray(base.inputs) ? (base.inputs as ShellInput[]) : []
  if (promoteTargetViolation(base, target)) {
    return { def: base, added: false, param: null, inputs: inputs0 }
  }
  const existing = readPromotedParams(base)
  const targetKey = paramSrcKey(target.nodeId, target.widgetKey)
  const found = existing.find((p) => hasSourceOf(p.promotedFrom) && paramSrcKey(p.promotedFrom.nodeId, p.promotedFrom.widgetKey) === targetKey)
  let param: PromotedParamDef | null = found || null
  if (!param) {
    const taken = [...inputs0, ...existing.map((p) => ({ id: p.id }))]
    const id = uniquePortId(taken, target.widgetKey || `param-${target.nodeId}-${existing.length}`)
    const name = String(target.name ?? target.label ?? target.widgetKey ?? '')
    const orderNum = Number(target.order)
    param = {
      id,
      name: name || String(target.widgetKey ?? ''),
      type: String(target.type ?? 'STRING'),
      defaultValue: target.defaultValue,
      order: Number.isFinite(orderNum) ? orderNum : existing.length,
      promotedFrom: { nodeId: String(target.nodeId), widgetKey: String(target.widgetKey) },
      source: 'internal',
    }
  }
  const merged = found ? existing : [...existing, param]
  const nextDef = writePromotedParams(base, merged)
  return { def: nextDef, added: !found, param, inputs: Array.isArray(nextDef.inputs) ? (nextDef.inputs as ShellInput[]) : [] }
}

/** 新建一个不绑定内部节点的参数（参数界面「新建参数」入口）。 */
export function createStandaloneParam(
  def: Record<string, unknown> | null | undefined,
  input: { key?: string; label?: string; type?: string; defaultValue?: unknown; order?: number; widget?: unknown; group?: string; help?: string; disabledWhen?: string; hiddenWhen?: string; folder?: string; folderType?: string; folderGroup?: string; joinnext?: boolean; nolabel?: boolean },
): { def: Record<string, unknown>; param: PromotedParamDef | null; added: boolean } {
  const base: Record<string, unknown> = isPlainObj(def) ? { ...def } : {}
  const existing = readPromotedParams(base)
  const label = String(input.label ?? input.key ?? '').trim()
  if (!label) return { def: base, param: null, added: false }
  const key = String(input.key ?? label).trim() || label
  if (existing.some((p) => p.id === key)) return { def: base, param: null, added: false }
  const orderNum = Number(input.order)
  const param: PromotedParamDef = {
    id: key,
    name: label,
    type: String(input.type ?? 'STRING'),
    defaultValue: input.defaultValue,
    order: Number.isFinite(orderNum) ? orderNum : existing.length,
    promotedFrom: { nodeId: '', widgetKey: '' },
    source: 'new',
    ...(isPlainObj(input.widget) ? { widget: clone(input.widget) } : {}),
    ...(input.group ? { group: String(input.group) } : {}),
    ...(input.help ? { help: String(input.help) } : {}),
    ...(input.disabledWhen ? { disabledWhen: String(input.disabledWhen) } : {}),
    ...(input.hiddenWhen ? { hiddenWhen: String(input.hiddenWhen) } : {}),
    ...(input.folder ? { folder: String(input.folder) } : {}),
    ...(input.folderType ? { folderType: String(input.folderType) } : {}),
    ...(input.folderGroup ? { folderGroup: String(input.folderGroup) } : {}),
    ...(input.joinnext ? { joinnext: true } : {}),
    ...(input.nolabel ? { nolabel: true } : {}),
  }
  const nextDef = writePromotedParams(base, [...existing, param])
  return { def: nextDef, param, added: true }
}

/** 按持久化顺序排端口（拆轴后端口只放连线口，此函数保留兼容，不再把参数格混进端口）。 */
export function orderPortsByPromotedParams<T extends ShellInput>(inputs: T[], params: PromotedParamDef[] | null | undefined): T[] {
  if (!Array.isArray(inputs) || inputs.length < 2 || !Array.isArray(params) || !params.length) return inputs
  const orderOf = new Map<string, number>()
  for (const p of params) {
    orderOf.set(p.id, p.order)
    if (hasSourceOf(p.promotedFrom)) orderOf.set(paramSrcKey(p.promotedFrom.nodeId, p.promotedFrom.widgetKey), p.order)
  }
  const rankOf = (port: T): number | undefined => {
    const pf = isPlainObj(port) && isPlainObj(port.promotedFrom) ? port.promotedFrom : null
    if (pf) {
      const bySrc = orderOf.get(paramSrcKey(pf.nodeId, pf.widgetKey))
      if (bySrc !== undefined) return bySrc
    }
    return orderOf.get(String((isPlainObj(port) ? port.id : '') ?? ''))
  }
  const slots: number[] = []
  const items: Array<{ p: T; r: number; i: number }> = []
  inputs.forEach((p, i) => {
    const r = rankOf(p)
    if (r === undefined) return
    slots.push(i)
    items.push({ p, r, i })
  })
  if (items.length < 2) return inputs
  items.sort((a, b) => (a.r - b.r) || (a.i - b.i))
  const out = inputs.slice()
  slots.forEach((slot, k) => { out[slot] = items[k].p })
  return out
}

/** 撤销提升参数：从 paramInterface 移除（同时清掉旧形态端口）。 */
export function revokePromotedParam(
  def: Record<string, unknown> | null | undefined,
  portId: string,
): { def: Record<string, unknown>; revoked: ShellInput | undefined } {
  const base: Record<string, unknown> = isPlainObj(def) ? { ...def } : {}
  const inputs = Array.isArray(base.inputs) ? (base.inputs as ShellInput[]) : []
  const r = revokePromotedInput(inputs, portId)
  const all = readPromotedParams(base)
  const target = all.find((p) => p.id === String(portId))
  const pf = isPlainObj(r.revoked?.promotedFrom) ? r.revoked!.promotedFrom : null
  const key = pf ? paramSrcKey(pf.nodeId, pf.widgetKey) : ''
  const left = all.filter((p) => {
    if (p.id === String(portId)) return false
    if (target && hasSourceOf(target.promotedFrom)) {
      return paramSrcKey(p.promotedFrom.nodeId, p.promotedFrom.widgetKey) !== paramSrcKey(target.promotedFrom.nodeId, target.promotedFrom.widgetKey)
    }
    return !key || !hasSourceOf(p.promotedFrom) || paramSrcKey(p.promotedFrom.nodeId, p.promotedFrom.widgetKey) !== key
  })
  const nextBase = { ...base, inputs: r.inputs }
  return { def: writePromotedParams(nextBase, left), revoked: r.revoked }
}

/** 壳 inputs[] 的宽松元素 (普通接口端口可能只有 id/label/type, 无 promotedFrom) */
type ShellInput = Record<string, unknown>

/** 提升描述 */
export interface PromoteTarget {
  nodeId: string
  widgetKey: string
  label?: string
  name?: string
  type?: string
  defaultValue?: unknown
  order?: number
}

// ─── 提升 ────────────────────────────────────────────────────────────────

/**
 * 给接口段的一格挑一个不撞车的 id（同名把手不同节点 / 同名端口重复暴露都靠它分开）。
 * 导出理由：`promoteWidgetToInput`（输入侧新格）与子图边界块「拖一根线长一格」（，
 * 输入/输出两侧都要）问的是同一件事 —— 「这一串名字已经被谁占了」。两处各写一遍 while
 * 去重，早晚一份肯加 `_1` 一份不肯，那时界面上两格同名而边数据里只有一个落点。
 */
export function uniquePortId(taken: Array<{ id?: unknown }> | null | undefined, base: string): string {
  const list = Array.isArray(taken) ? taken : []
  const seed = String(base || '').trim() || 'port'
  let id = seed
  let n = 1
  while (list.some((p) => String(p?.id ?? '') === id)) id = `${seed}_${n++}`
  return id
}

/**
 * 提升: 把子图内某节点的 widget 暴露为壳输入端口。
 *  - inputs 为壳当前的 inputs[] (不会被原地修改, 返回新数组);
 *  - 幂等: 已存在同 (nodeId, widgetKey) 的提升端口 → 直接返回原数组 (added=false);
 *  - id 冲突时追加序号避免重复 (杜绝对同一约束的隐性覆盖)。
 * @param inputs 壳 inputs[] (可能 undefined → 按空处理)
 * @param target 提升目标 { nodeId, widgetKey, label?, type? }
 * @returns { inputs, added } added=true 表示新增一条提升端口
 */
export function promoteWidgetToInput(
  inputs: ShellInput[] | null | undefined,
  target: PromoteTarget,
): { inputs: ShellInput[]; added: boolean } {
  const src = Array.isArray(inputs) ? inputs : []
  const dup = src.findIndex(
    (i) =>
      typeof i === 'object' &&
      i.promotedFrom &&
      (i.promotedFrom as { nodeId?: string; widgetKey?: string }).nodeId === target.nodeId &&
      (i.promotedFrom as { nodeId?: string; widgetKey?: string }).widgetKey === target.widgetKey,
  )
  if (dup >= 0) return { inputs: src, added: false }

  const id = uniquePortId(src, target.widgetKey || `in-${target.nodeId}-${src.length}`)
  const orderNum = Number(target.order)
  const entry: PromotedInput = {
    id,
    label: target.label ?? target.name ?? target.widgetKey,
    name: target.name ?? target.label ?? target.widgetKey,
    type: target.type ?? 'STRING',
    order: Number.isFinite(orderNum) ? orderNum : src.length,
    promotedFrom: { nodeId: target.nodeId, widgetKey: target.widgetKey },
  }
  if (target.defaultValue !== undefined) entry.defaultValue = target.defaultValue
  return { inputs: [...src, entry], added: true }
}

// ─── 撤销 ────────────────────────────────────────────────────────────────

/**
 * 撤销提升: 移除壳 inputs[] 中的一条提升端口。
 *  - 返回被移除端口本身 (revoked 真源 → undefined), 调用方应据此断开该端口上已挂的连线并提示,
 *    禁止静默丢数据 (V3);
 *  - 非提升端口 (无 promotedFrom) 也可被移除 (返回该端口), 语义一致。
 * @param inputs 壳 inputs[]
 * @param inputId 要移除的端口 id
 * @returns { inputs, revoked } revoked = 被移除的端口 (未找到 → undefined)
 */
export function revokePromotedInput(
  inputs: ShellInput[] | null | undefined,
  inputId: string,
): { inputs: ShellInput[]; revoked: ShellInput | undefined } {
  const src = Array.isArray(inputs) ? inputs : []
  const idx = src.findIndex((i) => i && i.id === inputId)
  if (idx < 0) return { inputs: src, revoked: undefined }
  const revoked = src[idx]
  const next = src.slice()
  next.splice(idx, 1)
  return { inputs: next, revoked }
}

// ─── 取值解析 (连线值 > widget 自身值, 唯一真相) ───────────────────────

/**
 * 解析某提升端口的最终取值:
 *  - 该端口有连线输入 (hasHookConnection=true) → 用连线值 (hookValue);
 *  - 未接线 → 回退 widget 自身值 (widgetValue, ComfyUI 语义, 功能不回归);
 * @param hookValue          连线输入值 (壳端口被外部接线时)
 * @param hasHookConnection 该端口当前是否有连线
 * @param widgetValue       内部 widget 自身值 (未接线时兜底)
 * @returns { value, source: 'wire' | 'widget' }
 */
export function resolvePromotedValue(
  hookValue: unknown,
  hasHookConnection: boolean,
  widgetValue: unknown,
): { value: unknown; source: 'wire' | 'widget' } {
  if (hasHookConnection) return { value: hookValue, source: 'wire' }
  return { value: widgetValue, source: 'widget' }
}

/** 判断某壳端口是否为提升端口 (带 promotedFrom 标记) */
export function isPromotedInput(input: ShellInput | null | undefined): boolean {
  return !!(input && typeof input === 'object' && input.promotedFrom)
}

/**
 * 执行引擎接线 (V2/V3): 批量把「壳提升端口被接线」的值注入内部 widget 取值表。
 *  - 遍历壳 inputs[], 取带 promotedFrom 且「在该次执行已被连线提供值」的条目;
 *  - 命中 → 对该 widgetKey 用连线值覆盖 (ComfyUI 语义 连线值>widget 自身值);
 *  - 返回新对象, 不污染原 wv (提升取值是执行期快照, 不改节点持久 widgetValues);
 *  - 未接线的提升端口不写入 → executor 自然回落 widget 自身值 (功能不回归)。
 * @param wv              执行期 widget 取值表 (节点 data.widgetValues 引用, 仅读)
 * @param shellInputs     壳 inputs[] (含 promotedFrom 标记)
 * @param hookInputs      本节点从连线收集到的输入 { 端口id: hookValue }
 * @returns 应用提升覆盖后的新 widget 取值表 (纯值, 无提升命中等同原对象浅拷贝)
 */

/**
 * 判断某壳 inputs[] 是否存在指向指定内部 widget 的提升端口
 * (UI/引擎共用: 判断「该 widget 是否已被提升暴露为壳输入」)。
 */
export function findPromotionForWidget(
  shellInputs: ShellInput[] | null | undefined,
  nodeId: string,
  widgetKey: string,
): ShellInput | undefined {
  if (!Array.isArray(shellInputs)) return undefined
  return shellInputs.find(
    (i) =>
      i &&
      typeof i === 'object' &&
      (i as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom?.nodeId === nodeId &&
      (i as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom?.widgetKey === widgetKey,
  )
}

/**
 * 子图执行前按节点浅拷（`data` 与 `data.widgetValues` 各拷一层）。
 * 提升注入语义是「本轮执行期快照」，就地写入会污染节点持久数据 —— 下一轮运行、或另一个
 * 引用同一子图对象的节点，会拿到上一轮的连线值（跨 run / 跨实例串值）。
 */
export function cloneNodesForRun(
  nodes: { id?: string; data?: Record<string, unknown> }[] | undefined | null,
): { id?: string; data?: Record<string, unknown> }[] {
  if (!Array.isArray(nodes)) return []
  return nodes.map((n) => {
    if (!n || typeof n !== 'object') return n
    const copy: { id?: string; data?: Record<string, unknown> } = { ...n }
    if (copy.data && typeof copy.data === 'object') {
      copy.data = { ...copy.data }
      const wv = copy.data.widgetValues
      if (wv && typeof wv === 'object') copy.data.widgetValues = { ...(wv as Record<string, unknown>) }
    }
    return copy
  })
}

/**
 * 容器子图执行接线 (V2/V3): 把壳提升端口在本次执行收到的连线值, 写进子图内对应节点
 * 的 widgetValues (执行期快照)。ComfyUI 语义: 连线值 > widget 自身值 —— 只有被接线的
 * 提升端口才覆盖; 未接线的保持原 widget 值 (功能不回归)。
 *  - 纯读壳 inputs[] 里所有 promotedFrom, 不做任何按 type 分支 (P3);
 *  - ⚠️ 就地写入 ⇒ 调用方必须先经 cloneNodesForRun 传副本 (stream-01 P1)，
 *    否则写穿到节点持久数据;
 * @param subNodes        子图节点数组 (将被就地写入对应节点 data.widgetValues)
 * @param shellInputs     壳 inputs[] (含 promotedFrom)
 * @param hookInputs      容器本次执行从连线收集到的输入 { 端口id: value }
 * @returns 被覆盖的内部节点 id 列表 (空数组 = 无提升命中)
 */
export function injectPromotedValuesIntoSubgraph(
  subNodes: { id?: string; data?: Record<string, unknown> }[],
  shellInputs: ShellInput[] | null | undefined,
  hookInputs: Record<string, unknown> | null | undefined,
): string[] {
  if (!Array.isArray(subNodes)) return []
  if (!Array.isArray(shellInputs)) return []
  const hooks = hookInputs && typeof hookInputs === 'object' ? hookInputs : {}
  const injected: string[] = []
  for (const input of shellInputs) {
    if (!input || typeof input !== 'object') continue
    const promotedFrom = (input as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom
    if (!promotedFrom || typeof promotedFrom !== 'object') continue
    const { nodeId, widgetKey } = promotedFrom
    if (!nodeId || !widgetKey) continue
    const inputId = (input as { id?: string }).id
    // 只有该端口在本轮执行被连线提供值才覆盖 (连线值>widget 自身值)
    if (!inputId || !(inputId in hooks)) continue
    const target = subNodes.find((n) => n && String(n.id) === String(nodeId))
    if (!target) continue
    if (!target.data || typeof target.data !== 'object') target.data = {}
    if (!target.data.widgetValues || typeof target.data.widgetValues !== 'object') target.data.widgetValues = {}
    ;(target.data.widgetValues as Record<string, unknown>)[widgetKey] = hooks[inputId]
    injected.push(String(nodeId))
  }
  return injected
}

/** 依据传入解析 src_string 的引用 (供调试/治理) */
