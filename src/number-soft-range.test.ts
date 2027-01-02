// @vitest-environment jsdom
/**
 * 票 10C · 数值控件精度覆盖 + 软范围（H21 Parameter Editor 口径）
 *
 * 判据：
 *  1. precision 覆盖显示与量化精度（缺省 = 现 decimalsOf(step) 口径不变）；
 *  2. 拖拽路径钳在软范围 [softMin, softMax]（无硬 min/max 时）；
 *  3. 手输（input 事件 / 键盘 ↑↓）不钳软范围 —— 软范围只约束拖拽；
 *  4. 有硬 min/max 时维持现行为（硬边界仍说了算，软范围不顶班）；
 *  5. 注册表：planForKind/controlProps 透传 precision/softMin/softMax，
 *     未声明时 props 形状逐字不变（不多一个键）。
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { AnNumberStepper } from './node-number.ts'
import { controlProps, planForKind } from './core-registry.ts'

/** 在 swipe 层从 clientX=100 起拖 dx 像素（组件走 window mousemove/mouseup） */
async function drag(wrapper: ReturnType<typeof mount>, dx: number) {
  const swipe = wrapper.find('.an-number-step__swipe')
  await swipe.trigger('mousedown', { button: 0, clientX: 100 })
  window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 + dx }))
  window.dispatchEvent(new MouseEvent('mouseup'))
}

describe('票10C · 精度覆盖', () => {
  it('precision=2 时显示两位小数（step=1 缺省是整数档）', () => {
    const wrapper = mount(AnNumberStepper, { props: { modelValue: 2.5, step: 1, precision: 2 } })
    const input = wrapper.find<HTMLInputElement>('.an-number-step__value')
    expect(input.element.value, 'precision=2 要显示 2.50').toBe('2.50')
    wrapper.unmount()
  })

  it('precision 缺省时维持现口径：step=1 → 整数显示', () => {
    const wrapper = mount(AnNumberStepper, { props: { modelValue: 2.4, step: 1 } })
    const input = wrapper.find<HTMLInputElement>('.an-number-step__value')
    expect(input.element.value).toBe('2')
    wrapper.unmount()
  })
})

describe('票10C · 软范围只约束拖拽', () => {
  it('向右拖过 softMax：发出的值不超过 softMax', async () => {
    const wrapper = mount(AnNumberStepper, {
      props: { modelValue: 0.9, step: 0.1, softMin: 0, softMax: 1 },
    })
    await drag(wrapper, 100)
    const emitted = (wrapper.emitted('update:modelValue') || []).map((e) => Number(e[0]))
    expect(emitted.length, '拖了 100px 至少要发一次值').toBeGreaterThan(0)
    for (const v of emitted) {
      expect(v, `拖拽值 ${v} 不得超出 softMax=1`).toBeLessThanOrEqual(1)
    }
    expect(emitted[emitted.length - 1], '最终停在 softMax').toBe(1)
    wrapper.unmount()
  })

  it('向左拖过 softMin：发出的值不低于 softMin', async () => {
    const wrapper = mount(AnNumberStepper, {
      props: { modelValue: 0.05, step: 0.1, softMin: 0, softMax: 1 },
    })
    await drag(wrapper, -100)
    const emitted = (wrapper.emitted('update:modelValue') || []).map((e) => Number(e[0]))
    expect(emitted.length).toBeGreaterThan(0)
    for (const v of emitted) {
      expect(v, `拖拽值 ${v} 不得低于 softMin=0`).toBeGreaterThanOrEqual(0)
    }
    expect(emitted[emitted.length - 1], '最终停在 softMin').toBe(0)
    wrapper.unmount()
  })

  it('手输不受软范围：softMax=1 时输入 5 照发', async () => {
    const wrapper = mount(AnNumberStepper, {
      props: { modelValue: 0.5, step: 0.1, softMin: 0, softMax: 1 },
    })
    await wrapper.find('.an-number-step__value').setValue('5')
    const emitted = (wrapper.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(emitted, '手输 5 必须原样发出（软范围不拦手输）').toContain('5')
    wrapper.unmount()
  })

  it('键盘 ↑ 不受软范围：在 softMax 上再进一步', async () => {
    const wrapper = mount(AnNumberStepper, {
      props: { modelValue: 1, step: 0.1, softMin: 0, softMax: 1 },
    })
    await wrapper.find('.an-number-step__value').trigger('keydown', { key: 'ArrowUp' })
    const emitted = (wrapper.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(emitted, '键盘手输不钳软范围').toContain('1.1')
    wrapper.unmount()
  })
})

describe('票10C · 硬范围行为不变', () => {
  it('有硬 min/max 时加减仍钳硬边界，软范围不顶班', async () => {
    const wrapper = mount(AnNumberStepper, {
      props: { modelValue: 9.95, step: 0.1, min: 0, max: 10, softMin: 2, softMax: 8 },
    })
    await wrapper.find('button[aria-label="加 1 步"]').trigger('click')
    const emitted = (wrapper.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(emitted, '硬 max=10 说了算（不是 softMax=8）').toContain('10')
    wrapper.unmount()
  })
})

describe('票10C · 注册表透传', () => {
  it('planForKind 读 meta.precision / softMin / softMax', () => {
    const plan = planForKind('float', { step: 0.05, precision: 2, softMin: 0, softMax: 1 })
    expect(plan).toBeTruthy()
    expect(plan!.precision).toBe(2)
    expect(plan!.softMin).toBe(0)
    expect(plan!.softMax).toBe(1)
  })

  it('controlProps 把 precision/softMin/softMax 传给控件', () => {
    const plan = planForKind('float', { step: 0.05, precision: 2, softMin: 0, softMax: 1 })!
    const props = controlProps(plan, { value: 0.5 })
    expect(props.precision).toBe(2)
    expect(props.softMin).toBe(0)
    expect(props.softMax).toBe(1)
  })

  it('meta 没写这三键时 props 形状逐字不变', () => {
    const plan = planForKind('float', { step: 0.05 })!
    expect(plan.precision).toBeUndefined()
    expect(plan.softMin).toBeUndefined()
    expect(plan.softMax).toBeUndefined()
    const props = controlProps(plan, { value: 0.5 })
    expect('precision' in props, '未声明 precision 时不多这一个键').toBe(false)
    expect('softMin' in props).toBe(false)
    expect('softMax' in props).toBe(false)
  })
})
