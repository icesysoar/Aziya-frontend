/**
 * ui-store.ts — Pinia store: UI 全局状态 (含模式切换)
 * ============================================================================
 * 模式切换 (ui-04-1 新模型: mode × subState):
 *   mode: 'edit' | 'use'
 *   subState: edit 下 'node' | 'app'; use 下恒 null
 *     - 编辑模式·节点状态 = 旧 phase='design'        (画布节点图)
 *     - 编辑模式·应用状态 = 旧 phase='app',stage='adjust' (原"调整", 不再称"调整")
 *     - 使用状态         = 旧 phase='app',stage='use'
 *   setState(): 唯一写入口, 运行时校验不变式
 *   enterNode()/enterApp()/enterUse()/commitApp()/discardApp(): 语义化切换方法
 *   setPageResults(): 存执行结果 + 切到使用状态
 *   enterPageEdit()/finishPageEdit()/cancelPageEdit(): 进入/完成/取消页面编辑
 *
 * 节点画布数据 (供执行引擎读取):
 *   nodes / edges: vue-flow 的响应式节点与边
 *   setGraph(nodes, edges): 由 CanvasPanel 在画布变更时同步
 * ============================================================================
 */

/** X3.4: 聊天选择模式：对话 / 助手 / 群聊。 */
export type ChatMode = 'chat' | 'assistant'

/** 页面布局编辑草稿与区块（I1/I3）。索引签名 unknown 杜绝 any。 */
export interface LayoutBlock {
  id?: string
  x?: number
  y?: number
  width?: number
  height?: number
  [k: string]: unknown
}
/** 进入页面编辑模式时从 blueprint 拷贝的草稿。 */
export interface LayoutDraft {
  blocks?: LayoutBlock[]
  meta?: { layout?: { mode?: string; template?: string }; [k: string]: unknown }
  [k: string]: unknown
}
/** 页面渲染区块 (buildPages / PageLayoutEditor 共用)：布局几何 + 内容绑定。运行时必有几何/内容字段（onMounted 有兜底），故设为必填；meta/dataSource 可选，索引签名 unknown 容忍动态字段(__order 等)。 */
export interface PageBlock {
  id: string
  x: number
  y: number
  width: number
  height: number
  title: string
  blockType: string
  meta?: { layout?: { mode?: string; template?: string }; [k: string]: unknown }
  dataSource?: { nodeId?: string; port?: string }
  /** 自动排序用的原始序号 (restoreAutoLayout / switchTemplate 使用) */
  __order?: number
  [k: string]: unknown
}

import { defineStore, storeToRefs } from 'pinia'
import { ref, shallowRef, watch, computed, type Ref } from 'vue'
// (Phase H): currentModel/currentProvider/chatMode 键上盘
import { pushUserSettingsKey } from './core-user-settings.ts'
// ③: 画布分组的形状归一判据（与 mock 后端、GroupLayer 共读同一份）
import { normalizeWorkflowGroups, type NodeGroup } from './node-groups.ts'
import { normalizeWorkflowComments, type NodeComment } from './node-comments.ts'
// F03: 画布视口（缩放/平移）清洗判据（随 uiState 落盘，重载后缩放一致）
import { sanitizeCanvasViewport } from './layout-keep-f03.ts'
import * as statusModule from './core-execution-status.ts'
// G3: 插件启停联动节点库注册/注销
import { registerPluginNodes, unregisterPluginNodes } from './node-registry.ts'
import { getPlugin } from './core-plugin-sdk.ts'
// S2.4: 工作流版本化收敛到独立子 store (workflowVersions)，此处以兼容门面暴露
import { useWorkflowVersionsStore } from './wf-workflow-versions.ts'
// nodes-66 V2: workflowPages (多页面应用) 子 store 已退役 —— 应用形态 = 画布, 无按页布局。
// S2.4: 子图视图导航栈收敛到独立子 store (canvasNavigation)，此处以兼容门面暴露
import { useCanvasNavigationStore } from './node-canvas-navigation.ts'
import type { Node, Edge } from '@vue-flow/core'
// 运行锁 + 连线呈现的纯函数（双形态段已随 2026-10-30 恒瓦片裁定退役，见该文件头注）
import { setNodesAllLocked, type EdgeDisplayMode, normalizeEdgeDisplay } from './node-form.ts'
/** ui-04-1: 状态机新模型 — mode: edit|use; edit 下 subState: node|app */
const MODES = ['edit', 'use'] as const
export type Mode = (typeof MODES)[number]
const EDIT_SUBSTATES = ['node', 'app'] as const
export type EditSubState = (typeof EDIT_SUBSTATES)[number]
/** 模式切换目标负载 (ModeSwitcher 统一下发) */
export interface ModeTarget {
  mode: Mode
  subState?: EditSubState | null
}

