import { defineStore } from 'pinia'
import { ref } from 'vue'
// 用户 2026-11-02：「把所有的提示都添加到日志里面去」。
// 这一条是**唯一**的提示写口 —— 110 处调用点一字不动，日志那一侧自动全收到。
import { logNotice } from './core-execution-status.ts'
export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: number
  type: ToastType
  message: string
  duration: number
}

let nextId = 0

export const useToastStore = defineStore('toast', () => {
  const toasts = ref<Toast[]>([])

  function showToast(type: ToastType, message: string, duration = 4000): number {
    // 2026-11-15 用户裁定：右上角弹窗不再单独渲染，提示统一由日志管理 ——
    // 这里仍保留 toast 队列（大量调用点与既有单测依赖它），但界面只读日志：
    // 顶栏胶囊显示最新一条，点开就是日志页的全部记录。
    logNotice(type, message, duration)
    const id = ++nextId
    const toast: Toast = { id, type, message, duration }
    toasts.value.push(toast)

    if (duration > 0) {
      setTimeout(() => {
        removeToast(id)
      }, duration)
    }
    return id
  }

  function removeToast(id: number) {
    const idx = toasts.value.findIndex((t) => t.id === id)
    if (idx !== -1) toasts.value.splice(idx, 1)
  }

  return { toasts, showToast, removeToast }
})
