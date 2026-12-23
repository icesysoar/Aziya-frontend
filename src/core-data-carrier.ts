/**
 * core-data-carrier.ts — 四层属性数据载体（零依赖叶子，前后端共读）。
 *
 * 为什么独立：载体是数据形状，不依赖 node-registry / vue / 执行引擎。判据只认
 * 标记 + levels + topology，谁要读写属性都调这里的 readAttribute（覆盖链单点），
 * 不许各处重写一遍（那会让「细盖粗」在各节点里长成不同样子）。
 *
 * 兼容根：可选包裹。老输出没有 __carrier__ → isDataCarrier=false → 引擎/投影走原路，
 * 逐字节不变。这是「老工作流行为逐例不变」的根。
 *
 * Houdini 同构（attrs.html 实访）：detail/primitive/point/vertex 四层；同名属性按
 * vertex > point > primitive > detail 回退；detail 只有一份（固定 index 0）；
 * 通用名 P/N/v/id/uv/Cd 由注册表约束默认类型与默认粒度。
 */

import { evalParamExpression } from './core-expr-eval.ts'

/** 四层粒度，顺序即覆盖优先级（细 → 粗），下标越小越先被查 */
export const ATTRIBUTE_LEVELS = ['vertex', 'point', 'primitive', 'detail'] as const
export type AttributeLevel = typeof ATTRIBUTE_LEVELS[number]

/** 属性类型闭表（先落 7 类，dict/array<dict> 后续票） */
export const ATTRIBUTE_TYPES = ['int', 'float', 'vector', 'vector2', 'vector4', 'string', 'array'] as const
export type AttributeType = typeof ATTRIBUTE_TYPES[number]

/** 一层属性表：元素序号 → {属性名: 值}。detail 层固定用 index 0 */
export type AttributeTable = Record<number, Record<string, unknown>>

/** 统一数据载体（可选包裹：老数据不经此形状，行为零改） */
export interface DataCarrier {
  __carrier__: 'aziya.geo.v1'
  levels: {
    detail?: AttributeTable
    primitive?: AttributeTable
    point?: AttributeTable
    vertex?: AttributeTable
  }
  /** vertex → 所属 point / primitive 的归属表（跨层回退时的元素映射） */
  topology?: { vertexPoint?: Record<number, number>; vertexPrim?: Record<number, number> }
  [k: string]: unknown
}

/** 通用属性约定名 → 默认类型 + 默认粒度（只注册，不解析表达式） */
export const COMMON_ATTRIBUTES = {
  P: { type: 'vector', defaultLevel: 'point' },
  N: { type: 'vector', defaultLevel: 'point' },
  v: { type: 'vector', defaultLevel: 'point' },
  id: { type: 'int', defaultLevel: 'point' },
  name: { type: 'string', defaultLevel: 'primitive' },
  uv: { type: 'vector2', defaultLevel: 'vertex' },
  Cd: { type: 'vector', defaultLevel: 'point' },
  instance: { type: 'string', defaultLevel: 'detail' },
} as const satisfies Record<string, { type: AttributeType; defaultLevel: AttributeLevel }>

/** 判别：只有带唯一标记且 levels 是普通对象才算载体，其余（老输出/半截数据）一律不是 */
export function isDataCarrier(v: unknown): v is DataCarrier {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  if (o.__carrier__ !== 'aziya.geo.v1') return false
  const levels = o.levels
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return false
  const proto = Object.getPrototypeOf(levels)
  return proto === Object.prototype || proto === null
}

/**
 * 跨层回退时把元素号映射到目标层的元素号。
 *  - detail 只有一份 → 永远 0；
 *  - vertex 起点 → point/primitive 查归属表（没有归属表就退回同号，兼容简易载体）；
 *  - 其余（point↔primitive 等）保持同号。
 */
function elementAt(carrier: DataCarrier, from: AttributeLevel, fromElement: number, to: AttributeLevel): number {
  if (to === 'detail') return 0
  if (from === 'vertex' && to === 'point') return carrier.topology?.vertexPoint?.[fromElement] ?? fromElement
  if (from === 'vertex' && to === 'primitive') return carrier.topology?.vertexPrim?.[fromElement] ?? fromElement
  return fromElement
}

