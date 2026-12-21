/**
 * 票06 · 连线进出方向按原版锚点角度（以及「类型不匹配判红」）读 VueFlow 运行时真实 prop。
 *
 * 实机缺陷（同票05 长条落位同一根因）：@vue-flow/core EdgeWrapper 渲染边组件时传
 * `sourceHandleId` / `targetHandleId`，不传 `sourceHandle` / `targetHandle`。
 * node-houdini-edge.ts 的 wireNormalForHandle / isEdgeTypeMismatch / wireEdgeValues
 * 都只读后者 ⇒ 真机上永远拿不到端口：
 *   · 端口法线永远走四方向回退（原版 NodeShapes 锚点角度 102.6°→75.24° 从未通电）；
 *   · 类型不匹配的连线永远不会画红虚线。
 *
 * 原版依据：NodeShapes/cigar.json inputs 角度 102.6°（左端）→ 88.89°（中）→ 75.24°（右端）；
 * multi-input 长条上第 i 条入线落在槽位处按局部弧法线进入（railSlotNormal）。
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, type App } from 'vue'
import { createPinia } from 'pinia'
import { Position } from '@vue-flow/core'

const railEdges = { value: [] as any[] }
const MERGE_DEF = {
  input: { required: {}, optional: { IN: ['DATA'] } },
  output_name: ['MERGED'],
  port_cardinality: { IN: 'multiple' },
}
const GEO_DEF = {
  input: { required: {}, optional: {} },
  output_name: ['GEO'],
  output: ['DATA'],
}
vi.mock('@vue-flow/core', async (orig) => {
  const actual = await (orig as any)()
  return {
    ...actual,
    useVueFlow: (...args: any[]) => {
      try {
        const r = actual.useVueFlow(...args)
        if (r && r.edges) return { ...r, edges: railEdges }
      } catch { /* 无 provider */ }
      return { edges: railEdges }
    },
  }
})
vi.mock('./node-registry.ts', async (orig) => {
  const actual = await (orig as any)()
  return {
    ...actual,
    getNodeDef: (t: unknown) => {
      if (t === '合并') return MERGE_DEF
      if (t === '几何源') return GEO_DEF
      return actual.getNodeDef(t)
    },
  }
})

import { HoudiniEdge, getHoudiniPath, handleCenter } from './node-houdini-edge.ts'
import { railSlotNormal, railTargetForEdge } from './node-multi-input-rail.ts'
import { angleToNormal, wireNormalForHandle } from './node-wire-angle.ts'

const mergeNode = { id: 'm', type: '合并', data: {}, dimensions: { width: 110, height: 33 } }
const edges3 = ['e-a', 'e-b', 'e-c'].map((id, i) => ({
  id, source: 's' + i, target: 'm', sourceHandle: 'type:GEO:DATA', targetHandle: 'type:IN:DATA',
}))

interface Rendered { d: string; html: string; stop: () => void }
function renderEdge(extra: Record<string, unknown> = {}): Rendered {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({
    render: () => h(HoudiniEdge as any, {
      id: 'e-a',
      sourceX: 200, sourceY: 100,
      targetX: 500, targetY: 300,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceNode: null,
      targetNode: null,
      data: null,
      ...extra,
    }),
  })
  app.use(createPinia())
  app.mount(host)
  const el = host.querySelector('path')
  return { d: el?.getAttribute('d') || '', html: host.innerHTML, stop: () => { app?.unmount(); app = null; host.remove() } }
}

afterEach(() => { railEdges.value = [] })

