// @vitest-environment jsdom
/**
 * ui-overlay-manager.ts 行为锁：全壳浮层关闭/层级唯一口径。
 * 覆盖：外点关闭、点内部/触发器不关、Esc 只收最上层、菜单互斥、同 id 替换静默、
 * dispose 幂等、useOverlayDismiss 响应式登记/卸载注销、closeAllOverlays。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type Ref } from 'vue'
import {
  OVERLAY_Z,
  closeAllOverlays,
  openOverlayIds,
  registerOverlay,
  resetOverlayManagerForTests,
  useOverlayDismiss,
  type OverlayDismissReason,
} from './ui-overlay-manager.ts'

function mk(name: string, cls = ''): HTMLDivElement {
  const el = document.createElement('div')
  el.setAttribute('data-testid', name)
  if (cls) el.className = cls
  document.body.appendChild(el)
  return el
}

function pointerdown(el: EventTarget): void {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
}

function contextmenu(el: EventTarget): void {
  el.dispatchEvent(new Event('contextmenu', { bubbles: true, cancelable: true }))
}

function esc(el: EventTarget = document): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

afterEach(() => {
  resetOverlayManagerForTests()
  document.body.innerHTML = ''
})

describe('ui-overlay-manager', () => {
  it('层级表：菜单档必须高于扇形环档与节点页档，嵌套层再高一档', () => {
    expect(OVERLAY_Z.fan).toBeGreaterThan(OVERLAY_Z.nodePage)
    expect(OVERLAY_Z.popover).toBeGreaterThan(OVERLAY_Z.fan)
    expect(OVERLAY_Z.popoverShield).toBeGreaterThan(OVERLAY_Z.fan)
    expect(OVERLAY_Z.popoverShield).toBeLessThan(OVERLAY_Z.popover)
    expect(OVERLAY_Z.nested).toBeGreaterThan(OVERLAY_Z.popover)
    expect(OVERLAY_Z.modal).toBeGreaterThan(OVERLAY_Z.nested)
    expect(OVERLAY_Z.modal).toBeGreaterThan(OVERLAY_Z.popover)
  })

  it('外部 pointerdown → 关闭并回调 reason=outside；点根节点内部不关', () => {
    const root = mk('menu')
    const outside = mk('outside')
    const onDismiss = vi.fn()
    registerOverlay({ id: 'm1', kind: 'menu', root: () => root, onDismiss })
    pointerdown(root)
    expect(onDismiss, '点菜单内部不关').not.toHaveBeenCalled()
    expect(openOverlayIds()).toEqual(['m1'])
    pointerdown(outside)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onDismiss.mock.calls[0][0]).toBe('outside')
    expect(openOverlayIds()).toEqual([])
  })

  it('点触发器（trigger getter）不算外部；未设 trigger 时点它算外部', () => {
    const root = mk('menu')
    const trigger = mk('trigger')
    const onDismiss = vi.fn()
    registerOverlay({ id: 'm1', kind: 'menu', root: () => root, trigger: () => trigger, onDismiss })
    pointerdown(trigger)
    expect(onDismiss).not.toHaveBeenCalled()
    pointerdown(document.body)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('延迟挂载/Teleport 的根节点：事件到来时才取 getter 仍能命中', () => {
    const onDismiss = vi.fn()
    let root: Element | null = null
    registerOverlay({ id: 'late', kind: 'menu', root: () => root, onDismiss })
    root = mk('late-root')
    pointerdown(root)
    expect(onDismiss).not.toHaveBeenCalled()
    pointerdown(document.body)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('contextmenu 在浮层外 → 关闭；在浮层内不关', () => {
    const root = mk('menu')
    const onDismiss = vi.fn()
    registerOverlay({ id: 'ctx', kind: 'menu', root: () => root, onDismiss })
    contextmenu(root)
    expect(onDismiss).not.toHaveBeenCalled()
    contextmenu(document.body)
    expect(onDismiss).toHaveBeenCalledWith('outside')
  })

  it('Esc 只收最上层一层（嵌套浮层），不连带关下面那层', () => {
    const outer = mk('outer')
    const inner = mk('inner')
    const dOuter = vi.fn()
    const dInner = vi.fn()
    registerOverlay({ id: 'outer', kind: 'popover', exclusive: false, root: () => outer, onDismiss: dOuter })
    registerOverlay({ id: 'inner', kind: 'menu', exclusive: false, root: () => inner, onDismiss: dInner })
    esc()
    expect(dInner).toHaveBeenCalledWith('escape')
    expect(dOuter).not.toHaveBeenCalled()
    expect(openOverlayIds()).toEqual(['outer'])
    esc()
    expect(dOuter).toHaveBeenCalledWith('escape')
    expect(openOverlayIds()).toEqual([])
  })

  it('互斥：打开第二个菜单浮层 → 先关掉前一个（reason=exclusive）', () => {
    const a = mk('a')
    const b = mk('b')
    const dA = vi.fn()
    const dB = vi.fn()
    registerOverlay({ id: 'a', kind: 'popover', root: () => a, onDismiss: dA })
    registerOverlay({ id: 'b', kind: 'menu', root: () => b, onDismiss: dB })
    expect(dA).toHaveBeenCalledTimes(1)
    expect(dA).toHaveBeenCalledWith('exclusive')
    expect(dB).not.toHaveBeenCalled()
    expect(openOverlayIds()).toEqual(['b'])
  })

  it('模态浮层打开时收起所有菜单类浮层（reason=exclusive），菜单打开不反向关掉模态', () => {
    const menu = mk('menu')
    const dMenu = vi.fn()
    registerOverlay({ id: 'm', kind: 'menu', root: () => menu, onDismiss: dMenu })
    registerOverlay({ id: 'modal', kind: 'modal', root: () => null, dismissOnOutside: false, dismissOnEscape: false })
    expect(dMenu).toHaveBeenCalledTimes(1)
    expect(dMenu).toHaveBeenCalledWith('exclusive')
    expect(openOverlayIds()).toEqual(['modal'])

    const menu2 = mk('menu2')
    const dMenu2 = vi.fn()
    registerOverlay({ id: 'm2', kind: 'menu', root: () => menu2, onDismiss: dMenu2 })
    expect(dMenu2).not.toHaveBeenCalled()
    expect(openOverlayIds()).toContain('modal')
  })

  it('exclusive:false 的嵌套菜单不会被打开时挤掉父层', () => {
    const parent = mk('parent')
    const child = mk('child')
    const dParent = vi.fn()
    registerOverlay({ id: 'parent', kind: 'menu', root: () => parent, onDismiss: dParent })
    registerOverlay({ id: 'child', kind: 'menu', exclusive: false, root: () => child, onDismiss: vi.fn() })
    expect(dParent).not.toHaveBeenCalled()
    expect(openOverlayIds()).toEqual(['parent', 'child'])
  })

  it('同 id 再次登记 = 静默替换（不回调旧 onDismiss），旧 disposer 幂等且不会误删新登记', () => {
    const root = mk('same')
    const first = vi.fn()
    const second = vi.fn()
    const disposeFirst = registerOverlay({ id: 'same', kind: 'menu', root: () => root, onDismiss: first })
    registerOverlay({ id: 'same', kind: 'menu', root: () => root, onDismiss: second })
    expect(first).not.toHaveBeenCalled()
    disposeFirst()
    expect(openOverlayIds()).toEqual(['same'])
    pointerdown(document.body)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })

  it('dispose 幂等 + 关闭后外部点击不再回调', () => {
    const root = mk('m')
    const onDismiss = vi.fn()
    const dispose = registerOverlay({ id: 'm', kind: 'menu', root: () => root, onDismiss })
    dispose()
    dispose()
    expect(openOverlayIds()).toEqual([])
    pointerdown(document.body)
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('dismissOnOutside:false / dismissOnEscape:false 可单独关掉对应路径', () => {
    const root = mk('sticky')
    const onDismiss = vi.fn()
    registerOverlay({ id: 'sticky', kind: 'menu', root: () => root, dismissOnOutside: false, dismissOnEscape: false, onDismiss })
    pointerdown(document.body)
    contextmenu(document.body)
    esc()
    expect(onDismiss).not.toHaveBeenCalled()
    expect(openOverlayIds()).toEqual(['sticky'])
  })

  it('closeAllOverlays：整屏切换时全部关闭并带同一 reason', () => {
    const reasons: OverlayDismissReason[] = []
    registerOverlay({ id: 'x', kind: 'menu', exclusive: false, root: () => null, onDismiss: (r) => reasons.push(r) })
    registerOverlay({ id: 'y', kind: 'modal', root: () => null, onDismiss: (r) => reasons.push(r) })
    closeAllOverlays()
    expect(reasons).toEqual(['close', 'close'])
    expect(openOverlayIds()).toEqual([])
  })

  it('useOverlayDismiss：ref 变 true 即登记（同步），外点回调 onDismiss；scope 销毁自动注销', () => {
    const root = mk('vue-menu')
    const open: Ref<boolean> = ref(false)
    const onDismiss = vi.fn((_reason: OverlayDismissReason) => { open.value = false })
    const scope = effectScope()
    scope.run(() => {
      useOverlayDismiss({
        id: 'vue-menu',
        kind: 'menu',
        active: () => open.value,
        root: () => root,
        onDismiss,
      })
    })
    expect(openOverlayIds()).toEqual([])
    open.value = true
    expect(openOverlayIds(), '同一调用栈内登记，无下一拍空窗').toEqual(['vue-menu'])
    pointerdown(document.body)
    expect(onDismiss).toHaveBeenCalledWith('outside')
    expect(open.value).toBe(false)
    expect(openOverlayIds()).toEqual([])
    // scope 销毁时打开中的浮层也会注销
    open.value = true
    expect(openOverlayIds()).toEqual(['vue-menu'])
    scope.stop()
    expect(openOverlayIds()).toEqual([])
  })
})
