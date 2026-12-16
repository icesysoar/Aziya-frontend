import { ref } from 'vue'
import { openAuxPanel, closeAuxPanel } from './core-app-aux.ts'
/**
 * 「管理仓库」那一扇的开合位（模块级单例，与 app-confirm.ts 同一族做法）：谁都能开，App.vue 一处挂。
 * 不走 window 事件（事件名是隐式契约，派发方与监听方各写一遍早晚会漂），也不塞进 kb-store
 * （这一屏管的是清单与路径，不是"知识库数据"，别让那块板多一个它不关心的读数）。
 *
 * **参照物那一扇是独立窗口**（点「Manage vaults...」换到一扇自己的窗），所以这里只有三条呈现路径：
 *  · 桌面壳 —— 开主进程那颗独立窗（同一份包指 `#/vaults` ⇒ UI 与主窗同源；关掉只 hide 不销毁 ⇒ 再点是秒开）；
 *  · 浏览器 / dev —— 没有主进程可问，退回本窗整页接管（不假装弹出了新窗）；
 *  · 那颗窗自己 —— 加载时 hash 就是 `#/vaults`，一上来就是开着的，关闭 = 请主进程把它藏起来。
 */
export const vaultsOpen = ref(false)

/** 这一扇窗自己是不是那颗独立的「仓库」窗（hash 段与主进程那颗窗共用，别在两处各写字面量）。
 *  ⚠ 只在本模块内用：外面没有消费者（死导出盘点 2026-10-30），所以**不再对外 export**；
 *    主进程那颗窗的 hash 段仍以字符串在同一处注释里对齐，别改一头不改另一头。 */
const VAULTS_HASH = 'vaults'
/** 这一扇窗自己是不是那颗独立的「仓库」窗（hash 段与主进程那颗窗共用，别在两处各写字面量）。
 *  ⚠ **必须是函数而不是顶层求值**：顶层读 `window.location` 会让任何在 node 环境（没有 jsdom）
 *  里 import 到这一支的锁当场整块崩 —— 2026-10-15 实测 6 个 kb- 套件死于 `window is not defined`，
 *  而那 6 块板跟仓库窗毫无关系（同一个教训：模块顶层不许读活页）。 */
export function vaultsIsPopout(): boolean {
  return typeof window !== 'undefined' && new RegExp(`^#\\/${VAULTS_HASH}(\\?|$)`).test(window.location.hash)
}

type ShellWindow = { closeVaultsWindow?: () => Promise<unknown> }
const shell = (): ShellWindow => (window as unknown as { electron?: ShellWindow }).electron || {}

export function openVaultManager(): void {
  /**
   * 2026-11-12 用户裁定：不再开独立辅助窗，改在主窗内那层全屏浮窗里切到「仓库」页
   * （工作流留在背后，关闭即回；也不再因为副窗启动而把 wf-tabs 覆盖掉）。
   * 独立窗那条 hash（#/vaults）仍可被外部直达；主窗入口不再走 IPC。
   */
  openAuxPanel('vaults' as Parameters<typeof openAuxPanel>[0])
}

export function closeVaultManager(): void {
  if (vaultsIsPopout()) {
    // 那颗窗的关闭 = 藏起来（销毁等于下次要重新加载，那正是要避免的）；问不动就自己关。
    if (shell().closeVaultsWindow) { void shell().closeVaultsWindow!(); return }
    window.close()
    return
  }
  closeAuxPanel()
}

/** 独立那颗窗一上来就该是开着的（主进程加载的是 `#/vaults`，没有别的人会来置这个位）。
 *  由 App.vue 在启动时调用一次 —— 放在模块顶层就是上面那句「不许读活页」的反例。 */
export function initVaultsPopout(): void {
  if (vaultsIsPopout()) vaultsOpen.value = true
}
