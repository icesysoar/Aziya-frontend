/**
 * shell-browser.ts — 主进程侧的壳内浏览器宿主（T3）：长轮询后端领 CDP 帧，交 webContents.debugger 执行，结果/事件送回。
 * 三条 T1 实测决定的形状：① Target.createTarget 回 Not supported ⇒ Target.* 自实现（建页 new WebContentsView，关页摘掉）；
 * ② attach 早于首次文档提交 ⇒ 之后每条命令回 No target available ⇒ 先 loadURL 等 did-finish-load 再 attach；
 * ③ 窗口 hide/minimize 后 Page.captureScreenshot 永不返回 ⇒ 截图前读可见性，不满足如实回错。
 * ⚠ ALLOWED_METHODS 是收窄能力面不是身份认证；真闸在 tool-perms 五维。
 */
import { BrowserWindow, WebContentsView, session, webContents as allWebContents, type WebContents } from 'electron'
// partition 名字两边都要用（渲染层建 <webview> 写它、这里认领时验它），只能有一处
import { SHELL_BROWSER_PARTITION, SHELL_BROWSER_CHROME_H, SHELL_BROWSER_TAB_RAIL_W, SHELL_BROWSER_STATUS_H } from './sys-shell-browser-shared.ts'
// 独立那颗「AI 浏览器」窗：宿主该把页挂在它上面，而不是盖在主窗界面里
import { getShellBrowserWindow, isShellBrowserWindow, showShellBrowserWindow, noteShellBrowserFrame } from './sys-shell-browser-window.ts'
/** 宿主肯代为执行的 CDP 方法（Target.* 由本文件自己实现，不转给 debugger） */
const ALLOWED_METHODS = new Set([
  'Runtime.enable', 'Runtime.evaluate', 'Runtime.callFunctionOn',
  'Log.enable', 'Page.enable', 'Page.navigate', 'Page.getNavigationHistory',
  'Page.captureScreenshot', 'Page.printToPDF', 'Page.handleJavaScriptDialog',
  'Page.addScriptToEvaluateOnNewDocument', 'Page.reload', 'Page.getLayoutMetrics',
  'DOM.enable', 'DOM.getDocument', 'DOM.querySelector', 'DOM.querySelectorAll',
  'DOM.getOuterHTML', 'DOM.getBoxModel', 'DOM.scrollIntoViewIfNeeded', 'DOM.setFileInputFiles',
  'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText',
  'Input.dispatchTouchEvent', 'Input.setIgnoreInputEvents',
  'Network.enable', 'Network.getResponseBody', 'Network.clearBrowserCache',
  'Accessibility.getFullAXTree', 'Accessibility.enable',
  'Emulation.clearDeviceMetricsOverride',
])

/** Target.* 这一族：`webContents.debugger` 给不了 createTarget（T1 实测 Not supported），所以自己实现 */
const HOST_TARGET_METHODS = new Set([
  'Target.getTargets', 'Target.attachToTarget', 'Target.detachFromTarget',
  'Target.createTarget', 'Target.closeTarget', 'Target.setDiscoverTargets',
])

interface ShellPage {
  targetId: string
  sessionId: string
  /** 被驱动的页。自己建的 = view.webContents；认领来的 guest = 那颗 <webview> 的 webContents */
  wc: WebContents
  /** 只有宿主自己建的页才有 view；认领来的 guest 归渲染层所有，宿主**不许**替它拆窗口挂载 */
  view: WebContentsView | null
  win: BrowserWindow
  url: string
  title: string
  attached: boolean
  /** 来源：'created' 宿主建的 view / 'adopted' 认领的壳内槽 guest（两者关法不同） */
  origin: 'created' | 'adopted'
}

const pages: ShellPage[] = []
/** 已经挂过 'did-attach-webview' 的窗（WeakSet：窗销毁就跟手走，不留引用） */
const listenedWindows = new WeakSet<BrowserWindow>()
/**
 * 等「渲染层新开的那颗标签被认领」的回调（2026-10-25 Agent 开新页走真标签）。
 * 宿主不再往独立窗上叠原生 view：叠上去标签栏看不见它，用户就不知道 Agent 开了什么。
 */
const adoptionWaiters: Array<(p: ShellPage) => void> = []
function notifyAdopted(p: ShellPage): void {
  for (const w of adoptionWaiters.slice()) {
    try { w(p) } catch (e) { console.warn(`[shell-browser] 标签认领回调抛错（跳过这一头）：${String((e as Error)?.message || e)}`) }
  }
}
let loop: Promise<void> | null = null
let running = false
let cfg: { httpBase: string; token: string } | null = null
/** 主窗的 getter（不是实例：PE3 之后主窗可能被关掉重建，缓存实例 = 挂在一具尸体上） */
let probeWindow: (() => BrowserWindow | null) | null = null
/**
 * 这一帧该把页挂在哪颗窗 —— 独立那颗「AI 浏览器」窗在就用它（用户 2026-10-08 要的就是那扇窗），
 * 不在才退回主窗。每次现取：那颗窗是运行时才出现的（工作流第一次落 shell、或人点开那件节点）。
 */
