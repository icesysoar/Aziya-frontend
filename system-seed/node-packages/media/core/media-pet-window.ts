/**
 * pet-window.ts — 桌面宠物那扇浮窗（Electron 主进程侧）。
 * ============================================================================
 * 参照 Qoder CN 的 desktop-pet 面（asar 里那套 IPC：get/set-enabled、size-percent、
 * pointer-sample、voice-requested、activity 状态）做成我们自己的最小闭环：
 *  - 独立 frameless + transparent + alwaysOnTop 小窗（不进任务栏、不抢焦点地显示）；
 *  - 位置/大小/开关落盘（userData/pet-state.json），下次开机原位回来；
 *  - 点它身上的麦克风 = 拉起主窗并让输入栏开始录音（与 Qoder 的 voice-requested 同义）；
 *  - 主窗把「这一轮在不在跑」报过来，宠物据此换状态（想事情/待机）。
 * 判据（尺寸夹取、默认位置、状态读写）都是纯函数，能单测；窗口与 IPC 只做接线。
 */
import { BrowserWindow, ipcMain, screen, app, Menu } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { devUrl } from '../../../src/dev-url.ts'
export interface PetVisualState {
  running?: boolean
  statusText?: string
}
import {
  readPetState, writePetState, petWindowSize, petDefaultPosition, clampPetSize, petHitTest,
  type PetPersisted, type PetHitRect,
} from './media-pet-state.ts'
export type { PetPersisted }
export { clampPetSize, petWindowSize, petDefaultPosition, PET_BASE, PET_MIN_PERCENT, PET_MAX_PERCENT } from './media-pet-state.ts'
export interface PetSetupOptions {
  /** dev 下是 vite 的 pet.html URL；装机态是 dist/pet.html 的 file URL */
  url: string
  preload: string
  /** 取主窗（可能还没建好） */
  getMainWindow: () => BrowserWindow | null
  /** 开关/尺寸变了（托盘那份菜单要跟着重画） */
  onChange?: () => void
}

export interface PetController {
  window: () => BrowserWindow | null
  state: () => PetPersisted
  setEnabled: (enabled: boolean) => void
  setSize: (percent: number) => void
  show: () => void
  dispose: () => void
}

