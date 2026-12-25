/* 守卫：小地图 Houdini 视觉风格（只改视觉风格，不改交互与树状语义）
 * 依据：Houdini 21 config/NodeGraphDark.inc —— GraphOverviewBackground/Border、GraphItemBorder、
 * GraphWire、GraphWireCut/Stitch；本仓颜色铁律：所有颜色取壳 token --an-*，禁自定义改色。 */
import { describe, it, expect } from 'vitest'
import { minimapNodePaint, HOUDINI_MINIMAP_STYLE } from './composable-use-minimap.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const panel = readFileSync(resolve(root, 'src/node-canvas-panel.ts'), 'utf8')
const shellCss = readFileSync(resolve(root, 'src/node-alpha-editor-shell.css'), 'utf8')

describe('小地图 Houdini 视觉风格', () => {
  it('面板形制：1px 亮板缘、2px 极细圆角、无投影（Houdini 板靠亮描边立起来）', () => {
    expect(HOUDINI_MINIMAP_STYLE.panel.border).toBe('1px solid var(--an-plate-border)')
    expect(HOUDINI_MINIMAP_STYLE.panel.borderRadius).toBe('var(--an-radius-2xs)')
    expect(HOUDINI_MINIMAP_STYLE.panel.boxShadow).toBe('none')
  })

  it('节点缩略块：素面低不透明度，类型色只走细描边（不再是 ComfyUI 大面积彩色块）', () => {
    const plain = minimapNodePaint({ typeColor: '#e05d44' }, { nodeColors: true, renderBypass: true, renderError: true })
    expect(plain.fill).toBe('var(--an-card-foreground)')
    expect(plain.fillOpacity).toBeLessThanOrEqual(0.2)
    expect(plain.stroke).toBe('#e05d44')
  })

  it('视口框与连线只用壳 token，不硬编码 ComfyUI 浅蓝色', () => {
    expect(HOUDINI_MINIMAP_STYLE.viewport.stroke).toMatch(/^var\(--an-/)
    expect(HOUDINI_MINIMAP_STYLE.viewport.fill).toMatch(/^var\(--an-/)
    expect(panel).not.toContain('#C4D7E5')
    expect(panel).not.toContain('rgba(196, 215, 229')
    expect(panel).not.toContain('vp-handle-')
  })

  it('样式字符串无 ComfyUI 遗留语法错，容器样式在 CSS 与 DOM 两处一致', () => {
    expect(panel).not.toContain('border:1px solid --an-border)')
    expect(shellCss).toMatch(/\.node-editor-shell \.alpha-minimap\s*\{[^}]*var\(--an-plate-border\)/)
    expect(shellCss).toMatch(/\.node-editor-shell \.alpha-minimap\s*\{[^}]*box-shadow:\s*none/)
  })

  it('交互不变：拖拽定位 / 滚轮锚定缩放 / 双击收起仍在', () => {
    expect(panel).toContain('onPointerdown: onMinimapPointerDown')
    expect(panel).toContain('onWheel: onMinimapWheel')
    expect(panel).toContain('onDblclick: onMinimapDblClick')
  })
})
