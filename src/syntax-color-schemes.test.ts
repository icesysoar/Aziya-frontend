import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  SYNTAX_COLOR_KEYS,
  SYNTAX_COLOR_SCHEMES,
  syntaxColor,
  SYNTAX_SCHEME_KEYS,
  applySyntaxScheme,
} from './syntax-color-schemes.ts'

describe('语法配色方案层（Houdini ColorSchemes/*.colors.json 对齐）', () => {
  it('方案键集固定 13 键，与 Houdini 一一对应', () => {
    expect(SYNTAX_COLOR_KEYS).toHaveLength(13)
    expect(SYNTAX_COLOR_KEYS).toContain('ParmSyntaxStringColor')
    expect(SYNTAX_COLOR_KEYS).toContain('ParmSyntaxErrorColor')
  })

  it('内置默认方案齐 13 键，值走壳 token 不写死色', () => {
    const def = SYNTAX_COLOR_SCHEMES['Default']
    expect(Object.keys(def).sort()).toEqual([...SYNTAX_COLOR_KEYS].sort())
    for (const v of Object.values(def)) {
      expect(v).toMatch(/^var\(--an-/) // 只走壳 token
    }
  })

  it('High Contrast / Color_Blind 两个无障碍扩展位存在，且键集与默认完全相同（加方案零结构成本）', () => {
    expect(SYNTAX_SCHEME_KEYS).toContain('High Contrast')
    expect(SYNTAX_SCHEME_KEYS).toContain('Color_Blind')
    for (const name of ['High Contrast', 'Color_Blind']) {
      expect(Object.keys(SYNTAX_COLOR_SCHEMES[name]).sort()).toEqual([...SYNTAX_COLOR_KEYS].sort())
    }
  })

  it('Color_Blind 与默认在语义冲突色上取不同 token（明度可区分，不是复制默认）', () => {
    expect(syntaxColor('Default', 'ParmSyntaxVarColor')).not.toBe(syntaxColor('Color_Blind', 'ParmSyntaxVarColor'))
    expect(syntaxColor('Default', 'ParmSyntaxKeywordColor')).not.toBe(syntaxColor('Color_Blind', 'ParmSyntaxKeywordColor'))
  })

  it('未知方案回落 Default，未知键回落 null', () => {
    expect(syntaxColor('no-such-scheme', 'ParmSyntaxVarColor')).toBe(syntaxColor('Default', 'ParmSyntaxVarColor'))
    expect(syntaxColor('Default', 'no-such-key')).toBeNull()
  })

  it('落地点：applySyntaxScheme 把 13 键写成 --an-syntax-* CSS 变量', () => {
    const written = applySyntaxScheme('Color_Blind', null) // null 根：无 DOM 也返回键清单
    expect(written).toHaveLength(13)
    expect(written).toContain('--an-syntax-string-color')
    expect(written).toContain('--an-syntax-error-color')
  })

  it('接线验收：生产渲染器真消费方案表（色盲开关同步切配色），不是死表', () => {
    const src = fs.readFileSync(path.join(__dirname, 'node-widget-renderers.ts'), 'utf8')
    expect(src).toContain("from './syntax-color-schemes.ts'")
    expect(src).toContain('applySyntaxScheme(')
    expect(src).toContain("'Color_Blind' : 'Default'")
  })
})
