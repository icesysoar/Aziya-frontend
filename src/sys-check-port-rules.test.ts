import { describe, expect, it } from 'vitest'
import { portRuleErrors } from './sys-check-port-rules.ts'

// 契约 §11 P4（控件不得当端口）与 P6（输入口必须显式声明 required: true|false）的检查器闸。
describe('契约 §11 端口规则闸（检查器）', () => {
  it('P4：同名同时在 widgets 与 inputs → 判红并指到节点.口', () => {
    const errs = portRuleErrors({
      type: 't.node',
      widgets: { text: {} },
      inputs: { text: { type: 'STRING', required: false } },
    })
    expect(errs.some((e) => e.includes('P4') && e.includes('t.node.text'))).toBe(true)
  })

  it('P6：输入口缺 required 声明判红；写了布尔不判红', () => {
    const missing = portRuleErrors({ type: 't', widgets: {}, inputs: { a: { type: 'STRING' } } })
    expect(missing.some((e) => e.includes('P6') && e.includes('t.inputs.a'))).toBe(true)
    expect(portRuleErrors({ type: 't', widgets: {}, inputs: { a: { type: 'STRING', required: 'yes' } } }).some((e) => e.includes('P6'))).toBe(true)
    expect(
      portRuleErrors({
        type: 't',
        widgets: {},
        inputs: { a: { type: 'STRING', required: true }, b: { type: 'STRING', required: false } },
      }),
    ).toEqual([])
  })

  it('无输入口节点不误伤', () => {
    expect(portRuleErrors({ type: 't', widgets: { n: {} }, inputs: {} })).toEqual([])
  })
})
