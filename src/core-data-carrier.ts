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

import { evalAttributeExpr, evalParamExpression, type AttributeLookup } from './core-expr-eval.ts'
import type { Schema, SchemaField, SchemaFieldType } from './core-schema-registry.ts'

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
 * 兼容入口：把裸数组自动包成载体（detail 空、point 放数组项），载体原样返回，
 * 非法值（null/undefined/标量/半截对象等）返回 null。不修改入参。
 */
export function asCarrier(v: unknown): DataCarrier | null {
  if (isDataCarrier(v)) return v
  if (!Array.isArray(v)) return null
  const point: AttributeTable = {}
  for (let i = 0; i < v.length; i++) point[i] = { value: v[i] }
  return { __carrier__: 'aziya.geo.v1', levels: { detail: {}, point } }
}

/** 类型化载体：值受 Schema 约束，schemaRef 指向 schema.name */
export interface TypedCarrier extends DataCarrier {
  __carrier__: 'aziya.geo.v1'
  schemaRef: string
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

function isJsonValue(v: unknown, seen: Set<object> = new Set()): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v !== 'object') return false
  if (seen.has(v)) return false
  seen.add(v)
  let ok: boolean
  if (Array.isArray(v)) ok = v.every((item) => isJsonValue(item, seen))
  else if (isPlainRecord(v)) ok = Object.values(v).every((item) => isJsonValue(item, seen))
  else ok = false
  seen.delete(v)
  return ok
}

function matchesFieldType(value: unknown, type: SchemaFieldType): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'json':
      return isJsonValue(value)
    case 'date':
      if (value instanceof Date) return Number.isFinite(value.getTime())
      return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
    default:
      return false
  }
}

/**
 * 按 Schema 校验 values 并产出类型化载体（不改既有裸值路径）。
 * 缺必填字段 / 类型不符 / 未知字段一律抛错；合法字段落入 detail 层 index 0。
 */
export function createTypedCarrier(schema: Schema, values: Record<string, unknown>): TypedCarrier {
  if (
    !schema || typeof schema !== 'object' ||
    typeof schema.name !== 'string' || schema.name.length === 0 ||
    !Array.isArray(schema.fields)
  ) {
    throw new Error('createTypedCarrier: schema 非法')
  }
  if (!isPlainRecord(values)) {
    throw new Error(`createTypedCarrier(${schema.name}): values 必须是普通对象`)
  }
  const declared = new Map<string, SchemaField>()
  for (const field of schema.fields) declared.set(field.name, field)
  for (const key of Object.keys(values)) {
    if (!declared.has(key)) {
      throw new Error(`createTypedCarrier(${schema.name}): 未知字段「${key}」`)
    }
  }
  const record: Record<string, unknown> = {}
  for (const field of schema.fields) {
    const present = Object.prototype.hasOwnProperty.call(values, field.name) && values[field.name] !== undefined
    if (!present) {
      if (field.required) {
        throw new Error(`createTypedCarrier(${schema.name}): 缺少必填字段「${field.name}」`)
      }
      continue
    }
    const value = values[field.name]
    if (!matchesFieldType(value, field.type)) {
      throw new Error(`createTypedCarrier(${schema.name}): 字段「${field.name}」类型不符，期望 ${field.type}`)
    }
    record[field.name] = value
  }
  return {
    __carrier__: 'aziya.geo.v1',
    schemaRef: schema.name,
    levels: { detail: { 0: record } },
  }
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

/** 组表键：非枚举挂在载体根，不污染属性键与 readAttribute */
export const GROUP_TABLE_KEY = '__groups__'
export type GroupTable = Partial<Record<AttributeLevel, Record<string, number[]>>>

function getGroupTable(carrier: DataCarrier): GroupTable | null {
  const t = (carrier as Record<string, unknown>)[GROUP_TABLE_KEY]
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null
  return t as GroupTable
}

function setGroupTable(carrier: DataCarrier, table: GroupTable): void {
  Object.defineProperty(carrier, GROUP_TABLE_KEY, { value: table, enumerable: false, configurable: true, writable: true })
}

/** 读某层指定组的成员下标（升序拷贝） */
export function readGroup(carrier: DataCarrier, level: AttributeLevel, groupName: string): number[] {
  return [...(getGroupTable(carrier)?.[level]?.[groupName] ?? [])]
}

/** 读已定义的组名（可限定层） */
export function readGroupNames(carrier: DataCarrier, level?: AttributeLevel): string[] {
  const t = getGroupTable(carrier)
  if (!t) return []
  if (level) return Object.keys(t[level] ?? {})
  return [...new Set(ATTRIBUTE_LEVELS.flatMap((lv) => Object.keys(t[lv] ?? {})))]
}

/**
 * 深拷贝任意值（数组/普通对象逐键 clone，原语原样返回）。
 *
 * 根标记 `__carrier__` 若被定义为非枚举（Object.defineProperty enumerable:false），
 * Object.entries 读不到它 → 克隆产物会丢标，isDataCarrier 变 false，applyPrimitive 链
 * 会把载体弄坏。这里按源的属性描述符补回：源非枚举 → defineProperty 非枚举；源可枚举
 * → 普通赋值（已随 entries 拷贝，无需重复）。
 */
export function cloneCarrier<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneCarrier) as unknown as T
  if (v && typeof v === 'object') {
    const src = v as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(src)) out[k] = cloneCarrier(val)
    if (isDataCarrier(v) && !Object.prototype.hasOwnProperty.call(out, '__carrier__')) {
      const desc = Object.getOwnPropertyDescriptor(src, '__carrier__')
      if (desc && desc.enumerable === true) {
        out.__carrier__ = src.__carrier__
      } else {
        Object.defineProperty(out, '__carrier__', {
          value: src.__carrier__,
          enumerable: false,
          configurable: true,
          writable: true,
        })
      }
    }
    const meta = (v as Record<string, unknown>)[TYPE_META_KEY]
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      Object.defineProperty(out, TYPE_META_KEY, { value: cloneCarrier(meta), enumerable: false, configurable: true, writable: true })
    }
    const groups = getGroupTable(v as unknown as DataCarrier)
    if (groups) {
      const copy: GroupTable = {}
      for (const [lv, names] of Object.entries(groups)) {
        copy[lv as AttributeLevel] = {}
        for (const [n, list] of Object.entries(names ?? {})) copy[lv as AttributeLevel]![n] = [...list]
      }
      setGroupTable(out as DataCarrier, copy)
    }
    return out as T
  }
  return v
}

