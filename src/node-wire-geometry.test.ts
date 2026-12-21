/**
 * node-wire-geometry.test.ts — 连线几何/线宽/拖拽预览与 Houdini 源码对齐锁。
 *
 * 源码依据（本机 Houdini 21.0.440）：
 *   · NodeGraphCommon.inc：GraphWireMinCurveRadius 0.15 / GraphWireMaxCurveRadius 0.3 /
 *     GraphWireStubLength 0.20；1 牌宽 = 1 Houdini 单位 = 110px。
 *   · libOPUI.dll OPUI_GraphLooks::paintWire 默认档半径公式（0x14606e 段）：
 *     r = min(Max, 距离×0.5) → min(r, |dot(delta,n0)|×0.5, |dot(delta,n1)|×0.5)
 *       → max(r, Min) → min(r, 距离×0.25)。
 *   · 原版截图（.scratch/houdini-help/node_ring.jpg）线宽 2px @ 牌宽 166px → 110px 牌宽 1.33px。
 * 拖拽预览：之前 connectionLineType:'houdini' 不是 Vue Flow 认识的类型 → 画直线；
 * 现走 connection-line 插槽 HoudiniConnectionLine，与连好后的边同一套 getHoudiniPath。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createApp, h } from 'vue'
import { Position } from '@vue-flow/core'
import { EDGE } from './node-plate-tokens.ts'
import { getHoudiniPath, wireRadius } from './node-houdini-edge.ts'
import { HoudiniConnectionLine } from './node-houdini-connection-line.ts'

const CSS = readFileSync(path.resolve(process.cwd(), 'src/node-alpha-node-layout-fix.css'), 'utf8')
const PANEL_SRC = readFileSync(path.resolve(process.cwd(), 'src/node-canvas-panel.ts'), 'utf8')
const EDGE_SRC = readFileSync(path.resolve(process.cwd(), 'src/node-houdini-edge.ts'), 'utf8')
const CL_SRC = readFileSync(path.resolve(process.cwd(), 'src/node-houdini-connection-line.ts'), 'utf8')

const DOWN = { x: 0, y: 1 }
const UP = { x: 0, y: -1 }

describe('wireRadius — Houdini paintWire 默认档半径公式', () => {
  it('常量按 1 牌宽 = 110px 换算：Max 0.3→33、Min 0.15→16.5', () => {
    expect(EDGE.R_MAX).toBe(33)
    expect(EDGE.R_MIN).toBe(16.5)
  })

  it('远距错位：上限 33（被 MaxCurveRadius 夹住，不被 距离×0.25 误伤）', () => {
    // delta=(300,200), dist≈360.6, |dot|=200 → min(33,100,100)=33 → 33 ≤ dist/4=90.1
    expect(wireRadius({ x: 0, y: 0 }, { x: 300, y: 200 }, DOWN, UP)).toBeCloseTo(33, 6)
  })

  it('中距：被两端法线投影收紧（|dy|/2）', () => {
    // delta=(100,40), dist≈107.7, |dot|=40 → min(33,20,20)=20 → max(20,16.5)=20 → min(20,26.9)=20
    expect(wireRadius({ x: 0, y: 0 }, { x: 100, y: 40 }, DOWN, UP)).toBeCloseTo(20, 6)
  })

  it('近距离：先保底 MinCurveRadius，再被 距离×0.25 收紧', () => {
    // delta=(20,10), dist≈22.36, |dot|=10 → min(33,5,5)=5 → max(5,16.5)=16.5 → min(16.5,5.59)=5.59
    expect(wireRadius({ x: 0, y: 0 }, { x: 20, y: 10 }, DOWN, UP)).toBeCloseTo(Math.hypot(20, 10) * 0.25, 6)
  })

  it('侧向目标（法线投影≈0）：落到下限 16.5，再受 距离×0.25 限制', () => {
    // delta=(200,0), |dot|=0 → 0 → max→16.5 → min(16.5, 50)=16.5
    expect(wireRadius({ x: 0, y: 0 }, { x: 200, y: 0 }, DOWN, UP)).toBeCloseTo(16.5, 6)
  })
})

describe('getHoudiniPath — 圆弧半径走公式，不再写死 20.5 / 不随节点高度变', () => {
  const base = {
    sourceX: 100, sourceY: 100, targetX: 400, targetY: 300,
    sourcePosition: Position.Bottom, targetPosition: Position.Top,
  }

  it('base 几何：半径 = 33（源码公式），弧段 A33,33', () => {
    const d = getHoudiniPath(base)[0]
    expect(d).toContain('A33,33')
    expect(d).not.toContain('A20.5')
  })

  it('源码里没有节点高度联动（R_SIZE_RATIO / radiusFor 已删）', () => {
    expect(EDGE_SRC).not.toContain('radiusFor')
    expect(EDGE_SRC).not.toContain('R_SIZE_RATIO')
    expect(EDGE_SRC).toContain('wireRadius(p0, p3, n0, n1)')
  })
})

describe('拖拽预览 = 连好后的几何（同一套 getHoudiniPath）', () => {
  const base = {
    sourceX: 100, sourceY: 100, targetX: 400, targetY: 300,
    sourcePosition: Position.Bottom, targetPosition: Position.Top,
  }

  it('HoudiniConnectionLine 渲染的 d 与 getHoudiniPath 逐字一致', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(HoudiniConnectionLine as any, {
        ...base, sourceNode: null, sourceHandle: null, targetNode: null, targetHandle: null,
      }),
    })
    app.mount(host)
    try {
      const p = host.querySelector('path')
      expect(p).toBeTruthy()
      expect(p!.getAttribute('d')).toBe(getHoudiniPath(base)[0])
      expect(p!.getAttribute('style') || '').toContain('stroke-width: 1.33')
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('canvas 注册 connection-line 插槽，不再传 Vue Flow 不认识的 connectionLineType: houdini', () => {
    expect(PANEL_SRC).toContain("'connection-line': (p) => h(HoudiniConnectionLine, p)")
    expect(PANEL_SRC).not.toMatch(/connectionLineType:\s*'houdini'/)
  })

  it('预览组件消费同一套几何与法线反查（防另写一条曲线）', () => {
    expect(CL_SRC).toContain('getHoudiniPath(')
    expect(CL_SRC).toContain('wireNormalForHandle(')
  })
})

describe('线宽：Houdini 比例 1.33px（2px @ 166px 牌宽）', () => {
  it('EDGE.WIDTH = 1.33，CSS --an-wire-width 同值', () => {
    expect(EDGE.WIDTH).toBe(1.33)
    const m = CSS.match(/--an-wire-width:\s*([0-9.]+)px\s*;/)
    expect(m).toBeTruthy()
    expect(Number(m![1])).toBe(EDGE.WIDTH)
  })

  it('边组件 / 默认边选项 / 预览都用 EDGE.WIDTH，不再写死 1.6', () => {
    expect(EDGE_SRC).toContain('strokeWidth: widthFromTable ?? EDGE.WIDTH')
    expect(EDGE_SRC).not.toContain('strokeWidth: widthFromTable ?? 1.6')
    expect(PANEL_SRC).toContain('strokeWidth: EDGE.WIDTH')
    expect(CSS).toContain('stroke-width: var(--an-wire-width, 1.33px)')
  })
})
