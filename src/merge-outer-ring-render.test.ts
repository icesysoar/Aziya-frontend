/**
 * 合并节点 · 外圈（Houdini GraphFlyout）渲染级：
 * 选中「合并」时瓦片里出现外圈 SVG（圆盘 + 紫芯 + 灰帽 + 灰点 + 五枚扇区），
 * 四旗扇区可点并走同一个 onFlagClick 槽位派发；未选中 / 非合并节点不出现。
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, type App, type VNode } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderNodeTile } from './node-tile-view.ts'

const mounted: Array<() => void> = []
afterEach(() => { while (mounted.length) mounted.pop()!() })

function mount(vnode: VNode): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app: App = createApp({ render: () => vnode })
  app.mount(host)
  mounted.push(() => { app.unmount(); host.remove() })
  return host
}

function tile(nodeName: string, props: Record<string, unknown>, opts: Record<string, unknown> = {}): VNode {
  return renderNodeTile(nodeName, { display_name: nodeName, icon: 'merge' }, {
    id: 'm1', data: {}, selected: false, ...props,
  }, { displayTitle: 'merge1', ...opts })
}

describe('合并节点外圈 · 渲染', () => {
  it('R1 选中「合并」时画出外圈：圆盘/紫芯/灰帽/灰点 + 5 扇区（4 旗 + 1 信息）', () => {
    const host = mount(tile('合并', { selected: true }))
    const ring = host.querySelector('svg.alpha-node__ring')
    expect(ring).not.toBeNull()
    expect(ring!.getAttribute('viewBox')).toBe('-1 -1 2 2')
    expect(ring!.querySelectorAll('.alpha-node__ring-disc').length).toBe(1)
    expect(ring!.querySelectorAll('.alpha-node__ring-core').length).toBe(1)
    expect(ring!.querySelectorAll('.alpha-node__ring-cap').length).toBe(1)
    const cap = ring!.querySelector('path.alpha-node__ring-cap')!
    expect(cap.getAttribute('d')).toBe('M-0.362,-0.227A1.474 1.474 0 0 1 0.362,-0.227')
    expect(cap.getAttribute('stroke-width')).toBe('0.0965')
    expect(ring!.querySelectorAll('.alpha-node__ring-dot').length).toBe(1)
    const wedges = [...ring!.querySelectorAll('.alpha-node__ring-wedge')]
    expect(wedges.length).toBe(5)
    const flags = [...ring!.querySelectorAll('.alpha-node__ring-flag')]
    expect(flags.map((g) => g.getAttribute('data-slot'))).toEqual(['3', '0', '1', '2'])
    expect(flags.map((g) => g.getAttribute('data-angle'))).toEqual(['45', '135', '225', '315'])
    for (const g of flags) {
      expect(g.querySelectorAll('path.alpha-node__ring-fill').length).toBe(1)
      expect(g.querySelectorAll('path.alpha-node__ring-strip').length).toBe(1)
      expect(g.querySelector('path.alpha-node__ring-strip')!.getAttribute('d')).toContain('A0.9 0.9')
    }
    const info = ring!.querySelectorAll('.alpha-node__ring-info')
    expect(info.length).toBe(1)
    expect(info[0].getAttribute('data-angle')).toBe('180')
    expect(info[0].querySelectorAll('path.alpha-node__ring-fill').length).toBe(1)
    expect(info[0].querySelectorAll('path.alpha-node__ring-strip').length).toBe(0)
    const tileEl = host.querySelector('.alpha-node__tile')!
    const kids = [...tileEl.children]
    const ringIdx = kids.findIndex((c) => c.classList.contains('alpha-node__ring'))
    const plateIdx = kids.findIndex((c) => c.classList.contains('alpha-node__plate') && !c.classList.contains('alpha-node__plate-flags'))
    expect(ringIdx).toBeGreaterThanOrEqual(0)
    expect(plateIdx).toBeGreaterThan(ringIdx)
  })

  it('R2 未选中不出现；非合并节点选中也不出现（只动合并）', () => {
    const off = mount(tile('合并', { selected: false }))
    expect(off.querySelector('svg.alpha-node__ring')).toBeNull()
    const other = mount(tile('几何源', { selected: true }))
    expect(other.querySelector('svg.alpha-node__ring')).toBeNull()
  })

  it('R3 扇区亮灭跟着同一份旗标数据：display=true → 槽 3 亮；bypass → 槽 0 亮；静音 → 槽 2 亮', () => {
    const host = mount(tile('合并', { selected: true, data: { display: true, bypass: true, muted: true } }))
    const ring = host.querySelector('svg.alpha-node__ring')!
    const on = (slot: string) => ring.querySelector(`.alpha-node__ring-flag[data-slot="${slot}"]`)!.getAttribute('data-on')
    expect(on('3')).toBe('display')
    expect(on('0')).toBe('bypass')
    expect(on('2')).toBe('template')
    expect(on('1')).toBeNull()
  })

  it('R4 点旗标扇区走 onFlagClick(slot, e) 并阻止冒泡；信息扇区不可点', () => {
    const onFlagClick = vi.fn()
    const host = mount(tile('合并', { selected: true }, { onFlagClick }))
    const outerClick = vi.fn()
    const outerDown = vi.fn()
    host.addEventListener('click', outerClick)
    host.addEventListener('mousedown', outerDown)
    const clickable = host.querySelectorAll('.alpha-node__ring-flag--clickable')
    expect(clickable.length).toBe(4)
    const g1 = host.querySelector('.alpha-node__ring-flag[data-slot="1"]')!
    g1.querySelector('path.alpha-node__ring-fill')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    g1.querySelector('path.alpha-node__ring-strip')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(onFlagClick).toHaveBeenCalledTimes(1)
    expect(onFlagClick.mock.calls[0][0]).toBe(1)
    expect(outerClick).not.toHaveBeenCalled()
    expect(outerDown).not.toHaveBeenCalled()
    // 信息扇区没有点击派发；点击会正常冒泡
    const info = host.querySelector('.alpha-node__ring-info')!
    info.querySelector('path.alpha-node__ring-fill')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onFlagClick).toHaveBeenCalledTimes(1)
    expect(outerClick).toHaveBeenCalledTimes(1)
  })

  it('R5 样式：外圈层定位 / 颜色令牌齐备且与旗标令牌同源', () => {
    const css = readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
    const sels = [
      '.alpha-node__ring {',
      '.alpha-node__ring-disc',
      '.alpha-node__ring-core',
      '.alpha-node__ring-cap',
      '.alpha-node__ring-dot',
      '.alpha-node__ring-fill',
      '.alpha-node__ring-strip',
      '.alpha-node__ring-flag--clickable',
    ]
    for (const sel of sels) {
      expect(css).toContain(sel)
    }
    const tokens = [
      '--an-ring-disc:',
      '--an-ring-core:',
      '--an-ring-cap:',
      '--an-ring-info:',
      '--an-ring-edge-off:',
      '--an-ring-icon-bypass:',
      '--an-ring-icon-display:',
      '--an-ring-icon-info:',
      '--an-ring-icon-lock:',
      '--an-ring-icon-template:',
    ]
    for (const tk of tokens) {
      expect(css).toContain(tk)
    }
    // 旗标着色一律引用现有 --an-flag-* 令牌，不另写色值
    expect(css).toContain('var(--ring-flag-color)')
    // 灰帽是描边圆弧（不是填充直条）
    expect(css).toMatch(/\.alpha-node__ring-cap\s*\{[^}]*fill:\s*none[^}]*stroke:\s*var\(--an-ring-cap\)/)
  })

  it('R6 合并节点不再叠旧悬停环（同位置两套扇区）', () => {
    const bar = readFileSync(resolve(__dirname, 'node-title-bar.ts'), 'utf8')
    expect(bar).toContain('function isMergeRingNode')
    expect(bar).toMatch(/fanOpen\.value\s*&&\s*hoveredNode\.value\s*&&\s*!isMergeRingNode\(hoveredNode\.value\)/)
  })
})
