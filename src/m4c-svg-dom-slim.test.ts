// @vitest-environment jsdom
// M4-c 结构性性能：收起态瓦片合并切线 + 事件委托，DOM 与闭包减量但外观/交互语义不变
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { renderNodeTile } from './node-tile-view.ts'
import { plateGeometry } from './node-shape-registry.ts'

function tile(opts: { shape?: string; onFlagClick?: (slot: number, e: MouseEvent) => void } = {}) {
  return mount(defineComponent({
    name: 'SlimTileProbe',
    render: () => renderNodeTile('probe/x', { display_name: 'X' }, { id: 'p', data: { shape: opts.shape }, selected: false }, {
      ...(opts.onFlagClick ? { onFlagClick: opts.onFlagClick } : {}),
    }),
  }))
}

describe('M4-c 瓦片 SVG 减量', () => {
  it('牌面切线合并为一条由按钮多边形生成的 <path>，无手写竖条纹，旗标层只保留一枚 <title>', () => {
    const w = tile({ shape: 'cigar', onFlagClick: () => {} })
    const cuts = w.findAll('.alpha-node__plate path.alpha-node__plate-cut')
    expect(cuts.length).toBe(1)
    expect((cuts[0].attributes('d') || '').match(/M/g)?.length).toBe(plateGeometry('cigar').cuts.length)
    expect(w.findAll('.alpha-node__plate line.alpha-node__plate-cut').length).toBe(0)
    expect(w.findAll('.alpha-node__plate-stripes').length).toBe(0)
    expect(w.findAll('.alpha-node__plate-flags title').length).toBe(1)
    expect(w.findAll('.alpha-node__plate-flags polygon.alpha-node__plate-flag').length).toBe(4)
    for (const slot of [0, 1, 2, 3]) {
      const poly = w.find(`.alpha-node__plate-flags polygon[data-slot="${slot}"]`)
      expect(poly.exists()).toBe(true)
      expect(poly.classes()).toContain('alpha-node__plate-flag--clickable')
    }
  })

  it('点击委托到 SVG：四槽各自回调原 slot 且阻止冒泡', () => {
    const hits: number[] = []
    let bubbled = 0
    const w = tile({ shape: 'rect', onFlagClick: (slot) => hits.push(slot) })
    w.element.addEventListener('click', () => { bubbled += 1 })
    for (const slot of [0, 1, 2, 3]) {
      const poly = w.find(`.alpha-node__plate-flags polygon[data-slot="${slot}"]`)
      poly.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }
    expect(hits).toEqual([0, 1, 2, 3])
    expect(bubbled).toBe(0)
  })

  it('悬停委托到 SVG：按所在槽实时换 <title> 文案（含冻结提示与未实现旗说明）', () => {
    const w = tile({ shape: 'cigar', onFlagClick: () => {} })
    const svg = w.find('.alpha-node__plate-flags')
    const before = svg.find('title').text()
    w.find('.alpha-node__plate-flags polygon[data-slot="2"]').element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const after = svg.find('title').text()
    expect(after).not.toBe(before)
    expect(after).toContain('[sop/t]')
  })
})
