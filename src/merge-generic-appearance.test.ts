/**
 * 合并节点外观回归：撤销「整颗重画」特判后，合并节点必须走全仓通用外形
 * （plate 切板 + flagLayer 旗标槽，轮廓来自 Houdini NodeShapes 的 cigar.json），
 * 只保留合并专属的长条形接口/白框列表。
 *
 * 用户 2026-12-20 裁定 A：外形本来就有，缺的只是长条接口；不得再给合并节点另画一张脸。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createApp, h, type App, type VNode } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderNodeTile } from './node-tile-view.ts'
import { wireAngleOf } from './node-wire-angle.ts'

function mount(vnode: VNode): { host: HTMLElement; stop: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({ render: () => vnode })
  app.mount(host)
  return { host, stop: () => { app?.unmount(); app = null; host.remove() } }
}

function mergeTile(): VNode {
  return renderNodeTile('合并', { display_name: '合并 (Merge)', icon: 'merge' }, {
    id: 'm1',
    data: {},
    selected: false,
  }, {
    displayTitle: 'merge1',
    mergeInputs: [
      { order: 1, label: '几何源 A', sourceId: 'a', edgeId: 'e-a' },
      { order: 2, label: '几何源 B', sourceId: 'b', edgeId: 'e-b' },
      { order: 3, label: '几何源 C', sourceId: 'c', edgeId: 'e-c' },
    ],
  })
}

describe('合并节点 · 通用外形回归（撤销特判）', () => {
  it('D1 合并节点走通用 plate + flagLayer，不再有合并专用整脸 SVG', () => {
    const r = mount(mergeTile())
    try {
      const tile = r.host.querySelector('.alpha-node__tile') as HTMLElement | null
      expect(tile).not.toBeNull()
      expect(tile!.getAttribute('data-merge-houdini')).toBeNull()
      expect(tile!.querySelector('.alpha-node__houdini-merge')).toBeNull()

      const plate = tile!.querySelector('.alpha-node__plate')
      expect(plate).not.toBeNull()
      const outline = plate!.querySelector('.alpha-node__plate-outline')
      expect(outline).not.toBeNull()
      expect(outline!.getAttribute('data-shape')).toBe('cigar')
      expect(plate!.querySelector('.alpha-node__plate-body')).not.toBeNull()

      const flags = tile!.querySelectorAll('.alpha-node__plate-flags .alpha-node__plate-flag')
      expect(flags.length).toBe(4)
    } finally { r.stop() }
  })

  it('D2 合并专属的长条接口白框仍在，3 条入线顺序不变', () => {
    const r = mount(mergeTile())
    try {
      const box = r.host.querySelector('.alpha-node__merge-inputs')
      expect(box).not.toBeNull()
      expect(box!.getAttribute('data-merge-inputs')).toBe('3')
      expect([...box!.querySelectorAll('.alpha-node__merge-input-label')].map((n) => n.textContent))
        .toEqual(['几何源 A', '几何源 B', '几何源 C'])
    } finally { r.stop() }
  })

  it('D3 CSS 不再保留合并专用重画样式，白框样式保留', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/node-alpha-node-layout-fix.css'), 'utf8')
    expect(css).not.toContain('data-merge-houdini')
    expect(css).not.toContain('.alpha-node__houdini-merge')
    expect(css).not.toContain('.alpha-node__merge-wedge')
    expect(css).not.toContain('.alpha-node__merge-cigar-shell')
    expect(css).not.toContain('.alpha-node__merge-strip-tick')
    expect(css).toContain('.alpha-node__merge-inputs')
    expect(css).toContain('.alpha-node__merge-input-row')
  })

  it('D4 接口角度仍随形状版本变化：cigar 弯、rect 直、slash 斜', () => {
    const cigar = wireAngleOf({ type: '合并', data: {} }, 'input', 0, 11)
    const rect = wireAngleOf({ type: '合并', data: { shape: 'rect' } }, 'input', 0, 11)
    const slash = wireAngleOf({ type: '合并', data: { shape: 'slash' } }, 'input', 0, 11)
    expect(cigar).toBeCloseTo(102.6, 1)
    expect(rect).toBeCloseTo(90, 1)
    expect(slash).toBeCloseTo(71.2567, 3)
    expect(new Set([cigar, rect, slash]).size).toBe(3)
  })
})
