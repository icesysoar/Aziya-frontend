import { describe, expect, it, vi } from 'vitest'
import { executeGraph } from './core-execution-engine.ts'
import { setNodeOutputs } from './core-execution-status.ts'

describe('board-only HDA：纯展示容器不回退旧执行器（M4-c + DSH 写契约对齐）', () => {
  it('h6BoardOnly 节点透传输入，不调用 h6LegacyAlias 旧执行器', async () => {
    const legacy = vi.fn(() => ({ MESSAGES: [], CHAT: [] }))
    const messages = [{ role: 'user', text: 'hello' }]
    const nodes = [
      { id: 'src', type: 'core.pass', data: { nodeType: 'core.pass' } },
      {
        id: 'board',
        type: 'canonical::conversation::1',
        data: {
          nodeType: 'canonical::conversation::1',
          h6Canonical: 'canonical::conversation::1',
          h6LegacyAlias: 'dsh.chat',
          h6BoardOnly: true,
          subgraph: { name: '主对话', nodes: [], links: [] },
        },
      },
    ]
    const edges = [{ id: 'e1', source: 'src', target: 'board', sourceHandle: 'type:OUT:JSON', targetHandle: 'type:CHAT:JSON' }]
    const out = await executeGraph(nodes, edges, {
      executors: {
        'core.pass': () => ({ OUT: messages }),
        'dsh.chat': legacy,
        _passthrough: () => { throw new Error('不应进入透传兜底') },
      } as any,
    })
    expect(out.errors).toEqual([])
    expect(legacy).not.toHaveBeenCalled()
    expect(out.results.get('board')?.CHAT).toEqual(messages)
  })

  it('板发布的出口值（选中会话 id）重算后保留，并喂给下游节点的 SESSION 输入', async () => {
    setNodeOutputs('sidebar', { OUT: 'sess-42' })
    const seen: unknown[] = []
    const nodes = [
      {
        id: 'sidebar',
        type: 'canonical::session-list::1',
        data: { nodeType: 'canonical::session-list::1', h6BoardOnly: true, subgraph: { name: '会话列表', nodes: [], links: [] } },
      },
      { id: 'chat', type: 'dsh.chat', data: { nodeType: 'dsh.chat' } },
    ]
    const edges = [{ id: 'e1', source: 'sidebar', target: 'chat', sourceHandle: 'type:OUT:STRING', targetHandle: 'type:SESSION:STRING' }]
    const out = await executeGraph(nodes, edges, {
      executors: {
        'dsh.chat': (inputs: Record<string, unknown>) => { seen.push(inputs.SESSION); return { CHAT: [{ role: 'user', text: 'hi' }] } },
      } as any,
    })
    expect(out.errors).toEqual([])
    // 重算一轮后板发布的 OUT 不丢：既是本节点结果的出口，也经边成为下游的 SESSION 输入
    expect(out.results.get('sidebar')?.OUT).toBe('sess-42')
    expect(seen).toEqual(['sess-42'])
    setNodeOutputs('sidebar', null)
  })

  it('未标 h6BoardOnly 的升级节点仍保持旧别名执行行为（老图逐字节不变）', async () => {
    const legacy = vi.fn(() => ({ MESSAGES: [{ type: 'raw' }], CHAT: [] }))
    const nodes = [{
      id: 'upgraded',
      type: 'canonical::conversation::1',
      data: { nodeType: 'canonical::conversation::1', h6Canonical: 'canonical::conversation::1', h6LegacyAlias: 'dsh.chat' },
    }]
    const out = await executeGraph(nodes, [], { executors: { 'dsh.chat': legacy } as any })
    expect(out.errors).toEqual([])
    expect(legacy).toHaveBeenCalledTimes(1)
    expect(out.results.get('upgraded')).toEqual({ MESSAGES: [{ type: 'raw' }], CHAT: [] })
  })
})
