'use strict'
/* electron-main.ts — Electron 主进程（启动器）。原 src/electron/main/main.ts；流程（复刻原 IcesyAgent 桌面端）：1. 解析后端配置（mock / real）；2. spawn() 启动后端（server）—— 并剥离 ELECTRON_RUN_AS_NODE 修复旧坑；3. 等待后端就绪（健康检查）；4. 创建主窗口，加载 Vue 渲染层（dev → Vite；打包 → dist/index.html）；产物布局（esbuild bundle → src/electron/out/main.cjs，package.json main 指向）：__dirname = <root>/src/electron/out；- preload.cjs       同目录产物；- app-icon.ico      <root>/src/（窗口/任务栏/托盘多尺寸图标：16-48 BMP + 256 PNG；扁平化后与 main.cjs 同级）；- tray-icon.png     <root>/src/electron/（托盘兜底 png，相对 out/ 上跳一级, 与项目根层级无关）；- dist/index.html   <root>/dist/（Vite 构建产物；经 launcher-core 的 PROJECT_ROOT 定位；不再按 __dirname 上跳固定级数，搬家/打包皆免疫） */
import { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, nativeTheme, screen, shell, protocol, session, utilityProcess, Notification, clipboard } from 'electron'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, normalize } from 'node:path'
// shell 浏览器宿主（合并修复 2026-10-09：-X theirs 覆盖 import 块而调用点幸存，此处补回）
import { startShellBrowserHost, adoptGuests, isShellBrowserHostRunning } from './sys-shell-browser.ts'
import { loadShellBrowserExtensions } from './sys-shell-extensions.ts'
import { listShellBrowserExtensions, enableShellBrowserExtension, disableShellBrowserExtension } from './sys-shell-extensions.ts'
import { showShellBrowserWindow, hideShellBrowserWindow, getShellBrowserWindow, takeShellBrowserStartUrl, ensureShellBrowserWindow } from './sys-shell-browser-window.ts'
import { SHELL_BROWSER_SETTING_KEY, SHELL_BROWSER_PARTITION, isShellBrowserOn } from './sys-shell-browser-shared.ts'
// 四扇独立窗的 hash 段唯一真相源（渲染层轻启动判据读同一张表，见 src/sys-boot-entry.ts）；页签那一份也读同一处：AUX_TABS 与 AuxTab 类型都住在那里，主进程不再自己写一遍字面量联合；（两处各写一份 ⇒ 加一个页签时一边加了另一边没加，编译期查不出来）
import { POPOUT_HASHES, type AuxTab } from './sys-boot-entry.ts'
import path from 'path'
import fs from 'fs'
import { ensurePackageDocs, describePackageDocs } from './sys-package-docs.ts'
import os from 'node:os'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
  resolveBackendConfig,
  waitForServer,
  startBackend,
  attachRealParser,
  readServerInfo,
  isServerAlive,
  PROJECT_ROOT,
} from './sys-launcher-core.ts'
import { probeBackendHealth, backendIdentityVerdict } from './sys-backend-health-shared.ts'
// P1-11 飞书桥（主进程持凭据/调官方 API；渲染层经 preload → ctx.integrations.lark）
import { larkStatus, larkAuthorize, larkListDocs, larkListContacts, larkFetchDoc } from './sys-lark-bridge.ts'
// 开发态渲染层基址的唯一一份（主窗 / 设置窗 / 仓库窗 / 宠物窗 / 壳内浏览器窗共读）
import { DEV_WEB_ORIGIN, devUrl } from './dev-url.ts'
import type { BackendConfig } from './sys-launcher-core.ts'
import { defaultWritableRoots } from './core-workspace-roots.ts'
import { validateTextWrite } from './core-file-write-guard.ts'
import { settingsFile, homeWorkspace } from './core-user-layout.ts'
// userData 隔离判据（唯一出处）：显式绝对路径才允许隔离，其余一律回退默认，绝不共用用户实例 profile 顶掉 8201
import { USER_DATA_OVERRIDE_ENV, resolveUserDataDir } from './core-userdata-isolation.ts'
// GPU 子进程沙盒降级判据（唯一出处）：装机态直接进 main.cjs 不经 launch.ts，需默认仅降 GPU 沙盒防白屏
import { decideGpuSandboxDowngrade } from './core-sandbox-policy.ts'
// 开发态判据（唯一出处）：装机态必须忽略用户级残留的 AZIYA_DEV/OPENAZIYA_DEV，否则白屏（2026-12-30 实证）
import { resolveDevMode } from './core-dev-policy.ts'
// 单节点执行委托宿主（画布 → 主进程 → utilityProcess 受控进程 → 结果回传）
import { createNodeDelegateHost, type NodeDelegateHost } from './node-delegate-host.ts'
import { NODE_DELEGATE_IPC, NODE_DELEGATE_TARGET_TYPE } from './node-delegate.ts'
// 整图执行委托宿主（A03：整图 → 主进程 → utilityProcess 受控进程跑 executeGraph → 结果回传）
import { createGraphDelegateHost, type GraphDelegateHost } from './graph-delegate-host.ts'
import { GRAPH_DELEGATE_IPC } from './graph-delegate.ts'
import { resolvePackagesMode } from './sys-packages-mode.ts'
import { packageContentType, resolvePackageRequest } from './sys-package-protocol.ts'
import { resolveSplashMedia, resolveSplashRequest, SPLASH_MEDIA_DIRNAME } from './core-splash-media.ts'
// 窗口尺寸层（多端适配批次 0）：启动屏/主窗/辅助窗的期望尺寸+最小尺寸唯一出处，按屏幕 workArea 夹取
import { planWindow } from './core-window-metrics.ts'
import { selfCheckOutPath } from './core-self-check.ts'
import { checkDistFreshness } from './sys-dist-freshness.ts'
import { createBackendWatcher } from './sys-backend-dev-watch.ts'
import type { BackendWatcher } from './sys-backend-dev-watch.ts'
// 软件更新（双轨：装机态 electron-updater / 源码态 git 快进）
import { checkForUpdates, applyUpdate, decideStartupNotice, quitAndInstall } from './sys-updater.ts'
// T5：环境变量代理透传到 Chromium（electron-updater 不读 HTTPS_PROXY）
import { applyUpdaterProxySwitches } from './update-proxy.ts'
import { killProcessTree } from './core-kill-tree.ts'
import { parseLauncherStatus, decideRestartAction } from './shell-restart-handshake.ts'
// 装机器用的自检（判据在 shared/self-check.ts）：安装器带 `--self-check` 起一次；能跑到这一行就证明主进程进了 JS —— 崩在它之前的那些形状（本机实测：exe 路径含非 ASCII ×；Chromium 沙盒开 ⇒ 秒退 0x80000003、一个字不吐）就正好量得出来；位置要紧：必须在这一堆开机动作之前 —— 不开窗、不起后端、不播种、不写用户那一份数据
const SELF_CHECK = selfCheckOutPath(process.argv)
if (SELF_CHECK !== null) {
  if (SELF_CHECK) { try { fs.writeFileSync(SELF_CHECK, new Date().toISOString()) } catch { /* 落不出去也照样算跑到 */ } }
  app.exit(0)
}

// Aziya 与旧 OpenAziya 共用 Electron 用户目录会把 localStorage、缓存和窗口状态串在一起；壳的用户目录独立于业务工作区；业务数据仍由下面的 writableRoots 单独管理
// 隔离副本只在显式给了 AZIYA_USER_DATA_DIR（绝对路径）时才换目录；没给就还是 AziyaShell，现网行为不变。
// 2026-12-17 血泪：此前这里无条件写死 appData/AziyaShell，连 --user-data-dir 都被覆盖，副本与用户实例共用
// profile → Electron 单例锁把 8201 顶掉。判据收敛在 core-userdata-isolation，主进程只读它给的最终目录。
const userDataResolution = resolveUserDataDir(process.env as Record<string, string | undefined>, app.getPath('appData'))
app.setPath('userData', userDataResolution.dir)
if (userDataResolution.isolated) {
  console.log(`[shell] userData 隔离：${userDataResolution.dir}（${USER_DATA_OVERRIDE_ENV}；与用户实例 profile 分开）`)
}

/* 装机态判据 —— **全仓只此一处**，下面每一处要用它的地方都读这一枚，不许再各写一遍 `app.isPackaged`；（2026-11-08 实测教训：8 处各写一遍时，判据一错就是八处一起错，且没人说得清哪一处是"真源"）；为什么不能只信 `app.isPackaged`：本机 Electron 44.5.1 实测 `electron .` 下；`app.isPackaged` 也返回 **true**（同一进程 `process.defaultApp=true`），与文档语义相反；只信它会把这台开发机当装机档，接着是这条会反复咬人的形状：装机档误判 → `AZIYA_PACKAGES_MODE=external`（外置包经 `aziya-package://` 一枚也 import 不进来；实测 148/148 全失败、`caps=0`）→ **节点包 0 枚** → 所有**只有节点包执行器**的节点；（如「用户输入」）被 `executeGraph` 静默降级成 `_passthrough`（只出 OUTPUT/ALL，声明过的；FORM 等端口根本不存在）→ 下游 `collectInputs` 拿到 `undefined` 直接跳过 → 表现为；「上游 done、下游空串」。同一判据还带崩另外两格：数据根建成空的（`AZIYA_PACKAGED=1`）、；后端去 spawn `<dist>\resources\node.exe`（开发机没这个文件，后端起不来）；正宗装机态 = 跑在打包后的 ASAR 里 **且** 不是被 `electron .` 当默认 App 拉起的；真装机 exe 的 `process.defaultApp` 是 undefined，两个判据同时成立才是装机档；`AZIYA_PACKAGES_MODE` 只能当排障口子，不许拿它当长期解法（那会把上面这条形状藏起来） */
const IS_PACKAGED = app.isPackaged && process.defaultApp !== true

/* 开发态判据（唯一出处 core-dev-policy.ts；2026-12-30 装机版白屏实证）：用户级环境变量残留 AZIYA_DEV/OPENAZIYA_DEV 会被装机版继承，旧写法只看 env ⇒ 已装壳 loadURL 到不存在的 dev server ⇒ 720×420 窗口永久白屏（连 index.html 骨架/看门狗都没机会跑）。装机档一律忽略这两个开关、只加载内置 dist；非装机档（electron . 等）照旧认 AZIYA_DEV=1 或 OPENAZIYA_DEV=1 */
const devModeDecision = resolveDevMode(process.env as Record<string, string | undefined>, IS_PACKAGED)
const IS_DEV = devModeDecision.dev
if (devModeDecision.ignoredPackagedEnv) console.warn('[launcher] ' + devModeDecision.reason)

/* CDP 调试口开关（2026-12-11 用户拍板方案 A）：**默认关闭**；开发者调试节点包/截屏时设环境变量 AZIYA_CDP_PORT=<端口> 显式开启。
 * appendSwitch 必须在 app ready 之前调用才有生效；开着时任何本机进程都能经 CDP 控制壳、读会话数据 —— 只允许调试会话临时设置，用完即关（不留常开）。 */
const AZIYA_CDP_PORT = Number(process.env.AZIYA_CDP_PORT || '')
if (AZIYA_CDP_PORT > 0 && AZIYA_CDP_PORT <= 65535) {
  app.commandLine.appendSwitch('remote-debugging-port', String(AZIYA_CDP_PORT))
  console.log(`[shell] CDP 调试口已开启：http://127.0.0.1:${AZIYA_CDP_PORT}（AZIYA_CDP_PORT 显式开启；调试完请移除该环境变量并重启）`)
} else if (process.env.AZIYA_CDP_PORT) {
  console.warn(`[shell] AZIYA_CDP_PORT="${process.env.AZIYA_CDP_PORT}" 不合法（需要 1–65535 的数字），CDP 保持关闭`)
}

// T5：代理开关必须在 app ready 前 appendSwitch，否则 Chromium 网络栈不认
const updaterProxySwitch = applyUpdaterProxySwitches(app.commandLine, process.env as Record<string, string | undefined>, process.argv)
if (updaterProxySwitch.log) console.log(updaterProxySwitch.log)

/**
 * 窗口尺寸已收归 `src/core-window-metrics.ts`（唯一真相源，按屏幕 workArea 夹取）：
 * 启动屏桌面仍 720×420、主窗仍 1180×800、辅助窗仍 1040×760；小屏不再被窗口自身尺寸顶出屏幕。
 * 这里不留第二份常量。
 */

let mainWindow: BrowserWindow | null = null
let backendProc: ReturnType<typeof startBackend> | null = null
/** 当前后端的完整启动配置（后端死亡重拉时复用同一份，见 backendRespawn） */
let backendLaunchCfg: BackendConfig | null = null
/** 该进程退出要忽略（开发态热重启故意杀 / 退出清理），防止其 exit 触发重拉 */
let backendProcToIgnore: ChildProcess | null = null
/** 连续失败的重拉次数（封顶 BACKEND_RESPAWN_MAX 后停手并通知渲染层） */
let backendRespawnAttempts = 0
let backendRespawnTimer: NodeJS.Timeout | null = null
let tray: Tray | null = null
/** 桌面宠物那扇浮窗（pet-window.ts）；开机就起，暂停/隐藏都走它 */
/** 托盘到底能不能用（图标读不到就是枚点不着的图标，那时「关闭」必须真退出，不能收进看不见的托盘） */
let trayUsable = false
let quitting = false
/* 后端地址与令牌（开机解析一次，留给后面的 IPC 口子用）；为什么存全局：`shell-browser:open-window` 是运行期才按的钮，而它可能发生在；「开机时壳内浏览器开关是关的」之后 —— 用户点开那扇窗就该把领帧循环一起带起来；那时 boot 的局部 cfg 早就出作用域了 */
let backendCfg: { httpBase: string; token: string } | null = null

