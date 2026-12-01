/* sys-bump-version.ts —— **发版改版本号**（2026-11-30，取代 .tmp/bump-version.cjs）
 * ============================================================================
 * 为什么重写（旧的三个毛病，逐条实测）：
 *   ① 旧脚本写死 `0.1.0` → `0.1.1` 的字面替换 ⇒ 版本一升到 0.1.2 就**静默失效**
 *      （replace 匹配不上就不报错，脚本照样 exit 0 —— 改完版本号没变，人看不出来）。
 *   ② 旧脚本躺在 `.tmp/` 里，被 .gitignore 忽略 ⇒ 下一个人接手时**根本看不到它**，
 *      于是又手抄一份新的版本号出来 ⇒ 回到「7 处版本事实」的病。
 *   ③ 旧脚本改的 `builder-rel.yml` / `builder-v010.yml` 早已不存在（dist-electron/
 *      现在只有 electron-builder.yml 与 installer.nsh）⇒ 它改的那两处是空气。
 *
 * 本脚本的纪律：
 *   · **只改一处手写点**：仓根 package.json 的 version。
 *   · electron-builder.yml 不写 version（builder 默认继承 package.json），
 *     所以这里没有“同步 builder 配置”这一步 —— 第二份版本号不再存在。
 *   · 改完**自动跑版本互校闸**（sys-version-parity.ts）⇒ 哪一处没跟上，立刻报出名字。
 *   · 不碰 latest.yml / asar / exe —— 那是**产物**，由打包流程生成，不是手写的。
 *
 * 用法：
 *   node src/sys-bump-version.ts                 —— patch 递增（0.1.1 → 0.1.2）
 *   node src/sys-bump-version.ts --minor          —— minor 递增（0.1.1 → 0.2.0）
 *   node src/sys-bump-version.ts --major          —— major 递增（0.1.1 → 1.0.0）
 *   node src/sys-bump-version.ts --set=0.2.0  —— 指定版本号
 *   node src/sys-bump-version.ts --show           —— 只看当前版本，不改
 * 退出码：0 = 成功；1 = 失败（版本号非法 / 互校不过）
 * ============================================================================
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import {
  appVersion,
  bumpVersion,
  isValidVersion,
  writeAppVersion,
} from './sys-version-source.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const argv = process.argv.slice(2)
const show = argv.includes('--show')
const setArg = argv.find((a) => a.startsWith('--set='))?.slice('--set='.length)
const level: 'patch' | 'minor' | 'major' = argv.includes('--major')
  ? 'major'
  : argv.includes('--minor')
    ? 'minor'
    : 'patch'

const current = appVersion()
if (!current) {
  console.error('[bump] 读不到当前版本号（package.json 的 version 缺失？）')
  process.exit(1)
}

if (show) {
  console.log(`[bump] 当前版本 ${current}`)
  process.exit(0)
}

let next: string
if (setArg) {
  next = setArg.trim()
  if (!isValidVersion(next)) {
    console.error(`[bump] 版本号不合法（要三段式 semver）：${next}`)
    process.exit(1)
  }
  // ⚠ 「已经是这个版本」**不能直接退出**：2026-11-30 实测踩到 —— 某处版本事实
  // 被手改后与 package.json 脱节时，跑 `--set=<当前版本>`（本意是「把它修回来」）
  //  却因为「版本没变」而早退 ⇒ 失同步**留在了原地**。这一格的任务是「让全链路对齐」，
  //  不只是「改版本号」，所以版本没变也要继续走互校。
  if (next === current) {
    console.log(`[bump] 版本号已是 ${current}，仍走一遍互校（对齐是本命令的任务，不只是改号）`)
  }
} else {
  try {
    next = bumpVersion(current, level)
  } catch (error) {
    console.error(`[bump] ${(error as Error).message}`)
    process.exit(1)
  }
}

if (next !== current) {
  writeAppVersion(next)
  console.log(`[bump] package.json version：${current} → ${next}`)
} else {
  writeAppVersion(next)
}

// 互校：改动后立刻验一遍，哪一处没跟上当场报出名字（不等到打包时才发现）
try {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'src', 'sys-version-parity.ts')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  console.log(out.trim().split(/\r?\n/).map((line) => `  ${line}`).join('\n'))
} catch (error) {
  const err = error as { stdout?: string, stderr?: string }
  const output = String(err.stdout || err.stderr || '')
  console.error('[bump] 版本互校没过：')
  console.error(output.trim().split(/\r?\n/).map((line) => `  ${line}`).join('\n'))
  console.error('[bump] 提示：out/latest.yml、app.asar、exe 都是**产物**，还没重打包 ⇒ 那一格 SKIP 是正常的')
  process.exit(1)
}
console.log(`[bump] 完成：${next}`)