describe('W1/W2 长条槽位法线来自 cigar 原版锚点角度', () => {
  it('W2 cigar 3 槽：左槽法线偏左上、居中近正上、右槽偏右上；直边形状退化成正上', () => {
    const ns = [0, 1, 2].map((i) => railSlotNormal('cigar', i, 3)!)
    expect(ns.every(Boolean)).toBe(true)
    for (const n of ns) expect(Math.hypot(n.x, n.y)).toBeCloseTo(1, 6)
    expect(ns[0].x).toBeLessThan(-0.05)
    expect(ns[1].x).toBeGreaterThan(-0.05)
    expect(ns[1].x).toBeLessThan(0.05)
    expect(ns[2].x).toBeGreaterThan(0.08)
    for (const n of ns) expect(n.y).toBeLessThan(-0.9)
    // 直边形状（rect 角恒 90°）→ 每槽都是正上，不弯
    for (const i of [0, 1, 2]) {
      const r = railSlotNormal('rect', i, 3)!
      expect(r.x).toBeCloseTo(0, 6)
      expect(r.y).toBeCloseTo(-1, 6)
    }
    expect(railSlotNormal('cigar', 0, 0)).not.toBeNull()
  })

  it('W1 真机 prop 形态（只传 sourceHandleId/targetHandleId）：三条入线终点切向按各自槽位法线进入', () => {
    railEdges.value = edges3
    for (const e of edges3) {
      const rail = railTargetForEdge({
        targetNode: mergeNode, targetDef: MERGE_DEF, targetHandle: 'type:IN:DATA',
        edgeId: e.id, edges: railEdges.value, baseX: 500, baseY: 300,
      })!
      const tn = railSlotNormal(rail.shape, rail.index, rail.total)!
      // 2026-12-21 接口圆心修正：Vue Flow 边点 (200,100) 是 handle 盒底边 → 圆心 (200,95.05)；
      // 长条目标坐标由 railTargetForEdge 从盒上沿算槽位，不再二次修正。
      const sp = handleCenter(200, 100, Position.Bottom)
      const opts = {
        sourceX: sp.x, sourceY: sp.y, targetX: rail.x, targetY: rail.y,
        sourcePosition: Position.Bottom, targetPosition: Position.Top,
        sourceNormal: angleToNormal(270)!, targetNormal: tn,
      }
      const expected = getHoudiniPath(opts)[0]
      const r = renderEdge({ id: e.id, targetNode: mergeNode, sourceNode: null, targetHandleId: 'type:IN:DATA' })
      try {
        expect(r.d).toBe(expected)
      } finally { r.stop() }
    }
  })

  it('W4 源端也读 sourceHandleId：cigar 输出中锚角度 -88.89°（非正下）', () => {
    const srcNormal = wireNormalForHandle(mergeNode, MERGE_DEF, 'type:MERGED:DATA', 'output', angleToNormal(270)!)
    const sp = handleCenter(200, 100, Position.Bottom)
    const tp = handleCenter(500, 300, Position.Top)
    const opts = {
      sourceX: sp.x, sourceY: sp.y, targetX: tp.x, targetY: tp.y,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      sourceNormal: srcNormal, targetNormal: null,
    }
    const expected = getHoudiniPath(opts)[0]
    const r = renderEdge({ id: 'x', targetNode: null, sourceNode: mergeNode, sourceHandleId: 'type:MERGED:DATA', targetHandleId: null })
    try { expect(r.d).toBe(expected) } finally { r.stop() }
  })
})

describe('W3 类型不匹配判红也读真实 handle prop（虚线）', () => {
  it('W3 仅传 handleId：JSON → Bool 不兼容 → 红虚线（stroke-dasharray）', () => {
    const geo = { id: 'g', type: '几何源', data: {}, dimensions: { width: 110, height: 33 } }
    const r = renderEdge({
      id: 'bad', targetNode: geo, sourceNode: null,
      sourceHandleId: 'type:GEO:JSON', targetHandleId: 'type:IN:Bool',
    })
    try {
      expect(r.html).toContain('dasharray')
    } finally { r.stop() }
  })

  it('W3b 兼容类型（DATA → DATA）不画虚线（对照）', () => {
    const geo = { id: 'g', type: '几何源', data: {}, dimensions: { width: 110, height: 33 } }
    const r = renderEdge({
      id: 'ok', targetNode: geo, sourceNode: null,
      sourceHandleId: 'type:GEO:DATA', targetHandleId: 'type:IN:DATA',
    })
    try {
      expect(r.html).not.toContain('dasharray')
    } finally { r.stop() }
  })
})
