import path from 'node:path'

/** 窗口/任务栏应用图标文件名唯一判据：Windows 用 ico，其余平台用随包 PNG 图标集里最大那枚 */
export function appIconName(platform: NodeJS.Platform | string = process.platform): string {
  return platform === 'win32' ? 'app-icon.ico' : path.join('icons', '256x256.png')
}

/** 应用图标在 Electron 产物目录（dist-electron / app.asar）下的完整路径 */
export function appIconPath(baseDir: string, platform: NodeJS.Platform | string = process.platform): string {
  return path.join(baseDir, appIconName(platform))
}
