// houdini-node-layout.test.ts — Houdini 21 分支树排版内核守卫
// 依据：houdini/python3.11libs/nodegraphalign.py + nodegraphstates.py:682-743
import { describe, expect, it } from 'vitest'
import {
    houdiniAlignConnected, houdiniDistributeSelected, houdiniLineUpSelected, swipeDirectionOf,
    type HoudiniLayoutEdge, type HoudiniLayoutNode,
} from './houdini-node-layout.ts'

const N = (id: string, x: number, y: number, w = 140, h = 70): HoudiniLayoutNode =>
    ({ id, position: { x, y }, width: w, height: h })

describe('Houdini A 划方向识别', () => {
    it('四方向象限与 SwipeDetector 一致', () => {
        expect(swipeDirectionOf(100, 0)).toBe('right')
        expect(swipeDirectionOf(0, 100)).toBe('down')
        expect(swipeDirectionOf(-100, 0)).toBe('left')
        expect(swipeDirectionOf(0, -100)).toBe('up')
        expect(swipeDirectionOf(0, 0)).toBeNull()
    })
})

describe('Houdini 分支树布局（nodegraphalign.py）', () => {
    const nodes = [N('A', 0, 0), N('B', 0, 0), N('C', 0, 0), N('D', 0, 0)]
    const edges: HoudiniLayoutEdge[] = [
        { source: 'A', target: 'B' }, { source: 'A', target: 'C' },
        { source: 'B', target: 'D' }, { source: 'C', target: 'D' },
    ]

    it('向下划：两分支横向分开，汇合点 D 居中，A 锚定不动，无重叠', () => {
        const out = houdiniAlignConnected(nodes, edges, ['A'], 'down', { unit: 100, anchor: { x: 70, y: 0 } })
        expect(Object.keys(out).sort()).toEqual(['A', 'B', 'C', 'D'])
        expect(out.A).toEqual({ x: 0, y: 0 })
        expect(out.B.x).not.toBe(out.C.x)
        // D 应落在 B/C 中间（汇合点居中，而非贴着某一分支）
        expect(Math.abs(out.D.x - (out.B.x + out.C.x) / 2)).toBeLessThanOrEqual(1)
        expect(out.D.y).toBeGreaterThan(out.B.y)
        expect(out.B.y).toBeGreaterThan(out.A.y)
        const ids = ['A', 'B', 'C', 'D']
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
            const a = out[ids[i]], b = out[ids[j]]
            const overlap = a.x < b.x + 140 && b.x < a.x + 140 && a.y < b.y + 70 && b.y < a.y + 70
            expect(overlap, `${ids[i]} 与 ${ids[j]} 重叠`).toBe(false)
        }
    })

    it('向上划：按输入递归排上游；未选中节点不动', () => {
        const out = houdiniAlignConnected(nodes, edges, ['D'], 'up', { unit: 100 })
        expect(Object.keys(out).sort()).toEqual(['A', 'B', 'C', 'D'])
        expect(out.A.y).toBeLessThan(out.B.y)
        expect(out.B.y).toBeLessThan(out.D.y)
        const other = houdiniAlignConnected([...nodes, N('Z', 900, 900)], edges, ['D'], 'up', { unit: 100 })
        expect(other.Z).toBeUndefined()
    })

    it('同一输入同输出（确定性，无随机性）', () => {
        const a = houdiniAlignConnected(nodes, edges, ['A'], 'down', { unit: 100 })
        const b = houdiniAlignConnected(nodes, edges, ['A'], 'down', { unit: 100 })
        expect(a).toEqual(b)
    })

    it('重复排布幂等：二次 L/Shift+L 不再洗牌或漂移', () => {
        const first = houdiniAlignConnected(nodes, edges, ['A', 'B', 'C', 'D'], 'down', { unit: 100 })
        const moved = nodes.map((n) => ({ ...n, position: first[n.id] }))
        const second = houdiniAlignConnected(moved, edges, ['A', 'B', 'C', 'D'], 'down', { unit: 100 })
        expect(second).toEqual(first)
    })

    it('anchorId 让 A swipe 把起手节点锚到手势点', () => {
        const out = houdiniAlignConnected(nodes, edges, ['A', 'B', 'C', 'D'], 'down', {
            unit: 100, anchor: { x: 500, y: 300 }, anchorId: 'B',
        })
        expect(out.B).toEqual({ x: 430, y: 300 })
    })
})

describe('Houdini Shift+A 对齐 / Alt+A 分布', () => {
    const nodes = [N('A', 10, 100), N('B', 200, 10), N('C', 300, 30)]

    it('水平对齐（vertical=false）把中心 y 对齐到锚点，x 保持不动', () => {
        const out = houdiniLineUpSelected(nodes, ['A', 'B', 'C'], false, { x: 0, y: 35 })
        expect(out.A.y).toBe(0)
        expect(out.B.y).toBe(0)
        expect(out.C.y).toBe(0)
        expect(out.B.x).toBe(200)
    })

    it('垂直分布使中间节点等距', () => {
        const out = houdiniDistributeSelected(nodes, ['A', 'B', 'C'], false)
        expect(Object.keys(out)).toEqual(['B'])
        expect(out.B.x).toBe(155)
        expect(out.B.y).toBe(10)
    })
})
