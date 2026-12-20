import { describe, expect, it } from 'vitest'
import { capabilityToNodeDef } from './node-capability.ts'
import { checkRequiredInputs, requiredPortMissing, wireAudit } from './node-port-types.ts'

// 契约 §11 P6：数据输入口显式写 required: true（必连）后，
// 没连线必须被执行闸拦下、画布标红、载入体检播报；required: false 的端口不拦。
function demoDef(required: boolean | undefined, type = 'x.port-required') {
  const capability = {
    type,
    canvas: {
      title: 'Demo',
      widgets: {},
      ports: { input: { data: { type: 'STRING', required } }, output: {} },
    },
    data: { defaults: {} },
  }
  return capabilityToNodeDef(type, capability as never) as any
}

describe('§11 P6 端口必连声明：执行闸 / 红点 / 载入体检', () => {
  it('required:true 的端口没连线时 checkRequiredInputs 拦下；连线后放行', () => {
    const def = demoDef(true)
    expect(checkRequiredInputs(def, {})).toContain('data')
    expect(checkRequiredInputs(def, { data: 'x' })).toEqual([])
  })

  it('required:false 的端口没连线不拦', () => {
    const def = demoDef(false)
    expect(checkRequiredInputs(def, {})).toEqual([])
  })

  it('required:true 的端口缺线时 requiredPortMissing=true，连线后 false', () => {
    const def = demoDef(true)
    expect(requiredPortMissing(def, 'data', 0)).toBe(true)
    expect(requiredPortMissing(def, 'data', 1)).toBe(false)
  })

  it('wireAudit 报出必连未接线；接线后不报', () => {
    const def = demoDef(true)
    const getNodeDef = (t: string) => (t === 'x.port-required' ? def : null)
    const unwired = wireAudit([{ id: 'n1', type: 'x.port-required' }], [], getNodeDef)
    expect(unwired.issues.some((i: any) => i.port === 'data')).toBe(true)
    const wired = wireAudit(
      [{ id: 'n1', type: 'x.port-required' }],
      [{ id: 'e1', source: 's', target: 'n1', targetHandle: 'type:data:STRING' }],
      getNodeDef,
    )
    expect(wired.issues.some((i: any) => i.port === 'data')).toBe(false)
  })

  it('nodeCapability 不丢端口上的 required 声明', async () => {
    const { nodeCapability } = await import('./shell-package-runtime.ts')
    const cap = nodeCapability(
      { type: 'x.t', title: 'T', widgets: {}, inputs: { a: { type: 'STRING', required: true } } } as any,
      { id: 'demo', description: 'd' } as any,
    )
    expect((cap as any).canvas.ports.input.a.required).toBe(true)
  })
})
