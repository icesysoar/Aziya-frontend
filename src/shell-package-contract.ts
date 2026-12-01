/* shell-package-contract.ts —— 节点包契约的**唯一可执行定义**（`node-packages/PACKAGE-CONTRACT.md` 的代码面）；为什么要有这一格：规则写在文档里，写包的人可以假装没看见；闸装在三个地方各写一遍；三处口径迟早会漂。所以判定只有这一份实现，三处调用者（扫描接口 / 后端执行器装载；`npm run check:package`）都调它 —— 文档与代码同一个版本号；它**只能跑在 Node 侧**（读文件系统、读 builtin 模块表）：渲染层拿不到 fs，前端那道闸；读的是后端扫描接口回传的 `conformance` 结果，不自己重算；判定的是 R1/R2 与目录形状这些**静态可判**的项。运行期项（import 求值期副作用、；register 里的端口类型、defaults 键）留在 `sys-check-shell-package.ts` —— 那里要真跑；一次模块，扫描接口每次请求都跑一遍会把后端拖死 */
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
import { PACKAGE_FILE_EXTS } from './sys-package-protocol.ts'

/** 契约版本：文档第 0 节那句「contract-N」与这里同源，改规则必须同时改两处。 */
export const SHELL_PACKAGE_CONTRACT_VERSION = '3'
/** R7：包内必须自带规则副本，文件名固定 */
export const PACKAGE_CONTRACT_FILE = 'PACKAGE-CONTRACT.md'
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
const PAGE_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface ContractWorkflowRef {
  /** 相对包根的路径（posix 分隔），就是 manifest.workflows 里那一项 */
  file: string
  /** 物化到工作流目录时用的页面名 */
  page: string
  nodes: number
  edges: number
  /** 这张图用到的节点类型（去重） */
  types: string[]
}

export interface PackageContractCheck {
  id: string
  ok: boolean
  /** 阻断项：命中任一条，这个包不装载 */
  errors: string[]
  /** 提示项：不拦，但会显示在面板上 */
  warnings: string[]
  types: string[]
  workflows: ContractWorkflowRef[]
  permissions: string[]
  hasServer: boolean
  bytes: number
}

const BUILTIN = new Set<string>([...builtinModules, ...builtinModules.map((name) => 'node:' + name)])

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function isUnder(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      out.push(...listFiles(file, base))
    } else if (entry.isFile()) {
      out.push(path.relative(base, file).split(path.sep).join('/'))
    }
  }
  return out
}

/* 从源码里抠出所有模块说明符。正则而非 AST：包入口是我们自己规定的 ESM 形状；而这里要挡的是"偷偷引了包外的东西"，宁可多报（多报的会被人工判掉）不可漏报；`import.meta` 不会被误伤 —— 三支都要求后面跟引号 */
function specifiersOf(source: string): string[] {
  const out: string[] = []
  const patterns = [
    /(?:^|[^\w$.])(?:import|export)\s+(?:[\s\S]*?\sfrom\s*)?['"]([^'"]+)['"]/g,
    /(?:^|[^\w$.])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /(?:^|[^\w$.])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(source))) out.push(m[1])
  }
  return out
}

function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec)
  const candidates = [base, base + '.mjs', base + '.js', base + '.json', path.join(base, 'index.mjs'), path.join(base, 'index.js')]
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate
  return null
}

/** R2：包内代码只许引 ① node 内置 ② 包内相对文件 ③ 包内 node_modules 里的第三方 */
function checkImports(dir: string, entryFiles: string[]): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  const queue = entryFiles.map((name) => path.join(dir, name))
  while (queue.length) {
    const file = queue.shift() as string
    if (seen.has(file)) continue
    seen.add(file)
    if (seen.size > 400) { errors.push('包内文件过多（>400），无法完成依赖闭包检查'); break }
    let source: string
    try { source = fs.readFileSync(file, 'utf8') } catch { continue }
    const where = path.relative(dir, file).split(path.sep).join('/')
    for (const spec of specifiersOf(source)) {
      if (BUILTIN.has(spec)) continue
      if (/^(https?|file|data):/i.test(spec)) {
        errors.push(`R2 ${where} 引用了包外地址：${spec}（依赖必须随包交付）`)
        continue
      }
      if (path.isAbsolute(spec) || /^[A-Za-z]:[\\/]/.test(spec)) {
        errors.push(`R2 ${where} 使用了绝对路径：${spec}（换个盘就不存在）`)
        continue
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = resolveRelative(file, spec)
        if (!target) { errors.push(`R2 ${where} 引用的文件不存在：${spec}`); continue }
        if (!isUnder(dir, target)) { errors.push(`R2 ${where} 越出包根：${spec}`); continue }
        if (/\.(mjs|js)$/.test(target)) queue.push(target)
        continue
      }
      // 裸包名：只认包内 node_modules（壳不会帮你装依赖）
      const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
        errors.push(`R2 ${where} 引用了包外第三方：${spec}（请把依赖放进本包 node_modules/ 或事先打包进来）`)
      }
    }
  }
  return errors
}