function hostWindow(): BrowserWindow | null {
  const dedicated = getShellBrowserWindow()
  if (dedicated) return dedicated
  return probeWindow ? probeWindow() : null
}
/** 攒着往 /events 送的事件帧（一次 HTTP 送一批，别每条命令都发一趟） */
let eventBuf: Array<Record<string, unknown>> = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let seq = 0

/** 比 session **身份**（不是比名字，也不信渲染层自报）。取 `.session` 本身可能抛，抛了就按「不是壳内槽」处理。 */
function isShellSlotWc(wc: WebContents): boolean {
  try { return wc.session === session.fromPartition(SHELL_BROWSER_PARTITION) } catch { return false }
}

const EVENT_FLUSH_MS = 150
const MAX_EVENT_BUFFER = 500
/** 单帧处理上限：隐藏/离屏窗上部分 CDP 命令不报错而是永不返回，没这道闸串行循环就整体卡死 */
const FRAME_HANDLE_TIMEOUT_MS = 15000

/** 收尾动作共用的"失败要出声"包装（写 `catch {}` 会被 ⑧ 那把静默 catch 锁计一笔，且真的没人知道失败了） */
function soft(what: string, fn: () => void): void {
  try { fn() } catch (e) { console.warn(`[shell-browser] ${what} 没做成：${String((e as Error)?.message || e)}`) }
}

async function post(pathname: string, body?: unknown): Promise<any> {
  if (!cfg) throw new Error('宿主还没配后端地址')
  const r = await fetch(cfg.httpBase + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.token },
    body: body === undefined ? '{}' : JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`${pathname} → HTTP ${r.status} ${String((j as { error?: unknown })?.error || '')}`)
  return j
}

/**
 * 往后端报一条留痕。发不出去只 warn 一行 —— **绝不**为了报不上去就把真命令挡下来，
 * 那是把审计的重要性摆在使用之上（审计是事后看得见的东西，不是功能的前提）。
 */
async function reportAudit(kind: string, detail: string): Promise<void> {
  if (!cfg) return
  try { await post('/api/shell-browser/audit', { kind, detail }) } catch (e) {
    console.warn(`[shell-browser] 留痕上报失败（${kind}）：${String((e as Error)?.message || e)}`)
  }
}

function scheduleFlush() {
  if (flushTimer) return
  flushTimer = setTimeout(() => { flushTimer = null; void flushEvents() }, EVENT_FLUSH_MS)
  if (typeof (flushTimer as unknown as { unref?: () => void }).unref === 'function') {
    (flushTimer as unknown as { unref: () => void }).unref()
  }
}

async function flushEvents() {
  if (!eventBuf.length || !cfg) return
  const batch = eventBuf
  eventBuf = []
  try {
    await post('/api/shell-browser/events', { events: batch })
  } catch (e) {
    // 送不回去就丢这一批，但要说一声：静默丢事件 = verify.browser 那类"0 JS 错误"的假绿形状
    console.warn(`[shell-browser] 事件回送失败，丢弃 ${batch.length} 条：${String((e as Error)?.message || e)}`)
  }
}

function watchEvents(p: ShellPage) {
  const dbg = p.wc.debugger
  dbg.on('message', (_ev: unknown, method: string, params: unknown) => {
    eventBuf.push({ method, params: params || {}, sessionId: p.sessionId })
    // 背压：宿主挂了但驱动还在跑时，事件不能无限堆。丢的是**最老的**，并且必须说一声 ——
    // 静默丢事件正是 verify.browser 那类「0 JS 错误」假绿的形状。
    if (eventBuf.length > MAX_EVENT_BUFFER) {
      const dropped = eventBuf.splice(0, eventBuf.length - MAX_EVENT_BUFFER)
      console.warn(`[shell-browser] 事件积压超 ${MAX_EVENT_BUFFER} 条，丢最老的 ${dropped.length} 条（回送跟不上）`)
    }
    scheduleFlush()
  })
  // 清尸（2026-10-21 实测「Object has been destroyed」的根源）：渲染层关掉那颗标签
  // ⇒ guest 销毁 ⇒ pages 表里这颗就成了尸体，驱动下一帧挑页挑到它当场炸。
  // 事件驱动摘除 + pick 前再 gc 一道（双保险），关标签后驱动照常落到活页上。
  p.wc.once('destroyed', () => {
    const i = pages.indexOf(p)
    if (i >= 0) pages.splice(i, 1)
    soft('dead-page 留痕', () => { void reportAudit('dead-page', `${p.origin} ${p.targetId} destroyed`) })
  })
}

