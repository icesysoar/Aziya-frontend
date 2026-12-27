// @vitest-environment node
// hda-module-spec.test.ts — T01 module registry, signature matching, appearance validation
import { afterEach, describe, expect, it } from 'vitest'
import {
  availableModulesOf,
  clearModuleSpecs,
  listModuleSpecs,
  moduleSignatureMatches,
  moduleSpecOf,
  normalizeModulePorts,
  portTypeCompatible,
  registerModuleSpec,
  validateAppearanceModule,
  type ModuleSpec,
} from './hda-module-spec.ts'
import { checkCompatible } from './node-port-types.ts'

const fn = (id: string, over: Partial<ModuleSpec> = {}): ModuleSpec => ({
  id,
  kind: 'function',
  title: id,
  inputs: [{ name: 'INPUT', type: 'STRING', required: false }],
  outputs: [{ name: 'OUT', type: 'STRING' }],
  ...over,
})

afterEach(() => clearModuleSpecs())

describe('T01.1 module spec registry', () => {
  it('1. register / lookup / dispose / clear归零', () => {
    const dispose = registerModuleSpec(fn('m.a'))
    expect(moduleSpecOf('m.a')?.id).toBe('m.a')
    dispose()
    expect(moduleSpecOf('m.a')).toBeNull()
    registerModuleSpec('m.b', fn('m.b'))
    expect(listModuleSpecs().map((s) => s.id)).toEqual(['m.b'])
    clearModuleSpecs()
    expect(listModuleSpecs()).toEqual([])
  })

  it('2. duplicate id is rejected and invalid input throws', () => {
    registerModuleSpec(fn('m.dup'))
    expect(() => registerModuleSpec(fn('m.dup'))).toThrow(/重复登记/)
    expect(() => registerModuleSpec(fn(''))).toThrow()
  })
})

describe('T01.2 signature matching', () => {
  it('3. exact type match passes', () => {
    const r = moduleSignatureMatches({ name: 'A', type: 'STRING' } as never, { name: 'B', type: 'STRING' } as never)
    expect(r).toEqual({ ok: true, reasons: [] })
  })

  it('4. castTo match follows checkCompatible exactly', () => {
    expect(checkCompatible('Expression', 'STRING')).toBe(true)
    expect(portTypeCompatible('Expression', 'STRING')).toBe(true)
    expect(portTypeCompatible('STRING', 'Expression')).toBe(false)
    expect(checkCompatible('STRING', 'Expression')).toBe(false)
    const r = moduleSignatureMatches(fn('m.cast', {
      inputs: [{ name: 'IN', type: 'STRING', required: true }],
    }), { outputs: [{ name: 'OUT', type: 'Expression' }] })
    expect(r.ok).toBe(true)
  })

  it('5. unknown port type is rejected by validPorts', () => {
    const r = moduleSignatureMatches(fn('m.bad', {
      inputs: [{ name: 'IN', type: 'NOT_A_PORT', required: false }],
    }), {})
    expect(r.ok).toBe(false)
    expect(r.reasons.join(';')).toContain('unknown-port-type:IN:NOT_A_PORT')
  })

  it('6. wildcard ANY / * accepts any known type', () => {
    expect(portTypeCompatible('*', 'JSON')).toBe(true)
    expect(portTypeCompatible('JSON', 'ANY')).toBe(true)
    expect(portTypeCompatible('Expression', 'NUMBER')).toBe(false)
    const r = moduleSignatureMatches(fn('m.any', {
      inputs: [{ name: 'IN', type: 'JSON', required: true }],
    }), { outputs: [{ name: 'OUT', type: 'ANY' }] })
    expect(r.ok).toBe(true)
  })

  it('7. required input must have compatible upstream output', () => {
    const spec = fn('m.req', { inputs: [{ name: 'IN', type: 'NUMBER', required: true }] })
    expect(moduleSignatureMatches(spec, { outputs: [{ name: 'OUT', type: 'STRING' }] }).reasons)
      .toContain('required-input-unmatched:IN:NUMBER')
    expect(moduleSignatureMatches(spec, { outputs: [{ name: 'OUT', type: 'NUMBER' }] }).ok).toBe(true)
  })

  it('8. max_inputs exceeded is rejected; multiple cardinality is unlimited', () => {
    const one = fn('m.one', { inputs: [{ name: 'IN', type: 'STRING', required: false, maxInputs: 1 }] })
    const many = fn('m.many', { inputs: [{ name: 'IN', type: 'STRING', required: false, cardinality: 'multiple' }] })
    expect(moduleSignatureMatches(one, { incoming: { IN: 2 } }).reasons).toContain('max-inputs-exceeded:IN')
    expect(moduleSignatureMatches(many, { incoming: { IN: 20 } }).ok).toBe(true)
  })

  it('9. object port maps normalize with names and max_inputs alias', () => {
    const ports = normalizeModulePorts({ DATA: { type: 'STRING', required: true, max_inputs: 3 } }, 'input')
    expect(ports).toEqual([{ name: 'DATA', type: 'STRING', required: true, maxInputs: 3 }])
  })

  it('10. availableModulesOf partitions usable / rejected with reasons', () => {
    const good = fn('m.good')
    const unknown = fn('m.unknown', { outputs: [{ name: 'OUT', type: 'NOPE' }] })
    const req = fn('m.req', { inputs: [{ name: 'IN', type: 'NUMBER', required: true }] })
    const r = availableModulesOf([good, unknown, req], { outputs: [{ name: 'OUT', type: 'STRING' }] })
    expect(r.usable.map((m) => m.id)).toEqual(['m.good'])
    expect(r.rejected.map((m) => m.id)).toEqual(['m.unknown', 'm.req'])
    expect(r.reasons['m.unknown']?.[0]).toContain('unknown-port-type')
    expect(r.reasons['m.req']?.[0]).toContain('required-input-unmatched')
  })

  it('11. availableModulesOf without explicit list reads registry and skips appearance modules', () => {
    registerModuleSpec(fn('m.one'))
    registerModuleSpec({ id: 'appearance:x', kind: 'appearance', presetId: 'x', shape: 'squared' })
    const r = availableModulesOf({ outputs: [{ name: 'OUT', type: 'STRING' }] })
    expect(r.usable.map((m) => m.id)).toEqual(['m.one'])
  })
})