/**
 * 读载体元数据快照（纯数据普通对象、JSON 安全）。无元数据 → 空 types / 空 groups。
 * 组表数组逐层深拷，不与载体内部引用共享。
 */
export function carrierMetaOf(carrier: DataCarrier): { types: Record<string, AttributeType>; groups: GroupTable } {
  const types: Record<string, AttributeType> = {}
  const meta = getTypeMeta(carrier)
  if (meta) for (const [k, t] of Object.entries(meta)) types[k] = t
  const groups: GroupTable = {}
  const table = getGroupTable(carrier)
  if (table) {
    for (const [lv, names] of Object.entries(table)) {
      if (!names || typeof names !== 'object' || Array.isArray(names)) continue
      const copy: Record<string, number[]> = {}
      for (const [n, list] of Object.entries(names)) copy[n] = Array.isArray(list) ? [...list] : []
      groups[lv as AttributeLevel] = copy
    }
  }
  return { types, groups }
}

/** 信封标记键与版本：不会与普通载体/老输出键集相撞 */
const ENVELOPE_MARK = '__aziyaCarrierEnvelope__'
const ENVELOPE_VERSION = 'aziya.geo.v1'

/**
 * 把载体打成 JSON 安全的普通可枚举信封：
 * `{ __aziyaCarrierEnvelope__: 'aziya.geo.v1', body: 显式可枚举的载体本体副本, meta: { types, groups } }`。
 * 非枚举的 __carrier__ / 类型表 / 组表在这里全部转为显式可枚举内容，
 * 使 JSON.parse(JSON.stringify(env)) / structuredClone(env) 后完全等值。
 */
export function packCarrierEnvelope(carrier: DataCarrier): Record<string, unknown> {
  const body: Record<string, unknown> = { __carrier__: carrier.__carrier__ === ENVELOPE_VERSION ? ENVELOPE_VERSION : carrier.__carrier__ }
  for (const [k, v] of Object.entries(carrier)) {
    if (k === '__carrier__' || k === TYPE_META_KEY || k === GROUP_TABLE_KEY) continue
    body[k] = cloneCarrier(v)
  }
  return {
    [ENVELOPE_MARK]: ENVELOPE_VERSION,
    body,
    meta: carrierMetaOf(carrier),
  }
}

