/* sys-node-package-bootstrap.ts —— 启动时给外置节点包办三件事：**登记、物化工作流、清孤儿**；为什么要有这一格：契约（`PACKAGE-CONTRACT.md`）要求「一个包 = 一组节点 + 一张预设工作流；删包即净」。但壳原本只有"扫描并按需 import"这一步 —— 包里的工作流没有通道进到用户的工作流目录；包删掉之后它种下的图与私有数据也没人收。规则写了却没人执行，等于没写；所以三件事捆在一次扫描里（判定只跑一次，三处共用结果）：① 登记：把每只包登记成 `registry.json`（`state: active | blocked`）—— 人和 Agent 读这一份；② 物化：把 active 包声明的 `workflows/*.json` 铺到工作流根，用户打开就能看见；③ 清理：包没了 ⇒ 它种下的图（没被用户改过的）与私有数据一起删；边界（与 `seedWorkspace` 同一族）：· 只补不覆盖 —— 用户动过的图以用户那份为准；· 记账在 `<隐私根>/settings/package-workflows.json`，凭它分清"这张图是谁的、有没有被改过"；· 整支失败不拦启动：包制作者的错误不该让应用起不来，但要在日志里说清楚 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { NODE_PACKAGES_ROOT, PRIVATE_ROOT, WORKFLOWS_ROOT, settingsFile } from './core-runtime-data.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
import { checkPackageContract, checkCrossPackage, loadOrderOf, type PackageContractCheck, SHELL_PACKAGE_CONTRACT_VERSION } from './shell-package-contract.ts'
import { prunePackageData } from './sys-shell-package-server.ts'
import { maybeAutoMigrate } from './sys-package-bootstrap.ts'

/** 物化记账：一张图一行，记「谁种的、种下去那一版的指纹」 */
export interface WorkflowReceipt {
  pages: Record<string, { id: string; file: string; hash: string; seededAt: string }>
}

export interface RegistryEntry {
  id: string
  name: string
  version: string
  types: string[]
  workflows: Array<{ file: string; page: string; nodes: number; edges: number }>
  permissions: string[]
  server: boolean
  state: 'active' | 'blocked'
  blockedBy: string[]
  dependencies?: Array<{ id: string; version: string }>
  exports?: string[]
  deprecated?: boolean
}

export interface NodePackageBootstrapReport {
  root: string
  registryFile: string
  active: string[]
  blocked: Array<{ id: string; errors: string[] }>
  workflows: { seeded: string[]; refreshed: string[]; kept: string[]; pruned: string[]; deduped: string[] }
  prunedData: string[]
  error: string
}

function fingerprint(content: string): string {
  return crypto.createHash('sha1').update(content).digest('hex').slice(0, 16)
}

function readReceipt(file: string): WorkflowReceipt {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as WorkflowReceipt
    return { pages: value && typeof value.pages === 'object' && value.pages ? value.pages : {} }
  } catch { return { pages: {} } }
}

function writeRegistry(root: string, entries: RegistryEntry[], fallbackFile: string): { file: string; error: string } {
  const doc = {
    contract: SHELL_PACKAGE_CONTRACT_VERSION,
    generatedAt: new Date().toISOString(),
    root,
    note: '壳生成，勿手改；登记写在各包 package.json（types/workflows/permissions/server）',
    packages: entries,
  }
  for (const file of [path.join(root, 'registry.json'), fallbackFile]) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      writeJsonAtomic(file, doc)
      return { file, error: '' }
    } catch { /* 安装目录可能只读：退到隐私根 */ }
  }
  return { file: '', error: '登记表写不进去（安装目录与隐私根都不可写）' }
}

