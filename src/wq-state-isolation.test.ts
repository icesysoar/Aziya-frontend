// T05 · WQ 参考管线改造 —— 验收闸(先红后绿票)
// 四组断言:
//   ① STATE 随图:同机两张图 cook 各自分槽、互不污染(本票签名用例;改码前必红)
//   ② 三条读入通道(data-source/vault/pyramid)收敛到统一数据面,端点清单冻结(只许减不许增)
//   ③ repair 的 variants 经 STATE 回流 hypothesis(闭环;跨轮不画实边,E11 口径)
//   ④ sidecar 基址可替换(执行后端配置),入口与 Board 文件不得残留硬编码
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest'
import { adaptExecutor } from '../node-packages/wq-blueprint/shared/adapt.js'
import { readWqState, writeWqState, createEmptyWqState, WQ_STATE_KEY } from '../node-packages/wq-blueprint/shared/state.js'
import * as wqConfig from '../node-packages/wq-blueprint/lib/adapters/config.js'

declare global {
  // T05 sidecar 基址注入点(config.js resolveWqSidecarBase 消费);测试按用例注入与清理
  var __WQ_SIDECAR_BASE__: string | undefined
}

const PKG = path.join(__dirname, '..', 'node-packages', 'wq-blueprint')

// ── fetch 桩:记录全部出站调用,按用例换 handler ─────────────────────────────
let fetchCalls: { url: string; init?: any }[] = []
let handler: (call: { url: string; init?: any }) => { status?: number; body?: any } = () => ({ body: { ok: true } })
const realFetch = globalThis.fetch

beforeAll(() => {
  globalThis.fetch = (async (input: any, init: any) => {
    const call = { url: String(input), init }
    fetchCalls.push(call)
    const { status = 200, body = { ok: true } } = handler(call)
    return { ok: status >= 200 && status < 300, status, json: async () => body } as any
  }) as any
})
afterAll(() => { globalThis.fetch = realFetch })
beforeEach(() => {
  fetchCalls = []
  handler = () => ({ body: { ok: true } })
  globalThis.localStorage.clear()
})

describe('T05-① STATE 随图:同机两张图互不污染', () => {
  it('1a. 两张图各自 cook wq/memory 一轮:轮次各自独立推进,失败族账不串', async () => {
    const exec = adaptExecutor('wq/memory')
    await exec(
      { round_result: [], digging_batch: [{ alpha_id: 'a1', sharpe: 1.4 }], decision: { dataset_id: 'dsA', region: 'EUR' } },
      {}, { page: 'wq-graph-a', log: () => {} })
    await exec(
      { round_result: [], digging_batch: [{ alpha_id: 'b1', sharpe: 0.9 }], decision: { dataset_id: 'dsB', region: 'USA' } },
      {}, { page: 'wq-graph-b', log: () => {} })
    const a = readWqState('wq-graph-a')
    const b = readWqState('wq-graph-b')
    // 若 STATE 仍是 localStorage 全局单例:第二次 cook 会读到第一张图的 round=1 ⇒ 这里变 2(红证)
    expect(a.round).toBe(1)
    expect(b.round).toBe(1)
    expect(a.excluded_datasets).toEqual([['dsA', 'EUR']])
    // A 的失败族不得出现在 B 的账上(全局单例下 B 会把 A 的条目合并进 banLedger ⇒ 红证)
    expect(b.excluded_datasets).toEqual([['dsB', 'USA']])
    // 无页默认槽不被任何图污染
    expect(readWqState().round).toBe(0)
    expect(readWqState().excluded_datasets).toEqual([])
  })

  it('1b. writeWqState/readWqState 按槽隔离', () => {
    writeWqState({ ...createEmptyWqState(), round: 7, lessons: [{ kind: 'k', attribution: 'a', counter_measure: 'c' }] }, 'slot-x')
    expect(readWqState('slot-x').round).toBe(7)
    expect(readWqState('slot-y').round).toBe(0)
    expect(readWqState('slot-y').lessons).toEqual([])
    expect(readWqState().round).toBe(0)
  })

  it('1c. 旧版全局平铺状态落默认槽,不渗进新图槽', () => {
    globalThis.localStorage.setItem(WQ_STATE_KEY, JSON.stringify({ round: 42, path: 'A', lessons: [] }))
    expect(readWqState().round).toBe(42)
    expect(readWqState('wq-graph-z').round).toBe(0)
  })
})