/** R1：至少一张预设工作流，且图里每个节点都是本包声明过的类型 */
function checkWorkflows(dir: string, manifest: ShellPackageManifest, seenPages?: Map<string, string>): { errors: string[]; workflows: ContractWorkflowRef[] } {
  const errors: string[] = []
  const workflows: ContractWorkflowRef[] = []
  const declared = Array.isArray(manifest.workflows) ? manifest.workflows : []
  const local = new Set(manifest.types)
  for (const rel of declared) {
    const file = path.resolve(dir, rel)
    if (!isUnder(dir, file)) { errors.push(`R1 workflows 路径越出包根：${rel}`); continue }
    if (!fs.existsSync(file)) { errors.push(`R1 workflows 声明的文件不存在：${rel}`); continue }
    let doc: Record<string, unknown>
    try {
      const parsed = readJson(file)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
      doc = parsed as Record<string, unknown>
    } catch (error) {
      errors.push(`R1 ${rel} 不是合法工作流 JSON：${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const nodes = Array.isArray(doc.nodes) ? doc.nodes as Array<Record<string, unknown>> : []
    if (!nodes.length) { errors.push(`R1 ${rel} 没有节点（预设工作流必须是能直接打开的完整图）`); continue }
    const types = new Set<string>()
    for (const node of nodes) {
      const type = String(node?.type || '')
      if (!type) { errors.push(`R1 ${rel} 有节点缺 type：${String(node?.id || '?')}`); continue }
      types.add(type)
      if (!local.has(type)) {
        errors.push(`R1 ${rel} 用了非本包节点 ${type} —— 预设工作流只能由本包 types 构成（否则删包后这张图会留悬空节点）`)
      }
    }
    const rawPage = String(doc.page || path.basename(rel).replace(/\.json$/i, '')).trim()
    if (!PAGE_RE.test(rawPage)) { errors.push(`R1 ${rel} 的 page 名不合法：${rawPage}（只允许字母数字下划线连字符，≤64）`); continue }
    if (seenPages) {
      const owner = seenPages.get(rawPage)
      if (owner && owner !== manifest.id) errors.push(`R1 工作流页面 ${rawPage} 与包 ${owner} 撞名（page 必须全局唯一）`)
      else seenPages.set(rawPage, manifest.id)
    }
    workflows.push({
      file: rel.split(path.sep).join('/'),
      page: rawPage,
      nodes: nodes.length,
      edges: Array.isArray(doc.edges) ? doc.edges.length : 0,
      types: [...types].sort(),
    })
  }
  return { errors, workflows }
}

/** R7：包内必须自带本契约副本，且版本不落后于壳 */
function checkRuleCopy(dir: string): string[] {
  const file = path.join(dir, PACKAGE_CONTRACT_FILE)
  if (!fs.existsSync(file)) {
    return [`R7 包内缺 ${PACKAGE_CONTRACT_FILE}（规则必须随包走：从 <安装目录>/node-packages/ 复制一份到包根）`]
  }
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch {
    return [`R7 ${PACKAGE_CONTRACT_FILE} 读不出来（权限或编码问题）`]
  }
  // 文档首屏写着 `契约版本：contract-N`；抓最大的那个数字，认最新口径
  let version = 0
  for (const m of text.matchAll(/contract-(\d+)/g)) version = Math.max(version, Number(m[1]))
  const current = Number(SHELL_PACKAGE_CONTRACT_VERSION)
  if (!version) return [`R7 ${PACKAGE_CONTRACT_FILE} 里找不到 contract-N 版本标记（是不是只留了链接或删节了？）`]
  if (version < current) {
    return [`R7 包内规则副本是 contract-${version}，壳当前是 contract-${current}：把新版 ${PACKAGE_CONTRACT_FILE} 复制进去再交付`]
  }
  return []
}

/** 目录形状：残留文件、死资源、支持的资产类型、体积 */
function checkShape(dir: string): { errors: string[]; warnings: string[]; bytes: number } {
  const errors: string[] = []
  const warnings: string[] = []
  const files = listFiles(dir)
  const junkRe = /(\.bak($|-)|\.bak-|\.orig$|\.tmp$|\.temp$|~$|^\.DS_Store$|^Thumbs\.db$)/i
  for (const rel of files) {
    const name = path.basename(rel)
    if (junkRe.test(name)) errors.push(`R4 包内残留备份/临时文件：${rel}（安装版不是工作区）`)
  }
  const assets = files.filter((rel) => rel.startsWith('assets/'))
  for (const rel of assets) {
    if (!PACKAGE_FILE_EXTS.includes(path.extname(rel).toLowerCase())) errors.push(`assets 文件类型不支持：${rel}`)
  }
  if (assets.length) {
    const code = files.filter((rel) => /\.(mjs|js)$/.test(rel) && !rel.startsWith('node_modules/') && !rel.startsWith('assets/'))
      .map((rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8') } catch { return '' } })
      .join('\n')
    const dead = assets.filter((rel) => !code.includes(rel) && !code.includes(rel.replace(/^assets\//, '')))
    if (dead.length) errors.push(`assets 未被任何入口引用：${dead.join('、')}（死资源请删除或真正用起来）`)
  }
  let bytes = 0
  for (const rel of files) { try { bytes += fs.statSync(path.join(dir, rel)).size } catch { /* 读不到不计 */ } }
  if (bytes > MAX_PACKAGE_BYTES) errors.push(`包体积 ${(bytes / 1048576).toFixed(1)}MB 超过 50MB 上限`)
  if (files.some((rel) => rel.startsWith('src/'))) warnings.push('包内带 src/ 源码目录：可以留，但请确认它确实是运行时需要的')
  return { errors, warnings, bytes }
}

export interface ContractOptions {
  /** 跨包页面撞名表（扫描一个根时由调用方共享，同一个包单独校验可不传） */
  seenPages?: Map<string, string>
  /** 部署工具专用：它会在投放前自动补 R7 副本，所以「缺副本」不当场判红（避免自己把自己拦住） */
  expectRuleCopyAuto?: boolean
}

/* 判定一只包。`dir` 必须是包目录本身（目录名已等于 manifest.id 才叫合规包）；这里的失败一律是**阻断**：调用方不许"记一条警告然后照跑" */
export function checkPackageContract(dir: string, opts: ContractOptions = {}): PackageContractCheck {
  const id = path.basename(dir)
  const out: PackageContractCheck = { id, ok: false, errors: [], warnings: [], types: [], workflows: [], permissions: [], hasServer: false, bytes: 0 }
  const manifestFile = path.join(dir, 'package.json')
  if (!fs.existsSync(manifestFile)) { out.errors.push('缺 package.json'); return out }
  let manifest: ShellPackageManifest
  try {
    const parsed = readJson(manifestFile)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
    manifest = parsed as ShellPackageManifest
  } catch (error) {
    out.errors.push(`package.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
    return out
  }
  out.errors.push(...checkShellPackageManifest(manifest).map((error) => `manifest：${error}`))
  out.types = Array.isArray(manifest.types) ? manifest.types.map(String) : []
  out.permissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
  if (manifest.id !== id) out.errors.push(`R5 目录名 ${id} 与 manifest.id ${String(manifest.id)} 不一致（目录名是唯一身份）`)

  const entry = path.join(dir, 'index.mjs')
  if (!fs.existsSync(entry)) out.errors.push('缺 index.mjs（前端入口是硬要求）')
  const serverFile = path.join(dir, 'server.mjs')
  out.hasServer = !!manifest.server
  if (manifest.server && !fs.existsSync(serverFile)) out.errors.push('manifest 声明了 server，但缺 server.mjs')

  const wf = checkWorkflows(dir, manifest, opts.seenPages)
  out.workflows = wf.workflows
  out.errors.push(...wf.errors)

  const entryFiles = ['index.mjs', ...(manifest.server ? ['server.mjs'] : [])].filter((name) => fs.existsSync(path.join(dir, name)))
  out.errors.push(...checkImports(dir, entryFiles))
  const ruleErrors = checkRuleCopy(dir)
  // 部署工具会自动补副本：缺文件这一条它自己兜，但「版本落后」仍然要报（那是内容问题，不是漏拷）
  out.errors.push(...(opts.expectRuleCopyAuto ? ruleErrors.filter((e) => !e.includes('缺 ')) : ruleErrors))

  const shape = checkShape(dir)
  out.errors.push(...shape.errors)
  out.warnings.push(...shape.warnings)
  out.bytes = shape.bytes

  out.ok = out.errors.length === 0
  return out
}

/** 扫描整个包根：一次跑完，页面撞名表在包之间共享 */
export function checkPackageRoot(root: string): PackageContractCheck[] {
  if (!root || !fs.existsSync(root)) return []
  const seenPages = new Map<string, string>()
  const out: PackageContractCheck[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_') || entry.name === 'node_modules') continue
    if (!fs.existsSync(path.join(root, entry.name, 'package.json'))) continue
    out.push(checkPackageContract(path.join(root, entry.name), { seenPages }))
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}
