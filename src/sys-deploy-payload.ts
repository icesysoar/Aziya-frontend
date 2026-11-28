/**
 * sys-deploy-payload.ts — 把 v2 节点包与工作流投放进「已安装」的 Aziya
 * ===========================================================================
 * 装机后两个落点不同目录（见 CLAUDE.md §3）：
 *   - 节点包：<安装目录>/node-packages/<id>/   （exe 旁，launcher 启动时已 mkdir + W_OK）
 *   - 工作流：<数据根>/workflows/<page>.json    （默认 ~/.aziya/data，不是安装目录）
 *
 * 用法（一行）：
 *   npm run deploy -- --pkg=<v2包目录> [--workflow=<json>] --apply
 *
 * 等价于直接调用脚本：
 *   node src/sys-deploy-payload.ts --pkg=<dir> \
 *        [--exe-dir=<dir>] [--workflow=<file.json>] [--data-root=<dir>] [--apply] [--force]
 *
 * --exe-dir 缺省 = 本平台默认安装目录（Windows 用户级 AppData\Local\Programs\Aziya；
 * macOS / Linux 按 electron-builder 默认位置推导）；非标准安装位置才需要显式给。
 * 默认 dry-run：只校验和打印计划，不写盘。--apply 才真正复制。
 * 同名目标默认拒绝覆盖；--force 才允许覆盖（用于升级已装包）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PAGE_RE = /^[A-Za-z0-9_-]{1,64}$/

interface Args {
  exeDir: string
  pkg: string
  workflow?: string
  dataRoot: string
  apply: boolean
  force: boolean
}

/** 缺省安装目录：与 NSIS 用户级安装 / electron-builder 默认落点一致。
 *  只做路径推导，不访问磁盘；非标准位置请用 --exe-dir 覆盖。 */
function defaultExeDir(): string {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    return path.join(local, 'Programs', 'Aziya')
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Applications', 'Aziya.app')
  return path.join(os.homedir(), 'Aziya')
}

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | undefined => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`))
    return hit ? hit.slice(name.length + 3) : undefined
  }
  const exeDir = get('exe-dir') || defaultExeDir()
  const pkg = get('pkg')
  if (!pkg) {
    throw new Error('缺少必需参数：--pkg=<v2包目录>（安装目录默认 ' + exeDir + '，非标准位置另加 --exe-dir=<dir>）')
  }
  return {
    exeDir: path.resolve(exeDir),
    pkg: path.resolve(pkg),
    workflow: get('workflow') ? path.resolve(get('workflow')!) : undefined,
    dataRoot: get('data-root') ? path.resolve(get('data-root')!) : path.join(os.homedir(), '.aziya', 'data'),
    apply: argv.includes('--apply'),
    force: argv.includes('--force'),
  }
}

function dirBytes(dir: string): number {
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += dirBytes(full)
    else if (entry.isFile()) total += fs.statSync(full).size
  }
  return total
}

function validatePackage(src: string): { id: string; types: string[]; bytes: number } {
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error(`包目录不存在：${src}`)
  const manifestPath = path.join(src, 'package.json')
  if (!fs.existsSync(manifestPath)) throw new Error(`缺少 package.json：${src}`)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, any>
  if (manifest.specVersion !== 2) throw new Error(`specVersion 必须为 2（实得 ${String(manifest.specVersion)}）`)
  if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) throw new Error(`id 非法：${String(manifest.id)}`)
  if (path.basename(src) !== manifest.id) throw new Error(`目录名 ${path.basename(src)} 与 manifest.id ${manifest.id} 不一致`)
  if (!Array.isArray(manifest.types) || manifest.types.length === 0) throw new Error('types 必须是非空数组')
  if (!fs.existsSync(path.join(src, 'index.mjs'))) throw new Error('缺少入口 index.mjs')
  const bytes = dirBytes(src)
  if (bytes > MAX_PACKAGE_BYTES) throw new Error(`包体积 ${bytes} 超过 50MB 上限`)
  return { id: manifest.id, types: manifest.types as string[], bytes }
}

function validateWorkflow(file: string): { page: string; nodes: number; edges: number } {
  if (!fs.existsSync(file)) throw new Error(`工作流文件不存在：${file}`)
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>
  if (!Array.isArray(doc.nodes) || doc.nodes.length === 0) throw new Error('nodes 必须是非空数组')
  for (const n of doc.nodes) {
    if (!n || typeof n.id !== 'string' || !n.id || !n.type) throw new Error(`节点缺 id/type：${JSON.stringify(n && n.id)}`)
  }
  const rawPage = String(doc.page || path.basename(file).replace(/\.json$/i, '')).trim()
  const page = PAGE_RE.test(rawPage) ? rawPage : path.basename(file).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
  return { page, nodes: doc.nodes.length, edges: Array.isArray(doc.edges) ? doc.edges.length : 0 }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2))
  if (!fs.existsSync(args.exeDir)) {
    throw new Error(`安装目录不存在：${args.exeDir}（非标准安装位置请显式给 --exe-dir=<dir>）`)
  }
  const pkg = validatePackage(args.pkg)
  const pkgDest = path.join(args.exeDir, 'node-packages', pkg.id)
  const wf = args.workflow ? validateWorkflow(args.workflow) : undefined
  const wfDest = wf ? path.join(args.dataRoot, 'workflows', `${wf.page}.json`) : undefined

  console.log('=== 投放计划 ===')
  console.log(`节点包  ${args.pkg}`)
  console.log(`     → ${pkgDest}  (${pkg.types.length} 型, ${(pkg.bytes / 1024).toFixed(1)} KB)`)
  if (wf && wfDest) {
    console.log(`工作流  ${args.workflow}`)
    console.log(`     → ${wfDest}  (${wf.nodes} 节点, ${wf.edges} 边)`)
  }
  console.log(`模式    ${args.apply ? 'APPLY（写盘）' : 'DRY-RUN（不写盘）'}${args.force ? ' + FORCE（可覆盖）' : ''}`)

  const targets = [pkgDest, ...(wfDest ? [wfDest] : [])]
  const existing = targets.filter((t) => fs.existsSync(t))
  if (existing.length && !args.force) {
    throw new Error(`目标已存在，默认不覆盖（加 --force）：\n  ${existing.join('\n  ')}`)
  }
  if (!args.apply) {
    console.log('\nDRY-RUN 通过。加 --apply 执行；--data-root 可指定工作区数据根。')
    return
  }

  fs.mkdirSync(path.dirname(pkgDest), { recursive: true })
  fs.cpSync(args.pkg, pkgDest, { recursive: true, force: args.force })
  if (wf && wfDest && args.workflow) {
    fs.mkdirSync(path.dirname(wfDest), { recursive: true })
    fs.copyFileSync(args.workflow, wfDest)
  }
  console.log('\n投放完成。下一步：')
  console.log('  1. 重启应用，或点节点包面板的 ⟳ 重扫。')
  console.log('  2. 看启动自检 packagesMode=external；确认新节点在 shell_node_catalog 可见。')
  console.log('  3. 再打开/导入引用这些 type 的工作流（先包后图）。')
}

try {
  main()
} catch (error) {
  console.error(`[deploy] ${(error as Error).message}`)
  process.exitCode = 1
}
