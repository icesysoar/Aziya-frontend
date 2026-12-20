/**
 * 票 04 · Houdini merge 下方 multi-input 白框判据。
 * 一手：SideFX 官方论坛 topic/40854 —— 单 multi-input 口 + 底部白框按入线顺序列出输入。
 */
import { describe, expect, it } from 'vitest'
import { mergeInputList } from './merge-input-list.ts'
import { MERGE_MAX_INPUTS } from './core-nodes.ts'

const node = (id: string, label?: string) => ({ id, type: '源', data: { label } })
const edge = (source: string, target: string, handle = 'IN') => ({ id: `${source}-${target}`, source, target, targetHandle: handle })

describe('票04 · merge 输入白框数据', () => {
  it('L1 单口收多线：白框逐行列输入，顺序 = 连线顺序', () => {
    const entries = mergeInputList(
      [edge('c', 'm'), edge('a', 'm'), edge('b', 'm')],
      [node('a', '甲'), node('b', '乙'), node('c', '丙')],
      'm',
    )
    expect(entries.map((e) => e.label)).toEqual(['丙', '甲', '乙'])
    expect(entries.map((e) => e.order)).toEqual([1, 2, 3])
  })

  it('L2 只收接到这颗合并节点的边，其他节点的边不进白框', () => {
    const entries = mergeInputList(
      [edge('a', 'm'), edge('b', 'other'), edge('c', 'm')],
      [node('a', '甲'), node('b', '乙'), node('c', '丙')],
      'm',
    )
    expect(entries.map((e) => e.sourceId)).toEqual(['a', 'c'])
  })

  it('L3 行数随入线变化：0 线空框 / 1 线 1 行 / n 线 n 行', () => {
    expect(mergeInputList([], [node('a')], 'm')).toEqual([])
    expect(mergeInputList([edge('a', 'm')], [node('a')], 'm')).toHaveLength(1)
    expect(mergeInputList([edge('a', 'm'), edge('b', 'm')], [node('a'), node('b')], 'm')).toHaveLength(2)
  })

  it('L4 显示名兜底链：label → type → id', () => {
    const entries = mergeInputList(
      [edge('a', 'm'), edge('b', 'm'), edge('c', 'm')],
      [node('a', '有名字'), { id: 'b', type: '分裂', data: {} }, { id: 'c' }],
      'm',
    )
    expect(entries.map((e) => e.label)).toEqual(['有名字', '分裂', 'c'])
  })

  it('L5 widget 口不进几何输入白框', () => {
    const entries = mergeInputList(
      [edge('a', 'm'), edge('w', 'm', 'widget:points')],
      [node('a', '几何'), node('w', '参数')],
      'm',
    )
    expect(entries.map((e) => e.label)).toEqual(['几何'])
  })

  it('L7 真机 handle 格式 type:IN:DATA 也算几何输入（vue-flow 落库就是这串）', () => {
    const entries = mergeInputList(
      [edge('a', 'm', 'type:IN:DATA'), edge('w', 'm', 'widget:points'), edge('b', 'm', 'type:OTHER:DATA')],
      [node('a', '几何 A'), node('w', '参数'), node('b', '几何 B')],
      'm',
    )
    expect(entries.map((e) => e.label)).toEqual(['几何 A'])
  })

  it('L6 上限 9999：超出不再增加行', () => {
    const edges = Array.from({ length: MERGE_MAX_INPUTS + 5 }, (_, i) => edge(`s${i}`, 'm'))
    const entries = mergeInputList(edges, [], 'm')
    expect(entries).toHaveLength(MERGE_MAX_INPUTS)
    expect(entries[entries.length - 1].order).toBe(MERGE_MAX_INPUTS)
  })
})
