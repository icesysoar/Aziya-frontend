/**
 * use-on-screen.ts — 「这块板到底看不看得见」的唯一判据。
 *
 * 方案 B 之后同一板块常有两份实例：画布那份被 v-show 隐藏（NodeEditorShell.vue:204
 * 不卸载），dock 那份在切走的 tab 里被摘出文档（dockview 只摘 DOM、不销毁实例）。
 * 两者在 Vue 里都等于"可见"——watcher、定时器、重渲染照跑，于是后台一直在做没人看的活。
 * 三种"看不见"合并成一个判据：无布局盒 / 脱离文档 / 滚出视口（IntersectionObserver），
 * 加上窗口最小化（document.hidden）。各板不许再自己写 getBoundingClientRect 判可见。
 */
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
/**
 * 元素在不在屏上。元素未挂或环境没有 IO 时按"在"处理 —— 宁可多跑一次，不漏一次
 * （漏一次的后果是面板永远不刷新，属于 §1.6 的"把没读到说成没有"）。
 * ⚠ 模块内部件：对外只走下面那颗 `useBoardVisible()`（死导出盘点 2026-10-30 数过，
 *   没有任何一块板直接要裸的 IO 判据 —— 有第二颗消费者再放开）。
 */
function useOnScreen(el: Ref<HTMLElement | null>, rootMargin = '200px'): Ref<boolean> {
  const onScreen = ref(true)
  let io: IntersectionObserver | null = null
  const attach = (node: HTMLElement | null): void => {
    if (io) { io.disconnect(); io = null }
    if (!node || typeof IntersectionObserver === 'undefined') { onScreen.value = true; return }
    io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1]
      if (last) onScreen.value = last.isIntersecting
    }, { rootMargin })
    io.observe(node)
  }
  onMounted(() => attach(el.value))
  watch(el, (node) => attach(node), { flush: 'post' })
  onBeforeUnmount(() => { if (io) { io.disconnect(); io = null } })
  return onScreen
}

/** 窗口在不在前台（最小化 / 切到别的应用 ⇒ false）。同 `useOnScreen`：只对内，对外走 `useBoardVisible()` */
function useDocVisible(): Ref<boolean> {
  const visible = ref(typeof document === 'undefined' ? true : !document.hidden)
  const sync = (): void => { visible.value = !document.hidden }
  onMounted(() => { document.addEventListener('visibilitychange', sync); sync() })
  onBeforeUnmount(() => { document.removeEventListener('visibilitychange', sync) })
  return visible
}

/**
 * 本组件这块板可不可见 = 根元素在屏上 ∧ 窗口在前台。
 * 取组件根元素而不是要求每个板加 ref：模板根是元素就成立；多根/条件根取到非元素时
 * 退化为"总可见"（不省电，但绝不误判成隐藏而停掉一个真在看的板）。
 */
export function useBoardVisible(rootMargin = '200px'): Ref<boolean> {
  const inst = getCurrentInstance()
  const el = ref<HTMLElement | null>(null)
  onMounted(() => {
    const node: unknown = inst?.proxy ? (inst.proxy as { $el?: unknown }).$el : null
    el.value = node instanceof HTMLElement ? node : null
  })
  const onScreen = useOnScreen(el, rootMargin)
  const docVisible = useDocVisible()
  return computed(() => onScreen.value && docVisible.value)
}

export interface VisiblePollOptions {
  /** 可见性来源（`useBoardVisible()`） */
  visible: Ref<boolean>
  /** 间隔毫秒；给函数则每轮重读（档位可变的轮询用） */
  every: number | (() => number)
  /** 一轮要做的活 */
  run: () => void | Promise<void>
  /** 挂载时先跑一轮（默认 true，与各板原有"onMounted 先拉一次再上表"一致） */
  immediate?: boolean
}

/**
 * 可见才跑的定时表：不可见即清表；从不可见回到可见先补一次再上表（所以"看不见"期间
 * 不会漏掉读数，只是不再空转）。档位变化按新值重建；同档不重建。
 */
export function useVisiblePoll(opts: VisiblePollOptions): void {
  const { visible, every, run } = opts
  let timer: ReturnType<typeof setInterval> | null = null
  let timerMs = 0
  let wasVisible = true
  const intervalOf = (): number => {
    const ms = typeof every === 'function' ? every() : every
    return Number.isFinite(ms) && ms > 0 ? ms : 0
  }
  const stop = (): void => {
    if (timer) { clearInterval(timer); timer = null }
    timerMs = 0
  }
  const start = (): void => {
    const ms = intervalOf()
    if (timer && timerMs === ms) return
    stop()
    if (!ms) return
    timerMs = ms
    timer = setInterval(() => { void run() }, ms)
  }
  const reconcile = (): void => {
    if (visible.value) {
      if (!wasVisible) void run()
      start()
    } else stop()
    wasVisible = visible.value
  }
  onMounted(() => { if (opts.immediate !== false) void run(); reconcile() })
  watch([visible, () => intervalOf()], reconcile, { flush: 'post' })
  onBeforeUnmount(stop)
}
