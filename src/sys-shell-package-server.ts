import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DATA_ROOT, PRIVATE_ROOT, PROJECT_ROOT, SETTINGS_ROOT, resolveUnder, envOf } from './core-runtime-data.ts'
import { checkShellPackageManifest } from './shell-package-manifest.ts'
import { checkPackageContract } from './shell-package-contract.ts'

export interface ShellServerPackageReport {
  root: string
  loaded: string[]
  failed: Array<{ slug: string; error: string }>
  ignored: string[]
  /** 契约闸挡下的包（与 failed 分开记：一个是"写坏了"，一个是"没按规则做"） */
  blocked: Array<{ slug: string; errors: string[] }>
}

export interface ShellServerContext {
  log: Pick<Console, 'info' | 'warn' | 'error'>
  paths: { dataRoot: string; privateRoot: string; packageRoot: string; appRoot: string }
  fetchJson: (url: string, options?: RequestInit) => Promise<unknown>
  readPackageFile: (relativePath: string) => Buffer
  readWorkspace: (relativePath: string) => string
  writeWorkspace: (relativePath: string, content: string) => void
  /** R3：包私有持久化。物理落点 `<隐私根>/package-data/<id>/`，删包时由壳整格删除。 */
  store: { read: (key: string) => unknown; write: (key: string, value: unknown) => void }
  /** 2026-12-06 壳补 #5：用户设置只读口（`<隐私根>/settings/<name>.json`），须在 manifest.permissions 登记 `settings.read`；取代各包自己 homedir() 拼 ~/.aziya/settings */
  settings: { read: (name: string) => unknown }
  signal: AbortSignal
}

type ShellExecutor = (inputs: Record<string, unknown>, context: ShellServerContext) => unknown | Promise<unknown>
/** 2026-12-06 壳补 #1：server.mjs 可选导出 invoke(route, body, context) —— 板经 ctx.invoke 进程内调它，不经 TCP */
export type ShellInvoker = (route: string, body: unknown, context: ShellServerContext) => unknown | Promise<unknown>

