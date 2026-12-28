/**
 * core-format-adapter.ts — 外部行格式 → TypedCarrier 适配器（TDM T3）。
 * 注册表只认 formatId → 适配函数；未注册抛错、重复注册抛错、失败不覆盖已登记项。
 * 首发 qb：把 WQ 因子行（含 id/expr 别名）按 wq.alpha Schema 翻成 TypedCarrier，
 * 多余列忽略，缺必填/类型不符由 createTypedCarrier 兜底抛错。
 */

import { getSchema, type Schema, type SchemaField } from './core-schema-registry.ts'
import { createTypedCarrier, type TypedCarrier } from './core-data-carrier.ts'

export type FormatAdapter = (raw: unknown) => TypedCarrier

const adapters = new Map<string, FormatAdapter>()

/** 登记格式适配器：formatId 重复或参数非法即抛错 */
export function registerAdapter(formatId: string, fn: FormatAdapter): void {
  if (typeof formatId !== 'string' || formatId.length === 0) {
    throw new Error('registerAdapter: formatId 必须是非空字符串')
  }
  if (typeof fn !== 'function') {
    throw new Error(`registerAdapter(${formatId}): 适配器必须是函数`)
  }
  if (adapters.has(formatId)) {
    throw new Error(`registerAdapter: 格式 "${formatId}" 重复注册`)
  }
  adapters.set(formatId, fn)
}

/** 按 formatId 取适配器并转换；未注册格式直接抛错 */
export function adapt(formatId: string, raw: unknown): TypedCarrier {
  const fn = adapters.get(formatId)
  if (!fn) {
    throw new Error(`adapt: 未注册的格式 "${String(formatId)}"`)
  }
  return fn(raw)
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

const NUMERIC_STRING = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/** 按 Schema 字段类型把 qb 行的标量按需归位（数值字符串转 number） */
function normalizeValue(field: SchemaField, value: unknown): unknown {
  if (value === undefined || value === null) return undefined
  if (field.type === 'number' && typeof value === 'string' && NUMERIC_STRING.test(value.trim())) {
    const n = Number(value.trim())
    return Number.isFinite(n) ? n : value
  }
  return value
}

const ALIASES: Record<string, readonly string[]> = {
  alpha_id: ['alpha_id', 'id'],
  expression: ['expression', 'expr'],
  checks_fail: ['checks_fail', 'check_failed'],
  checks_warn: ['checks_warn', 'check_warning'],
}

function pickRaw(row: Record<string, unknown>, fieldName: string): unknown {
  for (const key of ALIASES[fieldName] ?? [fieldName]) {
    if (Object.prototype.hasOwnProperty.call(row, key) && row[key] !== undefined) return row[key]
  }
  return undefined
}

function qbToTypedCarrier(raw: unknown): TypedCarrier {
  if (!isPlainRecord(raw)) {
    throw new Error('adapt(qb): 输入必须是 WQ 因子行对象')
  }
  const schema: Schema | undefined = getSchema('wq.alpha')
  if (!schema) {
    throw new Error('adapt(qb): 缺少 wq.alpha Schema')
  }
  const settings = isPlainRecord(raw.settings_used) ? raw.settings_used : null
  const values: Record<string, unknown> = {}
  for (const field of schema.fields) {
    let picked = pickRaw(raw, field.name)
    if ((picked === undefined || picked === null) && settings && (field.name === 'neutralization' || field.name === 'decay')) {
      picked = settings[field.name]
    }
    const normalized = normalizeValue(field, picked)
    if (normalized !== undefined) values[field.name] = normalized
  }
  return createTypedCarrier(schema, values)
}

registerAdapter('qb', qbToTypedCarrier)
