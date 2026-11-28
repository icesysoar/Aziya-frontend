/**
 * src/scripts/stage-node-runtime.ts —— 给装机包备一份**真 Node 运行时**（方案 A）
 * ============================================================================
 * 为什么要有这一支：桌面壳的后端是一个 Node 子进程（`launcher-core.ts` 的 `startBackend`），
 * 而装机包不能假设用户的机器上装了 Node。此前试过两条路，都不通：
 *   · `spawn('node', …)` ⇒ 用户机器没有 Node，包一开就没后端；
 *   · `spawn(process.execPath, …)` + `ELECTRON_RUN_AS_NODE=1` ⇒ 装机实测弹
 *     「A JavaScript error occurred in the main process / spawn … Aziya.exe ENOENT」，
 *     而且 `launcher-core.ts` 里本来就写着「绝不用 Electron 的 execPath 去跑 server」。
 * 剩下的正解只有一条：**把一颗真 node 随包带着**，后端照旧用真 Node 跑。
 *
 * 三条边界：
 *  ① 默认 dry-run、`--write` 才落盘、`--check` 给门禁档（与 §4 那些常驻命令同形状）；
 *  ② 取的是**当前这台机器上跑构建的那颗 node**（`process.execPath`）⇒ 只在同平台同架构的机器上有效；
 *     要出 Linux 包就得在 Linux（或 CI）上跑这一支，别拿 Windows 那颗去凑；
 *  ③ 产物落 `build/node/`（gitignored）—— 70 MB 的二进制绝不入库。
 *
 * 用法：node src/scripts/stage-node-runtime.ts [--write | --check]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const exeName = process.platform === 'win32' ? 'node.exe' : 'node'
const SRC = process.execPath
const OUT_DIR = path.join(root, 'build', 'node')
const OUT = path.join(OUT_DIR, exeName)

function sameBytes(a: string, b: string): boolean {
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false
  const sa = fs.statSync(a)
  const sb = fs.statSync(b)
  if (sa.size !== sb.size) return false
  return Buffer.compare(fs.readFileSync(a), fs.readFileSync(b)) === 0
}

function main(argv: string[]): number {
  const fresh = sameBytes(SRC, OUT)
  if (argv.includes('--check')) {
    if (!fs.existsSync(OUT)) { console.error(`CHECK=RED 备料不在盘上：${path.relative(root, OUT)} ⇒ 跑 --write（打包会缺 node 运行时）`); return 1 }
    if (!fresh) { console.error('CHECK=RED 备料与本机这颗 node 不是同一份 ⇒ 重跑 --write（别让包里躺一份过期运行时）'); return 1 }
    console.log(`CHECK=OK ${path.relative(root, OUT)} ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB`)
    return 0
  }
  if (!argv.includes('--write')) {
    console.log(`DRY-RUN 未落手：会把 ${SRC} 拷到 ${path.relative(root, OUT)}`)
    console.log(`  本机这颗 node = ${process.versions.node} · 平台 ${process.platform}/${process.arch} · 现在这份${fresh ? '已经是同一份' : '还没有或不是同一份'}`)
    return 0
  }
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.copyFileSync(SRC, OUT)
  const ok = sameBytes(SRC, OUT)
  console.log(`WROTE=1 ${path.relative(root, OUT)} ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB · 与源逐字节相同 ⇒ ${ok}`)
  if (!ok) { console.error('拷贝后校验不一致 ⇒ 不当绿'); return 1 }
  return 0
}

process.exit(main(process.argv.slice(2)))
