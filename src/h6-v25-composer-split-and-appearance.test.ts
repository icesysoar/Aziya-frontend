// @vitest-environment jsdom
// H6 V25：输入栏与主会话真拆分；四套原版外观 1:1 结构对齐；应用态可切换
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'
import { PRESET_IDS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'
import { PART_PRESETS, resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'

const ROOT = path.join(__dirname, '..')
const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]
const resolve = resolveBoardStyle as (preset: string, mix?: unknown) => any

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

function renderBoard(type: string, preset: string): HTMLElement {
  const defs = loadDefs()
  const wrapper = mount(defineComponent({ render: () => (defs[type].renderBoard as (p: unknown) => unknown)(boardProps(type, preset)) as never }))
  return wrapper.element as HTMLElement
}

describe('H6 V25 输入栏拆分与中性底子结构对齐', () => {
  it('1. 主会话不渲染输入栏，独立输入栏节点才渲染（中性底子一致）', () => {
    for (const preset of PRESET_IDS) {
      const cv = renderBoard('canonical::conversation::1', preset)
      expect(cv.querySelector('.an-wb-chat__composer'), `${preset} 主会话不得内嵌输入栏`).toBeNull()
      const cp = renderBoard('canonical::composer::1', preset)
      expect(cp.querySelector('.an-wb-chat__composer'), `${preset} 独立输入栏必须存在`).toBeTruthy()
    }
  })

  it('2. 壳 agentChat 无 composer 参数时不渲染输入栏块；有参数仍保留', () => {
    const none = mount(defineComponent({ render: () => shellWorkbenchPanels.agentChat({ title: 'T', messages: [] }) as never }))
    expect(none.find('.an-wb-chat__composer').exists()).toBe(false)
    none.unmount()
    const yes = mount(defineComponent({ render: () => shellWorkbenchPanels.agentChat({ title: 'T', messages: [], composer: { placeholder: 'P', value: '' } }) as never }))
    expect(yes.find('.an-wb-chat__composer').exists()).toBe(true)
    yes.unmount()
  })

  it('3. 中性底子外观结构对齐通用零件关键特征，且 parts 覆盖能力保留', () => {
    expect(PRESET_IDS).toEqual(['neutral'])
    const neutralParts = PART_PRESETS.neutral as Record<string, { head: string; density: string; radius: string }>
    expect(neutralParts).toBeTruthy()
    for (const slot of ['sessionList', 'conversation', 'composer', 'context']) {
      expect(neutralParts[slot].head).toBe('default')
      expect(neutralParts[slot].density).toBe('normal')
      expect(neutralParts[slot].radius).toBe('md')
    }
    const styles = Object.fromEntries(PRESET_IDS.map((id) => [id, resolve(id)]))
    expect(styles.neutral.sessionList.parts).toEqual(neutralParts.sessionList)
    expect(styles.neutral.conversation.parts.welcome).toBe('hero')
    expect(styles.neutral.conversation.parts.composer).toBe('card')
    expect(styles.neutral.composer.parts.composer).toBe('card')
    expect(styles.neutral.context.parts.actions).toBe('inline')
    expect(styles.neutral.context.parts.empty).toBe('center')
    expect(styles.neutral.brand).toBe('')
    // 兼容旧 presetId 调用一律回退中性底子，不崩溃
    expect(resolve('fifth').sessionList.parts).toEqual(neutralParts.sessionList)
    // parts 覆盖能力保留
    expect(resolve('neutral', { context: { actions: 'progress' } }).context.parts.actions).toBe('progress')
  })

  it('4. 中性底子结构落到 DOM：无 SCM / hero 欢迎区 / 卡片输入 / 通用快捷动作', () => {
    const sl = renderBoard('canonical::session-list::1', 'neutral')
    expect(sl.querySelector('[data-wb-scm]')).toBeNull()
    expect(sl.textContent).toContain('新建对话')
    const cv = renderBoard('canonical::conversation::1', 'neutral')
    expect(cv.querySelector('[data-wb-ide-shortcuts]')).toBeNull()
    expect(cv.textContent).toContain('开始和 Agent 聊聊')
    const cp = renderBoard('canonical::composer::1', 'neutral')
    expect(cp.querySelector('[data-wb-part-composer]')?.getAttribute('data-wb-part-composer')).toBe('card')
    const ctx = renderBoard('canonical::context::1', 'neutral')
    expect(ctx.querySelectorAll('[data-wb-action-card]').length).toBe(0)
    expect(ctx.querySelector('[data-wb-progress]')).toBeNull()
    expect(ctx.textContent).toContain('查看变更')
  })

  it('5. 应用态禁止外观切换条（已保存形态不可改外观）；切换仅在节点/编辑模式', () => {
    const dock = fs.readFileSync(path.join(ROOT, 'src', 'AppDockLayout.vue'), 'utf8')
    expect(dock).not.toContain('h6PresetSwitchOf')
    expect(dock).not.toContain('h6PresetSwitchPatch')
    expect(dock).not.toContain('data-wb-preset-switch')
    expect(dock).not.toContain('app-dock__appearance')
  })
})