/** 读某元素属性：细 → 粗回退。本层无此元素/此名，就往粗一层找，全没有不猜默认 */
export function readAttribute(
  carrier: DataCarrier,
  level: AttributeLevel,
  element: number,
  name: string,
): { value: unknown; foundAt: AttributeLevel | null } {
  const start = ATTRIBUTE_LEVELS.indexOf(level)
  if (start < 0) return { value: undefined, foundAt: null }
  for (let i = start; i < ATTRIBUTE_LEVELS.length; i++) {
    const lv = ATTRIBUTE_LEVELS[i]
    const table: AttributeTable | undefined = carrier.levels?.[lv]
    if (!table) continue
    const rec = table[elementAt(carrier, level, element, lv)]
    if (rec && Object.prototype.hasOwnProperty.call(rec, name)) {
      return { value: rec[name], foundAt: lv }
    }
  }
  return { value: undefined, foundAt: null }
}

/** 写某元素属性（指定粒度，不做覆盖）。detail 固定 index 0 */
export function writeAttribute(
  carrier: DataCarrier,
  level: AttributeLevel,
  element: number,
  name: string,
  value: unknown,
): void {
  if (!isDataCarrier(carrier) || !(ATTRIBUTE_LEVELS as readonly string[]).includes(level)) return
  if (level !== 'detail' && (!Number.isInteger(element) || element < 0)) return
  const idx = level === 'detail' ? 0 : element
  const levels = carrier.levels
  const table: AttributeTable = levels[level] ?? (levels[level] = {} as AttributeTable)
  const rec = table[idx] ?? (table[idx] = {})
  rec[name] = value
}

/** 受控删除单点：仅删指定层/元素的属性键，不走覆盖链回退 */
export function deleteAttribute(carrier: DataCarrier, level: AttributeLevel, element: number, name: string): void {
  if (!isDataCarrier(carrier) || !(ATTRIBUTE_LEVELS as readonly string[]).includes(level)) return
  if (level !== 'detail' && (!Number.isInteger(element) || element < 0)) return
  const table: AttributeTable | undefined = carrier.levels[level]
  if (!table) return
  const rec = table[level === 'detail' ? 0 : element]
  if (!rec || !Object.prototype.hasOwnProperty.call(rec, name)) return
  delete rec[name]
}

/** 只读目标层属性键（不回退），用于改名的存在性判定与取值 */
function readAttributeAt(carrier: DataCarrier, level: AttributeLevel, element: number, name: string): { exists: boolean; value: unknown } {
  const table: AttributeTable | undefined = carrier.levels[level]
  const rec = table?.[level === 'detail' ? 0 : element]
  if (!rec || !Object.prototype.hasOwnProperty.call(rec, name)) return { exists: false, value: undefined }
  return { exists: true, value: cloneCarrier(rec[name]) }
}

const TYPE_META_KEY = '__attributeTypes__'
type TypeMeta = Record<string, AttributeType>

function typeKey(level: AttributeLevel, element: number, name: string): string {
  return `${level}:${level === 'detail' ? 0 : element}:${name}`
}

function getTypeMeta(carrier: DataCarrier): TypeMeta | null {
  const meta = (carrier as Record<string, unknown>)[TYPE_META_KEY]
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null
  return meta as TypeMeta
}

function setTypeMeta(carrier: DataCarrier, key: string, type: AttributeType | null): void {
  const prev = getTypeMeta(carrier)
  const meta: TypeMeta = {}
  if (prev) for (const [k, v] of Object.entries(prev)) if (k !== key) meta[k] = v
  if (type !== null) meta[key] = type
  Object.defineProperty(carrier, TYPE_META_KEY, { value: meta, enumerable: false, configurable: true, writable: true })
}

function cloneCarrier<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneCarrier) as unknown as T
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v)) out[k] = cloneCarrier(val)
    const meta = (v as Record<string, unknown>)[TYPE_META_KEY]
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      Object.defineProperty(out, TYPE_META_KEY, { value: cloneCarrier(meta), enumerable: false, configurable: true, writable: true })
    }
    return out as T
  }
  return v
}

/** 通用原语参数形状：不同原语按需校验各自必填字段 */
export interface PrimitiveParams {
  level?: AttributeLevel
  element?: number
  name?: string
  oldName?: string
  newName?: string
  type?: AttributeType
  value?: unknown
  expression?: string
  vars?: Record<string, unknown>
}

