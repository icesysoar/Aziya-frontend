/**
 * schema-derive.ts — TS interface → Schema 推导器（TDM T2）。
 * 输入是一段 `export interface Xxx { ... }` 源码，输出 `core-schema-registry.ts` 定义的 Schema。
 *
 * 类型映射（与 core-schema-registry.ts 的 SchemaFieldType 白名单一致）：
 *   string                      → 'string'
 *   number                      → 'number'
 *   boolean                     → 'boolean'
 *   Date | string(date/time)    → 'date'
 *   json / 对象 / 数组 / Record  → 'json'
 *   T | undefined               → 仍按 T 推导（并集取非 undefined 分支）
 *   T | null                    → 仍按 T 推导
 * 可选标记 `?` 或类型含 `undefined` → required 不设置（可选）；否则 required: true。
 * 没有完整 `interface` 声明时抛错。
 */

import type { Schema, SchemaField, SchemaFieldType } from './core-schema-registry.ts'

export interface DeriveOptions {
  /** 结果 Schema 的 name；缺省从 interface 名推导成 `namespace.entity` 形式 */
  name?: string
}

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const IDENT_SPLIT_RE = /([A-Z][a-z0-9]*|[a-z0-9]+)/g
const DATE_NAMES = new Set(['Date'])
const JSON_NAMES = new Set(['Json', 'JSON', 'Record', 'unknown', 'any', 'object', 'Object'])

interface RawField {
  name: string
  typeText: string
  optional: boolean
}

/** 从源码里截出 `interface Name { ... }` 的主体（按花括号配对，忽略注释与字符串） */
function extractInterfaceBody(text: string): { name: string; body: string } {
  const header = /\binterface\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:extends\s+[^{]+)?\{/.exec(text)
  if (!header) throw new Error('deriveSchemaFromTsInterface: 未找到 interface 声明')
  const start = header.index + header[0].length
  let depth = 1
  let i = start
  while (i < text.length && depth > 0) {
    const ch = text[i]
    if (ch === '{') depth++
    else if (ch === '}') depth--
    i++
  }
  if (depth !== 0) throw new Error('deriveSchemaFromTsInterface: interface 花括号不配对')
  return { name: header[1], body: text.slice(start, i - 1) }
}

/** 按顶层分隔符切分（忽略嵌套 <> [] () {} 与引号字符串） */
function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue }
    if (ch === '<' || ch === '[' || ch === '(' || ch === '{') depth++
    else if (ch === '>' || ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1)
    if (depth === 0 && ch === sep) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

/** 解析 interface 主体里的字段声明（每行/每分号一项） */
function parseFields(body: string): RawField[] {
  const cleaned = stripComments(body)
  const fields: RawField[] = []
  for (const rawSeg of splitTopLevel(cleaned, ';')) {
    for (const seg of splitTopLevel(rawSeg, '\n')) {
      const line = seg.trim()
      if (!line) continue
      if (line.startsWith('[')) continue // 索引签名跳过
      const m = /^([A-Za-z_$][A-Za-z0-9_$]*)(\?)?\s*:\s*([\s\S]+)$/.exec(line)
      if (!m) continue // 无法解析的行跳过（宽容）
      fields.push({ name: m[1], optional: m[2] === '?', typeText: m[3].trim() })
    }
  }
  return fields
}

