// houdini-wire-cursor.test.ts — Y 剪线 / J 连线按下后的鼠标光标与划线轨迹守卫
// 依据：Houdini 21 config/Cursors/CursorMapping + cut.svg/stitch.svg + help/network.zip:wire.txt
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
    HOUDINI_WIRE_CURSOR_HOTSPOT,
    HOUDINI_WIRE_GESTURE_STYLE,
    TRAIL_SAMPLE_STEP_PX,
    appendTrailPoint,
    wireCursorOf,
    wireGestureTrailPoints,
} from './houdini-wire-cursor.ts'

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const keys = src('./composable-use-drag-and-keys.ts')
const canvas = src('./node-canvas-panel.ts')
const shellCss = src('./node-alpha-editor-shell.css')

describe('Houdini 21 Y/J 光标资源', () => {
    it('cut 与 stitch 热点与官方 CursorMapping 一致', () => {
        expect(HOUDINI_WIRE_CURSOR_HOTSPOT).toEqual({ cut: { x: 5, y: 10 }, join: { x: 7, y: 2 } })
    })

    it('按下 Y/J 分别返回 32×32 SVG 光标与对应热点，未按下不覆盖光标', () => {
        for (const mode of ['cut', 'join'] as const) {
            const c = wireCursorOf(mode)
            const hot = HOUDINI_WIRE_CURSOR_HOTSPOT[mode]
            expect(c).toContain('data:image/svg+xml,')
            expect(c).toContain(`') ${hot.x} ${hot.y}, crosshair`)
            expect(c).toContain('%3Csvg')
            expect(c).toContain('width%3D%2232%22')
            expect(c).not.toContain('#') // 未转义 # 会截断 data URI
        }
        expect(wireCursorOf(null)).toBe('')
        expect(wireCursorOf(undefined)).toBe('')
    })

    it('cut 与 join 光标图形不相同', () => {
        expect(wireCursorOf('cut')).not.toBe(wireCursorOf('join'))
    })
})

describe('划线轨迹', () => {
    it('抽稀步长过滤抖动点，输出整数 polyline points', () => {
        const pts = appendTrailPoint([], { x: 10, y: 10 })
        const same = appendTrailPoint(pts, { x: 10 + TRAIL_SAMPLE_STEP_PX - 1, y: 10 })
        expect(same).toBe(pts)
        const next = appendTrailPoint(pts, { x: 10 + TRAIL_SAMPLE_STEP_PX + 1, y: 12.7 })
        expect(wireGestureTrailPoints(next)).toBe('10,10 14,13')
    })

    it('轨迹颜色/线宽/实线与 Houdini 21 原版一致（NodeGraphDark.inc + nodegraphstates.py）', () => {
        expect(HOUDINI_WIRE_GESTURE_STYLE.cut).toEqual({ stroke: 'var(--an-wire-cut-path)', dash: '', width: 4 })
        expect(HOUDINI_WIRE_GESTURE_STYLE.join).toEqual({ stroke: 'var(--an-wire-stitch)', dash: '', width: 4 })
    })
})

describe('画布接入契约', () => {
    it('Y/J 上膛时切换光标，抬键与窗口失焦时恢复', () => {
        expect(keys).toMatch(/armWireCut:\s*\(\)\s*=>\s*\{[\s\S]*?cutArmed\s*=\s*true/)
        expect(keys).toMatch(/armWireJoin:\s*\(\)\s*=>\s*\{[\s\S]*?joinArmed\s*=\s*true/)
        expect(keys).toMatch(/wireCursorMode\.value\s*=\s*'cut'/)
        expect(keys).toMatch(/wireCursorMode\.value\s*=\s*'join'/)
        expect(keys).toMatch(/function disarmWireMode\(\)\s*\{[\s\S]*?wireCursorMode\.value\s*=\s*null/)
        expect(keys).toMatch(/function onKeyUp\([\s\S]*?disarmWireMode\(\)/)
        expect(keys).toMatch(/onWindowBlur|blur/)
        expect(keys).toMatch(/gestureTrail\.value\s*=\s*\[\]/)
    })

    it('画布根节点挂光标变量并在划线期间渲染轨迹 overlay', () => {
        expect(canvas).toContain('wireCursorOf(')
        expect(canvas).toContain('is-wire-armed')
        expect(canvas).toContain('wireGestureTrailPoints(')
        expect(canvas).toContain('HOUDINI_WIRE_GESTURE_STYLE')
        expect(shellCss).toMatch(/\.np-canvas\.is-wire-armed[\s\S]*?cursor:\s*var\(--an-wire-cursor/)
        expect(keys).toContain('handlesOf: (id) => handles[id]')
    })
})
