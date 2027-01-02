<!--；AppDockLayout.vue — 应用态 dockview 瓦片工作区（nodes-66 方案 B，2026-09-19 用户拍板）；背景: 前 7 轮在 VueFlow 上叠加瓦片 override 证明走不通 —— VueFlow 内部 store；残留瓦片坐标, 切回节点态节点空白/错位/容器被压窄（八次裁决, 方案 C 封死）；方案 B 数据模型:；- 节点态: VueFlow 画布原样保留（本组件渲染时画布由 NodeEditorShell v-show 隐藏；不卸载 —— VueFlow 内部 store 全程只见过编排几何, 瓦片污染路径物理消失）；- 应用态: 本组件用 dockview-vue 搭瓦片工作区; 面板内容统一由；`workflow-engine/node-content.ts` 的 **NodeContent** 渲染 —— 与节点态画布节点是；同一个组件、同一份数据（PM 十次迭代 Part 1「两态内容完全匹配」）；- 布局 = dockview 自带 serialize()/deserialize()；快照存 ui.appLayout；（沿用既有持久化链路: App.vue watcher + workflow-storage + localStorage/服务端）；- PM 十次迭代 Part 2「暂存区」: 没入栏的节点存于 ui.stashedNodes，**使用态不渲染**；编辑态经 StashDock 底部抽屉（原浮窗胶囊, 2026-10-26 改版 macOS Dock 样式）拖入；左/中/右栏即可见，把 tab 拖回抽屉即隐藏；- 交互全部由 dockview 内建: 分割条拖动、tab 拖边缘拆新栏、拖回合并、；任意水平/垂直递归分栏、双击 tab 最大化（dockview v8 原生）；-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { NODE_INDEX_KEY } from './node-index.ts'
import { DockviewVue, themeLight, themeDark } from 'dockview-vue'
import type { DockviewReadyEvent } from 'dockview-vue'
import 'dockview-vue/dist/styles/dockview.css'
import './core-app-dock-theme.css'
import { useVueFlow } from '@vue-flow/core'
import { useUiStore } from './ui-store.ts'
// Agent 自动化宿主注册口（shell_app_block_move / column_resize / layout_reset）
import { registerShellAppAutomationHost } from './shell-automation-runtime.ts'
import { zoneAreaOfType, layoutOf, boardCapabilitiesReady, capabilityRegistryRev, listNodeCapabilities } from './node-capability.ts'
// 积木目录 zone 接进落栏判据（纯函数，见 node-block-landing.ts）：包只声明积木 key，落栏由官方目录决定
import { declaredZoneForNode } from './node-block-landing.ts'
// 纵栈「声明最小高」地板（纯函数，独立可测；病因与算法见该文件头注）
import { distributeStackHeights, toRatios, STACK_GROUP_MIN_PX } from './core-stack-min-height.ts'
// F-03：侧栏最小可用宽是纯函数（可单测），组件只把栏归属喂进去
import { enforceSideMinWidths, columnWidthsPx } from './ui-side-min-width.ts'
import { leafIdsOf, findColumnLayer } from './core-fill-layout.ts'
// 2026-11-29 用户裁定：默认摆放三栏均衡（纯函数，见 core-zone-balance.ts 头注）
import { assignBalancedZones } from './core-zone-balance.ts'
// 多端适配（批次 1）：侧栏宽度夹取 + <640 单栏列宽分配（纯函数，见 core-responsive.ts）
import { BREAKPOINTS, clampDockSideWidth, compactDockColumnWidths } from './core-responsive.ts'
// 应用块查找：nodeId 可按 id / type / title 解析，收在暂存区的也能恢复（纯函数，见 app-block-resolve.ts）
import { resolveAppBlockId } from './app-block-resolve.ts'
import {
  canPersistDockLayout, createHostViewportCache, dockZoneFromRects, prepareDockLayoutRestore,
} from './core-dock-layout-stability.ts'
import {
  readZoneRecord, withZoneRecord, mergeZoneRecord, isTornLayout,
  stripPanels, treePanelIds,
  APP_LAYOUT_VERSION, isLayoutVersionCurrent, readLayoutVersion, withLayoutVersion,
  isPresetLocked, PRESET_LOCKED_KEY,
  type ZoneRecord,
} from './core-zone-record.ts'
import { resolveLayoutToRestore, createLayoutAside } from './layout-policy.ts'
import { nodeBlockType, resolveNodeTitle, resolveNodeIcon } from './node-content.ts'
import { logger } from './core-logger.ts'
// F-P0-01: 「后端没连上」必须自己说出来 —— 探针与文案的唯一落点见该文件头注；（顶部「日志」窗可见；先例 W1-③ use-run-readiness.ts 结论只进日志）
import { backendBase, probeBackend } from './sys-backend-health.ts'
// 断线文案的唯一源（冷启动列表与断连日志行共用，复验 2026-11-08）
import { backendOfflineSentence } from './sys-backend-offline.ts'
// 统一日志写口（全壳日志唯一真相源在 execution-status.ts，写口只此一处）
import { logNotice } from './core-execution-status.ts'
import DockNodePanel from './ui-DockNodePanel.vue'
// r25：EvoX 三节点整体迁入壳四区布局（一个 dockview 面板承载三节点，四区几何全归壳）
import { EvoxShellPanel, EVOX_SHELL_PANEL_COMPONENT } from './ui-EvoxShellPanel.ts'
// 全壳规范「图标常驻 + 未激活只剩图标」的第三处落点：应用态每块板块顶上那枚页签
import DockNodeTab, { DOCK_STRIP_TEXT_KEY } from './ui-dock-node-tab.ts'
import AppStatusStrip from './ui-AppStatusStrip.vue'
import type { StatusStripPlacement } from './shell-automation-contract.ts'
import {
  isStripHeaderHidden, isStripHeaderVisible, stripTextModeOf, stripHeaderPosition, toggleStripPlacement,
  writeGroupPlacement, groupPlacementOfMembers, groupLastOfMembers,
  type StripMenuAction, type StripTextMode, type StripTextValue,
} from './core-status-strip-visibility.ts'
import {
  readHydratedUserSetting, rememberHydratedUserSetting, pushUserSettingsKey,
} from './core-user-settings.ts'
import RailPanel from './ui-RailPanel.vue'
import StashDock from './ui-StashDock.vue'
import { useToastStore } from './ui-toast.ts'
import { pushUiStateKey } from './ui-state.ts'
// 应用板块登记表：位置文案 / 栏位顺序 / 最小尺寸 / 面板组件名统一从登记表派生
import {
  APP_ZONE_LABELS, APP_RAIL_ZONES, APP_PANEL_MIN_WIDTH_DEFAULT, APP_PANEL_MIN_HEIGHT_DEFAULT,
  APP_PANEL_COMPONENTS, getAppPanel, type AppPanelZone,
} from './app-panel-registry.ts'
const props = withDefaults(defineProps<{ flowId?: string }>(), { flowId: 'alpha-main-flow' })
const flow = useVueFlow(props.flowId)
// 节点索引建一次给所有面板读：各面板自己 `nodes.find()` 是 O(N²)，见 node-index.ts
const nodeIndex = computed<Map<string, unknown>>(() => {
  const m = new Map<string, unknown>()
  for (const n of (flow.nodes.value || []) as Array<{ id?: unknown }>) {
    const id = String(n?.id ?? '')
    if (id) m.set(id, n)
  }
  return m
})
provide(NODE_INDEX_KEY, nodeIndex)
const ui = useUiStore()

/** dockview API 窄接口（规避 dockview-vue ↔ dockview-core 类实例/结构类型的边界摩擦） */
interface DockApiLike {
  addPanel(options: Record<string, unknown>): unknown
  removePanel(panel: unknown): void
  panels: Array<{ id: string; title?: string; api?: { setTitle(t: string): void; setActive?(): void } }>
  toJSON(): unknown
  fromJSON(data: unknown, options?: unknown): void
  clear(): void
  updateOptions(options: Record<string, unknown>): void
  layout?(width: number, height: number, force?: boolean): void
  onDidLayoutChange(cb: () => void): { dispose: () => void }
  onDidRemovePanel(cb: (panel: { id: string }) => void): { dispose: () => void }
}

/** 编辑中（edit+app）= 可调整布局 + 暂存区可见; 使用中 = 锁定拖拽（dockview disableDnd） */
const editable = computed(() => ui.mode === 'edit' && ui.subState === 'app')

/* dockview 的 sash 是它自己创建的 DOM —— 我们给它们补上「这里能拖」的说明与 separator 语义；只改属性，不碰几何；布局变化后补一次（新分栏出来的 sash 不在首次列表里）；为什么需要：4px 透明条上只有 `cursor: ew-resize`，用户看不出能拖（2026-10-27 用户点名） */
let sashLabelRaf = 0
function labelSashes(): void {
  if (typeof document === 'undefined') return
  const root = document.querySelector('.app-dock')
  if (!root) return
  for (const el of root.querySelectorAll<HTMLElement>('.dv-sash')) {
    // 只看**直接装着它**的 split-view：dockview 的 split 会套娃，`closest('.dv-horizontal')`
    const split = el.parentElement?.parentElement
    const vertical = !!split?.classList.contains('dv-horizontal')
    const text = vertical ? '拖动调整左右宽度' : '拖动调整上下高度'
    if (el.getAttribute('title') !== text) el.setAttribute('title', text)
    if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text)
    if (!el.hasAttribute('role')) el.setAttribute('role', 'separator')
    const orient = vertical ? 'vertical' : 'horizontal'
    if (el.getAttribute('aria-orientation') !== orient) el.setAttribute('aria-orientation', orient)
  }
}
function scheduleSashLabels(): void {
  if (typeof requestAnimationFrame !== 'function') { labelSashes(); return }
  if (sashLabelRaf) return
  sashLabelRaf = requestAnimationFrame(() => { sashLabelRaf = 0; labelSashes() })
}

// ── dock 主题跟随命名皮肤 (nodes-66 样式重设计) ──────────────────────────────；data-theme 是唯一真相源; 亮调 id 清单与 styles/alpha-design-tokens.css 的浅色覆盖块；一一对应 —— **未知/缺省 id 一律按暗调处理** (:root 暗 token 是默认档)；两套的 --dv-* 颜色都已被 app-dock-theme.css 覆写成 --an-* token；这里切类只为 color-scheme 等基线正确
const LIGHT_THEME_IDS = new Set(['light', 'paper', 'warm-paper', 'new-warm-paper', 'high-contrast', 'grass-aroma', 'contemplation', 'absolutely', 'delve', 'deep-think', 'coral'])
const themeId = ref(document.documentElement.getAttribute('data-theme') || '')
let themeAttrObs: MutationObserver | null = null
const dockTheme = computed(() => (LIGHT_THEME_IDS.has(themeId.value) ? themeLight : themeDark))

// ── 应用板块参与者（口径: 未隐藏节点; 有 usage.block = 有界面内容） ────────────
type Zone = AppPanelZone
interface Participant {
  id: string
  type: string
  zone: Zone
  title: string
  y: number
  /** 期望高度 = 编排几何 h（缺省时回退能力包 usage.layout.height 声明）—— 首建纵向分栏加权用 */
  h: number
  hasBoard: boolean
}
/* 声明口径的栏归属（能力包 usage.layout.zone），**不含记录、不含画布几何、不含宿主类型名**；必须与 resolveZone 同源：否则无记录的页种不出归属；⚠️ 这里曾挂着 `sidebar-left/sidebar-right/chat-input/nav-item` 四条按类型名的硬编码兜底；（宪法 §2.1 禁「节点专属判断留在宿主」）。2026-09-26 装载期实测四个包的；zoneAreaOfType 已各自返回 left/right/bottom（nav-item 无包 = 死分支），故全部删除 */
function declaredZoneOfType(type: string, blockType: string): Zone {
  // 判据本体是纯函数（测的就是它）：节点自己声明优先，其次包积木目录 zone，都没有才 center
  return declaredZoneForNode(blockType, zoneAreaOfType(type))
}
/* 栏归属优先级（2026-11-29 第二版：默认摆放三栏均衡，见 core-zone-balance.ts 头注）：① **记录**（zone-record 侧车，用户拖过就冻结）；② 能力包声明 usage.layout.zone（left/right/bottom 是业务语义）；③ 画布上明确偏到外侧的，认编排意图；④ 其余**不再一律判中栏** —— 按固定样式均衡分到左/中/右（数量差 ≤ 1）；旧版第 ③ 档是「中心 x 落在 0.4/0.6 分界」，而编排图本来就摆在画布中部 ⇒ 全判 center；⇒ 用户报的「进入应用状态全堆中间」。画布坐标是编排图的真相，不是应用页的真相 */
/* 能力注册表定盘旗 + 修订号（响应式）：注册表不是响应式数据源，外置档注册晚于挂载、面板 ⟳ 重注册都会让 hasBoard 缓存过期 —— 轮询比对修订号，变了就翻转 refs 让 allNodes 失效重算；定盘且修订号连续两拍稳定即停表 */
const capsReady = ref(boardCapabilitiesReady())
const capsRev = ref(capabilityRegistryRev())
{
  let stableTicks = 0
  const capsTimer = window.setInterval(() => {
    const ready = boardCapabilitiesReady()
    const rev = capabilityRegistryRev()
    if (ready !== capsReady.value || rev !== capsRev.value) { capsReady.value = ready; capsRev.value = rev; stableTicks = 0 }
    else if (ready) stableTicks++
    if (ready && stableTicks >= 2) window.clearInterval(capsTimer)
  }, 300)
  onBeforeUnmount(() => window.clearInterval(capsTimer))
}
/* 全部可见节点（编排图真源 = VueFlow store；应用态只读 data/type，绝不写几何）；标题/是否有界面统一走 node-content 的共享口径 —— 与节点态画布节点逐字一致 */
const allNodes = computed<Participant[]>(() => {
  void capsReady.value
  void capsRev.value
  const hostW = hostViewport().width
  // 栏归属侧车整轮读一次（每节点一次 readZoneRecord 会把 O(1) 变成 O(n²)）；旧规则（无版本号 / 版本落后）产出的「全 center」记录不采信，否则均衡分配被它压死
  const zoneRec = isLayoutVersionCurrent(ui.appLayout) ? readZoneRecord(ui.appLayout) : {}
  const rows: Array<{ id: string; type: string; blockType: string; rect: { x: number; y: number; w: number; h: number }; title: string; hasBoard: boolean; h: number }> = []
  for (const n of ((flow.nodes.value || []) as any[])) {
    if (!n || n.hidden) continue
    const d = n.data || {}
    const id = String(n.id)
    const type = String(n.type || '')
    const rect = {
      x: Number(n.position?.x) || 0,
      y: Number(n.position?.y) || 0,
      w: Number(d.width) || Number(n.dimensions?.width) || 240,
      h: Number(d.height) || Number(n.dimensions?.height) || 160,
    }
    const blockType = nodeBlockType({ id, type, data: d })
    rows.push({
      id,
      type,
      blockType,
      rect,
      title: resolveNodeTitle({ id, type, data: d }) || getAppPanel(blockType)?.title || '',
      hasBoard: !!blockType,
      h: rect.h || Number(layoutOf(type).height) || 160,
    })
  }
  const { zones } = assignBalancedZones(
    rows.map((r) => ({
      id: r.id,
      recorded: zoneRec[`panel:${r.id}`] ?? null,
      declared: declaredZoneOfType(r.type, r.blockType),
      x: r.rect.x,
      y: r.rect.y,
      w: r.rect.w,
    })),
    { viewportW: hostW },
  )
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    zone: (zones.get(r.id) || 'center') as Zone,
    title: r.title,
    y: r.rect.y,
    h: r.h,
    hasBoard: r.hasBoard,
  }))
})

/** 未初始化时的默认暂存集合 = 无界面内容的编排型节点（它们本来就不该出现在成品界面里） */
const defaultStashIds = computed(() => allNodes.value.filter((p) => !p.hasBoard).map((p) => p.id))
/** 生效的隐藏集合: 已初始化 → 用户集合; 未初始化 → 默认集合 */
const hiddenSet = computed(() => new Set<string>(ui.stashedNodes === null ? defaultStashIds.value : ui.stashedNodes))
/** dock 参与者 = 未隐藏节点 */
const participants = computed<Participant[]>(() => allNodes.value.filter((p) => !hiddenSet.value.has(p.id)))
/** 暂存区条目（编辑态底部 Dock; 使用态仅用于锁定渲染，不出现）。icon = 画布节点头同一解析链的图标 key */
const stashItems = computed(() => allNodes.value.filter((p) => hiddenSet.value.has(p.id)).map((p) => ({ id: p.id, type: p.type, title: p.title, icon: resolveNodeIcon(p.type, p.title) })))

/* 顶栏整列收起（会话级视图开关, ui.appZonesCollapsed）—— 现行模型（2026-09-26 收口）:；- **栏 = 渲染几何切面**（panelSlices: 贴住容器左/右边界的组集合; 两头都贴边 = 满宽单列 → 中栏）；三栏是固定规范, 钮只管自己那一侧; bottom 并入中栏, 不受钮控制；- 收起/展开 = 从**静息快照** restSnap（进入收起那一刻的全量树 + 切面; 快照含占位 —— 见 rail 区块边界口径）推导目标树:；「快照 减去 被收起切面的面板」→ fromJSON 一次成型 → **reconcile 补挂**收起期间的差量；（刚拖回/拖走的板块）—— 快照只当裁剪基准用, 不当真相用。展开 = 同一基准不再裁剪；- ⚠️ 收起后剩余列整体平移（实测中栏贴到 x=0）⇒「谁属于被摘那一栏」只能查**快照切面**；现算几何会把用户刚拖回的板块判成收起侧并吞掉（见 reconcile.hiddenByCollapse）；- ⚠️ 不用 dockview 组级 setVisible: 其释放空间按剩余视图**等比再分**（收左栏右栏；跟着变宽）且多轮摘挂后 splitview 尺寸缓存实测错乱; —— 同一个「等比再分」症状在；fromJSON 这条路上是真实存在的，由 absorbFreedColumnSizes 治（被摘列宽**先转给存活列**再剪枝 ⇒ sizes 和恰 = 容器宽 ⇒ 归一化系数 = 1）；- 收起期间抑制布局持久化（schedulePersist）, ui.appLayout 始终保持全量静息口径；历史（别再回退）: 按「列层子树」摘栏会漏掉分布在不同嵌套深度的行（用户: 中栏分上下两行时；下面那行被忽略）; 按「声明 zone 投票」定栏会随视口宽度改判（漂栏四报的共同根） */

