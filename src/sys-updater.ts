// 双轨更新：装机态（NSIS 安装包）走 electron-updater + GitHub Release；源码态（git clone）走主线 ff-only 快进；分流尺 = app.isPackaged：装机后没有 .git，git 分支会直接判 not-git；源码运行读不到 app-update.yml；electron-updater 会报 feed 缺失。两条路互斥，各自只服务自己的部署形态；诚实边界（不假装成功）：离线 / GitHub 限流 / 工作区脏（源码态）/ 无 Release asset（装机态）
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { app, net } from 'electron'
import { PROJECT_ROOT } from './sys-launcher-core.ts'
import { semverCompare as compareSemver } from './sys-version-source.ts'
import {
  type UpdateSource, defaultUpdateSources, assetUrl, pickFastestSource, byteProgress, formatSourceProbeLog,
} from './update-source-i02.ts'
import { installLaunchArgs } from './updater-install-phase.ts'
const execFileP = promisify(execFile)

const GITHUB_REPO = 'icesysoar/Aziya-frontend'
const BRANCH = 'master'
const GIT_OPTS = { cwd: PROJECT_ROOT, windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }

/** 部署形态：true = 安装包（走 electron-updater），false = 源码运行（走 git 快进）。 */
function isInstalled(): boolean {
  try { return app.isPackaged === true } catch { return false }
}

// electron-updater 只在装机态用到，懒加载避免源码态/Electron 未就绪时碰它。
type AutoUpdaterLike = {
  checkForUpdates: () => Promise<{ isUpdateAvailable: boolean; updateInfo?: { version?: string } } | null>
  downloadUpdate: () => Promise<string[]>
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void
  setFeedURL: (url: { provider: string; owner?: string; repo?: string; url?: string }) => void
  autoInstallOnAppQuit: boolean
  /** 必须关掉：electron-updater 默认 true，checkForUpdates() 会直接在后台开始下载且无进度——2026-12-20 实测就是这个让圆环永远停在 0%。 */
  autoDownload: boolean
  // EventEmitter 基类自带：download-progress 进度事件挂这里（2026-12-14 升级横幅进度条用——慢网络下「处理中…」没有百分比，用户以为卡死，实测教训）
  on?: (event: string, cb: (p: unknown) => void) => void
  removeAllListeners?: (event?: string) => void
}
let _autoUpdater: AutoUpdaterLike | null = null
async function getAutoUpdater(): Promise<AutoUpdaterLike> {
  if (_autoUpdater) return _autoUpdater
  // electron-updater 6.x 的 autoUpdater 是 `Object.defineProperty(exports, 'autoUpdater', {get})`；动态 getter：Node 的 CJS 命名导出静态分析（cjs-module-lexer）抓不到它，所以；`import('electron-updater')` 的 namespace 上 autoUpdater 是 undefined（实测 namespace keys；只有 AppImageUpdater/NsisUpdater/default/module.exports…），真身在 default.autoUpdater；只取 mod.autoUpdater 会在装机态报 `Cannot read properties of undefined (reading 'setFeedURL')`；兼容三种形态：命名导出 / default 上的实例 / module.exports 上的实例
  const mod = await import('electron-updater') as unknown as {
    autoUpdater?: AutoUpdaterLike
    default?: { autoUpdater?: AutoUpdaterLike }
    'module.exports'?: { autoUpdater?: AutoUpdaterLike }
  }
  const updater = mod.autoUpdater ?? mod.default?.autoUpdater ?? mod['module.exports']?.autoUpdater
  if (!updater) throw new Error('electron-updater 模块已加载但找不到 autoUpdater 实例（导出结构不兼容）')
  // 显式喂 GitHub feed：不依赖打包时生成的 app-update.yml（那文件在 --dir 阶段不产出）。
  updater.setFeedURL({ provider: 'github', owner: 'icesysoar', repo: 'Aziya-frontend' })
  // 2026-12-14 自愈：electron-updater 的**下载**阶段仍读 <resources>/app-update.yml（实测缺它 ⇒ check 通、下载 ENOENT，真 GitHub feed 同样炸）；旧安装包/热补丁形态可能没有 —— 这里补写一份与上方 feed 逐字一致
  try {
    const updYml = path.join(path.dirname(app.getAppPath()), 'app-update.yml')
    if (!fs.existsSync(updYml)) {
      fs.writeFileSync(updYml, 'provider: github\nowner: icesysoar\nrepo: Aziya-frontend\nupdaterCacheDirName: aziya-updater\n')
      console.log('[updater] 已补写 app-update.yml（下载必需，原先缺失）')
    }
  } catch { /* 只读目录写不了就跳过：patch:install 每次都会补种 */ }
  // 升级包落盘后不自动装（由用户点「更新并重启」显式触发 quitAndInstall）。
  updater.autoInstallOnAppQuit = false
  // 关掉自动下载：否则启动检查/手动检查只要发现新版就会在后台直接开始下载，
  // 用户点升级时下载早已在进行（进度监听挂晚了，收不到事件，圆环永远 0%）。下载只由 updater:update 显式触发。
  updater.autoDownload = false
  _autoUpdater = updater
  return _autoUpdater
}

