/* sys-deploy-payload.ts — 把 v2 节点包与工作流投放进「已安装」的 Aziya；装机后两个落点不同目录（见 CLAUDE.md §3）：- 节点包：<安装目录>/node-packages/<id>/   （exe 旁，launcher 启动时已 mkdir + W_OK）；- 工作流：<数据根>/workflows/<page>.json    （默认 ~/.aziya/data，不是安装目录）；用法（一行）：npm run deploy -- --pkg=<v2包目录> [--workflow=<json>] --apply；等价于直接调用脚本：node src/sys-deploy-payload.ts --pkg=<dir> \；[--exe-dir=<dir>] [--workflow=<file.json>] [--data-root=<dir>] [--apply] [--force]；--exe-dir 缺省 = 本平台默认安装目录（Windows 用户级 AppData\Local\Programs\Aziya；macOS / Linux 按 electron-builder 默认位置推导）；非标准安装位置才需要显式给；默认 dry-run：只校验和打印计划，不写盘。--apply 才真正复制；同名目标默认拒绝覆盖；--force 才允许覆盖（用于升级已装包） */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { checkPackageContract, PACKAGE_CONTRACT_FILE } from './shell-package-contract.ts'

const PAGE_RE = /^[A-Za-z0-9_-]{1,64}$/
/** 规则本体在仓库里那一份（deploy 用它给缺 R7 副本的包补上） */
const RULE_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node-packages', PACKAGE_CONTRACT_FILE)

/** R7：包必须自带规则副本。缺了就补 —— 让写包的人少踩一次坑，而不是被闸拦一次。 */
function ensureRuleCopy(dir: string, apply: boolean): 'present' | 'would-add' | 'added' | 'no-source' {
  const target = path.join(dir, PACKAGE_CONTRACT_FILE)
  if (fs.existsSync(target)) return 'present'
  if (!fs.existsSync(RULE_SOURCE)) return 'no-source'
  if (!apply) return 'would-add'
  fs.copyFileSync(RULE_SOURCE, target)
  return 'added'
}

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

function validatePackage(src: string, opts: { expectRuleCopyAuto?: boolean } = {}): { id: string; types: string[]; bytes: number; workflows: number } {
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error(`包目录不存在：${src}`)
  if (!fs.existsSync(path.join(src, 'package.json'))) throw new Error(`缺少 package.json：${src}`)
  // 契约判定只有一份实现（与运行时闸、check:package 同源）：投放这一步就挡，别等装机器上才发现
  const check = checkPackageContract(src, { expectRuleCopyAuto: opts.expectRuleCopyAuto })
  if (!check.ok) throw new Error(`契约未通过（node-packages/PACKAGE-CONTRACT.md）：\n  ${check.errors.join('\n  ')}`)
  for (const warning of check.warnings) console.warn(`  ⚠ ${warning}`)
  const manifest = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8')) as Record<string, any>
  return { id: String(manifest.id), types: manifest.types as string[], bytes: check.bytes, workflows: check.workflows.length }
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
  const rule = ensureRuleCopy(args.pkg, args.apply)
  if (rule === 'added') console.log(`R7 已补规则副本：${args.pkg}\\${PACKAGE_CONTRACT_FILE}`)
  else if (rule === 'would-add') console.log(`R7 包内缺 ${PACKAGE_CONTRACT_FILE}，--apply 时会自动补一份`)
  else if (rule === 'no-source') console.warn(`⚠ 仓库里找不到 ${PACKAGE_CONTRACT_FILE}，无法自动补 R7 副本`)
  const pkg = validatePackage(args.pkg, { expectRuleCopyAuto: true })
  const pkgDest = path.join(args.exeDir, 'node-packages', pkg.id)
  const wf = args.workflow ? validateWorkflow(args.workflow) : undefined
  const wfDest = wf ? path.join(args.dataRoot, 'workflows', `${wf.page}.json`) : undefined

  console.log('=== 投放计划 ===')
  console.log(`节点包  ${args.pkg}`)
  console.log(`     → ${pkgDest}  (${pkg.types.length} 型, ${(pkg.bytes / 1024).toFixed(1)} KB)`)
  // 预设工作流随包走：壳启动时物化到工作流目录（PACKAGE-CONTRACT.md R1）；--workflow 只用于「额外再放一张图」，不是包内预设工作流的必经之路
  if (pkg.workflows) console.log(`预设工作流 ${pkg.workflows} 张（包内 workflows/，重启后由壳物化到工作流目录）`)
  if (wf && wfDest) {
    console.log(`附带工作流  ${args.workflow}`)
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
