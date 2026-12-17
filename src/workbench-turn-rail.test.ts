// @vitest-environment jsdom
/**
 * 右侧轮次导航（DSH TurnNavigator 1:1）行为测试：真 DOM 挂载后验证
 * 刻度点击滚动、滚动同步当前轮、悬停/聚焦预览、自动跟随、淡出遮罩。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { shellWorkbenchPanels } from './workbench-panels.ts'

type Turn = { turn: number; id?: string; startId: string; endId?: string; prompt?: string; response?: string; loaded?: boolean }
type Msg = { id: string; role: 'user' | 'assistant'; content: string }

const wrappers: VueWrapper[] = []
function mountRail(timeline: Turn[], messages: Msg[]) {
  const w = mount(defineComponent({
    render: () => shellWorkbenchPanels.agentChat({ timeline, messages, composer: {} } as any) as any,
  }), { attachTo: document.body })
  wrappers.push(w)
  return w
}
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  document.body.innerHTML = ''
})
function rect(el: Element, r: Partial<DOMRect>): void {
  ;(el as any).getBoundingClientRect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...r })
}
const turns = (n: number): Turn[] => Array.from({ length: n }, (_, i) => ({ turn: i + 1, id: `t${i + 1}`, startId: `u${i + 1}`, prompt: `第${i + 1}问`, response: `第${i + 1}答` }))
const msgs = (n: number): Msg[] => turns(n).flatMap((t, i) => [
  { id: `u${i + 1}`, role: 'user' as const, content: `第${i + 1}问` },
  { id: `a${i + 1}`, role: 'assistant' as const, content: `第${i + 1}答` },
])

describe('对话轮次导航 · DSH TurnNavigator 1:1', () => {
  it('一轮一刻度（非一条消息一个），data 属性/预览卡结构/未加载态正确', () => {
    const timeline: Turn[] = [
      { turn: 1, id: 't1', startId: 'u1', prompt: '第一问', response: '第一答', loaded: true },
      { turn: 2, id: 't2', startId: 'u2', prompt: '第二问', response: '', loaded: false },
    ]
    const w = mountRail(timeline, msgs(2))
    const nav = w.find('.an-wb-rail')
    expect(nav.exists(), '>=2 轮渲染导航').toBe(true)
    expect(nav.attributes('aria-label')).toBe('对话轮次导航')
    const ticks = w.findAll('.an-wb-rail__tick')
    expect(ticks).toHaveLength(2)
    expect(ticks[0].attributes('data-turn')).toBe('1')
    expect(ticks[0].attributes('data-start-id')).toBe('u1')
    expect(ticks[0].attributes('aria-label')).toBe('跳转到第 1 轮')
    expect(ticks[1].classes()).toContain('is-unloaded')
    expect(ticks[0].classes()).not.toContain('is-unloaded')
    const preview = w.find('.an-wb-rail__preview')
    expect(preview.attributes('hidden')).toBeDefined()
    expect(w.find('.an-wb-rail__preview-prompt').exists()).toBe(true)
    expect(w.find('.an-wb-rail__preview-response').exists()).toBe(true)
    // 仅一轮不出导航
    const single = mountRail([timeline[0]], msgs(1))
    expect(single.find('.an-wb-rail').exists()).toBe(false)
  })

  it('点击刻度：按 startId 找消息行，scrollTo(top=scrollTop+row.top-sc.top-8, smooth)', async () => {
    const w = mountRail(turns(2), msgs(2))
    const sc = w.find('.an-wb-chat__scroll').element as HTMLElement
    const scrollTo = vi.fn()
    ;(sc as any).scrollTo = scrollTo
    sc.scrollTop = 50
    rect(sc, { top: 100 })
    rect(w.find('[data-message="u2"]').element, { top: 400 })
    w.findAll('.an-wb-rail__tick')[1].element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(scrollTo).toHaveBeenCalledWith({ top: 50 + 400 - 100 - 8, behavior: 'smooth' })
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('滚动同步当前轮：阅读线定位、is-active 迁移、贴底取最后一轮', () => {
    const w = mountRail(turns(3), msgs(3))
    const sc = w.find('.an-wb-chat__scroll').element as HTMLElement
    rect(sc, { top: 0, height: 500 })
    Object.defineProperty(sc, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(sc, 'scrollHeight', { configurable: true, value: 2000 })
    const bases: Record<string, number> = { u1: 0, a1: 100, u2: 700, a2: 800, u3: 1400, a3: 1500 }
    for (const id of Object.keys(bases)) {
      const row = w.find(`[data-message="${id}"]`).element
      Object.defineProperty(row, 'getBoundingClientRect', { configurable: true, value: () => ({ top: bases[id] - sc.scrollTop }) })
    }
    const scroller = w.find('.an-wb-rail__scroller').element as HTMLElement
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 48 })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 48 })
    ;(scroller as any).scrollTo = vi.fn()
    const ticks = () => w.findAll('.an-wb-rail__tick').map((t) => t.element)
    const activeFlags = () => ticks().map((t) => t.classList.contains('is-active'))

    sc.scrollTop = 0
    sc.dispatchEvent(new Event('scroll'))
    expect(activeFlags(), '顶部：第 1 轮').toEqual([true, false, false])

    sc.scrollTop = 750
    sc.dispatchEvent(new Event('scroll'))
    expect(activeFlags(), '滚到第二轮区域：第 2 轮 active').toEqual([false, true, false])

    sc.scrollTop = 1500
    sc.dispatchEvent(new Event('scroll'))
    expect(activeFlags(), '贴底：强制最后一轮').toEqual([false, false, true])
  })

  it('悬停/聚焦预览：内容、兜底文案、中心变量、显示隐藏', () => {
    const timeline: Turn[] = [
      { turn: 1, id: 't1', startId: 'u1', prompt: '帮我修 bug', response: '已修复并通过测试' },
      { turn: 2, id: 't2', startId: 'u2', prompt: '', response: '' },
    ]
    const w = mountRail(timeline, msgs(2))
    const ticks = w.findAll('.an-wb-rail__tick')
    const preview = w.find('.an-wb-rail__preview')
    const scroller = w.find('.an-wb-rail__scroller').element as HTMLElement
    const promptEl = w.find('.an-wb-rail__preview-prompt').element
    const responseEl = w.find('.an-wb-rail__preview-response').element
    expect(preview.attributes('hidden')).toBeDefined()

    ticks[0].element.dispatchEvent(new Event('pointermove', { bubbles: true }))
    expect(preview.attributes('hidden'), '悬停显示').toBeUndefined()
    expect(promptEl.textContent).toBe('帮我修 bug')
    expect(responseEl.textContent).toBe('已修复并通过测试')
    expect(responseEl.hasAttribute('hidden')).toBe(false)
    expect(ticks[0].classes()).toContain('is-preview')
    expect((preview.element as HTMLElement).style.getPropertyValue('--turn-preview-center')).toBe('6px')

    scroller.scrollTop = 20
    ticks[1].element.dispatchEvent(new Event('pointermove', { bubbles: true }))
    expect(promptEl.textContent, 'prompt 空时回退第 N 轮').toBe('第 2 轮')
    expect(responseEl.hasAttribute('hidden'), 'response 空时隐藏该行').toBe(true)
    expect(() => responseEl.textContent === undefined).not.toThrow()
    expect(responseEl.textContent).toBe('')
    expect((preview.element as HTMLElement).style.getPropertyValue('--turn-preview-center'), '中心坐标 6+10-20').toBe('-4px')
    expect(ticks[1].classes()).toContain('is-preview')
    expect(ticks[0].classes(), '预览只落在一个刻度上').not.toContain('is-preview')

    w.find('.an-wb-rail').element.dispatchEvent(new Event('pointerleave'))
    expect(preview.attributes('hidden'), '离开隐藏').toBeDefined()
    expect(ticks[1].classes()).not.toContain('is-preview')

    ticks[0].element.dispatchEvent(new Event('focus'))
    expect(preview.attributes('hidden'), '聚焦也显示').toBeUndefined()
    w.find('.an-wb-rail').element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect(preview.attributes('hidden'), '失焦隐藏').toBeDefined()
  })

  it('自动跟随：active 变化时把刻度滚进可视区；指针在导航内不跟随；淡出遮罩跟随滚动', () => {
    const w = mountRail(turns(12), msgs(12).filter((m) => m.role === 'user'))
    const nav = w.find('.an-wb-rail').element as HTMLElement
    const sc = w.find('.an-wb-chat__scroll').element as HTMLElement
    const scroller = w.find('.an-wb-rail__scroller').element as HTMLElement
    rect(sc, { top: 0, height: 500 })
    Object.defineProperty(sc, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(sc, 'scrollHeight', { configurable: true, value: 3000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 60 })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 300 })
    const scrollTo = vi.fn()
    ;(scroller as any).scrollTo = scrollTo
    for (let i = 1; i <= 12; i++) {
      const row = w.find(`[data-message="u${i}"]`).element
      Object.defineProperty(row, 'getBoundingClientRect', { configurable: true, value: () => ({ top: (i - 1) * 200 - sc.scrollTop }) })
    }

    sc.scrollTop = 0
    sc.dispatchEvent(new Event('scroll'))
    scrollTo.mockClear() // 初始同步可能已对齐

    // 滚到第 5 轮在阅读线上：index=4 → center=6+40=46，可视带 [24,36] 外 → 目标 top=clamp(46-30,0,240)=16
    sc.scrollTop = 900
    sc.dispatchEvent(new Event('scroll'))
    expect(scrollTo).toHaveBeenCalledWith({ top: 16, behavior: 'smooth' })
    expect(w.findAll('.an-wb-rail__tick')[4].classes()).toContain('is-active')

    // 指针在 nav 内：active 变化也不自动跟随
    scrollTo.mockClear()
    nav.dispatchEvent(new Event('pointerenter'))
    sc.scrollTop = 1520
    sc.dispatchEvent(new Event('scroll'))
    expect(w.findAll('.an-wb-rail__tick')[8].classes()).toContain('is-active')
    expect(scrollTo, '指针在导航内时不跟随').not.toHaveBeenCalled()
    nav.dispatchEvent(new Event('pointerleave'))

    // 淡出遮罩类：可滚时 bottom 亮，滚中间双亮，到底 top 亮
    scroller.scrollTop = 0
    scroller.dispatchEvent(new Event('scroll'))
    expect(scroller.classList.contains('is-fade-top')).toBe(false)
    expect(scroller.classList.contains('is-fade-bottom')).toBe(true)
    scroller.scrollTop = 100
    scroller.dispatchEvent(new Event('scroll'))
    expect(scroller.classList.contains('is-fade-top')).toBe(true)
    expect(scroller.classList.contains('is-fade-bottom')).toBe(true)
    scroller.scrollTop = 240
    scroller.dispatchEvent(new Event('scroll'))
    expect(scroller.classList.contains('is-fade-top')).toBe(true)
    expect(scroller.classList.contains('is-fade-bottom')).toBe(false)
  })
})
