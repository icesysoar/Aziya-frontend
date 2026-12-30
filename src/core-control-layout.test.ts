import { describe, expect, it } from 'vitest'
import { assignSpans, moveAcross, reorder, resizeSpan } from './core-control-layout.ts'
import type { PlacedControl } from './core-control-registry.ts'

function item(id: string, span: 1 | 2 | 4 = 1): { id: string; span: 1 | 2 | 4 } {
  return { id, span }
}

function placed(id: string, slot: PlacedControl['slot'], order: number, span: 1 | 2 | 4 = 1): PlacedControl {
  return { id, typeId: 't', slot, order, span, props: {} }
}

describe('core-control-layout：assignSpans', () => {
  it('1. 未满：顺序落位，col 为起始格', () => {
    const out = assignSpans([item('a', 2), item('b', 1)], 4)
    expect(out).toEqual([
      { id: 'a', col: 0, span: 2 },
      { id: 'b', col: 2, span: 1 },
    ])
  })

  it('2. 恰好满：col 用尽容量，仍算放得下', () => {
    expect(assignSpans([item('a', 2), item('b', 2)], 4)).toEqual([
      { id: 'a', col: 0, span: 2 },
      { id: 'b', col: 2, span: 2 },
    ])
  })

  it('3. 溢出：剩余空间不足返回 null（本函数不猜策略）', () => {
    expect(assignSpans([item('a', 2), item('b', 2), item('c', 1)], 4)).toBeNull()
  })

  it('4. 单项 span 超过容量、非法 span、非法 capacity 都返回 null', () => {
    expect(assignSpans([item('a', 4)], 2)).toBeNull()
    expect(assignSpans([item('a', 3 as never)], 4)).toBeNull()
    expect(assignSpans([item('a')], 0)).toBeNull()
    expect(assignSpans([item('a')], -1)).toBeNull()
    expect(assignSpans([] as never, 4)).toEqual([])
  })
})

describe('core-control-layout：reorder', () => {
  it('5. 同 slot 内移动：moved 落到 target 原位次，order 重排为连续整数', () => {
    const list = [placed('a', 'top', 0), placed('b', 'top', 1), placed('c', 'top', 2)]
    // target 在 moved 之后：插到 target 前
    const out = reorder(list, 'a', 'c')
    expect(out.map((c) => c.id)).toEqual(['b', 'a', 'c'])
    expect(out.map((c) => c.order)).toEqual([0, 1, 2])
    // target 在 moved 之前：插到 target 后
    const out2 = reorder(list, 'c', 'a')
    expect(out2.map((c) => c.id)).toEqual(['a', 'c', 'b'])
    // 入参不被改动（纯函数）
    expect(list.map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('6. 跨 slot 拒绝：moved 与 target 不同区时原样返回', () => {
    const list = [placed('a', 'top', 0), placed('s', 'stage', 0)]
    const out = reorder(list, 'a', 's')
    expect(out.map((c) => c.id)).toEqual(['a', 's'])
    expect(out.map((c) => c.order)).toEqual([0, 0])
  })

  it('7. id 不存在 / moved === target：安全返回拷贝', () => {
    const list = [placed('a', 'top', 0)]
    expect(reorder(list, 'ghost', 'a').map((c) => c.id)).toEqual(['a'])
    expect(reorder(list, 'a', 'a').map((c) => c.id)).toEqual(['a'])
  })

  it('8. 重排只规整本 slot：另一 slot 的 order 不受牵连', () => {
    const list = [placed('a', 'top', 0), placed('b', 'top', 1), placed('s', 'stage', 0)]
    const out = reorder(list, 'b', 'a')
    expect(out.filter((c) => c.slot === 'top').map((c) => c.order)).toEqual([0, 1])
    expect(out.find((c) => c.slot === 'stage')!.order).toBe(0)
  })
})

describe('core-control-layout：moveAcross', () => {
  it('9. 跨区移动：落到目标区末位，各 slot order 重新连续', () => {
    const list = [placed('a', 'top', 0), placed('b', 'bottom', 0), placed('c', 'bottom', 1)]
    const out = moveAcross(list, 'a', 'bottom')
    expect(out.find((c) => c.id === 'a')!.slot).toBe('bottom')
    expect(out.filter((c) => c.slot === 'bottom').map((c) => c.id)).toEqual(['b', 'c', 'a'])
    expect(out.filter((c) => c.slot === 'bottom').map((c) => c.order)).toEqual([0, 1, 2])
    // 原 top 区清空后 order 仍规整（空区无副作用）
    expect(out.find((c) => c.id === 'b')!.order).toBe(0)
    expect(list[0].slot).toBe('top') // 入参未被改动
  })

  it('10. 移到已占用区：追加在该区现有控件之后', () => {
    const list = [placed('s1', 'stage', 0), placed('t1', 'top', 0)]
    const out = moveAcross(list, 't1', 'stage')
    expect(out.filter((c) => c.slot === 'stage').map((c) => c.id)).toEqual(['s1', 't1'])
    expect(out.filter((c) => c.slot === 'stage').map((c) => c.order)).toEqual([0, 1])
  })

  it('11. id 不存在或目标区非法：原样返回（拷贝）', () => {
    const list = [placed('a', 'top', 0)]
    expect(moveAcross(list, 'ghost', 'top').map((c) => c.id)).toEqual(['a'])
    expect(moveAcross(list, 'a', 'side' as never).map((c) => c.id)).toEqual(['a'])
    expect(moveAcross(list, 'a', 'side' as never)[0].slot).toBe('top')
  })
})

describe('core-control-layout：resizeSpan', () => {
  it('12. 合法 span（1|2|4）生效', () => {
    const list = [placed('a', 'top', 0), placed('b', 'top', 1)]
    expect(resizeSpan(list, 'a', 4)[0].span).toBe(4)
    expect(resizeSpan(list, 'b', 2)[1].span).toBe(2)
  })

  it('13. 非法 span 忽略；id 不存在安全', () => {
    const list = [placed('a', 'top', 0, 1)]
    expect(resizeSpan(list, 'a', 3 as never)[0].span).toBe(1)
    expect(resizeSpan(list, 'ghost', 4)[0].span).toBe(1)
    // 入参未被改动
    expect(list[0].span).toBe(1)
  })
})