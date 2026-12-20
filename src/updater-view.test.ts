// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { checkStatusOf, updateStatusOf, bannerTextOf, bannerActionOf, createProgressSubscription } from './updater-view.ts'

const installed = (extra: Record<string, unknown> = {}) => ({ ok: true, available: true, channel: 'installed' as const, remoteVersion: '0.2.0', currentVersion: '0.1.1', localCommits: null, remoteCommits: null, ...extra })

describe('升级文案一处定 · 检查更新', () => {
  it('装机态：有新版报版本号；本地领先如实说；一致才说最新', () => {
    expect(checkStatusOf(installed()).text).toContain('发现新版本 v0.2.0')
    expect(checkStatusOf(installed({ available: false, localAheadRelease: true })).text).toContain('发布流程尚未跟上')
    expect(checkStatusOf(installed({ available: false })).text).toContain('已是最新版本')
  })

  it('装机态 Release 缺 Linux 更新清单时提示手动下载，不显示红字报错', () => {
    const r = checkStatusOf(installed({ available: false, manifestMissing: true, remoteVersion: '0.1.18', currentVersion: '0.1.14' }))
    expect(r.kind).toBe('info')
    expect(r.text).toContain('latest-linux.yml')
    expect(r.available).toBe(false)
  })

  it('源码态：领先提交数 / 有提交 / 本地领先 / 一致，四种说法不混', () => {
    const base = { ok: true, channel: 'source' as const, localCommits: 10, remoteCommits: 13 }
    expect(checkStatusOf({ ...base, available: true }).text).toContain('主线领先 3 个提交')
    expect(checkStatusOf({ ...base, available: true, remoteCommits: null }).text).toContain('主线有新的提交')
    expect(checkStatusOf({ ...base, available: false, localAhead: true, remoteCommits: 8 }).text).toContain('本地领先主线 2 个提交')
    expect(checkStatusOf({ ...base, available: false }).text).toContain('已是最新版本（与主线一致')
  })

  it('查失败就报错，不假装最新', () => {
    const r = checkStatusOf({ ok: false, available: false, error: '离线' })
    expect(r.kind).toBe('error')
    expect(r.text).toContain('离线')
    expect(r.available).toBe(false)
  })
})

describe('升级文案一处定 · 执行更新与横幅', () => {
  it('执行后文案按渠道分流，装机态露「重启并安装」', () => {
    expect(updateStatusOf(installed({ available: false, updated: true })).installReady).toBe(true)
    expect(updateStatusOf(installed({ available: false, updated: true })).text).toContain('重启并安装')
    expect(updateStatusOf({ ok: true, available: false, updated: true, channel: 'source' as const, localCommits: 12 }).text).toContain('重启应用后生效')
  })

  it('横幅文案/按钮同样从判据生成', () => {
    expect(bannerTextOf({ show: true, ahead: 3, channel: 'source' })).toContain('主线已领先 3 个提交')
    expect(bannerTextOf({ show: true, channel: 'installed', remoteVersion: '0.2.0', currentVersion: '0.1.1' })).toContain('v0.2.0')
    expect(bannerActionOf({ show: true, channel: 'installed' }, true, { percent: 45, mbps: 2.1 })).toContain('45%')
    expect(bannerActionOf({ show: true, channel: 'source' }, false, null)).toBe('更新并重启')
  })
})

