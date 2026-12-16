// 升级界面唯一文案口：判据 → 文案/按钮，主进程判据与两处界面共用，避免同一件事两种说法。
export type ViewKind = 'ok' | 'info' | 'error'
export type ViewChannel = 'installed' | 'source'

export interface CheckResultShape {
  ok: boolean
  available: boolean
  channel?: ViewChannel
  remoteVersion?: string
  currentVersion?: string
  localAheadRelease?: boolean
  localAhead?: boolean
  localCommits?: number | null
  remoteCommits?: number | null
  error?: string
}

export interface UpdateResultShape {
  ok: boolean
  updated?: boolean
  available: boolean
  channel?: ViewChannel
  localCommits?: number | null
  error?: string
}

export interface BannerShape {
  show?: boolean
  ahead?: number | null
  channel?: ViewChannel
  remoteVersion?: string
  currentVersion?: string
}

export interface ViewStatus {
  text: string
  kind: ViewKind
  available: boolean
  channel: ViewChannel
  installReady: boolean
}

export function checkStatusOf(r: CheckResultShape): ViewStatus {
  const channel: ViewChannel = r.channel === 'installed' ? 'installed' : 'source'
  const base = { available: !!r.available, channel, installReady: false }
  if (!r.ok) return { ...base, available: false, kind: 'error', text: '检查更新失败: ' + (r.error || '未知') }
  if (channel === 'installed') {
    if (r.available) return { ...base, kind: 'ok', text: `发现新版本 v${r.remoteVersion || '?'}（当前 v${r.currentVersion || '?'}），点「下载安装包」升级` }
    if (r.localAheadRelease) return { ...base, kind: 'ok', text: `当前 v${r.currentVersion || '?'} 比 GitHub Release（v${r.remoteVersion || '?'}）还新 —— 发布流程尚未跟上，暂无可升级的安装包` }
    return { ...base, kind: 'ok', text: `已是最新版本（v${r.currentVersion || '?'}，与 GitHub Release v${r.remoteVersion || '?'} 一致）` }
  }
  if (r.available) {
    const ahead = r.remoteCommits != null && r.localCommits != null ? r.remoteCommits - r.localCommits : null
    return { ...base, kind: 'ok', text: ahead != null ? `主线领先 ${ahead} 个提交（本地 ${r.localCommits} / 主线 ${r.remoteCommits}）` : '主线有新的提交，点「更新到主线」升级' }
  }
  if (r.localAhead && r.localCommits != null && r.remoteCommits != null) {
    return { ...base, kind: 'info', text: `本地领先主线 ${r.localCommits - r.remoteCommits} 个提交（有未推送的本地提交）—— 主线暂无新内容` }
  }
  return { ...base, kind: 'ok', text: r.localCommits != null ? `已是最新版本（与主线一致，共 ${r.localCommits} 个提交）` : '已是最新版本' }
}

export function updateStatusOf(r: UpdateResultShape): ViewStatus {
  const channel: ViewChannel = r.channel === 'installed' ? 'installed' : 'source'
  const base = { available: false, channel, installReady: false }
  if (!r.ok) return { ...base, kind: 'error', text: '更新失败: ' + (r.error || '未知') }
  if (r.updated) {
    return channel === 'installed'
      ? { ...base, kind: 'ok', installReady: true, text: '安装包已下载，点「重启并安装」完成升级' }
      : { ...base, kind: 'ok', text: `已快进到主线最新（${r.localCommits} 个提交）—— 重启应用后生效` }
  }
  return { ...base, kind: 'info', text: channel === 'installed' ? '没有可下载的安装包' : '无需更新：已与主线一致' }
}

export function bannerTextOf(n: BannerShape): string {
  if (n.channel === 'installed') return `发现新版本 v${n.remoteVersion || '?'}（当前 v${n.currentVersion || '?'}）—— 点「更新」下载安装包并重启生效`
  return (n.ahead != null ? `主线已领先 ${n.ahead} 个提交` : '主线有新版本') + ' —— 更新 = 快进到主线最新，重启后生效'
}

export function bannerActionOf(n: BannerShape, busy: boolean, progress: { percent: number; mbps: number } | null): string {
  if (!busy) return n.channel === 'installed' ? '下载并安装' : '更新并重启'
  return progress ? `下载中 ${progress.percent}%（${progress.mbps}MB/s）` : '准备下载…'
}

// 进度订阅的可撤销 seam：注册返回把手，谁注册谁负责摘，避免横幅反复打开时监听越攒越多。
export function createProgressSubscription(
  add: (event: string, cb: (...args: unknown[]) => void) => unknown,
  remove: (event: string, cb: (...args: unknown[]) => void) => unknown,
  cb: (p: { percent: number; mbps: number }) => void,
): () => void {
  const handler = (_event: unknown, data: unknown) => {
    try { cb(data as { percent: number; mbps: number }) } catch { /* 渲染层回调异常不影响推送 */ }
  }
  const event = 'updater:progress'
  add(event, handler)
  return () => { remove(event, handler) }
}
