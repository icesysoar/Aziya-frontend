/* dist-clean.ts —— 打包前把**固定**成品目录清空（2026-11-07：产物只留一份；2026-11-29 定名 out）；规则：electron-builder 的成品落点永远只有仓根 `out/` 一个（electron-builder.yml；的 `directories.output`）；重新打包 = 先清空它，再写进去，绝不再造 out2/3/4 或 dist-v0XX；清不掉时（上一份的 asar/exe 句柄还被占着）**自动处理**（2026-11-29 第二版）：· 占用者是本仓构建出来的进程（`out/win-unpacked/Aziya.exe` 之类）⇒ 直接结束再删，不问人；· 占用者是仓外进程（装机版 Aziya、编辑器索引、杀毒扫描）⇒ **不动**，点名报出来并停；因为杀用户正在用的软件是越界行为 —— 这时唯一该做的是告诉人关掉哪个程序；无论哪种情况都**不换目录、不改名**：「换个名字绕开」的旧做法没有存在理由了；用法：node src/sys-dist-clean.ts [--dir=out]；退出码：0 = 目录已空（或本来就不存在，已建空目录）；1 = 仍有仓外进程占着，打包必须停 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { removeTree, describeLockers, REPO_ROOT, type Locker } from './sys-dist-locks.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
void REPO_ROOT
const arg = (name: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}

const TARGET_REL = arg('dir', 'out')
const TARGET = path.resolve(ROOT, TARGET_REL)

function main(): number {
  if (!fs.existsSync(TARGET)) {
    fs.mkdirSync(TARGET, { recursive: true })
    console.log(`[dist] ${TARGET_REL} 不存在，已建空目录（成品只落这一格）`)
    return 0
  }

  const blocked: string[] = []
  const killed: Locker[] = []
  const foreign: Locker[] = []
  for (const ent of fs.readdirSync(TARGET, { withFileTypes: true })) {
    const r = removeTree(path.join(TARGET, ent.name))
    killed.push(...r.killed)
    foreign.push(...r.foreign)
    if (!r.ok) blocked.push(...r.blocked)
  }

  if (killed.length) {
    const uniq = [...new Map(killed.map((k) => [k.pid, k])).values()]
    console.log(`[dist] 自动结束了 ${uniq.length} 个占用进程（本仓构建产物）：${uniq.map((k) => `${k.name || k.app}#${k.pid}`).join(', ')}`)
  }

  if (!blocked.length && !fs.readdirSync(TARGET).length) {
    console.log(`[dist] 已清空 ${TARGET_REL}：旧产物全部删除，下一次写入的是同一目录`)
    return 0
  }

  console.error(`[dist] 无法清空 ${TARGET_REL}：仍有文件被仓外进程占用 —— 不换目录、不继续打包`)
  for (const f of [...new Set(blocked)].slice(0, 12)) console.error(`  - ${path.relative(ROOT, f)}`)
  const uniqForeign = [...new Map(foreign.map((f) => [f.pid, f])).values()]
  if (uniqForeign.length) {
    console.error('[dist] 占用进程（关掉它们再重跑；本仓进程已被自动结束）：')
    for (const line of describeLockers(uniqForeign)) console.error(`  - ${line}`)
  } else {
    console.error('[dist] 未能识别占用进程（可能是杀毒/索引服务临时扫描）；请关闭打开该目录的窗口后重跑')
  }
  console.error('[dist] 重跑命令：npm run dist:dir')
  return 1
}

process.exit(main())
