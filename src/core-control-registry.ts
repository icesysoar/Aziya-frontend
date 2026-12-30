// 控件编排：控件类型注册表 + 布局清洗/序列化。
// 纯模块：零求值期副作用、零 import（不碰壳 UI / 板实现），只持一份内存登记表。
//
// - registerControlType(def)：登记一个控件类型；重复登记同 id 以后来者覆盖并告警。
// - getControlType(id)：按 id 取类型定义（副本）；未登记返回 null。
// - listControlTypes()：只读快照（新数组，改快照不回写注册表）。
// - parseLayout(raw)：把节点 data.layout 的原始值清洗成 PlacedControl[]（非法项丢弃）。
// - serializeLayout(list)：持久化前的规整清洗（span 只收 1|2|4，order 规整为连续整数）。

export type ControlSlot = 'top' | 'stage' | 'bottom'

export interface PropDescriptor {
  /** 参数键名 */
  key: string
  /** 参数控件类型 */
  type: 'string' | 'text' | 'number' | 'boolean' | 'enum' | 'color' | 'items'
  /** 面板展示名 */
  label: string
  /** enum 类型的候选项 */
  options?: { value: string; label: string }[]
  /** number 类型下界 */
  min?: number
  /** number 类型上界 */
  max?: number
  /** number 类型步长 */
  step?: number
  /** 声明层提供的默认值，实例化时合入 props */
  defaultValue?: unknown
}

export interface ControlTypeDef {
  /** 类型 id（登记键） */
  id: string
  /** 面板展示名 */
  label: string
  /** 缺省落位区域 */
  defaultSlot: ControlSlot
  /** 缺省跨格数（只允许 1|2|4） */
  defaultSpan: 1 | 2 | 4
  /** 是否复合控件（内部可再挂子控件） */
  composite?: boolean
  /** 可配置参数描述表 */
  propDescriptors?: PropDescriptor[]
}

export interface PlacedControl {
  /** 实例 id（画布内唯一） */
  id: string
  /** 控件类型 id；未知类型保留原样，清洗只负责形状 */
  typeId: string
  /** 所在区域 */
  slot: ControlSlot
  /** 区内排序号 */
  order: number
  /** 跨格数（只允许 1|2|4） */
  span: 1 | 2 | 4
  /** 参数值 */
  props: Record<string, unknown>
}

export interface SlotTemplate {
  /** 顶栏控件数 */
  top: number
  /** 是否启用舞台区 */
  stage: boolean
  /** 底栏控件数 */
  bottom: number
}

const SPAN_WHITELIST = new Set([1, 2, 4])
const SLOT_WHITELIST = new Set<ControlSlot>(['top', 'stage', 'bottom'])

/** 模块内登记表：类型 id -> 定义副本。只有 registerControlType 触碰它，读侧一律出副本。 */
const registry = new Map<string, ControlTypeDef>()

function cloneTypeDef(def: ControlTypeDef): ControlTypeDef {
  return Object.freeze({
    ...def,
    propDescriptors: def.propDescriptors
      ? def.propDescriptors.map((p) => Object.freeze({ ...p, options: p.options ? p.options.map((o) => ({ ...o })) : undefined }))
      : undefined,
  })
}

/**
 * 登记一个控件类型。重复登记同 id 以后来者覆盖并告警（无 ctx 注入通道，走 console.warn）。
 * 非法输入（无 id / 缺 defaultSlot）直接忽略，返回 false。
 */
export function registerControlType(def: ControlTypeDef, ctx?: { warn?: (msg: string) => void }): boolean {
  const id = typeof def?.id === 'string' ? def.id.trim() : ''
  if (!id) return false
  if (!def.defaultSlot || !SLOT_WHITELIST.has(def.defaultSlot)) return false
  const span = SPAN_WHITELIST.has(def.defaultSpan) ? def.defaultSpan : 1
  const entry = cloneTypeDef({ ...def, id, defaultSpan: span })
  const warn = typeof ctx?.warn === 'function' ? ctx.warn : (msg: string) => console.warn(msg)
  if (registry.has(id)) {
    warn(`[core-control-registry] 控件类型 "${id}" 重复登记：以后来者覆盖先前定义。`)
  }
  registry.set(id, entry)
  return true
}

/** 按 id 取类型定义（冻结副本）；未登记返回 null。 */
export function getControlType(id: string): ControlTypeDef | null {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return null
  const hit = registry.get(key)
  return hit ? { ...hit } : null
}

/** 只读快照：新数组；改动返回值不影响注册表。 */
export function listControlTypes(): readonly ControlTypeDef[] {
  return Array.from(registry.values(), (def) => Object.freeze({ ...def }))
}

/** 仅供测试：清空注册表（生产代码不要调）。 */
export function __resetControlTypesForTest(): void {
  registry.clear()
}

function normalizeSpan(value: unknown): 1 | 2 | 4 | null {
  const n = typeof value === 'number' ? value : Number(value)
  return SPAN_WHITELIST.has(n) ? (n as 1 | 2 | 4) : null
}

/**
 * 清洗一份控件布局：非法项丢弃（缺 id / 缺 typeId / slot 非法 / span 不在 {1,2,4}），
 * 未知 typeId 保留原样（清洗只负责形状）；同 slot 内按原 order（缺省排最后）稳定排序后
 * 把 order 规整为从 0 起的连续整数。raw 不是数组时返回 null。
 */
export function parseLayout(raw: unknown): PlacedControl[] | null {
  if (!Array.isArray(raw)) return null
  const kept: (PlacedControl & { __origOrder: number })[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    const typeId = typeof rec.typeId === 'string' ? rec.typeId.trim() : ''
    if (!id || !typeId) continue
    const slot = rec.slot
    if (slot !== 'top' && slot !== 'stage' && slot !== 'bottom') continue
    const span = normalizeSpan(rec.span)
    if (span === null) continue
    const order = typeof rec.order === 'number' && Number.isFinite(rec.order) ? rec.order : Number.MAX_SAFE_INTEGER
    const props = rec.props && typeof rec.props === 'object' && !Array.isArray(rec.props) ? { ...(rec.props as Record<string, unknown>) } : {}
    kept.push({ id, typeId, slot, order: 0, span, props, __origOrder: order })
  }
  // 稳定排序：同 slot 按原 order，再按 id 兜底保证确定性
  kept.sort((a, b) => (a.__origOrder - b.__origOrder) || a.id.localeCompare(b.id))
  const orderCursor = new Map<ControlSlot, number>()
  return kept.map(({ __origOrder: _o, ...rec }) => {
    const next = (orderCursor.get(rec.slot) ?? 0)
    orderCursor.set(rec.slot, next + 1)
    return { ...rec, order: next }
  })
}

/**
 * 持久化前的规整清洗：与 parseLayout 同一套形状判据（非法项丢弃、span 只收 1|2|4、
 * order 按 slot 规整为连续整数），供 serializeLayout 落盘前调用。
 */
export function serializeLayout(list: PlacedControl[]): PlacedControl[] {
  const cleaned = parseLayout(list)
  return cleaned ?? []
}