// 后端打印的每一行都积进 pipe 缓冲黑洞：学员/开发排障看不到任何运行期日志（记过的；「8787 无日志落盘点」在 Electron 拉起形态下的机制根源），崩溃后也无法取证（WQ 群 P0；崩溃循环查案时 WER/CrashDumps/日志三处全空，死因无从对账）。挂在 Electron 侧消费并按天；落 data/logs/backend-YYYYMMDD.log（append）。刻意在壳侧而不是 server.ts 自己写：① 消费 pipe 本来就是壳的责任（积压不排，内存只会涨）；② main.ts 不 import runtime-data；否则整条 mock 依赖被拖进产物（comfyRecordIsOurs 注释里同一条纪律）。数据根目录 Low IL
let backendLogStream: fs.WriteStream | null = null
let backendLogDay = ''
let backendLogFallback = false
let backendLogFailures = 0
let backendLogDisabled = false
function attachMockLogSink(proc: ReturnType<typeof startBackend>, dataRoot?: string): void {
  const openStream = (): void => {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    // 装机态 PROJECT_ROOT 是 app.asar 里的路径（归档不是目录）⇒ 日志跟着 writableRoots 那一份可写数据根走；开发态也没有特殊格了（用户 2026-10-20 裁定）：缺省同样落 ~\.aziya\\data\\logs，与装机逐字同一格
    const dir = path.join(dataRoot || defaultWritableRoots(os.homedir(), 'data').dataRoot, 'logs')
    fs.mkdirSync(dir, { recursive: true })
    // 实测：开机时旧实例/杀软短暂占着当天的 backend-YYYYMMDD.log ⇒ createWriteStream；异步抛 EPERM；这个 error 事件没人接就冒成主进程未捕获异常（弹「A JavaScript error occurred」）；第一次冲突换本进程专属文件名，再失败就停掉文件日志（stdout 仍在控制台），绝不让日志拖垮壳
    const name = backendLogFallback ? `backend-${day}-${process.pid}.log` : `backend-${day}.log`
    const stream = fs.createWriteStream(path.join(dir, name), { flags: 'a' })
    stream.on('error', (e) => {
      console.error('[main] 后端日志落盘失败（后端与壳继续跑）:', e instanceof Error ? e.message : e)
      if (backendLogStream === stream) backendLogStream = null
      try { stream.destroy() } catch { /* ignore */ }
      backendLogFailures += 1
      if (!backendLogFallback) backendLogFallback = true
      else if (backendLogFailures >= 3) backendLogDisabled = true
    })
    backendLogStream = stream
    backendLogDay = day
    try {
      stream.write(`=== backend log opened ${new Date().toISOString()} (electron pid=${process.pid}) ===\n`)
    } catch (e) {
      console.error('[main] 后端日志开头写入失败（后端与壳继续跑）:', e instanceof Error ? e.message : e)
    }
  }
  let lineTail = ''
  const relayToUi = (chunk: Buffer): void => {
    lineTail += chunk.toString('utf8')
    const lines = lineTail.split('\n')
    lineTail = lines.pop() || ''
    for (const line of lines) {
      const text = line.trim()
      if (!text) continue
      // 只导关键行：契约/启动/重拉/报错；请求明细等高频行留在 backend-*.log，不刷屏顶栏
      if (!/^===|\[main\]|\[shell-packages\]|\[launcher\]|\[dev-watch\]|\[runtime-data\]|\[tmp\]|error|warn|失败|阻断|异常/i.test(text)) continue
      const level = /error|失败|阻断|异常/i.test(text) ? 'error' : /warn/i.test(text) ? 'warn' : 'info'
      pushLogCenter({ ts: Date.now(), type: '后端', level, page: '后端', message: text.slice(0, 500) })
    }
  }
  const sink = (chunk: Buffer): void => {
    try {
      relayToUi(chunk)
      if (backendLogDisabled) return
      const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      if (!backendLogStream || day !== backendLogDay) {
        if (backendLogStream) backendLogStream.end()
        openStream()
      }
      backendLogStream?.write(chunk)
    } catch (e) {
      // 日志落盘失败不影响后端与壳；但必须留痕（ §2.13 ⑧：吞异常必须有一行可见的交代）
      console.error('[main] 后端日志落盘失败（后端与壳继续跑）:', e instanceof Error ? e.message : e)
    }
  }
  proc.stdout?.on('data', sink)
  proc.stderr?.on('data', sink)
  proc.once('exit', (code, signal) => {
    try {
      sink(Buffer.from(`=== backend exited code=${code} signal=${signal} at ${new Date().toISOString()} ===\n`))
      if (backendLogStream) backendLogStream.end()
      backendLogStream = null
    } catch (e) {
      console.error('[main] 后端退出日志收尾失败:', e instanceof Error ? e.message : e)
    }
    // 非预期退出 → 重拉（开发态热重启的故意杀与退出清理除外）
    void handleBackendExit(proc)
  })
}

function createWindow() {
  // 启动屏按主屏可用工作区夹取：桌面足够大时仍是 720×420；窄屏按屏宽收窄（两侧留 16px），不再被窗口尺寸顶出屏幕
  const splashPlan = planWindow('splash', screen.getPrimaryDisplay().workArea)
  mainWindow = new BrowserWindow({
    width: splashPlan.width,
    height: splashPlan.height,
    minWidth: splashPlan.minWidth,
    minHeight: splashPlan.minHeight,
    center: true,
    frame: false,
    backgroundColor: '#F2F2F7',
    title: 'Aziya',
    icon: path.join(__dirname, 'app-icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 接管这条链靠渲染层每 1s 拉一次 /api/app-bridge/drain；窗口一失焦/最小化，Chromium；实测两次「这条从未被派发」）。主窗是画布与桥接的唯一宿主，不许被后台节流
      backgroundThrottling: false,
      // 不开此开关桌面端通道无法工作。安全基线不变 —— contextIsolation/nodeIntegration；原样,webview 里跑的是用户主动导航的外网页面,与宿主的隔离由 webview 自身保证
      webviewTag: true,
    },
  })

  // 最大化状态变化时广播给渲染层（WindowControls 同步图标）
  const broadcastMax = () => {
    if (mainWindow) mainWindow.webContents.send('win:maximize-changed', mainWindow.isMaximized())
  }
  mainWindow.on('maximize', broadcastMax)
  mainWindow.on('unmaximize', broadcastMax)

  // 关闭按钮 → 最小化到托盘（保持后台运行），由托盘菜单"退出"真正退出
  mainWindow.on('close', (e) => {
    if (quitting || !trayUsable) return
    e.preventDefault()
    if (mainWindow) mainWindow.hide()
  })

  // ── 诊断：渲染层报错 / 加载失败 转发到主进程 stdout ──
  const wc = mainWindow.webContents
  wc.on('console-message', (_e, level, message, sourceId) => {
    console.log(`[renderer:${level}] ${message}` + (sourceId ? ` (${sourceId})` : ''))
  })
  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
    console.error(`[launcher] 页面加载失败: ${errorCode} ${errorDescription} -> ${validatedURL}`)
  })
  wc.on('render-process-gone', (_e, details) => console.error('[launcher] 渲染进程崩溃:', details.reason))

  const dev = IS_DEV
  // 项目根由 launcher-core 向上探测 package.json 得出 ⇒ 与 out/ 所处层级无关
  const target = dev ? devUrl() : path.join(PROJECT_ROOT, 'dist', 'index.html')
  console.log(`[launcher] DEV=${dev ? 1 : 0} 加载: ${target}`)

  if (dev) {
    mainWindow.loadURL(target)
  } else {
    mainWindow.loadFile(target).catch((e) => console.error('[launcher] loadFile 失败:', e.message))
  }


  // 原来的做法是主窗加载完后 1.5/2/2.5/3 秒依次把设置/仓库/日志/AI 浏览器四扇副窗；`show:false` 装配起来常驻 —— 点开确实秒上屏，代价是四颗隐藏渲染进程全程全速跑；（都写了 backgroundThrottling:false），实测壳自身多烧约 3 核；现在：纯展示的三扇点了才创建、关了直接销毁；AI 浏览器窗空闲也真关（见 shell-browser-window.ts）

  // 开发者工具（控制台）：默认不自动打开；需要时用右键菜单或 Ctrl+Shift+I 打开；调试可设环境变量 OPENAZIYA_DEVTOOLS=1 强制自动开启
  if (process.env.OPENAZIYA_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  }
  setupMenus(mainWindow)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/* 设置那一屏的**独立窗口**（第二步）。用户 2026-10-08 连着点了三条，三条只有这一种解：①「还要我点独立窗口才弹」⇒ 必须是**默认路径**（App.vue 的设入口直接开这颗，不留第二颗钮）；② 2026-11-07 卡顿口径改判：**不预热、关掉即销毁**（原做法是"预热 + 关掉只藏不销毁"；实测换来四颗隐藏渲染进程全程全速跑、壳自身多烧约 3 核；设置数据都在盘上，不靠窗口内存）；③「独立、UI 高度统一」⇒ `frame: true` 原生标题栏，加载**同一份包**指到 `#/settings`；由 App.vue 认那个 hash 只摆设置 —— 同一套 token / 组件，不做第二个 html 入口 */
/* ─── 辅助窗（设置 / 仓库 / 日志 共用一扇）───────────────────────────────；2026-11-08 用户裁定：「设置、仓库管理、日志共用一扇窗，选哪个就切到哪页；它们不会同时出现 —— 打开设置一下就关了」；为什么不再一页一扇：每扇都是**独立渲染进程**，各自跑一遍完整外壳（bundle + App.vue setup；的 3s/1s/5s 轮询 + 一条 WS）。实测单窗会话水合 43.1MB + 1.1s CPU（已由 SESSIONS_HOST 挡掉）；剩下每窗 60~150MB 基础开销与轮询各一套 —— 合并后这三份直接消失；形态：**一扇窗 + 三个页签**，页在渲染层切（不新开窗）；深链：`#/aux/<settings|vaults|logs>`；老 hash 保留给外部直达；浏览器窗**不并**：它带 `<webview>` 与独立 partition，需要自己的生命周期与崩溃隔离 */
const AUX_TITLES: Record<string, string> = { settings: '设置', vaults: '仓库', logs: '日志' }

let auxWindow: BrowserWindow | null = null
let auxReady = false
let auxTab: AuxTab = 'settings'
/** 那条带子的默认高度 —— 与 CSS 的 `--popbar-h` 同一档；渲染层一起来就把真值报上来覆盖，
 *  这里只当"量不到时别把窗撑坏"的兜底，不当色表/尺寸表的第二份真相。 */

function ensureAuxWindow(tab: AuxTab): BrowserWindow {
  if (auxWindow && !auxWindow.isDestroyed()) return auxWindow
  auxTab = tab
  auxReady = false
  // 辅助窗尺寸按主屏可用工作区夹取：桌面仍是 1040×760；最小尺寸下沉到 360×480，平板/手机宽能缩进去
  const auxPlan = planWindow('aux', screen.getPrimaryDisplay().workArea)
  auxWindow = new BrowserWindow({
    width: auxPlan.width,
    height: auxPlan.height,
    minWidth: auxPlan.minWidth,
    minHeight: auxPlan.minHeight,
    // 条带我们自己画（三颗钮同主窗那套 WindowControls）；色一概不写死 ——；渲染层经 win:set-theme 把 CSS 变量真值报过来，主进程写死一份就是第二张色表
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    backgroundColor: '#F2F2F7',
    title: AUX_TITLES[tab],
    icon: path.join(__dirname, 'app-icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 隐藏常驻窗被 Chromium 节流后，ready-to-show 与窗内定时器都会拖慢（用户报「打开慢」）。
      backgroundThrottling: false,
    },
  })
  const w = auxWindow
  // 这颗窗**不挂应用菜单**：全局那份菜单平时看不见，有原生框就会挤成一条菜单栏。
  w.setMenu(null)
  w.once('ready-to-show', () => { auxReady = true })
  // 用户口径：纯展示窗「点了才创建，关了直接销毁」——不再关掉只 hide 常驻。
  w.on('closed', () => { auxWindow = null; auxReady = false })
  const hash = `/${POPOUT_HASHES.aux}/${tab}`
  if (IS_DEV) {
    void w.loadURL(devUrl(`#${hash}`))
  } else {
    void w.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'), { hash })
      .catch((e: Error) => console.error('[launcher] 辅助窗口加载失败:', e.message))
  }
  return w
}

/** 开/切到某一页：没窗就建（带该页 hash），有窗就发一条切页消息并聚焦。 */
function showAuxWindow(tab: AuxTab): void {
  const w = ensureAuxWindow(tab)
  const apply = (): void => {
    if (auxTab !== tab) {
      auxTab = tab
      try { w.webContents.send('aux:switch-tab', tab) } catch { /* 窗还在加载，hash 已带对了 */ }
    }
    try { w.setTitle(AUX_TITLES[tab]) } catch { /* 窗已销毁 */ }
  }
  if (auxReady) { apply(); w.show(); w.focus(); return }
  w.once('ready-to-show', () => { apply(); w.show(); w.focus() })
}