/** 建一页（宿主自己的 WebContentsView） */
async function createPage(url: string, win: BrowserWindow): Promise<ShellPage> {
  const view = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, partition: SHELL_BROWSER_PARTITION } })
  try { view.webContents.setBackgroundThrottling(false) } catch { /* 宿主自建页同样免节流 */ }
  win.contentView.addChildView(view)
  const b = win.getBounds()
  // 独立浏览器窗：网页铺到窗底，只让开顶部那两排控件（标题带 + 地址栏，高度与渲染层同一份常量）；
  // 挂主窗时保持旧形态：四周留白（那是 验证期的样子，不是用户要的那扇窗）
  const onBrowserWin = isShellBrowserWindow(win)
  const top = onBrowserWin ? SHELL_BROWSER_CHROME_H : 40
  const bottomGap = onBrowserWin ? SHELL_BROWSER_STATUS_H : 40
  // 独立窗的标签在左侧竖栏（2026-10-25），网页让开左边那一列；主窗兜底形态维持旧留白。
  const leftGap = onBrowserWin ? SHELL_BROWSER_TAB_RAIL_W : 0
  view.setBounds({ x: leftGap, y: top, width: Math.max(320, b.width - leftGap - 40), height: Math.max(240, b.height - top - bottomGap) })
  // **先导航，再登记**。`registerPage` 只在 `wc.isLoading()` 时等文档提交，而一颗刚 new 出来、
  // 从没 loadURL 的 view 并不处于 loading ⇒ 直接 attach 就撞上本文件头那条 ②
  // （attach 早于首次文档提交 → 之后每条命令都回 `No target available`，页看着"开了"却什么都做不了）。
  // 顺带这才是 CDP `Target.createTarget{url}` 的语义：建一个**正在加载该 URL** 的目标。
  // 导航失败不往外抛（断网 / 域名死了）：registerPage 等到 did-fail-load 就放行，后面的命令如实报错。
  // 这颗 view 先只提交一个 about:blank 文档（§82 那条硬不变量仍然保住：登记时必须有已提交文档，
  // blank 就是，而且它秒回），真导航交给驱动随后发的那一次 Page.navigate。
  // 为什么不在这里就 loadURL(目标 url)（2026-10-10 实测，A/B/A 三趟）：那样同一页被加载两遍，
  // 而第二遍 `Page.navigate` 的 CDP 应答要等第一趟提交完 —— 闲鱼第一趟本身 8~10s，
  // 正好把那道 12s 帧超时顶穿：整图第一颗「打开网页」稳红、单动作探针却常绿就是这个形状。
  void view.webContents.loadURL('about:blank').catch(() => {})
  return registerPage(view.webContents, view, win, url, 'created')
}

/**
 * 登记一页进宿主清单。attach 一律排在文档提交之后 ——
 * T1 实测：没有已提交文档时 attach 不报错，但之后每条命令都回 `No target available`。
 */
/**
 * 同一颗 webContents 只能有一页在册。两条路会同时够到它 —— `did-attach-webview`（adoptGuests）
 * 与 ensureFirstPage 的轮询认领 —— 各自登记一次就是两颗同 wc 的 target（2026-10-25 实测：
 * 开窗后宿主清单里多出一颗重复空白页，驱动 attach 到其中一颗后整条帧超时）。
 * 去重必须**在第一个 await 之前**判：等文档的过程中另一条路会插进来。
 */
const registeringPages = new Map<number, Promise<ShellPage>>()
async function registerPage(
  wc: WebContents, view: WebContentsView | null, win: BrowserWindow,
  url: string, origin: ShellPage['origin'],
): Promise<ShellPage> {
  const live = pages.find((p) => !p.wc.isDestroyed() && p.wc.id === wc.id)
  if (live) return live
  const pending = registeringPages.get(wc.id)
  if (pending) return pending
  const task = registerPageInner(wc, view, win, url, origin)
  registeringPages.set(wc.id, task)
  try { return await task } finally { registeringPages.delete(wc.id) }
}

async function registerPageInner(
  wc: WebContents, view: WebContentsView | null, win: BrowserWindow,
  url: string, origin: ShellPage['origin'],
): Promise<ShellPage> {
  const p: ShellPage = {
    targetId: 'aziya-' + (++seq), sessionId: '', wc, view, win,
    url: String(url || 'about:blank'), title: '', attached: false, origin,
  }
  p.sessionId = 'S' + p.targetId
  // **先入表、后等加载**：页面一点开就要能被 Target.getTargets 看见（attach 会等 attached），
  // 否则「点链接开新页」在有 4s 观察窗的驱动侧看起来像没开（2026-10-25 B 站实测：
  // 搜索页加载超过观察窗 ⇒ 自动跟页落空、wait_for 打在旧页上）。
  pages.push(p)
  const dropSelf = (why: string) => {
    const i = pages.indexOf(p)
    if (i >= 0) pages.splice(i, 1)
    void reportAudit('dead-page', `${origin} 拒登：${why}`)
  }
  if (wc.isLoading()) {
    await new Promise<void>((resolve) => {
      let done = false
      const fin = () => { if (!done) { done = true; resolve() } }
      wc.once('did-finish-load', fin)
      wc.once('did-fail-load', fin)
      setTimeout(fin, 8000)
    })
  }
  // 等 8 秒的窗口里 guest 可能已被渲染层销毁（关标签 / 面板卸载）：死页不许入表 ——
  // 入了就是「attach 失败被吞 + Runtime.enable 当场炸」那条实测链（2026-10-21）。
  if (wc.isDestroyed()) {
    dropSelf('等文档期间 guest 已销毁')
    throw new Error('guest 在登记前已被销毁（标签关得太快）')
  }
  try { wc.debugger.attach() } catch (e) {
    console.warn(`[shell-browser] attach 失败（${p.url}）：${String((e as Error)?.message || e)}`)
  }
  p.attached = wc.debugger.isAttached()
  p.title = String(wc.getTitle() || '')
  watchEvents(p)
  // 两条建页路（自己建的 / 认领来的）都从这儿过 —— 留痕只写一处才不会漏掉惰性那条
  void reportAudit('page', `${p.origin} ${p.targetId} attached=${p.attached} url=${p.url}`)
  return p
}

