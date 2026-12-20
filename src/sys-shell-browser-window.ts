/**
 * shell-browser-window.ts — 「AI 浏览器」那扇**独立**的壳内窗口（用户 2026-10-08 口径）
 * ============================================================================
 * 他要的是：「运行的时候浏览器是我们自己的应用壳里面的、重新制作符合我们风格的 AI 操控浏览器，
 * 是应用壳的独立窗口」。落下的宿主今天把网页 view 挂在**主窗**的 contentView 上
 * （bounds x:0,y:40 —— 会盖住应用自己的界面），那不是他要的那扇窗。
 *
 * 这一颗照 设置窗的同一条做法来：
 *  · 加载的是**同一份包**指到 `#/shell-browser`，由 App.vue 认那个 hash 只摆浏览器
 *    —— 同一套 token、同一套组件，不做第二个 html 入口（同一屏两种装配路径，早晚一边改一边忘）；
 *  · `frame:false` + `titleBarStyle:'hidden'` + `titleBarOverlay`：标题带我们自己画，
 *    三颗系统钮仍由系统画，色由渲染层现读 CSS 变量报过来（主进程不写第二张色表）；
 *  · 2026-11-07 卡顿口径：**空闲就真关闭**——用户只是看看就走 ⇒ 关掉即销毁（历史在 localStorage，
 *    关窗不丢），下次要用重新开；只有「里面正跑着任务」时才先 hide 保住活会话，跑完由空闲清扫销毁。
 *
 * ★ 为什么这颗窗里的页是 `<webview>` 而不是宿主自建的 WebContentsView：
 *   渲染层要能自己画地址栏、后退前进、并且**看得见**页在往哪儿走（did-navigate 事件同源）。
 *   主进程认领它的判据仍是 session **身份**（`isShellSlotWc`），独立 partition ⇒ 不带用户登录态；
 *   用户在这扇窗里主动登录闲鱼，登录态就只活在这条 partition 里（这是 2026-10-08 那条裁定的原样）。
 */
import { BrowserWindow, screen } from 'electron'
import path from 'path'
import { PROJECT_ROOT } from './sys-launcher-core.ts'
import { devUrl } from './dev-url.ts'
import { SHELL_BROWSER_HASH, SHELL_BROWSER_TITLE } from './sys-shell-browser-shared.ts'
// 窗口尺寸层（多端适配批次 0）：期望尺寸 1280×860 + 最小尺寸 360×420，按屏幕 workArea 夹取
import { planWindow } from './core-window-metrics.ts'
import { appIconPath } from './core-app-icon.ts'
import { applyWindowIcon } from './sys-window-icon.ts'
let shellWindow: BrowserWindow | null = null
/** 开这扇窗时带来的起始地址（渲染层挂载后来取一次；工作流会用节点上的 url 覆盖） */
let pendingUrl = ''

/** 「Agent 正在用这扇窗」的判定窗口：最近这么多毫秒里有过驱动帧就算在用 */
const AGENT_ACTIVE_MS = 60_000
/** 空闲清扫节拍：窗已隐藏/最小化且 Agent 不再驱动 ⇒ 到点真销毁 */
const IDLE_SWEEP_MS = 30_000

let lastAgentFrameAt = 0
let idleSweep: ReturnType<typeof setInterval> | null = null

/** 记一次驱动帧（shell-browser.ts 的领帧循环收到帧时调）—— 「在用」判据的唯一来源 */
export function noteShellBrowserFrame(): void {
  lastAgentFrameAt = Date.now()
}

function stopIdleSweep(): void {
  if (idleSweep) { clearInterval(idleSweep); idleSweep = null }
}

function startIdleSweep(w: BrowserWindow): void {
  if (idleSweep) return
  idleSweep = setInterval(() => {
    if (w.isDestroyed()) { stopIdleSweep(); return }
    // 用户正在看（显示且没最小化）⇒ 不算闲置
    if (w.isVisible() && !w.isMinimized()) return
    // Agent 还在驱动 ⇒ 留着，等它跑完再清
    if (Date.now() - lastAgentFrameAt <= AGENT_ACTIVE_MS) return
    stopIdleSweep()
    // 浏览历史在渲染层 localStorage（KEY = aziya-browser-history），关窗不丢 ⇒ 可以真销毁
    try { w.destroy() } catch (e) {
      console.warn(`[shell-browser] 空闲销毁没做成：${String((e as Error)?.message || e)}`)
    }
  }, IDLE_SWEEP_MS)
  // Node 定时器默认拖住进程退出；壳退出时不该被它卡住
  const unref = (idleSweep as unknown as { unref?: () => void }).unref
  if (typeof unref === 'function') unref.call(idleSweep)
}

