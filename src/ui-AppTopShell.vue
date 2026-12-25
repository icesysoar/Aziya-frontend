<script setup lang="ts">
/**
 * AppTopShell.vue — 统一工作区顶栏外壳（ui-20）
 * 视觉 1:1 对齐 .design_projects/alpha-node-ui-redesign/pages/workflow-mode-switch.html
 * 设计 Token 全部走 var(--an-*)（ui-06 双主题底座已落地）；禁硬编码色值。
 * 唯一例外：品牌标自身的青底白字（#249c92 / #fff）—— 它与启动画面、任务栏图标必须是同一枚，
 * 明暗两档不许漂移，因此不走主题 token。
 *
 * 结构：左(品牌标/左栏开关 合一钮 + 浏览器/主题/设置) · 中(工作流 tabs + 新建菜单, slot 可覆盖) ·
 *      右(编排/应用切换 + 编辑/使用胶囊 + 右栏收起镜像 + 窗控)
 * 交互逻辑对齐设计稿：
 *  - 模式切换：编排态(edit.node) 隐藏编辑/使用胶囊；应用态(app) 显示胶囊
 *  - 编辑/使用胶囊：编辑=关(灰/左/「编辑中」红)，使用=开(主色/右/「使用中」)
 *  - 工作流 tabs：每个带 × 关闭；新建菜单含「新建工作流」+「最近关闭」重开
 *  - 快捷键：Ctrl+1=编排态, Ctrl+2=应用态
 * 业务动作（导出/导入/市场/运行 等）不在此外壳内置 —— 由页面经 slot 注入。
 */
