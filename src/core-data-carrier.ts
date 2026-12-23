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
