import { describe, expect, it } from 'vitest'
import { runContainerSubgraph } from './node-subgraph-run.ts'

/**
 * 执行期准入校验的集成测试：走真实容器执行器，而不是重判一遍判据函数。
 * ctx 只给跑通所需的最小桩：getNodeDef（判据用）+ runGraph（递归口，记录是否真跑到内部）。
 */
function makeCtx(defs: Record<string, Record<string, unknown>>) {
  const ran: unknown[][] = []
  return {
    ran,
    ctx: {
      __currentNode: { id: 'c1', data: { label: '测试容器' } },
      edges: [],
      getNodeDef: (t: string) => defs[t] || null,
      runGraph: async (nodes: unknown[]) => {
        ran.push(nodes)
        return { results: new Map(), logs: [], errors: [] }
      },
    },
  }
}

function container(networkType: string | undefined, innerTypes: string[]) {
  return {
    data: {
      label: '测试容器',
      subgraph: {
        networkType,
        nodes: innerTypes.map((type, i) => ({ id: `n${i}`, type })),
        links: [],
      },
    },
  }
}

describe('类型化网络 · 执行期准入', () => {
  it('反例：data 网里放了只属 ui 的节点 → 拒绝执行，内部一次都没跑', async () => {
    const h = makeCtx({ 'ui-only-node': { networkKinds: ['ui'] } })
    await expect(
      runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container('data', ['ui-only-node']) } as never),
    ).rejects.toThrow(/不属于该类网络/)
    expect(h.ran).toHaveLength(0)
  })

  it('正例：data 网里放 data 节点 → 放行并跑到内部', async () => {
    const h = makeCtx({ 'data-node': { networkKinds: ['data'] } })
    await runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container('data', ['data-node']) } as never)
    expect(h.ran).toHaveLength(1)
  })

  it('老容器无 networkType + 任意节点 → 放行（兼容锁）', async () => {
    const h = makeCtx({ 'ui-only-node': { networkKinds: ['ui'] } })
    await runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container(undefined, ['ui-only-node']) } as never)
    expect(h.ran).toHaveLength(1)
  })

  it('带类型网 + 无定义的老节点 → 不误伤，放行', async () => {
    const h = makeCtx({})
    await runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container('data', ['legacy-node']) } as never)
    expect(h.ran).toHaveLength(1)
  })

  it('带类型网 + 未声明 networkKinds 的节点定义 → 放行', async () => {
    const h = makeCtx({ 'plain-node': { category: '通用' } })
    await runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container('data', ['plain-node']) } as never)
    expect(h.ran).toHaveLength(1)
  })

  it('错误信息点名节点类型与网络类型', async () => {
    const h = makeCtx({ 'bad-node': { networkKinds: ['task'] } })
    let msg = ''
    try {
      await runContainerSubgraph({}, {}, { ...h.ctx, __currentNode: container('ui', ['bad-node']) } as never)
    } catch (e) {
      msg = (e as Error).message
    }
    expect(msg).toContain('ui')
    expect(msg).toContain('bad-node')
  })
})
