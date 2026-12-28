// @vitest-environment jsdom
// core-data-table.test.ts — 画布节点「表格预览」core.data.table 第一刀守卫：
// 真实 alpha 记录 → qb 适配器 → wq.alpha 类型化载体 → Schema 驱动表格（板内渲染、错误可读、0 行空态）。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { listUsageRenderers, usageRendererFor } from './core-capability-renderers.ts'
import { nodeAppearanceOf } from './h6-preset-appearance.ts'
import { listModuleSpecs } from './hda-module-spec.ts'
import { executeGraph } from './core-execution-engine.ts'
import { getSchema } from './core-schema-registry.ts'
import { adapt } from './core-format-adapter.ts'
import { renderDataTable } from './core-data-view-table.ts'
import { createTypedCarrier } from './core-data-carrier.ts'
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { h6SessionListSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { DATA_TABLE_DEF, register as registerDataTable } from '../node-packages/core-data-table/index.mjs'
import { buildLandingBatch } from '../node-packages/wq-blueprint/shared/alpha-landing.js'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'core-data-table')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))
const canonicalManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'node-packages', 'h6-canonical-nodes', 'package.json'), 'utf8'))

const TDM = { getSchema, adapt, renderDataTable, createTypedCarrier }

function realRecord(): Record<string, unknown> {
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
  return batch[0] as Record<string, unknown>
}

function runTable(inputs: Record<string, unknown>, widgets: Record<string, unknown>, ctx: Record<string, unknown> = { tdm: TDM }): any {
  return DATA_TABLE_DEF.execute(inputs, widgets, ctx)
}

function schemaFields() {
  return getSchema('wq.alpha')!.fields.map((f) => ({ name: f.name, type: f.type }))
}

function boardFactory() {
  return usageRendererFor(`shell:${MANIFEST.id}:core.data.table`) as any
}

beforeEach(() => {
  setActivePinia(createPinia())
  try { localStorage.removeItem('aziya.hda-canvas-view.v1') } catch { /* no storage */ }
  try { unregisterShellPackage(MANIFEST.id) } catch { /* not registered */ }
})

afterEach(() => {
  try { unregisterShellPackage(MANIFEST.id) } catch { /* not registered */ }
  try { unregisterShellPackage(canonicalManifest.id) } catch { /* not registered */ }
  try { localStorage.removeItem('aziya.hda-canvas-view.v1') } catch { /* no storage */ }
})