// 三个老入口保留成薄壳：IPC 与主窗调用点一行不改，落点统一到上面那扇。
function showSettingsWindow(): void { showAuxWindow('settings') }
function showVaultsWindow(): void { showAuxWindow('vaults' as AuxTab) }
function showLogsWindow(): void { showAuxWindow('logs') }

/* ：外置节点包的装载协议 `aziya-package://`；为什么要它：渲染层的 CSP 只放 `script-src 'self'`，而包文件在盘上另一处（装机 = `<安装目录>\node-packages`）；用 `http://127.0.0.1:8787` 发就被挡（2026-10-20 端到端量到 138 条 CSP 报错、应用形态退化成文字）；反过来把整个回环段放行 = 本机任何一个进程都能给我们的渲染进程喂脚本 —— 那就是把安全边界拆了；三条边界：① 只映射包根，`..` / 绝对路径 / 别的盘一律 403；② 只 GET、只读；③ 只放 `.mjs` / `.js` / `.json`；三类（包入口该有的形状），其余 415 —— 协议本身不解释代码，但可执行面照这个收窄 */
function packageRoot(): string {
  if (process.env.AZIYA_NODE_PACKAGES_ROOT) return path.resolve(process.env.AZIYA_NODE_PACKAGES_ROOT)
  return IS_PACKAGED
    ? path.join(path.dirname(app.getPath('exe')), 'node-packages')
    : path.resolve(__dirname, '..', 'node-packages')
}

function registerPackageProtocol(): void {
  const root = packageRoot()
  protocol.handle('aziya-package', async (req) => {
    // 判定全在 package-protocol.ts（纯函数，锁逐条打穿），这里只做「读出来 → 包成 Response」
    const r = resolvePackageRequest(root, req.url, req.method)
    if (!r.ok) return new Response(r.reason, { status: r.status })
    try {
      const buf = await fs.promises.readFile(r.abs)
      return new Response(buf, {
        headers: { 'content-type': packageContentType(r.ext), 'cache-control': 'no-store' },
      })
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
  console.log(`[launcher] 外置包协议 aziya-package:// → ${root}`)
}

/* C4D 式启动屏的可替换媒体（图片 / GIF / 视频）：只映射 <userData>/splash 白名单文件名，
   渲染层 CSP 放行 aziya-splash:；用户把 splash.png / .gif / .mp4 放进去，下次启动即换掉默认 logo+渐变底。 */
function registerSplashProtocol(): void {
  const root = path.join(app.getPath('userData'), SPLASH_MEDIA_DIRNAME)
  protocol.handle('aziya-splash', async (req) => {
    const r = resolveSplashRequest(root, req.url, req.method)
    if (!r.ok) {
      console.warn(`[splash] 拒绝 ${req.method} ${req.url} → ${r.status} ${r.reason}`)
      return new Response(r.reason, { status: r.status })
    }
    try {
      const buf = await fs.promises.readFile(r.abs)
      console.log(`[splash] 发送 ${req.url} (${buf.length}B ${r.mime})`)
      return new Response(buf, {
        headers: { 'content-type': r.mime, 'cache-control': 'no-store' },
      })
    } catch (e) {
      console.warn(`[splash] 读取失败 ${r.abs}: ${String(e)}`)
      return new Response('not found', { status: 404 })
    }
  })
  const found = resolveSplashMedia(app.getPath('userData'))
  process.env.AZIYA_SPLASH_MEDIA = found ? found.url : ''
  if (found) console.log(`[launcher] 启动屏媒体 ${found.url} → ${root}`)
}

/* ── 开发态：后端源码看守 → 换后端进程（2026-10-30）────────────────────────；用户诉求：「优化下修改代码会自动刷新相当是重启一样的」。拆开看有两半：① 前端改动 → vite 自己那套（.vue 走 HMR，.ts 走 full reload）；② **后端**改动原本**没有任何**热重启机制 —— 只能停掉应用重开，那观感就是重启；这一段补的就是 ②：源码变了 ⇒ 旧后端进程换新，**渲染层不重启**（界面不闪、；未保存的改动不丢），后端自己回到最新代码；⚠ 换法为什么不用 `node --watch`：它是 supervisor→child 两层，`/api/health` 报的是；child 的 pid ⇒ main.ts 那条身份核对（backendIdentityVerdict 比对 spawn 的 pid）；必然对不上；且孤儿进程收不干净。所以自己来：杀 → 等端口真让出来 → 重新 spawn；⚠ 只在**开发态**开：生产档的后端是打包产物，改不动源码，这一格没有意义；real 模式的后端是外部服务，也不归我们换 */
let devBackendWatcher: BackendWatcher | null = null
let backendRestarting = false

/** 轮询探针：等后端在端口上应答（`/api/health` 是公开探针，鉴权前就能问） */
async function waitBackendUp(httpBase: string, timeoutMs: number): Promise<{ app: string; pid: number } | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = await probeBackendHealth(httpBase)
    if (h) return h
    await new Promise((r) => setTimeout(r, 200))
  }
  return null
}

/** 等端口上那个后端真的退干净（探不到 `/api/health` 才算让出来了） */
async function waitBackendGone(httpBase: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = await probeBackendHealth(httpBase)
    if (!h) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

/** 开发态换后端：杀旧的 → 等端口让出来 → 起新的 → 核对身份 */
async function restartBackendForDev(cfg: BackendConfig, reason: string): Promise<void> {
  if (backendRestarting) {
    console.log('[dev-watch] 上一轮热重启还没收尾，这一轮跳过（改动会在下一轮一并生效）')
    return
  }
  backendRestarting = true
  const t0 = Date.now()
  try {
    if (backendProc && !backendProc.killed && typeof backendProc.pid === 'number') {
      const oldPid = backendProc.pid
      backendProcToIgnore = backendProc
      const r = killTreeWin(oldPid)
      console.log(`[dev-watch] 后端源码变更（${reason}）⇒ 收掉旧进程 pid=${oldPid}（${r.mode}／${r.ok ? 'ok' : '失败'}${r.error ? '：' + r.error : ''}）`)
      backendProc = null
    }
    if (!(await waitBackendGone(cfg.httpBase, 5000))) {
      console.error(`[dev-watch] 端口 ${cfg.httpBase} 5 秒内没让出来 ⇒ 这一轮热重启放弃（不抢也不杀端口上的东西）`)
      return
    }
    backendProc = await startBackendWithRuntime(cfg)
    if (backendProc) {
      // 热重启是有意换进程：清掉可能排队中的死亡重拉，避免两起撞车
      if (backendRespawnTimer != null) clearTimeout(backendRespawnTimer)
      backendRespawnTimer = null
      backendRespawnAttempts = 0
      backendProc.on('error', (e: Error) => { console.error('[launcher] 后端进程起不来：', e.message) })
      attachMockLogSink(backendProc, cfg.writableRoots?.dataRoot)
    } else {
      console.error('[launcher] node 运行时未就绪 —— 后端暂不起，走重拉节奏自动重试')
      scheduleBackendRespawn(cfg)
    }
    const health = await waitBackendUp(cfg.httpBase, 10000)
    if (!health) {
      console.error(`[dev-watch] 新后端 10 秒内没应答 ${cfg.httpBase} ⇒ 界面此刻连不上后端（多半是代码有语法错，看上面那几行后端日志）`)
      return
    }
    const verdict = backendIdentityVerdict(health, backendProc?.pid ?? 0)
    if (!verdict.ok) {
      console.error(`[dev-watch] 新后端身份对不上：${verdict.msg}`)
      return
    }
    console.log(`[dev-watch] 后端已换新（pid ${health.pid}，${Date.now() - t0} ms）—— 渲染层未重启`)
  } catch (e) {
    console.error('[dev-watch] 热重启出错（界面还在，后端可能没起来）:', e instanceof Error ? e.message : e)
  } finally {
    backendRestarting = false
  }
}

/* 后端死亡重拉（2026-12-01 WQ 实测缺陷二）：打包版后端进程退出后只写日志、GUI 全失败、用户只能重启整个应用；现在指数退避重拉（1s/5s/30s，封顶 5 次，防真死进程无限重试），重拉全部失败后通知渲染层上横幅 */
const BACKEND_RESPAWN_DELAYS = [1000, 5000, 30000, 30000, 30000]
const BACKEND_RESPAWN_MAX = 5

/** 把后端状态推给主窗渲染层（窗口可能正在关闭，吞掉即可） */
function sendBackendState(payload: { state: 'up' | 'down'; reason?: string }): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('backend:state', payload) } catch { /* 窗已在关闭流程 */ }
  }
}

/** 后端退出后的判定：故意杀/退出清理直接跳过；端口上已有同应用实例 ⇒ 是「复用现有实例」语义，不算失败 */
async function handleBackendExit(proc: ChildProcess): Promise<void> {
  if (proc === backendProcToIgnore) {
    backendProcToIgnore = null
    return
  }
  if (quitting) return
  const cfg = backendLaunchCfg
  if (!cfg) return
  const health = await probeBackendHealth(cfg.httpBase)
  if (health && health.app === 'aziya-shell') {
    console.log(`[launcher] 后端退出但端口 ${cfg.httpBase} 已有同应用实例（pid ${health.pid}）在应答 ⇒ 复用，不重拉`)
    backendRespawnAttempts = 0
    sendBackendState({ state: 'up' })
    return
  }
  scheduleBackendRespawn(cfg)
}

/** 按退避表排队下次重拉；连续失败达封顶就停手并通知渲染层（持久横幅） */
// ── node 运行时按需下载（2026-12-14 瘦身裁定：node.exe 不随包，装机/升级后首次启动检测补齐）──
// 版本与 sys-stage-node-runtime 备料的那颗 node 对应（本机构建机 = v24.12.0）—— 升级构建机 node 时同步改这里
const NODE_RUNTIME_VERSION = 'v24.12.0'
const NODE_RUNTIME_MIN_BYTES = 50 * 1024 * 1024
async function ensureNodeRuntime(): Promise<boolean> {
  if (!IS_PACKAGED) return true
  const resDir = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || ''
  const nodeExe = path.join(resDir, 'node.exe')
  if (fs.existsSync(nodeExe)) return true
  if (process.platform !== 'win32') return false
  const url = `https://nodejs.org/dist/${NODE_RUNTIME_VERSION}/win-x64/node.exe`
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`[launcher] node 运行时不在位 —— 从 nodejs.org 下载 ${NODE_RUNTIME_VERSION}（第 ${attempt}/3 次，约 80MB）...`)
      const res = await fetch(url, { signal: AbortSignal.timeout(600_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < NODE_RUNTIME_MIN_BYTES) throw new Error(`文件过小（${Math.round(buf.length / 1048576)}MB）—— 下载不完整`)
      fs.mkdirSync(resDir, { recursive: true })
      fs.writeFileSync(nodeExe, buf)
      console.log(`[launcher] node 运行时就绪：${nodeExe}（${Math.round(buf.length / 1048576)}MB）`)
      return true
    } catch (e) {
      console.error(`[launcher] node 运行时下载失败：${e instanceof Error ? e.message : e}`)
      if (attempt < 3) await new Promise((r) => setTimeout(r, 5000 * attempt))
    }
  }
  return false
}
// 统一入口：node 运行时就绪后才 spawn 后端；未就绪返回 null —— 调用方走既有重拉节奏自动重试
async function startBackendWithRuntime(cfg: BackendConfig): Promise<ReturnType<typeof startBackend> | null> {
  if (!(await ensureNodeRuntime())) return null
  return startBackend(cfg, IS_PACKAGED)
}

function scheduleBackendRespawn(cfg: BackendConfig): void {
  if (quitting) return
  if (backendRespawnAttempts >= BACKEND_RESPAWN_MAX) {
    backendRespawnAttempts = 0
    console.error(`[launcher] 后端重拉已尽力 ${BACKEND_RESPAWN_MAX} 次均失败 ⇒ 停止重拉，请释放端口或检查后端日志`)
    sendBackendState({ state: 'down', reason: `后端启动失败，已自动重拉 ${BACKEND_RESPAWN_MAX} 次均未成功` })
    return
  }
  if (backendRespawnTimer != null) clearTimeout(backendRespawnTimer)
  const delay = BACKEND_RESPAWN_DELAYS[backendRespawnAttempts] ?? BACKEND_RESPAWN_DELAYS[BACKEND_RESPAWN_DELAYS.length - 1]
  backendRespawnAttempts += 1
  console.log(`[launcher] 后端退出 ⇒ ${delay / 1000}s 后第 ${backendRespawnAttempts} 次重拉（封顶 ${BACKEND_RESPAWN_MAX}）`)
  backendRespawnTimer = setTimeout(() => {
    backendRespawnTimer = null
    if (quitting) return
    void (async () => {
      backendProc = await startBackendWithRuntime(cfg)
      if (!backendProc) {
        console.error('[launcher] node 运行时未就绪 —— 重拉放弃，走下一轮重拉节奏')
        scheduleBackendRespawn(cfg)
        return
      }
      backendProc.on('error', (e) => { console.error(`[launcher] 后端进程起不来：${e.message}`) })
      attachMockLogSink(backendProc, cfg.writableRoots?.dataRoot)
      void waitBackendUp(cfg.httpBase, 10000).then((health) => {
        if (health) {
          backendRespawnAttempts = 0
          console.log(`[launcher] 后端重拉成功（pid ${health.pid}）`)
          sendBackendState({ state: 'up' })
        } else {
          console.error(`[launcher] 后端重拉后 10s 仍未应答 ${cfg.httpBase}（看后端日志）`)
        }
      })
    })().catch((e) => {
      console.error('[launcher] 后端重拉异常:', e instanceof Error ? e.message : e)
    })
  }, delay)
}

