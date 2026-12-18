// node-wire-dots.test.ts — 线上的点（Alt 点线加点 / 拖动 / Alt 点切换固定）纯逻辑锁
import { describe, expect, it } from 'vitest'
import { Position } from '@vue-flow/core'
import { addWireDot, dotsForEdge, moveWireDot, readDots, syncWireDotStore, toggleDotPin } from './node-wire-dots.ts'
import { getHoudiniPath } from './node-houdini-edge.ts'

const baseEdges = [
    { id: 'e1', source: 'a', target: 'b' },
    { id: 'e2', source: 'a', target: 'b', sourceHandle: 'type:w:INT' },
]

describe('线上的点', () => {
    it('Alt 点一根线 → 同一捆里的每条边都记下同一个点', () => {
        const next = addWireDot(baseEdges, ['e1', 'e2'], { x: 120, y: 80 })
        expect(readDots(next[0])).toEqual([{ x: 120, y: 80 }])
        expect(readDots(next[1])).toEqual([{ x: 120, y: 80 }])
        expect((baseEdges[0] as any).data).toBeUndefined() // 不碰入参
    })

    it('拖动点只改那一个点，别的字段原样保留', () => {
        const withDot = addWireDot(baseEdges, ['e1'], { x: 120, y: 80 })
        const moved = moveWireDot(withDot, 'e1', 0, { x: 180, y: 60 })
        expect(readDots(moved[0])).toEqual([{ x: 180, y: 60 }])
        expect(moved[0].source).toBe('a')
        expect(moved[0].target).toBe('b')
    })

    it('Alt 点已有点 → 固定状态来回切', () => {
        const withDot = addWireDot(baseEdges, ['e1'], { x: 120, y: 80 })
        const pinned = toggleDotPin(withDot, 'e1', 0)
        expect(readDots(pinned[0])[0].pinned).toBe(true)
        expect(readDots(toggleDotPin(pinned, 'e1', 0)[0])[0].pinned).toBeFalsy()
    })

    it('渲染镜像跟边同步：删掉的边不留旧点', () => {
        syncWireDotStore([{ id: 'e1', data: { dots: [{ x: 7, y: 9 }] } }, { id: 'e2' }])
        expect(dotsForEdge('e1', {})).toEqual([{ x: 7, y: 9 }])
        expect(dotsForEdge('e1', { data: { dots: [{ x: 99, y: 99 }] } })).toEqual([{ x: 7, y: 9 }])
        syncWireDotStore([{ id: 'e2' }])
        expect(dotsForEdge('e1', {})).toEqual([])
    })
})

describe('连线路径穿过点', () => {
    const base = {
        sourceX: 100, sourceY: 100, targetX: 400, targetY: 300,
        sourcePosition: Position.Bottom, targetPosition: Position.Top,
    }

    it('没点时与改动前的皮带路径逐字一致', () => {
        // 基线取自改本文件前同一组入参的实际输出（改动只增加 dots 分支，未动 beltPath）。
        const before = 'M100,100A20.5,20.5 0 0 0 110.1,117.67L389.9,282.33A20.5,20.5 0 0 1 400,300'
        expect(getHoudiniPath(base)[0]).toBe(before)
        expect(getHoudiniPath({ ...base, dots: [] })[0]).toBe(before)
    })

    it('有点时路径经过该点，且不同于直线', () => {
        const plain = getHoudiniPath(base)[0]
        const dotted = getHoudiniPath({ ...base, dots: [{ x: 250, y: 60 }] })[0]
        expect(dotted).not.toBe(plain)
        expect(dotted).toContain('250,60')
        expect(dotted.startsWith('M100,100')).toBe(true)
        expect(dotted.trim().endsWith('400,300')).toBe(true)
    })
})
