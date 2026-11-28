'use strict'
/**
 * launch.ts — Electron 启动包装器（产物 src/electron/out/launch.cjs，`npm run app` 入口）。
 *
 * 目的：在 spawn electron 之前，强制从环境中【彻底删除】ELECTRON_RUN_AS_NODE。
 *
 * 背景坑：某些环境（WorkBuddy/CI 沙箱、部分全局配置）会把 ELECTRON_RUN_AS_NODE
 * 设为 "1"。Electron 的 C++ 层用 `getenv("ELECTRON_RUN_AS_NODE") != NULL` 判断，
 * 因此【任何】取值（包括空字符串 "" 或 "0"）都会让 electron 退化为"纯 Node 模式"，
 * 导致主进程里 `require('electron')` 返回路径字符串而非 API，`app` 为 undefined。
 * cross-env 只能把变量设为空字符串，无法真正删除，所以必须用本包装器删除它。
 *
 * 用法：
 *   node src/electron/out/launch.cjs            -> 等价于 `electron .`（package.json main）
 *   node src/electron/out/launch.cjs <args...>  -> 透传参数给 electron
 */
import { spawn } from 'child_process'
import { decideSandboxDowngrade, detectSandboxConflict, detectKernelIsolation } from './core-sandbox-policy.ts'
// 普通 node 下 require('electron') 返回 electron 可执行文件路径。
// electron 是 esbuild external，bundle 后 require 调用原样保留，无需 eval 逃逸。
const electronPath = require('electron') as string

// 关键：真正删除，而不是设为空串
delete process.env.ELECTRON_RUN_AS_NODE

const args = process.argv.slice(2)
if (args.length === 0) {
  args.push('.') // 默认启动本项目（package.json -> main 字段）
}

// 2026-09-30：Windows 下 Chromium 沙箱初始化与第三方沙箱/安全服务冲突（实测本机
// `codex-windows-sandbox-ser` 服务运行期间，electron 秒退：exit -2147483645 =
// 0x80000003 STATUS_BREAKPOINT，无任何输出、无 WER 事件；9-28 的 --disable-gpu-sandbox
// 修复已不覆盖）。二分定位：`--disable-gpu` 不救、`--no-sandbox` 救活。必须在命令行层
// 追加（broker 初始化之前），写进 main.ts 的 appendSwitch 太晚。
//
// 2026-10-04（配套）改条件化：旧形状 win32 一律 --no-sandbox = 无冲突环境也在
// 白白放弃沙盒。同日烟测实证沙盒全开可正常启动 ⇒ 改为「检测到冲突才降级」。
// 判定与检测实现住 sandbox-policy.ts（判据只此一处）；手工出口 = AZIYA_NO_SANDBOX=1。
if (process.platform === 'win32') {
  const conflictRunning = detectSandboxConflict()
  // 本机（2026-10-14 实测）没有冲突服务、但内核隔离 / VBS 在跑 —— 只看服务名这一维会漏判，
  // 于是每次开机都要先崩一次（STATUS_BREAKPOINT）再走下面那条自愈重试：白付一次秒退 + 一句红字。
  const kernelIso = detectKernelIsolation()
  if (kernelIso === null) {
    console.warn('[launch] 内核隔离 / VBS 检测读不出来 ⇒ 按未开启处理（口径③ fail-open）；真遇秒退设 AZIYA_NO_SANDBOX=1')
  }
  const kernelIsolationOn = kernelIso === true
  if (!conflictRunning && !kernelIsolationOn && process.env.AZIYA_NO_SANDBOX !== '1') {
    console.log('[launch] 沙盒检测：未发现冲突信号，保持 Electron 默认（沙盒开启）')
  }
  const decision = decideSandboxDowngrade(process.env, conflictRunning, kernelIsolationOn)
  if (decision.downgrade) {
    args.push('--no-sandbox')
    // 传给主进程：GPU 沙盒按同一信号同步降级（main.ts 读它决定 appendSwitch）
    process.env.AZIYA_SANDBOX_CONFLICT = '1'
    console.warn('[launch] 沙盒降级:', decision.reason)
  }
}

let sandboxRetryDone = false

function spawnElectron() {
  const child = spawn(electronPath, args, {
    stdio: 'inherit',
    windowsHide: false,
    env: process.env,
  })

  child.on('error', (err) => {
    console.error('[launch] 无法启动 Electron:', err.message)
    process.exit(1)
  })

  child.on('exit', (code, signal) => {
    if (signal) {
      process.exit(1)
      return
    }
    // 2026-10-06：沙盒初始化崩溃（STATUS_BREAKPOINT = 0x80000003 = -2147483645，
    // 无输出、秒退）在本机（VBS/内核隔离等）复现，而 detectSandboxConflict 只查
    // codex 服务名会漏判。改为「崩了自动带 --no-sandbox 重试一次」——自愈且不牺牲
    // 无冲突环境的安全默认。已降级仍崩说明不是沙盒问题，不再重试。
    const sandboxCrash = code === -2147483645 || code === 0x80000003
    const alreadyNoSandbox = args.includes('--no-sandbox')
    if (!sandboxRetryDone && sandboxCrash && !alreadyNoSandbox) {
      sandboxRetryDone = true
      args.push('--no-sandbox')
      process.env.AZIYA_SANDBOX_CONFLICT = '1'
      console.warn('[launch] 检测到沙盒初始化崩溃，自动以 --no-sandbox 重试一次...')
      spawnElectron()
      return
    }
    process.exit(code === null ? 0 : code)
  })
}

spawnElectron()
