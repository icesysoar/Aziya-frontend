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

describe('H6 V25 输入栏拆分与四套原版对齐', () => {
  it('1. 主会话不渲染输入栏，独立输入栏节点才渲染（五套一致）', () => {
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

  it('3. 四套原版外观结构互不相同，且对齐原版关键特征', () => {
    const styles = Object.fromEntries(PRESET_IDS.map((id) => [id, resolve(id)]))
    expect(new Set(PRESET_IDS.map((id) => JSON.stringify(styles[id].sessionList.parts) + JSON.stringify(styles[id].conversation.parts) + JSON.stringify(styles[id].composer.parts) + JSON.stringify(styles[id].context.parts))).size).toBe(5)
    expect(styles.workbuddy.conversation.parts.welcome).toBe('none')
    expect(styles.deepseek.conversation.parts.welcome).toBe('none')
    expect(styles.trae.conversation.parts.welcome).toBe('ide')
    expect(styles.evox.conversation.parts.welcome).toBe('none')
    expect(styles.fifth.conversation.parts.welcome).toBe('hero')
    expect(styles.workbuddy.sessionList.parts.head).toBe('menu')
    expect(styles.deepseek.sessionList.parts.head).toBe('title')
    expect(styles.trae.sessionList.parts.head).toBe('title')
    expect(styles.evox.sessionList.parts.head).toBe('menu')
    expect(styles.deepseek.context.parts.actions).toBe('cards')
    expect(styles.evox.context.parts.actions).toBe('progress')
    expect(styles.workbuddy.context.parts.actions).toBe('vertical')
  })

  it('4. 原版结构落到 DOM：Trae 任务 / IDE 快捷 / DeepSeek 卡片 / EvoX 进度', () => {
    const trae = renderBoard('canonical::session-list::1', 'trae')
    expect(trae.querySelector('[data-wb-scm]')).toBeNull()
    expect(trae.textContent).toContain('Trae 任务')
    const traeCv = renderBoard('canonical::conversation::1', 'trae')
    expect(traeCv.querySelector('[data-wb-ide-shortcuts]')).toBeTruthy()
    const ds = renderBoard('canonical::context::1', 'deepseek')
    expect(ds.querySelectorAll('[data-wb-action-card]').length).toBeGreaterThanOrEqual(6)
    const evox = renderBoard('canonical::context::1', 'evox')
    expect(evox.querySelector('[data-wb-progress]')).toBeTruthy()
  })

  it('5. 应用态禁止外观切换条（已保存形态不可改外观）；切换仅在节点/编辑模式', () => {
    const dock = fs.readFileSync(path.join(ROOT, 'src', 'AppDockLayout.vue'), 'utf8')
    expect(dock).not.toContain('h6PresetSwitchOf')
    expect(dock).not.toContain('h6PresetSwitchPatch')
    expect(dock).not.toContain('data-wb-preset-switch')
    expect(dock).not.toContain('app-dock__appearance')
  })
})
