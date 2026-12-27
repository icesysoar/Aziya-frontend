// @vitest-environment node
// hda-module-appearance-preview.test.ts — T03 preview derives shape/label/skin/parmInterface
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { previewAppearanceOf, functionalModulesOf } from './hda-module-appearance-preview.ts'
import { chainFromSubgraph } from './hda-module-compose.ts'
import { clearModuleSpecs, registerModuleSpec, validateAppearanceModule } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import {
  H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE,
  H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import {
  h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import { PRESET_IDS, PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

const TYPES = [
  ['canonical::session-list::1', H6_SESSION_LIST_APPEARANCE, h6SessionListSubgraph],
  ['canonical::conversation::1', H6_CONVERSATION_APPEARANCE, h6ConversationSubgraph],
  ['canonical::composer::1', H6_COMPOSER_APPEARANCE, h6ComposerSubgraph],
  ['canonical::context::1', H6_CONTEXT_APPEARANCE, h6ContextSubgraph],
] as const

let disposers: Array<() => void> = []
beforeEach(() => {
  clearModuleSpecs()
  disposers = TYPES.map(([type, appearance]) => registerNodeAppearance(type, appearance))
})
afterEach(() => {
  for (const d of disposers) d()
  clearModuleSpecs()
})

describe('T03.1 previewAppearanceOf', () => {
  it('1. derives shape/label/skin/parmInterface from selected appearance module', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), {
      hostType: 'canonical::conversation::1', appearanceId: 'workbuddy', autoProvided: true,
    })
    const r = previewAppearanceOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(r.shape).toBe('tilted')
    expect(r.label).toBe('WorkBuddy 对话')
    expect(r.skin).toBe('spacious')
    expect(r.parmInterface).toEqual({ order: ['title', 'empty_text', 'render_mode'] })
    expect(r.presetId).toBe('workbuddy')
    expect(r.moduleId).toBe('appearance:workbuddy')
  })

  it('2. accepts presetId as selection alias', () => {
    const chain = chainFromSubgraph(h6ComposerSubgraph(), {
      hostType: 'canonical::composer::1', appearanceId: 'deepseek',
    })
    const r = previewAppearanceOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(true)
    expect(r.shape).toBe('circle')
    expect(r.label).toBe('DeepSeek 输入')
    expect(r.skin).toBe('minimal')
  })

  it('3. falls back to shell appearance when no appearance module is selected', () => {
    const chain = chainFromSubgraph(h6ContextSubgraph(), { hostType: 'canonical::context::1' })
    const r = previewAppearanceOf(chain, [])
    expect(r.ok).toBe(true)
    expect(r.shape).toBe(h6ShellAppearanceOf('canonical::context::1', {})?.shape)
    expect(r.label).toBe('上下文侧栏')
    expect(r.skin).toBe('standard')
  })

  it('4. applies parmInterface order and hidden through applyParmInterfaceLayers', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), {
      hostType: 'canonical::conversation::1', appearanceId: 'custom',
    })
    chain.extra = { ...chain.extra }
    const custom = [{
      id: 'appearance:custom', kind: 'appearance', presetId: 'custom', shape: 'squared',
      label: '自定义对话', skin: 'minimal',
      parmInterface: { order: ['render_mode', 'title'], entries: { empty_text: { hidden: true } } },
    }]
    const r = previewAppearanceOf(chain, custom)
    expect(r.ok).toBe(true)
    expect(r.shape).toBe('squared')
    expect(r.label).toBe('自定义对话')
    expect(r.skin).toBe('minimal')
    expect(r.parmInterface).toEqual({ order: ['render_mode', 'title'], entries: { empty_text: { hidden: true } } })
    expect((r.parms || []).map((p) => p.key)).toEqual(['render_mode', 'title'])
  })

  it('5. invalid chain issue suppresses preview', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), { hostType: 'canonical::conversation::1' })
    chain.issues = ['broken-chain']
    const r = previewAppearanceOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(false)
    expect(r.issues).toContain('broken-chain')
    expect(r.shape).toBeUndefined()
    expect(r.label).toBeUndefined()
    expect(r.parmInterface).toBeUndefined()
  })

  it('6. invalid appearance module (private token / color / unknown shape) returns issues and no preview', () => {
    const chain = chainFromSubgraph(h6SessionListSubgraph(), {
      hostType: 'canonical::session-list::1', appearanceId: 'bad',
    })
    const bads = [
      { id: 'appearance:bad', presetId: 'bad', shape: 'squared', style: { color: '#ff0000' } },
      { id: 'appearance:bad', presetId: 'bad', shape: 'octagon', label: '坏' },
      { id: 'appearance:bad', presetId: 'bad', shape: 'squared', style: { x: 'var(--private)' } },
    ]
    for (const bad of bads) {
      const r = previewAppearanceOf(chain, [bad])
      expect(r.ok).toBe(false)
      expect(r.issues.length).toBeGreaterThan(0)
      expect(r.shape).toBeUndefined()
    }
  })

  it('7. functionalModulesOf excludes appearance modules', () => {
    registerModuleSpec({ id: 'fn.one', kind: 'function', inputs: [], outputs: [] })
    const all = [...H6_APPEARANCE_MODULES, { id: 'appearance:extra', kind: 'appearance' }, { id: 'fn.one', kind: 'function' }]
    expect(functionalModulesOf(all).map((m) => m.id)).toEqual(['fn.one'])
  })
})

describe('T03.2 five unified appearance groups', () => {
  it('8. all 5 appearance modules are valid and contain no private token or color', () => {
    expect(H6_APPEARANCE_MODULES).toHaveLength(5)
    for (const mod of H6_APPEARANCE_MODULES) {
      const check = validateAppearanceModule(mod)
      expect(check.issues, `${mod.id}: ${check.issues.join(';')}`).toEqual([])
      expect(mod.kind).toBe('appearance')
    }
  })

  it('9. 4 canonical types × 5 sets = 20 combos align with shell appearance and skin table', () => {
    let combos = 0
    for (const preset of PRESET_IDS) {
      for (const [type, , makeSub] of TYPES) {
        combos++
        const chain = chainFromSubgraph(makeSub(), { hostType: type, appearanceId: preset })
        const r = previewAppearanceOf(chain, H6_APPEARANCE_MODULES)
        const base = h6ShellAppearanceOf(type, { h6PresetId: preset })
        expect(r.ok, `${type}@${preset}`).toBe(true)
        expect(r.shape, `${type}@${preset}`).toBe(base?.shape)
        expect(r.label, `${type}@${preset}`).toBe(base?.label)
        expect(r.parmInterface, `${type}@${preset}`).toEqual(base?.parmInterface)
        expect(r.skin, `${type}@${preset}`).toBe((PRESET_STYLES as Record<string, { skin: string }>)[preset].skin)
      }
    }
    expect(combos).toBe(20)
  })

  it('10. each set exposes the unified copy payload', () => {
    for (const preset of PRESET_IDS) {
      const mod = H6_APPEARANCE_MODULES.find((m) => m.presetId === preset)
      expect(mod).toBeTruthy()
      expect(mod?.style).toEqual((PRESET_STYLES as Record<string, unknown>)[preset])
      expect(mod?.copy).toEqual((PRESET_STYLES as Record<string, unknown>)[preset])
    }
  })
})