describe('进度监听可撤销', () => {
  it('返回的解绑把手只摘掉自己挂的那个回调', () => {
    const added: Array<{ event: string; cb: (...a: unknown[]) => void }> = []
    const removed: Array<{ event: string; cb: unknown }> = []
    const add = (event: string, cb: (...a: unknown[]) => void) => { added.push({ event, cb }) }
    const remove = (event: string, cb: unknown) => { removed.push({ event, cb }) }
    const seen: number[] = []
    const stop = createProgressSubscription(add, remove, (p: { percent: number }) => { seen.push(p.percent) })
    expect(added).toHaveLength(1)
    added[0].cb({}, { percent: 20 })
    expect(seen).toEqual([20])
    stop()
    expect(removed).toHaveLength(1)
    expect(removed[0].event).toBe(added[0].event)
    expect(removed[0].cb).toBe(added[0].cb)
  })

  it('回调抛异常不外泄，解绑可重复调用', () => {
    const added: Array<{ event: string; cb: (...a: unknown[]) => void }> = []
    const remove = vi.fn()
    const stop = createProgressSubscription((e, cb) => added.push({ event: e, cb }), remove, () => { throw new Error('boom') })
    expect(() => added[0].cb({}, {})).not.toThrow()
    stop(); stop()
    expect(remove).toHaveBeenCalledTimes(2)
  })
})

describe('升级圆环与进度文案一处定（顶栏环与设置页环共用）', () => {
  it('下载中保底 6% 弧长；100% 整圈闭合；待升级不保底', async () => {
    const { UPDATE_RING_C, updateRingOffset } = await import('./updater-view.ts')
    expect(updateRingOffset(0, 'downloading')).toBeCloseTo(UPDATE_RING_C * 0.94, 6)
    expect(updateRingOffset(0, 'available')).toBeCloseTo(UPDATE_RING_C, 6)
    expect(updateRingOffset(50, 'downloading')).toBeCloseTo(UPDATE_RING_C * 0.5, 6)
    expect(updateRingOffset(100, 'ready')).toBeCloseTo(0, 6)
  })

  it('进度文案带百分比与速度；无进度时给准备态', async () => {
    const { downloadProgressText } = await import('./updater-view.ts')
    expect(downloadProgressText(null)).toBe('准备下载升级包…')
    expect(downloadProgressText({ percent: 42.4, mbps: 1.234 })).toBe('正在下载升级包 42% · 1.2 MB/s')
    expect(downloadProgressText({ percent: 100, mbps: 0 })).toBe('正在下载升级包 100%')
    // I02：慢网小数进度不抹成 0（0.05% 是真实进度，显示 0% 会让用户以为卡死）；T5：<1MB/s 网速改 KB/s
    expect(downloadProgressText({ percent: 0.05, mbps: 0.08 })).toBe('正在下载升级包 0.05% · 82 KB/s')
  })

  it('T5 网速文案统一：<1MB/s 用 KB/s、无速度不拼 0MB/s、横幅与设置页同一套写法', async () => {
    const { formatUpdateSpeed, bannerActionOf } = await import('./updater-view.ts')
    expect(formatUpdateSpeed(0)).toBe('')
    expect(formatUpdateSpeed(0.08)).toBe('82 KB/s')
    expect(formatUpdateSpeed(0.002)).toBe('2 KB/s')
    expect(formatUpdateSpeed(1.234)).toBe('1.2 MB/s')
    expect(formatUpdateSpeed(123.4)).toBe('123 MB/s')
    expect(bannerActionOf({ show: true, channel: 'installed' }, true, { percent: 45, mbps: 2.1 })).toBe('下载中 45% · 2.1 MB/s')
    expect(bannerActionOf({ show: true, channel: 'installed' }, true, { percent: 0.05, mbps: 0.08 })).toBe('下载中 0.05% · 82 KB/s')
    expect(bannerActionOf({ show: true, channel: 'installed' }, true, { percent: 3, mbps: 0 })).toBe('下载中 3%')
  })

  it('自动检查发现新版的状态行与手动检查同一套措辞', async () => {
    const { noticeStatusOf } = await import('./updater-view.ts')
    expect(noticeStatusOf({ show: true, ahead: null, channel: 'installed', remoteVersion: '0.2.0', currentVersion: '0.1.1' }))
      .toBe('发现新版本 v0.2.0（当前 v0.1.1），点「下载安装包」升级')
    expect(noticeStatusOf({ show: true, ahead: 3, channel: 'source' })).toBe('主线领先 3 个提交')
    expect(noticeStatusOf({ show: true, ahead: null, channel: 'source' })).toBe('主线有新的提交，点「更新到主线」升级')
  })
})
