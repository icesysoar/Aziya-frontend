// @vitest-environment node
/**
 * node-ring-geometry.test.ts — 节点环浮窗几何（原版 Houdini 21 GraphFlyout 测量值）的锁。
 * 真源：NodeGraphCommon.inc / NodeGraphDark.inc / NodeShapeFlags + 原版截图测量（牌宽 171px）。
 */
import { describe, expect, it } from 'vitest'
import { RING_FLYOUT } from './node-ring-geometry.ts'

describe('节点环浮窗外圈比例（牌宽 = 1 单位）', () => {
  it('内径 0.63 / 外径 0.9 / 盘半径 0.497 / 紫芯半径 0.342（牌宽单位，原版截图像素实测）', () => {
    expect(RING_FLYOUT.innerRadius).toBeCloseTo(0.63, 4)
    expect(RING_FLYOUT.outerRadius).toBeCloseTo(0.9, 4)
    // 原版截图 clipboard-2026-12-20：牌宽 171px，蓝盘半径 85px、紫芯半径 58px。
    // 这两个数是**半径**（截图中心列 y=165→334 蓝盘直径≈169px、y=191→307 紫芯≈116px），
    // 2026-12-21 曾误当直径除以 2，导致圆盘缩水一半（用户当场发现）。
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

describe('浮窗底座只有圆盘 + 紫芯（灰帽/灰点是节点接口，不重复画）', () => {
  it('node-ring-geometry 不再导出 cap/dot', async () => {
    const mod = await import('./node-ring-geometry.ts') as Record<string, unknown>
    expect(mod.RING_CAP).toBeUndefined()
    expect(mod.RING_DOT).toBeUndefined()
    expect(mod.ringCapPath).toBeUndefined()
  })
})
