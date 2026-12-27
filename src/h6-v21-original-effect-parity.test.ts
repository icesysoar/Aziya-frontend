// H6 V21：最终 HDA 与合并前原版外壳效果逐组合 1:1 对账（20 组合形状/标题/参数顺序/原子序列）
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { H6_PRESET_IDS } from './h6-canonical-alias.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'

const ORIGINAL: Record<string, Record<string, { shape: string; label: string }>> = {
  'canonical::session-list::1': {
    fifth: { shape: 'tabbed_left', label: '会话列表' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 会话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 会话' },
    trae: { shape: 'tabbed_left', label: 'Trae 任务' },
    evox: { shape: 'diamond', label: 'EvoX 会话' },
  },
  'canonical::conversation::1': {
    fifth: { shape: 'squared', label: '主对话' },
    workbuddy: { shape: 'tilted', label: 'WorkBuddy 对话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 对话' },
    trae: { shape: 'tabbed_left', label: 'Trae 对话' },
    evox: { shape: 'diamond', label: 'EvoX 对话' },
  },
  'canonical::composer::1': {
    fifth: { shape: 'tilted', label: '输入栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 输入' },
    deepseek: { shape: 'circle', label: 'DeepSeek 输入' },
    trae: { shape: 'tabbed_left', label: 'Trae 输入' },
    evox: { shape: 'diamond', label: 'EvoX 输入' },
  },
  'canonical::context::1': {
    fifth: { shape: 'circle', label: '上下文侧栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 侧栏' },
    deepseek: { shape: 'circle', label: 'DeepSeek 侧栏' },
    trae: { shape: 'tabbed_left', label: 'Trae 上下文' },
    evox: { shape: 'diamond', label: 'EvoX 上下文' },
  },
}

const ORIGINAL_PARMS: Record<string, string[]> = {
  'canonical::session-list::1': ['search', 'title'],
  'canonical::conversation::1': ['title', 'empty_text', 'render_mode'],
  'canonical::composer::1': ['show_attach', 'show_skill', 'show_command', 'placeholder', 'send_label'],
  'canonical::context::1': ['title', 'channel'],
}

const ORIGINAL_PRIMS: Record<string, string[]> = {
  'canonical::session-list::1': ['core.input.collect', 'core.branch.gate', 'core.widget.resolve', 'core.object.merge', 'core.output.publish'],
  'canonical::conversation::1': ['core.input.collect', 'core.widget.resolve', 'core.object.merge', 'core.json.stringify', 'core.output.publish', 'core.log.append'],
  'canonical::composer::1': ['core.input.collect', 'core.input.collect', 'core.branch.gate', 'core.bypass.shortCircuit', 'core.bypass.shortCircuit', 'core.bypass.shortCircuit', 'core.object.merge', 'core.store.set', 'core.output.publish', 'core.log.append'],
  'canonical::context::1': ['core.input.collect', 'core.widget.resolve', 'core.widget.resolve', 'core.object.merge', 'core.output.publish'],
}

const ORIGINAL_LINKS: Record<string, number> = {
  'canonical::session-list::1': 4,
  'canonical::conversation::1': 5,
  'canonical::composer::1': 11,
  'canonical::context::1': 4,
}

const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'h6-canonical-nodes', 'package.json'), 'utf8'))

function canonDefs(): Record<string, any> {
  const defs: Record<string, any> = {}
  registerCanonical({
    log: { info() {}, warn() {}, error() {} },
    manifest: MANIFEST,
    registerNode(def: Record<string, any>) {
      if (def && typeof def === 'object') defs[String(def.type)] = def
    },
  } as never)
  return defs
}

describe('H6 V21 原版效果 1:1 对账', () => {
  const defs = canonDefs()

  it('20 组合外壳形状与标题与合并前逐项一致', async () => {
    await registerShellPackage('h6-canonical-nodes', { manifest: MANIFEST, register: registerCanonical } as never)
    try {
      let count = 0
      for (const type of Object.keys(ORIGINAL)) {
        for (const preset of H6_PRESET_IDS) {
          count++
          const view = h6ShellAppearanceOf(type, { h6PresetId: preset })
          expect(view?.shape, `${type}@${preset} shape`).toBe(ORIGINAL[type][preset].shape)
          expect(view?.label, `${type}@${preset} label`).toBe(ORIGINAL[type][preset].label)
        }
      }
      expect(count).toBe(20)
    } finally {
      unregisterShellPackage('h6-canonical-nodes')
    }
  })

  it('4 类提升参数顺序与内部原子序列/连线数与合并前一致', () => {
    for (const type of Object.keys(ORIGINAL)) {
      const def = defs[type]
      expect(def, `${type} 未登记`).toBeTruthy()
      const sub = def.subgraph
      expect(sub.nodes.map((n: any) => n.type), `${type} 原子序列`).toEqual(ORIGINAL_PRIMS[type])
      expect(sub.links, `${type} 连线数`).toHaveLength(ORIGINAL_LINKS[type])
      expect(def.appearance.default.parmInterface.order, `${type} 参数顺序`).toEqual(ORIGINAL_PARMS[type])
    }
  })
})