async function boot() {
  // 预览包自带一份 settings：`resources\preview.json`（由 src/scripts/export-preview.ts 写）；为什么要有这一格：只靠 run-preview.bat 递 env，用户直接双击 Aziya.exe 就会拿到全量 138 个包；已经显式给了 env 的话 env 赢（那是开发/排障的操作杆）
  try {
    const resDir = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || ''
    const pf = resDir ? path.join(resDir, 'preview.json') : ''
    if (IS_PACKAGED && pf && fs.existsSync(pf)) {
      const pv = JSON.parse(fs.readFileSync(pf, 'utf8')) as Record<string, string>
      for (const k of ['AZIYA_DATA_ROOT', 'AZIYA_PRIVATE_ROOT', 'AZIYA_NODE_ALLOWLIST', 'AZIYA_PACKAGES_MODE', 'AZIYA_NODE_PACKAGES_ROOT']) {
        if (pv[k] && !process.env[k]) process.env[k] = String(pv[k])
      }
      console.log(`[launcher] 预览包配置生效：节点白名单="${process.env.AZIYA_NODE_ALLOWLIST || '(未设)'}"`)
    }
  } catch (e) { console.warn('[launcher] 读 preview.json 失败（按无配置继续）:', e instanceof Error ? e.message : e) }
  // 装机档的缺省 = 节点只从**安装目录旁那一格 node-packages** 来（用户 2026-10-21 那条目标：「像 ComfyUI 那样，包在安装路径里，丢进去就出现、卸掉就消失」）。通道那三条已定并端到端量绿：只读协议 aziya-package:// 取文件、盘表覆盖编译期那张、装载闩按档位各问各自的依据（[[]] [[]] [[]]）；装机档默认只从安装目录旁的 node-packages 加载外置包；壳不预置任何业务包
  process.env.AZIYA_PACKAGES_MODE = resolvePackagesMode({ packaged: IS_PACKAGED, explicit: process.env.AZIYA_PACKAGES_MODE })
  // 装机档标记：preload 递进渲染层（`__ICESY_CONFIG__.packaged`），渲染层据此分「装机的 / 开发口的」两种口径。
  process.env.AZIYA_PACKAGED = IS_PACKAGED ? '1' : ''
  // 开发档标记：归一化成一枚递给 preload —— 判据仍只有上面 IS_DEV 一处，这里只是把它传下去；渲染层要它不是为了「显示个角标」，是为了**开发态才恢复未保存改动**（生产档维持现状：丢）
  process.env.AZIYA_DEV = IS_DEV ? '1' : ''
  const cfg = await resolveBackendConfig()

  // 把连接配置写入环境，供 preload 暴露给渲染层
  process.env.ICESY_HTTP_BASE = cfg.httpBase
  process.env.ICESY_WS_URL = cfg.wsUrl
  process.env.ICESY_TOKEN = cfg.token
  process.env.ICESY_AUTO_CONNECT = cfg.autoConnect ? '1' : '0'

  // 真实模式：先尝试读已有的 server-info.json（复用本机已在跑的 server，避免重复拉起）；复用前探活 —— 死记录视为不存在，照常 spawn（否则会注入死端口）
  let existingServer: Awaited<ReturnType<typeof readServerInfo>> = null
  if (cfg.mode === 'real') {
    const info = readServerInfo()
    if (info && (await isServerAlive(info.httpBase))) {
      existingServer = info
    } else if (info) {
      console.log('[launcher] server-info 记录(' + info.httpBase + ')已不可达，不复用，按 realCmd 重新拉起')
    }
    if (existingServer) {
      process.env.ICESY_HTTP_BASE = existingServer.httpBase
      process.env.ICESY_WS_URL = existingServer.wsUrl
      process.env.ICESY_TOKEN = existingServer.token
      cfg.httpBase = existingServer.httpBase
      cfg.wsUrl = existingServer.wsUrl
      cfg.token = existingServer.token
      console.log('[launcher] 复用本机真实 server:', existingServer.httpBase)
    }
  }

  // 启动后端（真实模式且已有 server 运行时跳过 spawn）
  if (!(cfg.mode === 'real' && existingServer)) {
    // ②：打包态 PROJECT_ROOT 落在只读的 app.asar 里 ⇒ 两个数据根必须显式指到可写位置；且两个一起给（只给一个 = runtime-data.ts 那条 warn 点名的半隔离）。开发态不给 writableRoots ⇒ 行为与改前逐字相同
    if (IS_PACKAGED && !cfg.writableRoots) {
      const envData = process.env.AZIYA_DATA_ROOT
      const envPriv = process.env.AZIYA_PRIVATE_ROOT
      if (envData && envPriv) {
        // 装机态也认这两个 env（**两个都给才算**，只给一个就是本仓量过两次的半隔离）：否则打包档永远只能写 `%APPDATA%\aziya`，用户手上那份真工作区（仓库里的 data/ 与 .aziya）读不到 ⇒
        cfg.writableRoots = { dataRoot: path.resolve(envData), privateRoot: path.resolve(envPriv) }
        console.log(`[launcher] 装机态按 env 指定的工作区：data=${cfg.writableRoots.dataRoot} private=${cfg.writableRoots.privateRoot}`)
      } else {
        cfg.writableRoots = defaultWritableRoots(os.homedir(), 'data')
      }
      for (const d of [cfg.writableRoots.dataRoot, cfg.writableRoots.privateRoot]) fs.mkdirSync(d, { recursive: true })
      if (/[^\x00-\x7F]/.test(cfg.writableRoots.dataRoot + cfg.writableRoots.privateRoot + process.resourcesPath)) {
        // 中文/非 ASCII 路径实测会让渲染进程直接崩（Chromium 那一路，2026-10-19 在 <workspace> 下复现）⇒ 应用自己出声，别等人看崩溃日志
        console.warn(`[launcher] ⚠ 当前路径含非 ASCII 字符（安装位置或工作区目录）：实测这样渲染进程会崩溃，请把应用装到纯英文路径、工作区也选纯英文目录。`)
      }
      // 壳自己那一侧也读这两个 env（privateRoot() 那一格）⇒ 只传给子进程不够：装机态壳会去 app.asar 里；找 comfy-runtime.json，永远"没有记录"，退出时整棵 python 树留在盘上（本仓炸过的那个静默形状）
      process.env.AZIYA_DATA_ROOT = cfg.writableRoots.dataRoot
      process.env.AZIYA_PRIVATE_ROOT = cfg.writableRoots.privateRoot
      // 节点包那一格 = **安装目录旁边**（用户要的"和软件在一起，打开就能放包"）；装机档现在装用户级（AppData\Local\Programs\Aziya）⇒ 这一格可写；若有人在向导里把路径改回 Program Files；这里写不进就当场说出来，不等用户丢完包才发现没生效
      const pkgsRoot = process.env.AZIYA_NODE_PACKAGES_ROOT || path.join(path.dirname(app.getPath('exe')), 'node-packages')
      process.env.AZIYA_NODE_PACKAGES_ROOT = pkgsRoot
      try {
        fs.mkdirSync(pkgsRoot, { recursive: true })
        fs.accessSync(pkgsRoot, fs.constants.W_OK)
        console.log(`[launcher] 节点包目录：${pkgsRoot}（可直接往里放包）`)
      } catch (e) {
        console.warn(`[launcher] ⚠ 节点包目录不可写：${pkgsRoot} —— 往里放包需要管理员权限（读还是能的）。${(e as Error).message}`)
      }
      // 规则本体必须在这里出现：写包的人打开的就是这一格。打包时 `extraFiles` 已经摆了一份；但仍然要同步一次 —— 升级会 `RMDir /r $INSTDIR`、用户也可能手删；缺了说明书，闸拦下来的人；连"该按什么写"都没地方读。源头是 resources\node-packages（extraResources 那份，只读）
      const docsSource = path.join(process.resourcesPath, 'node-packages')
      const docs = ensurePackageDocs({
        targetRoot: pkgsRoot,
        sourceRoot: fs.existsSync(path.join(docsSource, 'PACKAGE-CONTRACT.md')) ? docsSource : undefined,
      })
      if (docs.created.length || docs.updated.length || docs.missing.length || docs.error) {
        console.log(`[launcher] 规则文档 → node-packages：${describePackageDocs(docs)}`)
      }
      // 壳只创建外置节点目录，不铺任何旧技能、工作流或节点包；安装后的二次开发统一把新规范包放进 `<安装目录>\node-packages\<包名>\`
    }

    // ⚠ 端口占用预检（自 aziya 壳回灌，2026-10-29 那条）：端口上若已有一个本应用的后端；（另一个实例，或本机上一次没退干净的残留），本进程拉起的后端会**秒退**（server.ts 的；端口自愈认出指纹后走「退出复用」，不强杀）；⚠ 本仓与那一份的口径不同：复用同应用的活后端是**既定行为**（readServerInfo 那条同理）；所以这里只把「端口上站着谁」说出来，不中止启动 —— 中止会打断用户正常开第二个窗口；真正要防的是「连上一台陌生后端」，那一格由 server.ts 的 probePort 指纹判据管
    const occupied = await probeBackendHealth(cfg.httpBase)
    if (occupied) {
      console.log(`[launcher] 端口 ${cfg.httpBase} 上已有一个后端在跑（pid ${occupied.pid}）⇒ 本进程的后端会退出并复用它（不抢也不杀）`)
    }

    backendProc = await startBackendWithRuntime(cfg)
    if (!backendProc) {
      console.error('[launcher] node 运行时未就绪 —— 后端暂不起，走重拉节奏自动重试（下载完成后自愈）')
      scheduleBackendRespawn(cfg)
    } else {
      backendLaunchCfg = cfg
      // 子进程起不来时这一格必须是**一行看得见的日志**，不是主进程异常框（2026-10-19 装机实测：spawn 报 ENOENT 没人接 ⇒ Node 把它抛成未捕获异常 ⇒ Electron 弹「A JavaScript error occurred in the main process」，而界面只是停在启动故障门 —— 框把真原因挡住了）
      backendProc.on('error', (e: Error) => {
        console.error(`[launcher] 后端进程起不来：${e.message}`)
      })
      attachMockLogSink(backendProc, cfg.writableRoots?.dataRoot)
    }
  }

  // 外置包装载协议：放在包根 env 定下来之后 —— 装机档那一格是 `<安装目录>\node-packages`；开发档是仓库同名那一格，两档同一支判据（与 runtime-data 的 NODE_PACKAGES_ROOT 同口径）
  registerPackageProtocol()
  process.env.AZIYA_PACKAGES_URL_BASE = 'aziya-package:/'
  registerSplashProtocol()

  // 真实模式：若没有现成 server，等 stdout 解析端口/令牌，最后 15s 兜底继续。
  if (cfg.mode === 'real' && !existingServer) {
    await new Promise<void>((resolve) => {
      let settled = false
      const done = (r: { httpBase?: string; wsUrl?: string; token?: string }) => {
        if (settled) return
        settled = true
        if (r.httpBase) process.env.ICESY_HTTP_BASE = r.httpBase
        if (r.wsUrl) process.env.ICESY_WS_URL = r.wsUrl
        if (r.token) process.env.ICESY_TOKEN = r.token
        resolve()
      }
      if (backendProc) attachRealParser(backendProc, cfg, done)
      setTimeout(() => done({}), 15000) // 兜底：15s 未解析也继续（用默认值）
    })
  }

  // 等待后端就绪
  const healthUrl = `${cfg.httpBase.replace(/\/+$/, '')}/api/sessions/new`
  try {
    await waitForServer(healthUrl, 25000)
  } catch (e) {
    console.error('[launcher] 后端未在预期时间内就绪:', (e as Error).message)
  }

  // ⚠ 身份核对（自 aziya 壳回灌，2026-10-29 那条）：waitForServer 只判「有没有 HTTP 响应」⇒ 端口上；别人的后端也能让它过。/api/health 的响应里带 pid ⇒ 说得清端口上站着的是不是本次拉起的那个；⚠ 本仓不因此中止启动（口径与壳那份不同）：复用同应用已有后端是既定行为，见上面那条端口预检；这一格只把身份读数说出来 —— 真出现「陌生后端」时 server.ts 的 probePort 指纹判据会拒绝复用并报错退出
  if (backendProc) {
    const health = await probeBackendHealth(cfg.httpBase)
    const verdict = backendIdentityVerdict(health, backendProc.pid)
    if (!verdict.ok) {
      console.warn(`[launcher] 后端身份核对：${verdict.msg}（本仓按「复用已有后端」的既定口径继续）`)
    } else {
      console.log(`[launcher] 后端身份已核对：${verdict.msg}`)
    }
  }

  // 开发态：后端源码看守。改后端代码 ⇒ 换后端进程，**渲染层不重启**（界面不闪、；未保存的改动不丢）。生产档与 real 模式都不开（那一档的后端不是我们 spawn 的）
  if (IS_DEV && !IS_PACKAGED && cfg.mode === 'mock' && backendProc) {
    devBackendWatcher = createBackendWatcher({
      root: PROJECT_ROOT,
      onChange: (changed) => {
        console.log(`[dev-watch] 后端源码变了：${changed.join('、')}`)
        void restartBackendForDev(cfg, changed.join('、'))
      },
    })
    console.log(`[dev-watch] 后端源码看守已开（盯 ${devBackendWatcher.fileCount()} 个文件；改后端代码自动换后端，渲染层不重启）`)
  }

  // （实证：接管分流 13:37 提交、dist 停在 13:09，用户消息被旧界面静默吞掉且无告警）；只在生产模式检测（dev 走 vite 永远最新）；结论经 env → preload 透传渲染层挂横幅；装机态再排除一档：那一档 dist 在 app.asar 里、源码根本不在盘上 ⇒ 比出来的"陈旧"是假话
  if (!IS_DEV && !IS_PACKAGED) {
    try {
      const v = checkDistFreshness(PROJECT_ROOT)
      if (v.stale) {
        process.env.OPENAZIYA_DIST_STALE = '1'
        console.warn(`[launcher] dist 构建产物落后于源码（builtAt=${new Date(v.builtAtMs).toISOString()}），新于构建的源文件如：${v.offenders.join('、')}`)
        console.warn('[launcher] 桌面壳界面可能缺最新功能 —— 请运行 npm run build 后重启应用')
      } else {
        process.env.OPENAZIYA_DIST_STALE = '0'
      }
    } catch (e) {
      // 检测自身失败不拦启动：宁可漏报横幅，不可把壳变成起不来
      console.warn('[launcher] dist 新鲜度检测失败（跳过）:', (e as Error).message)
      process.env.OPENAZIYA_DIST_STALE = '0'
    }
  }

  // 语音输入要麦克风：Electron 没装 handler 时 media 请求默认可被拒；只放行**我们自己的页面来源**（装机态 file:// 的 dist、dev 的 localhost:33333）；其余权限与第三方页面（内嵌浏览器里的外站）一律拒 —— 不给别人开麦
  try {
    // dev 档的「我们自己的页面」= devUrl() 那个基址（端口可能不是缺省那颗，见 DEV_WEB_ORIGIN 头注）
    const ownPage = (url: string): boolean => {
      if (url.startsWith('file://')) return true
      if (!IS_DEV) return false
      return url === DEV_WEB_ORIGIN || url.startsWith(DEV_WEB_ORIGIN + '/')
    }
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      callback(permission === 'media' && ownPage(String(wc?.getURL?.() || '')))
    })
    session.defaultSession.setPermissionCheckHandler((wc, permission, _origin) => (
      permission === 'media' && ownPage(String(wc?.getURL?.() || ''))
    ))
  } catch (e) {
    console.warn('[launcher] 麦克风权限处理装不上:', (e as Error).message)
  }

  createWindow()
  setupTray()

  // 壳内浏览器宿主：领后端排来的 CDP 帧，交给 webContents.debugger 执行；开关有两档，**都缺省关**：设置文档里那一格（`POST /api/settings {"shellBrowser":"1"}`）；或环境变量（开发/调试态）。读设置失败**按不开处理** —— 拿"读不到"冒充"用户没开"是假绿；说明：这一格今天**还没有设置屏**（渲染层对 /api/settings 零消费者），故只能走上面两条路
  let shellFlag = process.env.AZIYA_SHELL_BROWSER === '1'
  backendCfg = { httpBase: cfg.httpBase, token: cfg.token }
  if (!shellFlag) {
    try {
      const ctl = new AbortController()
      const t = setTimeout(() => ctl.abort(), 3000)
      const r = await fetch(cfg.httpBase + '/api/user-settings', {
        headers: { authorization: 'Bearer ' + cfg.token },
        signal: ctl.signal,
      })
      clearTimeout(t)
      const doc = r.ok ? (await r.json() as Record<string, unknown>) : {}
      shellFlag = isShellBrowserOn(doc[SHELL_BROWSER_SETTING_KEY])
    } catch (e) {
      console.warn(`[launcher] 读 shellBrowser 设置失败，按"没开"处理（宿主照常启动）：${String((e as Error)?.message || e)}`)
    }
  }
  if (shellFlag) console.log('[launcher] 设置里开了壳内浏览器（shellBrowser=1）')
  // 之前它挂在 shellBrowser 这个设置后面，而那一格没有设置屏 ⇒ 新机器上宿主永远不跑；Agent 的 browser_open(where=shell) 只能等 12s 桥超时。领帧循环本身不上屏、不建页：真正的窗口只在有人真要开一页时才由宿主 ensureFirstPage 打开（见 shell-browser.ts）
  startShellBrowserHost({
    httpBase: cfg.httpBase,
    token: cfg.token,
    getWindow: () => mainWindow,
  })
  console.log(`[launcher] 壳内浏览器宿主已启动（Agent 可随时驱动${shellFlag ? '；设置里也开着' : ''}）`)
  // 壳浏览器的 partition 已建立 —— 装 .aziya/extensions/ 下的插件（Browser extension 等）；失败只 warn 不阻断（MV3 service_worker Electron 不支持，页面内增强层照常注入）
  void loadShellBrowserExtensions().catch((e) => {
    console.warn(`[launcher] 壳内浏览器扩展装载失败（不阻断）: ${String((e as Error)?.message || e)}`)
  })
}

