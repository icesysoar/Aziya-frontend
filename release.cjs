// release.cjs — Aziya 发版一键总控（Node 主逻辑；批处理只做 ASCII 壳）
// 用法：双击 release.cmd（自动下一 patch 版本）或命令行 node release.cjs [x.y.z]
// 流程：gh 登录检查 → bump → dist:win 全链打包 → 产物确认 → commit+tag push → gh release create 上传 → 壳内验证提示
// 纪律：每步失败即停并给可行动提示；整体幂等（重跑不重复造轮子）。
const { execSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = __dirname
process.chdir(root)

function run(cmd, opts = {}) {
  // stdio inherit：用户终端直接看到子命令输出（打包日志、git、gh 全透传）
  return execSync(cmd, { stdio: 'inherit', ...opts })
}
function fail(msg) {
  console.error('\n[终止] ' + msg)
  console.error('[重试] 修好后重跑 release.cmd 即可（步骤幂等）。')
  process.exit(1)
}

// 0. gh 登录检查（上传必需；一次性 gh-login.cmd 已登录则永久通过）
const ghCheck = spawnSync('gh.exe', ['auth', 'status'])
if (ghCheck.status !== 0) {
  console.log('[需要你做一次] GitHub 上传需要授权 —— 请双击 gh-login.cmd 登录一次。')
  console.log('登录是永久生效的，之后每次发版全自动。')
  process.exit(1)
}
console.log('[0/6] gh 已登录。')

// 1. 版本号（参数优先，否则当前 +1 patch）
const argVer = process.argv[2]
let ver = argVer
if (!ver) {
  ver = execSync('node src/scripts/release-next-version.cjs', { encoding: 'utf8' }).trim()
}
console.log(`[1/6] 版本号: ${ver}（bump 互校闸）`)
run(`node src/sys-bump-version.ts --set=${ver}`)

// 2. 全链打包（npm run dist:win：bump 闸/guard/prep/--dir/assemble/nsis/parity 全含）
console.log('[2/6] 全链打包（约 10-20 分钟，别关窗口）...')
run('npm run dist:win')

// 3. 产物确认
const exe = path.join('out', `Aziya-${ver}-Windows-x64.exe`)
const blockmap = path.join('out', `Aziya-${ver}-Windows-x64.exe.blockmap`)
const latestYml = path.join('out', 'latest.yml')
console.log('[3/6] 确认产物...')
if (!fs.existsSync(exe)) fail(`out\\Aziya-${ver}-Windows-x64.exe 不存在 —— 打包环节出错，看上方打包日志。`)
for (const f of [blockmap, latestYml]) {
  if (!fs.existsSync(f)) fail(`产物缺失：${f}（electron-builder 产物不齐，检查打包日志尾部）`)
}
console.log('      exe / blockmap / latest.yml 三件齐。')

// 4. 提交版本号 + 推 tag（SSH）
console.log(`[4/6] 提交版本号并推 tag v${ver}...`)
run('git add package.json')
try { run('git diff --cached --quiet') } catch { try { run('git commit -m "版本 ' + ver + '"') } catch { /* 无变更/已提交则跳过 */ } }
try {
  run(`git tag -f v${ver}`)
  run('git push origin master --tags')
} catch {
  console.warn('      [警告] tag 推送失败（网络）—— Release 仍会创建，但主线未推送，请稍后手动 git push。')
}

// 5. 创建 GitHub Release 并上传三件（幂等：已存在则只补传资产）
console.log(`[5/6] 创建 GitHub Release v${ver} 并上传（exe 约 380MB）...`)
const exists = spawnSync('gh.exe', ['release', 'view', `v${ver}`], { encoding: 'utf8' })
if (exists.status === 0) {
  console.log('      Release 已存在 —— 只补传/刷新资产。')
  run(`gh release upload v${ver} "${exe}" "${blockmap}" "${latestYml}" --clobber`)
} else {
  run(`gh release create v${ver} --title "Aziya Shell v${ver}" --notes "Aziya Shell v${ver} 自动发布。" "${exe}" "${blockmap}" "${latestYml}"`)
}
console.log(`      Release 已上线：https://github.com/icesysoar/Aziya-frontend/releases/tag/v${ver}`)

// 6. 完成 + 壳内验证提示
console.log('[6/6] 发布完成！')
console.log(`
---- 壳内验证（建议做一次）----
打开 Aziya（旧版本），等 6 秒或打开 设置-关于-软件更新：
应提示「发现新版本 v${ver}（当前 v旧）」。
点「下载安装包」→「重启并安装」即完成闭环。
`)
console.log('[全部完成] 按 Ctrl+C 或直接关闭窗口退出。')
