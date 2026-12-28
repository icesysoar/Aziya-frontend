/**
 * core-typed-channel.ts — TypedCarrier 默认数据通道（T09 子项2：转正）。
 * ============================================================================
 * 职责：节点执行出入参处的「默认通道」。端口声明类型命中已登记 Schema 时，把普通
 * 记录包成 TypedCarrier 并以**非枚举**视图挂到出入参对象上；旧消费方拿到的可枚举键
 * 集合与值形状逐字节不变 —— 兼容层保留不删：裸值照旧流动，挂不上（未登记/校验不过/
 * 非普通记录）一个字节都不挂。本模块零副作用、纯函数、永不抛（校验失败退回裸值）。
 *
 * 域判定：schemaRef 首段（chat.* / imagegen.* / wq.*）即域归属；未登记为 null。
 * 执行引擎的拓扑/缓存/bypass/冻结/halt 一概不碰 —— 只在这两处挂视图：
 *   输入侧：executeNode 收集完输入之后（执行器可见键集合不变）；
 *   输出侧：normalized 构建完之后（results / 缓存提交之前）。
 */

import { getSchema } from './core-schema-registry.ts'
import { createTypedCarrier, isDataCarrier, type DataCarrier } from './core-data-carrier.ts'

/** 默认通道视图的挂载键（与 CARRIER_INPUT_KEY 同法：非枚举、不进 JSON/键集合） */
export const TYPED_CHANNEL_KEY = '__typedChannel__'

/** 默认通道视图：端口 → 该端口上的载体数组，以及全部载体（按端口声明序收集） */
export interface TypedChannelView {
  byPort: Record<string, DataCarrier[]>
  carriers: DataCarrier[]
}

/**
 * schemaRef → 域归属（首段）；非字符串/无点/空首段/未登记 Schema → null。
 * 判据是「登记在案的 Schema」而非字符串形状：wq.alphas 这种未登记名不算 wq 域。
 */
export function domainOfSchemaRef(ref: unknown): string | null {
  if (typeof ref !== 'string' || !ref) return null
  if (!getSchema(ref)) return null
  const dot = ref.indexOf('.')
  if (dot <= 0) return null
  const head = ref.slice(0, dot)
  return head ? head : null
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/**
 * 单值包装：端口类型命中已登记 Schema 且值是普通记录 → TypedCarrier；
 * 其余一切（未登记类型/已是载体/裸值/数组/校验不过）原样穿回。永不抛。
 */
export function wrapTypedChannelValue(portType: unknown, value: unknown): unknown {
  const ref = typeof portType === 'string' ? portType : ''
  if (!ref) return value
  if (isDataCarrier(value)) return value
  const schema = getSchema(ref)
  if (!schema) return value
  if (!isPlainRecord(value)) return value
  try {
    return createTypedCarrier(schema, value)
  } catch {
    return value // 兼容层：Schema 校验不过 → 裸值照旧流动（脏数据不进图，但也不炸图）
  }
}

function portTypeTable(def: unknown, field: 'input_port_types' | 'output_port_types'): Record<string, string> | null {
  if (!def || typeof def !== 'object') return null
  const t = (def as Record<string, unknown>)[field]
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(t as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out[k] = v
  }
  return Object.keys(out).length ? out : null
}

function collectTypedPorts(value: Record<string, unknown>, types: Record<string, string> | null): TypedChannelView | null {
  if (!types) return null
  const byPort: Record<string, DataCarrier[]> = {}
  const carriers: DataCarrier[] = []
  for (const port of Object.keys(value)) {
    const ref = types[port]
    if (!ref) continue
    const wrapped = wrapTypedChannelValue(ref, value[port])
    if (isDataCarrier(wrapped)) {
      ;(byPort[port] ||= []).push(wrapped)
      carriers.push(wrapped)
    }
  }
  return carriers.length ? { byPort, carriers } : null
}

function attach(obj: Record<string, unknown>, view: TypedChannelView | null): TypedChannelView | null {
  if (!view) return null
  try {
    Object.defineProperty(obj, TYPED_CHANNEL_KEY, {
      value: view, enumerable: false, configurable: true, writable: true,
    })
  } catch { return null }
  return view
}

/** 输出侧挂接：def.output_port_types 命中 Schema 的端口 → 非枚举视图；返回视图或 null */
export function attachTypedChannelToOutputs(outputs: Record<string, unknown>, def: unknown): TypedChannelView | null {
  return attach(outputs, collectTypedPorts(outputs, portTypeTable(def, 'output_port_types')))
}

/** 输入侧挂接：def.input_port_types 命中 Schema 的端口 → 非枚举视图；返回视图或 null */
export function attachTypedChannelToInputs(inputs: Record<string, unknown>, def: unknown): TypedChannelView | null {
  return attach(inputs, collectTypedPorts(inputs, portTypeTable(def, 'input_port_types')))
}

/** 读取挂接的默认通道视图（未挂/形状不对 → null） */
export function readTypedChannel(obj: unknown): TypedChannelView | null {
  if (!obj || typeof obj !== 'object') return null
  const v = (obj as Record<string, unknown>)[TYPED_CHANNEL_KEY]
  if (!v || typeof v !== 'object') return null
  const view = v as TypedChannelView
  return Array.isArray(view.carriers) && view.byPort && typeof view.byPort === 'object' ? view : null
}
