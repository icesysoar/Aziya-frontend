/**
 * 合并节点 · Houdini multi-input「长条接口」判据（票05）
 *
 * 用户 2026-12-21：把切口顶部的输入端口按原版机制做——不是一个个分开的点，
 * 而是一颗横跨牌顶的长条接口；多条入线连在这条长条上，按连接顺序从左到右落位。
 *
 * 一手依据：SideFX 论坛 topic/40854（multi input + 白框列输入及顺序）；
 * opwire 文档（multi-input 输入按顺序连续填入）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeDefs } from './core-nodes.ts'
import { mergeInputList } from './merge-input-list.ts'
import {
  inputRailSpan,
  inputRailCenterX,
  inputRailCurve,
  multiInputRailHandleStyle,
  multiInputRailCurvePath,
  railSlotFraction,
  railSlotX,
  railOffsetPx,
  railYAtFraction,
  railYOffsetPx,
  railTargetForEdge,
  isMultiInputPort,
} from './node-multi-input-rail.ts'
import { renderCompactBar } from './node-registry.ts'

const DEF = (nodeDefs as Record<string, any>)['合并']
const targetNode = (w = 110) => ({ id: 'm', type: '合并', data: {}, dimensions: { width: w, height: 33 } })
const edge = (id: string, source: string, handle = 'type:IN:DATA') => ({ id, source, target: 'm', targetHandle: handle })

describe('票05 · 长条接口几何（由形状输入锚点跨度派生）', () => {
  it('G1 cigar 输入锚点跨度 = 0.1004..0.9131，中心 0.50675', () => {
    const span = inputRailSpan('cigar')
    expect(span.xMin).toBeCloseTo(0.1004, 4)
    expect(span.xMax).toBeCloseTo(0.9131, 4)
    expect(inputRailCenterX('cigar')).toBeCloseTo(0.50675, 4)
  })

  it('G2 长条 handle 盒：按输入锚点弧的包围带定位（左/宽横跨跨度，上下沿落在锚点 y 极值）', () => {
    const st: Record<string, string> = multiInputRailHandleStyle('cigar')
    expect(st['--an-rail-left']).toBe('10.040%')
    expect(st['--an-rail-span']).toBe('81.270%')
    // cigar 输入锚点 y ∈ [-0.12, -0.0568]（牌坐标 0..0.3）：顶沿 -40%、底沿 118.933%
    expect(st['--an-rail-top']).toBe('-40.000%')
    expect(st['--an-rail-bottom']).toBe('118.933%')
    // 条宽远大于旧圆点（7px），确实是「长条」
    expect(parseFloat(st['--an-rail-span'])).toBeGreaterThan(70)
  })

  it('G3 槽位分布：单线居中；3 线 1/4、1/2、3/4 且左右对称、严格递增', () => {
    expect(railSlotFraction(0, 1)).toBeCloseTo(0.5, 6)
    expect(railSlotX('cigar', 0, 1)).toBeCloseTo(inputRailCenterX('cigar'), 6)

    const xs = [0, 1, 2].map((i) => railSlotX('cigar', i, 3))
    expect(xs[0]).toBeCloseTo(0.303575, 5)
    expect(xs[1]).toBeCloseTo(0.50675, 5)
    expect(xs[2]).toBeCloseTo(0.709925, 5)
    expect(xs[0]).toBeLessThan(xs[1])
    expect(xs[1]).toBeLessThan(xs[2])
    expect(xs[0] + xs[2]).toBeCloseTo(2 * xs[1], 6)
  })

  it('G4 偏移换算：3 线时中间 0px、两侧 ±22.35px（110px 牌宽），随牌宽等比', () => {
    const off = [0, 1, 2].map((i) => railOffsetPx('cigar', i, 3, 110))
    expect(off[1]).toBeCloseTo(0, 5)
    expect(off[0]).toBeCloseTo(-22.34925, 3)
    expect(off[2]).toBeCloseTo(22.34925, 3)
    const wide = [0, 1, 2].map((i) => railOffsetPx('cigar', i, 3, 220))
    expect(wide[0]).toBeCloseTo(off[0] * 2, 3)
    expect(wide[2]).toBeCloseTo(off[2] * 2, 3)
  })

  it('G5 长条曲线由形状输入锚点派生：cigar 呈上拱弧（中央最高、两端低），path 在 0..100 视框内闭合跨度', () => {
    const c = inputRailCurve('cigar')!
    expect(c).toBeTruthy()
    expect(c.straight).toBe(false)
    expect(c.yMin).toBeCloseTo(-0.12, 4)
    expect(c.yMax).toBeCloseTo(-0.0568, 4)
    expect(c.points.length).toBe(11)
    const d = multiInputRailCurvePath('cigar')!
    expect(d.startsWith('M0,100')).toBe(true)
    // 首锚点在弧底（v=100），中央锚点圆顶（v=0）
    expect(d).toContain(',0 ')
    expect(railYAtFraction('cigar', 0.5)!).toBeCloseTo(-0.12, 4)
    expect(railYAtFraction('cigar', 0)!).toBeCloseTo(-0.0568, 4)
    expect(railYAtFraction('cigar', 1)!).toBeCloseTo(-0.0569, 4)
  })

  it('G6 直线锚点形状（bone y 全等）退化成水平直线：无弧度、上下沿各让 4.95px 条厚（接口直径 9.9px 的一半）', () => {
    const c = inputRailCurve('bone')!
    expect(c.straight).toBe(true)
    expect(c.yMin).toBeCloseTo(-0.085, 6)
    expect(c.yMax).toBeCloseTo(-0.085, 6)
    const d = multiInputRailCurvePath('bone')!
    const vs = d.match(/,([0-9.]+)/g)!.map((s) => parseFloat(s.slice(1)))
    expect(vs.every((v) => Math.abs(v - 50) < 1e-6)).toBe(true)
    const st = multiInputRailHandleStyle('bone')
    expect(st['--an-rail-top']).toBe('calc(-28.333% - 4.95px)')
    expect(st['--an-rail-bottom']).toBe('calc(128.333% - 4.95px)')
    expect(railYOffsetPx('bone', 0, 3, 110)).toBeCloseTo(0, 6)
  })

  it('G7 槽位 y 沿弧插值（相对盒上沿）：3 线时中央线在弧顶（偏移 0）、两侧下落到 1.49/1.33px；随牌宽等比', () => {
    const dy = [0, 1, 2].map((i) => railYOffsetPx('cigar', i, 3, 110))
    expect(dy[1]).toBeCloseTo(0, 1)
    expect(dy[0]).toBeCloseTo(1.486, 2)
    expect(dy[2]).toBeCloseTo(1.333, 2)
    expect(dy[0]).toBeGreaterThan(dy[1])
    // 原版锚点采样略不对称（0.1004/0.9131 与 y 小数位），两端槽位差 ≤0.2px
    expect(Math.abs(dy[0] - dy[2])).toBeLessThan(0.3)
    const wide = [0, 1, 2].map((i) => railYOffsetPx('cigar', i, 3, 220))
    expect(wide[0]).toBeCloseTo(dy[0] * 2, 3)
    expect(wide[1]).toBeCloseTo(0, 1)
  })
})

describe('票05 · 白框顺序与连线落位同源', () => {
  it('M1 白框条目携带 edgeId，顺序 = 边表连接顺序', () => {
    const entries = mergeInputList(
      [edge('e-c', 'c'), edge('e-a', 'a'), edge('e-b', 'b')],
      [{ id: 'a', type: '源', data: { label: '甲' } }, { id: 'b', type: '源', data: { label: '乙' } }, { id: 'c', type: '源', data: { label: '丙' } }],
      'm',
    )
    expect(entries.map((e) => e.edgeId)).toEqual(['e-c', 'e-a', 'e-b'])
    expect(entries.map((e) => e.label)).toEqual(['丙', '甲', '乙'])
  })

  it('M2 同一批边：wire 端点沿长条按连接顺序从左到右分布，且 y 贴弧（中央高、两侧低）', () => {
    const edges = [edge('e-c', 'c'), edge('e-a', 'a'), edge('e-b', 'b')]
    const ends = edges.map((e) => railTargetForEdge({
      targetNode: targetNode(), targetDef: DEF, targetHandle: e.targetHandle,
      edgeId: e.id, edges, baseX: 550, baseY: 300,
    })!)
    const x = ends.map((r) => r.x)
    expect(x[0]).toBeCloseTo(550 - 22.34925, 3)
    expect(x[1]).toBeCloseTo(550, 3)
    expect(x[2]).toBeCloseTo(550 + 22.34925, 3)
    expect(x[0]).toBeLessThan(x[1])
    expect(x[1]).toBeLessThan(x[2])
    expect(ends[1].y).toBeCloseTo(300, 1)
    expect(ends[0].y).toBeCloseTo(301.49, 1)
    expect(ends[0].y).toBeGreaterThan(ends[1].y)
    expect(Math.abs(ends[0].y - ends[2].y)).toBeLessThan(0.3)
  })

  it('M3 断开重排：剩 2 条时重新占 1/3、2/3 槽位；单条居中', () => {
    const two = [edge('e-a', 'a'), edge('e-b', 'b')]
    const x2 = two.map((e) => railTargetForEdge({
      targetNode: targetNode(), targetDef: DEF, targetHandle: e.targetHandle,
      edgeId: e.id, edges: two, baseX: 500, baseY: 300,
    })!.x)
    expect(x2[0]).toBeLessThan(x2[1])
    expect((x2[0] + x2[1]) / 2).toBeCloseTo(500, 3)

    const one = [edge('e-a', 'a')]
    const x1 = railTargetForEdge({
      targetNode: targetNode(), targetDef: DEF, targetHandle: one[0].targetHandle,
      edgeId: one[0].id, edges: one, baseX: 500, baseY: 300,
    })!
    expect(x1.x).toBeCloseTo(500, 3)
    expect(x1.index).toBe(0)
    expect(x1.total).toBe(1)
  })

  it('M4 只认声明 multiple 的端口；其他端口/找不到的边返回 null', () => {
    expect(isMultiInputPort(DEF, 'type:IN:DATA')).toBe(true)
    expect(isMultiInputPort(DEF, 'type:MERGED:DATA')).toBe(false)
    expect(isMultiInputPort({ port_cardinality: { IN: 'single' } }, 'type:IN:DATA')).toBe(false)

    const edges = [edge('e-a', 'a'), edge('e-w', 'w', 'widget:points')]
    expect(railTargetForEdge({
      targetNode: targetNode(), targetDef: DEF, targetHandle: 'type:MERGED:DATA',
      edgeId: 'e-a', edges, baseX: 500, baseY: 300,
    })).toBeNull()
    expect(railTargetForEdge({
      targetNode: targetNode(), targetDef: DEF, targetHandle: 'type:IN:DATA',
      edgeId: 'missing', edges, baseX: 500, baseY: 300,
    })).toBeNull()
  })
})

describe('票05 · 渲染层：合并节点只有一颗长条输入 handle', () => {
  function collectVNodes(v: any, out: any[]): void {
    if (!v) return
    if (Array.isArray(v)) { v.forEach((x) => collectVNodes(x, out)); return }
    if (typeof v !== 'object') return
    if (v.props) out.push(v)
    if (v.children) collectVNodes(v.children, out)
  }

  it('H1 renderCompactBar 产出单颗 IN handle，class/style 为长条', () => {
    const vnode = renderCompactBar(
      '合并', null, DEF,
      { id: 'm', data: {}, selected: false },
      null,
      [{ name: 'IN', type: 'DATA' }],
      [{ name: 'MERGED', type: 'DATA' }],
      {},
    )
    const all: any[] = []
    collectVNodes(vnode, all)
    const clsOf = (v: any): string => {
      const raw = v.props.class
      return Array.isArray(raw) ? raw.flat(Infinity).join(' ') : String(raw || '')
    }
    const inHandles = all.filter((n) => n.props && n.props.id === 'type:IN:DATA')
    expect(inHandles).toHaveLength(1)
    const cls = clsOf(inHandles[0])
    expect(cls).toContain('alpha-node__handle--multi-rail')
    const style = inHandles[0].props.style || {}
    expect(style['--an-rail-left']).toBe('10.040%')
    expect(style['--an-rail-span']).toBe('81.270%')
    expect(style['--an-rail-top']).toBe('-40.000%')
    expect(style['--an-rail-bottom']).toBe('118.933%')
    // 2026-12-21 接口统一：长条与单点接口同色（GraphConnector --an-connector），不随端口类型着色
    expect(String(style.background)).toContain('--an-connector')
    // 可见长条：handle 里挂曲线 svg（随形状锚点弯曲）
    expect(all.some((v) => v.props && v.props.class === 'an-rail-curve')).toBe(true)
    const pathV = all.find((v) => v.props && typeof v.props.d === 'string' && v.props.d.startsWith('M0,'))
    expect(pathV).toBeTruthy()

    const outHandles = all.filter((n) => n.props && n.props.id === 'type:MERGED:DATA')
    expect(outHandles).toHaveLength(1)
    const outCls = clsOf(outHandles[0])
    expect(outCls).not.toContain('alpha-node__handle--multi-rail')
    // 输出点 = 与所有节点同一枚 .alpha-node__handle（GraphConnector 灰），不再有合并专用类
    expect(outCls).not.toContain('alpha-node__handle--connector')
    expect(String((outHandles[0].props.style || {}).background)).toContain('--an-connector')
    // CSS 锁：长条 stroke = --an-connector 灰、粗细走接口直径令牌（与单点同值）；无合并专用尺寸类
    const css = readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
    expect(css).toMatch(/\.an-rail-curve path\s*\{[^}]*stroke: var\(--an-connector[^}]*stroke-width: var\(--an-node-port-size/)
    expect(css).not.toContain('.alpha-node__handle--connector')
  })
})
