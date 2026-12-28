/* format-adapter.test.ts — T3 格式适配器：注册表 + qb 首发适配器（WQ 因子行 → wq.alpha TypedCarrier）。 */
import { describe, expect, it } from 'vitest'
import { adapt, registerAdapter } from '../../core-format-adapter.ts'
import { isDataCarrier, readAttribute, type TypedCarrier } from '../../core-data-carrier.ts'

const wqRow = {
  alpha_id: 'A1',
  expression: 'rank(close)',
  region: 'US',
  universe: 'TOP3000',
  sharpe: 2.1,
  fitness: 1.3,
  turnover: 0.12,
  returns: 0.08,
  longCount: 120,
  shortCount: 80,
  settings_used: { neutralization: 'SUBINDUSTRY', decay: 4 },
  dataset_ids: ['fundamental6'],
  is_atom: true,
  field_datasets: { close: 'price' },
  self_corr: 0.3,
  prod_corr: 0.2,
  yearly_ok: 5,
  two_year_sharpe: 1.9,
  two_year_source: 'wq',
  sub_universe_sharpe: 1.7,
  margin_zero_years: 2,
  data_years: 5,
  checks_fail: [],
  checks_warn: ['concentrated'],
  tier: 'alpha',
  discovered_at: '2026-12-01',
  source: 'qb',
}

describe('format-adapter：registerAdapter / adapt 注册表', () => {
  it('未注册格式抛错', () => {
    expect(() => adapt('not-registered', { alpha_id: 'X' })).toThrow(/not-registered/)
  })

  it('重复注册抛错，且不覆盖首次注册的适配器', () => {
    const formatId = 'test.dup-adapter'
    const first = (raw: unknown): TypedCarrier => {
      const row = raw as typeof wqRow
      return adapt('qb', { ...row, alpha_id: 'FIRST' })
    }
    registerAdapter(formatId, first)
    expect(() => registerAdapter(formatId, first)).toThrow(/test\.dup-adapter/)
    const out = adapt(formatId, wqRow)
    expect(out.schemaRef).toBe('wq.alpha')
    expect(readAttribute(out, 'detail', 0, 'alpha_id')).toEqual({ value: 'FIRST', foundAt: 'detail' })
  })

  it('非法 formatId 或非函数适配器抛错', () => {
    expect(() => registerAdapter('', () => adapt('qb', wqRow))).toThrow()
    expect(() => registerAdapter('test.bad-fn', null as unknown as (raw: unknown) => TypedCarrier)).toThrow()
  })
})

describe('format-adapter：qb 适配器（WQ 因子行 → TypedCarrier）', () => {
  it('qb 行翻成带 schemaRef=wq.alpha 的 TypedCarrier，字段值可按 detail 读回', () => {
    const carrier = adapt('qb', wqRow)
    expect(carrier.__carrier__).toBe('aziya.geo.v1')
    expect(carrier.schemaRef).toBe('wq.alpha')
    expect(isDataCarrier(carrier)).toBe(true)
    expect(readAttribute(carrier, 'detail', 0, 'alpha_id')).toEqual({ value: 'A1', foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'expression')).toEqual({ value: 'rank(close)', foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'sharpe')).toEqual({ value: 2.1, foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'settings_used')).toEqual({
      value: { neutralization: 'SUBINDUSTRY', decay: 4 },
      foundAt: 'detail',
    })
    expect(readAttribute(carrier, 'detail', 0, 'dataset_ids')).toEqual({ value: ['fundamental6'], foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'is_atom')).toEqual({ value: true, foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'discovered_at')).toEqual({ value: '2026-12-01', foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'source')).toEqual({ value: 'qb', foundAt: 'detail' })
  })

  it('qb 行别名归位（id/expr）并忽略 schema 未声明的多余列', () => {
    const { alpha_id: _id, expression: _expr, ...rest } = wqRow
    const carrier = adapt('qb', { ...rest, id: 'A2', expr: 'ts_mean(close, 5)', extra_column: 'ignored' })
    expect(carrier.schemaRef).toBe('wq.alpha')
    expect(readAttribute(carrier, 'detail', 0, 'alpha_id')).toEqual({ value: 'A2', foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'expression')).toEqual({ value: 'ts_mean(close, 5)', foundAt: 'detail' })
    expect(readAttribute(carrier, 'detail', 0, 'extra_column')).toEqual({ value: undefined, foundAt: null })
  })

  it('qb 行缺必填字段或非法输入抛错', () => {
    const { sharpe: _sharpe, ...missingSharpe } = wqRow
    expect(() => adapt('qb', missingSharpe)).toThrow(/sharpe/)
    expect(() => adapt('qb', null)).toThrow()
    expect(() => adapt('qb', [])).toThrow()
    expect(() => adapt('qb', 'not-an-object')).toThrow()
  })
})