describe('T01.3 appearance module validation', () => {
  it('12. valid appearance module passes GREEN', () => {
    expect(validateAppearanceModule({
      id: 'appearance:ok', kind: 'appearance', presetId: 'ok', skin: 'standard',
      shape: 'squared', label: '外观', targets: { 'demo.type': { shape: 'circle', label: '演示' } },
      parmInterface: { order: ['a', 'b'] }, style: { badge: 'OK' },
    })).toEqual({ ok: true, issues: [], errors: [] })
  })

  it('13. RED: private token in string or key', () => {
    const r1 = validateAppearanceModule({ id: 'a', style: { color2: 'var(--my-private)' } })
    expect(r1.ok).toBe(false)
    expect(r1.issues.join(';')).toContain('private-token')
    const r2 = validateAppearanceModule({ id: 'a', tokens: { '--private': 'x' } })
    expect(r2.ok).toBe(false)
  })

  it('14. RED: hex / rgb color values are rejected', () => {
    const hex = validateAppearanceModule({ id: 'a', style: { badge: '#ff00aa' } })
    expect(hex.issues.join(';')).toContain('color-value')
    const rgb = validateAppearanceModule({ id: 'a', label: 'rgb(1,2,3)' })
    expect(rgb.ok).toBe(false)
    const colorKey = validateAppearanceModule({ id: 'a', targets: { x: { color: 'red' } } })
    expect(colorKey.issues.join(';')).toContain('color-value')
  })

  it('15. RED: unknown shape is rejected', () => {
    const r = validateAppearanceModule({ id: 'a', shape: 'not-a-shape' })
    expect(r.ok).toBe(false)
    expect(r.issues.join(';')).toContain('unknown-shape:shape:not-a-shape')
    const nested = validateAppearanceModule({ id: 'a', targets: { t: { shape: 'octagon' } } })
    expect(nested.issues.join(';')).toContain('unknown-shape:targets.t.shape:octagon')
  })

  it('16. RED: instance-level overrides beyond hidden are rejected', () => {
    const r1 = validateAppearanceModule({ id: 'a', instanceParmInterface: { order: ['x'] } })
    expect(r1.ok).toBe(false)
    expect(r1.issues.join(';')).toContain('instance-override:instanceParmInterface:order')
    const r2 = validateAppearanceModule({ id: 'a', instanceOverrides: { x: { label: '改名' } } })
    expect(r2.issues.join(';')).toContain('instance-override:instanceOverrides')
    const r3 = validateAppearanceModule({ id: 'a', instanceParmInterface: { entries: { x: { label: '改名' } } } })
    expect(r3.issues.join(';')).toContain('instance-override:instanceParmInterface:entries.x.label')
  })

  it('17. GREEN: instance-level hidden-only override and BEM-like labels pass', () => {
    expect(validateAppearanceModule({
      id: 'a', instanceParmInterface: { entries: { x: { hidden: true } } },
      style: { className: 'block--mod', badge: 'OK' },
    }).ok).toBe(true)
  })
})
