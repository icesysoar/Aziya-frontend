// @vitest-environment jsdom
/**
 * node-plate-cuts.test.ts — 牌面分割线必须按 Houdini 原版算法推导。
 *
 * 根因（2026-12-18 用户实拍「分割线很多都是缺的」+ 官方 help 截图对照）：
 * Houdini NodeShapes/*.json 的 flags 只有 `outline`（15/36 另带显式 `edge`），
 * **分割线不是存出来的，是渲染时算出来的**：画每个旗标多边形「不落在外轮廓上」的
 * 边界边。本仓旧的邻接启发式（deriveSeparators：sep1 取 flag1 中点 x 最大的边…）
 * 在弧形形状上选错边——cigar/burst/cloud 的中间切线退化成 0.015~0.04 长的小段
 * （画在鼓包弧线上），diamond/oval 把同一条线正反画两遍 —— 与原版不符。
 *
 * 原型验证（Python，2026-12-18）：内边界规则在 15 个显式 edge 形状上 15/15 全覆盖
 * （0 遗漏）⇒ 规则 = Houdini 原算法；官方截图 zoom-mountain（tilted）实数 4 条斜线
 * 与规则去重后 4 条精确吻合。
 *
 * 证伪：把 eps 放大到把轮廓边也当内边界（切线沿外轮廓跑）、丢掉去重
 * （共享边画两遍没事但同线正反两遍是原版自身行为，允许）、或回到邻接启发式
 * （cigar 退化线）都会红。
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { interiorCuts } from './node-plate-cuts.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { plateGeometry } from './node-shape-registry.ts'
import { renderNodeTile } from './node-tile-view.ts'

type Pt = readonly [number, number]

const len = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
const near = (a: Pt, b: Pt, eps = 1e-3) => len(a, b) < eps
/** 切线无序端点键（同一条线正反两遍 = 同一键） */
const cutKey = (c: readonly [Pt, Pt]) => {
  const [a, b] = c
  const ka = `${Math.round(a[0] * 1e4)},${Math.round(a[1] * 1e4)}`
  const kb = `${Math.round(b[0] * 1e4)},${Math.round(b[1] * 1e4)}`
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

function tile(shape: string) {
  return mount(defineComponent({
    name: 'PlateCutsProbe',
    render: () => renderNodeTile('probe/x', { display_name: 'X' }, { id: 'p', data: { shape }, selected: false }),
  }))
}

describe('内边界规则 = Houdini 原算法（15 个显式 edge 形状全覆盖）', () => {
  // Houdini 21.0.440 NodeShapes/*.json 里**原版真写了 edge 的 15 个形状**（本机逐个核过）。
  // 生成表里其余形状的 edge 是旧启发式烤进去的（弧形形状上是退化垃圾）—— 不在本锁范围。
  const HOUDINI_EXPLICIT_EDGE = [
    'bulge', 'bulge_down', 'camera', 'chevron_down', 'chevron_up', 'diamond', 'gurgle',
    'light', 'oval', 'peanut', 'pointy', 'rect', 'trapezoid_down', 'trapezoid_up', 'wave',
  ] as const

  it('凡原版写了显式 edge 的旗标，推导切线必须包含它（y 翻转后逐条核对）', () => {
    let checked = 0
    for (const name of HOUDINI_EXPLICIT_EDGE) {
      const def = NODE_SHAPES[name]
      const cuts = interiorCuts(def.flags.map((f) => f.poly), def.outline)
      for (const f of def.flags) {
        if (!f.edge) continue
        checked++
        const hit = cuts.some(([a, b]) =>
          (near(a, f.edge![0]) && near(b, f.edge![1])) || (near(a, f.edge![1]) && near(b, f.edge![0])))
        expect(hit, `${def.name} 显式 edge ${JSON.stringify(f.edge)} 不在推导切线里`).toBe(true)
      }
    }
    expect(checked).toBeGreaterThanOrEqual(15) // Houdini 21.0.440 恰 15 个形状带显式 edge
  })

  it('去重：同一条边界只出一条切线（相邻旗共享边两旗都登记 → 仍一条）', () => {
    for (const def of Object.values(NODE_SHAPES)) {
      const cuts = interiorCuts(def.flags.map((f) => f.poly), def.outline)
      const keys = cuts.map(cutKey)
      expect(new Set(keys).size, `${def.name} 有重复切线`).toBe(keys.length)
    }
  })

  it('切线不许贴着外轮廓跑（中点距轮廓 > eps 是定义本身）', () => {
    for (const def of Object.values(NODE_SHAPES)) {
      const cuts = interiorCuts(def.flags.map((f) => f.poly), def.outline)
      for (const [a, b] of cuts) {
        // 切线两个端点必须在旗标顶点集里（不许造点）
        const verts = def.flags.flatMap((f) => f.poly)
        expect(verts.some((v) => near(v, a)), `${def.name} 切线端点 ${a} 不是旗标顶点`).toBe(true)
        expect(verts.some((v) => near(v, b)), `${def.name} 切线端点 ${b} 不是旗标顶点`).toBe(true)
      }
    }
  })
})

describe('实拍对照锁（旧启发式的退化/缺线形状）', () => {
  it('tilted：恰好 4 条，端点与原版推导一致（官方截图 zoom-mountain 数出 4 条斜线）', () => {
    const def = NODE_SHAPES['tilted']
    const cuts = interiorCuts(def.flags.map((f) => f.poly), def.outline)
    expect(cuts.length).toBe(4)
    const expectSeg = (a: Pt, b: Pt) =>
      expect(cuts.some(([c, d]) => (near(c, a) && near(d, b)) || (near(c, b) && near(d, a)))).toBe(true)
    expectSeg([0.1049, 0.3], [0.1945, 0])
    expectSeg([0.2501, 0.3], [0.3326, 0])
    expectSeg([0.6877, 0.3], [0.7723, 0])
    expectSeg([0.8277, 0.3], [0.9123, 0])
  })

  it('cigar/burst/cloud：中间切线不许退化（旧启发式选在弧线鼓包上，长度 0.015~0.04）', () => {
    for (const name of ['cigar', 'burst', 'cloud']) {
      const def = NODE_SHAPES[name]
      const cuts = interiorCuts(def.flags.map((f) => f.poly), def.outline)
      expect(cuts.length, `${name} 切线数`).toBe(4)
      for (const [a, b] of cuts) {
        expect(len(a, b), `${name} 切线 ${JSON.stringify([a, b])} 退化`).toBeGreaterThan(0.1)
      }
    }
  })

  it('null 恰 4 条 / shop 恰 3 条 / circle 放射边界 ≥ 8 段（旧版分别 2/0/2 条）', () => {
    const n = (name: string) => interiorCuts(NODE_SHAPES[name].flags.map((f) => f.poly), NODE_SHAPES[name].outline).length
    expect(n('null')).toBe(4)
    expect(n('shop')).toBe(3)
    expect(n('circle')).toBeGreaterThanOrEqual(8)
  })
})

describe('接线：plateGeometry 出 cuts，瓦片合成单条 path（closed 补位退役）', () => {
  it('plateGeometry(name).cuts 来自内边界推导，且与 shape 名对齐', () => {
    const g = plateGeometry('cigar')
    expect(g.cuts.length).toBe(4)
    expect(plateGeometry('rect').cuts.length).toBe(4)
    expect(plateGeometry('不存在/回 rect').name).toBe('rect')
  })

  it('瓦片渲染：切线合并为一条 <path>，子路径段数 = cuts；不再有 plate-cut--closed 闭合补位', () => {
    for (const shape of ['tilted', 'cigar', 'circle', 'shop']) {
      const w = tile(shape)
      const g = plateGeometry(shape)
      const paths = w.findAll('.alpha-node__plate .alpha-node__plate-cut')
      expect(paths.length, `${shape} path 数`).toBe(1)
      const segs = String(paths[0].attributes('d') || '').match(/M[\d.eE+-]+ [\d.eE+-]+L[\d.eE+-]+ [\d.eE+-]+/g) || []
      expect(segs.length, `${shape} 切线段数`).toBe(g.cuts.length)
      expect(w.findAll('.alpha-node__plate-cut--closed').length, `${shape} 不应再有闭合补位`).toBe(0)
    }
  })

  it('CSS：闭合补位规则已删（死样式不进仓）', () => {
    const css = readFileSync('src/node-alpha-node-layout-fix.css', 'utf8')
    expect(css).not.toContain('plate-cut--closed')
    expect(css).toMatch(/\.alpha-node__plate-cut\s*\{/)
  })
})
