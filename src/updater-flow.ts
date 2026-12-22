// 升级流程唯一状态源：顶栏 logo 升级环 与 设置-关于-软件更新 共读这一份。
// 任一处检查/下载/安装，另一处同步看到箭头、进度环、完成态与按钮；两处不再各写一套升级状态机。
import { computed, reactive } from 'vue'
import { askConfirm } from './core-app-confirm.ts'
import {
  checkStatusOf,
  downloadProgressText,
  noticeStatusOf,
  updateRingOffset,
  type BannerShape,
  type CheckResultShape,
  type UpdateResultShape,
  type ViewChannel,
  type ViewKind,
} from './updater-view.ts'
import { installPhaseText } from './updater-install-phase.ts'
import { useToastStore } from './ui-toast.ts'

export type UpdBannerInfo = {
  ahead: number | null
  channel?: 'installed' | 'source'
  remoteVersion?: string
  currentVersion?: string
}
export type UpdProgress = { percent: number; mbps: number }

type ElectronUpdaterBridge = {
  updaterCheck?: () => Promise<CheckResultShape>
  updaterUpdate?: () => Promise<UpdateResultShape & { localCommits?: number | null }>
  updaterRelaunch?: () => Promise<unknown>
  updaterStartupNotice?: () => Promise<{ show: boolean } & UpdBannerInfo>
  updaterOnProgress?: (cb: (p: UpdProgress) => void) => (() => void) | void
}

function bridge(): ElectronUpdaterBridge {
  return ((window as unknown as { electron?: ElectronUpdaterBridge }).electron) || {}
}

function toastError(message: string): void {
  try { useToastStore().showToast('error', message, 8000) } catch { /* toast 不可用不影响升级状态 */ }
}

export const UPD_AUTO_INTERVAL_MS = 30 * 60 * 1000   // 后台每 30 分钟复查一次
export const UPD_FOCUS_THROTTLE_MS = 5 * 60 * 1000  // 窗口重新聚焦时最多 5 分钟查一次

export const updaterFlow = reactive({
  banner: null as UpdBannerInfo | null,
  checking: false,
  busy: false,
  ready: false,          // 安装包已下载完 / 源码已快进，等确认安装（或重启）
  installing: false,
  prompting: false,      // 安装确认框已弹出，防重复触发
  progress: null as UpdProgress | null,
  available: false,
  channel: 'source' as ViewChannel,
  statusKind: 'info' as ViewKind,
  statusText: '',
  installReady: false,
  lastCheckAt: 0,
})

// logo 按钮的升级态：有新版→箭头；下载中→外圈按百分比转；下载完→转满等确认。
// 出错不把箭头永久藏掉：提示错误后仍保持「发现新版」，用户可以再点一次重试。
export const updaterLogoState = computed<'none' | 'available' | 'downloading' | 'ready'>(() => {
  if (updaterFlow.installing) return 'none'
  if (updaterFlow.ready) return 'ready'
  if (updaterFlow.busy) return 'downloading'
  if (updaterFlow.banner || updaterFlow.available) return 'available'
  return 'none'
})

export const updaterPercent = computed(() => {
  if (updaterFlow.ready) return 100
  const pct = Number(updaterFlow.progress?.percent) || 0
  return Math.max(0, Math.min(100, pct))
})

export const updaterRingOffset = computed(() => updateRingOffset(updaterPercent.value, updaterLogoState.value))

/** 开机/定时/聚焦自动检查（静默：没查到不出声，也不假装成功）。 */
export async function updaterStartupCheck(): Promise<void> {
  updaterFlow.lastCheckAt = Date.now()
  try {
    const n = await bridge().updaterStartupNotice?.()
    if (n?.show) {
      updaterFlow.banner = {
        ahead: n.ahead ?? null,
        channel: n.channel,
        remoteVersion: n.remoteVersion,
        currentVersion: n.currentVersion,
      }
      updaterFlow.available = true
      updaterFlow.channel = n.channel === 'installed' ? 'installed' : 'source'
      if (!updaterFlow.busy && !updaterFlow.ready && !updaterFlow.checking) {
        updaterFlow.statusKind = 'ok'
        updaterFlow.statusText = noticeStatusOf(n as BannerShape)
      }
    }
  } catch { /* 没查到 ≠ 有更新：不出声，也不假装成功 */ }
}

