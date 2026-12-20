#!/usr/bin/env node
/**
 * scripts/release/release.mjs —— 发版总控（Windows / Linux / Docker 一条命令出齐）
 *
 * 用法：
 *   node scripts/release/release.mjs 0.1.19                 # 新版本：bump → 提交 → 推 master/tag → 触发 Windows+Linux+Docker
 *   node scripts/release/release.mjs                         # 不写版本号：自动 patch +1
 *   node scripts/release/release.mjs --target=windows 0.1.19 # 只发某个平台（linux / docker / all）
 *   node scripts/release/release.mjs --rebuild --target=all  # 重跑当前 package.json 版本的发布（tag 已存在）
 *
 * 平台参数固定在 release.config.json（node / runner / electron / electron-builder / nginx），
 * 触发前会跑 src/sys-release-config-check.ts；跑完后按 Release 资产与 latest*.yml 逐项核对。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
process.chdir(root)
const isWin = process.platform === 'win32'
const GH = isWin ? 'gh.exe' : 'gh'
const GIT = isWin ? 'git.exe' : 'git'

const config = JSON.parse(fs.readFileSync('release.config.json', 'utf8'))
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const TARGETS = new Set(['all', 'windows', 'linux', 'docker'])

function fail(msg) {
  console.error(`\n[release] 失败：${msg}`)
  process.exit(1)
}
function log(msg) { console.log(`[release] ${msg}`) }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

function runCapture(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error }
}
function must(cmd, args, label, opts = {}) {
  const r = runCapture(cmd, args, opts)
  if (r.status !== 0) fail(`${label}${r.stderr ? '：' + r.stderr.trim() : r.error ? '：' + r.error.message : ''}`)
  return r.stdout.trim()
}

// ---- 参数 ----
let versionArg = ''
let target = 'all'
let rebuild = false
let bumpKind = 'patch'
let autoBump = true
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]
  if (a === '--help' || a === '-h') {
    console.log('用法：node scripts/release/release.mjs [x.y.z] [--target=all|windows|linux|docker] [--rebuild]')
    process.exit(0)
  } else if (a === '--rebuild') rebuild = true
  else if (a.startsWith('--target=')) target = a.slice('--target='.length)
  else if (a === '--target') target = process.argv[++i] || ''
  else if (/^\d+\.\d+\.\d+$/.test(a)) { versionArg = a; autoBump = false }
  else if (/^(patch|minor|major)$/.test(a)) { bumpKind = a; autoBump = true }
  else fail(`不认识的参数：${a}`)
}
if (!TARGETS.has(target)) fail(`--target 只能是 all|windows|linux|docker，收到：${target}`)

function nextVersion(cur, kind) {
  const [ma, mi, pa] = cur.split('.').map((n) => Number(n))
  if (kind === 'major') return `${ma + 1}.0.0`
  if (kind === 'minor') return `${ma}.${mi + 1}.0`
  return `${ma}.${mi}.${pa + 1}`
}

// ---- 1. 预检 ----
log('检查 gh 登录 / 工作区 / 分支 / 固定参数…')
const auth = runCapture(GH, ['auth', 'status'])
if (auth.status !== 0) fail('gh 未登录（先运行 gh auth login）')
const dirty = must(GIT, ['status', '--porcelain'], '读取 git 状态')
if (dirty) fail('工作区有未提交改动，先提交或清理再发版：\n' + dirty)
const branch = must(GIT, ['rev-parse', '--abbrev-ref', 'HEAD'], '读取当前分支')
if (branch !== 'master') fail(`当前分支是 ${branch}，发版只在 master 上做`)
must(GIT, ['fetch', 'origin', 'master'], 'git fetch origin master')
const localHead = must(GIT, ['rev-parse', 'HEAD'], '读取本地 HEAD')
const remoteHead = must(GIT, ['rev-parse', 'origin/master'], '读取远端 master')
if (localHead !== remoteHead) fail('本地 master 与 origin/master 不一致，先 pull/merge 再发版')
const cfgCheck = runCapture(process.execPath, ['src/sys-release-config-check.ts'])
if (cfgCheck.status !== 0) fail('固定发版参数校验失败：\n' + cfgCheck.stderr + cfgCheck.stdout)
log(`固定参数 OK：node=${config.nodeVersion} electron=${config.toolchain.electron} electron-builder=${config.toolchain.electronBuilder} · ${config.runners.windows} / ${config.runners.linux}`)

// ---- 2. 版本 ----
const currentVersion = String(pkg.version)
let version = ''
if (rebuild) {
  version = versionArg || currentVersion
  if (version !== currentVersion) fail(`--rebuild 只能用当前 package.json 版本 ${currentVersion}（收到 ${version}）`)
} else {
  version = versionArg || (autoBump ? nextVersion(currentVersion, bumpKind) : '')
  if (!version) fail('没有版本号')
  if (version === currentVersion) fail(`版本号 ${version} 与当前相同；要重发同一版本请加 --rebuild`)
  const cmp = (a, b) => { const A = a.split('.').map(Number), B = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] - B[i]; return 0 }
  if (cmp(version, currentVersion) < 0) fail(`新版本 ${version} 不能小于当前版本 ${currentVersion}`)
}

const tag = `${config.releaseTagPrefix || 'v'}${version}`

if (rebuild) {
  const tagExists = runCapture(GIT, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).status === 0
  if (!tagExists) fail(`--rebuild 需要本地已存在 tag ${tag}`)
  const tagCommit = must(GIT, ['rev-list', '-n', '1', tag], '读取 tag 指向')
  if (tagCommit !== localHead) fail(`tag ${tag} 指向 ${tagCommit.slice(0, 7)}，当前 HEAD 是 ${localHead.slice(0, 7)}；请 checkout 到该 tag 的提交再重发`)
  log(`重发模式：版本 ${version}，目标 ${target}`)
} else {
  log(`准备版本 ${version}（当前 ${currentVersion}）`)
  must(process.execPath, ['src/sys-bump-version.ts', `--set=${version}`], '版本 bump 互校')
  must(GIT, ['add', 'package.json'], 'git add package.json')
  if (runCapture(GIT, ['diff', '--cached', '--quiet']).status !== 0) {
    must(GIT, ['commit', '-m', `release: v${version}`], '提交版本号')
  }
  // 推送 master（网络抖动重试）
  for (let i = 1; i <= 6; i++) {
    const p = runCapture(GIT, ['push', 'origin', 'master'])
    if (p.status === 0) break
    if (i === 6) fail('推送 master 失败：' + (p.stderr || p.error?.message || ''))
    log(`推送 master 失败（第 ${i} 次），4s 后重试…`)
    await sleep(4000)
  }
  if (runCapture(GIT, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).status === 0) {
    fail(`tag ${tag} 已存在；换一个更高的版本号，或用 --rebuild 重发已有版本`)
  }
  must(GIT, ['tag', tag], '创建 tag')
  for (let i = 1; i <= 6; i++) {
    const p = runCapture(GIT, ['push', 'origin', tag])
    if (p.status === 0) break
    if (i === 6) fail('推送 tag 失败：' + (p.stderr || p.error?.message || ''))
    log(`推送 tag 失败（第 ${i} 次），4s 后重试…`)
    await sleep(4000)
  }
  log(`已推送 master + ${tag}`)
}

// ---- 3. 触发并等待 Release 工作流（Windows / Linux / Docker 由 targets 决定） ----
const dispatchAt = Date.now()
log(`触发工作流 ${config.releaseWorkflow}：version=${version} targets=${target}`)
must(GH, ['workflow', 'run', config.releaseWorkflow, '--repo', config.repo, '--ref', 'master',
  '-f', `version=${version}`, '-f', `targets=${target}`], '触发 GitHub Actions 工作流')

let runId = ''
let runUrl = ''
for (let i = 0; i < 40; i++) {
  await sleep(3000)
  const out = runCapture(GH, ['run', 'list', '--repo', config.repo, '--workflow', config.releaseWorkflow,
    '--event', 'workflow_dispatch', '--limit', '15',
    '--json', 'databaseId,createdAt,status,conclusion,url,displayTitle'])
  if (out.status !== 0) continue
  let runs = []
  try { runs = JSON.parse(out.stdout) } catch { continue }
  const fresh = runs
    .filter((r) => Date.parse(r.createdAt) >= dispatchAt - 5000)
    .sort((a, b) => Number(b.databaseId) - Number(a.databaseId))
  if (fresh.length) {
    runId = String(fresh[0].databaseId)
    runUrl = fresh[0].url || ''
    break
  }
}
if (!runId) fail('等了 2 分钟没看到新的 Release 工作流运行，去 Actions 页面确认')
log(`工作流运行：${runUrl || runId}`)

const watch = spawnSync(GH, ['run', 'watch', runId, '--repo', config.repo, '--exit-status', '--interval', '15'], { stdio: 'inherit' })
if (watch.status !== 0) {
  console.error(`\n[release] 工作流失败：${runUrl || runId}`)
  console.error(`[release] 看失败步骤：gh run view ${runId} --repo ${config.repo} --log-failed`)
  process.exit(1)
}

// ---- 4. 核对 Release 资产与更新元数据 ----
log('工作流成功，核对 Release 资产…')
const rel = JSON.parse(must(GH, ['release', 'view', tag, '--repo', config.repo, '--json', 'name,tagName,url,isDraft,isPrerelease,assets'], '读取 Release'))
const assetMap = new Map((rel.assets || []).map((a) => [a.name, a]))
const expected = []
if (target === 'all' || target === 'windows') expected.push(
  `Aziya-${version}-Windows-x64.exe`,
  `Aziya-${version}-Windows-x64.exe.blockmap`,
  'latest.yml',
)
if (target === 'all' || target === 'linux' || target === 'docker') expected.push(
  `Aziya-${version}-Linux-x86_64.AppImage`,
  `Aziya-${version}-Linux-amd64.deb`,
  'latest-linux.yml',
  `aziya-dist-${version}.tar.gz`,
)
const missing = expected.filter((n) => !assetMap.has(n))
if (missing.length) fail(`Release ${tag} 缺少资产：${missing.join(', ')}`)

// 下载 latest*.yml 核对版本与引用
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-release-check-'))
try {
  const patterns = []
  if (expected.includes('latest.yml')) patterns.push('--pattern', 'latest.yml')
  if (expected.includes('latest-linux.yml')) patterns.push('--pattern', 'latest-linux.yml')
  if (patterns.length) {
    must(GH, ['release', 'download', tag, '--repo', config.repo, '--dir', tmp, '--clobber', ...patterns], '下载更新元数据')
  }
  for (const name of ['latest.yml', 'latest-linux.yml']) {
    const f = path.join(tmp, name)
    if (!fs.existsSync(f)) continue
    const text = fs.readFileSync(f, 'utf8')
    if (!new RegExp(`^version:\\s*${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(text)) fail(`${name} 的 version 不是 ${version}`)
    const filesBlock = [...text.matchAll(/^\s*-\s*url:\s*(\S+)\s*$/gm)].map((m) => m[1])
    if (!filesBlock.length) fail(`${name} 没有 files 条目`)
    for (const u of filesBlock) if (!assetMap.has(u)) fail(`${name} 引用了不存在的资产：${u}`)
    // 远端资产大小必须与 latest*.yml 声明一致：上传截断/覆盖半成品在客户端就是 NSIS 完整性报错，
    // 本地脚本先把这一步挡掉（用户 2026-12-20 实测下载到损坏包）。
    for (const m of text.matchAll(/-\s*url:\s*(\S+)[\s\S]*?\n\s*size:\s*(\d+)/g)) {
      const [, u, sizeStr] = m
      const remote = assetMap.get(u)
      if (remote && Number(sizeStr) !== Number(remote.size)) {
        fail(`${name} 声明 ${u} 大小为 ${sizeStr}，但 Release 上实际是 ${remote.size}（上传不完整？）`)
      }
    }
    if (name === 'latest-linux.yml') {
      if (!filesBlock.some((u) => /\.AppImage$/.test(u))) fail('latest-linux.yml 缺少 AppImage 条目')
      if (!filesBlock.some((u) => /\.deb$/.test(u))) fail('latest-linux.yml 缺少 deb 条目')
    }
    log(`${name} 校验通过：${filesBlock.join(' + ')}`)
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

// Docker 任务成功性（已在同一 workflow run 里；这里再确认 job 结论并打印镜像）
if (target === 'all' || target === 'docker') {
  const jobs = JSON.parse(must(GH, ['run', 'view', runId, '--repo', config.repo, '--json', 'jobs'], '读取工作流任务'))
  const dj = (jobs.jobs || []).find((j) => /docker|publish/i.test(String(j.name || '')))
  if (!dj) fail('工作流里没找到 Docker 任务')
  if (dj.conclusion !== 'success') fail(`Docker 任务结论是 ${dj.conclusion}`)
  const ghcr = config.targets?.docker?.images?.map((s) => String(s).replace(/\$\{version\}/g, version)) || []
  log('Docker 镜像已发布：' + ghcr.join(' , '))
}

log(`全部完成 ✓  Release：${rel.url}`)
log('资产：')
for (const [name, a] of assetMap) log(`  - ${name} (${(a.size / 1048576).toFixed(1)} MB)`)
