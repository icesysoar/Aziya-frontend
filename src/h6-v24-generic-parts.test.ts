// @vitest-environment jsdom
// H6 V24：5 套外观拆成通用零件，可整槽/单件混搭；壳只认通用零件枚举
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'
import { PRESET_IDS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'
import { PART_PRESETS, resolveBoardStyle, mixOf } from '../node-packages/h6-canonical-nodes/parts.mjs'

const PART_TABLE = PART_PRESETS as Record<string, Record<string, Record<string, unknown>>>
const resolve = resolveBoardStyle as (preset: string, mix?: unknown) => any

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

function boardProps(type: string, preset: string, mix?: unknown): Record<string, unknown> {
  const widgetValues = mix ? { h6Mix: mix } : {}
  return {
    block: { id: 'h6_node', nodeId: 'h6_node', blockType: `shell:h6-canonical-nodes:${type}`, nodeType: type, title: '规范节点', widgetValues },
    node: { id: 'h6_node', type, data: { h6PresetId: preset, widgetValues, ...(mix ? { h6Mix: mix } : {}) } },
    widgetValues,
    inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
  }
}

const SLOTS = ['sessionList', 'conversation', 'composer', 'context'] as const

describe('H6 V24 通用零件与 5 套混搭', () => {
  it('1. 5 套预设各有零件描述，且零件值落在壳通用枚举内', () => {
    const signatures = new Set<string>()
    for (const id of PRESET_IDS) {
      const parts = PART_TABLE[id]
      expect(parts, `${id} 应有零件描述`).toBeTruthy()
      for (const slot of SLOTS) {
        expect(parts[slot], `${id}.${slot}`).toBeTruthy()
        expect(typeof parts[slot].head).toBe('string')
      }
      signatures.add(JSON.stringify(parts))
    }
    expect(signatures.size).toBe(PRESET_IDS.length)
  })

  it('2. 支持整槽替换与单件覆盖任意混搭', () => {
    const base = resolve('workbuddy')
    const mixed = resolve('workbuddy', { composer: 'deepseek', context: { actions: 'progress' } })
    expect(mixed.sessionList.parts).toEqual(base.sessionList.parts)
    expect(mixed.composer.parts.composer).toBe(resolve('deepseek').composer.parts.composer)
    expect(mixed.composer.placeholder).toBe(resolve('deepseek').composer.placeholder)
    expect(mixed.context.parts.actions).toBe('progress')
    expect(mixed.context.quickActions).toEqual(base.context.quickActions)
  })

  it('3. 4 块 Board 按 h6Mix 渲染通用零件属性，运行时可混搭', () => {
    const defs = loadDefs()
    // 在册预设只剩 neutral：mixOf 按 PRESET_IDS 过滤，退役预设名（deepseek）会被丢弃
    expect(mixOf({ data: { h6Mix: { composer: 'neutral' } } })).toEqual({ composer: 'neutral' })
    expect(mixOf({ data: { h6Mix: { composer: 'deepseek' } } })).toBeNull()
    const cases: Array<[string, string]> = [
      ['canonical::session-list::1', 'data-wb-part-head'],
      ['canonical::conversation::1', 'data-wb-part-composer'],
      ['canonical::composer::1', 'data-wb-part-composer'],
      ['canonical::context::1', 'data-wb-part-actions'],
    ]
    for (const [type, attr] of cases) {
      const mix = { [type.includes('context') ? 'context' : type.includes('composer') ? 'composer' : 'conversation']: 'deepseek' }
      const wrapper = mount(defineComponent({ render: () => (defs[type].renderBoard as (p: unknown) => unknown)(boardProps(type, 'workbuddy', mix)) as never }))
      const root = wrapper.element as HTMLElement
      expect(root.hasAttribute(attr), `${type} 应输出 ${attr}`).toBe(true)
      expect(wrapper.text().length, `${type} 不应白屏`).toBeGreaterThan(0)
      wrapper.unmount()
    }
    const cp = mount(defineComponent({ render: () => (defs['canonical::composer::1'].renderBoard as (p: unknown) => unknown)(boardProps('canonical::composer::1', 'workbuddy', { composer: 'deepseek' })) as never }))
    // deepseek 已退役：mix 被 mixOf 丢弃，渲染回落中性底子 —— composer 零件是 'card'（不再是 deepseek 的 'flat'）
    expect((cp.element as HTMLElement).getAttribute('data-wb-part-composer')).toBe('card')
    cp.unmount()
    const cv = mount(defineComponent({ render: () => (defs['canonical::conversation::1'].renderBoard as (p: unknown) => unknown)(boardProps('canonical::conversation::1', 'deepseek')) as never }))
    // deepseek 退役后回落中性底子：会话板不再带预设页签（对话/活动/统计随预设撤掉），
    // 但通用零件属性仍按结构枚举输出（head=default）
    expect(cv.findAll('[data-part-tab]')).toHaveLength(0)
    expect((cv.element as HTMLElement).getAttribute('data-wb-part-head')).toBe('default')
    cv.unmount()
  })

  it('4. 壳通用零件渲染不含业务预设名，CSS 用通用属性与 token', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panels.ts'), 'utf8')
    const v24 = src.slice(src.indexOf('/* H6 V24'))
    expect(v24.length).toBeGreaterThan(0)
    expect(v24).not.toMatch(/workbuddy|deepseek|evox|trae/i)
    const css = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panels.css'), 'utf8')
    const skinCss = css.slice(css.indexOf('/* H6 V24'))
    expect(skinCss.length).toBeGreaterThan(0)
    expect(skinCss).toContain('data-wb-part-')
    expect(skinCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(skinCss).not.toMatch(/\brgba?\(/)
    expect(skinCss).toContain('var(--an-wb-')
  })
})
