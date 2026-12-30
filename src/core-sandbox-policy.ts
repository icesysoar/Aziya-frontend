'use strict'
/**
 * sandbox-policy.ts — Electron 沙盒降级判定（纯函数 + 可注入检测，零副作用零 I/O）。
 * 背景：曾因第三方沙盒冲突无条件全关；2026-10-04 烟测实证无冲突时全开可正常启动 ⇒ 改「检测到冲突才降级，缺省官方默认」。
 * 三条：① 降级必须出声；② 判定只这一处（launch.ts 进程降级与 main.ts GPU 沙盒共读）；
 * ③ 检测失败按无冲突处理但 console.warn；秒退时用 AZIYA_NO_SANDBOX=1 强制降级。
 * 环境变量优先级：AZIYA_NO_SANDBOX > AZIYA_ALLOW_SANDBOX > AZIYA_SANDBOX_CONFLICT（launch 写给 main 的信号，不是判定输入）。
 */

/** 冲突服务名形状（凭据：launch.ts 2026-09-30 注释原文 `codex-windows-sandbox-ser`；
 *  用形状匹配而非全名等值 —— 服务名可能带版本/平台后缀）。 */
export const CONFLICT_SERVICE_RE = /codex[\w-]*sandbox/i

export interface SandboxDowngradeInputs {
  /** 环境变量子集（只读这三个键，其余不关心） */
  AZIYA_NO_SANDBOX?: string
  AZIYA_ALLOW_SANDBOX?: string
}

export interface SandboxDecision {
  downgrade: boolean
  /** 一句话理由 —— 降级与保持都要说得出为什么（§1.6：说了的必须是真的） */
  reason: string
}

/**
 * 沙盒降级判定（唯一实现）。
 * @param env                 环境变量（显式开关优先级最高）
 * @param conflictServiceRunning 检测结果：冲突服务是否正在运行
 * @param kernelIsolationOn   检测结果：内核隔离 / VBS 是否正在运行（本机 2026-10-14 实测的漏判那一维）
 */
export function decideSandboxDowngrade(
  env: SandboxDowngradeInputs,
  conflictServiceRunning: boolean,
  kernelIsolationOn = false,
): SandboxDecision {
  if (env.AZIYA_NO_SANDBOX === '1') {
    return { downgrade: true, reason: 'AZIYA_NO_SANDBOX=1 显式要求关闭沙盒（手工降级出口）' }
  }
  if (env.AZIYA_ALLOW_SANDBOX === '1') {
    return { downgrade: false, reason: 'AZIYA_ALLOW_SANDBOX=1 显式保持沙盒（忽略冲突检测）' }
  }
  if (conflictServiceRunning) {
    return { downgrade: true, reason: '检测到第三方沙盒冲突服务正在运行（Chromium 沙盒初始化会秒退）' }
  }
  if (kernelIsolationOn) {
    // 说得出"怎么回到沙盒"，不然这一格就成了永久降级（口径①：降级必须出声，也要出声到能改回来）
    return {
      downgrade: true,
      reason:
        '内核隔离 / VBS 正在运行（本机实测：带沙盒首启 STATUS_BREAKPOINT 秒退）—— 要回沙盒就关掉「内存完整性」或设 AZIYA_ALLOW_SANDBOX=1',
    }
  }
  return { downgrade: false, reason: '无冲突信号，保持 Electron 默认（沙盒开启）' }
}

/** GPU 子进程沙盒判定输入：launch.ts 的冲突信号 + 打包态标记 + 显式开关。 */
export interface GpuSandboxDowngradeInputs {
  AZIYA_NO_SANDBOX?: string
  AZIYA_ALLOW_SANDBOX?: string
  AZIYA_SANDBOX_CONFLICT?: string
}

/**
 * GPU 子进程沙盒降级判定（唯一实现；main.ts 调用，不在主进程另写条件）。
 *
 * 背景（2026-12-30 编译版白屏实证）：装机版双击 Aziya.exe 直接进 main.cjs，**不经 launch.ts**，
 * 因而没有 AZIYA_SANDBOX_CONFLICT 信号。本机 Electron 45 GPU 子进程反复
 * `exit_code=5` + `GPUPersistentCache/DawnGraphiteCache ... 另一个程序正在使用此文件 (0x20)`，
 * 最终 `FATAL: GPU process isn't usable. Goodbye.` ⇒ 窗口白屏。实测最小修复 =
 * `--disable-gpu-sandbox`（只解 GPU 子进程沙盒，保留 GPU 加速与通用沙盒；
 * 单独 `--disable-gpu` 仍会 FATAL，`--in-process-gpu` 影响面更大）。
 *
 * 优先级：AZIYA_ALLOW_SANDBOX=1（强制官方默认）> 显式降级信号 > 打包态默认降级。
 * 装机态默认降级必须「出声且可回退」，不允许变成永久静默降级。
 */
