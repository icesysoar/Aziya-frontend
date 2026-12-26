<!--
  src/views/ShellBrowserView.vue — 应用壳那扇独立的「AI 浏览器」窗（落点窗）
  ============================================================================
  2026-10-25 正规化改版（用户口径：跟真实浏览器差距太大 / 要支持登录 / Agent 要能操作）：
  ① 顶部工具行 36（= SHELL_BROWSER_CHROME_H）+ 左侧竖向标签栏 168（= SHELL_BROWSER_TAB_RAIL_W）
     + 底部状态栏 20（= SHELL_BROWSER_STATUS_H）。标签按用户 2026-10-25 口径移到左侧按钮列，
     可一键折叠成 48px 图标栏；查找栏按需插入，不占常驻高度。
  ② 工具排补齐真实浏览器的要件：后退 / 前进 / 刷新-停止同位 / 站点信息 / 地址 / 收藏星 /
     身份徽章 / Agent 状态 / 登录（站点登录态） / 菜单。菜单里有历史、下载、查找、
     缩放、开发者工具、清除登录数据。收藏星不再另存一份书签：点一下就往主页当前分组
     加一颗快捷方式，再点一下从主页移除（2026-10-26 用户口径：收藏页面去掉，收藏就落主页）。
  ③ 登录 = 壳内 partition（persist:）自带的持久 cookie/localStorage；这一屏只是把
     「这一站登没登录 / 怎么退出」摆出来。**Agent 与本窗共用同一登录态** —— 界面里明说。
  ④ Agent 操作可见：宿主读数（领帧、认领页数、最近留痕）进「Agent」面板；Agent 新开页
     会由主进程请这一屏建一颗真标签（onShellBrowserOpenTab），标签栏看得见它在开什么。
  ⑤ 多标签 = 每颗 tab 一颗 <webview>（同 partition），切换只动 display 不销毁。
     webview 用手工 createElement 挂（Vue 模板解析未知标签会警告）。
  ⑥ 标签分组（2026-10-30 用户口径「照 Eagle 把 Tab 打组复刻过来」）：组头是蓝胶囊
     （折叠箭头 + 组名），右侧 ＋（组内新建）/ ✏（重命名），组内标签用蓝竖线缩进。
     右键标签可新建分组 / 移入 / 移出；拖标签到组头也能入组；组头右键可重命名 / 解散。
     ⋮ 菜单里也有「标签组」入口（Edge 同形）：子菜单 = 创建新选项卡组（Alt+Shift+P）+ 已有分组。
     分组连同组内标签会存 localStorage（azb-tab-groups-v1），下次打开一起回来 ——
     恢复的标签在后台加载、不抢当前页；未分组标签仍不跨重启（与原来一致）。

  既有契约（src/tests/unit/shell-browser-view.test.ts 钉着，改版不许动）：
    · 取起始地址的 IPC 失败也必须把 <webview> 挂上（about:blank 落主页）；
    · 初始槽 partition = SHELL_BROWSER_PARTITION；
    · .azb-brand 带窗名、.azb-bar / .azb-view 存在、.azb-badge 文案恰为 SHELL_BROWSER_LABEL；
    · 宿主读数拿不到时 .azb-status__host 说「宿主未响应」，不写「连接中」。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  SHELL_BROWSER_PARTITION, SHELL_BROWSER_TITLE,
} from './sys-shell-browser-shared.ts'
import { WEB_MODEL_PAGE_SCRIPT } from '../node-packages/net/core/net-web-model-adapters.ts'
import { POINT_PICK_INJECTED_FN, STOP_PICK_INJECTED_FN, HIGHLIGHT_INJECTED_FN } from './core-element-picker.ts'
import WindowControls from './ui-WindowControls.vue'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
import {
  autoPlace,
  computeColumns,
  fitToColumns,
  findFitPosition,
  gridRows,
  gridWidth,
  moveItem,
  resizeItem,
  type GridMovable,
  type GridRect,
} from './core-home-grid.ts'
const IS_ELECTRON = typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent)

interface ElectronBridge {
  shellBrowserStartUrl?: () => Promise<any>
  shellBrowserSiteState?: (url: string) => Promise<any>
  shellBrowserClearSite?: (url: string) => Promise<any>
  shellBrowserClearLogin?: () => Promise<any>
  onShellBrowserOpenTab?: (cb: (p: { url?: string }) => void) => (() => void) | void
  onShellBrowserFocusTab?: (cb: (p: { wcId?: number; url?: string }) => void) => (() => void) | void
  onShellBrowserCloseTab?: (cb: (p: { wcId?: number; url?: string }) => void) => (() => void) | void
  onShellBrowserDownload?: (cb: (p: { state?: string; filename?: string; received?: number; total?: number; path?: string }) => void) => (() => void) | void
  openShellBrowser?: (u?: string) => Promise<unknown>
  closeShellBrowser?: () => void
  shellBrowserReportPick?: (p: Record<string, unknown>) => void
}
const bridge = (): ElectronBridge => ((window as any).electron || {}) as ElectronBridge

/** 标签分组（Eagle 侧栏那种打组：蓝胶囊组头 + 竖线缩进的组内标签） */
interface WbTabGroup {
  id: number
  name: string
  collapsed: boolean
}

/** 一颗标签 = 一颗活着的 <webview>（切走只藏不毁，页面状态保留） */
interface WbTab {
  id: number
  el: HTMLElement
  title: string
  url: string
  loading: boolean
  fav: string
  zoom: number
  /** 所属分组（分组与组内标签会存 localStorage，重启后一起恢复；未分组标签不跨重启） */
  groupId?: number
  /** Electron 的 webContents id —— 宿主按它通知「切到/关掉这一颗标签」 */
  wcId?: number
}

interface HistoryEntry { title: string; url: string; ts: number }
interface DownloadEntry { filename: string; state: string; received: number; total: number; ts: number }

const host = ref<HTMLElement | null>(null)
const tabs = ref<WbTab[]>([])
const activeId = ref(0)
const urlInput = ref('')
const curUrl = ref('')
const curTitle = ref('')
const loading = ref(false)
const hostStats = ref<{ running: boolean; pages: number; hostPolls: number; audit: Array<{ ts: number; kind: string; detail: string }> } | null>(null)

/** 右侧抽屉：'' = 关 */
const panel = ref<'' | 'agent' | 'history' | 'downloads'>('')

/* ── 元素拾取（2026-11-08）：页内点选 → 按名存进元素库 → 流程里写 `库:名字` 复用 ── */
interface ElementPickResult {
  cancelled?: boolean
  selector: string
  xpath?: string
  text?: string
  anchor_count?: number
  tag?: string
  url?: string
  title?: string
  box?: { x: number; y: number; w: number; h: number }
}
const picking = ref(false)
const pickResult = ref<ElementPickResult | null>(null)
const pickName = ref('')
const pickGroup = ref('')
const pickCriteria = ref('')
const pickMsg = ref('')
const pickSaved = ref(false)
const pickBusy = ref(false)
/** 每次拾取/取消都 +1：晚回来的旧 Promise 不许覆盖新一轮的界面状态 */
let pickToken = 0
/**
 * 左侧标签栏（2026-10-25 用户口径：像参考浏览器那样）
 *  - 默认只露一条图标；**点一下标签栏展开、鼠标移开自动收起**（悬停展开会卡，已去掉）；
 *  - 想常驻就点固定；拖动内缘可调宽；左右两侧可放；样式/尺寸可调；
 *  - 中键点标签 = 关标签（浏览器习惯）。
 */
interface RailPrefs {
  side: 'left' | 'right'
  autoHide: boolean
  pinned: boolean
  width: number
  style: 'card' | 'minimal' | 'pill'
  size: 'compact' | 'normal' | 'large'
}
const RAIL_PREFS_KEY = 'azb-rail-v2'
function loadRailPrefs(): RailPrefs {
  const out: RailPrefs = { side: 'left', autoHide: true, pinned: false, width: 220, style: 'card', size: 'normal' }
  try {
    const doc = JSON.parse(localStorage.getItem(RAIL_PREFS_KEY) || 'null')
    if (doc) {
      if (doc.side === 'right') out.side = 'right'
      out.autoHide = doc.autoHide !== false
      out.pinned = doc.pinned === true
      out.width = Math.max(180, Math.min(320, Number(doc.width) || 220))
      if (doc.style === 'minimal' || doc.style === 'pill') out.style = doc.style
      if (doc.size === 'compact' || doc.size === 'large') out.size = doc.size
    } else {
      out.width = Math.max(180, Math.min(320, Number(localStorage.getItem('azb-rail-width')) || 220))
    }
  } catch { /* 坏档用缺省 */ }
  return out
}
const rail = reactive<RailPrefs>(loadRailPrefs())
/** 展开由「点击标签栏」触发（2026-10-25 用户口径：悬停展开会卡），移开自动收起 */
const railOpened = ref(false)
let railLeaveTimer: ReturnType<typeof setTimeout> | null = null
const railExpanded = computed(() => rail.pinned || !rail.autoHide || railOpened.value)
const railStyleVars = computed<Record<string, string>>(() => ({ '--rail-w': `${rail.width}px` }))
const railClass = computed(() => [
  'azb-rail',
  `azb-rail--style-${rail.style}`,
  `azb-rail--size-${rail.size}`,
  {
    'azb-rail--open': railExpanded.value,
    'azb-rail--side-right': rail.side === 'right',
    'azb-rail--resizing': railResizing.value,
  },
])
watch(rail, () => { try { localStorage.setItem(RAIL_PREFS_KEY, JSON.stringify(rail)) } catch { /* 存不进去只影响下次启动 */ } }, { deep: true })
function onRailClick(): void {
  if (railLeaveTimer) { clearTimeout(railLeaveTimer); railLeaveTimer = null }
  railOpened.value = true
}
function onRailLeave(): void {
  if (rail.autoHide && !rail.pinned) {
    if (railLeaveTimer) clearTimeout(railLeaveTimer)
    railLeaveTimer = setTimeout(() => { railOpened.value = false; railLeaveTimer = null }, 180)
  }
}
function toggleRailPin(): void {
  rail.pinned = !rail.pinned
  if (rail.pinned) railOpened.value = false
}
function setRailWidth(w: number): void {
  rail.width = Math.max(180, Math.min(320, Number(w) || 220))
}
function onRailWidthInput(e: Event): void {
  setRailWidth(Number((e.target as HTMLInputElement).value))
}
const railResizing = ref(false)
function startRailResize(e: MouseEvent): void {
  if (!railExpanded.value) return
  e.preventDefault()
  railResizing.value = true
  const startX = e.clientX
  const startW = rail.width
  const move = (ev: MouseEvent) => {
    const delta = rail.side === 'right' ? startX - ev.clientX : ev.clientX - startX
    rail.width = Math.max(180, Math.min(320, startW + delta))
  }
  const up = () => {
    railResizing.value = false
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}
function onTabAux(e: MouseEvent, id: number): void {
  if (e.button === 1) { e.preventDefault(); closeTab(id) }
}

const menuOpen = ref(false)
const loginOpen = ref(false)
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null

/** 登录态：当前站点在壳内 partition 里有多少 cookie（0 = 没登录过/已退出） */
const siteState = ref<{ supported: boolean; cookies: number; names: string[]; domains: string[] } | null>(null)
let siteStateSeq = 0
let siteStateTimer: ReturnType<typeof setTimeout> | null = null

/** 查找栏 */
const findOpen = ref(false)
const findText = ref('')
const findHits = ref(0)
const findIndex = ref(0)

/** 历史 / 下载（本地持久：历史进 localStorage；下载只在本次会话） */
const HISTORY_KEY = 'aziya-browser-history'
const history = ref<HistoryEntry[]>(loadHistory())
const downloads = ref<DownloadEntry[]>([])
const historyQuery = ref('')

let tabSeq = 0
let statsTimer: ReturnType<typeof setInterval> | null = null
let offOpenTab: (() => void) | null = null
let offFocusTab: (() => void) | null = null
let offCloseTab: (() => void) | null = null
let offDownload: (() => void) | null = null
const closedStack: string[] = []

/* ── 标签分组（用户 2026-10-30：照 Eagle 侧栏的打组） ─────────────────
 * 组头 = 蓝胶囊（折叠箭头 + 组名）+ 组内新建 / 重命名；组内标签用蓝竖线缩进。
 * 分组和组内标签存 localStorage（azb-tab-groups-v1）：下次打开组头与成员一起回来
 * （成员在后台加载、不抢当前页）；未分组标签仍不跨重启（与原来一致）。
 * 入口：右键标签（新建 / 移入 / 移出分组）、组头右键（重命名 / 解散）、拖标签到组头、组头「＋」。 */
const tabGroups = ref<WbTabGroup[]>([])
let groupSeq = 0
const editingGroupId = ref(0)
const groupNameDraft = ref('')
const dragTabId = ref(0)
const dragOverGroup = ref(0)
const tabMenuOpen = ref(false)
const tabMenuPos = reactive({ x: 0, y: 0 })
const tabMenuTabId = ref(0)
const groupMenuOpen = ref(false)
const groupMenuPos = reactive({ x: 0, y: 0 })
const groupMenuId = ref(0)
const menuTab = computed(() => tabs.value.find((t) => t.id === tabMenuTabId.value) || null)
const groupMenuGroup = computed(() => tabGroups.value.find((g) => g.id === groupMenuId.value) || null)
/** ⋮ 菜单里「标签组」那格的子菜单（Edge 同形：创建新选项卡组 + 已有分组） */
const groupSubOpen = ref(false)
const groupSubPos = reactive({ x: 0, y: 0 })

/** 持久化的分组：组头三格 + 组内标签的 url/title/fav（重启后按这份把组和标签一起放回来） */
interface SavedTabGroup { id: number; name: string; collapsed: boolean; tabs: Array<{ url: string; title: string; fav: string }> }
const TAB_GROUPS_KEY = 'azb-tab-groups-v1'
function loadSavedTabGroups(): SavedTabGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TAB_GROUPS_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((g: any) => g && Number.isInteger(g.id) && g.id > 0 && typeof g.name === 'string' && g.name.trim())
      .map((g: any) => ({
        id: Number(g.id),
        name: String(g.name),
        collapsed: g.collapsed === true,
        tabs: (Array.isArray(g.tabs) ? g.tabs : [])
          .filter((t: any) => t && typeof t.url === 'string' && t.url)
          .map((t: any) => ({ url: String(t.url), title: String(t.title || ''), fav: String(t.fav || '') })),
      }))
  } catch { return [] }
}
const savedGroups = loadSavedTabGroups()
const groupSnapshot = computed<SavedTabGroup[]>(() => tabGroups.value.map((g) => ({
  id: g.id,
  name: g.name,
  collapsed: g.collapsed,
  tabs: tabs.value.filter((t) => t.groupId === g.id).map((t) => ({ url: t.url, title: t.title, fav: t.fav })),
})))
watch(groupSnapshot, (v) => {
  try { localStorage.setItem(TAB_GROUPS_KEY, JSON.stringify(v)) } catch { /* 存不进去只影响下次恢复 */ }
}, { deep: true })
/** 开机把上次的分组放回来：组头 + 组内标签（后台加载、不抢当前页；未分组标签不恢复） */
function restoreTabGroups(): void {
  if (!savedGroups.length) return
  for (const sg of savedGroups) {
    const g = reactive<WbTabGroup>({ id: sg.id, name: sg.name, collapsed: sg.collapsed })
    tabGroups.value.push(g)
    for (const st of sg.tabs) {
      const t = createTab(st.url, false, false, true)
      t.groupId = g.id
      if (st.title) t.title = st.title
      t.fav = st.fav
    }
  }
  groupSeq = Math.max(groupSeq, ...savedGroups.map((g) => g.id))
}

/** 侧栏要画的行走两档：整组（组头 + 组内标签）在前，未分组标签在后 —— 与 Eagle「组在上」同形 */
type RailRow =
  | { kind: 'group'; key: string; group: WbTabGroup; members: WbTab[] }
  | { kind: 'tab'; key: string; tab: WbTab }
const railRows = computed<RailRow[]>(() => {
  const rows: RailRow[] = []
  for (const g of tabGroups.value) {
    rows.push({ kind: 'group', key: `g${g.id}`, group: g, members: tabs.value.filter((t) => t.groupId === g.id) })
  }
  for (const t of tabs.value) {
    if (!t.groupId || !tabGroups.value.some((g) => g.id === t.groupId)) rows.push({ kind: 'tab', key: `t${t.id}`, tab: t })
  }
  return rows
})

function nextGroupName(): string {
  const used = new Set(tabGroups.value.map((g) => g.name))
  let n = 1
  while (used.has(`${n} 组`)) n++
  return `${n} 组`
}
function groupOf(t: WbTab): WbTabGroup | null {
  return (t.groupId && tabGroups.value.find((g) => g.id === t.groupId)) || null
}
function addTabToGroup(t: WbTab, g: WbTabGroup): void {
  t.groupId = g.id
  g.collapsed = false
  const last = [...tabs.value].reverse().find((x) => x.groupId === g.id && x.id !== t.id)
  if (last) {
    const from = tabs.value.findIndex((x) => x.id === t.id)
    if (from >= 0) tabs.value.splice(from, 1)
    const to = tabs.value.findIndex((x) => x.id === last.id)
    tabs.value.splice(to + 1, 0, t)
  }
}
function createGroupForTab(t: WbTab | null): WbTabGroup {
  const g = reactive<WbTabGroup>({ id: ++groupSeq, name: nextGroupName(), collapsed: false })
  tabGroups.value.push(g)
  if (t) addTabToGroup(t, g)
  say(`已新建「${g.name}」`)
  return g
}
function removeTabFromGroup(t: WbTab): void {
  if (!t.groupId) return
  t.groupId = undefined
  say('已移出分组')
}
function dissolveGroup(g: WbTabGroup): void {
  for (const t of tabs.value) if (t.groupId === g.id) t.groupId = undefined
  tabGroups.value = tabGroups.value.filter((x) => x.id !== g.id)
  if (editingGroupId.value === g.id) editingGroupId.value = 0
  say(`已解散「${g.name}」（标签都还在）`)
}
function toggleGroupCollapse(g: WbTabGroup): void { g.collapsed = !g.collapsed }
/** 图标态下点组头 = 先把侧栏点开（与点标签同形）；展开态才是在折叠/摊开之间切 */
function onGroupPillClick(g: WbTabGroup): void {
  if (!railExpanded.value) { railOpened.value = true; return }
  toggleGroupCollapse(g)
}
function newTabInGroup(g: WbTabGroup): void {
  const t = createTab('about:blank')
  addTabToGroup(t, g)
}
function startGroupRename(g: WbTabGroup): void {
  editingGroupId.value = g.id
  groupNameDraft.value = g.name
  void nextTick(() => {
    const el = document.querySelector('.azb-tabgroup__input') as HTMLInputElement | null
    el?.focus()
    el?.select()
  })
}
function commitGroupRename(g: WbTabGroup): void {
  if (editingGroupId.value !== g.id) return
  const name = groupNameDraft.value.trim()
  editingGroupId.value = 0
  if (name && name !== g.name) g.name = name
}
function cancelGroupRename(): void { editingGroupId.value = 0 }

/** 右键菜单贴边收进窗内（宽 210 / 行高 30 粗估即可，宁可靠里不越界） */
function clampMenu(x: number, y: number, rows: number): { x: number; y: number } {
  const h = Math.min(340, 16 + rows * 30)
  return {
    x: Math.max(8, Math.min(x, (window.innerWidth || 1280) - 218)),
    y: Math.max(8, Math.min(y, (window.innerHeight || 800) - h - 8)),
  }
}
function openTabMenu(e: MouseEvent, t: WbTab): void {
  closePopovers()
  tabMenuTabId.value = t.id
  Object.assign(tabMenuPos, clampMenu(e.clientX, e.clientY, 6 + tabGroups.value.length))
  tabMenuOpen.value = true
}
function openGroupMenu(e: MouseEvent, g: WbTabGroup): void {
  closePopovers()
  groupMenuId.value = g.id
  Object.assign(groupMenuPos, clampMenu(e.clientX, e.clientY, 4))
  groupMenuOpen.value = true
}
/** ⋮ 菜单 →「标签组」：子菜单挂在那一格左边（同 Edge 的二级菜单） */
function openGroupSubmenu(e: MouseEvent): void {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const rows = 1 + (tabGroups.value.length ? 1 + tabGroups.value.length : 0)
  Object.assign(groupSubPos, clampMenu(rect.left - 218, rect.top - 4, rows))
  groupSubOpen.value = true
}
function menuNewGroupFromActive(): void {
  groupSubOpen.value = false
  menuOpen.value = false
  createGroupForTab(activeTab())
}
function menuFocusGroup(g: WbTabGroup): void {
  groupSubOpen.value = false
  menuOpen.value = false
  g.collapsed = false
  const t = tabs.value.find((x) => x.groupId === g.id)
  if (t) activateTab(t.id)
  else say(`「${g.name}」里还没有标签`)
}
function menuPickGroup(g: WbTabGroup): void {
  const t = menuTab.value
  tabMenuOpen.value = false
  if (!t || t.groupId === g.id) return
  addTabToGroup(t, g)
  say(`已移到「${g.name}」`)
}
function menuNewGroup(): void {
  const t = menuTab.value
  tabMenuOpen.value = false
  if (t) createGroupForTab(t)
}
function menuRemoveFromGroup(): void {
  const t = menuTab.value
  tabMenuOpen.value = false
  if (t) removeTabFromGroup(t)
}
function menuRenameGroup(): void {
  const g = groupMenuGroup.value
  groupMenuOpen.value = false
  if (g) startGroupRename(g)
}
function menuNewTabInGroup(): void {
  const g = groupMenuGroup.value
  groupMenuOpen.value = false
  if (g) newTabInGroup(g)
}
function menuDissolveGroup(): void {
  const g = groupMenuGroup.value
  groupMenuOpen.value = false
  if (g) dissolveGroup(g)
}
function onTabDragStart(e: DragEvent, t: WbTab): void {
  dragTabId.value = t.id
  try {
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', String(t.id))
      e.dataTransfer.effectAllowed = 'move'
    }
  } catch { /* 没有拖拽通道也照走状态那一路 */ }
}
function onTabDragEnd(): void { dragTabId.value = 0; dragOverGroup.value = 0 }
function onGroupDragOver(e: DragEvent, g: WbTabGroup): void {
  if (!dragTabId.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverGroup.value = g.id
}
function onGroupDragLeave(g: WbTabGroup): void {
  if (dragOverGroup.value === g.id) dragOverGroup.value = 0
}
function onGroupDrop(e: DragEvent, g: WbTabGroup): void {
  e.preventDefault()
  const id = dragTabId.value || Number(e.dataTransfer?.getData('text/plain') || 0)
  dragTabId.value = 0
  dragOverGroup.value = 0
  const t = tabs.value.find((x) => x.id === id)
  if (!t || t.groupId === g.id) return
  addTabToGroup(t, g)
  say(`已移到「${g.name}」`)
}
/** 宿主把某颗组内标签切上台时，收着的组自动摊开（否则当前页在侧栏里看不见） */
watch(activeId, (id) => {
  const t = tabs.value.find((x) => x.id === id)
  const g = t ? groupOf(t) : null
  if (g?.collapsed) g.collapsed = false
})

function activeTab(): WbTab | null {
  return tabs.value.find((t) => t.id === activeId.value) || null
}
function tabByWcId(wcId: number | undefined, url = ''): WbTab | null {
  if (typeof wcId === 'number') {
    const hit = tabs.value.find((t) => t.wcId === wcId)
    if (hit) return hit
  }
  // 兜底按 URL 对：dom-ready 之前那几毫秒里 wcId 还没记上，只靠 id 会「通知到了但找不到标签」
  const u = String(url || '')
  if (!u) return null
  return tabs.value.find((t) => t.url === u) || null
}
function activeWebview(): any {
  return activeTab()?.el || null
}

function say(msg: string, ms = 2200): void {
  toast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, ms)
}

function normalizeUrl(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) return s
  // 没有协议就当网址补 https；搜索走主页/地址栏的搜索引擎（见 navigateSmart）
  return 'https://' + s
}

const HOME_ENGINES = [
  { id: 'baidu', label: '百度', template: 'https://www.baidu.com/s?wd=' },
  { id: 'google', label: 'Google', template: 'https://www.google.com/search?q=' },
  { id: 'bing', label: '必应', template: 'https://www.bing.com/search?q=' },
  { id: 'sogou', label: '搜狗', template: 'https://www.sogou.com/web?query=' },
] as const
type HomeEngineId = (typeof HOME_ENGINES)[number]['id']
const engineIdx = ref(0)
function engineTemplate(): string { return HOME_ENGINES[engineIdx.value].template }
function looksLikeQuery(s: string): boolean {
  const t = String(s || '').trim()
  if (!t) return false
  if (/\s/.test(t)) return true
  return !/^[^\s/]+\.[^\s/]{2,}/.test(t) && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(t) && !t.startsWith('localhost') && !/^\d+\.\d+\.\d+\.\d+/.test(t)
}
/** 地址栏：看着像网址就走网址，否则交给搜索引擎（真实浏览器同形） */
function navigateSmart(raw?: string): void {
  const s = String(raw ?? urlInput.value).trim()
  if (!s) return
  const u = looksLikeQuery(s) ? engineTemplate() + encodeURIComponent(s) : normalizeUrl(s)
  navigate(u)
}

function navigate(target?: string): void {
  const t = activeTab()
  const u = normalizeUrl(target ?? urlInput.value)
  if (!u || !t) return
  urlInput.value = u
  t.url = u
  t.loading = true
  loading.value = true
  ;(t.el as any).loadURL(u)
}

function goBack(): void {
  const w = activeWebview()
  if (w && w.canGoBack?.()) w.goBack()
}
function goForward(): void {
  const w = activeWebview()
  if (w && w.canGoForward?.()) w.goForward()
}
function reload(): void {
  const w = activeWebview()
  if (w && w.reload) w.reload()
  else navigate(curUrl.value)
}
function hardReload(): void {
  const w = activeWebview()
  if (w && w.reloadIgnoringCache) w.reloadIgnoringCache()
  else reload()
}
function stopLoad(): void {
  const w = activeWebview()
  if (w && w.stop) w.stop()
}

/* ── 元素拾取：页内点选（client 坐标 + elementFromPoint，不碰窗口换算） ── */
/** 正在拾取的那颗 webview：取消时必须回到**它**身上收摊（切标签后新页没有 overlay） */
let pickEl: any = null

function parsePickResult(raw: unknown): ElementPickResult | null {
  if (!raw) return null
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as ElementPickResult } catch { return null }
  }
  return typeof raw === 'object' ? (raw as ElementPickResult) : null
}

/** criteria 预填：URL 前缀取 origin（站点维度）。解析不了就留空 = 不限判据 */
function originOf(url: string): string {
  try { return new URL(url).origin } catch { return '' }
}

/** 名字建议：`tag_可见文本前 24 字`；没文本就只用 tag */
function suggestPickName(r: ElementPickResult): string {
  const tag = String(r.tag || 'element')
  const text = String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 24)
  return text ? `${tag}_${text}` : tag
}

function stopPickScript(): void {
  const el = pickEl
  pickEl = null
  if (!el || typeof el.executeJavaScript !== 'function') return
  try {
    const p = el.executeJavaScript(STOP_PICK_INJECTED_FN, true)
    if (p && typeof p.catch === 'function') p.catch(() => undefined)
  } catch { /* 页已经走了就算了 */ }
}

/** 页面导航/切标签：把页内 overlay 与旧结果一起作废（旧页面的定位符不能拿去存新页） */
function dismissPickOnPageChange(): void {
  if (!picking.value && !pickResult.value) return
  pickToken++
  if (picking.value) stopPickScript()
  picking.value = false
  pickResult.value = null
  pickSaved.value = false
  pickName.value = ''
  pickGroup.value = ''
  pickCriteria.value = ''
  pickMsg.value = ''
  say('页面已切换，拾取状态已重置')
}

async function togglePick(): Promise<void> {
  if (!IS_ELECTRON) return
  if (picking.value) {
    pickToken++
    stopPickScript()
    picking.value = false
    pickMsg.value = '已退出拾取'
    return
  }
  const t = activeTab()
  if (!t) { say('还没有可拾取的页面'); return }
  if (isHome.value) { say('先打开一个网页再拾取'); return }
  const el = t.el as any
  if (typeof el?.executeJavaScript !== 'function') { say('当前环境拿不到页面脚本通道'); return }

  pickToken++
  const seq = pickToken
  pickEl = el
  picking.value = true
  pickResult.value = null
  pickSaved.value = false
  pickMsg.value = ''
  try {
    const raw = await el.executeJavaScript(POINT_PICK_INJECTED_FN, true)
    if (seq !== pickToken) return // 被「再次点拾取」或切页取消了
    picking.value = false
    pickEl = null
    const r = parsePickResult(raw)
    if (!r || r.cancelled) { pickMsg.value = r?.cancelled ? '已退出拾取' : '拾取没有返回结果'; return }
    if (!r.selector) { pickMsg.value = '没有算到定位符，换一个元素再试'; return }
    pickResult.value = r
    pickName.value = suggestPickName(r)
    pickGroup.value = ''
    pickCriteria.value = originOf(r.url || t.url)
    pickMsg.value = `已拾取 · 定位符命中 ${r.anchor_count ?? 0} 颗`
  } catch (e) {
    if (seq !== pickToken) return
    picking.value = false
    pickEl = null
    pickMsg.value = `拾取脚本执行失败：${String((e as Error)?.message || e)}`
  }
}

function clearPick(): void {
  pickResult.value = null
  pickSaved.value = false
  pickName.value = ''
  pickGroup.value = ''
  pickCriteria.value = ''
  pickMsg.value = ''
}

