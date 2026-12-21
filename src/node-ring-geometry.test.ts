// @vitest-environment node
/**
 * node-ring-geometry.test.ts — 节点环浮窗几何（原版 Houdini 21 GraphFlyout 测量值）的锁。
 * 真源：NodeGraphCommon.inc / NodeGraphDark.inc / NodeGraphShapeFlags + 原版截图测量（牌宽 171px）。
 */
import { describe, expect, it } from 'vitest'
import { RING_FLYOUT, RING_CAP, RING_DOT, ringCapPath } from './node-ring-geometry.ts'

describe('节点环浮窗外圈比例（牌宽 = 1 单位）', () => {
  it('内径 0.63 / 外径 0.9 / 盘 0.497 / 紫芯 0.342', () => {
    expect(RING_FLYOUT.innerRadius).toBeCloseTo(0.63, 4)
    expect(RING_FLYOUT.outerRadius).toBeCloseTo(0.9, 4)
    expect(RING_FLYOUT.discRadius).toBeCloseTo(0.497, 4)
    expect(RING_FLYOUT.coreRadius).toBeCloseTo(0.342, 4)
  })

  it('指示条厚 0.032 / 图标中心半径 = 内外径中点 0.765 / 扇区 40°', () => {
    expect(RING_FLYOUT.stripWidth).toBeCloseTo(0.032, 4)
    expect(RING_FLYOUT.iconRadius).toBeCloseTo((RING_FLYOUT.innerRadius + RING_FLYOUT.outerRadius) / 2, 6)
    expect(RING_FLYOUT.sectorDeg).toBe(40)
    expect(RING_FLYOUT.iconSize).toBeCloseTo(0.155, 4)
  })

  it('混合系数与 Houdini 原文一致：FlagOn 0.78 / FlagOff 0.95', () => {
    expect(RING_FLYOUT.blendFlagOn).toBe(0.78)
    expect(RING_FLYOUT.blendFlagOff).toBe(0.95)
  })
})

describe('灰帽 / 灰点', () => {
  it('灰帽：宽 0.819 / 顶 -0.272 / 端 x ±0.362 / 圆头粗 0.0965', () => {
    expect(RING_CAP.width).toBeCloseTo(0.819, 4)
    expect(RING_CAP.topY).toBeCloseTo(-0.272, 4)
    expect(RING_CAP.endX).toBeCloseTo(0.362, 4)
    expect(RING_CAP.strokeWidth).toBeCloseTo(0.0965, 5)
    expect(RING_CAP.endY).toBeGreaterThan(RING_CAP.topY)
  })

  it('灰点：中心在 (0, 0.278)，半径 0.0468', () => {
    expect(RING_DOT.cx).toBe(0)
    expect(RING_DOT.cy).toBeCloseTo(0.278, 4)
    expect(RING_DOT.r).toBeCloseTo(0.0468, 4)
  })

  it('灰帽路径按 unit 缩放：x = cx ± 0.362*unit，弧半径 = 1.474*unit', () => {
    const d = ringCapPath(100, 200, 10)
    expect(d).toContain('M96.38')
    expect(d).toContain('A14.74 14.74 0 0 1 103.62')
  })
})
