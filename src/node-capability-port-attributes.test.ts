// node-capability-port-attributes.test.ts —— D3：端口属性声明随能力包定义一路透传到引擎 getDef。
// 口径：v2 包在节点定义上声明 port_attributes（上游字段表）/ input_attributes（下游消费清单），
// 经 nodeCapability → capabilityToNodeDef 之后必须仍能被 projectNodeInputs 读到；未声明的老节点零变化。
import { describe, expect, it } from 'vitest'
import { capabilityToNodeDef } from './node-capability.ts'
import { nodeCapability } from './shell-package-runtime.ts'
import { projectNodeInputs } from './node-port-attributes.ts'
import type { ShellNodeDefinition, ShellPackageManifest } from './shell-package-runtime.ts'

const manifest = { specVersion: 2, id: 'demo', name: 'demo', version: '1.0.0', entry: 'index.mjs', types: ['demo/up', 'demo/down'], workflows: [] } as unknown as ShellPackageManifest

const upDef = {
  type: 'demo/up', title: '上游', widgets: {},
  port_attributes: { OUT: { color: 'STRING', speed: 'NUMBER' } },
} as unknown as ShellNodeDefinition
const downDef = {
  type: 'demo/down', title: '下游', widgets: {},
  input_attributes: { IN: ['color'] },
} as unknown as ShellNodeDefinition

describe('端口属性声明经能力包定义透传（D3）', () => {
  it('nodeCapability 保留 port_attributes / input_attributes', () => {
    const up = nodeCapability(upDef, manifest) as unknown as Record<string, unknown>
    const down = nodeCapability(downDef, manifest) as unknown as Record<string, unknown>
    expect(up.port_attributes).toEqual({ OUT: { color: 'STRING', speed: 'NUMBER' } })
    expect(down.input_attributes).toEqual({ IN: ['color'] })
  })

  it('capabilityToNodeDef 产出仍带 port_attributes / input_attributes；未声明的不出现这两个键', () => {
    const up = capabilityToNodeDef('demo/up', nodeCapability(upDef, manifest))
    const down = capabilityToNodeDef('demo/down', nodeCapability(downDef, manifest))
    expect(up?.port_attributes).toEqual({ OUT: { color: 'STRING', speed: 'NUMBER' } })
    expect(down?.input_attributes).toEqual({ IN: ['color'] })
    const plainDef = { type: 'demo/plain', title: '普通', widgets: {} } as unknown as ShellNodeDefinition
    const plain = capabilityToNodeDef('demo/plain', nodeCapability(plainDef, manifest)) as Record<string, unknown>
    expect('port_attributes' in plain).toBe(false)
    expect('input_attributes' in plain).toBe(false)
  })

  it('经能力包转换后的 def 喂给 projectNodeInputs，三段 handle 链路按声明投影', () => {
    const defs: Record<string, unknown> = {
      'demo/up': capabilityToNodeDef('demo/up', nodeCapability(upDef, manifest)),
      'demo/down': capabilityToNodeDef('demo/down', nodeCapability(downDef, manifest)),
    }
    const nodeMap = new Map<string, { type?: string; data?: Record<string, unknown> }>([
      ['a', { type: 'demo/up', data: { nodeType: 'demo/up' } }],
      ['b', { type: 'demo/down', data: { nodeType: 'demo/down' } }],
    ])
    const r = projectNodeInputs(
      { IN: { color: 'red', speed: 1 } },
      { id: 'b', type: 'demo/down', data: { nodeType: 'demo/down' } },
      [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'type:OUT:DATA', targetHandle: 'type:IN:JSON' }],
      { nodeMap, getDef: (t: string) => defs[t] ?? null },
    )
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ color: 'red' })
  })
})
