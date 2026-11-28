import { ref } from 'vue'
import type { AuxTab } from './sys-boot-entry.ts'
/**
 * 「设置 / 日志 / 仓库」三页在主窗内的合体浮窗（2026-11-12 用户裁定）。
 * ============================================================================
 * 此前它们是**独立辅助窗**（Electron 另开一颗渲染进程）：打开慢、且因为主窗与副窗共写
 * 盘上的 wf-tabs，副窗一启动就把主窗的工作流页签覆盖掉（用户报「打开设置后工作流没了」）。
 * 现在改成主窗内的一层全屏浮窗：工作流留在背后（不卸载、不重载），三页共用左侧页签栏，
 * 关闭即回。独立窗那几条 hash 分支仍保留给外部直达，但主窗里的入口不再走 IPC。
 *
 * 开合位放模块级单例（与 app-confirm / app-vaults 同一族做法）：顶栏、画布 ⚙、
 * 设置内部跳转、仓库入口都只调这里，不在各处各写一份 ref。
 */
export type AuxPanelTab = AuxTab

export const auxPanelOpen = ref(false)
export const auxPanelTab = ref<AuxPanelTab>('settings')
/** 打开设置时落在哪一页（如 LLM 节点「管理服务」→ modelService）；空串 = 弹窗缺省页 */
export const auxPanelCategory = ref('')

export function openAuxPanel(tab: AuxPanelTab, category = ''): void {
  auxPanelTab.value = tab
  if (tab === 'settings') auxPanelCategory.value = category
  auxPanelOpen.value = true
}

export function switchAuxPanel(tab: AuxPanelTab): void {
  auxPanelTab.value = tab
}

export function closeAuxPanel(): void {
  auxPanelOpen.value = false
}