/**
 * 从（JSON 往返 / structuredClone 后的）信封重建 DataCarrier：
 * 标记 + body 合法才返回载体，其余（普通对象/数组/null/标量/半截信封）一律 null。
 * __attributeTypes__ / __groups__ 按现有非枚举形态挂回（无元数据则不挂，不影响 readGroupNames）。
 */
export function unpackCarrierEnvelope(value: unknown): DataCarrier | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const env = value as Record<string, unknown>
  if (env[ENVELOPE_MARK] !== ENVELOPE_VERSION) return null
  const body = env.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  if (!isDataCarrier(body)) return null
  const b = body as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(b)) {
    if (k === TYPE_META_KEY || k === GROUP_TABLE_KEY) continue
    out[k] = cloneCarrier(v)
  }
  out.__carrier__ = ENVELOPE_VERSION
  const carrier = out as unknown as DataCarrier
  const metaRaw = env.meta
  if (metaRaw && typeof metaRaw === 'object' && !Array.isArray(metaRaw)) {
    const metaObj = metaRaw as Record<string, unknown>
    const rawTypes = metaObj.types
    if (rawTypes && typeof rawTypes === 'object' && !Array.isArray(rawTypes)) {
      const types: TypeMeta = {}
      for (const [k, t] of Object.entries(rawTypes as Record<string, unknown>)) {
        if (typeof t === 'string' && (ATTRIBUTE_TYPES as readonly string[]).includes(t)) types[k] = t as AttributeType
      }
      if (Object.keys(types).length) {
        Object.defineProperty(carrier, TYPE_META_KEY, { value: types, enumerable: false, configurable: true, writable: true })
      }
    }
    const rawGroups = metaObj.groups
    if (rawGroups && typeof rawGroups === 'object' && !Array.isArray(rawGroups)) {
      const table: GroupTable = {}
      for (const [lv, names] of Object.entries(rawGroups as Record<string, unknown>)) {
        if (!(ATTRIBUTE_LEVELS as readonly string[]).includes(lv)) continue
        if (!names || typeof names !== 'object' || Array.isArray(names)) continue
        const copy: Record<string, number[]> = {}
        for (const [n, list] of Object.entries(names as Record<string, unknown>)) {
          if (!Array.isArray(list)) continue
          copy[n] = list.filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
        }
        table[lv as AttributeLevel] = copy
      }
      if (Object.keys(table).length) {
        Object.defineProperty(carrier, GROUP_TABLE_KEY, { value: table, enumerable: false, configurable: true, writable: true })
      }
    }
  }
  return carrier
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
  groupName?: string
  group?: string
  groupNames?: string[]
  match?: string
  matchAttribute?: string
  range?: [number, number]
  elements?: number[]
  condition?: string
  scale?: number | number[]
  offset?: number | number[]
  invert?: boolean
  deleteGroup?: boolean
}

export type PrimitiveName = 'create' | 'delete' | 'rename' | 'cast' | 'set' | 'group' | 'blast' | 'transform'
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

/** set：常量或受限表达式赋值；表达式含 @属性 时走 evalAttributeExpr（覆盖链读载体），否则走 evalParamExpression */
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
    ? (String(params.expression).includes('@')
      ? evalAttributeExpr(params.expression as string, (name, level, element) => readAttribute(carrier, level, element, name).value)
      : evalParamExpression(params.expression as string, params.vars ?? {}))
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

// ─── U3：group / blast / transform 三原语 ────────────────────────────────────

type ExtendedTopology = NonNullable<DataCarrier['topology']> & { primitiveVertices?: number[][] }

function tableCount(table?: AttributeTable): number {
  if (!table) return 0
  const ks = Object.keys(table).map(Number).filter(Number.isFinite)
  return ks.length ? Math.max(...ks) + 1 : 0
}

function maxKeyPlusOne(map?: Record<number, number>): number {
  if (!map) return 0
  const ks = Object.keys(map).map(Number).filter(Number.isFinite)
  return ks.length ? Math.max(...ks) + 1 : 0
}

function maxValuePlusOne(map?: Record<number, number>): number {
  if (!map) return 0
  const vs = Object.values(map).map(Number).filter(Number.isFinite)
  return vs.length ? Math.max(...vs) + 1 : 0
}