function manifestOf(dir: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return value && typeof value === 'object' ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

export async function loadShellPackageServers(root: string = process.env.AZIYA_NODE_PACKAGES_ROOT || path.join(PROJECT_ROOT, 'node-packages')): Promise<{ executors: Record<string, ShellExecutor>; executorRoots: Record<string, string>; invokers: Record<string, { invoke: ShellInvoker; root: string }>; report: ShellServerPackageReport }> {
  const report: ShellServerPackageReport = { root, loaded: [], failed: [], ignored: [], blocked: [] }
  const executors: Record<string, ShellExecutor> = {}
  const executorRoots: Record<string, string> = {}
  const invokers: Record<string, { invoke: ShellInvoker; root: string }> = {}
  if (!root || !fs.existsSync(root)) return { executors, executorRoots, invokers, report }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue
    const dir = path.join(root, entry.name)
    const manifestFile = path.join(dir, 'package.json')
    if (!fs.existsSync(manifestFile)) {
      report.ignored.push(entry.name)
      continue
    }
    const manifest = manifestOf(dir)
    if (!manifest) {
      report.failed.push({ slug: entry.name, error: 'package.json 不是合法 JSON' })
      continue
    }
    if (manifest.specVersion !== 2) {
      report.ignored.push(entry.name)
      continue
    }
    const manifestErrors = checkShellPackageManifest(manifest)
    if (manifestErrors.length || manifest.id !== entry.name) {
      report.failed.push({ slug: entry.name, error: manifestErrors.join('；') || `目录名 ${entry.name} 与 manifest.id ${String(manifest.id)} 不一致` })
      continue
    }
    // 运行闸：没按契约做的包，后端执行器一个都不许注册（与扫描接口、渲染层同一份判定）
    const contract = checkPackageContract(dir)
    if (!contract.ok) {
      report.blocked.push({ slug: entry.name, errors: contract.errors })
      report.failed.push({ slug: entry.name, error: `契约未通过：${contract.errors[0] || '未知原因'}${contract.errors.length > 1 ? ` 等 ${contract.errors.length} 项` : ''}` })
      continue
    }
    if (manifest.server !== 'server.mjs') continue
    const file = path.join(dir, 'server.mjs')
    if (!fs.existsSync(file)) {
      report.failed.push({ slug: entry.name, error: 'manifest 声明了 server.mjs，但文件不存在' })
      continue
    }
    try {
      const mod = await import(pathToFileURL(file).href) as { executors?: Record<string, unknown>; invoke?: unknown }
      if (!mod.executors || typeof mod.executors !== 'object' || Array.isArray(mod.executors)) throw new Error('server.mjs 必须导出 executors 对象')
      for (const [type, executor] of Object.entries(mod.executors)) {
        if (typeof executor !== 'function') throw new Error(`executors.${type} 必须是函数`)
        if (!(manifest.types as unknown[]).includes(type)) throw new Error(`执行器类型 ${type} 未在 manifest.types 中声明`)
        if (executors[type]) throw new Error(`执行器类型冲突：${type}`)
        executors[type] = executor as ShellExecutor
        executorRoots[type] = dir
      }
      if (mod.invoke !== undefined) {
        if (typeof mod.invoke !== 'function') throw new Error('server.mjs 导出的 invoke 必须是函数')
        invokers[entry.name] = { invoke: mod.invoke as ShellInvoker, root: dir }
      }
      report.loaded.push(entry.name)
    } catch (error) {
      report.failed.push({ slug: entry.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { executors, executorRoots, invokers, report }
}

/* 应用根：exe/安装目录（装机态 = AZIYA_APP_ROOT 或包根的上一级；开发态 = 仓根）。2026-12-06 壳补 #5：取代包里 homedir() 拼路径定位安装目录的那一处 */
const APP_ROOT = envOf('AZIYA_APP_ROOT') || (process.env.AZIYA_NODE_PACKAGES_ROOT ? path.dirname(process.env.AZIYA_NODE_PACKAGES_ROOT) : PROJECT_ROOT)

/* 后端上下文。**包写不到包外面**：`readWorkspace/writeWorkspace/store` 全部落在；`<隐私根>/package-data/<包 id>/` 这一格里 —— R4「删包即净」靠这一条成立；壳删目录时连它一起删（`prunePackageData`）；以前这里直接指 `PRIVATE_ROOT`，等于把整个用户隐私根交给包，改不动痕迹也删不干净 */
export function createShellServerContext(packageRoot: string): ShellServerContext {
  const packageId = path.basename(packageRoot)
  const privateDir = path.join(PRIVATE_ROOT, 'package-data', packageId)
  const readPackageFile = (relativePath: string): Buffer => {
    const file = resolveUnder(packageRoot, relativePath)
    if (!file) throw new Error('package 路径越界')
    return fs.readFileSync(file)
  }
  const readWorkspace = (relativePath: string): string => {
    const file = resolveUnder(privateDir, relativePath)
    if (!file) throw new Error('package 路径越界')
    return fs.readFileSync(file, 'utf8')
  }
  const writeWorkspace = (relativePath: string, content: string): void => {
    const file = resolveUnder(privateDir, relativePath)
    if (!file) throw new Error('package 路径越界')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content, 'utf8')
  }
  const storeKey = (key: string): string => {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(key)) throw new Error('store 键只允许字母数字点下划线连字符，≤64')
    return path.join(privateDir, `${key}.json`)
  }
  return {
    log: console,
    paths: { dataRoot: DATA_ROOT, privateRoot: privateDir, packageRoot, appRoot: APP_ROOT },
    fetchJson: async (url, options) => {
      // 权限登记了才开放：manifest.permissions 里有 network.fetch 才能发请求
      const declared = readManifestPermissions(packageRoot)
      if (!declared.includes('network.fetch')) throw new Error('未在 manifest.permissions 登记 network.fetch，禁止联网')
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    readPackageFile,
    readWorkspace,
    writeWorkspace,
    store: {
      read: (key) => {
        const file = storeKey(key)
        if (!fs.existsSync(file)) return null
        try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
      },
      write: (key, value) => {
        const file = storeKey(key)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify(value), 'utf8')
      },
    },
    settings: {
      read: (name) => {
        const declared = readManifestPermissions(packageRoot)
        if (!declared.includes('settings.read')) throw new Error('未在 manifest.permissions 登记 settings.read，禁止读用户设置')
        const clean = String(name || '').replace(/\.json$/, '')
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(clean)) throw new Error('settings 名只允许字母数字点下划线连字符，≤64')
        const file = path.join(SETTINGS_ROOT, `${clean}.json`)
        if (!fs.existsSync(file)) return null
        try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
      },
    },
    signal: new AbortController().signal,
  }
}

function readManifestPermissions(packageRoot: string): string[] {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as { permissions?: unknown }
    return Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
  } catch { return [] }
}

/** R4：包没了，它的私有数据也不该留在用户根里（启动时由包扫描调用） */
export function prunePackageData(root: string, dataRoot: string = PRIVATE_ROOT): string[] {
  const base = path.join(dataRoot, 'package-data')
  if (!fs.existsSync(base)) return []
  const alive = new Set<string>()
  if (root && fs.existsSync(root)) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) alive.add(entry.name)
    }
  }
  const removed: string[] = []
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || alive.has(entry.name)) continue
    try {
      fs.rmSync(path.join(base, entry.name), { recursive: true, force: true })
      removed.push(entry.name)
    } catch { /* 删不掉就留着，下次再试 */ }
  }
  return removed
}
