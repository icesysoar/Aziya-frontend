// h6-input-collect-value.test.ts — core.input.collect 口径补齐（第一刀 B6 上游示例回归「输入收集」）：
// 板上 value 有值且无入边 → OUT 输出该值；有入边仍入边优先；留空保持旧透传口径零变化。
import { describe, expect, it } from 'vitest'
import { H6_ATOM_DEFS } from '../node-packages/h6-canonical-nodes/atoms.mjs'
import { DATA_TABLE_DEF } from '../node-packages/core-data-table/index.mjs'
import { executeGraph } from './core-execution-engine.ts'
import { buildLandingBatch } from '../node-packages/wq-blueprint/shared/alpha-landing.js'

const collectExec = (H6_ATOM_DEFS as any)['core.input.collect'].execute as (
  inputs?: Record<string, unknown>,
  widgets?: Record<string, unknown>,
) => { OUT: unknown }

function realRecordText(): string {
  const rawAlpha = {
    alpha_id: '0mJQk3x7',
    expression: 'rank(ts_zscore(close, 20)) - rank(ts_delta(volume, 5))',
    region: 'USA',
    universe: 'TOP3000',
    sharpe: 1.87,
    fitness: 1.12,
    turnover: 0.1743,
    returns: 0.0832,
    longCount: 1240,
    shortCount: 980,
    settings_used: { neutralization: 'SUBINDUSTRY', decay: 5 },
    dataset_ids: ['fundamental6', 'pv1'],
    is_atom: false,
    self_corr: 0.31,
    prod_corr: 0.27,
    yearly_ok: 4,
    two_year_sharpe: 1.65,
    sub_universe_sharpe: 1.42,
    margin_zero_years: 0,
    data_years: 5,
    check_failed: [],
    check_warning: ['LOW_SHARPE'],
    discovered_at: '2026-12-20T08:30:00.000Z',
  }
  const { batch } = buildLandingBatch(new Map([['alpha', [rawAlpha]]]))
  return JSON.stringify(batch[0])
}

describe('core.input.collect · 板上 value 作为无入边时的 OUT', () => {
  it('1. 无入边 + value 贴了 JSON → OUT 就是那份 JSON（B6 上游示例成立）', () => {
    const json = realRecordText()
    const out = collectExec({}, { value: json })
    expect(typeof out.OUT).toBe('string')
    expect(out.OUT).toBe(json)
  })

  it('2. 有入边仍入边优先（value 不抢上游，锁住既有透传语义）', () => {
    expect(collectExec({ INPUT: 'x' }, {})).toEqual({ OUT: 'x' })
    expect(collectExec({ INPUT: 'x' }, { value: 'y' })).toEqual({ OUT: 'x' })
  })

  it('3. 无入边且 value 留空 → 保持旧口径（不凭空吐出假值）', () => {
    const empty = collectExec({}, {})
    expect(empty.OUT).toEqual({})
  })

  it('4. 真链路：输入收集（value=真实记录 JSON）→ 连线 → 表格预览（raw 空）→ 29 列 1 行', async () => {
    const json = realRecordText()
    const nodes = [
      {
        id: 'collect_1',
        type: 'core.input.collect',
        position: { x: 0, y: 0 },
        data: { nodeType: 'core.input.collect', widgetValues: { value: json, send_label: '发送' } },
      },
      {
        id: 'table_1',
        type: 'core.data.table',
        position: { x: 240, y: 0 },
        data: { nodeType: 'core.data.table', widgetValues: { format: 'qb', raw: '' } },
      },
    ]
    const edges = [{ id: 'e1', source: 'collect_1', target: 'table_1', sourceHandle: 'OUT', targetHandle: 'INPUT' }]
    const result = await executeGraph(nodes as any, edges as any, {
      executors: {
        'core.input.collect': (H6_ATOM_DEFS as any)['core.input.collect'].execute,
        'core.data.table': DATA_TABLE_DEF.execute,
      } as any,
    })
    expect(result.errors).toEqual([])
    const out = result.results.get('table_1') as any
    expect(out.ERROR).toBe('')
    expect(out.VIEW.columns).toHaveLength(29)
    expect(out.VIEW.rows).toHaveLength(1)
    const row = out.VIEW.rows[0] as Record<string, unknown>
    expect(row.alpha_id).toBe('0mJQk3x7')
    expect(row.sharpe).toBe(1.87)
    expect(row.tier).toBe('alpha')
    expect(row.source).toBe('wq/ingest')
  })
})