/** 列内 zone 票计数（左/右/其他=中栏类或未声明/幽灵 tab） */
function columnVotes(col: any, zoneByPanel: Map<string, Zone>): { left: number; right: number; other: number } {
  const v = { left: 0, right: 0, other: 0 }
  for (const id of leafIdsOf(col)) {
    const z = zoneByPanel.get(id)
    if (z === 'left') v.left++
    else if (z === 'right') v.right++
    else v.other++
  }
  return v
}
/* 票型 → 归属。中栏票占优或无侧票 → 'mid'（不受控）；⚠️ 左右**并列 → 'mid'**（用户四报 2026-09-21「收起左栏把右栏也收走了」:；右栏里混入 1 个左 zone tab + 1 个右 tab 时旧判 `left >= right` 投 left；左钮把整条右栏原子摘除; 并列属主不清, 两侧钮都不得整栏摘, 由 applyCollapse；的「对侧票保护」做逐面板裁剪） */
function sideOfVotes(v: { left: number; right: number; other: number }): 'left' | 'right' | 'mid' {
  const side = Math.max(v.left, v.right)
  if (!side || side < v.other) return 'mid'
  if (v.left === v.right) return 'mid'
  return v.left > v.right ? 'left' : 'right'
}
function columnSide(col: any, zoneByPanel: Map<string, Zone>): 'left' | 'right' | 'mid' {
  return sideOfVotes(columnVotes(col, zoneByPanel))
}

/** 列层 = unwrap 单子链后的多列分支; null = 无「列」概念的退化形态（全并单组）
 *  ↑ 实现已提升至 workflow-engine/app-layout/fill-layout.ts（与 zone-record 共用） */

/* 面板当前归属哪一栏；⚠️ 收起态下必须先用**静息快照的切面**：左栏被摘后剩余列会整体平移；此时按活树几何会把「原中栏」重新贴成左栏 → 凭空冒出一条中栏占位、；且用户此时拖放的板块会落到错误的逻辑栏；不在快照里的（新拖入的板块）才用活树几何；再回落记录 → 声明 */
function zoneOfPanelKey(pid: string, slices?: Map<string, RailZone>): RailZone {
  if (restSnap && (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right)) {
    const frozen = restSnap.slices.get(pid)
    if (frozen) return frozen
  }
  const geo = (slices ?? panelSlices()).get(pid)
  if (geo) return geo
  const z = readZoneRecord(ui.appLayout)[pid] ?? participants.value.find((x) => panelId(x.id) === pid)?.zone
  return z === 'right' ? 'right' : z === 'left' ? 'left' : 'center'
}

/* 收起/展开 = **逐面板摘挂**（dockview 唯一可靠的原语路径）；⚠️ 为什么不再走整树 fromJSON（三轮复发的终点）：dockview 8.3.1 的反序列化按它自己的；分组重建规则处理我们拼出来的列层，实测会把相邻列**合并成一个组**（8 个面板进同一个；views 数组），于是「收起左栏」后所有内容挤进一栏 —— 用户三轮报的都是这个；而 addPanel/removePanel 是本文件里被反复验证可用的那条路（暂存区拖放回就走它）；列归属一律问 zone-record（记录 → 活树 → 声明几何），不再对嵌套子树投票 */
/* 摘挂后延后复核一次占位：dockview 把 addPanel 的面板登记进 api.panels 可能晚一个 tick；此时 ensureRails 会误判「本栏仍空」而留下一条多余占位（实测聊天页展开左栏后多出一条；__rail_left）。复核幂等：占位生死按当时的真实归属重算 */
let railsCheckTimer: number | null = null
function scheduleRailsCheck(): void {
  if (railsCheckTimer != null) window.clearTimeout(railsCheckTimer)
  railsCheckTimer = window.setTimeout(() => {
    railsCheckTimer = null
    applyCompactColumns()
    ensureRails()
  }, 400)
}

/* 面板 → 几何切面（左/中/右）；⚠️ 为什么必须按渲染几何、不能按树结构：dockview 的「列」是**二维网格；（branch 的方向按深度交替横竖），实测聊天页左切面有 3 个组、分别位于；树深 1/2/4 —— 按「列层子树」摘取必然漏掉不在同一棵子树里的那些行；（用户原话：中栏分上下两行时，下面那行被忽略）；「整栏 Y 轴」的唯一正确定义 = 贴住容器左/右边界的组集合 */
/* M4-c：同一轮对账里 zoneOfPanelKey 会对每个板块调用 panelSlices()，
 * 每次全量 getBoundingClientRect 强迫同步布局。几何在「树变更 / 视口变更」之间不变，
 * 故按轮缓存一份切面；treeOp、ResizeObserver、窗口 resize 使缓存失效。 */
let panelSlicesCache: Map<string, RailZone> | null = null
function invalidatePanelSlices(): void { panelSlicesCache = null }
function panelSlices(): Map<string, RailZone> {
  if (panelSlicesCache) return panelSlicesCache
  const m = new Map<string, RailZone>()
  const api = apiRef.value
  const host = rootEl.value?.getBoundingClientRect()
  if (!api || !host) return m
  for (const p of api.panels as any[]) {
    if (!p || isRailId(String(p.id))) continue
    const el: HTMLElement | undefined = p.group?._element || p.group?.element
    const r = el?.getBoundingClientRect?.()
    if (!r) continue
    const zone = dockZoneFromRects(host, r)
    if (zone) m.set(String(p.id), zone)
  }
  panelSlicesCache = m
  return m
}

/** 收起/展开的唯一真相：静息全量树 + 静息切面 + 当前收起侧 → 目标树 */
interface RestSnapshot { json: any; slices: Map<string, RailZone> }
let restSnap: RestSnapshot | null = null

/* 把「将被整列摘掉」的列宽转给紧邻存活列 —— **收起一侧不得改变其他列的宽度；（用户 2026-10-28：尺寸定了，一边收缩不影响另一边）；原理：drop 列摘除后分支 sizes 和 ≠ 容器宽，dockview fromJSON 会按比例归一化 ⇒；每一列都被等比拉伸（实测收左栏右栏 80→98）。让中栏（紧邻存活列）**吸收**释放的；宽度后，sizes 和恰 = 容器宽，归一化系数 = 1，其余列逐像素不动。展开回静息树；（原尺寸）不受影响 —— 收起态的吸收只活在折叠期间；⚠ 只处理两端列（收起只会发生在 left/right）；中间列全灭不在收起语义内，不兜底 */
function absorbFreedColumnSizes(root: any, drop: Set<string>): void {
  if (!root || root.type !== 'branch' || !Array.isArray(root.data)) return
  const kids = root.data
  const dying = kids.map((c: any) => {
    const ids = treePanelIds(c)
    return ids.length > 0 && ids.every((id: string) => drop.has(id))
  })
  if (!dying.some(Boolean) || dying.every(Boolean)) return
  const firstAlive = dying.indexOf(false)
  const lastAlive = dying.lastIndexOf(false)
  kids.forEach((c: any, i: number) => {
    if (!dying[i]) return
    const size = Number(c?.size) || 0
    if (!size) return
    // 端列全灭：左端(0) → 给第一个存活列；右端(last) → 给最后一个存活列
    const target = i < firstAlive ? kids[firstAlive] : kids[lastAlive]
    if (!target) return
    target.size = (Number(target.size) || 0) + size
  })
}

/* 目标树 = 静息树 减去「被收起切面」再减去 extraDrop（展开时收回的拖放板, 见 applyCollapse）；⚠️ 被收起侧的**占位**也要从目标树摘掉（静息快照现在含占位——见 applyCollapse 抓取处）：json 手术一次到位，展开才能 fromJSON 逐字节回静息几何（2026-10-28 用户「收起再展开跳位」） */
function buildTreeFor(collapsed: { left: boolean; right: boolean }, extraDrop?: Iterable<string>): any | null {
  if (!restSnap) return null
  const drop = new Set<string>()
  for (const [pid, zone] of restSnap.slices) {
    if ((zone === 'left' && collapsed.left) || (zone === 'right' && collapsed.right)) drop.add(pid)
  }
  for (const pid of extraDrop || []) drop.add(pid)
  if (collapsed.left) drop.add(railPanelId('left'))
  if (collapsed.right) drop.add(railPanelId('right'))
  const json = JSON.parse(JSON.stringify(restSnap.json))
  if (drop.size) {
    // 剪枝**前**先转移被收起列的宽度（剪枝后列就没了，尺寸无从读起）
    absorbFreedColumnSizes(json.grid?.root, drop)
    const root = stripPanels(json.grid?.root, drop)
    /* ⚠️ 面板**定义**必须与 root 一并删掉：dockview fromJSON 按 `panels` 映射表把面板灌进；同 id 的既有组（实测: 只改 root.views 的话，展开时那块被拖走的板仍回到原组；收起期间的落栏意图被静默回退） */
    if (json.panels) for (const pid of drop) delete json.panels[pid]
    // 「全被摘光」按**真板块**算（占位在快照里了，别把骨架当成还有内容）
    if (!root || !treePanelIds(root).filter((id) => !isRailId(id)).length) return null // 全被摘光 → 交给占位骨架分支
    json.grid.root = root
  }
  return json
}

/* 收起/展开 = **整栏（Y 轴全高）摘挂**，用户定规格：· 一个钮管该侧整列，无论栏内有多少行/多少 tab；· 展开必然回到收起前的形态（目标树始终由同一份静息快照推导，不做增量手术）；快照只在「从展开进入收起」的那一次抓取，避免把中间态当静息态 */
function applyCollapse(collapsed: { left: boolean; right: boolean }): void {
  const api = apiRef.value
  if (!api) return
  try {
    const anyHidden = collapsed.left || collapsed.right
    if (anyHidden && !restSnap) {
      invalidatePanelSlices()
      const slices = panelSlices()
      /* ⚠️ 没有真板块 ⇒ 算不出几何切面 ⇒ 静息快照建不起来；这一档（工作区只有占位骨架 —— 空工作区的默认形态）里，**摘栏实际是；ensureRails 干的**：它按 `collapsed` 把该侧的占位 removePanel 掉；快照缺失的代价在**展开**那一步爆：见下面 no-op 分支的注释 */
      if (!slices.size) { syncLayout(); return }
      /* 快照**含占位**（2026-10-28 用户「收起再展开，板块跳到别的位置」的根治）：旧口径先 stripRailsFromJson 再快照 —— 占位一剥，分支尺寸和就被破坏，展开时；dockview 反序列化按比例归一化、ensureRails 又注入一遍占位再分宽 ⇒ 两轮重排；展开永远回不到收起前的列宽（实测 380→502 / 960→1270）。占位只进这份**瞬态内存；快照，持久化口径（schedulePersist 的 stripRailsFromJson / appLayout 永不含占位）；不变 —— 边界口径注释见 rail 区块 */
      restSnap = { json: api.toJSON(), slices }
    }
    /* 「展开」却没有静息快照 —— 两条来路，处置**不同**：① 工作流切换把收起态作废（appLayout watcher 先清了快照、再关掉收起标记，本 watcher 才被排到）：目标树就是刚灌进来的全量布局，别再手术；② **工作区只有占位骨架、没有真板块**（panelSlices 只统计真板块、跳过占位）：收起那一步压根；没建快照（见上），摘栏是 ensureRails 干的。⚠ 这里原先直接 return ⇒ 展开分支整段 no-op；⇒ **ensureRails 永远不被调用** ⇒ 那侧占位补不回来 ⇒ 标志位与按钮文案都回到「展开」而；dock 停在收起态 = **「收起来了再也打不开」**（右栏实测复现，左栏同因）；修法：展开一律补一次占位对账 —— 补不补由 collapsed 决定，位置也对；（left→最左 / center→左之后 / right→最右，见 injectRailsIntoJson） */
    if (!anyHidden && !restSnap) { ensureRails(); return }
    /* 收起期间的拖放: 静息树里它仍坐在旧栏 → **从目标树里就把它摘掉**, 交给下面的 reconcile；按落栏意图重挂。⚠️ 不能「回灌后再 removePanel 重挂」: 实测同一 tick 内 api.panels；尚未反映移除, reconcile 误判它仍在原位 → 随后 tryRestore 把静息树整份灌回, 拖放被回退 */
    const rescued: Array<[string, Zone]> = anyHidden ? [] : [...droppedWhileCollapsed]
    if (rescued.length) {
      droppedWhileCollapsed.clear()
      // pendingPlace 与 droppedWhileCollapsed 同口径: **节点 id** 作键（树里的 views 才是 panel id）
      for (const [nid, zone] of rescued) pendingPlace.set(nid, zone)
    }
    const target = buildTreeFor(collapsed, rescued.map(([nid]) => panelId(nid)))
    if (!target) {
      // 收起后一个真板块都不剩 → 清空 = 收起态正确视觉
      collapsedEmptyIds = new Set(participants.value.map((p) => p.id))
      treeOp(() => emptyDock(api)); syncTitles(); ensureRails(); return
    }
    collapsedEmptyIds = null
    treeOp(() => api.fromJSON(target))
    /* 展开**回灌后对账: 补挂静息树里没有的板（收起期间拖回的）与被上面摘掉待重挂的板；⚠️ 收起方向不得在这里补挂: 被摘面板此刻仍是参与者，一并 reconcile 等于把刚摘掉的；整栏挂回去 → 钮看似失效（四轮复发的形态） */
    if (!anyHidden) reconcile()
    syncTitles()
    ensureRails()
    if (!anyHidden) {
      restSnap = null
      schedulePersist()
      // 窄屏展开侧栏：按单栏比例立即分配列宽（不等 400ms 复核）
      applyCompactColumns()
    }
    scheduleRailsCheck()
  } catch (e) {
    logger.warn('AppDock', '整栏摘挂失败:', e)
    syncLayout()
  }
}

/** 收集子树内全部**面板 id** —— 实现已提升至 fill-layout.ts（与 zone-record 共用一份） */

// ── dockview 装配 ────────────────────────────────────────────────────────────
const components: Record<string, any> = {
  [APP_PANEL_COMPONENTS.board]: DockNodePanel,
  [APP_PANEL_COMPONENTS.rail]: RailPanel,
  [EVOX_SHELL_PANEL_COMPONENT]: EvoxShellPanel,
}
/** dockview-vue 的回落到它：没有显式 tabComponent 的面板（含旧布局快照反序列化出来的）一律走这一枚 */
const dockDefaultTab: any = DockNodeTab
const apiRef = ref<DockApiLike | null>(null)
const dockReady = ref(false)
const rootEl = ref<HTMLElement | null>(null)
const stashRef = ref<any>(null)
/* M4-c 呈现层：一轮布局对账会调 hostViewport() 数十次；直读 clientWidth/clientHeight
 * 会强迫 Chromium 同步重排（149 气泡真机 CPU profile 实测占全图运行 ~34%）。
 * 尺寸改由 ResizeObserver 推送进缓存，热路径只读缓存；冷启动 mount 时补一次 prime()。 */
const viewportCache = createHostViewportCache(
  () => ({ width: rootEl.value?.clientWidth || 0, height: rootEl.value?.clientHeight || 0 }),
  () => ({ width: window.innerWidth, height: window.innerHeight }),
)
function hostViewport(): { width: number; height: number } {
  return viewportCache.read()
}

// 快照住 ui-state 白名单键（盘上真相源 .aziya/settings/ui-state.json, LS 只是离线兜底；—— CLAUDE.md §2.4）, 单槽覆盖式。dock 树里面板 id = 节点 id, 跨工作流还原时暂存；名单按当前图过滤、树里多出的面板由 reconcile 摘除 —— 不会把别图节点塞进本图
const LAYOUT_SNAPSHOT_KEY = 'openaziya.app.layoutSnapshot.v1'
const toastBus = useToastStore()
// 水合先于 mount（main.ts await hydrateUiState）⇒ 声明处直读即已含盘上值
const hasLayoutSnapshot = ref(readLayoutSnapshot() !== null)