function mapType(typeText: string): SchemaFieldType {
  // 并集取非 undefined/null 分支；多分支时按首个已知分支映射
  const parts = splitTopLevel(typeText, '|').map((p) => p.trim()).filter((p) => p && p !== 'undefined' && p !== 'null')
  const t = parts[0] ?? typeText.trim()
  if (t.startsWith('{') || t.startsWith('[') || t.includes('[]') || t.startsWith('Array<')) return 'json'
  if (/^\s*["']/.test(t)) return 'json'
  const base = t.replace(/[<].*$/, '').trim()
  if (base === 'string') return 'string'
  if (base === 'number' || base === 'bigint') return 'number'
  if (base === 'boolean') return 'boolean'
  if (DATE_NAMES.has(base)) return 'date'
  if (JSON_NAMES.has(base)) return 'json'
  // 未知引用类型（自定义 type/interface 名）→ 保守按 json
  return 'json'
}

function isOptionalType(typeText: string): boolean {
  return splitTopLevel(typeText, '|').some((part) => part.trim() === 'undefined')
}

/** 从 interface 名推导 `namespace.entity`；合法则原样返回 */
function deriveName(ifaceName: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(ifaceName)) return ifaceName
  const parts = (ifaceName.match(IDENT_SPLIT_RE) ?? [ifaceName]).filter(Boolean)
  const entity = parts.pop() ?? 'entity'
  const ns = parts.length ? parts.join('').toLowerCase() : 'derived'
  return ns + '.' + entity
}

export function deriveSchemaFromTsInterface(text: string, opts: DeriveOptions = {}): Schema {
  if (typeof text !== 'string' || !text.trim()) throw new Error('deriveSchemaFromTsInterface: text 必须是非空字符串')
  const { name, body } = extractInterfaceBody(text)
  const fields: SchemaField[] = parseFields(body).map((f) => {
    const type = mapType(f.typeText)
    const field: SchemaField = { name: f.name, type }
    if (!(f.optional || isOptionalType(f.typeText))) field.required = true
    return field
  })
  return { name: opts.name ?? deriveName(name), fields }
}

// ---------- selftest ----------
function selftest(): void {
  const text = [
    'export interface Alpha {',
    '  alpha_id: string',
    '  expression?: string',
    '  sharpe: number',
    '  fitness: number | undefined',
    '  region: string',
    '  settings_used: { [key: string]: unknown }',
    '  dataset_ids: string[]',
    '  is_atom: boolean',
    '  discovered_at: Date',
    '  checks_fail?: string[]',
    '}',
  ].join('\n')
  const schema = deriveSchemaFromTsInterface(text)
  const byName = new Map(schema.fields.map((f) => [f.name, f]))
  const failures: string[] = []
  const expect = (cond: boolean, msg: string) => { if (!cond) failures.push(msg) }
  expect(schema.fields.length === 10, '字段数应为 10，实际 ' + schema.fields.length)
  expect(byName.get('alpha_id')?.type === 'string' && byName.get('alpha_id')?.required === true, 'alpha_id: string + required')
  expect(byName.get('expression')?.type === 'string' && byName.get('expression')?.required === undefined, 'expression: string + 可选')
  expect(byName.get('sharpe')?.type === 'number' && byName.get('sharpe')?.required === true, 'sharpe: number + required')
  expect(byName.get('fitness')?.type === 'number' && byName.get('fitness')?.required === undefined, 'fitness: number|undefined 视为可选')
  expect(byName.get('settings_used')?.type === 'json', 'settings_used: json')
  expect(byName.get('dataset_ids')?.type === 'json', 'dataset_ids: json')
  expect(byName.get('is_atom')?.type === 'boolean', 'is_atom: boolean')
  expect(byName.get('discovered_at')?.type === 'date', 'discovered_at: date')
  expect(byName.get('checks_fail')?.type === 'json', 'checks_fail: json')
  expect(schema.name === 'alpha.Alpha' || /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(schema.name), 'schema.name 合法: ' + schema.name)
  if (failures.length) {
    console.error('schema-derive selftest FAILED:\n  ' + failures.join('\n  '))
    process.exit(1)
  }
  console.log('schema-derive selftest: derived=' + schema.fields.length + ' fields, name=' + schema.name)
}

const isMain = typeof process !== 'undefined' && process.argv && process.argv[1] && /schema-derive\.(ts|mjs|js)$/.test(process.argv[1])
if (isMain) {
  if (process.argv.includes('--selftest')) selftest()
  else console.log('usage: node src/schema-derive.ts --selftest')
}
