/**
 * settings-focus.ts — 「打开设置并落到某一页 / 某一位助手」的唯一通道
 * ============================================================================
 * 设置窗是**独立窗口**（Electron 里是另一扇 BrowserWindow，还可能提前预热过）：
 * 主窗里改一个 ref 传不过去，所以落点写成两件事 —— localStorage 存一份（跨窗口读得着，
 * `storage` 事件会叫醒已开着的设置窗）+ 窗口内自定义事件（同窗的 in-app 设置回合同步切页）。
 * 不消费、不删除：两个读者（设置弹层切分类 / 助手面板选人）各读各的，按时间戳过期。
 */

export const SETTINGS_FOCUS_KEY = 'aziya-settings-focus'
export const SETTINGS_FOCUS_EVENT = 'openaziya:settings-focus'

export interface SettingsFocus {
  category: string
  agentId: string
  at: number
}

export function writeSettingsFocus(category: string, agentId = ''): void {
  const focus: SettingsFocus = { category: String(category || ''), agentId: String(agentId || ''), at: Date.now() }
  try {
    localStorage.setItem(SETTINGS_FOCUS_KEY, JSON.stringify(focus))
  } catch { /* 存不进去也要让同窗那一路照常切页 */ }
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_FOCUS_EVENT, { detail: focus }))
  } catch { /* 非浏览器环境（单测 node） */ }
}

/** 只认一分钟内的落点：设置窗晚开一会儿仍有效，隔天开机不会被一张旧纸条带偏 */
export function readSettingsFocus(maxAgeMs = 60_000): SettingsFocus | null {
  try {
    const raw = localStorage.getItem(SETTINGS_FOCUS_KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<SettingsFocus>
    if (!d || typeof d !== 'object') return null
    const at = Number(d.at || 0)
    if (!at || Date.now() - at > maxAgeMs) return null
    return { category: String(d.category || ''), agentId: String(d.agentId || ''), at }
  } catch {
    return null
  }
}
