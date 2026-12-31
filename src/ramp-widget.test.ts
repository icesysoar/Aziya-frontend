// @vitest-environment jsdom
/**
 * 票 10E · ramp 渐变控件（Houdini Parameter Editor 的 ramp 对齐；票卡判据）
 *
 * 范围：能力补齐（仓内当前零消费方）——词表收词、注册表登记（组件/锁/皮肤/契约）、
 * 契约串编解码、插值纯函数、屏上真交互（加点/拖点/删点/禁用）、全宽行归属。
 *
 * 壳契约串 = Houdini RGB ramp 同款扁平浮点串：`n,pos,r,g,b,...`
 * （n=锚点数，pos/r/g/b 都在 0..1；与 color4 的「值是自足字符串」同一族约定）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import {
  UI_TYPE_IDS, UI_TYPES, controlOf, controlProps, planForKind, planWidgetControl, uiTypeOf,
} from './core-registry.ts'
import { DEFAULT_RAMP, formatRamp, parseRamp, rampColorAt, rampCss, type RampStop } from './node-ramp.ts'
import { isFullWidthRow } from './houdini-parameter-layout.ts'

describe('票10E · 词表与注册表登记', () => {
  it('ramp/gradient 收进词表，别名归一到 ramp 型', () => {
    expect(UI_TYPE_IDS).toContain('ramp')
    expect(uiTypeOf('ramp')).toBe('ramp')
    expect(uiTypeOf('gradient')).toBe('ramp')
    expect(uiTypeOf('RAMP')).toBe('ramp')
  })

  it('注册表登记 ramp：组件、锁、属性契约、皮肤指针齐', () => {
    const spec = UI_TYPES.ramp
    expect(spec).toBeTruthy()
    expect(spec.component).toBeTruthy()
    expect(spec.lock, '锁文件名=ramp-widget（本测试文件）').toBe('ramp-widget')
    expect(spec.props).toContain('modelValue')
    expect(spec.skin.some((s) => s.startsWith('.an-ramp')), '皮肤指针指向 an-ramp').toBe(true)
    expect(controlOf('ramp')).toBe(spec.component)
  })

  it('分派认 ramp：planForKind / planWidgetControl 都落到 ramp 型', () => {
    expect(planForKind('ramp')?.type).toBe('ramp')
    expect(planWidgetControl('STRING', { widget_type: 'ramp' })?.type).toBe('ramp')
    expect(planWidgetControl('STRING', { widget_type: 'gradient' })?.type).toBe('ramp')
  })

  it('controlProps 传值与标签，不夹带未声明键', () => {
    const props = controlProps(planForKind('ramp')!, { value: DEFAULT_RAMP, label: '渐变' })
    expect(props.modelValue).toBe(DEFAULT_RAMP)
    expect(props.label).toBe('渐变')
    expect('options' in props).toBe(false)
    expect('min' in props).toBe(false)
  })
})

describe('票10E · 契约串编解码（n,pos,r,g,b,...）', () => {
  it('黑→白默认串解出两个锚点；空格/逗号两方言同解', () => {
    const stops = parseRamp(DEFAULT_RAMP)
    expect(stops).toEqual([
      { pos: 0, r: 0, g: 0, b: 0 },
      { pos: 1, r: 1, g: 1, b: 1 },
    ])
    expect(parseRamp('2 0 0 0 0 1 1 1 1')).toEqual(stops)
  })

  it('乱序锚点按位置排序、越界值钳回 0..1', () => {
    const stops = parseRamp('2,1,1,1,0,0.5,2,0,-0.5')
    expect(stops?.[0]).toEqual({ pos: 0.5, r: 1, g: 0, b: 0 })
    expect(stops?.[1]).toEqual({ pos: 1, r: 1, g: 1, b: 0 })
  })

  it('坏串给 null：空/非数字/锚点数<2/通道数不齐', () => {
    expect(parseRamp('')).toBeNull()
    expect(parseRamp('abc')).toBeNull()
    expect(parseRamp('1,0,0,0,0')).toBeNull()
    expect(parseRamp('2,0,0,0,0,1,1,1')).toBeNull()
  })

  it('formatRamp 往返稳定且四位小数收尾', () => {
    const stops: RampStop[] = [
      { pos: 0, r: 0, g: 0, b: 0 },
      { pos: 0.12346, r: 0.5, g: 0.25, b: 1 },
      { pos: 1, r: 1, g: 1, b: 1 },
    ]
    const s = formatRamp(stops)
    expect(s.startsWith('3,')).toBe(true)
    expect(s).toContain('0.1235')
    expect(parseRamp(s)).toEqual([
      { pos: 0, r: 0, g: 0, b: 0 },
      { pos: 0.1235, r: 0.5, g: 0.25, b: 1 },
      { pos: 1, r: 1, g: 1, b: 1 },
    ])
  })
})

describe('票10E · 插值与 CSS 渲染串', () => {
  const BW = parseRamp(DEFAULT_RAMP)!

  it('黑白 ramp 中点是灰；锚点处取锚点色；出界钳到端色', () => {
    expect(rampColorAt(BW, 0.5)).toEqual([0.5, 0.5, 0.5])
    expect(rampColorAt(BW, 0)).toEqual([0, 0, 0])
    expect(rampColorAt(BW, 1)).toEqual([1, 1, 1])
    expect(rampColorAt(BW, -0.5)).toEqual([0, 0, 0])
    expect(rampColorAt(BW, 1.5)).toEqual([1, 1, 1])
  })

  it('坏 ramp 给 null', () => {
    expect(rampColorAt(null, 0.5)).toBeNull()
    expect(rampColorAt([], 0.5)).toBeNull()
  })

  it('rampCss 出 linear-gradient 且锚点百分比在列', () => {
    const css = rampCss(BW)
    expect(css).toContain('linear-gradient')
    expect(css).toContain('0%')
    expect(css).toContain('100%')
    const tri = rampCss(parseRamp('3,0,0,0,0,0.5,0.5,0.5,0.5,1,1,1,1')!)
    expect(tri).toContain('50%')
  })
})

describe('票10E · 屏上真交互', () => {
  afterEach(() => { vi.restoreAllMocks() })

  // 只从注册表取件（房规：谁都不许绕过注册表直接 import 控件）——这也顺带证 controlOf 接通。
  // v-model 回写：emit 后 setProps，组件真值跟上（否则删锚点守门读到的是旧值）。
  const mountRamp = (value = DEFAULT_RAMP, disabled = false) => {
    let w!: ReturnType<typeof mount>
    w = mount(controlOf('ramp'), {
      props: {
        modelValue: value,
        disabled,
        'onUpdate:modelValue': (v: string) => w.setProps({ modelValue: v }),
      },
    })
    return w
  }

  const mockRect = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 28, width: 100, height: 28,
    toJSON: () => ({}),
  } as DOMRect)

  it('渲染：条 + 默认两锚点，条背是渐变', () => {
    const w = mountRamp()
    expect(w.find('.an-ramp').exists()).toBe(true)
    const strip = w.find('.an-ramp__strip')
    expect(strip.exists()).toBe(true)
    expect(strip.attributes('style')).toContain('linear-gradient')
    expect(w.findAll('.an-ramp__stop').length).toBe(2)
    w.unmount()
  })

  it('点条加点：落点取线性插值色，emit 出三锚点串', async () => {
    mockRect()
    const w = mountRamp()
    await w.find('.an-ramp__strip').trigger('click', { clientX: 50 })
    const emitted = (w.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(emitted.length).toBeGreaterThan(0)
    const stops = parseRamp(emitted[emitted.length - 1])
    expect(stops?.length).toBe(3)
    expect(stops?.[1]).toEqual({ pos: 0.5, r: 0.5, g: 0.5, b: 0.5 })
    w.unmount()
  })

  it('拖锚点改位置：起手后 window 跟手，收手 emit', async () => {
    mockRect()
    const w = mountRamp()
    await w.findAll('.an-ramp__stop')[0].trigger('mousedown', { button: 0, clientX: 0 })
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 25 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    const emitted = (w.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(emitted.length).toBeGreaterThan(0)
    const stops = parseRamp(emitted[emitted.length - 1])
    expect(stops?.[0]?.pos).toBeCloseTo(0.25, 5)
    w.unmount()
  })

  it('双击删锚点：两锚点守门不删；三锚点删成两', async () => {
    mockRect()
    const w = mountRamp()
    await w.findAll('.an-ramp__stop')[0].trigger('dblclick')
    expect(w.emitted('update:modelValue'), '只剩两锚点不许删').toBeUndefined()
    await w.find('.an-ramp__strip').trigger('click', { clientX: 50 })
    await w.findAll('.an-ramp__stop')[1].trigger('dblclick')
    const emitted = (w.emitted('update:modelValue') || []).map((e) => String(e[0]))
    expect(parseRamp(emitted[emitted.length - 1])?.length).toBe(2)
    w.unmount()
  })

  it('禁用态：点/拖/删全哑', async () => {
    mockRect()
    const w = mountRamp(DEFAULT_RAMP, true)
    await w.find('.an-ramp__strip').trigger('click', { clientX: 50 })
    await w.findAll('.an-ramp__stop')[0].trigger('mousedown', { button: 0, clientX: 0 })
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 25 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    await w.findAll('.an-ramp__stop')[0].trigger('dblclick')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    w.unmount()
  })
})

describe('票10E · 版面归属与锁', () => {
  it('ramp 单格行 = 全宽行（渐变类占整行，票A 口径）', () => {
    const row = [{ parm: { key: 'r', label: '渐变', value: DEFAULT_RAMP, control: 'ramp' }, showLabel: true }]
    expect(isFullWidthRow(row)).toBe(true)
  })

  it('锁名 ramp-widget 与本测试文件同名（spec.lock 闸口径）', () => {
    expect(UI_TYPES.ramp.lock).toBe('ramp-widget')
  })
})
