// @vitest-environment jsdom
/**
 * node-ring-hover.test.ts — 扇形菜单（Houdini node ring）交互与持久环的锁。
 * 口径来源（Houdini 21.0.440 源码，不是猜的）：
 *  - nodegraphdisplay.py `PendingDecorateAction(editor, 0.1, item)` ⇒ 悬停 0.1s（100ms）后才弹 node ring；
 *  - nodegraph.py:418-425 `set_now = ctrl` ⇒ 按住 Ctrl 立即显示；
 *  - nodegraph.py:364-387 指针在 flyout 部件/展开区上保持不关；离开节点到背景才 setDecoratedItem(None)；
 *  - network/flags.html ⇒ 显示旗开 = 板外一圈蓝环（GraphDisplayFlag #308DFF），渲染旗开 = 紫色圆盘（GraphRenderFlag #A779FF）；
 *    持久环属于旗标，与悬停/选中无关（用户 2026-12-18：圆形边框开启蓝色后就在那里展示）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  NODE_RING_HOVER_DELAY_MS,
  planRingHover,
  nodeHaloForNode,
} from './node-ring-hover.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('扇形菜单悬停交互（抄 Houdini 源码）', () => {
  it('悬停延迟 = 100ms，来自 PendingDecorateAction(editor, 0.1, item)', () => {
    expect(NODE_RING_HOVER_DELAY_MS).toBe(100)
  })

  it('进入节点：先记 hoverId、不立刻开，等计时器到点才弹环', () => {
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1' })
    expect(p.state).toEqual({ hoverId: 'n1', open: false })
    expect(p.timer).toBe('start')
  })

  it('Ctrl 按住：立即显示（set_now），不起计时器', () => {
    const p = planRingHover({ hoverId: null, open: false }, { kind: 'node', nodeId: 'n1', ctrl: true })
    expect(p.state).toEqual({ hoverId: 'n1', open: true })
    expect(p.timer).toBe('none')
  })

  it('停在同一个节点：不重置计时、不闪断', () => {
    const cur = { hoverId: 'n1', open: false }
    const p = planRingHover(cur, { kind: 'node', nodeId: 'n1' })
    expect(p.state).toBe(cur)
    expect(p.timer).toBe('none')
  })

  it('换到另一颗节点：换 hoverId、先关、重新起 100ms 计时', () => {
    const p = planRingHover({ hoverId: 'n1', open: true }, { kind: 'node', nodeId: 'n2' })
    expect(p.state).toEqual({ hoverId: 'n2', open: false })
    expect(p.timer).toBe('start')
  })

  it('指针在环/扇形上：保持原状（flyout 部件上不关）', () => {
    const cur = { hoverId: 'n1', open: true }
    const p = planRingHover(cur, { kind: 'fan' })
    expect(p.state).toBe(cur)
    expect(p.timer).toBe('none')
  })

  it('离开节点且不在环区：关闭并清掉 hoverId', () => {
    const p = planRingHover({ hoverId: 'n1', open: true }, { kind: 'other' })
    expect(p.state).toEqual({ hoverId: null, open: false })
    expect(p.timer).toBe('none')
  })
})

describe('持久显示盘（不是额外的描边环）', () => {
  it('显示旗开 → 圆盘 + 紫芯（与原版 hover 底座同一颗，无外圈描边环）', () => {
    expect(nodeHaloForNode({ display: true })).toEqual({ disc: true })
  })

  it('未开显示旗 → 不画盘', () => {
    expect(nodeHaloForNode({})).toEqual({ disc: false })
    expect(nodeHaloForNode(null)).toEqual({ disc: false })
  })

  it('接线：NodeTitleBar 用该纯函数与 100ms 延迟，且不再有选中驱动装饰的旧函数', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).toContain("from './node-ring-hover.ts'")
    expect(bar).toContain('NODE_RING_HOVER_DELAY_MS')
    expect(bar).toContain('planRingHover')
    expect(bar).toContain('function renderHalo')
    expect(bar).not.toContain('function renderDecorRoot')
    expect(bar).toContain("addEventListener('mousemove'")
  })

  it('环色统一为 Houdini 源码高亮色（2026-12-21 用户令：看源码、别偏黑、要整体）：盘 = GraphDisplayHighlight 半透明，紫芯 = GraphRenderHighlight 半透明', () => {
    const css = src('node-alpha-node-layout-fix.css')
    // 持久显示盘与浮窗底座同色：盘读 --an-ring-disc（GraphDisplayHighlight）0.5
    expect(css).toMatch(/\.sel-ring__disc\s*\{[^}]*fill: var\(--an-ring-disc\)/)
    expect(css).toMatch(/\.sel-ring__disc\s*\{[^}]*fill-opacity: 0\.5/)
    // ⚠ 2026-12-21 用户截图纠偏：原版没有套在盘外的亮蓝描边环（#308DFF 是旗标色，不是盘边框）。
    // 持久环描边（.sel-ring__ring）与 RING_WIDTH/CLEARANCE 已删，禁止回流。
    expect(css).not.toContain('sel-ring__ring')
    expect(src('node-title-bar.ts')).not.toContain('sel-ring__ring')
    expect(src('node-title-bar.ts')).not.toContain('RING_WIDTH_PX')
    // 旧自造令牌不得回流
    expect(css).not.toContain('--an-halo-')
  })
})
