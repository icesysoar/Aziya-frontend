// @vitest-environment jsdom
/**
 * responsive-touch-guard.test.ts — 批次 4（触控命中 / 长按替代右键 / hover 降级）守卫。
 * 行为面：统一长按委托在真实 DOM 事件上可触发、可取消、可卸载，桌面鼠标不误触。
 * 接线面：44px 命中令牌与 TOUCH_TARGET 同源；触控样式全部在媒体分支内，桌面外观零改动。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { TOUCH_TARGET } from './core-responsive.ts'
import { LONG_PRESS_MS, LONG_PRESS_MOVE_TOLERANCE, installLongPressContextMenu } from './core-long-press.ts'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

function pointer(
  type: string,
  target: EventTarget,
  opts: { pointerType?: string; x?: number; y?: number; button?: number; isPrimary?: boolean } = {},
): MouseEvent {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: opts.x ?? 30,
    clientY: opts.y ?? 40,
    button: opts.button ?? 0,
  })
  Object.defineProperty(e, 'pointerType', { value: opts.pointerType ?? 'touch' })
  Object.defineProperty(e, 'isPrimary', { value: opts.isPrimary ?? true })
  target.dispatchEvent(e)
  return e
}

describe('批次 4 · 统一长按委托行为', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('触屏按住 500ms 在原触点合成 contextmenu，并压掉系统原生菜单', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const menus: MouseEvent[] = []
    host.addEventListener('contextmenu', (e) => menus.push(e as MouseEvent))
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host, { x: 111, y: 222 })
      vi.advanceTimersByTime(LONG_PRESS_MS - 1)
      expect(menus.length).toBe(0)
      vi.advanceTimersByTime(1)
      expect(menus.length).toBe(1)
      expect(menus[0].clientX).toBe(111)
      expect(menus[0].clientY).toBe(222)
      expect(menus[0].defaultPrevented).toBe(true)
    } finally {
      dispose()
      host.remove()
    }
  })

  it('桌面鼠标长按不触发', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let count = 0
    host.addEventListener('contextmenu', () => { count++ })
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host, { pointerType: 'mouse' })
      vi.advanceTimersByTime(LONG_PRESS_MS * 2)
      expect(count).toBe(0)
    } finally {
      dispose()
      host.remove()
    }
  })

  it('滑动超过容差或提前抬手都取消；滚动也取消', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let count = 0
    host.addEventListener('contextmenu', () => { count++ })
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host)
      pointer('pointermove', host, { x: 30 + LONG_PRESS_MOVE_TOLERANCE + 1 })
      vi.advanceTimersByTime(LONG_PRESS_MS)
      expect(count).toBe(0)

      pointer('pointerdown', host)
      host.dispatchEvent(new Event('scroll', { bubbles: true }))
      vi.advanceTimersByTime(LONG_PRESS_MS)
      expect(count).toBe(0)

      pointer('pointerdown', host)
      vi.advanceTimersByTime(LONG_PRESS_MS - 10)
      pointer('pointerup', host)
      vi.advanceTimersByTime(100)
      expect(count).toBe(0)
    } finally {
      dispose()
      host.remove()
    }
  })

  it('输入控件与显式排除区不触发长按', () => {
    const input = document.createElement('input')
    const noop = document.createElement('div')
    noop.setAttribute('data-no-long-press', '')
    document.body.append(input, noop)
    let count = 0
    const listener = () => { count++ }
    input.addEventListener('contextmenu', listener)
    noop.addEventListener('contextmenu', listener)
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', input)
      vi.advanceTimersByTime(LONG_PRESS_MS)
      pointer('pointerdown', noop)
      vi.advanceTimersByTime(LONG_PRESS_MS)
      expect(count).toBe(0)
    } finally {
      dispose()
      input.remove()
      noop.remove()
    }
  })

  it('长按后紧随的 click 被吞掉，下一次正常点击不受影响', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let clicks = 0
    host.addEventListener('click', () => { clicks++ })
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host)
      vi.advanceTimersByTime(LONG_PRESS_MS)
      const after = new MouseEvent('click', { bubbles: true, cancelable: true })
      host.dispatchEvent(after)
      expect(after.defaultPrevented).toBe(true)
      expect(clicks).toBe(0)
      const legit = new MouseEvent('click', { bubbles: true, cancelable: true })
      host.dispatchEvent(legit)
      expect(legit.defaultPrevented).toBe(false)
      expect(clicks).toBe(1)
    } finally {
      dispose()
      host.remove()
    }
  })

  it('原生右键到来时撤掉待触发长按，不弹双重菜单', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let count = 0
    host.addEventListener('contextmenu', () => { count++ })
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host)
      host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      vi.advanceTimersByTime(LONG_PRESS_MS)
      expect(count).toBe(1)
    } finally {
      dispose()
      host.remove()
    }
  })

  it('触屏长按后紧随的原生 contextmenu 被压掉，不弹系统菜单', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let count = 0
    host.addEventListener('contextmenu', () => { count++ })
    const dispose = installLongPressContextMenu(document)
    try {
      pointer('pointerdown', host)
      vi.advanceTimersByTime(LONG_PRESS_MS)
      const native = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      host.dispatchEvent(native)
      expect(native.defaultPrevented).toBe(true)
      expect(count).toBe(1) // 只跑了合成菜单那一次，未重复打开
    } finally {
      dispose()
      host.remove()
    }
  })

  it('卸载后不再监听', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let count = 0
    host.addEventListener('contextmenu', () => { count++ })
    const dispose = installLongPressContextMenu(document)
    dispose()
    pointer('pointerdown', host)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(count).toBe(0)
    host.remove()
  })
})

describe('批次 4 · 44px 命中与 hover 降级接线', () => {
  it('CSS 命中令牌与 TOUCH_TARGET 单一出处一致', () => {
    const tokens = read('src/node-alpha-design-tokens.css')
    expect(tokens).toContain(`--an-touch-target: ${TOUCH_TARGET}px;`)
  })

  it('触控样式全部落在媒体分支内，桌面档零规则', () => {
    const css = read('src/ui-responsive-touch.css')
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const stripped = noComments.replace(/@media[^{]+\{/g, '{')
    // 顶层除 @media 块外不应有任何选择器规则
    let depth = 0
    for (const ch of stripped) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (depth === 0 && /[a-zA-Z]/.test(ch)) {
        throw new Error('ui-responsive-touch.css 出现媒体分支之外的顶层样式')
      }
    }
    expect(depth).toBe(0)
    expect(noComments).toContain('@media (max-width: 1023px), (pointer: coarse)')
    expect(noComments).toContain('@media (pointer: coarse), (hover: none)')
    expect(noComments).toContain('var(--an-touch-target)')
  })

  it('三处 hover-only 规则与停靠 44px 热区已接线，且启动入口安装了长按委托', () => {
    const css = read('src/ui-responsive-touch.css')
    expect(css).toContain('.node-editor-shell .alpha-lib__item-fav,')
    expect(css).toContain('.an-wb-msg--user .an-wb-msg__footer')
    expect(css).toContain('.dv-sash::after')
    const dock = read('src/core-app-dock-theme.css')
    expect(dock).toContain('left: -20px;')
    expect(dock).toContain('top: -20px;')
    const main = read('src/sys-main.ts')
    expect(main).toContain("import './ui-responsive-touch.css'")
    expect(main).toContain('installLongPressContextMenu(document)')
  })
})