/**
 * 认领渲染层那颗「壳内槽」`<webview>` 的 guest。
 * ⚠ 只认领 session 就是 `SHELL_BROWSER_PARTITION` 的那一颗，而且判据是**主进程自己比对象身份**
 *   （实测 `wc.session === session.fromPartition(...)` 分得清，见 .tmp-shellbrowser/verify-gate.cjs），
 *   不信渲染层自报 id。认错一颗 = 助手开进用户的登录态里 —— 那正是 2026-10-08 那条裁定在防的事。
 *   隔离本身也实测过：独立 partition 的 guest 只看得见自己写的 cookie。
 * 导出给 main.ts：独立那颗「AI 浏览器」窗不在这里创建（创建时宿主可能还没起），
 * 由窗口装配点调一次，两颗窗的认领判据同一份。
 */
export function adoptGuests(win: BrowserWindow): void {
  // 幂等：这条监听按一次算一次（重复挂 = 同一个 guest 被登记两页，驱动就会在两页之间挑花眼）。
  // 调用方有两处：开机起宿主时、以及用户点开独立窗时 —— 两处都可能是同一颗主窗。
  if (listenedWindows.has(win)) return
  listenedWindows.add(win)
  win.webContents.on('did-attach-webview', (_e, guest) => {
    if (!isShellSlotWc(guest)) return
    // 同一颗 guest 重复上报（Electron 在挂载/重挂时可能发两次）⇒ 只登记一次：
    // 登记两页会让驱动在两颗同 wc 的 target 之间挑花眼（2026-10-25 实测：开窗后多出一颗空白标签）。
    if (pages.some((p) => !p.wc.isDestroyed() && p.wc.id === guest.id)) return
    // Agent 驱动的是后台标签/被别的应用遮住的窗：Chromium 会节流渲染与截图
    // （Page.captureScreenshot 在这种状态下**不报错而是永不返回**，2026-10-25 实测）。
    // 这一族天生要给 Agent 后台驱动，关掉节流是能力前提，不是性能调优。
    try { guest.setBackgroundThrottling(false) } catch (e) {
      console.warn(`[shell-browser] 关后台节流没成功（截图/后台操作可能变慢）：${String((e as Error)?.message || e)}`)
    }
    void registerPage(guest, null, win, String(guest.getURL() || 'about:blank'), 'adopted').then((p) => {
      console.log(`[shell-browser] 认领壳内槽 guest id=${guest.id} → ${p.targetId}`)
      notifyAdopted(p)
    })
  })
}

/**
 * 请独立窗的渲染层建一颗标签，并等它被 adoptGuests 认领。
 * 为什么要有超时：旧 dist 里没有这条监听，渲染层不会回话 —— 宿主不能因此把
 * 12s 的桥超时整段耗光（那会让 Agent 以为浏览器坏了）。4s 不到就由调用方走自建 view 的退路。
 */
function openRendererTab(win: BrowserWindow, url: string): Promise<ShellPage | null> {
  return new Promise((resolve) => {
    let done = false
    const finish = (p: ShellPage | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      const i = adoptionWaiters.indexOf(onAdopt)
      if (i >= 0) adoptionWaiters.splice(i, 1)
      resolve(p)
    }
    const onAdopt = (p: ShellPage) => {
      // 只认这颗窗认领来的页；别的窗（主窗里那颗节点面板）认领的页不算
      if (p.win === win) finish(p)
    }
    const timer = setTimeout(() => finish(null), 4000)
    adoptionWaiters.push(onAdopt)
    try {
      win.webContents.send('shell-browser:open-tab', { url })
    } catch (e) {
      console.warn(`[shell-browser] 请渲染层开标签没发出去：${String((e as Error)?.message || e)}`)
      finish(null)
    }
  })
}

/** 请渲染层切到某一颗 guest 对应的标签（按 webContents id 对，不信 URL —— 同页可以开两颗） */
function focusRendererTab(win: BrowserWindow, wc: WebContents): void {
  try {
    let url = ''
    try { url = String(wc.getURL() || '') } catch { /* 页已死就只带 id */ }
    win.webContents.send('shell-browser:focus-tab', { wcId: wc.id, url })
  } catch (e) {
    console.warn(`[shell-browser] 切标签通知没发出去：${String((e as Error)?.message || e)}`)
  }
}

/** 请渲染层关掉某一颗 guest 对应的标签（Agent 的 closeTarget 必须看得见结果） */
function closeRendererTab(win: BrowserWindow, wc: WebContents): void {
  try {
    let url = ''
    try { url = String(wc.getURL() || '') } catch { /* 页已死就只带 id */ }
    win.webContents.send('shell-browser:close-tab', { wcId: wc.id, url })
  } catch (e) {
    console.warn(`[shell-browser] 关标签通知没发出去：${String((e as Error)?.message || e)}`)
  }
}

/** 把已销毁的页从表里摘掉（渲染层关标签的 guest 会留下尸体，事件摘除漏网时这里兜底） */
function gcPages(): void {
  for (let i = pages.length - 1; i >= 0; i--) {
    try { if (pages[i].wc.isDestroyed()) pages.splice(i, 1) } catch { pages.splice(i, 1) }
  }
}

