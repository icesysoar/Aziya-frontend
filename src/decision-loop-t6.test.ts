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

import { executeGraph } from './core-execution-engine.ts'
import { runDecisionLoop } from './loop-protocol.ts'

function loopDef() {
  const optional: Record<string, unknown> = {
    IN: ['DATA', { widget_type: 'none' }],
    INTERRUPT: ['BOOLEAN', { widget_type: 'none' }],
    goal: ['STRING', { widget_type: 'text', default: '' }],
    maxIterations: ['INT', { widget_type: 'int', default: 3 }],
    budgetMs: ['INT', { widget_type: 'int', default: 0 }],
  }
  return {
    name: '决策循环',
    loopProtocol: 'decision',
    input_order: { required: [], optional: ['IN', 'INTERRUPT', 'goal', 'maxIterations', 'budgetMs'] },
    input: { required: {}, optional },
  }
}

function loopSubgraph() {
  return {
    name: '决策循环体',
    inputs: [
      { id: 'IN', name: 'IN', type: 'DATA', from: { nodeId: 'x', handle: 'type:IN:DATA' } },
      { id: 'GOAL', name: 'GOAL', type: 'STRING', from: { nodeId: 'g', handle: 'type:GOAL:STRING' } },
      { id: 'i', name: 'i', type: 'INT', from: { nodeId: 'x', handle: 'type:i:INT' } },
    ],
    outputs: [
      { id: 'OUT', name: 'OUT', type: 'DATA', from: { nodeId: 's', handle: 'type:OUT:DATA' } },
      { id: 'DONE', name: 'DONE', type: 'BOOLEAN', from: { nodeId: 's', handle: 'type:DONE:BOOLEAN' } },
    ],
    nodes: [
      { id: 'g', type: 't.goal', position: { x: 0, y: 0 }, data: { nodeType: 't.goal', widgetValues: { goal: '达成目标' } } },
      { id: 'x', type: 't.exec', position: { x: 200, y: 0 }, data: { nodeType: 't.exec', widgetValues: {} } },
      { id: 's', type: 't.stop', position: { x: 400, y: 0 }, data: { nodeType: 't.stop', widgetValues: {} } },
    ],
    links: [
      { id: 'l1', source: 'g', target: 'x', sourceHandle: 'type:OUT:STRING', targetHandle: 'type:GOAL:STRING' },
      { id: 'l2', source: 'x', target: 's', sourceHandle: 'type:OUT:DATA', targetHandle: 'type:IN:DATA' },
    ],
  }
}

function loopNode(id: string, widgetValues: Record<string, unknown> = {}) {
  return {
    id,
    type: '决策循环',
    position: { x: 0, y: 0 },
    data: { nodeType: '决策循环', widgetValues: { maxIterations: 5, ...widgetValues }, subgraph: loopSubgraph() },
  } as { id: string; type: string; position: { x: number; y: number }; data: Record<string, any> }
}

function innerExecutors(stopAt: number) {
  const seen: Array<Record<string, unknown>> = []
  return {
    seen,
    executors: {
      't.goal': async (inputs: Record<string, unknown>, wv: Record<string, unknown>) => ({ OUT: String(inputs.GOAL ?? wv.goal ?? '') }),
      't.exec': async (inputs: Record<string, unknown>) => {
        seen.push({ ...inputs })
        return { OUT: (Number(inputs.IN) || 0) + 1 }
      },
      't.stop': async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN, DONE: Number(inputs.IN) >= stopAt }),
    },
  }
}