/* 2026-09-25: ComfyUI 兜底回收 —— 读 data/comfy-runtime.json（与 mock 侧同一记录文件）；为什么壳也要收：Windows 下 mock 被 TerminateProcess 时其 exit/SIGINT 处理器**不执行；（comfy-runtime 的 registerComfyExitCleanup 兜不住），故 Electron 必须自己再收一道；归属铁律：只回收 startedBy==='aziya' 且未开启 keepRunning 的实例（外部实例绝不触碰） */
/* 命令行指纹：pid 活着 ≠ 那个进程还是我们拉起的 ComfyUI（Windows 会复用 pid，重启后必然）；判据与 src/mock/comfy-runtime.ts 的 recordMatchesCommandLine 一致，但**不 import 过来**：mock 侧模块被 electron 主进程打包会把整条 mock 依赖拖进产物，宁可重复这几十行；查不到/超时/异常一律「不认」—— 宁可留孤儿进程，不可杀掉用户别的程序 */
function comfyRecordIsOurs(rec: { pid?: number; python?: string; root?: string }): boolean {
  if (typeof rec.pid !== 'number' || rec.pid <= 0 || !rec.python || !rec.root) return false
  const norm = (s: string) => String(s || '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '')
  let cmd = ''
  try {
    cmd = String(execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${Math.trunc(rec.pid)}").CommandLine`,
    ], { encoding: 'utf8', timeout: 2500, windowsHide: true }) || '').trim()
  } catch (e) {
    // 查不清命令行 = 按「非本应用进程」处理（绝不误杀），但要说出来而不是装作查过
    console.warn(`[main] 查询 pid=${rec.pid} 命令行失败（按非本应用进程处理）:`, e instanceof Error ? e.message : e)
    return false
  }
  if (!cmd) return false
  const hay = norm(cmd)
  return hay.includes(norm(rec.python!)) && hay.includes(`${norm(rec.root!)}/main.py`)
}

/** 结束整棵进程树（单 pid 的 TerminateProcess 会留下 python 的子进程，显存不释放） */
// 树杀收编到唯一一处：`src/lib/kill-tree.ts`。这一层只留名字与前缀；免得"这边树杀了、那边还在单杀父进程"那种两份各改一半的病再长回来；⚠ 返回值是**结论**（树杀成了没、成没成落在单杀上）—— 开发态热重启要据此说话；不能只当副作用函数用（"调用过 taskkill" ≠ "这棵树真的停了"）
function killTreeWin(pid: number) {
  return killProcessTree(pid, 'main')
}

/* 隐私根 —— 与后端 `PRIVATE_ROOT` 必须同点。起两侧共吃 `user-layout.ts:homeWorkspace()`；这一枚叶子，不再各推一遍（此前壳去 data/ 找 pid 记录 ⇒ 退出时整棵 python 树留在盘上；且两条路径都静默成功）。跨进程同点断言在 `comfy-runtime-ownership.test.ts`；运行时真值只认 `GET /api/env`。壳仍不 import runtime-data（不把 mock 依赖拖进 main.cjs） */
function privateRoot(): string {
  // 装机态仍 = 用户主目录 ~/.aziya（原版语义不变）。env 覆盖口优先。
  return process.env.AZIYA_PRIVATE_ROOT
    ? path.resolve(process.env.AZIYA_PRIVATE_ROOT)
    : IS_PACKAGED
      ? homeWorkspace(os.homedir())
      : path.join(PROJECT_ROOT, 'data')
}

function cleanupComfy() {
  try {
    const recPath = settingsFile(privateRoot(), 'comfy-runtime.json')
    const rec = JSON.parse(fs.readFileSync(recPath, 'utf8')) as { pid?: number; startedBy?: string; python?: string; root?: string }
    if (!rec || rec.startedBy !== 'aziya' || typeof rec.pid !== 'number' || rec.pid <= 0) return
    // keepRunning 开关（设置页可改）：默认 false = 壳退出即关，释放显存
    let keep = false
    try {
      const s = JSON.parse(fs.readFileSync(settingsFile(privateRoot(), 'comfy-settings.json'), 'utf8')) as { keepRunning?: boolean }
      keep = s?.keepRunning === true
    } catch (e) {
      // 无设置文件 = 默认不保留（预期）；读得动但解析/权限坏了必须点名，不能和「没设过」混为一谈
      if ((e as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
        console.warn('[main] 读 comfy-settings 失败（按默认不保留处理）:', e instanceof Error ? e.message : e)
      }
    }
    if (keep) return
    if (!comfyRecordIsOurs(rec)) {
      // 号还活着但那不是我们的 ComfyUI（或查不清）→ 记录作废，绝不杀
      try { fs.unlinkSync(recPath) } catch (e) {
        console.warn(`[main] 作废 ComfyUI 收养记录失败（${recPath}）:`, e instanceof Error ? e.message : e)
      }
      return
    }
    killTreeWin(rec.pid)
    try {
      fs.unlinkSync(recPath) // 记录作废，避免下次误收养
    } catch (e) {
      // 清理失败无害（pid 不存在时会被 adopt 清掉），但留一行可见的交代
      console.warn('[main] ComfyUI 收养记录清理失败:', e instanceof Error ? e.message : e)
    }
  } catch (e) {
    console.warn('[main] ComfyUI 收养记录读取失败（无记录=无需回收）:', e instanceof Error ? e.message : e)
  }
}

function cleanup() {
  if (devBackendWatcher) {
    try { devBackendWatcher.stop() } catch { /* ignore */ }
    devBackendWatcher = null
  }
  if (backendRespawnTimer != null) clearTimeout(backendRespawnTimer)
  backendRespawnTimer = null
  if (backendProc && !backendProc.killed) {
    backendProcToIgnore = backendProc
    try {
      backendProc.kill('SIGTERM')
    } catch {
      /* ignore */
    }
  }
  cleanupComfy()
  // 单节点执行委托：退出时回收仍在跑的受控进程
  try { nodeDelegateHost?.dispose() } catch { /* ignore */ }
  nodeDelegateHost = null
  // 整图执行委托：退出时回收仍在跑的受控进程
  try { graphDelegateHost?.dispose() } catch { /* ignore */ }
  graphDelegateHost = null
}

// 窗口控制（自定义标题栏的 min/max/close 按钮）；若仍写死 mainWindow，点设置窗的关闭会把主窗关掉）。取不到 sender 才退回主窗
const senderWindow = (e: { sender: Electron.WebContents }): BrowserWindow | null =>
  BrowserWindow.fromWebContents(e.sender) || mainWindow
ipcMain.handle('win:minimize', (e) => {
  senderWindow(e)?.minimize()
})
ipcMain.handle('win:toggle-max', (e) => {
  const w = senderWindow(e)
  if (!w) return
  if (w.isMaximized()) w.unmaximize()
  else w.maximize()
})
ipcMain.handle('win:is-maximized', (e) => {
  return !!senderWindow(e)?.isMaximized()
})
// 小启动窗 → 正常主窗：真实启动完成（或致命报错）后由渲染层发来；最大化过就不强行还原
ipcMain.handle('boot:finish', (e) => {
  const w = senderWindow(e)
  if (!w || w.isDestroyed() || w.isMaximized()) return { ok: true, expanded: false }
  const [cw, ch] = w.getSize()
  // 主窗尺寸按窗口所在屏的可用工作区夹取：桌面足够大时仍是 1180×800；平板/手机屏不再被 900×600 或 1180×800 顶出屏幕
  const plan = planWindow('normal', screen.getDisplayMatching(w.getBounds()).workArea)
  w.setMinimumSize(plan.minWidth, plan.minHeight)
  if (cw >= plan.width && ch >= plan.height) return { ok: true, expanded: false }
  // 立即切回正常尺寸：不带 animate（用户 2026-12-24：过渡很奇怪，直接变成正常页面）
  w.setSize(plan.width, plan.height)
  w.center()
  return { ok: true, expanded: true }
})
ipcMain.handle('win:close', (e) => {
  // 交给窗口自己的 close 事件：主窗默认最小化到托盘；设置窗/浏览器窗是 hide（各自 on('close') 里判）
  senderWindow(e)?.close()
})
// 三个老通道名保留 —— 渲染层调用点、preload 白名单、外部脚本都不用改。
ipcMain.handle('settings:open-window', () => { showSettingsWindow(); return { ok: true } })
ipcMain.handle('settings:close-window', () => { closeAuxWindow(); return { ok: true } })
ipcMain.handle('vaults:open-window', () => { showVaultsWindow(); return { ok: true } })
ipcMain.handle('vaults:close-window', () => { closeAuxWindow(); return { ok: true } })
ipcMain.handle('logs:open-window', () => { showLogsWindow(); return { ok: true } })

// 2026-12-14 开发者工具面（用户拍板全开）：包作者/Agent 的截屏口 —— 窄面只读、无参数、只拍主窗；装机态渲染层拍不了自己的合成帧（capturePage 只在主进程可用），Agent 走 shell_ui_screenshot 一条命令拿到 PNG，不用裸连 CDP
ipcMain.handle('shell:capture-page', async () => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) return { ok: false, error: '没有可截的窗口（壳可能还在启动）' }
  try {
    const image = await win.webContents.capturePage()
    const size = image.getSize()
    return { ok: true, w: size.width, h: size.height, dataUrl: image.toDataURL() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
})

/* 库位跨窗广播（2026-11-11）：辅助窗里切了库 ⇒ 主窗那一格也得跟着翻；从前切库只改**本窗**的内存 + localStorage ⇒ 回到主窗仍是上一枚库（用户看着像"切了没生效"）；这一条只做转发：来源窗自己已经翻过了，不回发（回发 = 两扇窗来回甩，永不停） */
ipcMain.on('kb-vault:changed', (e, id: unknown) => {
  const v = String(id || '')
  if (!v) return
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.webContents.id === e.sender.id || w.isDestroyed()) continue
    try { w.webContents.send('kb-vault:changed', v) } catch { /* 目标窗已在关闭流程 */ }
  }
})