/** 正式通道：auto.browser_capture 的 mode=pick —— 只按名落档，不再起 finder 拾取 */
async function savePick(): Promise<void> {
  const r = pickResult.value
  if (!r?.selector || pickBusy.value) return
  const name = pickName.value.trim()
  if (!name) { pickMsg.value = '先给它起个名字（流程里就写 库:名字）'; return }
  pickBusy.value = true
  pickMsg.value = '正在存进元素库…'
  try {
    const resp = await webModelFetch('/api/automation/execute', {
      method: 'POST',
      body: JSON.stringify({
        action: 'auto.browser_capture',
        params: {
          mode: 'pick',
          name,
          selector: r.selector,
          xpath: r.xpath || '',
          text: r.text || '',
          anchor_count: r.anchor_count ?? 0,
          url: r.url || activeTab()?.url || '',
          group: pickGroup.value.trim(),
          criteria: pickCriteria.value.trim(),
        },
      }),
    })
    if (!resp) { pickMsg.value = '后端没响应，没存成（确认服务在跑）'; return }
    if (!resp.ok) { pickMsg.value = `没存成：${String(resp.error || '未知原因')}`; return }
    pickSaved.value = true
    pickMsg.value = `已存进元素库：库:${name}`
    say(`已存进元素库：库:${name}`, 3000)
  } catch (e) {
    pickMsg.value = `没存成：${String((e as Error)?.message || e)}`
  } finally {
    pickBusy.value = false
  }
}

/** B3：把当前拾取到的元素发回主窗（包经 ctx.preview.onElementPick 订阅 → 送对话引用） */
function sendPickToChat(): void {
  const r = pickResult.value
  if (!r?.selector) return
  try {
    bridge().shellBrowserReportPick?.(r as unknown as Record<string, unknown>)
    pickMsg.value = '已发送到主窗对话（元素定位符）'
  } catch (e) {
    pickMsg.value = `发送失败：${String((e as Error)?.message || e)}`
  }
}

/** 自证：按存下来的主定位符回点一次，页面里画 2 秒高亮框 */
async function testPick(): Promise<void> {
  const r = pickResult.value
  const el = activeTab()?.el as any
  if (!r?.selector) return
  if (typeof el?.executeJavaScript !== 'function') { pickMsg.value = '当前环境拿不到页面脚本通道'; return }
  pickMsg.value = '正在按定位符回点…'
  try {
    const raw = await el.executeJavaScript(`(${HIGHLIGHT_INJECTED_FN})(${JSON.stringify(r.selector)})`, true)
    const res = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!res?.ok) { pickMsg.value = `试跑高亮失败：${String(res?.error || '没找到元素')}`; return }
    const count = Number(res.count || 0)
    pickMsg.value = `试跑高亮通过：命中 ${count} 颗${count > 1 ? '（不唯一，点它会点第一颗）' : '（唯一）'}`
  } catch (e) {
    pickMsg.value = `试跑高亮失败：${String((e as Error)?.message || e)}`
  }
}

/** 切标签：只动 display 不销毁 —— 那颗 guest 与它的活会话都留着 */
function activateTab(id: number): void {
  if (picking.value && id !== activeId.value) dismissPickOnPageChange()
  activeId.value = id
  for (const t of tabs.value) (t.el as HTMLElement).style.display = t.id === id ? 'inline-flex' : 'none'
  const t = activeTab()
  urlInput.value = t?.url || ''
  curUrl.value = t?.url || ''
  curTitle.value = t?.title || ''
  loading.value = !!t?.loading
  scheduleSiteState()
}

/** 摘掉某颗标签的网页模型绑定；同平台还有别的标签就改挂那一颗，只有最后一颗才注销 */
function detachModelBinding(tabId: number): void {
  const bound = webModelBindings.get(tabId)
  if (!bound) return
  webModelBindings.delete(tabId)
  const other = [...webModelBindings.entries()].find(([, b]) => b.id === bound.id)
  if (other) {
    const [tid, b] = other
    const t = tabs.value.find((x) => x.id === tid)
    if (t) {
      void webModelFetch('/api/web-models/register', {
        method: 'POST',
        body: JSON.stringify({ platform: b.platform, label: '', url: t.url, wcId: t.wcId || 0 }),
      })
    }
    return
  }
  void webModelFetch('/api/web-models/unregister', { method: 'POST', body: JSON.stringify({ id: bound.id }) })
}

function closeTab(id: number): void {
  const idx = tabs.value.findIndex((t) => t.id === id)
  if (idx < 0) return
  if (picking.value && (id === activeId.value || (pickEl && tabs.value[idx].el === pickEl))) dismissPickOnPageChange()
  const [gone] = tabs.value.splice(idx, 1)
  detachModelBinding(gone.id)
  if (gone.url && /^https?:/i.test(gone.url)) closedStack.push(gone.url)
  if (closedStack.length > 20) closedStack.shift()
  try { gone.el.remove() } catch { /* 已摘过就不重复 */ }
  // 关到最后一张不关窗（窗还担着活会话），改开一张新标签 —— 落点是我们的主页
  if (!tabs.value.length) { createTab('about:blank'); return }
  if (activeId.value === id) activateTab(tabs.value[Math.max(0, idx - 1)].id)
}

function reopenClosedTab(): void {
  const url = closedStack.pop()
  if (url) createTab(url)
  else say('没有刚关掉的标签')
}

/** 建一颗标签 + 一颗 webview（同 partition ⇒ 逐颗都会被宿主认领，独立会话语义不变）
 *  quiet = 恢复出来的后台标签：第一次加载不抢当前页（重定向也不抢） */
function createTab(startUrl: string, activate = true, reuseBlank = false, quiet = false): WbTab {
  // 用户点「+」/ Ctrl+T 必须真开新标签 —— 复用会把「点了没反应」做成默认行为。
  if (reuseBlank && startUrl === 'about:blank' && tabs.value.length === 1 && (tabs.value[0].url === 'about:blank' || tabs.value[0].url === '')) {
    if (activate) activateTab(tabs.value[0].id)
    return tabs.value[0]
  }
  const id = ++tabSeq
  const el = document.createElement('webview')
  el.setAttribute('src', startUrl)
  el.setAttribute('allowpopups', '')
  // 这一颗永远是应用壳浏览器自己的会话：主进程认领壳内槽的判据就是它（比 session 对象身份，不信渲染层自报）
  el.setAttribute('partition', SHELL_BROWSER_PARTITION)
  el.style.width = '100%'
  el.style.height = '100%'
  el.style.display = 'none'
  el.style.border = '0'
  // 必须是 reactive：事件回调里改的是这个对象的字段，而 `isHome` / `zoomPct` 这类 computed
  // 依赖它。塞进 ref([]) 之后拿到的是代理，但**本地这个变量仍指向原始对象** —— 改原始对象的字段
  const tab = reactive<WbTab>({ id, el, title: startUrl === 'about:blank' ? '新标签页' : startUrl, url: startUrl, loading: true, fav: '', zoom: 1 })
  el.addEventListener('dom-ready', () => {
    try { const id = (el as any).getWebContentsId?.(); if (typeof id === 'number') tab.wcId = id } catch { /* 还没挂上就不猜 */ }
    // AI 网页一打开就自检：群里那一格「网页模型」靠这次注册才看得见它
    void detectWebModel(tab)
  })
  el.addEventListener('did-start-loading', () => {
    tab.loading = true
    // 谁开始加载谁上台：Agent / 工作流驱动某一页时，眼睛自动跟到那一页（恢复的后台标签除外）
    if (quiet) return
    if (tab.id !== activeId.value) activateTab(tab.id)
    else loading.value = true
    if (tab.id === activeId.value) dismissPickOnPageChange()
  })
  el.addEventListener('did-stop-loading', () => {
    tab.loading = false
    const u = (el as any).getURL?.()
    if (u) tab.url = String(u)
    const rawTitle = String((el as any).getTitle?.() || '')
    tab.title = !rawTitle || rawTitle === 'about:blank' ? (tab.url === 'about:blank' || !tab.url ? '新标签页' : tab.url) : rawTitle
    if (tab.id === activeId.value) {
      loading.value = false
      curUrl.value = tab.url
      urlInput.value = tab.url
      curTitle.value = tab.title
      scheduleSiteState()
    }
    recordHistory(tab.url, tab.title)
  })
  el.addEventListener('did-navigate', (e: any) => {
    if (e?.url) {
      tab.url = String(e.url)
      if (tab.id === activeId.value) { curUrl.value = tab.url; urlInput.value = tab.url; scheduleSiteState() }
    }
  })
  el.addEventListener('did-navigate-in-page', (e: any) => {
    if (e?.url && e?.isMainFrame !== false) {
      tab.url = String(e.url)
      if (tab.id === activeId.value) { curUrl.value = tab.url; urlInput.value = tab.url }
    }
  })
  el.addEventListener('page-title-updated', (e: any) => {
    if (e?.title && String(e.title) !== 'about:blank') {
      tab.title = String(e.title)
      if (tab.id === activeId.value) curTitle.value = tab.title
    }
  })
  el.addEventListener('page-favicon-updated', (e: any) => {
    const list = Array.isArray(e?.favicons) ? e.favicons : []
    if (list[0]) tab.fav = String(list[0])
  })
  el.addEventListener('did-fail-load', (e: any) => {
    // 主框架失败才报（子资源失败是页面自己的事）；-3 = ABORTED（用户中途点停/跳走）不算失败
    if (e?.isMainFrame === false || e?.errorCode === -3) return
    tab.loading = false
    if (tab.id === activeId.value) loading.value = false
    if (e?.errorDescription) say(`打开失败：${String(e.errorDescription)}（${String(e.validatedURL || tab.url)}）`, 4200)
  })
  el.addEventListener('found-in-page', (e: any) => {
    if (tab.id !== activeId.value) return
    findHits.value = Number(e?.result?.matches || 0)
    findIndex.value = Number(e?.result?.activeMatchOrdinal || 0)
  })
  host.value?.appendChild(el)
  tabs.value.push(tab)
  if (activate) activateTab(id)
  return tab
}

/* ── 收藏 = 主页快捷方式（2026-10-26 用户口径：不再单存一份书签、不再有收藏页） ──── */

/** 比较用：忽略 hash 与末尾斜杠（https://a.com 与 https://a.com/ 是同一页） */
function pageUrlKey(raw: string): string {
  try {
    const u = new URL(raw)
    u.hash = ''
    return u.href.replace(/\/+$/, '')
  } catch {
    return String(raw || '').trim()
  }
}
function findHomeShortcut(url: string): { group: HomeGroup; item: HomeShortcut } | null {
  const key = pageUrlKey(url)
  if (!key) return null
  for (const g of home.groups) {
    const item = g.items.find((s) => pageUrlKey(s.url) === key)
    if (item) return { group: g, item }
  }
  return null
}
const isBookmarked = computed(() => !!curUrl.value && !!findHomeShortcut(curUrl.value))
function toggleBookmark(): void {
  const url = curUrl.value
  if (!url || !/^https?:/i.test(url)) { say('这一页不能收藏（不是 http/https）'); return }
  const hit = findHomeShortcut(url)
  if (hit) {
    hit.group.items = hit.group.items.filter((s) => s !== hit.item)
    saveNow()
    say('已从主页移除收藏')
    return
  }
  const group = activeGroup.value
  const id = uid('s')
  const item: HomeShortcut = { id, name: curTitle.value || url, url }
  // 当前页自己的 favicon 最准（站点声明的就是它）；没有就后台去取，到了再补
  const fav = String(activeTab()?.fav || '')
  if (fav) item.icon = fav
  const taken = [
    ...group.widgets.map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h })),
    ...group.items.map((s) => ({ x: s.x ?? 0, y: s.y ?? 0, w: 1, h: 1 })),
  ]
  const spot = findFitPosition(taken, boardCols.value, 1, 1)
  item.x = spot.x
  item.y = spot.y
  group.items.push(item)
  saveNow()
  say(`已收藏到「${group.name}」`)
  if (!fav) {
    void fetchShortcutIcon(url).then((icon) => {
      const s = group.items.find((x) => x.id === id)
      if (icon && s && !s.icon) { s.icon = icon; saveNow() }
    })
  }
}

