/**
 * core-data-lineage.ts — 数据血缘（TDM T6）。
 *
 * 血缘链挂在载体根的不可枚举字段 `__lineage__` 上：Object.keys / JSON /
 * stableFingerprint（cook 缓存键）都看不见它 ⇒ 追链不改变 cacheKeyFor。
 * 每跳只记 { adapter?, node?, at }；首跳的 adapter 即数据来源适配器。
 */

import { isDataCarrier, type DataCarrier } from './core-data-carrier.ts'

/** 载体根上的血缘字段名（非枚举） */
export const LINEAGE_KEY = '__lineage__'

/** 一跳血缘：来源适配器或处理节点，at 为发生时刻（时间戳或 ISO 字符串） */
export interface LineageStep {
  adapter?: string
  node?: string
  at: number | string
}

export type LineageEntry = Readonly<LineageStep>

type CarrierWithLineage = DataCarrier & { [LINEAGE_KEY]?: readonly LineageEntry[] }

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

function assertStep(step: unknown): LineageStep {
  if (!isPlainRecord(step)) {
    throw new Error('recordLineage: step 必须是普通对象')
  }
  const { adapter, node, at } = step
  if (adapter !== undefined && (typeof adapter !== 'string' || adapter.trim().length === 0)) {
    throw new Error('recordLineage: adapter 必须是非空字符串')
  }
  if (node !== undefined && (typeof node !== 'string' || node.trim().length === 0)) {
    throw new Error('recordLineage: node 必须是非空字符串')
  }
  if (adapter === undefined && node === undefined) {
    throw new Error('recordLineage: step 至少要带 adapter 或 node')
  }
  if (at === undefined) {
    throw new Error('recordLineage: step 缺少 at')
  }
  const validAt = (typeof at === 'number' && Number.isFinite(at)) || (typeof at === 'string' && at.trim().length > 0)
  if (!validAt) {
    throw new Error('recordLineage: at 必须是有限数值或非空字符串')
  }
  const entry: LineageStep = { at }
  if (adapter !== undefined) entry.adapter = adapter
  if (node !== undefined) entry.node = node
  return entry
}

function storedLineage(carrier: CarrierWithLineage): readonly LineageEntry[] {
  if (!Object.prototype.hasOwnProperty.call(carrier, LINEAGE_KEY)) return []
  const value = carrier[LINEAGE_KEY]
  return Array.isArray(value) ? value : []
}

/** 追加一跳血缘（原地挂到不可枚举字段并返回原载体） */
export function recordLineage<T extends DataCarrier>(carrier: T, step: LineageStep): T {
  if (!isDataCarrier(carrier)) {
    throw new Error('recordLineage: 输入不是 aziya.geo.v1 载体')
  }
  const entry = Object.freeze(assertStep(step))
  const next = Object.freeze([...storedLineage(carrier as CarrierWithLineage), entry])
  Object.defineProperty(carrier, LINEAGE_KEY, {
    value: next,
    enumerable: false,
    configurable: true,
    writable: true,
  })
  return carrier
}

/** 读血缘链（按记录顺序返回副本，外部修改不影响载体） */
export function readLineage(carrier: unknown): LineageStep[] {
  if (!isDataCarrier(carrier)) return []
  return storedLineage(carrier as CarrierWithLineage).map((entry) => ({ ...entry }))
}

/** 反查首跳来源；无血缘返回 null */
export function lineageOrigin(carrier: unknown): LineageStep | null {
  const first = readLineage(carrier)[0]
  return first ?? null
}
