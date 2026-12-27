// @vitest-environment jsdom
// H6 V26：外观对齐原版真实数据源与可交互菜单；去重复「新会话」；应用态禁外观切换
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { createBoardStore, createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'
import { PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

const ROOT = path.join(__dirname, '..')
const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]

function createSuite(publishOutputs: (id: string, payload: unknown) => void = () => {}) {
  const defs: Record<string, any> = {}
  const boards = createH6Boards({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs,
    registerNode(d: Record<string, any>) { defs[String(d.type)] = d },
  } as never)
  const map: Record<string, string> = {
    'canonical::session-list::1': 'sessionList',
    'canonical::conversation::1': 'conversation',
    'canonical::composer::1': 'composer',
    'canonical::context::1': 'context',
  }
  const boardMap: Record<string, any> = boards as never
  const render = (type: string, preset: string) => {
    const widgetValues = {}
    const props = {
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: type, nodeType: type, title: '规范节点', widgetValues },
      node: { id: 'h6_node', type, data: { h6PresetId: preset, widgetValues } },
      widgetValues,
      inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }
    return mount(defineComponent({ render: () => h(boardMap[map[type]], props) }))
  }
  return { render }
}

describe('H6 V26 外观对齐原版真实数据与交互', () => {
  it('1. 会话初始为空，不重复「新会话」；新建后可发消息并落到主对话', () => {
    const store = createBoardStore()
    expect(store.snapshot().sessions).toHaveLength(0)
    const created = store.newSession()
    expect(store.snapshot().sessions).toHaveLength(1)
    expect(created.name).toBe('新会话')
    const msg = store.addMessage('把外观对齐原版')
    expect(msg).toBeTruthy()
    expect(store.snapshot().sessions[0].messages[0].content).toBe('把外观对齐原版')
    expect(store.snapshot().sessions.filter((s) => s.name === '新会话')).toHaveLength(0)
  })

  it('2. 新建任务与发送走同一共享数据源，输出真实消息', async () => {
    const { render } = createSuite()
    const list = render('canonical::session-list::1', 'workbuddy')
    const cv = render('canonical::conversation::1', 'workbuddy')
    const cp = render('canonical::composer::1', 'workbuddy')
    expect(list.text()).not.toContain('新会话')
    await list.find('.an-wb-tasklist__new').trigger('click')
    expect(list.text()).toContain('新会话')
    await cp.find('textarea').setValue('对齐真实数据源')
    await cp.find('[data-composer-more]').trigger('click')
    await cp.find('[aria-label="发送"]').trigger('click')
    expect(cv.text()).toContain('对齐真实数据源')
    list.unmount(); cv.unmount(); cp.unmount()
  })

  it('3. 四套原版输入栏均带真实菜单，可打开且模型文案对齐原版', async () => {
    const expected: Record<string, { approve: string; model: RegExp }> = {
      workbuddy: { approve: '自动', model: /Hy4\.1 flash/ },
      deepseek: { approve: '自动搜索', model: /bonsai-2\.7b High/ },
      trae: { approve: '', model: /DeepSeek-V4-Flash-128k/ },
      evox: { approve: '全自动', model: /qwen3-235b/ },
    }
    const styles: Record<string, any> = PRESET_STYLES as never
    for (const preset of Object.keys(expected)) {
      const c = styles[preset].composer
      expect(c.autoMenu?.length, `${preset} 自动审批菜单`).toBeGreaterThan(0)
      expect(c.agentMenu?.length, `${preset} Agent 菜单`).toBeGreaterThan(0)
      expect(c.modelMenu?.length, `${preset} 模型菜单`).toBeGreaterThan(0)
      expect(c.tools?.length, `${preset} ＋菜单`).toBeGreaterThan(0)
      if (expected[preset].approve) expect(c.approvalLabel).toBe(expected[preset].approve)
      expect(c.modelLabel).toMatch(expected[preset].model)
      const wrapper = createSuite().render('canonical::composer::1', preset)
      const keys = ['model', 'plus']
      if (c.approvalLabel) keys.push('approve')
      if (c.agentLabel) keys.push('agent')
      for (const key of keys) {
        const marker = key === 'approve' ? 'data-composer-approve' : key === 'agent' ? 'data-composer-agent' : key === 'model' ? 'data-composer-model' : 'data-composer-more'
        expect(wrapper.find(`[${marker}]`).exists(), `${preset} ${key} 触发器`).toBe(true)
      }
      expect(wrapper.find('[data-composer-menu="model"]').exists(), `${preset} 模型菜单`).toBe(true)
      wrapper.unmount()
    }
    const wrapper = createSuite().render('canonical::composer::1', 'deepseek')
    await wrapper.find('[data-composer-menu-trigger="model"]').trigger('click')
    const menu = wrapper.find('[data-composer-menu="model"]')
    expect(menu.attributes('hidden')).toBeUndefined()
    expect(menu.text()).toContain('bonsai-2.7b High')
    wrapper.unmount()
  })

  it('4. 模型选择真实生效：切换后输入栏标签更新并发布出口', () => {
    const published: unknown[] = []
    const { render } = createSuite((_id, payload) => published.push(payload))
    const wrapper = render('canonical::composer::1', 'deepseek')
    wrapper.find('[data-composer-menu-trigger="model"]').trigger('click')
    const target = wrapper.findAll('[data-composer-menu="model"] button').find((b) => b.text().includes('bonsai-2.7b High'))
    expect(target, '模型菜单中应存在 bonsai-2.7b High').toBeTruthy()
    target!.trigger('click')
    expect(wrapper.find('[data-composer-model]').text()).toContain('bonsai-2.7b High')
    expect(published.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('5. 右栏卡片点击有真实上下文输出，不再空白洞', async () => {
    const { render } = createSuite()
    const wrapper = render('canonical::context::1', 'deepseek')
    await wrapper.find('[data-action="workspace_files"]').trigger('click')
    expect(wrapper.find('.an-wb-filecard').exists() || wrapper.find('.an-wb-activity').exists()).toBe(true)
    wrapper.unmount()
  })
})