function pick(which: string): ShellPage | null {
  gcPages()
  if (!which) return pages[pages.length - 1] || null
  return pages.find((p) => p.sessionId === which || p.targetId === which) || null
}

/** 截图前的可见性闸门（T1 实测：隐藏态那条命令永不返回，不是报错）。
 *  2026-10-21 从「只挡不救」改成「先救再放」：restore + show + focus 之后窗口就在出帧了，
 *  capture 不再挂死 —— 「跑工作流要看得见浏览器在跑」本来就是同一条用户口径。 */
function visibilityBlock(p: ShellPage): string | null {
  const win = p.win
  if (!win || win.isDestroyed()) return '宿主窗口已经没了（壳是否退出？）'
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
  return null
}

/** 现成的壳内槽 guest（面板或独立窗里那颗 `<webview>`）—— 判据仍是 session 身份，不是渲染层自报 */
function findShellSlot(): WebContents | null {
  const ours = allWebContents.getAllWebContents().filter((w) => !w.isDestroyed() && isShellSlotWc(w))
  return ours.length ? ours[ours.length - 1] : null
}

/** 独立窗开出来到渲染层挂上 `<webview>` 之间的等待上限（那一屏的 JS 跑完才挂得上） */
const SHELL_SLOT_WAIT_MS = 4000

/**
 * 驱动的第一句话（Target.getTargets）期望"已经有一页"，这里把首页准备出来，顺序有讲究：
 *  ① 有现成的壳内槽 guest ⇒ 认领它（面板可能比宿主循环先起来，那样 'did-attach-webview' 会错过）；
 *  ② 连独立「AI 浏览器」窗都没有 ⇒ **替用户开出来**（口径：跑工作流就要打开我们自己的浏览器），
 *     再等渲染层把 `<webview>` 挂上；
 *  ③ 还等不到 ⇒ 才退回 老形态：在主窗兜底自建一颗 view。
 * 为什么不直接走 ③：那会在用户的应用界面上盖一块网页，正是这次要换掉的样子。
 */
async function ensureFirstPage(): Promise<void> {
  if (pages.length) return
  const host = hostWindow()
  if (!host || host.isDestroyed()) return
  const existing = findShellSlot()
  if (existing) {
    await registerPage(existing, null, getShellBrowserWindow() || host, String(existing.getURL() || 'about:blank'), 'adopted')
    return
  }
  if (!getShellBrowserWindow()) {
    try { showShellBrowserWindow() } catch (e) {
      console.warn(`[shell-browser] 独立浏览器窗开不出来：${String((e as Error)?.message || e)}`)
    }
    // 这扇窗是**运行时才出现**的：宿主开机时 adoptGuests 只挂到了主窗，新窗不补挂就永远
    // 收不到 did-attach-webview ⇒ Agent 新开的标签没人认领（2026-10-25 实测：只能 4s 后退回原生 view）。
    const opened = getShellBrowserWindow()
    if (opened && !opened.isDestroyed()) adoptGuests(opened)
    // 等的是**事件**，不是定长数：那颗 `<webview>` 要等独立窗的渲染层把那一屏 JS 跑完才挂得上，
    // 冷启动 / 刚重打包 / 机器正忙时"开窗后死等 4 秒"会经常抢跑（实测：同一套东西时好时坏）。
    // 两段都有界：等文档提交最多 SHELL_SLOT_WAIT_MS，之后再轮询同样时长 —— 不会无界挂着。
    const bw = getShellBrowserWindow()
    const bwc = bw && !bw.isDestroyed() ? bw.webContents : null
    if (bwc && bwc.isLoading()) {
      await new Promise<void>((resolve) => {
        let done = false
        const fin = () => { if (!done) { done = true; resolve() } }
        bwc.once('did-finish-load', fin)
        bwc.once('did-fail-load', fin)
        setTimeout(fin, SHELL_SLOT_WAIT_MS)
      })
    }
    const until = Date.now() + SHELL_SLOT_WAIT_MS
    while (Date.now() < until) {
      const g = findShellSlot()
      const w = getShellBrowserWindow()
      if (g && w) { await registerPage(g, null, w, String(g.getURL() || 'about:blank'), 'adopted'); return }
      await new Promise((r) => setTimeout(r, 150))
    }
    // 退回之前把"为什么认领不上"打在行里 —— 这条读数是下一步的判据，不是调试残骸：
    // 带我们这个 partition 的有几颗 = 0 ⇒ 那颗 `<webview>` 根本没挂出来（路由/挂载那一层的事）；
    // ≥1 却仍走到这里 ⇒ 是 `getShellBrowserWindow()` 没配上（认领循环要求**两者都在**）。
    const census = allWebContents.getAllWebContents().filter((w) => !w.isDestroyed())
    let ours = 0
    for (const w of census) { try { if (isShellSlotWc(w)) ours++ } catch { /* 单颗读不动不影响整条读数 */ } }
    console.warn(`[shell-browser] 独立窗的渲染层跑完后 ${SHELL_SLOT_WAIT_MS}ms 内仍没挂上壳内槽 ⇒ 自建 view 挂到${getShellBrowserWindow() ? '独立「AI 浏览器」窗' : '主窗（独立窗没开）'}｜此刻 webContents 共 ${census.length} 颗、带 ${SHELL_BROWSER_PARTITION} 的 ${ours} 颗、独立窗句柄=${getShellBrowserWindow() ? '在' : '无'}`)
  }
  // 兜底那条腿挂哪扇窗：**优先挂我们那扇独立「AI 浏览器」窗**，主窗只是最后没得选时的选择。
  // 为什么不是理所当然的事：认领不到壳内槽时，旧代码一律挂 `hostWindow()`（= 主窗），
  // 于是网页盖在应用界面上 —— 正是这一族要换掉的样子（见上面那段注释）。
  // `createPage` 本来就分两种布局（`isShellBrowserWindow(win)` 那条分支：让开顶部标题带+地址栏与底部读数栏），
  // 所以这里只是把选窗改对，不动它的算术。
  const sw = getShellBrowserWindow()
  const hw = sw && !sw.isDestroyed() ? sw : hostWindow()
  if (hw && !hw.isDestroyed()) await createPage('about:blank', hw)
}

