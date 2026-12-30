/**
 * core-appearance-control 节点单测：直接 import 包内 executor。
 * 覆盖：merge 语义、非法 JSON 走 ERROR、归一化丢弃未知键。
 */
import { describe, it, expect } from 'vitest'
import { executeAppearanceControl, APPEARANCE_CONTROL_DEF } from '../node-packages/core-appearance-control/index.mjs'

describe('core.appearance.control', () => {
  it('节点定义：IN(DATA) → OUT(DATA)+ERROR(STRING)，默认参数就位', () => {
    expect(APPEARANCE_CONTROL_DEF.type).toBe('core.appearance.control')
    expect(APPEARANCE_CONTROL_DEF.inputs.IN.type).toBe('DATA')
    expect(APPEARANCE_CONTROL_DEF.outputs.OUT.type).toBe('DATA')
    expect(APPEARANCE_CONTROL_DEF.outputs.ERROR.type).toBe('STRING')
    expect(APPEARANCE_CONTROL_DEF.defaults).toMatchObject({ target: 'conversation', operation: 'merge' })
  })

  it('merge：IN 携带 { target, operation, descriptor } 时经归一化输出 { block, descriptor }', () => {
    const res = executeAppearanceControl(
      { IN: { target: 'sidebar', operation: 'merge', descriptor: { tokens: { accent: '#0af' } } } },
      {},
    )
    expect(res.ERROR).toBeUndefined()
    expect(res.OUT).toBeDefined()
    expect(res.OUT!.target).toBe('sidebar')
    expect(res.OUT!.operation).toBe('merge')
    expect(res.OUT!.block).toBe('sidebar')
    expect(res.OUT!.descriptor.tokens.accent).toBe('#0af')
  })

  it('merge 无 IN 时回退节点参数（target/operation/descriptorJson）', () => {
    const res = executeAppearanceControl(
      {},
      { target: 'composer', operation: 'merge', descriptorJson: '{"skin":"compact"}' },
    )
    expect(res.ERROR).toBeUndefined()
    expect(res.OUT!.target).toBe('composer')
    expect(res.OUT!.descriptor.skin).toBe('compact')
  })

  it('非法 JSON 走 ERROR，不出 OUT', () => {
    const res = executeAppearanceControl({}, { descriptorJson: '{not json' })
    expect(res.OUT).toBeUndefined()
    expect(typeof res.ERROR).toBe('string')
    expect(res.ERROR).toContain('JSON')
  })

  it('归一化把未知键丢掉：不认识的字段不出现在 descriptor', () => {
    const res = executeAppearanceControl(
      { IN: { descriptor: { tokens: { accent: '#0af', radius: 'md' }, nonsenseKey: 123, alsoBogus: { x: 1 } } } },
      { operation: 'merge' },
    )
    expect(res.ERROR).toBeUndefined()
    expect(res.OUT!.descriptor.nonsenseKey).toBeUndefined()
    expect(res.OUT!.descriptor.alsoBogus).toBeUndefined()
    expect(res.OUT!.descriptor.tokens.accent).toBe('#0af')
    expect(res.OUT!.descriptor.tokens.radius).toBeUndefined() // 未知 token 键同样被清洗掉
  })

  it('clear：输出空描述符；未知 operation 报错', () => {
    const cleared = executeAppearanceControl({ IN: { operation: 'clear' } }, { target: 'panel' })
    expect(cleared.ERROR).toBeUndefined()
    expect(cleared.OUT!.descriptor).toEqual({})
    expect(cleared.OUT!.target).toBe('panel')

    const bad = executeAppearanceControl({ IN: { operation: 'explode', descriptor: {} } }, {})
    expect(bad.OUT).toBeUndefined()
    expect(bad.ERROR).toContain('explode')
  })
})