function sortedKeys(map?: Record<number, number>): number[] {
  if (!map) return []
  return Object.keys(map).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
}

function topologyView(carrier: DataCarrier) {
  const t = carrier.topology as ExtendedTopology | undefined
  const vp: Record<number, number> = { ...(t?.vertexPoint ?? {}) }
  const vt: Record<number, number> = { ...(t?.vertexPrim ?? {}) }
  let pvs: number[][] | null = Array.isArray(t?.primitiveVertices) ? t!.primitiveVertices!.map((vs) => [...vs]) : null
  if (!pvs && (Object.keys(vp).length || Object.keys(vt).length)) {
    pvs = Array.from({ length: maxValuePlusOne(vt) }, () => [] as number[])
    for (const vk of sortedKeys(vt)) pvs[vt[vk]]?.push(vp[vk] ?? vk)
  }
  return { vertexPoint: vp, vertexPrim: vt, primitiveVertices: pvs ?? [], hasPrimitiveVertices: pvs !== null, hasTopology: !!t }
}

function elementIndicesOf(carrier: DataCarrier, level: AttributeLevel): number[] {
  if (level === 'detail') return carrier.levels.detail?.[0] ? [0] : []
  const t = topologyView(carrier)
  let count = tableCount(carrier.levels[level])
  if (level === 'point') count = Math.max(count, maxValuePlusOne(t.vertexPoint))
  if (level === 'primitive') count = Math.max(count, maxValuePlusOne(t.vertexPrim), t.primitiveVertices.length)
  if (level === 'vertex') count = Math.max(count, maxKeyPlusOne(t.vertexPoint), maxKeyPlusOne(t.vertexPrim))
  return Array.from({ length: count }, (_, i) => i)
}

function attrLookupAt(carrier: DataCarrier, level: AttributeLevel, element: number): AttributeLookup {
  return (name, lv, el) => {
    const bare = lv === 'point' && el === 0
    return readAttribute(carrier, bare ? level : lv, bare ? element : el, name).value
  }
}

const CONDITION_OPS = ['>=', '<=', '==', '!=', '>', '<']

function splitComparison(expr: string): { lhs: string; op: string; rhs: string } | null {
  let depth = 0
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth === 0 && (c === '>' || c === '<' || c === '=' || c === '!')) {
      const two = expr.slice(i, i + 2)
      const op = CONDITION_OPS.includes(two) ? two : c
      if (!CONDITION_OPS.includes(op)) throw new Error(`条件表达式比较符非法: ${expr}`)
      return { lhs: expr.slice(0, i), op, rhs: expr.slice(i + op.length) }
    }
  }
  return null
}