describe('T05-② 统一数据面:三条读入通道共用出口,端点清单冻结', () => {
  it('2a. data-source / vault / pyramid 各打一次且恰好一次,不出现新端点', async () => {
    handler = ({ url, init }) => {
      if (url.includes('/api/wq/digging')) {
        const body = String(init?.body || '')
        if (body.includes('catalog_query')) return { body: { ok: true, data: { mode: 'catalog', rows: [], index_at: 't' } } }
        return { body: { ok: true, data: { mode: 'pyramid', matrix_ok: true, cells: [], stale: false, fetched_at: 't', source_count: 0, categories: [], market_grid: [], cell_meta: {} } } }
      }
      if (url.includes('/api/wq/alphas')) return { body: { ok: true, alphas: [], total: 0 } }
      return { status: 404, body: { ok: false, error: 'unexpected endpoint: ' + url } }
    }
    const ctx = { page: 'wq-endpoint-freeze', log: () => {} }
    await adaptExecutor('wq/data-source')({}, {}, ctx)
    await adaptExecutor('wq/vault')({ pool: [] }, {}, ctx)
    await adaptExecutor('wq/pyramid')({}, {}, ctx)
    const paths = fetchCalls.map((c) => new URL(c.url).pathname)
    // 端点清单冻结(宪法:只许减不许增):digging(catalog) → alphas → digging(matrix)
    expect(paths).toEqual(['/api/wq/digging', '/api/wq/alphas', '/api/wq/digging'])
  })
})

describe('T05-③ repair 变体回流 hypothesis(闭环,不画实边)', () => {
  const repairInputs = { promising: [{ alpha_id: 'x1', expr: 'ts_mean(close, 5)', failure_category: 'BELOW_THRESHOLD' }] }
  const repairWidgets = { repair_variant_count: 2, candidate_pool: 8, fusion_cross_corr_max: -1 }

  it('3a. repair 把变体写进本图槽位的 STATE', async () => {
    await adaptExecutor('wq/repair')(repairInputs, repairWidgets, { page: 'loop-graph', log: () => {} })
    const st = readWqState('loop-graph')
    expect(Array.isArray(st.repair_variants)).toBe(true)
    expect(st.repair_variants.length).toBeGreaterThan(0)
    expect(st.repair_variants.every((v: any) => typeof v.expr === 'string' && v.expr.length > 0)).toBe(true)
  })

  it('3b. 下一轮 hypothesis 从 STATE 取到 repair 变体(channel=repair)', async () => {
    await adaptExecutor('wq/repair')(repairInputs, repairWidgets, { page: 'loop-graph2', log: () => {} })
    const variants = readWqState('loop-graph2').repair_variants || []
    expect(variants.length).toBeGreaterThan(0)
    const hyp = await adaptExecutor('wq/hypothesis')(
      { fields: [{ name: 'close', type: 'SCALAR' }] },
      { hypothesis_count: 4, prior_art_self_load: 'false' },
      { page: 'loop-graph2', log: () => {} })
    const out = ((hyp as any).exprs || []) as any[]
    const variantExprs = new Set(variants.map((v: any) => v.expr))
    const repairHits = out.filter((e) => variantExprs.has(e.expr))
    expect(repairHits.length).toBeGreaterThan(0)
    expect(repairHits.every((e) => e.channel === 'repair')).toBe(true)
  })
})

describe('T05-④ sidecar 基址:可替换执行后端配置,无硬编码残留', () => {
  it('4a. __WQ_SIDECAR_BASE__ 注入生效;未注入回落默认 8210', () => {
    expect(typeof (wqConfig as any).resolveWqSidecarBase).toBe('function')
    globalThis.__WQ_SIDECAR_BASE__ = 'http://127.0.0.1:9911/'
    expect((wqConfig as any).resolveWqSidecarBase()).toBe('http://127.0.0.1:9911')
    delete globalThis.__WQ_SIDECAR_BASE__
    expect((wqConfig as any).resolveWqSidecarBase()).toBe('http://127.0.0.1:8210')
  })

  it('4b. 数据面跟随注入地址(端点不变,地址变)', async () => {
    handler = ({ url }) => {
      if (url.includes('/api/wq/digging')) return { body: { ok: true, data: { mode: 'catalog', rows: [], index_at: 't' } } }
      return { status: 404, body: {} }
    }
    globalThis.__WQ_SIDECAR_BASE__ = 'http://127.0.0.1:9911'
    try {
      await adaptExecutor('wq/data-source')({}, {}, { page: 'sidecar-graph', log: () => {} })
      expect(fetchCalls.length).toBe(1)
      expect(fetchCalls[0].url.startsWith('http://127.0.0.1:9911/api/wq/digging')).toBe(true)
    } finally {
      delete globalThis.__WQ_SIDECAR_BASE__
    }
  })

  it('4c. 源码门:入口与两块板无 8210 硬编码残留(唯一合法源 = config.js 缺省值)', () => {
    for (const f of ['index.mjs', 'board.mjs', 'kb-base-board.mjs']) {
      const src = fs.readFileSync(path.join(PKG, f), 'utf8')
      expect(src.includes('127.0.0.1:8210'), f + ' 仍硬编码 sidecar 地址').toBe(false)
    }
    const cfg = fs.readFileSync(path.join(PKG, 'lib', 'adapters', 'config.js'), 'utf8')
    expect(cfg.match(/'http:\/\/127\.0\.0\.1:8210'/g)?.length ?? 0).toBe(1)
  })
})

export {}