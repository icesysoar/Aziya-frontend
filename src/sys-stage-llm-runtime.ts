/**
 * src/scripts/stage-llm-runtime.ts —— 给装机包备一份**内置大模型引擎的运行时闭包**（2026-11-11）
 * ============================================================================
 * 为什么要有这一支：本地推理已并入进程内引擎（`llama-inproc.ts` fork `llama-inproc-worker.js`，
 * worker 在运行期 `import('node-llama-cpp')`）。后端 bundle 是自带的，但 node-llama-cpp 是
 * 带原生二进制（.node / 一族 llama*.dll）的三方，esbuild 打不进去、也不该打进去 —— 装机态
 * 必须在 `resources/node_modules` 里真的有它。此前打包链只给了 sherpa-onnx 的过滤名单，
 * llama 那一族一格都没有 ⇒ 装机态本地模型永远 ENGINE_UNAVAILABLE（报错文案自己都写着
 * 「打包链漏拷这一格」）。2026-11-11 用户裁定：**GPU 运行时全带**（CPU + CUDA 动态 + CUDA
 * 静态兜底），剔除编译源码料，arm64/vulkan 不带。
 *
 * 三条边界：
 *  ① 闭包 = 从 `node-llama-cpp` 出发按 package.json 的 dependencies + optionalDependencies
 *     BFS（全部平铺在根 node_modules；node-llama-cpp 自带的嵌套 node_modules 随目录整抄）；
 *  ② 平台包白名单 = win-x64 / win-x64-cuda / win-x64-cuda-ext，其余 @node-llama-cpp/* 跳过；
 *  ③ `node-llama-cpp/llama/`（≈250M 的 llama.cpp 源码 + gitRelease.bundle，cmake 本地构建料）
 *     运行期一个字节都用不到 ⇒ 拷贝时整片剔除。
 *
 * 用法：node src/scripts/stage-llm-runtime.ts（默认 dry-run）/ --write / --check
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const ENTRY = 'node-llama-cpp'
/** 随包带的平台包：CPU 档 + CUDA 动态档（要机器自备 cublas/cudart）+ CUDA 静态兜底档（自带，370M）。 */
const PLATFORM_KEEP = new Set([
  '@node-llama-cpp/win-x64',
  '@node-llama-cpp/win-x64-cuda',
  '@node-llama-cpp/win-x64-cuda-ext',
])
/** node-llama-cpp 包内运行期用不到的子目录（构建料）：llama.cpp 源码树 + git bundle。 */
const EXCLUDE_IN_ENTRY = new Set(['llama'])

const SRC_ROOT = path.join(root, 'node_modules')
const DST_ROOT = path.join(root, 'build', 'llm-runtime', 'node_modules')

interface ClosureRow { name: string, dir: string, bytes: number, platform: 'keep' | 'dep' }

/** 从 ENTRY 出发的运行时闭包。返回按名字排序的行；optional 缺席只记 skip，不当红。 */
function closure(): { rows: ClosureRow[], skipped: string[], nestedOnly: string[] } {
  const seen = new Set<string>()
  const rows: ClosureRow[] = []
  const skipped: string[] = []
  const nestedOnly: string[] = []
  let queue: Array<{ name: string, optional: boolean }> = [{ name: ENTRY, optional: false }]
  const dirSize = (d: string, skipTop: Set<string> = new Set()): number => {
    let total = 0
    const walk = (p: string) => {
      let ents: fs.Dirent[]
      try { ents = fs.readdirSync(p, { withFileTypes: true }) } catch { return }
      for (const e of ents) {
        const cp = path.join(p, e.name)
        if (e.isDirectory()) walk(cp)
        else { try { total += fs.statSync(cp).size } catch { /* 读不到就当 0 */ } }
      }
    }
    // 顶层逐个看 skipTop（剔除只发生在 node-llama-cpp 包顶层的 llama/ 一格）；
    // 没被剔除的子树整棵走递归 walk。
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return 0 }
    for (const e of ents) {
      if (skipTop.has(e.name)) continue
      const cp = path.join(d, e.name)
      if (e.isDirectory()) walk(cp)
      else { try { total += fs.statSync(cp).size } catch { /* 读不到就当 0 */ } }
    }
    return total
  }
  while (queue.length) {
    const { name, optional } = queue.shift()!
    if (seen.has(name)) continue
    seen.add(name)
    const isPlatform = name.startsWith('@node-llama-cpp/')
    if (isPlatform && !PLATFORM_KEEP.has(name)) { skipped.push(name); continue }
    const dir = path.join(SRC_ROOT, name)
    if (!fs.existsSync(dir)) {
      if (optional) skipped.push(name)
      else nestedOnly.push(name) // 平铺没铺到的（实测：node-addon-api / slice-ansi 嵌在 node-llama-cpp 里，随整抄带上）
      continue
    }
    rows.push({ name, dir, bytes: dirSize(dir, name === ENTRY ? EXCLUDE_IN_ENTRY : undefined), platform: isPlatform ? 'keep' : 'dep' })
    let pj: { dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }
    try { pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { continue }
    for (const d of Object.keys(pj.dependencies ?? {})) queue.push({ name: d, optional: false })
    for (const d of Object.keys(pj.optionalDependencies ?? {})) queue.push({ name: d, optional: true })
  }
  rows.sort((a, b) => a.name.localeCompare(b.name))
  return { rows, skipped: [...new Set(skipped)].sort(), nestedOnly: [...new Set(nestedOnly)].sort() }
}

