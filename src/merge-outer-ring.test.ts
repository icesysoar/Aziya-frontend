/**
 * 合并节点 · 外圈（Houdini 21 选中节点时绕牌一圈的径向浮窗 / GraphFlyout）几何单测。
 *
 * 几何真源（本机 Houdini 21.0.440）：
 *  - `houdini/config/NodeGraphCommon.inc:58-67`：
 *      GraphFlyoutBackgroundBlendFlagOn 0.78 / GraphFlyoutBackgroundBlendFlagOff 0.95
 *      GraphFlyoutOuterRadius 0.9 / GraphFlyoutInnerRadiusScale 0.7
 *      GraphFlyoutRegionAlpha 0.8 / GraphFlyoutNonInteractiveAlpha 0.4
 *  - `houdini/config/NodeGraphDark.inc:118-123`：
 *      GraphFlyoutBackgroundFlagOn BLACK / FlagOff BLACK / GraphFlyoutEdgeFlagOff GREY(0.3) / GraphFlyoutInfo GREY(0.1)
 *  - `houdini/config/NodeShapeFlags/sop.json`：槽 0 bypass / 1 lock / 2 template / 3 display
 *  - `houdini/config/NodeShapes/cigar.json`：牌宽 = 1 单位（外圈半径以牌宽为单位）
 *  - 原版截图 `clipboard-2026-12-20T15-06-43-251Z-d105df3f.png`（Sop/merge 选中态，牌宽 171px）：
 *      圆盘 Ø85、紫芯 Ø58.5、灰帽 140×20 中心上移 44.8、灰点 Ø16 中心下移 47.5、
 *      指示条厚 5.5px、图标中心半径 130.5、五枚 40° 扇区（四旗 45/135/225/315 + 信息 180）。
 */
import { describe, expect, it } from 'vitest'
import {
  RING_FLYOUT,
  RING_LAYERS,
  RING_INFO_ANGLE_DEG,
  RING_FLAG_SPECS,
  ringPolar,
  annularSectorPath,
  ringCapPath,
  ringWedges,
  ringFlagBlendAlpha,
  ringFlagColorVar,
} from './merge-outer-ring.ts'

const fmt = (n: number) => Number(n.toFixed(3))
const pt = (r: number, deg: number) => ({
  x: fmt(r * Math.cos((deg * Math.PI) / 180)),
  y: fmt(-r * Math.sin((deg * Math.PI) / 180)),
})