/* ── 历史 ─────────────────────────────────────────────────────── */

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) return arr.filter((x) => x && typeof x.url === 'string').map((x) => ({ title: String(x.title || x.url), url: String(x.url), ts: Number(x.ts) || 0 }))
    }
  } catch { /* 坏档回空 */ }
  return []
}
function saveHistory(): void {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value)) } catch (e) { console.warn(`[shell-browser] 历史存不进去：${String((e as Error)?.message || e)}`) }
}
function recordHistory(url: string, title: string): void {
  if (!/^https?:/i.test(String(url || ''))) return
  const last = history.value[0]
  if (last && last.url === url) { last.ts = Date.now(); if (title) last.title = title; return }
  history.value.unshift({ url, title: title || url, ts: Date.now() })
  if (history.value.length > 300) history.value.length = 300
  saveHistory()
}
function clearHistory(): void {
  history.value = []
  saveHistory()
  say('历史已清空')
}
const filteredHistory = computed(() => {
  const q = historyQuery.value.trim().toLowerCase()
  const list = q ? history.value.filter((h) => h.url.toLowerCase().includes(q) || h.title.toLowerCase().includes(q)) : history.value
  return list.slice(0, 60)
})
function fmtTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  return `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/* ── 下载 ─────────────────────────────────────────────────────── */

function onDownload(p: { state?: string; filename?: string; received?: number; total?: number; path?: string }): void {
  const name = String(p.filename || '文件')
  const state = String(p.state || '')
  const i = downloads.value.findIndex((d) => d.filename === name && (d.state === 'started' || d.state === 'progress'))
  const row: DownloadEntry = { filename: name, state, received: Number(p.received || 0), total: Number(p.total || 0), ts: Date.now() }
  if (i >= 0) downloads.value.splice(i, 1, row)
  else downloads.value.unshift(row)
  if (downloads.value.length > 30) downloads.value.length = 30
  if (state === 'completed') say(`下载完成：${name}`, 3200)
  else if (state === 'interrupted') say(`下载中断：${name}`, 4200)
}
function downloadPercent(d: DownloadEntry): string {
  if (!d.total) return d.state === 'completed' ? '100%' : '—'
  return Math.min(100, Math.round((d.received / d.total) * 100)) + '%'
}

/* ── 查找 ─────────────────────────────────────────────────────── */

function openFind(): void {
  findOpen.value = true
  setTimeout(() => { (document.querySelector('.azb-find input') as HTMLInputElement | null)?.focus() }, 0)
}
function closeFind(): void {
  findOpen.value = false
  findHits.value = 0
  findIndex.value = 0
  const w = activeWebview()
  if (w && w.stopFindInPage) w.stopFindInPage('clearSelection')
}
function doFind(forward = true): void {
  const w = activeWebview()
  if (!w || !w.findInPage || !findText.value) return
  w.findInPage(findText.value, { forward, findNext: true })
}
watch(findText, () => {
  const w = activeWebview()
  if (!w || !w.findInPage) return
  if (!findText.value) { findHits.value = 0; findIndex.value = 0; w.stopFindInPage?.('clearSelection'); return }
  w.findInPage(findText.value, { forward: true })
})

/* ── 缩放 / 工具 ──────────────────────────────────────────────── */

const zoomPct = computed(() => Math.round((activeTab()?.zoom || 1) * 100))
function setZoom(next: number): void {
  const t = activeTab()
  if (!t) return
  const z = Math.max(0.25, Math.min(3, Math.round(next * 100) / 100))
  t.zoom = z
  try { (t.el as any).setZoomFactor?.(z) } catch (e) { console.warn(`[shell-browser] 缩放没生效：${String((e as Error)?.message || e)}`) }
  say(`缩放 ${Math.round(z * 100)}%`, 1200)
}
function zoomIn(): void { setZoom((activeTab()?.zoom || 1) + 0.1) }
function zoomOut(): void { setZoom((activeTab()?.zoom || 1) - 0.1) }
function zoomReset(): void { setZoom(1) }
function openDevTools(): void {
  const w = activeWebview()
  if (w && w.openDevTools) w.openDevTools({ mode: 'detach' })
  else say('这一页开不了开发者工具（通道不支持）')
}

/* ── 站点登录态 ───────────────────────────────────────────────── */

function scheduleSiteState(): void {
  if (siteStateTimer) clearTimeout(siteStateTimer)
  siteStateTimer = setTimeout(() => { void refreshSiteState() }, 400)
}
async function refreshSiteState(): Promise<void> {
  const url = curUrl.value
  if (!/^https?:/i.test(url)) { siteState.value = null; return }
  const api = bridge().shellBrowserSiteState
  if (!api) { siteState.value = null; return }
  const seq = ++siteStateSeq
  try {
    const r = await api(url)
    if (seq !== siteStateSeq) return
    if (r && r.ok) {
      siteState.value = {
        supported: !!r.supported,
        cookies: Number(r.cookies || 0),
        names: Array.isArray(r.names) ? r.names : [],
        domains: Array.isArray(r.domains) ? r.domains : [],
      }
    } else siteState.value = null
  } catch { if (seq === siteStateSeq) siteState.value = null }
}
const loginTone = computed(() => {
  if (!siteState.value) return 'unknown'
  if (!siteState.value.supported) return 'unknown'
  return siteState.value.cookies > 0 ? 'on' : 'off'
})
const loginLine = computed(() => {
  if (!siteState.value) return '拿不到这一站的登录态（主进程没回话）'
  if (!siteState.value.supported) return '当前页不是 http(s) 站点 —— 没有登录态可言'
  if (siteState.value.cookies > 0) return `已在这站登录：${siteState.value.cookies} 项凭据（cookie）在壳内会话里`
  return '这一站还没登录 —— 在页面里登录一次，之后重启应用也还在'
})
async function clearSiteLogin(): Promise<void> {
  const api = bridge().shellBrowserClearSite
  if (!api) { say('当前环境没有清除登录态的通道'); return }
  const r = await api(curUrl.value).catch((e) => ({ ok: false, error: String((e as Error)?.message || e) }))
  if (r?.ok) {
    say('已退出本站登录（cookie 与本站存储已清）')
    await refreshSiteState()
    reload()
  } else say(`退出本站登录没做成：${String(r?.error || '未知原因')}`, 3600)
}
async function clearAllLogin(): Promise<void> {
  const api = bridge().shellBrowserClearLogin
  if (!api) { say('当前环境没有清除登录态的通道'); return }
  const r = await api().catch((e) => ({ ok: false, error: String((e as Error)?.message || e) }))
  if (r?.ok) { say('已清除全部登录数据（所有站点）'); await refreshSiteState(); reload() }
  else say(`清除全部登录数据没做成：${String(r?.error || '未知原因')}`, 3600)
}

/* ── 宿主读数（Agent 面板与底部状态栏共用） ─────────────────── */

async function pollStats(): Promise<void> {
  const cfg = (window as any).__ICESY_CONFIG__ || {}
  if (!cfg.httpBase) return
  try {
    const r = await fetch(String(cfg.httpBase).replace(/\/+$/, '') + '/api/shell-browser/stats', {
      headers: { authorization: 'Bearer ' + String(cfg.token || '') },
    })
    if (!r.ok) { hostStats.value = null; return }
    const j = await r.json()
    // 后端 stats 没有 `running` 这一格：它给的是「宿主领过几次帧」（hostPolls）。
    const polls = Number(j?.hostPolls || 0)
    const audit = Array.isArray(j?.audit) ? j.audit.slice(-50) : []
    // 后端 stats 没有 pages 这格（页清单在宿主进程里）。现成的真读数在 targets 留痕里：
    // 形状是 `aziya-1(adopted):A:url | aziya-2(...)`，数 `aziya-N` 就是此刻在册的页数。
    const lastTargets = [...audit].reverse().find((a: any) => a && a.kind === 'targets')
    const pages = lastTargets ? (String(lastTargets.detail || '').match(/aziya-\d+/g) || []).length : 0
    hostStats.value = { running: polls > 0, pages, hostPolls: polls, audit }
  } catch { hostStats.value = null }
}

const hostLine = computed(() => {
  if (!IS_ELECTRON) return '这一屏要跑在应用壳里（webview 通道只有桌面端有）'
  if (!hostStats.value) return '宿主未响应（壳内浏览器宿主没起来 ⇒ Agent 与工作流的「落点=应用壳内」跑不动）'
  if (!hostStats.value.running) return '宿主没在领帧（Agent 的浏览器工具会用不了壳内落点）'
  return `宿主在跑 · 已认领 ${hostStats.value.pages} 页 · Agent 与工作流驱动的就是这一块`
})
const agentLine = computed(() => {
  if (!hostStats.value) return '宿主未响应'
  return hostStats.value.running ? `Agent 可用 · ${hostStats.value.pages} 页` : 'Agent 不可用'
})
const recentAudit = computed(() => (hostStats.value?.audit || []).slice(-25).reverse())

function fmtClock(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

/* ── 菜单 / 面板 ──────────────────────────────────────────────── */

function togglePanel(name: typeof panel.value): void {
  panel.value = panel.value === name ? '' : name
  menuOpen.value = false
  loginOpen.value = false
}
function toggleMenu(): void {
  const next = !menuOpen.value
  closePopovers()
  menuOpen.value = next
}
function toggleLogin(): void {
  loginOpen.value = !loginOpen.value
  menuOpen.value = false
  void refreshSiteState()
}
function closePopovers(): void {
  menuOpen.value = false
  loginOpen.value = false
  tabMenuOpen.value = false
  groupMenuOpen.value = false
  groupSubOpen.value = false
}
// 统一浮层管理器：外点/Esc/互斥都走这一条（根 @click 与 Esc 保留兜底）
useOverlayDismiss({
  id: 'shell-browser-menu',
  kind: 'menu',
  active: () => menuOpen.value,
  root: () => document.querySelector('.azb-menu[data-testid="browser-menu-panel"]'),
  trigger: () => document.querySelector('[data-testid="browser-menu"]'),
  onDismiss: () => { menuOpen.value = false },
})
useOverlayDismiss({
  id: 'shell-browser-group-sub',
  kind: 'menu',
  exclusive: false,
  active: () => groupSubOpen.value,
  root: () => document.querySelector('[data-testid="browser-menu-group-sub"]'),
  trigger: () => document.querySelector('[data-testid="browser-menu-groups"]'),
  onDismiss: () => { groupSubOpen.value = false },
})
useOverlayDismiss({
  id: 'shell-browser-tab-menu',
  kind: 'menu',
  active: () => tabMenuOpen.value,
  root: () => document.querySelector('[data-testid="browser-tab-menu"]'),
  onDismiss: () => { tabMenuOpen.value = false },
})
useOverlayDismiss({
  id: 'shell-browser-login',
  kind: 'menu',
  active: () => loginOpen.value,
  root: () => document.querySelector('.azb-loginpop'),
  trigger: () => document.querySelector('[data-testid="browser-login"]'),
  onDismiss: () => { loginOpen.value = false },
})
useOverlayDismiss({
  id: 'shell-browser-group-menu',
  kind: 'menu',
  active: () => groupMenuOpen.value,
  root: () => document.querySelector('[data-testid="browser-group-menu"]'),
  onDismiss: () => { groupMenuOpen.value = false },
})
function openInSystem(): void {
  if (curUrl.value) (window as any).electron?.openExternal?.(curUrl.value)
}

/* ── 主页（新标签页；吸收 iTab 的分组标签 / 快捷方式 / 部件 / 主题壁纸 / 完整设置） ── */

interface HomeShortcut { id: string; name: string; url: string; /** 自定义 / 取到的站点图标（URL） */ icon?: string; x?: number; y?: number }
interface HomeGroup {
  id: string
  name: string
  items: HomeShortcut[]
  /** 组件属于分组（与原版一致）：切分组时图标与组件一起换 */
  widgets: HomeWidget[]
}
interface HomeTodo { id: string; text: string; done: boolean }
interface HomeLayout {
  align: 'center' | 'left'
  iconSize: number
  radius: number
  circle: boolean
  opacity: number
  gapX: number
  gapY: number
  syncGap: boolean
  showNames: boolean
  nameSize: number
  /** 空串 = 跟随主题；否则是用户挑的名称颜色 */
  nameColor: string
  maxWidth: number
  widthUnit: 'px' | '%'
}
interface HomeClock { show: boolean; style: 'large' | 'minimal' | 'digital'; format24: boolean; seconds: boolean }
type HomeWidgetType = 'notes' | 'todos' | 'calendar' | 'pomodoro' | 'calculator' | 'habits'
interface HomeWidget { id: string; type: HomeWidgetType; x: number; y: number; w: number; h: number }
interface HomeHabit { id: string; name: string; target: number; current: number; resetDaily: boolean; lastReset: string }
interface HomePomodoro { focusMin: number; breakMin: number; rounds: number; today: string }
interface HomeState {
  groups: HomeGroup[]
  active: string
  engine: number
  theme: 'auto' | 'light' | 'dark'
  /** 原版布局两档：widget = 组件 + 图标；simple = 极简（只剩时间/搜索） */
  view: 'widget' | 'simple'
  wallpaper: number
  wallpaperUrl: string
  wallpaperBlur: number
  wallpaperMask: number
  wallpaperSwitch: boolean
  layout: HomeLayout
  clock: HomeClock
  /** 组件背景：false = 跟随主题实色（默认），true = 半透明毛玻璃 */
  glass: boolean
  /** 数据结构版本：3 = 组件收进分组；4 = 每颗带格子坐标、可自由拖放与缩放 */
  widgetsRev: number
  pomodoro: HomePomodoro
  habits: HomeHabit[]
  showSearch: boolean
  notes: string
  todos: HomeTodo[]
}

const HOME_KEY = 'aziya-home-v2'
/** 旧版独立书签并进主页的那一次：主页写成功之后才删原件（写失败就留着下次再并） */
let legacyBookmarksMerged = false
const WALLPAPERS = [
  { label: '跟随主题', css: '' },
  { label: '暮色', css: 'linear-gradient(135deg, #1e1b4b 0%, #0f172a 55%, #111827 100%)' },
  { label: '海盐', css: 'linear-gradient(135deg, #0f766e 0%, #0e7490 55%, #1e3a8a 100%)' },
  { label: '樱', css: 'linear-gradient(135deg, #4a044e 0%, #831843 55%, #1f2937 100%)' },
  { label: '麦田', css: 'linear-gradient(135deg, #3f2a12 0%, #713f12 55%, #1c1917 100%)' },
]

function uid(prefix = 'h'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function defaultLayout(): HomeLayout {
  const iconSize = 64
  return {
    align: 'center',
    iconSize,
    radius: Math.round(iconSize / 3.75),
    circle: false,
    opacity: 1,
    gapX: 20,
    gapY: 20,
    syncGap: true,
    showNames: true,
    nameSize: 14,
    nameColor: '',
    maxWidth: 1350,
    widthUnit: 'px',
  }
}
const HOME_NAME_COLORS = ['#ffffff', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c']
function setIconShape(kind: 'default' | 'round'): void {
  if (kind === 'round') {
    home.layout.circle = true
    home.layout.radius = Math.round(home.layout.iconSize / 2)
  } else {
    home.layout.circle = false
    home.layout.radius = Math.round(home.layout.iconSize / 3.75)
  }
}
function onIconSizeInput(): void {
  home.layout.radius = Math.min(home.layout.radius, Math.round(home.layout.iconSize / 2))
}
function syncGapFromX(): void {
  if (home.layout.syncGap) home.layout.gapY = home.layout.gapX
}
function setWidthUnit(unit: 'px' | '%'): void {
  if (home.layout.widthUnit === unit) return
  home.layout.widthUnit = unit
  home.layout.maxWidth = unit === '%' ? 72 : 1350
}

function defaultClock(): HomeClock { return { show: true, style: 'large', format24: true, seconds: false } }
const HOME_WIDGET_TYPES: Array<{ type: HomeWidgetType; label: string; desc: string; badge: string; w: number; h: number }> = [
  { type: 'calendar', label: '日历', desc: '月历与今日高亮', badge: '历', w: 2, h: 2 },
  { type: 'todos', label: '待办事项', desc: '勾选与未完成计数', badge: '办', w: 2, h: 2 },
  { type: 'notes', label: '便签', desc: '随手记一段文字', badge: '签', w: 3, h: 2 },
  { type: 'pomodoro', label: '番茄闹钟', desc: '专注 / 休息循环计时', badge: '番', w: 2, h: 2 },
  { type: 'calculator', label: '计算器', desc: '四则运算小键盘', badge: '算', w: 2, h: 3 },
  { type: 'habits', label: '习惯养成', desc: '每日目标打卡进度', badge: '习', w: 3, h: 3 },
]
const HOME_WIDGET_SIZES: Array<{ id: string; label: string; w: number; h: number }> = [
  { id: 'small', label: '小', w: 2, h: 2 },
  { id: 'wide', label: '宽', w: 3, h: 2 },
  { id: 'tall', label: '高', w: 2, h: 3 },
  { id: 'large', label: '大', w: 3, h: 3 },
]
function defaultPomodoro(): HomePomodoro { return { focusMin: 25, breakMin: 5, rounds: 0, today: '' } }
function widgetKey(id: string): string { return `w:${id}` }
function shortcutKey(id: string): string { return `s:${id}` }
function defaultWidgetSpan(type: HomeWidgetType): { w: number; h: number } {
  const meta = HOME_WIDGET_TYPES.find((t) => t.type === type)
  return { w: meta?.w || 2, h: meta?.h || 2 }
}
function defaultWidgets(): HomeWidget[] {
  return [
    { id: 'w-calendar', type: 'calendar', x: 0, y: 0, w: 2, h: 2 },
    { id: 'w-todos', type: 'todos', x: 0, y: 0, w: 2, h: 2 },
    { id: 'w-notes', type: 'notes', x: 0, y: 0, w: 3, h: 2 },
    { id: 'w-pomodoro', type: 'pomodoro', x: 0, y: 0, w: 2, h: 2 },
    { id: 'w-calculator', type: 'calculator', x: 0, y: 0, w: 2, h: 3 },
    { id: 'w-habits', type: 'habits', x: 0, y: 0, w: 3, h: 3 },
  ]
}
function isHomeWidgetType(v: unknown): v is HomeWidgetType {
  return HOME_WIDGET_TYPES.some((t) => t.type === v)
}
/** 老档的 size 枚举 → 新档的 w/h 格数 */
function legacyWidgetSpan(size: unknown): { w: number; h: number } {
  const hit = HOME_WIDGET_SIZES.find((s) => s.id === size)
  return hit ? { w: hit.w, h: hit.h } : { w: 2, h: 2 }
}
function normalizeWidgetSpan(v: unknown, fallback: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const src = v as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null
  return {
    x: clamp(src?.x, 0, 200, 0),
    y: clamp(src?.y, 0, 400, 0),
    w: clamp(src?.w, 1, 12, fallback.w),
    h: clamp(src?.h, 1, 12, fallback.h),
  }
}
/** 一个分组里的图标 + 组件，统一成网格可搬运的形状（判据只在 src/lib/home-grid.ts） */
function groupMovables(g: HomeGroup): GridMovable[] {
  return [
    ...g.widgets.map((w) => ({ id: widgetKey(w.id), rect: { x: w.x, y: w.y, w: w.w, h: w.h } })),
    ...g.items.map((s) => ({ id: shortcutKey(s.id), rect: { x: s.x ?? 0, y: s.y ?? 0, w: 1, h: 1 } })),
  ]
}
function writeBackMovable(g: HomeGroup, m: GridMovable): void {
  if (m.id.startsWith('w:')) {
    const w = g.widgets.find((x) => widgetKey(x.id) === m.id)
    if (w) { w.x = m.rect.x; w.y = m.rect.y; w.w = m.rect.w; w.h = m.rect.h }
    return
  }
  const s = g.items.find((x) => shortcutKey(x.id) === m.id)
  if (s) { s.x = m.rect.x; s.y = m.rect.y }
}
/** 首次（或刚迁移）按顺序排满；已经有合法坐标的只做越界/重叠校正 */
function prepareGroupLayout(g: HomeGroup, cols: number): void {
  const movables = groupMovables(g)
  const untouched = movables.every((m) => m.rect.x === 0 && m.rect.y === 0)
  if (untouched) autoPlace(movables, cols)
  else fitToColumns(movables, cols)
  for (const m of movables) writeBackMovable(g, m)
}
function localDateKey(d = new Date()): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}
/** 跨天：番茄完成数归零、每日重置的习惯计数归零（读档、开机与整点走同一条判据） */
function applyDailyReset(d: HomeState): void {
  const today = localDateKey()
  if (d.pomodoro.today !== today) {
    d.pomodoro.today = today
    d.pomodoro.rounds = 0
  }
  for (const h of d.habits) {
    if (h.resetDaily && h.lastReset !== today) {
      h.current = 0
      h.lastReset = today
    }
  }
}

function makeDefaultGroup(id: string, name: string, icons: Array<[string, string]>, withWidgets = false): HomeGroup {
  const g: HomeGroup = {
    id: `g-${id}`,
    name,
    items: icons.map(([n, u], i) => ({ id: `s-${id}-${i}`, name: n, url: u })),
    widgets: withWidgets ? defaultWidgets() : [],
  }
  prepareGroupLayout(g, 12)
  return g
}
/** 分组按原版那六类；组件默认只挂在「主页」（与原版 defaultNavConfig 一致） */
function defaultGroups(): HomeGroup[] {
  return [
    makeDefaultGroup('home', '主页', [
      ['百度', 'https://www.baidu.com'],
      ['淘宝', 'https://www.taobao.com'],
      ['京东', 'https://www.jd.com'],
      ['天猫', 'https://www.tmall.com'],
      ['小红书', 'https://www.xiaohongshu.com'],
      ['抖音', 'https://www.douyin.com'],
    ], true),
    makeDefaultGroup('code', '编程', [
      ['GitHub', 'https://github.com'],
      ['V2EX', 'https://www.v2ex.com'],
      ['掘金', 'https://juejin.cn'],
      ['力扣', 'https://leetcode.cn'],
      ['CSDN', 'https://www.csdn.net'],
      ['Stack Overflow', 'https://stackoverflow.com'],
      ['MDN', 'https://developer.mozilla.org'],
      ['Vue', 'https://cn.vuejs.org'],
      ['npm', 'https://www.npmjs.com'],
    ]),
    makeDefaultGroup('design', '设计', [
      ['即时设计', 'https://js.design'],
      ['花瓣', 'https://huaban.com'],
      ['站酷', 'https://www.zcool.com.cn'],
      ['Dribbble', 'https://dribbble.com'],
      ['Unsplash', 'https://unsplash.com'],
      ['TinyPNG', 'https://tinypng.com'],
      ['Iconfont', 'https://www.iconfont.cn'],
    ]),
    makeDefaultGroup('product', '产品', [
      ['FlowUs', 'https://flowus.cn'],
      ['Notion', 'https://www.notion.so'],
      ['石墨文档', 'https://shimo.im'],
      ['uTools', 'https://u.tools'],
      ['36氪', 'https://www.36kr.com'],
      ['少数派', 'https://sspai.com'],
      ['boardmix', 'https://boardmix.cn'],
      ['人人都是产品经理', 'https://www.woshipm.com'],
    ]),
    makeDefaultGroup('ai', 'AI', [
      ['AI工具集', 'https://ai-bot.cn'],
      ['DeepSeek', 'https://www.deepseek.com'],
      ['Kimi', 'https://kimi.moonshot.cn'],
      ['智谱清言', 'https://chatglm.cn'],
      ['讯飞星火', 'https://xinghuo.xfyun.cn'],
      ['豆包', 'https://www.doubao.com'],
      ['扣子', 'https://www.coze.cn'],
      ['秘塔AI搜索', 'https://metaso.cn'],
    ]),
    makeDefaultGroup('fun', '摸鱼', [
      ['哔哩哔哩', 'https://www.bilibili.com'],
      ['知乎', 'https://www.zhihu.com'],
      ['微博', 'https://weibo.com'],
      ['豆瓣', 'https://www.douban.com'],
      ['Steam', 'https://store.steampowered.com'],
      ['爱奇艺', 'https://www.iqiyi.com'],
      ['优酷', 'https://www.youku.com'],
      ['腾讯视频', 'https://v.qq.com'],
      ['微信读书', 'https://weread.qq.com'],
      ['什么值得买', 'https://www.smzdm.com'],
    ]),
  ]
}

function defaultHome(): HomeState {
  const base: HomeState = {
    groups: defaultGroups(), active: 'g-home', engine: 0,
    theme: 'auto', view: 'widget',
    wallpaper: 0, wallpaperUrl: '', wallpaperBlur: 0, wallpaperMask: 18, wallpaperSwitch: false,
    layout: defaultLayout(), clock: defaultClock(),
    glass: false, widgetsRev: 4,
    pomodoro: defaultPomodoro(), habits: [],
    showSearch: true, notes: '', todos: [],
  }
  applyDailyReset(base)
  return base
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const x = Number(n)
  return Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : fallback
}

function parseWidgetList(raw: unknown): HomeWidget[] {
  const list: HomeWidget[] = []
  if (!Array.isArray(raw)) return list
  for (const item of raw) {
    if (!item || !isHomeWidgetType(item.type) || list.some((x) => x.type === item.type)) continue
    const span = item.w || item.h ? normalizeWidgetSpan(item, defaultWidgetSpan(item.type)) : { x: 0, y: 0, ...legacyWidgetSpan(item.size) }
    list.push({ id: String(item.id || uid('w')), type: item.type, ...span })
  }
  return list
}
/** v2 早期：三枚布尔开关（便签/待办/日历） */
function widgetsFromFlags(doc: any): HomeWidget[] {
  const list: HomeWidget[] = []
  if (doc.showWidgets === false) return list
  const w = doc.widgets || {}
  if (w.calendar !== false) list.push({ id: uid('w'), type: 'calendar', x: 0, y: 0, ...defaultWidgetSpan('calendar') })
  if (w.todos !== false) list.push({ id: uid('w'), type: 'todos', x: 0, y: 0, ...defaultWidgetSpan('todos') })
  if (w.notes !== false) list.push({ id: uid('w'), type: 'notes', x: 0, y: 0, ...defaultWidgetSpan('notes') })
  return list
}
function mergeMissingIcons(g: HomeGroup, template: HomeGroup): void {
  const seen = new Set(g.items.map((s) => s.url))
  for (const s of template.items) {
    if (seen.has(s.url)) continue
    g.items.push({ id: uid('s'), name: s.name, url: s.url })
  }
}

/** 老档只有「顺序」没有坐标：按顺序排满（顺序里没有的接在后面） */
function placeGroupFromOrder(g: HomeGroup, order: string[], cols: number): void {
  const map = new Map<string, GridMovable>()
  for (const w of g.widgets) map.set(widgetKey(w.id), { id: widgetKey(w.id), rect: { x: 0, y: 0, w: w.w, h: w.h } })
  for (const s of g.items) map.set(shortcutKey(s.id), { id: shortcutKey(s.id), rect: { x: 0, y: 0, w: 1, h: 1 } })
  const seen = new Set<string>()
  const ordered: GridMovable[] = []
  for (const k of order) {
    const m = map.get(k)
    if (!m || seen.has(k)) continue
    seen.add(k)
    ordered.push(m)
  }
  autoPlace([...ordered, ...[...map.values()].filter((m) => !seen.has(m.id))], cols)
  for (const m of map.values()) writeBackMovable(g, m)
}

function parseHomeLayout(l: any, fallback: HomeLayout): HomeLayout {
  const iconSize = clamp(l.iconSize, 40, 100, fallback.iconSize)
  const gapX = clamp(l.gapX ?? l.gap, 4, 60, fallback.gapX)
  return {
    align: l.align === 'left' ? 'left' : 'center',
    iconSize,
    radius: clamp(l.radius, 0, Math.round(iconSize / 2), Math.round(iconSize / 3.75)),
    circle: l.circle === true,
    opacity: clamp(l.opacity, 0.2, 1, 1),
    gapX,
    gapY: clamp(l.gapY ?? l.gap, 4, 60, gapX),
    syncGap: l.syncGap !== false,
    showNames: l.showNames !== false,
    nameSize: clamp(l.nameSize, 10, 20, 14),
    nameColor: typeof l.nameColor === 'string' ? l.nameColor : '',
    maxWidth: l.widthUnit === '%' ? clamp(l.maxWidth, 40, 100, 72) : clamp(l.maxWidth, 600, 2400, 1350),
    widthUnit: l.widthUnit === '%' ? '%' : 'px',
  }
}

/** 旧版独立书签并进当前分组（按 URL 去重、按格子找空位）；并过之后由调用处删掉原件 */
function mergeLegacyBookmarks(d: HomeState): void {
  try {
    const raw = localStorage.getItem('aziya-browser-bookmarks')
    const legacy = raw ? JSON.parse(raw) : []
    if (!Array.isArray(legacy) || !legacy.length) return
    const target = d.groups.find((g) => g.id === d.active) || d.groups[0]
    const rects = [
      ...target.widgets.map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h })),
      ...target.items.map((s) => ({ x: s.x ?? 0, y: s.y ?? 0, w: 1, h: 1 })),
    ]
    for (const b of legacy) {
      if (!b || typeof b.url !== 'string' || !/^https?:/i.test(b.url)) continue
      if (d.groups.some((g) => g.items.some((s) => s.url === b.url))) continue
      const spot = findFitPosition(rects, 12, 1, 1)
      target.items.push({ id: uid('s'), name: String(b.title || b.url), url: b.url, x: spot.x, y: spot.y })
      rects.push(spot)
    }
    legacyBookmarksMerged = true
  } catch { /* 旧档坏 = 留着不动，不炸整屏 */ }
}

function loadHome(): HomeState {
  const d = defaultHome()
  try {
    const raw = localStorage.getItem(HOME_KEY)
    if (raw) {
      const doc = JSON.parse(raw)
      if (doc && Array.isArray(doc.groups) && doc.groups.length) {
        const groups: HomeGroup[] = []
        const legacyOrders = new Map<string, string[]>()
        for (const g of doc.groups) {
          if (!g || typeof g.name !== 'string') continue
          const items: HomeShortcut[] = []
          for (const s of Array.isArray(g.items) ? g.items : []) {
            if (s && typeof s.name === 'string' && typeof s.url === 'string') {
              items.push({
                id: String(s.id || uid('s')),
                name: s.name,
                url: s.url,
                icon: typeof s.icon === 'string' && /^(https?:\/\/|data:image\/)/i.test(s.icon) ? s.icon : undefined,
                x: doc.widgetsRev === 4 ? clamp(s.x, 0, 200, 0) : undefined,
                y: doc.widgetsRev === 4 ? clamp(s.y, 0, 400, 0) : undefined,
              })
            }
          }
          const id = String(g.id || uid('g'))
          groups.push({ id, name: g.name, items, widgets: parseWidgetList(g.widgets) })
          if (Array.isArray(g.order)) legacyOrders.set(id, g.order.filter((k: unknown) => typeof k === 'string'))
        }
        if (groups.length) {
          let pendingOrder: string[] | null = null
          if (doc.widgetsRev !== 3) {
            const legacyWidgets = Array.isArray(doc.widgets) ? parseWidgetList(doc.widgets) : widgetsFromFlags(doc)
            if (doc.widgetsRev !== 2) {
              for (const type of ['pomodoro', 'calculator', 'habits'] as const) {
                if (!legacyWidgets.some((x) => x.type === type)) legacyWidgets.push({ id: uid('w'), type, x: 0, y: 0, ...defaultWidgetSpan(type) })
              }
            }
            const templates = defaultGroups()
            const [homeTpl, codeTpl] = templates
            if (groups[0]?.id === 'g-common' && groups[0]?.name === '常用') {
              groups[0].id = homeTpl.id
              groups[0].name = homeTpl.name
              mergeMissingIcons(groups[0], homeTpl)
            }
            if (groups[1]?.id === 'g-dev' && groups[1]?.name === '开发') {
              groups[1].id = codeTpl.id
              groups[1].name = codeTpl.name
              mergeMissingIcons(groups[1], codeTpl)
            }
            for (const tpl of templates.slice(2)) {
              if (!groups.some((g) => g.name === tpl.name)) groups.push(JSON.parse(JSON.stringify(tpl)))
            }
            const oldActive = String(doc.active || '')
            const target = groups.find((g) => g.id === oldActive) || groups.find((g) => g.name === '主页') || groups[0]
            const valid = new Set<string>([
              ...legacyWidgets.map((w) => widgetKey(w.id)),
              ...target.items.map((s) => shortcutKey(s.id)),
            ])
            target.widgets = legacyWidgets
            pendingOrder = (Array.isArray(doc.order) ? doc.order.filter((k: unknown) => typeof k === 'string') : []).filter((k: string) => valid.has(k))
          }
          d.groups = groups
          const activeId = doc.active === 'g-common' ? 'g-home' : doc.active === 'g-dev' ? 'g-code' : String(doc.active || '')
          d.active = groups.some((g) => g.id === activeId) ? activeId : groups[0].id
          d.engine = clamp(doc.engine, 0, HOME_ENGINES.length - 1, 0)
          d.theme = doc.theme === 'light' || doc.theme === 'dark' ? doc.theme : 'auto'
          d.view = doc.view === 'simple' ? 'simple' : 'widget'
          d.wallpaper = clamp(doc.wallpaper, 0, WALLPAPERS.length - 1, 0)
          d.wallpaperUrl = typeof doc.wallpaperUrl === 'string' ? doc.wallpaperUrl : ''
          d.wallpaperBlur = clamp(doc.wallpaperBlur, 0, 30, 0)
          d.wallpaperMask = clamp(doc.wallpaperMask, 0, 80, 18)
          d.wallpaperSwitch = doc.wallpaperSwitch === true
          d.layout = parseHomeLayout(doc.layout || {}, d.layout)
          const c = doc.clock || {}
          d.clock = {
            show: c.show !== false && doc.showClock !== false,
            style: c.style === 'minimal' || c.style === 'digital' ? c.style : 'large',
            format24: c.format24 !== false,
            seconds: c.seconds === true,
          }
          d.widgetsRev = 4
          const p = doc.pomodoro || {}
          d.pomodoro = {
            focusMin: clamp(p.focusMin, 1, 180, 25),
            breakMin: clamp(p.breakMin, 1, 60, 5),
            rounds: clamp(p.rounds, 0, 999, 0),
            today: typeof p.today === 'string' ? p.today : '',
          }
          d.habits = Array.isArray(doc.habits)
            ? doc.habits.filter((h: any) => h && typeof h.name === 'string').map((h: any) => {
              const target = clamp(h.target, 1, 999, 1)
              return {
                id: String(h.id || uid('hb')),
                name: String(h.name).slice(0, 40),
                target,
                current: clamp(h.current, 0, target, 0),
                resetDaily: h.resetDaily !== false,
                lastReset: typeof h.lastReset === 'string' ? h.lastReset : '',
              }
            })
            : []
          d.glass = doc.glass === true
          d.showSearch = doc.showSearch !== false
          d.notes = typeof doc.notes === 'string' ? doc.notes : ''
          d.todos = Array.isArray(doc.todos)
            ? doc.todos.filter((t: any) => t && typeof t.text === 'string').map((t: any) => ({ id: String(t.id || uid('t')), text: String(t.text), done: t.done === true }))
            : []
          mergeLegacyBookmarks(d)
          applyDailyReset(d)
          for (const g of d.groups) {
            const order = pendingOrder && g.widgets.length ? pendingOrder : legacyOrders.get(g.id) || []
            if (doc.widgetsRev === 4 && !order.length) prepareGroupLayout(g, 12)
            else placeGroupFromOrder(g, order, 12)
          }
          pendingOrder = null
          return d
        }
      }
    }
  } catch { /* 坏档回缺省，不炸整屏 */ }
  try {
    const legacy = JSON.parse(localStorage.getItem('aziya-home-sites') || '[]')
    if (Array.isArray(legacy) && legacy.length) {
      d.groups[0].items = legacy
        .filter((s: any) => s && typeof s.name === 'string' && typeof s.url === 'string')
        .map((s: any) => ({ id: uid('s'), name: s.name, url: s.url }))
    }
  } catch { /* 旧档坏 = 用缺省 */ }
  mergeLegacyBookmarks(d)
  applyDailyReset(d)
  for (const g of d.groups) prepareGroupLayout(g, 12)
  return d
}

const home = reactive<HomeState>(loadHome())
if (legacyBookmarksMerged) {
  try {
    localStorage.setItem(HOME_KEY, JSON.stringify(home))
    localStorage.removeItem('aziya-browser-bookmarks')
  } catch { /* 写不进去就留着，下次开机再并一遍 */ }
  legacyBookmarksMerged = false
}
const searchText = ref('')
const now = ref(new Date())
let clockTimer: ReturnType<typeof setInterval> | null = null

watch(home, () => {
  try { localStorage.setItem(HOME_KEY, JSON.stringify(home)) } catch (e) {
    console.warn(`[shell-browser] 主页配置存不进去：${String((e as Error)?.message || e)}`)
  }
}, { deep: true })

const activeGroup = computed<HomeGroup>(() => home.groups.find((g) => g.id === home.active) || home.groups[0])
const engineLabel = computed(() => HOME_ENGINES[engineIdx.value].label)
function toggleEngine(): void { engineIdx.value = (engineIdx.value + 1) % HOME_ENGINES.length }

const hasWall = computed(() => !!home.wallpaperUrl || home.wallpaper > 0)
const homeClass = computed(() => ({
  'azb-home--wall': hasWall.value,
  'azb-home--light': !hasWall.value && home.theme === 'light',
  'azb-home--dark': !hasWall.value && home.theme === 'dark',
  'azb-home--glass': home.glass,
  'azb-home--simple': home.view === 'simple',
}))
const homeBgStyle = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  if (home.wallpaperUrl) {
    const u = String(home.wallpaperUrl).replace(/["'\\]/g, '')
    out.backgroundImage = `url("${u}")`
    out.backgroundSize = 'cover'
    out.backgroundPosition = 'center'
    out.backgroundRepeat = 'no-repeat'
  } else {
    const w = WALLPAPERS[home.wallpaper]
    if (w && w.css) out.background = w.css
  }
  if (home.wallpaperBlur > 0) {
    out.filter = `blur(${home.wallpaperBlur}px)`
    out.transform = 'scale(1.06)'
  }
  return out
})
const homeVars = computed<Record<string, string>>(() => ({
  '--home-icon': `${home.layout.iconSize}px`,
  '--home-radius': home.layout.circle ? '50%' : `${home.layout.radius}px`,
  '--home-opacity': `${home.layout.opacity}`,
  '--home-name-size': `${home.layout.nameSize}px`,
  '--home-name-color': home.layout.nameColor || '',
}))
const greeting = computed(() => {
  const h = now.value.getHours()
  if (h < 6) return '夜深了'
  if (h < 11) return '上午好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})
const clockText = computed(() => {
  const d = now.value
  let h = d.getHours()
  let suffix = ''
  if (!home.clock.format24) { suffix = h < 12 ? ' AM' : ' PM'; h = h % 12 || 12 }
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = home.clock.seconds ? ':' + String(d.getSeconds()).padStart(2, '0') : ''
  return `${String(h).padStart(2, '0')}:${mm}${ss}${suffix}`
})
const calendarCells = computed(() => {
  const d = now.value
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const lead = (first.getDay() + 6) % 7
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const cells: Array<{ day: number; today: boolean }> = []
  for (let i = 0; i < lead; i++) cells.push({ day: 0, today: false })
  for (let i = 1; i <= days; i++) cells.push({ day: i, today: i === d.getDate() })
  while (cells.length % 7) cells.push({ day: 0, today: false })
  return cells
})
const monthLabel = computed(() => `${now.value.getFullYear()} 年 ${now.value.getMonth() + 1} 月`)
const weekHead = ['一', '二', '三', '四', '五', '六', '日']

/* ── 番茄闹钟（运行时状态只在本页；配置与完成轮数入 home） ── */
const pomoMode = ref<'focus' | 'break'>('focus')
const pomoRunning = ref(false)
const pomoLeft = ref(home.pomodoro.focusMin * 60)
let pomoTimer: ReturnType<typeof setInterval> | null = null
const pomoTotal = computed(() => (pomoMode.value === 'focus' ? home.pomodoro.focusMin : home.pomodoro.breakMin) * 60)
const pomoText = computed(() => {
  const s = Math.max(0, pomoLeft.value)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})
const pomoProgress = computed(() => (pomoTotal.value > 0 ? Math.min(1, Math.max(0, 1 - pomoLeft.value / pomoTotal.value)) : 0))
const pomoLabel = computed(() => (pomoMode.value === 'focus' ? '专注' : '休息'))
function stopPomoTimer(): void {
  if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null }
}
function pomoSwitch(mode: 'focus' | 'break'): void {
  pomoMode.value = mode
  pomoLeft.value = (mode === 'focus' ? home.pomodoro.focusMin : home.pomodoro.breakMin) * 60
}
function pomoReset(): void {
  stopPomoTimer()
  pomoRunning.value = false
  pomoSwitch('focus')
}
function pomoBeep(): void {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.value = 0.06
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.28)
    setTimeout(() => { try { void ctx.close() } catch { /* 关不掉也不影响计时 */ } }, 600)
  } catch { /* 静音 / 无音频设备都照常计时 */ }
}
function pomoComplete(): void {
  stopPomoTimer()
  pomoRunning.value = false
  applyDailyReset(home)
  pomoBeep()
  if (pomoMode.value === 'focus') {
    home.pomodoro.rounds = Math.min(999, home.pomodoro.rounds + 1)
    say('专注完成一轮，休息一下')
    pomoSwitch('break')
  } else {
    say('休息结束，开始下一轮专注')
    pomoSwitch('focus')
  }
  saveNow()
}
function pomoTick(): void {
  if (pomoLeft.value <= 0) return
  pomoLeft.value -= 1
  if (pomoLeft.value <= 0) pomoComplete()
}
function pomoToggle(): void {
  if (pomoRunning.value) {
    stopPomoTimer()
    pomoRunning.value = false
    return
  }
  if (pomoLeft.value <= 0) pomoLeft.value = pomoTotal.value
  pomoRunning.value = true
  stopPomoTimer()
  pomoTimer = setInterval(pomoTick, 1000)
}
function pomoSkip(): void {
  stopPomoTimer()
  pomoRunning.value = false
  pomoSwitch(pomoMode.value === 'focus' ? 'break' : 'focus')
}
/** 设置里改时长：未跑时立即按新时长回到专注起点 */
function applyPomoConfig(): void {
  if (pomoRunning.value) return
  pomoMode.value = 'focus'
  pomoLeft.value = home.pomodoro.focusMin * 60
}
function applyPomoBreakConfig(): void {
  if (!pomoRunning.value && pomoMode.value === 'break') pomoLeft.value = home.pomodoro.breakMin * 60
}

/* ── 计算器 ── */
const calc = reactive({
  display: '0',
  expr: '',
  prev: null as number | null,
  op: '' as '' | '+' | '-' | '*' | '/',
  fresh: true,
  error: false,
})
function calcFormat(n: number): string {
  if (!Number.isFinite(n)) return '错误'
  const s = Number(n.toPrecision(12)).toString()
  return s.length > 14 ? n.toExponential(6) : s
}
function calcClear(): void {
  calc.display = '0'
  calc.expr = ''
  calc.prev = null
  calc.op = ''
  calc.fresh = true
  calc.error = false
}
function calcNumber(digit: string): void {
  if (calc.error) calcClear()
  if (calc.fresh || calc.display === '0') {
    calc.display = digit === '.' ? '0.' : digit
    calc.fresh = false
    return
  }
  if (digit === '.' && calc.display.includes('.')) return
  if (calc.display.replace(/[-.]/g, '').length >= 12) return
  calc.display += digit
}
function calcSign(): void {
  if (calc.error || calc.display === '0') return
  calc.display = calc.display.startsWith('-') ? calc.display.slice(1) : `-${calc.display}`
}
function calcBackspace(): void {
  if (calc.error) { calcClear(); return }
  if (calc.fresh) return
  calc.display = calc.display.length > 1 ? calc.display.slice(0, -1) : '0'
  if (calc.display === '-') calc.display = '0'
}
function calcSymbol(op: typeof calc.op): string {
  return op === '*' ? '×' : op === '/' ? '÷' : op
}
function calcCompute(a: number, b: number, op: typeof calc.op): number {
  if (op === '+') return a + b
  if (op === '-') return a - b
  if (op === '*') return a * b
  if (op === '/') return b === 0 ? NaN : a / b
  return b
}
function calcSetError(): void {
  calc.display = '错误'
  calc.expr = ''
  calc.prev = null
  calc.op = ''
  calc.fresh = true
  calc.error = true
}
function calcOperator(op: typeof calc.op): void {
  if (calc.error) return
  if (calc.prev !== null && calc.op && !calc.fresh) {
    const out = calcCompute(calc.prev, Number(calc.display), calc.op)
    if (!Number.isFinite(out)) { calcSetError(); return }
    calc.display = calcFormat(out)
    calc.prev = out
  } else if (calc.prev === null || !calc.op) {
    calc.prev = Number(calc.display)
  }
  calc.op = op
  calc.expr = `${calcFormat(calc.prev ?? 0)} ${calcSymbol(op)}`
  calc.fresh = true
}
function calcEquals(): void {
  if (calc.error || calc.prev === null || !calc.op) return
  const a = calc.prev
  const b = Number(calc.display)
  const op = calc.op
  const out = calcCompute(a, b, op)
  calc.expr = `${calcFormat(a)} ${calcSymbol(op)} ${calcFormat(b)} =`
  if (!Number.isFinite(out)) { calcSetError(); return }
  calc.display = calcFormat(out)
  calc.prev = null
  calc.op = ''
  calc.fresh = true
}

/* ── 习惯养成（吸收 iTab：每条习惯 = 目标数量 + 今日进度，可每日重置） ── */
const habitName = ref('')
const habitTarget = ref(1)
function habitPercent(h: HomeHabit): number {
  return h.target > 0 ? Math.min(100, Math.round((h.current / h.target) * 100)) : 0
}
function habitDone(h: HomeHabit): boolean { return h.current >= h.target }
function addHabit(): void {
  const name = habitName.value.trim()
  if (!name) return
  const target = clamp(habitTarget.value, 1, 999, 1)
  home.habits.push({ id: uid('hb'), name: name.slice(0, 40), target, current: 0, resetDaily: true, lastReset: localDateKey() })
  habitName.value = ''
  habitTarget.value = 1
  saveNow()
}
function removeHabit(id: string): void {
  home.habits = home.habits.filter((h) => h.id !== id)
  saveNow()
}
function stepHabit(h: HomeHabit, delta: number): void {
  applyDailyReset(home)
  h.current = Math.max(0, Math.min(h.target, h.current + delta))
  saveNow()
}

/* ── 桌面网格：每颗图标/组件都带格子坐标，拖到哪一格就落在哪一格（判据在 home-grid.ts） ── */
const boardEl = ref<HTMLElement | null>(null)
const boardWrapEl = ref<HTMLElement | null>(null)
const boardCols = ref(12)
const boardWidth = ref(0)
const resizingWidgetId = ref('')
const dragState = reactive({ active: false, key: '', dx: 0, dy: 0, w: 1, h: 1, target: { x: 0, y: 0 } })
let dragPending: { key: string; startX: number; startY: number; offsetX: number; offsetY: number; rect: GridRect } | null = null
let suppressClickKey = ''
let boardObserver: ResizeObserver | null = null
type HomeBoardItem =
  | { key: string; kind: 'widget'; rect: GridRect; widget: HomeWidget }
  | { key: string; kind: 'shortcut'; rect: GridRect; shortcut: HomeShortcut }
const cellW = computed(() => home.layout.iconSize + 34)
const cellH = computed(() => home.layout.iconSize + home.layout.nameSize + 24)
const boardItems = computed<HomeBoardItem[]>(() => {
  const g = activeGroup.value
  return [
    ...g.widgets.map((w) => ({ key: widgetKey(w.id), kind: 'widget' as const, rect: { x: w.x, y: w.y, w: w.w, h: w.h }, widget: w })),
    ...g.items.map((s) => ({ key: shortcutKey(s.id), kind: 'shortcut' as const, rect: { x: s.x ?? 0, y: s.y ?? 0, w: 1, h: 1 }, shortcut: s })),
  ]
})
const boardStyle = computed<Record<string, string>>(() => ({
  width: `${boardWidth.value}px`,
  gridTemplateColumns: `repeat(${boardCols.value}, ${cellW.value}px)`,
  gridAutoRows: `${cellH.value}px`,
  columnGap: `${home.layout.gapX}px`,
  rowGap: `${home.layout.gapY}px`,
}))
/** 「＋ 添加」那颗跟着排到第一个空格，不占死位置 */
const addTileRect = computed<GridRect>(() => findFitPosition(boardItems.value.map((i) => i.rect), boardCols.value, 1, 1))
function cellStyle(rect: GridRect): Record<string, string> {
  return { gridColumn: `${rect.x + 1} / span ${rect.w}`, gridRow: `${rect.y + 1} / span ${rect.h}` }
}
function measureBoard(): void {
  const wrap = boardWrapEl.value
  if (!wrap) return
  const availW = Math.max(320, wrap.clientWidth)
  const max = home.layout.widthUnit === '%' ? (availW * home.layout.maxWidth) / 100 : home.layout.maxWidth
  const cols = computeColumns(Math.min(availW, max), cellW.value, home.layout.gapX)
  boardCols.value = cols
  boardWidth.value = gridWidth(cols, cellW.value, home.layout.gapX)
  let changed = false
  for (const g of home.groups) {
    const movables = groupMovables(g)
    if (fitToColumns(movables, cols)) {
      for (const m of movables) writeBackMovable(g, m)
      changed = true
    }
  }
  if (changed) saveNow()
}
/** 改了格子尺寸/间距/板宽（或回到组件模式）就重新量一次、重排一次 */
watch(
  () => [home.layout.iconSize, home.layout.gapX, home.layout.gapY, home.layout.maxWidth, home.layout.widthUnit, home.layout.nameSize, home.view],
  () => { void nextTick(measureBoard) },
)
function widgetLabel(type: HomeWidgetType): string {
  return HOME_WIDGET_TYPES.find((t) => t.type === type)?.label || type
}
function widgetSizeLabel(w: HomeWidget): string {
  const preset = HOME_WIDGET_SIZES.find((s) => s.w === w.w && s.h === w.h)
  return preset ? preset.label : `${w.w}×${w.h}`
}
function hasWidgetType(type: HomeWidgetType): boolean {
  return activeGroup.value.widgets.some((w) => w.type === type)
}
function addHomeWidget(type: HomeWidgetType): void {
  if (hasWidgetType(type)) return
  const group = activeGroup.value
  const id = uid('w')
  const span = defaultWidgetSpan(type)
  group.widgets.push({ id, type, x: 0, y: 0, ...span })
  const movables = groupMovables(group)
  const mine = movables.find((m) => m.id === widgetKey(id))
  if (mine) {
    autoPlace([mine], boardCols.value)
    writeBackMovable(group, mine)
  }
  saveNow()
}
function removeHomeWidget(id: string): void {
  const group = activeGroup.value
  const gone = group.widgets.find((w) => w.id === id)
  if (gone?.type === 'pomodoro') {
    stopPomoTimer()
    pomoRunning.value = false
  }
  group.widgets = group.widgets.filter((w) => w.id !== id)
  saveNow()
}
function cycleWidgetSize(w: HomeWidget): void {
  const i = HOME_WIDGET_SIZES.findIndex((s) => s.w === w.w && s.h === w.h)
  const next = HOME_WIDGET_SIZES[(i + 1) % HOME_WIDGET_SIZES.length]
  const group = activeGroup.value
  const movables = groupMovables(group)
  resizeItem(movables, widgetKey(w.id), next.w, next.h, boardCols.value)
  for (const m of movables) writeBackMovable(group, m)
  saveNow()
}
function setWidgetPreset(w: HomeWidget, preset: { w: number; h: number }): void {
  const group = activeGroup.value
  const movables = groupMovables(group)
  const mine = movables.find((m) => m.id === widgetKey(w.id))
  if (mine) mine.rect = { ...mine.rect, w: preset.w, h: preset.h }
  resizeItem(movables, widgetKey(w.id), preset.w, preset.h, boardCols.value)
  for (const m of movables) writeBackMovable(group, m)
  saveNow()
}
function toggleSimpleMode(): void {
  home.view = home.view === 'simple' ? 'widget' : 'simple'
  saveNow()
}
/** 自定义壁纸：从本机选图（2026-10-26 用户：不要让人填图片路径） */
const wallpaperFileEl = ref<HTMLInputElement | null>(null)

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result || ''))
    r.onerror = () => reject(r.error || new Error('读不进来'))
    r.readAsDataURL(file)
  })
}

/** 小图原样收；大图先缩到 1920 宽 —— localStorage 只有 5MB，base64 还要再涨 1/3 */
async function compressWallpaper(file: File): Promise<string> {
  const raw = await readImageFile(file)
  if (file.size <= 600_000) return raw
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const i = new Image()
    const timer = setTimeout(() => resolve(null), 1500)
    i.onload = () => { clearTimeout(timer); resolve(i) }
    i.onerror = () => { clearTimeout(timer); resolve(null) }
    i.src = raw
  })
  if (!img?.naturalWidth) return raw
  const scale = Math.min(1, 1920 / img.naturalWidth)
  if (scale >= 1) return raw
  try {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return raw
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.86)
  } catch {
    return raw
  }
}

async function onWallpaperFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!/^image\//.test(String(file.type || ''))) { say('只能选图片文件'); return }
  try {
    home.wallpaperUrl = await compressWallpaper(file)
    saveNow()
  } catch (err) {
    say(`图片读失败：${String((err as Error)?.message || err)}`, 3600)
  }
}

/** 原版「桌面显示壁纸切换按钮」：点一下换下一张（自定义图片先清掉） */
function cycleWallpaper(): void {
  if (home.wallpaperUrl) {
    home.wallpaperUrl = ''
    home.wallpaper = 0
  } else {
    home.wallpaper = (home.wallpaper + 1) % WALLPAPERS.length
  }
  saveNow()
}
function itemPointerDown(e: PointerEvent, item: HomeBoardItem): void {
  if (e.button !== 0) return
  const target = e.target as HTMLElement
  if (target.closest('button, input, textarea, .azb-widget__resize')) return
  const el = target.closest(item.kind === 'widget' ? '.azb-widget' : '.azb-home__tile') as HTMLElement | null
  if (!el) return
  const r = el.getBoundingClientRect()
  dragPending = {
    key: item.key,
    startX: e.clientX,
    startY: e.clientY,
    offsetX: e.clientX - r.left,
    offsetY: e.clientY - r.top,
    rect: { ...item.rect },
  }
  window.addEventListener('pointermove', itemPointerMove)
  window.addEventListener('pointerup', itemPointerUp)
}
function itemPointerMove(e: PointerEvent): void {
  const pending = dragPending
  const board = boardEl.value
  if (!pending || !board) return
  const dx = e.clientX - pending.startX
  const dy = e.clientY - pending.startY
  if (!dragState.active && Math.hypot(dx, dy) < 5) return
  const br = board.getBoundingClientRect()
  const stepX = cellW.value + home.layout.gapX
  const stepY = cellH.value + home.layout.gapY
  dragState.active = true
  dragState.key = pending.key
  dragState.w = pending.rect.w
  dragState.h = pending.rect.h
  dragState.dx = dx
  dragState.dy = dy
  dragState.target = {
    x: Math.max(0, Math.min(boardCols.value - pending.rect.w, Math.round((e.clientX - br.left - pending.offsetX) / stepX))),
    y: Math.max(0, Math.round((e.clientY - br.top - pending.offsetY) / stepY)),
  }
  e.preventDefault()
}
function itemPointerUp(): void {
  window.removeEventListener('pointermove', itemPointerMove)
  window.removeEventListener('pointerup', itemPointerUp)
  const pending = dragPending
  dragPending = null
  const moved = dragState.active
  dragState.active = false
  dragState.key = ''
  if (!pending || !moved) return
  const group = activeGroup.value
  const movables = groupMovables(group)
  moveItem(movables, pending.key, dragState.target, boardCols.value)
  for (const m of movables) writeBackMovable(group, m)
  suppressClickKey = pending.key
  setTimeout(() => { suppressClickKey = '' }, 150)
  saveNow()
}
function wasDragged(key: string): boolean {
  return suppressClickKey === key
}
function startWidgetResize(e: PointerEvent, w: HomeWidget): void {
  e.preventDefault()
  e.stopPropagation()
  const stepX = cellW.value + home.layout.gapX
  const stepY = cellH.value + home.layout.gapY
  const startX = e.clientX
  const startY = e.clientY
  const startW = w.w
  const startH = w.h
  const prevSelect = document.body.style.userSelect
  document.body.style.userSelect = 'none'
  resizingWidgetId.value = w.id
  const move = (ev: PointerEvent) => {
    const nextW = Math.round((startW * stepX + (ev.clientX - startX)) / stepX)
    const nextH = Math.round((startH * stepY + (ev.clientY - startY)) / stepY)
    w.w = Math.max(1, Math.min(boardCols.value, nextW || 1))
    w.h = Math.max(1, Math.min(12, nextH || 1))
  }
  const up = () => {
    resizingWidgetId.value = ''
    document.body.style.userSelect = prevSelect
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    const group = activeGroup.value
    const movables = groupMovables(group)
    resizeItem(movables, widgetKey(w.id), w.w, w.h, boardCols.value)
    for (const m of movables) writeBackMovable(group, m)
    saveNow()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function setGroup(id: string): void { home.active = id }
function saveNow(): void {
  try { localStorage.setItem(HOME_KEY, JSON.stringify(home)) } catch { /* watch 已经报过一次 */ }
}

/* 分组 */
const groupEditor = reactive({ open: false, id: '', name: '' })
function openGroupEditor(id = ''): void {
  const g = home.groups.find((x) => x.id === id)
  groupEditor.open = true
  groupEditor.id = g ? g.id : ''
  groupEditor.name = g ? g.name : ''
}
function submitGroupEditor(): void {
  const name = groupEditor.name.trim()
  if (!name) return
  if (groupEditor.id) {
    const g = home.groups.find((x) => x.id === groupEditor.id)
    if (g) g.name = name
  } else {
    const g: HomeGroup = { id: uid('g'), name, items: [], widgets: [] }
    home.groups.push(g)
    home.active = g.id
  }
  groupEditor.open = false
  saveNow()
}
function deleteGroupById(id: string): void {
  const g = home.groups.find((x) => x.id === id)
  if (!g || home.groups.length <= 1) return
  if (!window.confirm(`删除分组「${g.name}」及其中的快捷方式与组件？`)) return
  home.groups = home.groups.filter((x) => x.id !== id)
  if (home.active === id) home.active = home.groups[0].id
  saveNow()
}
function deleteGroup(): void {
  const id = groupEditor.id
  if (!id || home.groups.length <= 1) return
  if (!window.confirm(`删除分组「${groupEditor.name}」及其中的快捷方式与组件？`)) return
  home.groups = home.groups.filter((x) => x.id !== id)
  if (home.active === id) home.active = home.groups[0].id
  groupEditor.open = false
  saveNow()
}

/* 添加：网站与组件同一个入口（原版把这两件事放在一个「＋」里） */
const addDialog = reactive({
  open: false,
  tab: 'site' as 'site' | 'widget',
  id: '',
  name: '',
  url: '',
  icon: '',
  iconBusy: false,
  iconNote: '',
})
const dialogIcon = computed(() => addDialog.icon || iconUrl(normalizeUrl(addDialog.url)))
function openAddDialog(tab: 'site' | 'widget' = 'site'): void {
  addDialog.open = true
  addDialog.tab = tab
  addDialog.id = ''
  addDialog.name = ''
  addDialog.url = ''
  addDialog.icon = ''
  addDialog.iconBusy = false
  addDialog.iconNote = ''
}
function openShortcutEditor(s?: HomeShortcut): void {
  openAddDialog('site')
  if (s) {
    addDialog.id = s.id
    addDialog.name = s.name
    addDialog.url = s.url
    addDialog.icon = s.icon || ''
  }
}
/** auto=true 只补空缺（网址失焦时自动跑）；手动点「获取图标」总是重新取 */
async function fetchDialogIcon(auto = false): Promise<void> {
  if (addDialog.iconBusy) return
  const url = normalizeUrl(addDialog.url)
  if (!/^https?:\/\//i.test(url)) {
    if (!auto) addDialog.iconNote = '先填一个 http(s) 网址'
    return
  }
  if (auto && addDialog.icon) return
  addDialog.iconBusy = true
  if (!auto) addDialog.iconNote = ''
  try {
    const icon = await fetchShortcutIcon(url)
    if (normalizeUrl(addDialog.url) !== url) return
    if (icon) {
      addDialog.icon = icon
      addDialog.iconNote = '已取到站点图标'
    } else if (!auto) {
      addDialog.iconNote = '没取到图标，先用首字母'
    }
  } finally {
    addDialog.iconBusy = false
  }
}
/** 保存后后台补图标：不让一次取图标把「保存」按钮卡成转圈 */
function queueShortcutIcon(group: HomeGroup, id: string, url: string): void {
  void fetchShortcutIcon(url).then((icon) => {
    const s = group.items.find((x) => x.id === id)
    if (icon && s && !s.icon) { s.icon = icon; saveNow() }
  })
}
function submitShortcut(): void {
  const name = addDialog.name.trim()
  const url = normalizeUrl(addDialog.url)
  if (!name || !url) return
  const icon = addDialog.icon.trim()
  const group = activeGroup.value
  if (addDialog.id) {
    const s = group.items.find((x) => x.id === addDialog.id)
    if (s) {
      const moved = s.url !== url
      s.name = name
      s.url = url
      if (icon) s.icon = icon
      else if (moved) s.icon = undefined
      if (!s.icon) queueShortcutIcon(group, s.id, url)
    }
  } else {
    const id = uid('s')
    const shortcut: HomeShortcut = { id, name, url }
    if (icon) shortcut.icon = icon
    group.items.push(shortcut)
    const taken = [
      ...group.widgets.map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h })),
      ...group.items.filter((s) => s !== shortcut).map((s) => ({ x: s.x ?? 0, y: s.y ?? 0, w: 1, h: 1 })),
    ]
    const spot = findFitPosition(taken, boardCols.value, 1, 1)
    shortcut.x = spot.x
    shortcut.y = spot.y
    if (!shortcut.icon) queueShortcutIcon(group, id, url)
  }
  addDialog.open = false
  saveNow()
}
function deleteShortcut(s: HomeShortcut): void {
  const group = activeGroup.value
  group.items = group.items.filter((x) => x.id !== s.id)
  saveNow()
}

/* 搜索 */
const homeSuggestions = computed(() => {
  const q = searchText.value.trim().toLowerCase()
  if (!q) return []
  const seen = new Set<string>()
  const out: Array<{ name: string; url: string; kind: string }> = []
  for (const g of home.groups) {
    for (const s of g.items) {
      if (!s.name.toLowerCase().includes(q) && !s.url.toLowerCase().includes(q)) continue
      if (seen.has(s.url)) continue
      seen.add(s.url)
      out.push({ name: s.name, url: s.url, kind: g.name })
      if (out.length >= 6) return out
    }
  }
  for (const h of history.value) {
    if (out.length >= 6) break
    if (!h.title.toLowerCase().includes(q) && !h.url.toLowerCase().includes(q)) continue
    if (seen.has(h.url)) continue
    seen.add(h.url)
    out.push({ name: h.title, url: h.url, kind: '历史' })
  }
  return out
})
function homeSearch(): void {
  const q = searchText.value.trim()
  if (!q) return
  navigate(engineTemplate() + encodeURIComponent(q))
}
function goSuggestion(url: string): void {
  searchText.value = ''
  navigate(url)
}

/* 便签 / 待办 */
const todoText = ref('')
function addTodo(): void {
  const t = todoText.value.trim()
  if (!t) return
  home.todos.push({ id: uid('t'), text: t, done: false })
  todoText.value = ''
  saveNow()
}
function removeTodo(id: string): void {
  home.todos = home.todos.filter((t) => t.id !== id)
  saveNow()
}

/* 设置 / 导入导出 */
const homeSettingsOpen = ref(false)
type HomeSettingsPage = 'appearance' | 'layout' | 'clock' | 'widgets' | 'groups' | 'data'
const settingsPage = ref<HomeSettingsPage>('appearance')
const HOME_SETTINGS_PAGES: Array<{ id: HomeSettingsPage; label: string }> = [
  { id: 'appearance', label: '外观与壁纸' },
  { id: 'layout', label: '布局与图标' },
  { id: 'clock', label: '时钟与日期' },
  { id: 'widgets', label: '组件' },
  { id: 'groups', label: '分组管理' },
  { id: 'data', label: '数据' },
]
const importFile = ref<HTMLInputElement | null>(null)
function exportHome(): void {
  try {
    const blob = new Blob([JSON.stringify(home, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `aziya-home-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  } catch (e) { console.warn(`[shell-browser] 主页配置导出失败：${String((e as Error)?.message || e)}`) }
}
function importHome(e: Event): void {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  if (!f) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const doc = JSON.parse(String(reader.result || '{}'))
      if (!doc || !Array.isArray(doc.groups) || !doc.groups.length) throw new Error('不是主页配置文件')
      if (!window.confirm('导入会覆盖当前主页配置（分组 / 快捷方式 / 布局 / 便签 / 待办），继续？')) return
      localStorage.setItem(HOME_KEY, JSON.stringify(doc))
      Object.assign(home, loadHome())
      homeSettingsOpen.value = false
    } catch (err) {
      window.alert(`导入失败：${String((err as Error)?.message || err)}`)
    } finally {
      input.value = ''
    }
  }
  reader.readAsText(f)
}
function resetHome(): void {
  if (!window.confirm('恢复默认主页？当前分组、快捷方式、布局、便签、待办、习惯与番茄钟设置会被清空。')) return
  Object.assign(home, defaultHome())
  saveNow()
  homeSettingsOpen.value = false
}

