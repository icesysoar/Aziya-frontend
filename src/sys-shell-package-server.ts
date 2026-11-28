import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DATA_ROOT, PRIVATE_ROOT, PROJECT_ROOT, resolveUnder } from './core-runtime-data.ts'
import { checkShellPackageManifest } from './shell-package-manifest.ts'

export interface ShellServerPackageReport {
  root: string
  loaded: string[]
  failed: Array<{ slug: string; error: string }>
  ignored: string[]
}

export interface ShellServerContext {
  log: Pick<Console, 'info' | 'warn' | 'error'>
  paths: { dataRoot: string; privateRoot: string; packageRoot: string }
  fetchJson: (url: string, options?: RequestInit) => Promise<unknown>
  readPackageFile: (relativePath: string) => Buffer
  readWorkspace: (relativePath: string) => string
  writeWorkspace: (relativePath: string, content: string) => void
  signal: AbortSignal
}

type ShellExecutor = (inputs: Record<string, unknown>, context: ShellServerContext) => unknown | Promise<unknown>

function manifestOf(dir: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return value && typeof value === 'object' ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

export async function loadShellPackageServers(root: string = process.env.AZIYA_NODE_PACKAGES_ROOT || path.join(PROJECT_ROOT, 'node-packages')): Promise<{ executors: Record<string, ShellExecutor>; executorRoots: Record<string, string>; report: ShellServerPackageReport }> {
  const report: ShellServerPackageReport = { root, loaded: [], failed: [], ignored: [] }
  const executors: Record<string, ShellExecutor> = {}
  const executorRoots: Record<string, string> = {}
  if (!root || !fs.existsSync(root)) return { executors, executorRoots, report }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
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
    if (manifest.server !== 'server.mjs') continue
    const file = path.join(dir, 'server.mjs')
    if (!fs.existsSync(file)) {
      report.failed.push({ slug: entry.name, error: 'manifest 声明了 server.mjs，但文件不存在' })
      continue
    }
    try {
      const mod = await import(pathToFileURL(file).href) as { executors?: Record<string, unknown> }
      if (!mod.executors || typeof mod.executors !== 'object' || Array.isArray(mod.executors)) throw new Error('server.mjs 必须导出 executors 对象')
      for (const [type, executor] of Object.entries(mod.executors)) {
        if (typeof executor !== 'function') throw new Error(`executors.${type} 必须是函数`)
        if (!(manifest.types as unknown[]).includes(type)) throw new Error(`执行器类型 ${type} 未在 manifest.types 中声明`)
        if (executors[type]) throw new Error(`执行器类型冲突：${type}`)
        executors[type] = executor as ShellExecutor
        executorRoots[type] = dir
      }
      report.loaded.push(entry.name)
    } catch (error) {
      report.failed.push({ slug: entry.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { executors, executorRoots, report }
}

export function createShellServerContext(packageRoot: string): ShellServerContext {
  const readPackageFile = (relativePath: string): Buffer => {
    const file = resolveUnder(packageRoot, relativePath)
    if (!file) throw new Error('package 路径越界')
    return fs.readFileSync(file)
  }
  const readWorkspace = (relativePath: string): string => {
    const file = resolveUnder(PRIVATE_ROOT, relativePath)
    if (!file) throw new Error('workspace 路径越界')
    return fs.readFileSync(file, 'utf8')
  }
  const writeWorkspace = (relativePath: string, content: string): void => {
    const file = resolveUnder(PRIVATE_ROOT, relativePath)
    if (!file) throw new Error('workspace 路径越界')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content, 'utf8')
  }
  return {
    log: console,
    paths: { dataRoot: DATA_ROOT, privateRoot: PRIVATE_ROOT, packageRoot },
    fetchJson: async (url, options) => {
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    readPackageFile,
    readWorkspace,
    writeWorkspace,
    signal: new AbortController().signal,
  }
}
