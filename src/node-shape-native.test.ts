// @vitest-environment node
/**
 * node-shape-native.test.ts — 形状坐标必须是 Houdini 原生 uniform 坐标系的锁。
 * 根因（2026-12-18 用户实拍「锯齿缺角 / 跟狗啃一样」）：
 *   生成脚本把每个形状各自归一到正方形 0..1（x、y 用不同分母），
 *   而 Houdini 原生是统一坐标 x∈[0,1]、y∈[0,0.3]（同尺度，牌高=宽×0.3）。
 *   square 归一让 rect 的 y[0,0.3] 被拉成 [0,1]，再被 viewBox 0 0 1 1 压进 3:1 牌框 ⇒
 *   曲线变形；diamond 尖角溢出到 y∈[-0.166,1.165]，被 overflow:hidden 裁成缺角。
 * 本测试锁四件：
 *   ① rect 的 y 跨度 = 0.3（不是 1）且 x 跨度 = 1 —— uniform 同尺度；
 *   ② 溢出形状（diamond/bone）保留原生小幅超界（约 ±0.06），不是 square 归一的 ±0.166；
 *   ③ plate/flags 的 viewBox = "0 0 1 0.3"（原生比例，等比不拉伸）；
 *   ④ plate/flags overflow visible（超界尖角画出牌框外，Houdini 真实画法，不裁）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { NODE_SHAPES } from './node-shape-registry.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')
const span = (pts: ReadonlyArray<readonly [number, number]>, axis: 0 | 1) => {
  const v = pts.map((p) => p[axis])
  return { min: Math.min(...v), max: Math.max(...v), d: Math.max(...v) - Math.min(...v) }
}

describe('形状坐标 = Houdini 原生 uniform 坐标系', () => {
  it('① rect: x 跨度 1 / y 跨度 0.3（同尺度，不是 square 归一的 1/1）', () => {
    const o = NODE_SHAPES.rect.outline
    const x = span(o, 0), y = span(o, 1)
    expect(x.d).toBeCloseTo(1, 2)
    expect(y.d).toBeCloseTo(0.3, 2)
    expect(x.min).toBeCloseTo(0, 2)
    expect(y.min).toBeCloseTo(0, 2)
  })

  it('② 全部形状坐标有限；diamond/bone 保留原生小幅超界（±0.1 内），不是 ±0.166', () => {
    for (const def of Object.values(NODE_SHAPES)) {
      for (const [x, y] of def.outline) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true)
      }
    }
    const d = span(NODE_SHAPES.diamond.outline, 1)
    expect(d.min).toBeGreaterThan(-0.1)
    expect(d.max).toBeLessThan(0.4)
    const b = span(NODE_SHAPES.bone.outline, 0)
    expect(b.min).toBeGreaterThan(-0.1)
    expect(b.max).toBeLessThan(1.1)
  })

  it('③ plate 与 flagLayer 用原生 viewBox 0 0 1 0.3，不再 preserveAspectRatio:none', () => {
    const s = src('node-tile-view.ts')
    expect(s).toContain("viewBox: '0 0 1 0.3'")
    const noneCount = (s.match(/preserveAspectRatio: 'none'/g) || []).length
    expect(noneCount).toBe(0)
  })

  it('④ plate 与 flagLayer overflow visible，超界尖角不被裁', () => {
    const css = src('node-alpha-node-layout-fix.css')
    const plateBlock = css.slice(css.indexOf('.alpha-node__plate {'), css.indexOf('.alpha-node__plate-flags'))
    const flagsBlock = css.slice(css.indexOf('.alpha-node__plate-flags {'), css.indexOf('.alpha-node__plate-flag {'))
    expect(plateBlock).toMatch(/overflow:\s*visible/)
    expect(flagsBlock).toMatch(/overflow:\s*visible/)
  })
})