beforeEach(() => {
  mocks.defs = { 决策循环: loopDef() }
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T6 决策循环协议（单测三路径）', () => {
  it('判停：回合体给出 stop 后立即停，动作序列含 turn_start/stop_check', async () => {
    const actions: string[] = []
    const r = await runDecisionLoop({
      goal: 'G',
      budget: 5,
      onAction: (a) => { actions.push(a) },
      runTurn: async ({ iteration }) => ({ OUT: iteration + 1 }),
      checkStop: ({ output }) => ({ stop: Number(output.OUT) >= 2 }),
    })
    expect(r.stopReason).toBe('done')
    expect(r.iterations).toBe(2)
    expect(r.outputs.OUT).toBe(2)
    expect(actions).toEqual(['turn_start', 'stop_check', 'goal_check', 'goal_tick', 'turn_start', 'stop_check'])
  })

  it('预算：未判停时到 maxIterations 截止并标记 budget，不越界', async () => {
    let turns = 0
    const r = await runDecisionLoop({
      budget: { maxIterations: 3 },
      runTurn: async () => { turns += 1; return { OUT: turns } },
      checkStop: () => false,
    })
    expect(r.stopReason).toBe('budget')
    expect(r.iterations).toBe(3)
    expect(turns).toBe(3)
    expect(r.outputs.OUT).toBe(3)
  })

  it('中断：isInterrupted 在回合后命中即停；AbortSignal 在回合中抛错按 interrupt 收口', async () => {
    let count = 0
    const byFlag = await runDecisionLoop({
      budget: 5,
      isInterrupted: () => count >= 1,
      runTurn: async () => { count += 1; return { OUT: count } },
      checkStop: () => false,
    })
    expect(byFlag.stopReason).toBe('interrupt')
    expect(byFlag.iterations).toBe(1)

    const ac = new AbortController()
    const bySignal = await runDecisionLoop({
      budget: 5,
      signal: ac.signal,
      runTurn: async () => {
        ac.abort()
        const err = new Error('已停止等待')
        err.name = 'AbortError'
        throw err
      },
      checkStop: () => false,
    })
    expect(bySignal.stopReason).toBe('interrupt')
    expect(bySignal.iterations).toBe(0)
  })

  it('超时预算：maxMs 到点即停并标记 timeout', async () => {
    let clock = 0
    const r = await runDecisionLoop({
      budget: { maxIterations: 10, maxMs: 50 },
      now: () => clock,
      runTurn: async () => { clock += 60; return { OUT: clock } },
      checkStop: () => false,
    })
    expect(r.stopReason).toBe('timeout')
    expect(r.iterations).toBe(1)
  })
})

describe('T6 决策循环接入图执行引擎（判停/中断/预算）', () => {
  it('最小闭环图 目标→执行→判停→续跑：第 2 轮 DONE 停', async () => {
    const { seen, executors } = innerExecutors(2)
    const r = await executeGraph([loopNode('loop', { maxIterations: 5, goal: '探针目标' })], [], { executors })
    expect(r.errors).toEqual([])
    const out = r.results.get('loop')!
    expect(out.OUT).toBe(2)
    expect(out.iterations).toBe(2)
    expect(out.stopReason).toBe('done')
    expect(out.stopped).toBe(true)
    expect(seen.length).toBe(2)
    expect(seen[0].GOAL).toBe('探针目标')
    expect(seen[0].i).toBe(0)
    expect(seen[1].i).toBe(1)
    expect(out.actions.slice(0, 6)).toEqual(['turn_start', 'stop_check', 'goal_check', 'goal_tick', 'turn_start', 'stop_check'])
  })

  it('超预算：DONE 永不真时到 maxIterations 停并标记 budget', async () => {
    const { seen, executors } = innerExecutors(99)
    const r = await executeGraph([loopNode('loop', { maxIterations: 3 })], [], { executors })
    expect(r.errors).toEqual([])
    const out = r.results.get('loop')!
    expect(out.iterations).toBe(3)
    expect(out.stopReason).toBe('budget')
    expect(out.stopped).toBe(false)
    expect(out.OUT).toBe(3)
    expect(seen.length).toBe(3)
  })

  it('中断口：上游 INTERRUPT=true 时一轮都不跑，stopReason=interrupt', async () => {
    const { seen, executors } = innerExecutors(2)
    const graphExecutors = { ...executors, 't.intr': async () => ({ INTERRUPT: true }) }
    const nodes = [
      { id: 'intr', type: 't.intr', position: { x: 0, y: 0 }, data: { nodeType: 't.intr', widgetValues: {} } },
      loopNode('loop', { maxIterations: 5 }),
    ]
    const edges = [{ id: 'e', source: 'intr', target: 'loop', sourceHandle: 'INTERRUPT', targetHandle: 'type:INTERRUPT:BOOLEAN' }]
    const r = await executeGraph(nodes, edges, { executors: graphExecutors })
    expect(r.errors).toEqual([])
    const out = r.results.get('loop')!
    expect(out.stopReason).toBe('interrupt')
    expect(out.iterations).toBe(0)
    expect(seen.length).toBe(0)
  })
})
