/**
 * core-long-press.ts — 触控长按替代右键（批次 4）。
 *
 * 统一委托一次安装，所有既有 `contextmenu` 菜单自动支持触屏长按：
 * 粗指针（touch / pen）按住 LONG_PRESS_MS 且位移不超过 LONG_PRESS_MOVE_TOLERANCE，
 * 在原触点合成一个 contextmenu 事件；桌面鼠标、滚动、文本选择、输入控件不触发。
 * 合成菜单之后紧随的那次 click 被吞掉，避免「既开菜单又点了条目」。
 */
export const LONG_PRESS_MS = 500
export const LONG_PRESS_MOVE_TOLERANCE = 10

const SYNTHESIZED = new WeakSet<Event>()
const IGNORE_SELECTOR = 'input, textarea, select, [contenteditable], [data-no-long-press]'

export interface LongPressOptions {
  duration?: number
  tolerance?: number
}

/** 安装长按委托；返回卸载函数（与宿主同生命周期，测试可反复装卸）。 */
export function installLongPressContextMenu(
  target: EventTarget = document,
  options: LongPressOptions = {},
): () => void {
  const duration = options.duration ?? LONG_PRESS_MS
  const tolerance = options.tolerance ?? LONG_PRESS_MOVE_TOLERANCE
  let timer: ReturnType<typeof setTimeout> | null = null
  let startX = 0
  let startY = 0
  let origin: Element | null = null
  let clickBlocker: ((e: Event) => void) | null = null
  let suppressNativeUntil = 0

  function cancelTimer() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    origin = null
  }
  function clearClickBlocker() {
    if (clickBlocker) {
      target.removeEventListener('click', clickBlocker, true)
      clickBlocker = null
    }
  }
  function onPointerDown(e: Event) {
    const pe = e as PointerEvent
    clearClickBlocker()
    if (pe.pointerType === 'mouse') suppressNativeUntil = 0
    if (pe.pointerType === 'mouse' || pe.isPrimary === false || pe.button !== 0) return
    const el = pe.target instanceof Element ? pe.target : null
    if (!el || el.closest(IGNORE_SELECTOR)) return
    cancelTimer()
    startX = pe.clientX
    startY = pe.clientY
    origin = el
    timer = setTimeout(() => {
      timer = null
      const node = origin
      origin = null
      if (!node) return
      const evt = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: startX,
        clientY: startY,
        button: 2,
        buttons: 2,
        view: pe.view ?? undefined,
      })
      SYNTHESIZED.add(evt)
      // 触屏浏览器会在长按时另发一次原生 contextmenu；短时间窗内一并压掉，避免弹出系统菜单
      suppressNativeUntil = Date.now() + 800
      clickBlocker = (ce: Event) => {
        ce.preventDefault()
        ce.stopPropagation()
        clearClickBlocker()
      }
      target.addEventListener('click', clickBlocker, true)
      node.dispatchEvent(evt)
    }, duration)
  }
  function onPointerMove(e: Event) {
    if (timer === null) return
    const pe = e as PointerEvent
    if (Math.hypot(pe.clientX - startX, pe.clientY - startY) > tolerance) cancelTimer()
  }
  function onPointerUp() {
    cancelTimer()
  }
  function onContextMenuCapture(e: Event) {
    if (SYNTHESIZED.has(e)) {
      // 触屏长按的语义就是打开应用自己的那一份菜单，压掉系统原生菜单。
      e.preventDefault()
      return
    }
    if (Date.now() < suppressNativeUntil) {
      // 浏览器在长按后补发的原生 contextmenu：既不弹系统菜单，也不让应用菜单开第二次。
      e.preventDefault()
      e.stopPropagation()
      return
    }
    // 原生右键已到：撤掉未触发的长按，避免双重菜单。
    cancelTimer()
  }
  function onScrollCapture() {
    cancelTimer()
  }

  target.addEventListener('pointerdown', onPointerDown)
  target.addEventListener('pointermove', onPointerMove)
  target.addEventListener('pointerup', onPointerUp)
  target.addEventListener('pointercancel', onPointerUp)
  target.addEventListener('contextmenu', onContextMenuCapture, true)
  target.addEventListener('scroll', onScrollCapture, true)

  return () => {
    cancelTimer()
    clearClickBlocker()
    target.removeEventListener('pointerdown', onPointerDown)
    target.removeEventListener('pointermove', onPointerMove)
    target.removeEventListener('pointerup', onPointerUp)
    target.removeEventListener('pointercancel', onPointerUp)
    target.removeEventListener('contextmenu', onContextMenuCapture, true)
    target.removeEventListener('scroll', onScrollCapture, true)
  }
}