export type PrimitiveName = 'create' | 'delete' | 'rename' | 'cast' | 'set'
export type PrimitiveFn = (carrier: DataCarrier, params: PrimitiveParams) => DataCarrier

function requireLevel(params: PrimitiveParams): AttributeLevel {
  const level = params.level
  if (typeof level !== 'string' || !(ATTRIBUTE_LEVELS as readonly string[]).includes(level)) {
    throw new Error(`原语参数 level 非法: ${String(level)}`)
  }
  return level as AttributeLevel
}

function requireElement(level: AttributeLevel, params: PrimitiveParams): number {
  if (level === 'detail') return 0
  const element = params.element
  if (!Number.isInteger(element) || (element as number) < 0) {
    throw new Error(`原语参数 element 非法: ${String(element)}`)
  }
  return element as number
}

function requireName(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v) throw new Error(`原语参数 ${label} 非法: ${String(v)}`)
  return v
}

function requireType(v: unknown): AttributeType {
  if (typeof v !== 'string' || !(ATTRIBUTE_TYPES as readonly string[]).includes(v)) {
    throw new Error(`原语参数 type 不在 7 类型闭表内: ${String(v)}`)
  }
  return v as AttributeType
}

const NUM_TOKEN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function numericList(text: string): number[] | null {
  const s = text.trim().replace(/^\[/, '').replace(/\]$/, '')
  if (!s) return null
  const out: number[] = []
  for (const p of s.split(/[\s,]+/).filter(Boolean)) {
    if (!NUM_TOKEN.test(p)) return null
    const n = Number(p)
    if (!Number.isFinite(n)) return null
    out.push(n)
  }
  return out
}

function convertValue(value: unknown, type: AttributeType, name: string): unknown {
  const fail = (): never => {
    throw new Error(`cast 失败: 属性「${name}」无法转换为 ${type}（值 ${JSON.stringify(value)}）`)
  }
  if (type === 'int' || type === 'float') {
    let n = 0
    if (typeof value === 'number') n = value
    else if (typeof value === 'string' && NUM_TOKEN.test(value.trim())) n = Number(value.trim())
    else fail()
    if (!Number.isFinite(n) || (type === 'int' && !Number.isInteger(n))) fail()
    return n
  }
  const vecLen = type === 'vector' ? 3 : type === 'vector2' ? 2 : type === 'vector4' ? 4 : 0
  if (vecLen) {
    let nums: number[] | null = null
    if (Array.isArray(value)) {
      if (value.length !== vecLen || !value.every((x) => typeof x === 'number' && Number.isFinite(x))) fail()
      nums = value as number[]
    } else if (typeof value === 'string') {
      nums = numericList(value)
      if (!nums || nums.length !== vecLen) fail()
    } else fail()
    return [...(nums as number[])]
  }
  if (type === 'string') {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
    if (Array.isArray(value)) return JSON.stringify(value)
    return fail()
  }
  if (Array.isArray(value)) return cloneCarrier(value)
  if (typeof value === 'number' || typeof value === 'boolean') return [value]
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch { /* 非数组字符串按 array 判错 */ }
    return fail()
  }
  return fail()
}

function defaultValue(type: AttributeType): unknown {
  if (type === 'int' || type === 'float') return 0
  if (type === 'vector') return [0, 0, 0]
  if (type === 'vector2') return [0, 0]
  if (type === 'vector4') return [0, 0, 0, 0]
  if (type === 'string') return ''
  return []
}

/** create：在指定粒度/元素创建新属性，同名冲突报错，类型声明挂非枚举元数据 */
export function createPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('create: 输入不是 aziya.geo.v1 载体')
  const level = requireLevel(params)
  const element = requireElement(level, params)
  const name = requireName(params.name, 'name')
  const type = requireType(params.type)
  if (readAttribute(carrier, level, element, name).foundAt !== null) {
    throw new Error(`create: 属性「${name}」在 ${level}/${element} 已存在（含覆盖链）`)
  }
  const value = 'value' in params && params.value !== undefined
    ? convertValue(params.value, type, name)
    : defaultValue(type)
  const out = cloneCarrier(carrier)
  writeAttribute(out, level, element, name, value)
  setTypeMeta(out, typeKey(level, element, name), type)
  return out
}

