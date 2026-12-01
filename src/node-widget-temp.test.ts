// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

vi.mock('./node-capability.ts', () => ({
  registerNodeCapability: vi.fn(() => () => {}),
}))
vi.mock('./core-capability-renderers.ts', () => ({
  registerUsageRenderer: vi.fn(() => () => {}),
}))

import { controlProps, planForKind } from './core-registry.ts'
import { createWidget } from './node-widget-renderers.ts'
import {
  listTempWidgets,
  lookupTempWidget,
  registerTempWidget,
  unregisterTempWidgetsByPkg,
} from './node-widget-temp.ts'
import {
  registerShellPackage,
  unregisterAllShellPackages,
  unregisterShellPackage,
} from './shell-package-runtime.ts'
import { panelFieldsOfWidgets } from './ui-panel-field.ts'
import CapabilityPanel from './ui-CapabilityPanel.vue'

const TempWidget = defineComponent({
  name: 'TempWidgetFixture',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: Boolean,
    placeholder: String,
    options: Array,
    min: Number,
    max: Number,
    step: Number,
    rows: Number,
    datalist: Array,
    mode: String,
    label: String,
    nodeColor: String,
    fallback: String,
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('button', {
      class: 'temp-widget-fixture',
      disabled: props.disabled,
      'data-options': JSON.stringify(props.options || []),
      'data-min': String(props.min ?? ''),
      'data-max': String(props.max ?? ''),
      'data-step': String(props.step ?? ''),
      'data-rows': String(props.rows ?? ''),
      'data-datalist': JSON.stringify(props.datalist || []),
      'data-mode': props.mode || '',
      'data-placeholder': props.placeholder || '',
      onClick: () => emit('update:modelValue', 'next'),
    }, String(props.modelValue ?? ''))
  },
})

afterEach(() => {
  unregisterAllShellPackages()
  unregisterTempWidgetsByPkg('temp-fixture')
  document.body.replaceChildren()
})

describe('临时控件注册与生命周期', () => {
  it('registerWidget 返回清理函数，单包卸载与重载不留旧注册', async () => {
    const manifest = {
      specVersion: 2 as const,
      id: 'temp-fixture',
      name: '临时控件夹具',
      version: '1.0.0',
      entry: 'index.mjs' as const,
      types: ['temp-fixture.node'],
      workflows: ['workflows/test.json'],
    }
    let packageDispose: (() => void) | undefined
    const module = {
      manifest,
      register(ctx: Parameters<NonNullable<import('./shell-package-runtime.ts').ShellPackageModule['register']>>[0]) {
        packageDispose = ctx.registerWidget('temp-fixture.widget', TempWidget, { title: '夹具控件' })
        ctx.registerNode({
          type: 'temp-fixture.node',
          title: '夹具节点',
          widgets: { value: { type: 'temp-fixture.widget', default: 'old' } },
          inputs: {},
          outputs: {},
        })
      },
    }

    await registerShellPackage('temp-fixture', module)
    expect(lookupTempWidget('temp-fixture.widget')?.component).toBe(TempWidget)
    expect(packageDispose).toBeTypeOf('function')

    expect(unregisterShellPackage('temp-fixture')).toBe(true)
    expect(lookupTempWidget('temp-fixture.widget')).toBeNull()
    expect(planForKind('temp-fixture.widget')).toBeNull()

    const oldPackageDispose = packageDispose
    await registerShellPackage('temp-fixture', module)
    expect(listTempWidgets().filter((entry) => entry.pkg === 'temp-fixture')).toHaveLength(1)
    oldPackageDispose?.()
    expect(lookupTempWidget('temp-fixture.widget')?.component).toBe(TempWidget)
  })

  it('旧清理函数不会误删同包重载后的新组件', () => {
    const oldDispose = registerTempWidget('temp-fixture.widget', 'temp-fixture', TempWidget)
    oldDispose()
    const newDispose = registerTempWidget('temp-fixture.widget', 'temp-fixture', TempWidget)
    oldDispose()
    expect(lookupTempWidget('temp-fixture.widget')?.component).toBe(TempWidget)
    newDispose()
    expect(lookupTempWidget('temp-fixture.widget')).toBeNull()
  })
})

