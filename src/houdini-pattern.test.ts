import { describe, expect, it } from 'vitest'
import {
  hasHoudiniPatternSyntax,
  houdiniPatternToRegExp,
  matchHoudiniPattern,
  matchPatternList,
  splitPatternTerms,
} from './houdini-pattern.ts'

describe('Houdini 字符串模式（patterns.txt）', () => {
  it('* 任意串 / ? 单字符 / [chars] 字符集', () => {
    expect(matchHoudiniPattern('geo1', 'geo*')).toBe(true)
    expect(matchHoudiniPattern('geo', 'geo*')).toBe(true)
    expect(matchHoudiniPattern('mygeo1', 'geo*')).toBe(false)
    expect(matchHoudiniPattern('geo1', '?eo*')).toBe(true)
    expect(matchHoudiniPattern('eo1', '?eo*')).toBe(false)
    expect(matchHoudiniPattern('geo1', '[gG]eo*')).toBe(true)
    expect(matchHoudiniPattern('Geo1', '[gG]eo*')).toBe(true)
    expect(matchHoudiniPattern('teo1', '[gG]eo*')).toBe(false)
  })

  it('[] 内不支持连字符区间：按字面连字符处理', () => {
    expect(matchHoudiniPattern('a', '[a-z]')).toBe(true)
    expect(matchHoudiniPattern('b', '[a-z]')).toBe(false)
    expect(matchHoudiniPattern('-', '[a-z]')).toBe(true)
    expect(matchHoudiniPattern('z', '[a-z]')).toBe(true)
  })

  it('^pattern 排除；空格分隔多项为并集', () => {
    expect(matchHoudiniPattern('geo1', '^geo1')).toBe(false)
    expect(matchHoudiniPattern('geo2', '^geo1')).toBe(true)
    expect(matchHoudiniPattern('geo1', '* ^geo1')).toBe(false)
    expect(matchHoudiniPattern('geo2', '* ^geo1')).toBe(true)
    expect(matchHoudiniPattern('sphere2', 'box* sphere*')).toBe(true)
    expect(matchHoudiniPattern('grid1', 'box* sphere*')).toBe(false)
    expect(splitPatternTerms('box* ^box1 sphere*')).toEqual({ positive: ['box*', 'sphere*'], negative: ['box1'] })
    expect(matchPatternList('geo1', ['box*', 'geo*'])).toBe(true)
  })

  it('空模式恒真 / 大小写选项 / 注释：坏模式不误伤', () => {
    expect(matchHoudiniPattern('anything', '')).toBe(true)
    expect(matchHoudiniPattern('Geo1', 'geo*')).toBe(false)
    expect(matchHoudiniPattern('Geo1', 'geo*', { caseSensitive: false })).toBe(true)
    expect(houdiniPatternToRegExp('geo* ^geo1').test('geo2')).toBe(true)
    expect(houdiniPatternToRegExp('geo* ^geo1').test('geo1')).toBe(false)
    expect(hasHoudiniPatternSyntax('geo*')).toBe(true)
    expect(hasHoudiniPatternSyntax('geo1')).toBe(false)
  })
})
