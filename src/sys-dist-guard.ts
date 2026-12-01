/* sys-dist-guard.ts —— 成品目录唯一化守卫（**全自动**，2026-11-29 用户裁定第二版）；用户裁定：安装包输出固定在仓根 `out/`，每次打包自动清掉旧版本，不需要人再敲任何清理命令；所以本脚本默认就是「清」：--sweep（默认）  ① 删掉仓根一切 `dist-*` 成品目录（历史遗留，git 里只有源码，旧包无价值）；② 删掉 ad-hoc 的 `dist-electron/builder-*.yml`（那是「换目录绕开 EBUSY」的入口）；③ 删掉 `out/` 里**非当前版本**的安装包（`Aziya-0.1.0-*.exe` 之类；builder 不会清，留着就是老版本残骸）；被占用时先查句柄：本仓进程自动结束，仓外进程只点名不动（见 sys-dist-locks.ts）；--assert        只读：验证 `directories.output` 就是 `out`，列出待清项但**不删；--prune         等同于 --sweep（保留旧名，历史命令不失效）；删不掉时的态度：**永不阻断打包**。遗留物不是本次交付物，可能是仓外进程（编辑器索引、杀毒扫描）；临时握着句柄；`out/` 自身清不干净由 sys-dist-clean 在打包前拦（那时还没产出，必须停）；用法：node src/sys-dist-guard.ts [--sweep|--assert|--prune]；退出码：0 = 通过；1 = 配置不对（output 不是 out） */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { removeTree, describeLockers, type Locker } from './sys-dist-locks.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG = path.join(ROOT, 'dist-electron', 'electron-builder.yml')
const OUT = path.join(ROOT, 'out')
// 保留：out = 交付物；dist = 渲染层构建产物；dist-electron = 配置与入口
const KEEP = new Set(['out', 'dist', 'dist-electron'])
const MODE = process.argv.includes('--assert') ? 'assert' : 'sweep'

/** 从 yml 里读 `directories.output`：只在 directories 段内找，避免误吃别处的 output */
function readOutputDir(file: string): string | null {
  if (!fs.existsSync(file)) return null
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((l) => /^directories:\s*$/.test(l))
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]
    if (/^\S/.test(line)) break // 回到顶层键，directories 段结束
    const hit = /^\s+output:\s*(\S+)\s*$/.exec(line)
    if (hit) return hit[1].replace(/^['"]|['"]$/g, '')
  }
  return null
}

function dirBytes(dir: string): number {
  let total = 0
  const walk = (current: string): void => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const full = path.join(current, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.isFile()) {
        try {
          total += fs.statSync(full).size
        } catch {
          /* 读不到大小就不计入 */
        }
      }
    }
  }
  walk(dir)
  return total
}