export function decideGpuSandboxDowngrade(
  env: GpuSandboxDowngradeInputs,
  isPackaged: boolean,
): SandboxDecision {
  if (env.AZIYA_ALLOW_SANDBOX === '1') {
    return { downgrade: false, reason: 'AZIYA_ALLOW_SANDBOX=1 显式保持 GPU 沙盒（官方默认）' }
  }
  if (env.AZIYA_NO_SANDBOX === '1' || env.AZIYA_SANDBOX_CONFLICT === '1') {
    return { downgrade: true, reason: '启动器检测到沙盒冲突或显式要求降级（--disable-gpu-sandbox）' }
  }
  if (isPackaged) {
    return {
      downgrade: true,
      reason:
        '装机态不经 launch.ts 冲突检测；本机实测 GPU 子进程 exit_code=5 导致 FATAL 白屏 —— 默认仅降 GPU 沙盒（保留硬件加速与通用沙盒）；要回官方默认设 AZIYA_ALLOW_SANDBOX=1',
    }
  }
  return { downgrade: false, reason: 'dev 态由 launch.ts 判定，无冲突信号保持 GPU 沙盒' }
}

/**
 * 从 `sc query state= all` 的输出里判定冲突服务是否正在运行。
 * 输出形状（Windows sc 原文，块状）：
 *   SERVICE_NAME: xxx
 *   DISPLAY_NAME: xxx
 *   TYPE               : 10  WIN32_OWN_PROCESS
 *   STATE              : 4  RUNNING
 * 判据：同一服务块内，名字命中 CONFLICT_SERVICE_RE 且 STATE 为 RUNNING。
 * 刻意不匹配「服务存在但已停止」—— 停着的服务不参与沙盒初始化冲突。
 */
export function serviceRunningInQueryOutput(output: string): boolean {
  // 按下一个 SERVICE_NAME: 前瞻切分成块；每块自成一家
  const blocks = output.split(/(?=SERVICE_NAME:)/)
  return blocks.some(
    (b) => CONFLICT_SERVICE_RE.test(b) && /STATE\s*:\s*\d+\s+RUNNING/i.test(b),
  )
}

/**
 * 从本机真实环境做一次检测（有 I/O 的一侧，launch.ts 调用；测试用假 exec 注入）。
 * @param execSyncLike 可注入的命令执行器（缺省 node:child_process.execSync）
 * @returns 冲突服务是否正在运行；检测本身失败 → false（fail-open，调用方负责 warn）
 */
export function detectSandboxConflict(
  execSyncLike: (cmd: string) => string = defaultExecSync,
): boolean {
  // 非 Windows 没有 sc / 没有这个冲突面（Chromium 沙盒在 macOS/Linux 由 seatbelt/namespaces 管）
  if (process.platform !== 'win32') return false
  try {
    const out = execSyncLike('sc query state= all')
    return serviceRunningInQueryOutput(out)
  } catch {
    return false
  }
}

/**
 * 内核隔离 / VBS 的检测命令（本机 2026-10-14 实测选的这一条，不是 registry）：
 * `HKLM\…\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity\Enabled` 与
 * `…\DeviceGuard\EnableVirtualizationBasedSecurity` 在这台机器上**都不存在**
 * （`reg query` 回「The system was unable to find the specified registry key or value.」），
 * 拿它当判据就永远判成"没开"，于是每次都白崩一次再自愈。CIM 这一条读得到：
 * `VBS=2`（VirtualizationBasedSecurityStatus：2 = 正在运行）与 `SVC=2`
 * （SecurityServicesRunning：2 = HVCI，屏上那一格叫「内存完整性」）。
 */
const KERNEL_ISOLATION_PROBE =
  'powershell -NoProfile -Command "$d = Get-CimInstance -ClassName Win32_DeviceGuard -Namespace root\\Microsoft\\Windows\\DeviceGuard; Write-Output (\'VBS=\' + $d.VirtualizationBasedSecurityStatus + \' SVC=\' + ($d.SecurityServicesRunning -join \',\'))"'

/**
 * 从检测输出判「内核隔离 / VBS 在不在跑」。
 * @returns true 在跑 / false 明确没跑 / **null 读不出来**（调用方必须按口径③ warn 并按 false 走）
 */
export function kernelIsolationInCimOutput(output: string): boolean | null {
  const vbs = /VBS=(\d+)/.exec(output)
  const svc = /SVC=([\d,\s]*)/.exec(output)
  if (!vbs && !svc) return null
  if (vbs && vbs[1] === '2') return true
  if (svc && svc[1].split(',').map((s) => s.trim()).includes('2')) return true
  return false
}

/**
 * 本机真测一次（launch.ts 用；测试注入假 exec）。与 detectSandboxConflict 同一条口径：
 * 检测跑不了 ≠ 冲突在 —— 交回 null 让调用方 warn，不许静默说成"没开"。
 */
export function detectKernelIsolation(
  execSyncLike: (cmd: string) => string = defaultExecSync,
): boolean | null {
  if (process.platform !== 'win32') return false
  try {
    return kernelIsolationInCimOutput(execSyncLike(KERNEL_ISOLATION_PROBE))
  } catch {
    return null
  }
}

function defaultExecSync(cmd: string): string {
  // 延迟 require：让本文件被纯逻辑测试 import 时不触发 child_process 加载副作用
   
  const { execSync } = require('node:child_process') as typeof import('node:child_process')
  return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) as unknown as string
}
