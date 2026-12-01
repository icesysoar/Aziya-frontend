import { describe, expect, it } from 'vitest'
import { ICON_ALIAS_MAP, resolveIconAlias } from './node-icon-alias.ts'
import { TYPE_ICON_GLYPHS, catalogGlyph } from './node-icon-catalog.ts'

describe('node-icon-alias', () => {
  it('maps every alias to a known glyph key', () => {
    for (const [old, canonical] of Object.entries(ICON_ALIAS_MAP)) {
      expect((TYPE_ICON_GLYPHS as Record<string, unknown>)[canonical], `alias "${old}" -> "${canonical}"`).toBeDefined()
    }
  })

  it('resolves common old names to canonical keys', () => {
    expect(resolveIconAlias('db')).toBe('data')
    expect(resolveIconAlias('file')).toBe('file-text')
    expect(resolveIconAlias('save-image')).toBe('imageSave')
    expect(resolveIconAlias('container')).toBe('blueprint')
    expect(resolveIconAlias('calendar')).toBe('calendar')
  })

  it('passes unknown keys through unchanged', () => {
    expect(resolveIconAlias('definitely-missing')).toBe('definitely-missing')
    expect(resolveIconAlias('')).toBe('')
    expect(resolveIconAlias(null)).toBe('')
  })

  it('lets catalogGlyph resolve aliases to known glyphs', () => {
    expect(catalogGlyph('db').known).toBe(true)
    expect(catalogGlyph('db').key).toBe('data')
    expect(catalogGlyph('save-image').known).toBe(true)
    expect(catalogGlyph('save-image').key).toBe('imageSave')
    expect(catalogGlyph('definitely-missing').known).toBe(false)
  })
})