export function setupPetWindow(opts: PetSetupOptions): PetController {
  const file = path.join(app.getPath('userData'), 'pet-state.json')
  let state = readPetState(file)
  let win: BrowserWindow | null = null
  let visual: PetVisualState = {}
  /** 宠物实体在窗口里的落点（渲染层现量；空 = 整窗都算实体） */
  let hitRects: PetHitRect[] = []
  let ignoring = false
  /** 拖拽起点（渲染层 pointer capture 报 screenX/screenY，这里换算窗口位置） */
  let dragOrigin: { winX: number; winY: number; sx: number; sy: number } | null = null

  const save = (): void => { writePetState(file, state) }

  const applyIgnore = (next: boolean): void => {
    if (!win || win.isDestroyed()) { ignoring = false; return }
    if (next === ignoring) return
    try {
      win.setIgnoreMouseEvents(next, { forward: true })
      ignoring = next
    } catch { ignoring = false }
  }

  /**
   * 透明区域的点穿 + 眼神跟随（Qoder 那套 pointer-sample 的同义）：
   * 鼠标每 120ms 量一次，不在宠物实体上就让这扇窗忽略鼠标（forward 仍把移动事件送进来，
   * 于是移回宠物身上还能被认出来）；同时把「光标相对宠物中心的偏移」推给渲染层，
   * 宠物据此转头看鼠标（Qoder 的 look-000…337.5 十六向表情，我们用瞳孔位移实现）。
   * 量不到/清单为空 ⇒ 一律不穿透。
   */
  const watchPointer = (): ReturnType<typeof setInterval> => {
    const t = setInterval(() => {
      if (!win || win.isDestroyed() || !win.isVisible()) return
      const b = win.getBounds()
      const p = screen.getCursorScreenPoint()
      const cx = b.x + b.width / 2
      const cy = b.y + b.height / 2
      const dx = p.x - cx
      const dy = p.y - cy
      const hovering = p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
      const tracking = Math.hypot(dx, dy) > 40 && Math.abs(dx) <= 400 && Math.abs(dy) <= 400
      try { win.webContents.send('pet:pointer-sample', { dx, dy, tracking, hovering }) } catch { /* 窗还在加载 */ }
      if (!dragOrigin) applyIgnore(!petHitTest(hitRects, p.x - b.x, p.y - b.y))
    }, 120)
    t.unref?.()
    return t
  }
  let pointerTimer: ReturnType<typeof setInterval> | null = null

  const create = (): void => {
    const size = petWindowSize(state.sizePercent)
    const pos = Number.isFinite(state.x) && Number.isFinite(state.y)
      ? { x: Number(state.x), y: Number(state.y) }
      : petDefaultPosition(screen.getPrimaryDisplay().workArea, size)
    win = new BrowserWindow({
      width: size.width,
      height: size.height,
      x: pos.x,
      y: pos.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      title: 'Aziya 桌面宠物',
      webPreferences: {
        preload: opts.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    try {
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } catch { /* 平台不支持就退回普通置顶 */ }
    void win.loadURL(opts.url)
    win.once('ready-to-show', () => {
      if (state.enabled && win) win.showInactive()
    })
    win.on('moved', () => {
      if (!win || dragOrigin) return
      const [x, y] = win.getPosition()
      state = { ...state, x, y }
      save()
    })
    win.on('closed', () => { win = null; if (pointerTimer) { clearInterval(pointerTimer); pointerTimer = null } })
  }

  const ensure = (): BrowserWindow | null => {
    if (!win) create()
    return win
  }

  const show = (): void => {
    const w = ensure()
    if (!w) return
    if (w.isMinimized()) w.restore()
    applyIgnore(false)
    w.showInactive()
    if (!pointerTimer) pointerTimer = watchPointer()
  }

  const hide = (): void => {
    applyIgnore(false)
    if (win) win.hide()
  }

  const setEnabled = (enabled: boolean): void => {
    state = { ...state, enabled: !!enabled }
    save()
    if (state.enabled) show()
    else hide()
    opts.onChange?.()
  }

  const setSize = (percent: number): void => {
    state = { ...state, sizePercent: clampPetSize(percent) }
    save()
    if (!win) return
    const size = petWindowSize(state.sizePercent)
    const [x, y] = win.getPosition()
    win.setSize(size.width, size.height, false)
    // 缩小时不让它跑出屏幕右下角
    const area = screen.getDisplayMatching({ x, y, width: size.width, height: size.height }).workArea
    const nx = Math.min(Math.max(x, area.x), area.x + area.width - size.width)
    const ny = Math.min(Math.max(y, area.y), area.y + area.height - size.height)
    if (nx !== x || ny !== y) win.setPosition(Math.round(nx), Math.round(ny))
    opts.onChange?.()
  }

  const openMain = (): void => {
    const main = opts.getMainWindow()
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  }

  const askVoice = (): void => {
    openMain()
    const main = opts.getMainWindow()
    main?.webContents.send('pet:voice-requested')
  }

  ipcMain.handle('pet:get-state', () => ({ ...state, ...visual }))
  ipcMain.handle('pet:set-enabled', (_e, enabled: unknown) => { setEnabled(enabled !== false); return { ...state } })
  ipcMain.handle('pet:set-size', (_e, percent: unknown) => { setSize(Number(percent)); return { ...state } })
  ipcMain.handle('pet:open-main', () => { openMain(); return true })
  ipcMain.handle('pet:voice', () => { askVoice(); return true })
  // 拖拽走 pointer capture 自绘（Qoder 同款 dragStart/dragMove/dragEnd）：CSS 的 app-region
  // 拖拽拿不到方向与速度，宠物只能是「被拖的一张贴纸」；这里能顺势换 running-left/right。
  ipcMain.on('pet:drag', (e, payload: { action?: string; screenX?: number; screenY?: number } | undefined) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const action = String(payload?.action || '')
    if (action === 'start') {
      const [x, y] = win.getPosition()
      dragOrigin = { winX: x, winY: y, sx: Number(payload?.screenX) || 0, sy: Number(payload?.screenY) || 0 }
      applyIgnore(false)
      return
    }
    if (action === 'move' && dragOrigin) {
      const nx = Math.round(dragOrigin.winX + (Number(payload?.screenX) || 0) - dragOrigin.sx)
      const ny = Math.round(dragOrigin.winY + (Number(payload?.screenY) || 0) - dragOrigin.sy)
      win.setPosition(nx, ny)
      return
    }
    if (action === 'end') {
      dragOrigin = null
      const [x, y] = win.getPosition()
      const size = win.getBounds()
      const area = screen.getDisplayMatching({ x, y, width: size.width, height: size.height }).workArea
      const nx = Math.min(Math.max(x, area.x), area.x + area.width - size.width)
      const ny = Math.min(Math.max(y, area.y), area.y + area.height - size.height)
      if (nx !== x || ny !== y) win.setPosition(Math.round(nx), Math.round(ny))
      const [fx, fy] = win.getPosition()
      state = { ...state, x: fx, y: fy }
      save()
    }
  })
  // 右键：原生菜单（窗内画会被 220×260 的小窗裁掉；Qoder 也是系统菜单）
  ipcMain.on('pet:context-menu', (e, payload: { sizePercent?: number } | undefined) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const current = clampPetSize(payload?.sizePercent ?? state.sizePercent)
    const template: Parameters<typeof Menu.buildFromTemplate>[0] = [
      { label: '尺寸', enabled: false },
      ...[60, 80, 100, 120, 150].map((p) => ({
        label: `${p}%`,
        type: 'radio' as const,
        checked: current === p,
        click: () => setSize(p),
      })),
      { type: 'separator' },
      { label: '打开主窗口', click: () => openMain() },
      ...(visual.running ? [{ label: '停止这一轮', click: () => { try { opts.getMainWindow()?.webContents.send('pet:stop-requested') } catch { /* 主窗没了 */ } } }] : []),
      { label: '隐藏宠物', click: () => setEnabled(false) },
    ]
    Menu.buildFromTemplate(template).popup({ window: win })
  })
  // 宠物身上的「停」：转给主窗执行同一个 stopRun（界面上那颗停止钮的同一条路）
  ipcMain.on('pet:stop', (e) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    try { opts.getMainWindow()?.webContents.send('pet:stop-requested') } catch { /* 主窗没了 */ }
  })
  // 主窗输入栏把语音阶段/音量报过来，转给宠物（听的时候宠物戴耳机、声波跟着音量走）
  ipcMain.on('pet:voice-state', (_e, payload: { phase?: unknown; level?: unknown; caption?: unknown } | undefined) => {
    const phase = typeof payload?.phase === 'string' ? payload.phase : 'idle'
    const level = Number(payload?.level)
    // 语音通话时把「她正说到哪一句」一起带过去：宠物头顶的字幕跟朗读走（Qoder 的 caption 同义）
    const caption = typeof payload?.caption === 'string' ? payload.caption.slice(0, 120) : ''
    try {
      win?.webContents.send('pet:voice-state', {
        phase,
        ...(Number.isFinite(level) ? { level: Math.max(0, Math.min(1, level)) } : {}),
        ...(caption ? { caption } : {}),
      })
    } catch { /* 窗没了 */ }
  })
  ipcMain.on('pet:hit-regions', (e, rects: unknown) => {
    // 只认宠物自己那扇窗报的落点（主窗也可能有同名桥）
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    hitRects = Array.isArray(rects)
      ? rects.slice(0, 24).map((r) => {
          const o = (r || {}) as Partial<PetHitRect>
          return { x: Number(o.x), y: Number(o.y), w: Number(o.w), h: Number(o.h) }
        }).filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0)
      : []
  })
  ipcMain.on('pet:report', (_e, payload: PetVisualState | undefined) => {
    visual = {
      running: payload?.running === true,
      ...(typeof payload?.statusText === 'string' ? { statusText: payload.statusText } : {}),
    }
    try { win?.webContents.send('pet:state', { ...state, ...visual }) } catch { /* 窗没了 */ }
  })

  if (state.enabled) show()

  return {
    window: () => win,
    state: () => ({ ...state }),
    setEnabled,
    setSize,
    show,
    dispose: () => {
      if (pointerTimer) { clearInterval(pointerTimer); pointerTimer = null }
      try { win?.destroy() } catch { /* 已关 */ }
      win = null
    },
  }
}

/** 装机/开发两档的 pet.html 落点（主进程只认这一处；开发态基址与主窗同源） */
export function petPageUrl(dev: boolean, projectRoot: string): string {
  return dev ? devUrl('pet.html') : pathToFileURL(path.join(projectRoot, 'dist', 'pet.html')).toString()
}