function evalCondition(expr: string, lookup: AttributeLookup): boolean {
  const cmp = splitComparison(expr)
  if (!cmp) return evalAttributeExpr(expr, lookup) !== 0
  const a = evalAttributeExpr(cmp.lhs, lookup)
  const b = evalAttributeExpr(cmp.rhs, lookup)
  switch (cmp.op) {
    case '>': return a > b
    case '<': return a < b
    case '>=': return a >= b
    case '<=': return a <= b
    case '==': return a === b
    default: return a !== b
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function selectElements(carrier: DataCarrier, params: PrimitiveParams, level: AttributeLevel, defaultAll: boolean): number[] {
  const universe = elementIndicesOf(carrier, level)
  const cond = params.condition ?? (defaultAll ? undefined : params.expression)
  const hasCriteria = Boolean(
    params.elements?.length || params.range || params.match !== undefined ||
    params.groupName || params.group || params.groupNames?.length || cond,
  )
  if (!hasCriteria) return defaultAll ? universe : []
  const selected = new Set<number>()
  if (params.elements) for (const e of params.elements) if (universe.includes(e)) selected.add(e)
  if (params.range) {
    const [lo, hi] = params.range
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Error(`原语参数 range 非法: ${String(params.range)}`)
    for (const i of universe) if (i >= lo && i <= hi) selected.add(i)
  }
  if (params.match !== undefined) {
    const re = new RegExp('^' + String(params.match).split('*').map(escapeRegExp).join('.*') + '$')
    const attr = params.matchAttribute ?? 'name'
    for (const i of universe) {
      const val = readAttribute(carrier, level, i, attr).value
      if (typeof val === 'string' && re.test(val)) selected.add(i)
    }
  }
  const names = [...(params.groupNames ?? []), ...(params.groupName ? [params.groupName] : []), ...(params.group ? [params.group] : [])]
  for (const n of names) for (const i of readGroup(carrier, level, n)) if (universe.includes(i)) selected.add(i)
  if (cond) {
    for (const i of universe) {
      if (evalCondition(cond, attrLookupAt(carrier, level, i))) selected.add(i)
    }
  }
  return [...selected].sort((a, b) => a - b)
}

function remapOf(universe: number[], removed: Set<number>): Record<number, number> {
  const map: Record<number, number> = {}
  let next = 0
  for (const i of universe) if (!removed.has(i)) map[i] = next++
  return map
}

function copyExtraFields(from: DataCarrier, to: DataCarrier): void {
  for (const [k, v] of Object.entries(from)) {
    if (k !== '__carrier__' && k !== 'levels' && k !== 'topology') (to as Record<string, unknown>)[k] = cloneCarrier(v)
  }
}

function remapTopology(t: ReturnType<typeof topologyView>, pointMap: Record<number, number>, primMap: Record<number, number>, vertMap: Record<number, number>): ExtendedTopology {
  const vp: Record<number, number> = {}
  const vt: Record<number, number> = {}
  for (const v of sortedKeys(t.vertexPoint)) {
    const nv = vertMap[v]
    const np = pointMap[t.vertexPoint[v]]
    if (nv !== undefined && np !== undefined) vp[nv] = np
  }
  for (const v of sortedKeys(t.vertexPrim)) {
    const nv = vertMap[v]
    const np = primMap[t.vertexPrim[v]]
    if (nv !== undefined && np !== undefined) vt[nv] = np
  }
  const out: ExtendedTopology = {}
  if (Object.keys(vp).length) out.vertexPoint = vp
  if (Object.keys(vt).length) out.vertexPrim = vt
  if (t.hasPrimitiveVertices) {
    out.primitiveVertices = []
    for (const [rawPi, nv] of Object.entries(primMap)) {
      out.primitiveVertices[nv] = (t.primitiveVertices[Number(rawPi)] ?? [])
        .map((p) => pointMap[p])
        .filter((p): p is number => p !== undefined)
    }
  }
  return out
}

function remapTypeMeta(from: DataCarrier, to: DataCarrier, maps: Partial<Record<AttributeLevel, Record<number, number> | null>>): void {
  const prev = getTypeMeta(from)
  if (!prev) return
  for (const [key, type] of Object.entries(prev)) {
    const parts = key.split(':')
    if (parts.length < 3) continue
    const lv = parts[0] as AttributeLevel
    if (!(ATTRIBUTE_LEVELS as readonly string[]).includes(lv)) continue
    const map = maps[lv]
    if (lv === 'detail') setTypeMeta(to, key, type)
    else if (map && map[Number(parts[1])] !== undefined) {
      setTypeMeta(to, typeKey(lv, map[Number(parts[1])], parts.slice(2).join(':')), type)
    }
  }
}

function blastCarrier(carrier: DataCarrier, level: AttributeLevel, selected: number[]): DataCarrier {
  const out = cloneCarrier(carrier)
  const removed = new Set(selected)
  const pointIds = elementIndicesOf(out, 'point')
  const primIds = elementIndicesOf(out, 'primitive')
  const vertIds = elementIndicesOf(out, 'vertex')
  const t = topologyView(out)
  const removedPoints = level === 'point' ? removed : new Set<number>()
  const removedPrims = level === 'primitive' ? removed : new Set<number>()
  const removedVerts = level === 'vertex' ? removed : new Set<number>()
  if (level === 'point') {
    for (const v of vertIds) if (removedPoints.has(t.vertexPoint[v])) removedVerts.add(v)
    for (const pi of primIds) {
      const vs = t.primitiveVertices[pi] ?? []
      if (!vs.length || vs.some((p) => removedPoints.has(p))) removedPrims.add(pi)
    }
    for (const v of vertIds) if (removedPrims.has(t.vertexPrim[v])) removedVerts.add(v)
  }
  if (level === 'primitive') for (const v of vertIds) if (removedPrims.has(t.vertexPrim[v])) removedVerts.add(v)
  if (level === 'vertex') for (const pi of primIds) if (!(t.primitiveVertices[pi] ?? []).length) removedPrims.add(pi)
  const pointMap = remapOf(pointIds, removedPoints)
  const primMap = remapOf(primIds, removedPrims)
  const vertMap = remapOf(vertIds, removedVerts)
  for (const lv of ATTRIBUTE_LEVELS) {
    const ids = lv === 'detail' ? [0] : lv === 'point' ? pointIds : lv === 'primitive' ? primIds : vertIds
    const drop = lv === 'detail' ? (level === 'detail' ? removed : new Set<number>())
      : lv === 'point' ? removedPoints : lv === 'primitive' ? removedPrims : removedVerts
    for (const i of ids) if (drop.has(i)) {
      for (const key of Object.keys(out.levels[lv]?.[i] ?? {})) deleteAttribute(out, lv, i, key)
    }
  }
  const fresh = { __carrier__: 'aziya.geo.v1', levels: {} } as DataCarrier
  copyExtraFields(out, fresh)
  for (const lv of ATTRIBUTE_LEVELS) {
    const map = lv === 'detail' ? null : lv === 'point' ? pointMap : lv === 'primitive' ? primMap : vertMap
    for (const [rawIdx, rec] of Object.entries(out.levels[lv] ?? {})) {
      const newIdx = lv === 'detail' ? 0 : map?.[Number(rawIdx)]
      if (newIdx === undefined) continue
      for (const [k, v] of Object.entries(rec ?? {})) writeAttribute(fresh, lv, newIdx, k, cloneCarrier(v))
    }
  }
  if (t.hasTopology) {
    Object.defineProperty(fresh, 'topology', {
      value: remapTopology(t, pointMap, primMap, vertMap), enumerable: true, configurable: true, writable: true,
    })
  }
  const groups = getGroupTable(out)
  if (groups) {
    const next: GroupTable = {}
    for (const lv of ATTRIBUTE_LEVELS) {
      const map = lv === 'detail' ? null : lv === 'point' ? pointMap : lv === 'primitive' ? primMap : vertMap
      for (const [n, list] of Object.entries(groups[lv] ?? {})) {
        next[lv] = next[lv] ?? {}
        next[lv]![n] = lv === 'detail' ? [] : list.map((i) => map?.[i]).filter((x): x is number => x !== undefined)
      }
    }
    setGroupTable(fresh, next)
  }
  remapTypeMeta(out, fresh, { detail: null, point: pointMap, primitive: primMap, vertex: vertMap })
  return fresh
}

/** group：按表达式 / 名称 / 范围选出元素写入非枚举组表，不污染属性键 */
export function groupPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('group: 输入不是 aziya.geo.v1 载体')
  const level = params.level === undefined ? 'point' : requireLevel(params)
  const groupName = requireName(params.groupName ?? params.group ?? params.name, 'groupName')
  const out = cloneCarrier(carrier)
  const members = selectElements(out, params, level, false)
  const table = getGroupTable(out) ?? {}
  setGroupTable(out, { ...table, [level]: { ...(table[level] ?? {}), [groupName]: members } })
  return out
}

/** blast：按组/条件删除元素及属性并同步拓扑，或仅删组定义 */
export function blastPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('blast: 输入不是 aziya.geo.v1 载体')
  const level = params.level === undefined ? 'point' : requireLevel(params)
  const out = cloneCarrier(carrier)
  if (params.deleteGroup === true) {
    const single = params.groupName ?? params.group ?? params.name
    const names = params.groupNames ?? (single ? [single] : readGroupNames(out, level))
    const table = getGroupTable(out) ?? {}
    const byLevel: Record<string, number[]> = {}
    for (const [n, list] of Object.entries(table[level] ?? {})) if (!names.includes(n)) byLevel[n] = [...list]
    setGroupTable(out, { ...table, [level]: byLevel })
    return out
  }
  const selected = selectElements(out, params, level, false)
  const final = params.invert ? elementIndicesOf(out, level).filter((i) => !selected.includes(i)) : selected
  return blastCarrier(out, level, final)
}

