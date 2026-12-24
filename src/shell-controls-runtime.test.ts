// @vitest-environment jsdom
/**
 * T3 壳控件运行时单测：shellControls.button / output / menu / popover。
 * - button：原生 <button type="button"> + 壳基类 azb__btn an-control-btn + 变体壳类 + data-shell-control="button"；
 *           attrs/onClick 透传；几何只引用 --an-control-* token（无写死 px/颜色）。
 * - output：log-block-node an-control-output + data-shell-control="output"；<pre> 行渲染/空态 placeholder；
 *           inline 消费 --an-control-output-* / --an-control-radius-md / --an-control-border-width / --an-border / --an-card；
 *           等宽字体走 --font-family-mono。
 * - menu/popover：委托 createMenuShell（vnode.type.name === 'AnMenuPop'），open=false 为 null。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, type VNodeChild } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { shellControls } from './shell-package-runtime.ts'

const wrappers: VueWrapper[] = []
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  document.body.innerHTML = ''
})

/** 把壳控件返回的 vnode 挂到真实 DOM（attachTo body 让原生事件/样式可观测） */
function mountVNode(vnode: VNodeChild): VueWrapper {
  const w = mount(defineComponent({ render: () => vnode as never }), { attachTo: document.body })
  wrappers.push(w)
  return w
}

const HARDCODED_COLOR = /#[0-9a-f]{3,8}\b|\brgba?\(/i
// jsdom 会把数值 0 序列化成 0px（不是源码写死像素）：排除纯 0px 后仍禁任何非零硬编码 px
const HARDCODED_PX = /\b(?!0(?:\.0+)?px)\d+(?:\.\d+)?px\b/i

