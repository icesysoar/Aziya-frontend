// updater.ts — 软件更新（Git 主线比对 + ff-only 快进，2026-10-16）
// ─────────────────────────────────────────────────────────────────
// 背景：原 updater:check 实现 require('electron-updater')，但该包不在 dependencies、
// 本仓也没有 electron-builder 发布管线 ⇒ 点击必抛 Cannot find module，更新功能是死的。
// 本仓实际部署形态 = git clone（origin = github.com/icesysoar/OpenAziya，分支 master），
// 所以「更新到主线最新」的正确语义 = 与主线比对提交数，再 ff-only 快进。
// 诚实边界（不假装成功）：非 git 部署 / 工作区有未提交改动 / 离线或 GitHub 限流。
// 更新只改源码：重启应用后生效；dist 与 electron out 若陈旧，主进程开机的 distStale
// 检测会挂横幅（判据不在这里造第二份）。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { PROJECT_ROOT } from './sys-launcher-core.ts'
const execFileP = promisify(execFile)

const GITHUB_REPO = 'icesysoar/OpenAziya'
const BRANCH = 'master'
const GIT_OPTS = { cwd: PROJECT_ROOT, windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }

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

// 远端主线提交数：GitHub API /commits?per_page=1 响应头 Link 的 rel=last 页码即总数
// （公共仓库免鉴权，每小时 60 次上限，对手动点击足够）。API 不可用（离线/限流）时
// 回落 git ls-remote 比 SHA —— 拿不到计数，但「有没有新提交」依然可判。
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

/** 检查更新：本地 commit 数 vs 远端主线。只读，不改任何东西。 */
export async function checkForUpdates(): Promise<UpdaterResult> {
  if (!(await isGitRepo())) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, reason: 'not-git', error: '当前部署不是 git 仓库，无法检查更新' }
  }
  const local = await localCommits()
  let remote: { commits: number | null; sha: string }
  try {
    remote = await remoteInfo()
  } catch {
    return { ok: false, available: false, localCommits: local, remoteCommits: null, remoteSha: null, reason: 'offline', error: '连不上 GitHub（离线或被限流），稍后重试' }
  }
  const head = await localHead()
  // 计数可得时比大小；只有 SHA 时比 SHA（不同即有新提交）
  const available = remote.commits != null && local != null
    ? remote.commits > local
    : !!remote.sha && !!head && remote.sha !== head
  // 本地领先 = 有未推送提交。此时 available 自然是 false，但「没有新版本」与「我们比主线新」
  // 是两件不同的事，界面要能说得出后者（不然它会显示「已是最新版本（与主线一致）」= 假话）。
  const localAhead = remote.commits != null && local != null && local > remote.commits
  return {
    ok: true,
    available,
    localAhead,
    localCommits: local,
    remoteCommits: remote.commits,
    remoteSha: remote.sha ? remote.sha.slice(0, 7) : null,
  }
}

/** 开机横幅判据（纯函数，主进程与渲染层共用一把尺）：
 *  只在「确有新内容可快进」时提示；非 git / 离线 / 本地领先 / 与主线一致都**不出声** ——
 *  量不到就说量不到，不许把"没查到"演成"没更新"，也不许每天追着一台永远领先的开发机 nag。 */
export type StartupNotice = { show: boolean; ahead: number | null }
export function decideStartupNotice(r: UpdaterResult): StartupNotice {
  if (!r.ok || !r.available || r.localAhead) return { show: false, ahead: null }
  const ahead = r.remoteCommits != null && r.localCommits != null ? r.remoteCommits - r.localCommits : null
  return { show: true, ahead: ahead != null && ahead > 0 ? ahead : null }
}

/** 执行更新：fetch + merge --ff-only 快进到主线最新。有本地改动时拒绝（不替用户决定丢弃）。 */
export async function applyUpdate(): Promise<UpdaterResult> {
  if (!(await isGitRepo())) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, reason: 'not-git', error: '当前部署不是 git 仓库，无法自动更新' }
  }
  if (await dirty()) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, reason: 'dirty', error: '工作区有未提交的改动 —— 请先提交或 git stash 后再更新（不替你丢弃任何改动）' }
  }
  try {
    await git(['fetch', 'origin', BRANCH])
  } catch (e) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, reason: 'offline', error: 'git fetch 失败：' + ((e as Error).message || String(e)) }
  }
  const before = await localCommits()
  try {
    await git(['merge', '--ff-only', `origin/${BRANCH}`])
  } catch (e) {
    return { ok: false, available: false, localCommits: before, remoteCommits: null, remoteSha: null, updated: false, error: '快进失败（本地与主线已分叉，或 index 被占用）：' + ((e as Error).message || String(e)) }
  }
  const after = await localCommits()
  return {
    ok: true,
    available: false,
    localCommits: after,
    // remoteCommits 故意留 null：ff-only 成功后没有再向远端核过一次计数，
    // 拿 after 冒充「远端也是这个数」是编数据（诚实边界，§1.6）。
    remoteCommits: null,
    remoteSha: null,
    updated: after != null && before != null && after > before,
  }
}
