/**
 * 合并节点 · Houdini 可见外观 1:1（2026-12-20 用户实拍截图驱动）
 *
 * 这一轮不再只验「shape=cigar / 有白框」。截图里真正缺的是：
 *   · 圆形底盘 + 5 枚扇区（不是 110×33 的小胶囊）
 *   · 中央 cigar 长条接口：灰帽 / 黄描边 / 蓝色右端 / 11 条锚点刻线
 *   · 接口法线与刻线都从同一份 NodeShapes 锚点派生，外观变了接口跟着弯/直
 *
 * 先写失败测试，再改渲染与 CSS；before/after 证据落 .scratch/verify-aziya/。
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
      { order: 1, label: '几何源 A', sourceId: 'a' },
      { order: 2, label: '几何源 B', sourceId: 'b' },
      { order: 3, label: '几何源 C', sourceId: 'c' },
    ],
  })
}

describe('合并节点 · Houdini 可见外观 1:1', () => {
  it('V1 圆形底盘 + 5 枚扇区 + 中央 cigar 长条接口真的画进 DOM', () => {
    const r = mount(mergeTile())
    try {
      const tile = r.host.querySelector('.alpha-node__tile') as HTMLElement | null
      expect(tile).not.toBeNull()
      expect(tile!.getAttribute('data-merge-houdini')).toBe('1')

      const svg = tile!.querySelector('.alpha-node__houdini-merge')
      expect(svg).not.toBeNull()
      expect(svg!.querySelector('.alpha-node__merge-houdini-body')).not.toBeNull()
      expect(svg!.querySelectorAll('.alpha-node__merge-wedge').length).toBe(5)
      expect(svg!.querySelector('.alpha-node__merge-cigar-shell')).not.toBeNull()
      expect(svg!.querySelector('.alpha-node__merge-cigar-cap')).not.toBeNull()
      expect(svg!.querySelector('.alpha-node__merge-cigar-tail')).not.toBeNull()
      // 11 条刻线 = Houdini cigar.json 写死的 11 个输入锚点，不是随便画的装饰
      expect(svg!.querySelectorAll('.alpha-node__merge-strip-tick').length).toBe(11)
    } finally { r.stop() }
  })

  it('V2 原 whitebox 仍在长条下方，3 条入线顺序不变', () => {
    const r = mount(mergeTile())
    try {
      const box = r.host.querySelector('.alpha-node__merge-inputs')
      expect(box).not.toBeNull()
      expect(box!.getAttribute('data-merge-inputs')).toBe('3')
      expect([...box!.querySelectorAll('.alpha-node__merge-input-label')].map((n) => n.textContent))
        .toEqual(['几何源 A', '几何源 B', '几何源 C'])
    } finally { r.stop() }
  })

  it('V3 CSS 把合并节点放大成圆形底盘，且颜色只走主题 token', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/node-alpha-node-layout-fix.css'), 'utf8')
    expect(css).toContain('.alpha-node--compact[data-shape="cigar"][data-merge-houdini="1"]')
    expect(css).toContain('.alpha-node__houdini-merge')
    expect(css).toContain('.alpha-node__merge-houdini-body')
    expect(css).toContain('.alpha-node__merge-wedge')
    expect(css).toContain('.alpha-node__merge-cigar-shell')
    expect(css).toContain('.alpha-node__merge-cigar-cap')
    expect(css).toContain('.alpha-node__merge-cigar-tail')
    expect(css).toContain('.alpha-node__merge-strip-tick')
    // 颜色铁律：长条接口的颜色只能来自壳标准 token
    expect(css).toContain('var(--an-flag-bypass)')
    expect(css).toContain('var(--an-plate-border)')
  })

  it('I1 接口角度随形状版本变化：cigar 弯、rect 直、slash 斜', () => {
    const cigar = wireAngleOf({ type: '合并', data: {} }, 'input', 0, 11)
    const rect = wireAngleOf({ type: '合并', data: { shape: 'rect' } }, 'input', 0, 11)
    const slash = wireAngleOf({ type: '合并', data: { shape: 'slash' } }, 'input', 0, 11)
    expect(cigar).toBeCloseTo(102.6, 1)
    expect(rect).toBeCloseTo(90, 1)
    expect(slash).toBeCloseTo(71.2567, 3)
    expect(new Set([cigar, rect, slash]).size).toBe(3)
  })
})