import { computed, ref, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { IconNodes, IconAppWindow, IconFile } from './node-alpha-icons.ts'
import { UPDATE_RING_R, UPDATE_RING_C, updateRingOffset } from './updater-view.ts'
// 那一扇独立窗的标题与 hash 同一个来源（主进程拼 URL、渲染层认 hash 都读它，不各写一遍）
import { LOGS_TITLE } from './ui-logs-popout.ts'
import WindowControls from './ui-WindowControls.vue'
// 模块级单例轮询（3s），与 CanvasPanel/node-registry 共读同一份状态。
import { useAssistantActivity } from '../node-packages/agent/core/composable-use-assistant-activity.ts'
import type { AssistantActivityState } from '../node-packages/agent/core/composable-use-assistant-activity.ts'
import { activityKindOf, activityOperatorName, activitySourceLabel, activityTargetLabel, activityTitle, summarizePageActivities } from './agent-activity-labels.ts'
import { agentPageOps, agentLocalActivity } from '../node-packages/agent/core/agent-op-status.ts'
// 顶栏实时日志胶囊：全壳唯一日志流（提示 / 报错 / 接管广播全在里面），
// 这里只读最新一条，点击仍走 open-logs 进日志页 —— 不另造第二份通知表。
// 2026-12-25 对齐原版 Houdini Log Viewer：时间 / 外部进程 / 严重级 / 来源 / 上下文 / 消息。
import { executionLogs } from './core-execution-status.ts'
import LogSeverityBadge from './ui-LogSeverityBadge.vue'
import { formatLogTime, logContextOf, logMessageOf, logSourceOf, severityOfLog, severityTitle, type LogSeverity, type LogRowLike } from './ui-log-format.ts'
// 应用板块登记表：顶栏入口与左右栏标题统一从登记表派生
import { getAppPanel, APP_PLACEMENT_LABELS } from './app-panel-registry.ts'
export type WorkspaceMode = 'node' | 'app'
export type WorkspaceTab = { type: string; label: string; /** ui-40: 画布种类 (chat/group/kb/verify/blank) */ kind?: string; /** 读盘唯一真相源: 该工作流有未保存改动 → 页签图标变琥珀 + 图标角上一点（宽度恒定，见 .wf-tab__dirty-dot） */ dirty?: boolean }

const props = withDefaults(
  defineProps<{
    /** 品牌名：用户 2026-10-18 起不再当字标渲染，只作品牌标的 aria-label / 悬浮标题 */
    title?: string
    /** 当前工作流文件名：用户 2026-10-18 撤掉顶栏胶囊后不再渲染。
        仍保留声明 —— 否则 App.vue 的 :file-name 绑定会作为普通 attribute 落到 <header> 上。 */
    fileName?: string
    mode?: WorkspaceMode
    /** 应用态下：true=编辑中(编排可改) false=使用中(运行态) —— 对应设计稿胶囊开/关 */
    editMode?: boolean
    isDark?: boolean
    workflows?: WorkspaceTab[]
    activeWorkflow?: string
    /** 是否显示「编辑/使用」胶囊（仅应用态有意义） */
    showEditSwitch?: boolean
    /** 是否显示左右栏收起按钮（外侧壳层开关；缺省显示） */
    showPanels?: boolean
    /** 应用态：dock 左/右栏位已收起 → 按钮箭头反向 + 高亮，图标随状态更新 */
    leftCollapsed?: boolean
    rightCollapsed?: boolean
    /** 升级态（用户 2026-12-16 定的 WorkBuddy 式交互）：none=常态 available=有新版 downloading=下载中 ready=下载完待安装 */
    updateState?: 'none' | 'available' | 'downloading' | 'ready'
    /** 下载进度 0-100（驱动箭头外圈转圈，转满 = 下载完成） */
    updateProgress?: number
  }>(),
  {
    title: 'OpenAziya',
    fileName: '',
    mode: 'node',
    editMode: false,
    isDark: true,
    // 空壳裁定: 外壳不预置任何 tab —— 清单由页面注入 (App.vue topbarWorkflows = 盘上水合值)
    workflows: () => [],
    activeWorkflow: '',
    showEditSwitch: true,
    showPanels: true,
    leftCollapsed: false,
    rightCollapsed: false,
    updateState: 'none',
    updateProgress: 0,
  },
)

const emit = defineEmits<{
  (e: 'update:mode', v: WorkspaceMode): void
  (e: 'update:editMode', v: boolean): void
  (e: 'toggle-theme'): void
  (e: 'open-settings'): void
  (e: 'open-logs'): void
  (e: 'open-browser'): void
  (e: 'new-workflow'): void
  (e: 'select-workflow', type: string): void
  (e: 'close-workflow', type: string): void
  (e: 'reopen-workflow', type: string): void
  /** 拖拽排序 (用户 2026-09-16): 拖 tab 换位, 交给父组件持久化新顺序 (仅可见 tab) */
  (e: 'reorder-workflow', types: string[]): void
  /** ui-65: tab 右键菜单动作 (对齐空 UI 工作流右键参考) */
  (e: 'rename-workflow', type: string, label: string): void
  (e: 'duplicate-workflow', type: string): void
  (e: 'bookmark-workflow', type: string): void
  (e: 'save-workflow', type: string): void
  (e: 'saveas-workflow', type: string): void
  (e: 'export-workflow', type: string): void
  (e: 'export-api-workflow', type: string): void
  (e: 'clear-workflow', type: string): void
  /** 用户 2026-11-07：依赖预检只进日志 —— 重跑入口收进 tab 右键菜单，不新造常驻横幅 */
  (e: 'preflight-workflow', type: string): void
  /** 新建工作流: kind = chat/group/kb/verify/blank (空白由用户自建) */
  (e: 'new-workflow', kind?: string): void
  (e: 'toggle-left-panel'): void
  (e: 'toggle-right-panel'): void
  /** 升级态下点 logo：交给父组件弹确认 / 走升级流程 */
  (e: 'update-click'): void
}>()

const isApp = computed(() => props.mode === 'app')
const logsPanelTitle = getAppPanel('logs')?.title || LOGS_TITLE
const settingsPanelTitle = getAppPanel('settings')?.title || '设置'
const browserPanel = getAppPanel('browser')
const browserTitle = `${browserPanel?.title || '浏览器'}（${browserPanel?.description || '已装 Browser 插件'}）`
const leftPanelLabel = APP_PLACEMENT_LABELS.left
const rightPanelLabel = APP_PLACEMENT_LABELS.right

// 「不点击时实时展示最新的那一条，点击后进日志」：就是日志流最新的一条，不做 debug 过滤。
// 二次反馈：①「老是显示在最顶部」—— 跨窗回放的存量可能在本窗新日志之后才灌进来，
// 取数组末位会取到旧条目 ⇒ 按 ts 找真正最新的那条；②「滚轮回看」—— 上滑看更早、下滑看更新。
type LiveLog = LogRowLike & { ts?: number; message?: string }
const logList = computed<LiveLog[]>(() => executionLogs.value as LiveLog[])
/** 最新一条的下标（按时间挑，不按数组位置：回放会把老条目追加到末尾） */
const latestLogIndex = computed(() => {
  const all = logList.value
  if (!all.length) return -1
  let at = all.length - 1
  for (let i = all.length - 2; i >= 0; i--) {
    if ((all[i].ts || 0) > (all[at].ts || 0)) at = i
  }
  return at
})
/** 0 = 停在最新；每往上滑一格 +1（看更早的一条） */
const logCursor = ref(0)
const liveLog = computed<LiveLog | null>(() => {
  const all = logList.value
  const at = latestLogIndex.value
  if (at < 0) return null
  return all[at - logCursor.value] || all[at]
})
function onLogWheel(e: WheelEvent) {
  const at = latestLogIndex.value
  if (at < 0 || !e.deltaY) return
  const step = e.deltaY < 0 ? 1 : -1
  logCursor.value = Math.max(0, Math.min(at, logCursor.value + step))
}
/** 严重级 → 原版三档徽标（信息 / 警告 / 错误）；没有日志时走 idle（空态直标） */
const liveLogSeverity = computed<LogSeverity>(() => severityOfLog(liveLog.value?.level))
const liveLogTone = computed(() => (liveLog.value ? liveLogSeverity.value : 'idle'))
const liveLogTitle = computed(() => {
  const one = liveLog.value
  if (!one) return `${logsPanelTitle}（暂无记录，点击查看）`
  const back = logCursor.value > 0 ? `（回看往前第 ${logCursor.value} 条）` : ''
  const ctx = logContextOf(one)
  const src = logSourceOf(one)
  const parts = [logsPanelTitle, formatLogTime(one.ts), severityTitle(liveLogSeverity.value), src, ctx, logMessageOf(one)].filter(Boolean)
  return `${parts.join(' · ')}${back}（滚轮翻看）`
})

// 没有新消息时只留一枚图标（就是胶囊前方的第四颗圆钮）；新日志一到就拉长显示内容；
// 连续 20~30 秒没有新日志再收回图标。两种形态都可点，点击照旧进完整日志。
const LOG_CAP_IDLE_COLLAPSE_MS = 25000
/** 空间足够时的展开宽度（约 26 个汉字：六列字段并排时消息仍留出可读宽度） */
const LOG_CAP_FULL_WIDTH = 420
const logExpanded = ref(false)
/** 鼠标经过也算展开（用户 2026-11-15 五次反馈）：收起来时滚轮根本没内容可翻，
 *  所以鼠标一碰图标就拉长，移开再按原规则收（有空闲计时就等它到点，没有就立刻收）。 */
const logHovered = ref(false)
/** 实际是否展开：新消息的自动展开 或 鼠标悬停 */
const logCapExpanded = computed(() => logExpanded.value || logHovered.value)
/**
 * 展开宽度不许把中间的工作流页签顶走（用户 2026-11-15 六次反馈「鼠标经过页签会位移」）：
 * 布局宽度恒等于收起时的 28px —— 展开靠负 margin 抵消，向右**溢出**而不是占位；
 * 能溢出多少由「页签左沿 − 胶囊左沿还剩多少」决定：空间不够就少展开，绝不位移页签。
 */
const logCapWidth = ref(LOG_CAP_FULL_WIDTH)
const logCapRef = ref<HTMLElement | null>(null)
const tabsWrapRef = ref<HTMLElement | null>(null)
function measureLogCapWidth(): void {
  const cap = logCapRef.value
  const tabs = tabsWrapRef.value
  if (!cap || !tabs) {
    logCapWidth.value = LOG_CAP_FULL_WIDTH
    return
  }
  const left = cap.getBoundingClientRect().left
  // 留 8px：阴影/描边不贴在页签上，观感上仍是两件东西
  const avail = tabs.getBoundingClientRect().left - left - 8
  logCapWidth.value = Math.max(28, Math.min(LOG_CAP_FULL_WIDTH, avail))
}
function onLogCapEnter(): void {
  measureLogCapWidth()
  logHovered.value = true
}
let logCollapseTimer: ReturnType<typeof setTimeout> | null = null
/** 真·最新一条的时间（不取数组末位：跨窗回放会把老条目追加到末尾） */
const latestLogTs = computed(() => {
  const at = latestLogIndex.value
  return at < 0 ? undefined : logList.value[at]?.ts
})
/**
 * 首帧（挂载时已有的存量 / 空流）不算「新消息」—— 否则一开窗就自己拉长。
 * 用 immediate + 一次性标志区分「首次求值」与「之后真来了新日志」。
 */
let logExpandedBootstrapped = false
watch(
  latestLogTs,
  (ts) => {
    if (!logExpandedBootstrapped) {
      logExpandedBootstrapped = true
      return
    }
    if (ts === undefined) return
    // 跨窗回放/开窗拉存量会灌进几十条旧记录（ts 是几分钟前的）—— 那不算「刚来的消息」，
    // 只对真正新鲜的展开，否则一开窗就自己拉长一次。5s 足够覆盖实时转发的那点延迟。
    if (Date.now() - ts > 5000) return
    measureLogCapWidth()
    logExpanded.value = true
    if (logCollapseTimer) clearTimeout(logCollapseTimer)
    logCollapseTimer = setTimeout(() => {
      logCollapseTimer = null
      logExpanded.value = false
    }, LOG_CAP_IDLE_COLLAPSE_MS)
  },
  { immediate: true },
)
// 窗口变窄时页签会往左挪：展开中要跟着收窄，否则会盖到页签上
function onLogCapResize(): void {
  if (logCapExpanded.value) measureLogCapWidth()
}
onMounted(() => window.addEventListener('resize', onLogCapResize))
onUnmounted(() => {
  window.removeEventListener('resize', onLogCapResize)
  if (logCollapseTimer) clearTimeout(logCollapseTimer)
})

// 被机器面/接管助手操作中的工作流 tab 外框高亮：活动状态单例轮询（3s），
// page 匹配的 tab 挂 assistant class。单节点调试（page=null）不参与 tab 高亮 ——
// 它没有「哪张图」可说，如实不显示比指错一张强（§1.6）。
// 两个人各动一张图时是两枚点两种颜色，不是后一位把前一位顶掉。
const { activities: assistantActivities } = useAssistantActivity()
/** 一条活动落在哪张图（page 为空的接管工具调用归到眼前打开的页签，与 node_agent_op 同口径） */
function pageOfActivity(a: AssistantActivityState): string | null {
  if (!a.active) return null
  if (a.page) return a.page
  return a.source === 'takeover' ? (props.activeWorkflow || null) : null
}
const activitiesByPage = computed(() => {
  const m = new Map<string, AssistantActivityState[]>()
  for (const a of assistantActivities.value) {
    const p = pageOfActivity(a)
    if (!p) continue
    const list = m.get(p)
    if (list) list.push(a)
    else m.set(p, [a])
  }
  return m
})
const assistantActivePages = computed(() => new Set(activitiesByPage.value.keys()))

/**
 * 这枚胶囊上该不该亮圆点、亮什么色。
 * 三个来源：① 接管工具活动（轮询，带色档/工具名）；② WS node_agent_op 按页记下的活动；
 * ③ 桥接动作的本地回声（执行窗先亮）。色档取**这一页那一位**的，没有档位才回落主色。
 */
function agentDotOf(type: string): { tone: number | null; title: string } | null {
  const p = agentPageOps.value.get(type) as { agentId?: string; op?: string; tone?: number } | undefined
  const acts = activitiesByPage.value.get(type) || []
  const summary = summarizePageActivities(acts)
  // 桥接动作的本地回声：执行窗先亮（page 为空时记到眼前这张图）
  const local = agentLocalActivity.value
  const viaLocal = !!local && (local.page ? local.page === type : type === props.activeWorkflow)
  if (!p && !summary && !viaLocal) return null
  const toneRaw = Number(p?.tone) || (summary ? Number(summary.tone) : NaN) || (viaLocal ? Number(local!.tone) : NaN)
  // 文案按来源分开（内部助手 / 外部 MCP 调用 / 接管操作中）；WS 帧与本地回声本属接管链路
  let title = summary?.title || ''
  if (!title && p) title = `接管操作中：${p.agentId || '接管者'}${p.op ? ` · ${p.op}` : ''}`
  if (!title && viaLocal && local) title = `接管操作中：${local.actor || '接管者'}${local.tool ? ` · ${local.tool}` : ''}`
  return {
    tone: Number.isFinite(toneRaw) && toneRaw > 0 ? toneRaw : null,
    title: title || '接管操作中',
  }
}

/** 单节点调试（无工作流页上下文）在顶栏给一枚轻提示：如实显示来源、操作者与节点类型 */
const singleNodeBadge = computed(() => {
  const acts = assistantActivities.value.filter((a) => a.active && !a.page && activityKindOf(a) !== 'takeover')
  if (!acts.length) return null
  const a = acts[acts.length - 1]
  const kind = activityKindOf(a)
  const head = kind === 'agent'
    ? `${activitySourceLabel(kind)} ${activityOperatorName(a)}`
    : activitySourceLabel(kind)
  const tone = Number(a.tone)
  return {
    tone: Number.isFinite(tone) && tone > 0 ? tone : null,
    text: `${head} · ${activityTargetLabel(a)}`,
    title: activityTitle(a),
  }
})

/**
 * 页签的 tooltip。未保存的信号在图标上（变色 + 角点），那颗挂在文字尾巴的 `*` 已退役，
 * 所以「有未保存改动」这句不能再有自己的元素、得挂到整枚页签头上 —— 否则屏上没有任何
 * 地方说得清「这一枚为什么是琥珀色」。
 * ⚠ 激活页签才显示标题；未激活那枚只剩图标（2026-11-02 定档），它的名字必须留在 tooltip 里，
 * 否则一排圆点里谁也不知道自己点到了哪一张。
 */
function tabTitle(tab: TabItem): string | undefined {
  const label = tab.type === activeType.value ? '' : tab.label
  if (!tab.dirty) return label || undefined
  return `${label ? `${label} · ` : ''}有未保存改动（Ctrl+S 保存）`
}

// 原来那枚平移滑块按 offsetLeft/offsetWidth 算，而现在文字只在激活段展开
// ⇒ 切换瞬间宽度就变了、滑块会算在旧尺寸上，索性整体去掉，避免两个真相源打架。
const modeToggleRef = ref<HTMLElement | null>(null)

// ─── 工作流 tabs：内部可见性（关闭/重开），初始来自 props ───────────────
type TabItem = WorkspaceTab & { closed?: boolean }
const tabList = ref<TabItem[]>(props.workflows.map((w) => ({ ...w })))
const activeType = ref(props.activeWorkflow)
// 最近关闭（后进先出）
const closedList = ref<WorkspaceTab[]>([])

watch(
  () => props.workflows,
  (ws) => {
    // 「最近关闭」只在父级确认后派生：本地还在而 props 里消失 = 真被关掉的那批。
    const alive = new Set((ws || []).map((w: WorkspaceTab) => w.type))
    for (const t of tabList.value) {
      if (!alive.has(t.type) && !closedList.value.some((c) => c.type === t.type)) {
        closedList.value.unshift({ type: t.type, label: t.label })
      }
    }
    tabList.value = (ws || []).map((w) => ({ ...w }))
    closedList.value = closedList.value.filter((c) => alive.has(c.type))
  },
  { deep: true },
)
watch(
  () => props.activeWorkflow,
  (v) => { if (v) activeType.value = v },
)

const visibleTabs = computed(() => tabList.value.filter((t) => !t.closed))
const trackRef = ref<HTMLElement | null>(null)

/** 当前 tab 滚入可视区（tab 增多溢出时，新建/切换后必须看得见 —— 否则观感「没反应」）。
 *  只改轨道 scrollLeft，不动页面滚动（scrollIntoView 会连带滚页面，这里避免）。 */
function scrollActiveIntoView() {
  const track = trackRef.value
  if (!track) return
  const el = track.querySelector<HTMLElement>('.wf-tab.active')
  if (!el) return
  const left = el.offsetLeft
  const right = left + el.offsetWidth
  if (left < track.scrollLeft) track.scrollLeft = Math.max(0, left - 4)
  else if (right > track.scrollLeft + track.clientWidth) track.scrollLeft = right - track.clientWidth + 4
}
watch([activeType, () => tabList.value.length], () => { void nextTick(scrollActiveIntoView) })
watch(visibleTabs, () => { void nextTick(scrollActiveIntoView) })

// 搬运 + 用户实报「关闭工作流时会收缩导致卡一下」。逐帧量到的是：
// 关之前 轨道宽 334；删掉那一格后新激活页当场塌成 26px（轨道 334→194，**一步塌掉 140**）；
// 紧接着它再花 0.28s 从 26 长回 139（轨道 194→307，又长回 113）——一塌一长就是那个「卡」。
// 新建是同一个病的镜像：新页签是**新元素**（没有过渡、一出现就是满宽 139），
// 而原来那个激活页签还在 0.28s 里往 26 塌 ⇒ 轨道先冲高 141、再缩回 108。
// 共同点：「格的增删」是瞬时的，「激活态转移」却带 0.28s 过渡。两者叠加必然先冲后收。
// 处置：**增删那一次让几何一步到位** —— pre-flush 先挂 `--no-anim`（此时还没打补丁），
// 补丁落定两帧后摘掉，之后的点击切换照常带过渡。
watch(
  visibleTabs,
  (next, prev) => {
    // 只拦「格数变化」（增 / 删都算），纯换位（拖动排序）不进来 ——
    // 换位要保留滑动手感 —— 那一路由 glidePillToActive 的逐帧贴真几何把错位压到 0
    // （拖动换位不换激活态，滑块不动；激活态跟着格走由下面的 watch 兜）
    if (next.length === prev.length) return
    const track = trackRef.value
    if (!track) return
    track.classList.add('wf-tabs--no-anim')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      track.classList.remove('wf-tabs--no-anim')
      syncPill() // 几何已一步到位，滑块当场对齐（逐帧贴真几何后无需窗口期概念）
    }))
  },
  { flush: 'pre' },
)

