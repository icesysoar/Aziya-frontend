// @vitest-environment node
/**
 * T6/T8 回归锁：循环协议声明 `data.loopProtocol` 必须随工作流文档存取往返。
 * 背景（真机发现）：serializeNodes/deserializeVueFlowWorkflow 是白名单制，漏掉 loopProtocol 后
 * 存盘/载回的「决策循环」/`shell.agent` 在受控执行进程里退化成普通容器子图（只跑 1 轮，
 * 不走 turn_start/stop_check/中断/预算）。这里锁住写侧与读侧都保留该字段，存量文档不写空键。
 */
import { describe, expect, it } from 'vitest'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'
import { toPlainGraphNodes } from './graph-plain.ts'

function loopNode(id: string, loopProtocol?: string) {
  return {
    id,
    type: '决策循环',
    position: { x: 0, y: 0 },
    data: {
      nodeType: '决策循环',
      title: '决策循环',
      widgetValues: { goal: 'g', maxIterations: 2, budgetMs: 0 },
      ...(loopProtocol ? { loopProtocol } : {}),
      subgraph: {
        name: '回合体',
        inputs: [],
        outputs: [{ id: 'OUT', name: 'OUT', type: 'STRING', from: { nodeId: 'body', handle: 'type:TEXT:STRING' } }],
        nodes: [{ id: 'body', type: '文本模板', position: { x: 0, y: 0 }, data: { nodeType: '文本模板', widgetValues: { template: 'x' } } }],
        links: [],
      },
    },
  }
}

describe('T6/T8 循环协议声明 loopProtocol 存取往返', () => {
  it('写侧保留 loopProtocol，读侧还原回节点 data', () => {
    const saved = serializeNodes([loopNode('loop', 'decision')] as never[])
    expect((saved[0] as any).data.loopProtocol).toBe('decision')
    const loaded = deserializeVueFlowWorkflow({ nodes: saved, edges: [] })
    expect((loaded.nodes[0] as any).type).toBe('决策循环')
    expect((loaded.nodes[0] as any).data.loopProtocol).toBe('decision')
    expect((loaded.nodes[0] as any).data.widgetValues).toMatchObject({ maxIterations: 2 })
  })

  it('没声明 loopProtocol 的节点不写空键（存量文档形状不变）', () => {
    const saved = serializeNodes([loopNode('plain')] as never[])
    expect('loopProtocol' in (saved[0] as any).data).toBe(false)
    const loaded = deserializeVueFlowWorkflow({ nodes: saved, edges: [] })
    expect('loopProtocol' in (loaded.nodes[0] as any).data).toBe(false)
  })

  it('shell.agent 资产同样保留 loopProtocol=decision', () => {
    const n = { id: 'agent', type: 'shell.agent', position: { x: 0, y: 0 }, data: { nodeType: 'shell.agent', loopProtocol: 'decision', widgetValues: { boards: 'chat,engine' } } }
    const saved = serializeNodes([n] as never[])
    const loaded = deserializeVueFlowWorkflow({ nodes: saved, edges: [] })
    expect((saved[0] as any).data.loopProtocol).toBe('decision')
    expect((loaded.nodes[0] as any).data.loopProtocol).toBe('decision')
  })

  it('整图委托裸数据（A02 toPlainGraphNodes 白名单）保留 loopProtocol', () => {
    const plain = toPlainGraphNodes([loopNode('loop', 'decision'), loopNode('plain')] as never[])
    expect((plain[0].data as any).loopProtocol).toBe('decision')
    expect('loopProtocol' in plain[1].data).toBe(false)
  })
})
