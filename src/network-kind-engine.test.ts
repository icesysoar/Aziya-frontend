/**
 * 类型化网络 · 真实引擎路径验收。
 * 前面的 node-network-kind-run.test.ts 直接调容器执行器（桩 ctx）；
 * 这里走 executeGraph 真引擎，证明 ctx.getNodeDef 真被注入到容器执行器 ——
 * 否则校验只在直调时生效、真跑图时永远跳过，就是假实现。
 */
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))
vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: true, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(), abortOnError: () => {}, fetchWithTimeout: vi.fn(),
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'

function containerNode(networkType: string | undefined, innerTypes: string[]) {
  return {
    id: 'c1', type: '容器', position: { x: 0, y: 0 },
    data: {
      nodeType: '容器', widgetValues: {},
      subgraph: {
        networkType,
        nodes: innerTypes.map((type, i) => ({
          id: `in${i}`, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} },
        })),
        links: [],
      },
    },
  }
}

describe('类型化网络 · 引擎端到端', () => {
  it('反例：data 网里放了只属 ui 的节点 → 真引擎拒绝，带节点类型与网络类型', async () => {
    mocks.defs = { 'ui-node': { networkKinds: ['ui'] } }
    const result = await executeGraph([containerNode('data', ['ui-node'])], [], {
      executors: { 'ui-node': () => ({ OUT: 1 }) },
    })
    expect(result.errors).toHaveLength(1)
    expect(String(result.errors[0].reason || result.errors[0].error)).toMatch(/不属于该类网络/)
    expect(String(result.errors[0].reason || result.errors[0].error)).toContain('ui-node')
  })

  it('正例：data 网里放 data 节点 → 真引擎放行', async () => {
    mocks.defs = { 'data-node': { networkKinds: ['data'] } }
    const result = await executeGraph([containerNode('data', ['data-node'])], [], {
      executors: { 'data-node': () => ({ OUT: 42 }) },
    })
    expect(result.errors).toHaveLength(0)
  })

  it('老容器无 networkType → 真引擎放行任意节点（兼容锁）', async () => {
    mocks.defs = { 'ui-node': { networkKinds: ['ui'] } }
    const result = await executeGraph([containerNode(undefined, ['ui-node'])], [], {
      executors: { 'ui-node': () => ({ OUT: 1 }) },
    })
    expect(result.errors).toHaveLength(0)
  })
})
