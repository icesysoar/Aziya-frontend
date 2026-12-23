import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ATTRIBUTE_LEVELS,
  readAttribute,
  writeAttribute,
  type AttributeLevel,
  type DataCarrier,
} from './core-data-carrier.ts'
import {
  evalAttributeExpr,
  evalNumericExpr,
  evalParamExpression,
  resolveNodeWidgetValues,
  type AttributeEvalState,
  type AttributeLookup,
} from './core-expr-eval.ts'

function geo(): DataCarrier {
  return { __carrier__: 'aziya.geo.v1', levels: {} }
}

function lookupOf(c: DataCarrier): AttributeLookup {
  return (name, level, element) => readAttribute(c, level, element, name).value
}

describe('X1 属性引用表达式：词法 + 递归下降扩展', () => {
  it('01 基础 @属性名 按 (name, level, element) 查表', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'Cd', [0.2, 0.4, 0.6])
    writeAttribute(c, 'point', 0, 'id', 7)
    expect(() => evalAttributeExpr('@Cd', lookupOf(c))).toThrow(/非数值/)
    expect(evalAttributeExpr('@id', lookupOf(c))).toBe(7)
    expect(evalAttributeExpr('@Cd.r', lookupOf(c))).toBe(0.2)
    expect(evalAttributeExpr('@Cd.g', lookupOf(c))).toBe(0.4)
    expect(evalAttributeExpr('@Cd.b', lookupOf(c))).toBe(0.6)
  })

  it('02 向量分量别名 x/y/z/w、a 与数组下标对应', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'v', [1, 2, 3, 4])
    expect(evalAttributeExpr('@v.x + @v.y + @v.z + @v.w', lookupOf(c))).toBe(10)
    expect(evalAttributeExpr('@v.r + @v.g + @v.b + @v.a', lookupOf(c))).toBe(10)
  })

  it('03 属性引用参与四则混合与括号、一元负号', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'Cd', [3, 5, 7])
    writeAttribute(c, 'point', 0, 'id', 4)
    expect(evalAttributeExpr('@Cd.r * 2 + @id', lookupOf(c))).toBe(10)
    expect(evalAttributeExpr('(@Cd.r + @Cd.g) / @id - -1', lookupOf(c))).toBe(3)
    expect(evalAttributeExpr('-(@Cd.b - @Cd.g) * 2', lookupOf(c))).toBe(-4)
  })

  it('04 默认 point / element 0 与显式 [point:0] 等价', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'mass', 2.5)
    writeAttribute(c, 'point', 1, 'mass', 99)
    writeAttribute(c, 'vertex', 0, 'mass', 11)
    expect(evalAttributeExpr('@mass', lookupOf(c))).toBe(2.5)
    expect(evalAttributeExpr('@mass[point:0]', lookupOf(c))).toBe(2.5)
    expect(evalAttributeExpr('@mass[point]', lookupOf(c))).toBe(2.5)
    expect(evalAttributeExpr('@mass[:0]', lookupOf(c))).toBe(2.5)
    expect(evalAttributeExpr('@mass[point:1]', lookupOf(c))).toBe(99)
  })

  it('05 细盖粗回退：vertex → point → primitive → detail', () => {
    const c = geo()
    writeAttribute(c, 'detail', 0, 'scale', 100)
    writeAttribute(c, 'primitive', 2, 'scale', 20)
    writeAttribute(c, 'point', 5, 'scale', 4)
    expect(evalAttributeExpr('@scale[vertex:5]', lookupOf(c))).toBe(4)
    expect(evalAttributeExpr('@scale[vertex:8]', lookupOf(c))).toBe(100)
    writeAttribute(c, 'vertex', 5, 'scale', 1)
    expect(evalAttributeExpr('@scale[vertex:5]', lookupOf(c))).toBe(1)
    expect(evalAttributeExpr('@scale[detail:0]', lookupOf(c))).toBe(100)
  })

  it('06 topology 映射下 vertex → point / primitive 的回退', () => {
    const c: DataCarrier = {
      __carrier__: 'aziya.geo.v1',
      levels: {
        point: { 11: { P: [7, 0, 0] } },
        primitive: { 3: { seed: 42 } },
        detail: { 0: { base: 5 } },
      },
      topology: { vertexPoint: { 2: 11 }, vertexPrim: { 2: 3 } },
    }
    expect(evalAttributeExpr('@P.x[vertex:2]', lookupOf(c))).toBe(7)
    expect(evalAttributeExpr('@seed[vertex:2]', lookupOf(c))).toBe(42)
    expect(evalAttributeExpr('@base[vertex:2] + 1', lookupOf(c))).toBe(6)
  })

  it('07 显式 level:element 与分量后缀两种顺序均可解析', () => {
    const c = geo()
    writeAttribute(c, 'vertex', 3, 'Cd', [0.1, 0.9, 0])
    expect(evalAttributeExpr('@Cd[vertex:3].g', lookupOf(c))).toBe(0.9)
    expect(evalAttributeExpr('@Cd.g[vertex:3]', lookupOf(c))).toBe(0.9)
    expect(ATTRIBUTE_LEVELS).toEqual(['vertex', 'point', 'primitive', 'detail'])
  })

  it('08 越界元素、负元素、非法层级、detail 非零元素一律判错', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'id', 1)
    const l = lookupOf(c)
    expect(() => evalAttributeExpr('@id[point:-1]', l)).toThrow()
    expect(() => evalAttributeExpr('@id[point:9007199254740992]', l)).toThrow()
    expect(() => evalAttributeExpr('@id[point:1.5]', l)).toThrow()
    expect(() => evalAttributeExpr('@id[bogus:0]', l)).toThrow()
    expect(() => evalAttributeExpr('@id[detail:2]', l)).toThrow()
    expect(() => evalAttributeExpr('@id[point:0:1]', l)).toThrow()
  })

  it('09 非法属性 token 判错，不静默解析', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'id', 1)
    const l = lookupOf(c)
    for (const bad of [
      '@',
      '@1a',
      '@.',
      '@id.',
      '@id.constructor',
      '@id[point:0',
      '@id[]',
      '@id[point:0].r[point:0]',
      '@id + @',
      '@@id',
    ]) {
      expect(() => evalAttributeExpr(bad, l), bad).toThrow()
    }
  })

  it('10 缺失属性与非数值不猜默认值、不静默变 0', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 's', '12')
    writeAttribute(c, 'point', 0, 'n', null)
    writeAttribute(c, 'point', 0, 'Cd', [1, 2])
    const l = lookupOf(c)
    expect(() => evalAttributeExpr('@missing', l)).toThrow(/找不到属性/)
    expect(() => evalAttributeExpr('@missing + 1', l)).toThrow(/找不到属性/)
    expect(() => evalAttributeExpr('@s', l)).toThrow(/非数值/)
    expect(() => evalAttributeExpr('@n', l)).toThrow(/找不到属性|非数值/)
    expect(() => evalAttributeExpr('@Cd', l)).toThrow(/非数值/)
    expect(() => evalAttributeExpr('@Cd.b', l)).toThrow(/分量/)
    expect(() => evalAttributeExpr('@Cd.r', (() => NaN) as AttributeLookup)).toThrow(/非数值|越界或不可用/)
  })

  it('11 非法属性名与宿主标识符判错', () => {
    const c = geo()
    const l = lookupOf(c)
    for (const bad of ['@eval', '@Function', '@constructor', '@window', '@process', '@__proto__']) {
      expect(() => evalAttributeExpr(bad, l), bad).toThrow(/禁止/)
    }
  })

  it('12 表达式循环引用判错（state 共享时重入检出）', () => {
    const c = geo()
    const defs: Record<string, string> = { a: '@b + 1', b: '@a + 1' }
    const state: AttributeEvalState = { visiting: new Set<string>() }
    const lookup: AttributeLookup = (name, level: AttributeLevel, element) => {
      const expr = defs[name]
      if (expr) return evalAttributeExpr(expr, lookup, state)
      return readAttribute(c, level, element, name).value
    }
    expect(() => evalAttributeExpr('@a', lookup, state)).toThrow(/循环引用/)
    defs.b = '5'
    expect(evalAttributeExpr('@a', lookup, state)).toBe(6)
  })

  it('13 老语法不回退：无 attrLookup 时 @ 仍被词法拒绝', () => {
    expect(() => evalNumericExpr('@Cd', () => 0)).toThrow(/非法字符「@」/)
    expect(() => evalNumericExpr('@Cd.r + 1', () => 0)).toThrow(/非法字符「@」/)
    expect(() => evalParamExpression('@Cd.r', { Cd: [1, 2] })).toThrow(/非法字符「@」/)
    const node = { id: 'a', data: { widgetValues: { x: 1 }, expressions: { x: '@Cd' } } }
    expect(() => resolveNodeWidgetValues('a', node, new Map([['a', node]]))).toThrow(/非法字符「@」/)
  })

  it('14 老语法逐例不变：数字/变量/一元/ch()/节点表达式', () => {
    expect(evalNumericExpr('1 + 2 * 3', () => 0)).toBe(7)
    expect(evalNumericExpr('.5 + 2e3', () => 0)).toBe(2000.5)
    expect(evalNumericExpr('-x + y', (n) => (n === 'x' ? 1 : 2))).toBe(1)
    expect(() => evalNumericExpr("ch('a/x')", () => 0)).toThrow(/不支持通道表达式/)
    expect(evalParamExpression('a * 2 + 1', { a: 3 })).toBe(7)
    expect(evalParamExpression("ch('merge/count') * 2", {}, (p) => (p === 'merge/count' ? 4 : NaN))).toBe(8)
    expect(() => evalParamExpression('window', {})).toThrow(/禁止访问/)
    const a = { id: 'a', data: { widgetValues: { x: 10 }, expressions: {} } }
    const b = { id: 'b', data: { widgetValues: { x: 0 }, expressions: { x: "ch('a/x') * 2" } } }
    expect(resolveNodeWidgetValues('b', b, new Map([['a', a], ['b', b]])).x).toBe(20)
  })

  it('15 evalNumericExpr 可选 attrLookup 与变量混算，省略时不新增语法', () => {
    const c = geo()
    writeAttribute(c, 'point', 0, 'Cd', [3, 0, 0])
    writeAttribute(c, 'point', 0, 'id', 5)
    const l = lookupOf(c)
    expect(evalNumericExpr('x + @Cd.r * 2 + @id', () => 1, l)).toBe(12)
    expect(evalNumericExpr('x + 1', () => 1)).toBe(2)
    expect(() => evalNumericExpr('@Cd.r', () => 1)).toThrow(/非法字符「@」/)
  })

  it('16 安全 gadget 字符串全部拒绝', () => {
    const c = geo()
    const l = lookupOf(c)
    for (const bad of [
      "@constructor.constructor('return process')()",
      '@Cd.r.constructor',
      '@window.location',
      "Function('return 1')()",
      'window',
      'document.cookie',
      'process.env',
      'a = 1',
      '@id = 2',
    ]) {
      expect(() => evalAttributeExpr(bad, l), bad).toThrow()
    }
  })

  it('17 源码级安全断言：0 处 eval / new Function / Function / Proxy / 时间变量', () => {
    const src = readFileSync(new URL('./core-expr-eval.ts', import.meta.url), 'utf8')
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    const codeNoStrings = code.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""')
    expect(code).not.toMatch(/\beval\s*\(/)
    expect(code).not.toMatch(/\bnew\s+Function\b/)
    expect(code).not.toMatch(/\bFunction\s*\(/)
    expect(code).not.toMatch(/\bProxy\b/)
    expect(codeNoStrings).not.toMatch(
      /\b(?:Date|performance|setTimeout|setInterval|requestAnimationFrame|globalThis|window|process|time|frame|now|timestamp|tick)\b/i,
    )
  })
})
