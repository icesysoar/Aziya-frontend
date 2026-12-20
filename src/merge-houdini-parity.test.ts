/**
 * 合并节点 · Houdini Sop/merge 语义 1:1 验收。
 * 一手源：https://www.sidefx.com/docs/houdini/nodes/sop/merge.html
 * 每条规则对应一个官方原文断言，不测实现细节，只测可观察行为。
 */
import { describe, expect, it } from 'vitest'
import { NODE_EXECUTORS } from './node-executors.ts'
import { MERGE_MAX_INPUTS, nodeDefs } from './core-nodes.ts'
import { applyBypass } from './node-bypass.ts'

const merge = NODE_EXECUTORS['合并'] as (inputs: Record<string, unknown>) => Record<string, unknown>

describe('Houdini Sop/merge 1:1 · 单一流与顺序 (H1/H5)', () => {
  it('V1a 多数组输入 → 单一流、保序展开一层', () => {
    expect(merge({ IN: [[1, 2], [3, 4]] })).toEqual({ MERGED: [1, 2, 3, 4] })
  })

  it('V1b 标量+字符串+数组混合 → 按连接顺序组成单一流', () => {
    expect(merge({ IN: [1, 'a', [2, 3]] })).toEqual({ MERGED: [1, 'a', 2, 3] })
  })

  it('V1c 顺序敏感：交换输入顺序结果不同', () => {
    expect(merge({ IN: [[1], [2]] })).not.toEqual(merge({ IN: [[2], [1]] }))
  })
})

describe('Houdini Sop/merge 1:1 · 属性并集补 0 (H3)', () => {
  it('V2a 三输入属性各异 → 并集应用到每个对象，缺失补 0', () => {
    // 对应官方文档 MergeAttributes：球1无属性、球2有 Cd、球3有 N
    const r = merge({ IN: [{ p: 1 }, { p: 2, Cd: [1, 0, 0] }, { p: 3, N: [0, 0, 1] }] })
    expect(r).toEqual({ MERGED: [
      { p: 1, Cd: 0, N: 0 },
      { p: 2, Cd: [1, 0, 0], N: 0 },
      { p: 3, Cd: 0, N: [0, 0, 1] },
    ] })
  })

  it('V2b 同名属性后者覆盖（并集以出现值为准，不强制 0）', () => {
    const r = merge({ IN: [{ x: 1 }, { x: 9 }] })
    expect(r.MERGED).toEqual([
      { x: 1 },
      { x: 9 },
    ])
  })

  it('V2c 混合对象与非对象 → 不套属性并集，按单一流处理', () => {
    expect(merge({ IN: [{ a: 1 }, 's'] })).toEqual({ MERGED: [{ a: 1 }, 's'] })
  })
})

describe('Houdini Sop/merge 1:1 · 单输入 no-op / 空输入 (H6)', () => {
  it('V3a 单数组透传（不额外套一层）', () => {
    expect(merge({ IN: [1, 2, 3] })).toEqual({ MERGED: [1, 2, 3] })
  })

  it('V3b 单对象透传（不被属性并集改写）', () => {
    expect(merge({ IN: { a: 1 } })).toEqual({ MERGED: { a: 1 } })
  })

  it('V3c 单标量透传', () => {
    expect(merge({ IN: 42 })).toEqual({ MERGED: 42 })
  })

  it('V4 空输入 / undefined → MERGED 为 undefined', () => {
    expect(merge({ IN: [] })).toEqual({ MERGED: undefined })
    expect(merge({ IN: undefined })).toEqual({ MERGED: undefined })
  })
})

describe('Houdini Sop/merge 1:1 · 9999 上限 (H2)', () => {
  it('V5a 常量与节点定义声明同源', () => {
    expect(MERGE_MAX_INPUTS).toBe(9999)
    expect((nodeDefs['合并'] as Record<string, unknown>).max_inputs).toBe(9999)
  })

  it('V5b 恰好 9999 个输入放行', () => {
    const r = merge({ IN: Array.from({ length: 9999 }, (_, i) => i) })
    expect((r.MERGED as number[]).length).toBe(9999)
  })

  it('V5c 第 10000 个输入报错', () => {
    expect(() => merge({ IN: Array.from({ length: 10000 }, (_, i) => i) })).toThrow(/9999/)
  })
})

describe('Houdini Sop/merge 1:1 · bypass 只导第一个 (H4)', () => {
  const node = (id: string, type: string) => ({ id, type, data: { nodeType: type } })
  const edge = (source: string, target: string, i: number) => ({
    id: `e${i}`, source, target, sourceHandle: 'OUT', targetHandle: 'IN',
  })

  it('V6a 合并节点被 bypass：三条进线只保留第一条短路到下游', () => {
    const nodes = [node('a', '源'), node('b', '源'), node('c', '源'),
      { id: 'm', type: '合并', data: { nodeType: '合并', bypass: true } }, node('d', '分裂')]
    const edges = [edge('a', 'm', 1), edge('b', 'm', 2), edge('c', 'm', 3), edge('m', 'd', 4)]
    const r = applyBypass(nodes, edges)
    expect(r.bypassed).toEqual(['m'])
    const intoDownstream = r.edges.filter(e => e.target === 'd')
    expect(intoDownstream).toHaveLength(1)
    expect(intoDownstream[0].source).toBe('a')
  })

  it('V6b 非合并节点被 bypass：全部进线仍短路（ComfyUI 语义不变）', () => {
    const nodes = [node('a', '源'), node('b', '源'),
      { id: 'x', type: '分裂', data: { nodeType: '分裂', bypass: true } }, node('d', '合并')]
    const edges = [edge('a', 'x', 1), edge('b', 'x', 2), edge('x', 'd', 3)]
    const r = applyBypass(nodes, edges)
    const intoDownstream = r.edges.filter(e => e.target === 'd')
    expect(intoDownstream).toHaveLength(2)
    expect(intoDownstream.map(e => e.source).sort()).toEqual(['a', 'b'])
  })

  it('V6c 单进线的合并被 bypass：语义与从前一致', () => {
    const nodes = [node('a', '源'),
      { id: 'm', type: '合并', data: { nodeType: '合并', bypass: true } }, node('d', '分裂')]
    const edges = [edge('a', 'm', 1), edge('m', 'd', 2)]
    const r = applyBypass(nodes, edges)
    expect(r.edges.filter(e => e.target === 'd')).toHaveLength(1)
  })
})
