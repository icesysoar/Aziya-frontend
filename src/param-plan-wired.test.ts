import { describe, expect, it } from 'vitest'
import { planParamRows } from './node-param-plan.ts'

/* 候选 5 seam：接线态（wired）作为规划的入参，禁用判定从面板搬进规划口，可独立测试。 */

const def = {
  input_order: { required: [], optional: ['seed', 'note'] },
  input: { required: {}, optional: { seed: ['INT', { widget_type: 'INT' }], note: ['STRING', { widget_type: 'STRING' }] } },
}

describe('参数规划纳入接线态', () => {
  it('传 wiredKeys 时，被接线的行禁用，其余不禁用', () => {
    const rows = planParamRows(def, {}, { wiredKeys: ['seed'] })
    expect(rows.find((r) => r.key === 'seed')?.props.disabled).toBe(true)
    expect(rows.find((r) => r.key === 'note')?.props.disabled).toBe(false)
  })

  it('不传 wiredKeys 时全部可填（兼容旧调用）', () => {
    const rows = planParamRows(def)
    expect(rows.every((r) => r.props.disabled === false)).toBe(true)
  })

  it('wiredKeys 与 isDisabled 同时给时，wiredKeys 优先（单一口径）', () => {
    const rows = planParamRows(def, {}, { wiredKeys: ['seed'], isDisabled: () => true })
    expect(rows.find((r) => r.key === 'seed')?.props.disabled).toBe(true)
    expect(rows.find((r) => r.key === 'note')?.props.disabled).toBe(false)
  })
})
