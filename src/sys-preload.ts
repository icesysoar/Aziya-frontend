'use strict'
/**
 * preload.ts — 把主进程注入的连接配置暴露给渲染进程，并提供窗口控制 API。
 * - __ICESY_CONFIG__：连接配置（httpBase/wsUrl/token/autoConnect）
 * - electron：窗口控制（minimize / toggleMax / close），仅 Electron 环境可用
 *
 * 产物说明：经 esbuild bundle 为 src/electron/out/preload.cjs（CJS，
 * sandbox:false 下主进程以 require 加载），webPreferences.preload 路径同目录。
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createProgressSubscription } from './updater-view.ts'
import { NODE_DELEGATE_IPC, type NodeDelegateRequest, type NodeDelegateResult } from './node-delegate.ts'
import { GRAPH_DELEGATE_IPC, type GraphDelegateProgressMessage, type GraphDelegateRequest, type GraphDelegateResponse } from './graph-delegate.ts'

// 2026-12-14 开发者工具面（用户拍板全开）：包作者/Agent 调试节点的截屏通道 —— 窄面只读（无参数、只拍主窗，主进程 capturePage）；装机态渲染层拍不了自己的合成帧，必须走主进程
contextBridge.exposeInMainWorld('__aziyaShellCapture', {
  page: () => ipcRenderer.invoke('shell:capture-page'),
})

contextBridge.exposeInMainWorld('__ICESY_CONFIG__', {
  // 2026-12-14 兜底：装机态 ICESY_HTTP_BASE/TOKEN 没人设 ⇒ 包拿空基址发相对请求 ⇒ file:// 下全变 file:///C:/api/…（实测 wq-blueprint 看板一次跑链 269 条 ERR_FILE_NOT_FOUND，把 Console 里真正的报错全淹了）。壳后端固定 8201（health/automation 全在这口），token 本机回环约定 mock —— 双双兜底，包照抄配置即得绝对地址
  httpBase: process.env.ICESY_HTTP_BASE || 'http://127.0.0.1:8201',
  wsUrl: process.env.ICESY_WS_URL || '',
  token: process.env.ICESY_TOKEN || 'mock',
  autoConnect: process.env.ICESY_AUTO_CONNECT === '1',
  // 主进程启动时检测 dist 构建产物落后于源码（消费方 dist-freshness.ts），
  distStale: process.env.OPENAZIYA_DIST_STALE === '1',
  // 节点白名单要**两侧同一个值**：主进程/后端读 env，渲染层读不到 process.env（envOf 在浏览器恒空串）⇒
  nodeAllowlist: process.env.AZIYA_NODE_ALLOWLIST || '',
  // 节点包来源：'' / 'bundled' = 编译期包表；'external' = 扫「安装目录旁 node-packages」那一格。
  // 装机与预览包由壳给 'external'（main.ts 那一条缺省 + preview.json），开发态留空 = 编译期那张。
  // http://127.0.0.1:8787 发，而界面 CSP 只写 `script-src 'self'` ⇒ 每一枚 import 失败。
  // 通道改成一枚只读自定义协议 `aziya-package:/` 之后才通（[[]] 选定、[[]] 落地、[[]] 收口）。
  nodePackagesMode: process.env.AZIYA_PACKAGES_MODE || '',
  // 外置包文件的取址前缀：壳注册的只读协议，只映射到包根那一格。
  // 空 = 没有这个协议（纯浏览器里跑渲染层），装载器退回后端那条 HTTP 口。
  packagesUrlBase: process.env.AZIYA_PACKAGES_URL_BASE || '',
  // 壳与原版主线是两个应用，任务栏/窗口列表上必须一眼分得清。
  packaged: process.env.AZIYA_PACKAGED === '1',
  // 开发档标记（2026-10-30）：主进程把 IS_DEV 归一成这一枚 env 递进来（判据只在主进程一处）。
  // 渲染层要它不是为了显示角标，是为了**开发态才恢复未保存的改动**（生产档维持现状：丢）。
  dev: process.env.AZIYA_DEV === '1',
  // C4D 式启动屏的可替换媒体：主进程扫 <userData>/splash/splash.* 后经只读协议 aziya-splash: 递进来
  splashMedia: (() => {
    const url = process.env.AZIYA_SPLASH_MEDIA || ''
    if (!/^aziya-splash:\/[a-z0-9._-]+$/i.test(url)) return null
    return { url, kind: /\.(mp4|webm)$/i.test(url) ? 'video' as const : 'image' as const }
  })(),
})

contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  platform: process.platform,
  /**
   * 拖进来的一枚 `File` → 它在盘上的**绝对路径**（参照物 `CP(dt,…)` 那一条要的就是这个；
   * 旧写法 `file.path` 在新版 Electron 已被移除）。
   * ⚠ 这一枚**只是路径解析**：`webUtils.getPathForFile` 必须在 preload/渲染侧同帧调用，
   *   不读文件、不写文件、不经过主进程 ⇒ 它不是一条新的读写面，只是一张名字表。
   *   账 （正文里 Ctrl/⌘ 拖入 = 只插链接不搬文件）。
   */
  getPathForFile: (file: File) => {
    try { return webUtils.getPathForFile(file) } catch { return '' }
  },
  minimize: () => ipcRenderer.invoke('win:minimize'),
  // 单节点执行委托（第一条窄路径）：点名节点（合并）经主进程 fork 的受控进程执行
  // 渲染层只递单节点输入、收结果信封；取消按 runId 发一条独立消息
  nodeDelegate: {
    run: (req: NodeDelegateRequest) => ipcRenderer.invoke(NODE_DELEGATE_IPC.run, req) as Promise<NodeDelegateResult>,
    cancel: (runId: string) => ipcRenderer.send(NODE_DELEGATE_IPC.cancel, { runId }),
  },
  // 整图执行委托（A03）：整图裸数据经主进程受控进程执行，取消按 runId
  graphDelegate: {
    run: (req: GraphDelegateRequest) => ipcRenderer.invoke(GRAPH_DELEGATE_IPC.run, req) as Promise<GraphDelegateResponse>,
    cancel: (runId: string) => ipcRenderer.send(GRAPH_DELEGATE_IPC.cancel, { runId }),
    // B05：订阅整图运行中的进度帧（节点开跑 / 显式进度），返回取消订阅
    onProgress: (cb: (message: GraphDelegateProgressMessage) => void) => {
      const handler = (_e: unknown, payload: unknown) => cb && cb(payload as GraphDelegateProgressMessage)
      ipcRenderer.on(GRAPH_DELEGATE_IPC.progress, handler as never)
      return () => { ipcRenderer.removeListener(GRAPH_DELEGATE_IPC.progress, handler as never) }
    },
  },
  toggleMax: () => ipcRenderer.invoke('win:toggle-max'),
  close: () => ipcRenderer.invoke('win:close'),
  // WindowControls.vue 调用此统一入口；映射到上面的具体方法
  windowControl: (action: string) => {
    if (action === 'minimize') return ipcRenderer.invoke('win:minimize')
    if (action === 'maximize') return ipcRenderer.invoke('win:toggle-max')
    if (action === 'close') return ipcRenderer.invoke('win:close')
    return undefined
  },
  onMaximizeChange: (cb: (v: boolean) => void) => {
    ipcRenderer.on('win:maximize-changed', (_e, v) => cb && cb(v))
  },
  // 启动小窗 → 正常窗：渲染层真实启动完成（或致命报错）时通知主进程扩窗
  bootFinish: () => ipcRenderer.invoke('boot:finish'),
  // 后端启动失败横幅：主进程判定重拉用尽后推 backend:state；返回取消订阅（渲染层随组件挂载/卸载）
  onBackendState: (cb: (payload: { state: 'up' | 'down'; reason?: string }) => void) => {
    const handler = (_e: unknown, payload: unknown) => cb && cb(payload as { state: 'up' | 'down'; reason?: string })
    ipcRenderer.on('backend:state', handler as never)
    return () => { ipcRenderer.removeListener('backend:state', handler as never) }
  },

  windowIsMaximized: () => ipcRenderer.invoke('win:is-maximized'),
  // 软件更新 (git 主线比对 + ff-only 快进; 主进程 updater.ts 实现)
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterUpdate: () => ipcRenderer.invoke('updater:update'),
  // 下载进度推送（横幅「下载中 45%」——主进程 updater:progress 通道）
  updaterOnProgress: (cb: (p: { percent: number; mbps: number }) => void) => createProgressSubscription(
    (event, handler) => ipcRenderer.on(event, handler),
    (event, handler) => ipcRenderer.removeListener(event, handler),
    cb,
  ),
  updaterRelaunch: () => ipcRenderer.invoke('updater:relaunch'),
  shellRestart: () => ipcRenderer.invoke('shell:restart'),
  updaterStartupNotice: () => ipcRenderer.invoke('updater:startup-notice'),
  // 运行时版本直传 (不过 IPC, 与 platform 同风格): 关于页「运行时」行的真相源 = process.versions
  runtimeVersions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
  },
  // 关注作者社媒链 (关于页): Electron 壳内 <a target=_blank> 不唤系统浏览器 (要么没反应,
  // shell.openExternal 交系统默认浏览器 (main.ts 'shell:openExternal' handle)。
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  // 只递绝对路径；存在性 / 普通文件 / 可执行后缀三道闸都在主进程（渲染层不做第二份判据）。
  openPath: (path: string) => ipcRenderer.invoke('shell:openPath', path),
  showItemInFolder: (path: string) => ipcRenderer.invoke('shell:showItemInFolder', path),
  // 原生目录选择（工作区「＋添加工作区」/ 仓库那一屏的「浏览」「打开本地仓库」）→ 绝对路径 | null
  // 标题可由调用方给；父窗由主进程按发消息那颗窗定（从独立仓库窗里点时框要挂在那扇窗上）
  pickDirectory: (p?: { title?: string }) => ipcRenderer.invoke('dialog:pick-directory', p || {}),
  // 原生单文件选择（节点包面板「导入 .azpkg」用）→ 绝对路径 | null；filters 由调用方给
  pickFile: (p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => ipcRenderer.invoke('dialog:pick-file', p || {}),
  // 原生多文件选择（节点包 ctx.pickFiles 用）→ [{path,name,size?}] | null；multi 决定是否允许多选（包侧走 ctx，不直摸 window.electron）
  pickFiles: (p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }>; multi?: boolean }) => ipcRenderer.invoke('dialog:pick-files', p || {}),
  // 原生系统通知（节点包 ctx.notify 用，contract r16）；包侧只经 ctx，不直摸 window.electron
  notify: (p?: { title?: string; body?: string; silent?: boolean }) => ipcRenderer.invoke('notify:show', p || {}),
  // 读本地文件文本（节点包 ctx.readFileText 用，contract-12）：入参是 pickFiles 回的绝对路径；主进程三道闸，失败回 null
  readFileText: (abs: string) => ipcRenderer.invoke('file:read-text', abs),
  // r36 写结果文件（节点包 ctx.files.writeText 用）：绝对路径/普通文件/≤20MB 由主进程判，回 { ok, path, bytes } | { ok:false, error }
  writeFileText: (abs: string, text: string) => ipcRenderer.invoke('file:write-text', abs, text),
  // 读本地图片为 data URL（节点包 ctx.readFileDataUrl 用）：主进程校验绝对路径/普通文件/图片白名单/大小上限
  readFileDataUrl: (abs: string, opts?: { maxBytes?: number }) => ipcRenderer.invoke('file:read-data-url', abs, opts || {}),
  // REQ-11 原生剪贴板写入（节点包 ctx.clipboard.writeText 用）：只递字符串，主进程 clipboard.writeText；非字符串主进程回 false
  clipboardWriteText: (text: string) => ipcRenderer.invoke('clipboard:write-text', text),
  // REQ-11 另存文本文件（节点包 ctx.saveTextFile 用）：主进程 showSaveDialog + 写文件；取消 {saved:false,canceled:true}
  saveTextFile: (opts: { title?: string; defaultName?: string; content: string; mime?: string }) => ipcRenderer.invoke('file:save-text', opts || {}),
  // 设置那一屏的独立窗口。开 = show（主进程已预热/没有则现装配），关 = hide 不销毁
  openSettingsWindow: () => ipcRenderer.invoke('settings:open-window'),
  closeSettingsWindow: () => ipcRenderer.invoke('settings:close-window'),
  // 「管理仓库」= 参照物那扇 vault 启动器：独立系统窗，不是主窗里的一层浮窗（同一套装配做法）
  openVaultsWindow: () => ipcRenderer.invoke('vaults:open-window'),
  closeVaultsWindow: () => ipcRenderer.invoke('vaults:close-window'),
  // 「日志」中心：本窗写入 → 主进程存档并广播（2026-12-04 起含发送窗回显，条目带 __echo/_uid 由渲染层去重）；dump 拉存量（开窗/启动时回放一次），onUpdate 订阅增量。渲染层入口见 execution-status.ts。
  logCenter: {
    append: (entry: unknown) => ipcRenderer.send('log-center:append', entry),
    dump: () => ipcRenderer.invoke('log-center:dump'),
    onUpdate: (cb: (entry: unknown) => void) => {
      ipcRenderer.on('log-center:append', (_e, entry) => cb && cb(entry))
    },
    // 少 onClear 那一半 ⇒ 主窗清了这扇，别的窗的屏上仍是旧的（两扇窗各说各话）。
    clear: () => ipcRenderer.invoke('log-center:clear'),
    onClear: (cb: () => void) => {
      ipcRenderer.on('log-center:clear', () => cb && cb())
    },
  },
  openLogsWindow: () => ipcRenderer.invoke('logs:open-window'),
  // 返回取消订阅函数（与 onShellBrowserOpenTab 同一形状）。
  onAuxSwitchTab: (cb: (tab: string) => void) => {
    const handler = (_e: unknown, tab: unknown) => cb(String(tab || ''))
    ipcRenderer.on('aux:switch-tab', handler as never)
    return () => { ipcRenderer.removeListener('aux:switch-tab', handler as never) }
  },
  // 从前切库只改**本窗**的内存 + localStorage ⇒ 回到主窗还是上一枚库（两扇窗各说各话）。
  // publish 只往别的窗发；收到的那一窗**不许往回发**（否则两扇窗来回甩，永不停）。
  kbVaultChanged: {
    publish: (id: string) => ipcRenderer.send('kb-vault:changed', String(id || '')),
    onChanged: (cb: (id: string) => void) => {
      const handler = (_e: unknown, id: unknown) => cb(String(id || ''))
      ipcRenderer.on('kb-vault:changed', handler as never)
      return () => { ipcRenderer.removeListener('kb-vault:changed', handler as never) }
    },
  },
  // 壳内那扇「AI 浏览器」独立窗（的落点窗）。开 = 装配+上屏+顺手起领帧宿主，关 = hide 不销毁
  openShellBrowser: (url?: string) => ipcRenderer.invoke('shell-browser:open-window', url ? { url } : {}),
  closeShellBrowser: () => ipcRenderer.invoke('shell-browser:close-window'),
  // B3 预览送对话：浏览器窗把「拾取到的元素」上报主进程 → 主窗包订阅；页面 console 同理
  shellBrowserReportPick: (p: Record<string, unknown>) => ipcRenderer.send('shell-browser:report-pick', p),
  onShellBrowserElementPick: (cb: (p: Record<string, unknown>) => void) => {
    const handler = (_e: unknown, p: Record<string, unknown>) => cb(p || {})
    ipcRenderer.on('shell-browser:element-pick', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:element-pick', handler as never) }
  },
  onShellBrowserConsole: (cb: (p: Record<string, unknown>) => void) => {
    const handler = (_e: unknown, p: Record<string, unknown>) => cb(p || {})
    ipcRenderer.on('shell-browser:console', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:console', handler as never) }
  },
  // P1-11 飞书桥（主进程持凭据/调 API）：包经 ctx.integrations.lark 使用
  larkStatus: () => ipcRenderer.invoke('shell-lark:status'),
  larkAuthorize: (scope: string) => ipcRenderer.invoke('shell-lark:authorize', { scope }),
  larkListDocs: (opts?: { query?: string; limit?: number }) => ipcRenderer.invoke('shell-lark:list-docs', opts || {}),
  larkListContacts: (opts?: { query?: string; limit?: number }) => ipcRenderer.invoke('shell-lark:list-contacts', opts || {}),
  larkFetchDoc: (id: string) => ipcRenderer.invoke('shell-lark:fetch-doc', { id: String(id || '') }),
  // 扩展管理（设置窗「扩展」页）：列已装 / 开（装载）/ 关（停用或移除）
  shellExtensionsList: () => ipcRenderer.invoke('shell-extensions:list'),
  shellExtensionsEnable: (dir: string) => ipcRenderer.invoke('shell-extensions:enable', dir),
  shellExtensionsDisable: (dir: string, removeDir = false) => ipcRenderer.invoke('shell-extensions:disable', { dir, removeDir }),
  // 这扇窗挂载后问一次「该落哪个地址」（读走即清，主进程不越过渲染层去驱动那颗 guest）
  shellBrowserStartUrl: () => ipcRenderer.invoke('shell-browser:start-url'),
  // ── 桌面宠物（pet-window.ts）：浮窗自己读状态/改开关与尺寸；主窗报「在不在跑」 ──
  // 而下一次 build 会用这份源覆盖那枚产物 —— 宠物麦克风就会回到「点了没人接」。
  petGetState: () => ipcRenderer.invoke('pet:get-state'),
  petSetEnabled: (enabled: boolean) => ipcRenderer.invoke('pet:set-enabled', enabled),
  petSetSize: (percent: number) => ipcRenderer.invoke('pet:set-size', percent),
  petOpenMain: () => ipcRenderer.invoke('pet:open-main'),
  /** 宠物身上的麦克风：拉起主窗并让全局语音引擎开始录音（Qoder 的 voice-requested 同义） */
  petVoice: () => ipcRenderer.invoke('pet:voice'),
  /** 宠物实体在窗口里的落点（透明区域点穿用；渲染层现量 DOM 后上报） */
  petSetHitRegions: (rects: unknown) => ipcRenderer.send('pet:hit-regions', rects),
  /** 主窗把本轮在不在跑报给宠物（主进程转给浮窗；不落盘） */
  petReportState: (state: unknown) => ipcRenderer.send('pet:report', state),
  petOnState: (cb: (v: unknown) => void) => {
    const handler = (_e: unknown, v: unknown) => cb(v)
    ipcRenderer.on('pet:state', handler as never)
    return () => { ipcRenderer.removeListener('pet:state', handler as never) }
  },
  /** 主窗侧监听「宠物喊我开始录音」 */
  petOnVoice: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('pet:voice-requested', handler as never)
    return () => { ipcRenderer.removeListener('pet:voice-requested', handler as never) }
  },
  /** 拖拽（pointer capture 自绘，Qoder 同款）：主进程按屏幕坐标换算窗口位置 */
  petDrag: (action: string, screenX: number, screenY: number) => ipcRenderer.send('pet:drag', { action, screenX, screenY }),
  /** 右键菜单交给主进程弹原生菜单（窗口里画会被小窗裁掉） */
  petContextMenu: (sizePercent: number) => ipcRenderer.send('pet:context-menu', { sizePercent }),
  /** 宠物身上的「停」：主进程转给主窗执行同一个停止 */
  petStop: () => ipcRenderer.send('pet:stop'),
  /** 主窗报语音阶段 + 音量（0..1）；主进程转给宠物 */
  petReportVoice: (state: unknown) => ipcRenderer.send('pet:voice-state', state),
  petOnVoiceState: (cb: (v: unknown) => void) => {
    const handler = (_e: unknown, v: unknown) => cb(v)
    ipcRenderer.on('pet:voice-state', handler as never)
    return () => { ipcRenderer.removeListener('pet:voice-state', handler as never) }
  },
  /** 光标相对宠物中心的偏移（眼神跟随；主进程每 120ms 量一次） */
  petOnPointerSample: (cb: (v: unknown) => void) => {
    const handler = (_e: unknown, v: unknown) => cb(v)
    ipcRenderer.on('pet:pointer-sample', handler as never)
    return () => { ipcRenderer.removeListener('pet:pointer-sample', handler as never) }
  },
  /** 主窗侧监听「宠物喊停」 */
  petOnStop: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('pet:stop-requested', handler as never)
    return () => { ipcRenderer.removeListener('pet:stop-requested', handler as never) }
  },
  shellBrowserSiteState: (url: string) => ipcRenderer.invoke('shell-browser:site-state', { url }),
  shellBrowserClearSite: (url: string) => ipcRenderer.invoke('shell-browser:clear-site', { url }),
  shellBrowserClearLogin: () => ipcRenderer.invoke('shell-browser:clear-login'),
  // Agent 在壳内新开一页 ⇒ 主进程请渲染层建一颗真标签（返回的是取消订阅函数）。
  // 不这么做的话新页只能由宿主叠一颗原生 view，标签栏看不见它，用户就不知道 Agent 开了什么。
  onShellBrowserOpenTab: (cb: (p: { url?: string }) => void) => {
    const handler = (_e: unknown, p: { url?: string }) => cb(p || {})
    ipcRenderer.on('shell-browser:open-tab', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:open-tab', handler as never) }
  },
  // 下载进度/结局（started / progress / completed / cancelled / interrupted）
  onShellBrowserDownload: (cb: (p: { state?: string; filename?: string; received?: number; total?: number; path?: string }) => void) => {
    const handler = (_e: unknown, p: Record<string, unknown>) => cb(p || {})
    ipcRenderer.on('shell-browser:download', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:download', handler as never) }
  },
  // Agent 切页 / 关页要落到标签栏上（按 webContents id 对上那一颗 `<webview>`）
  onShellBrowserFocusTab: (cb: (p: { wcId?: number }) => void) => {
    const handler = (_e: unknown, p: { wcId?: number }) => cb(p || {})
    ipcRenderer.on('shell-browser:focus-tab', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:focus-tab', handler as never) }
  },
  onShellBrowserCloseTab: (cb: (p: { wcId?: number }) => void) => {
    const handler = (_e: unknown, p: { wcId?: number }) => cb(p || {})
    ipcRenderer.on('shell-browser:close-tab', handler as never)
    return () => { ipcRenderer.removeListener('shell-browser:close-tab', handler as never) }
  },
  // 皮肤报给主进程：明暗（原生框）+ 顶栏那两个色（`titleBarOverlay` 能染色，原生标题栏不能）。
  setWindowTheme: (p: Record<string, string>) => ipcRenderer.invoke('win:set-theme', p),
})