/** 窗口重新聚焦时的节流复查（下载/安装/已完成期间不打扰）。 */
export function onUpdaterFocus(): void {
  if (updaterFlow.busy || updaterFlow.installing || updaterFlow.ready || updaterFlow.checking) return
  if (Date.now() - updaterFlow.lastCheckAt < UPD_FOCUS_THROTTLE_MS) return
  void updaterStartupCheck()
}

/** 设置页「检查更新」：手动检查，结果写进共享状态（logo 箭头也随之出现）。 */
export async function updaterCheckNow(): Promise<void> {
  if (updaterFlow.checking || updaterFlow.busy || updaterFlow.installing) return
  const el = bridge()
  if (!el.updaterCheck) {
    updaterFlow.available = false
    updaterFlow.statusKind = 'info'
    updaterFlow.statusText = '当前环境不支持自动更新（需桌面端）'
    return
  }
  updaterFlow.checking = true
  updaterFlow.statusText = ''
  try {
    const r = await el.updaterCheck()
    const v = checkStatusOf(r)
    updaterFlow.available = v.available
    updaterFlow.channel = v.channel
    updaterFlow.statusKind = v.kind
    updaterFlow.statusText = v.text
    if (!v.available && !updaterFlow.ready && !updaterFlow.busy) updaterFlow.banner = null
    if (v.available && !updaterFlow.ready && !updaterFlow.busy) {
      updaterFlow.banner = {
        ahead: r.remoteCommits != null && r.localCommits != null ? Math.max(0, r.remoteCommits - r.localCommits) : null,
        channel: r.channel,
        remoteVersion: r.remoteVersion,
        currentVersion: r.currentVersion,
      }
    }
  } catch (e) {
    updaterFlow.available = false
    updaterFlow.statusKind = 'error'
    updaterFlow.statusText = '检查更新失败: ' + String((e as Error)?.message || e)
  } finally {
    updaterFlow.checking = false
    updaterFlow.lastCheckAt = Date.now()
  }
}

/** 安装已下载的包并重启（装机态 quitAndInstall；源码态 relaunch）。 */
export async function updaterRelaunch(): Promise<void> {
  const el = bridge()
  if (!el.updaterRelaunch) return
  updaterFlow.installing = true
  updaterFlow.statusKind = 'ok'
  // 两段可见：先「准备」（本进程要退出了，界面还在），再由安装器窗口接管进度；文案来自 updater-install-phase.ts（与主进程实际传的 isSilent 判据同源）—— 2026-12-22 另一台电脑实测：原来只有一句「正在安装并重启…」然后直接退出，用户全程看不见过程。
  updaterFlow.statusText = installPhaseText('prepare', updaterFlow.channel)
  try {
    await el.updaterRelaunch()
    updaterFlow.statusText = installPhaseText('installing', updaterFlow.channel)
  } catch (e) {
    updaterFlow.installing = false
    const msg = String((e as Error)?.message || e)
    updaterFlow.statusKind = 'error'
    updaterFlow.statusText = '安装失败: ' + msg
    toastError('安装失败：' + msg)
  }
}

/** 下载完成后的安装确认（下载流程结尾自动弹一次；取消后满环保留，点 logo/按钮仍可再弹）。 */
export async function updaterPromptInstall(): Promise<void> {
  if (updaterFlow.prompting || updaterFlow.installing) return
  updaterFlow.prompting = true
  try {
    const installed = updaterFlow.channel === 'installed'
    const yes = await askConfirm(installed
      ? { title: '下载完成', body: '升级包已下载完成。点「安装并重启」后将弹出安装窗口，按提示完成安装即可。', cta: '安装并重启' }
      : { title: '更新完成', body: '已更新到主线最新。现在重启应用使其生效？', cta: '重启应用' })
    if (yes) await updaterRelaunch()
  } finally {
    updaterFlow.prompting = false
  }
}