function readLayoutSnapshot(): { savedAt: number; tree: unknown; stash: unknown } | null {
  try {
    const raw = localStorage.getItem(LAYOUT_SNAPSHOT_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as { savedAt?: unknown; tree?: unknown; stash?: unknown }
    if (!p || typeof p !== 'object') return null
    const tree = p.tree as { grid?: unknown } | null
    if (!tree || typeof tree !== 'object' || typeof tree.grid !== 'object') return null
    return { savedAt: Number(p.savedAt) || 0, tree, stash: p.stash }
  } catch (e) {
    logger.warn('AppDock', '布局快照读取失败（当作未保存）:', e)
    return null
  }
}
/* 挂载门 (PM 九次驳回「element is not mounted」加固): DockviewVue 的 onMounted 会断言；自身 DOM ref 已挂载 —— 宿主容器未落地 / 同 tick 内被 v-if 切换时会抛错并整页白屏；这里等本组件 onMounted + nextTick（宿主已在文档中）后再放行 DockviewVue 渲染 */
const dockMountable = ref(false)

/* F-P0-01：后端连接状态（原应用态顶部横幅；2026-11-09 用户裁定「撤掉横幅，只写日志」）；四态 checking / online / suspect / offline —— 状态机照旧：启动瞬间后端可能还在起；首次探测失败先挂 suspect 快速复探一轮（真断了 ~2 秒落 offline，抖动自愈）；只是读数不再上屏：落 offline 往统一日志记一条 error、恢复连上记一条 success；（日志跨窗持久化走主进程 logCenter，后端刚不可达的那一会儿也照写），suspect 抖动不落账；撤横幅的代价（用户已接受）：日志窗没开时看不到断连提示；「重试」按钮随之消失 ——；靠 4s 自动复探 + 恢复时广播 `openaziya:backend-online` 让在线面板自己重拉补数据 */
const backendState = ref<'checking' | 'online' | 'suspect' | 'offline'>('checking')
const backendKind = ref<'ok' | 'unreachable' | 'wrong-door'>('ok')
const backendDetail = ref('')
const backendAddr = backendBase()
let backendTimer: number | null = null
let backendFailures = 0
// 主进程判定后端重拉失败后推送（backend:state）：持续横幅，直到后端恢复；与运行态断连不同 —— 只在本进程重拉用尽时出现
const backendDownBanner = ref<{ reason: string } | null>(null)
let backendStateDispose: (() => void) | null = null
function onBackendStatePayload(payload: { state: 'up' | 'down'; reason?: string }) {
  if (payload.state === 'down' && payload.reason) backendDownBanner.value = { reason: payload.reason }
  else backendDownBanner.value = null
}
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))
/** 断连日志行：与冷启动列表同一句式（backend-offline.ts 是唯一文案源）；端口被占用才换具体说明 */
function offlineLogLine(): string {
  return backendKind.value === 'wrong-door' && backendDetail.value
    ? `后端端口被占用 —— ${backendDetail.value}`
    : backendOfflineSentence('runtime-panel')
}
/** 落回在线：清失败计数；恢复时只记日志，不广播全局重拉（避免在途请求/CDP 上下文被中断） */
function markOnline() {
  const wasOffline = backendState.value === 'offline'
  backendFailures = 0
  backendKind.value = 'ok'
  backendDetail.value = ''
  backendState.value = 'online'
  if (wasOffline) logNotice('success', `后端已恢复连接（${backendAddr}）`)
}
async function checkBackend() {
  const wasOffline = backendState.value === 'offline'
  const r = await probeBackend()
  if (r.ok) {
    markOnline()
    scheduleBackendProbe()
    return
  }
  backendFailures += 1
  backendState.value = 'suspect'
  backendKind.value = r.kind
  backendDetail.value = r.detail
  await sleep(900)
  const r2 = await probeBackend(2500)
  if (r2.ok) {
    markOnline()
    scheduleBackendProbe()
    return
  }
  backendFailures += 1
  backendKind.value = r2.kind
  backendDetail.value = r2.detail || r.detail
  // 落 offline 只在「这一轮首次升级」时记一条日志；此后每 4s 复探仍失败不再重复记账
  if (backendFailures >= 4 && !wasOffline) {
    backendState.value = 'offline'
    logNotice('error', offlineLogLine())
  }
  scheduleBackendProbe()
}
function scheduleBackendProbe() {
  if (backendTimer != null) window.clearTimeout(backendTimer)
  // 在线 5s（健康端点很轻，复验要求断线别让人干等半分钟）；疑似/离线 4s。
  const delay = backendState.value === 'online' ? 5000 : 4000
  backendTimer = window.setTimeout(() => { backendTimer = null; void checkBackend() }, delay)
}
/** 浏览器报断网 / 切回前台时立刻探，不等轮次 */
function probeNow(): void {
  if (backendTimer != null) { window.clearTimeout(backendTimer); backendTimer = null }
  void checkBackend()
}
function onVisibilityProbe(): void {
  if (document.visibilityState === 'visible') probeNow()
}

let layoutMeasurePending = false
let layoutMeasureTimer: number | null = null
let dockResizeObserver: ResizeObserver | null = null

onMounted(async () => {
  await nextTick()
  dockMountable.value = true
  viewportCache.prime()
  if (rootEl.value && typeof ResizeObserver === 'function') {
    dockResizeObserver = new ResizeObserver((entries) => {
      if (!rootEl.value) return
      const box = entries[0]?.contentRect
      viewportCache.observe(box?.width || 0, box?.height || 0)
      invalidatePanelSlices()
      if (layoutMeasurePending && hasDockMeasurements()) {
        if (layoutMeasureTimer != null) window.clearTimeout(layoutMeasureTimer)
        layoutMeasureTimer = window.setTimeout(() => {
          layoutMeasureTimer = null
          if (!rootEl.value) return
          layoutMeasurePending = false
          if (dockReady.value) syncLayout()
        }, 0)
      } else {
        onViewportResize()
      }
    })
    dockResizeObserver.observe(rootEl.value)
  }
  void checkBackend()
  // 编辑态首次进入时把"默认暂存集合"落成用户集合（此后由拖拽维护）
  initStashIfNeeded()
  document.addEventListener('pointerdown', onDocPointerDown, true)
  // 复验 F-P0-01：断网 / 切回前台这两件事浏览器自己知道，别等下一条 10s 轮次
  window.addEventListener('offline', probeNow)
  document.addEventListener('visibilitychange', onVisibilityProbe)
  window.addEventListener('resize', onViewportResize)
  backendStateDispose = (window as unknown as { electron?: { onBackendState?: (cb: (p: { state: 'up' | 'down'; reason?: string }) => void) => (() => void) | undefined } }).electron?.onBackendState?.(onBackendStatePayload) ?? null
  // 群聊 × 聊天融合: 左栏选定会话/群频道 → 承载面 tab 切到前台 (见 activateNodePanel)
  window.addEventListener('openaziya:dock-activate-node', onDockActivateRequest)
  themeAttrObs = new MutationObserver(() => {
    themeId.value = document.documentElement.getAttribute('data-theme') || ''
  })
  themeAttrObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  registerShellAppAutomationHost({
    moveBlock: (input) => appMoveBlock(input.nodeId, input.zone),
    resizeColumn: (input) => appResizeColumn(input.column, input.width),
    resizePanel: (input) => appResizePanel(input),
    resetLayout: () => appResetLayout(),
    setStatusStrip: (input) => applyStatusStrip(input),
  })
})
let layoutDispos: { dispose: () => void } | null = null
let panelCloseDispos: { dispose: () => void } | null = null
let persistTimer: number | null = null
let lastPersistedJson = ''
/** 上次已应用的栏归属侧车签名（占位自愈判定用，见 ui.appLayout watcher） */
let lastAppliedZoneSig = ''
/* 当前树是跨尺寸恢复/窄屏重排的派生视图。它不能覆盖 canonical ui.appLayout；只有用户随后拖动、改页签或增删板块、使树签名变化时，才重新落账 */
let viewportReflow = false
let lastReflowJson = ''

function currentLayoutSignature(api: DockApiLike): string {
  try { return JSON.stringify(stripRailsFromJson(api.toJSON())) } catch { return '' }
}
function refreshViewportReflowSignature(): void {
  lastReflowJson = viewportReflow && apiRef.value ? currentLayoutSignature(apiRef.value) : ''
}
function isUnchangedViewportReflow(api: DockApiLike): boolean {
  return viewportReflow && !!lastReflowJson && currentLayoutSignature(api) === lastReflowJson
}
function canPersistCurrentLayout(): boolean {
  const root = rootEl.value
  if (!root || !viewportCache.hasMeasurement()) return false
  const style = getComputedStyle(root)
  const size = viewportCache.read()
  return canPersistDockLayout(size.width, size.height, style.display, style.visibility)
}
function hasDockMeasurements(): boolean {
  return !!(rootEl.value && viewportCache.hasMeasurement())
}

const panelId = (nodeId: string) => `panel:${nodeId}`
const nodeIdOfPanel = (pid: string) => (pid.startsWith('panel:') ? pid.slice(6) : '')
const basePanel = (p: Participant) => ({
  id: panelId(p.id),
  component: APP_PANEL_COMPONENTS.board,
  title: p.title,
  params: { nodeId: p.id },
  // 钉底栏（输入栏）向 dockview 立一条「不许拖到内容自然高以下」的下限；病因是实测量出来的：面板能被拖/被反序列化成 62px，而输入栏内容需要 ~136px；`.dock-node-panel{overflow:hidden}` 于是把整条工具行（＋ / 权限 / 模型 / 上下文 / **发送**）；裁到不可点 —— 用户看到的就是「输入栏里的功能被遮挡没法使用」；取能力包 usage.layout.height 的**声明值**（chat-input=150，其 index.ts 注释写明它是；「内容自然最小高下限」），而不是 p.h —— p.h 是画布几何高，用户缩小过画布节点时它比声明还小；拿它当下限等于用病灶当尺子
  ...(p.zone === 'bottom' ? { minimumHeight: Number(layoutOf(p.type).height) || 0 } : {}),
})

/* 板块前置（群聊 × 聊天融合 2026-09-24）: 同一 tab 组里可能并排着「Agent 对话」与；「群聊消息」两块承载面 —— 左栏选定会话/群频道只换了真相源，不换面就等于"点了没反应"；生产入口 = window 事件 openaziya:dock-activate-node (detail.nodeId)，由板块薄壳派发；（板块不持有 dock 引用，dock 也不认识业务语义，事件是这条链上唯一接缝） */
function activateNodePanel(nodeId: string) {
  const api = apiRef.value
  if (!api || !nodeId) return
  const pid = panelId(nodeId)
  const panel = (api.panels || []).find((p) => String(p?.id) === pid) as any
  try { panel?.api?.setActive?.() } catch (e) { logger.warn('AppDock', '板块前置失败:', nodeId, e) }
}
function onDockActivateRequest(e: Event) {
  activateNodePanel(String((e as CustomEvent).detail?.nodeId || ''))
}

// 「整页纯白 + 拖入全变中栏」的根治: 空栏用**真实 dockview 面板**（RailPanel）占住；左/中/右列位 —— 拖入某栏的板块替换该栏占位（列宽即栏范围）, 空栏保持虚线提示可见；边界口径: 占位**不进持久化**（schedulePersist 先 stripRailsFromJson, appLayout 永不含占位）；展开被 dockview 归一化 + ensureRails 注入两轮重排 ⇒ 收起再展开列宽跳变）—— 两口径不同, 别混；参与栏归属投票**（railZoneByPanel 把占位 id 记为对应 zone；顶栏钮对占位栏整列摘挂与真板块同机件）; 误关自愈（onDidRemovePanel 见占位被关 → ensureRails）
type RailZone = 'left' | 'center' | 'right'
const RAIL_ZONES: RailZone[] = [...APP_RAIL_ZONES]
const railPanelId = (z: RailZone) => panelId(`__rail_${z}`)
const railZoneOfPanelId = (id: string): RailZone | null => {
  for (const z of RAIL_ZONES) if (id === railPanelId(z)) return z
  return null
}
const isRailId = (id: string) => railZoneOfPanelId(id) !== null

/** 内部树手术（fromJSON/clear/removePanel）期间的 onDidRemovePanel 静默门 */
let treeOpDepth = 0
/* dockview-vue 会把关闭事件经 Vue 调度器**延迟**派发：同步 depth 计数拦不住「手术关闭」在后续同步挂载时补燃，
   面板被误读成用户 X → 逐个暂收（2026-12-09 reset 实测根因）。故 treeOp 记录手术前面板清单，事件按 id+时间窗二次抑制 */
let lastTreeOpEnd = 0
const lastOpPanelIds = new Set<string>()
function treeOp(fn: () => void): void {
  const before = apiRef.value ? apiRef.value.panels.map((p) => p.id) : []
  treeOpDepth++
  try { fn() } finally { treeOpDepth--; invalidatePanelSlices() }
  lastTreeOpEnd = Date.now()
  lastOpPanelIds.clear()
  for (const id of before) lastOpPanelIds.add(id)
}

/** 序列化树里剥离全部占位（返回新对象; 供持久化 / 静息快照口径） */
function stripRailsFromJson(json: any): any {
  if (!json?.grid?.root) return json
  const out = JSON.parse(JSON.stringify(json))
  const drop = (n: any): any => {
    if (n?.type === 'leaf') {
      const views: string[] = (Array.isArray(n.data?.views) ? n.data.views : []).filter((id: string) => !isRailId(id))
      if (!views.length) return null
      n.data.views = views
      if (n.data.activeView && !views.includes(n.data.activeView)) n.data.activeView = views[0]
      return n
    }
    if (n?.type === 'branch' && Array.isArray(n.data)) {
      n.data = n.data.map(drop).filter((c: any) => c != null)
      return n.data.length ? n : null
    }
    return n
  }
  out.grid.root = drop(out.grid.root) || { type: 'branch', data: [] }
  if (out.panels) for (const id of Object.keys(out.panels)) if (isRailId(id)) delete out.panels[id]
  return out
}

/** 投票口径的 panel→zone 表（真板块声明 zone + 占位按本栏 zone 计票） */
function railZoneByPanel(): Map<string, Zone> {
  const m = new Map<string, Zone>()
  // 与占位判定/摘挂同一口径（记录→活树→声明几何），不再单用 participants 的声明/几何票；否则「列宽保持」「落点高亮」「占位生死」三处会各说各话（用户截图：中栏占位跑到最左）
  const api = apiRef.value
  for (const p of api ? api.panels : []) {
    if (isRailId(p.id)) continue
    m.set(p.id, zoneOfPanelKey(p.id))
  }
  for (const z of RAIL_ZONES) m.set(railPanelId(z), z)
  return m
}

/** 树序面板 id（列归属参照; api.panels 顺序不保证视觉序） */
function orderedPanelIds(api: DockApiLike): string[] {
  const j = api.toJSON() as any
  const known = new Set(api.panels.map((p) => p.id))
  return leafIdsOf(j?.grid?.root).filter((id) => known.has(id))
}

function sideWidthPx(): number {
  const W = hostViewport().width
  return clampDockSideWidth(Math.max(140, Math.min(380, Math.round(W * 0.2))), W)
}

/* 列层宽度角色分配（原地改 json）: 含占位叶的侧栏列定 sideW, **含真实板块的侧栏列保；原宽**, 中（含中占位）分剩余。与摘挂同口径（columnSide 投票; 占位按其本栏 zone；计票）。⚠️ 真侧栏列不得刷成 sideW（E1 混排现场: 中栏被掏空补占位时, 右栏 454 被；压成 151 = 左钮越权改右栏宽, 违反「右钮只管右栏」不变量）。刚替位真板块的列；自然继承占位原 sideW 宽（替位=同列换叶）, 无需强制 */
function applyRailWidths(json: any): boolean {
  const layer = findColumnLayer(json.grid?.root)
  if (!layer) return false
  const zoneByPanel = railZoneByPanel()
  const cols: any[] = layer.data
  if (!cols.some((c) => leafIdsOf(c).some((id) => isRailId(id)))) return false
  const W = hostViewport().width
  const sideW = sideWidthPx()
  const midKids: any[] = []
  let sideTotal = 0
  for (const c of cols) {
    const s = columnSide(c, zoneByPanel)
    if (s === 'mid') { midKids.push(c); continue }
    // 保宽换算: dockview toJSON 里 size 是归一化比例(<1), 本函数全程 px 语义 → 比例×W
    const raw = Number(c.size) || 0
    const keep = leafIdsOf(c).some((id) => isRailId(id)) ? sideW : (raw >= 1 ? raw : raw * W)
    c.size = keep; sideTotal += keep
  }
  if (!midKids.length) return true
  const midOld = midKids.reduce((a: number, c) => a + (Number(c.size) || 0), 0) || midKids.length
  const remain = Math.max(W - sideTotal, 160 * midKids.length)
  for (const c of midKids) c.size = Math.max(160, (remain * (Number(c.size) || 0 || 1)) / midOld)
  return true
}

/** 占位列宽归一（只在有占位列存在时动宽度） */
function normalizeRailWidths(): void {
  const api = apiRef.value
  if (!api) return
  try {
    const json = api.toJSON() as any
    if (!applyRailWidths(json)) return
    treeOp(() => api.fromJSON(json))
    syncTitles()
  } catch (e) { logger.warn('AppDock', '占位列宽归一失败:', e) }
}

/** 收集树内已用组 id（dockview 要求 leaf.data.id 唯一且为字符串） */
function collectGroupIds(n: any, acc = new Set<string>()): Set<string> {
  if (!n || typeof n !== 'object') return acc
  if (n.type === 'leaf' && n.data?.id != null) acc.add(String(n.data.id))
  if (Array.isArray(n.data)) n.data.forEach((c: any) => collectGroupIds(c, acc))
  return acc
}

