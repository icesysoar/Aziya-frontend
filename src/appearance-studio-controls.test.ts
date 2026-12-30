// @vitest-environment jsdom
/**
 * appearance-studio-controls.test.ts — 全量外观工作台 × 控件编排三件套接线测试。
 * 覆盖：三 TAB 结构与默认激活、pick 新增实例 + localStorage 写入、
 * resize 宽度联动、inspector patch 合入 props、重挂载从 localStorage 恢复。
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import AppearanceStudio from './ui-AppearanceStudio.vue'
import { getControlType, listControlTypes } from './core-control-registry.ts'

const KEY = 'aziya.control-layout.canonical::conversation::1'

/** 每次挂载挂到新 div，卸载后移除，避免跨用例 DOM 残留干扰 isVisible/text。 */
function mountStudio() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const wrapper = mount(AppearanceStudio, {
    props: { blockType: 'canonical::conversation::1', blockLabel: '主对话', value: null },
    attachTo: host,
  })
  wrappers.push(wrapper, host)
  return wrapper
}

const wrappers: Array<{ unmount?: () => void; remove?: () => void }> = []

afterEach(() => {
  for (const w of wrappers) {
    try { w.unmount?.() } catch { /* 已卸载 */ }
    try { w.remove?.() } catch { /* 已移除 */ }
  }
  wrappers.length = 0
  localStorage.clear()
})

describe('ui-AppearanceStudio 控件编排接线', () => {
  it('模块加载后两份声明已登记进注册表（内存注册）', () => {
    mountStudio()
    expect(getControlType('dsh.task-title')).not.toBeNull()
    expect(getControlType('demo.title')).not.toBeNull()
    const ids = listControlTypes().map((t) => t.id)
    expect(ids).toContain('dsh.model-select')
    expect(ids).toContain('demo.list')
  })

  it('三个 TAB 存在、顺序固定，参数默认激活', async () => {
    const wrapper = mountStudio()
    const tabs = wrapper.findAll('[data-as-studio-tab]').map((t) => t.attributes('data-as-studio-tab'))
    expect(tabs).toEqual(['params', 'appearance', 'preview'])
    const on = wrapper.find('[data-as-studio-tab].is-active')
    expect(on.attributes('data-as-studio-tab')).toBe('params')
    // 参数 pane 可见、其余隐藏（v-show 三 pane 常驻）
    expect(wrapper.find('[data-cs-tab-pane="params"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-cs-tab-pane="appearance"]').isVisible()).toBe(false)
    expect(wrapper.find('[data-cs-tab-pane="preview"]').isVisible()).toBe(false)
    // 切到外观 pane 后既有编辑区照常渲染
    await wrapper.find('[data-as-studio-tab="appearance"]').trigger('click')
    expect(wrapper.find('[data-cs-tab-pane="appearance"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-as-pages]').exists()).toBe(true)
    expect(wrapper.find('[data-as-pane="region"]').isVisible()).toBe(true)
  })

  it('pick 后舞台出现新实例并写入 localStorage', async () => {
    const wrapper = mountStudio()
    const stage = wrapper.find('[data-cs-stage]')
    expect(stage.exists()).toBe(true)
    await wrapper.find('[data-cs-pick="demo.action-button"]').trigger('click')
    // bottom 区末位新增一个实例
    const bottomItems = wrapper.find('[data-cs-zone="bottom"]').findAll('[data-cs-item]')
    expect(bottomItems).toHaveLength(1)
    const id = bottomItems[0].attributes('data-cs-item')!
    expect(bottomItems[0].text()).toContain('操作按钮')
    // localStorage 落盘（键名 = aziya.control-layout.<blockType>）
    const raw = localStorage.getItem(KEY)
    expect(raw).not.toBeNull()
    const stored = JSON.parse(raw!)
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ id, typeId: 'demo.action-button', slot: 'bottom', span: 1 })
    // props 合入 defaultValue
    expect(stored[0].props).toEqual({ text: '执行', shape: 'circle' })
  })

  it('resize 后 span 变化并反映为宽度', async () => {
    const wrapper = mountStudio()
    await wrapper.find('[data-cs-pick="demo.list"]').trigger('click')
    const id = wrapper.find('[data-cs-zone="bottom"] [data-cs-item]').attributes('data-cs-item')!
    // 新实例自动选中 → 出现 1/2/4 缩放按钮
    expect(wrapper.find(`[data-cs-item="${id}"]`).classes()).toContain('cs-item-selected')
    const before = wrapper.find(`[data-cs-item="${id}"]`).attributes('style')
    expect(before).toContain('width: 50%') // demo.list defaultSpan 2
    await wrapper.find(`[data-cs-resize="4"]`).trigger('click')
    const after = wrapper.find(`[data-cs-item="${id}"]`).attributes('style')
    expect(after).toContain('width: 100%')
    const stored = JSON.parse(localStorage.getItem(KEY)!)
    expect(stored[0].span).toBe(4)
  })

  it('inspector 改值后实例 props 更新并落盘', async () => {
    const wrapper = mountStudio()
    await wrapper.find('[data-cs-pick="demo.action-button"]').trigger('click')
    // pick 后已自动选中，参数 pane 的 inspector 应渲染出 text 字段
    const input = wrapper.find('[data-csi-input="text"]')
    expect(input.exists()).toBe(true)
    await input.setValue('新文案')
    const stored = JSON.parse(localStorage.getItem(KEY)!)
    expect(stored[0].props.text).toBe('新文案')
    // 舞台摘要同步：props 摘要渲染成 "key: value" 文本
    expect(wrapper.find('[data-cs-item]').find('[data-cs-item-props], .cs-item-props').exists()).toBe(true)
    expect(wrapper.find('.cs-item-props').text()).toContain('text: 新文案')
  })

  it('重挂载后从 localStorage 恢复布局', async () => {
    const first = mountStudio()
    await first.find('[data-cs-pick="demo.action-button"]').trigger('click')
    await first.find('[data-csi-input="text"]').setValue('恢复文案')
    first.unmount()

    const second = mountStudio()
    const items = second.find('[data-cs-zone="bottom"]').findAll('[data-cs-item]')
    expect(items).toHaveLength(1)
    expect(items[0].text()).toContain('恢复文案')
    expect(second.find('[data-cs-placed-list]').text()).toContain('demo.action-button')
  })
})