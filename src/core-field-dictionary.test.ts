// @vitest-environment jsdom
// core-field-dictionary.test.ts — 右栏「信息」页字段字典（TDM 字段/Schema 的界面出口）。
// 字段名/类型/必填只来自 getSchema('wq.alpha')；血缘只来自节点输出载体上的 __lineage__。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { getSchema } from './core-schema-registry.ts'
import { adapt } from './core-format-adapter.ts'
import { createTypedCarrier } from './core-data-carrier.ts'
import { recordLineage, readLineage, lineageOrigin } from './core-data-lineage.ts'
import { renderDataTable } from './core-data-view-table.ts'
import { clearNodeOutputs, setNodeOutputs } from './core-execution-status.ts'
import { schemaRefsOfNodeDef, fieldDictionariesOfNode, formatLineageText } from './core-field-dictionary.ts'
import { DATA_TABLE_DEF } from '../node-packages/core-data-table/index.mjs'

const RAW = {
  alpha_id: '0mJQk3x7',
  expression: 'rank(ts_zscore(close, 20)) - rank(ts_delta(volume, 5))',
  region: 'USA',
  universe: 'TOP3000',
  sharpe: 1.87,
  fitness: 1.12,
  turnover: 0.1743,
  tier: 'alpha',
  discovered_at: '2026-12-20T08:30:00.000Z',
  source: 'wq/ingest',
}

const TDM = { getSchema, adapt, renderDataTable, createTypedCarrier, recordLineage }

const TABLE_DEF = {
  name: 'core.data.table',
  display_name: '表格预览',
  category: '原子',
  input: { required: {}, optional: { INPUT: ['STRING', { widget_type: 'none' }] } },
  input_order: { required: [], optional: ['INPUT'] },
  output: ['wq.alpha', 'JSON', 'STRING'],
  output_name: ['OUT', 'VIEW', 'ERROR'],
  output_port_types: { OUT: 'wq.alpha', VIEW: 'JSON', ERROR: 'STRING' },
  input_port_types: { INPUT: 'STRING' },
}

function schemaFields() {
  const s = getSchema('wq.alpha')
  if (!s) throw new Error('缺少 wq.alpha Schema')
  return s.fields.map((f) => ({ name: f.name, type: f.type, required: f.required === true }))
}

