// @vitest-environment jsdom
// houdini-parm-actions-wired.test.ts — G6 真机渲染链接通：参数计划透传 + HoudiniParamEditor 实装
// 验收：菜单参数落注册表 select（AnSelect）并拒收名单外值；callback 真执行一次（含 multiparm 实例键）；
//      Autoscope hide/disable 随值实时切换；无声明参数不触发任何附加行为。
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { planParamRows } from './node-param-plan.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'

type Wrapper = ReturnType<typeof mount>
const cellOf = (w: Wrapper, key: string) => w.find(`.hpe-cell[data-port="${key}"]`)
const setEvents = (w: Wrapper) => (w.emitted('set') || []) as unknown[][]

describe('G6 菜单参数：真实编辑器落注册表 select、拒收名单外值', () => {
  it('参数计划把 menu/callback/autoscope 收进 parmActions，不污染控件 props', () => {
    const def = {
      input_order: { required: ['mode'], optional: [] },
      input: {
        required: {
          mode: ['STRING', {
            default: 'plain',
            menu: ['plain', { value: 'dated', label: '带日期' }],
            callback: { script: 'other = value', on: 'set' },
            autoscope: { key: 'flag', equals: 1 },
          }],
        },
      },
    }
    const rows = planParamRows(def, { flag: 1 })
    expect(rows).toHaveLength(1)
    expect(rows[0].parmActions).toEqual({
      menu: ['plain', { value: 'dated', label: '带日期' }],
      callback: { script: 'other = value', on: 'set' },
      autoscope: { key: 'flag', equals: 1 },
    })
    expect(rows[0].props.menu).toBeUndefined()
    expect(rows[0].props.callback).toBeUndefined()
    expect(rows[0].props.autoscope).toBeUndefined()
  })

  it('声明 menu 的 text 参数渲染为 AnSelect；名单外旧值明确标错；选名单内值只 emit 自身一次', () => {
    const parms: HoudiniParm[] = [
      {
        key: 'mode', label: '模式', value: 'legacy', control: 'text',
        parmActions: { menu: ['plain', { value: 'dated', label: '带日期' }] },
      },
    ]
    const w = mount(HoudiniParamEditor, { props: { parms, values: { mode: 'legacy' } } })
    const cell = cellOf(w, 'mode')
    expect(cell.exists()).toBe(true)
    const sel = w.findComponent({ name: 'AnSelect' })
    expect(sel.exists()).toBe(true)
    expect(cell.find('.hpe-cell__error').text()).toContain('不在菜单选项内')
    sel.vm.$emit('update:modelValue', 'dated')
    expect(setEvents(w)).toEqual([['mode', 'dated']])
  })

  it('名单外新值被拒收：不 emit、明确报错（不悄悄接受）', async () => {
    const parms: HoudiniParm[] = [
      { key: 'mode', label: '模式', value: 'plain', control: 'text', parmActions: { menu: ['plain', 'dated'] } },
    ]
    const w = mount(HoudiniParamEditor, { props: { parms, values: { mode: 'plain' } } })
    expect(cellOf(w, 'mode').find('.hpe-cell__error').exists()).toBe(false)
    w.findComponent({ name: 'AnSelect' }).vm.$emit('update:modelValue', 'legacy')
    await nextTick()
    expect(w.emitted('set')).toBeUndefined()
    expect(cellOf(w, 'mode').find('.hpe-cell__error').text()).toContain('不在菜单选项内')
  })
})

describe('G6 callback script：值变化执行一次，无声明不触发，multiparm 实例不串份', () => {
  it('声明 callback 的参数改动后回调真执行一次并写回 effects；无声明参数只 emit 自身', async () => {
    const parms: HoudiniParm[] = [
      { key: 'a', label: 'A', value: 'x', control: 'text', parmActions: { callback: { script: 'b = value + 1', on: 'set' } } },
      { key: 'b', label: 'B', value: 'y', control: 'text' },
    ]
    const w = mount(HoudiniParamEditor, { props: { parms, values: { a: 'x', b: 'y' } } })
    await cellOf(w, 'a').find('input').setValue('5')
    const evs = setEvents(w)
    expect(evs[0]).toEqual(['a', '5'])
    expect(evs).toContainEqual(['b', 6])
    expect(evs.filter((e) => e[0] === 'b')).toHaveLength(1)
    const before = evs.length
    await cellOf(w, 'b').find('input').setValue('zzz')
    expect(setEvents(w).slice(before)).toEqual([['b', 'zzz']])
  })

  it('multiparm 实例上的回调只落当前份实例键，不改别的份', async () => {
    const parms: HoudiniParm[] = [
      {
        key: 'name', label: '名称', value: 'box', control: 'text', folder: '备用输入', folderType: 'multiparm',
        parmActions: { callback: { script: 'twin = value', on: 'set' } },
      },
      { key: 'twin', label: '孪生', value: '', control: 'text', folder: '备用输入', folderType: 'multiparm' },
    ]
    const w = mount(HoudiniParamEditor, {
      props: {
        parms,
        values: {
          '__multiparm_count__:备用输入': 2,
          'name#1': 'a', 'twin#1': 'a1',
          'name#2': 'b', 'twin#2': 'b2',
        },
      },
    })
    await cellOf(w, 'name#2').find('input').setValue('7')
    const evs = setEvents(w)
    expect(evs).toContainEqual(['name#2', '7'])
    expect(evs).toContainEqual(['twin#2', 7])
    expect(evs.some((e) => String(e[0]).endsWith('#1'))).toBe(false)
  })
})

describe('G6 Autoscope：条件变化实时隐藏/禁用', () => {
  it('hide 档不满足时整行消失、恢复后回来；disable 档仍显示但禁用', async () => {
    const parms: HoudiniParm[] = [
      { key: 'flag', label: '开关', value: 'on', control: 'text', parmActions: { menu: ['on', 'off'] } },
      { key: 'x', label: 'X', value: '1', control: 'text', parmActions: { autoscope: { key: 'flag', equals: 'on' } } },
      { key: 'y', label: 'Y', value: '2', control: 'text', parmActions: { autoscope: { key: 'flag', equals: 'on', action: 'disable' } } },
    ]
    const w = mount(HoudiniParamEditor, { props: { parms, values: { flag: 'on', x: '1', y: '2' } } })
    expect(cellOf(w, 'x').exists()).toBe(true)
    expect(cellOf(w, 'y').exists()).toBe(true)
    expect(cellOf(w, 'y').classes()).not.toContain('is-disabled')

    await w.setProps({ values: { flag: 'off', x: '1', y: '2' } })
    expect(cellOf(w, 'x').exists()).toBe(false)
    expect(cellOf(w, 'y').exists()).toBe(true)
    expect(cellOf(w, 'y').classes()).toContain('is-disabled')

    await w.setProps({ values: { flag: 'on', x: '1', y: '2' } })
    expect(cellOf(w, 'x').exists()).toBe(true)
    expect(cellOf(w, 'y').classes()).not.toContain('is-disabled')
  })
})