export function bootstrapNodePackages(opts: { root?: string; workflowsRoot?: string; privateRoot?: string } = {}): NodePackageBootstrapReport {
  const root = opts.root ?? NODE_PACKAGES_ROOT
  const workflowsRoot = opts.workflowsRoot ?? WORKFLOWS_ROOT
  const privateRoot = opts.privateRoot ?? PRIVATE_ROOT
  const report: NodePackageBootstrapReport = {
    root,
    registryFile: '',
    active: [],
    blocked: [],
    workflows: { seeded: [], refreshed: [], kept: [], pruned: [], deduped: [] },
    prunedData: [],
    error: '',
  }
  if (!root || !fs.existsSync(root)) return report

  const entries: RegistryEntry[] = []
  const active: Array<{ id: string; dir: string; workflows: Array<{ rel: string; page: string }> }> = []
  const seenPages = new Map<string, string>()
  const checks: PackageContractCheck[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    // `.` / `_` 开头不扫描：`_template` 是骨架范本，不是包
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_') || entry.name === 'node_modules') continue
    const dir = path.join(root, entry.name)
    if (!fs.existsSync(path.join(dir, 'package.json'))) continue
    const manifest = (() => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, any> } catch { return {} }
    })()
    // 仓库里那些 npm 用途的 package.json（`@ninfer/llm` 之类）不是节点包：只有 specVersion 2 才进判定
    if (manifest.specVersion !== 2) continue
    checks.push(checkPackageContract(dir, { seenPages }))
  }
  // 跨包复核（依赖存在/版本精确匹配/exports 收窄/引用全名归属/循环依赖/类型撞名）→ 判红全部落 blocked
  checkCrossPackage(checks)
  // 装载按依赖拓扑序：被依赖包先装（单例注册一次，依赖方引用同一份）
  for (const check of loadOrderOf(checks)) {
    const dir = path.join(root, check.id)
    const manifest = (() => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, any> } catch { return {} as Record<string, any> }
    })()
    entries.push({
      id: check.id,
      name: String(manifest.name || check.id),
      version: String(manifest.version || ''),
      types: check.types,
      workflows: check.workflows.map((wf) => ({ file: wf.file, page: wf.page, nodes: wf.nodes, edges: wf.edges })),
      permissions: check.permissions,
      server: check.hasServer,
      state: check.ok ? 'active' : 'blocked',
      blockedBy: check.errors,
      dependencies: check.dependencies.length ? check.dependencies : undefined,
      exports: check.exports.length ? check.exports : undefined,
      deprecated: check.deprecated || undefined,
    })
    if (check.ok) {
      active.push({ id: check.id, dir, workflows: check.workflows.map((wf) => ({ rel: wf.file, page: wf.page })) })
      report.active.push(check.id)
    } else {
      report.blocked.push({ id: check.id, errors: check.errors })
    }
  }
  const registry = writeRegistry(root, entries, settingsFile(privateRoot, 'package-registry.json'))
  report.registryFile = registry.file
  report.error = registry.error

  // ② 物化预设工作流：只补不覆盖，用户改过的留着
  const receiptFile = settingsFile(privateRoot, 'package-workflows.json')
  const receipt = readReceipt(receiptFile)
  let receiptDirty = false
  try {
    fs.mkdirSync(workflowsRoot, { recursive: true })
    const claimed = new Set<string>()
    // 旧版种子按包内 basename 落盘（包内 `workflows/dsh.json` 的 page=dsh-workflow，
    // 旧代码落成 dsh.json，新代码落成 dsh-workflow.json）→ 两份异名文件撞同一页。
    // 读侧已改「页身份 = 文件名」，这里再把未被用户改过的异名种子副本清掉。
    const seedAliases: Array<{ full: string; stem: string; page: string; hash: string }> = []
    for (const f of fs.readdirSync(workflowsRoot)) {
      if (!f.endsWith('.json') || f.includes('.tmp-')) continue
      const full = path.join(workflowsRoot, f)
      let doc: any = null
      let raw = ''
      try { raw = fs.readFileSync(full, 'utf8'); doc = JSON.parse(raw) } catch { continue }
      const page = doc && typeof doc.page === 'string' ? doc.page : ''
      const stem = f.slice(0, -'.json'.length)
      if (page && page !== stem) seedAliases.push({ full, stem, page, hash: fingerprint(raw) })
    }
    for (const pkg of active) {
      for (const wf of pkg.workflows) {
        claimed.add(wf.page)
        const src = path.join(pkg.dir, wf.rel)
        let source: string
        try { source = fs.readFileSync(src, 'utf8') } catch { continue }
        const srcHash = fingerprint(source)
        const target = path.join(workflowsRoot, `${wf.page}.json`)
        const rec = receipt.pages[wf.page]
        // 异名种子副本：内容指纹等于当前包源或记账里种下那版 = 没被用户改过，才动它；
        // 同名页文档已在 → 删副本；不在 → 改名接管成规范文件名。
        for (const alias of seedAliases) {
          if (alias.page !== wf.page || alias.stem === wf.page) continue
          if (alias.hash !== srcHash && alias.hash !== rec?.hash) continue
          try {
            if (fs.existsSync(target)) fs.rmSync(alias.full, { force: true })
            else fs.renameSync(alias.full, target)
            report.workflows.deduped.push(wf.page)
          } catch { /* 删不掉/改不动下次再试，不拦启动 */ }
        }
        if (!fs.existsSync(target)) {
          fs.writeFileSync(target, source, 'utf8')
          receipt.pages[wf.page] = { id: pkg.id, file: wf.rel, hash: srcHash, seededAt: new Date().toISOString() }
          receiptDirty = true
          report.workflows.seeded.push(wf.page)
          continue
        }
        const targetHash = fingerprint(fs.readFileSync(target, 'utf8'))
        if (!rec) {
          // 盘上已经有一张同名图、记账里没有 —— 不知道是谁的：内容一致就认领，否则一律不动
          if (targetHash === srcHash) {
            receipt.pages[wf.page] = { id: pkg.id, file: wf.rel, hash: srcHash, seededAt: new Date().toISOString() }
            receiptDirty = true
          }
          report.workflows.kept.push(wf.page)
          continue
        }
        if (rec.id !== pkg.id) { report.workflows.kept.push(wf.page); continue }
        if (targetHash !== rec.hash) { report.workflows.kept.push(wf.page); continue } // 用户改过
        if (srcHash === rec.hash) { report.workflows.kept.push(wf.page); continue }    // 包没更新
        fs.writeFileSync(target, source, 'utf8')
        receipt.pages[wf.page] = { ...rec, hash: srcHash, seededAt: new Date().toISOString() }
        receiptDirty = true
        report.workflows.refreshed.push(wf.page)
      }
    }
    // ③ 清理：包不在了（或那张图已从包里撤下）→ 我们种下且没被改过的删掉
    for (const [page, rec] of Object.entries(receipt.pages)) {
      if (claimed.has(page)) continue
      const target = path.join(workflowsRoot, `${page}.json`)
      if (!fs.existsSync(target)) { delete receipt.pages[page]; receiptDirty = true; continue }
      if (fingerprint(fs.readFileSync(target, 'utf8')) !== rec.hash) continue // 用户改过 = 用户的作品
      try {
        fs.rmSync(target, { force: true })
        delete receipt.pages[page]
        receiptDirty = true
        report.workflows.pruned.push(page)
      } catch { /* 删不掉下次再试 */ }
    }
  } catch (error) {
    report.error = report.error || `预设工作流物化失败：${error instanceof Error ? error.message : String(error)}`
  }
  if (receiptDirty) {
    try {
      fs.mkdirSync(path.dirname(receiptFile), { recursive: true })
      writeJsonAtomic(receiptFile, receipt)
    } catch { /* 记账写不进去只影响下次判断，不拦启动 */ }
  }

  // ③b 包私有数据：包删了就不该留
  try { report.prunedData = prunePackageData(root, privateRoot) } catch { /* 清不掉下次再试 */ }

  // S19 最小加法接线：默认关；仅显式开启且双隔离根齐备时才触发 S13 dry-run 扫描。
  // 不改本函数返回结构与既有判定，任何迁移异常都不拦启动。
  try { maybeAutoMigrate({ root, privateRoot }) } catch { /* 迁移扫描失败不拦启动 */ }
  return report
}