describe('字段字典：纯判据（Schema 反查 + 血缘）', () => {
  it('1. 端口声明 wq.alpha 的节点反查到 29 字段（名/类型/必填逐列等于 Schema）；普通 STRING 节点无字典', () => {
    expect(schemaRefsOfNodeDef(TABLE_DEF)).toEqual(['wq.alpha'])
    const dicts = fieldDictionariesOfNode({ def: TABLE_DEF, outputs: null })
    expect(dicts).toHaveLength(1)
    const d = dicts[0]
    expect(d.schemaRef).toBe('wq.alpha')
    expect(d.fields).toEqual(schemaFields())
    expect(d.fields).toHaveLength(29)
    expect(d.requiredCount).toBe(10)
    expect(d.fields.find((f) => f.name === 'sharpe')).toEqual({ name: 'sharpe', type: 'number', required: true })
    expect(d.fields.find((f) => f.name === 'returns')).toEqual({ name: 'returns', type: 'number', required: false })
    expect(d.fields.find((f) => f.name === 'discovered_at')).toEqual({ name: 'discovered_at', type: 'date', required: true })
    expect(d.fields.find((f) => f.name === 'settings_used')).toEqual({ name: 'settings_used', type: 'json', required: false })
    // 不认识 wq.alpha 的节点不凑字典
    expect(schemaRefsOfNodeDef({ output_port_types: { OUT: 'STRING' }, output: ['STRING'], output_name: ['OUT'] })).toEqual([])
    expect(fieldDictionariesOfNode({ def: { output_port_types: { OUT: 'STRING' } } })).toEqual([])
    expect(fieldDictionariesOfNode({ def: null })).toEqual([])
  })

  it('2. 血缘只读输出载体上的 __lineage__：有链出文本，无载体/无血缘给 null', () => {
    const carrier = adapt('qb', RAW)
    recordLineage(carrier, { adapter: 'qb', at: 1 })
    recordLineage(carrier, { node: '表格预览', at: 2 })
    const withChain = fieldDictionariesOfNode({ def: TABLE_DEF, outputs: { OUT: carrier, VIEW: {}, ERROR: '' } })[0]
    expect(withChain.lineage?.text).toBe('qb 适配器 → 表格预览')
    expect(withChain.lineage?.steps).toHaveLength(2)

    expect(fieldDictionariesOfNode({ def: TABLE_DEF, outputs: null })[0].lineage).toBeNull()
    const noLineage = adapt('qb', RAW)
    expect(fieldDictionariesOfNode({ def: TABLE_DEF, outputs: { OUT: noLineage } })[0].lineage).toBeNull()
    // 别的 Schema 的载体不算
    const other = createTypedCarrier(getSchema('wq.alpha')!, { ...RAW, alpha_id: 'other' })
    const carrier2 = adapt('qb', RAW)
    recordLineage(carrier2, { adapter: 'qb', at: 1 })
    expect(fieldDictionariesOfNode({ def: TABLE_DEF, outputs: { OUT: carrier2 } })[0].lineage?.steps[0].adapter).toBe('qb')
    expect(fieldDictionariesOfNode({ def: TABLE_DEF, outputs: { OUT: other } })[0].lineage).toBeNull()
    expect(formatLineageText([])).toBe('')
  })

  it('3. 表格节点执行后载体自带血缘链（qb 适配器 → 表格预览），且不改载体的可枚举形状', () => {
    const out: any = DATA_TABLE_DEF.execute({}, { format: 'qb', raw: JSON.stringify(RAW) }, { tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.OUT.schemaRef).toBe('wq.alpha')
    const chain = readLineage(out.OUT)
    expect(chain.map((s: any) => s.adapter || s.node)).toEqual(['qb', '表格预览'])
    expect(chain[0].adapter).toBe('qb')
    expect(chain[1].node).toBe('表格预览')
    expect(Object.keys(out.OUT)).not.toContain('__lineage__')
    expect(JSON.stringify(out.OUT)).not.toContain('__lineage__')

    // 字典接同一份输出 → 血缘行与字段表
    const d = fieldDictionariesOfNode({ def: TABLE_DEF, outputs: out })[0]
    expect(d.lineage?.text).toBe('qb 适配器 → 表格预览')
    expect(d.fields).toHaveLength(29)

    // 无 recordLineage 的旧 tdm 仍能建表（向后兼容）
    const legacyTdm = { getSchema, adapt, renderDataTable, createTypedCarrier }
    const legacy: any = DATA_TABLE_DEF.execute({}, { format: 'qb', raw: JSON.stringify(RAW) }, { tdm: legacyTdm })
    expect(legacy.ERROR).toBe('')
    expect(legacy.OUT.schemaRef).toBe('wq.alpha')
    expect(lineageOrigin(legacy.OUT)).toBeNull()
  })
})

describe('右栏「信息」页字段字典区（真挂载）', () => {
  const mounted: Array<{ unmount: () => void }> = []

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    clearNodeOutputs()
  })
  afterEach(() => {
    for (const w of mounted.splice(0)) w.unmount()
    clearNodeOutputs()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  function mountPanel(node: any, defs: Record<string, unknown>) {
    const w = mount(RightPanel, {
      attachTo: document.body,
      props: { nodes: [node], nodeDefs: defs, panelMode: 'node' },
    })
    mounted.push(w)
    return w
  }
  function tableNode() {
    return {
      id: 't1', type: 'core.data.table', selected: true, position: { x: 0, y: 0 },
      data: { label: '表格预览', widgetValues: { format: 'qb', raw: '' } },
    }
  }
  async function openInfo() {
    const infoTab = Array.from(document.body.querySelectorAll('.rsp-tab')).find((el) => el.textContent?.includes('信息')) as HTMLElement | null
    expect(infoTab).toBeTruthy()
    infoTab!.click()
    await nextTick()
  }

  it('4. 选中表格预览 → 信息页出现「字段字典 · wq.alpha」29 行，必填/可选与类型逐列可见；未运行如实说尚未运行', async () => {
    mountPanel(tableNode(), { 'core.data.table': TABLE_DEF })
    await nextTick()
    await openInfo()
    expect(document.body.querySelector('[data-field-dictionary]')).toBeTruthy()
    expect(document.body.querySelector('[data-field-dictionary]')?.getAttribute('data-field-dictionary-schema')).toBe('wq.alpha')
    const rows = Array.from(document.body.querySelectorAll('[data-field-dictionary] [data-field]'))
    expect(rows.length).toBe(29)
    expect(document.body.querySelectorAll('[data-field-dictionary] [data-required="true"]').length).toBe(10)
    const cell = (name: string) => document.body.querySelector(`[data-field="${name}"]`) as HTMLElement | null
    expect(cell('sharpe')?.textContent).toContain('number')
    expect(cell('sharpe')?.textContent).toContain('必填')
    expect(cell('returns')?.textContent).toContain('number')
    expect(cell('returns')?.textContent).toContain('可选')
    expect(cell('discovered_at')?.textContent).toContain('date')
    expect(cell('settings_used')?.textContent).toContain('json')
    const lineage = document.body.querySelector('[data-field-dictionary-lineage]') as HTMLElement
    expect(lineage).toBeTruthy()
    expect(lineage.textContent).toContain('尚未运行')
  })

  it('5. 节点运行出载体后同一区显示血缘「qb 适配器 → 表格预览」；换选普通节点不出字段字典', async () => {
    const w = mountPanel(tableNode(), { 'core.data.table': TABLE_DEF })
    await nextTick()
    await openInfo()
    const out: any = DATA_TABLE_DEF.execute({}, { format: 'qb', raw: JSON.stringify(RAW) }, { tdm: TDM })
    setNodeOutputs('t1', out)
    await nextTick()
    const lineage = document.body.querySelector('[data-field-dictionary-lineage]') as HTMLElement
    expect(lineage.textContent).toContain('qb 适配器 → 表格预览')
    w.unmount()

    document.body.innerHTML = ''
    mountPanel(
      { id: 'p1', type: 'demo.parm', selected: true, position: { x: 0, y: 0 }, data: { label: '普通节点', widgetValues: {} } },
      { 'demo.parm': { name: 'demo.parm', category: '通用', input: { required: {}, optional: {} }, input_order: { required: [], optional: [] }, output: ['STRING'], output_name: ['OUT'], output_port_types: { OUT: 'STRING' } } },
    )
    await nextTick()
    await openInfo()
    expect(document.body.querySelector('[data-field-dictionary]')).toBeNull()
  })
})
