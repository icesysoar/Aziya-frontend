/* sys-pack-package.ts — 把 v2 节点包目录打成 .azpkg 分发文件（ZIP 容器，Windows 自带 tar.exe/bsdtar 读写，零新依赖）；用法：npm run pack:package -- <包目录> [--out=<输出目录>] [--force]；缺省 --out = 包目录的父目录；产出名 <manifest.id>-<version>.azpkg；--force 只跳过「输出文件已存在」，永不跳过契约闸（R1–R7 不过闸拒绝打包）；接收方导入：节点包面板「导入 .azpkg」（POST /api/node-packages/import），或把压缩包解压出的根层文件放进 node-packages/<id>/ */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { checkPackageContract } from './shell-package-contract.ts'

const EXCLUDES = ['.git', '.tmp', '.DS_Store', 'Thumbs.db']
// bsdtar 的 --exclude 支持 glob；*.log 单列（.git/.tmp 整目录）
const EXCLUDE_GLOBS = ['*.log']

function parseArgs(argv: string[]): { pkg: string; out: string; force: boolean } {
  const get = (name: string): string | undefined => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`))
    return hit ? hit.slice(name.length + 3) : undefined
  }
  const pkg = get('pkg') || argv.find((a) => !a.startsWith('--'))
  if (!pkg) throw new Error('缺少包目录：npm run pack:package -- <包目录> [--out=<dir>] [--force]')
  const dir = path.resolve(pkg)
  const outDir = get('out') ? path.resolve(get('out')!) : path.dirname(dir)
  return { pkg: dir, out: outDir, force: argv.includes('--force') }
}

function semverLt(a: string, b: string): boolean {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) < (pb[i] || 0)) return true; if ((pa[i] || 0) > (pb[i] || 0)) return false }
  return false
}

/** 版本比较导出给导入路由复用（needsForce 提示「升级/降级」文案） */
export function compareVersions(a: string, b: string): 'lt' | 'eq' | 'gt' { return semverLt(a, b) ? 'lt' : semverLt(b, a) ? 'gt' : 'eq' }

function main(): void {
  const args = parseArgs(process.argv.slice(2))
  if (!fs.existsSync(args.pkg) || !fs.statSync(args.pkg).isDirectory()) throw new Error(`包目录不存在：${args.pkg}`)
  const manifestFile = path.join(args.pkg, 'package.json')
  if (!fs.existsSync(manifestFile)) throw new Error(`缺少 package.json：${args.pkg}`)
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Record<string, any>
  const id = String(manifest.id || '')
  const version = String(manifest.version || '0.0.0')
  if (!id) throw new Error('package.json 缺 id')
  console.log(`[pack] 校验 package.json … OK（id=${id} v${version}, types=${Array.isArray(manifest.types) ? manifest.types.length : 0}）`)
  const check = checkPackageContract(args.pkg)
  if (!check.ok) throw new Error(`契约未通过（node-packages/PACKAGE-CONTRACT.md）—— 打包中止：\n  ${check.errors.join('\n  ')}`)
  for (const warning of check.warnings) console.warn(`  ⚠ ${warning}`)
  console.log('[pack] 契约 R1–R7 … OK')

  const outName = `${id}-${version}.azpkg`
  const outFile = path.join(args.out, outName)
  fs.mkdirSync(args.out, { recursive: true })
  if (fs.existsSync(outFile) && !args.force) throw new Error(`输出已存在（加 --force 覆盖）：${outFile}`)

  // tar.exe（bsdtar）按扩展名定写入格式：.azpkg 不是已知后缀，先产 .zip 再改名
  const tmpZip = path.join(args.out, `.${outName}.${process.pid}.zip`)
  const argvTar = ['-a', '-c', '-f', tmpZip]
  for (const e of EXCLUDES) argvTar.push(`--exclude=${e}`)
  for (const g of EXCLUDE_GLOBS) argvTar.push(`--exclude=${g}`)
  argvTar.push('.')
  try {
    execFileSync('tar', argvTar, { cwd: args.pkg, stdio: 'pipe', shell: false })
  } catch (error) {
    try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip) } catch { /* 清理失败不掩盖原错误 */ }
    throw new Error(`tar.exe 打包失败（Windows 10+ 自带；报错：${(error as Error).message}）`)
  }
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile)
  fs.renameSync(tmpZip, outFile)
  console.log(`[pack] 完成：${outFile}（${(fs.statSync(outFile).size / 1024).toFixed(1)} KB）`)
}

try {
  main()
} catch (error) {
  console.error(`[pack] ${(error as Error).message}`)
  process.exitCode = 1
}
