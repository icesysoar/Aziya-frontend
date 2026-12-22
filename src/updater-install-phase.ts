// 安装阶段判据的唯一出处：主进程（sys-updater）与渲染层（updater-view/updater-flow）共用。
// 为什么要有这一格（2026-12-22 另一台电脑真机实测报障）：electron-updater 的 `quitAndInstall(isSilent, isForceRunAfter)` —— 第一个参数为 true 时，NSIS 收到的参数是 `--updated /S --force-run`；`/S` 是 NSIS 的**静默开关**：安装器不弹任何窗口、没有进度条、没有品牌安装页（installer.nsh 里那支 `aziyaBrandInstallPage` 宏头一行就写着「只管带界面的安装，静默档(/S)没有向导，直接跳过」）。
// 于是用户在另一台电脑上看到的现象是：点确定 → 下载完 → **什么都不发生**，应用直接退出。根因不是「没触发安装」，是「把安装做成了静默」。
// 铁律一：安装必须**带界面** —— 静默安装让用户完全看不见过程，等于「没告知就动了用户机器」。
// 铁律二：带界面的 assisted 安装器（oneClick: false）在 `--updated` 模式下会跳过许可页与目录页（skipPageIfUpdated），只留安装进度页 + 完成页 —— 这正是我们要的形状：用户看到的是一个进度条，不是一堆要点的页面。
// 本模块只做「判据 → 参数/文案」的纯函数，真实安装仍由 electron-updater + NSIS 执行。

/** 安装阶段有哪些步骤（渲染层据此显示进度，不臆造阶段）。 */
export type InstallPhase = 'prepare' | 'installing'

/** 传给 electron-updater 的 `quitAndInstall` 两个参数：`isSilent = false` 是带界面安装（NSIS 弹安装进度页 + 完成页，本次修复的核心 —— 原来是 true 即 `/S`，用户什么都看不见）；`isForceRunAfter = true` 是装完自动拉起新版本（沿用原行为，不改）；源码态不适用（源码态走 git 快进，没有安装器），返回 null 表示「不适用」。 */
export function installLaunchArgs(channel: 'installed' | 'source'): { isSilent: boolean; isForceRunAfter: boolean } | null {
  if (channel !== 'installed') return null
  return { isSilent: false, isForceRunAfter: true }
}

/** 安装阶段文案唯一口径（设置页状态行与顶栏提示共用同一套措辞）。 */
export function installPhaseText(phase: InstallPhase, channel: 'installed' | 'source'): string {
  if (channel !== 'installed') {
    return phase === 'prepare' ? '正在准备重启应用…' : '正在重启应用…'
  }
  return phase === 'prepare'
    ? '正在启动安装程序（安装窗口将弹出，请按提示完成）…'
    : '正在安装升级包，请查看安装窗口…'
}