export type UpdaterResult = {
  ok: boolean
  available: boolean
  localCommits: number | null
  remoteCommits: number | null
  remoteSha: string | null
  /** 本地**领先**主线（有未推送的本地提交）。它与 available=false 是两回事：
   *  那种时候界面不许说「已是最新版本（与主线一致）」—— 那句话是假话。 */
  localAhead?: boolean
  updated?: boolean
  error?: string
  reason?: 'not-git' | 'dirty' | 'offline'
  /** 部署形态：installed = 安装包 electron-updater；source = 源码 git 快进。 */
  channel?: 'installed' | 'source'
  /** 装机态远端版本号（来自 Release tag / latest.yml）。 */
  remoteVersion?: string
  /** 当前应用版本号。 */
  currentVersion?: string
  /** 2026-12-14 诚实口径：本地比 GitHub 最新 Release 还新（发布流程没跟上）—— 与 available=false 是两回事，界面不许只说「已是最新」。 */
  localAheadRelease?: boolean
  /** 最新 Release 缺少 latest-linux.yml 或 Linux 安装包（历史发布漏传），无法交给 electron-updater 自动下载。 */
  manifestMissing?: boolean
}

async function git(args: string[]): Promise<string> {
  const { stdout } = await execFileP('git', args, GIT_OPTS)
  return stdout.trim()
}

async function isGitRepo(): Promise<boolean> {
  try {
    return (await git(['rev-parse', '--is-inside-work-tree'])) === 'true'
  } catch {
    return false
  }
}

