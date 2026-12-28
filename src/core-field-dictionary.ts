/**
 * core-field-dictionary.ts — 右栏「信息」页字段字典（TDM 字段/Schema 的界面出口，零 DOM 依赖）。
 *
 * 字段清单只读 core-schema-registry 的 getSchema：节点定义（或能力包）里声明了哪个
 * Schema 名的端口（如 OUT: 'wq.alpha'），就列哪个 Schema 的字段名 / 类型 / 是否必填，
 * 不另抄第二份字段表。
 * 血缘只读节点最近一次输出载体上的不可枚举链（readLineage）：没有输出、没有血缘记录
 * 或输出不是该 Schema 的载体时如实返回 null，界面据此说「尚未运行」而不是编一条来源。
 */

import { getSchema, type SchemaFieldType } from './core-schema-registry.ts'
import { isDataCarrier } from './core-data-carrier.ts'
import { readLineage, type LineageStep } from './core-data-lineage.ts'

export interface FieldDictionaryField {
  name: string
  type: SchemaFieldType
  required: boolean
}

export interface FieldDictionaryLineage {
  steps: LineageStep[]
  text: string
}

export interface FieldDictionary {
  schemaRef: string
  fields: FieldDictionaryField[]
  requiredCount: number
  lineage: FieldDictionaryLineage | null
}

export interface FieldDictionarySource {
  /** 节点定义（object_info / capabilityToNodeDef 合成） */
  def?: unknown
  /** 能力包（无 def 或 def 未带端口类型时的同源兜底） */
  capability?: unknown
  /** 节点最近一次输出（outputsOf(nodeId)） */
  outputs?: Record<string, unknown> | null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** 端口表取值：字符串或 { type: 'wq.alpha', ... } 两种形状都认 */
function portTypeValuesOf(map: unknown): string[] {
  if (!isRecord(map)) return []
  const values: string[] = []
  for (const raw of Object.values(map)) {
    if (typeof raw === 'string') {
      if (raw) values.push(raw)
      continue
    }
    if (isRecord(raw) && typeof raw.type === 'string' && raw.type) values.push(raw.type)
  }
  return values
}

function schemaRefsAmong(types: string[]): string[] {
  const refs: string[] = []
  for (const t of types) {
    if (!refs.includes(t) && getSchema(t)) refs.push(t)
  }
  return refs
}

/** 节点定义里声明的端口类型中，哪些名字恰好是已登记的 Schema（如 wq.alpha） */
export function schemaRefsOfNodeDef(def: unknown): string[] {
  if (!isRecord(def)) return []
  const types: string[] = []
  types.push(...portTypeValuesOf(def.output_port_types))
  types.push(...portTypeValuesOf(def.input_port_types))
  if (Array.isArray(def.output)) {
    for (const t of def.output) if (typeof t === 'string' && t) types.push(t)
  }
  return schemaRefsAmong(types)
}

function schemaRefsOfCapability(cap: unknown): string[] {
  if (!isRecord(cap) || !isRecord(cap.canvas)) return []
  const ports = cap.canvas.ports
  if (!isRecord(ports)) return []
  return schemaRefsAmong([
    ...portTypeValuesOf(ports.output),
    ...portTypeValuesOf(ports.input),
  ])
}

/** 从节点输出里找目标 Schema 的载体，并读它根上不可枚举的血缘链 */
function lineageOfOutputs(outputs: Record<string, unknown> | null | undefined, schemaRef: string): LineageStep[] {
  if (!isRecord(outputs)) return []
  for (const value of Object.values(outputs)) {
    if (!isDataCarrier(value)) continue
    const ref = typeof value.schemaRef === 'string' ? value.schemaRef : ''
    if (ref !== schemaRef) continue
    const steps = readLineage(value)
    if (steps.length) return steps
  }
  return []
}

/** 血缘链的可读文本：adapter → 「qb 适配器」，node → 节点名，用 → 串起来 */
export function formatLineageText(steps: readonly LineageStep[]): string {
  return steps
    .map((step) => (step.adapter ? `${step.adapter} 适配器` : step.node ? String(step.node) : ''))
    .filter(Boolean)
    .join(' → ')
}

/** 节点 → 它声明/产出的所有已登记 Schema 的字段字典（按声明序，去重） */
export function fieldDictionariesOfNode(source: FieldDictionarySource): FieldDictionary[] {
  const refs: string[] = []
  for (const ref of [...schemaRefsOfNodeDef(source.def), ...schemaRefsOfCapability(source.capability)]) {
    if (!refs.includes(ref)) refs.push(ref)
  }
  return refs.map((ref) => {
    const schema = getSchema(ref)!
    const fields: FieldDictionaryField[] = schema.fields.map((f) => ({
      name: f.name,
      type: f.type,
      required: f.required === true,
    }))
    const steps = lineageOfOutputs(source.outputs, ref)
    return {
      schemaRef: ref,
      fields,
      requiredCount: fields.filter((f) => f.required).length,
      lineage: steps.length ? { steps, text: formatLineageText(steps) } : null,
    }
  })
}
