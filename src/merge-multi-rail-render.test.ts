/**
 * 票05 · 长条接口渲染级通电：HoudiniEdge 用 VueFlow 运行时真实 prop 名（targetHandleId）
 * 也要能把三条入线的端点沿长条按连接顺序排开。
 *
 * 背景（实机缺陷）：@vue-flow/core 1.48.2 EdgeWrapper 渲染边组件时传的是
 * `sourceHandleId` / `targetHandleId`，不传 `sourceHandle` / `targetHandle`。
 * 只认后者的写法在真机上永远拿不到端口 → 三条线全落在长条中心同一点。
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, type App } from 'vue'
import { createPinia } from 'pinia'

const railEdges = { value: [] as any[] }
const MERGE_DEF = {
  input: { required: { IN: { type: 'DATA' } }, optional: {} },
  output_name: ['MERGED'],
  port_cardinality: { IN: 'multiple' },
}
vi.mock('@vue-flow/core', async (orig) => {
  const actual = await (orig as any)()
  return {
    ...actual,
    useVueFlow: (...args: any[]) => {
      try {
        const r = actual.useVueFlow(...args)
        if (r && r.edges) return { ...r, edges: railEdges }
      } catch { /* 无 provider：给边组件最小边表 */ }
      return { edges: railEdges }
    },
  }
})

vi.mock('./node-registry.ts', async (orig) => {
  const actual = await (orig as any)()
  return {
    ...actual,
    getNodeDef: (t: unknown) => (t === '合并' ? MERGE_DEF : actual.getNodeDef(t)),
  }
})

import { Position } from '@vue-flow/core'
import { HoudiniEdge } from './node-houdini-edge.ts'

const targetNode = { id: 'm', type: '合并', data: {}, dimensions: { width: 110, height: 33 } }
const edges3 = ['e-a', 'e-b', 'e-c'].map((id, i) => ({
  id, source: 's' + i, target: 'm', sourceHandle: 'type:GEO:DATA', targetHandle: 'type:IN:DATA',
}))

function renderEndX(edgeId: string, extra: Record<string, unknown> = {}): { endX: number; endY: number; stop: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({
    render: () => h(HoudiniEdge as any, {
      id: edgeId,
      sourceX: 200, sourceY: 100,
      targetX: 500, targetY: 300,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceNode: null,
      targetNode,
      data: null,
      ...extra,
    }),
  })
  app.use(createPinia())
  app.mount(host)
  const d = host.querySelector('path')?.getAttribute('d') || ''
  const nums = (d.match(/-?[0-9]*\.?[0-9]+/g) || []).map(Number)
  const endX = nums[nums.length - 2]
  const endY = nums[nums.length - 1]
  return { endX, endY, stop: () => { app?.unmount(); app = null; host.remove() } }
}

afterEach(() => { railEdges.value = [] })

describe('票05 · 边组件读真实 handle prop（targetHandleId）', () => {
  it('R1 targetHandleId: 三条入线端点沿长条 1/4·1/2·3/4 分布（±22.35px @110 宽）', () => {
    railEdges.value = edges3
    const xs = edges3.map((e) => {
      const r = renderEndX(e.id, { targetHandleId: e.targetHandle })
      try { return r.endX } finally { r.stop() }
    })
    expect(xs[0]).toBeCloseTo(500 - 22.34925, 2)
    expect(xs[1]).toBeCloseTo(500, 2)
    expect(xs[2]).toBeCloseTo(500 + 22.34925, 2)
    expect(xs[0]).toBeLessThan(xs[1])
    expect(xs[1]).toBeLessThan(xs[2])
  })

  it('R2 旧的 targetHandle prop 仍认（独立渲染/旧单测不破）', () => {
    railEdges.value = edges3
    const r = renderEndX('e-c', { targetHandle: 'type:IN:DATA' })
    try { expect(r.endX).toBeCloseTo(500 + 22.34925, 2) } finally { r.stop() }
  })

  it('R3 非合并节点（无 multiple 端口）端点不偏移：停在 targetX', () => {
    railEdges.value = edges3
    const r = renderEndX('e-b', { targetNode: { id: 'x', type: '几何源', data: {}, dimensions: { width: 110, height: 33 } }, targetHandleId: 'type:IN:DATA' })
    try { expect(r.endX).toBeCloseTo(500, 2) } finally { r.stop() }
  })

  it('R4 端点 y 贴长条弧：中央 e-b 比两侧 e-a/e-c 高（endY 更小），两侧等高', () => {
    railEdges.value = edges3
    const ys = edges3.map((e) => {
      const r = renderEndX(e.id, { targetHandleId: e.targetHandle })
      try { return r.endY } finally { r.stop() }
    })
    expect(ys[1]).toBeCloseTo(300, 1)
    expect(ys[0]).toBeCloseTo(301.49, 1)
    expect(ys[0]).toBeGreaterThan(ys[1])
    expect(Math.abs(ys[0] - ys[2])).toBeLessThan(0.3)
  })
})
