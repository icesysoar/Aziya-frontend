/**
 * use-workflow-tabs.ts — 顶栏多工作流 tab 域 (System A)
 * ============================================================================
 * 真相源纪律 (2026-09-22 用户定标):
 *   · 工作流图/布局/暂存/界面态 唯一读源 = 后端盘上文档 (data/workflows/<page>.json,
 *     经 GET/POST /api/workflow/default?page=)。**不再读写任何 localStorage 图快照**，
 *     不再有任何自动保存写者 (appLayout 实时上盘、跨窗轮询、beforeunload flush 全删)。
 *   · 保存 = 纯显式 (Ctrl+S / 右键保存 / 顶栏保存)；未落盘的改动在该 tab 标签上
 *     以 `*` 后缀标示 (dirtyTypes)，保存成功即消星。脏 tab 切页/重开走内存快照，
 *     干净 tab 切页 = 重新拉盘 (所见恒 = 盘上)。
 *   · tab 清单/激活页 = 合一文档 data/wf-tabs.json (wf-tabs.ts 水合层)；结构性操作
 *     (开/关/改名/排序/切页) 即时上盘属清单持久化，非工作流内容自动保存。
 *   · 一次性抢救迁移: 旧 openaziya_wf_graphs_v1 LS 快照在「该桶盘上无文档」时自动
 *     显式保存上盘一次 (失败则保持星标诚实)，迁移后该 LS 键即删。
 * ⚠️ 须在 setup 同步上下文中调用 (内部注册 watch)。
 */
