// @vitest-environment node
// hda-module-appearance-preview.test.ts — single target slot application appearance (no 4-block collage)
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appPreviewOf, functionalModulesOf } from './hda-module-appearance-preview.ts'
import { chainFromSubgraph } from './hda-module-compose.ts'
import { clearModuleSpecs, registerModuleSpec, validateAppearanceModule } from './hda-module-spec.ts'
import { registerNodeAppearance } from './h6-preset-appearance.ts'
import {
  H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE,
  H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE,
  h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import { PRESET_IDS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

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

describe('T03.1 appPreviewOf — single target slot', () => {
  it('1. derives exactly one block for the current HDA hostType, no 4-block collage', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), {
      hostType: 'canonical::conversation::1', appearanceId: 'neutral', autoProvided: true,
    })
    const r = appPreviewOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(r.presetId).toBe('neutral')
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0].type).toBe('canonical::conversation::1')
    expect(r.blocks[0].label).toBe('主对话')
    expect(r.blocks[0].parmInterface).toEqual({ order: ['title', 'empty_text', 'render_mode'] })
    expect(r).not.toHaveProperty('shape')
    expect(r).not.toHaveProperty('skin')
  })

  it('2. accepts presetId as selection alias and keeps the host slot only', () => {
    const chain = chainFromSubgraph(h6ComposerSubgraph(), {
      hostType: 'canonical::composer::1', appearanceId: 'neutral',
    })
    const r = appPreviewOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(true)
    expect(r.presetId).toBe('neutral')
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0].type).toBe('canonical::composer::1')
    expect(r.blocks[0].label).toBe('输入栏')
  })

  it('3. returns empty blocks when no appearance module is selected', () => {
    const chain = chainFromSubgraph(h6ContextSubgraph(), { hostType: 'canonical::context::1' })
    const r = appPreviewOf(chain, [])
    expect(r.ok).toBe(true)
    expect(r.blocks).toEqual([])
  })

  it('4. applies parmInterface order and hidden through applyParmInterfaceLayers', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), {
      hostType: 'canonical::conversation::1', appearanceId: 'custom',
    })
    chain.extra = { ...chain.extra }
    const custom = [{
      id: 'appearance:custom', kind: 'appearance', presetId: 'custom',
      targets: {
        'canonical::conversation::1': {
          label: '自定义对话',
          parmInterface: { order: ['render_mode', 'title'], entries: { empty_text: { hidden: true } } },
        },
      },
    }]
    const r = appPreviewOf(chain, custom)
    expect(r.ok).toBe(true)
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0].label).toBe('自定义对话')
    expect(r.blocks[0].parmInterface).toEqual({ order: ['render_mode', 'title'], entries: { empty_text: { hidden: true } } })
  })

  it('5. invalid chain issue suppresses preview', () => {
    const chain = chainFromSubgraph(h6ConversationSubgraph(), { hostType: 'canonical::conversation::1' })
    chain.issues = ['broken-chain']
    const r = appPreviewOf(chain, H6_APPEARANCE_MODULES)
    expect(r.ok).toBe(false)
    expect(r.issues).toContain('broken-chain')
    expect(r.blocks).toEqual([])
  })

  it('6. invalid appearance module (private token / color / unknown shape) returns issues and no preview', () => {
    const chain = chainFromSubgraph(h6SessionListSubgraph(), {
      hostType: 'canonical::session-list::1', appearanceId: 'bad',
    })
    const bads = [
      { id: 'appearance:bad', presetId: 'bad', style: { color: '#ff0000' } },
      { id: 'appearance:bad', presetId: 'bad', targets: { 'canonical::session-list::1': { shape: 'octagon', label: '坏' } } },
      { id: 'appearance:bad', presetId: 'bad', style: { x: 'var(--private)' } },
    ]
    for (const bad of bads) {
      const r = appPreviewOf(chain, [bad])
      expect(r.ok).toBe(false)
      expect(r.issues.length).toBeGreaterThan(0)
      expect(r.blocks).toEqual([])
    }
  })

  it('7. functionalModulesOf excludes appearance modules', () => {
    registerModuleSpec({ id: 'fn.one', kind: 'function', inputs: [], outputs: [] })
    const all = [...H6_APPEARANCE_MODULES, { id: 'appearance:extra', kind: 'appearance' }, { id: 'fn.one', kind: 'function' }]
    expect(functionalModulesOf(all).map((m) => m.id)).toEqual(['fn.one'])
  })
})

describe('T03.2 中性底子统一外观模块', () => {
  it('8. neutral appearance module is valid and contains no private token or color', () => {
    expect(H6_APPEARANCE_MODULES).toHaveLength(PRESET_IDS.length)
    expect(PRESET_IDS).toEqual(['neutral'])
    for (const mod of H6_APPEARANCE_MODULES) {
      const check = validateAppearanceModule(mod)
      expect(check.issues, `${mod.id}: ${check.issues.join(';')}`).toEqual([])
      expect(mod.kind).toBe('appearance')
    }
  })

  it('9. 4 canonical types × 中性底子 = 4 combos each preview only its own slot', () => {
    let combos = 0
    for (const preset of PRESET_IDS) {
      const mod = H6_APPEARANCE_MODULES.find((m) => m.presetId === preset)!
      for (const [type, , makeSub] of TYPES) {
        combos++
        const chain = chainFromSubgraph(makeSub(), { hostType: type, appearanceId: preset })
        const r = appPreviewOf(chain, H6_APPEARANCE_MODULES)
        expect(r.ok, `${type}@${preset}`).toBe(true)
        expect(r.blocks, `${type}@${preset}`).toHaveLength(1)
        expect(r.blocks[0].type).toBe(type)
        const target = (mod.targets as Record<string, any>)[type]
        expect(r.blocks[0].label).toBe(target.label)
        expect(r.blocks[0].parmInterface).toEqual(target.parmInterface)
      }
    }
    expect(combos).toBe(TYPES.length * PRESET_IDS.length)
  })

  it('10. neutral set exposes the unified copy payload for 4 slots', () => {
    for (const preset of PRESET_IDS) {
      const mod = H6_APPEARANCE_MODULES.find((m) => m.presetId === preset)
      expect(mod).toBeTruthy()
      expect(Object.keys(mod!.targets)).toHaveLength(4)
      expect(mod?.style).toBeTruthy()
    }
  })
})