/* 占位栏挂载 = **纯 JSON 树手术**（七报取证: 经 dockview addPanel 的 'left/right' 正交化；插入会把相邻纵栈的列拽进新横分支 → 列结构被打乱, E1「右栏存活」假象即此）——；直接把占位叶 splice 进列数组 + panels 序列化, fromJSON 一次重建, 不碰 dockview 分裂机件 */
/* 纯树手术版（原地改传入 json, 不做 toJSON/fromJSON）—— 供「摘列 + 补占位」同一棵；树一次成型复用: 收起 fromJSON 后 dockview 会把幸存侧栏拉伸填满 (454→756), 事后；ensureRails 再插入只能读到被拉爆的宽 (E1 现场: 右栏 454→624, 中占位 132) */
function injectRailsIntoJson(json: any, missing: RailZone[]): boolean {
  const api = apiRef.value
  if (!api || !missing.length) return false
  json.panels = json.panels || {}
  json.grid = json.grid || {}
  // ⚠️ 空树后 dockview 根分支方向回落 VERTICAL（Gridview.clear/重建默认值, core:982 实测）；→ 三占位叶会竖排。本应用根层恒为三**列**（水平分裂）, 强制 HORIZONTAL
  json.grid.orientation = 'HORIZONTAL'
  let root = json.grid?.root
  if (!root || root.type !== 'branch' || !Array.isArray(root.data)) {
    /* 空树兜底：dockview 清空后会留下一个 **views 为空的 watermark 叶**；直接把它包成列分支 ⇒ 三枚占位各就位之外还多出**第四条空列**（宽度被它吃掉；三栏比例全乱，正是「左右栏空置时布局错」的形态）。空叶必须丢掉，只有带内容的；叶才值得保留成列 */
    const views = root && root.type === 'leaf' && Array.isArray(root.data?.views) ? root.data.views.length : 0
    const keep = root && !(root.type === 'leaf' && views === 0)
    root = { type: 'branch', data: keep ? [root] : [] }
    json.grid.root = root
  }
  const sideW = sideWidthPx()
  for (const z of ['left', 'center', 'right'] as RailZone[]) {
    if (!missing.includes(z)) continue
    const rid = railPanelId(z)
    if (!json.panels[rid]) {
      // ⚠️ 序列化契约（dockview 8 DefaultDockviewDeserialzier.fromJSON 实测）: 组件名读；`view.content.id` 或 legacy `contentComponent`——写 `component`/`rendererName`；会被忽略成 'unknown' → "Failed to find Vue Component 'unknown'" 整树回滚
      json.panels[rid] = {
        id: rid, content: {}, title: '', params: { zone: z },
        contentComponent: APP_PANEL_COMPONENTS.rail,
        minimumWidth: APP_PANEL_MIN_WIDTH_DEFAULT, maximumWidth: 10000000, minimumHeight: APP_PANEL_MIN_HEIGHT_DEFAULT, maximumHeight: 10000000, priorityKind: null,
      }
    }
    const ids = collectGroupIds(root)
    let gid = 900000 + z.charCodeAt(0)
    while (ids.has(String(gid))) gid++
    const data: any[] = root.data
    let idx = data.length
    if (z === 'left') idx = 0
    else if (z === 'center') {
      const zoneByPanel = railZoneByPanel()
      let afterLeft = -1
      let firstRight = -1
      data.forEach((c: any, i: number) => {
        const s = columnSide(c, zoneByPanel)
        if (s === 'left') afterLeft = i
        else if (s === 'right' && firstRight < 0) firstRight = i
      })
      idx = afterLeft >= 0 ? afterLeft + 1 : firstRight >= 0 ? firstRight : Math.min(1, data.length)
    }
    data.splice(idx, 0, {
      type: 'leaf',
      data: { views: [rid], activeView: rid, id: String(gid) },
      size: z === 'center' ? Math.max(160, hostViewport().width - 2 * sideW) : sideW,
    })
  }
  applyRailWidths(json)
  return true
}

function insertRailsViaJson(missing: RailZone[]): boolean {
  const api = apiRef.value
  if (!api || !missing.length) return false
  try {
    const json = JSON.parse(JSON.stringify(api.toJSON())) as any
    if (!injectRailsIntoJson(json, missing)) return false
    treeOp(() => api.fromJSON(json))
    syncTitles()
    return true
  } catch (e) {
    logger.warn('AppDock', '占位栏 JSON 手术挂载失败:', e)
    return false
  }
}

/** 对账占位: 无真板块且未收起的栏补占位, 已被真板块替代/被收起侧的占位移除 */
function ensureRails(): void {
  const api = apiRef.value
  if (!api) return
  try {
    const zoneReal: Record<RailZone, string[]> = { left: [], center: [], right: [] }
    for (const p of api.panels) {
      if (isRailId(p.id)) continue
      // 结构口径（记录→活树→声明）而不是 participants 的声明/几何票：后者会因画布 x ÷ 视口宽把「视觉上在中栏的板块」投成左/右，于是给中栏插占位（用户截图）
      zoneReal[zoneOfPanelKey(p.id)].push(p.id)
    }
    const collapsed = ui.appZonesCollapsed
    /* 占位**始终存在**（含使用态）—— 它是列骨架与「拖入替位」的锚点，删掉就会退化成；「首个面板无 position → 被 dockview 放成根组（最左列）」的乱序布局（2026-11-29 实测）；「使用态不该看到虚线提示框」由 RailPanel 自己分档：非编辑态渲染**透明占位**；保留列宽但不画边框/文字（见 ui-RailPanel.vue 的 rail-panel--idle） */
    const want: Record<RailZone, boolean> = {
      left: !collapsed.left && !zoneReal.left.length,
      center: !zoneReal.center.length,
      right: !collapsed.right && !zoneReal.right.length,
    }
    let changed = false
    for (const p of api.panels.slice()) {
      const rz = railZoneOfPanelId(p.id)
      if (rz && !want[rz]) { treeOp(() => api.removePanel(p)); changed = true }
    }
    const missing = RAIL_ZONES.filter((z) => want[z] && !api.panels.some((p) => p.id === railPanelId(z)))
    if (missing.length) {
      if (insertRailsViaJson(missing)) changed = true
    }
    if (changed && !missing.length) normalizeRailWidths()
    // 每次占位对账收敛后补一次落盘：把「谁在哪一栏」冻进侧车（栏归属唯一持久化的时机）；内容没变时 snapshotForStore 产出同一字符串 → lastPersistedJson 去重，不会自激
    schedulePersist()
  } catch (e) { logger.warn('AppDock', 'ensureRails 失败:', e) }
}

/* 逐面板清空 dock（调用方包 treeOp）—— 七报取证: dockview 的 clear() 在；「单组/退化树」形态下会把 gridview 根留在**空 branch**（无 watermark 叶）；之后无参照的 addPanel 走到 location [0] 解析不出叶节点 → 抛 "invalid location"；占位栏永远挂不上（用户现场: 板块堆成单组 → 全收进胶囊/重置 → 空白无占位）；逐面板 removePanel 让 dockview 自己走列健康化 + watermark 复位 */
function emptyDock(api: DockApiLike): void {
  try {
    for (const p of api.panels.slice()) api.removePanel(p)
  } catch (e) {
    logger.warn('AppDock', '逐面板清空失败, 回退 clear():', e)
    try { api.clear() } catch { /* ignore */ }
  }
}

/* 刚拖放的落栏意图（panelId → zone）。占位身份牌一旦被替掉就没了，此时「这一栏是谁」；只能靠这份意图续命 —— 没有它，用户拖进左栏的第一个板块会被列序判成中栏；左栏随即补回占位，下一次「收起左栏」把他刚放的东西扫进中栏（真应用实测复现）；落盘后即消费清空（不让旧意图去覆盖后来的手动拖动） */
const placedIntent = new Map<string, Zone>()

/* 落盘快照 = dock 实际树 + 栏归属侧车（记录 = 几何切面，见 panelSlices）；撕裂态（对账进行中：面板集还 ≠ 参与者集）返回 null，调用方**跳过本次落盘** ——；旧实现会把 emptyDock/补挂中途的空壳写成真相（用户现场: 中栏保存后过段时间失效） */
function snapshotForStore(api: DockApiLike): any | null {
  const ids = participants.value.map((p) => panelId(p.id))
  if (isTornLayout(api.panels.map((p) => p.id), ids)) return null
  const raw = api.toJSON()
  const prev = readZoneRecord(ui.appLayout)
  const json = stripRailsFromJson(raw)
  const keep = new Set<string>([...ids, ...(ui.stashedNodes || []).map((n) => panelId(String(n)))])
  // 记录 = 几何切面（与收起/占位判定同一份事实）；不在 dock 里的面板沿用旧记录；显式落栏意图（拖放/放回）优先 —— 它代表用户刚做、但 dockview 可能还没稳定下来的动作
  const fresh: ZoneRecord = {}
  for (const [pid, z] of panelSlices()) fresh[pid] = z
  if (ids.length && Object.keys(fresh).length < ids.length) return null
  const override: ZoneRecord = {}
  for (const [pid, z] of placedIntent) override[pid] = z === 'bottom' ? 'center' : (z as ZoneRecord[string])
  placedIntent.clear()
  return withLayoutVersion(withZoneRecord(json, mergeZoneRecord(prev, fresh, keep, override)), APP_LAYOUT_VERSION)
}

const layoutAside = createLayoutAside()
/** 锁定预设图：屏上拖拽结果存"用户那一层"（按图分键），**不写 ui.appLayout** —— 文档预设永不冲掉，切走切回优先恢复用户拖拽（2026-12-15 用户裁定：拖过的布局要留住） */
function persistUserLayoutAside(s: string): void {
  layoutAside.write(String(window.__NODE_PAGE || ''), s)
}

/** 立即落盘当前**去占位**布局（X 关板/拖入暂存区后调用, 防 syncLayout tryRestore 用旧布局复活） */
function persistNow(): void {
  const api = apiRef.value
  if (!api || !canPersistCurrentLayout()) return
  if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) return
  if (isUnchangedViewportReflow(api)) return
  try {
    const json = snapshotForStore(api)
    if (!json) return
    const s = JSON.stringify(json)
    if (s === lastPersistedJson) return
    lastPersistedJson = s
    if (ui.appLayoutPresetLocked) { persistUserLayoutAside(s); return }
    viewportReflow = false
    lastReflowJson = ''
    ui.setAppLayout(json)
  } catch (e) { logger.warn('AppDock', '即时落盘失败:', e) }
}

/* 切换工作流前把**屏上布局**即时落进 ui.appLayout（同步、不走防抖）；跨尺寸恢复/窄屏重排产生的派生树不落盘；用户随后真改过布局才落盘；锁定预设图不写回（改存 localStorage，预设永不冲掉） */
function flushLayout(): void {
  const api = apiRef.value
  if (!api || !canPersistCurrentLayout()) return
  if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) return
  if (isUnchangedViewportReflow(api)) return
  try {
    const json = snapshotForStore(api)
    if (!json) return
    const s = JSON.stringify(json)
    if (s === lastPersistedJson) return
    lastPersistedJson = s
    if (ui.appLayoutPresetLocked) { persistUserLayoutAside(s); return }
    viewportReflow = false
    lastReflowJson = ''
    ui.setAppLayout(json)
  } catch (e) { logger.warn('AppDock', '布局即时落账失败:', e) }
}

/** 默认暂存集合的现算版：computed 里缓存的 hasBoard 是非响应式读数（注册表异步填充后不自动失效），暂存固化这类决策点必须绕开缓存现算 */
function computeDefaultStashIds(): string[] {
  const out: string[] = []
  for (const n of ((flow.nodes.value || []) as any[])) {
    if (!n || n.hidden) continue
    const d = n.data || {}
    if (!nodeBlockType({ id: String(n.id), type: String(n.type || ''), data: d })) out.push(String(n.id))
  }
  return out
}

/** 暂存集合初始化（仅编辑态；已初始化则不动；⚠ 能力注册表未定盘时 hasBoard 全不可信 —— 此时固化默认集合就是死锁之源，必须等） */
function initStashIfNeeded() {
  if (!editable.value) return
  if (ui.stashedNodes !== null) return
  if (!capsReady.value) return
  if (!allNodes.value.length) return
  ui.setStashedNodes(computeDefaultStashIds())
}

/** 初次建栏: 左（会话区）| 中（对话 + 底部输入）| 右（助手信息/技能/记忆, 纵向堆叠） */
function buildInitial() {
  const api = apiRef.value
  if (!api) return
  const W = hostViewport().width
  const H = hostViewport().height
  const sideW = clampDockSideWidth(Math.max(200, Math.min(380, Math.round(W * 0.24))), W)
  const bottomH = Math.max(150, Math.min(320, Math.round(H * 0.32)))

  const byZone = { left: [] as Participant[], right: [] as Participant[], bottom: [] as Participant[], center: [] as Participant[] }
  for (const p of participants.value) byZone[p.zone].push(p)
  for (const k of Object.keys(byZone) as (keyof typeof byZone)[]) byZone[k].sort((a, b) => a.y - b.y)

  // 中栏先行（第一面板 = 根组）, 之后左右栏以它为参照切出；⚠️ center 为空时 first 会从 bottom/… 队列取走首个板块 —— 各队列追加时必须；按已挂 id 去重, 否则同一板块被挂两次 → dockview 抛 "panel already exists"
  const added = new Set<string>()
  const addOnce = (opts: Record<string, unknown>) => {
    const id = String(opts.id || '')
    if (!id || added.has(id)) return
    added.add(id)
    // 单面板挂载失败隔离: 一个板块异常不得掀翻整个应用态工作区
    try { api.addPanel(opts) } catch (e) { logger.warn('AppDock', '挂载面板失败:', id, e) }
  }
  const centerQueue = [...byZone.center, ...byZone.bottom]
  if (!centerQueue.length && !byZone.left.length && !byZone.right.length) return
  let centerRef = ''
  const first = centerQueue.shift()
  if (first) {
    addOnce(basePanel(first))
    centerRef = panelId(first.id)
  }
  // 中栏余下参与者纵堆在 first 之下（旧版只挂第一块，其余 center 无人挂载 → 面板数缺失）
  let centerTail = centerRef
  byZone.center.slice(1).forEach((p) => {
    const prev = centerTail
    addOnce(prev
      ? { ...basePanel(p), position: { referencePanel: prev, direction: 'below' } }
      : basePanel(p))
    centerTail = panelId(p.id)
  })
  // 左栏: 首个切出, 其余纵向堆叠
  byZone.left.forEach((p, i) => {
    if (added.has(panelId(p.id))) return
    if (i === 0) {
      addOnce(centerRef
        ? { ...basePanel(p), position: { referencePanel: centerRef, direction: 'left' }, initialWidth: sideW }
        : basePanel(p))
    } else {
      addOnce({ ...basePanel(p), position: { referencePanel: panelId(byZone.left[i - 1].id), direction: 'below' }, initialHeight: bottomH })
    }
  })
  // 右栏: 同款纵向堆叠
  byZone.right.forEach((p, i) => {
    if (added.has(panelId(p.id))) return
    if (i === 0) {
      addOnce(centerRef
        ? { ...basePanel(p), position: { referencePanel: centerRef, direction: 'right' }, initialWidth: sideW }
        : basePanel(p))
    } else {
      addOnce({ ...basePanel(p), position: { referencePanel: panelId(byZone.right[i - 1].id), direction: 'below' }, initialHeight: bottomH })
    }
  })
  // 底部输入: 钉中栏下方（若已被 first 取走则跳过）
  for (const p of byZone.bottom) {
    if (added.has(panelId(p.id))) continue
    const ref = centerRef || (api.panels[0]?.id ?? '')
    addOnce(ref
      ? { ...basePanel(p), position: { referencePanel: ref, direction: 'below' }, initialHeight: bottomH }
      : basePanel(p))
  }
}

/** 序列化尺寸补丁: 顶栏左右 0.2 / 中栏 0.6; 纵向堆叠列内等分。结构不符 → 静默跳过。 */
/** 一组（纵栈里的一叶/一子组）应得的最小像素高：钉底栏按能力包声明高，其余按通用下限。
 *  多面板同组取最大值 —— 同组是 tab 切换关系，谁被切到都得放得下。 */
function stackFloorOf(child: any, zoneOfPanel: Map<string, string>): number {
  const ids = leafIdsOf(child)
  if (!ids.length) return STACK_GROUP_MIN_PX
  let floor = STACK_GROUP_MIN_PX
  for (const id of ids) {
    if (zoneOfPanel.get(id) !== 'bottom') continue
    const nid = nodeIdOfPanel(id)
    const type = String(allNodes.value.find((p) => p.id === nid)?.type || '')
    floor = Math.max(floor, Number(layoutOf(type).height) || 0)
  }
  return floor
}

/** ui-60: 从盘上/存储**恢复**布局时也抬一次地板（buildInitial 只在首建跑，恢复路径不过）。
 *  与 applyDefaultProportions 同一套树手术 + 同一个 treeOp 静默门。 */
function enforceStackFloors(): void {
  const api = apiRef.value
  if (!api) return
  try {
    const json = api.toJSON() as any
    let root = json.grid?.root
    if (!root || root.type !== 'branch' || !Array.isArray(root.data)) return
    while (root.type === 'branch' && root.data.length === 1) root = root.data[0]
    const zoneOfPanel = new Map<string, string>()
    for (const p of participants.value) zoneOfPanel.set(panelId(p.id), p.zone)
    const H = hostViewport().height
    const colH = Math.max(STACK_GROUP_MIN_PX, H - 38)
    let changed = false
    const fix = (branch: any) => {
      if (!branch || branch.type !== 'branch' || !Array.isArray(branch.data) || branch.data.length < 2) return
      const hs = branch.data.map((c: any) => {
        const ids = leafIdsOf(c)
        return ids.length ? Math.max(...ids.map((id: string) => {
          const nid = nodeIdOfPanel(id)
          const p = participants.value.find((x) => x.id === nid)
          return p ? p.h : 160
        })) : 160
      })
      // 只有「像素语义」(size>=1) 或本就没有 size 时才动它；比例语义交给 distribute 归一
      const pxIn = branch.data.map((c: any, i: number) => {
        const raw = Number(c.size) || 0
        return raw >= 1 ? raw : (raw > 0 ? raw * colH : hs[i])
      })
      const totalIn = pxIn.reduce((a: number, b: number) => a + b, 0) || colH
      const fl = branch.data.map((c: any) => stackFloorOf(c, zoneOfPanel))
      const px = distributeStackHeights(pxIn, Math.min(totalIn, colH), fl)
      const ratios = toRatios(px)
      branch.data.forEach((c: any, i: number) => {
        if (Math.abs((Number(c.size) || 0) - ratios[i]) > 0.005) { c.size = ratios[i]; changed = true }
      })
      for (const c of branch.data) fix(c)
    }
    fix(root)
    if (!changed) return
    treeOp(() => api.fromJSON(json))
    syncTitles()
  } catch (e) { logger.warn('AppDock', '钉底栏最小高回抬失败（保留当前分栏）:', e) }
}

