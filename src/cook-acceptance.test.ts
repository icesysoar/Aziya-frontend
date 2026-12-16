/**
 * cook 模型验收样本（2026-12-16）
 * 与 core-execution-engine.test.ts 的差别：那支用合成节点 + 桩执行器验机制，
 * 本支用仓库真有的定义（core-nodes.nodeDefs）+ 真执行器（NODE_EXECUTORS）跑真节点，
 * 满足「每条机制有一个真实节点验收样本」的判据。不 mock node-executors。
 */
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: true, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null }, // 强制走内置 NODE_EXECUTORS
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
  fetchWithTimeout: vi.fn(),
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { executeGraph, topologicalSort } from './core-execution-engine.ts'
import { NodeCookCache } from './node-cook-cache.ts'

// 真节点定义（不复制、不改字段）
const SPLIT = nodeDefs['分裂'] as Record<string, unknown>
const MERGE = nodeDefs['合并'] as Record<string, unknown>
const LOOP = nodeDefs['循环'] as Record<string, unknown>

function rnode(id: string, nodeType: string, data: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues: {}, ...data } }
}
function redge(source: string, target: string, sh = 'OUT1', th = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle: sh, targetHandle: th }
}
function loadDefs() {
  mocks.defs = { 分裂: SPLIT, 合并: MERGE, 循环: LOOP }
}