// 点击按页（一个轨道宽）滚动；不溢出时隐藏，只剩最后的「新建工作流」加号 ───
const canScrollLeft = ref(false)
const canScrollRight = ref(false)
function updateTabOverflow() {
  const track = trackRef.value
  if (!track) { canScrollLeft.value = false; canScrollRight.value = false; return }
  const max = track.scrollWidth - track.clientWidth
  canScrollLeft.value = track.scrollLeft > 1
  canScrollRight.value = track.scrollLeft < max - 1
}
function scrollTabs(dir: -1 | 1) {
  const track = trackRef.value
  if (!track) return
  track.scrollBy({ left: dir * track.clientWidth, behavior: 'smooth' })
}
let trackResizeObs: ResizeObserver | null = null
onMounted(() => {
  void nextTick(updateTabOverflow)
  // 轨道宽度随窗口/左右栏收放变化 → ResizeObserver 兜底；tab 增删/改名走下面的 watch
  if (trackRef.value && typeof ResizeObserver !== 'undefined') {
    trackResizeObs = new ResizeObserver(() => updateTabOverflow())
    trackResizeObs.observe(trackRef.value)
  }
})
onUnmounted(() => { trackResizeObs?.disconnect() })
watch(
  () => tabList.value.map((t) => `${t.type}:${t.label}:${t.closed ? 1 : 0}`).join('|'),
  () => { void nextTick(updateTabOverflow) },
)

// （标签立刻从轨道消失、还提前切走激活页），然后才 emit 让父级弹确认 —— 先斩后奏。
// 且确认框点「取消」后没有任何人撤销 closed，标签永远回不来。
// 现在关闭请求只上报：标签的消失由父级确认后 props.workflows 变化驱动（下方 watch）。
function closeTab(type: string) {
  emit('close-workflow', type)
}

function reopenTab(type: string) {
  // 「最近关闭」里的 tab 已被父级从清单删掉（不在 tabList），重开只上报，
  // 父级 onSelectWorkflow 对不在清单的 type 会自动补建引用页签。
  closedList.value = closedList.value.filter((c) => c.type !== type)
  emit('reopen-workflow', type)
  emit('select-workflow', type)
}

function selectWorkflow(type: string) {
  if (type === activeType.value) return
  activeType.value = type
  emit('select-workflow', type)
  // nextTick：等 Vue 把 active 类落到目标页签上再起步 —— 否则第一帧读到的还是旧 tab 的几何
  void nextTick(() => glidePillToActive())
}

// HTML5 DnD; dragover 时实时换位 (视觉即时跟随), dragend 才把最终顺序交给父组件持久化。
const dragType = ref<string | null>(null)
function onTabDragStart(e: DragEvent, tab: TabItem) {
  dragType.value = tab.type
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', tab.type)
  }
}
function onTabDragOver(e: DragEvent, tab: TabItem) {
  if (!dragType.value || tab.type === dragType.value) return
  e.preventDefault() // 允许 drop
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  reorderTab(dragType.value, tab.type)
}
function onTabDrop(e: DragEvent) { e.preventDefault() }
function onTabDragEnd() {
  if (!dragType.value) return
  dragType.value = null
  emit('reorder-workflow', visibleTabs.value.map((t) => t.type))
}
function reorderTab(fromType: string, toType: string) {
  const from = tabList.value.findIndex((t) => t.type === fromType)
  const to = tabList.value.findIndex((t) => t.type === toType)
  if (from < 0 || to < 0 || from === to) return
  const moved = tabList.value.splice(from, 1)[0]
  tabList.value.splice(to, 0, moved)
}

// 旧实现 = 「切换前预量落位几何快照 + slider 自己跑 CSS transition」——快照与 tab 真实几何
// 是两套动态（tab 在 0.28s 里插值、slider 只知道快照），漂移靠 7 层补丁追（预量/滑行窗口/
// midFlight 钉回/逐帧跟随/settle 对表……），实拍证明还会脱节。
// 现在 = **rAF 逐帧贴真实几何**：每帧读 active tab 的 offsetLeft/offsetWidth（tab 自己的
// CSS 过渡进行到哪儿，目标就是哪儿），滑块向它插值逼近。tab 与滑块在每帧上必然咬合，
// 穿帮无从发生；快照/窗口/settle 那一族补丁随之整体退役。
const pillRef = ref<HTMLElement | null>(null)
const pillVisible = ref(false)
const PILL_GLIDE_MS = 280
let pillAnimRaf = 0

/** 落定写法（每帧写 transform/width；过渡已由 JS 接管，slider 自身不再带 CSS transition）。 */
function applyPill(pos: { left: number; width: number }) {
  const pill = pillRef.value
  if (!pill) return
  pill.style.transform = `translateX(${pos.left}px)`
  pill.style.width = `${pos.width}px`
  pillVisible.value = true
}

/** 滑块此刻的实际几何（相对轨道，供插值起点用；读的是绘制中的实时盒子）。 */
function pillLivePos(): { left: number; width: number } | null {
  const pill = pillRef.value
  const track = trackRef.value
  if (!pill || !track) return null
  const pr = pill.getBoundingClientRect()
  const tr = track.getBoundingClientRect()
  return { left: pr.left - tr.left + track.scrollLeft, width: pr.width }
}

/** 逐帧贴真实几何：target 每帧都读 active tab 的**当前**盒子，滑块永远追着 tab 跑。 */
function glidePillToActive(ms = PILL_GLIDE_MS) {
  const track = trackRef.value
  if (!track) return
  const el = () => track.querySelector<HTMLElement>('.wf-tab.active')
  if (!el()) { pillVisible.value = false; return }
  cancelAnimationFrame(pillAnimRaf)
  const from = pillLivePos() ?? { left: el()!.offsetLeft, width: el()!.offsetWidth }
  const t0 = performance.now()
  const step = () => {
    const cur = el()
    if (!cur) return
    const target = { left: cur.offsetLeft, width: cur.offsetWidth }
    const k = Math.min(1, (performance.now() - t0) / ms)
    const e = 1 - Math.pow(1 - k, 3) // easeOutCubic，与旧 CSS 曲线同族
    applyPill(
      { left: from.left + (target.left - from.left) * e, width: from.width + (target.width - from.width) * e },
    )
    if (k < 1) pillAnimRaf = requestAnimationFrame(step)
  }
  step()
}

/** 无动画复位：挂载 / 换页签 / 改名 / 未保存点出现 / 窗口缩放，都以激活页签的真实盒子为准。 */
function syncPill() {
  const track = trackRef.value
  const el = track?.querySelector<HTMLElement>('.wf-tab.active')
  if (!el) { pillVisible.value = false; return }
  applyPill({ left: el.offsetLeft, width: el.offsetWidth })
}

// 激活页签的盒子宽度一旦变化（字体异步加载完成 / dirty 点 / 改名落定），滑块当场跟一帧 ——
// 旧实现这一类全部靠快照过期后再找机会补，实拍穿帮就是漏网的那次。
let activeTabResizeObs: ResizeObserver | null = null
watch(activeType, () => {
  void nextTick(() => {
    activeTabResizeObs?.disconnect()
    const el = trackRef.value?.querySelector<HTMLElement>('.wf-tab.active')
    if (el && typeof ResizeObserver !== 'undefined') {
      activeTabResizeObs = new ResizeObserver(() => syncPill())
      activeTabResizeObs.observe(el)
    }
  })
})
// 字体是异步加载的（Inter woff2）：加载完成那一帧所有 tab 的文字宽度集体变化，
// 不对一次表，激活胶囊就会停在字体加载前量出的宽度上。
if (typeof document !== 'undefined' && 'fonts' in document) {
  void (document as Document & { fonts: FontFaceSet }).fonts.ready.then(() => syncPill())
}
let onWinResizePill = () => {}
onMounted(() => {
  void nextTick(syncPill)
  onWinResizePill = () => syncPill()
  window.addEventListener('resize', onWinResizePill)
})
onUnmounted(() => {
  window.removeEventListener('resize', onWinResizePill)
  activeTabResizeObs?.disconnect()
  cancelAnimationFrame(pillAnimRaf)
})

type CtxItem = { id: string; label: string; danger?: boolean }
const ctxItems: Array<CtxItem | 'divider'> = [
  { id: 'rename', label: '重命名' },
  { id: 'duplicate', label: '复制' },
  { id: 'bookmark', label: '添加到书签' },
  'divider',
  { id: 'save', label: '保存' },
  { id: 'saveas', label: '另存为' },
  { id: 'preflight', label: '预检并记录' },
  'divider',
  { id: 'export', label: '导出' },
  { id: 'export-api', label: '导出 (API)' },
  'divider',
  { id: 'clear', label: '清除工作流', danger: true },
  'divider',
  { id: 'close', label: '关闭标签' },
  { id: 'close-left', label: '关闭左侧标签' },
  { id: 'close-right', label: '关闭右侧标签' },
  { id: 'close-others', label: '关闭其他标签' },
]
const wfCtx = ref<{ type: string; x: number; y: number } | null>(null)
function openTabCtx(e: MouseEvent, tab: TabItem) {
  // 视口内夹取 (菜单 ~176px 宽 / 全部展开 ~340px 高)
  const x = Math.min(e.clientX, window.innerWidth - 190)
  const y = Math.min(e.clientY, window.innerHeight - 350)
  wfCtx.value = { type: tab.type, x: Math.max(4, x), y: Math.max(4, y) }
}
function onCtxOutside(e: MouseEvent) {
  if (wfCtx.value && !(e.target as HTMLElement).closest('.wf-ctx-menu')) wfCtx.value = null
}
if (typeof window !== 'undefined') {
  window.addEventListener('click', onCtxOutside)
  window.addEventListener('contextmenu', onCtxOutside)
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') wfCtx.value = null })
}
onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('click', onCtxOutside)
    window.removeEventListener('contextmenu', onCtxOutside)
  }
})
/** 批量关闭 (ui-65): 逐个上报既有 close 语义 (父级对脏 tab 逐张弹确认);
 *  激活页切换交给父级 onCloseWorkflow (关的是当前页时它自会切到首个剩余)。 */
