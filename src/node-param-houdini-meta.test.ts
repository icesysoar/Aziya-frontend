// @vitest-environment node
// 参数元数据对齐 Houdini 原生词：hint / disablewhen / bind。
// 失败先行：这三个字段当前 node-param-plan 不认，测试应红。
import { describe, expect, it } from 'vitest'
import { planParamRows, isParamDisabled, isParamVisible } from './node-param-plan.ts'

function defOf(input: any, order: any) {
  return { name: 'trial', input_order: order, input }
}

describe('Houdini 参数元数据：hint / disablewhen / bind', () => {
  it('hint 作为 help 的 Houdini 原生词：无 help 时落到行上的 help', () => {
    const d = defOf(
      { required: {}, optional: { speed: ['FLOAT', { widget_type: 'FLOAT', hint: '移动速度' }] } },
      { required: [], optional: ['speed'] },
    )
    const row = planParamRows(d, {})[0]
    expect(row.help).toBe('移动速度')
  })

  it('help 优先于 hint：两者都在时用 help，不覆盖', () => {
    const d = defOf(
      { required: {}, optional: { speed: ['FLOAT', { widget_type: 'FLOAT', hint: '英文 hint', help: '中文帮助' }] } },
      { required: [], optional: ['speed'] },
    )
    expect(planParamRows(d, {})[0].help).toBe('中文帮助')
  })

  it('disablewhen 命中 → 参数禁用（props.disabled=true），但仍显示（visible 不受影响）', () => {
    const d = defOf(
      {
        required: {},
        optional: {
          mode: [['A', 'B'], { widget_type: 'COMBO' }],
          adv: ['INT', { widget_type: 'INT', disablewhen: [{ key: 'mode', equals: 'B' }] }],
        },
      },
      { required: [], optional: ['mode', 'adv'] },
    )
    const rowsB = planParamRows(d, { mode: 'B' })
    const advB = rowsB.find((r) => r.key === 'adv')!
    expect(advB.visible).toBe(true)
    expect(advB.props.disabled).toBe(true)
    const rowsA = planParamRows(d, { mode: 'A' })
    const advA = rowsA.find((r) => r.key === 'adv')!
    expect(advA.props.disabled).toBe(false)
  })

  it('disablewhen 多条件 AND；isParamDisabled 单独可用', () => {
    const rule = [{ key: 'a', equals: 1 }, { key: 'b', equals: 'x' }]
    expect(isParamDisabled(rule, { a: 1, b: 'x' })).toBe(true)
    expect(isParamDisabled(rule, { a: 1, b: 'y' })).toBe(false)
    expect(isParamDisabled(undefined, {})).toBe(false)
    expect(isParamDisabled({ key: 'a', equals: 0 }, { a: 0 })).toBe(true)
    expect(isParamDisabled({ key: 'a', equals: 0 }, { a: '0' })).toBe(false) // 严格相等
  })

  it('disablewhen 与 wiredKeys 叠加：任一命中即禁用', () => {
    const d = defOf(
      { required: {}, optional: { adv: ['INT', { widget_type: 'INT', disablewhen: [{ key: 'mode', equals: 'B' }] }] } },
      { required: [], optional: ['adv'] },
    )
    const rows = planParamRows(d, { mode: 'A' }, { wiredKeys: ['adv'] })
    expect(rows[0].props.disabled).toBe(true)
  })

  it('bind 作为行字段透传，不混进控件 props', () => {
    const d = defOf(
      { required: {}, optional: { tx: ['FLOAT', { widget_type: 'FLOAT', bind: 'node.tx' }] } },
      { required: [], optional: ['tx'] },
    )
    const row = planParamRows(d, {})[0]
    expect((row as any).bind).toBe('node.tx')
    expect('bind' in row.props).toBe(false)
  })

  it('三个 Houdini 原生词都不污染控件 props', () => {
    const d = defOf(
      { required: {}, optional: { adv: ['INT', { widget_type: 'INT', hint: 'h', disablewhen: [{ key: 'x', equals: 1 }], bind: 'p' }] } },
      { required: [], optional: ['adv'] },
    )
    const props = planParamRows(d, { x: 1 })[0].props
    expect('hint' in props).toBe(false)
    expect('disablewhen' in props).toBe(false)
    expect('bind' in props).toBe(false)
  })
})