async function localCommits(): Promise<number | null> {
  try {
    const n = Number.parseInt(await git(['rev-list', '--count', 'HEAD']), 10)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

async function localHead(): Promise<string> {
  try {
    return await git(['rev-parse', 'HEAD'])
  } catch {
    return ''
  }
}

async function dirty(): Promise<boolean> {
  try {
    return (await git(['status', '--porcelain'])).length > 0
  } catch {
    return false
  }
}

// 远端主线提交数：GitHub API /commits?per_page=1 响应头 Link 的 rel=last 页码即总数；（公共仓库免鉴权，每小时 60 次上限，对手动点击足够）。API 不可用（离线/限流）时；回落 git ls-remote 比 SHA —— 拿不到计数，但「有没有新提交」依然可判
async function remoteInfo(): Promise<{ commits: number | null; sha: string }> {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=1`, {
      headers: { 'User-Agent': 'OpenAziya-Updater', Accept: 'application/vnd.github+json' },
    })
    if (res.ok) {
      const link = res.headers.get('link') || ''
      const m = /[?&]page=(\d+)>;\s*rel="last"/.exec(link)
      let commits: number | null = m ? Number.parseInt(m[1], 10) : null
      let sha = ''
      try {
        const data = await res.json() as Array<{ sha?: string }>
        if (Array.isArray(data) && data[0] && data[0].sha) sha = data[0].sha
      } catch {
        // body 解析失败不影响计数与 SHA 回落
      }
      if (!Number.isFinite(commits)) commits = null
      return { commits, sha }
    }
  } catch {
    // 离线或 GitHub 不可达 —— 走 ls-remote 回落
  }
  const out = await git(['ls-remote', 'origin', `refs/heads/${BRANCH}`])
  return { commits: null, sha: (out.split(/\s+/)[0]) || '' }
}

/** 检查更新（分发）：装机态查 GitHub Release，源码态比主线提交数。只读，不改任何东西。 */
export async function checkForUpdates(): Promise<UpdaterResult> {
  if (isInstalled()) return checkInstalledUpdate()
  return checkSourceUpdate()
}

// 2026-12-14 本机网络实测：到 github.com 主站（releases.atom / releases.latest）间歇性超时（ERR_CONNECTION_TIMED_OUT），一次失败不代表下次失败（错误里甚至带着上一次成功拿到的 feed）——
// 检查/下载都加指数退避重试；download 的重试还有额外价值：electron-updater 带 blockmap 差分续传，网络抖动断开后重试只补剩余部分
async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 3, baseDelayMs = 4000, shouldRetry?: (e: unknown) => boolean): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (e) {
      lastError = e
      // 确定性错误（如历史 Release 缺 latest-linux.yml 的 404）重试也不会变好，直接交给兜底
      if (shouldRetry && !shouldRetry(e)) break
      if (attempt < attempts) {
        const delay = baseDelayMs * attempt
        console.warn(`[updater] ${label} 第 ${attempt} 次失败（${(e as Error).message || e}），${delay / 1000}s 后重试`)
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }
  throw lastError
}

/** 历史 Release 未上传 latest-linux.yml 时 electron-updater 会报 404；识别这类错误走 Releases API 兜底。 */
function isMissingLinuxManifestError(e: unknown): boolean {
  const err = e as { code?: string; message?: string }
  return err?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || /latest-linux\.yml/i.test(String(err?.message || e || ''))
}

type GitHubLatestRelease = {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  assets?: Array<{ name?: string }>
}

async function fetchLatestGitHubRelease(): Promise<GitHubLatestRelease> {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { 'User-Agent': 'OpenAziya-Updater', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`)
  return await res.json() as GitHubLatestRelease
}

/** 最新 Release 缺 latest-linux.yml 时的版本检查兜底：只做诚实判版本，不假装可自动下载。 */
async function checkInstalledUpdateViaReleaseApi(currentVersion: string): Promise<UpdaterResult> {
  try {
    const release = await withRetry('查询 GitHub Release', () => fetchLatestGitHubRelease())
    const tag = String(release.tag_name || '').trim().replace(/^v/, '')
    if (!tag) throw new Error('最新 Release 缺少 tag_name')
    const names = Array.isArray(release.assets) ? release.assets.map((a) => String(a.name || '')) : []
    const hasManifest = names.includes('latest-linux.yml')
    const hasLinuxPackage = names.some((n) => /-Linux-.*\.(AppImage|deb)$/i.test(n))
    const ahead = compareSemver(currentVersion, tag) > 0
    const newer = compareSemver(tag, currentVersion) > 0
    const incompleteLinuxRelease = newer && (!hasManifest || !hasLinuxPackage)
    return {
      ok: true,
      available: newer && !incompleteLinuxRelease,
      localCommits: null, remoteCommits: null, remoteSha: null,
      channel: 'installed',
      currentVersion,
      remoteVersion: tag,
      ...(ahead ? { localAheadRelease: true } : {}),
      ...(incompleteLinuxRelease ? { manifestMissing: true } : {}),
    }
  } catch (e) {
    return {
      ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null,
      channel: 'installed', currentVersion, reason: 'offline',
      error: '查询 GitHub Release 失败（离线或仓库未发布安装包）：' + ((e as Error).message || String(e)),
    }
  }
}

/** 装机态：electron-updater 查 GitHub Release 的 latest.yml。只读，不下载。 */
async function checkInstalledUpdate(): Promise<UpdaterResult> {
  const currentVersion = app.getVersion()
  try {
    const updater = await getAutoUpdater()
    const result = await withRetry(
      '检查更新',
      () => updater.checkForUpdates(),
      3,
      4000,
      (e) => !(process.platform === 'linux' && isMissingLinuxManifestError(e)),
    )
    const remoteVersion = result?.updateInfo?.version
    const ahead = remoteVersion ? compareSemver(currentVersion, remoteVersion) > 0 : false
    return {
      ok: true,
      available: result?.isUpdateAvailable === true,
      localCommits: null,
      remoteCommits: null,
      remoteSha: null,
      channel: 'installed',
      currentVersion,
      ...(remoteVersion ? { remoteVersion } : {}),
      ...(ahead ? { localAheadRelease: true } : {}),
    }
  } catch (e) {
    if (process.platform === 'linux' && isMissingLinuxManifestError(e)) {
      return checkInstalledUpdateViaReleaseApi(currentVersion)
    }
    return {
      ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null,
      channel: 'installed', currentVersion, reason: 'offline',
      error: '查询 GitHub Release 失败（离线或仓库未发布安装包）：' + ((e as Error).message || String(e)),
    }
  }
}

/** 源码态：本地 commit 数 vs 远端主线。只读，不改任何东西。 */
async function checkSourceUpdate(): Promise<UpdaterResult> {
  if (!(await isGitRepo())) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, channel: 'source', reason: 'not-git', error: '当前部署不是 git 仓库，无法检查更新' }
  }
  const local = await localCommits()
  let remote: { commits: number | null; sha: string }
  try {
    remote = await remoteInfo()
  } catch {
    return { ok: false, available: false, localCommits: local, remoteCommits: null, remoteSha: null, channel: 'source', reason: 'offline', error: '连不上 GitHub（离线或被限流），稍后重试' }
  }
  const head = await localHead()
  // 计数可得时比大小；只有 SHA 时比 SHA（不同即有新提交）
  const available = remote.commits != null && local != null
    ? remote.commits > local
    : !!remote.sha && !!head && remote.sha !== head
  // 本地领先 = 有未推送提交。此时 available 自然是 false，但「没有新版本」与「我们比主线新」；是两件不同的事，界面要能说得出后者（不然它会显示「已是最新版本（与主线一致）」= 假话）
  const localAhead = remote.commits != null && local != null && local > remote.commits
  return {
    ok: true,
    available,
    localAhead,
    localCommits: local,
    remoteCommits: remote.commits,
    remoteSha: remote.sha ? remote.sha.slice(0, 7) : null,
    channel: 'source',
  }
}

