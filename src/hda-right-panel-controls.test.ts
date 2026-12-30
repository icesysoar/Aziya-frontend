// @vitest-environment jsdom
/**
 * T6/T7 守卫：右栏三段结构（顶部 HDA 预览舞台 → 外观 → 参数 → 外观预览）、
 * 控件选中→参数页检查器、控件改值写回 node.data.controlLayout、默认参数页统一到 NodePagePanel。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'

const ROOT = path.join(__dirname, '..')

function hdaNode(data: Record<string, unknown> = {}) {
  return {
    id: 'hda_ctl_1',
    type: 'canonical::session-list::1',
    selected: true,
    data: { title: '对话列表', widgetValues: {}, ...data },
  }
}

const preview = {
  ok: true,
  issues: [],
  presetId: 'fifth',
  blocks: [{ type: 'canonical::composer::1', label: '输入框', presetId: 'fifth', widgetValues: {} }],
}

function mountPanel(node = hdaNode()): VueWrapper<any> {
  return mount(RightPanel, {
    props: {
      nodes: [node],
      nodeDefs: {},
      panelMode: 'node',
      blueprintSelf: { node, appPreview: preview },
      renderAppBlock: (_b: unknown) => h('div', { 'data-app-block': 'mock' }),
    },
    attachTo: document.body,
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('T6 右栏三段重构', () => {
  it('1. 页签顺序为 外观 → 参数 → 外观预览（信息/设置保留在后），顶部舞台常驻', async () => {
    const w = mountPanel()
    expect(w.findAll('.rsp-tab').map((b) => b.text())).toEqual(['外观', '参数', '外观预览', '信息', '设置'])
    expect(w.find('[data-rsp-hda-stage]').exists()).toBe(true)
    expect(w.find('[data-cs-stage]').exists()).toBe(true)

    await w.findAll('.rsp-tab')[0].trigger('click')
    expect(w.find('[data-rsp-style-pane]').exists()).toBe(true)
    expect(w.find('[data-rsp-style-block-select]').exists()).toBe(true)
    expect(w.find('[data-as-studio-tabs]').exists()).toBe(true)
    w.unmount()
  })

  it('2. 默认布局铺出 DSH 输入框控件；点「自动审查」进参数页，齿轮属性检查器可改子项并写回 controlLayout', async () => {
    const w = mountPanel(hdaNode({ h6PresetId: 'fifth' }))
    // 默认布局含 13 个声明控件
    expect(w.findAll('[data-cs-item]').length).toBeGreaterThanOrEqual(13)
    const auto = w.find('[data-cs-item="dsh-default-7"]')
    expect(auto.exists()).toBe(true)
    await auto.trigger('click')

    expect(w.find('.rsp-tab.is-on').text()).toBe('参数')
    expect(w.find('[data-rsp-control-params]').exists()).toBe(true)
    expect(w.find('[data-csi-items="items"]').exists()).toBe(true)
    expect(w.findAll('[data-csi-item-row]').length).toBe(3)

    await w.find('[data-csi-item-label="0"]').setValue('新审查项')
    const events = (w.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[0]).toBe('hda_ctl_1')
    const layout = last[1].controlLayout as any[]
    const placed = layout.find((c) => c.id === 'dsh-default-7')
    expect(placed.props.items[0].label).toBe('新审查项')
    w.unmount()
  })

  it('3. 已保存的 controlLayout 恢复并持久化（不回落默认布局）', async () => {
    const saved = [
      { id: 'c1', typeId: 'demo.action-button', slot: 'bottom', order: 0, span: 1, props: { text: '预置', shape: 'circle' } },
    ]
    const w = mountPanel(hdaNode({ controlLayout: saved }))
    const items = w.findAll('[data-cs-item]')
    expect(items).toHaveLength(1)
    expect(items[0].attributes('data-cs-item')).toBe('c1')

    await items[0].trigger('click')
    await w.find('[data-csi-input="text"]').setValue('改过')
    const events = (w.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[0]).toBe('hda_ctl_1')
    expect(last[1].controlLayout).toHaveLength(1)
    expect(last[1].controlLayout[0].props.text).toBe('改过')
    w.unmount()
  })

  it('4. 舞台缩放与九宫格开关写回 controlStage（默认 100% / 关）', async () => {
    const w = mountPanel()
    const scale = w.find('[data-rsp-stage-scale]')
    expect((scale.element as HTMLInputElement).value).toBe('1')
    expect((w.find('[data-rsp-stage-guide]').element as HTMLInputElement).checked).toBe(false)
    expect(w.find('[data-cs-guide]').exists()).toBe(false)

    await w.find('[data-rsp-stage-guide]').setValue(true)
    const events = (w.emitted('update-node-meta') || []) as any[]
    const last = events[events.length - 1]
    expect(last[1].controlStage).toEqual({ scale: 1, guide: true })
    expect(w.find('[data-cs-guide]').exists()).toBe(true)
    w.unmount()
  })
})

describe('T7 默认参数页统一', () => {
  it('5. 未选控件时参数页 = NodePagePanel（与节点"!"、应用模块同一组件），选中控件后切回检查器', async () => {
    const src = readFileSync(path.join(ROOT, 'src/ui-RightPanel.vue'), 'utf8')
    expect(src).toContain("from './node-content.ts'")
    expect(src).toContain('NodePagePanel')

    const w = mountPanel()
    await w.findAll('.rsp-tab')[1].trigger('click')
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(true)
    expect(w.find('[data-rsp-control-params]').exists()).toBe(false)

    await w.find('[data-cs-item="dsh-default-7"]').trigger('click')
    expect(w.find('[data-rsp-unified-param]').exists()).toBe(false)
    expect(w.find('[data-rsp-control-params]').exists()).toBe(true)
    w.unmount()
  })
})
