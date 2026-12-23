/* sys-pack-package.ts — 把 v2 节点包目录打成 .azpkg 分发文件（ZIP 容器，Windows 自带 tar.exe/bsdtar 读写，零新依赖）；用法：npm run pack:package -- <包目录> [--out=<输出目录>] [--force]；缺省 --out = 包目录的父目录；产出名 <manifest.id>-<version>.azpkg；--force 只跳过「输出文件已存在」，永不跳过契约闸（R1–R7 不过闸拒绝打包）；接收方导入：节点包面板「导入 .azpkg」（POST /api/node-packages/import），或把压缩包解压出的根层文件放进 node-packages/<id>/ */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { checkPackageContract } from './shell-package-contract.ts'
import { semverCompare } from './sys-version-source.ts'
import { tarBinary } from './core-tar.ts'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { makeDistributedBlueprintFile, blueprintDependenciesOf } from './blueprint-azpkg.ts'
import { readBlueprintHdaMeta } from './blueprint-hda.ts'

const EXCLUDES = ['.git', '.tmp', '.DS_Store', 'Thumbs.db']
// bsdtar 的 --exclude 支持 glob；*.log 单列（.git/.tmp 整目录）
const EXCLUDE_GLOBS = ['*.log']

function parseArgs(argv: string[]): { pkg: string; out: string; force: boolean; blueprint: string; namespace: string } {
  const get = (name: string): string | undefined => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`))
    return hit ? hit.slice(name.length + 3) : undefined
  }
  const blueprint = get('blueprint') || ''
  const pkg = get('pkg') || argv.find((a) => !a.startsWith('--'))
  if (!blueprint && !pkg) throw new Error('缺少包目录或 --blueprint：npm run pack:package -- <包目录> [--blueprint=<定义.json>] [--namespace=<ns>] [--out=<dir>] [--force]')
  const dir = pkg ? path.resolve(pkg) : path.resolve(blueprint)
  const outDir = get('out') ? path.resolve(get('out')!) : path.dirname(dir)
  return { pkg: dir, out: outDir, force: argv.includes('--force'), blueprint: blueprint ? path.resolve(blueprint) : '', namespace: get('namespace') || '' }
}

/** R16：把单份蓝图定义包成一只合规的最小 v2 节点包，再走同一套打包/契约闸 */
function makeBlueprintWrapper(blueprintFile: string, namespace: string): { dir: string; tmp: string; id: string } {
  if (!fs.existsSync(blueprintFile)) throw new Error(`蓝图定义文件不存在：${blueprintFile}`)
  const raw = JSON.parse(fs.readFileSync(blueprintFile, 'utf8')) as Record<string, any>
  const def = raw.definition && typeof raw.definition === 'object' ? raw.definition : raw
  const meta = readBlueprintHdaMeta(def)
  const ns = (namespace || String(meta.namespace || '') || String(def.name || 'bp')).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'bp-pack'
  if (ns === 'shell' || ns === 'user') throw new Error('保留归属前缀不能作为分包命名空间：' + ns)
  const semver = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(meta.assetVersion)
  const pkgVersion = semver ? `${semver[1]}.${semver[2] || '0'}.${semver[3] || '0'}` : '1.0.0'
  const distribute = makeDistributedBlueprintFile(def, ns)
  const bpName = String(distribute.name || distribute.id || 'blueprint').replace(/[^A-Za-z0-9._-]+/g, '-') || 'blueprint'
  const bpRel = `blueprints/${bpName}.json`
  const type = `${ns}.blueprint`
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'azpkg-blueprint-'))
  const dir = path.join(tmp, ns)
  fs.mkdirSync(path.join(dir, 'blueprints'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  fs.writeFileSync(path.join(dir, bpRel), JSON.stringify(distribute, null, 2))
  const manifest: Record<string, unknown> = {
    specVersion: 2, id: ns, name: String(distribute.display_name || distribute.name || ns),
    version: pkgVersion, description: '随包分发的蓝图资产', category: '蓝图', entry: 'index.mjs',
    types: [type], workflows: ['workflows/blueprint.json'], blueprints: [bpRel],
  }
  const deps = blueprintDependenciesOf(distribute).filter((t) => t.split('.')[0] !== ns)
  const depIds = [...new Set(deps.map((t) => t.split('.')[0]).filter((id) => id && id !== 'shell'))]
  if (depIds.length) throw new Error('蓝图依赖了其他包类型，请先把蓝图放进对应节点包目录打包（缺依赖不能静默悬空）：' + deps.join('、'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  fs.writeFileSync(path.join(dir, 'index.mjs'), `export function register(ctx) { ctx.registerNode({ type: ${JSON.stringify(type)}, title: ${JSON.stringify(manifest.name)}, category: '蓝图', execute: async () => ({}) }); }\n`)
  fs.writeFileSync(path.join(dir, 'workflows', 'blueprint.json'), JSON.stringify({ name: manifest.name, nodes: [{ id: 'bp_1', type, position: { x: 120, y: 120 }, data: { widgetValues: {} } }], edges: [] }, null, 2))
  const contract = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'node-packages', 'PACKAGE-CONTRACT.md')
  fs.copyFileSync(contract, path.join(dir, 'PACKAGE-CONTRACT.md'))
  return { dir, tmp, id: ns }
}

/** 版本比较导出给导入路由复用（needsForce 提示「升级/降级」文案）；尺子只有一把 */
export function compareVersions(a: string, b: string): 'lt' | 'eq' | 'gt' {
  const d = semverCompare(a, b)
  return d < 0 ? 'lt' : d > 0 ? 'gt' : 'eq'
}

function main(): void {
  const args = parseArgs(process.argv.slice(2))
  const wrapper = args.blueprint ? makeBlueprintWrapper(args.blueprint, args.namespace) : null
  const pkgDir = wrapper ? wrapper.dir : args.pkg
  try {
  if (!fs.existsSync(pkgDir) || !fs.statSync(pkgDir).isDirectory()) throw new Error(`包目录不存在：${pkgDir}`)
  const manifestFile = path.join(pkgDir, 'package.json')
  if (!fs.existsSync(manifestFile)) throw new Error(`缺少 package.json：${pkgDir}`)
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Record<string, any>
  const id = String(manifest.id || '')
  const version = String(manifest.version || '0.0.0')
  if (!id) throw new Error('package.json 缺 id')
  console.log(`[pack] 校验 package.json … OK（id=${id} v${version}, types=${Array.isArray(manifest.types) ? manifest.types.length : 0}）`)
  const check = checkPackageContract(pkgDir)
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
    execFileSync(tarBinary(), argvTar, { cwd: pkgDir, stdio: 'pipe', shell: false })
  } catch (error) {
    try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip) } catch { /* 清理失败不掩盖原错误 */ }
    throw new Error(`tar.exe 打包失败（Windows 10+ 自带；报错：${(error as Error).message}）`)
  }
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile)
  fs.renameSync(tmpZip, outFile)
  console.log(`[pack] 完成：${outFile}（${(fs.statSync(outFile).size / 1024).toFixed(1)} KB）`)
  } finally {
    if (wrapper) { try { fs.rmSync(wrapper.tmp, { recursive: true, force: true }) } catch { /* 临时包装目录清不掉不影响产物 */ } }
  }
}

try {
  main()
} catch (error) {
  console.error(`[pack] ${(error as Error).message}`)
  process.exitCode = 1
}