import { ref, computed, watch, nextTick } from 'vue'
import { logger } from './core-logger.ts'
import {
  saveToServer as saveCanvasToServer,
  loadFromServer as loadCanvasFromServer,
} from './wf-workflow-storage.ts'
import { registerWfTabsSource, touchWfTabs, getHydratedTabs, ensureTabForType } from './wf-tabs.ts'
// 顶栏那枚 `*` 的真相源是**本文件的 `dirtyTypes`**（不是 CanvasPanel 那份本地 workspaces.isDirty）。
// 应用态板块写参数走 `workflow-engine/node-param.ts` → `ui.nodes`，本文件那个基线 watch 看不见
import { setNodeParamDirtySink } from './node-param.ts'
// 本文件只负责「什么时候写、什么时候读」。
import {
  DEV_SNAPSHOT_KEY,
  applyDevSnapshot,
  collectDevSnapshot,
} from './dev-wf-snapshot.ts'
import { isDevRuntime } from './dev-mode.ts'
import { isLightBootEntry } from './sys-boot-entry.ts'
import { exportWorkflow, downloadJson } from './wf-workflow-io.ts'
import { confirmDialog } from './ui-ConfirmDialog.vue'
import type { Mode, EditSubState } from './ui-store.ts'
import { onPageHideFlush } from './core-user-settings.ts'
import { flushRegisteredDockLayout } from './core-dock-layout-stability.ts'
import { isPresetLocked } from './core-zone-record.ts'
// F03: 载图回放时还原画布视口（缩放/平移）
import { sanitizeCanvasViewport } from './layout-keep-f03.ts'
export function useWorkflowTabs(deps: { ui: any; toast: any }) {
  const { ui, toast } = deps

interface WfTab { type: string; label: string; /** ui-40 返工: 画布种类 (决定应用态渲染哪个专用画布); 缺省回落 type */ kind?: string }
interface WfGraph {
  nodes: unknown[]
  edges: unknown[]
  layout?: unknown
  blocks?: unknown[]
  /** 界面状态快照: 每个工作流记住自己的 编辑/应用/使用 态 (editMode 是派生值不入快照) */
  ui?: { mode: string; subState: string | null; viewport?: { x: number; y: number; zoom: number } | null }
  /** 应用形态瓦片布局快照 (split 树 JSON) 随工作流往返切页 */
  appLayout?: unknown
  /** 编辑态暂存区 (存放但不显示) 的节点 id 集合 */
  stashed?: string[]
  /** ③: 画布分组（一块有名字的矩形）。成员关系不落这份数据，按几何现算。 */
  groups?: Array<Record<string, unknown>>
  /** C3: 画布注释对象（与分组并列的自由文本卡片） */
  comments?: Array<Record<string, unknown>>
}

// ─── tab 清单/激活页: wf-tabs.ts 水合文档直取 (盘上权威, 不再经 localStorage 中转) ───
/**
 * 副窗（设置 / 日志 / 仓库）**不许写 wf-tabs**（2026-11-12 用户报「打开设置后工作流页签直接没了」）。
 * 根因：副窗是轻启动（main.ts 跳过 hydrateWfTabs）⇒ 这里 `initialTabs` 恒 null ⇒ 下面那行
 * 「首启无盘档立即上盘」会在副窗里把一份默认空白页签 PUT 到盘上，主窗再被跨窗轮询同步过去，
 * 用户的工作流页签就整份消失。判据与 main.ts/App.vue 同源（src/sys-boot-entry.ts 的 isLightBootEntry）。
 */
const lightBootWf = typeof window !== 'undefined' && isLightBootEntry(window.location.hash)
const initialTabs = getHydratedTabs()
const wfTabs = ref<WfTab[]>(
  initialTabs && Array.isArray(initialTabs.tabs) && initialTabs.tabs.length
    ? JSON.parse(JSON.stringify(initialTabs.tabs))
    // 空壳裁定: 无任何预置 tab —— 首启/清档后只给一个空白工作流
    : [{ type: `wf-${Date.now()}`, label: '空白工作流 1', kind: 'blank' }],
)
// 顶栏渲染口径 = tab 原始标签 + 未保存 `*` 后缀 (盘上文档恒存无星原始标签)
const topbarWorkflows = computed(() =>
  wfTabs.value.map((t) => ({ ...t, dirty: dirtyTypes.value.includes(t.type) ? true : undefined })),
)
const activeWfType = ref<string>(
  initialTabs && typeof initialTabs.active === 'string'
    && Array.isArray(initialTabs.tabs)
    && (initialTabs.tabs as WfTab[]).some((t) => t && t.type === initialTabs.active)
    ? initialTabs.active
    : wfTabs.value[0].type,
)
/** 结构性变更 (清单/激活页) → 600ms 防抖整文档 PUT (wf-tabs.ts 发射时现取快照) */
function saveWfTabs() { touchWfTabs() }
// 副窗不注册写源、不首启上盘：它连水合都没跑，手里的清单是默认空壳，推上去就是灭主窗的账。
if (!lightBootWf) {
  registerWfTabsSource(() => ({ tabs: wfTabs.value, active: activeWfType.value }))
  // 首启无盘档：默认空白页签本身就是清单的一部分，必须立即上盘。
  // 否则 wf-tabs.json 永远不存在 → 刷新后重新生成一条新 blank 页，
  // 用户刚保存的图仍在盘上，却不在当前画布（实测：保存后刷新节点全空）。
  if (!initialTabs) saveWfTabs()
}
// 启动即定桶: workflow-storage 读服务端桶用 window.__NODE_PAGE (缺省恒 'chat')
window.__NODE_PAGE = activeWfType.value

// ─── 图快照: 纯内存 (同会话切页往返用) —— 唯一持久通道 = 显式保存上盘 ───────────
const wfGraphs: Record<string, WfGraph> = {}

// 一次性迁移口粮: 旧 LS 图快照读入后即删键 (本会话内按需上盘抢救, 见 loadWfGraph)
const legacyGraphs: Record<string, WfGraph> = (() => {
  try {
    const o = JSON.parse(localStorage.getItem('openaziya_wf_graphs_v1') || 'null')
    return o && typeof o === 'object' ? (o as Record<string, WfGraph>) : {}
  } catch { return {} }
})()
try { localStorage.removeItem('openaziya_wf_graphs_v1') } catch { /* 隐私模式 */ }
// 画布离线兜底缓存键一并废除 (盘上唯一读源后不再保留第二份真相)
try { localStorage.removeItem('alpha_vueflow_workflow') } catch { /* 隐私模式 */ }

// ─── 脏标记 (未保存 `*`) ────────────────────────────────────────────────────
const dirtyTypes = ref<string[]>([])
const cleanSig = new Map<string, string>()

// 为什么有这一格：改后端代码会让**渲染层整页 reload**（vite 对 .ts 没有 HMR 边界），而未保存的
// 改动只住在本文件的内存闭包（`wfGraphs` + `dirtyTypes`）⇒ 刷新即丢 —— 用户原话「像重启」最疼的半。
// 口径（用户 2026-10-30 选定，四条一条不许改）：**只在开发态**（判据 = `__ICESY_CONFIG__.dev`）；
// 存 sessionStorage（跟这扇窗走、关窗即清，不留第二份长期真相源）；复原后**页签仍带 `*`**
// （那批改动仍未上盘，界面必须继续提醒显式保存）；不碰「保存 = 纯显式」（复原只搬快照，一字不上盘）。
// 口径与纯逻辑在 src/lib/dev-wf-snapshot.ts（那边可单测）；本文件只管「什么时候写、什么时候读」。

/** 写一份快照（脏页签一份都不剩时就把那份快照删掉 —— 不留过期内容） */
function writeDevSnapshot(): void {
  if (!isDevRuntime()) return
  try {
    const snap = collectDevSnapshot({
      dirtyTypes: dirtyTypes.value,
      graphs: wfGraphs as unknown as Record<string, { nodes: unknown[]; edges: unknown[] }>,
      activeType: activeWfType.value,
      liveGraph: () => {
        flushRegisteredDockLayout()
        return liveGraph() as unknown as { nodes: unknown[]; edges: unknown[] }
      },
    })
    if (!snap.dirty.length) {
      sessionStorage.removeItem(DEV_SNAPSHOT_KEY)
      return
    }
    sessionStorage.setItem(DEV_SNAPSHOT_KEY, JSON.stringify(snap))
  } catch (e) {
    // 存不下（隐私模式 / 超配额）不是错误 —— 只是这一轮没有快照可留，不阻断任何东西
    logger.warn('App', '开发态快照写不下（这一轮不留快照）:', e)
  }
}

/**
 * 从会话快照复原未保存的改动。
 * 只在开发态；快照坏了 / 没有 ⇒ 安静地当没有这一份（不报错、不打断启动）。
 */
function restoreDevSnapshot(): void {
  if (!isDevRuntime()) return
  let raw = ''
  try { raw = sessionStorage.getItem(DEV_SNAPSHOT_KEY) || '' } catch { return }
  if (!raw) return
  try {
    const res = applyDevSnapshot(JSON.parse(raw), {
      graphs: wfGraphs as unknown as Record<string, { nodes: unknown[]; edges: unknown[] }>,
      dirtyTypes: dirtyTypes.value,
      cleanSig,
    })
    if (!res.restored.length) return
    // dirtyTypes 是 ref ⇒ 必须换引用才触发重算（光改数组内容不会通知）
    dirtyTypes.value = [...dirtyTypes.value]
    logger.info('App', `开发态：复原 ${res.restored.length} 份未保存改动（${res.restored.join('、')}）—— 仍带 *，需显式保存`)
    if (res.skipped.length) {
      logger.warn('App', `开发态快照里有 ${res.skipped.length} 份形状不对，已跳过：${res.skipped.join('、')}`)
    }
  } catch (e) {
    logger.warn('App', '开发态快照读不出来（当没有这一份）:', e)
  }
}
restoreDevSnapshot()
// 整页 reload / 关窗都要留一份：pagehide 在 reload 与关窗两种情形下都会触发（先例见 lib/user-settings.ts）
onPageHideFlush(() => { writeDevSnapshot() })

/** 换图落定窗口: applyGraphSideEffects 恢复期间触发的 watch 不判脏, 窗口到期以现值立基线 */
let baselineTimer: number | null = null
/** 落定窗口开窗时的画布几何签名 (窗口内画布再变 = 用户真编辑, 立即关窗判脏) */
let baselineGraphSig: string | null = null

function isDirty(t: string): boolean { return dirtyTypes.value.includes(t) }
function setDirty(t: string, on: boolean) {
  const has = isDirty(t)
  if (on && !has) dirtyTypes.value = [...dirtyTypes.value, t]
  if (!on && has) dirtyTypes.value = dirtyTypes.value.filter((x) => x !== t)
}

function clone(v: unknown) { try { return JSON.parse(JSON.stringify(v ?? null)) } catch { return null } }

// 签名口径 = 持久化文档字段子集: 排除 status/progress/lastResult/selected 等执行期瞬态,
// 避免「跑一遍工作流就脏」的假星。
/**
 * 一颗节点「**内容**变了没有」的读数 —— 用户 2026-10-07 点名的口径：
 *   「保存模式记录修改值、记录节点接口变化和节点增加减少；
 *    节点移到位置不提示保存、窗口挪动位置和调整大小不提示保存」
 *
 * 所以几何整批出去：`position.x/y` 与 `data.width/height` 都不进签名。
 * 把位置算进脏判定的代价不是"多存一次"，是那颗星**天天亮**——它一旦失去"有东西没存"的含义，
 * 真正没存的东西就被同一颗星淹掉了（宪法 §1.6：界面说的话必须还能当依据）。
 *
 * 反过来接口段（`data.subgraph.inputs/outputs`）**放进来**，这是本轮补的那一格：
 * 之前暴露/取消暴露一个端口、改端口名、换它们的顺序，星都不亮，
 * 表现就是「我在里面改了接口，切出去星是灭的，一刷新全没了」。
 * 只取接口那两段，不取 `subgraph.nodes`：里面那些节点的摆位是几何，而它们的内容由
 * 各自那颗节点的签名负责（整图签名里它们本来就在 `nodes` 数组中）。
 *
 * `collapsed` 留在内容里：收起/展开改变的是"这一颗暴露了什么"，不是它摆在哪儿。
 */
function nodeSig(n: any) {
  const d = n?.data || {}
  const sub = d.subgraph
  return [
    n?.id, n?.type,
    d.nodeType ?? null, d.title ?? null, d.color ?? null,
    d.form ?? null, d.blueprintId ?? null, d.widgetValues ?? null,
    // DIY 外观属内容性元数据：改动须触发页签未保存星标（否则用户点选改完外观不知未上盘）
    d.diyAppearance ?? null,
    d.collapsed ? 1 : 0,
    sub ? [sub.inputs ?? null, sub.outputs ?? null] : null,
  ]
}
/**
 * 一个分组「内容变了没有」：只数**谁在这个组里 + 它叫什么**。
 * 组自己的 x/y/w/h 是几何（与上面同一口径）—— 挪一下组框不该亮星。
 * 成员那格兼容两种历史写法（nodes / members），漏了就是把 ③ 那条「建了组而 tab 不亮星」再犯一次。
 */
function groupSig(gr: any) {
  return [gr?.id ?? null, gr?.title ?? gr?.name ?? null, gr?.nodes ?? gr?.members ?? null]
}
function commentSig(c: any) {
  return [c?.id ?? null, c?.text ?? '', c?.x ?? 0, c?.y ?? 0, c?.width ?? 0, c?.height ?? 0]
}
function edgeSig(e: any) {
  return [e?.id, e?.source, e?.target, e?.sourceHandle ?? null, e?.targetHandle ?? null]
}
function sigOf(g: WfGraph): string {
  try {
    return JSON.stringify({
      n: ((g.nodes || []) as any[]).map(nodeSig),
      e: ((g.edges || []) as any[]).map(edgeSig),
      // 位置与大小就是「窗口挪动位置和调整大小」本身 ⇒ 不催保存。
      // 它照样会随任何一次真实保存上盘（saveToServer 一直带着 appLayout），
      // 少这一格只是不再为"你挪了个窗口"亮星 —— 不是不存。
      s: g.stashed ?? null,
      // ③: 分组进签名 —— 不进就是「建了组而 tab 不亮星」，
      // 用户靠那颗星判断有没有没保存的东西，漏一项就会静默丢东西（§1.6）。
      // 本笔改吃 groupSig：成员与标题是内容，框的位置与尺寸是几何。
      g: ((g.groups || []) as any[]).map(groupSig),
      // C3: 注释进签名（文本/位置/尺寸都是内容），漏掉就会「改了注释而星不亮」
      c: ((g.comments || []) as any[]).map(commentSig),
      u: g.ui ? [g.ui.mode, g.ui.subState ?? null] : null,
    })
  } catch { return '\u0000unserializable' }
}
// 画布几何切片 (nodes/edges) —— 落定窗口内区分「用户真编辑」与「dock/暂存初始化」
function graphSigOf(g: WfGraph): string {
  try {
    return JSON.stringify({
      n: ((g.nodes || []) as any[]).map(nodeSig),
      e: ((g.edges || []) as any[]).map(edgeSig),
    })
  } catch { return '\u0000unserializable' }
}
/**
 * ui-store → 「一张工作流图」的字段映射，**唯一一份**（要不要深拷贝是另一件事）。
 * 这份映射必须只有一处：盘上定稿的基线走 `sigOf(wfGraphs[t])`（克隆版），而实时判定走不克隆版 ——
 * 两边各自列字段，早晚会有一边漏一个键（`groups` 非数组时一边给 `[]`、一边给 `null` 就是我
 * 第一版写出来的样子），表现是「保存完星还亮着」或「改了东西星不亮」，而用户就靠这颗星判断
 * 有没有没保存的东西（§1.6）。
 */
function liveFields() {
  return {
    nodes: (ui.nodes || []) as any[],
    edges: (ui.edges || []) as any[],
    appLayout: ui.appLayout,
    stashed: Array.isArray(ui.stashedNodes) ? ui.stashedNodes : undefined,
    // ③: 分组的真相源在 ui-store（画布与 tab 快照共读同一份，不再各存一份 ref）
    groups: (Array.isArray(ui.groups) ? ui.groups : []) as any[],
    // C3: 注释同源（ui.comments → tab 快照/签名）
    comments: (Array.isArray(ui.comments) ? ui.comments : []) as any[],
    ui: { mode: ui.mode, subState: ui.subState ?? null, viewport: ui.canvasViewport ?? null },
  }
}
function liveGraph(): WfGraph {
  const f = liveFields()
  return {
    ...f,
    nodes: clone(f.nodes),
    edges: clone(f.edges),
    appLayout: clone(f.appLayout),
    stashed: f.stashed ? [...f.stashed] : undefined,
    groups: clone(f.groups),
    comments: clone(f.comments),
  }
}
/**
 * 「这颗未保存的星要不要亮」的实时判定 —— 走 `liveFields()` 但**不克隆**。
 * 2026-10-02 实测：监视器是 `deep: true`，拖动节点时每帧都跑到这里，而克隆版要用 JSON 往返
 * 拷 nodes/edges/appLayout/groups 再序列化一次 —— 他那张 48 节点 × 43 边的 replica 图上量到
 * **0.239ms/帧**（不克隆 0.039ms，省 6.1×）。这**不是**「特别卡」的主因（只占 1.4% 帧预算；
 * 实测段与「主因没找到」都记在任务账 b），但这条路径每帧都走，省下来是白送的。
 * 签名只读字段（nodeSig/edgeSig 不改任何东西），所以克隆从来不是必需的。
 * 也刻意复用同一个 `sigOf`/`graphSigOf` —— 序列化算式同样只许一份。
 */
const liveSig = (): string => sigOf(liveFields() as WfGraph)
const liveGraphSig = (): string => graphSigOf(liveFields() as WfGraph)

function markDirtyFromLive(t: string) {
  const clean = cleanSig.get(t)
  // 基线未立 (boot/换图落定窗口未到期) → 无从判脏, 保持无星
  if (clean === undefined) return
  setDirty(t, liveSig() !== clean)
}

// 画布/布局/暂存/界面态任一变更 → 实时判脏。
// 落定窗口 (滑动式): 载图后应用壳初始化 (dock 首建 appLayout / 暂存默认集合 / 界面态回放)
// 分多拍到达, 窗口内的变更持续重臂窗口; 画布几何变更仅在有用户手势 (pointerdown/keydown)
// 晚于开窗时才判真编辑立即关窗, 否则视为载图回放并入滚动基线。窗口到期以现值立干净基线。
const BASELINE_SETTLE_MS = 2500
/** 用户手势时戳: 落定窗口内画布几何变更只有晚于开窗后的手势才算真编辑
 *  (载图回放 alpha-load-graph → 反序列化写入 属机器变更, 无 DOM 事件) */
let lastUserGestureAt = 0
let baselineArmedAt = 0
if (typeof window !== 'undefined') {
  const noteGesture = () => { lastUserGestureAt = Date.now() }
  window.addEventListener('pointerdown', noteGesture, true)
  window.addEventListener('keydown', noteGesture, true)
  // 应用态板块（文件列表 / 阅读文档 / Base / 关系图谱）写节点参数**不经过**上面那条基线 watch
  // 吃的那个源（它盯的是画布图与界面态的序列化签名），所以板块设完视图/筛选/切档而星不亮。
  // 本文件才是那枚 `*` 的真相源 ⇒ 由拥有者自己订阅那条写口，而不是让写口去猜谁在渲染。
  setNodeParamDirtySink(() => { markDirtyFromLive(activeWfType.value) })
}
function beginBaseline(t: string) {
  baselineGraphSig = liveGraphSig()
  baselineArmedAt = Date.now()
  armBaseline(t)
}
function armBaseline(t: string) {
  if (baselineTimer != null) window.clearTimeout(baselineTimer)
  baselineTimer = window.setTimeout(() => {
    baselineTimer = null
    baselineGraphSig = null
    cleanSig.set(t, liveSig())
  }, BASELINE_SETTLE_MS)
}
function closeBaselineWindow() {
  if (baselineTimer != null) { window.clearTimeout(baselineTimer); baselineTimer = null }
  baselineGraphSig = null
}
watch(
  // ③: 分组必须在监视源里 —— 不在就是「搭了组而那颗星不亮」，
  // 用户靠星判断有没有没保存的东西，漏一项就是静默丢东西。
  [() => ui.nodes, () => ui.edges, () => ui.appLayout, () => ui.stashedNodes, () => ui.groups, () => ui.comments, () => ui.mode, () => ui.subState],
  () => {
    const t = activeWfType.value
    if (baselineTimer != null) {
      const geomChanged = liveGraphSig() !== baselineGraphSig
      if (geomChanged && lastUserGestureAt >= baselineArmedAt) {
        // 开窗后有用户手势 → 判为真编辑: 关窗, 立盘上定稿为干净基线再比对
        closeBaselineWindow()
        if (!cleanSig.has(t)) cleanSig.set(t, wfGraphs[t] ? sigOf(wfGraphs[t]) : liveSig())
        markDirtyFromLive(t)
      } else {
        if (geomChanged) baselineGraphSig = liveGraphSig() // 载图回放写入 → 并入基线前滚动
        armBaseline(t)
      }
      return
    }
    markDirtyFromLive(t)
  },
  { deep: true },
)

/** 显式保存成功广播 (workflow-storage.saveToServer 派发) → 该桶消星 */
window.addEventListener('alpha-workflow-saved', (e: Event) => {
  const page = String((e as CustomEvent<{ page?: string }>).detail?.page || '')
  if (!page) return
  if (page === activeWfType.value) cleanSig.set(page, sigOf(liveGraph()))
  else if (wfGraphs[page]) cleanSig.set(page, sigOf(wfGraphs[page]))
  setDirty(page, false)
  // 存盘成功 ⇒ 快照里那一份也该撤（否则下一次 reload 会把**已保存**的旧内容当未保存改动搬回来）
  writeDevSnapshot()
})
/** 服务端乐观锁 409 拒绝 → 可见 toast (星保持 = 诚实未存上) */
window.addEventListener('alpha-workflow-save-rejected', (e) => {
  const reason = String((e as CustomEvent<{ reason?: string }>).detail?.reason || '工作流已被其他窗口更新')
  toast.showToast('error', `保存被拒：${reason}（刷新页面同步后可再保存）`, 4200)
})
/** ui 八报: 保存遇 409 → 已自动同步服务端版本重试成功。覆盖了他窗那一版，须明说。 */
window.addEventListener('alpha-workflow-save-rebased', (e) => {
  const d = (e as CustomEvent<{ from?: number | null; to?: number }>).detail || {}
  toast.showToast('info',
    `已同步服务端版本 ${d.from ?? '?'} → ${d.to ?? '?'} 后保存成功（另一窗口的更新已被本次画布覆盖）`,
    4200)
})
/** 跨窗 tab 清单对齐 (wf-tabs.ts 轮询派发): 盘上文档 = 双端共同真相。
 *  清单/标签/顺序即时镜像; 激活页仅在本窗激活 tab 被远端删除时跟随迁移
 *  (哪扇窗停在哪页 = 窗口级导航, 不强抢)。 */
if (!lightBootWf) window.addEventListener('alpha-wf-tabs-remote', (e: Event) => {
  const doc = (e as CustomEvent<{ tabs?: unknown[]; active?: string }>).detail
  if (!doc || !Array.isArray(doc.tabs) || !doc.tabs.length) return
  if (JSON.stringify({ tabs: wfTabs.value, active: activeWfType.value })
    === JSON.stringify({ tabs: doc.tabs, active: doc.active })) return
  wfTabs.value = JSON.parse(JSON.stringify(doc.tabs))
  const prev = activeWfType.value
  if (!wfTabs.value.some((t) => t.type === prev)) {
    const next = (typeof doc.active === 'string' && wfTabs.value.some((t) => t.type === doc.active))
      ? doc.active
      : wfTabs.value[0].type
    activeWfType.value = next
    loadWfGraph(next).catch((err) => onWfSwitchFail('跨窗同步后切换工作流失败', next, err))
  }
})

const wfFileName = computed(() => {
  const map: Record<string, string> = { chat: '单聊助手.aziya', group: '产品讨论群.aziya', kb: '项目知识库.aziya', verify: '验证工作流.aziya' }
  return map[activeWfType.value] || `${wfTabs.value.find((t) => t.type === activeWfType.value)?.label || '未命名'}.aziya`
})
function labelOf(type: string): string {
  return wfTabs.value.find((x) => x.type === type)?.label || type
}

/** 把当前画布收进内存快照 (切页/复制/导出前调用)；不落任何盘。 */
function saveCurrentWf() {
  flushRegisteredDockLayout()
  // （用户实拍「进入蓝图内部忘记出来去点其他工作流直接报废了」）：收快照之前先把下钻
  // 视图**整层退出**。留在里面收的那一份是"里面那几颗"，而页键在 loadWfGraph 第一行就已经
  // 换成目标图（:312，在 await 之前）—— 于是这一份过期内容有机会被存进**另一张图**的桶里，
  // 盘上出现「A 的节点 + B 的边」（实测坏掉的正是 .aziya/workflows/wq.json 00:41:47 那一次）。
  // 走 window 事件是因为下钻栈住在 CanvasPanel 的 setup 里，这一侧没有它的引用。
  window.dispatchEvent(new Event('alpha-exit-subgraph-all'))
  wfGraphs[activeWfType.value] = liveGraph()
}

function remoteToGraph(remote: any): WfGraph {
  return {
    nodes: clone(remote.nodes || []),
    edges: clone(remote.edges || []),
    appLayout: remote.appLayout || null,
    stashed: Array.isArray(remote.stashed) && remote.stashed.length ? [...remote.stashed] : [],
    // ③: 分组随盘上文档往返；旧文档没这个键 = 这张图从来没存过组（空表是事实，不是丢数据）
    groups: Array.isArray(remote.groups) ? clone(remote.groups) : [],
    // C3: 注释同口径随盘上文档往返
    comments: Array.isArray(remote.comments) ? clone(remote.comments) : [],
    ui: remote.uiState && remote.uiState.mode
      ? { mode: remote.uiState.mode, subState: remote.uiState.subState ?? null, viewport: sanitizeCanvasViewport(remote.uiState.viewport) }
      : { mode: 'use', subState: null, viewport: null },
  }
}

/** 载入目标工作流图 = 盘上文档唯一读源。
 *  脏 tab 续用内存快照 (未保存改动不丢, 星标警示)；干净 tab 每次重新拉盘。 */
async function loadWfGraph(type: string) {
  window.__NODE_PAGE = type
  // 网络拉盘 + 反序列化 —— 但切走时 saveCurrentWf() 已经把内存那份存过盘，切回来拉到的
  // 就是同一份内容。内存有图就直接用（省一次往返；dirty 与否都一样），首次打开/内存没有
  // 的（别处建的工作流）仍走盘。多窗口同时开同一张图的场景不覆盖 —— 那是另一个量级的问题。
  if (wfGraphs[type]) {
    // 预设锁定图（干净 tab）：切回时重拉盘刷新内存图的 appLayout —— 文档是预设唯一真相源，包作者改了预设要能被读到；脏 tab 不拉（保护未保存改动）
    if (!isDirty(type) && isPresetLocked(wfGraphs[type].appLayout)) {
      try {
        const remote = await loadCanvasFromServer()
        if (remote && typeof remote === 'object') {
          wfGraphs[type] = remoteToGraph(remote)
          beginBaseline(type)
        }
      } catch (e) { logger.warn('App', '预设图重拉盘失败，沿用内存快照:', type, e) }
    }
    await applyGraphSideEffects(type, wfGraphs[type])
    if (!isDirty(type)) beginBaseline(type)
    return
  }
  let remote: any = null
  try { remote = await loadCanvasFromServer() } catch (e) { logger.warn('App', '拉取盘上工作流失败:', type, e) }
  const hasDiskDoc = !!remote && (
    ((remote.nodes as unknown[]) || []).length > 0 || !!remote.savedAt || remote.hasDoc === true
  )
  const legacy = legacyGraphs[type]
  if (hasDiskDoc) {
    wfGraphs[type] = remoteToGraph(remote)
    delete legacyGraphs[type]
  } else if (legacy && Array.isArray(legacy.nodes) && legacy.nodes.length) {
    // 一次性抢救: 桶上无文档 + 旧 LS 快照非空 → 显式保存上盘一次
    wfGraphs[type] = legacy
    const ok = await saveCanvasToServer(
      legacy.nodes as never[], legacy.edges as never[], labelOf(type), null,
      legacy.appLayout === null ? undefined : legacy.appLayout,
      // 一次性抢救路径**不带分组**（第五个参数之后不加第六个 = undefined = 字段缺席）：
      // 旧 localStorage 快照里从来没有分组这件事，拿空表去覆盖会把盘上真有的组抹掉。
    )
    if (ok) setDirty(type, false)
    else setDirty(type, true) // 未上盘成功 = 保持有星, 诚实
    delete legacyGraphs[type]
  } else {
    // 盘上无此桶 → 空白工作流 (空壳裁定: 不自愈回任何兜底蓝图)
    wfGraphs[type] = { nodes: [], edges: [] }
  }
  await applyGraphSideEffects(type, wfGraphs[type])
  if (!isDirty(type)) beginBaseline(type)
}

/** 派发换图事件 + 应用态产物/界面状态恢复 (无任何写盘副作用) */
async function applyGraphSideEffects(type: string, g: WfGraph) {
  window.dispatchEvent(new CustomEvent('alpha-load-graph', { detail: g }))
  await nextTick()
  if (g.appLayout) ui.setAppLayout(g.appLayout)
  // 锁定旗标随图走：载入 presetLocked 预设图 → flush/persist/watcher 三处改为「预设优先」（不写回、绕过签名短路）；载普通图 → 恢复常规写回
  ui.setAppLayoutPresetLocked(isPresetLocked(g.appLayout))
  ui.setStashedNodes(g.stashed ?? null)
  // ③: 载图必须同时换组 —— 只换节点不换分组，就会把上一张图的框
  // 留在这一张图上（那些框里此刻框着的是**这张**图的节点，纯属串台的假分组）。
  // 第二参是这张图的节点：旧盘上的矩形是按 20px 组头摆的，交给 normalize 沿几何往上补到
  // 新组头不再压住最上面那排节点（节点一格不动，幂等 —— 见 lib/node-groups.ts:liftGroupTopsForHeader）。
  ui.setGroups(g.groups ?? [], (g as { nodes?: unknown }).nodes ?? [])
  // C3: 载图同时换注释 —— 只换节点不换注释，上一张图的便签会留在新图上（与分组串台同一种病）
  ui.setComments((g as { comments?: unknown }).comments ?? [])
  if (g.ui) {
    ui.mode = g.ui.mode as Mode
    ui.subState = g.ui.subState as EditSubState | null
  }
  // F03: 画布视口随图回来（盘上 uiState.viewport），切图/重载后缩放一致
  ui.setCanvasViewport((g.ui as { viewport?: unknown } | undefined)?.viewport ?? null)
}

function onWfSwitchFail(what: string, type: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  logger.error('App', `${what}:`, type, e)
  toast.showToast('error', `${what}：${msg || '未知错误'}`, 3200)
}

async function onSelectWorkflow(t: string) {
  if (t === activeWfType.value) return
  // 目标不在页签清单里（桥接 / 深链进来的图）：先按同一条语义补一条引用页签，再切。
  const widened = ensureTabForType(wfTabs.value as never, t, labelOf(t))
  if (widened.added) {
    wfTabs.value = widened.tabs as typeof wfTabs.value
    saveWfTabs()
    touchWfTabs()
  }
  saveCurrentWf()
  markDirtyFromLive(activeWfType.value) // 离开前把未保存增量记在旧 tab 星上
  activeWfType.value = t
  touchWfTabs()
  logger.info('App', '切换工作流:', t)
  try {
    await loadWfGraph(t)
  } catch (e) {
    onWfSwitchFail('切换工作流失败', t, e)
  }
}

/** 加号: 新建工作流 — 新 tab + 空白画布并切过去 (空壳裁定: 空白画布, 节点由用户自加) */
const WF_KIND_LABEL: Record<string, string> = { chat: '聊天', group: '群聊', kb: '知识库', verify: '验证', blank: '空白工作流' }
async function onNewWorkflow(kind?: string, opts?: { silent?: boolean }) {
  saveCurrentWf()
  markDirtyFromLive(activeWfType.value)
  const base = WF_KIND_LABEL[kind || 'blank'] || '空白工作流'
  let i = wfTabs.value.length + 1
  let label = `${base} ${i}`
  while (wfTabs.value.some((t) => t.label === label)) { i++; label = `${base} ${i}` }
  const type = `wf-${Date.now()}`
  wfTabs.value.push({ type, label, kind: kind || 'blank' })
  saveWfTabs()
  wfGraphs[type] = { nodes: [], edges: [] }
  activeWfType.value = type
  touchWfTabs()
  try {
    await loadWfGraph(type)
  } catch (e) {
    onWfSwitchFail('新建工作流失败', label, e)
  }
  if (!opts?.silent) toast.showToast('success', `已创建工作流「${label}」—— 空白画布，前往「节点」添加节点`, 2600)
  logger.info('App', '新建工作流:', label)
}

/** 顶栏 tabs 拖拽排序 —— 按外壳传回的可见顺序重排 wfTabs 并持久化清单 */
function onReorderWorkflow(types: string[]) {
  if (!Array.isArray(types) || !types.length) return
  const rank = new Map(types.map((t, i) => [t, i]))
  wfTabs.value = [...wfTabs.value].sort(
    (a, b) => (rank.get(a.type) ?? types.length) - (rank.get(b.type) ?? types.length),
  )
  saveWfTabs()
  logger.info('App', '工作流排序:', types.join(' → '))
}

// ─── tabs 右键菜单动作 ──────────────────────────────────────────────────────
function onRenameWorkflow(t: string, label: string) {
  const tab = wfTabs.value.find((x) => x.type === t)
  if (!tab || !label) return
  tab.label = label
  saveWfTabs()
  logger.info('App', '重命名工作流:', t, '→', label)
}
/** 复制/另存为共用: 深拷贝源工作流 → 新 tab。副本盘上不存在 → 有星 (未保存)。
 *  andSwitch=true = 复制 (切到副本); false = 另存为 (留在当前)。 */
async function duplicateWorkflowCore(type: string, andSwitch: boolean) {
  const src = wfTabs.value.find((x) => x.type === type)
  if (!src) return
  if (type === activeWfType.value) saveCurrentWf()
  const srcGraph = wfGraphs[type]
  if (!srcGraph || !Array.isArray(srcGraph.nodes) || !srcGraph.nodes.length) {
    toast.showToast('error', `「${src.label}」没有可复制的内容`, 2600)
    return
  }
  const type2 = `wf-${Date.now()}`
  let label = `${src.label} 副本`
  let i = 2
  while (wfTabs.value.some((x) => x.label === label)) { label = `${src.label} 副本 ${i++}` }
  let copy: WfGraph
  try { copy = JSON.parse(JSON.stringify(srcGraph)) as WfGraph } catch { return }
  const srcIdx = wfTabs.value.findIndex((x) => x.type === type)
  wfTabs.value.splice(srcIdx + 1, 0, { type: type2, label, kind: src.kind })
  saveWfTabs()
  wfGraphs[type2] = copy
  cleanSig.set(type2, '')       // 盘上无此桶 → 基线 = 不可能相等 → 必脏
  setDirty(type2, true)
  logger.info('App', andSwitch ? '复制工作流:' : '另存工作流:', src.label, '→', label)
  if (andSwitch) {
    markDirtyFromLive(activeWfType.value)
    activeWfType.value = type2
    touchWfTabs()
    try { await loadWfGraph(type2) } catch (e) { onWfSwitchFail('切换到副本失败', label, e) }
  }
  toast.showToast('success', andSwitch ? `已复制为「${label}」(未保存)` : `已另存为「${label}」(未保存)`, 2600)
}
function onDuplicateWorkflow(t: string) { void duplicateWorkflowCore(t, true) }
function onSaveAsWorkflow(t: string) { void duplicateWorkflowCore(t, false) }

/** 显式保存 = 唯一上盘通道 (Ctrl+S / 右键保存 / 顶栏保存)。 */
async function onSaveWorkflow(t: string) {
  const label = labelOf(t)
  if (t !== activeWfType.value) {
    toast.showToast('info', `「${label}」当前没有未保存的改动（保存需先切到该工作流）`, 2800)
    return
  }
  flushRegisteredDockLayout()
  const g = liveGraph()
  wfGraphs[t] = g
  try {
    // appLayout 为 null (从未进过应用态) → 形参 undefined = 字段缺席保留服务端值
    const ok = await saveCanvasToServer(
      g.nodes as never[], g.edges as never[], label, null,
      g.appLayout ? (g.appLayout as never) : undefined,
      // ③: 分组的显式保存通道 —— liveGraph 一定给数组，空数组就是「这张图没组了」，
      // 与 appLayout 的「undefined = 字段缺席保留」是两种语义，不能混。
      g.groups as never,
      // C3: 注释同口径（liveGraph 恒给数组）
      (g.comments ?? []) as never,
    )
    if (ok) {
      cleanSig.set(t, sigOf(g))
      setDirty(t, false)
      toast.showToast('success', `已保存「${label}」`, 2400)
      logger.info('App', '显式保存工作流:', label)
    } else {
      // 409 由 rejected 事件专门报; 此处兜底其余失败 (离线等) → 星保持
      setDirty(t, true)
      toast.showToast('error', `「${label}」保存未成功 (检查后端)，改动仍以 * 标记`, 3600)
    }
  } catch (e) {
    setDirty(t, true)
    toast.showToast('error', `保存失败: ${e instanceof Error ? e.message : String(e)}`, 3200)
  }
}

function onBookmarkWorkflow(t: string) {
  const label = labelOf(t)
  toast.showToast('info', `「${label}」已加入书签（书签入口将在后续版本提供）`, 2800)
}
function onExportWorkflow(t: string) {
  const label = labelOf(t)
  if (t === activeWfType.value) saveCurrentWf()
  const g = wfGraphs[t]
  const nodes = Array.isArray(g?.nodes) ? g.nodes : []
  const edges = Array.isArray(g?.edges) ? g.edges : []
  const layout = Array.isArray(g?.layout) ? g.layout : null
  const json = exportWorkflow(nodes, edges, layout)
  downloadJson(`${label}.json`, json)
  logger.info('App', '导出工作流:', label, nodes.length, '节点')
}
function onExportApiWorkflow(t: string) {
  const label = labelOf(t)
  toast.showToast('info', `「${label}」导出 (API) 暂未接入，敬请期待`, 2800)
}
/** 清除工作流: 清空该槽图与应用态产物 (内存); 与盘上定稿不一致时自然带星 */
async function onClearWorkflow(t: string) {
  wfGraphs[t] = { nodes: [], edges: [] }
  if (t === activeWfType.value) {
    try {
      await applyGraphSideEffects(t, wfGraphs[t])
      markDirtyFromLive(t)
    } catch (e) { onWfSwitchFail('清除后重载失败', labelOf(t), e) }
  } else {
    setDirty(t, sigOf(wfGraphs[t]) !== cleanSig.get(t))
  }
  toast.showToast('success', `已清除「${labelOf(t)}」的画布内容 (未保存, 带 * 提示)`, 2600)
  logger.info('App', '清除工作流:', t)
}
/** 关闭 tab: 脏 tab 先确认 (内存快照随关即丢) → 从清单与内存图删除; 关的是当前 → 切到首个剩余 */
async function onCloseWorkflow(t: string) {
  const idx = wfTabs.value.findIndex((x) => x.type === t)
  if (idx < 0) return
  if (isDirty(t)) {
    const ok = await confirmDialog({
      title: '关闭未保存的工作流',
      message: `「${labelOf(t)}」有未保存改动（标签带 *），关闭后这些改动将丢失。仍要关闭吗？`,
      confirmText: '仍要关闭',
      danger: true,
    })
    if (!ok) return
  }
  wfTabs.value.splice(idx, 1)
  // 空壳裁定: 关掉最后一个 tab 兜底给空白工作流, 不再复活 chat 预置页
  if (!wfTabs.value.length) wfTabs.value.push({ type: `wf-${Date.now()}`, label: '空白工作流 1', kind: 'blank' })
  saveWfTabs()
  delete wfGraphs[t]
  cleanSig.delete(t)
  setDirty(t, false)
  if (activeWfType.value === t) {
    activeWfType.value = wfTabs.value[0].type
    touchWfTabs()
    loadWfGraph(activeWfType.value).catch((e) => onWfSwitchFail('关闭后切换工作流失败', activeWfType.value, e))
  }
}

/** 首启初始化: 载入激活工作流 (挂载编排保留在 App.vue 壳层) */
async function initWfGraph() {
  await loadWfGraph(activeWfType.value)
}

  return {
    wfTabs, topbarWorkflows, activeWfType, wfFileName, wfGraphs, dirtyTypes,
    saveWfTabs, saveCurrentWf, loadWfGraph, touchWfTabs, initWfGraph, isDirty,
    onSelectWorkflow, onNewWorkflow, onReorderWorkflow,
    onRenameWorkflow, onDuplicateWorkflow, onSaveAsWorkflow, onSaveWorkflow,
    onBookmarkWorkflow, onExportWorkflow, onExportApiWorkflow,
    onClearWorkflow, onCloseWorkflow,
  }
}