/** 关掉辅助窗：销毁（下次点开重新装配，与 2026-11-07「点了才创建、关了直接销毁」同一口径）。 */
function closeAuxWindow(): void {
  if (auxWindow && !auxWindow.isDestroyed()) auxWindow.close()
}

// ── 日志中心：跨窗汇聚的唯一存档 ────────────────────────────────────；「日志」窗要汇总**整个应用壳**的提示，而主窗/设置窗/AI 浏览器窗是几个渲染进程；内存里的日志流互不可见 ⇒ 每条日志 append 到这里（带来源窗 id），存最近 500 条；再广播给**除来源外**的所有窗 —— 来源窗自己已经画过了，排除掉即天然不重复；500 这一档与渲染层 `executionLogs` 那条封顶逐字相同：两边各定一个数，早晚会有一边先漂
const LOG_CENTER_CAP = 500
const logCenterBuf: Array<Record<string, unknown>> = []
function pushLogCenter(entry: Record<string, unknown>, originId?: number): void {
  if (!entry || typeof entry !== 'object') return
  const item = { ...entry, ...(originId === undefined ? {} : { origin: originId }) }
  logCenterBuf.push(item)
  if (logCenterBuf.length > LOG_CENTER_CAP) logCenterBuf.splice(0, logCenterBuf.length - LOG_CENTER_CAP)
  // 2026-12-04 统一标准：广播含发送窗（__echo=true）—— 以前排除发送窗，包 Board 直推 logCenter 的行（wq-blueprint 拉取日志等）同窗永远看不见；渲染层靠 _uid 认出自己 addExecutionLog 发的那条不重灌，__echo 且无 _uid 的就是 Board 直推，同窗第一次进屏
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue
    try { w.webContents.send('log-center:append', originId !== undefined && w.webContents.id === originId ? { ...item, __echo: true } : item) } catch { /* 目标窗已在关闭流程 */ }
  }
}
ipcMain.on('log-center:append', (e, entry: Record<string, unknown>) => pushLogCenter(entry, e.sender.id))
ipcMain.handle('log-center:dump', () => logCenterBuf)
// 从前清空只清**渲染进程自己**那份内存，主进程这份存档原封不动 ⇒ 重开一扇日志窗时；`log-center:dump` 把旧存档回放出来 ⇒ 用户看着像"清空这一下是假动作"；这一条要做三件事：① 存档清掉；② 广播给**除来源外**的所有窗（来源窗自己已经清了）；③ 回一句 ok，让调用方知道这条通道是通的
ipcMain.handle('log-center:clear', (e) => {
  logCenterBuf.length = 0
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.webContents.id === e.sender.id || w.isDestroyed()) continue
    try { w.webContents.send('log-center:clear') } catch { /* 目标窗已在关闭流程 */ }
  }
  return { ok: true }
})

// 开 = 装配 + 上屏，并且**顺手把领帧循环带起来**：那条开机开关的原意是；「我没要的时候别在我应用界面上盖一块网页」，不是「我点了窗也不给用」；所以这里不以开关为准 —— 用户亲手点开这扇窗就是点名要用壳内浏览器
ipcMain.handle('shell-browser:open-window', (_e, p?: { url?: string }) => {
  const w = showShellBrowserWindow(typeof p?.url === 'string' ? p.url : '')
  adoptGuests(w)
  if (!isShellBrowserHostRunning() && backendCfg) {
    startShellBrowserHost({
      httpBase: backendCfg.httpBase,
      token: backendCfg.token,
      getWindow: () => mainWindow,
    })
    console.log('[launcher] 独立浏览器窗被点开 ⇒ 壳内宿主随它起来（此前那道开关是关的）')
  }
  return { ok: true, hadHost: isShellBrowserHostRunning() }
})
ipcMain.handle('shell-browser:close-window', () => {
  hideShellBrowserWindow()
  return { ok: true }
})
// P1-11 飞书桥：主进程持有凭据/调官方 API；包只经 ctx.integrations.lark 拿业务数据
ipcMain.handle('shell-lark:status', () => larkStatus())
ipcMain.handle('shell-lark:authorize', (_e, p?: { scope?: string }) => larkAuthorize(p?.scope === 'contacts' ? 'contacts' : 'docs'))
ipcMain.handle('shell-lark:list-docs', (_e, p?: { query?: string; limit?: number }) => larkListDocs(p))
ipcMain.handle('shell-lark:list-contacts', (_e, p?: { query?: string; limit?: number }) => larkListContacts(p))
ipcMain.handle('shell-lark:fetch-doc', (_e, p?: { id?: string }) => larkFetchDoc(String(p?.id || '')))
// B3 预览送对话：AI 浏览器窗里「发送到对话」的元素拾取结果 → 主窗（包经 ctx.preview.onElementPick 订阅）
ipcMain.on('shell-browser:report-pick', (_e, p?: Record<string, unknown>) => {
  if (!p || typeof p !== 'object' || p.cancelled === true || !p.selector) return
  try { mainWindow?.webContents?.send('shell-browser:element-pick', p) } catch { /* 主窗关闭中 */ }
})
ipcMain.handle('shell-extensions:list', () => listShellBrowserExtensions())
ipcMain.handle('shell-extensions:enable', (_e, dir: string) => enableShellBrowserExtension(String(dir || '')))
ipcMain.handle('shell-extensions:disable', (_e, p?: { dir?: string; removeDir?: boolean }) =>
  disableShellBrowserExtension(String(p?.dir || ''), !!p?.removeDir))
ipcMain.handle('shell-browser:start-url', () => {
  return { ok: true, url: takeShellBrowserStartUrl(), hasWindow: !!getShellBrowserWindow() }
})

// 页面里的 target=_blank / window.open：不另开一颗系统原生窗，改成 AI 浏览器里的新标签；为什么必须接：B 站搜结果点视频就是新窗口打开；Electron 缺省会造一颗没有地址栏的原生窗
app.on('web-contents-created', (_e, wc) => {
  try {
    const shellSes = session.fromPartition(SHELL_BROWSER_PARTITION)
    if (wc.session !== shellSes) return
    wc.setWindowOpenHandler(({ url }) => {
      const w = getShellBrowserWindow()
      if (w && !w.isDestroyed() && !w.webContents.isDestroyed() && /^https?:\/\//i.test(url)) {
        w.webContents.send('shell-browser:open-tab', { url })
      }
      return { action: 'deny' }
    })
    // B3 预览 console 送对话：AI 浏览器页面 console → 主窗（包经 ctx.preview.onConsole 订阅）
    try {
      const sendConsole = (raw: { level?: unknown; message?: unknown; text?: unknown; line?: unknown; sourceId?: unknown; url?: unknown }) => {
        if (!mainWindow || mainWindow.isDestroyed?.()) return
        mainWindow.webContents.send('shell-browser:console', {
          level: raw.level, message: String(raw.message ?? raw.text ?? '').slice(0, 4000),
          line: Number(raw.line) || 0, sourceId: String(raw.sourceId || ''), url: String(raw.url || ''),
        })
      }
      wc.on('console-message', (...args: unknown[]) => {
        const ev = args[1] as { level?: unknown; message?: unknown; lineNumber?: unknown; sourceId?: unknown } | undefined
        // Electron 新版回调是 (event, details)；旧版是 (event, level, message, line, sourceId)
        if (ev && typeof ev === 'object' && !Array.isArray(ev)) {
          const levelNum = Number(ev.level)
          const level = String(ev.level ?? '') || (Number.isFinite(levelNum) ? ['verbose', 'info', 'warning', 'error'][Math.max(0, Math.min(3, levelNum))] : 'info')
          sendConsole({ level, message: ev.message, line: ev.lineNumber, sourceId: ev.sourceId })
        } else {
          const levelNum = Number(args[1])
          const level = ['verbose', 'info', 'warning', 'error'][Math.max(0, Math.min(3, Number.isFinite(levelNum) ? levelNum : 1))] || 'info'
          sendConsole({ level, message: args[2], line: args[3], sourceId: args[4] })
        }
      })
    } catch { /* 老 Electron 无 console-message 事件时保持可用（仅无 console 送对话） */ }
  } catch (e) {
    console.warn(`[launcher] 新窗口拦截没挂上（这一颗将按 Electron 缺省行为开窗）：${String((e as Error)?.message || e)}`)
  }
})

// partition 本来就是 persist:，cookie/localStorage 跨重启留着；这一组口只把；「这一站登没登录 / 怎么退出」摆到界面上。**cookie 值不出主进程**（只回名字与条数）；因为这条 IPC 的消费方是渲染层，凭据细节没有必要过去
ipcMain.handle('shell-browser:site-state', async (_e, p?: { url?: string }) => {
  try {
    const url = String(p?.url || '')
    if (!/^https?:\/\//i.test(url)) return { ok: true, supported: false, cookies: 0, names: [] as string[], domains: [] as string[] }
    const ses = session.fromPartition(SHELL_BROWSER_PARTITION)
    const all = await ses.cookies.get({ url })
    const nowSec = Date.now() / 1000
    const live = all.filter((c) => !c.expirationDate || c.expirationDate > nowSec)
    return {
      ok: true,
      supported: true,
      cookies: live.length,
      names: live.map((c) => String(c.name || '')).filter(Boolean).slice(0, 20),
      domains: [...new Set(live.map((c) => String(c.domain || '')).filter(Boolean))],
    }
  } catch (e) {
    return { ok: false, supported: false, cookies: 0, names: [] as string[], domains: [] as string[], error: String((e as Error)?.message || e) }
  }
})
ipcMain.handle('shell-browser:clear-site', async (_e, p?: { url?: string }) => {
  try {
    const url = String(p?.url || '')
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: '当前页不是 http(s) 站点，没有可退出的登录态' }
    const ses = session.fromPartition(SHELL_BROWSER_PARTITION)
    const all = await ses.cookies.get({ url })
    let removed = 0
    for (const c of all) {
      const host = String(c.domain || '').replace(/^\./, '')
      const scheme = c.secure ? 'https' : 'http'
      const u = `${scheme}://${host}${String(c.path || '/')}`
      try { await ses.cookies.remove(u, String(c.name || '')); removed++ } catch { /* 单条删不掉不拦整批 */ }
    }
    try { await ses.clearStorageData({ origin: new URL(url).origin, storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] }) } catch { /* 有的站点没有这些库 */ }
    return { ok: true, removed }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) }
  }
})
ipcMain.handle('shell-browser:clear-login', async () => {
  try {
    const ses = session.fromPartition(SHELL_BROWSER_PARTITION)
    await ses.clearStorageData()
    try { await ses.clearAuthCache() } catch { /* 没有 HTTP 认证缓存不算失败 */ }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) }
  }
})

// ── 单节点执行委托（第一条窄路径）：画布点名节点（合并）→ IPC node-delegate:run → 主进程 → utilityProcess 受控进程 → 结果回传 ──
// fork 只在收到渲染层第一次请求时发生（此时 app 必然已 ready；模块顶层直接 fork 会静默失败）；受控进程脚本同目录 delegate-worker.cjs
let nodeDelegateHost: NodeDelegateHost | null = null
function ensureNodeDelegateHost(): NodeDelegateHost {
  if (nodeDelegateHost) return nodeDelegateHost
  const workerPath = path.join(__dirname, 'delegate-worker.cjs')
  nodeDelegateHost = createNodeDelegateHost({
    fork: () => {
      const child = utilityProcess.fork(workerPath, [], { serviceName: 'aziya-node-delegate' })
      return {
        postMessage: (message: unknown) => { child.postMessage(message) },
        kill: () => { try { child.kill() } catch { /* 已经退出 */ } },
        onMessage: (cb) => { child.on('message', (message: unknown) => cb(message)) },
        onExit: (cb) => { child.on('exit', (code: number) => cb(code)) },
      }
    },
    allowedNodeType: NODE_DELEGATE_TARGET_TYPE,
    timeoutMs: Number(process.env.AZIYA_NODE_DELEGATE_TIMEOUT_MS) || 30000,
    cancelGraceMs: Number(process.env.AZIYA_NODE_DELEGATE_CANCEL_GRACE_MS) || 300,
    log: (msg) => console.log(msg),
  })
  return nodeDelegateHost
}
ipcMain.handle(NODE_DELEGATE_IPC.run, async (_e, req: unknown) => {
  try {
    return await ensureNodeDelegateHost().run(req)
  } catch (err) {
    return { ok: false, logs: [], error: { name: 'Error', message: `[node-delegate] 主进程处理失败: ${err instanceof Error ? err.message : String(err)}` } }
  }
})
ipcMain.on(NODE_DELEGATE_IPC.cancel, (_e, payload: unknown) => {
  const runId = payload && typeof payload === 'object' ? (payload as { runId?: unknown }).runId : undefined
  try { ensureNodeDelegateHost().cancel(runId) } catch { /* app 退出途中忽略 */ }
})

