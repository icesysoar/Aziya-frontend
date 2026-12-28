/* data-view-table.test.ts — T4 Schema 驱动表格视图（数据层）验收：
   列数与列类型严格来自 Schema；空 carrier 零行不抛错；行值按列名对齐丢弃 Schema 外键。 */
import { describe, expect, it } from 'vitest'
import { createTypedCarrier, type DataCarrier } from '../../core-data-carrier.ts'
import { getSchema } from '../../core-schema-registry.ts'
import { renderDataTable } from '../../core-data-view-table.ts'

function alphaValues(): Record<string, unknown> {
  return {
    alpha_id: 'A1',
    expression: 'rank(ts_delta(close, 5))',
    region: 'USA',
    universe: 'TOP3000',
    sharpe: 1.82,
    fitness: 1.1,
    turnover: 0.12,
    returns: 0.23,
    longCount: 120,
    shortCount: 118,
    neutralization: 'SUBINDUSTRY',
    decay: 4,
    settings_used: { decay: 4 },
    dataset_ids: ['fundamental6'],
    is_atom: true,
    field_datasets: { close: 'price' },
    self_corr: 0.3,
    prod_corr: 0.2,
    yearly_ok: 1,
    two_year_sharpe: 1.5,
    two_year_source: 'simulated',
    sub_universe_sharpe: 1.4,
    margin_zero_years: 0,
    data_years: 8,
    checks_fail: [],
    checks_warn: ['w1'],
    tier: 'T1',
    discovered_at: '2026-12-01T00:00:00.000Z',
    source: 'sim',
  }
}

describe('data-view-table：renderDataTable', () => {
  it('AlphaRecord carrier：列数 = Schema 字段数，列名与列类型逐一对齐 Schema', () => {
    const schema = getSchema('wq.alpha')!
    const carrier = createTypedCarrier(schema, alphaValues())
    const view = renderDataTable(carrier)
    expect(view.columns.length).toBe(schema.fields.length)
    expect(view.columns.length).toBe(29)
    expect(view.columns).toEqual(schema.fields.map((f) => ({ name: f.name, type: f.type })))
    for (let i = 0; i < schema.fields.length; i++) {
      expect(view.columns[i].name).toBe(schema.fields[i].name)
      expect(view.columns[i].type).toBe(schema.fields[i].type)
    }
  })

  it('AlphaRecord carrier：渲染 1 行，行值与该 Schema 字段一一对应', () => {
    const schema = getSchema('wq.alpha')!
    const values = alphaValues()
    const view = renderDataTable(createTypedCarrier(schema, values))
    expect(view.rows.length).toBe(1)
    const row = view.rows[0]
    for (const f of schema.fields) {
      expect(Object.prototype.hasOwnProperty.call(row, f.name)).toBe(true)
      expect(row[f.name]).toEqual(values[f.name])
    }
    expect(Object.keys(row).sort()).toEqual(schema.fields.map((f) => f.name).slice().sort())
  })

  it('空 carrier：零行且不抛错，列仍严格来自 Schema', () => {
    const schema = getSchema('wq.alpha')!
    const emptyLevels: DataCarrier = { __carrier__: 'aziya.geo.v1', schemaRef: 'wq.alpha', levels: {} }
    const viewA = renderDataTable(emptyLevels)
    expect(viewA.rows.length).toBe(0)
    expect(viewA.columns.length).toBe(schema.fields.length)
    expect(viewA.columns).toEqual(schema.fields.map((f) => ({ name: f.name, type: f.type })))

    const emptyDetail: DataCarrier = { __carrier__: 'aziya.geo.v1', schemaRef: 'wq.alpha', levels: { detail: {} } }
    const viewB = renderDataTable(emptyDetail)
    expect(viewB.rows.length).toBe(0)
    expect(viewB.columns.length).toBe(29)

    const emptyRecord: DataCarrier = { __carrier__: 'aziya.geo.v1', schemaRef: 'wq.alpha', levels: { detail: { 0: {} } } }
    const viewC = renderDataTable(emptyRecord)
    expect(viewC.rows.length).toBe(1)
    for (const f of schema.fields) expect(viewC.rows[0][f.name]).toBeUndefined()
  })

  it('Schema 外字段不进列也不进行；多行 detail 按元素号升序', () => {
    const schema = getSchema('wq.alpha')!
    const base = createTypedCarrier(schema, alphaValues())
    const twoRows: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      schemaRef: 'wq.alpha',
      levels: { detail: { 1: { alpha_id: 'A2', extra_key: 'leak' }, 0: { alpha_id: 'A1', sharpe: 2 } } },
    }
    const view = renderDataTable(twoRows)
    expect(view.columns.length).toBe(schema.fields.length)
    expect(view.rows.length).toBe(2)
    expect(view.rows[0].alpha_id).toBe('A1')
    expect(view.rows[1].alpha_id).toBe('A2')
    expect(Object.prototype.hasOwnProperty.call(view.rows[1], 'extra_key')).toBe(false)
    expect(Object.keys(view.rows[1])).toEqual(schema.fields.map((f) => f.name))
    // 基线 carrier 不受影响
    expect(renderDataTable(base).rows.length).toBe(1)
  })

  it('非法输入判错：非载体 / 缺 schemaRef / 未登记 schema 一律抛错', () => {
    expect(() => renderDataTable(null as unknown as DataCarrier)).toThrow()
    expect(() => renderDataTable({} as unknown as DataCarrier)).toThrow()
    expect(() => renderDataTable({ __carrier__: 'aziya.geo.v1', levels: {} } as unknown as DataCarrier)).toThrow()
    expect(() => renderDataTable({ __carrier__: 'aziya.geo.v1', schemaRef: 'not.registered', levels: {} } as unknown as DataCarrier)).toThrow()
  })
})
