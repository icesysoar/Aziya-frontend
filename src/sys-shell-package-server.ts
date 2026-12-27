import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { DATA_ROOT, PRIVATE_ROOT, PROJECT_ROOT, SETTINGS_ROOT, resolveUnder, envOf } from './core-runtime-data.ts'
import { checkShellPackageManifest } from './shell-package-manifest.ts'
import { hasShellPermission, requireShellPermission } from './node-permission-contract.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { fetchStream as fetchStreamCore, type FetchStreamOptions, type FetchTextStream } from './core-fetch-stream.ts'
import { push as pushPackageEvent } from './core-package-events.ts'
import { resolveEvoxRoot, type EvoxDataApi } from './core-evox-data.ts'
import { createFileWatchApi, type FileWatchApi } from './core-package-filewatch.ts'
import { createProcessApi, createWorktreeApi, type ProcessApi, type WorktreeApi } from './core-package-process.ts'
import { createApprovalPolicyApi, type ApprovalPolicyApi } from './core-package-approval-policy.ts'
import { createHostAgentApi, type HostAgentApi } from './core-host-agent.ts'
import { createHubApi, type HubApi } from './core-hub-proxy.ts'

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
  /** 流式联网：按 UTF-8 文本段边收边交，不解析 SSE；须在 manifest.permissions 登记 `network.stream`（与 network.fetch 独立） */
  fetchStream: (url: string, options?: FetchStreamOptions) => Promise<FetchTextStream>
  readPackageFile: (relativePath: string) => Buffer
  readWorkspace: (relativePath: string) => string
  writeWorkspace: (relativePath: string, content: string) => void
  /** R3：包私有持久化。物理落点 `<隐私根>/package-data/<id>/`，删包时由壳整格删除。 */
  store: { read: (key: string) => unknown; write: (key: string, value: unknown) => void }
  /** 2026-12-06 壳补 #5：用户设置只读口（`<隐私根>/settings/<name>.json`），须在 manifest.permissions 登记 `settings.read`；取代各包自己 homedir() 拼 ~/.aziya/settings */
  settings: { read: (name: string) => unknown }
  /**
   * P1-13 后端执行器工作区（contract r11/r12）：受控读文件/列目录/git 只读状态 + 显式授权终端。
   * 只读三件须登记 `workspace.read`，路径限定在调用方给的 cwd 根内（禁止 ../ 与绝对路径）；
   * `runCommand` 须单独登记高风险 `workspace.exec`（未登记 100% 拦下），固定超时/输出上限/取消，不交互。
   */
  workspace: {
    listFiles: (cwd: string, opts?: { filter?: string; limit?: number }) => Promise<string[]>
    readFile: (cwd: string, relPath: string, opts?: { maxBytes?: number }) => Promise<string | null>
    gitStatus: (cwd: string, opts?: { limit?: number }) => Promise<{
      status: Array<{ path: string; code: string; index: string; worktree: string }>
      branch: string
      ahead: number
      behind: number
      log: Array<{ hash: string; shortHash: string; author: string; date: string; subject: string }>
    }>
    runCommand: (cwd: string, command: string, opts?: { timeoutMs?: number; maxBytes?: number; env?: Record<string, string> }) => Promise<{
      code: number | null
      stdout: string
      stderr: string
      timedOut: boolean
      truncated: boolean
    }>
  }
  /** P1-13 引擎触发与结果查询（须登记 engine.run / engine.read）；宿主未接入时如实抛错 */
  engine: {
    capabilities: () => Promise<unknown>
    run: (page: string, opts?: Record<string, unknown>) => Promise<unknown>
    state: (page: string) => Promise<unknown>
  }
  signal: AbortSignal
  /** REQ-01 后端执行期间向前端推送事件（经壳 WS 广播 + 包级缓冲，替代轮询） */
  emit?: (event: string, payload?: unknown) => void
  /** r17 原版 ~/.evox 只读白名单查询（真实路径闸门由壳持有，包内禁 homedir() 拼路径） */
  evoxData?: EvoxDataApi

  /** r18 工作区文件变更观测（经 r15 emit 推 evox.file.changed，unwatch 退订） */
  fileWatch?: FileWatchApi

  /** r19 受管子进程（流式输出经 r15 emit 推 evox.process.*）与 git worktree 编排 */
  process?: ProcessApi
  worktree?: WorktreeApi

  /** r20 壳统一审批队列：并发计数、超时到期与原审批重放 */
  approvalPolicy?: ApprovalPolicyApi

  /** r21 原版受管内核代理（白名单方法，凭据不出壳，未接入如实报错） */
  hostAgent?: HostAgentApi
  /** r22 Hub / EvoMap / 议会受控网络代理（端点/主机白名单，凭据注入不回传） */
  hub?: HubApi
}

