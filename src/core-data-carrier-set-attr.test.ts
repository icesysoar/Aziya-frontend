import { describe, expect, it } from 'vitest'
import { asCarrier, readAttribute, setPrimitive, writeAttribute, type DataCarrier } from './core-data-carrier.ts'

describe('set 原语接 @attr（D2 读侧接线）', () => {
  it('expression 含 @属性 时从载体读值写入新属性', () => {
    const c = asCarrier([1, 2])
    if (!c) throw new Error('asCarrier 失败')
    writeAttribute(c, 'point', 0, 'mass', 2.5)
    const out = setPrimitive(c, { level: 'point', element: 1, name: 'mass2', expression: '@mass' })
    expect(readAttribute(out, 'point', 1, 'mass2')).toEqual({ value: 2.5, foundAt: 'point' })
    expect(readAttribute(c, 'point', 1, 'mass2')).toEqual({ value: undefined, foundAt: null })
  })

  it('@属性 参与算术：@mass * 2', () => {
    const c = asCarrier([1])
    if (!c) throw new Error('asCarrier 失败')
    writeAttribute(c, 'point', 0, 'mass', 3)
    const out = setPrimitive(c, { level: 'point', element: 0, name: 'doubled', expression: '@mass * 2' })
    expect(readAttribute(out, 'point', 0, 'doubled')).toEqual({ value: 6, foundAt: 'point' })
  })

  it('无 @ 的表达式仍走 evalParamExpression（老行为不回归）', () => {
    const c = asCarrier([1])
    if (!c) throw new Error('asCarrier 失败')
    const out = setPrimitive(c, { level: 'point', element: 0, name: 'x', expression: '1 + 2' })
    expect(readAttribute(out, 'point', 0, 'x')).toEqual({ value: 3, foundAt: 'point' })
  })
})
