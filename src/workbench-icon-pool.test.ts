/**
 * workbench-icon-pool 单测：图标池查询 API 的合并、去重、来源语义与数量口径。
 */
import { describe, expect, it } from 'vitest'
import { WORKBENCH_ICON_NAMES } from './workbench-icons.ts'
import { ORIG_ICON_SVG } from './workbench-orig-icons.ts'
import { listIconPool, normalizeIconPoolSource } from './workbench-icon-pool.ts'

describe('workbench-icon-pool · listIconPool', () => {
  it('hand 池只返回手绘池名字，且与 WORKBENCH_ICON_NAMES 一致', () => {
    const hand = listIconPool('hand')
    expect(hand).toEqual([...WORKBENCH_ICON_NAMES])
    expect(new Set(hand).size).toBe(hand.length)
  })

  it('orig 池只返回原版池名字，且与 ORIG_ICON_SVG 的键一致', () => {
    const orig = listIconPool('orig')
    expect(orig).toEqual(Object.keys(ORIG_ICON_SVG))
    expect(new Set(orig).size).toBe(orig.length)
  })

  it('all 合并两池并去重（手绘在前，原版独有在后）', () => {
    const hand = listIconPool('hand')
    const orig = listIconPool('orig')
    const all = listIconPool('all')
    const expected = [...new Set([...hand, ...orig])]
    expect(all).toEqual(expected)
    expect(new Set(all).size).toBe(all.length)
    expect(all.length).toBe(new Set([...hand, ...orig]).size)
    expect(all.length).toBeLessThanOrEqual(hand.length + orig.length)
    // 两池共有的名字在 all 中只出现一次
    const shared = hand.filter((n) => orig.includes(n))
    for (const name of shared) expect(all.filter((n) => n === name)).toHaveLength(1)
  })

  it('不传参默认等价于 all；大小写与首尾空白归一', () => {
    expect(listIconPool()).toEqual(listIconPool('all'))
    expect(listIconPool('HAND' as any)).toEqual(listIconPool('hand'))
    expect(listIconPool('  Orig ' as any)).toEqual(listIconPool('orig'))
    expect(listIconPool('ALL' as any)).toEqual(listIconPool('all'))
  })

  it('非法/非字符串来源稳定回退到 all', () => {
    for (const bad of ['', 'codicon', 'unknown', null, undefined, 42, {}, []]) {
      expect(normalizeIconPoolSource(bad as any)).toBe('all')
      expect(listIconPool(bad as any)).toEqual(listIconPool('all'))
    }
  })

  it('每次返回独立数组，修改返回值不污染内部状态', () => {
    const a = listIconPool('all')
    const len = a.length
    a.push('__mutated__')
    a.length = 0
    expect(listIconPool('all')).toHaveLength(len)
  })

  it('每个池数量断言（验收口径：手绘池 >= 20 条、原版池 >= 40 条）', () => {
    const hand = listIconPool('hand')
    const orig = listIconPool('orig')
    // 手绘池现状 21 条（WORKBENCH_ICON_NAMES），下限按现状留一档余量防池塌缩
    expect(hand.length, `手绘池实际 ${hand.length} 条（WORKBENCH_ICON_NAMES=${WORKBENCH_ICON_NAMES.length}）`).toBeGreaterThanOrEqual(20)
    expect(orig.length, `原版池实际 ${orig.length} 条（ORIG_ICON_SVG=${Object.keys(ORIG_ICON_SVG).length}）`).toBeGreaterThanOrEqual(40)
  })
})