function applyDefaultProportions() {
  const api = apiRef.value
  if (!api) return
  try {
    const json = api.toJSON() as any
    const zoneOfPanel = new Map<string, string>()
    for (const p of participants.value) zoneOfPanel.set(panelId(p.id), p.zone)
    // dockview 根可能带单子链（实测多包一层）→ 先 unwrap 到真正的列分支再配比例；否则整补丁静默跳过（列宽退化为 dockview 默认等分）
    let root = json.grid?.root
    if (!root || root.type !== 'branch' || !Array.isArray(root.data)) return
    while (root.type === 'branch' && root.data.length === 1) root = root.data[0]
    if (!root || root.type !== 'branch' || !Array.isArray(root.data) || root.data.length < 2) return
    const SIDE = 0.2
    let sideCount = 0
    const zones: string[] = root.data.map((child: any) => {
      const ids = leafIdsOf(child)
      const zs = new Set(ids.map((id) => zoneOfPanel.get(id) || 'center'))
      if (zs.size === 1) return [...zs][0]
      return 'center'
    })
    for (const z of zones) if (z === 'left' || z === 'right') sideCount++
    /* ⚠️ 长度单位（2026-11-29 实测）：dockview v8 的 `fromJSON` 把列 `size` 当**像素**解析；（toJSON 吐的是比例 —— 两边不对称）。旧实现这里写 `0.2 / 0.6 / 0.2`，反序列化后；侧栏 = 0.2px → 被 `minimumWidth` 钳成 ~100px ⇒ 三栏变 110 / 1660 / 110；侧栏中文标题逐字竖排。写**像素**则在两种语义下都得同一相对比例（px 总量 = 容器宽；归一化后就是 20% / 60% / 20%），不会踩这个不对称 */
    const W = Math.max(360, hostViewport().width)
    const sidePx = Math.max(240, Math.min(420, Math.round(W * SIDE)))
    const midPx = Math.max(320, W - sideCount * sidePx)
    root.data.forEach((child: any, i: number) => {
      child.size = zones[i] === 'left' || zones[i] === 'right' ? sidePx : midPx
    })
    // 纵向堆叠列（深度 1 branch = 竖排）按**期望高度加权**分配（①修复:；原 1/N 等分让短板块(输入栏)与长板块(对话栏)争同高 → 一边挤爆一边空白）
    const hOfPanel = new Map<string, number>()
    for (const p of participants.value) hOfPanel.set(panelId(p.id), p.h)
    const groupH = (child: any): number => {
      const hs = leafIdsOf(child).map((id) => hOfPanel.get(id) || 160)
      return hs.length ? Math.max(...hs) : 160
    }
    const H = hostViewport().height
    const colH = Math.max(STACK_GROUP_MIN_PX, H - 38) // 38 = 组 tab 头实测高
    root.data.forEach((child: any) => {
      if (child?.type === 'branch' && Array.isArray(child.data) && child.data.length > 1) {
        const hs = child.data.map(groupH) as number[]
        // 修复: 纯比例分配会让「声明高本来就小」的钉底栏（输入栏 150）被同栈的对话栏；按比例吃掉 —— 实测分到 100px（面板净高 62）而它内容自然高 ≈136 ⇒ overflow:hidden；把整条工具行连同**发送钮**一起裁掉。地板按能力包声明高给（非比例、非画布几何）
        const fl = child.data.map((c: any) => stackFloorOf(c, zoneOfPanel))
        const px = distributeStackHeights(hs, colH, fl)
        const ratios = toRatios(px)
        child.data.forEach((c: any, i: number) => { c.size = ratios[i] })
      }
    })
    api.fromJSON(json)
  } catch (e) {
    logger.warn('AppDock', '初始比例补丁失败（保留 dockview 默认分栏）:', e)
  }
}

/** 从暂存区拖出的落点意图（reconcile 建面板时消费一次） */
const pendingPlace = new Map<string, Zone>()

/* 收起期间**发生的拖放（**节点 id** → 落栏意图，与 pendingPlace 同口径），且落点与静息；快照里的所在栏不一致；展开时整树回灌用的是「进入收起那一刻」的树，它不知道这次拖放 —— 直接回灌就是把用户；刚做的动作静默回退（实测：收起左栏后把「对话」拖进中栏，展开又回到左栏组里）；applyCollapse 的展开分支据此先摘后挂，让落栏意图活过一轮收起/展开 */
const droppedWhileCollapsed = new Map<string, Zone>()

/** 图变化对账: 删失效面板（节点删除/改编排形态/隐藏/入暂存区）, 补新增板块 */
function reconcile() {
  const api = apiRef.value
  if (!api) return
  // 被收起的栏是**有意摘除**的，不是失效：不认这条就会在任意一次补挂时把整栏复活；（实测：收起左栏后再拖一块进中栏，左栏的 Agent 对话 当场回到 @0）；⚠️ 只认**静息快照的切面**，不能现算几何：收起后剩余列整体平移（实测中栏贴到 x=0）；按几何会把「刚拖回来的板块」「静息树里根本没有的板块」判成收起侧 → 补挂当场被吞
  const hiddenByCollapse = (pid: string) => {
    const z = restSnap?.slices.get(pid)
    if (!z) return false
    return (z === 'left' && ui.appZonesCollapsed.left) || (z === 'right' && ui.appZonesCollapsed.right)
  }
  // ⚠️ 带着**新鲜落点意图**的板块绝不能被这道过滤掉：它刚被用户放到某个可见栏上；只是自身的栏归属记录还指向被收起的那一栏 —— 一并过滤就把它吞了；（实测：收起左栏后把「会话列表」拖进中栏，它从暂存区消失且画面毫无变化）
  const visible = participants.value.filter((p) => !hiddenByCollapse(panelId(p.id)) || pendingPlace.has(p.id))
  const valid = new Set(visible.map((p) => panelId(p.id)))
  if (valid.size || api.panels.some((p) => !isRailId(p.id))) {
    // 占位面板不在 valid 里但**不是失效**（ensureRails 管生死）→ 跳过
    const stale = api.panels.filter((p) => !valid.has(p.id) && !isRailId(p.id))
    for (const p of stale) { try { treeOp(() => api.removePanel(p)) } catch (e) { logger.warn('AppDock', '移除失效面板失败:', p.id, e) } }
  }
  const have = new Set(api.panels.map((p) => p.id))
  for (const part of visible) {
    const pid = panelId(part.id)
    if (have.has(pid)) continue
    mountParticipant(part)
  }
}

/** 补挂单个参与者面板（胶囊拖回落栏用; pendingPlace 消费一次落点意图） */
function mountParticipant(part: Participant) {
  const api = apiRef.value
  if (!api) return
  const pid = panelId(part.id)
  // ⚠️ 无显式落点时必须回落到「这个板块自己的栏归属」，否则 railZ=null → 走无 position 的；addPanel → dockview 把它放成根组（最左列），中栏占位原地不动；实测：重置到暂存区后拖一块进中栏，落点算的是 center，板块却落在最左列 ——；因为空 dock 分支走 buildInitial，压根没消费落点意图（用户两轮报的同一条）
  const want = pendingPlace.get(part.id) ?? part.zone
  pendingPlace.delete(part.id)
  // 记住这次落栏意图：占位牌被替掉后，它是「这一栏是谁」的唯一凭据（见 placedIntent 注释）
  if (want) placedIntent.set(panelId(part.id), want)
  // 落点所在栏有占位 → **替位**：面板进占位列（保持该栏列宽），占位移除
  const railZ: RailZone | null = want === 'left' || want === 'right' ? want : want === 'center' || want === 'bottom' ? 'center' : null
  if (railZ) {
    const rail = api.panels.find((p) => p.id === railPanelId(railZ))
    if (rail) {
      try {
        api.addPanel({ ...basePanel(part), position: { referencePanel: railPanelId(railZ), direction: 'within' } })
        treeOp(() => api.removePanel(rail))
        return
      } catch (e) { logger.warn('AppDock', '占位替位挂载失败, 回退常规挂载:', pid, e) }
    }
    // 该栏已经有板块（连续往同一栏放第二个及以后）→ 并进那一组当 tab；真应用实测: 缺这一步时每放一个板块就多出一条平行列，用户读作「拖动落栏不明确」
    const zoneOfPanel = (key: string): Zone | undefined =>
      placedIntent.get(key) ?? participants.value.find((x) => panelId(x.id) === key)?.zone
    const sameColumn = api.panels.find((x) => {
      if (isRailId(x.id) || x.id === pid) return false
      const z = zoneOfPanel(x.id)
      if (!z) return false
      return (z === 'bottom' ? 'center' : z) === railZ
    })
    if (sameColumn) {
      try {
        api.addPanel({ ...basePanel(part), position: { referencePanel: sameColumn.id, direction: 'within' } })
        return
      } catch (e) { logger.warn('AppDock', '同栏并入失败, 回退侧向落栏:', pid, e) }
    }
    // 收起侧无占位栏可替（七报: 收起态拖回）→ 仍按侧向落列, 不把面板 tab 进中栏组
    if (railZ === 'left' || railZ === 'right') {
      try {
        const order = orderedPanelIds(api)
        const ref = railZ === 'left' ? order[0] : order[order.length - 1]
        api.addPanel(ref
          ? { ...basePanel(part), position: { referencePanel: ref, direction: railZ }, initialWidth: sideWidthPx() }
          : basePanel(part))
        return
      } catch (e) { logger.warn('AppDock', '收起侧落栏挂载失败, 回退常规挂载:', pid, e) }
    }
  }
  const anchor = api.panels.find((p) => !isRailId(p.id))?.id
  const direction = want === 'left' ? 'left' : want === 'right' ? 'right' : 'within'
  try {
    api.addPanel(anchor
      ? { ...basePanel(part), position: { referencePanel: anchor, direction } }
      : basePanel(part))
  } catch (e) { logger.warn('AppDock', '补挂面板失败:', pid, e) }
}

/* F-03（2026-11-07）：侧栏最小可用宽已抽到 `./side-min-width.ts` —— 纯函数可单测；不再让「守卫不满足就静默 return」埋在组件里量不到。那里也写着三种合法 return false */


/** 恢复快照 → 失败回退重建默认布局 */
function tryRestore() {
  const api = apiRef.value
  if (!api) return false
  viewportReflow = false
  lastReflowJson = ''
  // 恢复哪一份（用户拖拽 / 预设 / 默认）+ 版本门，统一由 layout-policy 裁决：预设锁定图的合法用户拖拽优先，预设打底；不改入参
  const resolution = resolveLayoutToRestore({
    preset: ui.appLayout as unknown,
    userAside: layoutAside.read(String(window.__NODE_PAGE || '')),
    locked: !!ui.appLayoutPresetLocked,
    version: APP_LAYOUT_VERSION,
  })
  if (resolution.reason) logger.warn('AppDock', resolution.reason)
  if (resolution.source === 'none' || !resolution.layout) return false
  const saved = resolution.layout
  try {
    const data = JSON.parse(JSON.stringify(saved)) as any
    const zoneOfPanel = new Map<string, Zone>()
    for (const p of participants.value) zoneOfPanel.set(panelId(p.id), p.zone)
    const viewport = hostViewport()
    if (!(viewport.width > 0 && viewport.height > 0)) return false
    const prepared = prepareDockLayoutRestore(data, viewport.width, viewport.height, (c: any) => columnSide(c, zoneOfPanel))
    if (!prepared) return false
    viewportReflow = prepared.changed
    api.layout?.(viewport.width, viewport.height, true)
    treeOp(() => api.fromJSON(prepared.json))
    lastPersistedJson = JSON.stringify(saved)
    refreshViewportReflowSignature()
    return true
  } catch (e) {
    viewportReflow = false
    lastReflowJson = ''
    logger.warn('AppDock', '布局快照恢复失败, 重建默认布局:', e)
    treeOp(() => emptyDock(api))
    return false
  }
}

/* F-03（复验 2026-11-08）：窗口**运行中**变窄时 dockview 按相对比例压列 —— 左栏被压成 185px；中文标题逐字竖排。宽度真变了才重跑同一套「侧栏抬到 220、差额摊给其余列」；输入先落成 canonical 快照，再从它恢复；纯窄屏重排不覆盖存档，放大后也不会把小窗比例当基线 */
let lastRefitW = 0
let viewportResizeTimer: number | null = null
/** 拆掉单子链（branch → [branch] → …）到真正的列层；与 ui-side-min-width 的判据同一份 */
function unwrapToColumns(node: any): any {
  while (node && node.type === 'branch' && Array.isArray(node.data) && node.data.length === 1) node = node.data[0]
  return node
}
function refitSidesToViewport(): void {
  const api = apiRef.value
  if (!api || !dockReady.value) return
  // 收起态由 applyCollapse 自己管几何；这里动树会把收起语义打断
  if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) return
  // 放大态只有一块面板，列宽在屏上看不见；fromJSON 会把它弹回平铺，别在放大时重排
  if (typeof (api as any).hasMaximizedGroup === 'function' && (api as any).hasMaximizedGroup()) return
  const curW = hostViewport().width
  if (curW <= 0) return
  // 先收下用户尚未防抖落账的真实改动；纯尺寸重排产生的派生树不会被 persistNow 写入。
  persistNow()
  // F-03 重平衡（2026-12-01 根治）：读树（不销毁）→ 算目标列宽 → 逐列写回；fromJSON 会拆掉全部 group/panel 重建（Vue 组件全量卸载重挂、所有板重水合），只允许在面板集合/分组结构真正变化时走（加板/关板/切换工作流）， resize 路径不再调用 tryRestore
  let snap: any
  try { snap = api.toJSON() } catch { return }
  if (!snap?.grid?.root) return
  const data = JSON.parse(JSON.stringify(snap)) as any
  const zoneOfPanel = new Map<string, Zone>()
  for (const p of participants.value) zoneOfPanel.set(panelId(p.id), p.zone)
  for (const z of RAIL_ZONES) zoneOfPanel.set(railPanelId(z), z === 'center' ? 'center' : z)
  if (!enforceSideMinWidths(data.grid.root, Math.max(240, curW), (c: any) => columnSide(c, zoneOfPanel))) return
  // 先让活树按新容器尺寸重排（不重建），再逐列设宽
  api.layout?.(curW, hostViewport().height, true)
  const root = unwrapToColumns(data.grid.root)
  if (!root || root.type !== 'branch' || !Array.isArray(root.data)) return
  const cols = root.data as any[]
  const curWidths = columnWidthsPx(root, curW)
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]
    if (col.type !== 'leaf' || typeof col.data?.id !== 'string') continue
    const target = Number(col.size)
    if (!Number.isFinite(target) || Math.abs(target - (curWidths[i] || 0)) <= 0.5) continue
    const group = (api as any).getGroup?.(col.data.id)
    if (!group?.api?.setSize) continue
    try { group.api.setSize({ width: target }) } catch (e) { logger.warn('AppDock', 'resize 列宽设置失败:', col.data.id, e) }
  }
  viewportReflow = true
  reconcile()
  syncTitles()
  ensureRails()
  enforceStackFloors()
  refreshViewportReflowSignature()
  scheduleSashLabels()
  // 罕见回退：分支列（一栏内拆多行）无法用组 API 设宽；实测列宽偏离目标超过 resize 阈值时，整树 fromJSON 重建（保持旧行为）
  try {
    const check = api.toJSON() as any
    const checkRoot = check?.grid?.root ? unwrapToColumns(check.grid.root) : null
    if (checkRoot && checkRoot.type === 'branch' && Array.isArray(checkRoot.data)) {
      const actual = columnWidthsPx(checkRoot, curW)
      const off = cols.some((c: any, i: number) => Math.abs((actual[i] || 0) - Number(c.size)) > 8)
      if (off) {
        data.grid.width = curW
        data.grid.height = hostViewport().height
        if (data.grid.root.type === 'leaf') data.grid.root = { type: 'branch', data: [data.grid.root] }
        treeOp(() => api.fromJSON(data))
        refreshViewportReflowSignature()
        scheduleSashLabels()
      }
    }
  } catch (e) { logger.warn('AppDock', 'resize 复核失败（保留增量结果）:', e) }
}
/** Compact（<640）：默认单栏 —— 两侧整栏收起（复用既有收起机制），用户仍可用顶栏钮逐侧展开；展开后列宽由 applyCompactColumns 分配 */
function ensureCompactCollapse(): void {
  if (typeof window === 'undefined' || window.innerWidth > BREAKPOINTS.compactMax) return
  if (!ui.appZonesCollapsed.left) ui.setAppZoneCollapsed('left', true)
  if (!ui.appZonesCollapsed.right) ui.setAppZoneCollapsed('right', true)
}

/** Compact 且至少展开一侧时，把列宽按「侧栏≈72%、中栏保底 120」重分（只改当前派生视图，不覆盖 canonical 布局） */
function applyCompactColumns(): void {
  const api = apiRef.value
  if (!api || !dockReady.value) return
  if (window.innerWidth > BREAKPOINTS.compactMax) return
  const W = hostViewport().width
  if (!(W > 0)) return
  let snap: any
  try { snap = api.toJSON() } catch { return }
  const root = unwrapToColumns(snap?.grid?.root)
  if (!root || root.type !== 'branch' || !Array.isArray(root.data) || root.data.length < 2) return
  const zoneByPanel = new Map<string, Zone>()
  for (const p of participants.value) zoneByPanel.set(panelId(p.id), p.zone)
  for (const z of RAIL_ZONES) zoneByPanel.set(railPanelId(z), z === 'center' ? 'center' : z)
  const cols = root.data as any[]
  const sides = cols.map((c) => {
    const side = columnSide(c, zoneByPanel)
    return side === 'left' || side === 'right' ? side : 'mid'
  })
  const targets = compactDockColumnWidths(sides, W)
  if (!targets) return
  viewportReflow = true
  try { api.layout?.(W, hostViewport().height, true) } catch { /* ignore */ }
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]
    if (col.type !== 'leaf' || typeof col.data?.id !== 'string') continue
    const group = (api as any).getGroup?.(col.data.id)
    if (!group?.api?.setSize) continue
    try { group.api.setSize({ width: targets[i] }) } catch (e) { logger.warn('AppDock', '窄屏列宽设置失败:', col.data.id, e) }
  }
  refreshViewportReflowSignature()
  scheduleSashLabels()
}

function onViewportResize(): void {
  invalidatePanelSlices()
  const w = hostViewport().width
  // 只对宽度变化重排（高度不影响列宽）；8px 内的抖动不重排，免得每帧重建布局
  if (Math.abs(w - lastRefitW) < 8) return
  if (viewportResizeTimer != null) window.clearTimeout(viewportResizeTimer)
  viewportResizeTimer = window.setTimeout(() => {
    viewportResizeTimer = null
    lastRefitW = hostViewport().width
    if (window.innerWidth <= BREAKPOINTS.compactMax) {
      ensureCompactCollapse()
      applyCompactColumns()
      return
    }
    refitSidesToViewport()
  }, 160)
}

