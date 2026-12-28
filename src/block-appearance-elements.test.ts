// 元素级外观描述符契约锁：normalize 保留 elements、白名单清洗、resolveElementAppearance 跨预设混搭解析
import { describe, expect, it } from 'vitest'
import {
  normalizeBlockAppearance,
  blockAppearanceOf,
  resolveElementAppearance,
  ELEMENT_IDS,
  ELEMENT_SHAPE_ENUMS,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

const PRESET_STYLES = {
  fifth: { elements: { 'composer.btn.send': { shape: 'circle', geometry: { radius: 'pill' } } } },
  workbuddy: { elements: { 'composer.btn.send': { shape: 'pill', vars: { '--az-send-bg': '#3b82f6' } } } },
  deepseek: { elements: { 'menu.model': { shape: 'floating', css: '.x{color:red}' } } },
}

describe('elements 描述符契约', () => {
  it('1. normalize 保留合法 elements，丢弃未知元素 id 与未知字段', () => {
    const out = normalizeBlockAppearance({
      base: 'workbuddy',
      elements: {
        'composer.btn.send': { from: 'deepseek', shape: 'pill', geometry: { height: '32px' }, visible: true, bogus: 1 },
        'nope.element': { shape: 'pill' },
      },
    })
    expect(out).not.toBeNull()
    expect(out!.elements).toBeDefined()
    expect(Object.keys(out!.elements!)).toEqual(['composer.btn.send'])
    const entry = (out!.elements as any)['composer.btn.send']
    expect(entry.from).toBe('deepseek')
    expect(entry.shape).toBe('pill')
    expect(entry.geometry).toEqual({ height: '32px' })
    expect(entry.visible).toBe(true)
    expect(entry).not.toHaveProperty('bogus')
  })

  it('2. 非法 shape / from 被丢，全非法的元素整条消失；全空描述符返回 null', () => {
    const out = normalizeBlockAppearance({
      elements: {
        'composer.btn.send': { shape: 'triangle', from: 'nope' },
        'menu.tools': { shape: 'panel' },
      },
    })
    const elements = (out as any).elements
    expect(elements['composer.btn.send']).toBeUndefined()
    expect(elements['menu.tools']).toEqual({ shape: 'panel' })

    expect(normalizeBlockAppearance({ elements: { 'composer.btn.send': { shape: 'nope' } } })).toBeNull()
    expect(normalizeBlockAppearance({})).toBeNull()
  })

  it('3. ELEMENT_IDS 与 ELEMENT_SHAPE_ENUMS 键集一致，shape 枚举非空', () => {
    expect(Object.keys(ELEMENT_SHAPE_ENUMS as Record<string, string[]>).sort()).toEqual([...ELEMENT_IDS].sort())
    for (const id of ELEMENT_IDS) {
      expect((ELEMENT_SHAPE_ENUMS as any)[id].length).toBeGreaterThan(0)
    }
  })

  it('4. blockAppearanceOf 从 node.data.blockAppearance 读出 elements', () => {
    const node = { data: { blockAppearance: { base: 'evox', elements: { 'composer.btn.mic': { visible: false } } } } }
    const got = blockAppearanceOf(node as any)
    expect(got!.base).toBe('evox')
    expect((got as any).elements['composer.btn.mic']).toEqual({ visible: false })
  })
})

describe('resolveElementAppearance 跨预设混搭', () => {
  it('5. base 合法时元素默认跟随 base；base 非法回退 fifth', () => {
    const a = resolveElementAppearance(
      { base: 'workbuddy', elements: { 'composer.btn.send': {} } },
      PRESET_STYLES as any,
    )
    const ae = a.elements as Record<string, any>
    expect(a.base).toBe('workbuddy')
    expect(ae['composer.btn.send'].from).toBe('workbuddy')
    expect(ae['composer.btn.send'].shape).toBe('pill')
    expect(ae['composer.btn.send'].style.vars['--az-send-bg']).toBe('#3b82f6')

    const b = resolveElementAppearance(
      { base: 'nope', elements: { 'composer.btn.send': {} } },
      PRESET_STYLES as any,
    )
    const be = b.elements as Record<string, any>
    expect(b.base).toBe('fifth')
    expect(be['composer.btn.send'].shape).toBe('circle')
  })

  it('6. 元素 from 覆盖 base：A 款外框 + B 款按钮 + C 款菜单可同描述符共存', () => {
    const resolved = resolveElementAppearance({
      base: 'fifth',
      elements: {
        'composer.frame': { shape: 'card' },
        'composer.btn.send': { from: 'workbuddy' },
        'menu.model': { from: 'deepseek' },
      },
    }, PRESET_STYLES as any)
    const re = resolved.elements as Record<string, any>
    expect(re['composer.frame'].from).toBe('fifth')
    expect(re['composer.btn.send'].from).toBe('workbuddy')
    expect(re['composer.btn.send'].shape).toBe('pill')
    expect(re['menu.model'].from).toBe('deepseek')
    expect(re['menu.model'].style.css).toBe('.x{color:red}')
  })

  it('7. 源预设缺该元素签名时不炸；用户改写盖过签名（shape/geometry vars 合并）', () => {
    const resolved = resolveElementAppearance({
      base: 'evox',
      elements: {
        'session.item': { from: 'trae', shape: 'chip' },
        'composer.btn.send': { shape: 'square', style: { vars: { '--az-send-bg': '#000' } } },
      },
    }, PRESET_STYLES as any)
    const re2 = resolved.elements as Record<string, any>
    expect(re2['session.item'].shape).toBe('chip')
    expect(re2['session.item'].from).toBe('trae')
    const send = re2['composer.btn.send']
    expect(send.from).toBe('evox')
    expect(send.shape).toBe('square')
    expect(send.style.vars['--az-send-bg']).toBe('#000')
  })

  it('8. 无描述符 / 无 elements 时返回 { base: fifth, elements: {} }', () => {
    expect(resolveElementAppearance(null as any)).toEqual({ base: 'fifth', elements: {} })
    expect(resolveElementAppearance({ base: 'trae' } as any)).toEqual({ base: 'trae', elements: {} })
  })
})