describe('shellControls.button：壳按钮', () => {
  it('label + primary：原生 button / azb__btn an-control-btn azb__btn--primary / data-shell-control=button', () => {
    const w = mountVNode(shellControls.button({ label: '确定', variant: 'primary' }))
    const el = w.element as HTMLButtonElement
    expect(el.tagName).toBe('BUTTON')
    expect(el.getAttribute('type')).toBe('button')
    expect(el.classList.contains('azb__btn')).toBe(true)
    expect(el.classList.contains('an-control-btn')).toBe(true)
    expect(el.classList.contains('azb__btn--primary')).toBe(true)
    expect(el.getAttribute('data-shell-control')).toBe('button')
    expect(el.getAttribute('data-variant')).toBe('primary')
    expect(el.textContent).toBe('确定')
    expect(el.disabled).toBe(false)

    const style = el.getAttribute('style') || ''
    expect(style).toContain('var(--an-control-btn-gap)')
    expect(style).toContain('var(--an-control-btn-height)')
    expect(style).toContain('var(--an-control-pad-x)')
    expect(style).toContain('var(--an-control-radius-pill)')
    expect(style).toContain('var(--an-control-font-size-base)')
    expect(style).not.toMatch(HARDCODED_COLOR)
    expect(style).not.toMatch(HARDCODED_PX)
  })

  it('variant 映射：default/ghost→--quiet / icon→--ico / danger→is-danger；size sm→--mini', () => {
    const def = mountVNode(shellControls.button({ label: '默认' })).element as HTMLButtonElement
    expect(def.classList.contains('azb__btn')).toBe(true)
    expect(def.classList.contains('an-control-btn')).toBe(true)
    expect(def.getAttribute('data-variant')).toBe('default')

    const ghost = mountVNode(shellControls.button({ label: '安静', variant: 'ghost' })).element as HTMLButtonElement
    expect(ghost.classList.contains('azb__btn--quiet')).toBe(true)

    const icon = mountVNode(shellControls.button({ children: h('span', { class: 'ico' }, '★'), variant: 'icon' })).element as HTMLButtonElement
    expect(icon.classList.contains('azb__btn--ico')).toBe(true)
    expect(icon.querySelector('.ico')?.textContent).toBe('★')
    const iconStyle = icon.getAttribute('style') || ''
    expect(iconStyle).toContain('var(--an-control-icon-size)')
    expect(iconStyle).toContain('var(--an-control-radius-sm)')

    const danger = mountVNode(shellControls.button({ label: '删除', variant: 'danger' })).element as HTMLButtonElement
    expect(danger.classList.contains('is-danger')).toBe(true)
    expect(danger.getAttribute('data-variant')).toBe('danger')

    const sm = mountVNode(shellControls.button({ label: '小', size: 'sm' })).element as HTMLButtonElement
    expect(sm.classList.contains('azb__btn--mini')).toBe(true)
    expect(sm.getAttribute('style') || '').toContain('var(--an-control-font-size-micro)')
  })

  it('disabled / title / aria-label / data-* / class / style / children 透传，onClick 落到原生 button', async () => {
    const onClick = vi.fn()
    const onMousedown = vi.fn()
    const w = mountVNode(shellControls.button({
      label: '运行',
      disabled: true,
      title: '执行当前节点',
      'aria-label': '运行节点',
      'data-role': 'run',
      class: 'my-run-btn',
      style: { height: 'var(--an-control-btn-height)' },
      onClick,
      onMousedown,
    }))
    const el = w.element as HTMLButtonElement
    expect(el.disabled).toBe(true)
    expect(el.getAttribute('title')).toBe('执行当前节点')
    expect(el.getAttribute('aria-label')).toBe('运行节点')
    expect(el.getAttribute('data-role')).toBe('run')
    expect(el.classList.contains('my-run-btn')).toBe(true)
    expect(el.getAttribute('style') || '').toContain('var(--an-control-btn-height)')

    // onClick 透传（用非禁用按钮验证事件真落到原生 <button>）
    const clicked = vi.fn()
    const moused = vi.fn()
    const live = mountVNode(shellControls.button({ label: '点我', onClick: clicked, onMousedown: moused }))
    await live.trigger('click')
    await live.trigger('mousedown')
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(clicked.mock.calls[0][0]).toBeInstanceOf(MouseEvent)
    expect(moused).toHaveBeenCalledTimes(1)
  })

  it('用户 style 字符串排在壳几何之后（用户优先），仍保留壳 token 引用', () => {
    const w = mountVNode(shellControls.button({ label: 'x', style: 'position:fixed;top:3px' }))
    const style = w.element.getAttribute('style') || ''
    expect(style).toContain('var(--an-control-btn-gap)')
    expect(style).toContain('position: fixed')
    expect(style.indexOf('var(--an-control-btn-gap)')).toBeLessThan(style.indexOf('position: fixed'))
  })
})

describe('shellControls.output：壳输出窗口（沿用 log-block-node 积木）', () => {
  it('lines 数组：log-block-node an-control-output / data-shell-control=output / <pre> 行文本 / inline token 尺寸无硬编码', () => {
    const w = mountVNode(shellControls.output({ lines: ['a', 'b'] }))
    const el = w.element as HTMLElement
    expect(el.classList.contains('log-block-node')).toBe(true)
    expect(el.classList.contains('an-control-output')).toBe(true)
    expect(el.getAttribute('data-shell-control')).toBe('output')

    const pre = el.querySelector('pre') as HTMLElement
    expect(pre).toBeTruthy()
    expect(pre.textContent).toBe('a\nb')
    expect(pre.getAttribute('data-empty')).toBe('false')

    const rootStyle = el.getAttribute('style') || ''
    for (const token of [
      '--an-control-output-width',
      '--an-control-output-height',
      '--an-control-output-min-width',
      '--an-control-output-min-height',
      '--an-control-radius-md',
      '--an-control-border-width',
      '--an-border',
      '--an-card',
    ]) {
      expect(rootStyle, `根 style 应消费 var(${token})`).toContain(`var(${token})`)
    }
    expect(rootStyle).not.toMatch(HARDCODED_COLOR)
    expect(rootStyle).not.toMatch(HARDCODED_PX)

    const bodyStyle = pre.getAttribute('style') || ''
    expect(bodyStyle).toContain('var(--font-family-mono, monospace)')
    expect(bodyStyle).toContain('var(--an-control-font-size-base)')
    expect(bodyStyle).not.toMatch(HARDCODED_COLOR)
    expect(bodyStyle).not.toMatch(HARDCODED_PX)
  })

  it('title/header 渲染头部；字符串 lines 按换行拆行', () => {
    const w = mountVNode(shellControls.output({ title: '构建输出', lines: '第一行\n第二行' }))
    expect(w.find('.an-control-output__header').text()).toBe('构建输出')
    expect(w.find('pre').text()).toBe('第一行\n第二行')

    const w2 = mountVNode(shellControls.output({ header: h('strong', { class: 'hdr' }, '头'), lines: 'x' }))
    expect(w2.find('.hdr').text()).toBe('头')
  })

  it('空态给 placeholder 文本；未给 placeholder 走壳缺省；不渲染行内容', () => {
    const w = mountVNode(shellControls.output({ lines: [], placeholder: '尚未运行' }))
    const pre = w.find('pre')
    expect(pre.text()).toBe('尚未运行')
    expect(pre.classes()).toContain('is-empty')
    expect(pre.attributes('data-empty')).toBe('true')

    const w2 = mountVNode(shellControls.output({ lines: '' }))
    expect(w2.find('pre').text()).toBe('暂无输出')
  })
})