/* 开机横幅判据（纯函数，主进程与渲染层共用一把尺）：只在「确有新内容可快进」时提示；非 git / 离线 / 本地领先 / 与主线一致都**不出声** ——；量不到就说量不到，不许把"没查到"演成"没更新"，也不许每天追着一台永远领先的开发机 nag */
export type StartupNotice = {
  show: boolean
  ahead: number | null
  /** 横幅文案按部署形态分流：装机态报 Release 版本号，源码态才说「主线领先 N 提交」。 */
  channel?: 'installed' | 'source'
  remoteVersion?: string
  currentVersion?: string
}
export function decideStartupNotice(r: UpdaterResult): StartupNotice {
  if (!r.ok || !r.available || r.localAhead) return { show: false, ahead: null }
  const ahead = r.remoteCommits != null && r.localCommits != null ? r.remoteCommits - r.localCommits : null
  return {
    show: true,
    ahead: ahead != null && ahead > 0 ? ahead : null,
    channel: r.channel,
    ...(r.remoteVersion ? { remoteVersion: r.remoteVersion } : {}),
    ...(r.currentVersion ? { currentVersion: r.currentVersion } : {}),
  }
}

/** 执行更新（分发）：装机态下载 Release 安装包；源码态 fetch + ff-only 快进。progressCb：装机态下载进度回调（渲染层横幅用）。 */
export async function applyUpdate(progressCb?: (p: UpdProgress) => void): Promise<UpdaterResult> {
  if (isInstalled()) return applyInstalledUpdate(progressCb)
  return applySourceUpdate()
}

