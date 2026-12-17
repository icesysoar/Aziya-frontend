import { describe, expect, it } from 'vitest'
import { capabilityToNodeDef } from './node-capability.ts'
import { validateNodeDefs } from './node-def-schema.ts'

/**
 * 防复发：能力包 widget 首元用 contract §13 的合法词（`text`/`string`/`select`…）时，
 * 合成的 input_port_types 必须落成合法端口类型，不能把 widget 词原样塞进端口表。
 */
describe('能力包 widget 词 → 端口类型', () => {
  it('Trae 面板常见的 text/string/select/number/toggle 不再触发 K1 非法端口告警', () => {
    const capability = {
      type: 'x.demo',
      canvas: {
        title: 'Demo',
        description: '用于校验 widget 词到端口类型的映射',
        widgets: {
          panel_title: ['text', { default: 'Demo', label: '面板标题' }],
          cwd: ['string', { default: '', label: '工作区路径' }],
          mode: ['select', { default: 'workspace', options: [{ label: '工作区', value: 'workspace' }] }],
          limit: ['number', { default: 20, label: '最大轮次' }],
          readOnly: ['toggle', { default: false, label: '只读' }],
        },
      },
      data: { defaults: {} },
    }
    const def = capabilityToNodeDef('x.demo', capability as never)
    expect(def).not.toBeNull()
    expect((def as Record<string, unknown>).input_port_types).toMatchObject({
      panel_title: 'STRING',
      cwd: 'STRING',
      mode: 'STRING',
      limit: 'NUMBER',
      readOnly: 'BOOLEAN',
    })
    const report = validateNodeDefs({ 'x.demo': def } as never)
    expect(report.valid).toBe(true)
    expect(report.errors).toEqual([])
  })

  it('未知 widget 词仍原样保留，不让 spelling 错误被悄悄放过', () => {
    const capability = {
      type: 'x.unknown',
      canvas: { title: 'Demo', widgets: { mystery: ['banana', {}] } },
      data: { defaults: {} },
    }
    const def = capabilityToNodeDef('x.unknown', capability as never) as Record<string, unknown>
    expect((def.input_port_types as Record<string, string>).mystery).toBe('banana')
  })
})
