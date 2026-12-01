/* sys-dist-assemble.ts —— 把临时构建区同步成唯一成品目录；为什么要有这一步（2026-11-29）：成品目录 `out/` 按规矩要"先清空再写"。但这台机器上 `out/win-unpacked/resources`；会被外部进程长期握住（实测：文件与父目录都改名/删除被拒，只允许覆盖写）；于是 electron-builder 的 emptyDir 一定失败，`dist:win` 永远红在第一步；处置不是"换个目录绕开"（那正是 dist-v0XX 越堆越多、dist-clean 存在的理由被架空的原因）；而是改**构建顺序**：electron-builder 打在临时区 `.tmp/dist-stage/win-unpacked`（每次可清）；打完再由本脚本**逐文件覆盖同步**进 `out/win-unpacked`；· 覆盖写：被占文件只要允许写就能更新（实测可通过）；· 多出来的旧文件：尝试删除；删不掉只警告（它已不是本次产物的一部分，但也不会被装进安装包）；这样 `out/` 仍然是唯一成品目录，且不依赖"没有别的进程开着文件"这个前提；用法：node src/sys-dist-assemble.ts [--from=.tmp/dist-stage/win-unpacked] [--to=out/win-unpacked]；退出码：0 = 同步完成（可能有警告）；1 = 关键文件没同步成功 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argOf = (name: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}

const FROM = path.resolve(ROOT, argOf('from', '.tmp/dist-stage/win-unpacked'))
const TO = path.resolve(ROOT, argOf('to', 'out/win-unpacked'))

if (!fs.existsSync(FROM)) {
  console.error(`[assemble] 构建暂存区不存在：${path.relative(ROOT, FROM)} —— 先跑 electron-builder --dir`)
  process.exit(1)
}

let copied = 0
let overwritten = 0
let removed = 0
const locked: string[] = []
const fatal: string[] = []

/** 递归同步：源有的按文件覆盖写，源没有的尝试删 */
function sync(fromDir: string, toDir: string): void {
  fs.mkdirSync(toDir, { recursive: true })
  const srcNames = new Set<string>()
  for (const ent of fs.readdirSync(fromDir, { withFileTypes: true })) {
    srcNames.add(ent.name)
    const src = path.join(fromDir, ent.name)
    const dst = path.join(toDir, ent.name)
    if (ent.isDirectory()) {
      sync(src, dst)
      continue
    }
    const existed = fs.existsSync(dst)
    try {
      fs.copyFileSync(src, dst) // 覆盖写：目标被别的进程开着但允许写时也能成功
      if (existed) overwritten++
      else copied++
    } catch (e) {
      fatal.push(`${path.relative(ROOT, dst)} :: ${(e as Error).message.split('\n')[0].slice(0, 120)}`)
    }
  }
  // 旧产物清理：本次不再产出的文件不该继续躺在成品目录里
  for (const ent of fs.readdirSync(toDir, { withFileTypes: true })) {
    if (srcNames.has(ent.name)) continue
    const dst = path.join(toDir, ent.name)
    try {
      fs.rmSync(dst, { recursive: true, force: true })
      removed++
    } catch {
      locked.push(path.relative(ROOT, dst))
    }
  }
}

sync(FROM, TO)

console.log(`[assemble] ${path.relative(ROOT, FROM)} → ${path.relative(ROOT, TO)}：新增 ${copied}、覆盖 ${overwritten}、清理旧文件 ${removed}`)
if (locked.length) {
  console.warn(`[assemble] ${locked.length} 个旧文件删不掉（被外部句柄占用），已留原样；它们不在本次产物清单里：`)
  for (const f of locked.slice(0, 6)) console.warn(`  - ${f}`)
}
if (fatal.length) {
  console.error(`[assemble] ${fatal.length} 个文件没能写入 —— 成品不完整，构建必须停：`)
  for (const f of fatal.slice(0, 10)) console.error(`  - ${f}`)
  process.exit(1)
}

// 关键件抽查：有 exe 才算一次完整的 dir 产物
const exe = path.join(TO, 'Aziya.exe')
if (!fs.existsSync(exe)) {
  console.error(`[assemble] 成品目录里没有 Aziya.exe：${path.relative(ROOT, exe)}`)
  process.exit(1)
}
console.log('[assemble] 成品目录已同步（out/ 仍是唯一落点）')
