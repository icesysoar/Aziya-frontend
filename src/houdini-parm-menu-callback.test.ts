// @vitest-environment jsdom
// houdini-parm-menu-callback.test.ts — 票 02（G6）：菜单参数 / callback script / Autoscope 真实生效
// 验收：① 菜单字段只让从名单里选、选值经 emit('set') 写回并随保存还原、名单外旧值明确拒绝；
//      ② 声明 callback 的参数在 setVal 或按钮按下时真实执行一次且结果可断言，无声明不触发；
//      ③ Autoscope 条件变化时可见/禁用实时切换，条件不满足的键不参与保存（剔除）。
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import CapabilityPanel from './ui-CapabilityPanel.vue'
import {
  autoscopeStateOf,
  autoscopeVisibleOf,
  checkMenuValue,
  filterSavableValues,
  menuOptionsOf,
  menuValueErrorOf,
  runParmCallback,
} from './node-parm-actions.ts'

describe('① 菜单参数：只选名单内、写回可还原、名单外旧值不被悄悄接受', () => {
  it('menuOptionsOf 归一各种声明；checkMenuValue 拒绝名单外值并给原因', () => {
    const parm = {
      key: 'mode',
      menu: ['plain', { value: 'dated', label: '带日期' }, { value: 'live', label: '实时' }],
    }
    expect(menuOptionsOf(parm, {})).toEqual([
      { value: 'plain', label: 'plain' },
      { value: 'dated', label: '带日期' },
      { value: 'live', label: '实时' },
    ])
    // 动态名单：menu 写另一个参数键，从 values 取
    expect(menuOptionsOf({ key: 'x', menu: 'choices' }, { choices: ['a', 'b'] })).toEqual([
      { value: 'a', label: 'a' },
      { value: 'b', label: 'b' },
    ])
    // 映射表写法
    expect(menuOptionsOf({ key: 'x', menu: { geo: '几何', img: '图像' } })).toEqual([
      { value: 'geo', label: '几何' },
      { value: 'img', label: '图像' },
    ])
    // 名单内：保留原始类型；名单外：明确拒绝
    expect(checkMenuValue(parm, {}, 'dated')).toEqual({ ok: true, value: 'dated' })
    const bad = checkMenuValue(parm, {}, 'legacy')
    expect(bad.ok).toBe(false)
    expect(bad.reason).toContain('不在菜单选项内')
    expect(bad.allowed).toEqual(['plain', 'dated', 'live'])
    expect(menuValueErrorOf({ ...parm, key: 'mode' }, { mode: 'legacy' })).toContain('不在菜单选项内')
    expect(menuValueErrorOf(parm, { mode: 'dated' })).toBeNull()
  })

  it('面板把菜单字段渲染成注册表下拉（AnSelect），选值 emit set；重开按存值还原', async () => {
    const panel = {
      fields: [
        { key: 'mode', label: '模式', options: ['plain', { value: 'dated', label: '带日期' }] },
      ],
    }
    const wrapper = mount(CapabilityPanel, {
      props: { panel, values: { mode: 'plain' }, comfy: true },
      attachTo: document.body,
    })
    // 没写 kind 也按菜单声明落 select 型控件（AnSelect），不是文本框
    expect(wrapper.find('[data-port="mode"] .an-select').exists()).toBe(true)
    await wrapper.get('[data-port="mode"] .an-select__trigger').trigger('click')
    await nextTick()
    expect(document.body.textContent).toContain('plain')
    expect(document.body.textContent).toContain('带日期')
    const dated = [...document.querySelectorAll('.alpha-select-pop__item')].find((el) => el.textContent?.includes('带日期'))
    expect(dated).toBeTruthy()
    dated!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['mode', 'dated']])
    wrapper.unmount()

    // 模拟保存后重开：values 带着存下来的 'dated' → 下拉显示对应标签
    const reopened = mount(CapabilityPanel, {
      props: { panel, values: { mode: 'dated' }, comfy: true },
      attachTo: document.body,
    })
    expect(reopened.get('[data-port="mode"] .an-select__value').text()).toBe('带日期')
    reopened.unmount()
  })

  it('旧值不在名单里：面板明确标红拒绝，且名单外新值不被写回', async () => {
    const panel = {
      fields: [{ key: 'mode', label: '模式', menu: ['plain', 'dated'] }],
    }
    const wrapper = mount(CapabilityPanel, {
      props: { panel, values: { mode: 'legacy' }, comfy: true },
      attachTo: document.body,
    })
    const row = wrapper.get('[data-port="mode"]')
    expect(row.attributes('data-menu-invalid')).toBe('true')
    expect(wrapper.get('.cap-panel__error').text()).toContain('不在菜单选项内')

    // 名单外新值经 setVal 进入也被拒绝（不 emit、错误摆出来）
    ;(wrapper.vm as any).setVal('mode', 'hacker')
    await nextTick()
    expect(wrapper.emitted('set')).toBeUndefined()
    expect(wrapper.get('.cap-panel__error').text()).toContain('hacker')

    // 名单内的值正常写回
    ;(wrapper.vm as any).setVal('mode', 'dated')
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['mode', 'dated']])
    wrapper.unmount()
  })
})

