// @vitest-environment jsdom
/**
 * Agent 通用参数槽位新增两型控件的回归闸：
 *  · multi-select —— 多值集合（允许工具 / 技能引用 / 项目作用域）
 *  · struct-list  —— 结构化列表（MCP 连接器 / 自定义模型通道）
 * 这两型是 `通用Agent参数槽位表.md` 第四节点出的壳控件缺口；
 * 本测试先于实现写，锁的是「词表收词 + 分派到正确型 + 传参形状」，不镜像组件内部。
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import {
  UI_TYPE_IDS,
  UI_TYPES,
  controlOf,
  controlProps,
  planForKind,
  planWidgetControl,
  uiTypeOf,
} from './core-registry.ts'

describe('多值集合 multi-select 收词与分派', () => {
  it('官方词表收下 multi-select，且历史别名归一到它', () => {
    expect(UI_TYPE_IDS).toContain('multi-select')
    expect(uiTypeOf('multi-select')).toBe('multi-select')
    // 包作者可能写的三种旧词都要落到同一型，不许各自长出新控件
    expect(uiTypeOf('multiselect')).toBe('multi-select')
    expect(uiTypeOf('multi_select')).toBe('multi-select')
    expect(uiTypeOf('tags')).toBe('multi-select')
  })

  it('注册表有这一型：取得到组件、有锁、声明了 multiple 属性', () => {
    const spec = UI_TYPES['multi-select']
    expect(spec).toBeTruthy()
    expect(spec.component).toBeTruthy()
    expect(spec.lock).toBeTruthy()
    expect(spec.props).toContain('multiple')
    expect(spec.props).toContain('options')
    expect(typeof controlOf('multi-select')).toBe('object')
  })

  it('分派：field.kind=multi-select 带候选 → 选这一型并透传 multiple', () => {
    const plan = planForKind('multi-select', { options: ['read', 'write', 'admin'] })
    expect(plan?.type).toBe('multi-select')
    expect(plan?.options).toEqual(['read', 'write', 'admin'])
    expect(plan?.multiple).toBe(true)
  })

  it('传参：值是数组、选项是透传的数组、multiple 真', () => {
    const plan = planForKind('multi-select', { options: ['a', 'b'] })!
    const props = controlProps(plan, { value: ['a', 'b'] })
    expect(props.modelValue).toEqual(['a', 'b'])
    expect(props.options).toEqual(['a', 'b'])
    expect(props.multiple).toBe(true)
  })

  it('空值兜底成空数组，不把字符串丢进去', () => {
    const plan = planForKind('multi-select', { options: ['a'] })!
    const props = controlProps(plan, { value: '' })
    expect(props.modelValue).toEqual([])
  })

  it('字符串值的旧数据不炸，归一成单元素数组', () => {
    const plan = planForKind('multi-select', { options: ['a'] })!
    const props = controlProps(plan, { value: 'a' })
    expect(props.modelValue).toEqual(['a'])
  })
})

describe('结构化列表 struct-list 收词与分派', () => {
  it('官方词表收下 struct-list 及别名', () => {
    expect(UI_TYPE_IDS).toContain('struct-list')
    expect(uiTypeOf('struct-list')).toBe('struct-list')
    expect(uiTypeOf('structlist')).toBe('struct-list')
    expect(uiTypeOf('struct_list')).toBe('struct-list')
  })

  it('注册表有这一型：取得到组件、有锁、声明 fields 契约', () => {
    const spec = UI_TYPES['struct-list']
    expect(spec).toBeTruthy()
    expect(spec.component).toBeTruthy()
    expect(spec.lock).toBeTruthy()
    expect(spec.props).toContain('fields')
    expect(spec.props).toContain('modelValue')
    expect(typeof controlOf('struct-list')).toBe('object')
  })

  it('分派：meta.fields 定义列结构，透传到 plan', () => {
    const fields = [
      { key: 'command', label: '命令', kind: 'text' },
      { key: 'timeout', label: '超时', kind: 'number' },
    ]
    const plan = planForKind('struct-list', { fields })
    expect(plan?.type).toBe('struct-list')
    expect(plan?.fields).toEqual(fields)
  })

  it('传参：fields 与多行值都透传给组件', () => {
    const fields = [{ key: 'name', label: '名称', kind: 'text' }]
    const plan = planForKind('struct-list', { fields })!
    const value = [{ name: 'wm' }, { name: 'chrome' }]
    const props = controlProps(plan, { value })
    expect(props.fields).toEqual(fields)
    expect(props.modelValue).toEqual(value)
  })

  it('空值兜底成空数组', () => {
    const plan = planForKind('struct-list', { fields: [] })!
    const props = controlProps(plan, { value: '' })
    expect(props.modelValue).toEqual([])
  })
})

describe('不回归既有控件', () => {
  it('单选 select 仍是单选，没有 multiple 副作用', () => {
    const plan = planForKind('select', { options: ['a', 'b'] })!
    expect(plan.type).toBe('select')
    const props = controlProps(plan, { value: 'a' })
    expect((props as Record<string, unknown>).multiple).toBeUndefined()
    expect(props.modelValue).toBe('a')
  })

  it('widget 数组候选仍落 select，不被多选型抢走', () => {
    const plan = planWidgetControl(['a', 'b'], {})
    expect(plan?.type).toBe('select')
  })
})

describe('组件能真正渲染（不是空壳注册）', () => {
  it('multi-select 组件挂载后吐出多选属性和候选', async () => {
    const Comp = controlOf('multi-select')
    const wrapper = mount(Comp, {
      props: { modelValue: ['a'], options: ['a', 'b'], multiple: true },
    })
    // 组件真的吐出了 AnSelect 的根节点（多选型复用同一实现，不另造控件）
    expect(wrapper.classes()).toContain('an-select')
    // 多选读的是「已选 N 项」而不是把值串撑进格子（AnSelect 既有口径）
    expect(wrapper.text()).toContain('已选 1 项')
    expect(wrapper.attributes('data-value')).toBe('a')
    wrapper.unmount()
  })

  it('struct-list 组件按 fields 渲染出列头与已有行', async () => {
    const Comp = controlOf('struct-list')
    const fields = [{ key: 'name', label: '名称', kind: 'text' }]
    const wrapper = mount(Comp, {
      props: { modelValue: [{ name: 'wm' }], fields },
    })
    expect(wrapper.attributes('data-an-struct-list')).toBeDefined()
    expect(wrapper.text()).toContain('名称')
    // 行值落在单元格 input 的 value 上（不是文本节点）
    const cellInput = wrapper.find('.an-struct-list__cell input')
    expect((cellInput.element as HTMLInputElement).value).toBe('wm')
    // 有删除按钮 = 这是一条真实可编辑的行，不是空壳
    expect(wrapper.findAll('.an-struct-list__del').length).toBe(1)
    wrapper.unmount()
  })
})