export interface ShellServerHost {
  emitPackageEvent?: (slug: string, event: string, payload: unknown, seq?: number) => void
  evoxData?: EvoxDataApi
  capabilities?: () => unknown
  getRunState?: (page: string) => unknown
  runWorkflow?: (page: string, opts?: Record<string, unknown>) => unknown | Promise<unknown>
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

export async function loadShellPackageServers(root: string = process.env.AZIYA_NODE_PACKAGES_ROOT || path.join(PROJECT_ROOT, 'node-packages')): Promise<{ executors: Record<string, ShellExecutor>; executorRoots: Record<string, string>; invokers: Record<string, { invoke: ShellInvoker; root: string }>; hdaDefinitions: Record<string, { type: string; title?: string; subgraph: Record<string, unknown> }>; report: ShellServerPackageReport }> {
  const report: ShellServerPackageReport = { root, loaded: [], failed: [], ignored: [], blocked: [] }
  const executors: Record<string, ShellExecutor> = {}
  const executorRoots: Record<string, string> = {}
  const invokers: Record<string, { invoke: ShellInvoker; root: string }> = {}
  const hdaDefinitions: Record<string, { type: string; title?: string; subgraph: Record<string, unknown> }> = {}
  if (!root || !fs.existsSync(root)) return { executors, executorRoots, invokers, hdaDefinitions, report }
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
      const mod = await import(pathToFileURL(file).href) as { executors?: Record<string, unknown>; invoke?: unknown; hdaDefinitions?: Record<string, unknown> }
      if (!mod.executors || typeof mod.executors !== 'object' || Array.isArray(mod.executors)) throw new Error('server.mjs 必须导出 executors 对象')
      for (const [type, executor] of Object.entries(mod.executors)) {
        if (typeof executor !== 'function') throw new Error(`executors.${type} 必须是函数`)
        if (!(manifest.types as unknown[]).includes(type)) throw new Error(`执行器类型 ${type} 未在 manifest.types 中声明`)
        if (executors[type]) throw new Error(`执行器类型冲突：${type}`)
        executors[type] = executor as ShellExecutor
        executorRoots[type] = dir
      }
      if (mod.hdaDefinitions !== undefined) {
        if (!mod.hdaDefinitions || typeof mod.hdaDefinitions !== 'object' || Array.isArray(mod.hdaDefinitions)) throw new Error('server.mjs 导出的 hdaDefinitions 必须是对象')
        for (const [type, raw] of Object.entries(mod.hdaDefinitions)) {
          if (!(manifest.types as unknown[]).includes(type)) throw new Error(`HDA 定义类型 ${type} 未在 manifest.types 中声明`)
          if (!raw || typeof raw !== 'object' || !(raw as { subgraph?: unknown }).subgraph || typeof (raw as { subgraph?: unknown }).subgraph !== 'object') throw new Error(`hdaDefinitions.${type} 缺少 subgraph`)
          hdaDefinitions[type] = { ...(raw as { type?: string; title?: string; subgraph: Record<string, unknown> }), type }
        }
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
  return { executors, executorRoots, invokers, hdaDefinitions, report }
}

/* 应用根：exe/安装目录（装机态 = AZIYA_APP_ROOT 或包根的上一级；开发态 = 仓根）。2026-12-06 壳补 #5：取代包里 homedir() 拼路径定位安装目录的那一处 */
const APP_ROOT = envOf('AZIYA_APP_ROOT') || (process.env.AZIYA_NODE_PACKAGES_ROOT ? path.dirname(process.env.AZIYA_NODE_PACKAGES_ROOT) : PROJECT_ROOT)

/* 后端上下文。**包写不到包外面**：`readWorkspace/writeWorkspace/store` 全部落在；`<隐私根>/package-data/<包 id>/` 这一格里 —— R4「删包即净」靠这一条成立；壳删目录时连它一起删（`prunePackageData`）；以前这里直接指 `PRIVATE_ROOT`，等于把整个用户隐私根交给包，改不动痕迹也删不干净 */
export function createShellServerContext(packageRoot: string, host: ShellServerHost = {}, opts?: { slug?: string }): ShellServerContext {
  const packageId = path.basename(packageRoot)
  const signal = new AbortController().signal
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
  const eventSlug = String(opts?.slug || packageId)
  const emitEvent = (event: string, payload?: unknown) => {
    pushPackageEvent(eventSlug, event, payload, (s, e, p, seq) => host.emitPackageEvent?.(s, e, p, seq))
  }
  const processRoots = [resolveEvoxRoot(), privateDir, DATA_ROOT, PROJECT_ROOT]
  return {
    log: Object.assign(console.log.bind(console), { info: console.info.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) }),
    emit: emitEvent,
    evoxData: host.evoxData,
    fileWatch: createFileWatchApi(emitEvent),
    process: createProcessApi(emitEvent, processRoots),
    worktree: createWorktreeApi(processRoots),
    approvalPolicy: createApprovalPolicyApi(emitEvent),
    hostAgent: createHostAgentApi(emitEvent),
    hub: createHubApi(emitEvent),
    paths: { dataRoot: DATA_ROOT, privateRoot: privateDir, packageRoot, appRoot: APP_ROOT },
    fetchJson: async (url, options) => {
      // 权限登记了才开放：manifest.permissions 里有 network.fetch 才能发请求
      requireShellPermission(readManifestPermissions(packageRoot), 'network.fetch', '联网')
      const response = await fetch(url, options)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    fetchStream: async (url, options) => {
      // 权限独立：登记 network.fetch 不等于可用 fetchStream；没登记时一个请求都不发
      if (!hasShellPermission(readManifestPermissions(packageRoot), 'network.stream')) {
        throw new Error('未登记 network.stream：请在 manifest.permissions 中声明')
      }
      return fetchStreamCore(url, options)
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
        requireShellPermission(readManifestPermissions(packageRoot), 'settings.read', '读用户设置')
        const clean = String(name || '').replace(/\.json$/, '')
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(clean)) throw new Error('settings 名只允许字母数字点下划线连字符，≤64')
        const file = path.join(SETTINGS_ROOT, `${clean}.json`)
        if (!fs.existsSync(file)) return null
        try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
      },
    },
    workspace: createWorkspaceApi(packageRoot, signal),
    engine: {
      capabilities: async () => {
        requireShellPermission(readManifestPermissions(packageRoot), 'engine.read', '读取工作流引擎能力')
        if (typeof host.capabilities !== 'function') throw new Error('server 侧工作流引擎宿主未接入')
        return host.capabilities()
      },
      run: async (page, opts) => {
        requireShellPermission(readManifestPermissions(packageRoot), 'engine.run', '触发工作流运行')
        if (typeof host.runWorkflow !== 'function') throw new Error('server 侧工作流引擎宿主未接入，无法触发运行')
        const clean = String(page || '').trim()
        if (!/^[A-Za-z0-9._-]{1,120}$/.test(clean)) throw new Error(`非法页名：${clean || '(空)'}`)
        return host.runWorkflow(clean, opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {})
      },
      state: async (page) => {
        requireShellPermission(readManifestPermissions(packageRoot), 'engine.read', '查询工作流运行状态')
        if (typeof host.getRunState !== 'function') throw new Error('server 侧工作流引擎宿主未接入，无法查询状态')
        const clean = String(page || '').trim()
        if (!/^[A-Za-z0-9._-]{1,120}$/.test(clean)) throw new Error(`非法页名：${clean || '(空)'}`)
        return host.getRunState(clean)
      },
    },
    signal,
  }
}

