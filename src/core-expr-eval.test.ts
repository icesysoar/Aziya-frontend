import { describe, expect, it } from 'vitest'
import { evalChannelExpr, evalNumericExpr, resolveNodeWidgetValues } from './core-expr-eval.ts'

describe('core-expr-eval', () => {
  it('preserves the legacy numeric expression contract', () => {
    expect(evalNumericExpr('1 + 2 * 3', () => 0)).toBe(7)
    expect(evalNumericExpr('-x + y', (name) => (name === 'x' ? 1 : 2))).toBe(1)
    expect(() => evalNumericExpr('foo(1)', () => 0)).toThrow()
    expect(() => evalNumericExpr("'a'", () => 0)).toThrow()
  })

  it('supports ch() channel references with string paths', () => {
    const readVar = () => 0
    const resolveChannel = (path: string) => {
      if (path === 'a/x') return 10
      if (path === 'b/y') return 4
      throw new Error(`missing ${path}`)
    }
    expect(evalChannelExpr('ch("a/x") + 1', readVar, resolveChannel)).toBe(11)
    expect(evalChannelExpr("ch('b/y') * 2", readVar, resolveChannel)).toBe(8)
    expect(() => evalChannelExpr("ch('missing')", readVar, resolveChannel)).toThrow()
    expect(() => evalChannelExpr('foo("a/x")', readVar, resolveChannel)).toThrow()
    expect(() => evalChannelExpr("'a'", readVar, resolveChannel)).toThrow()
  })

  it('resolves node widget values from data.expressions', () => {
    const a = { id: 'a', data: { widgetValues: { x: 10 }, expressions: {} } }
    const b = { id: 'b', data: { widgetValues: { x: 0 }, expressions: { x: "ch('a/x') * 2" } } }
    const nodeMap = new Map([['a', a], ['b', b]])
    const values = resolveNodeWidgetValues('b', b, nodeMap)
    expect(values.x).toBe(20)
  })

  it('allows self references in ch() by falling back to the raw widget value', () => {
    const a = { id: 'a', data: { widgetValues: { x: 10 }, expressions: { x: "ch('a/x') + 1" } } }
    const nodeMap = new Map([['a', a]])
    const values = resolveNodeWidgetValues('a', a, nodeMap)
    expect(values.x).toBe(11)
  })

  it('throws on circular channel references', () => {
    const a = { id: 'a', data: { widgetValues: { x: 1 }, expressions: { x: "ch('b/x')" } } }
    const b = { id: 'b', data: { widgetValues: { x: 2 }, expressions: { x: "ch('a/x')" } } }
    const nodeMap = new Map([['a', a], ['b', b]])
    expect(() => resolveNodeWidgetValues('a', a, nodeMap)).toThrow('表达式循环引用')
  })

  it('throws when a channel reference targets a missing node or parameter', () => {
    const a = { id: 'a', data: { widgetValues: { x: 1 }, expressions: { x: "ch('missing/x')" } } }
    expect(() => resolveNodeWidgetValues('a', a, new Map([['a', a]]))).toThrow('找不到节点')
    const b = { id: 'b', data: { widgetValues: { x: 1 }, expressions: { x: "ch('a/missing')" } } }
    const aNode = { id: 'a', data: { widgetValues: { x: 1 }, expressions: {} } }
    expect(() => resolveNodeWidgetValues('b', b, new Map([['a', aNode], ['b', b]]))).toThrow('找不到参数')
  })

  it('returns the original widgetValues when there are no expressions', () => {
    const a = { id: 'a', data: { widgetValues: { x: 1 }, expressions: {} } }
    const values = resolveNodeWidgetValues('a', a, new Map([['a', a]]))
    expect(values).toBe(a.data.widgetValues)
  })
})