/**
 * 把承载网页的那颗窗带上屏。为什么单列一件：
 * T1 实测窗口 hide/minimize 后 `Page.captureScreenshot` **不报错而是永不返回**，
 * 而"跑工作流就该看见浏览器在跑"是同一条用户口径 —— 导航来了就把窗带回前台。
 */
function reveal(p: ShellPage): void {
  const w = p.win
  if (!w || w.isDestroyed() || !isShellBrowserWindow(w)) return
  if (w.isMinimized()) w.restore()
  if (!w.isVisible()) w.show()
}

async function handle(frame: { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string }): Promise<{ result?: unknown; error?: string }> {
  const method = String(frame?.method || '')
  const params = (frame?.params || {}) as Record<string, unknown>
  const id = String(frame?.sessionId || '')

  if (method === 'Target.getTargets') {
    // 驱动的第一句话就是它，而它期望"已经有一页"。这里顺手把首页准备出来 ——
    // 否则驱动会空等 8 秒再走 createTarget（那段重试是给外部浏览器抢启动窗口用的）。
    gcPages() // 死页不进 targetInfos：驱动 attach 一颗已销毁的 target，下一句 Runtime.enable 必炸（实测 2026-10-21）
    await ensureFirstPage()
    // url/title 一律现读：建页那会儿它是 about:blank，之后每次导航都由驱动自己发，
    // 宿主不去同步就会一直报旧值（第一版就是这么把 `pages` 读数写成 about:blank 的）。
    for (const p of pages) {
      if (p.wc.isDestroyed()) continue
      p.url = String(p.wc.getURL() || p.url)
      p.title = String(p.wc.getTitle() || p.title)
    }
    // 实证留痕（2026-10-21 追「Object has been destroyed」）：targets 快照进 audit，
    // A/D = 页活/死 —— 驱动 attach 的对象与它随后死没死，看这条就够定位。
    void reportAudit('targets', pages.map((p) => `${p.targetId}(${p.origin}):${p.wc.isDestroyed() ? 'D' : 'A'}:${p.url.slice(0, 50)}`).join(' | ') || '(空)')
    return { result: { targetInfos: pages.map((p) => ({ targetId: p.targetId, type: 'page', url: p.url, title: p.title })) } }
  }
  if (method === 'Target.setDiscoverTargets') return { result: {} }
  if (method === 'Target.attachToTarget') {
    gcPages()
    const hit = pages.find((p) => p.targetId === String(params.targetId || ''))
    if (!hit) return { error: `找不到页 ${String(params.targetId)}（宿主这边只有 ${pages.length} 页）` }
    // 页可能“已入表但还在首次加载”（见 registerPageInner 的先入表）：driver 一 attach 就要用域命令，
    // 这里等 debugger 附上再回 sessionId，否则下一句 Runtime.enable 必报「没附上」（新页秒挂）。
    {
      const until = Date.now() + 8000
      while (!hit.attached && !hit.wc.isDestroyed() && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 100))
      }
      if (hit.wc.isDestroyed()) return { error: `页 ${hit.targetId} 在 attach 前已销毁` }
      if (!hit.attached) return { error: `页 ${hit.targetId} 的 debugger 8s 内没附上（页面可能卡在加载）` }
    }
    // Agent 选了哪一页，标签栏就切到哪一页（用户得看得见它在动哪一块）
    if (hit.origin === 'adopted') focusRendererTab(hit.win, hit.wc)
    void reportAudit('attach', `${hit.targetId}(${hit.origin}) wcDestroyed=${hit.wc.isDestroyed()}`)
    return { result: { sessionId: hit.sessionId } }
  }
  if (method === 'Target.detachFromTarget') return { result: {} }
  if (method === 'Target.createTarget') {
    // 宿主里只有一页、而那一页是**认领来的壳内槽**（独立窗里那颗 `<webview>`）⇒ 就把它当这条会话的页返回，
    // 不再往同一扇窗上叠第二块 view：叠上去会和那颗 guest 互相盖住，
    // 实测 `wait_for` 成、`scroll`/`screenshot` 双双失败、提取拿 0 行（docs §91）。
    // 驱动随后照样会对这个 targetId 发 `Page.navigate`，所以"开新页去节点上那个 url"这件事仍然成立。
    // 只复用**还停在空白首页**的那一颗：那是开窗时渲染层挂上的初始标签，复用它是为了不在
    // 第一次打开时叠出「空白页 + 目标页」两颗。已经有真页了还复用 = Agent 永远开不出第二颗标签
    // （2026-10-25 实测：browser_page_new 把当前页导航走，用户看不到它另开了一页）。
    const sole = pages.length === 1 ? pages[0] : null
    let soleBlank = false
    if (sole && sole.origin === 'adopted' && !sole.wc.isDestroyed()) {
      try { const u = String(sole.wc.getURL() || ''); soleBlank = u === '' || u === 'about:blank' } catch { soleBlank = false }
    }
    if (sole && sole.origin === 'adopted' && soleBlank) {
      void reportAudit('reuse', `Target.createTarget 复用空白首页 ${sole.targetId}`)
      return { result: { targetId: sole.targetId } }
    }
    // 与 ensureFirstPage 同一条选窗口径：有我们那扇独立「AI 浏览器」窗就先挂它，别盖用户的应用界面
    const sw = getShellBrowserWindow()
    const hw = sw && !sw.isDestroyed() ? sw : hostWindow()
    if (!hw || hw.isDestroyed()) return { error: '没有宿主窗口可挂这块 view（壳是否已退出？）' }
    const targetUrl = String(params.url || 'about:blank')
    // 独立窗活着 ⇒ 请渲染层建一颗**真标签**（标签栏看得见 Agent 开了什么），等它被认领再回 targetId。
    // 认领不到（旧 dist 没有这条监听 / 渲染层卡住）⇒ 落回宿主自建 view，不让整条会话陪等。
    if (sw && !sw.isDestroyed() && !sw.webContents.isDestroyed()) {
      adoptGuests(sw)
      const adopted = await openRendererTab(sw, targetUrl)
      if (adopted) {
        void reportAudit('tab-open', `渲染层真标签 ${adopted.targetId} ← ${targetUrl.slice(0, 80)}`)
        return { result: { targetId: adopted.targetId } }
      }
      void reportAudit('tab-open-fallback', `渲染层 4s 内没挂出新标签（可能旧 dist），退回宿主自建 view：${targetUrl.slice(0, 80)}`)
    }
    const p = await createPage(targetUrl, hw)
    return { result: { targetId: p.targetId } }
  }
  if (method === 'Target.closeTarget') {
    const i = pages.findIndex((p) => p.targetId === String(params.targetId || ''))
    if (i < 0) return { error: '要关的页不在宿主清单里' }
    const [p] = pages.splice(i, 1)
    soft('detach 已关的页', () => { if (p.wc.debugger.isAttached()) p.wc.debugger.detach() })
    // 认领来的 guest 归渲染层所有：宿主不替它拆挂载，但**要请渲染层关掉那颗标签** ——
    // 旧写法只从宿主清单里摘掉、标签栏还留着（Agent 的 browser_page_close 看着成功、页面还在）。
    if (p.origin === 'adopted') {
      closeRendererTab(p.win, p.wc)
      return { result: {} }
    }
    if (p.view) {
      const ownView = p.view
      soft('从窗口摘掉自己建的 view', () => { p.win.contentView.removeChildView(ownView) })
    }
    soft('关自己建的 webContents', () => { p.wc.close() })
    return { result: {} }
  }

  if (!ALLOWED_METHODS.has(method)) {
    void reportAudit('refuse', `${method}（不在 ALLOWED_METHODS）`)
    return { error: `宿主不代执行「${method}」—— 不在 shell-browser.ts 的 ALLOWED_METHODS 里。要放开就改那一处并说明理由，别在这儿加白名单式的宽容。` }
  }
  const p = pick(id)
  if (!p) return { error: '当前没有可操作的页（先 Target.createTarget 或由宿主建页）' }
  if (!p.attached) return { error: `页 ${p.targetId} 的 debugger 没附上（attach 失败或已被 DevTools 占用）` }
  if (method === 'Page.captureScreenshot') {
    const block = visibilityBlock(p)
    if (block) {
      void reportAudit('shot-blocked', block)
      return { error: block }
    }
    // 截图要求这颗标签真的在画：后台标签（display:none）即使关了节流也可能拿不到帧。
    // 先把对应标签切上台，再给一次合成的时间。
    if (p.origin === 'adopted') {
      focusRendererTab(p.win, p.wc)
      await new Promise((r) => setTimeout(r, 350))
    }
  }
  try {
    // 要跟页面真交互的帧（导航 / Input 鼠标键盘 / 截图）都先把窗带回前台 ——
    // 2026-10-21 实测：窗未显示时 **Input.dispatchMouseEvent(mouseWheel) 与 captureScreenshot 一样
    // 不报错而是永不返回**，一帧挂死就把串行循环拖瘫（后续帧全部桥超时）。「跑工作流要看得见
    // 浏览器在跑」是既定口径，交互前带前台正是它的落点。
    if (method === 'Page.navigate' || method === 'Page.reload' || method.startsWith('Input.') || method === 'Page.captureScreenshot') reveal(p)
    // 刻意**不**把 sessionId 传给 sendCommand：这里的"会话"是宿主自己编的页标识，
    // 每条命令本来就走那一页自己的 debugger 通道（T1 实测两种路由都通，取语义更直白的那个）。
    const result = await p.wc.debugger.sendCommand(method, params)
    return { result: result ?? {} }
  } catch (e) {
    const m = String((e as Error)?.message || e)
    // 帧打在一颗刚死的页上（Object has been destroyed）：当场摘尸 + 留痕，
    // 驱动的下一次 Target.getTargets 就会拿到活页 —— 不摘的话每一帧都死在同一颗上。
    if (m.includes('destroyed') || p.wc.isDestroyed()) {
      const i = pages.indexOf(p)
      if (i >= 0) pages.splice(i, 1)
      void reportAudit('dead-page', `${p.origin} ${p.targetId} 在 ${method} 时已销毁，已摘除（pages 剩 ${pages.length}）`)
    }
    return { error: m }
  }
}