/* 刷新面板标题: dockview 快照里存的是**创建时**的 title —— 恢复旧快照会沿用旧标题；（例如把内部 type 名 sidebar-left 当标题显示）。这里按共享口径逐面板校正 */
function syncTitles() {
  const api = apiRef.value
  if (!api) return
  const byPanelId = new Map(participants.value.map((p) => [panelId(p.id), p]))
  for (const panel of api.panels) {
    const part = byPanelId.get(panel.id)
    if (!part) continue
    const want = part.title
    if (!want || panel.title === want) continue
    try { panel.api?.setTitle?.(want) } catch (e) { /* 忽略单面板标题失败 */ }
  }
}

/* 收起动作把 dock 摘空时的参与者签名（E5 形态: 栏里只剩被收起侧的板块）；syncLayout 空 dock 分支据此区分: 「收起后的正确空态」→ 不回补; 「拖回了新板块」；（id 集超出签名）→ 照常 buildInitial */
let collapsedEmptyIds: Set<string> | null = null

/** 就绪/图变化后的统一对账入口（含首建; 占位栏由 ensureRails 在各分支收口） */
function syncLayout() {
  const api = apiRef.value
  if (!api) return
  if (!hasDockMeasurements()) { layoutMeasurePending = true; return }
  layoutMeasurePending = false
  // 加固: 对账（快照恢复 / 首建三栏 / 增删补挂）整体兜底 —— watcher 内抛错会冒泡成主视图白屏
  try {
    const realCount = api.panels.reduce((a: number, p) => a + (isRailId(p.id) ? 0 : 1), 0)
    if (!realCount) {
      // ⚠️ 有落点意图时**绝不回灌快照**：从暂存区拖出时 dock 里往往只剩占位（realCount=0）；旧实现在这里 tryRestore() 把盘上旧布局整树灌回来 —— 刚算好的落点被覆盖；板块落在旧快照的位置（实测：拖进中栏却出现在最左列，宽度 726/117/146 就是旧树的）；这也正是「收起再展开后一片混乱」的同一条路径
      if (!pendingPlace.size && tryRestore()) { collapsedEmptyIds = null; reconcile(); syncTitles(); ensureRails(); enforceStackFloors(); refreshViewportReflowSignature(); return }
      if (!participants.value.length) { ensureRails(); return }
      // 收起态且真空 dock 是「摘空时的正确空态」（参与者 ⊆ 摘空签名）→ 不得走；buildInitial 回补: 参与者没变, 占位骨架正是收起的目标视觉, 回补会让钮看似失效；拖回新板块（签名外）→ 正常建栏（收起期间的拖放由 reconcile 补齐, 见 applyCollapse）
      if ((ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) && collapsedEmptyIds) {
        if (participants.value.every((p) => collapsedEmptyIds!.has(p.id))) { ensureRails(); return }
      }
      // 占位骨架还在（重置后的三栏空位）→ 走 reconcile 的**替位**路径挂板块：buildInitial 的 addPanel 不带 position，dockview 会把首个板块放成根组（最左列）；于是「拖进中栏」实测量出来落在左栏。占位在，栏位就是明确的，不必重排整树
      if (api.panels.some((p: any) => isRailId(p.id))) {
        reconcile()
        syncTitles()
        ensureRails()
        return
      }
      buildInitial()
      applyDefaultProportions()
      syncTitles()
      // 收起态下 dock 从空重建（五报 E5 形态: 重置后胶囊拖回）→ 刚挂板块**保持可见；（拖放意图优先, 钮的语义由下一次收起/展开兑现）；⚠️ 不得回退到 ui.appLayout 重灌: 重置后拖回的孤板会被旧全量布局(含已入胶囊板块)；复活。appZonesCollapsed 会话级不持久化 → 真首建必为展开态, 此分支不承担挂载时重摘职责
      ensureRails()
      return
    }
    collapsedEmptyIds = null
    reconcile()
    syncTitles()
    ensureRails()
  } catch (e) {
    logger.warn('AppDock', '布局对账失败（保留当前工作区）:', e)
  }
}

/** 撕裂态补投计数：对账中途跳过后，dockview 可能再没有布局事件 → 必须自己补一轮
 *  （真应用实测：侧车一次都没写进去，就是因为只等下一次 onDidLayoutChange 而它没来） */
let persistRetries = 0
function schedulePersist() {
  if (persistTimer != null) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    const api = apiRef.value
    if (!api || !canPersistCurrentLayout()) return
    // 收起期间不持久化: ui.appLayout 始终保持全量（防止刷新后丢列 / 快照被残缺布局覆盖）
    if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) return
    // 跨尺寸恢复/窄屏重排是本窗派生视图；用户随后真改过树才允许覆盖 canonical 布局。
    if (isUnchangedViewportReflow(api)) return
    try {
      // 占位栏不落盘（stripRails）; 撕裂态由 snapshotForStore 挡（防把中间态写成真相）
      const json = snapshotForStore(api)
      if (!json) {
        if (persistRetries < 10) { persistRetries++; schedulePersist() }
        else logger.warn('AppDock', '布局长期对不齐，放弃本轮落盘')
        return
      }
      persistRetries = 0
      const s = JSON.stringify(json)
      if (s === lastPersistedJson) return // fromJSON 回灌等无实质变化, 防循环
      lastPersistedJson = s
      viewportReflow = false
      lastReflowJson = ''
      ui.setAppLayout(json)
    } catch (e) { logger.warn('AppDock', '布局序列化失败:', e) }
  }, 250)
}

function onReady(event: DockviewReadyEvent) {
  // 加固: dockview 初始化/首次装配的任何异常就地降级（日志 + 空工作区），不冒泡成整页白屏
  try {
    apiRef.value = event.api as unknown as DockApiLike
    // 真机探针钩子（同 window.__canvasToggleLeftPanel 口径）: 真机复现「真单组拖并」形态用；⚠️ 树手术必须走 treeOp 门（七报）: 探针直调 fromJSON 会触发 onDidRemovePanel；被 X=收进暂存区 语义误读 → 全部板块瞬间进胶囊（E1 空现场假红根因）
    ;(window as any).__appDockApi = {
      get panels() { return apiRef.value?.panels || [] },
      activateNode: (id: string) => activateNodePanel(String(id || '')),
      toJSON: () => event.api.toJSON(),
      fromJSON: (j: any) => treeOp(() => event.api.fromJSON(j)),
      addPanel: (d: any) => { let r: any; treeOp(() => { r = (event.api as any).addPanel(d) }); return r },
      removePanel: (p: any) => treeOp(() => (event.api as any).removePanel(p)),
      clear: () => treeOp(() => (event.api as any).clear()),
    }
    // E4 探针用: 面板 zone 真相源（投票口径 = participants, 与 applyCollapse 完全一致）
    ;(window as any).__appDockZones = () => {
      const m: Record<string, string> = {}
      for (const p of participants.value) m[panelId(p.id)] = p.zone
      return m
    }
    // E5 探针用（五报: 空栏位钮有效性）: 真机复现「重置→拖回胶囊板块」链路的入口
    ;(window as any).__appDockProbe = {
      resetLayout,
      // 探针专用落栏意图（Z0 基线自举）: 真机拖放经 onPlaceFromStash 设；pendingPlace, 程序化 unstash 默认无落点会被 anchor 'within' 并进首组 →；可选 zone 参数补齐同一意图（省略 = 旧行为, E5 口径不变）
      unstashNode: (id: string, zone?: string) => {
        if (zone === 'left' || zone === 'right' || zone === 'center' || zone === 'bottom') pendingPlace.set(id, zone)
        ui.unstashNode(id)
      },
      // E8 确定性起点用: 收进/列出暂存区板块（与 tab X 同一 ui 口）
      stashNode: (id: string) => ui.stashNode(id),
      stashedIds: () => [...(ui.stashedNodes || [])],
      nodeIds: () => allNodes.value.map((p) => p.id),
      zoneOf: (id: string) => allNodes.value.find((p) => p.id === id)?.zone || '',
      // E7 探针用（八报: 拖入落栏判定）: 与生产 onPlaceFromStash 同一判定口
      zoneAt: (x: number, y: number) => zoneFromPoint(x, y),
      // 真·拖放口（含收起期间落栏意图那一条）: 探针只给 id+坐标, 判定全走生产代码
      placeFromStash: (id: string, x: number, y: number) => onPlaceFromStash({ id, x, y }),
    }
    // 切换工作流前即时落账屏上布局（见 flushLayout 头注），供 use-workflow-tabs 的；saveCurrentWf 在抓快照前同步调用，保证每张工作流抓到的是此刻屏上摆的那份布局
    ;(window as any).__appDockFlushLayout = flushLayout
    dockReady.value = true
    // F-03：记下当前宽度作 resize 重排的基线（此后只在宽度真变时重排）
    lastRefitW = hostViewport().width
    try { event.api.updateOptions({ disableDnd: !editable.value }) } catch (e) { /* 旧版无此选项 */ }
    initStashIfNeeded()
    syncLayout()
    ensureCompactCollapse()
    restoreStatusStrips()
    scheduleSashLabels()
    layoutDispos = event.api.onDidLayoutChange(() => { schedulePersist(); scheduleSashLabels() })
    // 板块 tab 上的 X（用户七报: 「点 X 应还原到暂存区」）: dockview 关闭 → 收进胶囊 + 即时落盘；treeOp 门内的内部手术（fromJSON/clear/内部 removePanel）不算用户关闭
    panelCloseDispos = event.api.onDidRemovePanel((panel: { id: string }) => {
      if (treeOpDepth > 0) return
      const id = String(panel?.id || '')
      if (id && lastOpPanelIds.has(id) && Date.now() - lastTreeOpEnd < 1000) return
      if (isRailId(id)) { ensureRails(); return } // 占位被误关 → 自愈补回
      const nid = nodeIdOfPanel(id)
      if (!nid) return
      ui.stashNode(nid)
      persistNow()
    })
  } catch (e) {
    logger.warn('AppDock', 'dockview 初始化失败（应用态工作区降级为空）:', e)
    dockReady.value = false
  }
}

// 外部快照变更（工作流切换 / App.vue 恢复链路）→ 应用到 dockview
watch(() => ui.appLayout, (v) => {
  if (!dockReady.value || !apiRef.value) return
  if (!v) return // 清空走 resetLayout()
  if (!hasDockMeasurements()) { layoutMeasurePending = true; return }
  if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) {
    // 工作流切换时收起态作废: 旧工作流的静息快照对新图无意义；（清了它，随后被 toggle 排到的展开走 applyCollapse 的 no-op 分支，全量树由下面 tryRestore 灌）
    restSnap = null
    if (ui.appZonesCollapsed.left) ui.toggleAppZoneCollapsed('left')
    if (ui.appZonesCollapsed.right) ui.toggleAppZoneCollapsed('right')
  }
  // 栏归属侧车变了 → 占位判定必须重来一次（自愈路径：首帧按几何误判出的多余占位；在真实列结构落定后被摘掉；见 zone-record.ts）。放在 s===last 提前返回**之前**；否则自己写的快照会把这次重判吞掉
  const recSig = JSON.stringify(readZoneRecord(v))
  const recChanged = recSig !== lastAppliedZoneSig
  lastAppliedZoneSig = recSig
  const s = JSON.stringify(v)
  // 锁定预设绕过签名短路（卡点 4）：切走时屏上布局已被别的动作灌进 dock，签名相同 ≠ dock 里是预设 —— 每次都必须重走 tryRestore 把预设灌回去
  if (s === lastPersistedJson && !isPresetLocked(v)) { if (recChanged) ensureRails(); return }
  if (tryRestore()) { reconcile(); ensureRails(); enforceStackFloors(); refreshViewportReflowSignature(); restoreStatusStrips() }
})

// 图变化 → 对账（新增/删除/隐藏板块）
watch(participants, () => { if (dockReady.value) syncLayout() })

// 顶栏收起/展开左右栏 → 静息快照裁剪重建（栏归属=渲染几何切面，见 panelSlices）
watch(() => ({ ...ui.appZonesCollapsed }), (cur, prev) => {
  const api = apiRef.value
  if (!dockReady.value || !api) return
  const now = !!(cur.left || cur.right)
  const was = !!(prev && (prev.left || prev.right))
  if (!now && !was) return
  applyCollapse({ left: !!cur.left, right: !!cur.right })
})

// 编辑态出现时补一次暂存集合初始化（首屏可能是 use 态）；注册表定盘晚于进应用态时也补一次
watch(editable, (ed) => {
  const api = apiRef.value
  if (ed) initStashIfNeeded()
  if (!api) return
  try { api.updateOptions({ disableDnd: !ed }) } catch (e) { logger.warn('AppDock', 'disableDnd 更新失败:', e) }
  // 占位生死跟编辑态走（见 ensureRails 的 showRails）：进编辑态补空栏落点，回使用态收掉
  if (dockReady.value) scheduleRailsCheck()
  // 应用态 tab 条：编辑中恒显示，hidden 只在「使用中」生效（否则隐藏后右键不回来）→ 切态时按新档重放
  if (dockReady.value) restoreStatusStrips()
})
watch(capsReady, (ok) => { if (ok) initStashIfNeeded() })

// ── 暂存区交互 ──────────────────────────────────────────────────────────────
/** 拖 tab 到暂存区 = 隐藏（读取 dockview tab 上的 data-tab-panel-id, 见 DOM 结构） */
const tabDragging = ref(false)
function stashRect(): DOMRect | null {
  const el = (stashRef.value?.$el as HTMLElement | undefined) || null
  return el ? el.getBoundingClientRect() : null
}
function insideStash(x: number, y: number): boolean {
  const r = stashRect()
  if (!r) return false
  const pad = 10
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad
}
let draggingPanelId = ''
function onDocPointerDown(e: PointerEvent) {
  if (!editable.value) return
  const t = (e.target as HTMLElement | null)?.closest?.('.dv-tab') as HTMLElement | null
  if (!t) return
  const pid = t.getAttribute('data-tab-panel-id') || ''
  if (!pid) return
  draggingPanelId = pid
  tabDragging.value = true
  window.addEventListener('pointerup', onDocPointerUp)
  // 鼠标 = HTML5 拖拽（dockview dndStrategy 缺省 auto → html5 后端）：拖动松手时；浏览器**不派发 pointerup**，只有 dragend —— 不接 dragend 则拖 tab 入暂存区永不生效
  window.addEventListener('dragend', onDocDragEnd)
}
function onDocDragEnd(e: DragEvent) {
  window.removeEventListener('dragend', onDocDragEnd)
  window.removeEventListener('pointerup', onDocPointerUp)
  finishTabDrop(e.clientX, e.clientY)
}
function onDocPointerUp(e: PointerEvent) {
  window.removeEventListener('pointerup', onDocPointerUp)
  window.removeEventListener('dragend', onDocDragEnd)
  finishTabDrop(e.clientX, e.clientY)
}
function finishTabDrop(x: number, y: number) {
  const pid = draggingPanelId
  draggingPanelId = ''
  tabDragging.value = false
  if (!pid) return
  if (!insideStash(x, y)) return // 落在 dock 内 → 交给 dockview 自身处理
  const api = apiRef.value
  const nid = nodeIdOfPanel(pid)
  const panel = api?.panels.find((p) => p.id === pid)
  if (panel) { try { treeOp(() => api?.removePanel(panel)) } catch (err) { logger.warn('AppDock', '移入暂存区失败:', err) } }
  if (nid) { ui.stashNode(nid); persistNow() }
}

const chipDragActive = ref(false)
/** 拖出胶囊时只点亮「会接住它的那一栏」，并写明板块名 + 栏名。
 *  旧版是 inset:0 的一整片遮罩 ⇒ 用户读作「在拖全部」，也看不出会落到哪栏（两报同因）。 */
