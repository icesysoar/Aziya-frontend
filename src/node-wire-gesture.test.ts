// node-wire-gesture.test.ts — Y 剪线 / J 顺次连线的纯几何与计划层锁
// 真机拖拽另由隔离副本 CDP 验证；这里只锁「划过就算命中」的判据与连线的顺序。
import { describe, expect, it } from 'vitest'
import {
    edgesCrossedByCut,
    orderNodesByDraw,
    planJoinConnections,
    segmentsIntersect,
} from './node-wire-gesture.ts'
import { matchShortcut } from './node-canvas-keymap.ts'

const edges = [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }]
const paths: Record<string, { x: number; y: number }[]> = {
    e1: [{ x: 0, y: 50 }, { x: 200, y: 50 }],
    e2: [{ x: 0, y: 120 }, { x: 200, y: 120 }],
    e3: [{ x: 300, y: 50 }, { x: 300, y: 200 }],
}

describe('Y 剪线 — 划过即断，旁边不算', () => {
    it('竖着划过 e1/e2 → 两条都判命中', () => {
        const hit = edgesCrossedByCut(edges, [{ x: 100, y: 0 }, { x: 100, y: 180 }], (e) => paths[e.id] || [])
        expect(hit.sort()).toEqual(['e1', 'e2'])
    })

    it('从 e1 上方擦过 → 一条都不命中', () => {
        const hit = edgesCrossedByCut(edges, [{ x: 0, y: 10 }, { x: 200, y: 10 }], (e) => paths[e.id] || [])
        expect(hit).toEqual([])
    })

    it('折线划过（先横再竖）也能命中 e3', () => {
        const hit = edgesCrossedByCut(edges, [
            { x: 260, y: 80 }, { x: 340, y: 80 }, { x: 340, y: 240 },
        ], (e) => paths[e.id] || [])
        expect(hit).toContain('e3')
    })

    it('共端点属于命中（划到线上就算）', () => {
        expect(segmentsIntersect(
            { x: 10, y: 50 }, { x: 90, y: 50 },
            { x: 50, y: 50 }, { x: 50, y: 150 },
        )).toBe(true)
    })
})

describe('J 顺次连线 — 顺序记住起步方向，重复划过不重复连', () => {
    const nodes = [
        { id: 'a', type: 'T' },
        { id: 'b', type: 'T' },
        { id: 'c', type: 'T' },
    ]
    const boxes: Record<string, { id: string; x1: number; y1: number; x2: number; y2: number }> = {
        a: { id: 'a', x1: 0, y1: 0, x2: 80, y2: 60 },
        b: { id: 'b', x1: 200, y1: 0, x2: 280, y2: 60 },
        c: { id: 'c', x1: 400, y1: 0, x2: 480, y2: 60 },
    }
    const defs: Record<string, any> = {
        T: {
            output_name: ['out'], output_port_types: { out: 'STRING' },
            input: { required: { input: 'STRING' } }, input_port_types: { input: 'STRING' },
        },
    }
    const deps = {
        getNodeDef: (type: string) => defs[type],
        handleOf: (name: string, type: string) => `type:${name}:${type}`,
        canConnect: () => true,
    }

    it('按画过的顺序 a→b→c，不去重前的顺序不按 id 排', () => {
        const order = orderNodesByDraw(nodes, [
            { x: 0, y: 30 }, { x: 220, y: 30 }, { x: 420, y: 30 }, { x: 460, y: 30 },
        ], boxes)
        expect(order).toEqual(['a', 'b', 'c'])
    })

    it('反向画 c→a → 顺序反过来', () => {
        const order = orderNodesByDraw(nodes, [
            { x: 460, y: 30 }, { x: 240, y: 30 }, { x: 40, y: 30 },
        ], boxes)
        expect(order).toEqual(['c', 'b', 'a'])
    })

    it('生成相邻两段连线，且跳过已存在的那一段', () => {
        const planned = planJoinConnections(nodes, [
            { id: 'old', source: 'a', target: 'b', sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING' },
        ], ['a', 'b', 'c'], deps)
        expect(planned).toEqual([{
            source: 'b', target: 'c',
            sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING',
        }])
    })

    it('反方向画过（自下而上）也按端口方向连：输出 → 输入', () => {
        const planned = planJoinConnections(nodes, [], ['c', 'b', 'a'], deps)
        expect(planned).toEqual([
            { source: 'c', target: 'b', sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING' },
            { source: 'b', target: 'a', sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING' },
        ])
    })

    it('校验闸拒绝的那一对改为反向试；两个方向都被拒才跳过（b→c 照连）', () => {
        const planned = planJoinConnections(nodes, [], ['a', 'b', 'c'], {
            ...deps,
            canConnect: (p: any) => p.target !== 'b',
        })
        // a→b 被拒；同一对反过来 b→a 能过闸 ⇒ 加上；b→c 照连
        expect(planned).toEqual([
            { source: 'b', target: 'a', sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING' },
            { source: 'b', target: 'c', sourceHandle: 'type:out:STRING', targetHandle: 'type:input:STRING' },
        ])
    })

    it('两个方向都被连接闸拒绝的相邻对不连', () => {
        const planned = planJoinConnections(nodes, [], ['a', 'b'], {
            ...deps,
            canConnect: () => false,
        })
        expect(planned).toEqual([])
    })

    it('能力包 widgets 混进 input.required 时，按真实把手连（复现真机「这一划没有连出新线」）', () => {
        const capDefs: Record<string, any> = {
            P: {
                output_name: ['OUT'], output_port_types: { OUT: 'STRING' },
                input: { required: { template: ['text', {}], missing: ['combo', {}] }, optional: { DATA: ['JSON', {}] } },
                input_order: { required: ['template', 'missing'], optional: ['DATA'] },
                input_port_types: { template: 'STRING', missing: 'STRING', DATA: 'JSON' },
            },
        }
        const capNodes = [{ id: 'a', type: 'P' }, { id: 'b', type: 'P' }]
        const real: Record<string, { output: string[]; input: string[] }> = {
            a: { output: ['type:OUT:STRING'], input: ['type:IN:STRING'] },
            b: { output: ['type:OUT:STRING'], input: ['type:IN:STRING'] },
        }
        // 只放行 DOM 上真实存在的把手对（与 checkConnectionRules 一致）
        const canConnect = (p: any) => p.sourceHandle === 'type:OUT:STRING' && p.targetHandle === 'type:IN:STRING'
        const base = {
            getNodeDef: (t: string) => capDefs[t],
            handleOf: (n: string, t: string) => `type:${n}:${t}`,
            canConnect,
        }
        // 旧路径从 def 推 → 先撞 widget 名 template/missing → 被闸拒 → 空
        expect(planJoinConnections(capNodes, [], ['a', 'b'], base)).toEqual([])
        expect(planJoinConnections(capNodes, [], ['a', 'b'], {
            ...base,
            handlesOf: (id: string) => real[id],
        })).toEqual([{
            source: 'a', target: 'b',
            sourceHandle: 'type:OUT:STRING', targetHandle: 'type:IN:STRING',
        }])
    })
})

describe('快捷键表 — Y/J 只认单键', () => {
    it('单键 Y/J 分别进入剪线 / 顺次连线', () => {
        expect(matchShortcut({ key: 'y' })?.action).toBe('armWireCut')
        expect(matchShortcut({ key: 'j' })?.action).toBe('armWireJoin')
    })

    it('Ctrl+Y 仍是重做，不被剪线抢走', () => {
        expect(matchShortcut({ key: 'y', ctrlKey: true })?.action).toBe('redo')
    })
})