async function claimLoop() {
  while (running && cfg) {
    let frame: unknown = null
    try {
      const got = await post('/api/shell-browser/claim', { waitMs: 20000 })
      frame = got?.frame || null
      // 有帧 = Agent 正在用这扇窗（独立窗「空闲销毁」判据见 shell-browser-window.ts）
      if (frame) noteShellBrowserFrame()
      if (!got?.ok) await new Promise((r) => setTimeout(r, 1000))
    } catch {
      // 后端没在跑 / 正在重启 ⇒ 退避重试，别把 CPU 烧在死循环上
      await new Promise((r) => setTimeout(r, 2000))
      continue
    }
    if (!frame) continue
    const f = frame as { id?: number; method?: string; sessionId?: string }
    // handle() 抛出去会**带走整条循环** —— 之后每一帧都没人应答，表现成"宿主没回话"而不是"某帧错了"
    // （实测就是这么死的：一帧抛了，后面 createTarget 直接 12s 超时）。所以这儿必须兜住，
    // 并且把真实原因作为该帧的错误送回去。
    let out: { result?: unknown; error?: string }
    try {
      // 单帧永不返回的防波堤（2026-10-21 实测：隐藏/离屏窗上 captureScreenshot 等命令**
      // 不报错而是永不返回**，串行循环就此卡死 —— 之后每一帧全部 12s 桥超时，链路整体瘫痪）。
      // race 到点就放弃那一帧、送回错误，循环照常领下一帧（放弃后旧 handle 若迟到，桥按 id 找不到人，如实丢）。
      out = await Promise.race([
        handle(f as never),
        new Promise<{ result?: unknown; error: string }>((resolve) => {
          const t = setTimeout(() => resolve({ error: `宿主处理 ${String(f.method)} 超过 15s 未应答，本帧放弃 —— 把 AI 浏览器窗带到前台后重试` }), FRAME_HANDLE_TIMEOUT_MS)
          const unref = (t as unknown as { unref?: () => void }).unref
          if (typeof unref === 'function') unref.call(t)
        }),
      ])
      if (out && out.error && String(out.error).includes('超过 15s')) {
        void reportAudit('frame-stuck', String(f.method))
      }
    } catch (e) {
      const msg = String((e as Error)?.message || e)
      console.warn(`[shell-browser] 处理帧 ${String(f.method)} 时抛错：${msg}`)
      void reportAudit('frame-error', `${String(f.method)}: ${msg}`)
      out = { error: `宿主处理 ${String(f.method)} 时抛错：${msg}` }
    }
    try {
      await post('/api/shell-browser/result', { id: Number(f.id), result: out.result, error: out.error })
    } catch (e) {
      console.warn(`[shell-browser] 回帧失败 id=${String(f.id)}：${String((e as Error)?.message || e)}`)
    }
  }
}

