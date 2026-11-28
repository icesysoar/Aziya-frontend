/**
 * dev-env-store.ts — Node 侧「开发环境」选择读取器（前端注册表 dev-env.ts 的盘上镜像）
 * ============================================================================
 * 执行链（run_python / /api/exec/python / bash 工具）跑在 mock 后端 Node 进程里，
 * 读不到浏览器 localStorage —— 统一读盘上镜像 .aziya/user-settings.json 的
 * `openaziya.devEnv` 键（settings-store 的「localStorage 键无损镜像」：值是原字符串）。
 *
 * ⚠️ 本文件**只允许被动态 import**（工具 execute 内 / 路由内）：它要拿
 * USER_SETTINGS_FILE（node:fs 域），静态进前端可达图会让 vite build 失败
 * —— 与 executors/index.ts 头注「node 内建一律 execute 内动态 import」同一条纪律。
 * 无文档 / 坏 JSON / 缺字段 → 返回空对象（跟随系统），零行为变化，绝不抛错阻断执行。
 * ============================================================================
 */

export interface DevEnvSelection {
  /** 生效 Python 解释器路径；空串 = 跟随系统（PATH 兜底） */
  pythonPath: string
  /** 生效 Node.js 可执行路径；空串 = 跟随系统 */
  nodePath: string
}

/** 解析口径唯一实现（纯函数）：坏 JSON / 缺字段一律归空（跟随系统），不抛错 */
export function parseDevEnvDoc(raw: string | undefined | null): DevEnvSelection {
  if (!raw) return { pythonPath: '', nodePath: '' }
  try {
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object') return { pythonPath: '', nodePath: '' }
    return {
      pythonPath: typeof obj.pythonPath === 'string' ? obj.pythonPath.trim() : '',
      nodePath: typeof obj.nodePath === 'string' ? obj.nodePath.trim() : '',
    }
  } catch {
    return { pythonPath: '', nodePath: '' }
  }
}

/** 异步全量读（工具 execute 内用）：读盘上镜像 → 解析；任何一步失败 = 跟随系统 */
export async function readDevEnvSelection(): Promise<DevEnvSelection> {
  try {
    const { USER_SETTINGS_FILE } = await import('./core-runtime-data.ts')
    const { loadUserSettings } = await import('./core-settings-store.ts')
    return parseDevEnvDoc(loadUserSettings(USER_SETTINGS_FILE)['openaziya.devEnv'])
  } catch {
    return { pythonPath: '', nodePath: '' }
  }
}
