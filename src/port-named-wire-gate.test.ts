// port-named-wire-gate.test.ts — T5 收尾：portTypeCheck 接进连线校验。
// 具名业务类型 wq.alpha 不再被 STRING/DATA sink 泛型通道默认放行：同型直连或显式 cast（JSON）才通；
// 旧 32 类型 + 未注册类型的历史行为零回归。
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { checkConnectionRules, checkCompatible } from './node-port-types.ts'
import { useConnectionGuard } from './composable-use-connection-guard.ts'
import { DATA_TABLE_DEF } from '../node-packages/core-data-table/index.mjs'
import { SCRIPT_RUN_DEF } from '../node-packages/core-script-run/index.mjs'

const asAny = (v: unknown): any => v as any

/** 节点包定义（outputs/inputs 形状）→ checkConnectionRules 读取的老式 def 形状 */
function defOf(pkgDef: any): any {
  const outputs = pkgDef?.outputs || {}
  const inputs = pkgDef?.inputs || {}
  const required: Record<string, unknown> = {}
  const optional: Record<string, unknown> = {}
  for (const [name, p] of Object.entries<any>(inputs)) {
    if (p?.required === false) optional[name] = { type: p?.type ?? 'STRING' }
    else required[name] = { type: p?.type ?? 'STRING' }
  }
  return {
    input: { required, optional },
    input_port_types: Object.fromEntries(Object.entries<any>(inputs).map(([n, p]) => [n, p?.type ?? 'STRING'])),
    output_name: Object.keys(outputs),
    output_port_types: Object.fromEntries(Object.entries<any>(outputs).map(([n, p]) => [n, p?.type ?? 'STRING'])),
  }
}

function syntheticDef(inputs: Record<string, string>): any {
  const required: Record<string, unknown> = {}
  for (const [name, type] of Object.entries(inputs)) required[name] = { type }
  return {
    input: { required, optional: {} },
    input_port_types: { ...inputs },
    output_name: ['OUT'],
    output_port_types: { OUT: 'STRING' },
  }
}

const defs: Record<string, any> = {
  'core.data.table': defOf(DATA_TABLE_DEF),
  'core.script.run': defOf(SCRIPT_RUN_DEF),
  'fake.alphaSink': syntheticDef({ IN: 'wq.alpha' }),
  'fake.jsonSink': syntheticDef({ IN: 'JSON' }),
  'fake.dataSink': syntheticDef({ IN: 'DATA' }),
  'fake.textSink': syntheticDef({ IN: 'STRING' }),
  'fake.unknownSink': syntheticDef({ IN: 'STRING' }),
}

const nodes = [
  { id: 'tbl', type: 'core.data.table', data: {} },
  { id: 'scr', type: 'core.script.run', data: {} },
  { id: 'alphaSink', type: 'fake.alphaSink', data: {} },
  { id: 'jsonSink', type: 'fake.jsonSink', data: {} },
  { id: 'dataSink', type: 'fake.dataSink', data: {} },
  { id: 'textSink', type: 'fake.textSink', data: {} },
  { id: 'unknownSink', type: 'fake.unknownSink', data: {} },
]

const ctx = {
  getNodes: () => nodes,
  getEdges: () => [],
  getNodeDef: (t: string) => defs[t],
}

function wire(source: string, sourceHandle: string, target: string, targetHandle: string): any {
  return checkConnectionRules({ source, target, sourceHandle, targetHandle }, ctx)
}

