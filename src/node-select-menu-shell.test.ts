// @vitest-environment jsdom
/**
 * createMenuShell / AnMenuPop 归壳容器行为单测：
 * 壳类 + data-shell-control + role/aria/title + token 几何与 style 合并；
 * Esc 关闭（preventDefault）、点外部关闭（root 内不关且 nextTick 后才注册）、卸载即解绑；
 * 根上 onKeydown/onMousedown/onClick/onContextmenu 透传。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, type VNodeChild } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createMenuShell, type MenuShellOptions } from './node-select-menu.ts'

const wrappers: VueWrapper[] = []
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  document.body.innerHTML = ''
})

/** 挂载一棵只返回壳 vnode 的宿主，attachTo body 让 document 级监听真有落点 */
function mountShell(opts: Partial<MenuShellOptions> & { children?: VNodeChild }): VueWrapper {
  const full: MenuShellOptions = {
    children: h('span', { class: 'shell-child' }, '项一'),
    ...opts,
  }
  const w = mount(defineComponent({
    render: () => createMenuShell(full) as any,
  }), { attachTo: document.body })
  wrappers.push(w)
  return w
}

/** onMounted 里的 nextTick 注册落定（等两拍确保回调已执行） */
async function ready(): Promise<void> {
  await nextTick()
  await nextTick()
}

function pointerdown(target: EventTarget = document.body): Event {
  const ev = new Event('pointerdown', { bubbles: true, cancelable: true })
  target.dispatchEvent(ev)
  return ev
}

function escape(): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  return ev
}

describe('createMenuShell：渲染开关与壳身份', () => {
  it('open=false 返回 null；缺省/true 返回 AnMenuPop vnode（type.name 兼容旧断言）', () => {
    expect(createMenuShell({ children: 'x', open: false })).toBeNull()
    const vnode = createMenuShell({ children: 'x' }) as { type?: { name?: string } }
    expect(vnode).toBeTruthy()
    expect(vnode.type?.name).toBe('AnMenuPop')
    const opened = createMenuShell({ children: 'x', open: true }) as { type?: { name?: string } }
    expect(opened.type?.name).toBe('AnMenuPop')
  })

  it('根同时挂 alpha-select-pop / an-menu-pop / data-shell-control="popover"，role 默认 menu，aria-label/title/children 落地', () => {
    const w = mountShell({ title: '操作', ariaLabel: '动作菜单' })
    const root = w.find('.alpha-select-pop')
    expect(root.exists()).toBe(true)
    const el = root.element as HTMLElement
    expect(el.classList.contains('an-menu-pop')).toBe(true)
    expect(el.getAttribute('data-shell-control')).toBe('popover')
    expect(el.getAttribute('role')).toBe('menu')
    expect(el.getAttribute('aria-label')).toBe('动作菜单')
    expect(el.getAttribute('title')).toBe('操作')
    expect(el.querySelector('.shell-child')?.textContent).toBe('项一')
    expect(w.find('.shell-child').exists()).toBe(true)
  })

  it('role 可覆盖；kind=menu 追加 azb__menu，select/popover 只挂壳基类', () => {
    const w1 = mountShell({ role: 'listbox', kind: 'select' })
    const el1 = w1.element as HTMLElement
    expect(el1.getAttribute('role')).toBe('listbox')
    expect(el1.classList.contains('azb__menu')).toBe(false)
    mountShell({ kind: 'menu' })
    const el2 = document.querySelectorAll('.alpha-select-pop')[1] as HTMLElement
    expect(el2.classList.contains('azb__menu')).toBe(true)
  })

  it('自定义 class 与壳类合并；对象/字符串 style 均合并且消费 --an-control-* token，用户值优先', () => {
    const w = mountShell({ class: 'my-menu extra', style: { top: '12px', padding: '2px' } })
    const el = w.element as HTMLElement
    expect(el.classList.contains('alpha-select-pop')).toBe(true)
    expect(el.classList.contains('an-menu-pop')).toBe(true)
    expect(el.classList.contains('my-menu')).toBe(true)
    expect(el.classList.contains('extra')).toBe(true)
    expect(el.style.top).toBe('12px')
    expect(el.style.padding).toBe('2px')
    const cssObj = el.getAttribute('style') || ''
    expect(cssObj).toContain('var(--an-control-radius-md)')
    expect(cssObj).toContain('var(--an-control-gap)')
    expect(cssObj).toContain('var(--font-family-body, inherit)')

    w.unmount()
    wrappers.splice(wrappers.indexOf(w), 1)
    const w2 = mountShell({ style: 'position:fixed;top:3px' })
    const el2 = w2.element as HTMLElement
    const css = el2.getAttribute('style') || ''
    expect(css).toContain('var(--an-control-radius-md)')
    expect(css).toContain('var(--an-control-pad-menu)')
    expect(css).toContain('var(--an-control-gap)')
    expect(css).toContain('var(--font-family-body, inherit)')
    expect(css).toContain('position: fixed')
    expect(css).toContain('top: 3px')
    // 用户字符串排在壳几何之后 ⇒ 同名属性由用户覆盖
    expect(css.indexOf('var(--an-control-radius-md)')).toBeLessThan(css.indexOf('position: fixed'))
  })
})

describe('createMenuShell：关闭语义', () => {
  it('Esc → onClose 被调且事件 defaultPrevented；非 Esc 不触发', async () => {
    const onClose = vi.fn()
    mountShell({ onClose })
    await ready()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))
    expect(onClose).not.toHaveBeenCalled()
    const ev = escape()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('统一浮层管理器：点 root 内部不调 onClose、点 root 外部调 onClose', async () => {
    const onClose = vi.fn()
    const w = mountShell({ onClose })
    await ready()
    const inner = w.find('.shell-child').element
    pointerdown(inner)
    expect(onClose).not.toHaveBeenCalled()
    pointerdown(w.element)
    expect(onClose).not.toHaveBeenCalled()

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    pointerdown(outside)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('挂载即登记（同步）：挂载当下外部 pointerdown 立即生效，不留 nextTick 空窗', () => {
    const onClose = vi.fn()
    mountShell({ onClose })
    pointerdown(document.body)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('卸载后监听器移除：再点外部 / 再按 Esc 都不再调 onClose', async () => {
    const onClose = vi.fn()
    const w = mountShell({ onClose })
    await ready()
    w.unmount()
    wrappers.length = 0
    pointerdown(document.body)
    escape()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('根上 onKeydown / onMousedown / onClick / onContextmenu 全部透传', async () => {
    const onKeydown = vi.fn()
    const onMousedown = vi.fn()
    const onClick = vi.fn()
    const onContextmenu = vi.fn()
    const w = mountShell({ onKeydown, onMousedown, onClick, onContextmenu })
    const el = w.element as HTMLElement
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(onKeydown).toHaveBeenCalledTimes(1)
    expect(onMousedown).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onContextmenu).toHaveBeenCalledTimes(1)
  })
})