describe('② callback script：值变化/按钮按下真实执行一次，无声明不触发', () => {
  it('runParmCallback 解释脚本并给出可断言结果；无 callback 声明 ⇒ ran=false 不触发', () => {
    expect(runParmCallback({ key: 'width' }, { key: 'width', value: '2', values: { width: '2' } }))
      .toEqual({ ran: false, ok: true, effects: {} })

    const out = runParmCallback(
      { key: 'width', callback: "area = ch('width') * ch('height')\narea / 2" },
      { key: 'width', value: '6', values: { width: '6', height: '4' } },
    )
    expect(out.ran).toBe(true)
    expect(out.ok).toBe(true)
    expect(out.effects).toEqual({ area: 24 })
    expect(out.result).toBe(12)

    // 键可带 multiparm 实例后缀，用 set('键', 表达式)
    const mp = runParmCallback(
      { key: 'width', callback: "set('spare_name#2', ch('width') + 1)" },
      { key: 'width', value: '6', values: { width: '6' } },
    )
    expect(mp.ok).toBe(true)
    expect(mp.effects).toEqual({ 'spare_name#2': 7 })

    // 只在 press 触发的声明，值变化(set)时不跑
    const pressOnly = { key: 'go', callback: { script: 'pressed = 1', on: 'press' as const } }
    expect(runParmCallback(pressOnly, { key: 'go', values: {} }).ran).toBe(false)
    const pressed = runParmCallback(pressOnly, { key: 'go', values: {}, trigger: 'press' })
    expect(pressed.ran).toBe(true)
    expect(pressed.effects).toEqual({ pressed: 1 })

    // 失败不静默：未知函数给出 ok=false 与原因
    const broken = runParmCallback({ key: 'w', callback: "nearest('w')" }, { key: 'w', value: '1', values: { w: '1' } })
    expect(broken.ran).toBe(true)
    expect(broken.ok).toBe(false)
    expect(broken.error).toContain('nearest')
  })

  it('面板：setVal 触发回调一次并写回 effects；按钮按下触发一次；无声明不触发', async () => {
    const panel = {
      fields: [
        { key: 'width', label: '宽度', kind: 'text', callback: "area = ch('width') * ch('height')" },
        { key: 'height', label: '高度', kind: 'text' },
        { key: 'go', label: '执行', kind: 'button', action: 'run', callback: 'pressed = 1' },
        { key: 'idle', label: '无回调按钮', kind: 'button', action: 'none' },
      ],
    }
    const wrapper = mount(CapabilityPanel, {
      props: { panel, values: { width: '2', height: '4', go: '', idle: '' }, comfy: true },
      attachTo: document.body,
    })

    // 值变化：原值先写回，回调执行一次写出 area
    await wrapper.get('[data-port="width"] input').setValue('5')
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['width', '5'], ['area', 20]])
    expect((wrapper.vm as any).callbackResults.width).toMatchObject({ ran: true, ok: true, result: 20 })

    // 无 callback 声明的参数：只写回自身，不触发任何回调
    await wrapper.get('[data-port="height"] input').setValue('7')
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['width', '5'], ['area', 20], ['height', '7']])
    expect((wrapper.vm as any).callbackResults.height).toBeUndefined()

    // 按钮按下：执行 callback script 一次并写回 effects
    await wrapper.get('[data-port="go"] button').trigger('click')
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['width', '5'], ['area', 20], ['height', '7'], ['pressed', 1]])
    expect((wrapper.vm as any).callbackResults.go).toMatchObject({ ran: true, ok: true, result: 1 })

    // 无 callback 声明的按钮：按下不产生任何写回/回调结果
    await wrapper.get('[data-port="idle"] button').trigger('click')
    await nextTick()
    expect(wrapper.emitted('set')).toHaveLength(4)
    expect((wrapper.vm as any).callbackResults.idle).toBeUndefined()
    wrapper.unmount()
  })
})

