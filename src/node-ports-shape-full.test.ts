// @vitest-environment jsdom
/**
 * node-ports-shape-full.test.ts — 「端口/切线/双名」全形状启用（2026-12-18 用户拍板）。
 *
 * 四件锁：
 *  ① 切线：circle/null/shop/vop 等无 `edge` 的形状，旗标多边形整条闭合描边补位
 *     （Houdini 官方 help 截图：circle 四象限放射线 + 内环可见 —— 旗标区整圈描边即原版效果）；
 *  ② 端口：锚点不再走白名单（NODE_ANCHOR_TYPES 退役），全形状按锚点落位，
 *     锚点 y（牌外坐标）真正落到把手 top —— 端口悬在形状外，不再叠进节点内部；
 *  ③ 连线角度：wireAngleOf 撤 opt-in 闸，有形状有锚点即通电（弧线全图生效）；
 *  ④ 重命名双名：原类型名灰显小字 + 新名强对比主行（用户 2026-12-18 口述原版样式）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { plateGeometry } from './node-shape-registry.ts'
import { anchorHandleStyle } from './node-port-anchors.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

function tile(data: Record<string, unknown>, nodeName = 'comfyui-nodes/load-image', def: any = { display_name: 'Load Image' }, displayTitle?: string) {
  return mount(defineComponent({
    name: 'PortsFullProbe',
    render: () => renderNodeTile(nodeName, def, { id: 'probe', data, selected: false }, displayTitle ? { displayTitle } : {}),
  }))
}

describe('① 无 edge 形状的切线 = 旗标区闭合描边', () => {
  it('plateGeometry 逐旗给出对齐的 flagEdges（null 允许）', () => {
    const g = plateGeometry('circle')
    expect(g.polygons.length).toBe(4)
    expect(g.flagEdges).toBeDefined()
    expect(g.flagEdges.length).toBe(4)
    expect(g.flagEdges.filter((e) => !e).length).toBe(2) // circle 原文只有 2 条显式 edge
    const shop = plateGeometry('shop')
    expect(shop.flagEdges.every((e) => !e)).toBe(true)   // shop 3 块全无显式 edge
  })

  it('circle 牌面：无 edge 的旗标画闭合描边 polygon（切线补位）', () => {
    const w = tile({ shape: 'circle' })
    const closed = w.findAll('polygon.alpha-node__plate-cut--closed')
    expect(closed.length).toBe(2)
  })

  it('rect（四条 edge 全显式）不产生闭合描边补位', () => {
    expect(tile({}).findAll('polygon.alpha-node__plate-cut--closed').length).toBe(0)
  })

  it('CSS：闭合描边 fill:none，与切线同一支笔', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node__plate-cut--closed\s*\{[^}]*fill:\s*none/)
  })
})

describe('② 端口锚点全形状启用 + y 落到把手', () => {
  it('anchorHandleStyle 把牌外 y 换算成 top 百分比（y=-0.085 → -28.333%）', () => {
    const st = anchorHandleStyle({ x: 0.2, y: -0.085, angle: 90 })
    expect(st.top).toBe('-28.333%')
    expect(st.left).toBe('20%')
    expect(st['--an-port-angle']).toBe('90deg')
  })

  it('注册层：锚点闸退役（不再有 NODE_ANCHOR_TYPES / isAnchorEnabledType 门）', () => {
    const reg = src('node-registry.ts')
    expect(reg).not.toMatch(/isAnchorEnabledType/)
    expect(reg).toMatch(/anchorForPort\(_shapeName, 'input'/)
    expect(reg).toMatch(/anchorForPort\(_shapeName, 'output'/)
  })

  it('带锚点的把手进 .alpha-node__port-anchors 覆层（等比牌外坐标系）', () => {
    const reg = src('node-registry.ts')
    expect(reg).toMatch(/alpha-node__port-anchors/)
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node__port-anchors\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*0\.3/)
  })

  it('wire-angle 撤 opt-in 闸：有形状有锚点即回角度', () => {
    const wa = src('node-wire-angle.ts')
    expect(wa).not.toMatch(/isAnchorEnabledType|isExplicitShapeType/)
  })
})

describe('④ 重命名双名显示（原版：新名强对比主行 + 原名灰小字）', () => {
  it('改名节点：主行 displayTitle + 灰显原名 span', () => {
    // 未改名（displayTitle 与 display_name 同名）：无灰名
    expect(tile({}, 'comfyui-nodes/load-image', { display_name: 'Load Image' }, 'Load Image').find('.alpha-node__tile-name-orig').exists()).toBe(false)
    // 改名（displayTitle = 用户新名）：灰名 = 原类型名
    const w2 = tile({}, 'comfyui-nodes/load-image', { display_name: 'Load Image' }, '深度求索')
    expect(w2.find('.alpha-node__tile-name-orig').exists()).toBe(true)
    expect(w2.find('.alpha-node__tile-name-orig').text()).toBe('Load Image')
  })

  it('CSS：灰名用 muted 色令牌（主题轴，不硬编码 hex）', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node__tile-name-orig\s*\{[^}]*var\(--an-muted-foreground\)/)
  })
})
