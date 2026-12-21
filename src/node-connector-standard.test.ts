/**
 * node-connector-standard.test.ts — 接口统一标准（2026-12-21 用户令）
 *
 * 用户原话：「不要专门给 M 节点搞特殊处理……所有节点的接口标准都要按照最新 Houdini 的样式，
 * 除了单个的，还有合并类型，统一处理。」
 *
 * 一手依据（本机 Houdini 21.0.440 houdini/config）：
 *   · NodeGraphCommon.inc  GraphConnectorRadius: 0.045   → 直径 0.09 × 牌宽 110px = 9.9px
 *   · NodeGraphCommon.inc  GraphConnectorPickRadius: 0.15 → 命中直径 0.30 × 110px = 33px
 *   · NodeGraphDark.inc    GraphConnector: 0.7 0.7 0.7   → #b3b3b3
 *   · NodeGraphLight.inc   GraphConnector: GREY(0.80)    → #cccccc
 *   · NodeShapes/*.json    inputs/outputs [x, y, angle]  → 接口圆心落位（含弯曲形状）
 *
 * 锁三件事：① 令牌数值来自源码换算；② 单输入 / 多输入 / 输出 / widget 全部同一色同一径；
 * ③ 渲染层没有「合并节点专用」分支或专用类。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PORT } from './node-plate-tokens.ts'
import { nodeDefs } from './core-nodes.ts'
import { renderCompactBar } from './node-registry.ts'

const CSS = readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
const REG = readFileSync(resolve(__dirname, 'node-registry.ts'), 'utf8')
const WIDGET_RENDERERS = readFileSync(resolve(__dirname, 'node-widget-renderers.ts'), 'utf8')

function collectVNodes(v: any, out: any[]): void {
  if (!v) return
  if (Array.isArray(v)) { v.forEach((x) => collectVNodes(x, out)); return }
  if (typeof v !== 'object') return
  if (v.props) out.push(v)
  if (v.children) collectVNodes(v.children, out)
}

function handlesOf(nodeName: string): any[] {
  const def = (nodeDefs as Record<string, any>)[nodeName]
  const ins = Object.entries(def.input?.required || {}).map(([name, w]: any) => ({ name, widget: w, type: def.input_port_types?.[name] || 'STRING' }))
    .concat(Object.entries(def.input?.optional || {}).map(([name, w]: any) => ({ name, widget: w, type: def.input_port_types?.[name] || 'STRING' })))
  const outs = (def.output_name || []).map((name: string, i: number) => ({ name, type: (def.output || [])[i] || 'STRING' }))
  const vnode = renderCompactBar(nodeName, null, def, { id: 'n', data: {}, selected: false }, '#4F8CFF', ins, outs, {})
  const all: any[] = []
  collectVNodes(vnode, all)
  return all.filter((n) => n.props && typeof n.props.id === 'string' && n.props.id.startsWith('type:'))
}

describe('接口统一标准 · 源码换算令牌', () => {
  it('视觉直径 = 2 × GraphConnectorRadius 0.045 × 牌宽 110 = 9.9px；命中 = 2 × PickRadius 0.15 × 110 = 33px', () => {
    expect(PORT.size).toBeCloseTo(2 * 0.045 * 110, 6)
    expect(PORT.size).toBe(9.9)
    expect(PORT.pickSize).toBeCloseTo(2 * 0.15 * 110, 6)
    expect(PORT.pickSize).toBe(33)
  })

  it('CSS 令牌与 JS 同值：--an-node-port-size: 9.9px、--an-port-hit-size: 33px', () => {
    expect(CSS).toMatch(/--an-node-port-size:\s*9\.9px\s*;/)
    expect(CSS).toMatch(/--an-port-hit-size:\s*33px\s*;/)
  })

  it('接口色 = GraphConnector：暗档 #b3b3b3（0.7 0.7 0.7）、浅色主题 #cccccc（GREY(0.80)）', () => {
    expect(CSS).toMatch(/--an-connector:\s*#b3b3b3\s*;/)
    // 浅色主题块内覆盖为 #cccccc（同一主题块内、块闭合前）
    expect(CSS).toMatch(/data-theme='warm-paper'\][^}]*--an-connector:\s*#cccccc\s*;/)
  })
})

describe('接口统一标准 · 所有节点同一套外观（无 M 节点特判）', () => {
  it('单输入多输出（分裂）/ 多输入（合并）/ 无输入（几何源）的接口色完全一致，且都是 --an-connector', () => {
    const samples: Record<string, string[]> = {}
    for (const name of ['分裂', '合并', '几何源']) {
      const hs = handlesOf(name)
      expect(hs.length, `${name} 应有接口`).toBeGreaterThan(0)
      samples[name] = hs.map((h) => String((h.props.style || {}).background))
    }
    const all = Object.values(samples).flat()
    expect(all.length).toBeGreaterThan(0)
    for (const bg of all) expect(bg).toContain('--an-connector')
    // 三者逐字相同（同一枚令牌，不随节点/端口类型变化）
    expect(new Set(all).size).toBe(1)
  })

  it('接口色不再来自数据类型/家族色：渲染层不调用 getPortColor/familyColor 给接口上色', () => {
    expect(WIDGET_RENDERERS).not.toMatch(/getPortColor\s*\(/)
    expect(WIDGET_RENDERERS).not.toMatch(/const portColor = isThemeVar/)
    expect(REG).not.toMatch(/_hasMultiInput|_connectorOut|handle--connector/)
    expect(CSS).not.toContain('.alpha-node__handle--connector')
  })

  it('CSS 基类把所有 .alpha-node__handle 统一成 GraphConnector 灰 + 接口直径令牌（覆盖内联类型色）', () => {
    expect(CSS).toMatch(/\.alpha-node__handle\s*\{[^}]*width:\s*var\(--an-node-port-size\)\s*!important/)
    expect(CSS).toMatch(/\.alpha-node__handle\s*\{[^}]*background:\s*var\(--an-connector[^}]*!important/)
  })

  it('multi-input 长条与单点共用直径令牌：stroke-width: var(--an-node-port-size)，不再写死 10.6px/10.3px', () => {
    expect(CSS).toMatch(/\.an-rail-curve path\s*\{[^}]*stroke-width:\s*var\(--an-node-port-size/)
    expect(CSS).not.toMatch(/stroke-width:\s*10\.6px/)
    expect(CSS).not.toContain('10.3px')
  })

  it('锚点接口圆心落在锚点坐标上（top: var(--an-anchor-top) + translate(-50%,-50%)），弯曲形状随锚点起伏', () => {
    expect(CSS).toMatch(/\.alpha-node__port-anchors \.alpha-node__handle\.vue-flow__handle-top:not\(\.alpha-node__handle--multi-rail\)[\s\S]{0,260}top:\s*var\(--an-anchor-top/)
    expect(CSS).toMatch(/\.alpha-node__port-anchors \.alpha-node__handle\.vue-flow__handle-top:not\(\.alpha-node__handle--multi-rail\)[\s\S]{0,260}translate\(-50%,\s*-50%\)/)
  })
})

describe('接口 hover 光晕 = Houdini 预选高亮色（不再用青绿 --an-primary 系）', () => {
  it('--an-port-halo 暗浅两档同值 rgba(191, 219, 255, 0.8)（GraphPreSelection 0.75 0.86 1.0）', () => {
    const defs = CSS.match(/--an-port-halo:\s*[^;]+;/g) || []
    expect(defs.length).toBeGreaterThanOrEqual(2)
    for (const d of defs) expect(d).toContain('rgba(191, 219, 255, 0.8)')
    expect(CSS).not.toContain('rgba(45, 144, 137')
    expect(CSS).toMatch(/\.alpha-node__handle:hover\s*\{[^}]*box-shadow:[^}]*var\(--an-port-halo\)/)
  })
})
