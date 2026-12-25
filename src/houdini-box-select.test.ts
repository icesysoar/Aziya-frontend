// houdini-box-select.test.ts — Houdini 21 BoxPickHandler 纯判据守卫
// 依据：houdini/python3.11libs/nodegraphstates.py:15-102 / :307-347
import { describe, expect, it } from 'vitest'
import {
    applyPickSelection, boxRectOf, boxSelectCursorOf, HOUDINI_SELECT_CURSOR_HOTSPOT,
    pickIdsInBox, pickModeOf, rectsIntersect,
} from './houdini-box-select.ts'
import { readFileSync } from 'node:fs'

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

describe('Houdini 21 框选判据', () => {
    it('修饰键映射与 BoxSelectStateHandler.getPrompt 一致', () => {
        expect(pickModeOf({})).toBe('replace')
        expect(pickModeOf({ shiftKey: true })).toBe('add')
        expect(pickModeOf({ ctrlKey: true })).toBe('remove')
        expect(pickModeOf({ metaKey: true })).toBe('remove')
        expect(pickModeOf({ shiftKey: true, ctrlKey: true })).toBe('toggle')
    })

    it('任意两角规范化矩形，相交含边界接触', () => {
        expect(boxRectOf({ x: 90, y: 80 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 80, height: 60 })
        expect(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(true)
        expect(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 11, y: 0, width: 5, height: 5 })).toBe(false)
    })

    it('命中节点按 Houdini 视觉序：竖网自左而右，横网自上而下', () => {
        const items = [
            { id: 'b', rect: { x: 100, y: 0, width: 40, height: 30 }, visualX: 120, visualY: 15, order: 1 },
            { id: 'a', rect: { x: 10, y: 50, width: 40, height: 30 }, visualX: 30, visualY: 65, order: 0 },
            { id: 'c', rect: { x: 10, y: 0, width: 40, height: 30 }, visualX: 30, visualY: 15, order: 2 },
        ]
        const box = { x: 0, y: 0, width: 200, height: 100 }
        expect(pickIdsInBox(items, box, false)).toEqual(['a', 'c', 'b'])
        expect(pickIdsInBox(items, box, true)).toEqual(['b', 'c', 'a'])
    })

    it('四模式合并与 Houdini 修饰键语义一致', () => {
        expect(applyPickSelection(['a', 'b'], ['b', 'c'], 'replace')).toEqual(['b', 'c'])
        expect(applyPickSelection(['a', 'b'], ['b', 'c'], 'add')).toEqual(['a', 'b', 'c'])
        expect(applyPickSelection(['a', 'b'], ['b', 'c'], 'remove')).toEqual(['a'])
        expect(applyPickSelection(['a', 'b'], ['b', 'c'], 'toggle')).toEqual(['a', 'c'])
    })

    it('S 锁框光标热点与官方 CursorMapping 一致', () => {
        expect(HOUDINI_SELECT_CURSOR_HOTSPOT).toEqual({
            replace: { x: 7, y: 2 }, add: { x: 5, y: 2 }, remove: { x: 5, y: 2 }, toggle: { x: 5, y: 2 },
        })
        for (const mode of ['replace', 'add', 'remove', 'toggle'] as const) {
            const c = boxSelectCursorOf(mode)
            expect(c).toContain(`') ${HOUDINI_SELECT_CURSOR_HOTSPOT[mode].x} ${HOUDINI_SELECT_CURSOR_HOTSPOT[mode].y}, crosshair`)
        }
        expect(boxSelectCursorOf(null)).toBe('')
    })
})

describe('壳级接入守卫', () => {
    const keys = src('./composable-use-drag-and-keys.ts')
    const canvas = src('./node-canvas-panel.ts')
    const css = src('./node-alpha-editor-shell.css')

    it('Y/J 上膛在 capture pointerdown 互斥框选，vue-flow 默认选框已关', () => {
        expect(canvas).toMatch(/addEventListener\('pointerdown', onWireGestureDown, true\)/)
        expect(keys).toMatch(/if \(cutArmed \|\| joinArmed\) \{[\s\S]*?event\.stopPropagation\(\)/)
        expect(keys).toMatch(/if \(\(selectArmed && !edgeEl\) \|\| onBlankPane\)/)
        // 端口/连线/控件上的按下交回 vue-flow（拖端口连线、拖节点、选线），不许起框
        expect(keys).toContain('.vue-flow__handle, .alpha-node__port-label')
        expect(keys).toMatch(/if \(onPort \|\| onControl\) return;/)
        expect(keys).toContain("addEventListener('click', swallowClickOnce, true)")
        expect(canvas).toContain('selectionKeyCode: null')
        expect(canvas).toContain('houdini-box-select')
    })

    it('亮色主题框选可见：浅色底上把填充灰压深（暗色仍用 Houdini 0.9 灰）', () => {
        expect(css).toMatch(/--an-wire: #00428f;[\s\S]*?--an-pick-fill: #6f7683;/)
    })

    it('框选视觉取 GraphPickFill 双层实线，而非蓝底虚线', () => {
        expect(css).toContain('--an-pick-fill: #e6e6e6')
        expect(css).toMatch(/\.houdini-box-select[\s\S]*?background: color-mix\(in srgb, var\(--an-pick-fill\) 30%/)
        expect(css).toMatch(/\.houdini-box-select[\s\S]*?outline: 1px solid color-mix\(in srgb, var\(--an-pick-fill\) 80%/)
        expect(keys).toContain('setPreselectedDom')
    })

    it('线型取 Houdini GraphWireCutPath / StitchStart 4px 实线', () => {
        expect(css).toContain('--an-wire-cut-path: #f24c00')
        expect(css).toContain('--an-wire-stitch: #b8e986')
        expect(css).toContain('--an-wire-cut: #ff0000')
        expect(canvas).toContain('alpha-edge--cut-target')
        expect(canvas).toContain('HOUDINI_STITCH_DOT_RADIUS_PX')
    })
})
