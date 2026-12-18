/**
 * core-settings-live.ts — 「设置改了当场生效」的会话内同步（2026-12-18）
 * ============================================================================
 * 病根：SettingsModal 保存写 localStorage + 派发 SETTINGS_SAVED_EVENT，但画布
 * node-canvas-panel 只在 setup 里 loadSettings() 一次 ⇒ 两份副本从此各走各的，
 * 改 Show Ring / 网格 / 滚轮行为后当前会话不生效，要重开壳才对。
 *
 * 修法：面板/水合已在同一条总线上派发，画布订阅它、收到就重新 loadSettings()
 * 覆盖本地 ref（ref 更新 → Vue 重渲染 → 所有读 settings.value.* 的 props 当场跟着变）。
 *
 * 判据单点：事件名只在这里定义一次；派发侧（SettingsModal / core-user-settings）
 * 与订阅侧（CanvasPanel）共读这一枚常量，避免两边字符串漂移。
 */
export const SETTINGS_SAVED_EVENT = 'alpha-settings-saved'

/**
 * 把一次最新 load 的结果写回 holder.value。load 抛错就让旧值原地不动（不半途清空）。
 * 返回写回后的值，便于调用方/测试断言。
 */
export function refreshSettingsInto<T>(holder: { value: T }, load: () => T): T {
    const next = load()
    holder.value = next
    return next
}

/**
 * 订阅设置保存总线；每次事件重读一次 load()，退订函数原样返回。
 * bus 缺省用 window（浏览器）；传入 mock bus 便于无 DOM 单测。
 * 无事件目标（SSR/Node）时返回 no-op 退订，不抛。
 */
export function subscribeSettingsSaved<T>(
    holder: { value: T },
    load: () => T,
    bus?: { addEventListener: (t: string, h: () => void) => void; removeEventListener: (t: string, h: () => void) => void },
): () => void {
    const target = bus ?? (typeof window !== 'undefined' ? window : null)
    if (!target || typeof target.addEventListener !== 'function') return () => {}
    const handler = () => { refreshSettingsInto(holder, load) }
    target.addEventListener(SETTINGS_SAVED_EVENT, handler)
    return () => target.removeEventListener(SETTINGS_SAVED_EVENT, handler)
}
