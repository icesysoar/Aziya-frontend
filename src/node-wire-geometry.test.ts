/**
 * node-wire-geometry.test.ts — 连线几何/线宽/拖拽预览与 Houdini 源码对齐锁。
 *
 * 源码依据（本机 Houdini 21.0.440）：
 *   · NodeGraphCommon.inc：GraphWireMinCurveRadius 0.15 / GraphWireMaxCurveRadius 0.3 /
 *     GraphWireStubLength 0.20；1 牌宽 = 1 Houdini 单位 = 110px。
 *   · libOPUI.dll OPUI_GraphLooks::paintWire 默认档半径公式（0x14606e 段）：
 *     r = min(Max, 距离×0.5) → min(r, |dot(delta,n0)|×0.5, |dot(delta,n1)|×0.5)
 *       → max(r, Min) → min(r, 距离×0.25)。
 *   · 原版截图覆盖率实测（2026-12-21 用户两张原版截图）：牌宽 192px 时线宽 ≈1.1px（paintWire 传 0 = Qt
 *     cosmetic 1px 细线）→ 等比换算 110px 牌宽 = 0.6px（旧 1.33px 约粗 2.2 倍）。
 *   · 接口圆心：Vue Flow getHandlePosition(center=false) 给的是 handle 盒边点，Houdini 线从接口圆点中心
 *     出发/进入 → handleCenter() 按端口法线回退半个接口直径（PORT.size 9.9px）。
 *   · 拖拽预览：终点为光标、无方向约束 → freeEndPath（单弧 + 直线，原版"锥形/J 形"）；吸附到目标接口时
 *     用目标圆心 + 目标法线，与连好后的边同形。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createApp, h } from 'vue'
import { Position } from '@vue-flow/core'
import { EDGE, PORT } from './node-plate-tokens.ts'
import { nodeDefs } from './core-nodes.ts'
import { railCenterAnchor, railPreviewTarget, railTargetForEdge } from './node-multi-input-rail.ts'
import { freeEndPath, getHoudiniPath, handleCenter, wireRadius } from './node-houdini-edge.ts'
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

describe('接口圆心：连线从接口圆点中心出发/进入（Houdini 原版实测）', () => {
  it('Bottom/Top/Left/Right 边点 → 圆心：按法线回退半个接口直径（PORT.size 9.9 → 4.95）', () => {
    const h = PORT.size / 2
    expect(handleCenter(100, 100 + h, Position.Bottom)).toEqual({ x: 100, y: 100 })
    expect(handleCenter(100, 100 - h, Position.Top)).toEqual({ x: 100, y: 100 })
    expect(handleCenter(100 - h, 100, Position.Left)).toEqual({ x: 100, y: 100 })
    expect(handleCenter(100 + h, 100, Position.Right)).toEqual({ x: 100, y: 100 })
  })

  it('边组件与拖拽预览都调用 handleCenter 修正端点，不再直接用 Vue Flow 边点', () => {
    expect(EDGE_SRC).toContain('handleCenter(props.sourceX, props.sourceY, props.sourcePosition)')
    expect(EDGE_SRC).toContain('handleCenter(props.targetX, props.targetY, props.targetPosition)')
    expect(CL_SRC).toContain('handleCenter(props.sourceX, props.sourceY, props.sourcePosition)')
  })
})

describe('拖拽预览：终点自由 = 单弧 + 直线（原版锥形/J 形），不是 S 形', () => {
  const base = {
    sourceX: 100, sourceY: 100, targetX: 400, targetY: 300,
    sourcePosition: Position.Bottom, targetPosition: Position.Top,
  }

  it('freeEndPath：只有一段弧 + 一条直线，终点落在光标，起点沿法线出发', () => {
    const { d } = freeEndPath({ x: 0, y: 0 }, DOWN, { x: 138, y: -116 }, 33)
    expect((d.match(/A/g) || []).length).toBe(1)
    expect((d.match(/L/g) || []).length).toBe(1)
    expect(d.startsWith('M0,0A33,33')).toBe(true)
    expect(d.endsWith('L138,-116')).toBe(true)
  })

  it('原版截图形态复现：向下出线、光标在右上方 → 弧底在起点右下、直线斜向右上', () => {
    // 取自原版拖拽截图：牌宽 192px 下 p0→p3 ≈ (251,-211)，r≈56px → 本仓 110px 牌宽：p3=(138,-116)、r=33
    const { d } = freeEndPath({ x: 0, y: 0 }, DOWN, { x: 138, y: -116 }, 33)
    const m = d.match(/A33,33 0 0 (\d) ([0-9.-]+),([0-9.-]+)L/)
    expect(m).toBeTruthy()
    expect(Number(m![2])).toBeGreaterThan(50)
    expect(Number(m![3])).toBeGreaterThan(10)
  })

  it('HoudiniConnectionLine（未吸附目标）走 freeEndPath：单弧、终点=光标、线宽 0.6', () => {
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
      // 起点经 handleCenter：Bottom 边点 (100,100) → 圆心 (100, 95.05)
      const d = p!.getAttribute('d')!
      expect(d.startsWith('M100,95.05')).toBe(true)
      expect(d).toBe(getHoudiniPath({
        sourceX: 100, sourceY: 100 - PORT.size / 2, targetX: 400, targetY: 300,
        sourcePosition: Position.Bottom, targetPosition: Position.Top, targetFree: true,
      })[0])
      expect((d.match(/A/g) || []).length).toBe(1)
      expect(d.endsWith('L400,300')).toBe(true)
      expect(p!.getAttribute('style') || '').toContain('stroke-width: 0.6')
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('吸附到目标接口时：终点 = 目标接口圆心（handleBounds + 节点位置），非光标', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(HoudiniConnectionLine as any, {
        sourceX: 100, sourceY: 100, sourcePosition: Position.Bottom,
        targetX: 400, targetY: 300, targetPosition: Position.Top,
        sourceNode: null, sourceHandle: null,
        targetNode: { id: 'n2', type: 'unknown', computedPosition: { x: 300, y: 200 } },
        targetHandle: { id: 'type:in:STRING', type: 'target', position: Position.Top, x: 90, y: -10, width: 10, height: 10 },
      }),
    })
    app.mount(host)
    try {
      const d = host.querySelector('path')!.getAttribute('d')!
      // 目标圆心 = 盒上沿点 (395,190) 经 handleCenter 回退 PORT.size/2（与边组件同一算式）→ (395,194.95)。
      // 旧实现直接取盒中心 (395,195)：盒高（DOM 10px）与接口直径 PORT.size(9.9) 差 0.05px，真机预览终点比边偏 0.05。
      expect(d.endsWith(',194.95')).toBe(true)
      expect((d.match(/A/g) || []).length).toBe(2)
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('吸附到 multi-rail 长条时：预览终点落在弧上（与连好后的边同落点），不是 handle 盒中心', () => {
    // 真机 before 证据：预览终点 y=111.38（盒中心），松手后边终点 y=107.88（弧顶）——跳 3.5px。
    // 根因：连接线预览用 th.y + ht/2，边用 railTargetForEdge 贴弧。二者必须共用同一落点。
    const DEF = (nodeDefs as any)['合并']
    const tn = { id: 'm', type: '合并', data: {}, dimensions: { width: 110, height: 33 } }
    // 预览（还没有边）→ 槽位 0/1 = 弧顶中心，落点 baseY+0；边（该边已入表）→ 同一槽位。
    const prev = railPreviewTarget({ targetNode: tn, targetDef: DEF, targetHandle: 'type:IN:DATA', edges: [], baseX: 400, baseY: 190 })
    const edge = railTargetForEdge({ targetNode: tn, targetDef: DEF, targetHandle: 'type:IN:DATA', edgeId: 'e1', edges: [{ id: 'e1', source: 's', target: 'm', targetHandle: 'type:IN:DATA' }], baseX: 400, baseY: 190 })
    expect(prev).toBeTruthy()
    expect(edge).toBeTruthy()
    expect(prev!.x).toBeCloseTo(edge!.x, 6)
    expect(prev!.y).toBeCloseTo(edge!.y, 6)
    // 弧顶落点 = baseY（盒上沿），不是盒中心 190+3.5
    expect(prev!.y).toBeCloseTo(190, 3)
    // 连接线预览必须消费这个 helper（否则真机仍跳）
    expect(CL_SRC).toContain('railPreviewTarget(')
    expect(CL_SRC).toContain('railSlotNormal(')
  })

  it('canvas 注册 connection-line 插槽，不再传 Vue Flow 不认识的 connectionLineType: houdini', () => {
    expect(PANEL_SRC).toContain("'connection-line': (p) => h(HoudiniConnectionLine, p)")
    expect(PANEL_SRC).not.toMatch(/connectionLineType:\s*'houdini'/)
  })

  it('换样式后预览与边仍同落点（shape 覆写：bone 与 cigar 弧不同，逐样对齐）', () => {
    const DEF = (nodeDefs as any)['合并']
    for (const shape of ['cigar', 'bone']) {
      const tn = { id: 'm', type: '合并', data: { shape }, dimensions: { width: 110, height: 33 } }
      const prev = railPreviewTarget({ targetNode: tn, targetDef: DEF, targetHandle: 'type:IN:DATA', edges: [], baseX: 400, baseY: 190 })
      const edge = railTargetForEdge({ targetNode: tn, targetDef: DEF, targetHandle: 'type:IN:DATA', edgeId: 'e1', edges: [{ id: 'e1', source: 's', target: 'm', targetHandle: 'type:IN:DATA' }], baseX: 400, baseY: 190 })
      expect(prev, shape).toBeTruthy()
      expect(edge, shape).toBeTruthy()
      expect(prev!.x, shape).toBeCloseTo(edge!.x, 6)
      expect(prev!.y, shape).toBeCloseTo(edge!.y, 6)
    }
  })

  it('从长条拖出：起点落在可见弧中心（不是 handle 盒中心 + 半个接口直径）', () => {
    // 真机 before（1435-three-fixes/REPRO.log）：盒上沿 flow y=167.88、盒中心 172.83；
    // 从长条拉出的预览起点是 172.83（box center），比可见弧低 4.95px。
    const shape = 'cigar'
    const anchor = railCenterAnchor({ baseX: 355.64, baseY: 167.88, shape, nodeWidth: 110 })
    expect(anchor.x).toBeCloseTo(355.64, 3)
    expect(anchor.y).toBeCloseTo(167.88, 3) // 弧中点 yMin → 偏移 0，不是 +4.95
    expect(CL_SRC).toContain('railCenterAnchor(')
  })

  it('预览组件消费同一套几何与法线反查（防另写一条曲线）', () => {
    expect(CL_SRC).toContain('getHoudiniPath(')
    expect(CL_SRC).toContain('wireNormalForHandle(')
  })
})

describe('连线颜色：先按 Houdini 原版 GraphWire（用户 2026-12-21 定调，logo 配色留到整体做完后）', () => {
  const SHELL_CSS = readFileSync(path.resolve(process.cwd(), 'src/node-alpha-editor-shell.css'), 'utf8')
  it('暗档 #5f91cc / 亮档 #00428f，取自本机 NodeGraphDark.inc:87 / NodeGraphLight.inc:87', () => {
    const dark = SHELL_CSS.match(/--an-wire:\s*(#[0-9a-fA-F]{6})\s*;/g) || []
    expect(dark.length).toBeGreaterThanOrEqual(2)
    expect(dark[0]?.toLowerCase()).toContain('#5f91cc')
    expect(dark[1]?.toLowerCase()).toContain('#00428f')
  })
})

describe('连线交互色：hover = GraphPreSelection，选中 = GraphWireSelection（不再用青绿 --an-primary）', () => {
  const SHELL_CSS = readFileSync(path.resolve(process.cwd(), 'src/node-alpha-editor-shell.css'), 'utf8')
  it('暗浅两档都定义 --an-wire-hover（0.75 0.86 1.0 → #bfdbff）与 --an-wire-selected（YELLOW → #ffff00）', () => {
    const hover = SHELL_CSS.match(/--an-wire-hover:\s*(#[0-9a-fA-F]{6})\s*;/g) || []
    const sel = SHELL_CSS.match(/--an-wire-selected:\s*(#[0-9a-fA-F]{6})\s*;/g) || []
    expect(hover.length).toBe(2)
    expect(hover.every((x) => x.toLowerCase().includes('#bfdbff'))).toBe(true)
    expect(sel.length).toBe(2)
    expect(sel.every((x) => x.toLowerCase().includes('#ffff00'))).toBe(true)
  })
  it('hover/选中规则用交互令牌 + !important（压过边组件 inline stroke: var(--an-wire)）；选中优先于 hover', () => {
    const hoverRule = CSS.match(/\.vue-flow__edge:hover \.vue-flow__edge-path\s*\{[^}]*\}/)?.[0] || ''
    const selRule = CSS.match(/\.vue-flow__edge\.selected \.vue-flow__edge-path\s*\{[^}]*\}/)?.[0] || ''
    expect(hoverRule).toMatch(/var\(--an-wire-hover\b/)
    expect(hoverRule).toContain('!important')
    expect(selRule).toMatch(/var\(--an-wire-selected\b/)
    expect(selRule).toContain('!important')
    expect(hoverRule + selRule).not.toContain('--an-primary')
    // 选中规则写在 hover 之后（同权重后者胜）
    expect(CSS.indexOf('.vue-flow__edge:hover .vue-flow__edge-path')).toBeLessThan(CSS.indexOf('.vue-flow__edge.selected .vue-flow__edge-path'))
    // 拖拽预览线同连线色（Houdini GraphWire），不再青绿
    const conRules = (CSS.match(/\.vue-flow__connection-path\s*\{[^}]*\}/g) || []).join('\n')
    expect(conRules).toMatch(/stroke:\s*var\(--an-wire\b/)
    expect(conRules).not.toContain('--an-primary')
  })
})

describe('线宽：Houdini 细线比例 0.6px（1.1px @ 192px 牌宽 → 110px 牌宽）', () => {
  it('EDGE.WIDTH = 0.6，CSS --an-wire-width 同值', () => {
    expect(EDGE.WIDTH).toBe(0.6)
    const m = CSS.match(/--an-wire-width:\s*([0-9.]+)px\s*;/)
    expect(m).toBeTruthy()
    expect(Number(m![1])).toBe(EDGE.WIDTH)
  })

  it('边组件 / 默认边选项 / 预览都用 EDGE.WIDTH，不再写死 1.6 或 1.33', () => {
    expect(EDGE_SRC).toContain('strokeWidth: widthFromTable ?? EDGE.WIDTH')
    expect(EDGE_SRC).not.toContain('strokeWidth: widthFromTable ?? 1.6')
    expect(PANEL_SRC).toContain('strokeWidth: EDGE.WIDTH')
    expect(CSS).toContain('stroke-width: var(--an-wire-width, 0.6px)')
    expect(CSS).not.toContain('1.33px')
  })
})