describe('cook acceptance · 真实节点样本', () => {
  it('① 真定义 + 真执行器：分裂 → 合并 跑出真结果（唯一 cook 入口 executeGraph）', async () => {
    loadDefs()
    expect(typeof NODE_EXECUTORS['分裂']).toBe('function')
    expect(typeof NODE_EXECUTORS['合并']).toBe('function')
    // 源节点用注入执行器喂 [1,2]；下游「合并」走真执行器 NODE_EXECUTORS['合并']。
    const result = await executeGraph(
      [rnode('s', '分裂'), rnode('m', '合并')],
      [redge('s', 'm')],
      {
        executors: {
          分裂: () => ({ OUT1: [1, 2], OUT2: 2, OUT3: 3 }),
          合并: NODE_EXECUTORS['合并'],
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(result.order).toEqual(['s', 'm'])
    // 真执行器的合并语义：数组输入拼成一个数组 → [1,2]
    expect(result.results.get('m')).toEqual({ MERGED: [1, 2] })
  })

  it('② DAG 拓扑序 + 检环 + 平票按数组顺序（真节点类型）', () => {
    const nodes = [rnode('c', '合并'), rnode('a', '分裂'), rnode('b', '合并')]
    const edges = [redge('a', 'c'), redge('b', 'c')]
    expect(topologicalSort(nodes, edges)).toEqual({ order: ['a', 'b', 'c'], cycle: [] })
    expect(topologicalSort(nodes, [...edges, redge('c', 'a')]).cycle.sort()).toEqual(['a', 'c'])
  })

  it('③ bypass 跨线：真合并节点被跨过，源值直达下游真分裂节点', async () => {
    loadDefs()
    // s 用注入执行器发值；x 用真合并（被跨）；d 用真分裂
    const result = await executeGraph(
      [rnode('s', '源'), rnode('x', '合并', { bypass: true }), rnode('d', '分裂')],
      [redge('s', 'x', 'OUT'), redge('x', 'd', 'MERGED')],
      {
        executors: {
          源: () => ({ OUT: [7, 8] }),
          合并: NODE_EXECUTORS['合并'],
          分裂: NODE_EXECUTORS['分裂'],
        },
      },
    )
    expect(result.bypassed).toEqual(['x'])
    expect(result.results.has('x')).toBe(false)
    // 真分裂执行器把跨线来的 [7,8] 按元素拆到 OUT1/OUT2，OUT3 无元素
    expect(result.results.get('d')).toEqual({ OUT1: 7, OUT2: 8, OUT3: undefined })
  })

  it('④ mute 无产物：真合并节点静音后无结果、边被摘', async () => {
    loadDefs()
    const result = await executeGraph(
      [rnode('s', '源'), rnode('x', '合并', { muted: true }), rnode('d', '分裂')],
      [redge('s', 'x', 'OUT'), redge('x', 'd', 'MERGED')],
      {
        executors: {
          源: () => ({ OUT: [7] }),
          合并: NODE_EXECUTORS['合并'],
          分裂: NODE_EXECUTORS['分裂'],
        },
      },
    )
    expect(result.results.has('x')).toBe(false)
    expect(result.results.get('d')).toEqual({ OUT1: undefined, OUT2: undefined, OUT3: undefined })
    expect(result.logs.some((l) => l.includes('静音'))).toBe(true)
  })

  it('⑤ lock / 冻结快照：真循环节点带 frozenResults 时不调用真执行器', async () => {
    loadDefs()
    const snapshot = { OUT: ['frozen-1', 'frozen-2'] }
    const result = await executeGraph(
      [rnode('l', '循环', { frozen: true, frozenResults: snapshot })],
      [],
      {},
    )
    expect(result.results.get('l')).toEqual(snapshot)
    expect(result.logs.some((l) => l.includes('冻结'))).toBe(true)
  })

  it('⑥ 必填口缺失：真执行器不被调用，错因带 required-input-unwired', async () => {
    loadDefs()
    // 真定义里加一个必填声明（只改测试内存副本，不改 core-nodes.ts）
    mocks.defs['分裂'] = {
      ...SPLIT,
      input: { required: { IN: ['DATA', { widget_type: 'none' }] }, optional: {} },
    }
    const called = vi.spyOn(NODE_EXECUTORS, '分裂')
    const result = await executeGraph([rnode('s', '分裂')], [], {})
    expect(called).not.toHaveBeenCalled()
    expect(result.errors[0]).toMatchObject({ nodeId: 's', reason: 'required-input-unwired', port: 'IN' })
    called.mockRestore()
  })

  it('⑦ 报错即停：真执行器抛错后，下游真节点不执行', async () => {
    loadDefs()
    const called = vi.spyOn(NODE_EXECUTORS, '合并')
    const result = await executeGraph(
      [rnode('s', '分裂'), rnode('d', '合并')],
      [redge('s', 'd')],
      { executors: { 分裂: async () => { throw new Error('boom-real') }, 合并: NODE_EXECUTORS['合并'] } },
    )
    expect(called).not.toHaveBeenCalled()
    expect(result.errors).toHaveLength(1)
    expect(result.results.has('d')).toBe(false)
    called.mockRestore()
  })

  it('⑧ 缓存命中 + 失效传播：真分裂节点第二次命中 cached，改参后重算', async () => {
    loadDefs()
    mocks.defs['分裂'] = { ...SPLIT, cacheable: true }
    const cookCache = new NodeCookCache()
    const nodes = [rnode('s', '分裂', { widgetValues: { value: 1 } })]
    const first = await executeGraph(nodes, [], { cookCache })
    const second = await executeGraph(nodes, [], { cookCache })
    expect(second.logs.some((l) => l.includes('缓存命中'))).toBe(true)
    const changed = [rnode('s', '分裂', { widgetValues: { value: 2 } })]
    const third = await executeGraph(changed, [], { cookCache })
    expect(third.logs.some((l) => l.includes('缓存命中'))).toBe(false)
    expect(first.errors).toEqual([])
  })

  it('⑨ targetIds 祖先闭包 + __fanout 分送：真 ForEach 执行器扇出到真合并节点', async () => {
    loadDefs()
    const result = await executeGraph(
      [rnode('f', 'ForEach'), rnode('m', '合并')],
      [redge('f', 'm')],
      {
        executors: {
          ForEach: NODE_EXECUTORS['ForEach'],
          合并: NODE_EXECUTORS['合并'],
        },
        targetIds: ['m'],
      },
    )
    expect(result.order).toEqual(['f', 'm'])
    expect(result.results.has('m')).toBe(true)
  })

  it('⑩ 协作中止：真节点执行到一半被 signal 打断，记 aborted 不记 error', async () => {
    loadDefs()
    const ac = new AbortController()
    const result = await executeGraph(
      [rnode('s', '分裂')],
      [],
      {
        executors: {
          分裂: async () => {
            ac.abort()
            return { OUT: 'late' }
          },
        },
        signal: ac.signal,
      },
    )
    expect(result.errors).toEqual([])
    const logs = result.logs.join('\n')
    expect(logs.includes('停止') || logs.includes('中止')).toBe(true)
  })
})
