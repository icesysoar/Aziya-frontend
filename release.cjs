// release.cjs — Aziya 发版一键总控（Node 主逻辑；批处理只做 ASCII 壳）
// 用法：双击 release.cmd（自动下一 patch 版本）或命令行 node release.cjs [x.y.z]
// 流程：gh 登录检查 → 二进制搬运 → bump → 全链打包 → 产物确认 → commit+tag push → gh release create 上传 → 壳内验证提示
// 纪律：每步失败即停并给可行动提示；整体幂等（重跑不重复造轮子）。
const { execSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = __dirname
process.chdir(root)

// ── 本机环境适配（2026-12-14 实测确诊）──────────────────────────────
// 这台机器对「中文路径下的 EXE 执行」一律 exit 5 静默死（app-builder.exe、7za.exe 皆中招；
// esbuild 当初被特意放 C 盘所以没暴露过）。解法：把打包工具二进制搬到英文物理路径，
// 再用 electron-builder 的官方钩子重定向（CUSTOM_APP_BUILDER_PATH / USE_SYSTEM_7ZA + PATH）。
const BIN_DIR = 'C:\\Users\\Soara\\aziya-builder-bin'
function prepareBuilderBin() {
  fs.mkdirSync(BIN_DIR, { recursive: true })
  const sources = [
    'node_modules/app-builder-bin/win/x64/app-builder.exe',
    'node_modules/7zip-bin/win/x64/7za.exe',
  ]
  for (const rel of sources) {
    const src = path.join(root, rel)
    const dst = path.join(BIN_DIR, path.basename(rel))
    if (!fs.existsSync(src)) fail(`工具二进制缺失：${rel} —— 先跑 npm install`)
    if (!fs.existsSync(dst) || fs.statSync(src).mtimeMs > fs.statSync(dst).mtimeMs) {
      fs.copyFileSync(src, dst)
      console.log(`      二进制搬运：${path.basename(rel)} → ${BIN_DIR}`)
    }
  }
  process.env.CUSTOM_APP_BUILDER_PATH = path.join(BIN_DIR, 'app-builder.exe')
  process.env.USE_SYSTEM_7ZA = 'true'
  // rcedit（exe 图标/版本身份写入）同样必须从英文路径跑 —— identity 脚本读 AZIYA_RCEDIT_PATH
  const rceditSrc = path.join(root, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe')
  if (fs.existsSync(rceditSrc)) {
    const rceditDst = path.join(BIN_DIR, 'rcedit-x64.exe')
    if (!fs.existsSync(rceditDst) || fs.statSync(rceditSrc).mtimeMs > fs.statSync(rceditDst).mtimeMs) fs.copyFileSync(rceditSrc, rceditDst)
    process.env.AZIYA_RCEDIT_PATH = rceditDst
  }
  process.env.PATH = BIN_DIR + ';' + process.env.PATH
}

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

// 2. 工具二进制搬运 + 环境重定向（必须在打包前）
prepareBuilderBin()
console.log('      打包工具已重定向到英文路径（CUSTOM_APP_BUILDER_PATH / USE_SYSTEM_7ZA）。')
run(`node src/sys-bump-version.ts --set=${ver}`)

// 3. 全链打包（拆步：暂存目录带时间戳 —— 本机宿主会长期握住旧 stage 目录句柄，固定名必撞；NSIS 产物落 C 盘英文目录
//    —— electron-builder 收尾会**自己运行安装包自检**，产物在中文路径下运行又是 exit 5）
const STAGE = '.tmp/dist-stage-' + Date.now()
const OUT_DIR = 'C:\\Users\\Soara\\aziya-builder-bin\\dist-out'
const ESB_21 = 'C:\\Users\\Soara\\esbuild-bin\\esbuild-0.21.5.exe'
const ESB_28 = 'C:\\Users\\Soara\\esbuild-bin\\esbuild-0.28.2.exe'
if (!fs.existsSync(ESB_21) || !fs.existsSync(ESB_28)) fail('esbuild 副本缺失（' + ESB_21 + ' / ' + ESB_28 + '）—— esbuild 也必须从英文路径跑')
console.log('[3/6] 全链打包（约 10-20 分钟，别关窗口）...')
try { run('node src/sys-dist-guard.ts'); } catch { fail('dist-guard 红灯 —— 看上方输出') }
try { run(`node src/sys-dist-clean.ts --dir=${STAGE}`); } catch { fail('暂存目录清不出来 —— 关掉占用的程序后重跑') }
// prep 拆步：build（vite）要 esbuild 0.21.5，build:electron/backend 要 0.28.2 —— 两版都必须从英文路径跑
process.env.ESBUILD_BINARY_PATH = ESB_21
run('npm run build')
process.env.ESBUILD_BINARY_PATH = ESB_28
run('node src/sys-dist-externals.ts --check')
run('npm run build:electron')
run('node src/sys-build-backend-bundle.ts --write')
run('node src/sys-stage-node-runtime.ts --write')
// stage-llm-runtime 已剪（2026-12-14 瘦身：@node-llama-cpp 全家族移出安装包，见 electron-builder.yml extraResources）
run(`npx electron-builder --config dist-electron/electron-builder.yml --dir -c.directories.output=${STAGE}`)
run(`node src/sys-dist-assemble.ts --from=${STAGE}/win-unpacked`)
run('node src/core-apply-exe-identity.ts')
run('node src/sys-dist-parity.ts')
try { run('node src/sys-dist-guard.ts'); } catch { fail('dist-guard 红灯 —— 看上方输出') }
run(`npx electron-builder --config dist-electron/electron-builder.yml --win nsis --prepackaged out/win-unpacked -c.directories.output=${OUT_DIR} --publish never`)
// 产物回巢：out/ 是仓库纪律的「唯一成品落点」，version-parity 与上传都认 out/ —— NSIS 产物从 C 盘复制回来
fs.mkdirSync('out', { recursive: true })
for (const name of [`Aziya-${ver}-Windows-x64.exe`, `Aziya-${ver}-Windows-x64.exe.blockmap`, 'latest.yml']) {
  const src = path.join(OUT_DIR, name)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join('out', name))
}
run('node src/sys-version-parity.ts --strict')

// 4. 产物确认
const exe = path.join(OUT_DIR, `Aziya-${ver}-Windows-x64.exe`)
const blockmap = path.join(OUT_DIR, `Aziya-${ver}-Windows-x64.exe.blockmap`)
const latestYml = path.join(OUT_DIR, 'latest.yml')
console.log('[4/6] 确认产物...')
if (!fs.existsSync(exe)) fail(`打包产物不存在：${exe} —— 看上方打包日志。`)
for (const f of [blockmap, latestYml]) {
  if (!fs.existsSync(f)) fail(`产物缺失：${f}（electron-builder 产物不齐，检查打包日志尾部）`)
}
console.log('      exe / blockmap / latest.yml 三件齐。')

// 5. 提交版本号 + 推 tag（SSH）
console.log(`[5/6] 提交版本号并推 tag v${ver}...`)
run('git add package.json')
try { run('git diff --cached --quiet') } catch { try { run('git commit -m "版本 ' + ver + '"') } catch { /* 无变更/已提交则跳过 */ } }
try {
  run(`git tag -f v${ver}`)
  run('git push origin master --tags')
} catch {
  console.warn('      [警告] tag 推送失败（网络）—— Release 仍会创建，但主线未推送，请稍后手动 git push。')
}

// 6. 创建 GitHub Release 并上传三件（幂等：已存在则只补传资产）
console.log(`[6/6] 创建 GitHub Release v${ver} 并上传（exe 约 380MB）...`)
const exists = spawnSync('gh.exe', ['release', 'view', `v${ver}`], { encoding: 'utf8' })
if (exists.status === 0) {
  console.log('      Release 已存在 —— 只补传/刷新资产。')
  run(`gh release upload v${ver} "${exe}" "${blockmap}" "${latestYml}" --clobber`)
} else {
  // 本地 tag 可能推不上远端（网络/沙箱限制）—— fallback 用远端已有最新提交作锚点创建远端 tag（Release 资产为重）
  let remoteSha = ''
  try { remoteSha = execSync('gh api repos/icesysoar/Aziya-frontend/commits/master --jq .sha', { encoding: 'utf8' }).trim() } catch { /* 拿不到就让它自然报错 */ }
  const targetArg = remoteSha ? `--target ${remoteSha}` : ''
  if (remoteSha) console.log(`      [说明] 本地 tag 未能推到远端 —— Release 锚在远端最新提交 ${remoteSha.slice(0, 7)} 上（资产为本脚本刚打包的 v${ver} 三件）。`)
  run(`gh release create v${ver} ${targetArg} --title "Aziya Shell v${ver}" --notes "Aziya Shell v${ver} 自动发布。" "${exe}" "${blockmap}" "${latestYml}"`)
}
console.log(`      Release 已上线：https://github.com/icesysoar/Aziya-frontend/releases/tag/v${ver}`)

console.log(`
[全部完成] 壳内验证（建议做一次）：
打开 Aziya（旧版本），等 6 秒或打开 设置-关于-软件更新：
应提示「发现新版本 v${ver}（当前 v旧）」。
点「下载安装包」→「重启并安装」即完成闭环。
`)
