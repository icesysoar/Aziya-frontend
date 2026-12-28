/* typed-carrier.test.ts — T2 类型化载体：createTypedCarrier 按 Schema 校验值。 */
import { describe, expect, it } from 'vitest'
import { defineSchema, getSchema, type SchemaField } from '../../core-schema-registry.ts'
import {
  createTypedCarrier,
  isDataCarrier,
  readAttribute,
  writeAttribute,
  type DataCarrier,
} from '../../core-data-carrier.ts'

const testSchema = defineSchema('test.typed_carrier', [
  { name: 'id', type: 'string', required: true },
  { name: 'score', type: 'number', required: true },
  { name: 'active', type: 'boolean' },
  { name: 'meta', type: 'json' },
  { name: 'created_at', type: 'date', required: true },
  { name: 'note', type: 'string' },
])

const validValues = {
  id: 'a-1',
  score: 1.5,
  active: true,
  meta: { region: 'US', tags: ['x', 'y'] },
  created_at: '2026-12-28T00:00:00.000Z',
}

describe('createTypedCarrier：按 Schema 校验并生成载体', () => {
  it('合法值 → 产出 aziya.geo.v1 载体且带 schemaRef，值可按 detail 读回', () => {
    const c = createTypedCarrier(testSchema, validValues)
    expect(c.__carrier__).toBe('aziya.geo.v1')
    expect(c.schemaRef).toBe('test.typed_carrier')
    expect(isDataCarrier(c)).toBe(true)
    expect(readAttribute(c, 'detail', 0, 'id')).toEqual({ value: 'a-1', foundAt: 'detail' })
    expect(readAttribute(c, 'detail', 0, 'score')).toEqual({ value: 1.5, foundAt: 'detail' })
    expect(readAttribute(c, 'detail', 0, 'active')).toEqual({ value: true, foundAt: 'detail' })
    expect(readAttribute(c, 'detail', 0, 'meta')).toEqual({ value: { region: 'US', tags: ['x', 'y'] }, foundAt: 'detail' })
    expect(readAttribute(c, 'detail', 0, 'created_at')).toEqual({ value: '2026-12-28T00:00:00.000Z', foundAt: 'detail' })
    // 可选字段未提供 → 不写入 detail
    expect(readAttribute(c, 'detail', 0, 'note')).toEqual({ value: undefined, foundAt: null })
  })

  it('使用 wq.alpha 真 Schema 的合法样本可创建', () => {
    const schema = getSchema('wq.alpha')!
    const c = createTypedCarrier(schema, {
      alpha_id: 'A1',
      expression: 'rank(close)',
      region: 'US',
      universe: 'TOP3000',
      sharpe: 2.1,
      fitness: 1.3,
      turnover: 0.12,
      tier: 'alpha',
      discovered_at: '2026-12-01',
      source: 'wq',
    })
    expect(c.__carrier__).toBe('aziya.geo.v1')
    expect(c.schemaRef).toBe('wq.alpha')
    expect(readAttribute(c, 'detail', 0, 'alpha_id')).toEqual({ value: 'A1', foundAt: 'detail' })
  })

  it('缺必填字段抛错', () => {
    const { id: _id, ...missingId } = validValues
    expect(() => createTypedCarrier(testSchema, missingId)).toThrow(/id/)
    const { created_at: _createdAt, ...missingDate } = validValues
    expect(() => createTypedCarrier(testSchema, missingDate)).toThrow(/created_at/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, score: undefined })).toThrow(/score/)
  })

  it('值类型不符抛错（string/number/boolean/json/date 逐类）', () => {
    expect(() => createTypedCarrier(testSchema, { ...validValues, id: 123 })).toThrow(/id/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, score: '1.5' })).toThrow(/score/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, score: Number.NaN })).toThrow(/score/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, active: 'true' })).toThrow(/active/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, note: 42 })).toThrow(/note/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, meta: () => 1 })).toThrow(/meta/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, created_at: 'not-a-date' })).toThrow(/created_at/)
    expect(() => createTypedCarrier(testSchema, { ...validValues, created_at: 20261228 })).toThrow(/created_at/)
  })

  it('可选字段给了错类型也抛错；json 接受合法数组/null；date 接受 Date 实例', () => {
    expect(() => createTypedCarrier(testSchema, { ...validValues, note: 1 })).toThrow(/note/)
    const c1 = createTypedCarrier(testSchema, { ...validValues, meta: [1, 2, 3] })
    expect(readAttribute(c1, 'detail', 0, 'meta').value).toEqual([1, 2, 3])
    const c2 = createTypedCarrier(testSchema, { ...validValues, created_at: new Date('2026-12-28T00:00:00.000Z') })
    expect(readAttribute(c2, 'detail', 0, 'created_at').value).toBeInstanceOf(Date)
  })

  it('values 非法（null/数组/非对象）抛错；未知字段抛错', () => {
    expect(() => createTypedCarrier(testSchema, null as unknown as Record<string, unknown>)).toThrow()
    expect(() => createTypedCarrier(testSchema, [] as unknown as Record<string, unknown>)).toThrow()
    expect(() => createTypedCarrier(testSchema, { ...validValues, extra: 'x' })).toThrow(/extra/)
  })
})

describe('裸值路径零回归', () => {
  const REAL_BARE_VALUES: unknown[] = [
    { OUT: { rows: 12 } },
    { out: [1, 2, 3], meta: { region: 'US' } },
    { result: 'ok' },
    null,
    [1, 2, 3],
  ]

  it('不传 Schema 的既有裸值一律不是载体', () => {
    for (const v of REAL_BARE_VALUES) {
      expect(isDataCarrier(v)).toBe(false)
    }
  })

  it('裸值写入属性仍拒绝、不污染原对象', () => {
    const legacy = { OUT: 1 }
    writeAttribute(legacy as unknown as DataCarrier, 'detail', 0, 'x', 1)
    expect(legacy).toEqual({ OUT: 1 })
    expect(readAttribute(legacy as unknown as DataCarrier, 'detail', 0, 'x')).toEqual({ value: undefined, foundAt: null })
  })

  it('类型化载体不影响旧载体判别与属性链', () => {
    const legacyCarrier: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [1, 2, 3] } } } }
    expect(isDataCarrier(legacyCarrier)).toBe(true)
    expect(readAttribute(legacyCarrier, 'vertex', 0, 'P')).toEqual({ value: [1, 2, 3], foundAt: 'point' })
    const typed = createTypedCarrier(testSchema, validValues)
    expect(isDataCarrier(typed)).toBe(true)
    expect(typed.levels.point).toBeUndefined()
  })
})

// 供类型检查引用 SchemaField（防止未使用告警）
const _fieldType: SchemaField | undefined = testSchema.fields[0]
void _fieldType