describe('core.data.table 表格预览 · 执行与数据层', () => {
  it('1. 真实 alpha 记录 → 29 列 1 行，列名/类型逐列等于 wq.alpha Schema', () => {
    const record = realRecord()
    const out = runTable({}, { format: 'qb', raw: JSON.stringify(record) }, { tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.OUT.__carrier__).toBe('aziya.geo.v1')
    expect(out.OUT.schemaRef).toBe('wq.alpha')
    expect(out.VIEW.schemaRef).toBe('wq.alpha')
    expect(out.VIEW.columns).toEqual(schemaFields())
    expect(out.VIEW.columns).toHaveLength(29)
    expect(out.VIEW.rows).toHaveLength(1)
    const row = out.VIEW.rows[0] as Record<string, unknown>
    expect(row.alpha_id).toBe('0mJQk3x7')
    expect(row.sharpe).toBe(1.87)
    expect(row.tier).toBe('alpha')
    expect(row.source).toBe('wq/ingest')
  })

  it('2. 空输入 → 0 行且不抛错，列仍逐列来自 Schema', () => {
    const out = runTable({}, { format: 'qb', raw: '   ' }, { tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.VIEW.columns).toEqual(schemaFields())
    expect(out.VIEW.rows).toEqual([])
  })

  it('3. 类型不符（sharpe 是文本）→ 可读报错含字段名与期望类型，不出表', () => {
    const record = { ...realRecord(), sharpe: 'abc' }
    const out = runTable({}, { format: 'qb', raw: JSON.stringify(record) }, { tdm: TDM })
    expect(out.VIEW).toBeUndefined()
    expect(String(out.ERROR)).toContain('sharpe')
    expect(String(out.ERROR)).toContain('number')
  })

  it('4. 缺必填字段 → 报错文案含缺失字段名', () => {
    const record = { ...realRecord() }
    delete record.alpha_id
    const out = runTable({}, { format: 'qb', raw: JSON.stringify(record) }, { tdm: TDM })
    expect(out.VIEW).toBeUndefined()
    expect(String(out.ERROR)).toContain('alpha_id')
  })

  it('5. 已是类型化载体再喂 → 不二次适配，列/行与原来一致', () => {
    const carrier = adapt('qb', realRecord())
    const adaptSpy = vi.fn(adapt)
    const out = runTable({ INPUT: carrier }, { format: 'qb', raw: '' }, { tdm: { ...TDM, adapt: adaptSpy } })
    expect(adaptSpy).not.toHaveBeenCalled()
    expect(out.ERROR).toBe('')
    expect(out.OUT.schemaRef).toBe('wq.alpha')
    expect(out.VIEW.columns).toEqual(schemaFields())
    expect(out.VIEW.rows).toHaveLength(1)
  })

  it('6. 上游输入优先于板上数据框，且接受 JSON 文本', () => {
    const known = realRecord()
    const out = runTable({ INPUT: JSON.stringify(known) }, { format: 'qb', raw: '{坏数据' }, { tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.VIEW.rows).toHaveLength(1)
    expect((out.VIEW.rows[0] as Record<string, unknown>).alpha_id).toBe('0mJQk3x7')
  })

  it('7. 执行器经引擎拿到 ctx.tdm：executeGraph 真跑 core.data.table 产出 VIEW', async () => {
    const node = {
      id: 'table_1',
      type: 'core.data.table',
      position: { x: 0, y: 0 },
      data: { nodeType: 'core.data.table', widgetValues: { format: 'qb', raw: JSON.stringify(realRecord()) } },
    }
    const result = await executeGraph([node as any], [], { executors: { 'core.data.table': DATA_TABLE_DEF.execute } as any })
    expect(result.errors).toEqual([])
    const out = result.results.get('table_1') as any
    expect(out.ERROR).toBe('')
    expect(out.VIEW.columns).toHaveLength(29)
    expect(out.VIEW.rows).toHaveLength(1)
    expect(out.VIEW.rows[0].alpha_id).toBe('0mJQk3x7')
  })
})

describe('core.data.table 表格预览 · 包登记与界面', () => {
  it('1. 独立 v2 包契约：渲染器非兜底、外观声明五预设可解析、模块可进模块栈、输出口标 wq.alpha', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerDataTable })
    const block = `shell:${MANIFEST.id}:core.data.table`
    expect(listUsageRenderers()).toContain(block)
    expect((usageRendererFor(block) as any).__isFallback).toBeFalsy()
    expect(DATA_TABLE_DEF.outputs.OUT.type).toBe('wq.alpha')
    expect(listModuleSpecs().map((s) => s.id)).toContain('core.data.table')
    const spec = nodeAppearanceOf('core.data.table') as any
    expect(spec, '缺 appearance 声明').toBeTruthy()
    expect(spec.default.shape).toBeTruthy()
    expect(spec.default.label).toBeTruthy()
    for (const p of ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']) {
      expect(spec.presets?.[p]?.shape, `缺 ${p} 预设形状`).toBeTruthy()
      expect(spec.presets?.[p]?.label, `缺 ${p} 预设名`).toBeTruthy()
    }
  })

  it('2. core.data.table 出现在 usableModules（可拖入模块栈）', async () => {
    await registerShellPackage(canonicalManifest.id, { manifest: canonicalManifest, register: registerCanonical })
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerDataTable })
    const sub = h6SessionListSubgraph()
    const hda = {
      id: 'wb_list_1', type: 'canonical::session-list::1',
      data: { title: '对话列表', subgraph: sub, widgetValues: { title: '对话列表' }, inputs: sub.inputs, outputs: sub.outputs },
    }
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const nodes = ref<any[]>([hda])
    const vm = useSubgraphNavigation({ nodes, edges: ref<any[]>([]), workflowName: ref('workbuddy'), batchUpdate: (fn: () => void) => fn(), setStatus: () => {} })
    vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    const ids = (vm as any).usableModules().map((m: any) => m.id)
    expect(ids).toContain('core.data.table')
  })

  it('3. 板渲染真表格：表头 29 列、1 行数据，关键值可见', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerDataTable })
    const out = runTable({}, { format: 'qb', raw: JSON.stringify(realRecord()) }, { tdm: TDM })
    const Board = boardFactory()
    const w = mount(Board, { props: { outputs: { OUT: out.OUT, VIEW: out.VIEW, ERROR: '' }, block: { widgetValues: { format: 'qb', raw: '' } }, widgetValues: { format: 'qb', raw: '' } } })
    expect(w.text()).toContain('表格预览')
    expect(w.text()).toContain('wq.alpha')
    expect(w.text()).toContain('29 列')
    expect(w.text()).toContain('1 行')
    expect(w.findAll('[data-col]')).toHaveLength(29)
    expect(w.findAll('[data-row]')).toHaveLength(1)
    expect(w.find('table[data-table]').text()).toContain('0mJQk3x7')
    expect(w.find('[data-col="sharpe"]').text()).toContain('number')
    w.unmount()
  })

  it('4. 错误态与 0 行空态都有可读文案，不白屏不静默', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerDataTable })
    const Board = boardFactory()
    const bad = runTable({}, { format: 'qb', raw: JSON.stringify({ ...realRecord(), sharpe: 'abc' }) }, { tdm: TDM })
    const w1 = mount(Board, { props: { outputs: { ERROR: bad.ERROR }, block: { widgetValues: { format: 'qb', raw: '' } } } })
    expect(w1.find('[data-table-error]').text()).toContain('sharpe')
    w1.unmount()

    const empty = runTable({}, { format: 'qb', raw: '' }, { tdm: TDM })
    const w2 = mount(Board, { props: { outputs: { VIEW: empty.VIEW, ERROR: '' }, block: { widgetValues: { format: 'qb', raw: '' } } } })
    expect(w2.find('[data-table-empty]').text()).toContain('0 行')
    expect(w2.findAll('[data-col]')).toHaveLength(29)
    w2.unmount()
  })

  it('5. 包内界面源码只消费壳标准 token，不直造裸原生控件', () => {
    const src = fs.readFileSync(path.join(PKG_DIR, 'table-board.mjs'), 'utf8')
    expect(src).toMatch(/var\(--an-/)
    expect(src).not.toMatch(/\bh\(\s*['"`](input|select|textarea)['"`]/)
  })
})