const dropBand = ref<{ zone: Zone; title: string; left: number; width: number } | null>(null)
const ZONE_LABEL: Record<Zone, string> = APP_ZONE_LABELS
function onChipDrag(p: { id: string; title: string; x: number; y: number } | null) {
  chipDragActive.value = !!p
  if (!p) { dropBand.value = null; return }
  const r = rootEl.value?.getBoundingClientRect()
  const band = r ? columnBandAt(p.x, r) : null
  dropBand.value = band ? { zone: band.zone, title: p.title, left: band.left, width: band.width } : null
}
/* 从胶囊拖出 → 判定落在左/中/右栏；⚠️ 八报 (2026-09-21 用户「拖到右侧栏时跳转到其他栏」): 旧实现硬编码比例带；(rel<0.22→left, >0.78→right), 与真实列宽 clamp(140, W×0.2, 380) 脱节:；① 侧栏占 20% < 判定带 22% → 紧贴侧栏的中栏 2% 条带被误判成侧栏；② 用户拖宽侧栏 (>22%W) 或缩放窗口后 → 侧栏外缘整段被误判成中栏 (跳栏实锤路径)；改为按 **dock 模型实际列宽** 划带, 列归属与收起投票同源 (columnSide) */
function zoneFromPoint(x: number, y: number): Zone | null {
  const r = rootEl.value?.getBoundingClientRect()
  if (!r) return null
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null
  return zoneFromColumnBand(x, r) ?? zoneFromRatioFallback(x, r)
}
/** 无列层可查 (模型未就绪/退化单组) 时的旧比例带兜底 */
function zoneFromRatioFallback(x: number, r: DOMRect): Zone {
  const rel = (x - r.left) / Math.max(1, r.width)
  if (rel < 0.22) return 'left'
  if (rel > 0.78) return 'right'
  return 'center'
}
/* 列带判定: 列层各 child.size 按容器宽归一 → 命中 x 所在列 → columnSide 映射栏；('mid' 混排列 = 中栏语义)。同时给出该列的**像素矩形**（拖拽高亮只点亮这一栏用）；返回 null = 模型不可用, 交给兜底 */
function columnBandAt(x: number, r: DOMRect): { zone: Zone; left: number; width: number } | null {
  const api = apiRef.value
  if (!api) return null
  let col: any = null
  try {
    col = findColumnLayer((api.toJSON() as any)?.grid?.root)
  } catch { return null }
  if (!col) return null
  const zoneByPanel = railZoneByPanel()
  const sizes: number[] = col.data.map((c: any) => Math.max(0, Number(c.size) || 0))
  const total = sizes.reduce((a: number, b: number) => a + b, 0)
  if (total <= 0) return null
  let acc = 0
  for (let i = 0; i < col.data.length; i++) {
    const start = (acc / total) * r.width
    const end = ((acc + sizes[i]) / total) * r.width
    acc += sizes[i]
    if (x < r.left + end || i === col.data.length - 1) {
      const s = columnSide(col.data[i], zoneByPanel)
      return { zone: s === 'mid' ? 'center' : s, left: Math.round(start), width: Math.round(end - start) }
    }
  }
  return null
}
function zoneFromColumnBand(x: number, r: DOMRect): Zone | null {
  return columnBandAt(x, r)?.zone ?? null
}
function onPlaceFromStash(p: { id: string; x: number; y: number }) {
  const zone = zoneFromPoint(p.x, p.y)
  if (!zone) return // 不在工作区内 → 保持暂存
  const side: RailZone = zone === 'bottom' ? 'center' : (zone as RailZone)
  const aimingAtHidden = (side === 'left' && ui.appZonesCollapsed.left) || (side === 'right' && ui.appZonesCollapsed.right)
  pendingPlace.set(p.id, zone)
  if (ui.appZonesCollapsed.left || ui.appZonesCollapsed.right) {
    // 收起期间的拖放要能活过展开（见 droppedWhileCollapsed）：静息树里它坐在别的栏
    const resting = restSnap?.slices.get(panelId(p.id))
    if (resting && resting !== side) droppedWhileCollapsed.set(p.id, zone)
  }
  if (aimingAtHidden) {
    // 瞄到已收起的栏 → 先把它展开再落位（可见因果）。既不静默改判到相邻栏（骗人）；也不把板块吞进不可见的栏（实测过的丢板）。展开走已验证精确还原的那条路
    ui.toggleAppZoneCollapsed(side as 'left' | 'right')
    window.setTimeout(() => ui.unstashNode(p.id), 0)
    return
  }
  ui.unstashNode(p.id)
}

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown, true)
  window.removeEventListener('offline', probeNow)
  document.removeEventListener('visibilitychange', onVisibilityProbe)
  window.removeEventListener('openaziya:dock-activate-node', onDockActivateRequest)
  window.removeEventListener('resize', onViewportResize)
  backendStateDispose?.()
  backendStateDispose = null
  if (viewportResizeTimer != null) { window.clearTimeout(viewportResizeTimer); viewportResizeTimer = null }
  if (layoutMeasureTimer != null) { window.clearTimeout(layoutMeasureTimer); layoutMeasureTimer = null }
  dockResizeObserver?.disconnect()
  dockResizeObserver = null
  layoutMeasurePending = false
  themeAttrObs?.disconnect()
  themeAttrObs = null
  window.removeEventListener('pointerup', onDocPointerUp)
  window.removeEventListener('dragend', onDocDragEnd)
  if (persistTimer != null) { window.clearTimeout(persistTimer); persistTimer = null }
  if (backendTimer != null) { window.clearTimeout(backendTimer); backendTimer = null }
  if (sashLabelRaf) { cancelAnimationFrame(sashLabelRaf); sashLabelRaf = 0 }
  if (railsCheckTimer != null) { window.clearTimeout(railsCheckTimer); railsCheckTimer = null }
  layoutDispos?.dispose?.()
  layoutDispos = null
  panelCloseDispos?.dispose?.()
  panelCloseDispos = null
  if (stripClose) { document.removeEventListener('click', stripClose); stripClose = null }
  apiRef.value = null
  dockReady.value = false
  registerShellAppAutomationHost(null)
  delete (window as any).__appDockFlushLayout
  // 收起是**会话内视图开关**: 组件销毁即回落展开态（dockview 可见性随组件消亡, 标志位必须同步；否则重挂载后按钮图标与实际布局漂移）
  if (ui.appZonesCollapsed.left) ui.toggleAppZoneCollapsed('left')
  if (ui.appZonesCollapsed.right) ui.toggleAppZoneCollapsed('right')
})

/* 重置应用布局（2026-09-21 用户定稿新口径）: 把**全部板块收进圆形暂存浮窗**，dock 清空露出纯骨架 ——；不再重建默认三栏（旧行为等于"把板块乱排到网页上"）。静息加载态仍是保存的布局, 只有显式重置才收空 */
function resetLayout() {
  const api = apiRef.value
  ui.setAppLayout(null)
  lastPersistedJson = ''
  viewportReflow = false
  lastReflowJson = ''
  // 重置 = 展开所有收起栏并丢弃静息快照（旧快照对空 dock 无意义）
  restSnap = null
  if (ui.appZonesCollapsed.left) ui.toggleAppZoneCollapsed('left')
  if (ui.appZonesCollapsed.right) ui.toggleAppZoneCollapsed('right')
  // 无板块节点也一并入列: participants 隐藏集按 id 过滤, 拖回时才逐个落栏
  ui.setStashedNodes(allNodes.value.map((p) => p.id))
  if (!api) return
  treeOp(() => emptyDock(api))
  // 对齐 lastPersistedJson 为**去占位**空树序列化: 挡住 clear 触发的防抖持久化把"空快照"写回覆盖；null 口径（null 时 tryRestore 直接跳过回灌, 刷新后仍保持纯骨架 + 全量胶囊）
  try { lastPersistedJson = JSON.stringify(stripRailsFromJson(api.toJSON())) } catch { /* ignore */ }
  ensureRails()
}

/** 保存布局快照: 当前 dock 树（含栏归属侧车）+ 暂存名单 → 单槽覆盖写。 */
function saveLayoutSnapshot() {
  const api = apiRef.value
  const fresh = api ? snapshotForStore(api) : null
  const tree = fresh ?? ui.appLayout
  if (!tree || typeof tree !== 'object' || typeof (tree as any).grid !== 'object') {
    toastBus.showToast('warning', '当前没有可保存的布局（工作区还是空的）')
    return
  }
  const snap = { v: 1, savedAt: Date.now(), tree, stash: [...(ui.stashedNodes || [])] }
  try {
    localStorage.setItem(LAYOUT_SNAPSHOT_KEY, JSON.stringify(snap))
  } catch (e) { logger.warn('AppDock', '布局快照写入 localStorage 失败:', e) }
  pushUiStateKey(LAYOUT_SNAPSHOT_KEY)
  hasLayoutSnapshot.value = true
  toastBus.showToast('success', '布局已保存，随时可还原')
}

/** 还原布局快照: 暂存名单按当前图过滤后整组回放; dock 树走 ui.appLayout watcher 重灌。 */
function restoreLayoutSnapshot() {
  const snap = readLayoutSnapshot()
  if (!snap) { toastBus.showToast('warning', '还没有保存过布局'); return }
  const known = new Set(allNodes.value.map((p) => p.id))
  const stash = (Array.isArray(snap.stash) ? snap.stash : []).map(String).filter((id) => known.has(id))
  ui.setStashedNodes(stash)
  ui.setAppLayout(snap.tree)
  toastBus.showToast('success', '已还原保存的布局')
}

/* 恢复出厂布局 = 回「首次建栏」口径: 暂存集合回**未初始化**（默认 = 无界面内容的编排型；节点）、布局快照清空 → 空 dock 走 syncLayout 的 buildInitial 分支按声明 zone 重建默认；三栏。与「收空」（全部收进暂存区、露出纯骨架, resetLayout）是两个动作 */
function factoryResetLayout() {
  const api = apiRef.value
  placedIntent.clear()
  pendingPlace.clear()
  collapsedEmptyIds = null
  restSnap = null
  lastPersistedJson = ''
  viewportReflow = false
  lastReflowJson = ''
  // 恢复出厂一并清掉本图的用户拖拽缓存 —— 回预设或默认三栏
  layoutAside.clear(String(window.__NODE_PAGE || ''))
  // 收起态先展开（同 resetLayout 口径）: 重建必须以全量树为起点
  if (ui.appZonesCollapsed.left) ui.toggleAppZoneCollapsed('left')
  if (ui.appZonesCollapsed.right) ui.toggleAppZoneCollapsed('right')
  ui.setAppLayout(null)
  // 恢复出厂 = 暂存集合一并回到默认口径：定盘后默认集（无板编排型）可信；未定盘时不许写盘（会固化错误默认集），保持 null 让 initStashIfNeeded 定盘后重初始化
  if (capsReady.value || ui.stashedNodes !== null) ui.setStashedNodes(capsReady.value ? computeDefaultStashIds() : ui.stashedNodes)
  if (!api) return
  treeOp(() => emptyDock(api))
  syncLayout()
  toastBus.showToast('success', '已恢复出厂布局（默认三栏）')
}

/* ── Agent 自动化宿主（shell_app_* 三条命令的落点，语义与拖拽同源） ─────────── */
function appMoveBlock(nodeId: string, zone: 'left' | 'right' | 'main' | 'bottom') {
  const api = apiRef.value
  if (!api || !dockReady.value) throw new Error('应用工作区尚未就绪，稍后再试')
  const z: Zone = zone === 'main' ? 'center' : zone
  // 自动化可拿 type / title 引用应用块（实测 shell_app_block_move 传 trae.chat，真实 id 是 n_chat）；
  // 解析不到才报错；解析出的真身若在暂存区，走与「拖出胶囊落栏」同一条路（意图 + unstash）
  const hit = resolveAppBlockId(nodeId, allNodes.value, ui.stashedNodes)
  if (!hit) throw new Error(`找不到应用块：${nodeId}`)
  const realId = hit.id
  const part = participants.value.find((p) => p.id === realId)
  if (!part) {
    pendingPlace.set(realId, z)
    ui.unstashNode(realId)
    persistNow()
    return
  }
  const existing = api.panels.find((p) => p.id === panelId(realId))
  if (existing) treeOp(() => api.removePanel(existing))
  pendingPlace.set(realId, z)
  mountParticipant(part)
  persistNow()
}
function appResizeColumn(column: 'left' | 'right' | 'main', width: number) {
  const api = apiRef.value
  if (!api || !dockReady.value) throw new Error('应用工作区尚未就绪，稍后再试')
  const json = api.toJSON() as any
  let root = json?.grid?.root
  if (!root || root.type !== 'branch' || !Array.isArray(root.data)) throw new Error('当前布局没有可调的列结构')
  while (root.type === 'branch' && root.data.length === 1) root = root.data[0]
  if (!root || root.type !== 'branch' || !Array.isArray(root.data) || root.data.length < 2) throw new Error('当前布局没有可调的列结构')
  const target = column === 'main' ? 'mid' : column
  const zoneByPanel = railZoneByPanel()
  const sides = root.data.map((child: any) => columnSide(child, zoneByPanel))
  const idx = sides.indexOf(target as 'left' | 'right' | 'mid')
  if (idx < 0) throw new Error(`当前布局里没有${column === 'main' ? '中' : column}栏列`)
  // 列宽一律写像素（fromJSON 按 px 解析，见 applyDefaultProportions 头注）；其余列按原比例分摊余宽
  const W = Math.max(360, hostViewport().width)
  const px = column === 'main' ? Math.max(240, Math.round(width)) : Math.max(120, Math.min(Math.round(width), W - 240))
  let restTotal = 0
  root.data.forEach((child: any, i: number) => { if (i !== idx) restTotal += Math.max(0, Number(child.size) || 0) })
  const restW = Math.max(160, W - px)
  root.data.forEach((child: any, i: number) => {
    if (i === idx) { child.size = px; return }
    const share = restTotal > 0 ? Math.max(0, Number(child.size) || 0) / restTotal : 1 / Math.max(1, root.data.length - 1)
    child.size = Math.max(80, Math.round(restW * share))
  })
  treeOp(() => api.fromJSON(json))
  persistNow()
}
function appResetLayout() {
  if (!apiRef.value || !dockReady.value) throw new Error('应用工作区尚未就绪，稍后再试')
  factoryResetLayout()
  // 回传重置瞬间的装配事实（暂存集合 / 参与者 / 面板数 / 无板类型 / 注册表读数），Agent 可据此判断「少挂了谁」
  const firstNode = ((flow.nodes.value || []) as any[])[0] as { type?: unknown } | undefined
  return {
    stashedNodes: Array.isArray(ui.stashedNodes) ? [...ui.stashedNodes] : null,
    participantCount: participants.value.length,
    panelCount: apiRef.value.panels.length,
    capsReady: capsReady.value,
    registrySize: listNodeCapabilities().length,
    flowNodeCount: ((flow.nodes.value || []) as any[]).length,
    noBoardTypes: [...new Set(allNodes.value.filter((p) => !p.hasBoard).map((p) => p.type))],
    freshBoardFirstNode: firstNode ? nodeBlockType({ id: 'probe', type: String(firstNode.type || ''), data: {} }) : '(no nodes)',
  }
}
const STATUS_STRIP_KEY = 'openaziya.appStatusStrip'
type StripMap = Record<string, StatusStripPlacement>
type StripDoc = { byPanel: StripMap; lastByPanel: StripMap; textByPanel: Record<string, StripTextValue> }
const stripCtx = ref({ visible: false, x: 0, y: 0, panelId: '', placement: 'top' as StatusStripPlacement })
const stripTextRef = ref<Record<string, StripTextValue>>({})
let stripLast: StripMap = {}
let stripClose: (() => void) | null = null
// 页签组件拿到的 nodeId 是裸 id，而设置表按面板 id（panel:xxx）存 —— 这里做一次翻译，
// 否则「显示文字」的开关永远查不到那枚页签（截图里勾着却依旧没字就是这个断点）。
const stripTextForTabs = computed<Record<string, StripTextValue>>(() => {
  const out: Record<string, StripTextValue> = {}
  for (const [pid, v] of Object.entries(stripTextRef.value)) {
    const nid = nodeIdOfPanel(pid)
    if (nid) out[nid] = v
  }
  return out
})
provide(DOCK_STRIP_TEXT_KEY, stripTextForTabs)

// 右键「显示文字 / 选激活的主体才显示」作用于整个堆叠组，不是被右键的那单枚：
// 组里所有 panel 写同一份 mode，切到组内别的 tab 不必再设一遍。
// 设置表的键仍是 panel id（panel:xxx），页签拿裸 nodeId 由 stripTextForTabs 翻译。
function groupPanelIdsOf(pid: string): string[] {
  const api = apiRef.value
  if (!api) return [pid]
  const panel: any = api.panels.find((p: any) => String(p.id) === pid)
  const members: string[] = Array.isArray(panel?.group?.panels)
    ? panel.group.panels.map((p: any) => String(p.id)).filter(Boolean)
    : []
  return members.length > 0 ? members : [pid]
}

