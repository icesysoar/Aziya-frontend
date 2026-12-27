// @vitest-environment jsdom
// H6 V23：5 套预设在 V22 原版 Board 上各有独立外观分支，颜色/令牌仍归壳
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'
import { PRESET_IDS, presetStyleOf } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

const ROOT = path.join(__dirname, '..')
const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]

function loadDefs(): Record<string, Record<string, any>> {
  const defs: Record<string, Record<string, any>> = {}
  register({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode(d: Record<string, any>) { defs[String(d.type)] = d },
  } as never)
  return defs
}

function boardProps(type: string, preset: string): Record<string, unknown> {
  const widgetValues = {}
  return {
    block: { id: 'h6_node', nodeId: 'h6_node', blockType: `shell:h6-canonical-nodes:${type}`, nodeType: type, title: '规范节点', widgetValues },
    node: { id: 'h6_node', type, data: { h6PresetId: preset, widgetValues } },
    widgetValues,
    inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
  }
}

describe('H6 V23 外观分支（V22 原版 Board 之上按预设分化）', () => {
  const defs = loadDefs()

  it('1. 5 套预设各有唯一 skin 枚举', () => {
    const skins = PRESET_IDS.map((id) => presetStyleOf(id).skin)
    expect(skins.every((s) => typeof s === 'string' && s.length > 0)).toBe(true)
    expect(new Set(skins).size).toBe(PRESET_IDS.length)
  })

  it('2. 4 块 Board 在 5 套预设下都把 skin 传到壳面板根节点', () => {
    for (const type of TYPES) {
      const def = defs[type]
      for (const preset of PRESET_IDS) {
        const wrapper = mount(defineComponent({ render: () => (def.renderBoard as (p: unknown) => unknown)(boardProps(type, preset)) as never }))
        const root = wrapper.element as HTMLElement
        expect(root.getAttribute('data-wb-skin'), `${type}@${preset}`).toBe(presetStyleOf(preset).skin)
        wrapper.unmount()
      }
    }
  })

  it('3. 壳面板未传 skin 时不产生属性，既有行为不变', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {} } as never) as any
    expect(vnode.props?.['data-wb-skin']).toBeUndefined()
  })

  it('4. 壳 CSS 定义 5 套 skin 的结构/度量差异且颜色只用 token', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panels.css'), 'utf8')
    for (const id of PRESET_IDS) {
      const skin = presetStyleOf(id).skin
      expect(css, `skin=${skin} 应有规则`).toContain(`[data-wb-skin="${skin}"]`)
    }
    const skinCss = css.slice(css.indexOf('/* H6 V23'))
    expect(skinCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(skinCss).not.toMatch(/\brgba?\(/)
    expect(skinCss).not.toMatch(/\b(?:red|blue|green|white|black|gray|pink|purple|orange)\b(?!-)/)
    expect(skinCss).toContain('var(--an-wb-')
  })
})