// ── 整图执行委托（A03）：画布整图 → IPC graph-delegate:run → 主进程 → utilityProcess 受控进程跑 executeGraph → 结果回传 ──
let graphDelegateHost: GraphDelegateHost | null = null
function ensureGraphDelegateHost(): GraphDelegateHost {
  if (graphDelegateHost) return graphDelegateHost
  const workerPath = path.join(__dirname, 'graph-delegate-worker.cjs')
  graphDelegateHost = createGraphDelegateHost({
    fork: () => {
      const child = utilityProcess.fork(workerPath, [], { serviceName: 'aziya-graph-delegate' })
      return {
        postMessage: (message: unknown) => { child.postMessage(message) },
        kill: () => { try { child.kill() } catch { /* 已经退出 */ } },
        onMessage: (cb) => { child.on('message', (message: unknown) => cb(message)) },
        onExit: (cb) => { child.on('exit', (code: number) => cb(code)) },
      }
    },
    timeoutMs: Number(process.env.AZIYA_GRAPH_DELEGATE_TIMEOUT_MS) || 120000,
    cancelGraceMs: Number(process.env.AZIYA_GRAPH_DELEGATE_CANCEL_GRACE_MS) || 300,
    // A05：复用正常结束的受控进程，让进程内 cook 缓存跨 run 生效（取消/超时/崩溃仍回收）
    keepAlive: true,
    // B05：受控进程运行中的进度帧（节点开跑 / 显式进度）实时推给渲染层
    onProgress: (runId, frame) => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      try { mainWindow.webContents.send(GRAPH_DELEGATE_IPC.progress, { runId, frame }) } catch { /* 窗已在关闭流程 */ }
    },
    log: (msg) => console.log(msg),
  })
  return graphDelegateHost
}
ipcMain.handle(GRAPH_DELEGATE_IPC.run, async (_e, req: unknown) => {
  try {
    return await ensureGraphDelegateHost().run(req)
  } catch (err) {
    return { ok: false, error: { name: 'Error', message: `[graph-delegate] 主进程处理失败: ${err instanceof Error ? err.message : String(err)}` } }
  }
})
ipcMain.on(GRAPH_DELEGATE_IPC.cancel, (_e, payload: unknown) => {
  const runId = payload && typeof payload === 'object' ? (payload as { runId?: unknown }).runId : undefined
  try { ensureGraphDelegateHost().cancel(runId) } catch { /* app 退出途中忽略 */ }
})

// 下载：真实浏览器点「下载」不该静默消失。Electron 缺省落到系统下载目录；这里只把进度与结局转给那扇窗（界面上给一条读数），不替用户改路径；⚠ 必须等 app ready 才能拿 session（2026-10-25 实测：提前拿会抛 "Session can only be received when app is ready"）
void app.whenReady().then(() => {
try {
  session.fromPartition(SHELL_BROWSER_PARTITION).on('will-download', (_e, item) => {
    const send = (state: string) => {
      const w = getShellBrowserWindow()
      if (!w || w.isDestroyed() || w.webContents.isDestroyed()) return
      w.webContents.send('shell-browser:download', {
        state,
        filename: item.getFilename(),
        received: item.getReceivedBytes(),
        total: item.getTotalBytes(),
        path: item.getSavePath(),
      })
    }
    send('started')
    item.on('updated', (_ev, state) => send(state === 'interrupted' ? 'interrupted' : 'progress'))
    item.on('done', (_ev, state) => send(state))
  })
} catch (e) {
  console.warn(`[launcher] 浏览器下载钩子没挂上（下载仍会落系统目录，只是界面没有读数）：${String((e as Error)?.message || e)}`)
}
})
// 皮肤报上来 ⇒ ① 原生明暗（`nativeTheme`）② 那条自绘标题带的颜色（`titleBarOverlay`）；两个色都是渲染层**现读 CSS 变量**得来的，主进程只转达，不另存一份色表（色表真相源在 CSS）
ipcMain.handle('win:set-theme', (_e, p?: { mode?: string; bg?: string; fg?: string; h?: string }) => {
  nativeTheme.themeSource = p?.mode === 'dark' ? 'dark' : 'light'
  // 两颗 popout 的三颗钮已改成自绘（与主窗同一套），系统 overlay 不再开启 ——；所以这里只剩「原生对话框/滚动条跟随明暗」这一件事。bg/fg/h 仍由渲染层报上来，留给将来需要时用
  void _e
  void p
  return { ok: true }
})

