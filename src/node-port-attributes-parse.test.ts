import { describe, expect, it } from 'vitest'
import { projectNodeInputs } from './node-port-attributes.ts'

const defs: Record<string, unknown> = {
  up: { port_attributes: { OUT: { speed: 'NUMBER' } } },
  down: { input_attributes: { IN: ['speed'] } },
}

function runProjection(targetHandle: string | undefined, sourceHandle: string | undefined, inputKey = 'IN', defsOverride: Record<string, unknown> = defs) {
  const nodeMap = new Map<string, { type?: string }>([
    ['up', { type: 'up' }],
    ['down', { type: 'down' }],
  ])
  return projectNodeInputs(
    { [inputKey]: { speed: 2.5, extra: 1 } },
    { id: 'down', type: 'down', data: { nodeType: 'down' } },
    [{ id: 'e', source: 'up', target: 'down', sourceHandle, targetHandle }],
    { nodeMap, getDef: (t) => defsOverride[t] ?? null },
  )
}

describe('端口属性请求统一过 parsePortName（D3）', () => {
  it('新格式 type:IN:DATA / type:OUT:DATA 把手：投影按端口名命中', () => {
    const r = runProjection('type:IN:DATA', 'type:OUT:DATA')
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ speed: 2.5 })
  })

  it('widget: 前缀把手：取冒号前端口名', () => {
    const r = runProjection('widget:IN:DATA', 'widget:OUT:DATA')
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ speed: 2.5 })
  })

  it('旧格式 type:DATA 把手：取类型段为端口名，按 DATA 端口命中', () => {
    const defs2 = {
      up: { port_attributes: { DATA: { speed: 'NUMBER' } } },
      down: { input_attributes: { DATA: ['speed'] } },
    }
    const r = runProjection('type:DATA', 'type:DATA', 'DATA', defs2)
    expect(r.errors).toEqual([])
    expect(r.inputs.DATA).toEqual({ speed: 2.5 })
  })

  it('裸端口名把手：原样命中（老行为不回归）', () => {
    const r = runProjection('IN', 'OUT')
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ speed: 2.5 })
  })
})
