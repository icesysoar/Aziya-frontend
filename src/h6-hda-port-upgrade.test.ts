// @vitest-environment node
// H6 接口定义升级守卫（2027-01-01 会话选中联动）：
// 包升级给 HDA 新增声明输入口（如 canonical 主对话的 SESSION）后，存量容器实例读盘时必须拿到新口，
// 否则「会话列表 OUT → dsh.chat SESSION」这条边连不上，选中联动就进不了 HDA 数据流。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { syncDeclaredSubgraphPorts } from './wf-workflow-storage.ts'

const def = {
  type: 'canonical::conversation::1',
  subgraph: {
    inputs: [
      { id: 'SESSION', name: 'SESSION', label: '会话 ID（选中联动）', type: 'STRING' },
      { id: 'CHAT', name: 'CHAT', label: '对话消息（投影）', type: 'JSON' },
      { id: 'SEND', name: 'SEND', label: '输入栏发送（用户消息）', type: 'JSON' },
    ],
    outputs: [{ id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } }],
  },
}

describe('HDA 定义新增声明口并进存量实例', () => {
  it('实例缺 SESSION 时补在最前、已有声明口与物化口原位保留', () => {
    const sg: any = {
      inputs: [
        { id: 'CHAT', name: 'CHAT', label: '对话消息（投影）', type: 'JSON' },
        { id: 'SEND', name: 'SEND', label: '输入栏发送（用户消息）', type: 'JSON' },
        { id: 'type:SESSION:JSON', name: 'SESSION', type: 'JSON', from: { nodeId: 'in', handle: 'type:INPUT:STRING' } },
      ],
      outputs: [{ id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } }],
    }
    syncDeclaredSubgraphPorts(sg, def)
    expect(sg.inputs.map((p: any) => p.id)).toEqual(['SESSION', 'CHAT', 'SEND', 'type:SESSION:JSON'])
    expect(sg.outputs.map((p: any) => p.id)).toEqual(['OUT'])
    // 新补的声明口不带物化 from 绑定
    expect(sg.inputs[0].from).toBeUndefined()
  })

  it('幂等：再跑一遍不重复长口', () => {
    const sg: any = { inputs: [{ id: 'SESSION', name: 'SESSION', type: 'STRING' }], outputs: [] }
    syncDeclaredSubgraphPorts(sg, def)
    const first = sg.inputs.length
    syncDeclaredSubgraphPorts(sg, def)
    expect(sg.inputs.length).toBe(first)
    expect(sg.inputs.filter((p: any) => p.id === 'SESSION')).toHaveLength(1)
  })

  it('普通容器（定义没有 subgraph 模板 / 未注册类型）一字不动', () => {
    const sg: any = { inputs: [{ id: 'IN', name: 'IN', type: 'STRING' }], outputs: [] }
    syncDeclaredSubgraphPorts(sg, null)
    syncDeclaredSubgraphPorts(sg, { type: 'plain.node' })
    expect(sg.inputs.map((p: any) => p.id)).toEqual(['IN'])
  })

  it('读盘入口 deserializeNodes 调用同步（否则读回又少那一口）', () => {
    const src = fs.readFileSync(path.resolve('src/wf-workflow-storage.ts'), 'utf-8')
    const i = src.indexOf('export function deserializeNodes')
    expect(i).toBeGreaterThan(-1)
    const body = src.slice(i, i + 9000)
    expect(body).toContain('syncDeclaredSubgraphPorts(sg, nodeType)')
  })
})
