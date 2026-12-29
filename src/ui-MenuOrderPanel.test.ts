// @vitest-environment jsdom
/**
 * B2 菜单顺序面板：
 * 按菜单段展示菜单项 / 上移下移（边界禁用）/ 显隐开关 / 子菜单搜索开关 /
 * 变更输出一律经 normalizeMenuOrder 归一化（白名单字段、去重、容量、幂等）。
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MenuOrderPanel from './ui-MenuOrderPanel.vue'
import {
  MENU_ORDER_KEYS,
  normalizeMenuOrder,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

function sampleMenus() {
  return {
    tools: [
      { id: 'attach', label: '上传附件', visible: true },
      { id: 'skill', label: '技能' },
      { id: 'clear', label: '清空', visible: true, disabled: true },
    ],
    autoMenu: [{ id: 'auto', label: '自动审批', visible: true }],
    agentMenu: [
      { id: 'agent-a', label: '助手 A', visible: true },
      { id: 'agent-b', label: '助手 B' },
    ],
    modelMenu: [
      { id: 'hy4.1-flash', label: 'Hy4.1 flash', visible: true },
      { id: 'hy4.1-pro', label: 'Hy4.1 pro', visible: false },
    ],
  }
}

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(MenuOrderPanel, {
    props: { modelValue: sampleMenus(), ...props },
  })
}

function lastEmitted(wrapper: ReturnType<typeof mountPanel>, name: string): any {
  const events = wrapper.emitted(name) as unknown[][] | undefined
  if (!events || !events.length) return undefined
  const last = events[events.length - 1]
  return last ? last[0] : undefined
}

function idsOf(payload: Record<string, Array<{ id: string }>> | null, key: string): string[] {
  return ((payload && payload[key]) || []).map((item) => item.id)
}

function buttonsIn(wrapper: ReturnType<typeof mountPanel>, key: string, id: string, hook: string) {
  return wrapper.find(`[data-menu-key="${key}"] [data-menu-item-id="${id}"] [${hook}]`)
}

describe('MenuOrderPanel 渲染与 data-* 钩子', () => {
  it('按 MENU_ORDER_KEYS 渲染四个菜单段与全部菜单项', () => {
    const wrapper = mountPanel()
    expect(wrapper.find('[data-menu-panel]').exists()).toBe(true)
    const keys = wrapper.findAll('[data-menu-key]').map((node) => node.attributes('data-menu-key'))
    expect(keys).toEqual([...MENU_ORDER_KEYS])
    for (const key of MENU_ORDER_KEYS) {
      for (const item of (sampleMenus() as Record<string, Array<{ id: string; label?: string }>>)[key]) {
        const row = wrapper.find(`[data-menu-key="${key}"] [data-menu-item-id="${item.id}"]`)
        expect(row.exists(), `${key}/${item.id} 应渲染`).toBe(true)
        expect(row.text()).toContain(item.label || item.id)
        expect(row.find('[data-menu-up]').exists()).toBe(true)
        expect(row.find('[data-menu-down]').exists()).toBe(true)
        expect(row.find('[data-menu-visible]').exists()).toBe(true)
      }
      expect(wrapper.find(`[data-menu-key="${key}"] [data-menu-search]`).exists(), `${key} 搜索开关`).toBe(true)
    }
    wrapper.unmount()
  })

  it('边界按钮禁用：首项上移禁用、末项下移禁用、中间项均可点', () => {
    const wrapper = mountPanel()
    const upFirst = buttonsIn(wrapper, 'tools', 'attach', 'data-menu-up').element as HTMLButtonElement
    const downLast = buttonsIn(wrapper, 'tools', 'clear', 'data-menu-down').element as HTMLButtonElement
    const upMid = buttonsIn(wrapper, 'tools', 'skill', 'data-menu-up').element as HTMLButtonElement
    const downMid = buttonsIn(wrapper, 'tools', 'skill', 'data-menu-down').element as HTMLButtonElement
    expect(upFirst.disabled).toBe(true)
    expect(downLast.disabled).toBe(true)
    expect(upMid.disabled).toBe(false)
    expect(downMid.disabled).toBe(false)
    wrapper.unmount()
  })
})

describe('MenuOrderPanel 上移 / 下移', () => {
  it('下移中间项：emit update:modelValue 与 change，顺序交换且归一化', async () => {
    const wrapper = mountPanel()
    await buttonsIn(wrapper, 'tools', 'attach', 'data-menu-down').trigger('click')
    const payload = lastEmitted(wrapper, 'update:modelValue')
    expect(idsOf(payload, 'tools')).toEqual(['skill', 'attach', 'clear'])
    expect(lastEmitted(wrapper, 'change')).toEqual(payload)
    expect(payload).toEqual(normalizeMenuOrder(payload))
    // 位移后按钮状态随 DOM 更新：attach 不再可上移到更前？attach 到 index 1 后上移可用、skill 到 index 0 上移禁用
    const upSkill = buttonsIn(wrapper, 'tools', 'skill', 'data-menu-up').element as HTMLButtonElement
    expect(upSkill.disabled).toBe(true)
    expect((buttonsIn(wrapper, 'tools', 'attach', 'data-menu-up').element as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('上移末项：emit 出新顺序；首项点上移不产生新事件', async () => {
    const wrapper = mountPanel()
    await buttonsIn(wrapper, 'tools', 'clear', 'data-menu-up').trigger('click')
    const payload = lastEmitted(wrapper, 'update:modelValue')
    expect(idsOf(payload, 'tools')).toEqual(['attach', 'clear', 'skill'])

    const fresh = mountPanel()
    await buttonsIn(fresh, 'tools', 'attach', 'data-menu-up').trigger('click')
    await buttonsIn(fresh, 'tools', 'clear', 'data-menu-down').trigger('click')
    expect(fresh.emitted('update:modelValue')).toBeUndefined()
    fresh.unmount()
    wrapper.unmount()
  })

  it('跨段移动互不串台：只调整目标段顺序', async () => {
    const wrapper = mountPanel()
    await buttonsIn(wrapper, 'agentMenu', 'agent-b', 'data-menu-up').trigger('click')
    const payload = lastEmitted(wrapper, 'update:modelValue')
    expect(idsOf(payload, 'agentMenu')).toEqual(['agent-b', 'agent-a'])
    expect(idsOf(payload, 'tools')).toEqual(['attach', 'skill', 'clear'])
    expect(idsOf(payload, 'autoMenu')).toEqual(['auto'])
    expect(idsOf(payload, 'modelMenu')).toEqual(['hy4.1-flash', 'hy4.1-pro'])
    wrapper.unmount()
  })
})

describe('MenuOrderPanel 显隐开关', () => {
  it('点击显隐切换 visible 并 emit 归一化结果，可再切回', async () => {
    const wrapper = mountPanel()
    const btn = buttonsIn(wrapper, 'tools', 'attach', 'data-menu-visible')
    expect(btn.attributes('aria-pressed')).toBe('true')
    await btn.trigger('click')
    let payload = lastEmitted(wrapper, 'update:modelValue')
    expect(payload.tools[0]).toMatchObject({ id: 'attach', label: '上传附件', visible: false })
    expect(btn.attributes('aria-pressed')).toBe('false')

    await btn.trigger('click')
    payload = lastEmitted(wrapper, 'update:modelValue')
    expect(payload.tools[0]).toMatchObject({ id: 'attach', label: '上传附件', visible: true })
    expect(payload).toEqual(normalizeMenuOrder(payload))
    wrapper.unmount()
  })

  it('未声明 visible 的菜单项默认显示，切换后写出显式布尔值', async () => {
    const wrapper = mountPanel()
    const btn = buttonsIn(wrapper, 'tools', 'skill', 'data-menu-visible')
    expect(btn.attributes('aria-pressed')).toBe('true')
    await btn.trigger('click')
    const payload = lastEmitted(wrapper, 'update:modelValue')
    expect(payload.tools[1]).toEqual({ id: 'skill', label: '技能', visible: false })
    wrapper.unmount()
  })
})

describe('MenuOrderPanel 子菜单搜索开关', () => {
  it('search props 驱动每段复选框，切换 emit update:search 完整四键布尔映射', async () => {
    const wrapper = mountPanel({ search: { tools: true, bogus: true } })
    const toolsBox = wrapper.find('[data-menu-search="tools"]')
    const autoBox = wrapper.find('[data-menu-search="autoMenu"]')
    expect((toolsBox.element as HTMLInputElement).checked).toBe(true)
    expect((autoBox.element as HTMLInputElement).checked).toBe(false)

    await autoBox.setValue(true)
    expect(lastEmitted(wrapper, 'update:search')).toEqual({
      tools: true,
      autoMenu: true,
      agentMenu: false,
      modelMenu: false,
    })

    await toolsBox.setValue(false)
    expect(lastEmitted(wrapper, 'update:search')).toEqual({
      tools: false,
      autoMenu: true,
      agentMenu: false,
      modelMenu: false,
    })
    wrapper.unmount()
  })

  it('搜索开关独立于顺序事件：切换搜索不改写菜单顺序 payload', async () => {
    const wrapper = mountPanel()
    await wrapper.find('[data-menu-search="modelMenu"]').setValue(true)
    expect(lastEmitted(wrapper, 'update:modelValue')).toBeUndefined()
    expect(lastEmitted(wrapper, 'update:search')).toEqual({
      tools: false,
      autoMenu: false,
      agentMenu: false,
      modelMenu: true,
    })
    wrapper.unmount()
  })
})

describe('MenuOrderPanel 归一化白名单输出', () => {
  it('脏输入：未知段/未知字段/非法 id/重复 id 被清洗，仅渲染合法项', () => {
    const dirty = {
      tools: [
        { id: 'attach', label: '  上传附件  ', visible: true, icon: 'drop-me', extra: 1 },
        { id: 'bad id', label: '空格' },
        { id: '__proto__', label: '危险' },
        { id: 'attach', label: '重复项' },
        { id: 'ok-1', label: 'x'.repeat(121), visible: 'yes' },
      ],
      bogus: [{ id: 'ghost', label: '幽灵' }],
    }
    const wrapper = mountPanel({ modelValue: dirty })
    expect(wrapper.findAll('[data-menu-item-id]').map((node) => node.attributes('data-menu-item-id')))
      .toEqual(['attach', 'ok-1'])
    expect(wrapper.find('[data-menu-key="bogus"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('drop-me')
    expect(wrapper.text()).not.toContain('幽灵')

    const payload = normalizeMenuOrder(dirty)
    expect(payload).toEqual({
      tools: [
        { id: 'attach', label: '上传附件', visible: true },
        { id: 'ok-1' },
      ],
    })
    wrapper.unmount()
  })

  it('脏输入上下移后 emit 结果只含白名单字段且幂等', async () => {
    const dirty = {
      tools: [
        { id: 'attach', label: '上传附件', visible: true, icon: 'drop-me' },
        { id: 'skill', label: '技能', disabled: true, shadow: { nested: true } },
      ],
      modelMenu: [
        { id: 'hy4.1-flash', label: 'Hy4.1 flash', visible: false, secret: 1 },
      ],
      unknownKey: [{ id: 'x', label: 'X' }],
    }
    const wrapper = mountPanel({ modelValue: dirty })
    await buttonsIn(wrapper, 'tools', 'skill', 'data-menu-up').trigger('click')
    const payload = lastEmitted(wrapper, 'update:modelValue')
    expect(payload).toEqual({
      tools: [
        { id: 'skill', label: '技能', disabled: true },
        { id: 'attach', label: '上传附件', visible: true },
      ],
      modelMenu: [{ id: 'hy4.1-flash', label: 'Hy4.1 flash', visible: false }],
    })
    expect(Object.keys(payload)).toEqual(['tools', 'modelMenu'])
    for (const list of Object.values(payload) as Array<Array<Record<string, unknown>>>) {
      for (const item of list) {
        for (const field of Object.keys(item)) {
          expect(['id', 'label', 'visible', 'disabled']).toContain(field)
        }
      }
    }
    expect(normalizeMenuOrder(payload)).toEqual(payload)
    wrapper.unmount()
  })

  it('空/非法 modelValue 渲染空段且不抛错', () => {
    const wrapper = mountPanel({ modelValue: null })
    expect(wrapper.findAll('[data-menu-item-id]')).toHaveLength(0)
    expect(wrapper.findAll('[data-menu-key]')).toHaveLength(MENU_ORDER_KEYS.length)
    wrapper.unmount()
  })
})