/* 图标 / 配色 */
const SITE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#84cc16']
function siteColor(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return SITE_COLORS[h % SITE_COLORS.length]
}
function iconUrl(url: string): string {
  try {
    const host = new URL(url).host
    return host ? `https://${host}/favicon.ico` : ''
  } catch { return '' }
}
/** 有取到的图标就用它，没有才退回 <host>/favicon.ico（老档里的快捷方式没有 icon 那一格） */
function shortcutIcon(s: HomeShortcut): string {
  return s.icon || iconUrl(s.url)
}
/**
 * 取站点图标：先走后端那条口（能读 HTML 里的 rel=icon / apple-touch-icon，
 * 再逐个验到真图片），后端不可用时退回浏览器里探根目录三连。
 * 返回空串 = 没取到（调用方照常保存，图标位置显示首字母）。
 */
async function fetchShortcutIcon(pageUrl: string): Promise<string> {
  const cfg = (window as any).__ICESY_CONFIG__ || {}
  if (cfg.httpBase) {
    try {
      const r = await fetch(String(cfg.httpBase).replace(/\/+$/, '') + '/api/shell-browser/favicon?url=' + encodeURIComponent(pageUrl), {
        headers: { authorization: 'Bearer ' + String(cfg.token || '') },
      })
      const j = r.ok ? await r.json().catch(() => null) : null
      if (j?.icon) return String(j.icon)
    } catch { /* 后端连不上就试浏览器探针 */ }
  }
  return probeIconInBrowser(pageUrl)
}
function probeIconInBrowser(pageUrl: string): Promise<string> {
  let origin = ''
  try { origin = new URL(pageUrl).origin } catch { return Promise.resolve('') }
  if (!/^https?:/.test(origin)) return Promise.resolve('')
  const list = ['/favicon.ico', '/favicon.png', '/apple-touch-icon.png'].map((p) => origin + p)
  return new Promise((resolve) => {
    let done = false
    let i = 0
    const finish = (v: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(v)
    }
    const timer = setTimeout(() => finish(''), 4000)
    const next = () => {
      if (done) return
      if (i >= list.length) { finish(''); return }
      const src = list[i++]
      const img = new Image()
      img.referrerPolicy = 'no-referrer'
      img.onload = () => finish(img.naturalWidth > 1 || img.naturalHeight > 1 ? src : '')
      img.onerror = next
      img.src = src
    }
    next()
  })
}
function onIconError(e: Event): void {
  const img = e.target as HTMLImageElement
  img.style.display = 'none'
}

