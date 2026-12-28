/* node-permission-contract.ts —— 节点包权限的唯一出处（manifest.permissions 白名单 + 运行时判定）。
 * 壳在能力开口处（后端 context.fetchJson / context.settings.read、前端 ctx.readFileText）调用 requireShellPermission：
 * 未在 manifest.permissions 登记的权限 100% 拦下（抛错，不静默降级）；静态闸 CN-01/CN-02 在装载前先用同一份名字判红。 */
export interface ShellPermissionSpec {
  name: string
  note: string
}

export const SHELL_PERMISSION_CATALOG: readonly ShellPermissionSpec[] = [
  { name: 'network.fetch', note: '联网：后端 context.fetchJson（静态闸 CN-01 拦代码里的 fetch）' },
  { name: 'network.stream', note: '流式联网：后端 context.fetchStream（与 network.fetch 独立，静态闸 CN-01 拦代码里的 fetch）' },
  { name: 'files.read', note: '读取用户文件文本/图片：前端 ctx.readFileText/readFileDataUrl（静态闸 CN-02）' },
  { name: 'files.write', note: '写出结果文件：前端 ctx.files.writeText（静态闸 CN-03；绝对路径/普通文件/≤20MB）' },
  { name: 'settings.read', note: '读用户设置：后端 context.settings.read' },
  { name: 'workspace.read', note: '工作区只读：后端 context.workspace.listFiles/readFile/gitStatus' },
  { name: 'workspace.exec', note: '高风险：后端 context.workspace.runCommand 受控终端（须单独登记，默认不授予）' },
  { name: 'engine.run', note: '高风险：后端 context.engine.run 触发工作流运行（须单独登记）' },
  { name: 'engine.read', note: '只读：后端 context.engine.capabilities/state 查询工作流与运行结果' },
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