function closeMany(types: string[]) {
  for (const ty of types) {
    const tab = tabList.value.find((t) => t.type === ty)
    if (!tab) continue
    emit('close-workflow', ty)
  }
}
function closeLeftOf(type: string) {
  const vis = visibleTabs.value
  const idx = vis.findIndex((t) => t.type === type)
  if (idx > 0) closeMany(vis.slice(0, idx).map((t) => t.type))
}
function closeRightOf(type: string) {
  const vis = visibleTabs.value
  const idx = vis.findIndex((t) => t.type === type)
  if (idx >= 0 && idx < vis.length - 1) closeMany(vis.slice(idx + 1).map((t) => t.type))
}
function closeOthersOf(type: string) {
  const others = visibleTabs.value.filter((t) => t.type !== type).map((t) => t.type)
  if (others.length) closeMany(others)
}
// 内联重命名 (Electron 无 window.prompt)
const renamingType = ref<string | null>(null)
const renameValue = ref('')
const renameInputEl = ref<HTMLInputElement | null>(null)
/** v-for 内的函数 ref (模板 ref 在 v-for 里会收成数组, 不能直接用) */
function setRenameInput(el: unknown) { renameInputEl.value = (el as HTMLInputElement | null) ?? null }
function startRename(type: string) {
  const tab = tabList.value.find((t) => t.type === type)
  if (!tab) return
  renamingType.value = type
  renameValue.value = tab.label
  // 输入框顶掉图标+文案，这一格的宽度会变 ⇒ 滑块得跟着重对（在过渡窗口内逐帧跟随）
  void nextTick(() => { renameInputEl.value?.select(); syncPill() })
}
function commitRename() {
  const type = renamingType.value
  if (!type) return
  const tab = tabList.value.find((t) => t.type === type)
  const label = renameValue.value.trim()
  renamingType.value = null
  void nextTick(() => syncPill())
  if (!tab || !label || label === tab.label) return
  tab.label = label
  emit('rename-workflow', type, label)
}
function cancelRename() { renamingType.value = null; void nextTick(() => syncPill()) }
function onCtxAction(id: string) {
  const ctx = wfCtx.value
  if (!ctx) return
  wfCtx.value = null
  const t = ctx.type
  switch (id) {
    case 'rename': startRename(t); break
    case 'duplicate': emit('duplicate-workflow', t); break
    case 'bookmark': emit('bookmark-workflow', t); break
    case 'save': emit('save-workflow', t); break
    case 'saveas': emit('saveas-workflow', t); break
    case 'preflight': emit('preflight-workflow', t); break
    case 'export': emit('export-workflow', t); break
    case 'export-api': emit('export-api-workflow', t); break
    case 'clear': emit('clear-workflow', t); break
    case 'close': closeTab(t); break
    case 'close-left': closeLeftOf(t); break
    case 'close-right': closeRightOf(t); break
    case 'close-others': closeOthersOf(t); break
  }
}

function newWorkflow() {
  emit('new-workflow', 'blank')
}

// ─── 模式切换（编排/应用）─────────────────────────────────────────────
function setMode(m: WorkspaceMode) {
  if (m !== props.mode) emit('update:mode', m)
}
function toggleEdit() {
  emit('update:editMode', !props.editMode)
}
function toggleLeft() { emit('toggle-left-panel') }
function toggleRight() { emit('toggle-right-panel') }

// ─── 升级态（WorkBuddy 式）─────────────────────────────────────────
// logo 在升级态让位给向上箭头 + 外圈进度环：点一下走父组件的四步升级流程，
// 不再收起侧栏。环用 stroke-dashoffset 走 0→满，转满一圈 = 下载完成。
// 环几何/进度文案唯一出处 = updater-view.ts（设置-关于-软件更新里的环读同一份）。
const isUpdate = computed(() => props.updateState !== 'none')
const updatePctRounded = computed(() => Math.round(Math.max(0, Math.min(100, Number(props.updateProgress) || 0))))
const ringOffset = computed(() => updateRingOffset(props.updateProgress, props.updateState))
function onBrandClick() {
  if (isUpdate.value) { emit('update-click'); return }
  if (props.showPanels) toggleLeft()
}

// Ctrl+1=编排, Ctrl+2=应用
function onKey(e: KeyboardEvent) {
  if (!e.ctrlKey && !e.metaKey) return
  if (e.key === '1') { e.preventDefault(); setMode('node') }
  else if (e.key === '2') { e.preventDefault(); setMode('app') }
}
onMounted(() => { window.addEventListener('keydown', onKey) }) // Ctrl+1=编排, Ctrl+2=应用
onUnmounted(() => { window.removeEventListener('keydown', onKey) })
</script>