describe('合并节点外圈 · 几何（Houdini GraphFlyout 一手值）', () => {
  it('G1 外径 0.9、内径 = 0.9×0.7 = 0.63（牌宽为单位），每枚扇区 40°', () => {
    expect(RING_FLYOUT.outerRadius).toBe(0.9)
    expect(RING_FLYOUT.innerRadiusScale).toBe(0.7)
    expect(RING_FLYOUT.innerRadius).toBeCloseTo(0.63, 6)
    expect(RING_FLYOUT.sectorDeg).toBe(40)
    expect(RING_FLYOUT.blendFlagOn).toBe(0.78)
    expect(RING_FLYOUT.blendFlagOff).toBe(0.95)
  })

  it('G2 五枚扇区：四旗 45/135/225/315 对应槽 3/0/1/2（display/bypass/lock/template），信息在 180', () => {
    expect(RING_INFO_ANGLE_DEG).toBe(180)
    expect(RING_FLAG_SPECS.map((s) => [s.slot, s.stateKey, s.angleDeg])).toEqual([
      [3, 'display', 45],
      [0, 'bypass', 135],
      [1, 'lock', 225],
      [2, 'template', 315],
    ])
    const ws = ringWedges()
    expect(ws.map((w) => [w.kind, w.slot, w.stateKey, w.angleDeg, w.a0, w.a1])).toEqual([
      ['flag', 3, 'display', 45, 25, 65],
      ['flag', 0, 'bypass', 135, 115, 155],
      ['info', null, 'info', 180, 160, 200],
      ['flag', 1, 'lock', 225, 205, 245],
      ['flag', 2, 'template', 315, 295, 335],
    ])
  })

  it('G3 旗标扇区 = 填色楔 0.63→0.868 + 外缘指示条楔 0.868→0.9；信息扇区整楔到 0.9、无指示条', () => {
    const strip = RING_FLYOUT.stripWidth
    expect(strip).toBeCloseTo(0.032, 6)
    const ws = ringWedges()
    for (const w of ws) {
      const isFlag = w.kind === 'flag'
      const fillOut = isFlag ? RING_FLYOUT.outerRadius - strip : RING_FLYOUT.outerRadius
      expect(w.fill.rIn).toBe(RING_FLYOUT.innerRadius)
      expect(w.fill.rOut).toBeCloseTo(fillOut, 6)
      expect(w.fill.path).toBe(annularSectorPath(0.63, fmt(fillOut), w.a0, w.a1))
      if (isFlag) {
        expect(w.strip).not.toBeNull()
        expect(w.strip!.rIn).toBeCloseTo(fillOut, 6)
        expect(w.strip!.rOut).toBe(RING_FLYOUT.outerRadius)
        expect(w.strip!.path).toBe(annularSectorPath(fmt(fillOut), 0.9, w.a0, w.a1))
      } else {
        expect(w.strip).toBeNull()
      }
    }
    // 指示条楔贴在外缘：外弧半径 = 0.9，内弧半径 = 0.868
    const disp = ws[0]
    expect(disp.strip!.path).toBe('M0.816,-0.38A0.9 0.9 0 0 0 0.38,-0.816L0.367,-0.787A0.868 0.868 0 0 1 0.787,-0.367Z')
  })

  it('G4 扇区路径逐点等于极坐标（外弧逆时针 sweep 0、内弧回程 sweep 1）', () => {
    const [a0, a1] = [115, 155]
    for (const [rIn, rOut] of [[0.63, 0.868], [0.868, 0.9]] as const) {
      const p0 = pt(rOut, a0)
      const p1 = pt(rOut, a1)
      const p2 = pt(rIn, a1)
      const p3 = pt(rIn, a0)
      const expected = `M${p0.x},${p0.y}A${rOut} ${rOut} 0 0 0 ${p1.x},${p1.y}L${p2.x},${p2.y}A${rIn} ${rIn} 0 0 1 ${p3.x},${p3.y}Z`
      expect(annularSectorPath(rIn, rOut, a0, a1)).toBe(expected)
    }
    // 极坐标约定：0° 在右、逆时针为正（屏幕 y 向下取反）
    expect(ringPolar(1, 0)).toEqual({ x: 1, y: 0 })
    expect(ringPolar(1, 90)).toEqual({ x: 0, y: -1 })
    expect(ringPolar(1, 180)).toEqual({ x: -1, y: 0 })
    expect(ringPolar(0.9, 270).y).toBeCloseTo(0.9, 6)
  })

  it('G5 圆盘 / 紫芯 / 灰帽弧 / 灰点按原版截图比例（牌宽 171px 测量）', () => {
    expect(RING_LAYERS.discRadius).toBeCloseTo(0.497, 3)
    expect(RING_LAYERS.coreRadius).toBeCloseTo(0.342, 3)
    // 灰帽 = 微微下弯的圆头粗弧：顶中线 -0.272W、半径 1.474W、粗 0.0965W、端心 ±(0.362, -0.227)、总宽 0.819W
    const cap = RING_LAYERS.cap
    expect(cap.topY).toBeCloseTo(-0.272, 3)
    expect(cap.endX).toBeCloseTo(0.362, 3)
    expect(cap.endY).toBeCloseTo(-0.227, 3)
    expect(cap.radius).toBeCloseTo(1.474, 3)
    expect(cap.strokeWidth).toBeCloseTo(0.0965, 4)
    expect(cap.width).toBeCloseTo(0.819, 3)
    expect(ringCapPath()).toBe('M-0.362,-0.227A1.474 1.474 0 0 1 0.362,-0.227')
    expect(RING_LAYERS.dot.cy).toBeCloseTo(0.278, 3)
    expect(RING_LAYERS.dot.r).toBeCloseTo(0.0468, 4)
    expect(RING_LAYERS.dot.cx).toBe(0)
    expect(RING_FLYOUT.iconRadius).toBeCloseTo((0.63 + 0.9) / 2, 6)
    for (const w of ringWedges()) {
      const p = ringPolar(RING_FLYOUT.iconRadius, w.angleDeg)
      expect(w.cx).toBeCloseTo(p.x, 6)
      expect(w.cy).toBeCloseTo(p.y, 6)
    }
  })

  it('G6 旗标底色混合比：亮 = 1−0.78 = 0.22、灭 = 1−0.95 = 0.05；颜色一律走现有旗标令牌', () => {
    expect(ringFlagBlendAlpha(true)).toBeCloseTo(0.22, 6)
    expect(ringFlagBlendAlpha(false)).toBeCloseTo(0.05, 6)
    expect(ringFlagColorVar('bypass', 'bypass')).toBe('var(--an-flag-bypass)')
    expect(ringFlagColorVar('lock', 'lock')).toBe('var(--an-flag-lock)')
    expect(ringFlagColorVar('lock', 'softlock')).toBe('var(--an-flag-softlock)')
    expect(ringFlagColorVar('template', 'template')).toBe('var(--an-flag-template)')
    expect(ringFlagColorVar('display', 'display')).toBe('var(--an-flag-display)')
  })
})
