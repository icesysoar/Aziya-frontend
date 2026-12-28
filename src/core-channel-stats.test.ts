// @ts-nocheck
/**
 * core-channel-stats.test.ts — T09 子项4：统计断言（票面原文口径）。
 * ============================================================================
 * 四域输出样本 100% 带 __carrier__（TypedCarrier），或经兼容层带 schemaRef；缺一即红。
 * 覆盖三层：
 *   ① 值级：五个已登记 Schema（wq.alpha / chat.message / chat.session / chat.context /
 *      imagegen.artifact）各取一份合法样本，wrapTypedChannelValue 后逐个断言：
 *      isDataCarrier + __carrier__ 标记 + schemaRef 回指 —— 任何一份漏掉即红；
 *   ② 引擎级：真 executeGraph，五个端口的输出类型各挂一份样本，结果对象上的默认通道
 *      视图逐个断言带载体；输入侧 chat.message 端口同判据；
 *   ③ 兼容层条款：不符 Schema 的脏样本原样穿回（同一引用），绝不静默丢弃、绝不半包。
 * 域覆盖断言：wq / chat / imagegen 三命名空间各至少一份载体样本。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  availability: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async (type: string) => mocks.availability[type] ?? { declared: false, available: true },
}))

vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))

vi.mock('./node-executors.ts', () => ({
  NODE_EXECUTORS: {
    _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }),
  },
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

// 聚合接线点：四域 Schema 全部登记（子项1 的成果，这里正是它的统计验收）
import './core-schema-aggregate.ts'
import { wrapTypedChannelValue, readTypedChannel } from './core-typed-channel.ts'
import { isDataCarrier } from './core-data-carrier.ts'
import { executeGraph } from './core-execution-engine.ts'
import { unwrapChatCarrier } from './schema-chat.ts'

/** 五个 Schema 各一份合法样本（字段口径与真实落库形状一致） */
const SAMPLES: Array<{ ref: string; domain: string; rec: Record<string, unknown> }> = [
  { ref: 'wq.alpha', domain: 'wq', rec: { alpha_id: 'a1', expression: 'rank(close)', region: 'US', universe: 'top3000', sharpe: 1.5, fitness: 2.0, turnover: 0.3, tier: 'A', discovered_at: '2026-11-07T00:00:00.000Z', source: 'stats' } },
  { ref: 'chat.message', domain: 'chat', rec: { id: 'm1', sessionId: 's1', createdAt: 1700000000000, role: 'user', content: '你好' } },
  { ref: 'chat.session', domain: 'chat', rec: { id: 'c1', name: '研究组', members: ['a', 'b'], messages: [{ id: 'm1', sessionId: 's1', createdAt: 1 }] } },
  { ref: 'chat.context', domain: 'chat', rec: { sender: 'u1', strength: 'low', policyVersion: 'pv1', stage: 'admit', waitingOn: 'user' } },
  { ref: 'imagegen.artifact', domain: 'imagegen', rec: { prompt: '一只猫', model: 'sd15', seed: 42, filename: 'cat.png', created_at: '2026-11-07T00:00:00.000Z' } },
]

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T09 子项4 · 统计断言：四域样本 100% 带 __carrier__', () => {
  it('1. 值级：逐份样本断言载体在场（缺一即红），并统计 100%', () => {
    const total = SAMPLES.length
    let carriers = 0
    const missing: string[] = []
    for (const { ref, rec } of SAMPLES) {
      const out = wrapTypedChannelValue(ref, rec) as any
      // 逐份判（票面「缺一即红」）：标记 + 回指 + 判别函数三样都要在
      if (isDataCarrier(out) && out.__carrier__ === 'aziya.geo.v1' && out.schemaRef === ref) carriers++
      else missing.push(ref)
    }
    expect(missing, `缺载体的样本：${missing.join(',')}`).toEqual([])
    expect(carriers).toBe(total)
    expect(carriers / total).toBe(1) // 统计口径：100%
  })

  it('2. 域覆盖：wq / chat / imagegen 三命名空间各至少一份载体样本', () => {
    const domains = new Set<string>()
    for (const { domain, ref, rec } of SAMPLES) {
      const out = wrapTypedChannelValue(ref, rec) as any
      if (isDataCarrier(out) && out.schemaRef === ref) domains.add(domain)
    }
    expect([...domains].sort()).toEqual(['chat', 'imagegen', 'wq'])
  })

  it('3. 引擎级：五个类型化输出口的结果全部带载体视图（逐个断言）', async () => {
    const nodes: any[] = []
    const edges: any[] = []
    const executors: Record<string, unknown> = {}
    SAMPLES.forEach(({ ref, rec }, i) => {
      const id = `out${i}`
      const type = `typed-out-${ref}`
      mocks.defs[type] = {
        name: type,
        input: { required: {} },
        output: ['DATA'],
        output_name: ['OUT'],
        output_port_types: { OUT: ref },
      }
      nodes.push({ id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} } })
      executors[type] = async () => ({ OUT: { ...rec } })
    })
    const result = await executeGraph(nodes, edges, { executors })
    expect(result.errors).toEqual([])
    const missing: string[] = []
    for (const { ref, rec } of SAMPLES) {
      const id = `out${SAMPLES.findIndex((s) => s.ref === ref)}`
      const out = result.results.get(id) as any
      const view = readTypedChannel(out)
      const c = view?.carriers[0]
      if (isDataCarrier(c) && c.schemaRef === ref && (c as any).levels?.detail?.[0]) continue
      missing.push(ref)
    }
    expect(missing, `引擎结果缺载体的端口：${missing.join(',')}`).toEqual([])
  })

  it('4. 引擎级·输入侧：chat.message 端口收到记录 → 载体在场且拆包回原记录', async () => {
    mocks.defs['chat-in'] = {
      name: 'chat-in',
      input: { required: {} },
      input_port_types: { IN: 'chat.message' },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    const msg = { ...SAMPLES[1].rec }
    let seen: any = null
    const result = await executeGraph(
      [
        { id: 'src', type: 'src', position: { x: 0, y: 0 }, data: { nodeType: 'src', widgetValues: {} } },
        { id: 'dst', type: 'chat-in', position: { x: 0, y: 0 }, data: { nodeType: 'chat-in', widgetValues: {} } },
      ],
      [{ id: 'e1', source: 'src', target: 'dst', sourceHandle: 'OUT', targetHandle: 'IN' }],
      {
        executors: {
          src: async () => ({ OUT: msg }),
          'chat-in': async (inputs: Record<string, unknown>) => { seen = inputs; return { OUT: inputs.IN } },
        },
      },
    )
    expect(result.errors).toEqual([])
    const view = readTypedChannel(seen)
    expect(isDataCarrier(view?.carriers[0])).toBe(true)
    expect(view?.carriers[0].schemaRef).toBe('chat.message')
    expect(unwrapChatCarrier(view!.carriers[0])).toEqual(msg)
  })

  it('5. 兼容层条款：脏样本原样穿回（同一引用），不静默丢、不半包', () => {
    const dirty = { id: 'm1' } // chat.message 缺 sessionId/createdAt
    expect(wrapTypedChannelValue('chat.message', dirty)).toBe(dirty)
    const unknownField = { ...SAMPLES[1].rec, nope: 1 }
    expect(wrapTypedChannelValue('chat.message', unknownField)).toBe(unknownField)
    // 未登记类型同样穿回（同一引用）
    expect(wrapTypedChannelValue('wq.alphas', SAMPLES[0].rec)).toBe(SAMPLES[0].rec)
  })
})