describe('shellControls.menu / popover：委托 createMenuShell（AnMenuPop）', () => {
  it('menu({children:"x", open:false}) 为 null；open:true 时 vnode.type.name === AnMenuPop', () => {
    expect(shellControls.menu({ children: 'x', open: false })).toBeNull()
    const opened = shellControls.menu({ children: 'x', open: true }) as { type?: { name?: string }; props?: Record<string, unknown> }
    expect(opened).toBeTruthy()
    expect(opened.type?.name).toBe('AnMenuPop')
    expect(opened.props?.menuKind).toBe('popover')
  })

  it('kind 透传：menu 追加 azb__menu，select 只挂壳基类；popover 便捷入口缺省 kind=popover', () => {
    const asMenu = shellControls.menu({ children: 'x', kind: 'menu' }) as { type?: { name?: string }; props?: Record<string, unknown> }
    expect(asMenu.type?.name).toBe('AnMenuPop')
    expect(asMenu.props?.menuKind).toBe('menu')

    const wMenu = mountVNode(shellControls.menu({ children: h('span', { class: 'm-item' }, '项'), open: true, kind: 'menu' }))
    const menuEl = wMenu.element as HTMLElement
    expect(menuEl.classList.contains('alpha-select-pop')).toBe(true)
    expect(menuEl.classList.contains('an-menu-pop')).toBe(true)
    expect(menuEl.classList.contains('azb__menu')).toBe(true)
    expect(menuEl.getAttribute('data-shell-control')).toBe('popover')

    const asSelect = shellControls.menu({ children: 'x', kind: 'select' }) as { props?: Record<string, unknown> }
    expect(asSelect.props?.menuKind).toBe('select')

    const pop = shellControls.popover({ children: 'y' }) as { type?: { name?: string }; props?: Record<string, unknown> }
    expect(pop.type?.name).toBe('AnMenuPop')
    expect(pop.props?.menuKind).toBe('popover')

    const wPop = mountVNode(shellControls.popover({ children: 'y', open: true, title: '浮层' }))
    const popEl = wPop.element as HTMLElement
    expect(popEl.classList.contains('alpha-select-pop')).toBe(true)
    expect(popEl.classList.contains('an-menu-pop')).toBe(true)
    expect(popEl.classList.contains('azb__menu')).toBe(false)
    expect(popEl.getAttribute('title')).toBe('浮层')
  })

  it('popover 透传 onClose 的关闭语义（Esc）仍由 T2 createMenuShell 负责', async () => {
    const onClose = vi.fn()
    mountVNode(shellControls.popover({ children: 'y', open: true, onClose }))
    // createMenuShell 在 onMounted → nextTick 后才注册 document 监听
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(ev)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
  })
})
