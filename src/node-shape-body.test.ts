// @vitest-environment jsdom
/**
 * node-shape-body.test.ts — 形状从「只描边」升级为「本体按真轮廓变形」的锁。
 * 根因（2026-12-18 用户实拍「外形还是正方形」）：非 rect 形状只在 plate SVG 里
 * 画了一条 fill:none 的描边，矩形底板（根元素 background/border + 染色层 ::before）
 * 原封不动 ⇒ 选 diamond 也只是矩形上多一条菱形线，外形永远方的。
 * 本测试锁三件：① plate 里画了填充本体（真 outline）；② 根节点带 data-shape 供 CSS 裁切；
 * ③ CSS 对非 rect 形状撤销矩形底板/矩形描边环。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { NODE_SHAPES, shapeOutline } from './node-shape-registry.ts'
import { polygonPoints } from './node-tile.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

function tile(type: string, data: Record<string, unknown> = {}) {
  return mount(defineComponent({
    name: 'ShapeBodyProbe',
    render: () => renderNodeTile(type, {}, { id: 'probe', data, selected: false }),
  }))
}

describe('节点本体按 Houdini 真轮廓变形', () => {
  it('非 rect 形状：plate 里画填充本体，点 = 注册表真 outline', () => {
    const shape = 'diamond'
    const w = tile('minimax-h3/ksampler-select', { shape })
    const body = w.find('.alpha-node__plate-body')
    expect(body.exists()).toBe(true)
    expect(body.attributes('points')).toBe(polygonPoints(shapeOutline(shape)))
    expect(w.find('.alpha-node__plate-tint').exists()).toBe(true)
    // rect 也按 Houdini rect.json 真轮廓画填充本体与外描边：
    // CSS 圆角矩形与切角轮廓对不齐，会在牌角后面露出第二层框（2026-12-24 用户实拍纠偏）
    const rect = tile('x/y', { shape: 'rect' })
    expect(rect.find('.alpha-node__plate-body').exists()).toBe(true)
    expect(rect.find('.alpha-node__plate-body').attributes('points')).toBe(polygonPoints(shapeOutline('rect')))
    expect(rect.find('.alpha-node__plate-outline').exists()).toBe(true)
  })

  it('本体填充点必须是 Houdini 原文件的轮廓点数，不是 4 点矩形', () => {
    const w = tile('comfyui-nodes/load-image') // tabbed_left
    const pts = String(w.find('.alpha-node__plate-body').attributes('points')).split(' ')
    expect(pts.length).toBe(NODE_SHAPES.tabbed_left.outline.length)
    expect(pts.length).toBeGreaterThan(4)
  })

  it('根节点带 data-shape，CSS 用它裁掉矩形底板与矩形选中环', () => {
    const registry = src('node-registry.ts')
    expect(registry).toContain("'data-shape': _shapeName")
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node--compact\[data-shape\]:not\(\[data-shape="rect"\]\)/)
    // 矩形环 → 形状环：选中/旗标环改画在轮廓 polygon 上
    expect(css).toContain('alpha-node__plate-ring')
  })
})
