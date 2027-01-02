// node-container-iface-ports.test.ts — 容器实例接口段 → 自动化三段把手的守卫
import { describe, expect, it } from 'vitest'
import { containerIfaceHandles } from './node-container-iface-ports.ts'

describe('containerIfaceHandles', () => {
  it('1. data.subgraph.inputs 的接口口映射为 type:NAME:TYPE 三段把手', () => {
    const node = {
      data: {
        subgraph: {
          inputs: [{ id: 'SESSIONS', name: 'SESSIONS', label: '会话列表', type: 'JSON' }],
          outputs: [{ id: 'OUT', name: 'OUT', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } }],
        },
      },
    }
    expect(containerIfaceHandles(node, 'inputs')).toEqual(['type:SESSIONS:JSON'])
    expect(containerIfaceHandles(node, 'outputs')).toEqual(['type:OUT:STRING'])
  })

  it('2. 缺 name 用 id 兜底；缺 type 回 JSON；普通节点（无 subgraph）返回空', () => {
    expect(containerIfaceHandles({ data: { subgraph: { inputs: [{ id: 'CHAT' }] } } }, 'inputs')).toEqual(['type:CHAT:JSON'])
    expect(containerIfaceHandles({ data: {} }, 'inputs')).toEqual([])
    expect(containerIfaceHandles(null, 'outputs')).toEqual([])
  })

  it('3. 非数组/坏条目不炸，重复口去重', () => {
    const node = { data: { subgraph: { inputs: [null, 'x', { name: 'A', type: 'JSON' }, { name: 'A', type: 'JSON' }] } } }
    expect(containerIfaceHandles(node, 'inputs')).toEqual(['type:A:JSON'])
  })
})