describe('③ Autoscope：可见/禁用实时切换，条件不满足不参与保存', () => {
  it('纯函数判定 hide/disable，filterSavableValues 剔除条件不满足的键', () => {
    const fields = [
      { key: 'mode' },
      { key: 'extra', autoscope: { key: 'mode', equals: 'on' } },
      { key: 'danger', autoscope: { when: { key: 'mode', equals: 'on' }, action: 'disable' } },
      { key: 'plain' },
    ]
    const off = { mode: 'off', extra: 'x', danger: 'y', plain: 'z', '__multiparm_count__:g': 2 }
    const on = { ...off, mode: 'on' }

    expect(autoscopeVisibleOf(fields[1], off)).toBe(false)
    expect(autoscopeVisibleOf(fields[1], on)).toBe(true)
    expect(autoscopeStateOf(fields[1], off)).toEqual({
      declared: true, satisfied: false, visible: false, disabled: false, action: 'hide',
    })
    // disable 档：不满足时仍可见但禁用
    expect(autoscopeVisibleOf(fields[2], off)).toBe(true)
    expect(autoscopeStateOf(fields[2], off)).toEqual({
      declared: true, satisfied: false, visible: true, disabled: true, action: 'disable',
    })
    expect(autoscopeStateOf(fields[2], on).disabled).toBe(false)
    // 未声明 autoscope 的字段恒可见可用
    expect(autoscopeStateOf(fields[0], off)).toEqual({
      declared: false, satisfied: true, visible: true, disabled: false, action: 'hide',
    })

    // 不满足（隐藏的 extra、禁用的 danger）都不参与保存；未声明的键/份数键保留
    expect(filterSavableValues(fields, off)).toEqual({
      mode: 'off', plain: 'z', '__multiparm_count__:g': 2,
    })
    expect(filterSavableValues(fields, on)).toEqual(on)

    // 多条件数组按 AND
    const multi = { key: 'm', autoscope: [{ key: 'a', equals: 1 }, { key: 'b', equals: 2 }] }
    expect(autoscopeVisibleOf(multi, { a: 1, b: 2 })).toBe(true)
    expect(autoscopeVisibleOf(multi, { a: 1, b: 3 })).toBe(false)
  })

  it('面板随 values 实时切换可见/禁用；隐藏或禁用的键不写回、不参与保存', async () => {
    const panel = {
      fields: [
        { key: 'mode', label: '模式', kind: 'select', options: ['on', 'off'] },
        { key: 'extra', label: '额外', kind: 'text', autoscope: { key: 'mode', equals: 'on' } },
        { key: 'danger', label: '危险项', kind: 'text', autoscope: { when: { key: 'mode', equals: 'on' }, action: 'disable' } },
        { key: 'plain', label: '普通', kind: 'text' },
      ],
    }
    const offValues = { mode: 'off', extra: 'x', danger: 'y', plain: 'z' }
    const wrapper = mount(CapabilityPanel, {
      props: { panel, values: offValues, comfy: true },
      attachTo: document.body,
    })
    const savableNow = () => {
      const fn = (wrapper.vm as any).savableOf
      return fn(offValues)
    }

    // 条件不满足：extra 隐藏不渲染；danger 可见但禁用
    expect(wrapper.find('[data-port="extra"]').exists()).toBe(false)
    expect(wrapper.find('[data-port="danger"]').exists()).toBe(true)
    expect(wrapper.get('[data-port="danger"] input').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-port="danger"]').classes()).toContain('cap-panel__row--disabled')
    expect(savableNow()).toEqual({ mode: 'off', plain: 'z' })
    expect((wrapper.vm as any).savableValues).toEqual({ mode: 'off', plain: 'z' })

    // 隐藏/禁用参数经 setVal 也不写回
    ;(wrapper.vm as any).setVal('extra', 'hack')
    ;(wrapper.vm as any).setVal('danger', 'hack')
    await nextTick()
    expect(wrapper.emitted('set')).toBeUndefined()

    // 上下文变化 ⇒ 实时切换：extra 出现、danger 解除禁用、两键重新可保存
    const onValues = { mode: 'on', extra: 'x', danger: 'y', plain: 'z' }
    await wrapper.setProps({ values: onValues })
    await nextTick()
    expect(wrapper.find('[data-port="extra"]').exists()).toBe(true)
    expect(wrapper.get('[data-port="danger"] input').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-port="danger"]').classes()).not.toContain('cap-panel__row--disabled')
    expect((wrapper.vm as any).savableOf(onValues)).toEqual(onValues)
    expect((wrapper.vm as any).savableValues).toEqual(onValues)

    // 条件满足后写回恢复
    ;(wrapper.vm as any).setVal('extra', 'changed')
    ;(wrapper.vm as any).setVal('danger', 'ok')
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['extra', 'changed'], ['danger', 'ok']])

    // 再切回不满足：extra 再次隐藏，danger 再次禁用
    await wrapper.setProps({ values: offValues })
    await nextTick()
    expect(wrapper.find('[data-port="extra"]').exists()).toBe(false)
    expect(wrapper.get('[data-port="danger"] input').attributes('disabled')).toBeDefined()
    expect((wrapper.vm as any).savableOf(offValues)).toEqual({ mode: 'off', plain: 'z' })
    wrapper.unmount()
  })
})