/** 升级进度（渲染层横幅显示用） */
export type UpdProgress = {
  percent: number
  mbps: number
  /** I02：真实落盘字节/总字节；慢网下界面据此显示小数百分比，不把 0.x% 抹成 0 */
  bytes?: number
  total?: number
  text?: string
}

// T5：测速探针优先走 Electron net.fetch（与 electron-updater 同一网络栈与代理开关），不可用时退回 Node fetch
function updaterProbeFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    if (net && typeof net.fetch === 'function') return net.fetch(url, init) as unknown as Promise<Response>
  } catch { /* 退回 Node fetch */ }
  return fetch(url, init)
}

/** 装机态：下载最新安装包到磁盘。真正安装由 renderer 随后调 quitAndInstall（见 sys-electron-main 的 updater:relaunch）。 */
async function applyInstalledUpdate(progressCb?: (p: UpdProgress) => void): Promise<UpdaterResult> {
  const currentVersion = app.getVersion()
  try {
    const updater = await getAutoUpdater()
    // 挂下载进度事件（横幅显示百分比——慢网络下「处理中…」被当成卡死，2026-12-14 虚拟机实测教训）；_autoUpdater 有缓存，防重复挂先清
    if (progressCb && typeof updater.on === 'function') {
      try {
        updater.removeAllListeners?.('download-progress')
        updater.on('download-progress', (raw: unknown) => {
          const p = raw as { percent?: number; bytesPerSecond?: number; transferred?: number; total?: number }
          try {
            // I02：按真实字节算，慢网保留 2 位小数（electron-updater 秒级上报 + 界面取整会把 0.x% 抹成 0）
            const bp = byteProgress(
              Number(p.transferred) || (Number(p.percent) / 100) * (Number(p.total) || 133117029),
              Number(p.total) || 133117029,
              Math.round((Number(p.bytesPerSecond) || 0) / 1048576 * 100) / 100,
            )
            progressCb({ percent: bp.percent, mbps: bp.mbps, bytes: bp.bytes, total: bp.total, text: bp.text })
          } catch { /* 回调异常不影响下载 */ }
        })
      } catch { /* 进度可选，失败不影响升级 */ }
    }
    // 2026-12-14 修「Please check update first」（实测：设置页独立点「下载安装包」不先点检查必炸）—— electron-updater 的 downloadUpdate 依赖最近一次 check 留下的 updateInfo，没有就拒绝；下载前先查一次（顺手把 remoteVersion 一起带回）
    const check = await withRetry('检查更新', () => updater.checkForUpdates())
    const remoteVersion = check?.updateInfo?.version
    if (check && check.isUpdateAvailable === false) {
      return {
        ok: true, available: false, localCommits: null, remoteCommits: null, remoteSha: null,
        updated: false, channel: 'installed', currentVersion,
        ...(remoteVersion ? { remoteVersion } : {}),
        error: '已经是最新版本，没有可下载的安装包',
      }
    }
    // I02：下载源可配置 + 多源测速。检查仍走 GitHub feed（api.github.com 实测 0.9s 稳）；
    // 只对下载阶段按速度选源，镜像/CDN 用 generic provider 重新 check 后下载；失败回退 GitHub。
    const version = remoteVersion || String(check?.updateInfo?.version || '')
    const asset = version ? `Aziya-${version}-Windows-x64.exe` : ''
    const sources = defaultUpdateSources(process.env.AZIYA_UPDATE_URL)
    let sourceId = 'github'
    let files: string[] = []
    let downloadError = ''
    if (version && asset && sources.length > 1) {
      // 短样本测速：1MB Range，2 秒超时。真实字节口径报给界面，慢网不抹成 0。
      const picked = await pickFastestSource(sources, {
        version, asset,
        probe: async (s: UpdateSource) => {
          const url = assetUrl(s, asset)
          if (!url) return { ok: false, bytesPerSec: 0 }
          try {
            const t0 = Date.now()
            const r = await updaterProbeFetch(url, {
              headers: { Range: 'bytes=0-1048575', 'User-Agent': 'Aziya-Updater-Probe' },
              signal: AbortSignal.timeout(6000),
            })
            if (!r.ok && r.status !== 206) return { ok: false, bytesPerSec: 0 }
            const buf = await r.arrayBuffer()
            const secs = Math.max(0.1, (Date.now() - t0) / 1000)
            return { ok: buf.byteLength > 0, bytesPerSec: buf.byteLength / secs }
          } catch { return { ok: false, bytesPerSec: 0 } }
        },
      })
      const ranked = [...picked.results]
        .sort((a, b) => (Number(b.result.ok) - Number(a.result.ok)) || (b.result.bytesPerSec - a.result.bytesPerSec))
      // T5：选中下载源与全部测速读数落日志（真机排障第一行）
      console.log(formatSourceProbeLog(picked.results, ranked[0]?.source ?? null))
      console.log(`[updater] 下载源尝试顺序: ${ranked.map((r) => r.source.id).join(' → ') || '(无)'}`)
      for (const candidate of ranked) {
        const s = candidate.source
        sourceId = s.id
        try {
          // 切源：GitHub 用原 feed；镜像/CDN 用 generic provider（其 latest.yml 已实测可取）。
          if (s.kind === 'github') {
            updater.setFeedURL({ provider: 'github', owner: 'icesysoar', repo: 'Aziya-frontend' })
          } else {
            const feed = s.kind === 'mirror'
              ? `https://gh-proxy.com/https://github.com/icesysoar/Aziya-frontend/releases/download/v${version}/`
              : s.baseUrl
            updater.setFeedURL({ provider: 'generic', url: feed })
          }
          console.log(`[updater] 选中下载源=${s.id}（${s.kind}${candidate.result.ok ? `，测速 ${Math.round(candidate.result.bytesPerSec / 1024)}KB/s` : '，测速失败'}）开始下载`)
          await withRetry('切源后检查', () => updater.checkForUpdates(), 2, 2000)
          files = await withRetry('下载安装包', () => updater.downloadUpdate(), 2, 4000)
          console.log(`[updater] 下载源 ${s.id} 成功（测速 ${Math.round(candidate.result.bytesPerSec / 1024)}KB/s）`)
          break
        } catch (e) {
          downloadError = `${s.id}: ${(e as Error).message || String(e)}`
          console.warn(`[updater] 下载源 ${s.id} 失败，尝试下一个：${downloadError}`)
        }
      }
      if (!files.length) {
        // 全部失败：恢复 GitHub feed 再试一次，确保不比改动前更差。
        console.warn('[updater] 所有多源试完仍失败，回退 GitHub 默认源')
        updater.setFeedURL({ provider: 'github', owner: 'icesysoar', repo: 'Aziya-frontend' })
        try {
          await withRetry('回退检查', () => updater.checkForUpdates(), 2, 2000)
          files = await withRetry('回退下载', () => updater.downloadUpdate(), 2, 4000)
          sourceId = 'github-fallback'
        } catch (e) {
          return {
            ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null,
            updated: false, channel: 'installed', currentVersion,
            ...(remoteVersion ? { remoteVersion } : {}),
            reason: 'offline', error: '所有下载源均失败：' + downloadError + '；回退 GitHub 也失败：' + ((e as Error).message || String(e)),
          }
        }
      }
    } else {
      console.log('[updater] 选中下载源=github（未启用多源测速，使用默认 feed）')
      files = await withRetry('下载安装包', () => updater.downloadUpdate(), 3, 6000)
    }
    // 兜底：安装包已在缓存里（downloadUpdate 秒回）或没收到进度事件时，也把圆环送到 100%。
    try {
      const bp = byteProgress(133117029, 133117029)
      progressCb?.({ percent: bp.percent, mbps: 0 })
    } catch { /* 进度回调失败不影响结果 */ }
    console.log(`[updater] 最终下载源=${sourceId} 文件数=${files.length}`)
    return {
      ok: true,
      available: false,
      localCommits: null, remoteCommits: null, remoteSha: null,
      updated: Array.isArray(files) && files.length > 0,
      channel: 'installed',
      currentVersion,
      ...(remoteVersion ? { remoteVersion } : {}),
    }
  } catch (e) {
    return {
      ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null,
      updated: false, channel: 'installed', currentVersion, reason: 'offline',
      error: '下载安装包失败：' + ((e as Error).message || String(e)),
    }
  }
}

