import { describe, expect, it } from 'vitest'
import { NODE_COLOR_MAP, HOUDINI_COLOR_THEMES, nodeColorOf } from './node-color-map.ts'

describe('node-color-map', () => {
  it('Houdini 两档原文镜像：default=211 条、nocolors=空档（无 * 全局默认色）', () => {
    expect(HOUDINI_COLOR_THEMES.default.name).toBe('Default Theme')
    expect(HOUDINI_COLOR_THEMES.default.data).toBe(NODE_COLOR_MAP)
    expect(Object.keys(HOUDINI_COLOR_THEMES.default.data).length).toBe(211)
    expect(HOUDINI_COLOR_THEMES.nocolors).toEqual({ name: 'No Colors Theme', data: {} })
    // 原文没有全局默认色档 —— 未命中类型不染色，交给 CSS 中性灰
    expect(Object.keys(NODE_COLOR_MAP)).not.toContain('*')
  })

  it('contains the 211 Houdini default.nodecolors entries', () => {
    expect(Object.keys(NODE_COLOR_MAP).length).toBe(211)
  })

  it('keeps every value as a clamped [r, g, b] tuple in 0..1', () => {
    for (const [key, color] of Object.entries(NODE_COLOR_MAP)) {
      expect(color).toEqual(expect.arrayContaining([
        expect.any(Number), expect.any(Number), expect.any(Number),
      ]))
      expect(color).toHaveLength(3)
      for (const v of color) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
        expect(Number.isFinite(v)).toBe(true)
      }
    }
  })

  it('clamps the out-of-bounds Houdini values', () => {
    expect(NODE_COLOR_MAP['Object/envlight']).toEqual([0.7, 0.84, 1])
  })

  it('resolves exact type names to an rgb() string', () => {
    const color = nodeColorOf('Sop/switch')
    expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/)
  })

  it('resolves wildcard entries through nodeColorOf', () => {
    expect(nodeColorOf('Sop/matnet')).toBe(nodeColorOf('*/matnet'))
    expect(nodeColorOf('Sop/matnet')).not.toBeNull()
  })

  it('returns null for unknown types', () => {
    expect(nodeColorOf('Sop/does-not-exist')).toBeNull()
    expect(nodeColorOf('')).toBeNull()
    expect(nodeColorOf('no-slash')).toBeNull()
  })
})
