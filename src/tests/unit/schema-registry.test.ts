/* schema-registry.test.ts — T1 模式注册表：defineSchema/getSchema 行为基线。
   wq.alpha 字段口径取自 node-packages/wq-blueprint/shared/alpha-landing.js 的 recordOf 输出。 */
import { describe, expect, it } from 'vitest'
import { defineSchema, getSchema, type SchemaField } from '../../core-schema-registry.ts'

const ALLOWED_TYPES = ['string', 'number', 'boolean', 'json', 'date']

describe('schema-registry：defineSchema / getSchema', () => {
  it('wq.alpha 已登记，字段数 ≥ 20，且所有字段类型都在白名单内', () => {
    const schema = getSchema('wq.alpha')
    expect(schema).toBeDefined()
    expect(schema!.name).toBe('wq.alpha')
    expect(schema!.fields.length).toBeGreaterThanOrEqual(20)
    for (const f of schema!.fields) {
      expect(typeof f.name).toBe('string')
      expect(f.name.length).toBeGreaterThan(0)
      expect(ALLOWED_TYPES).toContain(f.type)
    }
    // 字段名不得重复
    const names = schema!.fields.map((f) => f.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('wq.alpha 覆盖 recordOf 的关键字段口径', () => {
    const schema = getSchema('wq.alpha')!
    const byName = new Map(schema.fields.map((f) => [f.name, f]))
    expect(byName.get('alpha_id')?.type).toBe('string')
    expect(byName.get('expression')?.type).toBe('string')
    expect(byName.get('region')?.type).toBe('string')
    expect(byName.get('universe')?.type).toBe('string')
    expect(byName.get('sharpe')?.type).toBe('number')
    expect(byName.get('fitness')?.type).toBe('number')
    expect(byName.get('turnover')?.type).toBe('number')
    expect(byName.get('returns')?.type).toBe('number')
    expect(byName.get('is_atom')?.type).toBe('boolean')
    expect(byName.get('settings_used')?.type).toBe('json')
    expect(byName.get('dataset_ids')?.type).toBe('json')
    expect(byName.get('checks_fail')?.type).toBe('json')
    expect(byName.get('discovered_at')?.type).toBe('date')
  })

  it('未登记的名字返回 undefined', () => {
    expect(getSchema('not.registered')).toBeUndefined()
  })

  it('非法 type 抛错', () => {
    const bad = [{ name: 'x', type: 'float' }] as unknown as SchemaField[]
    expect(() => defineSchema('test.illegal-type', bad)).toThrow()
    expect(getSchema('test.illegal-type')).toBeUndefined()
  })

  it('重名注册抛错，且不影响已登记的 wq.alpha', () => {
    const before = getSchema('wq.alpha')
    expect(() => defineSchema('wq.alpha', [{ name: 'x', type: 'string' }])).toThrow()
    expect(getSchema('wq.alpha')).toBe(before)
    // 全新名字：第一次成功、第二次同名抛错
    const fields: SchemaField[] = [{ name: 'x', type: 'string', required: true }]
    expect(defineSchema('test.dup', fields).name).toBe('test.dup')
    expect(() => defineSchema('test.dup', fields)).toThrow()
  })

  it('schema 名必须是 namespace.entity 形式，无命名空间前缀被拒绝', () => {
    const fields: SchemaField[] = [{ name: 'x', type: 'string' }]
    expect(() => defineSchema('plainname', fields)).toThrow()
    expect(getSchema('plainname')).toBeUndefined()
    expect(() => defineSchema('ns.', fields)).toThrow()
    expect(() => defineSchema('.entity', fields)).toThrow()
    expect(() => defineSchema('ns.entity.extra', fields)).toThrow()
    expect(defineSchema('ns.valid', fields).name).toBe('ns.valid')
    expect(getSchema('ns.valid')?.fields.length).toBe(1)
  })
})
