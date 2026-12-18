// @vitest-environment jsdom
/**
 * node-ring-zoom.test.ts — Show Ring 缩放阈值（官方 options.html 三档语义）。
 *
 * 一手证据（实访 https://www.sidefx.com/docs/houdini/network/options.html）：
 *  · Show Ring = Always                 → 任何 zoom 悬停都显示环
 *  · Show Ring = At or Below Zoom Level → 仅当 zoom <= Show Ring Below 时显示
 *  · Show Ring = Never                  → 任何 zoom 都不显示
 *  · "Show Ring Below ... is the highest zoom level at which the ring will appear"
 *
 * 本仓此前无 zoom 概念（planRingHover 只有两参）⇒ 恒等于 Always，是 5 个交互缺口之一。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { planRingHover, ringAllowedAtZoom } from './node-ring-hover.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('Show Ring 三档（ringAllowedAtZoom）', () => {
  it('Always：任意 zoom 都允许显示', () => {
    expect(ringAllowedAtZoom({ mode: 'always', threshold: 1 }, 0.1)).toBe(true)
    expect(ringAllowedAtZoom({ mode: 'always', threshold: 1 }, 4)).toBe(true)
  })

  it('Never：任意 zoom 都不允许显示', () => {
    expect(ringAllowedAtZoom({ mode: 'never', threshold: 1 }, 0.1)).toBe(false)
    expect(ringAllowedAtZoom({ mode: 'never', threshold: 1 }, 4)).toBe(false)
  })

  it('At or Below：zoom 恰好等于阈值时允许（边界含等号）', () => {
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 1 }, 1)).toBe(true)
  })

  it('At or Below：zoom 高于阈值不允许，低于阈值允许', () => {
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 1 }, 1.01)).toBe(false)
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 1 }, 0.5)).toBe(true)
  })

  it('阈值可配：Set to Current Zoom 写入的自定义档', () => {
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 0.5 }, 0.5)).toBe(true)
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 0.5 }, 0.75)).toBe(false)
  })

  it('zoom 非正/NaN 视为不允许（防脏值把环打开）', () => {
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 1 }, 0)).toBe(false)
    expect(ringAllowedAtZoom({ mode: 'atOrBelow', threshold: 1 }, NaN)).toBe(false)
    expect(ringAllowedAtZoom({ mode: 'always', threshold: 1 }, 0)).toBe(true)
  })
})

describe('planRingHover 接 Show Ring 闸（第三参可选，缺省=旧行为）', () => {
  it('不传 gate：保持旧行为，进入节点起 100ms 计时（向后兼容）', () => {
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1' })
    expect(p.state).toEqual({ hoverId: 'n1', open: false })
    expect(p.timer).toBe('start')
  })

  it('闸关闭：悬停节点不弹环、不起计时', () => {
    const gate = { mode: 'atOrBelow' as const, threshold: 1, zoom: 2 }
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1' }, gate)
    expect(p.state).toEqual({ hoverId: null, open: false })
    expect(p.timer).toBe('none')
  })

  it('闸关闭时已弹出的环要收（放大越过阈值）', () => {
    const gate = { mode: 'atOrBelow' as const, threshold: 1, zoom: 2 }
    const p = planRingHover({ hoverId: 'n1', open: true }, { kind: 'fan' }, gate)
    expect(p.state).toEqual({ hoverId: null, open: false })
    expect(p.timer).toBe('none')
  })

  it('闸关闭时 Ctrl 也不强制弹出（档位优先于 set_now）', () => {
    const gate = { mode: 'never' as const, threshold: 1, zoom: 0.5 }
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1', ctrl: true }, gate)
    expect(p.state).toEqual({ hoverId: null, open: false })
    expect(p.timer).toBe('none')
  })

  it('闸打开时 Ctrl 立即弹出（不破坏原有 set_now 语义）', () => {
    const gate = { mode: 'atOrBelow' as const, threshold: 1, zoom: 0.5 }
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1', ctrl: true }, gate)
    expect(p.state).toEqual({ hoverId: 'n1', open: true })
    expect(p.timer).toBe('none')
  })
})

describe('接线：NodeTitleBar 把 viewport.zoom 与档位喂进闸', () => {
  const bar = src('node-title-bar.ts')
  it('导入并使用 ringAllowedAtZoom', () => {
    expect(bar).toContain('ringAllowedAtZoom')
  })
  it('planRingHover 调用点带第三参 gate', () => {
    expect(bar).toMatch(/planRingHover\([\s\S]{0,120},\s*ringGate\s*\)/)
  })
  it('zoom 变化会重新判闸（watch/viewport 联动）', () => {
    expect(bar).toMatch(/watch\([\s\S]{0,200}zoom[\s\S]{0,400}onRingMove|onRingMove\([\s\S]{0,200}zoom/)
  })
  it('闸仍允许时缩放不误关环（watch 只在闸关闭时才触发收环）', () => {
    expect(bar).toMatch(/watch\([\s\S]{0,200}zoom[\s\S]{0,300}if\s*\(!ringAllowedAtZoom/)
  })
  it('档位从设置面板落到浮窗（默认值 + 设置页两行 + CanvasPanel 透传）', () => {
    expect(src('core-settings-core.ts')).toMatch(/ringShow:\s*'always'/)
    expect(src('core-settings-core.ts')).toMatch(/ringShowBelow:\s*1/)
    const modal = src('SettingsModal.vue')
    expect(modal).toContain("renderSelect('节点环显示 (Show Ring)', 'ringShow'")
    expect(modal).toContain("renderSelect('节点环显示阈值', 'ringShowBelow'")
    expect(src('node-canvas-panel.ts')).toMatch(/ringShow:\s*settings\.value\.ringShow/)
  })
})