// 软件更新 —— 转发 sys-updater.ts（双轨：装机态 electron-updater / 源码态 git 快进）；渲染侧只读结果对象, 进度/事件流不做 (手动点击场景足够)
ipcMain.handle('updater:check', async () => {
  try {
    return await checkForUpdates()
  } catch (e) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, error: (e as Error).message || String(e) }
  }
})
ipcMain.handle('updater:update', async () => {
  try {
    return await applyUpdate((p) => {
      // 下载进度实时推给主窗横幅（「下载中 45%（1.2MB/s）」——慢网络下「处理中…」被当成卡死，2026-12-14 虚拟机实测教训）
      if (mainWindow && !mainWindow.isDestroyed()) {
        try { mainWindow.webContents.send('updater:progress', p) } catch { /* 窗已在关闭流程 */ }
      }
    })
  } catch (e) {
    return { ok: false, available: false, localCommits: null, remoteCommits: null, remoteSha: null, updated: false, error: (e as Error).message || String(e) }
  }
})
// 开机更新横幅的「更新并重启」用：- 装机态：quitAndInstall 安装已下载的安装包并重启（electron-updater 负责）；- 源码态：relaunch 自身再退出。先起新实例会撞单实例锁 —— 延迟到退出前一刻 spawn
ipcMain.handle('updater:relaunch', async () => {
  if (await quitAndInstall()) return { ok: true, installed: true }
  app.relaunch()
  setTimeout(() => app.exit(0), 300)
  return { ok: true, installed: false }
})
// Agent 自动化重启：装机档拉启动器（顶掉旧实例 + 等就绪）；源码档 relaunch 自身。
ipcMain.handle('shell:restart', async () => {
  const launcher = path.join(path.dirname(process.execPath), 'node-packages', 'aziya-agent-launch.cmd')
  if (IS_PACKAGED && fs.existsSync(launcher)) {
    // 握手修复：以启动器 status 读数替代固定等待，判据全在 shell-restart-handshake（避免 ready 短路不拉新实例）
    const launcherPs1 = path.join(path.dirname(process.execPath), 'node-packages', 'aziya-agent-launch.ps1')
    const probe = (): ReturnType<typeof parseLauncherStatus> => {
      if (!fs.existsSync(launcherPs1)) return null
      try {
        const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcherPs1, 'status'], { encoding: 'utf8', timeout: 4000, windowsHide: true })
        return parseLauncherStatus(out)
      } catch { return null }
    }
    if (decideRestartAction(probe(), 'before-stop', 0, 8000) === 'stop') {
      try {
        backendProcToIgnore = backendProc   // 我们主动杀的，别触发死亡重拉
        backendProc?.kill()
      } catch { /* 后端已死无所谓 */ }
      // 轮询 status 取代固定等待：占着就等、空了立即拉、超时也拉（总比进程归零强）
      const began = Date.now()
      for (;;) {
        const action = decideRestartAction(probe(), 'after-stop', Date.now() - began, 8000)
        if (action !== 'wait') break
        await new Promise((r) => setTimeout(r, 300))
      }
    }
    // 经 powershell 而非 cmd：node 对含空格参数自动加引号会撞 cmd /s 规则静默炸；ps1 路径用单引号，双引号只包整条 -Command
    if (fs.existsSync(launcherPs1)) {
      spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& '${launcherPs1}' start`], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } else {
      spawn('cmd.exe', ['/d', '/s', '/c', `call "${launcher}" start`], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    }
    setTimeout(() => app.exit(0), 300)
    return { ok: true, installed: true }
  }
  app.relaunch()
  setTimeout(() => app.exit(0), 300)
  return { ok: true, installed: false }
})

// 只读 Git 已改走后端会话 cwd 围栏（/api/agent/git-status|git-log，routes-agent-state.ts）；main 侧不再经手
// 开机自查的**判据只在这一处**（decideStartupNotice）：渲染层只拿 {show, ahead} 画横幅；不在界面上抄第二份「什么时候该提示」——非 git/离线/本地领先/量不到 ⇒ show:false，安静
ipcMain.handle('updater:startup-notice', async () => {
  try {
    return decideStartupNotice(await checkForUpdates())
  } catch {
    return { show: false, ahead: null }
  }
})
// 关注作者社媒链 (关于页「关注作者」): 交系统默认浏览器打开, 不在应用壳内开窗；等协议递给出系统 shell 是提权面, 一律拒 (渲染侧已 preventDefault, 这里是二道闸)
ipcMain.handle('shell:openExternal', async (_e, url: string) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return { ok: false, error: '仅支持 http/https 链接' }
  }
  try {
    await shell.openExternal(url)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) }
  }
})

/* ─── 交付文件的原生打开（2026-11-13，对齐 DSH ui-deliverables 的 native open）───；渲染层只递一个绝对路径；主进程做两道闸：必须存在且是普通文件、且不是可执行/脚本后缀；`shell.openPath` 对 .exe/.bat/.ps1 这类等于**直接执行** —— 不能让渲染层任意触发；（与 `shell:openExternal` 只放行 http/https 同一条纪律）；`showItemInFolder` 不执行任何东西，只要求路径存在 */
const OPEN_PATH_BLOCKED = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.ps1', '.scr', '.lnk', '.vbs',
  '.js', '.jse', '.wsf', '.hta', '.cpl', '.jar',
])

/** 收口一层：绝对路径校验（两条 handle 共用；错误文案直接回给渲染层） */
function absoluteFilePath(input: unknown): { path: string } | { error: string } {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { error: '路径不能为空' }
  if (!isAbsolute(raw)) return { error: '只接受绝对路径' }
  return { path: normalize(raw) }
}

ipcMain.handle('shell:openPath', async (_e, input: string) => {
  const checked = absoluteFilePath(input)
  if ('error' in checked) return { ok: false, error: checked.error }
  if (OPEN_PATH_BLOCKED.has(extname(checked.path).toLowerCase())) {
    return { ok: false, error: '出于安全考虑，不直接打开可执行/脚本文件；可改用「在文件夹中显示」' }
  }
  try {
    const info = await stat(checked.path)
    if (!info.isFile()) return { ok: false, error: '不是普通文件' }
    const err = await shell.openPath(checked.path)
    return err ? { ok: false, error: err } : { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) }
  }
})

ipcMain.handle('shell:showItemInFolder', async (_e, input: string) => {
  const checked = absoluteFilePath(input)
  if ('error' in checked) return { ok: false, error: checked.error }
  try {
    const info = await stat(checked.path)
    if (!info.isFile()) return { ok: false, error: '不是普通文件' }
    shell.showItemInFolder(checked.path)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) }
  }
})

// 原生目录选择对话框（工作区选择器的「＋添加工作区」）→ 返回绝对路径或 null（取消）；「打开本地仓库」与「仓库位置 → 浏览」要的是**系统那个选目录的框**（参照物图 5 就是它）；这一条不另开新门：工作区「＋添加工作区」用的就是 `dialog:pick-directory`，再开一条同义口；就是两个真相源（宪法 §2.10）。改两处：① 标题可由调用方给（仓库那一屏要的是「选择仓库文件夹」）；② 父窗 = **发消息那颗窗**（从独立仓库窗里点时，框要挂在那扇窗上，不是永远挂主窗）
ipcMain.handle('dialog:pick-directory', async (_e, p?: { title?: string }) => {
  const host = BrowserWindow.fromWebContents(_e.sender) ?? mainWindow
  if (!host) return null
  const r = await dialog.showOpenDialog(host, {
    title: typeof p?.title === 'string' && p.title ? p.title : '选择工作区目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (r.canceled || !r.filePaths?.length) return null
  return r.filePaths[0]
})

// 单文件选择（2026-12-07 节点包导入用）：filters 由调用方给（如 [{ name: 'Aziya 节点包', extensions: ['azpkg'] }]）；取消=null
ipcMain.handle('dialog:pick-file', async (_e, p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => {
  const host = BrowserWindow.fromWebContents(_e.sender) ?? mainWindow
  if (!host) return null
  const r = await dialog.showOpenDialog(host, {
    title: typeof p?.title === 'string' && p.title ? p.title : '选择文件',
    properties: ['openFile'],
    filters: Array.isArray(p?.filters) ? p!.filters! : undefined,
  })
  if (r.canceled || !r.filePaths?.length) return null
  return r.filePaths[0]
})

// 多文件选择（节点包 ctx.pickFiles 用）：filters 由调用方给；multi=true 允许多选；返回全量 [{path,name,size?}]（绝对路径）；取消=null
// 注意：这里在主进程做，包侧遵 R3 只经 ctx.pickFiles，不得直摸 window.electron。
// 原生系统通知（节点包 ctx.notify 用，contract r16）：包只经 ctx 传标题/正文，不直摸 OS。
ipcMain.handle('notify:show', (_e, p?: { title?: string; body?: string; silent?: boolean }) => {
  const title = String(p?.title || '').slice(0, 200)
  const body = String(p?.body || '').slice(0, 1000)
  if (!title) return false
  try {
    const n = new Notification({ title, body, silent: p?.silent === true })
    n.on('click', () => {
      const host = BrowserWindow.fromWebContents(_e.sender) ?? mainWindow
      if (host && !host.isDestroyed()) { host.show(); host.focus() }
    })
    n.show()
    return true
  } catch { return false }
})

ipcMain.handle('dialog:pick-files', async (_e, p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }>; multi?: boolean }) => {
  const host = BrowserWindow.fromWebContents(_e.sender) ?? mainWindow
  if (!host) return null
  const r = await dialog.showOpenDialog(host, {
    title: typeof p?.title === 'string' && p.title ? p.title : '请选择最多 20 个文件，总大小不超过 100 MB',
    properties: p?.multi === true ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: Array.isArray(p?.filters) ? p!.filters! : undefined,
  })
  if (r.canceled || !r.filePaths?.length) return null
  return Promise.all(r.filePaths.map(async (full) => {
    const row: { path: string; name: string; size?: number } = { path: full, name: path.basename(full) }
    try { const st = await stat(full); if (st.isFile()) row.size = st.size } catch { /* 文件刚被移走：size 缺省，不影响返回清单 */ }
    return row
  }))
})

// contract-12 读本地文件文本（节点包 ctx.readFileText 用）：入参来自 pickFiles 回的绝对路径。
// 三道闸：绝对路径 + 普通文件 + ≤20MB（挡目录/设备/超大文件把渲染层拖死）；失败一律 null，包侧安静降级。
ipcMain.handle('file:read-text', async (_e, abs: string) => {
  if (typeof abs !== 'string' || !path.isAbsolute(abs)) return null
  try {
    const st = await stat(abs)
    if (!st.isFile() || st.size > 20 * 1024 * 1024) return null
    return await fs.promises.readFile(abs, 'utf8')
  } catch { return null }
})

// r36 写结果文件（节点包 ctx.files.writeText 用）：主进程四道闸 —— 参数校验（绝对路径/字符串/≤20MB，纯函数
// validateTextWrite 与渲染层共读）+ 父目录存在且是目录 + 目标存在时必须是普通文件（不覆盖目录/设备）；
// 返回结构化 { ok, path, bytes } | { ok: false, error }，包侧据此抛可读错误，不静默成功。
ipcMain.handle('file:write-text', async (_e, abs: unknown, text: unknown) => {
  const verdict = validateTextWrite(abs, text)
  if (!verdict.ok) return { ok: false, error: verdict.error }
  const target = String(abs)
  const content = String(text)
  try {
    const parent = path.dirname(target)
    let parentStat: Awaited<ReturnType<typeof stat>>
    try { parentStat = await stat(parent) } catch { return { ok: false, error: `目标目录不存在：${parent}` } }
    if (!parentStat.isDirectory()) return { ok: false, error: `目标父路径不是目录：${parent}` }
    try {
      const st = await stat(target)
      if (st.isDirectory()) return { ok: false, error: `目标是目录，不能写入：${target}` }
      if (!st.isFile()) return { ok: false, error: `目标不是普通文件：${target}` }
    } catch { /* 目标尚不存在：新建文件 */ }
    await fs.promises.writeFile(target, content, 'utf8')
    return { ok: true, path: target, bytes: Buffer.byteLength(content, 'utf8') }
  } catch (error) {
    return { ok: false, error: `写文件失败：${error instanceof Error ? error.message : String(error)}` }
  }
})

// 图片附件读取（节点包 ctx.readFileDataUrl 用）：绝对路径 + 图片白名单 + 默认 5MB 上限，失败抛明确错误供包侧提示。
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
}
ipcMain.handle('file:read-data-url', async (_e, abs: string, opts?: { maxBytes?: number }) => {
  if (typeof abs !== 'string' || !path.isAbsolute(abs)) throw new Error('需要绝对路径')
  const mime = IMAGE_MIME_BY_EXT[path.extname(abs).toLowerCase()]
  if (!mime) throw new Error('仅支持 png/jpg/jpeg/gif/webp/bmp 图片')
  const cap = Math.min(Math.max(1024, Number(opts?.maxBytes) || 5 * 1024 * 1024), 20 * 1024 * 1024)
  let st: Awaited<ReturnType<typeof stat>>
  try { st = await stat(abs) } catch { throw new Error('图片文件不存在或无法读取') }
  if (!st.isFile()) throw new Error('目标不是普通文件')
  if (st.size > cap) throw new Error(`图片超过 ${Math.round(cap / 1024 / 1024)}MB 上限，请压缩后重试`)
  const bytes = await fs.promises.readFile(abs)
  return { path: abs, name: path.basename(abs), mime, dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, bytes: bytes.length }
})

// REQ-11 原生剪贴板写入（节点包 ctx.clipboard.writeText 用）：只收字符串，非字符串直接 false（不抛错）；主进程落系统剪贴板
ipcMain.handle('clipboard:write-text', (_e, text: unknown) => {
  if (typeof text !== 'string') return false
  try {
    clipboard.writeText(text)
    return true
  } catch { return false }
})

// REQ-11 另存文本文件（节点包 ctx.saveTextFile 用）：content 只收字符串且 ≤20MB；showSaveDialog 选目标路径 + fs 写文件；
// 取消 → { saved: false, canceled: true }；失败 → { saved: false }（不抛错，包侧只认这枚安全结构）
ipcMain.handle('file:save-text', async (_e, p?: { title?: string; defaultName?: string; content?: unknown; mime?: string }) => {
  if (!p || typeof p !== 'object' || typeof p.content !== 'string') return { saved: false }
  if (Buffer.byteLength(p.content, 'utf8') > 20 * 1024 * 1024) return { saved: false }
  const host = BrowserWindow.fromWebContents(_e.sender) ?? mainWindow
  if (!host) return { saved: false }
  try {
    const rawName = typeof p.defaultName === 'string' ? path.basename(p.defaultName.trim().replace(/[\\/]+/g, path.sep)) : ''
    const defaultName = rawName && rawName !== '.' && rawName !== '..' ? rawName : 'untitled.txt'
    const r = await dialog.showSaveDialog(host, {
      title: typeof p.title === 'string' && p.title ? p.title : '保存文本文件',
      defaultPath: defaultName,
    })
    if (r.canceled || !r.filePath) return { saved: false, canceled: true }
    await fs.promises.writeFile(r.filePath, p.content, 'utf8')
    return { saved: true, path: r.filePath }
  } catch { return { saved: false } }
})

// 系统托盘：后台运行图标 + 菜单（显示 / 退出）
function setupTray() {
  // 菜单每次按**当下**状态重画（桌面宠物开关会变）：托盘实例只建一次，菜单可重建。
  if (!tray) {
    // 托盘图标：多尺寸 ico 优先（各 DPI 下都锐利），缺失时退回 32px png 兜底
    let img = nativeImage.createFromPath(path.join(__dirname, 'app-icon.ico'))
    if (img.isEmpty()) img = nativeImage.createFromPath(path.join(__dirname, '..', 'tray-icon.png'))
    trayUsable = !img.isEmpty()
    if (!trayUsable) console.warn('[main] 托盘图标读不出来 ⇒ 这一档没有可用的托盘，窗口「关闭」改为真退出（不然进程收进看不见的地方）')
    if (img.isEmpty()) img = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgo=')
    tray = new Tray(img)
    tray.setToolTip('Aziya · 点击显示/隐藏')
    tray.on('click', () => {
      if (!mainWindow) return
      if (mainWindow.isVisible()) mainWindow.hide()
      else {
        mainWindow.show()
        mainWindow.focus()
      }
    })
  }
  const ctxMenu = Menu.buildFromTemplate([
    {
      label: '显示窗口',
      click: () => {
        if (mainWindow) {
          mainWindow.show()
          mainWindow.focus()
        }
      },
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        quitting = true
        if (backendProc && !backendProc.killed) {
          try { backendProc.kill('SIGTERM') } catch { /* ignore */ }
        }
        // 只 destroy 主窗撤不掉进程：设置与仓库那两颗预热窗还活着（关掉只是 hide）；而 `window-all-closed` 要等**全部**窗关闭才发 ⇒ 托盘点「退出」后应用照旧在后台跑
        for (const w of BrowserWindow.getAllWindows()) {
          try { w.destroy() } catch { /* 已经没了 */ }
        }
        app.quit()
      },
    },
  ])
  tray.setContextMenu(ctxMenu)
}

// 菜单：开发者工具（控制台）改为按需打开，不再随启动弹出
function setupMenus(win: BrowserWindow) {
  const toggleDevTools = {
    label: '开发者工具',
    accelerator: 'Ctrl+Shift+I',
    click: () => {
      if (win) win.webContents.toggleDevTools()
    },
  }
  const appMenu = Menu.buildFromTemplate([
    {
      label: 'Aziya',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: '视图',
      submenu: [toggleDevTools, { role: 'reload' }],
    },
  ])
  Menu.setApplicationMenu(appMenu)

  // 从前这里把壳菜单挂在**每一次** `context-menu` 上 ⇒ 应用里任何一块板子的右键菜单都会被它盖住一层；而参照物那一侧没有这件事（Obsidian 的内容区右键只有它自己的那一层）；撤的是**入口**不是功能：开发者工具与 Reload 本来就在上面的应用菜单里（accel Ctrl+Shift+I / Ctrl+R 照旧）；「退出」搬进 Aziya 那一栏，一个动作都没少（§参照物没有的从界面撤，功能搬进别处不删）
}

// 部分环境（无独立 GPU / 远程会话 / GPU 进程创建受限）会让 Electron 的 GPU 子进程反复启动失败并直接 FATAL 退出：
// gpu_process_host.cc "GPU process launch failed: error_code=18" / "exit_code=5"；gpu_data_manager_impl_private.cc "FATAL: GPU process isn't usable. Goodbye." ⇒ 窗口白屏。
// 实测 --disable-gpu-sandbox 影响面最小（**不禁 GPU、不动渲染/通用沙箱**，只解 GPU 子进程那层）；
// 判定住 core-sandbox-policy.ts 一处（dev 跟随 launch.ts 冲突信号；装机态双击 exe 不经 launch.ts 故默认降级；AZIYA_ALLOW_SANDBOX=1 可回官方默认）。
const gpuSandboxDecision = decideGpuSandboxDowngrade(process.env, app.isPackaged)
if (gpuSandboxDecision.downgrade) {
  console.warn('[main] GPU 沙盒降级（--disable-gpu-sandbox）：' + gpuSandboxDecision.reason)
  app.commandLine.appendSwitch('disable-gpu-sandbox')
}

// Windows 的任务栏按钮/悬浮预览按 **AppUserModelID** 归组：不设这一格，装机态点任务栏看到的是那颗 exe；NSIS 建的快捷方式会自己写 AUMID，但直接双击 Aziya.exe 那条路没有快捷方式 ⇒ 必须在这儿自己设
if (process.platform === 'win32') app.setAppUserModelId('com.aziya.app')

// 特权协议必须在 app ready **之前**声明（Electron 的硬性顺序，晚了 registerHandle 会报；「The protocol scheme has already been registered after ready」）。standard:true 才有正常的；URL 解析（import() 要拿到绝对 URL），corsEnabled 让渲染层（file:// 或 http://localhost）能读它
protocol.registerSchemesAsPrivileged([
  { scheme: 'aziya-package', privileges: { standard: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'aziya-splash', privileges: { standard: true, supportFetchAPI: true, corsEnabled: true } },
])

// 双开裁定（2026-12-09 用户令）：**新实例顶掉旧实例**，绝不允许并存 —— 并存时第二个后端抢不到 8201，窗口白屏；旧实例收到 second-instance 即整退（与托盘「退出」同一套清理），新实例等锁到手再 boot，等不到（20s）就放弃本次启动
app.on('second-instance', () => {
  quitting = true
  if (backendProc && !backendProc.killed) {
    try { backendProc.kill('SIGTERM') } catch { /* ignore */ }
  }
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.destroy() } catch { /* 已经没了 */ }
  }
  app.quit()
})
if (!app.requestSingleInstanceLock()) {
  void (async () => {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (app.requestSingleInstanceLock()) { app.whenReady().then(boot); return }
    }
    console.error('[main] 旧实例 20s 内没有退出，本次启动放弃（避免双后端抢 8201 出白屏）')
    app.exit(2)
  })()
} else {
  app.whenReady().then(boot)
}
app.on('window-all-closed', () => {
  // 多窗口支持 — 所有窗口关闭时退出 (macOS 仍惯例保留 dock 行为)
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', cleanup)
app.on('quit', cleanup)
