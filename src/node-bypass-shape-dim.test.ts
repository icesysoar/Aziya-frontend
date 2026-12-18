// @vitest-environment jsdom
/**
 * node-bypass-shape-dim.test.ts — 「忽略」灰罩必须跟真轮廓走的锁。
 * 根因（2026-12-18 用户实拍「忽略我们的那个框还是长方形」）：
 * 非 rect 形状的本体已按 Houdini outline 画，但忽略罩仍是 `.alpha-node__tile::after`
 * 的 inset:0 矩形 —— 斜切/菱形牌上蒙着一个方框。
 * 修法：非 rect 时罩改由 plate SVG 里的真轮廓 polygon（.__plate-bypass）承担，
 * 矩形 ::after 对非 rect 退役；rect 保持 CSS 圆角罩零变化。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { shapeOutline } from './node-shape-registry.ts'
import { polygonPoints } from './node-tile.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

function tile(data: Record<string, unknown>) {
  return mount(defineComponent({
    name: 'BypassDimProbe',
    render: () => renderNodeTile('comfyui-nodes/load-image', {}, { id: 'probe', data, selected: false }),
  }))
}

describe('忽略灰罩跟 Houdini 真轮廓', () => {
  it('非 rect 形状 + 忽略：plate 里画真轮廓罩，点 = 注册表真 outline', () => {
    const w = tile({ shape: 'diamond', bypass: true })
    const dim = w.find('.alpha-node__plate-bypass')
    expect(dim.exists()).toBe(true)
    expect(dim.attributes('points')).toBe(polygonPoints(shapeOutline('diamond')))
  })

  it('未忽略 / rect 形状：不画真轮廓罩（rect 继续用 CSS 圆角罩）', () => {
    expect(tile({ shape: 'diamond', bypass: false }).find('.alpha-node__plate-bypass').exists()).toBe(false)
    expect(tile({ shape: 'rect', bypass: true }).find('.alpha-node__plate-bypass').exists()).toBe(false)
  })

  it('CSS：真轮廓罩有填充，且非 rect 的矩形 ::after 罩退役', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node__plate-bypass\s*\{[^}]*fill:/)
    expect(css).toMatch(/\.alpha-node--bypassed\[data-shape\]:not\(\[data-shape="rect"\]\)\s+\.alpha-node__tile::after\s*\{[^}]*background:\s*none/)
  })
})
