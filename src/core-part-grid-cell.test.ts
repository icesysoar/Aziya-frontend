// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { placePartCell } from './core-part-grid-cell.ts'
import { DEFAULT_STAGE_GRID, gridCellsOf } from './hda-stage-grid.ts'

/** 让 jsdom 的 getBoundingClientRect 反映 inline translate 与 width/height，便于验证落格几何 */
function stubRect(container: HTMLElement, el: HTMLElement, w: number, h: number): void {
  container.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  Object.defineProperty(container, 'clientWidth', { configurable: true, value: w })
  Object.defineProperty(container, 'clientHeight', { configurable: true, value: h })
  el.getBoundingClientRect = () => {
    const tr = (el.style.translate || '').match(/^(-?[\d.]+)px[,\s]+(-?[\d.]+)px/)
    const x = tr ? parseFloat(tr[1]) : 0
    const y = tr ? parseFloat(tr[2]) : 0
    const cw = parseFloat(el.style.width) || 20
    const ch = parseFloat(el.style.height) || 20
    return { left: x, top: y, width: cw, height: ch, right: x + cw, bottom: y + ch, x, y, toJSON: () => ({}) } as DOMRect
  }
}

describe('排块逻辑格坐标：跨容器同格、不脱节', () => {
  it('舞台 300px 与真实面板 210px 各自按自身尺寸铺同一格 (col=2,row=1)，内容不缩放', () => {
    const parts = [{ part: 'composer.btn.send', cell: { col: 2, row: 1 } }]
    const results = [300, 210].map((w) => {
      const container = document.createElement('div')
      const el = document.createElement('div')
      el.dataset.azEl = 'composer.btn.send'
      container.appendChild(el)
      document.body.appendChild(container)
      stubRect(container, el, w, 300)
      const ok = placePartCell(el, 'composer.btn.send', parts, DEFAULT_STAGE_GRID, container)
      const cell = gridCellsOf(w, 300, DEFAULT_STAGE_GRID).find((c) => c.col === 2 && c.row === 1)!
      const tr = (el.style.translate || '').match(/^(-?[\d.]+)px[,\s]+(-?[\d.]+)px/)
      const rect = el.getBoundingClientRect()
      const out = {
        ok,
        cell: [cell.x, cell.y, cell.w, cell.h],
        rect: [rect.left, rect.top, rect.width, rect.height],
        placed: el.dataset.hsCellPlaced,
      }
      container.remove()
      return out
    })
    for (const r of results) {
      expect(r.ok).toBe(true)
      expect(r.placed).toBe('2,1')
      expect(r.rect[0]).toBeCloseTo(r.cell[0], 2)
      expect(r.rect[1]).toBeCloseTo(r.cell[1], 2)
      expect(r.rect[2]).toBeCloseTo(r.cell[2], 2)
      expect(r.rect[3]).toBeCloseTo(r.cell[3], 2)
    }
    // 两容器宽度不同 → 格宽不同，证明不是把舞台像素套到真实面板
    expect(results[0].rect[2]).toBeGreaterThan(results[1].rect[2])
  })

  it('撤掉落格后清除框体样式，不残留舞台尺寸', () => {
    const container = document.createElement('div')
    const el = document.createElement('div')
    el.dataset.azEl = 'composer.btn.send'
    container.appendChild(el)
    document.body.appendChild(container)
    stubRect(container, el, 300, 300)
    placePartCell(el, 'composer.btn.send', [{ part: 'composer.btn.send', cell: { col: 1, row: 1 } }], DEFAULT_STAGE_GRID, container)
    expect(el.style.width).toBeTruthy()
    expect(placePartCell(el, 'composer.btn.send', [], DEFAULT_STAGE_GRID, container)).toBe(false)
    expect(el.style.width).toBe('')
    expect(el.style.height).toBe('')
    expect(el.style.maxWidth).toBe('')
    expect(el.dataset.hsCellPlaced).toBeUndefined()
    container.remove()
  })
})