/** 装机态安装已下载的包并重启。由「更新并重启」显式触发，不在下载后偷偷装。 */
export async function quitAndInstall(): Promise<boolean> {
  if (!isInstalled()) return false
  try {
    const updater = await getAutoUpdater()
    // 2026-12-22 另一台电脑真机实测报障：点确定、下载完，应用直接退出，全程没有任何安装画面；根因是这里原来传的 isSilent=true —— electron-updater 会给 NSIS 拼上 `/S`（静默开关），静默档不弹窗口、不出进度条，连 installer.nsh 的品牌安装页宏都明确跳过（「只管带界面的安装」）；改成带界面安装后，NSIS 在 `--updated` 模式下跳过许可页与目录页，只留安装进度页与完成页，用户看到的是一个进度条 —— 这就是「正常安装包」的形状（判据见 updater-install-phase.ts）。
    const args = installLaunchArgs('installed')
    if (!args) return false
    console.log(`[updater] 启动安装程序：isSilent=${args.isSilent}（false=带界面安装，NSIS 会弹安装进度页）`)
    updater.quitAndInstall(args.isSilent, args.isForceRunAfter)
    return true
  } catch {
    return false
  }
}

/** 源码态：fetch + merge --ff-only 快进到主线最新。有本地改动时拒绝（不替用户决定丢弃）。 */
async function applySourceUpdate(): Promise<UpdaterResult> {
  if (!(await isGitRepo())) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, channel: 'source', reason: 'not-git', error: '当前部署不是 git 仓库，无法自动更新' }
  }
  if (await dirty()) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, channel: 'source', reason: 'dirty', error: '工作区有未提交的改动 —— 请先提交或 git stash 后再更新（不替你丢弃任何改动）' }
  }
  try {
    await git(['fetch', 'origin', BRANCH])
  } catch (e) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, channel: 'source', reason: 'offline', error: 'git fetch 失败：' + ((e as Error).message || String(e)) }
  }
  const before = await localCommits()
  try {
    await git(['merge', '--ff-only', `origin/${BRANCH}`])
  } catch (e) {
    return { ok: false, available: false, localCommits: before, remoteCommits: null, remoteSha: null, updated: false, channel: 'source', error: '快进失败（本地与主线已分叉，或 index 被占用）：' + ((e as Error).message || String(e)) }
  }
  const after = await localCommits()
  return {
    ok: true,
    available: false,
    localCommits: after,
    // remoteCommits 故意留 null：ff-only 成功后没有再向远端核过一次计数；拿 after 冒充「远端也是这个数」是编数据（诚实边界，§1.6）
    remoteCommits: null,
    remoteSha: null,
    updated: after != null && before != null && after > before,
    channel: 'source',
  }
}