export const useUiStore = defineStore('ui', () => {
  // ─── 模式 (ui-04-1: mode: edit|use; edit 下 subState: node|app) ───────
  const mode = ref<Mode>('edit')
  const subState = ref<EditSubState | null>('node')
  /** 进入应用状态前的 (mode,subState) 快照, 供 discardApp 回到进入前的状态 */
  const prevSnapshot = ref<{ mode: Mode; subState: EditSubState | null } | null>(null)

  /**
   * ui-04-1: 唯一写入口 — 运行时校验不变式:
   *   mode==='edit' ⇒ subState ∈ {node,app}; mode==='use' ⇒ subState 必须 null。
   * 违反或非法 mode ⇒ console.warn 并拒绝 (状态不变)。
   */
  function setState(next: { mode: Mode; subState?: EditSubState | null }) {
    const m = next.mode
    if (!(MODES as readonly string[]).includes(m)) {
      console.warn(`[ui-store] setState: 非法 mode "${String(m)}" (合法: edit/use), 已忽略`)
      return
    }
    const ss = next.subState ?? null
    if (m === 'edit' && !((EDIT_SUBSTATES as readonly string[]).includes(ss as string))) {
      console.warn(`[ui-store] setState: edit 模式 subState 必须为 node|app (收到 "${String(ss)}"), 已忽略`)
      return
    }
    if (m === 'use' && ss !== null) {
      console.warn(`[ui-store] setState: use 模式 subState 必须为 null (收到 "${String(ss)}"), 已忽略`)
      return
    }
    mode.value = m
    subState.value = ss
  }

  const isRunning = ref(false)
  const errorMessage = ref('')
  // platform-09: toast 定时器 — errorMessage 非空时 5s 自动消失, 不再永久粘滞
  let _errorToastTimer: ReturnType<typeof setTimeout> | null = null
  function setErrorMessage(msg: string, autoClearMs = 5000) {
    if (_errorToastTimer) clearTimeout(_errorToastTimer)
    errorMessage.value = msg
    // 2026-11-15 用户裁定：顶部错误条退场，报错统一进日志（顶栏胶囊显示最新一条）。
    // 状态位 errorMessage 仍保留给验证观察等读方，这里只负责再记一笔可追溯的日志。
    if (msg) statusModule.addExecutionLog({ type: '报错', level: 'error', message: msg })
    if (msg && autoClearMs > 0) {
      _errorToastTimer = setTimeout(() => { clearErrorMessage(); _errorToastTimer = null }, autoClearMs)
    }
  }
  function clearErrorMessage() {
    if (_errorToastTimer) { clearTimeout(_errorToastTimer); _errorToastTimer = null }
    errorMessage.value = ''
  }
  // ─── Y3: 当前选中的对话模型 (全局, 持久化到 localStorage) ───────────────
  const CURRENT_MODEL_KEY = 'openaziya.currentModel'
  const currentModel = ref(localStorage.getItem(CURRENT_MODEL_KEY) || '')
  function setCurrentModel(m: string) {
    currentModel.value = m
  }
  watch(currentModel, (v) => {
    try {
      localStorage.setItem(CURRENT_MODEL_KEY, v)
      pushUserSettingsKey('openaziya.currentModel') // ：上盘
    } catch {
      /* 隐私模式/无 localStorage 时静默 */
    }
  })

  // ─── Z2.5: 当前选中的模型服务供应商 (全局, 持久化到 localStorage) ───────
  const CURRENT_PROVIDER_KEY = 'openaziya.currentProvider'
  const currentProvider = ref(localStorage.getItem(CURRENT_PROVIDER_KEY) || '')
  function setCurrentProvider(p: string) {
    currentProvider.value = p
  }
  watch(currentProvider, (v) => {
    try {
      localStorage.setItem(CURRENT_PROVIDER_KEY, v)
      pushUserSettingsKey('openaziya.currentProvider') // ：上盘
    } catch {
      /* 隐私模式/无 localStorage 时静默 */
    }
  })

  // ─── X3.4 → AA5: 聊天对话风格 (对话/助手；群聊已降为会话类型, 非聊天模式, 旧 'group' 值读入时降级 'chat') ──
  const CHAT_MODE_KEY = 'openaziya.chatMode'
  const savedMode = localStorage.getItem(CHAT_MODE_KEY)
  const chatMode = ref<ChatMode>(savedMode === 'assistant' ? 'assistant' : 'chat')
  function setChatMode(m: ChatMode) {
    chatMode.value = m
  }
  watch(chatMode, (v) => {
    try {
      localStorage.setItem(CHAT_MODE_KEY, v)
      pushUserSettingsKey('openaziya.chatMode') // ：上盘
    } catch {
      /* 隐私模式/无 localStorage 时静默 */
    }
  })

  // ─── X2.2: 左侧菜单抽屉开关 (非持久化) ─────────────────────

  // ─── X2.3: 右侧菜单抽屉 (对称左抽屉) ──────────────────
  const rightDrawerOpen = ref(false)
  function setRightDrawerOpen(v: boolean) {
    rightDrawerOpen.value = v
  }
  function toggleRightDrawer() {
    rightDrawerOpen.value = !rightDrawerOpen.value
  }

  // nodes-66 V2: 全局侧栏开合 (zoneCollapsed) 随 AppShellView 退役 ——
  // 应用形态 = 画布, 左右面板由 CanvasPanel 自管 (顶栏按钮经 window 钩子转发)。

  // ─── 节点画布数据 (shallowRef 避免深度响应开销) ──────────
  const nodes = shallowRef<Node[]>([])
  const edges = shallowRef<Edge[]>([])

  // ─── 画布↔页面双向高亮 ───────────────────────────────────
  /** 当前高亮的节点 ID (页面点击 UI 部件 → 切回编辑模式 → 定位高亮) */
  const highlightedNodeId = ref<string>('')
  /** 设置高亮节点 (5秒后自动清除) */
  function setHighlight(nodeId: string) {
    highlightedNodeId.value = nodeId
    if (nodeId) {
      setTimeout(() => {
        if (highlightedNodeId.value === nodeId) highlightedNodeId.value = ''
      }, 5000)
    }
  }
  function clearHighlight() {
    highlightedNodeId.value = ''
  }

  // ─── 当前激活的 NavItem view (侧栏切换页面) ──────────────
  const activeView = ref<string>('')

  // ─── 节点执行状态 / 单步断点 (F2/F3) ─────────────────────
  // 实现位于纯 JS 模块 src/workflow-engine/execution-status.js (供节点组件在 node 单测环境外使用)
  // 此处重新导出, App.vue / CanvasPanel 等仍从 ui-store 取, 避免破坏纯 node ESM 单测。
  const {
    nodeStatus, setNodeStatus, clearTransientStatuses, clearRunFinishStatuses, resetNodeStatuses,
    isPaused: _isPaused,
    stepAllMode: _stepAllMode, pauseAt: _pauseAt, waitWhilePaused, continueRun, stepOnce,
    executionLogs, nodeTimings, clearExecutionLogs,
  } = statusModule
  // 纯 JS 模块的 ref/函数经 TS 解构后类型会丢失, 此处用类型断言恢复 Ref / 函数签名
  const isPaused = _isPaused as Ref<boolean>
  const stepAllMode = _stepAllMode as Ref<boolean>
  const pauseAt = _pauseAt as (id?: string) => void

  // ─── 日志级别 (PA4: 受 Settings 控制, 驱动 Logger.level) ──
  const logLevel = ref<string>('debug') // debug | info | warn | error
  function setLogLevel(level: string) {
    logLevel.value = level
  }

  // ─── 子图视图栈 (PB3, S2.4: 下沉到独立子 store canvasNavigation，门面转发同名 API) ──
  const navStore = useCanvasNavigationStore()
  const { subgraphStack, currentSubgraph } = storeToRefs(navStore)
  function enterSubgraph(id: string, name: string) {
    navStore.enterSubgraph(id, name)
  }
  function exitSubgraph() {
    navStore.exitSubgraph()
  }

  // ─── 工作流版本化 (F6) ──────────────────────────────────
  // S2.4: 实现下沉到独立子 store workflowVersions；此处仅转发同名 API 保持兼容。
  const versionsStore = useWorkflowVersionsStore()
  const { versions } = storeToRefs(versionsStore)
  /** 把当前 nodes/edges 存为带版本的快照 (门面: 注入当前画布数据) */
  function saveCurrentAsVersion(name?: string) {
    return versionsStore.saveCurrentAsVersion(nodes.value, edges.value, name)
  }
  function listVersions() {
    return versionsStore.listVersions()
  }
  function getVersion(id: string) {
    return versionsStore.getVersion(id)
  }
  function deleteVersion(id: string) {
    versionsStore.deleteVersion(id)
  }

  // ─── 插件启停（G3）──────────────────────────────────────
  // 启 = 把插件节点定义+executor 注册进节点库；停 = 注销。
  // 与后端 /api/plugins/:id/enabled 的持久化状态保持一致（由调用方负责同步后端）。
  const enabledPluginIds = ref<string[]>([])
  function setPluginEnabled(id: string, enabled: boolean) {
    const plugin = getPlugin(id)
    if (!plugin) {
      // 前端未 definePlugin 的插件（纯后端贡献）：仅记录状态，不操作节点库
      if (enabled && !enabledPluginIds.value.includes(id)) enabledPluginIds.value = [...enabledPluginIds.value, id]
      if (!enabled) enabledPluginIds.value = enabledPluginIds.value.filter((x) => x !== id)
      return
    }
    if (enabled) {
      registerPluginNodes(plugin)
      if (!enabledPluginIds.value.includes(id)) enabledPluginIds.value = [...enabledPluginIds.value, id]
    } else {
      unregisterPluginNodes(id)
      enabledPluginIds.value = enabledPluginIds.value.filter((x) => x !== id)
    }
  }

  // ─── 执行结果 ────────────────────────────────────────────
  const executionResults = shallowRef<Map<string, Record<string, unknown>> | null>(null)
  // executionLogs / nodeTimings 为 H1 结构化日志, 已从 execution-status 重新导出 (见上方解构)
  const executionErrors = ref<Array<{ nodeId: string; nodeType?: string; error: string }>>([])
  const executionDuration = ref(0)

  // ─── nodes-13 V3: 画布级连线呈现开关 (fade 淡化 | clear 清晰; 仅渲染样式, 不增删连线 L3) ──
  // ui 四轮 (2026-09-15 用户「连接线太过模糊」): 默认改 clear —— fade 的 opacity 0.25
  // 让连线几乎不可见, 违背「连线清晰可读」; fade 仍可手动切回。
  const edgeDisplayMode = shallowRef<EdgeDisplayMode>('clear')

  // ─── 连线上显示流过的值（Houdini wire value dot；opt-in 缺省关）──────────────
  // 对齐 Houdini 的「Show Wire Values」—— 本就是默认关的可选显示。缺省 false ⇒ 默认视图零变化；
  // 开着才由渲染层在连线上标 wire-values.ts 算出的值（颜色无关，不碰连线单色裁定）。
  // 仅渲染开关，不增删连线、不改边数据（同 edgeDisplayMode 的 L3 红线）。
  const showWireValues = shallowRef(false)
  function toggleWireValues() {
    showWireValues.value = !showWireValues.value
  }

  // ─── 无障碍：端口按数据类型形状区分（色盲友好；opt-in 缺省关）──────────────
  // 端口类型本就写了 shape 语义（rect 文档 / circle 数值 / diamond 裁决，getPortShape），
  // 但渲染层此前零消费者 ⇒ 端口点全是同一种圆、只靠颜色区分，色盲无法分辨（133 个类型色
  // 还大量重复）。开着就在端口点上画形状，给颜色之外的第二条通道。
  // 缺省 false ⇒ 默认视图零变化（端口点仍是圆）；仅渲染开关，不增删端口、不改连线。
  const colorBlindShapes = shallowRef(false)
  function toggleColorBlindShapes() {
    colorBlindShapes.value = !colorBlindShapes.value
  }

  // ─── 输入区「压缩」共享触发（chat-input 只发信号；执行方在 chat-dialog/ContextUsage） ───
  // 两个节点不同挂载点，没有父子事件通道，用共享信号而不是在输入栏复制第二份压缩实现。
  const compactRequestTick = ref(0)
  function requestCompact() {
    compactRequestTick.value += 1
  }

  // ─── 「更多工具」共享触发（任务审阅侧栏发信号；输入区斜杠面板执行） ───
  // 同一条理由：斜杠面板的家在 chat-input，侧栏只负责把用户送过去，不复制第二份指令清单。
  const slashPanelTick = ref(0)
  function requestSlashPanel() {
    slashPanelTick.value += 1
  }

  // 工作区选择器信号（2026-11-15：任务审阅文件页 no_cwd 时直达；真选择器在对话板，不造第二份）
  const workspacePickerTick = ref(0)
  function requestWorkspacePicker() {
    workspacePickerTick.value += 1
  }

  // ─── 任务审阅侧栏四入口（2026-11-07 用户裁定：入口与展开的面板都只在侧栏里） ───
  // workbenchPanel 既是「哪一块开着」，也是「哪颗卡亮着」—— 单一真相，不再分两个信号。
  // 「代码审查和变更」的数据仍由对话板算（消息本体在它那儿），经 workbenchChanges 递过来；
  // 文件树与终端的取数跟着面板一起搬进侧栏（见 task-monitor/WorkbenchPanel.vue）。
  // DSH 结构的页面 kind（引导页 = ''）：文件 / 终端 / 更多工具 是 DSH 的引导页入口；
  // 'task' 与 'changes' 是我们独有的东西，降级到「更多工具」菜单的第二级入口（不删）。
  type WorkbenchPanel = '' | 'task' | 'files' | 'changes' | 'terminal' | 'trajectory' | 'schedule' | 'diag'
  const workbenchPanel = ref<WorkbenchPanel>('')
  /** 点同一颗卡再点一次就收起（与原空态四卡同一条行为） */
  function requestWorkbenchPanel(p: Exclude<WorkbenchPanel, ''>) {
    workbenchPanel.value = workbenchPanel.value === p ? '' : p
  }
  function setWorkbenchPanel(p: WorkbenchPanel) {
    workbenchPanel.value = p
  }
  interface WorkbenchChangeRow {
    path: string
    fileName: string
    additions: number
    deletions: number
    /** 统一差异正文（只有这一格改动来自一次调用时才有；file-changes.ts 的同一纪律） */
    patch?: string
    /** 拿不到正文的原因（UI 据此如实说「行数有、原文没有」） */
    unavailableReason?: string | null
  }
  interface WorkbenchChanges { rows: WorkbenchChangeRow[]; additions: number; deletions: number }
  const workbenchChanges = ref<WorkbenchChanges>({ rows: [], additions: 0, deletions: 0 })
  function setWorkbenchChanges(c: WorkbenchChanges) {
    workbenchChanges.value = c
  }

  // ─── 侧栏 / 右栏 (常规模式用) ────────────────────────────
  const sidebarOpen = ref(true)
  const rightRailOpen = ref(true)

  // ─── 画布数据同步 ────────────────────────────────────────
  function setGraph(n: Node[], e: Edge[]) {
    // 防递归: 引用相同则不写, 避免 NodeEditorShell watch(flow.nodes) -> setGraph -> 触发 setGraph 自身链
    if (nodes.value !== n) nodes.value = n
    if (edges.value !== e) edges.value = e
  }

  // ─── 节点双形态 (nodes-13 方案 C) ─────────────────────────────
  // 2026-10-30「恒瓦片」裁定：双形态退役（setNodeFormById / setAllNodesForm 删，
  // 纯函数 setNodeForm / setNodesAllForm 归 node-form.ts 一并退役）。画布节点恒为瓦片。
  /** 批量加/解锁全部节点 (V4 运行锁: 运行/演示启动加锁, 停止/退出解锁) */
  function setAllNodesLocked(locked: boolean): number {
    return setNodesAllLocked(nodes.value as unknown[], locked)
  }
  /** 画布级连线呈现开关 (V3: fade 淡化默认 | clear 清晰; 仅渲染样式, 不增删连线数据 L3) */
  function setEdgeDisplayMode(mode: EdgeDisplayMode): void {
    edgeDisplayMode.value = normalizeEdgeDisplay(mode)
  }

  // nodes-66 V2: 布局草稿 / boardMode / boardSwap / zonePlacement 已退役 ——
  // 应用形态 = 画布, 布局真源 = 节点几何 (position/size), 无第二套布局状态。

  // ─── L4: 多页面应用 (S2.4: 下沉到独立子 store workflowPages，门面转发同名 API) ──
  // nodes-66 V2: 多页面 (pages / activePageIndex / pageLayouts) 已退役 ——
  // 应用形态 = 画布, 无「按页独立持久化布局」。

  // ─── 模式切换 (ui-04-1 新模型; 兼容门面已随 Z1.4 删除) ──────────────
  /** R2.7: 清空画布导航态（子图栈/选区等残留），切模式时调用 */
  function resetCanvasNav() {
    navStore.clearStack()
  }

  // ── 新模型语义化 API (ui-04-1) ──
  /** 进入编辑模式·节点状态 (画布节点图, 原 design) */
  function enterNode() {
    setState({ mode: 'edit', subState: 'node' })
  }
  /** 进入编辑模式·应用状态 (原"调整", 不再称"调整"); 首次进入记录 prevSnapshot */
  function enterApp() {
    if (!(mode.value === 'edit' && subState.value === 'app')) {
      prevSnapshot.value = { mode: mode.value, subState: subState.value }
    }
    setState({ mode: 'edit', subState: 'app' })
  }
  /** 进入使用状态 (原 app.use) */
  function enterUse() {
    setState({ mode: 'use', subState: null })
  }
  /** 应用状态确定 → 使用状态 (原 commitAdjust) */
  function commitApp() {
    setState({ mode: 'use', subState: null })
  }
  /** 取消应用状态 → 回到进入前的 (mode,subState) (原 discardAdjust) */
  function discardApp() {
    const prev = prevSnapshot.value ?? { mode: 'edit' as Mode, subState: 'node' as EditSubState }
    setState({ mode: prev.mode, subState: prev.subState })
  }

  // nodes-66 V2: 页面编辑三件套 (enterPageEdit / finishPageEdit / cancelPageEdit) 已退役 ——
  // 应用形态编辑 = 画布直接拖拽 (enterApp 解锁 / commitApp 锁定), 不再有独立编辑草稿。

  // ── nodes-66 方案 B (2026-09-19 用户拍板): 应用形态布局快照 = dockview serialize() JSON ──
  // 编排几何 = 节点 position/size（真源，在 CanvasPanel.nodes，应用态画布 v-show 隐藏不卸载，
  // VueFlow 内部 store 全程只见编排几何 —— 瓦片污染路径物理消失）。
  // 应用态布局 = dockview-vue 瓦片工作区, 本 `appLayout` 存 dockview serialize() JSON,
  // 随工作流持久化（App.vue watcher + workflow-storage, 链路沿用）。旧 split 树 /
  // appRects 显示 override / appMaximizePane / orchReset 已随方案 C 退役。
  const appLayout = ref<unknown>(null)

  /** 当前 appLayout 是否为包作者锁定预设（随图走：载入 presetLocked 图 = true，载其他图 = false）。flush/persist/watcher 三处据此决定「写回 or 存 localStorage」。 */
  const appLayoutPresetLocked = ref(false)

  function setAppLayoutPresetLocked(locked: boolean) {
    appLayoutPresetLocked.value = locked
  }

  /** 写入应用态布局快照（复制防外部引用漂移）。null = 清空快照。 */
  function setAppLayout(tree: unknown) {
    appLayout.value = tree ? (JSON.parse(JSON.stringify(tree))) : null
  }

  // ── nodes-66 PM 十次迭代 Part 2: 编辑态「暂存区」（存放但不显示） ──────────────
  // 语义: 这些节点在编排图里存在、在编辑态可见（浮窗胶囊里可拖回），但**使用态不渲染**。
  // 存放内容不写入 appLayout（dockview JSON 不透明），单独随工作流持久化（App.vue）。
  // null = **未初始化**（首次进应用态时由默认集合落成具体数组, 见 AppDockLayout.initStashIfNeeded）
  const stashedNodes = ref<string[] | null>(null)

  /** 覆写暂存集合（去重 + 字符串化）。传 null = 回到未初始化。 */
  function setStashedNodes(ids: unknown) {
    if (ids == null) { stashedNodes.value = null; return }
    const arr = Array.isArray(ids) ? ids.map((x) => String(x)).filter(Boolean) : []
    stashedNodes.value = [...new Set(arr)]
  }
  /** 入/出暂存区（幂等） */
  function stashNode(nodeId: string) {
    const id = String(nodeId || '')
    if (!id) return
    const cur = stashedNodes.value || []
    if (cur.includes(id)) return
    stashedNodes.value = [...cur, id]
  }
  function unstashNode(nodeId: string) {
    const id = String(nodeId || '')
    const cur = stashedNodes.value || []
    if (!cur.includes(id)) return
    stashedNodes.value = cur.filter((x) => x !== id)
  }
  function clearStashed() { stashedNodes.value = [] }

  // ── ③: 画布分组（一块有名字的矩形）随工作流往返 ─────────────────────
  // 「组里有哪些节点」不存这里 —— 由矩形与节点几何现算（判据在 lib/node-groups.ts 一处）。
  // 存名单就是第二份真相：拖动/删除/导入各动一边，实测旧形状下拖动分组只有节点走、
  // 矩形原地不动，被删的节点永远留在名单里（框还在、里面没人）。
  const groups = ref<NodeGroup[]>([])

  /** 覆写分组集合（坏条目跳过，见 normalizeWorkflowGroups）。传 null/非数组 = 清空。
   *  第二参 = 这张图的节点：**只有载图那一路给**，给了才会把旧矩形往上抬到不压新组头
   *  （lib/node-groups.ts:liftGroupTopsForHeader）；后端读一份没有节点上下文的原始数据时不许动坐标。 */
  function setGroups(raw: unknown, nodes?: unknown) {
    groups.value = normalizeWorkflowGroups(raw, nodes)
  }
  function addGroup(g: NodeGroup) {
    groups.value = [...normalizeWorkflowGroups([g]), ...groups.value]
  }
  function updateGroup(id: string, patch: Partial<NodeGroup>) {
    const key = String(id || '')
    groups.value = groups.value.map((g) => (g.id === key ? { ...g, ...patch, id: g.id } : g))
  }
  function removeGroup(id: string) {
    const key = String(id || '')
    groups.value = groups.value.filter((g) => g.id !== key)
  }

  // ── C3: 画布注释（与分组并列的自由文本卡片，不是节点）──────────────────────────
  // 形状与归一判据在 node-comments.ts 一份；这里只做状态与写口。
  const comments = ref<NodeComment[]>([])

  /** 覆写注释集合（坏条目跳过，见 normalizeWorkflowComments）。传 null/非数组 = 清空。 */
  function setComments(raw: unknown) {
    comments.value = normalizeWorkflowComments(raw)
  }
  function addComment(c: NodeComment) {
    comments.value = [...normalizeWorkflowComments([c]), ...comments.value]
  }
  function updateComment(id: string, patch: Partial<NodeComment>) {
    const key = String(id || '')
    comments.value = comments.value.map((c) => (c.id === key ? { ...c, ...patch, id: c.id } : c))
  }
  function removeComment(id: string) {
    const key = String(id || '')
    comments.value = comments.value.filter((c) => c.id !== key)
  }

  // ── F03: 画布视口（缩放/平移）随 uiState 落盘，重载后缩放一致 ──────────
  // 只影响呈现：不进 tab 脏标记签名（拖视口不亮星），但显式保存时随文档带上。
  const canvasViewport = ref<{ x: number; y: number; zoom: number } | null>(null)
  function setCanvasViewport(raw: unknown) {
    const next = sanitizeCanvasViewport(raw)
    const cur = canvasViewport.value
    if (!next && !cur) return
    if (next && cur && cur.x === next.x && cur.y === next.y && cur.zoom === next.zoom) return
    canvasViewport.value = next
  }

  // ── 顶栏「收起/展开左/右栏」在**应用态**的落点: dockview 左/右栏位整列显隐 ──────
  // 会话级状态（不持久化; 与 dockview 布局快照正交——快照只存已挂载面板）。
  // 消费点 = AppDockLayout（对账时过滤 + 回灌 pendingPlace 方向）; 图标状态 = AppTopShell。
  const appZonesCollapsed = ref<{ left: boolean; right: boolean }>({ left: false, right: false })
  function toggleAppZoneCollapsed(z: 'left' | 'right') {
    appZonesCollapsed.value = { ...appZonesCollapsed.value, [z]: !appZonesCollapsed.value[z] }
  }
  /** 显式置位（批次 1 窄屏默认单栏用；幂等，不重复触发 watcher） */
  function setAppZoneCollapsed(z: 'left' | 'right', collapsed: boolean) {
    if (appZonesCollapsed.value[z] === collapsed) return
    appZonesCollapsed.value = { ...appZonesCollapsed.value, [z]: collapsed }
  }

  function setPageResults(
    results: Map<string, Record<string, unknown>>,
    logs: string[],
    errors: Array<{ nodeId: string; nodeType?: string; error: string }>,
    duration: number,
    opts?: {
      /** true = 在上一轮结果上叠加（本轮没执行的节点保留它自己的旧结果）。
       *  「单独输出 / 跑到选中为止」走这条 —— 整图跑过一轮再单跑一颗下游，
       *  替换语义会把其他板块洗成空白，用户读成「数据丢了」。 */
      merge?: boolean
      /** 必须从结果表里删掉的节点 id：被「忽略」的节点这一轮没执行，
       *  留着它的旧结果就是「这颗没跑而板块上还挂着它上次的输出」。 */
      dropIds?: string[]
    }
  ) {
    const drop = opts?.dropIds || []
    if (opts?.merge) {
      const merged = new Map(executionResults.value)
      for (const [k, v] of results) merged.set(k, v)
      for (const id of drop) merged.delete(id)
      executionResults.value = merged
    } else {
      executionResults.value = results
    }
    // H1: executionLogs 为结构化日志, 由 onNodeLog 回调实时累积, 此处不再覆盖
    executionErrors.value = errors
    executionDuration.value = duration
    // 裁定：**结果落表不改视图**。这一行原来结尾调 `enterUse()`，注释写的是
    // 「committing execution results implies entering use mode」—— 那句话在画布上不成立，
    // 而且它锁死的不只是观感：`appCanvasActive = mode==='use' || (edit && subState==='app')`
    // 直接喂给 `elementsSelectable` / `selectionKeyCode` / `nodesDraggable` / `edgesUpdatable`
    // （canvas-panel.ts:1382-1401），于是「跑完一轮」=「画布进只读态」= 选不中节点、框选失效、
    // 选区浮窗（连同那颗 ▶）再也不出现。用户的原话把它读成「运行后切到应用界面，我没法再点
    // 任何东西」—— 他描述的是机制，不是情绪。要换视图是**调用方的显式意图**（App.vue 的
    // switchToPageMode 那条按钮路径本来就自己调 enterUse()），一条只写数据的路不许替人改界面。
    // platform-09: 用 setErrorMessage — 5s 自动消失, 不再永久粘滞
    setErrorMessage(errors.length > 0
      ? `执行完成, 但有 ${errors.length} 个错误`
      : '', 8000)
  }

  function setRunning(running: boolean) {
    isRunning.value = running
  }

  /**
   * **会话级**运行态（2026-10-28 用户要求「一条在跑还要能再开一条」）：
   * `isRunning` 此前把三件事压成一个布尔（画布整图运行 / 单聊一轮 / 界面忙），于是**一条会话在跑，
   * 别的会话就发不出去**（App 的发送口只看那一个布尔）。这一格把「哪几条会话在跑」单独记着：
   * 发送口只问**这一条会话**在不在跑，画布运行与界面忙仍看 `isRunning`。
   * 同一会话同一时刻仍然只有一条（排队那条语义不变）。
   */
  const runningSessions = ref<Set<string>>(new Set())
  function setSessionRunning(sessionId: string, running: boolean) {
    const id = String(sessionId || '')
    if (!id) return
    const next = new Set(runningSessions.value)
    if (running) next.add(id)
    else next.delete(id)
    runningSessions.value = next
  }
  function isSessionRunning(sessionId: string): boolean {
    return runningSessions.value.has(String(sessionId || ''))
  }
  /** 有任意一条会话在跑（停止/语音/看门狗这些**与具体会话无关**的口用它，别盯 `isRunning`） */
  const anySessionRunning = computed(() => runningSessions.value.size > 0)

  /**
   * stream-01 P2: 清掉「最近一次运行」的全部派生态。切工作流 tab 时必须调用 ——
   * executionResults / nodeStatus / executionLogs / nodeTimings 都是按 nodeId 键的全局表，
   * 两张图撞同一 id 就会把上一张图的结果喂给新图（表现为「数据串了」）。
   */
  function clearRunState() {
    executionResults.value = null
    executionErrors.value = []
    executionDuration.value = 0
    resetNodeStatuses()
    clearExecutionLogs()
  }

  return {
    isRunning,
    errorMessage,
    // platform-09: toast 风格自动消失
    setErrorMessage,
    clearErrorMessage,
    nodes,
    edges,
    executionResults,
  showWireValues,
  toggleWireValues,
  colorBlindShapes,
  toggleColorBlindShapes,
    executionLogs,
    nodeTimings,
    clearExecutionLogs,
    executionErrors,
    executionDuration,
    sidebarOpen,
    rightRailOpen,
    highlightedNodeId,
    activeView,
    nodeStatus,
    setNodeStatus,
    clearTransientStatuses,
    clearRunFinishStatuses,
    resetNodeStatuses,
    isPaused,
    stepAllMode,
    pauseAt,
    waitWhilePaused,
    continueRun,
    stepOnce,
    versions,
    saveCurrentAsVersion,
    listVersions,
    getVersion,
    deleteVersion,
    enabledPluginIds,
    setPluginEnabled,
    setGraph,
    // nodes-13 双形态退役（2026-10-30 恒瓦片）：NODE_FORMS/setNodeFormById/setAllNodesForm 删
    setAllNodesLocked,
    edgeDisplayMode,
    setEdgeDisplayMode,
    // ui-04-1: 新模型状态机 API (mode × subState)
    mode,
    subState,
    setState,
    enterNode,
    enterApp,
    enterUse,
    commitApp,
    discardApp,
    // nodes-66 方案 B: 应用形态 dockview 布局快照
    appLayout,
    appLayoutPresetLocked,
    setAppLayoutPresetLocked,
    setAppLayout,
    stashedNodes,
    setStashedNodes,
    stashNode,
    unstashNode,
    clearStashed,
    // ③: 画布分组（随工作流落盘；成员关系按几何现算，不在这里存名单）
    groups,
    setGroups,
    comments,
    setComments,
    addComment,
    updateComment,
    removeComment,
    addGroup,
    updateGroup,
    removeGroup,
    // F03: 画布视口（随 uiState 落盘，重载/切图还原缩放）
    canvasViewport,
    setCanvasViewport,
    appZonesCollapsed,
    toggleAppZoneCollapsed,
    setAppZoneCollapsed,
    setPageResults,
    setRunning,
    // 会话级运行态：一条在跑，别的会话照样发得出去（见 setSessionRunning 上那段理由）
    runningSessions,
    setSessionRunning,
    isSessionRunning,
    anySessionRunning,
    compactRequestTick,
    requestCompact,
    slashPanelTick,
    workspacePickerTick,
    requestWorkspacePicker,
    requestSlashPanel,
    workbenchPanel,
    requestWorkbenchPanel,
    setWorkbenchPanel,
    workbenchChanges,
    setWorkbenchChanges,
    clearRunState,
    setHighlight,
    clearHighlight,
    // Y3: 当前对话模型 (全局持久化)
    currentModel,
    setCurrentModel,
    currentProvider,
    setCurrentProvider,
    // X3.4: 聊天选择模式 (全局持久化)
    chatMode,
    setChatMode,
    // X2.2: 左侧菜单抽屉
    rightDrawerOpen,
    setRightDrawerOpen,
    toggleRightDrawer,
    // nodes-66 V2: zoneCollapsed / layoutDraft / boardMode / boardSwap / zonePlacement /
    //   pageLayout / enterPageEdit / pages 等第二套几何状态已退役 (应用形态 = 画布)。
    // PA4: 日志级别
    logLevel,
    setLogLevel,
    // PB3: 子图视图栈
    subgraphStack,
    resetCanvasNav,
    currentSubgraph,
    enterSubgraph,
    exitSubgraph,
  }
})
