/**
 * userData 隔离判据（唯一一处）。
 * 根因：主进程此前无条件 app.setPath('userData', appData/AziyaShell)，传进来的隔离目录全被覆盖，
 * 副本与用户实例共用 Electron profile → 单例锁顶掉用户 8201（2026-12-17 血泪）。
 * 安全默认：没有显式绝对路径就回退默认路径，现网行为不变；显式值必须是路径形状且不指向默认目录。
 * 只被 Electron 主进程 import，不进渲染层，可安全用 node:path。
 */
import path from 'node:path'

/** 显式覆盖变量名；只在调试隔离副本时临时设置，用完即移除 */
export const USER_DATA_OVERRIDE_ENV = 'AZIYA_USER_DATA_DIR'

/** 默认 userData 的唯一拼法（= 现网 8201 用的那格） */
export function defaultUserDataDir(appData: string): string {
  return path.join(appData, 'AziyaShell')
}

/** Windows 盘符 / UNC 也算绝对路径：跨平台测试里 path.isAbsolute 对 'C:\x' 会返回 false */
function looksAbsolute(dir: string): boolean {
  return path.isAbsolute(dir) || /^[A-Za-z]:[\\/]/.test(dir) || /^\\\\/.test(dir)
}

export interface UserDataResolution {
  dir: string
  isolated: boolean
  reason: string
}

/** 与现网默认目录是否同一处（比较时忽略尾分隔符与大小写；Windows 路径不区分大小写） */
export function isDefaultUserDataDir(dir: string, appData: string): boolean {
  const norm = (p: string) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase()
  return norm(dir) === norm(defaultUserDataDir(appData))
}

/** 解析最终 userData：显式绝对路径才隔离，其余一律回退默认 */
export function resolveUserDataDir(
  env: Record<string, string | undefined>,
  appData: string,
): UserDataResolution {
  const fallback = defaultUserDataDir(appData)
  const raw = env[USER_DATA_OVERRIDE_ENV]
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { dir: fallback, isolated: false, reason: '默认' }
  }
  const dir = String(raw).trim()
  if (!looksAbsolute(dir)) {
    return { dir: fallback, isolated: false, reason: '相对路径拒绝，回退默认' }
  }
  if (isDefaultUserDataDir(dir, appData)) {
    return { dir: fallback, isolated: false, reason: '显式值等于默认目录，拒绝隔离' }
  }
  return { dir, isolated: true, reason: '显式隔离目录' }
}
