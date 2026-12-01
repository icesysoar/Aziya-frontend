import { describe, expect, it } from 'vitest'
import { FLAG_FAMILIES, flagFamilyKeys, flagFamilyOf } from './node-flag-family.ts'

describe('node-flag-family', () => {
  it('contains all 20 Houdini flag families', () => {
    expect(Object.keys(FLAG_FAMILIES).length).toBe(20)
    expect(flagFamilyKeys().length).toBe(20)
  })

  it('keeps every slot with a flag, color and icon', () => {
    for (const [name, family] of Object.entries(FLAG_FAMILIES)) {
      for (const slot of family.slots) {
        expect(slot.slot).toBeGreaterThanOrEqual(0)
        expect(slot.flag).toBeTruthy()
        expect(slot.color).toBeTruthy()
        expect(slot.icon).toBeTruthy()
      }
    }
  })

  it('exposes the SOP four-slot layout', () => {
    const sop = flagFamilyOf('sop')
    expect(sop).toBeDefined()
    expect(sop?.nodetype).toBe('sop')
    expect(sop?.slots.map((s) => s.slot)).toEqual([0, 1, 2, 3])
    expect(sop?.slots.map((s) => s.flag)).toEqual(['b', 'l', 't', 'd'])
  })

  it('returns undefined for unknown families', () => {
    expect(flagFamilyOf('not-a-family')).toBeUndefined()
  })
})