/**
 * 启动宿主。`getWindow()` 给一个已存在的窗口挂 view —— 传函数而不是实例，
 * 因为 PE3 之后主窗口可能被关掉重建（挂着旧实例就等于挂在一具尸体上）。
 */
export function startShellBrowserHost(o: { httpBase: string; token: string; getWindow: () => BrowserWindow | null }): void {
  if (running) return
  cfg = { httpBase: String(o.httpBase || '').replace(/\/$/, ''), token: String(o.token || '') }
  const probe = o.getWindow()
  if (!probe) { console.warn('[shell-browser] 没有主窗口，宿主暂不启动（等窗口建好再调一次）'); return }
  probeWindow = o.getWindow
  adoptGuests(probe)
  // 独立那颗「AI 浏览器」窗可能已经先于宿主存在（用户手工点开、或开机就预热过）——
  // 它的 did-attach-webview 早就发完了，所以这里要**补挂一次监听**，并顺手认领现有那颗壳内槽
  const dedicated = getShellBrowserWindow()
  if (dedicated && dedicated !== probe) {
    adoptGuests(dedicated)
    const g = findShellSlot()
    if (g) void registerPage(g, null, dedicated, String(g.getURL() || 'about:blank'), 'adopted')
      .catch((e) => console.warn(`[shell-browser] 认领独立窗的壳内槽失败：${String((e as Error)?.message || e)}`))
  }
  running = true
  loop = claimLoop()
}

/** 领帧循环在跑吗（main.ts 决定「打开独立窗时要不要顺手把宿主起来」） */
export function isShellBrowserHostRunning(): boolean {
  return running
}
