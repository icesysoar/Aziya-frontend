/**
 * bridge-platforms.ts — 平台 tab 的**顺序与措辞**一处（面板与设置区块共读；）
 * ============================================================================
 * 照 IcesyAgent `utils/bridge-platforms.ts` 的表：tab 顺序 10..60、设置里的顺序单列一格，
 * WhatsApp 进 tab 但 `settingsEnabled:false`（那份项目里它的设置项就是隐藏的，
 * 面板里只是个占位 tab —— 照抄这个事实，别替它编一个设置表单）。
 * 能不能连**完全不看这张表**：那是后端 `/api/bridge/platforms` 的 implemented/enabled/凭据现算。
 */

export interface PlatformDescriptor {
  id: string
  label: string
  /** 面板 tab 的次序（参照物同值） */
  panelOrder: number
  /** 设置里那一排的次序（参照物同值；与面板不同序） */
  settingsOrder: number
  settingsEnabled: boolean
}

const PLATFORM_DESCRIPTORS: readonly PlatformDescriptor[] = [
  { id: 'feishu', label: '飞书', panelOrder: 10, settingsOrder: 30, settingsEnabled: true },
  { id: 'dingtalk', label: '钉钉', panelOrder: 20, settingsOrder: 40, settingsEnabled: true },
  { id: 'telegram', label: 'Telegram', panelOrder: 30, settingsOrder: 20, settingsEnabled: true },
  { id: 'whatsapp', label: 'WhatsApp', panelOrder: 40, settingsOrder: 99, settingsEnabled: false },
  { id: 'qq', label: 'QQ', panelOrder: 50, settingsOrder: 50, settingsEnabled: true },
  { id: 'wechat', label: '微信', panelOrder: 60, settingsOrder: 10, settingsEnabled: true },
]

export const PANEL_PLATFORMS: readonly PlatformDescriptor[] = [...PLATFORM_DESCRIPTORS].sort((a, b) => a.panelOrder - b.panelOrder)
export const SETTINGS_PLATFORMS: readonly PlatformDescriptor[] = PLATFORM_DESCRIPTORS
  .filter((p) => p.settingsEnabled)
  .sort((a, b) => a.settingsOrder - b.settingsOrder)

export function platformLabel(id: string, fallback = ''): string {
  return PLATFORM_DESCRIPTORS.find((p) => p.id === id)?.label || fallback || id
}
