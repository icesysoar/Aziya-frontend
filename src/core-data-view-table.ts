/**
 * core-data-view-table.ts — Schema 驱动表格视图（TDM T4，只做数据层，不含 UI）。
 *
 * 列（名称/类型/顺序）唯一来源是 carrier.schemaRef 指向的已登记 Schema，行数据取自
 * carrier 的 detail 层（类型化载体 createTypedCarrier 把一条记录落在 detail/0）。
 * 只输出 Schema 声明的列：Schema 外键一律丢弃；缺值留 undefined 但列位不缺席。
 * 空 carrier（无 detail 或 detail 空表）渲染零行且不抛错；载体非法或 Schema 未登记才抛错。
 */

import { isDataCarrier, type DataCarrier } from './core-data-carrier.ts'
import { getSchema, type Schema, type SchemaFieldType } from './core-schema-registry.ts'

export interface DataTableColumn {
  name: string
  type: SchemaFieldType
}

export type DataTableRow = Record<string, unknown>

export interface DataTableView {
  columns: DataTableColumn[]
  rows: DataTableRow[]
}

function resolveSchema(carrier: DataCarrier): Schema {
  if (!isDataCarrier(carrier)) {
    throw new Error('renderDataTable: 输入不是 aziya.geo.v1 数据载体')
  }
  const ref = (carrier as Record<string, unknown>).schemaRef
  if (typeof ref !== 'string' || ref.length === 0) {
    throw new Error('renderDataTable: 载体缺少 schemaRef')
  }
  const schema = getSchema(ref)
  if (!schema) {
    throw new Error(`renderDataTable: schema "${ref}" 未登记`)
  }
  return schema
}

/** detail 层元素号升序（detail 固定 0，但类型化/多记录场景允许 0..n） */
function detailIndices(carrier: DataCarrier): number[] {
  const table = carrier.levels.detail
  if (!table) return []
  return Object.keys(table)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b)
}

/**
 * 按 Schema 把载体投影成表格数据：列严格来自 Schema 字段表，行来自 detail 层记录。
 * 不修改入参载体。
 */
export function renderDataTable(carrier: DataCarrier): DataTableView {
  const schema = resolveSchema(carrier)
  const columns: DataTableColumn[] = schema.fields.map((f) => ({ name: f.name, type: f.type }))
  const detail = carrier.levels.detail ?? {}
  const rows: DataTableRow[] = []
  for (const idx of detailIndices(carrier)) {
    const rec = detail[idx]
    const source = rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : {}
    const row: DataTableRow = {}
    for (const field of schema.fields) {
      row[field.name] = Object.prototype.hasOwnProperty.call(source, field.name) ? source[field.name] : undefined
    }
    rows.push(row)
  }
  return { columns, rows }
}