function declaredTypeOf(out: DataCarrier, params: PrimitiveParams, level: AttributeLevel, element: number, name: string, value: unknown): AttributeType {
  if (params.type !== undefined) return requireType(params.type)
  const meta = getTypeMeta(out)
  const key = typeKey(level, element, name)
  if (meta?.[key]) return requireType(meta[key])
  const common = (COMMON_ATTRIBUTES as Record<string, { type: AttributeType } | undefined>)[name]
  if (common) return common.type
  if (typeof value === 'number') return 'float'
  if (Array.isArray(value)) {
    const len = value.length
    if (len === 2) return 'vector2'
    if (len === 3) return 'vector'
    if (len === 4) return 'vector4'
    return 'array'
  }
  if (typeof value === 'string') return 'string'
  throw new Error(`transform: 属性「${name}」类型无法判定`)
}

function numericOperand(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`transform: ${label} 必须是有限数值`)
  return v
}

function vectorOperands(v: unknown, len: number, label: string): number[] {
  if (typeof v === 'number') {
    const n = numericOperand(v, label)
    return Array.from({ length: len }, () => n)
  }
  if (Array.isArray(v) && v.length === len && v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    return v as number[]
  }
  throw new Error(`transform: ${label} 维度与 ${len} 分量向量不匹配`)
}