const bytes = (n: number): string => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 / 1024).toFixed(0)} MB`)

/** 仓根下所有「成品」目录：dist-* 除 dist / dist-electron（历史遗留：dist-out / dist-v0XX 等） */
function strayOutputDirs(): string[] {
  return fs
    .readdirSync(ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('dist-') && !KEEP.has(e.name))
    .map((e) => e.name)
    .sort()
}

/** ad-hoc 打包配置：除唯一那份 electron-builder.yml 之外的所有 dist-electron/*.yml */
function strayBuildConfigs(): string[] {
  const dir = path.join(ROOT, 'dist-electron')
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith('.yml') && n !== 'electron-builder.yml')
    .sort()
}

/** 从 yml 里读某个二级键（`extraMetadata` 段内），与 readOutputDir 同口径 */
function readYmlKey(file: string, section: string, key: string): string | null {
  if (!fs.existsSync(file)) return null
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((l) => new RegExp(`^${section}:\\s*$`).test(l))
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]
    if (/^\S/.test(line)) break
    const hit = new RegExp(`^\\s+${key}:\\s*(\\S+)\\s*$`).exec(line)
    if (hit) return hit[1].replace(/^['"]|['"]$/g, '')
  }
  return null
}

/* 本次打包的**实际**版本号：优先 electron-builder.yml 的 `extraMetadata.version`（builder 真正用的那一格）；再退 package.json。两处不同步时若只认 package.json，末尾那次 sweep 会把刚打出来的新包当旧版删掉 */
function currentVersion(): string {
  const fromYml = readYmlKey(CONFIG, 'extraMetadata', 'version')
  if (fromYml) return fromYml
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version?: string }
    return String(pkg.version || '')
  } catch {
    return ''
  }
}

/* out/ 顶层里属于**旧版本**的安装包（builder 只覆盖同名文件，换版本号就会留残骸）；双保险：版本匹配的全留；万一没有任何文件匹配当前版本（版本号刚改、包还没出）；就保留 mtime 最新的那一对 exe，其余当残骸 —— 绝不删掉「唯一一份能装的包」 */
function staleInstallers(version: string): string[] {
  if (!fs.existsSync(OUT)) return []
  const exes = fs
    .readdirSync(OUT, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .filter((n) => /^Aziya-.*-Windows-x64\.exe(\.blockmap)?$/i.test(n))
    .sort()
  if (!exes.length) return []

  const matched = version ? exes.filter((n) => n.startsWith(`Aziya-${version}-`)) : []
  if (matched.length) return exes.filter((n) => !matched.includes(n))

  // 没有匹配当前版本的包 ⇒ 保留最新的一份（exe 及其 blockmap），不误删交付物
  const byTime = exes
    .filter((n) => !n.endsWith('.blockmap'))
    .map((n) => ({ n, t: fs.statSync(path.join(OUT, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
  const newest = byTime[0]?.n
  if (!newest) return exes
  const keep = new Set([newest, `${newest}.blockmap`])
  return exes.filter((n) => !keep.has(n))
}

function reportBlocked(name: string, blocked: string[], foreign: Locker[]): void {
  console.warn(`[dist-guard] ${name} 未清完：${blocked.length} 个文件仍被占用`)
  if (foreign.length) {
    console.warn('[dist-guard] 占用者是仓外进程（不动它们，关掉后下次打包会自动清）：')
    for (const line of describeLockers(foreign)) console.warn(`  - ${line}`)
  } else {
    console.warn('[dist-guard] 未能识别占用进程（可能是杀毒/索引服务临时扫描），下次打包会自动重试')
  }
}

function main(): number {
  const output = readOutputDir(CONFIG)
  const expected = 'out'
  if (output !== expected) {
    console.error(`[dist-guard] 唯一输出目录必须是 ${expected}，实际读到 ${output ?? '(没读到 directories.output)'}`)
    console.error(`[dist-guard] 配置文件：${path.relative(ROOT, CONFIG)}`)
    console.error('[dist-guard] 不要为发版复制新配置改 output —— 那是 dist-v0XX 越堆越多的来源。')
    return 1
  }

  const version = currentVersion()
  const dirs = strayOutputDirs()
  const cfgs = strayBuildConfigs()
  const stale = staleInstallers(version)
  const sizes = new Map(dirs.map((d) => [d, dirBytes(path.join(ROOT, d))]))
  const total = [...sizes.values()].reduce((a, b) => a + b, 0)

  if (MODE === 'assert') {
    console.log(`[dist-guard] 输出目录固定为 ${expected} ✓（版本 ${version || '?'}）`)
    if (dirs.length) {
      console.log(`[dist-guard] 发现 ${dirs.length} 个旧产物目录（${bytes(total)}），打包时自动删除：`)
      for (const d of dirs) console.log(`  - ${d}/  ${bytes(sizes.get(d) || 0)}`)
    }
    if (cfgs.length) console.log(`[dist-guard] 发现 ${cfgs.length} 份 ad-hoc 打包配置，打包时一并删除：${cfgs.join(', ')}`)
    if (stale.length) console.log(`[dist-guard] 发现 ${stale.length} 个旧版本安装包，打包时一并删除：${stale.join(', ')}`)
    if (!dirs.length && !cfgs.length && !stale.length) console.log('[dist-guard] 没有需要清理的旧产物 ✓')
    return 0
  }

  // ── sweep：全自动清理。顺序上先断掉「绕路入口」（ad-hoc 配置），再删旧产物。
  let freed = 0
  let killed: Locker[] = []
  let leftover = 0

  for (const name of cfgs) {
    const r = removeTree(path.join(ROOT, 'dist-electron', name))
    killed.push(...r.killed)
    if (r.ok) console.log(`[dist-guard] 已删 ad-hoc 配置 dist-electron/${name}`)
    else {
      leftover++
      reportBlocked(`dist-electron/${name}`, r.blocked, r.foreign)
    }
  }

  for (const name of dirs) {
    const size = sizes.get(name) || 0
    const r = removeTree(path.join(ROOT, name))
    killed.push(...r.killed)
    if (r.ok) {
      freed += size
      console.log(`[dist-guard] 已删旧产物 ${name}/  (${bytes(size)})`)
    } else {
      leftover++
      reportBlocked(`${name}/`, r.blocked, r.foreign)
    }
  }

  for (const name of stale) {
    const full = path.join(OUT, name)
    const size = fs.existsSync(full) ? fs.statSync(full).size : 0
    const r = removeTree(full)
    killed.push(...r.killed)
    if (r.ok) {
      freed += size
      console.log(`[dist-guard] 已删旧版本安装包 out/${name}  (${bytes(size)})`)
    } else {
      leftover++
      reportBlocked(`out/${name}`, r.blocked, r.foreign)
    }
  }

  if (killed.length) {
    const uniq = [...new Map(killed.map((k) => [k.pid, k])).values()]
    console.log(`[dist-guard] 自动结束了 ${uniq.length} 个占用进程（都是本仓构建产物，无副作用）：${uniq.map((k) => `${k.name || k.app}#${k.pid}`).join(', ')}`)
  }

  if (!dirs.length && !cfgs.length && !stale.length) {
    console.log(`[dist-guard] 成品只留 ${expected}/ ✓（没有旧版本需要清理）`)
    return 0
  }
  console.log(`[dist-guard] 成品只留 ${expected}/；本次释放 ${bytes(freed)}${leftover ? `，${leftover} 项待下次打包再清` : '，无遗留'}`)
  return 0
}

process.exit(main())
