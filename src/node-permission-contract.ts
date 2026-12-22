/* node-permission-contract.ts —— 节点包权限的唯一出处（manifest.permissions 白名单 + 运行时判定）。
 * 壳在能力开口处（后端 context.fetchJson / context.settings.read、前端 ctx.readFileText）调用 requireShellPermission：
 * 未在 manifest.permissions 登记的权限 100% 拦下（抛错，不静默降级）；静态闸 CN-01/CN-02 在装载前先用同一份名字判红。 */
export interface ShellPermissionSpec {
  name: string
  note: string
}

export const SHELL_PERMISSION_CATALOG: readonly ShellPermissionSpec[] = [
  { name: 'network.fetch', note: '联网：后端 context.fetchJson（静态闸 CN-01 拦代码里的 fetch）' },
  { name: 'files.read', note: '读取用户文件文本：前端 ctx.readFileText（静态闸 CN-02）' },
  { name: 'settings.read', note: '读用户设置：后端 context.settings.read' },
  { name: 'workspace.read', note: '工作区读取声明（预留，登记用）' },
] as const

export type ShellPermissionName = (typeof SHELL_PERMISSION_CATALOG)[number]['name']

export function shellPermissionNames(): string[] {
  return SHELL_PERMISSION_CATALOG.map((p) => p.name)
}

type PermissionSource = string[] | { permissions?: unknown } | null | undefined

function permissionListOf(source: PermissionSource): string[] {
  if (Array.isArray(source)) return source.map(String)
  if (source && typeof source === 'object' && Array.isArray(source.permissions)) return source.permissions.map(String)
  return []
}

export function hasShellPermission(source: PermissionSource, permission: string): boolean {
  return permissionListOf(source).includes(String(permission))
}

/** 缺权限直接抛错（fail-closed）：action 是中文动作短语，例如「联网」「读用户文件」 */
export function requireShellPermission(source: PermissionSource, permission: string, action: string): void {
  if (!hasShellPermission(source, permission)) {
    throw new Error(`未在 manifest.permissions 登记 ${permission}，禁止${action}`)
  }
}