/** 整目录拷贝，node-llama-cpp 里剔除编译料。返回拷的文件数。 */
function copyDir(src: string, dst: string, skipTop: Set<string>): number {
  let count = 0
  const walk = (s: string, d: string, top: boolean) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true })
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      if (top && skipTop.has(e.name)) continue
      const sp = path.join(s, e.name)
      const dp = path.join(d, e.name)
      if (e.isDirectory()) { walk(sp, dp, false); continue }
      fs.copyFileSync(sp, dp)
      count++
    }
  }
  walk(src, dst, true)
  return count
}

/** 目标在不在、关键版本对不对。给 --check 用。 */
function stagedState(rows: ClosureRow[]): { missing: string[], versionMismatch: string[] } {
  const missing: string[] = []
  const versionMismatch: string[] = []
  const ver = (d: string): string => {
    try { return String(JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version ?? '') } catch { return '' }
  }
  for (const r of rows) {
    const dst = path.join(DST_ROOT, r.name)
    if (!fs.existsSync(dst)) { missing.push(r.name); continue }
    const sv = ver(r.dir)
    const dv = ver(dst)
    if (sv && dv && sv !== dv) versionMismatch.push(`${r.name}（源 ${sv} vs 备 ${dv}）`)
  }
  if (fs.existsSync(path.join(DST_ROOT, ENTRY, 'llama'))) missing.push(`${ENTRY}/llama（编译料必须剔除，这份备料是旧的）`)
  return { missing, versionMismatch }
}

function main(argv: string[]): number {
  const { rows, skipped, nestedOnly } = closure()
  const totalMB = rows.reduce((s, r) => s + r.bytes, 0) / 1048576
  const heads = `闭包 ${rows.length} 包 / ${totalMB.toFixed(0)} MB（剔编译料后）`
  if (argv.includes('--check')) {
    if (!rows.length) { console.error('CHECK=RED 根 node_modules 里没有 node-llama-cpp ⇒ 先 npm ci'); return 1 }
    const { missing, versionMismatch } = stagedState(rows)
    if (missing.length || versionMismatch.length) {
      console.error(`CHECK=RED 备料不对：缺 ${missing.length} 包（首例 ${missing[0] ?? ''}）${versionMismatch.length ? `；版本不符 ${versionMismatch.slice(0, 3).join('、')}` : ''} ⇒ 跑 --write`)
      return 1
    }
    console.log(`CHECK=OK build/llm-runtime/node_modules ${heads}`)
    return 0
  }
  console.log(`DRY-RUN 读数：${heads}`)
  for (const r of rows) console.log(`  ${r.name}  ${(r.bytes / 1048576).toFixed(1)} MB${r.name === ENTRY ? '（不含剔除的 llama/ 编译料）' : ''}`)
  if (skipped.length) console.log(`  跳过（平台白名单外/缺席）：${skipped.join(', ')}`)
  if (nestedOnly.length) console.log(`  嵌套随抄（根上没有，在 node-llama-cpp 自带的 node_modules 里）：${nestedOnly.join(', ')}`)
  if (!argv.includes('--write')) {
    console.log(`  现在盘上 ⇒ ${fs.existsSync(DST_ROOT) ? '已有一份（--check 可验）' : '没有'}`)
    console.log('  --write 才落盘；electron-builder.yml 的 extraResources 会把这一格搬进 resources/node_modules')
    return 0
  }
  if (!fs.existsSync(path.dirname(DST_ROOT))) fs.mkdirSync(path.dirname(DST_ROOT), { recursive: true })
  if (fs.existsSync(DST_ROOT)) fs.rmSync(DST_ROOT, { recursive: true, force: true })
  let files = 0
  for (const r of rows) files += copyDir(r.dir, path.join(DST_ROOT, r.name), r.name === ENTRY ? EXCLUDE_IN_ENTRY : new Set())
  const { missing } = stagedState(rows)
  if (missing.length) { console.error(`WROTE=0 拷完仍缺 ${missing.length} 包 ⇒ 不当绿（首例 ${missing[0]}）`); return 1 }
  console.log(`WROTE=1 build/llm-runtime/node_modules · ${rows.length} 包 / ${files} 文件 / ${totalMB.toFixed(0)} MB${skipped.length ? ` · 跳过 ${skipped.length} 格` : ''}`)
  return 0
}

process.exit(main(process.argv.slice(2)))
