// @vitest-environment jsdom
// node-shape-color-palettes.test.ts — S3 节点形状/颜色面板状态、同类型默认与主题验收
import { beforeEach, describe, expect, it } from 'vitest'
import {
  paletteState, openShapePalette, openColorPalette, closePalettes,
  getDefaultShapeForType, setDefaultShapeForType, setDefaultColorForType, clearDefaultForType,
  saveNodeTheme, applyNodeTheme, listNodeThemes,
  showCustomNodeShapes, setShowCustomNodeShapes,
} from './node-shape-color-palettes.ts'

beforeEach(() => { localStorage.clear(); closePalettes() })

describe('palette open/close', () => {
  it('打开形状/颜色面板并互斥切换，重复按同键关闭', () => {
    openShapePalette(10, 20)
    expect(paletteState.open).toBe('shape')
    expect([paletteState.x, paletteState.y]).toEqual([10, 20])
    openColorPalette()
    expect(paletteState.open).toBe('color')
    openColorPalette()
    expect(paletteState.open).toBeNull()
    closePalettes()
    expect(paletteState.open).toBeNull()
  })
})

describe('per-type defaults and theme', () => {
  it('按类型设默认形状/颜色并可清除', () => {
    setDefaultShapeForType('geo', 'hex')
    setDefaultColorForType('geo', '#ff3300')
    expect(getDefaultShapeForType('geo')).toBe('hex')
    clearDefaultForType('geo')
    expect(getDefaultShapeForType('geo')).toBeNull()
  })

  it('保存主题再应用会恢复各类默认', () => {
    setDefaultShapeForType('box', 'circle')
    setDefaultColorForType('box', '#8c8c8c')
    const t = saveNodeTheme('我的主题')
    expect(t.name).toBe('我的主题')
    clearDefaultForType('box')
    expect(applyNodeTheme('我的主题')).not.toBeNull()
    expect(getDefaultShapeForType('box')).toBe('circle')
    expect(listNodeThemes().some((x) => x.name === '我的主题')).toBe(true)
    expect(applyNodeTheme('不存在')).toBeNull()
  })

  it('自定义形状开关持久化', () => {
    setShowCustomNodeShapes(false)
    expect(showCustomNodeShapes.value).toBe(false)
    expect(localStorage.getItem('alpha.showCustomNodeShapes')).toBe('0')
    setShowCustomNodeShapes(true)
    expect(localStorage.getItem('alpha.showCustomNodeShapes')).toBe('1')
  })
})
