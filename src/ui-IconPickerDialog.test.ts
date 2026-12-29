// @vitest-environment jsdom
/**
 * 图标选择器（ui-IconPickerDialog.vue）：
 * - 只吃 string[] prop，不依赖任何图标池模块
 * - 搜索大小写不敏感过滤 name；无命中出空态
 * - 点击选中回写 update:modelValue + select，并可从 DOM 读回选中态
 */
import fs from 'node:fs'
import path from 'node:path'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import IconPickerDialog from './ui-IconPickerDialog.vue'

const ICONS = ['arrow-down', 'arrow-up', 'Check', 'cloud-upload', 'search', 'settings']

function mountPicker(props: Record<string, unknown> = {}) {
  return mount(IconPickerDialog, { props: { icons: [...ICONS], ...props } })
}

function gridNames(wrapper: ReturnType<typeof mountPicker>): string[] {
  return wrapper.findAll('[data-icon-picker-item]').map((el) => el.attributes('data-icon-picker-item') || '')
}

describe('IconPickerDialog 基础渲染', () => {
  it('1. 渲染搜索框与全部图标网格，初始无空态', () => {
    const wrapper = mountPicker()
    expect(wrapper.find('[data-icon-picker]').exists()).toBe(true)
    expect(wrapper.find('[data-icon-picker-search]').exists()).toBe(true)
    expect(wrapper.find('[data-icon-picker-grid]').exists()).toBe(true)
    expect(gridNames(wrapper)).toEqual(ICONS)
    expect(wrapper.find('[data-icon-picker-empty]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('2. modelValue 决定初始选中态，可读 data 属性', () => {
    const wrapper = mountPicker({ modelValue: 'Check' })
    expect(wrapper.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('Check')
    expect(wrapper.find('[data-icon-picker-item="Check"]').attributes('data-icon-selected')).toBe('true')
    expect(wrapper.find('[data-icon-picker-item="search"]').attributes('data-icon-selected')).toBe('false')
    wrapper.unmount()
  })
})

describe('IconPickerDialog 搜索过滤', () => {
  it('3. 小写 / 大写 / 混合大小写查询均不敏感匹配 name', async () => {
    const wrapper = mountPicker()
    const input = wrapper.find('[data-icon-picker-search]')

    await input.setValue('arrow')
    expect(gridNames(wrapper)).toEqual(['arrow-down', 'arrow-up'])

    await input.setValue('ARROW')
    expect(gridNames(wrapper)).toEqual(['arrow-down', 'arrow-up'])

    await input.setValue('cHeCk')
    expect(gridNames(wrapper)).toEqual(['Check'])

    await input.setValue('CLOUD')
    expect(gridNames(wrapper)).toEqual(['cloud-upload'])

    await input.setValue('')
    expect(gridNames(wrapper)).toEqual(ICONS)
    wrapper.unmount()
  })

  it('4. 无命中显示空态，清空查询后空态消失', async () => {
    const wrapper = mountPicker()
    const input = wrapper.find('[data-icon-picker-search]')

    await input.setValue('no-such-icon-xyz')
    expect(gridNames(wrapper)).toEqual([])
    expect(wrapper.find('[data-icon-picker-empty]').exists()).toBe(true)
    expect(wrapper.find('[data-icon-picker-empty]').text().length).toBeGreaterThan(0)

    await input.setValue('')
    expect(wrapper.find('[data-icon-picker-empty]').exists()).toBe(false)
    expect(gridNames(wrapper)).toEqual(ICONS)
    wrapper.unmount()
  })

  it('5. 搜索词只在首尾留空白时按去空白匹配', async () => {
    const wrapper = mountPicker()
    const input = wrapper.find('[data-icon-picker-search]')
    await input.setValue('  SET  ')
    expect(gridNames(wrapper)).toEqual(['settings'])
    wrapper.unmount()
  })
})

describe('IconPickerDialog 选中回写', () => {
  it('6. 点击图标 emit update:modelValue 与 select，并更新可读选中态', async () => {
    const wrapper = mountPicker({ modelValue: 'search' })
    await wrapper.find('[data-icon-picker-item="cloud-upload"]').trigger('click')

    const updates = wrapper.emitted('update:modelValue') as unknown[][] | undefined
    expect(updates).toBeTruthy()
    expect(updates![updates!.length - 1]).toEqual(['cloud-upload'])
    const selects = wrapper.emitted('select') as unknown[][] | undefined
    expect(selects![selects!.length - 1]).toEqual(['cloud-upload'])

    expect(wrapper.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('cloud-upload')
    expect(wrapper.find('[data-icon-picker-item="cloud-upload"]').attributes('data-icon-selected')).toBe('true')
    expect(wrapper.find('[data-icon-picker-item="search"]').attributes('data-icon-selected')).toBe('false')
    expect(wrapper.find('[data-icon-picker-item="cloud-upload"]').attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('7. 过滤后点击结果仍回写正确 name，且外部 modelValue 变化会同步选中态', async () => {
    const wrapper = mountPicker()
    await wrapper.find('[data-icon-picker-search]').setValue('arrow')
    await wrapper.find('[data-icon-picker-item="arrow-up"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')!.at(-1)).toEqual(['arrow-up'])
    expect(wrapper.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('arrow-up')

    await wrapper.setProps({ modelValue: 'settings' })
    await nextTick()
    expect(wrapper.find('[data-icon-picker]').attributes('data-icon-picker-selected')).toBe('settings')
    expect(wrapper.find('[data-icon-picker-item="arrow-up"]').attributes('data-icon-selected')).toBe('false')
    await wrapper.find('[data-icon-picker-search]').setValue('')
    expect(wrapper.find('[data-icon-picker-item="settings"]').attributes('data-icon-selected')).toBe('true')
    wrapper.unmount()
  })

  it('8. 空图标列表直接呈空态', () => {
    const wrapper = mount(IconPickerDialog, { props: { icons: [] } })
    expect(wrapper.find('[data-icon-picker-empty]').exists()).toBe(true)
    expect(gridNames(wrapper)).toEqual([])
    wrapper.unmount()
  })
})

describe('IconPickerDialog 独立性约束', () => {
  it('9. 组件源码不 import 任何图标池模块', () => {
    const src = fs.readFileSync(path.join(__dirname, 'ui-IconPickerDialog.vue'), 'utf8')
    expect(src).not.toMatch(/workbench-icons/)
    expect(src).not.toMatch(/workbench-orig-icons/)
    expect(src).not.toMatch(/workbench-icon-pool/)
    expect(src).not.toMatch(/icon-pool/)
  })
})