/** 工作区只读 API 的根校验：必须是非空绝对路径且是已存在目录（不替调用方猜工作目录） */
function workspaceRootOf(cwd: string): string {
  const raw = String(cwd || '').trim()
  if (!raw || !path.isAbsolute(raw)) throw new Error('workspace cwd 必须是绝对路径')
  const root = path.resolve(raw)
  let stat: fs.Stats
  try { stat = fs.statSync(root) } catch { throw new Error(`工作目录不存在：${root}`) }
  if (!stat.isDirectory()) throw new Error(`工作目录不是目录：${root}`)
  return root
}

const WORKSPACE_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.cache', '.idea', '.vscode', '__pycache__'])

function workspaceFilterOf(filter?: string): ((rel: string) => boolean) | null {
  const text = String(filter || '').trim()
  if (!text) return null
  if (!/[*?]/.test(text)) {
    const needle = text.toLowerCase()
    return (rel) => rel.toLowerCase().includes(needle)
  }
  const escaped = text.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '.*')
  const re = new RegExp(`^${escaped}$`, 'i')
  return (rel) => re.test(rel)
}

function createWorkspaceApi(packageRoot: string, signal: AbortSignal): ShellServerContext['workspace'] {
  const permission = (action: string): void => { requireShellPermission(readManifestPermissions(packageRoot), 'workspace.read', action) }
  return {
    async listFiles(cwd, opts) {
      permission('读取工作区文件列表')
      const root = workspaceRootOf(cwd)
      const limit = Math.min(5000, Math.max(1, Number(opts?.limit) || 2000))
      const match = workspaceFilterOf(opts?.filter)
      const out: string[] = []
      const walk = (dir: string, relBase: string): void => {
        if (out.length >= limit) return
        let entries: fs.Dirent[]
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
        entries.sort((a, b) => a.name.localeCompare(b.name))
        for (const entry of entries) {
          if (out.length >= limit) return
          if (entry.isSymbolicLink()) continue
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name
          if (entry.isDirectory()) {
            if (WORKSPACE_SKIP_DIRS.has(entry.name)) continue
            walk(path.join(dir, entry.name), rel)
          } else if (entry.isFile()) {
            if (!match || match(rel)) out.push(rel)
          }
        }
      }
      walk(root, '')
      return out
    },
    async readFile(cwd, relPath, opts) {
      permission('读取工作区文件')
      const root = workspaceRootOf(cwd)
      const file = resolveUnder(root, String(relPath || ''))
      if (!file) throw new Error('路径越界：只允许读取 cwd 内的相对路径')
      let stat: fs.Stats
      try { stat = fs.statSync(file) } catch { return null }
      if (!stat.isFile()) return null
      const maxBytes = Math.min(20 * 1024 * 1024, Math.max(1024, Number(opts?.maxBytes) || 5 * 1024 * 1024))
      if (stat.size > maxBytes) throw new Error(`文件超过只读上限（${Math.round(maxBytes / 1024)}KB）：${relPath}`)
      return fs.readFileSync(file, 'utf8')
    },
    async gitStatus(cwd, opts) {
      permission('读取工作区 Git 状态')
      const root = workspaceRootOf(cwd)
      const limit = Math.min(50, Math.max(1, Number(opts?.limit) || 10))
      const run = (args: string[]): Promise<string> => new Promise((resolve) => {
        execFile('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? '' : String(stdout || '')))
      })
      const [porcelain, logRaw] = await Promise.all([
        run(['status', '--porcelain=v1', '-b']),
        run(['log', `-n`, String(limit), '--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s', '--date=iso-strict']),
      ])
      let branch = ''
      let ahead = 0
      let behind = 0
      const status: Array<{ path: string; code: string; index: string; worktree: string }> = []
      for (const line of porcelain.split(/\r?\n/)) {
        if (!line) continue
        if (line.startsWith('## ')) {
          let head = line.slice(3).trim()
          head = head.replace(/^No commits yet on\s+/i, '').replace(/^Initial commit on\s+/i, '')
          let counts = ''
          const bracket = head.match(/^(.*?)\s+\[([^\]]+)\]$/)
          if (bracket) { head = bracket[1].trim(); counts = bracket[2] }
          const dots = head.indexOf('...')
          branch = (dots >= 0 ? head.slice(0, dots) : head).trim()
          const am = counts.match(/ahead (\d+)/); if (am) ahead = Number(am[1])
          const bm = counts.match(/behind (\d+)/); if (bm) behind = Number(bm[1])
          continue
        }
        if (line.length < 4) continue
        const index = line[0]
        const worktree = line[1]
        const code = (index.trim() + worktree.trim()) || '?'
        let file = line.slice(3)
        const arrow = file.indexOf(' -> ')
        if (arrow >= 0) file = file.slice(arrow + 4)
        const clean = file.replace(/^"|"$/g, '')
        status.push({ path: clean, code, index: index === ' ' ? '' : index, worktree: worktree === ' ' ? '' : worktree })
      }
      const log = logRaw.split(/\r?\n/).filter(Boolean).map((line) => {
        const [hash = '', shortHash = '', author = '', date = '', subject = ''] = line.split('\x1f')
        return { hash, shortHash, author, date, subject }
      })
      return { status, branch, ahead, behind, log }
    },
    async runCommand(cwd, command, opts) {
      requireShellPermission(readManifestPermissions(packageRoot), 'workspace.exec', '执行终端命令')
      const root = workspaceRootOf(cwd)
      const cmd = String(command || '').trim()
      if (!cmd) throw new Error('终端命令不能为空')
      if (cmd.length > 32_000) throw new Error('终端命令过长（上限 32000 字符）')
      const timeoutMs = Math.min(120_000, Math.max(1000, Number(opts?.timeoutMs) || 30_000))
      const maxBytes = Math.min(1024 * 1024, Math.max(1024, Number(opts?.maxBytes) || 64 * 1024))
      const extraEnv: Record<string, string> = {}
      const rawEnv = opts?.env && typeof opts.env === 'object' ? opts.env : {}
      for (const [k, v] of Object.entries(rawEnv)) {
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) extraEnv[k] = String(v)
      }
      return await new Promise((resolve, reject) => {
        if (signal.aborted) { reject(new Error('终端命令已取消')); return }
        const win = process.platform === 'win32'
        const proc = win ? 'powershell.exe' : '/bin/sh'
        const args = win ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd] : ['-c', cmd]
        let child: ReturnType<typeof spawn>
        try {
          child = spawn(proc, args, {
            cwd: root,
            env: { ...process.env, ...extraEnv },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            shell: false,
          })
        } catch (e) {
          reject(new Error(`终端启动失败：${e instanceof Error ? e.message : String(e)}`))
          return
        }
        let stdout = ''
        let stderr = ''
        let bytes = 0
        let truncated = false
        let timedOut = false
        let settled = false
        const append = (chunk: Buffer, sink: 'out' | 'err'): void => {
          const text = chunk.toString('utf8')
          const remain = maxBytes - bytes
          if (remain <= 0) { truncated = true; return }
          const piece = text.length > remain ? text.slice(0, remain) : text
          if (piece.length < text.length) truncated = true
          bytes += piece.length
          if (sink === 'out') stdout += piece; else stderr += piece
        }
        const kill = (): void => { try { child.kill() } catch (_) { /* ignore */ } }
        const timer = setTimeout(() => { timedOut = true; kill() }, timeoutMs)
        const onAbort = (): void => { kill() }
        signal.addEventListener('abort', onAbort, { once: true })
        const cleanup = (): void => {
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
        }
        child.stdout?.on('data', (c: Buffer) => append(c, 'out'))
        child.stderr?.on('data', (c: Buffer) => append(c, 'err'))
        child.on('error', (e: Error) => {
          if (settled) return
          settled = true
          cleanup()
          reject(new Error(`终端执行失败：${e.message}`))
        })
        child.on('close', (code) => {
          if (settled) return
          settled = true
          cleanup()
          resolve({ code: typeof code === 'number' ? code : null, stdout, stderr, timedOut, truncated })
        })
      })
    },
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