function applyNumericTransform(value: unknown, type: AttributeType, name: string, scale: unknown, offset: unknown, delta: number): unknown {
  if (type === 'string' || type === 'array') {
    throw new Error(`transform: 属性「${name}」类型 ${type} 不支持数值变换`)
  }
  const len = type === 'vector' ? 3 : type === 'vector2' ? 2 : type === 'vector4' ? 4 : 0
  if (len === 0) {
    const v = numericOperand(value, `属性「${name}」`)
    const s = numericOperand(scale, 'scale')
    const o = numericOperand(offset, 'offset')
    return convertValue(v * s + o + delta, type, name)
  }
  if (!Array.isArray(value) || value.length !== len || !value.every((x) => typeof x === 'number')) {
    throw new Error(`transform: 属性「${name}」与 ${type} 类型不匹配`)
  }
  const s = vectorOperands(scale, len, 'scale')
  const o = vectorOperands(offset, len, 'offset')
  return convertValue(value.map((v, i) => (v as number) * s[i] + o[i] + delta), type, name)
}

/** transform：对选中元素的数值属性按 7 类型闭表做 scale / offset / 表达式变换 */
export function transformPrimitive(carrier: DataCarrier, params: PrimitiveParams): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('transform: 输入不是 aziya.geo.v1 载体')
  const level = params.level === undefined ? 'point' : requireLevel(params)
  const name = params.name ?? 'P'
  const out = cloneCarrier(carrier)
  const selected = selectElements(out, params, level, true)
  const scale = params.scale ?? 1
  const offset = params.offset ?? 0
  for (const element of selected) {
    const found = readAttribute(out, level, element, name)
    if (found.foundAt === null) continue
    const type = declaredTypeOf(out, params, level, element, name, found.value)
    const delta = params.expression ? evalAttributeExpr(params.expression, attrLookupAt(out, level, element)) : 0
    const value = applyNumericTransform(found.value, type, name, scale, offset, delta)
    writeAttribute(out, level, element, name, value)
    setTypeMeta(out, typeKey(level, element, name), type)
  }
  return out
}

/** 原语只读表：name → fn，供序列执行复用（U3 三原语非枚举注册，保持 U2 键集不变） */
const primitiveTable = {
  create: createPrimitive,
  delete: deletePrimitive,
  rename: renamePrimitive,
  cast: castPrimitive,
  set: setPrimitive,
} as Record<PrimitiveName, PrimitiveFn>
for (const [n, fn] of Object.entries({ group: groupPrimitive, blast: blastPrimitive, transform: transformPrimitive })) {
  Object.defineProperty(primitiveTable, n, { value: fn, enumerable: false, writable: false, configurable: false })
}
export const PRIMITIVES: Readonly<Record<PrimitiveName, PrimitiveFn>> = Object.freeze(primitiveTable)

export const PRIMITIVE_NAMES: readonly PrimitiveName[] = Object.freeze(Object.keys(PRIMITIVES) as PrimitiveName[])

/** 按原语名派发，未知名报错并带原语名 */
export function applyPrimitive(carrier: DataCarrier, name: PrimitiveName, params: PrimitiveParams): DataCarrier {
  if (!Object.prototype.hasOwnProperty.call(PRIMITIVES, name)) {
    throw new Error(`未知原语名: ${String(name)}`)
  }
  return PRIMITIVES[name](carrier, params ?? {})
}
