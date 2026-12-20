import { nativeImage } from 'electron'
import type { BrowserWindow } from 'electron'
import { appIconPath } from './core-app-icon.ts'

/**
 * 非 Windows 平台（尤其是 Linux）的无边框窗口仅靠构造参数 `icon` 不会把图标写入 `_NET_WM_ICON`，
 * 必须在创建后显式 `setIcon()`；Windows 仍沿用 ico 构造参数即可。
 */
export function applyWindowIcon(win: BrowserWindow, baseDir: string): void {
  if (process.platform !== 'linux') return
  const icon = nativeImage.createFromPath(appIconPath(baseDir))
  if (!icon.isEmpty()) win.setIcon(icon)
}
