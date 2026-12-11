import type { WorkflowTypeUsage } from './node-package-usage.ts'
import type { ShellPackageModule } from './shell-package-runtime.ts'
import type { ShellPackageManifest } from './shell-package-manifest.ts'

let _diskScanDone = false
let _registrationDone = false

export function diskScanDone(): boolean {
  return _diskScanDone
}

/** 外置包「注册完成」信号：import 完 ≠ 注册完成（注册在调用方的 microtask 续段里）；
 *  loadBoardCapabilities 的落闩必须等这一格，否则闩落时注册表还是空的、再也不重试（2026-12-09 实测死锁根因） */
export function packagesRegistered(): boolean {
  return _registrationDone
}

export function markPackagesRegistered(): void {
  _diskScanDone = true
  _registrationDone = true
}

export function nodePackagesMode(): string {
  const cfg = (globalThis as unknown as { __ICESY_CONFIG__?: { nodePackagesMode?: string } }).__ICESY_CONFIG__
  return cfg?.nodePackagesMode || ''
}

export function isExternalPackagesMode(): boolean {
  return nodePackagesMode() === 'external'
}

export interface ExternalLoadReport {
  mode: 'external' | 'bundled'
  root: string
  rootExists: boolean
  loaded: string[]
  failed: Array<{ slug: string; error: string }>
  /** 契约闸挡下的包：与 failed 分开，面板上能直接告诉写包的人"哪条规则没过" */
  blocked: Array<{ slug: string; errors: string[] }>
  missingHostKeys: string[]
  skippedNoEntry: string[]
  notOpened: string[]
  bootstrapped: string[]
  onDisk: Array<{ slug: string; category: string; types: string[] }>
  modules: Record<string, unknown>
  v2Modules: Record<string, ShellPackageModule>
  legacyIgnored: string[]
  registered: number
}

interface PackageConformance {
  ok: boolean
  errors: string[]
  warnings: string[]
}

async function fetchManifest(apiBase: string, token: string): Promise<{
  root: string
  rootExists: boolean
  state?: { opened: string[]; seen: string[] }
  packages: Array<{ slug: string; hasEntry: boolean; manifest?: { specVersion?: number; category?: string; types?: string[]; dependencies?: Array<{ id?: string; version?: string }> } | null; conformance?: PackageConformance }>
}> {
  const response = await fetch(apiBase.replace(/\/+$/, '') + '/api/node-packages', { headers: { authorization: 'Bearer ' + token } })
  if (!response.ok) return { root: '', rootExists: false, packages: [] }
  return response.json() as Promise<never>
}

function packageModuleUrl(apiBase: string, slug: string): string {
  const base = String((globalThis as unknown as { __ICESY_CONFIG__?: { packagesUrlBase?: string } }).__ICESY_CONFIG__?.packagesUrlBase || '')
  if (base) return base.replace(/\/+$/, '') + '/' + encodeURIComponent(slug) + '/index.mjs?t=' + Date.now()
  // 路径形：包内相对 import 要贴着模块 URL 解析，查询串形状会让 `./lib/x.js` 解析到 /api/node-packages/… 404
  return apiBase.replace(/\/+$/, '') + `/api/node-packages/file/${encodeURIComponent(slug)}/index.mjs?t=${Date.now()}`
}