describe('临时控件元数据契约', () => {
  it('同一控件词可按参数透传不同 options 与数值元数据', () => {
    registerTempWidget('temp-fixture.family', 'temp-fixture', TempWidget)
    const options = [{ label: '文本', value: 'text' }, { label: '表格', value: 'table' }]
    const plan = planForKind('temp-fixture.family', {
      options,
      min: 0,
      max: 2,
      step: 0.1,
      rows: 5,
      datalist: ['alpha', 'beta'],
      mode: 'provider',
      placeholder: '请选择',
    })

    expect(plan).toMatchObject({
      type: '__temp',
      temp: true,
      props: { options, min: 0, max: 2, step: 0.1, rows: 5, datalist: ['alpha', 'beta'], mode: 'provider', placeholder: '请选择' },
    })
    const props = controlProps(plan!, { value: 'old', disabled: true, label: 'value', nodeColor: '#123456', placeholder: '宿主占位', rows: '7' as unknown as number })
    expect(props).toMatchObject({
      modelValue: 'old',
      disabled: true,
      options,
      min: 0,
      max: 2,
      step: 0.1,
      rows: 5,
      datalist: ['alpha', 'beta'],
      mode: 'provider',
      placeholder: '请选择',
      label: 'value',
      nodeColor: '#123456',
    })

    const second = planForKind('temp-fixture.family', { options: [{ label: 'A', value: 'a' }], step: 1 })
    expect(second?.props?.options).toEqual([{ label: 'A', value: 'a' }])
    expect(second?.props?.step).toBe(1)
  })

  it('临时控件声明的 fallback 与 nodeColor 优先于宿主默认值', () => {
    registerTempWidget('temp-fixture.color', 'temp-fixture', TempWidget)
    const plan = planForKind('temp-fixture.color', { fallback: '#FF0000', nodeColor: '#123456' })
    const props = controlProps(plan!, { value: '', disabled: false, nodeColor: '#000000', fallback: '#2D9089' })
    expect(props.fallback).toBe('#FF0000')
    expect(props.nodeColor).toBe('#123456')
  })

  it('未声明的元数据不会作为 attr 泄漏给闭包型旧组件', () => {
    const LegacyWidget = defineComponent({
      props: { modelValue: String, disabled: Boolean },
      setup() {
        return () => h('span', 'legacy')
      },
    })
    registerTempWidget('temp-fixture.legacy', 'temp-fixture', LegacyWidget)
    const plan = planForKind('temp-fixture.legacy', { options: ['a'], mode: 'provider', min: 0 })
    const props = controlProps(plan!, { value: 'old', disabled: false, label: 'value', nodeColor: '#123456' })
    expect(props).toEqual({ modelValue: 'old', disabled: false })
  })

  it('shell 包属性栏字段保留 kind 与完整元数据', () => {
    const fields = panelFieldsOfWidgets({
      render_mode: {
        type: 'temp-fixture.select',
        label: '渲染模式',
        default: 'markdown',
        options: [{ label: '文本', value: 'text' }, { label: '表格', value: 'table' }],
      },
      temperature: { type: 'temp-fixture.number', min: 0, max: 2, step: 0.1 },
    })
    expect(fields).toEqual([
      {
        key: 'render_mode',
        label: '渲染模式',
        kind: 'temp-fixture.select',
        type: 'temp-fixture.select',
        default: 'markdown',
        options: [{ label: '文本', value: 'text' }, { label: '表格', value: 'table' }],
      },
      {
        key: 'temperature',
        label: 'temperature',
        kind: 'temp-fixture.number',
        type: 'temp-fixture.number',
        min: 0,
        max: 2,
        step: 0.1,
      },
    ])
  })
})

describe('临时控件两条渲染链', () => {
  it('官方 select 的对象选项在属性栏保留标签并写回 value', async () => {
    const wrapper = mount(CapabilityPanel, {
      props: {
        panel: {
          fields: panelFieldsOfWidgets({
            mode: {
              type: 'select',
              label: '模式',
              options: [{ label: '纯文本', value: 'plain' }, { label: '带日期', value: 'dated' }],
            },
          }),
        },
        values: { mode: 'plain' },
        comfy: true,
      },
      attachTo: document.body,
    })
    await wrapper.get('.cap-panel__row[data-port="mode"] .an-select__trigger').trigger('click')
    await nextTick()
    expect(document.body.textContent).toContain('纯文本')
    expect(document.body.textContent).toContain('带日期')
    const dated = [...document.querySelectorAll('.alpha-select-pop__item')].find((item) => item.textContent?.includes('带日期'))
    expect(dated).toBeTruthy()
    dated!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(wrapper.emitted('set')).toEqual([['mode', 'dated']])
  })

  it('createWidget 挂载临时组件、透传元数据并写回 widgetValues', async () => {
    registerTempWidget('temp-fixture.widget', 'temp-fixture', TempWidget)
    const values: Record<string, unknown> = { value: 'old' }
    const Host = defineComponent({
      setup() {
        return () => createWidget({
          name: 'value',
          widget: ['temp-fixture.widget', {
            widget_type: 'temp-fixture.widget',
            options: [{ label: 'A', value: 'a' }],
            min: 0,
            max: 2,
            step: 0.1,
            rows: 5,
            datalist: ['alpha'],
            mode: 'provider',
            placeholder: '画布占位',
          }],
        }, values, 'node-1', () => false, '#123456')
      },
    })
    const wrapper = mount(Host)
    const button = wrapper.get('button.temp-widget-fixture')
    expect(button.attributes('data-options')).toBe('[{"label":"A","value":"a"}]')
    expect(button.attributes('data-min')).toBe('0')
    expect(button.attributes('data-max')).toBe('2')
    expect(button.attributes('data-step')).toBe('0.1')
    expect(button.attributes('data-rows')).toBe('5')
    expect(button.attributes('data-datalist')).toBe('["alpha"]')
    expect(button.attributes('data-mode')).toBe('provider')
    expect(button.attributes('data-placeholder')).toBe('画布占位')
    await button.trigger('click')
    expect(values.value).toBe('next')
  })

  it('CapabilityPanel 挂载临时组件并发出 set 写回事件', async () => {
    registerTempWidget('temp-fixture.widget', 'temp-fixture', TempWidget)
    const wrapper = mount(CapabilityPanel, {
      props: {
        panel: {
          fields: panelFieldsOfWidgets({
            value: {
              type: 'temp-fixture.widget',
              label: '值',
              options: [{ label: 'A', value: 'a' }],
              min: 0,
              max: 2,
              step: 0.1,
              rows: 5,
              datalist: ['alpha'],
              mode: 'provider',
              placeholder: '属性栏占位',
            },
          }),
        },
        values: { value: 'old' },
        comfy: true,
      },
      attachTo: document.body,
    })
    const button = wrapper.get('button.temp-widget-fixture')
    expect(button.attributes('data-options')).toBe('[{"label":"A","value":"a"}]')
    expect(button.attributes('data-rows')).toBe('5')
    expect(button.attributes('data-mode')).toBe('provider')
    expect(button.attributes('data-placeholder')).toBe('属性栏占位')
    await button.trigger('click')
    expect(wrapper.emitted('set')).toEqual([['value', 'next']])
    await nextTick()
  })
})