/** 主页显示条件：激活页停在 about:blank（新标签的缺省落点）——一导航自动让位 */
const isHome = computed(() => {
  const u = activeTab()?.url || ''
  return u === 'about:blank' || u === ''
})
const dateLine = computed(() => {
  const d = now.value
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${week}`
})

/* ── 站点信息（地址栏左侧那颗锁/地球） ───────────────────────── */

const siteHost = computed(() => {
  try { return new URL(curUrl.value).host } catch { return '' }
})
const isSecure = computed(() => /^https:/i.test(curUrl.value))

/* ── 键盘快捷键（真实浏览器同形） ───────────────────────────── */

function onKeydown(e: KeyboardEvent): void {
  const meta = e.ctrlKey || e.metaKey
  if (meta && !e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); createTab('about:blank'); return }
  if (meta && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); reopenClosedTab(); return }
  if (meta && e.key.toLowerCase() === 'w') { e.preventDefault(); if (activeTab()) closeTab(activeTab()!.id); return }
  if (meta && e.key.toLowerCase() === 'l') { e.preventDefault(); (document.querySelector('.azb-addr input') as HTMLInputElement | null)?.select(); return }
  if (meta && e.key.toLowerCase() === 'r') { e.preventDefault(); if (e.shiftKey) hardReload(); else reload(); return }
  if (meta && e.key.toLowerCase() === 'f') { e.preventDefault(); openFind(); return }
  if (meta && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleBookmark(); return }
  if (meta && (e.key === '+' || e.key === '=')) { e.preventDefault(); zoomIn(); return }
  if (meta && e.key === '-') { e.preventDefault(); zoomOut(); return }
  if (meta && e.key === '0') { e.preventDefault(); zoomReset(); return }
  if (e.key === 'F12') { e.preventDefault(); openDevTools(); return }
  if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); createGroupForTab(activeTab()); return }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBack(); return }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); goForward(); return }
  if (e.key === 'Escape') {
    if (picking.value) { e.preventDefault(); void togglePick(); return }
    if (findOpen.value) { closeFind(); return }
    if (menuOpen.value || loginOpen.value || tabMenuOpen.value || groupMenuOpen.value || groupSubOpen.value) { closePopovers(); return }
    if (panel.value) { panel.value = '' }
  }
}

/* ── 网页模型：把内置浏览器里开着的 AI 网页接成群成员（2026-10-26） ──
 * 页面识别 / 注入 / 回收都在本窗做（webview.executeJavaScript）；
 * 群聊调度只在后端排件，这里每 ~1s 来取一件、注入、把稳定后的文字回信。
 * 图片/工具一律不碰：网页模型只贡献文字。 */
const webModelBindings = new Map<number, { id: string; platform: string; label?: string }>()
const webModelBusy = new Set<string>()
const webModelScanAt = new Map<number, number>()
let webModelTimer: ReturnType<typeof setInterval> | null = null
let webModelDetectAt = 0

function webModelCfg(): { base: string; token: string } {
  const cfg = (window as any).__ICESY_CONFIG__ || {}
  return { base: String(cfg.httpBase || '').replace(/\/+$/, ''), token: String(cfg.token || '') }
}
async function webModelFetch(path: string, init: RequestInit = {}): Promise<any> {
  const cfg = webModelCfg()
  if (!cfg.base) return null
  try {
    const r = await fetch(cfg.base + path, {
      ...init,
      headers: {
        authorization: 'Bearer ' + cfg.token,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...((init.headers as Record<string, string>) || {}),
      },
    })
    return r.ok ? await r.json().catch(() => null) : null
  } catch { return null }
}
async function detectWebModel(tab: WbTab): Promise<void> {
  const el = tab.el as any
  if (!el || typeof el.executeJavaScript !== 'function') return
  let found: any = null
  try { found = await el.executeJavaScript(WEB_MODEL_PAGE_SCRIPT, true) } catch { return }
  const prev = webModelBindings.get(tab.id)
  if (!found?.ok || !found.platform) {
    if (prev) detachModelBinding(tab.id)
    if (found?.platform) {
      void webModelFetch('/api/web-models/report', {
        method: 'POST',
        body: JSON.stringify({ platform: found.platform, label: found.label, url: tab.url, reason: found.reason || 'no_input' }),
      })
    }
    return
  }
  const id = 'web-' + String(found.platform)
  if (prev && prev.id !== id) detachModelBinding(tab.id)
  webModelBindings.set(tab.id, { id, platform: String(found.platform), label: String(found.label || '') })
  if (!prev || prev.id !== id) {
    void webModelFetch('/api/web-models/register', {
      method: 'POST',
      body: JSON.stringify({ platform: found.platform, label: found.label, icon: found.icon, url: found.url || tab.url, wcId: tab.wcId || 0 }),
    })
  }
}
async function runWebModelJob(tab: WbTab, id: string, job: any): Promise<void> {
  const el = tab.el as any
  let text = ''
  let error = ''
  try {
    // 网页可能还在生成上一条（用户手动聊过 / 上一轮没结束）：等它闲下来再注入，
    // 否则按钮是禁用的，注入会变成一条「找不到发送按钮」的假故障。
    let baseline: any = null
    for (let i = 0; i < 40; i++) {
      const pre = await el.executeJavaScript('window.__aziyaWebModel && window.__aziyaWebModel.read()', true).catch(() => null)
      if (!pre?.ok || !pre.streaming) { baseline = pre; break }
      await new Promise((r) => setTimeout(r, 1200))
    }
    const wmText = String(job?.text || '')
    // 后台 webview 里 document.execCommand 会静默失效（豆包实测）：先把这扇 guest 聚焦再填。
    try { el.focus() } catch { /* 老版本 webview 没有 focus 方法 */ }
    const fillR = await el.executeJavaScript(`window.__aziyaWebModel && window.__aziyaWebModel.fill(${JSON.stringify(wmText)})`, true).catch(() => null)
    if (!fillR?.ok) {
      error = '网页里没找到输入框（可能未登录或页面改版）'
    } else {
      // 给 React/ProseMirror 一两拍把新文本并进状态，再按发送。
      // 「发没发出去」必须隔一拍用 pending() 核对：发送生效后 DOM 清空有延迟，
      // 同步读会误判成没发出去，补发就连发两条（豆包实测踩过）。
      await new Promise((r) => setTimeout(r, 600))
      let fired: any = null
      let sent = false
      for (let i = 0; i < 3; i++) {
        fired = await el.executeJavaScript('window.__aziyaWebModel && window.__aziyaWebModel.fire()', true).catch(() => null)
        if (!fired?.ok) break
        await new Promise((r) => setTimeout(r, 900))
        const pend = await el.executeJavaScript('window.__aziyaWebModel && window.__aziyaWebModel.pending()', true).catch(() => null)
        if (pend?.ok && !pend.left) { sent = true; break }
      }
      if (!fired?.ok) error = '网页里没找到发送按钮（可能未登录或页面改版）'
      else if (!sent) error = '文字填进了输入框但发不出去（发送按钮可能变了或被禁用）'
      else {
        const baseCount = Number(baseline?.count) || 0
        const baselineText = String(baseline?.text || '')
        const started = Date.now()
        let last = ''
        let stable = 0
        const deadline = started + 135000
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 1200))
          const read = await el.executeJavaScript('window.__aziyaWebModel && window.__aziyaWebModel.read()', true).catch(() => null)
          if (!read?.ok) continue
          const got = String(read.text || '').trim()
          if (got && got === last) stable++
          else { last = got; stable = 0 }
          // 条数没涨但正文变了也算新回复（有的站点只保留一个回复节点，条数恒为 1）
          const changed = Number(read.count || 0) > baseCount || (!!got && got !== baselineText)
          if (got && changed && stable >= 2 && !read.streaming) { text = got; break }
          if (got && changed && stable >= 4) { text = got; break }
          if (!changed && !read.streaming && Date.now() - started > 30000) {
            error = '网页 30s 没有产生新回复（可能未登录、信号不好或页面选择器变了）'
            break
          }
        }
        if (!text && !error) error = '没等到网页回复（可能未登录、信号不好或页面选择器变了）'
      }
    }
  } catch (e) {
    error = String((e as Error)?.message || e)
  }
  void webModelFetch('/api/web-models/reply', { method: 'POST', body: JSON.stringify({ id, jobId: job?.jobId, text, error }) })
}
async function pollWebModels(): Promise<void> {
  if (!IS_ELECTRON) return
  const list = await webModelFetch('/api/web-models')
  const models = Array.isArray(list?.models) ? list.models : []
  for (const [tabId, b] of [...webModelBindings]) {
    const t = tabs.value.find((x) => x.id === tabId)
    if (!t) { webModelBindings.delete(tabId); continue }
    const m = models.find((x: any) => String(x?.id || '') === b.id)
    // 名单里没有 = 后端重启丢了；有但离线 = 心跳（30s 窗口）过期 —— 两种都重新登记。
    // 取件本身也续心跳，这条是「网页开着但没人来取件」时的那份兜底。
    if (m?.online) continue
    void webModelFetch('/api/web-models/register', {
      method: 'POST',
      body: JSON.stringify({ platform: b.platform, label: b.label || '', url: t.url, wcId: t.wcId || 0 }),
    })
  }
  // SPA 的输入框常常晚于 dom-ready 才挂上（豆包实测如此）：没绑定的标签每隔几秒补扫一次，
  // 否则页面明明开着，群设置里却永远看不到它，排好的件也没人来取。
  const liveIds = new Set(tabs.value.map((x) => x.id))
  for (const id of [...webModelScanAt.keys()]) if (!liveIds.has(id)) webModelScanAt.delete(id)
  for (const t of tabs.value) {
    if (webModelBindings.has(t.id)) continue
    if (Date.now() - (webModelScanAt.get(t.id) || 0) < 8000) continue
    webModelScanAt.set(t.id, Date.now())
    void detectWebModel(t)
  }
  const at = Number(list?.detectAt || 0)
  if (at > webModelDetectAt) {
    webModelDetectAt = at
    for (const t of tabs.value) void detectWebModel(t)
  }
  for (const [tabId, b] of [...webModelBindings]) {
    if (webModelBusy.has(b.id)) continue
    const t = tabs.value.find((x) => x.id === tabId)
    if (!t) { webModelBindings.delete(tabId); continue }
    const got = await webModelFetch('/api/web-models/jobs?id=' + encodeURIComponent(b.id))
    const job = got?.job
    if (!job) continue
    webModelBusy.add(b.id)
    void runWebModelJob(t, b.id, job).finally(() => webModelBusy.delete(b.id))
  }
}

/* ── 挂载 ───────────────────────────────────────────────────── */

onMounted(() => {
  // 先挂网页，再去问「起始地址」—— 那一次 IPC 失败不该让这扇窗变成一块白板
  if (IS_ELECTRON) createTab('about:blank', true, true)
  restoreTabGroups()
  void pollStats()
  statsTimer = setInterval(() => { void pollStats() }, 2500)
  webModelTimer = setInterval(() => { void pollWebModels() }, 900)
  void pollWebModels()
  void applyStartUrl()
  clockTimer = setInterval(() => { now.value = new Date(); applyDailyReset(home) }, 1000)
  window.addEventListener('keydown', onKeydown)
  offOpenTab = bridge().onShellBrowserOpenTab?.((p) => {
    const url = String(p?.url || '').trim()
    if (!url) return
    // Agent 新开一页 ⇒ 建一颗真标签（主进程在等它被认领）；导航交给主进程随后发的那次 Page.navigate
    createTab(url)
  }) || null
  offFocusTab = bridge().onShellBrowserFocusTab?.((p) => {
    const t = tabByWcId(Number(p?.wcId), String(p?.url || ''))
    if (t) activateTab(t.id)
  }) || null
  offCloseTab = bridge().onShellBrowserCloseTab?.((p) => {
    const t = tabByWcId(Number(p?.wcId), String(p?.url || ''))
    if (t) closeTab(t.id)
  }) || null
  offDownload = bridge().onShellBrowserDownload?.((p) => onDownload(p || {})) || null
  if (typeof ResizeObserver !== 'undefined' && boardWrapEl.value) {
    boardObserver = new ResizeObserver(() => measureBoard())
    boardObserver.observe(boardWrapEl.value)
  }
  measureBoard()
})

/** 起始地址由主进程给（工作流/节点带 url 打开时；没有就停在主页）。 */
async function applyStartUrl(): Promise<void> {
  let got: any = null
  try { got = await bridge().shellBrowserStartUrl?.() } catch (e) {
    console.warn(`[shell-browser] 取起始地址没取到，落在缺省页：${String((e as Error)?.message || e)}`)
  }
  const url = String(got?.url || '').trim()
  const t = activeTab()
  if (!url || !t) return
  if (t.url !== url) navigate(url)
}

onBeforeUnmount(() => {
  stopPomoTimer()
  boardObserver?.disconnect()
  boardObserver = null
  if (statsTimer) clearInterval(statsTimer)
  if (webModelTimer) clearInterval(webModelTimer)
  webModelTimer = null
  if (clockTimer) clearInterval(clockTimer)
  if (toastTimer) clearTimeout(toastTimer)
  if (siteStateTimer) clearTimeout(siteStateTimer)
  window.removeEventListener('keydown', onKeydown)
  try { offOpenTab?.() } catch { /* 已退 */ }
  try { offFocusTab?.() } catch { /* 已退 */ }
  try { offCloseTab?.() } catch { /* 已退 */ }
  try { offDownload?.() } catch { /* 已退 */ }
  for (const t of tabs.value) { try { t.el.remove() } catch { /* 已摘过 */ } }
  tabs.value = []
})

function closeWin(): void {
  bridge().closeShellBrowser?.()
}
</script>

<template>
  <div class="azb-shell-root" @click="closePopovers">
    <!-- 工具行：唯一顶部栏（标签全部移到左侧竖栏） -->
    <div class="azb-bar">
      <button class="azb-btn" :disabled="!IS_ELECTRON" title="后退 (Alt+←)" data-testid="browser-back" @click="goBack">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
      </button>
      <button class="azb-btn" :disabled="!IS_ELECTRON" title="前进 (Alt+→)" data-testid="browser-forward" @click="goForward">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
      </button>
      <button v-if="loading" class="azb-btn" :disabled="!IS_ELECTRON" title="停止加载" data-testid="browser-stop" @click="stopLoad">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <button v-else class="azb-btn" :disabled="!IS_ELECTRON" title="重新加载 (Ctrl+R)" data-testid="browser-reload" @click="reload">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 11-2.64-6.36M21 3v6h-6" /></svg>
      </button>

      <div class="azb-addr" :class="{ 'azb-addr--insecure': !isSecure && !!curUrl }">
        <button class="azb-addr__site" type="button" data-testid="browser-site-info" :title="isSecure ? '安全连接（HTTPS）· 点开看登录态' : '非 HTTPS · 点开看登录态'" @click.stop="toggleLogin">
          <svg v-if="isSecure" class="azb-addr__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" /></svg>
          <svg v-else class="azb-addr__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18" /></svg>
          <span v-if="siteHost" class="azb-addr__host">{{ siteHost }}</span>
        </button>
        <input
          v-model="urlInput"
          type="text"
          spellcheck="false"
          placeholder="搜索或输入网址"
          data-testid="browser-address"
          :disabled="!IS_ELECTRON"
          @keydown.enter="navigateSmart()"
        >
        <button class="azb-addr__star" :class="{ on: isBookmarked }" type="button" data-testid="browser-bookmark" :title="isBookmarked ? '从主页移除收藏 (Ctrl+D)' : '收藏到主页 (Ctrl+D)'" @click.stop="toggleBookmark">
          <svg viewBox="0 0 24 24" :fill="isBookmarked ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6L3.3 9.9l6-.9z" /></svg>
        </button>
      </div>

      <button class="azb-icon-btn" :class="{ on: picking }" type="button" data-testid="browser-pick" :disabled="!IS_ELECTRON || isHome" :title="picking ? '退出拾取 (Esc)' : '拾取页面元素并存进元素库'" @click.stop="togglePick">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
      </button>

      <button class="azb-icon-btn" :class="{ on: panel === 'agent' }" type="button" data-testid="browser-agent" :title="'Agent 状态：' + agentLine" @click.stop="togglePanel('agent')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="12" rx="3" /><path d="M9 12h.01M15 12h.01M9.5 16h5M12 7V4M9 4h6" /></svg>
        <span class="azb-icon-btn__dot" :class="'azb-icon-btn__dot--' + (hostStats?.running ? 'on' : 'off')" aria-hidden="true"></span>
      </button>

      <button class="azb-icon-btn" :class="{ on: loginOpen, 'azb-icon-btn--login': loginTone === 'on' }" type="button" data-testid="browser-login" title="登录态（这一站 / 清除登录数据）" @click.stop="toggleLogin">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.6-3.4 4.4-5 8-5s6.4 1.6 8 5" /></svg>
        <span v-if="loginTone === 'on'" class="azb-icon-btn__dot azb-icon-btn__dot--on" aria-hidden="true"></span>
      </button>

      <button class="azb-btn" type="button" title="菜单" data-testid="browser-menu" @click.stop="toggleMenu">
        <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="12" cy="19" r="1.7" /></svg>
      </button>

      <WindowControls class="azb-winctl" />

      <span v-if="loading" class="azb-progress" aria-hidden="true"></span>
    </div>

    <div class="azb-main" :class="{ 'azb-main--rail-right': rail.side === 'right' }">
      <!-- 竖向标签栏：图标态常驻，点一下展开、移开自动收起（悬停展开会卡，已去掉）；中键关标签；可拖宽 / 换边 / 换样式 -->
      <aside
        class="azb-rail"
        :class="railClass"
        :style="railStyleVars"
        @click="onRailClick"
        @mouseleave="onRailLeave"
      >
        <div class="azb-rail__head">
          <span class="azb-brand" data-testid="browser-brand" :title="SHELL_BROWSER_TITLE">
            <svg viewBox="0 0 520 520" aria-hidden="true">
              <rect y=".8" width="520" height="520" rx="150" fill="#249c92" />
              <path fill="#fff" d="M411,438.9c-17.9,0-35.7,0-53.6,0-10.5,0-18.6-4.6-24.4-13.3-3.5-5.2-7-10.4-10.5-15.7-3.2-4.6-7.8-5.5-12.3-2.1-10.4,7.9-21.6,14.6-33.5,20-18.4,8.3-37.7,13.1-57.9,14.3-29.3,1.8-57.2-3.9-83.7-16.6-18.3-8.8-34.7-20.5-49-34.9-28.2-28.4-45.8-62.4-52.1-101.8-7.3-45.9,2.2-88.4,28.1-127.1,18.6-27.8,43-49,73.6-62.7,26.8-12.1,55-16.2,84.2-13.9,29.9,2.3,57.2,12,82.1,28.8,11.6,7.8,22.1,17,31.7,27.2,4,4.2,9.1,4.2,13.2,0,15.5-16.1,30.9-32.1,46.4-48.1,2.9-3,6.5-4.7,10.7-4.7,21.1,0,42.2,0,63.3,0,8.7,0,13.6,9.6,8.8,17-11.3,17.5-22.7,34.9-34,52.4-15.2,23.5-30.3,47-45.4,70.6-2.5,3.8-3.6,8-3.6,12.6,0,41.6,0,83.2,0,124.8,0,7.6,5,12.5,12.7,12.5,20,0,40,0,60,0,7.5,0,12.2,4.5,12.2,12,0,12.3,0,24.7,0,37,0,7-4.9,11.9-11.9,11.9-18.4,0-36.8,0-55.1,0h0ZM294.8,261.7c-.4-23.7-7.3-43.6-22.1-60.8-26-30.2-71.1-38.9-105.9-19.7-28.1,15.4-42.8,40-45.4,71.5-2.2,25.6,5.3,48.5,21.6,68.5,29.7,36.4,82.6,41.9,118.7,11.7,22.5-18.8,32.5-43.6,33.1-71.3Z" />
            </svg>
            <b>{{ SHELL_BROWSER_TITLE }}</b>
          </span>
          <button
            v-if="railExpanded"
            class="azb-rail__toggle"
            type="button"
            data-testid="browser-rail-pin"
            :title="rail.pinned ? '取消固定（改回点开 / 移开收起）' : '固定展开'"
            @click.stop="toggleRailPin"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6M12 4v7M8 11h8l-1.2 4H9.2zM12 15v5" /></svg>
          </button>
        </div>

        <div class="azb-tabs">
          <template v-for="row in railRows" :key="row.key">
            <!-- 分组：蓝胶囊组头（折叠 / 组名 / 组内新建 / 重命名）+ 蓝竖线缩进的组内标签 -->
            <section
              v-if="row.kind === 'group'"
              class="azb-tabgroup"
              data-testid="browser-tab-group"
              :class="{ 'azb-tabgroup--collapsed': row.group.collapsed, 'azb-tabgroup--drop': dragOverGroup === row.group.id }"
              @contextmenu.prevent.stop="openGroupMenu($event, row.group)"
              @dragover="onGroupDragOver($event, row.group)"
              @dragleave="onGroupDragLeave(row.group)"
              @drop="onGroupDrop($event, row.group)"
            >
              <div class="azb-tabgroup__head">
                <button v-if="editingGroupId !== row.group.id" class="azb-tabgroup__pill" type="button" data-testid="browser-tab-group-pill" :title="row.group.collapsed ? '展开分组' : '收起分组'" @click="onGroupPillClick(row.group)">
                  <svg class="azb-tabgroup__chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
                  <span class="azb-tabgroup__name">{{ row.group.name }}</span>
                </button>
                <span v-else class="azb-tabgroup__pill azb-tabgroup__pill--edit">
                  <svg class="azb-tabgroup__chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
                  <input
                    v-model="groupNameDraft"
                    class="azb-tabgroup__input"
                    type="text"
                    data-testid="browser-tab-group-name"
                    spellcheck="false"
                    @click.stop
                    @keydown.enter.prevent="commitGroupRename(row.group)"
                    @keydown.esc.prevent="cancelGroupRename()"
                    @blur="commitGroupRename(row.group)"
                  >
                </span>
                <span class="azb-tabgroup__spacer"></span>
                <span class="azb-tabgroup__acts">
                  <button class="azb-tabgroup__act" type="button" title="在本组新建标签页" data-testid="browser-tab-group-new" @click.stop="newTabInGroup(row.group)">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
                  </button>
                  <button class="azb-tabgroup__act" type="button" title="重命名分组" data-testid="browser-tab-group-rename" @click.stop="startGroupRename(row.group)">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.8 2.6l2.6 2.6L6 12.6l-3.4.8.8-3.4z" /><path d="M9.2 4.2l2.6 2.6" /></svg>
                  </button>
                </span>
              </div>
              <div v-if="!row.group.collapsed" class="azb-tabgroup__body">
                <div
                  v-for="t in row.members"
                  :key="t.id"
                  class="azb-tab"
                  data-testid="browser-tab"
                  :data-tab-id="t.id"
                  :class="{ active: t.id === activeId, loading: t.loading }"
                  :title="t.title || t.url"
                  draggable="true"
                  @click="activateTab(t.id)"
                  @auxclick="onTabAux($event, t.id)"
                  @contextmenu.prevent.stop="openTabMenu($event, t)"
                  @dragstart="onTabDragStart($event, t)"
                  @dragend="onTabDragEnd"
                >
                  <img v-if="t.fav" class="azb-tab__fav" :src="t.fav" alt="" @error="t.fav = ''">
                  <span v-else-if="t.loading" class="azb-tab__spin" aria-hidden="true"></span>
                  <svg v-else class="azb-tab__globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18" /></svg>
                  <span class="azb-tab__title">{{ t.title || '新标签页' }}</span>
                  <span class="azb-tab__close" title="关闭标签（中键也可）" data-testid="browser-tab-close" @click.stop="closeTab(t.id)">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4l8 8M12 4L4 12" /></svg>
                  </span>
                </div>
              </div>
            </section>
            <div
              v-else
              class="azb-tab"
              data-testid="browser-tab"
              :data-tab-id="row.tab.id"
              :class="{ active: row.tab.id === activeId, loading: row.tab.loading }"
              :title="row.tab.title || row.tab.url"
              draggable="true"
              @click="activateTab(row.tab.id)"
              @auxclick="onTabAux($event, row.tab.id)"
              @contextmenu.prevent.stop="openTabMenu($event, row.tab)"
              @dragstart="onTabDragStart($event, row.tab)"
              @dragend="onTabDragEnd"
            >
              <img v-if="row.tab.fav" class="azb-tab__fav" :src="row.tab.fav" alt="" @error="row.tab.fav = ''">
              <span v-else-if="row.tab.loading" class="azb-tab__spin" aria-hidden="true"></span>
              <svg v-else class="azb-tab__globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18" /></svg>
              <span class="azb-tab__title">{{ row.tab.title || '新标签页' }}</span>
              <span class="azb-tab__close" title="关闭标签（中键也可）" data-testid="browser-tab-close" @click.stop="closeTab(row.tab.id)">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4l8 8M12 4L4 12" /></svg>
              </span>
            </div>
          </template>
          <button class="azb-tab-add" title="新建标签页 (Ctrl+T)" data-testid="browser-tab-new" @click="createTab('about:blank')">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
            <span class="azb-tab-add__label">新标签页</span>
          </button>
        </div>

        <span v-if="railExpanded" class="azb-rail__resize" title="拖动调整宽度" @mousedown="startRailResize"></span>
      </aside>

      <div class="azb-content">
    <!-- ②c 查找栏（Ctrl+F） -->
    <div v-if="findOpen" class="azb-find" data-testid="browser-find">
      <input v-model="findText" placeholder="在页面中查找" data-testid="browser-find-input" @keydown.enter="doFind(!$event.shiftKey)">
      <span class="azb-find__count" data-testid="browser-find-count">{{ findText ? (findHits ? findIndex + '/' + findHits : '0/0') : '' }}</span>
      <button class="azb-btn" title="上一个" data-testid="browser-find-prev" @click="doFind(false)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 15l-6-6-6 6" /></svg>
      </button>
      <button class="azb-btn" title="下一个" data-testid="browser-find-next" @click="doFind(true)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <button class="azb-btn" title="关闭" data-testid="browser-find-close" @click="closeFind">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>

    <!-- ②d 元素拾取：页内点选 → 按名存进元素库（元素库列表/CRUD 后置，这里只做拾取与落档） -->
    <div v-if="picking" class="azb-pickhint" data-testid="browser-pick-hint" @click.stop>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
      <span>在页面里点一下要捕获的元素 · Esc 或再点顶部「拾取」退出</span>
    </div>
    <div v-if="pickResult" class="azb-find azb-pick" data-testid="browser-pick-panel" @click.stop>
      <div class="azb-pick__row">
        <span class="azb-pick__badge">已拾取</span>
        <code class="azb-pick__sel" :title="pickResult.selector">{{ pickResult.selector }}</code>
        <button class="azb-btn" type="button" title="关闭" data-testid="browser-pick-close" @click="clearPick">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div class="azb-pick__row azb-pick__form">
        <label class="azb-pick__field">名字<input v-model="pickName" data-testid="browser-pick-name" spellcheck="false" autocomplete="off" placeholder="流程里写 库:名字"></label>
        <label class="azb-pick__field">分组<input v-model="pickGroup" data-testid="browser-pick-group" spellcheck="false" autocomplete="off" placeholder="可空 → 默认分组"></label>
        <label class="azb-pick__field azb-pick__field--criteria">criteria<input v-model="pickCriteria" data-testid="browser-pick-criteria" spellcheck="false" autocomplete="off" placeholder="URL 前缀，可空 = 不限"></label>
        <button class="azb-pick__primary" type="button" data-testid="browser-pick-save" :disabled="pickBusy" @click="savePick">{{ pickBusy ? '保存中…' : (pickSaved ? '再次保存' : '存进元素库') }}</button>
        <button class="azb-pick__link" type="button" data-testid="browser-pick-test" @click="testPick">试跑高亮</button>
        <button class="azb-pick__link" type="button" data-testid="browser-pick-send-chat" @click="sendPickToChat">发送到对话</button>
      </div>
      <p class="azb-find__count azb-pick__msg" data-testid="browser-pick-msg">{{ pickMsg }}</p>
    </div>

    <!-- ③ 页面区 -->
    <div class="azb-body">
      <div ref="host" class="azb-view" />
      <div v-if="loading" class="azb-loading">加载中…</div>

      <!-- 新标签页主页（吸收 iTab：分组 / 格子桌面 / 搜索 / 组件 / 主题壁纸 / 完整设置） -->
      <div
        v-if="isHome"
        class="azb-home"
        data-testid="browser-home"
        :class="homeClass"
        :style="homeVars"
        @click="homeSettingsOpen = false"
      >
        <div class="azb-home__bg" :style="homeBgStyle" aria-hidden="true"></div>
        <div class="azb-home__scrim" :style="{ opacity: home.wallpaperMask / 100 }" aria-hidden="true"></div>
        <div class="azb-home__inner">
          <header class="azb-home__top">
            <span class="azb-home__brand">Aziya 起始页</span>
            <div class="azb-home__tools">
              <button type="button" title="主页设置" data-testid="browser-home-settings" @click.stop="homeSettingsOpen = true">设置</button>
              <button v-if="home.view === 'widget'" type="button" class="primary" title="添加网站或组件" data-testid="browser-home-add" @click.stop="openAddDialog()">＋ 添加</button>
            </div>
          </header>

          <div class="azb-home__center" :class="{ 'azb-home__center--left': home.layout.align === 'left' }">
            <div
              v-if="home.clock.show"
              class="azb-home__clockwrap"
              :title="home.view === 'simple' ? '双击回到组件模式' : '双击切到极简模式'"
              @dblclick="toggleSimpleMode"
            >
              <div class="azb-home__hello">{{ greeting }}</div>
              <div class="azb-home__clock" :class="'azb-home__clock--' + home.clock.style">{{ clockText }}</div>
              <div class="azb-home__date">{{ dateLine }}</div>
            </div>

            <div v-if="home.showSearch" class="azb-home__searchwrap">
              <div class="azb-home__search">
                <button class="azb-home__engine" data-testid="browser-home-engine" :title="'切换搜索引擎（当前 ' + engineLabel + '）'" @click="toggleEngine">{{ engineLabel }}</button>
                <input
                  v-model="searchText"
                  type="text"
                  data-testid="browser-home-search"
                  :placeholder="'用 ' + engineLabel + ' 搜索，或直接输入网址'"
                  spellcheck="false"
                  @keydown.enter="homeSearch()"
                >
                <button class="azb-home__go" title="搜索" data-testid="browser-home-go" @click="homeSearch()">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
                </button>
              </div>
              <div v-if="homeSuggestions.length" class="azb-home__suggest">
                <button v-for="s in homeSuggestions" :key="s.url" type="button" @click="goSuggestion(s.url)">
                  <span class="azb-home__suggest-name">{{ s.name }}</span>
                  <span class="azb-home__suggest-url">{{ s.url }}</span>
                  <em>{{ s.kind }}</em>
                </button>
              </div>
            </div>

            <nav v-if="home.view === 'widget'" class="azb-home__tags" data-testid="browser-home-tags" @click.stop>
              <button
                v-for="g in home.groups"
                :key="g.id"
                type="button"
                class="azb-home__tag"
                data-testid="browser-home-tag"
                :class="{ active: g.id === home.active }"
                @click="setGroup(g.id)"
                @dblclick="openGroupEditor(g.id)"
                @contextmenu.prevent="openGroupEditor(g.id)"
              >
                <span>{{ g.name }}</span>
                <em>{{ g.items.length }}</em>
              </button>
              <button type="button" class="azb-home__tag azb-home__tag--add" title="新建分组" data-testid="browser-home-tag-new" @click.stop="openGroupEditor()">＋</button>
            </nav>

            <div
              v-if="home.view === 'widget'"
              ref="boardWrapEl"
              class="azb-home__board"
            >
              <div
                ref="boardEl"
                class="azb-home__grid"
                :style="boardStyle"
                @click.stop
              >
                <!-- 拖拽中：目标格子给一个虚线占位（原版落点反馈） -->
                <div
                  v-if="dragState.active"
                  class="azb-home__ghost"
                  :style="cellStyle({ x: dragState.target.x, y: dragState.target.y, w: dragState.w, h: dragState.h })"
                  aria-hidden="true"
                ></div>
                <!-- 每颗图标/组件都带格子坐标：整颗可拖到任意空格，组件右下角可拉大小 -->
                <template v-for="item in boardItems" :key="item.key">
                  <section
                    v-if="item.kind === 'widget'"
                    class="azb-widget azb-widget--widget"
                    :class="[`azb-widget--${item.widget.type}`, { 'azb-widget--dragging': dragState.active && dragState.key === item.key, 'azb-widget--resizing': resizingWidgetId === item.widget.id }]"
                    :style="[cellStyle(item.rect), dragState.active && dragState.key === item.key ? { transform: `translate(${dragState.dx}px, ${dragState.dy}px)` } : {}]"
                    @pointerdown="itemPointerDown($event, item)"
                  >
                    <header title="拖动组件调整位置">
                      <span class="azb-widget__grip" title="拖动排序">⠿</span>
                    <b>{{ widgetLabel(item.widget.type) }}</b>
                    <em v-if="item.widget.type === 'calendar'">{{ monthLabel }}</em>
                    <em v-else-if="item.widget.type === 'todos'">{{ home.todos.filter((t) => !t.done).length }} 项未完成</em>
                    <em v-else-if="item.widget.type === 'pomodoro'">{{ home.pomodoro.rounds }} 轮</em>
                    <em v-else-if="item.widget.type === 'habits'">{{ home.habits.filter(habitDone).length }}/{{ home.habits.length }}</em>
                    <span class="azb-widget__spacer"></span>
                    <span class="azb-widget__acts">
                      <button v-if="item.widget.type === 'notes'" type="button" title="清空便签" @click="home.notes = ''; saveNow()">清空</button>
                      <button type="button" class="azb-widget__size" :title="'尺寸：' + widgetSizeLabel(item.widget) + '（点击切换预设）'" @click="cycleWidgetSize(item.widget)">{{ widgetSizeLabel(item.widget) }}</button>
                      <button type="button" title="移除组件" @click="removeHomeWidget(item.widget.id)">×</button>
                    </span>
                  </header>

                  <textarea v-if="item.widget.type === 'notes'" v-model="home.notes" placeholder="随手记点什么…"></textarea>

                  <template v-else-if="item.widget.type === 'calendar'">
                    <div class="azb-cal__head">
                      <span v-for="dayName in weekHead" :key="dayName">{{ dayName }}</span>
                    </div>
                    <div class="azb-cal">
                      <span v-for="(c, i) in calendarCells" :key="i" :class="{ empty: !c.day, today: c.today }">{{ c.day || '' }}</span>
                    </div>
                  </template>

                  <template v-else-if="item.widget.type === 'todos'">
                    <div class="azb-widget__add">
                      <input v-model="todoText" placeholder="添加待办，回车" @keydown.enter="addTodo()">
                      <button type="button" title="添加" @click="addTodo()">＋</button>
                    </div>
                    <ul class="azb-widget__todos">
                      <li v-for="t in home.todos" :key="t.id">
                        <label>
                          <input v-model="t.done" type="checkbox">
                          <span :class="{ done: t.done }">{{ t.text }}</span>
                        </label>
                        <button type="button" title="删除" @click="removeTodo(t.id)">×</button>
                      </li>
                    </ul>
                  </template>

                  <template v-else-if="item.widget.type === 'pomodoro'">
                    <div class="azb-pomo" :class="{ 'azb-pomo--break': pomoMode === 'break' }">
                      <div class="azb-pomo__top">
                        <span class="azb-pomo__mode">{{ pomoLabel }}</span>
                        <em>{{ home.pomodoro.rounds }} 轮完成</em>
                      </div>
                      <div class="azb-pomo__time">{{ pomoText }}</div>
                      <div class="azb-pomo__bar"><i :style="{ width: pomoProgress * 100 + '%' }"></i></div>
                      <div class="azb-pomo__acts">
                        <button type="button" class="azb-pomo__toggle" @click="pomoToggle">{{ pomoRunning ? '暂停' : '开始' }}</button>
                        <button type="button" title="切到下一段" @click="pomoSkip">跳过</button>
                        <button type="button" title="回到专注起点" @click="pomoReset">重置</button>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="item.widget.type === 'calculator'">
                    <div class="azb-calc">
                      <div class="azb-calc__screen">
                        <em>{{ calc.expr || ' ' }}</em>
                        <b>{{ calc.display }}</b>
                      </div>
                      <div class="azb-calc__pad">
                        <button type="button" data-key="clear" @click="calcClear">C</button>
                        <button type="button" data-key="back" @click="calcBackspace">⌫</button>
                        <button type="button" data-key="sign" @click="calcSign">±</button>
                        <button type="button" data-key="divide" class="op" @click="calcOperator('/')">÷</button>
                        <button type="button" data-key="7" @click="calcNumber('7')">7</button>
                        <button type="button" data-key="8" @click="calcNumber('8')">8</button>
                        <button type="button" data-key="9" @click="calcNumber('9')">9</button>
                        <button type="button" data-key="multiply" class="op" @click="calcOperator('*')">×</button>
                        <button type="button" data-key="4" @click="calcNumber('4')">4</button>
                        <button type="button" data-key="5" @click="calcNumber('5')">5</button>
                        <button type="button" data-key="6" @click="calcNumber('6')">6</button>
                        <button type="button" data-key="minus" class="op" @click="calcOperator('-')">−</button>
                        <button type="button" data-key="1" @click="calcNumber('1')">1</button>
                        <button type="button" data-key="2" @click="calcNumber('2')">2</button>
                        <button type="button" data-key="3" @click="calcNumber('3')">3</button>
                        <button type="button" data-key="plus" class="op" @click="calcOperator('+')">+</button>
                        <button type="button" data-key="0" class="wide" @click="calcNumber('0')">0</button>
                        <button type="button" data-key="dot" @click="calcNumber('.')">.</button>
                        <button type="button" data-key="equals" class="eq" @click="calcEquals">=</button>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="item.widget.type === 'habits'">
                    <div class="azb-habits">
                      <div v-if="!home.habits.length" class="azb-habits__empty">加一个每日小目标，比如「喝 8 杯水」。</div>
                      <div v-for="h in home.habits" :key="h.id" class="azb-habit" :class="{ done: habitDone(h) }">
                        <div class="azb-habit__head">
                          <b :title="h.name">{{ h.name }}</b>
                          <em>{{ h.current }}/{{ h.target }}<span v-if="habitDone(h)"> 完成</span></em>
                          <button type="button" class="azb-habit__del" title="删除习惯" @click="removeHabit(h.id)">×</button>
                        </div>
                        <div class="azb-habit__bar"><i :style="{ width: habitPercent(h) + '%' }"></i></div>
                        <div class="azb-habit__acts">
                          <button type="button" title="减少一次" @click="stepHabit(h, -1)">−</button>
                          <button type="button" class="add" title="完成一次" @click="stepHabit(h, 1)">＋</button>
                        </div>
                      </div>
                      <div class="azb-habits__add">
                        <input v-model="habitName" placeholder="添加习惯" @keydown.enter="addHabit()">
                        <input v-model.number="habitTarget" type="number" min="1" max="999" title="每日目标次数" @keydown.enter="addHabit()">
                        <button type="button" title="添加" @click="addHabit()">＋</button>
                      </div>
                    </div>
                  </template>

                  <span class="azb-widget__resize" title="拖动调整大小" @pointerdown.stop.prevent="startWidgetResize($event, item.widget)"></span>
                </section>

                  <div
                    v-else
                    class="azb-home__tile"
                    :class="{ 'azb-home__tile--dragging': dragState.active && dragState.key === item.key, 'azb-home__tile--noname': !home.layout.showNames }"
                    :style="[cellStyle(item.rect), dragState.active && dragState.key === item.key ? { transform: `translate(${dragState.dx}px, ${dragState.dy}px)` } : {}]"
                    :title="item.shortcut.url"
                    @pointerdown="itemPointerDown($event, item)"
                    @click="wasDragged(item.key) || navigate(item.shortcut.url)"
                    @auxclick="($event.button === 1) && !wasDragged(item.key) && createTab(item.shortcut.url)"
                    @contextmenu.prevent="openShortcutEditor(item.shortcut)"
                  >
                    <span class="azb-home__favicon" :style="{ background: siteColor(item.shortcut.name) }">
                      <img v-if="shortcutIcon(item.shortcut)" :src="shortcutIcon(item.shortcut)" alt="" loading="lazy" @error="onIconError">
                      <i>{{ item.shortcut.name.slice(0, 1) }}</i>
                    </span>
                    <span v-if="home.layout.showNames" class="azb-home__sname">{{ item.shortcut.name }}</span>
                    <span class="azb-home__tile-acts">
                      <button type="button" title="编辑" @click.stop="openShortcutEditor(item.shortcut)">✎</button>
                      <button type="button" title="删除" @click.stop="deleteShortcut(item.shortcut)">×</button>
                    </span>
                  </div>
                </template>

                <button
                  type="button"
                  class="azb-home__tile azb-home__tile--add"
                  title="添加网站或组件"
                  :style="cellStyle(addTileRect)"
                  @click="openAddDialog()"
                >
                  <span class="azb-home__favicon azb-home__favicon--ghost">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
                  </span>
                  <span v-if="home.layout.showNames" class="azb-home__sname">添加</span>
                </button>
              </div>
            </div>
            <div v-if="home.view === 'widget' && !activeGroup.items.length" class="azb-home__empty">这个分组还没有快捷方式 —— 点「添加」，或把常用网站放进来。</div>
          </div>
        </div>

        <!-- 主页设置（分页 + 分组） -->
        <div v-if="homeSettingsOpen" class="azb-home__modal azb-home__modal--settings" @click.self="homeSettingsOpen = false">
          <div class="azb-home__settings" @click.stop>
            <header>
              <b>主页设置</b>
              <button type="button" title="关闭" @click="homeSettingsOpen = false">×</button>
            </header>
            <div class="azb-home__settings-main">
              <nav class="azb-home__settings-nav">
                <button
                  v-for="p in HOME_SETTINGS_PAGES"
                  :key="p.id"
                  type="button"
                  :class="{ active: settingsPage === p.id }"
                  @click="settingsPage = p.id"
                >{{ p.label }}</button>
              </nav>
              <div class="azb-home__settings-body">
                <!-- 外观与壁纸 -->
                <template v-if="settingsPage === 'appearance'">
                  <h4>主题</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: home.theme === 'auto' }" @click="home.theme = 'auto'">跟随应用</button>
                    <button type="button" :class="{ active: home.theme === 'light' }" @click="home.theme = 'light'">浅色</button>
                    <button type="button" :class="{ active: home.theme === 'dark' }" @click="home.theme = 'dark'">深色</button>
                  </div>
                  <h4>组件背景</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: !home.glass }" @click="home.glass = false">实色（跟随主题）</button>
                    <button type="button" :class="{ active: home.glass }" @click="home.glass = true">半透明</button>
                  </div>
                  <p class="azb-home__hint">默认实色：组件用应用主题的白/黑卡片，和整体更统一；半透明是毛玻璃效果，可自行切换。</p>
                  <h4>壁纸</h4>
                  <div class="azb-home__walls">
                    <button
                      v-for="(w, i) in WALLPAPERS"
                      :key="w.label"
                      type="button"
                      class="azb-home__wall"
                      :class="{ active: home.wallpaper === i && !home.wallpaperUrl, 'azb-home__wall--theme': i === 0 }"
                      :style="{ background: w.css || 'var(--an-background, #f2f2f7)' }"
                      :title="w.label"
                      @click="home.wallpaper = i; home.wallpaperUrl = ''"
                    >{{ w.label }}</button>
                  </div>
                  <div class="azb-home__field">
                    <span>自定义图片</span>
                    <div class="azb-home__inline azb-home__wallpick">
                      <span
                        v-if="home.wallpaperUrl"
                        class="azb-home__wallthumb"
                        :style="{ backgroundImage: `url('${home.wallpaperUrl}')` }"
                        aria-hidden="true"
                      ></span>
                      <input ref="wallpaperFileEl" type="file" accept="image/*" hidden @change="onWallpaperFile">
                      <button type="button" @click="wallpaperFileEl?.click()">{{ home.wallpaperUrl ? '换一张' : '选择图片' }}</button>
                      <button v-if="home.wallpaperUrl" type="button" @click="home.wallpaperUrl = ''">清除</button>
                    </div>
                  </div>
                  <label class="azb-home__field">
                    <span>壁纸模糊度：{{ home.wallpaperBlur }}px</span>
                    <input v-model.number="home.wallpaperBlur" type="range" min="0" max="30" step="1">
                  </label>
                  <label class="azb-home__field">
                    <span>遮罩浓度：{{ home.wallpaperMask }}%</span>
                    <input v-model.number="home.wallpaperMask" type="range" min="0" max="80" step="2">
                  </label>
                  <label class="azb-home__row"><input v-model="home.wallpaperSwitch" type="checkbox"> 桌面显示壁纸切换按钮</label>
                  <p class="azb-home__hint">默认「跟随主题」：背景与文字直接用应用皮肤色。选了壁纸或图片才切成白字 + 深色遮罩。</p>
                </template>

                <!-- 布局与图标 -->
                <template v-else-if="settingsPage === 'layout'">
                  <h4>桌面模式</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: home.view === 'widget' }" @click="home.view = 'widget'">组件</button>
                    <button type="button" :class="{ active: home.view === 'simple' }" @click="home.view = 'simple'">极简</button>
                  </div>
                  <p class="azb-home__hint">极简模式只留时间与搜索；双击桌面的时间也能快速切换（与原版一致）。</p>
                  <h4>对齐</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: home.layout.align === 'center' }" @click="home.layout.align = 'center'">居中</button>
                    <button type="button" :class="{ active: home.layout.align === 'left' }" @click="home.layout.align = 'left'">居左</button>
                  </div>
                  <label class="azb-home__field">
                    <span>图标大小：{{ home.layout.iconSize }}px</span>
                    <input v-model.number="home.layout.iconSize" data-set="iconSize" type="range" min="40" max="100" step="2" @input="onIconSizeInput">
                  </label>
                  <h4>图标形状</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: !home.layout.circle }" @click="setIconShape('default')">默认</button>
                    <button type="button" :class="{ active: home.layout.circle }" @click="setIconShape('round')">圆形</button>
                  </div>
                  <label class="azb-home__field">
                    <span>图标圆角：{{ home.layout.radius }}px</span>
                    <input v-model.number="home.layout.radius" data-set="radius" type="range" min="0" :max="Math.round(home.layout.iconSize / 2)" step="1" @input="home.layout.circle = false">
                  </label>
                  <label class="azb-home__field">
                    <span>图标不透明度：{{ Math.round(home.layout.opacity * 100) }}%</span>
                    <input v-model.number="home.layout.opacity" data-set="opacity" type="range" min="0.2" max="1" step="0.05">
                  </label>
                  <label class="azb-home__row"><input v-model="home.layout.syncGap" type="checkbox" @change="syncGapFromX"> 横纵间距同步</label>
                  <label class="azb-home__field">
                    <span>{{ home.layout.syncGap ? '图标间距' : 'X 间距' }}：{{ home.layout.gapX }}px</span>
                    <input v-model.number="home.layout.gapX" data-set="gapX" type="range" min="4" max="60" step="2" @input="syncGapFromX">
                  </label>
                  <label v-if="!home.layout.syncGap" class="azb-home__field">
                    <span>Y 间距：{{ home.layout.gapY }}px</span>
                    <input v-model.number="home.layout.gapY" data-set="gapY" type="range" min="4" max="60" step="2">
                  </label>
                  <h4>图标最大宽度</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: home.layout.widthUnit === 'px' }" @click="setWidthUnit('px')">px</button>
                    <button type="button" :class="{ active: home.layout.widthUnit === '%' }" @click="setWidthUnit('%')">%</button>
                  </div>
                  <label class="azb-home__field">
                    <span>宽度：{{ home.layout.maxWidth }}{{ home.layout.widthUnit }}</span>
                    <input
                      v-model.number="home.layout.maxWidth" data-set="maxWidth"
                      type="range"
                      :min="home.layout.widthUnit === '%' ? 40 : 600"
                      :max="home.layout.widthUnit === '%' ? 100 : 2400"
                      :step="home.layout.widthUnit === '%' ? 2 : 50"
                    >
                  </label>
                  <p class="azb-home__hint">宽度按屏幕可用宽度铺满（原版就是整屏铺开，不再套一个小框）。</p>
                  <label class="azb-home__row"><input v-model="home.layout.showNames" type="checkbox"> 显示图标名称</label>
                  <label class="azb-home__field">
                    <span>名称字号：{{ home.layout.nameSize }}px</span>
                    <input v-model.number="home.layout.nameSize" data-set="nameSize" type="range" min="10" max="20" step="1">
                  </label>
                  <h4>名称颜色</h4>
                  <div class="azb-home__seg azb-home__seg--colors">
                    <button type="button" :class="{ active: !home.layout.nameColor }" @click="home.layout.nameColor = ''">跟随</button>
                    <button
                      v-for="c in HOME_NAME_COLORS"
                      :key="c"
                      type="button"
                      class="azb-home__color"
                      :class="{ active: home.layout.nameColor === c }"
                      :style="{ background: c }"
                      :title="c"
                      @click="home.layout.nameColor = c"
                    ></button>
                  </div>
                  <h4>标签栏</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: rail.side === 'left' }" @click="rail.side = 'left'">左侧</button>
                    <button type="button" :class="{ active: rail.side === 'right' }" @click="rail.side = 'right'">右侧</button>
                  </div>
                  <label class="azb-home__row"><input v-model="rail.autoHide" type="checkbox"> 点击标签栏展开，移开自动收起</label>
                  <label class="azb-home__row"><input v-model="rail.pinned" type="checkbox"> 固定展开（不自动收起）</label>
                  <label class="azb-home__field">
                    <span>展开宽度：{{ rail.width }}px（也可拖标签栏内缘）</span>
                    <input :value="rail.width" type="range" min="180" max="320" step="4" @input="onRailWidthInput">
                  </label>
                  <h4>标签样式</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: rail.style === 'card' }" @click="rail.style = 'card'">卡片</button>
                    <button type="button" :class="{ active: rail.style === 'minimal' }" @click="rail.style = 'minimal'">极简</button>
                    <button type="button" :class="{ active: rail.style === 'pill' }" @click="rail.style = 'pill'">胶囊</button>
                  </div>
                  <h4>标签大小</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: rail.size === 'compact' }" @click="rail.size = 'compact'">紧凑</button>
                    <button type="button" :class="{ active: rail.size === 'normal' }" @click="rail.size = 'normal'">标准</button>
                    <button type="button" :class="{ active: rail.size === 'large' }" @click="rail.size = 'large'">大</button>
                  </div>
                  <p class="azb-home__hint">标签栏颜色不单独调，始终跟随应用主题；中键点标签即可关闭。</p>
                </template>

                <!-- 时钟 -->
                <template v-else-if="settingsPage === 'clock'">
                  <label class="azb-home__row"><input v-model="home.clock.show" type="checkbox"> 显示时钟与问候</label>
                  <h4>时钟样式</h4>
                  <div class="azb-home__seg">
                    <button type="button" :class="{ active: home.clock.style === 'large' }" @click="home.clock.style = 'large'">大字</button>
                    <button type="button" :class="{ active: home.clock.style === 'minimal' }" @click="home.clock.style = 'minimal'">极简</button>
                    <button type="button" :class="{ active: home.clock.style === 'digital' }" @click="home.clock.style = 'digital'">数码</button>
                  </div>
                  <label class="azb-home__row"><input v-model="home.clock.format24" type="checkbox"> 24 小时制</label>
                  <label class="azb-home__row"><input v-model="home.clock.seconds" type="checkbox"> 显示秒</label>
                  <p class="azb-home__hint">日期行跟随系统本地日期；问候语随时段变化。</p>
                </template>

                <!-- 组件 -->
                <template v-else-if="settingsPage === 'widgets'">
                  <label class="azb-home__row"><input v-model="home.showSearch" type="checkbox"> 搜索栏</label>
                  <h4>当前分组「{{ activeGroup.name }}」的组件</h4>
                  <div v-if="activeGroup.widgets.length" class="azb-home__widgetrows">
                    <div v-for="w in activeGroup.widgets" :key="w.id" class="azb-home__widgetrow">
                      <b>{{ widgetLabel(w.type) }}</b>
                      <div class="azb-home__seg azb-home__seg--mini">
                        <button
                          v-for="s in HOME_WIDGET_SIZES"
                          :key="s.id"
                          type="button"
                          :class="{ active: w.w === s.w && w.h === s.h }"
                          :title="`${s.w}×${s.h} 格`"
                          @click="setWidgetPreset(w, s)"
                        >{{ s.label }}</button>
                      </div>
                      <button type="button" class="danger" @click="removeHomeWidget(w.id)">移除</button>
                    </div>
                  </div>
                  <p v-else class="azb-home__hint">这个分组还没有组件。下面挑一个加进来。</p>
                  <h4>添加组件</h4>
                  <div class="azb-home__settings-acts">
                    <button
                      v-for="t in HOME_WIDGET_TYPES"
                      :key="t.type"
                      type="button"
                      :disabled="hasWidgetType(t.type)"
                      @click="addHomeWidget(t.type)"
                    >{{ hasWidgetType(t.type) ? t.label + '（已添加）' : '＋ ' + t.label }}</button>
                  </div>
                  <p class="azb-home__hint">组件跟着分组走（与原版一致）：切分组就是另一套图标与组件。图标与组件在同一块板上，拖标题换位置，拖右下角调大小。</p>
                  <template v-if="hasWidgetType('pomodoro')">
                    <h4>番茄闹钟时长</h4>
                    <label class="azb-home__field">
                      <span>专注：{{ home.pomodoro.focusMin }} 分钟</span>
                      <input v-model.number="home.pomodoro.focusMin" type="range" min="5" max="90" step="5" @input="applyPomoConfig">
                    </label>
                    <label class="azb-home__field">
                      <span>休息：{{ home.pomodoro.breakMin }} 分钟</span>
                      <input v-model.number="home.pomodoro.breakMin" type="range" min="1" max="30" step="1" @input="applyPomoBreakConfig">
                    </label>
                  </template>
                </template>

                <!-- 分组管理 -->
                <template v-else-if="settingsPage === 'groups'">
                  <div class="azb-home__grouplist">
                    <div v-for="g in home.groups" :key="g.id" class="azb-home__groupitem">
                      <button type="button" class="azb-home__grouptitle" :class="{ active: home.active === g.id }" @click="setGroup(g.id)">
                        {{ g.name }} <em>{{ g.items.length }} 图标 · {{ g.widgets.length }} 组件</em>
                      </button>
                      <button type="button" @click="openGroupEditor(g.id)">改名</button>
                      <button type="button" class="danger" :disabled="home.groups.length <= 1" @click="deleteGroupById(g.id)">删除</button>
                    </div>
                  </div>
                  <div class="azb-home__settings-acts">
                    <button type="button" @click="openGroupEditor()">＋ 新建分组</button>
                  </div>
                </template>

                <!-- 数据 -->
                <template v-else>
                  <p class="azb-home__hint">导出会包含分组、快捷方式、布局、主题、壁纸、便签、待办、习惯与番茄钟设置；导入会整份覆盖。</p>
                  <div class="azb-home__settings-acts">
                    <button type="button" @click="exportHome">导出配置</button>
                    <button type="button" @click="importFile?.click()">导入配置</button>
                    <input ref="importFile" type="file" accept="application/json,.json" hidden @change="importHome">
                    <button type="button" class="danger" @click="resetHome">恢复默认</button>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- 分组编辑 -->
        <div v-if="groupEditor.open" class="azb-home__modal" @click.self="groupEditor.open = false">
          <div class="azb-home__dialog">
            <h3>{{ groupEditor.id ? '分组设置' : '新建分组' }}</h3>
            <input v-model="groupEditor.name" placeholder="分组名称" @keydown.enter="submitGroupEditor()">
            <div class="azb-home__dialog-acts">
              <button v-if="groupEditor.id" type="button" class="danger" :disabled="home.groups.length <= 1" @click="deleteGroup">删除分组</button>
              <span class="spacer"></span>
              <button type="button" @click="groupEditor.open = false">取消</button>
              <button type="button" class="primary" @click="submitGroupEditor">保存</button>
            </div>
          </div>
        </div>

        <!-- 添加：网站 / 组件同一个入口 -->
        <div v-if="addDialog.open" class="azb-home__modal" @click.self="addDialog.open = false">
          <div class="azb-home__dialog" :class="{ 'azb-home__dialog--catalog': addDialog.tab === 'widget' }">
            <h3>{{ addDialog.id ? '编辑快捷方式' : `添加到「${activeGroup.name}」` }}</h3>
            <div v-if="!addDialog.id" class="azb-home__seg">
              <button type="button" :class="{ active: addDialog.tab === 'site' }" @click="addDialog.tab = 'site'">网站</button>
              <button type="button" :class="{ active: addDialog.tab === 'widget' }" @click="addDialog.tab = 'widget'">组件</button>
            </div>

            <template v-if="addDialog.tab === 'site'">
              <input v-model="addDialog.name" placeholder="名称（如 GitHub）" @keydown.enter="submitShortcut()">
              <input v-model="addDialog.url" placeholder="网址（如 github.com）" @keydown.enter="submitShortcut()" @blur="fetchDialogIcon(true)">
              <div class="azb-home__iconrow">
                <span class="azb-home__favicon azb-home__favicon--picker" :style="{ background: siteColor(addDialog.name || addDialog.url || '·') }">
                  <img v-if="dialogIcon" :src="dialogIcon" alt="" @error="onIconError">
                  <i>{{ (addDialog.name || addDialog.url || '·').slice(0, 1) }}</i>
                </span>
                <div class="azb-home__iconacts">
                  <button type="button" :disabled="addDialog.iconBusy" @click="fetchDialogIcon(false)">{{ addDialog.iconBusy ? '获取中…' : '获取图标' }}</button>
                  <span class="azb-home__hint">{{ addDialog.iconNote || '填完网址自动取站点图标；取不到就显示首字母' }}</span>
                </div>
              </div>
              <p class="azb-home__hint">保存到当前分组：{{ activeGroup.name }}</p>
              <div class="azb-home__dialog-acts">
                <span class="spacer"></span>
                <button type="button" @click="addDialog.open = false">取消</button>
                <button type="button" class="primary" @click="submitShortcut">保存</button>
              </div>
            </template>

            <template v-else>
              <p class="azb-home__hint">组件跟着分组走，和图标排在同一块板上；可拖标题换位、拖右下角调大小。</p>
              <div class="azb-home__catalog">
                <button
                  v-for="t in HOME_WIDGET_TYPES"
                  :key="t.type"
                  type="button"
                  :disabled="hasWidgetType(t.type)"
                  @click="addHomeWidget(t.type)"
                >
                  <span class="azb-home__catalog-badge">{{ t.badge }}</span>
                  <b>{{ t.label }}</b>
                  <em>{{ hasWidgetType(t.type) ? '已添加' : t.desc }}</em>
                </button>
              </div>
              <div class="azb-home__dialog-acts">
                <span class="spacer"></span>
                <button type="button" class="primary" @click="addDialog.open = false">完成</button>
              </div>
            </template>
          </div>
        </div>

        <button
          v-if="home.wallpaperSwitch"
          type="button"
          class="azb-home__wallbtn"
          title="换一张壁纸"
          @click.stop="cycleWallpaper"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 16l5-4 4 3 3-2 6 5" /><circle cx="9" cy="9" r="1.4" /></svg>
        </button>
      </div>

      <!-- 右侧抽屉：Agent / 历史 / 下载 -->
      <aside v-if="panel" class="azb-panel" data-testid="browser-panel" :data-panel="panel" @click.stop>
        <div class="azb-panel__head">
          <b>{{ panel === 'agent' ? 'Agent 操作' : panel === 'history' ? '历史记录' : '下载' }}</b>
          <button class="azb-btn" title="关闭" data-testid="browser-panel-close" @click="panel = ''">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <template v-if="panel === 'agent'">
          <div class="azb-panel__stats" data-testid="browser-panel-stats">
            <span :class="{ ok: hostStats?.running }">{{ agentLine }}</span>
            <span>宿主轮询 {{ hostStats?.hostPolls ?? 0 }} 次</span>
          </div>
          <p class="azb-panel__note">Agent 与本窗共用同一登录态；它新开的页会作为标签出现在上面。下面是最新留痕（主进程上报）。</p>
          <div v-if="!recentAudit.length" class="azb-panel__empty" data-testid="browser-panel-agent-empty">还没有 Agent 操作记录。在对话里让它「用浏览器打开某网页」就会出现在这里。</div>
          <ul v-else class="azb-audit" data-testid="browser-panel-agent-list">
            <li v-for="(a, i) in recentAudit" :key="i" data-testid="browser-panel-agent-item">
              <span class="azb-audit__t">{{ fmtClock(a.ts) }}</span>
              <span class="azb-audit__k">{{ a.kind }}</span>
              <span class="azb-audit__d">{{ a.detail }}</span>
            </li>
          </ul>
        </template>

        <template v-else-if="panel === 'history'">
          <div class="azb-panel__tools">
            <input v-model="historyQuery" placeholder="搜索历史" data-testid="browser-panel-history-search">
            <button class="azb-panel__link" data-testid="browser-panel-history-clear" @click="clearHistory">清空</button>
          </div>
          <div v-if="!filteredHistory.length" class="azb-panel__empty" data-testid="browser-panel-history-empty">没有历史记录</div>
          <ul v-else class="azb-list" data-testid="browser-panel-history-list">
            <li v-for="(h, i) in filteredHistory" :key="h.url + i" data-testid="browser-panel-history-item" @click="navigate(h.url)">
              <b>{{ h.title }}</b>
              <span>{{ h.url }}</span>
              <em>{{ fmtTime(h.ts) }}</em>
            </li>
          </ul>
        </template>

        <template v-else>
          <div v-if="!downloads.length" class="azb-panel__empty" data-testid="browser-panel-downloads-empty">本次会话还没有下载</div>
          <ul v-else class="azb-list" data-testid="browser-panel-downloads-list">
            <li v-for="(d, i) in downloads" :key="d.filename + i" data-testid="browser-panel-downloads-item">
              <b>{{ d.filename }}</b>
              <span>{{ d.state }} · {{ downloadPercent(d) }}</span>
              <em>{{ fmtTime(d.ts) }}</em>
            </li>
          </ul>
        </template>
      </aside>

      <!-- 菜单 -->
      <div v-if="menuOpen" class="azb-menu" data-testid="browser-menu-panel" @click.stop>
        <button class="azb-menu__item" data-testid="browser-menu-new-tab" @click="createTab('about:blank'); menuOpen = false"><span>新建标签页</span><em>Ctrl+T</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-close-tab" @click="closeTab(activeId); menuOpen = false"><span>关闭当前标签页</span><em>Ctrl+W</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-reopen-tab" @click="reopenClosedTab(); menuOpen = false"><span>重新打开关闭的页</span><em>Ctrl+Shift+T</em></button>
        <div class="azb-menu__sep"></div>
        <button class="azb-menu__item" data-testid="browser-menu-history" @click="togglePanel('history')"><span>历史记录</span><em>›</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-groups" @click="openGroupSubmenu($event)"><span>标签组</span><em>›</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-downloads" @click="togglePanel('downloads')"><span>下载</span><em>›</em></button>
        <div class="azb-menu__sep"></div>
        <button class="azb-menu__item" data-testid="browser-menu-find" @click="openFind(); menuOpen = false"><span>在页面中查找</span><em>Ctrl+F</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-zoom-out" @click="zoomOut(); menuOpen = false"><span>缩小</span><em>Ctrl+-</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-zoom-reset" @click="zoomReset(); menuOpen = false"><span>实际大小</span><em>Ctrl+0</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-zoom-in" @click="zoomIn(); menuOpen = false"><span>放大</span><em>Ctrl++</em></button>
        <div class="azb-menu__sep"></div>
        <button class="azb-menu__item" data-testid="browser-menu-devtools" @click="openDevTools(); menuOpen = false"><span>开发者工具</span><em>F12</em></button>
        <button class="azb-menu__item" data-testid="browser-menu-open-system" @click="openInSystem(); menuOpen = false"><span>在系统浏览器打开</span><em></em></button>
        <button class="azb-menu__item" data-testid="browser-menu-login" @click="toggleLogin(); menuOpen = false"><span>登录态 / 清除登录数据</span><em>›</em></button>
      </div>

      <!-- ⋮ 菜单 →「标签组」子菜单（Edge 同形：创建新选项卡组 + 已有分组） -->
      <div
        v-if="groupSubOpen"
        class="azb-menu azb-menu--fixed azb-tabmenu"
        data-testid="browser-menu-group-sub"
        :style="{ left: groupSubPos.x + 'px', top: groupSubPos.y + 'px' }"
        @click.stop
      >
        <button class="azb-menu__item" data-testid="browser-menu-group-new" @click="menuNewGroupFromActive()"><span>创建新选项卡组</span><em>Alt+Shift+P</em></button>
        <template v-if="tabGroups.length">
          <div class="azb-menu__sep"></div>
          <button v-for="g in tabGroups" :key="g.id" class="azb-menu__item" data-testid="browser-menu-group-item" @click="menuFocusGroup(g)">
            <span class="azb-tabmenu__group"><i class="azb-tabmenu__dot" aria-hidden="true"></i>{{ g.name }}</span>
            <em>›</em>
          </button>
        </template>
      </div>

      <!-- 标签右键菜单：关闭 / 移到分组 / 新建分组 / 移出分组 -->
      <div
        v-if="tabMenuOpen && menuTab"
        class="azb-menu azb-menu--fixed azb-tabmenu"
        data-testid="browser-tab-menu"
        :style="{ left: tabMenuPos.x + 'px', top: tabMenuPos.y + 'px' }"
        @click.stop
      >
        <button class="azb-menu__item" data-testid="browser-tab-menu-close" @click="closeTab(menuTab.id); tabMenuOpen = false"><span>关闭标签页</span><em>中键</em></button>
        <div class="azb-menu__sep"></div>
        <div class="azb-tabmenu__label">标签分组</div>
        <button v-for="g in tabGroups" :key="g.id" class="azb-menu__item" data-testid="browser-tab-menu-group-item" @click="menuPickGroup(g)">
          <span>{{ g.name }}</span>
          <em v-if="menuTab.groupId === g.id">✓</em>
        </button>
        <button class="azb-menu__item" data-testid="browser-tab-menu-new-group" @click="menuNewGroup()"><span>新建分组</span><em>＋</em></button>
        <button v-if="menuTab.groupId" class="azb-menu__item" data-testid="browser-tab-menu-remove-group" @click="menuRemoveFromGroup()"><span>移出分组</span><em></em></button>
      </div>

      <!-- 组头右键菜单：重命名 / 组内新建 / 解散 -->
      <div
        v-if="groupMenuOpen && groupMenuGroup"
        class="azb-menu azb-menu--fixed azb-tabmenu"
        data-testid="browser-group-menu"
        :style="{ left: groupMenuPos.x + 'px', top: groupMenuPos.y + 'px' }"
        @click.stop
      >
        <button class="azb-menu__item" data-testid="browser-group-menu-rename" @click="menuRenameGroup()"><span>重命名分组</span><em>✎</em></button>
        <button class="azb-menu__item" data-testid="browser-group-menu-new-tab" @click="menuNewTabInGroup()"><span>在本组新建标签页</span><em>＋</em></button>
        <div class="azb-menu__sep"></div>
        <button class="azb-menu__item" data-testid="browser-group-menu-dissolve" @click="menuDissolveGroup()"><span>解散分组（标签保留）</span><em></em></button>
      </div>

      <!-- 登录态浮层 -->
      <div v-if="loginOpen" class="azb-loginpop" data-testid="browser-login-pop" @click.stop>
        <div class="azb-loginpop__head" data-testid="browser-login-pop-head">
          <b>登录态</b>
          <span class="azb-loginpop__host">{{ siteHost || '（未打开站点）' }}</span>
        </div>
        <div class="azb-loginpop__state" data-testid="browser-login-pop-state" :class="'azb-loginpop__state--' + loginTone">
          <span class="azb-loginpop__dot" aria-hidden="true"></span>
          {{ loginLine }}
        </div>
        <p class="azb-loginpop__note">
          登录态存在应用自己的浏览器会话里（persist），重启应用仍在。
          <b>Agent 与本窗共用这一份登录态</b> —— 它看到的页面就是你登录后的页面。
        </p>
        <div class="azb-loginpop__acts">
          <button :disabled="loginTone !== 'on'" data-testid="browser-login-pop-clear-site" @click="clearSiteLogin">退出本站登录</button>
          <button data-testid="browser-login-pop-refresh" @click="refreshSiteState">刷新状态</button>
          <button class="danger" data-testid="browser-login-pop-clear-all" @click="clearAllLogin">清除全部登录数据</button>
        </div>
      </div>

      <div v-if="toast" class="azb-toast" data-testid="browser-toast">{{ toast }}</div>
    </div>

      </div>
    </div>

    <!-- ④ 状态栏 -->
    <div class="azb-status" data-testid="browser-status">
      <span class="azb-status__url" data-testid="browser-status-url">{{ curUrl || '—' }}</span>
      <span v-if="curTitle" class="azb-status__title" data-testid="browser-status-title">{{ curTitle }}</span>
      <span v-if="zoomPct !== 100" class="azb-status__zoom" data-testid="browser-status-zoom">{{ zoomPct }}%</span>
      <span class="azb-status__agent" data-testid="browser-status-agent" :class="{ on: hostStats?.running }">{{ agentLine }}</span>
      <span class="azb-status__host" data-testid="browser-status-host">{{ hostLine }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 窗控三钮贴右；这条带整行可拖，交互件自带 no-drag（组件内部已声明） */
.azb-winctl { flex: none; margin-left: 2px; }

.azb-shell-root {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--an-background, #F2F2F7);
  color: var(--an-foreground);
  font: var(--an-font-body);
  overflow: hidden;
}
/* ─── 尺寸与 src/lib/shell-browser.ts 同源：34 + 44 = 78 = SHELL_BROWSER_CHROME_H；26 = STATUS_H ─── */

/* ── 左侧竖向标签栏 + 内容列 ── */
.azb-main {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.azb-content {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.azb-rail {
  flex: 0 0 auto;
  width: 168px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px 6px;
  background: var(--an-header, #1f1f21);
  color: var(--an-header-foreground, #fff);
  border-right: 1px solid var(--an-border);
  overflow: hidden;
  transition: width 0.16s ease;
}
.azb-rail--collapsed { width: 48px; padding: 4px 4px; }
.azb-rail__head {
  flex: 0 0 auto;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 0 2px;
  -webkit-app-region: drag;
  user-select: none;
}
.azb-rail--collapsed .azb-rail__head { height: auto; flex-direction: column; gap: 2px; padding: 0; }
.azb-brand {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: inherit;
  font-size: var(--an-font-caption);
  white-space: nowrap;
  overflow: hidden;
}
.azb-brand svg { flex: 0 0 auto; width: 16px; height: 16px; display: block; border-radius: var(--an-radius-ms); }
.azb-brand b { font-weight: 600; letter-spacing: 0.2px; overflow: hidden; text-overflow: ellipsis; }
.azb-rail__toggle {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-ms);
  background: transparent;
  color: var(--an-muted, var(--an-muted-foreground));
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.azb-rail__toggle:hover { background: var(--an-hover); color: var(--an-foreground); }
.azb-rail__toggle svg { width: 13px; height: 13px; }
.azb-tabs {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  padding: 2px 0;
}
.azb-tabs::-webkit-scrollbar { display: none; }
.azb-tab {
  flex: 0 0 auto;
  min-width: 0;
  height: 30px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  border-radius: var(--an-radius-m);
  color: var(--an-muted, var(--an-muted-foreground));
  font-size: var(--an-font-caption);
  cursor: default;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, color 0.15s ease;
}
.azb-rail--collapsed .azb-tab { justify-content: center; height: 32px; padding: 0; }
.azb-tab:hover { background: var(--an-hover); color: var(--an-foreground); }
.azb-tab.active {
  background: color-mix(in srgb, var(--an-primary) 18%, transparent);
  color: var(--an-foreground);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--an-primary) 38%, transparent);
}
.azb-tab__title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-tab__fav { flex: 0 0 auto; width: 14px; height: 14px; border-radius: var(--an-radius-xs); object-fit: contain; }
.azb-tab__globe { flex: 0 0 auto; width: 13px; height: 13px; opacity: 0.7; }
.azb-tab__spin {
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  border-radius: var(--an-radius-pill);
  border: 1.5px solid var(--an-muted, var(--an-muted-foreground));
  border-top-color: transparent;
  animation: azb-spin 0.8s linear infinite;
}
@keyframes azb-spin { to { transform: rotate(360deg); } }
.azb-tab__close {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--an-radius-sm);
  opacity: 0;
  transition: opacity 0.15s ease, background 0.15s ease;
}
.azb-tab:hover .azb-tab__close, .azb-tab.active .azb-tab__close { opacity: 0.7; }
.azb-tab__close:hover { opacity: 1 !important; background: var(--an-hover); }
.azb-tab__close svg { width: 9px; height: 9px; }
.azb-tab-add {
  flex: 0 0 auto;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--an-border);
  border-radius: var(--an-radius-m);
  background: transparent;
  color: var(--an-muted, var(--an-muted-foreground));
  font-size: var(--an-font-caption);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.azb-tab-add:hover { background: var(--an-hover); color: var(--an-foreground); border-color: var(--an-primary); }
.azb-tab-add svg { width: 13px; height: 13px; flex: 0 0 auto; }
.azb-rail--collapsed .azb-tab-add { height: 32px; width: 32px; margin: 2px auto; padding: 0; }
/* ── 标签分组（Eagle 侧栏打组：蓝胶囊组头 + 蓝竖线缩进的组内标签） ── */
.azb-tabgroup {
  --azb-group: #3b82f6;
  flex: 0 0 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  border-radius: var(--an-radius-m);
}
.azb-tabgroup--drop { outline: 2px dashed color-mix(in srgb, var(--azb-group) 65%, transparent); outline-offset: 1px; }
.azb-tabgroup__head {
  height: 24px;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  -webkit-app-region: no-drag;
}
.azb-tabgroup__pill {
  min-width: 0;
  max-width: 100%;
  height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px 0 6px;
  border: none;
  border-radius: var(--an-radius-m);
  background: var(--azb-group);
  color: var(--an-text-on-accent, #fff);
  font-size: var(--rail-tab-font, 12px);
  font-weight: 600;
  letter-spacing: 0.2px;
  cursor: pointer;
}
.azb-tabgroup__pill:hover { background: color-mix(in srgb, var(--azb-group) 85%, #000); }
.azb-tabgroup__pill--edit { cursor: text; }
.azb-tabgroup__chev { flex: 0 0 auto; width: 12px; height: 12px; transform: rotate(-90deg); transition: transform 0.15s ease; }
.azb-tabgroup:not(.azb-tabgroup--collapsed) .azb-tabgroup__chev { transform: rotate(0deg); }
.azb-tabgroup__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* `.azb-tabgroup__input` 的盒子（反色小输入格）住在共享皮肤 cap-board-skin.css 那一处 ——
   控件形状只许一处定义（ui-registry ④），这里不再自己画第二份。 */
.azb-tabgroup__spacer { flex: 1 1 auto; min-width: 4px; }
.azb-tabgroup__acts { display: inline-flex; align-items: center; gap: 1px; opacity: 0.55; transition: opacity 0.12s ease; }
.azb-tabgroup:hover .azb-tabgroup__acts, .azb-tabgroup__acts:focus-within { opacity: 1; }
.azb-tabgroup__act {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: var(--an-radius-sm);
  background: transparent;
  color: var(--an-muted-foreground);
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.azb-tabgroup__act:hover { background: var(--an-hover); color: var(--an-card-foreground, #f5f5f7); }
.azb-tabgroup__act svg { width: 12px; height: 12px; }
.azb-tabgroup__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-left: 10px;
  padding-left: 5px;
  border-left: 2px solid var(--azb-group);
}
.azb-rail__foot {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 4px;
  border-top: 1px solid var(--an-border);
}
.azb-railbtn {
  height: 26px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  border: none;
  border-radius: var(--an-radius-ms);
  background: transparent;
  color: var(--an-muted, var(--an-muted-foreground));
  font-size: var(--an-font-caption);
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.azb-railbtn:hover { background: var(--an-hover); color: var(--an-foreground); }
.azb-railbtn svg { width: 14px; height: 14px; flex: 0 0 auto; }
.azb-rail--collapsed .azb-railbtn { justify-content: center; padding: 0; }

/* ── 工具行 44 ── */
.azb-bar {
  position: relative;
  height: 36px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 6px 0 8px;
  background: var(--an-header, #1f1f21);
  color: var(--an-header-foreground, #fff);
  border-bottom: 1px solid var(--an-border);
  -webkit-app-region: drag;
  user-select: none;
  z-index: 30;
}
.azb-btn {
  height: 26px;
  width: 26px;
  padding: 0;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: inherit;
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, opacity 0.15s ease;
}
.azb-btn svg { width: 16px; height: 16px; }
.azb-btn:hover:not(:disabled) { background: var(--an-hover); }
.azb-btn:disabled { opacity: 0.35; cursor: default; }
/* 地址胶囊：站点信息是左键、星是右键，中间才是输入框 */
.azb-addr {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  display: flex;
  align-items: center;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill);
  background: var(--an-input, rgba(255, 255, 255, 0.06));
  color: var(--an-foreground);
  -webkit-app-region: no-drag;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.azb-addr:focus-within {
  border-color: var(--an-primary);
  background: var(--an-card);
}
.azb-addr--insecure { border-color: color-mix(in srgb, var(--an-warning) 45%, transparent); }
.azb-addr__site {
  flex: 0 0 auto;
  max-width: 200px;
  height: 100%;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 4px 0 11px;
  border: none;
  background: transparent;
  color: var(--an-muted-foreground);
  font-size: var(--an-font-caption);
  cursor: pointer;
}
.azb-addr__icon { flex: 0 0 auto; width: 13px; height: 13px; }
.azb-addr__host { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-addr input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0 6px;
  border: none;
  outline: none;
  background: transparent;
  color: inherit;
  font: var(--an-font-input);
}
.azb-addr__star {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  margin-right: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: var(--an-muted, var(--an-muted-foreground));
  cursor: pointer;
}
.azb-addr__star svg { width: 15px; height: 15px; }
.azb-addr__star:hover { background: var(--an-hover); color: var(--an-warning); }
.azb-addr__star.on { color: var(--an-warning); }
.azb-icon-btn {
  position: relative;
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: inherit;
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.azb-icon-btn svg { width: 16px; height: 16px; }
.azb-icon-btn:hover, .azb-icon-btn.on { background: var(--an-hover); }
.azb-icon-btn:disabled { opacity: 0.35; cursor: default; }
.azb-icon-btn--login { color: var(--an-success, #34c759); }
.azb-icon-btn__dot {
  position: absolute;
  right: 5px;
  bottom: 5px;
  width: 6px;
  height: 6px;
  border-radius: var(--an-radius-pill);
  background: var(--an-bg-soft);
  box-shadow: 0 0 0 2px var(--an-header, #1f1f21);
}
.azb-icon-btn__dot--on { background: var(--an-success, #34c759); }
.azb-icon-btn__dot--off { background: var(--an-bg-soft); }
.azb-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--an-primary) 40%, var(--an-primary));
  background-size: 40% 100%;
  background-repeat: no-repeat;
  animation: azb-progress-slide 1.1s ease-in-out infinite;
  pointer-events: none;
}
@keyframes azb-progress-slide {
  0% { background-position: -40% 0; }
  100% { background-position: 140% 0; }
}

/* ── 查找栏 ── */
.azb-find {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 10px;
  background: var(--an-card, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  border-bottom: 1px solid var(--an-border);
}
.azb-find input {
  flex: 1 1 auto;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-m);
  outline: none;
  background: var(--an-input, #fff);
  color: inherit;
  font: var(--an-font-input);
}
.azb-find__count { min-width: 46px; text-align: center; font-size: var(--an-font-caption); color: var(--an-muted-foreground); }
.azb-find .azb-btn { color: inherit; }

/* ── 元素拾取（页内点选结果条） ── */
.azb-pickhint {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-bottom: 1px solid rgba(127, 127, 127, 0.22);
  background: rgba(45, 144, 137, 0.12);
  color: var(--an-primary);
  font-size: var(--an-text-base);
}
.azb-pickhint svg { flex: 0 0 auto; width: 15px; height: 15px; }
/* 结果条复用 .azb-find 的卡片底色 / 输入框样式（主题色只在那一处定义） */
.azb-pick {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  height: auto;
  padding: 8px 12px;
  font-size: var(--an-text-base);
}
.azb-pick__row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.azb-pick__badge {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: var(--an-radius-pill);
  background: rgba(45, 144, 137, 0.18);
  color: var(--an-primary);
  font-size: var(--an-text-xs2);
  font-weight: 600;
}
.azb-pick__sel {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  padding: 3px 7px;
  border-radius: var(--an-radius-ms);
  background: rgba(127, 127, 127, 0.14);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--an-text-xs);
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.azb-pick__form { flex-wrap: wrap; }
.azb-pick__field { display: inline-flex; align-items: center; gap: 5px; font-size: var(--an-text-base); }
.azb-pick__field input { flex: 0 0 auto; width: 170px; }
.azb-pick__field--criteria input { width: 210px; }
.azb-pick__primary {
  flex: 0 0 auto;
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: var(--an-radius-m);
  background: var(--an-primary);
  color: var(--an-primary-foreground, #fff);
  font: inherit;
  cursor: pointer;
}
.azb-pick__primary:disabled { opacity: 0.5; cursor: default; }
.azb-pick__link {
  flex: 0 0 auto;
  height: 26px;
  padding: 0 8px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  border-radius: var(--an-radius-m);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.azb-pick__link:hover { background: rgba(127, 127, 127, 0.14); }
.azb-pick__msg { min-width: 0; min-height: 14px; margin: 0; text-align: left; font-size: var(--an-text-xs2); }

/* ── 页面区 ── */
.azb-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
}
.azb-view { width: 100%; height: 100%; }
.azb-loading {
  position: absolute;
  top: 8px;
  right: 12px;
  padding: 2px 8px;
  border-radius: var(--an-radius-m);
  background: var(--an-bg-soft);
  color: var(--an-foreground);
  font-size: var(--an-font-caption);
}

/* ── 右侧抽屉 ── */
.azb-panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(360px, 82%);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  background: var(--an-card, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  border-left: 1px solid var(--an-border);
  box-shadow: var(--an-shadow-float);
  z-index: 40;
  overflow: hidden;
}
.azb-panel__head { display: flex; align-items: center; justify-content: space-between; font-size: var(--an-text-sm, 13px); }
.azb-panel__head .azb-btn { color: inherit; }
.azb-panel__stats { display: flex; justify-content: space-between; font-size: var(--an-font-caption); color: var(--an-muted-foreground); }
.azb-panel__stats .ok { color: var(--an-success, #34c759); font-weight: 600; }
.azb-panel__note { margin: 0; font-size: var(--an-font-caption); line-height: 1.6; color: var(--an-muted-foreground); }
.azb-panel__empty { padding: 18px 4px; text-align: center; font-size: var(--an-font-caption); color: var(--an-muted-foreground); }
.azb-panel__tools { display: flex; gap: 6px; align-items: center; }
.azb-panel__tools input {
  flex: 1 1 auto; min-width: 0; height: 28px; padding: 0 8px; border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-m); outline: none; background: var(--an-input, #fff); color: inherit; font: var(--an-font-input);
}
.azb-panel__link { border: none; background: transparent; color: var(--an-primary); font-size: var(--an-font-caption); cursor: pointer; }
.azb-audit, .azb-list { flex: 1 1 auto; min-height: 0; margin: 0; padding: 0; list-style: none; overflow-y: auto; }
.azb-audit li { display: grid; grid-template-columns: 58px 84px 1fr; gap: 6px; padding: 5px 2px; border-bottom: 1px solid var(--an-border); font-size: var(--an-font-caption); }
.azb-audit__t { color: var(--an-muted-foreground); font-variant-numeric: tabular-nums; }
.azb-audit__k { color: var(--an-primary); font-weight: 600; }
.azb-audit__d { color: var(--an-card-foreground, #f5f5f7); word-break: break-all; }
.azb-list li { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 7px 6px; border-radius: var(--an-radius-m); cursor: pointer; }
.azb-list li:hover { background: var(--an-hover); }
.azb-list b { font-size: var(--an-font-caption); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-list span { font-size: var(--an-font-micro); color: var(--an-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-list em { font-size: var(--an-font-micro); font-style: normal; color: var(--an-muted-foreground); }

/* ── 菜单 / 登录浮层 ── */
.azb-menu {
  position: absolute;
  top: 8px;
  right: 10px;
  width: 250px;
  padding: 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-avatar-radius);
  background: var(--an-popover, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: var(--an-shadow-float);
  z-index: var(--an-z-popover, 10050);
}
.azb-menu__item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 30px;
  padding: 0 8px;
  border: none;
  border-radius: var(--an-radius-m);
  background: transparent;
  color: inherit;
  font-size: var(--an-font-caption);
  text-align: left;
  cursor: pointer;
}
.azb-menu__item:hover { background: var(--an-hover); }
.azb-menu__item em { font-style: normal; font-size: var(--an-font-micro); color: var(--an-muted-foreground); }
.azb-menu__sep { height: 1px; margin: 4px 6px; background: var(--an-divider); }
.azb-menu--fixed { position: fixed; top: auto; right: auto; z-index: var(--an-z-popover, 10050); }
.azb-tabmenu { width: 208px; }
.azb-tabmenu__label { padding: 4px 8px 2px; font-size: var(--an-font-micro); color: var(--an-muted-foreground); }
.azb-tabmenu__group { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.azb-tabmenu__dot { flex: 0 0 auto; width: 9px; height: 9px; border-radius: var(--an-radius-2xs); background: var(--azb-group, #3b82f6); }

.azb-loginpop {
  position: absolute;
  top: 4px;
  right: 44px;
  width: 330px;
  padding: 12px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-lg);
  background: var(--an-popover, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: var(--an-shadow-float);
  z-index: 50;
}
.azb-loginpop__head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.azb-loginpop__host { font-size: var(--an-font-caption); color: var(--an-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-loginpop__state { display: flex; align-items: center; gap: 7px; margin: 9px 0; font-size: var(--an-font-caption); }
.azb-loginpop__dot { width: 8px; height: 8px; border-radius: var(--an-radius-pill); background: var(--an-bg-soft); }
.azb-loginpop__state--on .azb-loginpop__dot { background: var(--an-success, #34c759); }
.azb-loginpop__state--off .azb-loginpop__dot { background: var(--an-warning); }
.azb-loginpop__note { margin: 0 0 10px; font-size: var(--an-font-micro); line-height: 1.6; color: var(--an-muted-foreground); }
.azb-loginpop__acts { display: flex; flex-wrap: wrap; gap: 6px; }
.azb-loginpop__acts button {
  height: 28px; padding: 0 10px; border: 1px solid var(--an-border); border-radius: var(--an-radius-m);
  background: var(--an-card, #fff); color: inherit; font-size: var(--an-font-caption); cursor: pointer;
}
.azb-loginpop__acts button:hover:not(:disabled) { background: var(--an-hover); }
.azb-loginpop__acts button:disabled { opacity: 0.45; cursor: default; }
.azb-loginpop__acts button.danger { color: var(--an-error); border-color: color-mix(in srgb, var(--an-error) 45%, transparent); }

.azb-toast {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  max-width: 70%;
  padding: 7px 14px;
  border-radius: var(--an-radius-md);
  background: var(--an-bg-soft);
  color: var(--an-overlay-foreground, #fff);
  font-size: var(--an-font-caption);
  z-index: 60;
  pointer-events: none;
}

/* ── 状态栏 26 ── */
.azb-status {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 20px;
  padding: 0 10px;
  border-top: 1px solid var(--an-border);
  background: var(--an-card, #fff);
  color: var(--an-muted-foreground);
  font-size: var(--an-font-caption);
  white-space: nowrap;
  overflow: hidden;
}
.azb-status__url { max-width: 34%; overflow: hidden; text-overflow: ellipsis; }
.azb-status__title { max-width: 26%; overflow: hidden; text-overflow: ellipsis; }
.azb-status__zoom { color: var(--an-primary); }
.azb-status__agent { margin-left: auto; color: var(--an-muted-foreground); }
.azb-status__agent.on { color: var(--an-success, #34c759); }
.azb-status__host { max-width: 40%; overflow: hidden; text-overflow: ellipsis; }

/* ─── 新标签页主页（吸收 iTab：分组标签 / 快捷方式 / 搜索 / 便签待办 / 壁纸设置）─── */
.azb-home {
  position: absolute;
  inset: 0;
  z-index: 5;
  overflow-y: auto;
  color: var(--an-card-foreground, #f5f5f7);
  font: var(--an-font-body);
}
.azb-home__bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background-color: transparent;
}
.azb-home__scrim {
  position: fixed;
  inset: 0;
  z-index: 1;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.18), rgba(0, 0, 0, 0.32));
  pointer-events: none;
}
.azb-home__inner {
  position: relative;
  z-index: 2;
  min-height: 100%;
  width: 100%;
  padding: 16px 24px 24px;
  display: flex;
  flex-direction: column;
}
.azb-home__top {
  flex: 0 0 auto;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.azb-home__brand { font-size: var(--an-text-base); letter-spacing: 0.4px; color: rgba(255, 255, 255, 0.62); }
.azb-home__tools { display: flex; gap: 6px; }
.azb-home__tools button {
  height: 28px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--an-radius-mm);
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.86);
  font-size: var(--an-text-base);
  cursor: pointer;
  backdrop-filter: blur(8px);
}
.azb-home__tools button:hover { background: rgba(255, 255, 255, 0.16); }
.azb-home__tools button.primary { background: var(--an-primary); border-color: transparent; color: var(--an-primary-foreground, #fff); }
.azb-home__tools button.primary:hover { filter: brightness(1.08); }

.azb-home__center {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding-top: clamp(12px, 5vh, 56px);
}
.azb-home__clockwrap { text-align: center; margin-bottom: 2px; }
.azb-home__hello { font-size: var(--an-text-base2); color: rgba(255, 255, 255, 0.62); letter-spacing: 0.5px; }
.azb-home__clock {
  font-size: var(--an-display-clock-lg);
  font-weight: 200;
  line-height: 1.05;
  letter-spacing: 3px;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.28);
}
.azb-home__date { font-size: var(--an-text-base); color: rgba(255, 255, 255, 0.62); }

.azb-home__searchwrap { position: relative; width: min(640px, 94%); }
.azb-home__search {
  display: flex;
  align-items: center;
  height: 46px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--an-radius-pill);
  background: rgba(18, 20, 24, 0.46);
  backdrop-filter: blur(14px);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.azb-home__search:focus-within {
  border-color: var(--an-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--an-primary) 24%, transparent);
}
.azb-home__engine {
  flex: 0 0 auto;
  height: 32px;
  margin-left: 6px;
  padding: 0 12px;
  border: none;
  border-radius: var(--an-radius-pill);
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: var(--an-text-base);
  cursor: pointer;
}
.azb-home__engine:hover { background: rgba(255, 255, 255, 0.2); }
.azb-home__search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0 12px;
  border: none;
  outline: none;
  background: transparent;
  color: #fff;
  font: var(--an-font-input);
}
.azb-home__search input::placeholder { color: rgba(255, 255, 255, 0.52); }
.azb-home__go {
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  margin-right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: rgba(255, 255, 255, 0.66);
  cursor: pointer;
}
.azb-home__go:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
.azb-home__go svg { width: 17px; height: 17px; }

.azb-home__suggest {
  position: absolute;
  top: 52px;
  left: 0;
  right: 0;
  z-index: 8;
  padding: 4px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-avatar-radius);
  background: var(--an-popover, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: var(--an-shadow-float);
  overflow: hidden;
}
.azb-home__suggest button {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border: none;
  border-radius: var(--an-radius-m);
  background: transparent;
  color: inherit;
  font-size: var(--an-text-base);
  text-align: left;
  cursor: pointer;
}
.azb-home__suggest button:hover { background: var(--an-hover); }
.azb-home__suggest-name { flex: 0 0 auto; font-weight: 600; max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.azb-home__suggest-url { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--an-muted-foreground); font-size: var(--an-text-xs); }
.azb-home__suggest em { flex: 0 0 auto; font-style: normal; font-size: var(--an-text-xs2); color: var(--an-muted-foreground); }

.azb-home__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  max-width: min(760px, 94%);
}
.azb-home__tag {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 11px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--an-radius-pill);
  background: rgba(18, 20, 24, 0.34);
  color: rgba(255, 255, 255, 0.78);
  font-size: var(--an-text-base);
  cursor: pointer;
  backdrop-filter: blur(10px);
}
.azb-home__tag em { font-style: normal; font-size: var(--an-text-xs2); color: rgba(255, 255, 255, 0.5); }
.azb-home__tag:hover { background: rgba(255, 255, 255, 0.16); }
.azb-home__tag.active {
  border-color: color-mix(in srgb, var(--an-primary) 70%, transparent);
  background: color-mix(in srgb, var(--an-primary) 42%, transparent);
  color: var(--an-primary-foreground, #fff);
}
.azb-home__tag.active em { color: rgba(255, 255, 255, 0.72); }
.azb-home__tag--add { padding: 0 9px; font-size: var(--an-text-lg); }

.azb-home__board { width: 100%; display: flex; justify-content: center; }
.azb-home__ghost {
  border: 2px dashed var(--an-primary);
  border-radius: var(--an-avatar-radius);
  background: color-mix(in srgb, var(--an-primary) 10%, transparent);
  pointer-events: none;
}
.azb-home__grid {
  display: grid;
  justify-content: center;
  margin-top: 2px;
}
.azb-home__tile {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 4px;
  border: 1px solid transparent;
  border-radius: var(--an-avatar-radius);
  background: transparent;
  color: inherit;
  opacity: var(--home-opacity, 1);
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.azb-home__tile:hover { background: rgba(255, 255, 255, 0.1); border-color: rgba(255, 255, 255, 0.12); }
.azb-home__tile:active { cursor: grabbing; }
.azb-home__tile--dragging { opacity: 0.55; z-index: 30; cursor: grabbing; transition: none; }
.azb-home__favicon {
  position: relative;
  width: var(--home-icon);
  height: var(--home-icon);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--home-radius, 17px);
  color: var(--an-text-on-accent, #fff);
  font-size: calc(var(--home-icon) * 0.4);
  font-weight: 600;
  overflow: hidden;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
}
.azb-home__favicon i { font-style: normal; }
.azb-home__favicon img {
  position: absolute;
  inset: 0;
  /* border-box 是必需的：这条用 inset + 100% 铺满整格，content-box 下再加 padding 会把盒子撑到格子外，
     于是图标既偏左上又被 overflow:hidden 掐掉一角。 */
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  padding: 0;
  object-fit: contain;
  background: rgba(255, 255, 255, 0.92);
}
.azb-home__favicon--ghost { background: rgba(255, 255, 255, 0.1); color: rgba(255, 255, 255, 0.6); box-shadow: none; }
.azb-home__favicon--ghost svg { width: 38%; height: 38%; }
.azb-home__sname {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--home-name-size, 14px);
  color: var(--home-name-color, rgba(255, 255, 255, 0.82));
}
.azb-home__tile:hover .azb-home__sname { color: var(--home-name-color, #fff); }
.azb-home__tile-acts {
  position: absolute;
  top: 3px;
  right: 3px;
  display: none;
  gap: 2px;
}
.azb-home__tile:hover .azb-home__tile-acts { display: inline-flex; }
.azb-home__tile-acts button {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--an-radius-pill);
  background: rgba(0, 0, 0, 0.55); /* 亮档也恒黑底；--an-overlay-foreground 亮档翻 #1d1d1f 会不可读，保留裸白 */
  color: #fff;
  font-size: var(--an-text-xs);
  line-height: 1;
  cursor: pointer;
}
.azb-home__tile-acts button:hover { background: var(--an-primary); }
.azb-home__empty { font-size: var(--an-text-base); color: rgba(255, 255, 255, 0.56); }

.azb-widget {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 10px;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-avatar-radius);
  background: var(--home-card, #fff);
  color: var(--home-card-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.azb-home--glass .azb-widget { backdrop-filter: blur(12px); }
.azb-widget--dragging { opacity: 0.45; }
.azb-widget--drop { outline: 2px dashed var(--an-primary); outline-offset: 2px; }
.azb-widget--resizing { outline: 2px solid var(--an-primary); outline-offset: 1px; }
.azb-widget header {
  flex: 0 0 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--an-text-base);
  cursor: grab;
  user-select: none;
}
.azb-widget header:active { cursor: grabbing; }
.azb-widget header b { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.azb-widget header em { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-style: normal; font-size: var(--an-text-xs2); color: var(--home-card-muted); }
.azb-widget header button { flex: 0 0 auto; border: none; background: transparent; color: var(--home-card-muted); font-size: var(--an-text-xs); cursor: pointer; }
.azb-widget header button:hover { color: var(--home-card-fg); }
.azb-widget__grip { flex: 0 0 auto; cursor: grab; color: var(--home-card-muted); font-size: var(--an-text-xs); letter-spacing: -1px; user-select: none; }
.azb-widget__grip:active { cursor: grabbing; }
.azb-widget__spacer { flex: 1 1 auto; }
.azb-widget__acts {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 4px;
  border-radius: var(--an-radius-m);
  background: color-mix(in srgb, var(--home-card, #fff) 92%, transparent);
  opacity: 0;
  transition: opacity 0.12s ease;
}
.azb-widget:hover .azb-widget__acts,
.azb-widget:focus-within .azb-widget__acts { opacity: 1; }
.azb-widget__size { min-width: 18px; height: 18px; border-radius: var(--an-radius-sm); }
.azb-widget__size:hover { background: var(--home-btn); }
.azb-widget__resize {
  position: absolute;
  right: 0;
  bottom: 0;
  z-index: 2;
  width: 16px;
  height: 16px;
  cursor: nwse-resize;
  opacity: 0;
  transition: opacity 0.12s ease;
}
/* 2026-11-16 用户定档（第三版）：角上的握把 = 同一条细线，斜放 45° 指向右下角；
   2px 宽、中段实、往两头渐变到透明。 */
.azb-widget__resize::after {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 2px;
  height: 14px;
  transform: rotate(-45deg);
  background: linear-gradient(
    to bottom,
    transparent 0%,
    var(--an-primary) 50%,
    transparent 100%
  );
}
.azb-widget:hover .azb-widget__resize { opacity: 1; }
.azb-pomo { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 5px; }
.azb-pomo__top { display: flex; align-items: center; justify-content: space-between; font-size: var(--an-text-xs2); color: var(--home-card-muted); }
.azb-pomo__mode { font-weight: 600; color: var(--an-primary); }
.azb-pomo--break .azb-pomo__mode { color: #f59e0b; }
.azb-pomo__time { flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; font-size: var(--an-display-clock-sm); font-weight: 300; line-height: 1; letter-spacing: 1px; font-variant-numeric: tabular-nums; }
.azb-pomo__bar { flex: 0 0 auto; height: 4px; border-radius: var(--an-radius-pill); background: color-mix(in srgb, var(--home-card-fg) 10%, transparent); overflow: hidden; }
.azb-pomo__bar i { display: block; height: 100%; background: var(--an-primary); transition: width 0.2s linear; }
.azb-pomo__acts { flex: 0 0 auto; display: flex; gap: 4px; }
.azb-pomo__acts button {
  flex: 1 1 0;
  height: 24px;
  padding: 0;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-m);
  background: transparent;
  color: var(--home-card-fg);
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.azb-pomo__acts button:hover { border-color: var(--an-primary); color: var(--an-primary); }
.azb-pomo__acts .azb-pomo__toggle { background: var(--an-primary); border-color: transparent; color: var(--an-primary-foreground, #fff); }
.azb-pomo__acts .azb-pomo__toggle:hover { color: var(--an-primary-foreground, #fff); filter: brightness(1.06); }

.azb-calc { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 4px; }
.azb-calc__screen {
  flex: 0 0 auto;
  padding: 4px 7px;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-m);
  background: var(--home-card-input, #fff);
  text-align: right;
}
.azb-calc__screen em { display: block; height: 13px; overflow: hidden; white-space: nowrap; font-style: normal; font-size: var(--an-text-xs); color: var(--home-card-muted); }
.azb-calc__screen b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--an-text-2xl); font-weight: 500; font-variant-numeric: tabular-nums; }
.azb-calc__pad { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: repeat(4, 1fr); grid-auto-rows: 1fr; gap: 3px; }
.azb-calc__pad button {
  min-height: 0;
  padding: 0;
  border: none;
  border-radius: var(--an-radius-ms);
  background: color-mix(in srgb, var(--home-card-fg) 7%, transparent);
  color: var(--home-card-fg);
  font-size: var(--an-text-base);
  cursor: pointer;
}
.azb-calc__pad button:hover { background: color-mix(in srgb, var(--an-primary) 18%, transparent); }
.azb-calc__pad .op { color: var(--an-primary); font-weight: 600; }
.azb-calc__pad .eq { background: var(--an-primary); color: var(--an-primary-foreground, #fff); font-weight: 600; }
.azb-calc__pad .eq:hover { color: var(--an-primary-foreground, #fff); filter: brightness(1.06); }
.azb-calc__pad .wide { grid-column: span 2; }

.azb-habits { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 5px; overflow-y: auto; }
.azb-habits__empty { font-size: var(--an-text-xs); line-height: 1.5; color: var(--home-card-muted); }
.azb-habit { flex: 0 0 auto; display: flex; flex-direction: column; gap: 3px; padding: 3px 0 5px; border-bottom: 1px solid var(--home-card-border); }
.azb-habit:last-of-type { border-bottom: none; }
.azb-habit__head { display: flex; align-items: center; gap: 4px; font-size: var(--an-text-xs); }
.azb-habit__head b { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.azb-habit__head em { flex: 0 0 auto; font-style: normal; font-size: var(--an-text-xs2); color: var(--home-card-muted); }
.azb-habit.done .azb-habit__head em { color: var(--an-primary); }
.azb-habit__del { flex: 0 0 auto; width: 16px; height: 16px; padding: 0; border: none; border-radius: var(--an-radius-sm); background: transparent; color: var(--home-card-muted); font-size: var(--an-text-xs); line-height: 1; cursor: pointer; opacity: 0; }
.azb-habit:hover .azb-habit__del { opacity: 1; }
.azb-habit__del:hover { background: color-mix(in srgb, var(--an-error) 16%, transparent); color: var(--an-error); }
.azb-habit__bar { height: 3px; border-radius: var(--an-radius-pill); background: color-mix(in srgb, var(--home-card-fg) 10%, transparent); overflow: hidden; }
.azb-habit__bar i { display: block; height: 100%; background: var(--an-primary); transition: width 0.15s ease; }
.azb-habit__acts { display: flex; justify-content: flex-end; gap: 4px; }
.azb-habit__acts button {
  width: 28px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-sm);
  background: transparent;
  color: var(--home-card-fg);
  font-size: var(--an-text-xs2);
  line-height: 1;
  cursor: pointer;
}
.azb-habit__acts .add { background: color-mix(in srgb, var(--an-primary) 16%, transparent); border-color: color-mix(in srgb, var(--an-primary) 34%, transparent); color: var(--an-primary); }
.azb-habits__add { flex: 0 0 auto; display: flex; gap: 3px; margin-top: auto; padding-top: 2px; }
.azb-habits__add input {
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-ms);
  outline: none;
  background: var(--home-card-input, #fff);
  color: var(--home-card-fg);
  font: var(--an-font-input);
}
.azb-habits__add input[type="number"] { flex: 0 0 40px; text-align: center; }
.azb-habits__add button {
  flex: 0 0 auto;
  width: 24px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: var(--an-radius-ms);
  background: var(--an-primary);
  color: var(--an-primary-foreground, #fff);
  font-size: var(--an-text-base);
  cursor: pointer;
}
.azb-widget textarea {
  flex: 1 1 auto;
  width: 100%;
  min-height: 58px;
  resize: none;
  padding: 7px 8px;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-mm);
  outline: none;
  background: var(--home-card-input, #fff);
  color: var(--home-card-fg);
  font: var(--an-font-input);
  box-sizing: border-box;
}
.azb-widget textarea:focus { border-color: var(--an-primary); }
.azb-widget__add { display: flex; gap: 4px; }
.azb-widget__add input {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-radius-m);
  outline: none;
  background: var(--home-card-input, #fff);
  color: var(--home-card-fg);
  font: var(--an-font-input);
}
.azb-widget__add button {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: var(--an-radius-m);
  background: color-mix(in srgb, var(--home-card-fg) 10%, transparent);
  color: var(--home-card-fg);
  cursor: pointer;
}
.azb-widget__add button:hover { background: var(--an-primary); color: var(--an-primary-foreground, #fff); }
.azb-widget__todos {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.azb-widget__todos li { display: flex; align-items: center; gap: 6px; font-size: var(--an-text-base); }
.azb-widget__todos label { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; cursor: pointer; }
.azb-widget__todos span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--home-card-fg); }
.azb-widget__todos span.done { text-decoration: line-through; color: var(--home-card-muted); }
.azb-widget__todos li > button { border: none; background: transparent; color: var(--home-card-muted); cursor: pointer; }
.azb-widget__todos li > button:hover { color: var(--an-error); }


/* 日历小部件 */
.azb-cal__head, .azb-cal {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
  text-align: center;
}
.azb-cal__head span { font-size: var(--an-text-xs2); color: var(--home-card-muted); }
.azb-cal span {
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--an-radius-ms);
  font-size: var(--an-text-xs2);
  color: var(--home-card-fg);
  font-variant-numeric: tabular-nums;
}
.azb-cal span.empty { visibility: hidden; }
.azb-cal span.today { background: var(--an-primary); color: var(--an-primary-foreground, #fff); font-weight: 600; }
.azb-widget--calendar .azb-cal__head,
.azb-widget--calendar .azb-cal { gap: 1px; }
.azb-widget--calendar .azb-cal span { height: 17px; }

.azb-home__dialog--catalog { width: min(440px, 92vw); }
.azb-home__catalog { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.azb-home__catalog button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 10px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-s);
  background: var(--an-card, #fff);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.azb-home__catalog button:hover:not(:disabled) { border-color: var(--an-primary); }
.azb-home__catalog button:disabled { opacity: 0.5; cursor: default; }
.azb-home__catalog-badge {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--an-radius-mm);
  background: var(--an-primary-tint);
  color: var(--an-primary);
  font-size: var(--an-text-base);
  font-weight: 600;
}
.azb-home__catalog b { font-size: var(--an-text-base); }
.azb-home__catalog em { font-style: normal; font-size: var(--an-text-xs2); color: var(--an-muted-foreground); }
.azb-home__seg--colors { flex-wrap: wrap; }
.azb-home__color {
  width: 26px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  cursor: pointer;
}
.azb-home__color.active { outline: 2px solid var(--an-primary); outline-offset: 1px; }
.azb-home__wallbtn {
  position: fixed;
  right: 18px;
  bottom: 34px;
  z-index: 20;
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--home-card-border);
  border-radius: var(--an-avatar-radius);
  background: var(--home-card, #fff);
  color: var(--home-card-fg);
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
}
.azb-home__wallbtn:hover { border-color: var(--an-primary); color: var(--an-primary); }
.azb-home__wallbtn svg { width: 18px; height: 18px; }
.azb-home--simple .azb-home__center { padding-top: clamp(48px, 18vh, 180px); }
.azb-home__widgetrows { display: flex; flex-direction: column; gap: 6px; }
.azb-home__widgetrow { display: flex; align-items: center; gap: 6px; }
.azb-home__widgetrow > b { flex: 0 0 64px; font-size: var(--an-text-base); font-weight: 500; }
.azb-home__widgetrow .azb-home__seg { flex: 1 1 auto; }
.azb-home__widgetrow > button.danger { flex: 0 0 auto; height: 24px; padding: 0 8px; border: 1px solid color-mix(in srgb, var(--an-error) 40%, transparent); border-radius: var(--an-radius-m); background: transparent; color: var(--an-error); font-size: var(--an-text-xs); cursor: pointer; }
.azb-home__seg--mini button { height: 22px; min-width: 30px; padding: 0 6px; font-size: var(--an-text-xs); }
/* 设置浮层 */
.azb-home__settings {
  position: absolute;
  top: 52px;
  right: 18px;
  width: 320px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-lg);
  background: var(--an-popover, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: var(--an-shadow-float);
}
.azb-home__settings header { display: flex; align-items: center; justify-content: space-between; font-size: var(--an-text-base2); }
.azb-home__settings header button { border: none; background: transparent; color: var(--an-muted-foreground); font-size: var(--an-text-xl); cursor: pointer; }
.azb-home__field { display: flex; flex-direction: column; gap: 5px; font-size: var(--an-text-base); }
/* 原来这里还有一条 `.azb-home__field select {...}`：这一屏的下拉在 那几批已换成注册表
   那件（AnSelect 不渲染原生 `select`，模板里 `<select` 计数为 0），所以那条盒子是**没人用的死样式**，
   同时还被 ui-registry ④ 量成「第二处控件长相」。删。 */
.azb-home__row { display: flex; align-items: center; gap: 6px; font-size: var(--an-text-base); }
.azb-home__walls { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; }
.azb-home__wall {
  height: 34px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  color: #fff;
  font-size: var(--an-text-xs2);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
  cursor: pointer;
  overflow: hidden;
}
.azb-home__wall.active { outline: 2px solid var(--an-primary); outline-offset: 1px; }
.azb-home__settings-acts { display: flex; flex-wrap: wrap; gap: 6px; }
.azb-home__settings-acts button {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.azb-home__settings-acts button:hover { background: var(--an-hover); }
.azb-home__settings-acts button.danger { color: var(--an-error); }

/* 弹窗 */
.azb-home__modal {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}
.azb-home__dialog {
  width: min(360px, 90vw);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-lg);
  background: var(--an-popover, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.34);
}
.azb-home__dialog h3 { margin: 0 0 2px; font-size: var(--an-text-lg); }
.azb-home__dialog input {
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-m);
  outline: none;
  background: var(--an-input, #fff);
  color: inherit;
  font: var(--an-font-input);
}
.azb-home__dialog input:focus { border-color: var(--an-primary); }
.azb-home__hint { margin: 0; font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.azb-home__iconrow { display: flex; align-items: center; gap: 10px; }
.azb-home__favicon--picker { --home-icon: 40px; flex: 0 0 auto; border-radius: var(--an-avatar-radius); font-size: var(--an-text-xl); }
.azb-home__iconacts { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 0; }
.azb-home__iconacts button {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.azb-home__iconacts button:disabled { opacity: 0.45; cursor: default; }
.azb-home__dialog-acts { display: flex; align-items: center; gap: 6px; margin-top: 2px; }
.azb-home__dialog-acts .spacer { flex: 1 1 auto; }
.azb-home__dialog-acts button {
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-base);
  cursor: pointer;
}
.azb-home__dialog-acts button.primary { background: var(--an-primary); border-color: transparent; color: var(--an-primary-foreground, #fff); }
.azb-home__dialog-acts button.danger { color: var(--an-error); border-color: color-mix(in srgb, var(--an-error) 40%, transparent); }
.azb-home__dialog-acts button:disabled { opacity: 0.4; cursor: default; }

/* 多端适配（批次 2 · docs/responsive-spec.md §6）：原 820px 断点收编为规范档；≥1024 零改动 */
@media (max-width: 639px) {
  .azb-bar .azb-icon-btn { display: none; }
  .azb-addr__site { max-width: 84px; padding-left: 6px; }
  .azb-addr__host { max-width: 56px; }
  .azb-home__settings { right: 10px; left: 10px; width: auto; }
  .azb-home__clock { font-size: var(--an-display-clock-lg); }
  .azb-home__catalog { grid-template-columns: 1fr; }
}

/* ══════════ 2026-10-25 主页 v2：主题化（侧栏/主页跟随皮肤）+ 可调布局 + 分页设置 ══════════ */
/* 侧栏：颜色不再单独配，浅色主题白、深色主题黑 —— 全部走主题 token */
.azb-rail { background: var(--an-card, #ffffff); color: var(--an-card-foreground, #f5f5f7); border-right: 1px solid var(--an-border); }
.azb-brand { color: inherit; }
.azb-tab { color: var(--an-muted-foreground); }
.azb-tab:hover { background: var(--an-hover); color: var(--an-card-foreground, #f5f5f7); }
.azb-tab.active {
  background: var(--an-primary-tint);
  color: var(--an-card-foreground, #f5f5f7);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--an-primary) 36%, transparent);
}
.azb-rail__toggle, .azb-tab-add, .azb-railbtn { color: var(--an-muted-foreground); }
.azb-tab-add { border-color: var(--an-border); }
.azb-tab-add:hover, .azb-railbtn:hover, .azb-rail__toggle:hover { background: var(--an-hover); color: var(--an-card-foreground, #f5f5f7); }
.azb-tab__close:hover { background: var(--an-hover); }

/* 主页：默认跟随主题；选壁纸/图片才切白字 + 深色遮罩 */
.azb-home {
  --home-fg: var(--an-foreground);
  --home-muted: var(--an-muted-foreground, rgba(0, 0, 0, 0.55));
  --home-glass: color-mix(in srgb, var(--an-card, #ffffff) 74%, transparent);
  --home-glass-border: var(--an-border);
  --home-btn: color-mix(in srgb, var(--an-foreground) 6%, transparent);
  --home-input: color-mix(in srgb, var(--an-input, #ffffff) 76%, transparent);
  --home-card: var(--an-card, #ffffff);
  --home-card-fg: var(--an-card-foreground, #f5f5f7);
  --home-card-muted: var(--an-muted-foreground, rgba(0, 0, 0, 0.55));
  --home-card-border: var(--an-border);
  --home-card-input: var(--an-input, #ffffff);
  color: var(--home-fg);
}
.azb-home--light { --home-fg: #1d1d1f; --home-muted: rgba(0, 0, 0, 0.55); --home-glass: rgba(255, 255, 255, 0.74); --home-glass-border: rgba(0, 0, 0, 0.1); --home-btn: rgba(0, 0, 0, 0.06); --home-input: rgba(255, 255, 255, 0.85); --home-card: var(--an-card, #ffffff); --home-card-fg: #1d1d1f; --home-card-muted: rgba(0, 0, 0, 0.55); --home-card-border: rgba(0, 0, 0, 0.1); --home-card-input: var(--an-input, #ffffff); background: var(--an-background, #f2f2f7); }
.azb-home--dark { --home-fg: var(--an-card-foreground, #f5f5f7); --home-muted: rgba(255, 255, 255, 0.62); --home-glass: rgba(18, 20, 24, 0.44); --home-glass-border: rgba(255, 255, 255, 0.14); --home-btn: rgba(255, 255, 255, 0.12); --home-input: rgba(0, 0, 0, 0.24); --home-card: #1c1c1e; --home-card-fg: var(--an-card-foreground, #f5f5f7); --home-card-muted: rgba(255, 255, 255, 0.62); --home-card-border: rgba(255, 255, 255, 0.14); --home-card-input: rgba(255, 255, 255, 0.08); background: #141416; }
.azb-home--wall { --home-fg: #ffffff; --home-muted: rgba(255, 255, 255, 0.62); --home-glass: rgba(18, 20, 24, 0.44); --home-glass-border: rgba(255, 255, 255, 0.16); --home-btn: rgba(255, 255, 255, 0.12); --home-input: rgba(0, 0, 0, 0.24); --home-card: var(--an-card, #ffffff); --home-card-fg: var(--an-card-foreground, #f5f5f7); --home-card-muted: var(--an-muted-foreground, rgba(0, 0, 0, 0.55)); --home-card-border: var(--an-border); --home-card-input: var(--an-input, #ffffff); color: #fff; }
.azb-home--glass { --home-card: var(--home-glass); --home-card-fg: var(--home-fg); --home-card-muted: var(--home-muted); --home-card-border: var(--home-glass-border); --home-card-input: var(--home-input); }
.azb-home:not(.azb-home--wall) .azb-home__scrim { display: none; }
.azb-home__brand { color: var(--home-muted); }
.azb-home__tools button { border-color: var(--home-card-border); background: var(--home-card); color: var(--home-card-fg); }
.azb-home__tools button:hover { background: color-mix(in srgb, var(--home-card-fg) 10%, var(--home-card, #fff)); }
.azb-home__tools button.primary { background: var(--an-primary); color: var(--an-primary-foreground, #fff); }
.azb-home__hello, .azb-home__date { color: var(--home-muted); }
.azb-home__clock { color: var(--home-fg); }
.azb-home__clock--minimal { font-size: var(--an-display-clock-md); font-weight: 400; letter-spacing: 1px; }
.azb-home__clock--digital { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: var(--an-display-clock-lg); font-weight: 500; letter-spacing: 2px; color: var(--an-primary); }
.azb-home__search { background: var(--home-card); border-color: var(--home-card-border); }
.azb-home__search input { color: var(--home-card-fg); }
.azb-home__search input::placeholder { color: var(--home-card-muted); }
.azb-home__engine { background: color-mix(in srgb, var(--home-card-fg) 8%, transparent); color: var(--home-card-fg); }
.azb-home__engine:hover { background: color-mix(in srgb, var(--home-card-fg) 16%, transparent); }
.azb-home__go { color: var(--home-card-muted); }
.azb-home__go:hover { background: color-mix(in srgb, var(--home-card-fg) 8%, transparent); color: var(--home-card-fg); }
.azb-home__tag { background: var(--home-card); border-color: var(--home-card-border); color: var(--home-card-fg); }
.azb-home__tag em { color: var(--home-card-muted); }
.azb-home__tag:hover { background: color-mix(in srgb, var(--home-card-fg) 10%, var(--home-card, #fff)); }
.azb-home__tag.active { background: color-mix(in srgb, var(--an-primary) 44%, transparent); border-color: color-mix(in srgb, var(--an-primary) 72%, transparent); color: var(--an-primary-foreground, #fff); }
.azb-home__tag.active em { color: rgba(255, 255, 255, 0.75); }
.azb-home__tile:hover { background: var(--home-btn); border-color: var(--home-card-border); }
.azb-home__sname { color: var(--home-name-color, var(--home-fg)); }
.azb-home__empty { color: var(--home-muted); }
.azb-home__center--left { align-items: flex-start; }
.azb-home__center--left .azb-home__clockwrap { text-align: left; }
.azb-home__center--left .azb-home__searchwrap { width: min(640px, 100%); }
.azb-home__center--left .azb-home__tags { justify-content: flex-start; max-width: 100%; }
.azb-home__center--left .azb-home__board { justify-content: flex-start; }
.azb-home__center--left .azb-home__empty { align-self: flex-start; }
.azb-widget textarea::placeholder, .azb-widget__add input::placeholder { color: var(--home-card-muted); }

/* 设置：分页 + 分组的面板（替代旧的单列小浮层） */
.azb-home__modal--settings { align-items: center; }
.azb-home__settings {
  position: relative;
  top: auto;
  right: auto;
  width: min(720px, 94vw);
  height: min(520px, 86vh);
  padding: 0;
  gap: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.azb-home__settings > header { flex: 0 0 auto; height: 40px; padding: 0 14px; border-bottom: 1px solid var(--an-border); }
.azb-home__settings-main { flex: 1 1 auto; min-height: 0; display: flex; }
.azb-home__settings-nav {
  width: 132px;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 6px;
  border-right: 1px solid var(--an-border);
  background: var(--an-card, #fff);
}
.azb-home__settings-nav button {
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: var(--an-radius-m);
  background: transparent;
  color: var(--an-muted-foreground);
  font-size: var(--an-text-base);
  text-align: left;
  cursor: pointer;
}
.azb-home__settings-nav button:hover { background: var(--an-hover); }
.azb-home__settings-nav button.active { background: var(--an-primary-tint); color: var(--an-primary); font-weight: 600; }
.azb-home__settings-body { flex: 1 1 auto; min-width: 0; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.azb-home__settings-body h4 { margin: 6px 0 0; font-size: var(--an-text-base); font-weight: 600; color: var(--an-muted-foreground); }
.azb-home__seg { display: flex; flex-wrap: wrap; gap: 4px; }
.azb-home__seg button {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.azb-home__seg button.active { background: var(--an-primary); border-color: transparent; color: var(--an-primary-foreground, #fff); }
.azb-home__inline { display: flex; gap: 6px; align-items: center; }
.azb-home__wallpick button { flex: 0 0 auto; }
.azb-home__wallthumb {
  width: 46px; height: 28px; flex: 0 0 auto;
  border: 1px solid var(--an-border); border-radius: var(--an-radius-m);
  background-size: cover; background-position: center;
}
.azb-home__inline input {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-m);
  outline: none;
  background: var(--an-input, #fff);
  color: inherit;
  font: var(--an-font-input);
}
.azb-home__inline button {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-m);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.azb-home__grouplist { display: flex; flex-direction: column; gap: 3px; max-height: 230px; overflow-y: auto; }
.azb-home__groupitem { display: flex; align-items: center; gap: 4px; }
.azb-home__grouptitle {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--an-radius-m);
  background: transparent;
  color: inherit;
  font-size: var(--an-text-base);
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.azb-home__grouptitle em { font-style: normal; color: var(--an-muted-foreground); font-size: var(--an-text-xs2); }
.azb-home__grouptitle:hover { background: var(--an-hover); }
.azb-home__grouptitle.active { border-color: color-mix(in srgb, var(--an-primary) 40%, transparent); color: var(--an-primary); }
.azb-home__groupitem > button:not(.azb-home__grouptitle) {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-ms);
  background: var(--an-card, #fff);
  color: inherit;
  font-size: var(--an-text-xs2);
  cursor: pointer;
}
.azb-home__groupitem > button.danger { color: var(--an-error); }
.azb-home__groupitem > button:disabled { opacity: 0.4; cursor: default; }
.azb-home__settings-body .azb-home__walls { grid-template-columns: repeat(5, 1fr); }
.azb-home__settings-body .azb-home__wall { height: 40px; }
.azb-home__settings-body .azb-home__hint { color: var(--an-muted-foreground); }


.azb-home__wall--theme { color: var(--an-card-foreground, #f5f5f7); text-shadow: none; border-style: dashed; }

/* ══════════ 标签栏 v3：图标态常驻 + 点击展开 / 移开收起；可换边/拖宽/样式/尺寸 ══════════ */
.azb-main { position: relative; }
.azb-content { padding-left: 48px; }
.azb-main--rail-right .azb-content { padding-left: 0; padding-right: 48px; }
.azb-rail {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 48px;
  z-index: 16;
  padding: 4px;
  overflow: hidden;
  transition: width 0.16s ease, box-shadow 0.16s ease;
}
.azb-rail--open { width: var(--rail-w, 220px); padding: 4px 6px; box-shadow: 6px 0 24px rgba(0, 0, 0, 0.18); }
.azb-main--rail-right .azb-rail { left: auto; right: 0; border-right: none; border-left: 1px solid var(--an-border); }
.azb-main--rail-right .azb-rail--open { box-shadow: -6px 0 24px rgba(0, 0, 0, 0.18); }
.azb-rail--resizing { transition: none; }
.azb-rail:not(.azb-rail--open) .azb-rail__head { height: auto; flex-direction: column; gap: 2px; padding: 0; }
.azb-rail:not(.azb-rail--open) .azb-brand { flex: 0 0 auto; justify-content: center; }
.azb-rail:not(.azb-rail--open) .azb-brand b,
.azb-rail:not(.azb-rail--open) .azb-tab__title,
.azb-rail:not(.azb-rail--open) .azb-tab__close,
.azb-rail:not(.azb-rail--open) .azb-tab-add__label { display: none; }
.azb-rail:not(.azb-rail--open) .azb-tab { justify-content: center; padding: 0; }
.azb-rail:not(.azb-rail--open) .azb-tab-add { width: 32px; height: 32px; margin: 2px auto; padding: 0; }
.azb-rail:not(.azb-rail--open) .azb-tabgroup__head { justify-content: center; }
.azb-rail:not(.azb-rail--open) .azb-tabgroup__pill { width: 26px; height: 26px; padding: 0; justify-content: center; }
.azb-rail:not(.azb-rail--open) .azb-tabgroup__name,
.azb-rail:not(.azb-rail--open) .azb-tabgroup__acts,
.azb-rail:not(.azb-rail--open) .azb-tabgroup__spacer { display: none; }
.azb-rail:not(.azb-rail--open) .azb-tabgroup__body { margin-left: 7px; padding-left: 0; }
.azb-rail--size-compact { --rail-tab-h: 26px; --rail-tab-font: 11px; }
.azb-rail--size-normal { --rail-tab-h: 30px; --rail-tab-font: 12px; }
.azb-rail--size-large { --rail-tab-h: 36px; --rail-tab-font: 13px; }
.azb-rail .azb-tab { height: var(--rail-tab-h, 30px); font-size: var(--rail-tab-font, 12px); }
.azb-rail--style-minimal .azb-tab { background: transparent; box-shadow: none; border-radius: 0 var(--an-radius-m) var(--an-radius-m) 0; }
.azb-rail--style-minimal .azb-tab.active { background: transparent; box-shadow: none; border-left: 2px solid var(--an-primary); color: var(--an-primary); }
.azb-main--rail-right .azb-rail--style-minimal .azb-tab { border-radius: var(--an-radius-m) 0 0 var(--an-radius-m); }
.azb-main--rail-right .azb-rail--style-minimal .azb-tab.active { border-left: none; border-right: 2px solid var(--an-primary); }
.azb-rail--style-pill .azb-tab { border-radius: var(--an-radius-pill); }
.azb-rail--style-pill .azb-tab.active { background: var(--an-primary); color: var(--an-primary-foreground, #fff); box-shadow: none; }
.azb-rail--style-pill .azb-tab.active .azb-tab__close { color: var(--an-primary-foreground, #fff); }
.azb-rail__resize {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  width: 6px;
  z-index: 2;
  cursor: col-resize;
}
.azb-main--rail-right .azb-rail__resize { right: auto; left: 0; }
/* 2026-11-16 用户实拍截图定档（第四版）：握把就是一条细线（与 .az-side__grip 同一条）——
   2px 宽、**从头走到尾**，整条上透明 → 薄荷实色 → 透明，两头慢慢淡出、看着尖过去。
   导轨只有 6px 内缘可放（.azb-rail 有 overflow:hidden），故贴内缘居中；静息隐身。 */
.azb-rail__resize::after {
  content: '';
  position: absolute;
  left: 50%; top: 0; bottom: 0;
  width: 2px;
  transform: translateX(-50%);
  background: var(--an-split-line-fade);
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.azb-rail__resize:hover::after,
.azb-rail--resizing .azb-rail__resize::after {
  opacity: 1;
}

/* 多端适配（批次 2）：<1024 展开态侧栏宽度按视口夹取，不把内容压没（≥1024 仍走 --rail-w 原值） */
@media (max-width: 1023px) {
  .azb-rail--open { width: min(var(--rail-w, 220px), 72vw); }
}

</style>
