import { describe, expect, it } from 'vitest'
import { DEFAULT_STAGE_GRID, gridCellsOf, gridLinesOf, normalizeStageGrid, snapRectDelta } from './hda-stage-grid.ts'
import { clearPartOffset, parsePartOffsets, partLabel, partsOfBlock, serializePartOffsets, setPartOffset } from './hda-stage-parts.ts'

describe('九宫格：参数归一化与几何', () => {
  it('默认 3×3、间距/边距 8、开启吸附；越界值夹回合法范围并取整', () => {
    expect(normalizeStageGrid(undefined)).toEqual(DEFAULT_STAGE_GRID)
    expect(normalizeStageGrid({ cols: 99, rows: 0, gap: -5, margin: 200, snap: false })).toEqual({
      cols: 8, rows: 2, gap: 0, margin: 64, snap: false,
    })
    expect(normalizeStageGrid({ cols: '4', rows: 4.4, gap: 10.6 })).toMatchObject({ cols: 4, rows: 4, gap: 11 })
  })

  it('300×300 舞台 3×3、边距/间距 8：9 个等大格子，行列位置正确', () => {
    const g = normalizeStageGrid({ cols: 3, rows: 3, gap: 8, margin: 8, snap: true })
    const cells = gridCellsOf(300, 300, g)
    expect(cells).toHaveLength(9)
    // inner = 300 - 16 - 16 = 268 → cell = 268/3
    const cell = 268 / 3
    expect(cells[0].x).toBeCloseTo(8)
    expect(cells[0].y).toBeCloseTo(8)
    expect(cells[0].w).toBeCloseTo(cell)
    expect(cells[1].x).toBeCloseTo(8 + cell + 8)
    expect(cells[4].index).toBe(5)
    expect(cells[8].x).toBeCloseTo(8 + 2 * (cell + 8))
    expect(gridCellsOf(0, 100, g)).toEqual([])
  })

  it('拖到格子边缘/中线附近会吸附；超出阈值不吸附；关闭吸附原样返回', () => {
    const g = normalizeStageGrid({})
    const rect = { x: 100, y: 100, w: 20, h: 20 }
    // 目标左边界 8（第一列左缘）+4 偏差 → 吸回 8
    const snapped = snapRectDelta(rect, 8 + 4 - rect.x, 0, 300, 300, g)
    expect(snapped.snappedX).toBe(true)
    expect(rect.x + snapped.x).toBe(8)
    expect(snapped.lineX).toBe(8)
    // 目标位置远离任何参考线（左右/中心距最近线都 > 6）→ 不吸
    const free = snapRectDelta(rect, 60, 60, 300, 300, g)
    expect(free.snappedX).toBe(false)
    expect(free.snappedY).toBe(false)
    expect(free.x).toBe(60)
    // 关闭吸附
    const off = snapRectDelta(rect, 8 + 4 - rect.x, 0, 300, 300, { ...g, snap: false })
    expect(off.snappedX).toBe(false)
    expect(off.x).toBe(8 + 4 - rect.x)
  })

  it('参考线包含每格左右边界与中线', () => {
    const lines = gridLinesOf(300, 300, normalizeStageGrid({}))
    expect(lines.vertical.length).toBeGreaterThanOrEqual(9)
    expect(lines.horizontal.length).toBe(lines.vertical.length)
  })
})

describe('零件：区块拆分与偏移读写', () => {
  it('输入栏拆成 9 个零件（外框/输入框/按钮行/6 个按钮）', () => {
    const parts = partsOfBlock('canonical::composer::1').map((p) => p.id)
    expect(parts).toEqual([
      'composer.frame', 'composer.input', 'composer.row',
      'composer.btn.tools', 'composer.btn.auto', 'composer.btn.agent',
      'composer.btn.model', 'composer.btn.mic', 'composer.btn.send',
    ])
    expect(partLabel('canonical::composer::1', 'composer.btn.send')).toBe('发送按钮')
    expect(partsOfBlock('unknown::x')).toEqual([])
  })

  it('偏移清洗：只收已知区块的已知零件，零偏移丢弃；序列化稳定', () => {
    const raw = [
      { block: 'canonical::composer::1', part: 'composer.btn.send', x: 12.4, y: -4.6 },
      { block: 'canonical::composer::1', part: 'composer.btn.send', x: 0, y: 0 },
      { block: 'canonical::composer::1', part: 'not.a.part', x: 5, y: 5 },
      { block: 'unknown', part: 'x', x: 5, y: 5 },
    ]
    const map = parsePartOffsets(raw)
    expect(Object.keys(map)).toEqual(['canonical::composer::1::composer.btn.send'])
    expect(map['canonical::composer::1::composer.btn.send']).toEqual({
      block: 'canonical::composer::1', part: 'composer.btn.send', x: 12, y: -5,
    })
    const next = setPartOffset(map, 'canonical::composer::1', 'composer.btn.mic', 6, 0)
    expect(serializePartOffsets(next)).toEqual([
      { block: 'canonical::composer::1', part: 'composer.btn.mic', x: 6, y: 0 },
      { block: 'canonical::composer::1', part: 'composer.btn.send', x: 12, y: -5 },
    ])
    expect(serializePartOffsets(clearPartOffset(next, 'canonical::composer::1', 'composer.btn.send'))).toEqual([
      { block: 'canonical::composer::1', part: 'composer.btn.mic', x: 6, y: 0 },
    ])
  })
})