/** 是不是「那一颗」：宿主兜底建 view 时要按这扇窗的顶部控件高度避让 */
export function isShellBrowserWindow(w: unknown): boolean {
  return !!w && w === shellWindow
}

export function getShellBrowserWindow(): BrowserWindow | null {
  return shellWindow && !shellWindow.isDestroyed() ? shellWindow : null
}

/** 取一次待导航地址（读走即清：同一颗窗被反复 show 时不该每次都跳回第一次那个网址） */
export function takeShellBrowserStartUrl(): string {
  const v = pendingUrl
  pendingUrl = ''
  return v
}

/**
 * 装配 + 上屏。`url` 给了就记成待导航地址（渲染层 `<webview>` 挂载后自己去取，
 * 主进程不越过渲染层去驱动那颗 guest —— 归属要清楚：guest 归渲染层，宿主只认领、不拆）。
 */
export function showShellBrowserWindow(url?: string): BrowserWindow {
  const target = String(url || '').trim()
  if (target) pendingUrl = target
  const w = ensureShellBrowserWindow()
  if (!w.isVisible()) w.show()
  if (w.isMinimized()) w.restore()
  w.focus()
  return w
}

export function hideShellBrowserWindow(): void {
  if (shellWindow && !shellWindow.isDestroyed()) shellWindow.hide()
}

/** 只装配不上屏（要上屏走 showShellBrowserWindow，它建完即 show）；主窗预热也直接调它，故对外导出 */
export function ensureShellBrowserWindow(): BrowserWindow {
  if (shellWindow && !shellWindow.isDestroyed()) return shellWindow
  // 尺寸按主屏可用工作区夹取：桌面仍是 1280×860；最小 360×420（旧值 minWidth 640 挡住手机宽）
  const plan = planWindow('browser', screen.getPrimaryDisplay().workArea)
  shellWindow = new BrowserWindow({
    width: plan.width,
    height: plan.height,
    minWidth: plan.minWidth,
    minHeight: plan.minHeight,
    frame: false,
    titleBarStyle: 'hidden',
    // 三颗窗控改成与主窗同一套自绘（views/ShellBrowserView.vue 里挂 WindowControls），
    // 系统 titleBarOverlay 撤掉 —— 否则两套钮并存，而且那套跟主窗不一样。
    show: false,
    backgroundColor: '#1F1F21',
    title: SHELL_BROWSER_TITLE,
    icon: appIconPath(__dirname),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 这一颗的存在意义就是那颗 <webview>（壳内槽 guest）—— 与主窗同一道开关
      webviewTag: true,
      // 网页模型要在这扇窗隐藏时继续轮询后端信箱（否则后台定时器被节流到分钟级）
      backgroundThrottling: false,
    },
  })
  const w = shellWindow
  applyWindowIcon(w, __dirname)
  // 与设置窗同理：不挂应用菜单，否则那条菜单栏会挤在自绘带下面
  w.setMenu(null)
  // 用户口径「空闲就真关闭，不藏起来养着」：
  // ① 里面正跑着任务（最近 60s 有过驱动帧）⇒ 先藏起来，别把活会话掐了；
  // ② 其余情况（用户只是看看就走）⇒ 放行关闭 → 真销毁，下次要用重新开。
  // 历史存在渲染层 localStorage（aziya-browser-history），所以关窗不丢历史。
  w.on('close', (e) => {
    if (Date.now() - lastAgentFrameAt <= AGENT_ACTIVE_MS) {
      e.preventDefault()
      w.hide()
      startIdleSweep(w)
    }
  })
  // 被代码藏起来 / 最小化 ⇒ 也算可能闲置，交给清扫；用户再叫出来就停扫
  w.on('hide', () => { if (!w.isDestroyed()) startIdleSweep(w) })
  w.on('minimize', () => { if (!w.isDestroyed()) startIdleSweep(w) })
  w.on('show', stopIdleSweep)
  w.on('restore', stopIdleSweep)
  w.on('closed', () => { stopIdleSweep(); shellWindow = null })
  const hash = `#/${SHELL_BROWSER_HASH}`
  if (process.env.OPENAZIYA_DEV === '1') {
    void w.loadURL(devUrl(hash))
  } else {
    // 项目根由 launcher-core 向上探测 package.json 得出（与 createWindow 同一份判据，不另算一遍）
    void w.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'), { hash })
      .catch((e) => console.warn(`[shell-browser] 独立窗加载 dist 失败：${String((e as Error)?.message || e)}`))
  }
  // 没等到渲染层来取就落地：手工开窗不再缺省去闲鱼（2026-10-21 主页时代）——
  // pendingUrl 为空 ⇒ 渲染层初始标签落 about:blank，我们的新标签主页接管（时钟/搜索/快捷方式）。
  // 工作流/节点带 url 打开时照旧直奔那个地址。
  return w
}