export async function loadExternalPackages(opts: { apiBase: string; token: string; only?: string[] }): Promise<ExternalLoadReport> {
  const report: ExternalLoadReport = {
    mode: 'external',
    root: '',
    rootExists: false,
    loaded: [],
    failed: [],
    blocked: [],
    missingHostKeys: [],
    skippedNoEntry: [],
    notOpened: [],
    bootstrapped: [],
    onDisk: [],
    modules: {},
    v2Modules: {},
    legacyIgnored: [],
    registered: 0,
  }
  const list = await fetchManifest(opts.apiBase, opts.token)
  report.root = list.root
  report.rootExists = list.rootExists
  let opened: Set<string> | null = list.state ? new Set(list.state.opened) : null
  const seen = new Set(list.state?.seen || [])
  const newlyOpened: string[] = []
  if (!opened) {
    const all = list.packages.filter((pkg) => pkg.hasEntry && pkg.manifest?.specVersion === 2).map((pkg) => pkg.slug)
    opened = new Set(all)
    report.bootstrapped = all
  } else {
    for (const pkg of list.packages) {
      if (pkg.hasEntry && pkg.manifest?.specVersion === 2 && !seen.has(pkg.slug) && !opened.has(pkg.slug)) {
        opened.add(pkg.slug)
        newlyOpened.push(pkg.slug)
      }
    }
  }
  if (opened.size && (newlyOpened.length || report.bootstrapped.length)) {
    try { await putPackagesState(opts.apiBase, opts.token, [...opened].sort()) } catch { /* 状态写失败不拦装载 */ }
  }
  // T3：装载按依赖拓扑序（被依赖包先 import ⇒ 单例注册顺序稳定）；环/缺失已由后端闸 blocked，这里只排可装载的
  const loadable = list.packages.filter((pkg) => pkg.hasEntry && pkg.manifest?.specVersion === 2 && (!pkg.conformance || pkg.conformance.ok))
  const order = new Map<string, number>()
  {
    const bySlug = new Map(loadable.map((pkg) => [pkg.slug, pkg] as const))
    const visited = new Set<string>()
    let seq = 0
    const visit = (slug: string, pathSeen: Set<string>): void => {
      if (visited.has(slug) || pathSeen.has(slug) || !bySlug.has(slug)) return
      pathSeen.add(slug)
      const deps = (bySlug.get(slug)!.manifest?.dependencies || []) as Array<{ id?: string }>
      for (const dep of deps) visit(String(dep?.id || ''), pathSeen)
      pathSeen.delete(slug)
      order.set(slug, seq++)
    }
    for (const pkg of loadable) visit(pkg.slug, new Set())
  }
  for (const pkg of [...list.packages].sort((a, b) => (order.get(a.slug) ?? 1e9) - (order.get(b.slug) ?? 1e9))) {
    report.onDisk.push({ slug: pkg.slug, category: String(pkg.manifest?.category || ''), types: (pkg.manifest?.types || []).map(String) })
    if (opts.only && !opts.only.includes(pkg.slug)) continue
    if (!opened.has(pkg.slug)) {
      report.notOpened.push(pkg.slug)
      continue
    }
    if (!pkg.hasEntry) {
      report.skippedNoEntry.push(pkg.slug)
      continue
    }
    if (pkg.manifest?.specVersion !== 2) {
      report.legacyIgnored.push(pkg.slug)
      continue
    }
    // 运行闸（渲染层这一道）：后端已按 PACKAGE-CONTRACT.md 判过，这里只认结果；请求没带回 conformance（老后端）⇒ 不拦，避免升级期误杀；带了就必须 ok
    if (pkg.conformance && !pkg.conformance.ok) {
      report.blocked.push({ slug: pkg.slug, errors: pkg.conformance.errors })
      continue
    }
    try {
      const imported = await import(/* @vite-ignore */ packageModuleUrl(opts.apiBase, pkg.slug)) as ShellPackageModule
      report.v2Modules[pkg.slug] = { ...imported, manifest: (pkg.manifest || imported.manifest) as ShellPackageManifest }
      report.loaded.push(pkg.slug)
    } catch (error) {
      report.failed.push({ slug: pkg.slug, error: error instanceof Error ? error.message : String(error) })
    }
  }
  report.modules = {}
  _diskScanDone = true
  return report
}

export interface PackagesState {
  opened: string[]
  seen: string[]
}

export async function putPackagesState(apiBase: string, token: string, opened: string[]): Promise<PackagesState> {
  const response = await fetch(apiBase.replace(/\/+$/, '') + '/api/node-packages/state', {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ opened }),
  })
  if (!response.ok) throw new Error(`写开启状态失败：HTTP ${response.status}`)
  return response.json() as Promise<PackagesState>
}

export async function fetchWorkflowUsage(apiBase: string, token: string): Promise<{ workflows: WorkflowTypeUsage[]; error: string }> {
  try {
    const response = await fetch(apiBase.replace(/\/+$/, '') + '/api/node-packages/usage', { headers: { authorization: 'Bearer ' + token } })
    if (!response.ok) return { workflows: [], error: `HTTP ${response.status}` }
    const json = await response.json() as { workflows?: WorkflowTypeUsage[] }
    return { workflows: Array.isArray(json.workflows) ? json.workflows : [], error: '' }
  } catch (error) {
    return { workflows: [], error: error instanceof Error ? error.message : String(error) }
  }
}
