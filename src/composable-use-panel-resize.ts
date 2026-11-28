// ============================================================================
// composables/use-panel-resize.ts — 面板宽度拖拽的**唯一实现**（公共包，R155）
// ============================================================================
// 病根（治理循环 R155 切片）：同一件事写过三遍 —— SidePanel（mouse 事件）、
// SettingsModal 导航（pointer 事件）、已退役的 WorkflowLibraryPanel。三份的上下限、
// 容错、落盘时机各不一样，改一处漏两处。收编后宿主只递参数：
//   · 存储键 / 上下限 / 缺省宽 / 方向符号（右栏把手在左缘 ⇒ 位移取反）；
//   · 事件族统一 **pointer + setPointerCapture**（与 ComfyUI 小地图交互同族，
//     鼠标/触摸同路；出界拖拽不丢）；
//   · 存储读写失败**出声**（console.warn），不静默吞 —— 静默 catch 是冻结账上的债。
// 卸载即解绑（onBeforeUnmount）：拖到一半被卸载不留 document 上的幽灵监听。
// ============================================================================
import { onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'
export interface PanelResizeOptions {
  /** 宽度记忆的存储键（各面板一份，互不覆盖） */
  storageKey: string
  min: number
  max: number
  defaultWidth: number
  /** 位移符号：把手在右缘（左栏）= +1；在左缘（右栏）= -1 */
  sign?: 1 | -1
}

export interface PanelResize {
  width: Ref<number>
  resizing: Ref<boolean>
  /** 挂把手的 pointerdown */
  start: (e: PointerEvent) => void
  /** 立即结束拖拽并解绑（卸载时自动调） */
  stop: () => void
}

export function usePanelResize(o: PanelResizeOptions): PanelResize {
  const clamp = (v: number): number => Math.max(o.min, Math.min(o.max, Number.isFinite(v) ? v : o.defaultWidth))

  function read(): number {
    try {
      const w = parseInt(localStorage.getItem(o.storageKey) || '', 10)
      if (!Number.isNaN(w)) return clamp(w)
    } catch (e) {
      console.warn('[panel-resize] 宽度读不出来，用缺省值', o.storageKey, e)
    }
    return clamp(o.defaultWidth)
  }

  const width = ref(read())
  const resizing = ref(false)
  let detach: (() => void) | null = null

  function stop(): void {
    if (!detach) return
    detach()
    detach = null
    resizing.value = false
  }

  function start(e: PointerEvent): void {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    stop()
    resizing.value = true
    const el = (e.currentTarget as Element | null) || null
    try {
      if (el && el.setPointerCapture) el.setPointerCapture(e.pointerId)
    } catch (err) {
      console.warn('[panel-resize] 指针捕获失败（拖拽仍可用，只是出界即停）', o.storageKey, err)
    }
    const startX = e.clientX
    const startW = width.value
    const sign = o.sign ?? 1
    const onMove = (ev: PointerEvent): void => { width.value = clamp(startW + sign * (ev.clientX - startX)) }
    const onUp = (ev: PointerEvent): void => {
      stop()
      try {
        localStorage.setItem(o.storageKey, String(width.value))
      } catch (err) {
        console.warn('[panel-resize] 宽度没能保存（存储被禁？）', o.storageKey, err)
      }
      try {
        if (el && el.hasPointerCapture && el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId)
      } catch (err) {
        console.warn('[panel-resize] 指针释放失败', o.storageKey, err)
      }
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
    detach = () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
    }
  }

  onBeforeUnmount(stop)

  return { width, resizing, start, stop }
}