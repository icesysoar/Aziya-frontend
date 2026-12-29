/**
 * core-schema-registry.ts — 模式注册表（TDM T1）。
 * 只做「名字 → 字段定义」的登记与取回：重名注册抛错、非法 type 抛错。
 * 字段 type 白名单：string / number / boolean / json / date。
 * 第一份真 Schema `wq.alpha` 的字段口径取自
 * node-packages/wq-blueprint/shared/alpha-landing.js 的 recordOf 输出。
 */

export type SchemaFieldType = 'string' | 'number' | 'boolean' | 'json' | 'date'

export interface SchemaField {
  name: string
  type: SchemaFieldType
  required?: boolean
}

export interface Schema {
  name: string
  fields: readonly SchemaField[]
}

const ALLOWED_TYPES: readonly SchemaFieldType[] = ['string', 'number', 'boolean', 'json', 'date']

const registry = new Map<string, Schema>()

function assertValidField(schemaName: string, field: SchemaField): void {
  if (!field || typeof field !== 'object') {
    throw new Error(`schema ${schemaName}: 字段定义必须是对象`)
  }
  if (typeof field.name !== 'string' || field.name.length === 0) {
    throw new Error(`schema ${schemaName}: 字段缺少合法 name`)
  }
  if (!ALLOWED_TYPES.includes(field.type)) {
    throw new Error(`schema ${schemaName}.${field.name}: 非法 type "${String(field.type)}"（允许：${ALLOWED_TYPES.join('/')}）`)
  }
  if (field.required !== undefined && typeof field.required !== 'boolean') {
    throw new Error(`schema ${schemaName}.${field.name}: required 必须是 boolean`)
  }
}

export function defineSchema(name: string, fields: readonly SchemaField[]): Schema {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('defineSchema: name 必须是非空字符串')
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`defineSchema: schema "${name}" 必须是 namespace.entity 形式（命名空间前缀 + 实体名）`)
  }
  if (registry.has(name)) {
    throw new Error(`defineSchema: schema "${name}" 重复注册`)
  }
  if (!Array.isArray(fields)) {
    throw new Error(`defineSchema(${name}): fields 必须是数组`)
  }
  const seen = new Set<string>()
  for (const field of fields) {
    assertValidField(name, field)
    if (seen.has(field.name)) {
      throw new Error(`defineSchema(${name}): 字段 "${field.name}" 重复`)
    }
    seen.add(field.name)
  }
  const schema: Schema = { name, fields: fields.map((f) => ({ ...f })) }
  registry.set(name, schema)
  return schema
}

export function getSchema(name: string): Schema | undefined {
  return registry.get(name)
}

// 第一份真 Schema：wq.alpha（口径 = alpha-landing.js 的 recordOf 输出）。
defineSchema('wq.alpha', [
  { name: 'alpha_id', type: 'string', required: true },
  { name: 'expression', type: 'string', required: true },
  { name: 'region', type: 'string', required: true },
  { name: 'universe', type: 'string', required: true },
  { name: 'sharpe', type: 'number', required: true },
  { name: 'fitness', type: 'number', required: true },
  { name: 'turnover', type: 'number', required: true },
  { name: 'returns', type: 'number' },
  { name: 'longCount', type: 'number' },
  { name: 'shortCount', type: 'number' },
  { name: 'neutralization', type: 'string' },
  { name: 'decay', type: 'number' },
  { name: 'settings_used', type: 'json' },
  { name: 'dataset_ids', type: 'json' },
  { name: 'is_atom', type: 'boolean' },
  { name: 'field_datasets', type: 'json' },
  { name: 'self_corr', type: 'number' },
  { name: 'prod_corr', type: 'number' },
  { name: 'yearly_ok', type: 'number' },
  { name: 'two_year_sharpe', type: 'number' },
  { name: 'two_year_source', type: 'string' },
  { name: 'sub_universe_sharpe', type: 'number' },
  { name: 'margin_zero_years', type: 'number' },
  { name: 'data_years', type: 'number' },
  { name: 'checks_fail', type: 'json' },
  { name: 'checks_warn', type: 'json' },
  { name: 'tier', type: 'string', required: true },
  { name: 'discovered_at', type: 'date', required: true },
  { name: 'source', type: 'string', required: true },
])
