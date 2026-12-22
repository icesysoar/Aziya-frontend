// @vitest-environment node
// 升级安装阶段的判据锁：防止「静默安装」被改回来（2026-12-22 另一台电脑真机实测报障）。
//
// 那台电脑上的现象：点确定 → 下载完 → 应用直接退出，全程没有任何安装画面。
// 根因：electron-updater 的 quitAndInstall 第一个参数传了 true ⇒ NSIS 收到 `/S`（静默开关）
// ⇒ 不弹窗口、不出进度条。本组用例把「必须带界面」这条钉在判据层。
import { describe, expect, it } from 'vitest'
import { installLaunchArgs, installPhaseText } from './updater-install-phase.ts'

describe('升级安装：必须带界面（不能静默）', () => {
  it('装机态：isSilent 必须为 false —— true 会展开成 NSIS 的 /S，用户全程看不见安装过程', () => {
    const args = installLaunchArgs('installed')
    expect(args).not.toBeNull()
    expect(args!.isSilent).toBe(false)
    expect(args!.isForceRunAfter).toBe(true)
  })

  it('源码态不适用安装器参数（走 git 快进，没有安装包可装）', () => {
    expect(installLaunchArgs('source')).toBeNull()
  })
})

describe('升级安装：两段可见文案', () => {
  it('装机态准备段要说明「安装窗口将弹出」，让用户知道下一步会发生什么', () => {
    expect(installPhaseText('prepare', 'installed')).toContain('安装窗口将弹出')
  })

  it('装机态安装段指向安装窗口的进度', () => {
    expect(installPhaseText('installing', 'installed')).toContain('安装窗口')
  })

  it('源码态说的是「重启」不是「安装」——两件事不许混说', () => {
    expect(installPhaseText('prepare', 'source')).toContain('重启')
    expect(installPhaseText('prepare', 'source')).not.toContain('安装')
    expect(installPhaseText('installing', 'source')).toContain('重启')
  })
})

describe('回归锁：主进程实际用的是同一份判据', () => {
  it('sys-updater.ts 不再出现 isSilent=true 的旧写法（/S 静默安装）', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(new URL('./sys-updater.ts', import.meta.url), 'utf8')
    expect(src).toContain('installLaunchArgs(')
    expect(src).not.toMatch(/quitAndInstall\(\s*true\s*,/)
  })

  it('installer.nsh 的品牌安装页宏仍然只管「带界面」档（静默档跳过是它的本意）', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const nsh = fs.readFileSync(path.join(process.cwd(), 'dist-electron', 'installer.nsh'), 'utf8')
    expect(nsh).toContain('aziyaBrandInstallPage')
    expect(nsh).toContain('${Silent}')
  })
})