describe('具名端口类型 wq.alpha 接进连线校验（portTypeCheck）', () => {
  it('1. 表格预览 OUT(wq.alpha) → 代码节点 INPUT(STRING)：拒绝并给出可读原因（含只可直连清单）', () => {
    expect(defs['core.data.table'].output_port_types.OUT).toBe('wq.alpha')
    expect(defs['core.script.run'].input_port_types.INPUT).toBe('STRING')
    const r = wire('tbl', 'type:OUT:wq.alpha', 'scr', 'type:INPUT:STRING')
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('wq.alpha')
    expect(r.reason).toContain('STRING')
    expect(r.reason).toContain('只可直连')
    expect(r.reason).toContain('JSON')
  })

  it('2. wq.alpha → DATA / 泛型文本口均拒绝；反向 STRING → wq.alpha 也拒绝', () => {
    expect(wire('tbl', 'type:OUT:wq.alpha', 'dataSink', 'type:IN:DATA').ok).toBe(false)
    expect(wire('tbl', 'type:OUT:wq.alpha', 'textSink', 'type:IN:STRING').ok).toBe(false)
    const back = wire('scr', 'type:OUT:STRING', 'alphaSink', 'type:IN:wq.alpha')
    expect(back.ok).toBe(false)
    expect(back.reason).toContain('wq.alpha')
    expect(back.reason).toContain('STRING')
  })

  it('3. 同型 wq.alpha → wq.alpha 通；显式 cast 到 JSON 通', () => {
    expect(wire('tbl', 'type:OUT:wq.alpha', 'alphaSink', 'type:IN:wq.alpha').ok).toBe(true)
    expect(wire('tbl', 'type:OUT:wq.alpha', 'jsonSink', 'type:IN:JSON').ok).toBe(true)
    // 既有 VIEW(JSON) 出口进 JSON 口照旧能连
    expect(wire('tbl', 'type:VIEW:JSON', 'jsonSink', 'type:IN:JSON').ok).toBe(true)
    // ERROR(STRING) 进文本口照旧能连
    expect(wire('tbl', 'type:ERROR:STRING', 'scr', 'type:INPUT:STRING').ok).toBe(true)
  })

  it('4. 旧类型历史行为零回归：cast_allowed / 不兼容拒因 / 未注册类型 sink 默认通道不变', () => {
    expect(checkCompatible('Expression', 'STRING')).toBe(true)
    expect(checkCompatible('UnknownType', 'STRING')).toBe(false)
    // 旧不兼容对仍报原句「端口类型不匹配: DATA → INT」
    const bad = wire('dataSink', 'type:OUT:DATA', 'unknownSink', 'type:IN:INT')
    expect(bad.ok).toBe(false)
    expect(bad.reason).toContain('端口类型不匹配: DATA → INT')
    // 未注册源类型 → STRING 的既有隐式 sink 默认通道仍放行（本轮只收紧具名业务类型）
    const legacy = wire('scr', 'type:OUT:NotRegistered', 'textSink', 'type:IN:STRING')
    expect(legacy.ok).toBe(true)
  })
})

describe('连线守卫单一接线点透出拒绝原因（供画布拖拽与自动化连线共用）', () => {
  it('5. judgeConnection 返回 {ok:false, reason}；alphaIsValidConnection 把原因写进状态栏', () => {
    const setStatus = vi.fn()
    const guard = useConnectionGuard({ nodes: { value: nodes as any }, edges: { value: [] as any }, setStatus })
    const params = { source: 'tbl', target: 'scr', sourceHandle: 'type:OUT:wq.alpha', targetHandle: 'type:INPUT:STRING' }
    const verdict = asAny(guard).judgeConnection(params)
    expect(verdict.ok).toBe(false)
    expect(String(verdict.reason)).toContain('wq.alpha')
    expect(guard.alphaIsValidConnectionSilent(params)).toBe(false)
    expect(guard.alphaIsValidConnection(params)).toBe(false)
    expect(setStatus).toHaveBeenCalledWith(expect.stringContaining('wq.alpha'), 'error')
    // 合法连线照常放行
    const okParams = { source: 'tbl', target: 'alphaSink', sourceHandle: 'type:OUT:wq.alpha', targetHandle: 'type:IN:wq.alpha' }
    expect(asAny(guard).judgeConnection(okParams).ok).toBe(true)
    expect(guard.alphaIsValidConnection(okParams)).toBe(true)
  })

  it('6. 自动化连线口（canvas.connect）走同一把闸：被拒时抛「连线被拒绝：<原因>」', () => {
    const src = readFileSync(new URL('./node-canvas-panel.ts', import.meta.url), 'utf8')
    const start = src.indexOf('connect: ({ source, target, sourceHandle, targetHandle }) => {')
    expect(start).toBeGreaterThan(0)
    const end = src.indexOf('disconnect: (edgeId)', start)
    expect(end).toBeGreaterThan(start)
    const body = src.slice(start, end)
    expect(body).toContain('judgeConnection(')
    expect(body).toContain('连线被拒绝')
  })
})