<template>
  <header class="ws-topbar">
    <!-- 左：品牌标 + 栏收起 + 浏览器/主题/设置（三钮 2026-10-18 由右簇迁入） -->
    <div class="ws-topbar__left">
      <!-- 品牌标 × 左栏开关 合一钮（用户 2026-11-22，学 DeepSeek harness）：
           常态只显示品牌标（青底白字与启动画面/任务栏同一枚，固定品牌色不走主题 token）；
           鼠标经过时品牌标淡出、侧栏开关图标淡入（Ghost 底同原收起钮），点击收/展左侧栏。
           showPanels=false 时退化为纯品牌标：不响应悬停、不可点，只留 aria 标识。
           位置：用户 2026-10-18 定的最左位不变，右邻让出的 8px 间隙还给日志胶囊。 -->
      <button
        class="ws-brand-toggle"
        :class="{ 'is-plain': !showPanels, 'is-update': isUpdate, 'is-downloading': updateState === 'downloading', 'is-ready': updateState === 'ready' }"
        type="button"
        :title="isUpdate ? (updateState === 'ready' ? '升级包已下载完成，点此完成升级' : updateState === 'downloading' ? `正在下载升级包… ${updatePctRounded}%` : '发现新版本，点此升级') : (showPanels ? ((leftCollapsed ? '展开' : '收起') + leftPanelLabel) : title)"
        :aria-label="isUpdate ? '升级应用' : (showPanels ? ((leftCollapsed ? '展开' : '收起') + leftPanelLabel) : title)"
        @click="onBrandClick"
      >
        <!-- 升级态：向上箭头 + 外圈进度环（下载中按百分比转，下载完转满） -->
        <span v-if="isUpdate" class="ws-brand-toggle__update" aria-hidden="true">
          <svg viewBox="0 0 28 28">
            <circle class="ws-brand-toggle__update-track" cx="14" cy="14" :r="UPDATE_RING_R" />
            <circle
              class="ws-brand-toggle__update-ring" cx="14" cy="14" :r="UPDATE_RING_R"
              :stroke-dasharray="UPDATE_RING_C" :stroke-dashoffset="ringOffset"
            />
            <path class="ws-brand-toggle__update-arrow" d="M14 18.5V9.5M14 9.5l-3.6 3.6M14 9.5l3.6 3.6" />
          </svg>
        </span>
        <span v-else class="ws-brand-toggle__logo" aria-hidden="true">
          <svg viewBox="0 0 520 520" aria-hidden="true">
            <defs>
              <clipPath id="oa-topbar-logo-clip">
                <path d="M0,184.3C0,119.8,0,87.6,12.6,62.9c11-21.7,28.7-39.3,50.3-50.3C87.6,0,119.8,0,184.3,0h151.3C400.2,0,432.5,0,457.1,12.6c21.7,11,39.3,28.7,50.3,50.3,12.6,24.6,12.6,56.9,12.6,121.4v151.3c0,64.5,0,96.8-12.6,121.4-11,21.7-28.7,39.3-50.3,50.3-24.6,12.6-56.9,12.6-121.4,12.6h-151.3c-64.5,0-96.8,0-121.4-12.6-21.7-11-39.3-28.7-50.3-50.3C0,432.5,0,400.2,0,335.7v-151.3Z" />
              </clipPath>
            </defs>
            <g clip-path="url(#oa-topbar-logo-clip)">
              <rect y=".8" width="520" height="520" fill="#249c92" />
              <path fill="#fff" d="M411,438.9c-17.9,0-35.7,0-53.6,0-10.5,0-18.6-4.6-24.4-13.3-3.5-5.2-7-10.4-10.5-15.7-3.2-4.6-7.8-5.5-12.3-2.1-10.4,7.9-21.6,14.6-33.5,20-18.4,8.3-37.7,13.1-57.9,14.3-29.3,1.8-57.2-3.9-83.7-16.6-18.3-8.8-34.7-20.5-49-34.9-28.2-28.4-45.8-62.4-52.1-101.8-7.3-45.9,2.2-88.4,28.1-127.1,18.6-27.8,43-49,73.6-62.7,26.8-12.1,55-16.2,84.2-13.9,29.9,2.3,57.2,12,82.1,28.8,11.6,7.8,22.1,17,31.7,27.2,4,4.2,9.1,4.2,13.2,0,15.5-16.1,30.9-32.1,46.4-48.1,2.9-3,6.5-4.7,10.7-4.7,21.1,0,42.2,0,63.3,0,8.7,0,13.6,9.6,8.8,17-11.3,17.5-22.7,34.9-34,52.4-15.2,23.5-30.3,47-45.4,70.6-2.5,3.8-3.6,8-3.6,12.6,0,41.6,0,83.2,0,124.8,0,7.6,5,12.5,12.7,12.5,20,0,40,0,60,0,7.5,0,12.2,4.5,12.2,12,0,12.3,0,24.7,0,37,0,7-4.9,11.9-11.9,11.9-18.4,0-36.8,0-55.1,0h0ZM294.8,261.7c-.4-23.7-7.3-43.6-22.1-60.8-26-30.2-71.1-38.9-105.9-19.7-28.1,15.4-42.8,40-45.4,71.5-2.2,25.6,5.3,48.5,21.6,68.5,29.7,36.4,82.6,41.9,118.7,11.7,22.5-18.8,32.5-43.6,33.1-71.3Z" />
            </g>
          </svg>
        </span>
        <span v-if="showPanels && !isUpdate" class="ws-brand-toggle__panel" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </span>
      </button>

      <!-- 紧凑胶囊（用户 2026-11-15 三次反馈）：浏览器/主题/设置 三枚圆形按钮收进胶囊最前方，
           彼此贴紧；后方整段是日志区（在日志范围内点任意位置都进日志）。高度对齐「节点/应用」分段，
           功能一个不少，只是把四个入口压进同一枚壳里。 -->
      <div
        class="ws-topbar__logbar"
        :style="logCapExpanded ? { marginRight: `${28 - logCapWidth}px` } : undefined"
      >
        <div class="ws-topbar__acts">
          <button class="ws-topbar__round" type="button" :title="browserTitle" @click="emit('open-browser')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
            </svg>
          </button>

          <button class="ws-topbar__round" type="button" title="切换主题" @click="emit('toggle-theme')">
            <svg v-if="isDark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="5" />
              <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
            </svg>
          </button>

          <button class="ws-topbar__round" type="button" :title="settingsPanelTitle" @click="emit('open-settings')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
            </svg>
          </button>
        </div>

        <!-- 日志区：没有新消息时收成第四颗圆钮（只剩严重级徽标 / 空态日志图标）；
             新日志到达拉长显示内容，20~30 秒无新日志自动收回；鼠标经过也会先展开（好让滚轮翻看）。
             整段范围内点击都进日志页。字段顺序同原版 Houdini 日志：时间 / 外部进程 / 严重级 / 来源 / 上下文 / 消息。 -->
        <button
          ref="logCapRef"
          class="ws-topbar__logcap"
          :class="[`is-${liveLogTone}`, { 'is-browsing': logCursor > 0, 'is-collapsed': !logCapExpanded }]"
          :style="logCapExpanded ? { width: `${logCapWidth}px` } : undefined"
          type="button"
          :title="liveLogTitle"
          :aria-label="'打开' + logsPanelTitle"
          @mouseenter="onLogCapEnter"
          @wheel.prevent.stop="onLogWheel"
          @mouseleave="logHovered = false; logCursor = 0"
          @click="emit('open-logs')"
        >
          <span v-if="liveLog" class="ws-topbar__logcap-time" aria-hidden="true">{{ formatLogTime(liveLog.ts) }}</span>
          <span v-if="liveLog && liveLog.external" class="ws-topbar__logcap-ext" title="外部进程" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="m7 9 3 3-3 3M13 15h4" />
            </svg>
          </span>
          <LogSeverityBadge v-if="liveLog" class="ws-topbar__logcap-sev" :severity="liveLogSeverity" />
          <span v-else class="ws-topbar__logcap-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="5" y="3" width="14" height="18" rx="2" />
              <path d="M9 8h6M9 12h6M9 16h4" />
            </svg>
          </span>
          <span v-if="liveLog" class="ws-topbar__logcap-src" aria-hidden="true">{{ logSourceOf(liveLog) }}</span>
          <span v-if="liveLog" class="ws-topbar__logcap-ctx" aria-hidden="true">{{ logContextOf(liveLog) }}</span>
          <span class="ws-topbar__logcap-text">{{ liveLog ? logMessageOf(liveLog) : logsPanelTitle }}</span>
          <span v-if="logCursor > 0" class="ws-topbar__logcap-back" aria-hidden="true">↑{{ logCursor }}</span>
        </button>
      </div>
    </div>

    <!-- 中：工作流 tabs + 新建（页面可经 default slot 覆盖） -->
    <div class="ws-topbar__center">
      <slot name="center">
        <!-- ui-40 第三轮: 加号移出滚动轨道 —— 原 .wf-tabs 整个 overflow:hidden,
             ① 新 tab 被裁掉看不见(观感「点了不新增」) ② 加号菜单被裁成一条(点不到类型项)。 -->
        <div ref="tabsWrapRef" class="wf-tabs">
          <!-- 用户 2026-10-03: 左翻页钮（所有 tab 最左边）—— 溢出且有左侧藏档时才现身 -->
          <button v-show="canScrollLeft" class="wf-add-btn" type="button" title="向前翻页" @click="scrollTabs(-1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          <div ref="trackRef" class="wf-tabs__track" @scroll="updateTabOverflow">
            <!-- 用户 2026-09-16 定的滑块式高亮（2026-11-02 二次确认保留）：
                 单枚白胶囊随激活页签滑过去。位置/宽度由脚本指令写（见「滑块区」注释），
                 不用 :style 绑定 —— 预制起点→终点的两段写入必须在同一个任务内完成。 -->
            <span ref="pillRef" v-show="pillVisible" class="wf-tabs__slider" aria-hidden="true"></span>
            <div
              v-for="tab in visibleTabs"
              :key="tab.type"
              class="wf-tab"
              :class="{ active: tab.type === activeType, dragging: tab.type === dragType, renaming: tab.type === renamingType, assistant: assistantActivePages.has(tab.type), dirty: tab.dirty }"
              :data-wf-type="tab.type"
              :data-tk-tone="agentDotOf(tab.type)?.tone || undefined"
              :title="tabTitle(tab)"
              draggable="true"
              @click="selectWorkflow(tab.type)"
              @contextmenu.stop.prevent="openTabCtx($event, tab)"
              @dragstart="onTabDragStart($event, tab)"
              @dragover="onTabDragOver($event, tab)"
              @drop="onTabDrop"
              @dragend="onTabDragEnd"
            >
              <!-- ui-65: 内联重命名 (Enter 提交 / Esc 取消 / 失焦提交) -->
              <input
                v-if="tab.type === renamingType"
                :ref="setRenameInput"
                v-model="renameValue"
                class="wf-tab__rename"
                type="text"
                draggable="false"
                @mousedown.stop
                @click.stop
                @dblclick.stop
                @keydown.enter.prevent="commitRename"
                @keydown.esc.prevent="cancelRename"
                @blur="commitRename"
              />
              <template v-else>
                <!-- 图标常驻、文字只有激活那枚展开（用户 2026-11-02 定档的全壳规范：
                     有图标就添加图标，没有激活的只有图标显示）。
                     图标外壳尺寸恒定 ⇒ 未激活时它就是那枚正圆的全部内容，宽度不受文字影响。 -->
                <span class="wf-tab__icon-wrap">
                  <IconFile class="wf-tab__icon" />
                  <span v-if="tab.dirty" class="wf-tab__dirty-dot" aria-hidden="true"></span>
                </span>
                <span class="wf-tab__label"><span class="wf-tab__text">{{ tab.label }}</span></span>
                <!-- 接管/机器面活动圆点（用户 2026-10-22 建议：用点而不是改整个胶囊外形） -->
                <span
                  v-if="agentDotOf(tab.type)"
                  class="wf-tab__agent-dot"
                  :data-tk-tone="agentDotOf(tab.type)?.tone || undefined"
                  :title="agentDotOf(tab.type)?.title"
                />
                <!-- 关闭钮：**常驻 DOM，由 .active 类控制宽度**（不是 v-if）。
                     原因见滑块区 —— 预量「落位后」几何时是拿 class 模拟激活态的，
                     若关闭钮由 v-if 决定，那一刻它还没挂载，量出来的胶囊就短了 16px
                     （观感：× 露在白色胶囊外面）。 -->
                <span class="wf-tab__close" title="关闭" @click.stop="closeTab(tab.type)">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l8 8M12 4L4 12" /></svg>
                </span>
              </template>
            </div>
          </div>
          <!-- 用户 2026-10-03: 右翻页钮 —— 在「新建工作流」加号左边，溢出且有右侧藏档时才现身；
               加号永远排在最后面 -->
          <button v-show="canScrollRight" class="wf-add-btn" type="button" title="向后翻页" @click="scrollTabs(1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5" /></svg>
          </button>
          <div class="wf-tabs__add">
            <!-- aziya 空壳裁定: 加号点击直接新建空白工作流, 不再弹出添加菜单;
                 全部工作流的浏览入口移至节点库「工作流」Tab (含已关闭的)。 -->
            <button class="wf-add-btn" type="button" title="新建工作流" @click="newWorkflow()">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3v10M3 8h10" /></svg>
              </button>
            </div>
        </div>
      </slot>
    </div>

    <!-- ui-65: 工作流 tab 右键菜单 (fixed 跟随右键点, 条目对齐空 UI 参考图) -->
    <div
      v-if="wfCtx"
      class="wf-ctx-menu"
      :style="{ left: wfCtx.x + 'px', top: wfCtx.y + 'px' }"
      @contextmenu.prevent
      @mousedown.stop
    >
      <template v-for="(item, i) in ctxItems" :key="i">
        <div v-if="item === 'divider'" class="wf-ctx-menu__divider"></div>
        <button
          v-else
          class="wf-ctx-menu__item"
          :class="{ 'wf-ctx-menu__item--danger': item.danger }"
          type="button"
          @click="onCtxAction(item.id)"
        >{{ item.label }}</button>
      </template>
    </div>

    <!-- 右：页面注入的业务动作（运行全部等）+ 模式切换 + 右栏收起镜像 + 窗控 -->
    <div class="ws-topbar__right">
      <!-- 单节点调试操作提示：仅调试运行期间出现，用既有主题 token，不另造色表 -->
      <span
        v-if="singleNodeBadge"
        class="ws-activity-pill"
        :data-tk-tone="singleNodeBadge.tone || undefined"
        role="status"
        :title="singleNodeBadge.title"
      >
        <span class="ws-activity-pill__dot" aria-hidden="true"></span>
        <span class="ws-activity-pill__text">{{ singleNodeBadge.text }}</span>
      </span>
      <!-- 业务动作槽（页面注入）：运行/停止等不属于外壳自身（ui-20 口径） -->
      <slot name="actions" />
      <div class="mode-toggle-group">
        <!-- 节点/应用 分段（2026-11-02 用户定档：**激活段才出文字**，未激活只剩图标；
             激活段 = 卡面白胶囊 + 1px 描边 + 轻阴影，未激活段无底无边 ——
             与工作流页签同一套几何/同一套 token，别用主色给这一段上色。） -->
        <div ref="modeToggleRef" class="mode-toggle">
          <button
            class="mode-toggle__btn"
            :class="{ active: !isApp }"
            type="button"
            title="节点"
            @click="setMode('node')"
          >
            <IconNodes />
            <span class="mode-toggle__label"><span>节点</span></span>
          </button>
          <button
            class="mode-toggle__btn"
            :class="{ active: isApp }"
            type="button"
            title="应用"
            data-testid="mode-app"
            @click="setMode('app')"
          >
            <!-- 使用中/编辑中 直接挂在「应用」图标上作开关：图标颜色=状态色，点击图标独立切换
                 （点图标以外的「应用」区域 = 切应用模式） -->
            <span
              v-if="isApp && showEditSwitch"
              class="mode-toggle__state"
              :class="editMode ? 'mode-toggle__state--edit' : 'mode-toggle__state--use'"
              role="switch"
              :aria-checked="!editMode"
              :aria-label="editMode ? '编辑中，点击切换为使用中' : '使用中，点击切换为编辑中'"
              :title="editMode ? '点击切换为使用中' : '点击切换为编辑中'"
              @click.stop="toggleEdit"
            >
              <IconAppWindow />
            </span>
            <IconAppWindow v-else />
            <span class="mode-toggle__label"><span>应用</span></span>
          </button>
        </div>
      </div>

      <button v-if="showPanels" class="ws-topbar__panel-mirror" :class="{ 'is-collapsed': rightCollapsed }" type="button" :title="(rightCollapsed ? '展开' : '收起') + rightPanelLabel" @click="toggleRight">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" />
          <line x1="15" y1="3" x2="15" y2="21" />
        </svg>
      </button>

      <!-- Electron 窗控 -->
      <div class="ws-topbar__win">
        <!-- 三颗钮只住 WindowControls.vue 一份：主窗 / 设置窗 / AI 浏览器窗共用（2026-10-21） -->
        <WindowControls />
      </div>
    </div>
  </header>
</template>

<style scoped>
.ws-topbar {
  /* ui-32 V1: 三段栅格对齐设计稿 workflow-mode-switch.html (.demo-topbar: auto 1fr auto, gap 12) */
  display: grid;
  /* ui-40 第三轮: 中列 minmax(0,1fr) —— 旧写法 auto 1fr auto 下中列最小尺寸=内容宽度,
     窄窗时右簇(模式切换+胶囊+窗控)把 tabs 区挤成几十像素, 新 tab 全被裁掉。 */
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 12px;
  height: var(--topbar-h, 48px); /* ui-30: 对齐设计稿 app-shell-layout.html (.app-topbar 48px 固定) */
  padding: 0 16px; /* ui-32 V1: 左右内距对齐设计稿 (.demo-topbar padding 10px 16px 的横向值) */
  background: var(--an-topbar, var(--an-card)); /* 与激活页签/激活段同色（见 token 注释；--an-header 还管节点头/设置头，不许借） */
  color: var(--an-header-foreground, #fff);
  border-bottom: 1px solid var(--an-border);
  -webkit-app-region: drag;
  user-select: none;
}

.ws-topbar__left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-left: 4px;
}
/* ─── 品牌标 × 左栏开关 合一钮（用户 2026-11-22，学 DeepSeek harness）───
   常态 = 纯品牌标：22px 青底白字（明暗两档同一枚，不随主题漂移），无底无边；
   悬停 = 品牌标淡出、侧栏开关图标淡入 + Ghost 灰底（形态与右侧镜像收起钮同族）；
   点击 = 收/展左侧栏。showPanels=false（.is-plain）时是纯品牌标，不响应悬停。
   两层图标绝对定位叠放、只动 opacity/transform，按钮盒尺寸恒定 ⇒ 顶栏零位移。 */
