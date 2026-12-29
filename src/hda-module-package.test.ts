// @vitest-environment node
// hda-module-package.test.ts — T07 package module table registration and five-set parity
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearModuleSpecs, listModuleSpecs, moduleSpecOf, validateAppearanceModule,
} from './hda-module-spec.ts'
import { chainFromSubgraph, composeSubgraph } from './hda-module-compose.ts'
import { appPreviewOf } from './hda-module-appearance-preview.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { H6_MODULE_SPECS } from '../node-packages/h6-canonical-nodes/modules.mjs'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import { PRESET_IDS, PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'
import {
  H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE,
  H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE,
  h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { H6_ATOM_DEFS, H6_ATOM_TYPES } from '../node-packages/h6-canonical-nodes/atoms.mjs'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))

const TYPES = [
  ['canonical::session-list::1', H6_SESSION_LIST_APPEARANCE, h6SessionListSubgraph],
  ['canonical::conversation::1', H6_CONVERSATION_APPEARANCE, h6ConversationSubgraph],
  ['canonical::composer::1', H6_COMPOSER_APPEARANCE, h6ComposerSubgraph],
  ['canonical::context::1', H6_CONTEXT_APPEARANCE, h6ContextSubgraph],
] as const

beforeEach(() => clearModuleSpecs())
afterEach(() => {
  try { unregisterShellPackage(MANIFEST.id) } catch { /* not registered */ }
  clearModuleSpecs()
})

describe('T07 package module tables', () => {
  it('1. package register publishes 9 functional modules and 1 appearance module, unload clears them', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerCanonical })
    const specs = listModuleSpecs()
    expect(specs.filter((s) => (s as any).kind === 'function')).toHaveLength(9)
    // 五套历史预设已收拢为中性底子单模块（appearance:neutral）
    expect(specs.filter((s) => (s as any).kind === 'appearance')).toHaveLength(1)
    expect(moduleSpecOf('core.input.collect')?.kind).toBe('function')
    expect(moduleSpecOf('appearance:neutral')?.presetId).toBe('neutral')
    unregisterShellPackage(MANIFEST.id)
    expect(listModuleSpecs()).toEqual([])
  })

  it('2. 9 functional modules reuse atom ports, defaults and executor types', () => {
    expect(H6_MODULE_SPECS).toHaveLength(9)
    for (const type of H6_ATOM_TYPES) {
      const mod = H6_MODULE_SPECS.find((m: any) => m.id === type) as any
      const atom = (H6_ATOM_DEFS as any)[type]
      if (!mod) throw new Error(type)
      expect(mod.kind).toBe('function')
      expect(mod.executorType).toBe(type)
      expect(mod.atomType).toBe(type)
      expect(mod.title).toBe(atom.title)
      expect(mod.inputs.map((p: any) => p.name)).toEqual(Object.keys(atom.inputs || {}))
      expect(mod.outputs.map((p: any) => p.name)).toEqual(Object.keys(atom.outputs || {}))
      expect(mod.defaults).toEqual(atom.defaults || {})
    }
  })

  it('3. the single appearance module exposes valid targets for 4 canonical types and the same style copy', () => {
    expect(H6_APPEARANCE_MODULES).toHaveLength(1)
    for (const preset of PRESET_IDS) {
      const mod = H6_APPEARANCE_MODULES.find((m: any) => m.presetId === preset) as any
      if (!mod) throw new Error(preset)
      expect(validateAppearanceModule(mod).issues, preset).toEqual([])
      expect(mod.skin).toBe((PRESET_STYLES as any)[preset].skin)
      expect(mod.style).toEqual((PRESET_STYLES as any)[preset])
      for (const [type, appearance] of TYPES) {
        const target = mod.targets[type]
        // neutral 不在 presets 历史表里 → 模块构建时回落 default（shape/label 同口径）
        const presetDef = (appearance as any).presets[preset] || appearance.default
        expect(target.shape, `${preset}@${type}`).toBe(presetDef.shape)
        expect(target.label, `${preset}@${type}`).toBe(presetDef.label)
        expect(target.parmInterface, `${preset}@${type}`).toEqual(appearance.default.parmInterface)
      }
    }
  })

  it('4. the module builds working chains for all 4 combinations with shell appearance parity', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerCanonical })
    let combos = 0
    for (const preset of PRESET_IDS) {
      for (const [type, , make] of TYPES) {
        combos++
        const chain = chainFromSubgraph(make(), { hostType: type, appearanceId: preset, autoProvided: true })
        const built = composeSubgraph(chain)
        expect(built.issues, `${type}@${preset}`).toEqual([])
        const preview = appPreviewOf(chain, H6_APPEARANCE_MODULES)
        const mod = H6_APPEARANCE_MODULES.find((m: any) => m.presetId === preset) as any
        expect(preview.ok, `${type}@${preset}`).toBe(true)
        expect(preview.blocks, `${type}@${preset}`).toHaveLength(1)
        expect(preview.blocks[0].label, `${type}@${preset}`).toBe(mod.targets[type].label)
        expect(preview.blocks[0].parmInterface, `${type}@${preset}`).toEqual(mod.targets[type].parmInterface)
      }
    }
    // 1 个在册预设（neutral）× 4 个规范类型 = 4 条链
    expect(combos).toBe(4)
  })
})