/** delete：删除指定粒度/元素的属性，缺失不报错 */
export function deletePrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('delete: 输入不是 aziya.geo.v1 载体')
  const level = requireLevel(params)
  const element = requireElement(level, params)
  const name = requireName(params.name, 'name')
  const out = cloneCarrier(carrier)
  deleteAttribute(out, level, element, name)
  const key = typeKey(level, element, name)
  if (getTypeMeta(out)?.[key]) setTypeMeta(out, key, null)
  return out
}

/** rename：保留值改名，写入经 writeAttribute、删旧键经 deleteAttribute */
export function renamePrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('rename: 输入不是 aziya.geo.v1 载体')
  const level = requireLevel(params)
  const element = requireElement(level, params)
  const oldName = requireName(params.oldName, 'oldName')
  const newName = requireName(params.newName, 'newName')
  const out = cloneCarrier(carrier)
  if (oldName === newName) return out
  const oldAttr = readAttributeAt(carrier, level, element, oldName)
  if (!oldAttr.exists) return out
  if (readAttributeAt(carrier, level, element, newName).exists) {
    throw new Error(`rename: 目标属性「${newName}」在 ${level}/${element} 已存在`)
  }
  writeAttribute(out, level, element, newName, oldAttr.value)
  deleteAttribute(out, level, element, oldName)
  const oldKey = typeKey(level, element, oldName)
  const newKey = typeKey(level, element, newName)
  const t = getTypeMeta(out)?.[oldKey]
  if (t) {
    setTypeMeta(out, newKey, t)
    setTypeMeta(out, oldKey, null)
  }
  return out
}

/** cast：按 7 类型闭表转换，非法类型或转换失败即抛错 */
export function castPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('cast: 输入不是 aziya.geo.v1 载体')
  const level = requireLevel(params)
  const element = requireElement(level, params)
  const name = requireName(params.name, 'name')
  const type = requireType(params.type)
  const found = readAttribute(carrier, level, element, name)
  if (found.foundAt === null) throw new Error(`cast: 属性「${name}」不存在`)
  const converted = convertValue(found.value, type, name)
  const out = cloneCarrier(carrier)
  writeAttribute(out, level, element, name, converted)
  setTypeMeta(out, typeKey(level, element, name), type)
  return out
}

/** set：常量或受限表达式赋值，表达式走 evalParamExpression */
export function setPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('set: 输入不是 aziya.geo.v1 载体')
  const level = requireLevel(params)
  const element = requireElement(level, params)
  const name = requireName(params.name, 'name')
  const hasExpr = typeof params.expression === 'string' && params.expression.length > 0
  if (!hasExpr && !('value' in params)) {
    throw new Error(`set: 参数必须提供 value 或 expression（属性「${name}」）`)
  }
  const raw = hasExpr
    ? evalParamExpression(params.expression as string, params.vars ?? {})
    : params.value
  const declared = params.type === undefined ? null : requireType(params.type)
  const type: AttributeType | null = declared ?? (hasExpr ? 'float' : null)
  const value = type === null ? cloneCarrier(raw) : convertValue(raw, type, name)
  const out = cloneCarrier(carrier)
  writeAttribute(out, level, element, name, value)
  const key = typeKey(level, element, name)
  if (type !== null) setTypeMeta(out, key, type)
  else if (getTypeMeta(out)?.[key]) setTypeMeta(out, key, null)
  return out
}

/** 原语只读表：name → fn，供序列执行复用 */
export const PRIMITIVES: Readonly<Record<PrimitiveName, PrimitiveFn>> = Object.freeze({
  create: createPrimitive,
  delete: deletePrimitive,
  rename: renamePrimitive,
  cast: castPrimitive,
  set: setPrimitive,
})

export const PRIMITIVE_NAMES: readonly PrimitiveName[] = Object.freeze(Object.keys(PRIMITIVES) as PrimitiveName[])

/** 按原语名派发，未知名报错并带原语名 */
export function applyPrimitive(carrier: DataCarrier, name: PrimitiveName, params: PrimitiveParams): DataCarrier {
  if (!Object.prototype.hasOwnProperty.call(PRIMITIVES, name)) {
    throw new Error(`未知原语名: ${String(name)}`)
  }
  return PRIMITIVES[name](carrier, params ?? {})
}