function readStripDoc(): StripDoc {
  let raw = readHydratedUserSetting(STATUS_STRIP_KEY)
  if (!raw) { try { raw = localStorage.getItem(STATUS_STRIP_KEY) } catch { raw = null } }
  const empty: StripDoc = { byPanel: {}, lastByPanel: {}, textByPanel: {} }
  if (!raw) return empty
  try {
    const doc = JSON.parse(raw) as Partial<StripDoc>
    const pick = (src: unknown): StripMap => {
      const out: StripMap = {}
      if (!src || typeof src !== 'object') return out
      for (const [id, v] of Object.entries(src as Record<string, unknown>)) {
        if (v === 'top' || v === 'bottom' || v === 'left' || v === 'right' || v === 'hidden') out[id] = v
      }
      return out
    }
    const text: Record<string, StripTextValue> = {}
    if (doc.textByPanel && typeof doc.textByPanel === 'object') {
      for (const [id, v] of Object.entries(doc.textByPanel)) {
        if (typeof v === 'boolean' || v === 'all' || v === 'active' || v === 'off') text[id] = v
      }
    }
    return { byPanel: pick(doc.byPanel), lastByPanel: pick(doc.lastByPanel), textByPanel: text }
  } catch { return empty }
}
function writeStripDoc(doc: StripDoc): void {
  const raw = JSON.stringify(doc)
  rememberHydratedUserSetting(STATUS_STRIP_KEY, raw)
  try { localStorage.setItem(STATUS_STRIP_KEY, raw) } catch { /* 离线兜底：内存已记 */ }
  pushUserSettingsKey(STATUS_STRIP_KEY)
}
function hydrateStripExtras(): void {
  const doc = readStripDoc()
  stripLast = doc.lastByPanel
  stripTextRef.value = doc.textByPanel
}
function readStripMap(): StripMap {
  return readStripDoc().byPanel
}
function stripPlacementOf(panelId: string): StatusStripPlacement {
  // 摆放是整组属性：读组内规范值，不按被右键那枚单独查 —— 老存档里同组各枚不一致时也能统一
  return groupPlacementOfMembers(groupPanelIdsOf(panelId), readStripMap()) || 'top'
}
hydrateStripExtras()
function restoreStatusStrips(): void {
  const api = apiRef.value
  if (!api || !dockReady.value) return
  hydrateStripExtras()
  const map = readStripMap()
  const items: Array<{ panel: any; placement: StatusStripPlacement }> = []
  const seenGroups = new Set<string>()
  for (const p of api.panels) {
    const members = groupPanelIdsOf(String(p.id))
    // 组头是整组共用的：一组只 apply 一次。逐枚 apply 会让最后一枚的旧值盖回 hideHeader，
    // 用户刚设的「不隐藏」就是这样在使用态被翻回隐藏的。
    const key = members.slice().sort().join('|')
    if (seenGroups.has(key)) continue
    seenGroups.add(key)
    const v = groupPlacementOfMembers(members, map)
    if (v) items.push({ panel: p, placement: v })
  }
  if (items.length) applyGroupHeaders(items)
}
function resolveStripPanel(want: string): any | null {
  const api = apiRef.value
  if (!api) return null
  const exact = api.panels.find((p) => p.id === want || p.title === want)
  if (exact) return exact
  const fuzzy = api.panels.filter((p) => (p.title || '').includes(want))
  return fuzzy.length === 1 ? fuzzy[0] : null
}
function applyGroupHeaders(items: Array<{ panel: any; placement: StatusStripPlacement }>, editing = editable.value): void {
  const api = apiRef.value
  if (!api) return
  for (const { panel, placement } of items) {
    const pos = stripHeaderPosition(placement)
    if (!pos) continue
    const groupApi = (panel?.api as any)?.group?.api
    if (groupApi && typeof groupApi.setHeaderPosition === 'function') {
      try { groupApi.setHeaderPosition(pos) } catch { /* 组已拆/关闭：交给 JSON 兜底 */ }
    }
  }
  const json = api.toJSON() as any
  for (const { panel, placement } of items) {
    const pid = String(panel.id)
    const hide = isStripHeaderHidden(placement, editing)
    visitGroups(json, (g) => {
      if (!Array.isArray(g.views) || !g.views.includes(pid)) return
      if (hide) g.hideHeader = true
      else delete g.hideHeader
      const pos = stripHeaderPosition(placement)
      if (pos) g.headerPosition = pos
    })
  }
  treeOp(() => api.fromJSON(json))
}
function visitGroups(json: any, fn: (group: any) => void): void {
  const walk = (n: any): void => {
    if (!n) return
    if (n.type === 'leaf' && n.data && typeof n.data === 'object') { fn(n.data); return }
    if (Array.isArray(n.data)) for (const c of n.data) walk(c)
  }
  walk(json?.grid?.root)
}
function stripRect(panelId: string): { x: number; y: number; w: number; h: number } | null {
  const panel: any = apiRef.value?.panels.find((p) => p.id === panelId)
  const el = panel?.group?.element?.querySelector?.('.dv-tabs-and-actions-container') as HTMLElement | null
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
}
async function applyStatusStrip(input: { panel?: string; placement: StatusStripPlacement }) {
  const api = apiRef.value
  if (!api || !dockReady.value) throw new Error('应用工作区尚未就绪，稍后再试')
  const map = readStripMap()
  const targets: any[] = []
  if (input.panel) {
    const p = resolveStripPanel(input.panel)
    if (!p) throw new Error(`找不到面板：${input.panel}`)
    targets.push(p)
  } else {
    for (const p of api.panels) if (!isRailId(p.id)) targets.push(p)
  }
  const results: Array<{ panel: string; placement: StatusStripPlacement; visible: boolean; rect: { x: number; y: number; w: number; h: number } | null }> = []
  const editing = editable.value
  for (const p of targets) {
    // 整组统一写：右键其中一枚，同组每枚都记同一个摆放值（含 hidden），
    // 否则同组别的枚留着旧值，切态恢复时会把整组盖回旧状态。
    writeGroupPlacement(map, stripLast, groupPanelIdsOf(String(p.id)), input.placement)
  }
  const seenGroups = new Set<string>()
  const groupItems = targets.filter((p) => {
    const key = groupPanelIdsOf(String(p.id)).slice().sort().join('|')
    if (seenGroups.has(key)) return false
    seenGroups.add(key)
    return true
  })
  applyGroupHeaders(groupItems.map((panel) => ({ panel, placement: input.placement })))
  writeStripDoc({ byPanel: map, lastByPanel: stripLast, textByPanel: stripTextRef.value })
  await nextTick()
  for (const p of targets) {
    const pid = String(p.id)
    // fromJSON 会换掉 panel 实例：按 id 重新取活对象量 rect
    const live: any = api.panels.find((x) => x.id === pid) || p
    // 编辑中 hidden 不实际隐藏（只记档），回报真实可见性
    const visible = isStripHeaderVisible(input.placement, editing)
    results.push({
      panel: live.title || pid,
      placement: input.placement,
      visible,
      rect: visible ? stripRect(pid) : null,
    })
  }
  return results
}
function closeStripCtx(): void {
  stripCtx.value.visible = false
  if (stripClose) { document.removeEventListener('click', stripClose); stripClose = null }
}
function onStripSelect(action: StripMenuAction): void {
  const pid = stripCtx.value.panelId
  closeStripCtx()
  if (!pid) return
  if (action === 'text' || action === 'text-active') {
    const current = stripTextModeOf(stripTextRef.value[pid])
    const next: StripTextMode = action === 'text'
      ? (current === 'off' ? 'all' : 'off')
      : (current === 'active' ? 'all' : 'active')
    const patch = { ...stripTextRef.value }
    // 整组统一：同组每枚都写同一 mode，切到组内别的面板不用再设一遍
    for (const memberPid of groupPanelIdsOf(pid)) patch[memberPid] = next
    stripTextRef.value = patch
    writeStripDoc({ byPanel: readStripMap(), lastByPanel: stripLast, textByPanel: stripTextRef.value })
    return
  }
  const next = action === 'hidden' && stripPlacementOf(pid) === 'hidden'
    ? toggleStripPlacement('hidden', groupLastOfMembers(groupPanelIdsOf(pid), stripLast))
    : action
  void applyStatusStrip({ panel: pid, placement: next })
}
function onDockContextMenu(e: MouseEvent): void {
  const t = e.target as HTMLElement | null
  const tab = t?.closest?.('.dv-tab') as HTMLElement | null
  if (!tab || !rootEl.value?.contains(tab)) return
  const pid = tab.getAttribute('data-tab-panel-id') || ''
  if (!pid || isRailId(pid)) return
  e.preventDefault()
  e.stopPropagation()
  if (stripClose) document.removeEventListener('click', stripClose)
  stripCtx.value = { visible: true, x: e.clientX, y: e.clientY, panelId: pid, placement: stripPlacementOf(pid) }
  stripClose = closeStripCtx
  setTimeout(() => { if (stripClose) document.addEventListener('click', stripClose) }, 0)
}

async function appResizePanel(input: { panel: string; width?: number; height?: number }) {
  const api = apiRef.value
  if (!api || !dockReady.value) throw new Error('应用工作区尚未就绪，稍后再试')
  const want = String(input.panel || '').trim()
  if (!want) throw new Error('panel 必填：面板标题或面板 id')
  // 切应用态后板块可能还躺在暂存区（Board 未加载完就被默认暂存规则收走）：按标题找到节点后走与拖出胶囊同一条 unstash 路，再轮询等挂载（最多 10 秒）
  let exact: any = null
  let fuzzy: any[] = []
  let unstashed = false
  const tryUnstashByTitle = (t: string): boolean => {
    const cands = allNodes.value.filter((p) => p.title === t || (p.title || '').includes(t))
    if (cands.length !== 1 || !cands[0].hasBoard) return false
    const part = cands[0]
    const z = (part.zone === 'center' ? 'main' : part.zone) as 'left' | 'right' | 'main' | 'bottom'
    try { appMoveBlock(part.id, z); return true } catch { return false }
  }
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    exact = api.panels.find((p) => p.title === want || p.id === want)
    fuzzy = exact ? [] : api.panels.filter((p) => (p.title || '').includes(want))
    if (exact || fuzzy.length) break
    if (!unstashed) unstashed = tryUnstashByTitle(want)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  if (!exact && fuzzy.length > 1) throw new Error(`面板标题命中多个，请用完整标题：${fuzzy.map((p) => p.title || p.id).join('、')}`)
  const target = exact || fuzzy[0]
  if (!target) throw new Error(`找不到面板：${want}。当前面板：${api.panels.map((p) => p.title || p.id).join('、') || '（无）'}`)
  const json = api.toJSON() as any
  const root = json?.grid?.root
  if (!root) throw new Error('当前布局没有可调结构')
  let path: any[] | null = null
  const visit = (node: any, trail: any[]): boolean => {
    if (!node) return false
    if (node.type === 'leaf' && Array.isArray(node.data?.views) && node.data.views.includes(target.id)) { path = [...trail, node]; return true }
    if (!Array.isArray(node.data)) return false
    for (const child of node.data) if (visit(child, [...trail, node])) return true
    return false
  }
  visit(root, [])
  if (!path) throw new Error(`面板结构定位失败：${target.title || target.id}`)
  const leafPath: any[] = path
  // 宽 = 最近一级横向分支的孩子（列界），高 = 最近一级纵向分支的孩子（行界）；branch 序列化不带 orientation，轴向真相源 = grid.orientation（根轴）逐层交替 —— 按「根恒横向」的深度奇偶猜会在单列纵堆布局把宽度写进行高（实测 rect.w 恒不变、height 反而变）
  const gridOri = String(json?.grid?.orientation || 'HORIZONTAL').toUpperCase() === 'VERTICAL' ? 'VERTICAL' : 'HORIZONTAL'
  const axisAt = (depth: number) => (depth % 2 === 0 ? gridOri : gridOri === 'HORIZONTAL' ? 'VERTICAL' : 'HORIZONTAL')
  const ownerOf = (orient: string) => {
    for (let i = path!.length - 1; i >= 1; i--) {
      const parent = path![i - 1]
      const eff = String(parent.orientation || '').toUpperCase() || axisAt(i - 1)
      if (eff === orient) return { node: path![i], parent }
    }
    return null
  }
  // 分配基数用该分栏自身实际总额（children size 之和），不用视口宽高 —— 嵌套分栏只占视口一部分，按视口总额算会把请求按比例缩水（实测 height=250 → 125）
  const applySplit = (siblings: any[], target: any, req: unknown, minSelf: number) => {
    const total = siblings.reduce((a: number, s: any) => a + Math.max(0, Number(s.size) || 0), 0)
    const px = Math.max(minSelf, Math.min(Math.round(Number(req)), total - 80 * Math.max(0, siblings.length - 1)))
    let restTotal = 0
    siblings.forEach((sib: any) => { if (sib !== target) restTotal += Math.max(0, Number(sib.size) || 0) })
    const rest = Math.max(80 * Math.max(0, siblings.length - 1), total - px)
    siblings.forEach((sib: any) => {
      if (sib === target) { sib.size = px; return }
      const share = restTotal > 0 ? Math.max(0, Number(sib.size) || 0) / restTotal : 1 / Math.max(1, siblings.length - 1)
      sib.size = Math.max(80, Math.round(rest * share))
    })
  }
  if (input.width != null) {
    const owner = ownerOf('HORIZONTAL')
    const viewsOf = (n: any): string[] => (Array.isArray(n?.data?.views) ? n.data.views : [])
    const isRailNode = owner && viewsOf(owner.node).length > 0 && viewsOf(owner.node).every((v: string) => isRailId(v))
    if (!owner) throw new Error('该面板独占当前布局整行（宽度即整个应用区），没有可单独调整的列宽')
    if (owner.parent === root && isRailNode) throw new Error('该面板是外栏占位，宽度请用 shell_app_column_resize 调外栏')
    applySplit(owner.parent.data, owner.node, input.width, 120)
  }
  if (input.height != null) {
    const owner = ownerOf('VERTICAL')
    if (!owner || owner.node !== leafPath[leafPath.length - 1]) throw new Error(`面板「${target.title || target.id}」独占当前列的整段高度，高度不可单独调`)
    applySplit(owner.parent.data, owner.node, input.height, 80)
  }
  treeOp(() => api.fromJSON(json))
  persistNow()
  let rect: any = null
  for (let i = 0; i < 20; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 50))
    const live = api.panels.find((p) => p.id === target.id) || target
    rect = (live as any).group?.element?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) break
  }
  return {
    panel: target.title || target.id,
    width: rect ? Math.round(rect.width) : null,
    height: rect ? Math.round(rect.height) : null,
    rect: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) } : null,
  }
}
</script>

<template>
  <div ref="rootEl" class="app-dock" :class="{ 'app-dock--edit': editable }" data-app-dock @contextmenu="onDockContextMenu">
    <!-- F-P0-01（2026-11-07 立横幅）→ 2026-11-09 用户裁定「撤掉横幅，只写日志」：断连落 offline / 恢复连上各往统一日志记一条（顶部「日志」窗可见），运行态不再常驻横幅；「空面板 ≠ 没有数据」的语义仍由 backend-offline.ts 那张文案表负责（冷启动列表等仍在用）。 -->
    <!-- PM 十次迭代 Part 3: 原右上角 toolbar（浅蓝「编辑中 · 布局可调」+ 重置按钮）已移除 ——
         它绝对定位压在 dockview 面板上遮挡编辑; 重置入口下沉到可拖动的暂存区浮窗内。 -->
    <!-- 后端启动失败横幅：主进程判定重拉用尽后推送（backend:state）；与 2026-11-09「撤掉横幅，只写日志」裁定不同 —— 那时没有自动重拉，断连是常态；现在重拉 5 次都失败才出现，直到后端恢复才消失 -->
    <div v-if="backendDownBanner" class="app-dock__backend-banner" role="alert">
      <span class="app-dock__backend-banner__t">{{ backendDownBanner.reason }}{{ backendDetail ? ` —— ${backendDetail}` : '' }}</span>
    </div>
    <div class="app-dock__grid">
      <DockviewVue
        v-if="dockMountable"
        :components="components"
        :default-tab-component="dockDefaultTab"
        :theme="dockTheme"
        @ready="onReady"
      />
      <!-- 从胶囊拖出的落点提示（编辑态）：命中某一栏时只点亮那一栏并写明板块名；
           模型未就绪/指针在网格外时退回整片虚线（仅表示「在工作区内」） -->
      <div
        v-if="editable && chipDragActive && dropBand"
        class="app-dock__drop-band"
        :style="{ left: dropBand.left + 'px', width: dropBand.width + 'px' }"
        aria-hidden="true"
      >
        <span class="app-dock__drop-band-label">放「{{ dropBand.title }}」→ {{ ZONE_LABEL[dropBand.zone] }}</span>
      </div>
      <div v-else-if="editable && chipDragActive" class="app-dock__drop-hint" aria-hidden="true" />
    </div>
    <!-- 编辑态底部抽屉（macOS Dock 样式; 原「暂存区浮窗胶囊」2026-10-26 改版）:
         暂存芯片拖出落栏 / 拖 tab 回抽屉收纳; 四枚布局动作（保存/还原/收空/恢复出厂）。 -->
    <StashDock
      v-if="editable"
      ref="stashRef"
      :items="stashItems"
      :target-active="tabDragging"
      :has-snapshot="hasLayoutSnapshot"
      @place="onPlaceFromStash"
      @chip-drag="onChipDrag"
      @reset="resetLayout"
      @save="saveLayoutSnapshot"
      @restore="restoreLayoutSnapshot"
      @factory="factoryResetLayout"
    />
    <AppStatusStrip
      :visible="stripCtx.visible"
      :x="stripCtx.x"
      :y="stripCtx.y"
      :placement="stripCtx.placement"
      :editing="editable"
      :text-mode="stripTextModeOf(stripTextRef[stripCtx.panelId])"
      @select="onStripSelect"
      @close="closeStripCtx"
    />
  </div>
</template>

<style scoped>
.app-dock {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-color, var(--an-background, #f5f6f8));
}
/* F-P0-01 断连横幅的样式一族已随 2026-11-09「撤掉横幅，只写日志」裁定整族撤除；
   断连/恢复的读数改走统一日志（见 checkBackend 附近那格头注）。 */
/* 后端启动失败横幅（主进程 backend:state 驱动）：红底单行，压在 dockview 之上 */
.app-dock__backend-banner {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  padding: 6px 12px;
  background: var(--an-danger-bg, rgba(255, 69, 58, 0.12));
  color: var(--an-danger-fg, #b3261e);
  font: 12px var(--font-family-body);
  border-bottom: 1px solid color-mix(in srgb, var(--an-danger, #ff453a) 25%, transparent);
}
.app-dock__backend-banner__t {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-dock__grid {
  position: relative;
  flex: 1;
  min-height: 0;
  min-width: 0;
}
.app-dock__grid > :deep(.dv-dockview),
.app-dock__grid > :deep(*:first-child) {
  width: 100%;
  height: 100%;
}
/* 拖出胶囊时的落点提示（仅视觉，不拦截事件） */
.app-dock__drop-hint {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border: 1px dashed color-mix(in srgb, var(--accent, #2d9089) 45%, transparent);
  background: color-mix(in srgb, var(--accent, #2d9089) 4%, transparent);
}
/* 命中具体某一栏：只点亮那一列 + 顶部写明「放哪个板块 → 哪一栏」 */
.app-dock__drop-band {
  position: absolute;
  top: 0;
  bottom: 0;
  pointer-events: none;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 10px;
  border: 1px dashed var(--an-primary, #2d9089);
  border-radius: var(--an-radius-md);
  background: color-mix(in srgb, var(--an-primary, #2d9089) 9%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--an-primary, #2d9089) 18%, transparent);
}
.app-dock__drop-band-label {
  padding: 3px 10px;
  border-radius: var(--an-radius-pill);
  background: var(--an-primary, #2d9089);
  color: var(--an-primary-foreground, #fff);
  font: 600 11px var(--font-family-body);
  white-space: nowrap;
  max-width: calc(100% - 12px);
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 占位栏（RailPanel）所在组隐藏 tab 栏 → 呈现为纯占位框（:has 选择 Chrome 105+/Electron 33） */
.app-dock :deep(.dv-groupview:has(.rail-panel) > .dv-tabs-and-actions-container) {
  display: none;
}
/* 使用中: 隐藏板块 tab 上的 X（收进暂存区是编辑态语义; 七报: X = 还原到暂存区） */
.app-dock:not(.app-dock--edit) :deep(.dv-default-tab-action) {
  display: none !important;
}
/* 竖排（左/右）的文字与圆片几何统一由 core-app-dock-theme.css 管：
   这里曾有一条 display:none !important 把竖排文字整族砍掉，且比主题规则更硬，已撤除。 */
</style>
