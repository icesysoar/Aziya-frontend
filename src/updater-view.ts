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
  manifestMissing?: boolean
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
    if (r.manifestMissing && r.remoteVersion) return { ...base, kind: 'info', text: `发现 GitHub Release v${r.remoteVersion}（当前 v${r.currentVersion || '?'}），但该 Release 缺少 Linux 更新清单（latest-linux.yml）或安装包，暂无法自动下载；请等待重新发布或手动下载安装包` }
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

// 网速文案唯一口径：<1MB/s 用 KB/s（避免慢网显示 0.0 MB/s），0 不显示
export function formatUpdateSpeed(mbps: number): string {
  const n = Number(mbps) || 0
  if (n <= 0) return ''
  if (n >= 1) return `${n >= 100 ? Math.round(n) : n.toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(n * 1024))} KB/s`
}

// 百分比文案唯一口径：<1% 保留两位小数，慢网不抹成 0
export function formatUpdatePercent(percent: number): string {
  const raw = Math.max(0, Math.min(100, Number(percent) || 0))
  return raw > 0 && raw < 1 ? raw.toFixed(2) : String(Math.round(raw))
}

export function bannerActionOf(n: BannerShape, busy: boolean, progress: { percent: number; mbps: number } | null): string {
  if (!busy) return n.channel === 'installed' ? '下载并安装' : '更新并重启'
  if (!progress) return '准备下载…'
  const speed = formatUpdateSpeed(progress.mbps)
  return `下载中 ${formatUpdatePercent(progress.percent)}%${speed ? ` · ${speed}` : ''}`
}

// 进度环几何唯一出处：顶栏 logo 升级环与设置-关于-软件更新里的环共用这一份，
// 两处不能各算一套（否则同一百分比画出来弧长不一样）。
export const UPDATE_RING_R = 11
export const UPDATE_RING_C = 2 * Math.PI * UPDATE_RING_R
export type UpdateRingState = 'none' | 'available' | 'downloading' | 'ready'

export function updateRingOffset(percent: number, state: UpdateRingState): number {
  // 下载刚开始/慢网时百分比可能还很小：至少露出一小段，再配合旋转动画，用户能立刻看到「圆环在转」；
  // 转满（100）时整圈闭合 = 下载完成。
  let pct = Math.max(0, Math.min(100, Number(percent) || 0))
  if (state === 'downloading' && pct < 6) pct = 6
  return UPDATE_RING_C * (1 - pct / 100)
}

/** 下载中的进度文案（一处措辞，顶栏 tooltip 与设置页进度行共用）。 */
export function downloadProgressText(progress: { percent: number; mbps: number } | null): string {
  if (!progress) return '准备下载升级包…'
  const shown = formatUpdatePercent(progress.percent)
  const speed = formatUpdateSpeed(progress.mbps)
  return `正在下载升级包 ${shown}%${speed ? ` · ${speed}` : ''}`
}

/** 开机自动检查发现新版本时的状态行文案（与手动检查同一套措辞）。 */
export function noticeStatusOf(n: BannerShape): string {
  if (n.channel === 'installed') {
    return `发现新版本 v${n.remoteVersion || '?'}（当前 v${n.currentVersion || '?'}），点「下载安装包」升级`
  }
  return (n.ahead != null ? `主线领先 ${n.ahead} 个提交` : '主线有新的提交，点「更新到主线」升级')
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