/** 点顶栏 logo 升级箭头：未下载先问「是否升级」，已下载则问「是否安装」。 */
export async function onUpdaterLogoClick(): Promise<void> {
  if (updaterFlow.busy || updaterFlow.installing || updaterFlow.prompting) return
  if (updaterFlow.ready) { await updaterPromptInstall(); return }
  const info: UpdBannerInfo | null = updaterFlow.banner
    || (updaterFlow.available ? { ahead: null, channel: updaterFlow.channel } : null)
  if (!info) return
  const installed = (info.channel || updaterFlow.channel) === 'installed'
  const ver = info.remoteVersion ? ` v${info.remoteVersion}` : ''
  const yes = await askConfirm(installed
    ? {
        title: '发现新版本',
        body: `发现新版本${ver}（当前${info.currentVersion ? ` v${info.currentVersion}` : '版本'}）。现在开始下载升级包？`,
        cta: '开始升级',
      }
    : {
        title: '发现新版本',
        body: `主线有新版本${ver}。现在开始更新到主线最新？`,
        cta: '开始升级',
      })
  if (!yes) return
  await updaterDownload()
}

/** 设置页「下载安装包 / 更新到主线」按钮：已显式点击，直接走下载；已下载则弹安装确认。 */
export async function onUpdaterSettingsDownload(): Promise<void> {
  if (updaterFlow.busy || updaterFlow.installing || updaterFlow.prompting) return
  if (updaterFlow.ready) { await updaterPromptInstall(); return }
  await updaterDownload()
}

/** 下载/更新执行体：进度写入共享状态（顶栏环 + 设置页环同时转），完成后自动问安装。 */
export async function updaterDownload(): Promise<boolean> {
  const el = bridge()
  if (!el.updaterUpdate) return false
  if (updaterFlow.busy || updaterFlow.installing) return false
  updaterFlow.busy = true
  updaterFlow.ready = false
  updaterFlow.installReady = false
  updaterFlow.progress = { percent: 0, mbps: 0 }
  updaterFlow.statusKind = 'info'
  updaterFlow.statusText = downloadProgressText(updaterFlow.progress)
  // 下载进度驱动顶栏 logo 外圈与设置页进度环（慢网络下也要看得到在动）
  const stopProgress = el.updaterOnProgress?.((p) => {
    if (!updaterFlow.busy) return
    updaterFlow.progress = { percent: Number(p?.percent) || 0, mbps: Number(p?.mbps) || 0 }
    updaterFlow.statusText = downloadProgressText(updaterFlow.progress)
  })
  let failed = false
  try {
    const r = await el.updaterUpdate()
    const installed = (r?.channel || updaterFlow.channel) === 'installed'
    if (r?.ok && r?.updated) {
      updaterFlow.progress = { percent: 100, mbps: 0 }
      updaterFlow.ready = true
      updaterFlow.installReady = true
      updaterFlow.available = false
      updaterFlow.channel = installed ? 'installed' : 'source'
      updaterFlow.statusKind = 'ok'
      if (installed) {
        updaterFlow.statusText = '安装包已下载完成，点「重启并安装」完成升级（会弹出安装窗口）'
      } else {
        const commits = r.localCommits != null ? `（${r.localCommits} 个提交）` : ''
        updaterFlow.statusText = `已快进到主线最新${commits} —— 重启应用后生效`
      }
    } else {
      failed = true
      const msg = String(r?.error || '升级包下载未完成（请稍后重试）')
      updaterFlow.statusKind = 'error'
      updaterFlow.statusText = '升级失败: ' + msg
      toastError('升级失败：' + msg)
    }
  } catch (e) {
    failed = true
    const msg = String((e as Error)?.message || e)
    updaterFlow.statusKind = 'error'
    updaterFlow.statusText = '升级失败: ' + msg
    toastError('升级失败：' + msg)
  } finally {
    if (typeof stopProgress === 'function') stopProgress()
    updaterFlow.busy = false
    if (failed) {
      updaterFlow.progress = null
      updaterFlow.ready = false
      updaterFlow.installReady = false
      // 不清 available/banner：箭头退回可重试
    }
  }
  // 圆圈转满 = 下载完成 → 自动弹出安装确认（用户取消也保留满环，再点 logo/按钮仍可安装）
  if (updaterFlow.ready) await updaterPromptInstall()
  return updaterFlow.ready
}