.ws-brand-toggle {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--an-radius-sm, 4px);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, transform 0.15s ease;
}
.ws-brand-toggle__logo {
  display: flex;
  width: 22px;
  height: 22px;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.ws-brand-toggle__logo svg {
  display: block;
  width: 100%;
  height: 100%;
}
.ws-brand-toggle__panel {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--an-muted, #8e8e93);
  opacity: 0;
  transition: opacity 0.15s ease, color 0.15s ease;
}
.ws-brand-toggle__panel svg {
  width: 17px;
  height: 17px;
}
.ws-brand-toggle:hover,
.ws-brand-toggle:focus-visible {
  background: color-mix(in srgb, var(--an-input, #232325) 55%, transparent);
  outline: none;
}
.ws-brand-toggle:hover .ws-brand-toggle__logo,
.ws-brand-toggle:focus-visible .ws-brand-toggle__logo {
  opacity: 0;
  transform: scale(0.9);
}
.ws-brand-toggle:hover .ws-brand-toggle__panel,
.ws-brand-toggle:focus-visible .ws-brand-toggle__panel {
  opacity: 1;
  color: var(--an-foreground, #f5f5f7);
}
.ws-brand-toggle:active { transform: scale(0.92); }
.ws-brand-toggle.is-plain { cursor: default; }
.ws-brand-toggle.is-plain:hover,
.ws-brand-toggle.is-plain:focus-visible { background: transparent; }
.ws-brand-toggle.is-plain:hover .ws-brand-toggle__logo,
.ws-brand-toggle.is-plain:focus-visible .ws-brand-toggle__logo { opacity: 1; transform: none; }

/* 升级态：向上箭头 + 外圈进度环（WorkBuddy 式，用户 2026-12-16）。
   固定品牌青不走主题 token —— 与启动画面/任务栏同一枚 logo 色，升级是品牌动作。 */
.ws-brand-toggle__update {
  display: flex;
  width: 26px;
  height: 26px;
  color: #249c92;
}
.ws-brand-toggle__update svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.ws-brand-toggle__update-track {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  opacity: 0.18;
}
.ws-brand-toggle__update-ring {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
  transform: rotate(-90deg);
  transform-origin: 14px 14px;
  transition: stroke-dashoffset 0.25s linear;
}
.ws-brand-toggle__update-arrow {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* 下载中：圆环自转（看得见在动）+ 箭头呼吸；转满（ready）停住整圈闭合，等第二次确认 */
.ws-brand-toggle.is-downloading .ws-brand-toggle__update-ring {
  animation: oa-upd-ring-spin 1.2s linear infinite;
}
@keyframes oa-upd-ring-spin {
  from { transform: rotate(-90deg); }
  to { transform: rotate(270deg); }
}
.ws-brand-toggle.is-downloading .ws-brand-toggle__update-arrow {
  animation: oa-up-arrow-pulse 1.4s ease-in-out infinite;
}
@keyframes oa-up-arrow-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}
/* 下载完成（ready）：圆环闭合停住，轻微高亮提示可以升级 */
.ws-brand-toggle.is-ready .ws-brand-toggle__update-ring {
  opacity: 1;
  filter: drop-shadow(0 0 3px rgba(36, 156, 146, 0.55));
}
/* 升级态 hover 不再淡出成侧栏图标：整枚保持可见 */
.ws-brand-toggle.is-update:hover .ws-brand-toggle__update,
.ws-brand-toggle.is-update:focus-visible .ws-brand-toggle__update {
  transform: scale(1.06);
}

.ws-topbar__center {
  flex: 1;
  display: flex;
  justify-content: center;
  min-width: 0;
}

/* 工作流 tabs —— ui-40 第三轮:
   ⚠️ 原实现 .wf-tabs{overflow:hidden} → 两个致命观感 bug:
   ① tab 多于可视宽度时新 tab 被裁掉, 用户看不到「新工作流已建」;
   ② 加号下拉菜单(absolute)被同一句 overflow:hidden 裁成一条, 类型项根本点不到。
   现: 轨道横向滚动(隐藏滚动条), 加号常驻轨道外固定位, 新建/切换后自动滚入视野。
   用户 2026-09-16: 整组(含加号)装进灰色胶囊容器 —— 对齐设计稿分段控件样式;
   选中高亮 = 轨道内白色胶囊平移, tab 拖拽可排序。
   ⚠ 2026-10-28 参照物那边曾把这层灰底拿掉（想消灭「两档灰」），当场被否——
   激活胶囊本身是 --an-card(#18181a)，比顶栏还深；没有这层 --an-input 底衬垫着，
   胶囊就跟标题栏糊成一色。**这层灰是胶囊的底衬，不是多余的槽。** */
.wf-tabs {
  --wf-tab-h: 26px; /* 页签段高唯一真相源：未激活的正圆由它推出来 */
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  flex: 0 1 auto;
  max-width: 100%;
  padding: 3px;
  background: var(--an-input, #f2f2f7);
  border-radius: var(--an-radius-pill);
}
.wf-tabs__track {
  position: relative; /* 滑块定位基准 */
  display: flex;
  align-items: center;
  gap: 2px;
  /* 不像旧版 min-width:0 那样可被压成 0 —— 至少留出一个 tab 的可见宽度 */
  min-width: 76px;
  flex: 1 1 auto;
  overflow-x: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  scroll-behavior: smooth;
}
.wf-tabs__track::-webkit-scrollbar { display: none; }
/* 滑块: 激活页签的白底胶囊。2026-11-13 起驱动方式 = JS rAF 逐帧贴真实几何
   （见 glidePillToActive），自身**不带 CSS transition** —— 每帧直写，过渡由插值承担。 */
.wf-tabs__slider {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  border-radius: var(--an-radius-pill);
  background: var(--an-card, #fff);
  border: 1px solid var(--an-border);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  z-index: 0;
  pointer-events: none;
}
/* 预量态：切页前临时关掉页签自己的过渡，好让「套上 active 量一次」得到真正落位的几何。
   同一任务内加/撤，浏览器不绘制中间帧 ⇒ 用户看不到这一帧。 */
.wf-tabs--no-anim .wf-tab,
.wf-tabs--no-anim .wf-tab__label,
.wf-tabs--no-anim .wf-tab__close {
  transition: none !important;
}
.wf-tab {
  position: relative;
  z-index: 1; /* 悬在滑块之上 */
  display: flex;
  align-items: center;
  flex: 0 0 auto; /* 不被压扁; 溢出交轨道滚动 */
  height: var(--wf-tab-h);
  gap: 0; /* 间距一律走 label 的 margin-left —— gap 会让 0 宽文案也吃两份，圆就变椭圆 */
  padding: 0 var(--an-space-3, .75rem);
  font: var(--an-font-caption);
  color: var(--an-muted, #8e8e93);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--an-radius-pill);
  cursor: grab;
  -webkit-app-region: no-drag;
  /* 2026-11-12：补一道裁剪 —— 旧实现只给 label 裁，页签本身在收成圆球的 0.28s 里
     仍可能把文字画到胶囊外（用户实拍「小圆球，文字暴露在外面」）。 */
  overflow: hidden;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease,
              padding 0.28s cubic-bezier(0.4, 0, 0.6, 1);
}
/* 图标外壳：**尺寸恒定 14px，与 dirty 无关** —— 未保存那枚小圆点是绝对定位的，
   不参与宽度计算（页签宽度一变滑块就得重算，这条已经踩过两次）。 */
.wf-tab__icon-wrap {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
}
.wf-tab__icon {
  width: 100%;
  height: 100%;
  transition: color 0.15s ease;
}
/* 未激活 = 只剩图标的一枚正圆：14 图标 + 左右 padding + 上下 border = --wf-tab-h。
   ⚠ 圆靠 padding 推、不靠 width：`width: 26px ⇄ auto` 不可插值，一切换就是硬跳。 */
.wf-tab:not(.active) {
  justify-content: center;
  padding-left: calc((var(--wf-tab-h) - 14px - 2px) / 2);
  padding-right: calc((var(--wf-tab-h) - 14px - 2px) / 2);
}
/* 文案折叠（同顶栏分段：0fr ⇄ 1fr 才是按内容真实宽度插值的载体，max-width 会后半段空转）。
   2026-11-12：加 `visibility` 硬闸 —— 宽度插值期间文字**立即**不可见，不再等 opacity 淡出；
   这是「小圆球文字穿帮」的根因（文字在 0 宽容器里仍参与绘制的那一帧）。 */
.wf-tab__label {
  display: grid;
  grid-template-columns: 0fr;
  overflow: hidden;
  opacity: 0;
  visibility: hidden;
  transition: grid-template-columns 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              opacity 0.12s ease,
              margin-left 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              visibility 0s linear 0.12s;
}
/* 标题文字不折行：撑高页签会把常驻图标顶歪，溢出交给轨道横向滚动 */
.wf-tab__text {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}
.wf-tab.active .wf-tab__label {
  grid-template-columns: 1fr;
  opacity: 1;
  visibility: visible;
  margin-left: 5px;
  /* 淡入必须等滑块**落位之后**（0.28s）才起步：滑行途中胶囊宽度还在从旧值往新值插，
     而文字是按新几何摊开的 ⇒ 早显形就会被胶囊右边缘切断一截、× 还离边老远（实测那一帧）。
     延迟 0.3s + 0.12s 淡入 ⇒ 几何全部到位的下一刻文字才出现，错位无从发生。 */
  transition: grid-template-columns 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              opacity 0.12s ease 0.3s,
              margin-left 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              visibility 0s linear 0s;
}
.wf-tab:active { cursor: grabbing; }
.wf-tab.dragging { opacity: 0.5; }
.wf-tab:hover {
  color: var(--an-foreground, #f5f5f7);
}
/* 激活态：白底胶囊由**滑块**承担（滑过去的那一枚），这里只管字色 —— 别在这儿再上一层底，
   否则滑块还没滑到、白底先自己冒出来，就成了两处底在打架。 */
.wf-tab.active {
  color: var(--an-foreground, #f5f5f7);
}
/* 接管/机器面活动可视（用户 2026-10-05；2026-10-22 第二轮口径）：
   **哪一位在动这张图，这张图的胶囊就吃她的配色**（标题字色 + 描边 + 淡底 = --tk-fg/--tk-bg，
   与对话头横幅、头像角标同一档）；点只作「此刻还在动」的脉冲，不额外造第二种颜色。
   几何不改（padding/圆角照旧），改的只是三色。 */
.wf-tab.assistant {
  color: var(--tk-fg, var(--an-foreground, #f5f5f7));
  border-color: var(--tk-fg, var(--an-primary, #2d9089));
  background: var(--tk-bg);
}
.wf-tab.assistant .wf-tab__label { color: inherit; }
.wf-tab__agent-dot {
  flex: 0 0 auto;
  /* 未激活是正圆 → 圆点改挂右上角，不参与宽度（参与就把圆撑成椭圆） */
  position: absolute;
  top: 2px;
  right: 2px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tk-fg, var(--an-primary, #2d9089));
  box-shadow: 0 0 0 1px var(--an-card, #fff);
  animation: wf-agent-dot-pulse 1.3s ease-in-out infinite;
}
.wf-tab.active .wf-tab__agent-dot {
  position: static;
}
@keyframes wf-agent-dot-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
/* 未保存改动 —— 读盘唯一真相源在页签上的那一格。
   2026-10-29 定档色：琥珀 `--an-dirty`（薄荷/主色与「可交互」只差明度，屏上是同一个色）。
   2026-11-02 换形制：从文字尾巴的 `*` 改成**图标变色 + 角上一点**（与 aziya 同一套）。
   为什么不挂 `*`：它改变页签宽度 ⇒ 滑块要跟着重算，10-07 出过「星探出胶囊」；
   图标这条宽度恒定，且未激活那枚只剩图标的圆也照样看得见，激活/未激活同一套判据。
   两重信号是有意的：只靠色相，色觉差异的人读不出来。 */
.wf-tab.dirty .wf-tab__icon {
  color: var(--an-dirty, #d97706);
}
.wf-tab__dirty-dot {
  position: absolute;
  /* 贴着图标右下角（-1/-1 让它与描边咬合），像一枚角标而不是飘在旁边的小点 */
  right: -1px;
  bottom: -1px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--an-dirty, #d97706);
}
/* 关闭钮：默认宽度 0（未激活那枚正圆里塞不下它），由 `.active` 类撑到 16px。
   **必须类驱动、不许 v-if** —— 激活态转移是瞬时 class 切换，滑块逐帧贴真实几何时量的
   就是这枚类在场的盒子（v-if 的话那一刻它还没挂载，量出来胶囊就短了 16px）。 */
.wf-tab__close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 16px;
  max-width: 0;
  height: 16px;
  margin-left: 0;
  overflow: hidden;
  border-radius: var(--an-radius-xs);
  opacity: 0;
  pointer-events: none;
  transition: max-width 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              margin-left 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              opacity 0.12s ease, background 0.15s ease;
}
.wf-tab.active .wf-tab__close {
  max-width: 16px;
  margin-left: 2px;
  opacity: 0.85;
  pointer-events: auto;
  transition: max-width 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              margin-left 0.28s cubic-bezier(0.4, 0, 0.6, 1),
              opacity 0.12s ease 0.3s, background 0.15s ease;
}
.wf-tab__close:hover { opacity: 1; background: var(--content-hover-bg, rgba(255, 255, 255, 0.1)); }
.wf-tab__close svg { width: 10px; height: 10px; }
/* ui-65: 内联重命名输入框 (占满 tab, 与滑块同宽度的观感) */
.wf-tab__rename {
  width: 88px;
  min-width: 0;
  padding: 0 4px;
  font: var(--an-font-caption);
  color: var(--an-foreground, #f5f5f7);
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--an-primary, #2d9089);
  outline: none;
  text-align: center;
}
.wf-tab.renaming { cursor: text; }

/* ui-65: 工作流 tab 右键菜单 (对齐空 UI 参考图: 白底卡片 + 分区 + 危险项红字) */
.wf-ctx-menu {
  position: fixed;
  z-index: 90;
  min-width: 176px;
  padding: 6px;
  background: var(--an-card, #fff);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md, 8px);
  box-shadow: var(--an-shadow-float);
  -webkit-app-region: no-drag;
}
.wf-ctx-menu__item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  font: var(--an-font-body);
  color: var(--an-card-foreground, #f5f5f7);
  background: transparent;
  border: none;
  border-radius: var(--an-radius-sm, 4px);
  cursor: pointer;
  text-align: left;
  white-space: nowrap;
}
.wf-ctx-menu__item:hover { background: var(--an-input, #f2f2f7); }
.wf-ctx-menu__item--danger { color: var(--an-error, #ff453a); }
.wf-ctx-menu__divider { height: 1px; margin: 6px 4px; background: var(--an-divider); }

.wf-tabs__add {
  position: relative;
  flex: 0 0 auto; /* 常驻可见: tab 再多也挤不掉加号 */
}
.wf-add-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--an-muted, #8e8e93);
  background: transparent;
  border: none;
  border-radius: var(--an-radius-pill); /* hover 白色背景呈圆形 (ui-60) */
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.wf-add-btn svg { width: 14px; height: 14px; }
/* 容器本身就是 --an-input 灰 → hover 用卡片色提亮 (对齐分段控件观感) */
.wf-add-btn:hover { color: var(--an-foreground, #f5f5f7); background: var(--an-card, #fff); }
.wf-add-menu {
  position: absolute;
  top: 30px;
  left: 0;
  z-index: 50;
  min-width: 172px;
  padding: 6px;
  background: var(--an-card, #18181a);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md, 8px);
  box-shadow: var(--an-shadow-float);
  -webkit-app-region: no-drag;
}
.wf-add-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  font: var(--an-font-body);
  color: var(--an-card-foreground, #f5f5f7);
  background: transparent;
  border: none;
  border-radius: var(--an-radius-sm, 4px);
  cursor: pointer;
  text-align: left;
}
.wf-add-menu__item svg { width: 13px; height: 13px; }
.wf-add-menu__item:hover { background: var(--an-input, #232325); }
.wf-add-menu__item--sub { padding-left: 20px; font: var(--an-font-caption); color: var(--an-muted, #8e8e93); }
.wf-add-menu__item--sub:hover { color: var(--an-foreground, #f5f5f7); }
.wf-add-menu__divider { height: 1px; margin: 6px 4px; background: var(--an-divider); }
.wf-add-menu__section { padding: 4px 8px 2px; font: var(--an-font-micro); color: var(--an-muted, #8e8e93); }
.wf-add-menu__dot { width: 8px; height: 8px; border-radius: 50%; background: var(--an-primary, #2d9089); flex-shrink: 0; }
/* 用户 2026-09-13: 加号菜单类型候选 —— 色点 + 名称 + 描述 */
.wf-add-menu__kind { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; background: var(--an-primary, #2d9089); }
.wf-add-menu__kind--chat { background: var(--an-primary, #2d9089); }
.wf-add-menu__kind--group { background: var(--an-type-chart, #5ac8fa); }
.wf-add-menu__kind--kb { background: var(--an-type-text, #af52de); }
.wf-add-menu__kind--verify { background: var(--an-warning, #ff9f0a); }
.wf-add-menu__kind--blank { background: var(--an-muted, #8e8e93); }
.wf-add-menu__kind-desc {
  margin-left: auto;
  padding-left: 10px;
  font: var(--an-font-micro);
  color: var(--an-muted, #8e8e93);
  white-space: nowrap;
}
.wf-add-menu__empty { padding: 4px 8px; font: var(--an-font-caption); color: var(--an-muted, #6e6e73); }

/* 右区 */
.ws-topbar__right {
  display: flex;
  align-items: center;
  gap: 6px;
  justify-self: end;
}
/* 单节点调试操作提示（Agent 操作位置提示）：中性底/边，有接管色档时才染 --tk-* */
.ws-activity-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  max-width: 280px;
  padding: 0 8px;
  border: 1px solid var(--tk-fg, var(--an-border));
  border-radius: var(--an-radius-pill);
  background: var(--tk-bg, var(--an-input));
  color: var(--tk-fg, var(--an-foreground));
  font-size: var(--an-text-xs);
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
}
.ws-activity-pill__dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.ws-activity-pill__text {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* ─── 节点/应用 分段（2026-11-02 用户定档）
   形态：**激活段才出文字**，未激活段只剩图标（与「有图标就添加图标，没有激活的只有图标显示」
   这条全壳规范同一套几何，见 .wf-tab 那一族）。
   配色：与工作流页签同一套 token（`--an-input` 灰轨 + `--an-card` 卡面胶囊 + 1px `--an-border`
   + 轻阴影 + `--an-foreground` 字）。别再用主色给这一段上色，也别撤掉那层灰底 ——
   它是激活胶囊的底衬，撤了胶囊就跟标题栏糊成一色。 ─── */
.mode-toggle-group {
  display: flex;
  align-items: center;
}
.mode-toggle {
  /* 段高 = 未激活段的正圆直径：只在这一处定义，别在两处各写一个数字 */
  --mode-btn-h: 30px;
  display: flex;
  align-items: center;
  background: var(--an-input, #232325);
  border-radius: var(--an-radius-pill);
  padding: 3px;
  gap: 2px;
  -webkit-app-region: no-drag;
}
.mode-toggle__btn {
  display: inline-flex;
  align-items: center;
  /* 胶囊按「改造前那版」的体量给（原 padding 4px 12px + 常驻文字 = 约 74×23）。
     高度写死成 --mode-btn-h 而不是靠 padding 撑：**未激活段要能靠它推出正圆**，
     两个维度都 auto 时 aspect-ratio 不参与计算（实测只会宽 16px、变成竖条）。 */
  height: var(--mode-btn-h);
  padding: 0 14px;
  border: 1px solid transparent;
  background: transparent;
  border-radius: var(--an-radius-pill);
  font: var(--font-600-xxs-12) var(--font-family-body);
  color: var(--an-muted-foreground, #8e8e93);
  cursor: pointer;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    padding 0.28s cubic-bezier(0.4, 0, 0.6, 1);
}
.mode-toggle__btn svg { width: 14px; height: 14px; }
/* 未激活段只剩图标 ⇒ 收成**正圆**（宽 = 高 = --mode-btn-h）。
   ⚠ 圆是**靠 padding 推出来的**，不是 `width`：
   `width: 30px ⇄ auto` 之间不能插值（auto 不参与过渡），一切换就是硬跳 ——
   这正是「圆了但动画会跳」的原因。padding 与 label 宽度都能过渡，宽度全程才连续。
   算式：高度 - 图标 14px - 上下边框 2px，余量左右均分。 */
.mode-toggle__btn:not(.active) {
  padding-left: calc((var(--mode-btn-h) - 14px - 2px) / 2);
  padding-right: calc((var(--mode-btn-h) - 14px - 2px) / 2);
  justify-content: center;
}
.mode-toggle__btn:not(.active):hover {
  color: var(--an-foreground, #f5f5f7);
  background: var(--an-hover, rgba(255, 255, 255, 0.06));
}
/* 激活段：卡面胶囊（与 .wf-tab.active 同几何/同色，别另起一套） */
.mode-toggle__btn.active {
  color: var(--an-foreground, #f5f5f7);
  background: var(--an-card, #fff);
  border-color: var(--an-border);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
/* 段文字：只有激活段展开（未激活 grid 0fr ⇒ 只剩图标）。
   ⚠ 别用 max-width 做宽度过渡：max-width 从 0 涨到 4em 时，前半段在「填满真实字宽」，
   后半段（真实字宽→4em）没有任何视觉变化 ⇒ 观感是「先快后停再卡一下」。
   grid-template-columns 0fr ⇄ 1fr 是**按内容真实宽度**插值的，全程匀速，这才是丝滑的关键。 */
.mode-toggle__label {
  display: grid;
  grid-template-columns: 0fr;
  overflow: hidden;
  opacity: 0;
  /* 曲线用对称 ease-in-out，不用 ease-out：ease-out 起步就把 1/3 宽度走完，
     肉眼看等于「闪一下」（实测 55ms 内 24px→15px、110ms 已到 4.8px）。
     对称曲线两头慢中间快，24px 这种短距离才不会被看成跳变。
     opacity 略快于宽度：字形还没裁到一半时就已经显形，避免「半截字」的观感。 */
  transition:
    grid-template-columns 0.28s cubic-bezier(0.4, 0, 0.6, 1),
    opacity 0.22s ease,
    margin-left 0.28s cubic-bezier(0.4, 0, 0.6, 1);
}
.mode-toggle__label > span {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}
.mode-toggle__btn.active .mode-toggle__label {
  grid-template-columns: 1fr;
  opacity: 1;
  margin-left: var(--an-space-15, .375rem);
}
/* 使用中/编辑中 挂在「应用」图标上作开关：图标颜色 = 状态色（使用中=主色/编辑中=红），
   无圆底，点击图标独立切换（@click.stop 不切模式）；hover 只留极淡色底提示可点 */
.mode-toggle__state {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* padding 2px 会用 -2px margin 抵消：让它和「裸图标」占位等宽 ⇒ isApp 切换时按钮不抖 4px */
  padding: 2px;
  margin: -2px;
  border-radius: var(--an-radius-pill);
  cursor: pointer;
  line-height: 0;
  transition: color 0.15s ease, background-color 0.15s ease;
}
.mode-toggle__state svg { width: 13px; height: 13px; }
.mode-toggle__state--use { color: var(--an-primary, #2d9089); }
.mode-toggle__state--use:hover { background: color-mix(in srgb, var(--an-primary, #2d9089) 14%, transparent); }
.mode-toggle__state--edit { color: var(--an-error, #ff453a); }
.mode-toggle__state--edit:hover { background: color-mix(in srgb, var(--an-error, #ff453a) 12%, transparent); }

/* ─── 顶栏紧凑胶囊（用户 2026-11-15 三次/四次反馈）────────────────────────
   一枚壳里装四个入口：前方三枚圆形按钮（浏览器/主题/设置，彼此只隔 2px），
   后方是实时日志段（在整段范围内点击都进日志页）。
   高度对齐「节点/应用」分段：--mode-btn-h(30) + 上下 padding 3×2 = 36；
   布局宽度恒为「三颗圆钮 + 一颗收起的日志圆钮」；日志段展开只向右溢出、不占位
   （用户 2026-11-15 六次反馈：鼠标经过不许把工作流页签顶走）。
   形状与分段控件同一族（胶囊 + --an-input 底衬 + 1px 描边）。 */
.ws-topbar__logbar {
  display: flex;
  align-items: center;
  gap: 4px;
  position: relative;
  flex: 0 0 auto;
  height: 36px;
  padding: 3px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill);
  background: var(--an-input, #232325);
  -webkit-app-region: no-drag;
  /* 展开的日志段向右溢出这颗胶囊（布局宽度恒定，不顶走页签）⇒ 不能裁 */
  overflow: visible;
  /* 灰底跟着日志段一起长（用户 2026-11-15 七次反馈）：胶囊自身按内容变宽，
     多出来的宽度用负 margin 抵消占位；两者同曲线，页签一帧都不会动。 */
  transition: margin-right 0.28s cubic-bezier(0.4, 0, 0.6, 1);
}
.ws-topbar__acts {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}
/* 三枚圆形按钮：直径 28 = 胶囊内高（36 - 上下 padding 6 - 上下描边 2），正好贴满。
   外观与「节点/应用」的激活段同一形式（用户 2026-11-15）：卡面实底 + 1px 描边 + 轻阴影，
   不是灰色幽灵图标 —— 圆底是白的，压在 --an-input 底槽上才有对比。
   ⚠ 底色走 --an-card 而不是写死 #fff：亮档就是纯白，暗档与激活段同一个卡面色，两档不各写一份。 */
.ws-topbar__round {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--an-foreground, #f5f5f7);
  background: var(--an-card, #fff);
  border: 1px solid var(--an-border);
  border-radius: 50%;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.ws-topbar__round svg { width: 15px; height: 15px; }
.ws-topbar__round:hover {
  color: var(--an-primary, #2d9089);
  border-color: color-mix(in srgb, var(--an-primary, #2d9089) 45%, var(--an-border));
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
}

/* 日志段：不点击时实时展示最新一条，整段都可点开日志；
   鼠标停在上面滚轮可回看（上 = 更早，下 = 更新）。
   外观与三枚圆钮同一形式（用户 2026-11-15）：卡面实底 + 1px 描边 + 轻阴影，
   不是透明贴在底槽上的灰条 —— 一条白胶囊压在 --an-input 上才顺眼。
   展开/收起（用户 2026-11-15 四次）：新日志到达宽度 28 → 264 拉长；
   20~30 秒无新日志再收回 28（正好是一颗圆钮）。width/padding 一起过渡才不跳。 */
.ws-topbar__logcap {
  --log-sev-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  /* 固定给够字数：胶囊是常驻读数位，不参与左右挤压（否则窄窗就缩成六个字，
     用户点名的读数位就名存实亡；挤窄时让中间的页签自己滚动）。
     2026-11-15 二次反馈：「太短看不到内容」⇒ 在 132 的基础上翻倍到 264。 */
  flex: 0 0 auto;
  /* 收起时 28px；展开由内联 width 给（灰底随内容一起长，见 .ws-topbar__logbar）。
     本元素不再承担负 margin —— 占位抵消交给外层胶囊，否则灰底不会跟着变宽。 */
  width: 28px;
  min-width: 0;
  align-self: stretch;
  padding: 0 10px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill);
  background: var(--an-card, #fff);
  color: var(--an-foreground, #f5f5f7);
  font: var(--an-font-micro);
  cursor: pointer;
  overflow: hidden;
  -webkit-app-region: no-drag;
  position: relative;
  z-index: 3;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  transition:
    width 0.28s cubic-bezier(0.4, 0, 0.6, 1),
    padding 0.28s cubic-bezier(0.4, 0, 0.6, 1),
    color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}
/* 收起态：只剩日志图标 —— 与前方三枚圆钮同径，整枚胶囊就是「四个圆」 */
.ws-topbar__logcap.is-collapsed {
  width: 28px;
  padding: 0;
  gap: 0;
  justify-content: center;
}
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-time,
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-ext,
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-src,
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-ctx,
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-text,
.ws-topbar__logcap.is-collapsed .ws-topbar__logcap-back {
  display: none;
}
.ws-topbar__logcap:hover {
  border-color: color-mix(in srgb, var(--an-primary, #2d9089) 45%, var(--an-border));
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
}
/* 回看态：停在旧条目上时，右上角挂一枚「↑N」告诉用户离开最新有多远（滚到底自动消失） */
.ws-topbar__logcap.is-browsing { color: var(--an-foreground, #f5f5f7); }
.ws-topbar__logcap-back {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: var(--an-radius-pill);
  background: color-mix(in srgb, var(--an-foreground, #f5f5f7) 12%, transparent);
  font: var(--an-font-micro);
  opacity: 0.72;
}
/* 原版 Houdini 日志各列在胶囊里的排布：时间 → 外部进程 → 严重级 → 来源 → 上下文 → 消息 */
.ws-topbar__logcap-time {
  flex: 0 0 auto;
  color: var(--an-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.ws-topbar__logcap-ext {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  color: var(--an-muted-foreground);
}
.ws-topbar__logcap-ext svg { display: block; width: 100%; height: 100%; }
.ws-topbar__logcap-src,
.ws-topbar__logcap-ctx {
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--an-muted-foreground);
}
.ws-topbar__logcap-src { max-width: 56px; }
.ws-topbar__logcap-ctx { max-width: 84px; }
/* 日志图标（空态 / 收起无日志）：颜色由级别映射；文字保持前景色，不把整条读数染成告警色。 */
.ws-topbar__logcap-icon {
  flex: 0 0 auto;
  display: flex;
  width: 13px;
  height: 13px;
  color: var(--an-muted-foreground);
  transition: color 0.15s ease;
}
.ws-topbar__logcap-icon svg { display: block; width: 100%; height: 100%; }
.ws-topbar__logcap-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
.ws-topbar__logcap.is-message .ws-topbar__logcap-icon { color: var(--an-info-fg); }
.ws-topbar__logcap.is-warning .ws-topbar__logcap-icon { color: var(--an-warning); }
.ws-topbar__logcap.is-error .ws-topbar__logcap-icon { color: var(--an-error); }

/* ═══ 右栏收起镜像钮 —— 幽灵形态（2026-09-21）═══
   成品图标取自 TraeWork Designer 设计库（dl_builtin_trae）：
   sidebar-right「展开右侧栏」。左侧那枚已并入品牌标（.ws-brand-toggle，见上方区块）。
   按钮无边框 / 无默认底色 / 圆角矩形，hover 才浮现浅灰圆角底；
   颜色走 var(--an-*) token 自适应主题，不做图标翻转等花哨效果。 */
.ws-topbar__panel-mirror {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--an-muted, #8e8e93);
  background: transparent;
  border: none;
  border-radius: var(--an-radius-sm, 4px);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
}
.ws-topbar__panel-mirror svg {
  width: 17px;
  height: 17px;
}
.ws-topbar__panel-mirror:hover,
.ws-topbar__panel-mirror:focus-visible {
  color: var(--an-foreground, #f5f5f7);
  background: color-mix(in srgb, var(--an-input, #232325) 55%, transparent);
  outline: none;
}
.ws-topbar__panel-mirror:active { transform: scale(0.92); }

/* Electron 窗控 */
.ws-topbar__win {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 6px;
  border-left: 1px solid var(--an-divider);
  -webkit-app-region: no-drag;
}
/* 三颗钮的皮肤搬进 components/WindowControls.vue（三扇窗共用一份） */

/* ── 多端适配（批次 1，docs/responsive-spec.md）：≥1024 桌面零改动，以下只写 <1024 分支 ── */
/* Medium + Compact（<1024）：顶栏改两行 —— 第一行左侧（品牌/日志胶囊）与右侧（模式切换/窗控），
   第二行工作流页签独占整行横向滚动；顶栏高度从固定 48px 放开为自适应（.app-root 是 flex column，主区自动吃剩余高度）。 */
@media (max-width: 1023px) {
  .ws-topbar {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "left right"
      "center center";
    height: auto;
    min-height: var(--topbar-h, 48px);
    gap: 4px 8px;
    padding: 4px 10px 6px;
  }
  .ws-topbar__left { grid-area: left; min-width: 0; }
  .ws-topbar__right { grid-area: right; min-width: 0; }
  .ws-topbar__center {
    grid-area: center;
    width: 100%;
    justify-content: flex-start;
  }
  .ws-topbar__center > .wf-tabs { max-width: 100%; }
  .ws-activity-pill { max-width: 160px; }
}

/* Compact（≤639）：日志胶囊只留圆钮、模式切换只留图标，第一行总宽压进 360 */
@media (max-width: 639px) {
  .ws-topbar { padding: 4px 8px 6px; }
  .ws-topbar__left { gap: 6px; padding-left: 0; }
  .ws-topbar__right { gap: 4px; }
  .ws-topbar__logcap {
    width: 28px !important;
    max-width: 28px;
    padding: 0;
    justify-content: center;
  }
  .ws-topbar__logcap-time,
  .ws-topbar__logcap-ext,
  .ws-topbar__logcap-src,
  .ws-topbar__logcap-ctx,
  .ws-topbar__logcap-text,
  .ws-topbar__logcap-back { display: none; }
  .mode-toggle__label { display: none; }
  .mode-toggle__btn.active {
    padding-left: calc((var(--mode-btn-h) - 14px - 2px) / 2);
    padding-right: calc((var(--mode-btn-h) - 14px - 2px) / 2);
    justify-content: center;
  }
  .ws-activity-pill { display: none; }
  .wf-tabs__track { min-width: 0; }
}
</style>