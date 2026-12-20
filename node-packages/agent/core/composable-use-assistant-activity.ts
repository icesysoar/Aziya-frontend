// use-assistant-activity.ts — 「助手正在操作哪张工作流/哪颗节点」的前端单例轮询。
// 3s 轮询 GET /api/run/activity，分发给两处：AppTopShell（面板级高亮）与 node-registry（逐卡高亮）。
// 模块级单例：首次调用启动常驻 interval（应用壳生命周期=轮询生命周期，不做 onUnmounted 清理）。
// ⚠ 两条性能纪律（用户 2026-10-05 报卡顿的收口）：① 无活动时不得换引用（旧版每 3s 换新对象 ⇒ 空闲也全画布重渲染）；
// ② 逐卡判据不得读整份状态（isNodeOperating(id) 背后是按 key 粒度的 reactive Map）。
// 与 execution-status / port-edge-count 同一手法：真变异要能被锁测打红。
import { ref, reactive } from 'vue'
import { restFetch } from '../../net/core/net-rest.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { isLightBootEntry } from '../../../src/sys-boot-entry.ts'
export interface AssistantActivityState {
  active: boolean
  page: string | null
  nodeId: string | null
  nodeType: string | null
  actor: string | null
  phase: 'workflow' | 'node'
  /** run=机器面执行；takeover=接管控制器调工具（带色档与最近工具名） */
  source?: 'run' | 'takeover'
  /** 操作者类别（后端新字段；旧后端缺省时界面按 source+actor 回退判断） */
  actorKind?: 'agent' | 'external' | 'takeover'
  tool?: string | null
  tone?: number | null
  controllerName?: string | null
  agentName?: string | null
  startedAt: string
  updatedAt: string
}

const IDLE: AssistantActivityState = {
  active: false, page: null, nodeId: null, nodeType: null,
  actor: null, phase: 'node', source: 'run', tool: null, tone: null,
  controllerName: null, agentName: null, startedAt: '', updatedAt: '',
}

/**
 * 模块级单例状态。**只给面板级消费方读**（当下就一处：顶栏 tab 外框）——
 * 消费方数量与 tab 数同阶，换引用的代价可以接受。
 * 逐卡消费方走 `isNodeOperating`，不读这份（纪律②）。
 */
export const assistantActivity = ref<AssistantActivityState>({ ...IDLE })
/**
 * 全量活动（2026-10-22 用户：「接管状态要支持多人的」）—— 每一位在接管的助手各一条。
 * 上面那份仍是「最近一条」：老消费方（顶栏 tab 高亮）读它就够；操作条要一人一行，读这份。
 * 同值守卫按整组比：只有真有人多/少一条、或某条内容变了才换引用。
 */
export const assistantActivities = ref<AssistantActivityState[]>([])

/**
 * 「哪颗节点此刻正被操作」的按键索引 —— **节点卡唯一的读入口**。
 * 为什么是 reactive Map 而不是把 `assistantActivity` 交给卡片：ref 换一次引用，
 * 所有在渲染函数里读过它的组件全部重跑；一张 48 节点的图 = 每 3 秒 48 次全量 diff。
 * reactive Map 的 `get(id)` 按键追踪 ⇒ 状态真变（换节点 / 收工）时只有涉及的那一两张卡
 * 收到通知。表里恒至多一个键（后端单槽最后写者胜），但形状是 Map 而不是
 * 「一个 `activeNodeId: string | null`」—— 后者换引用仍会惊动全部订阅者。
 */
const operatingNodes = reactive(new Map<string, boolean>())

/**
 * 这一颗节点此刻是否正被机器面/接管助手执行。
 * 在节点卡的渲染函数里调它即注册「按键」响应式依赖 —— 这正是本仓要的形状
 * （渲染函数里读响应式值 = 注册依赖；别在 setup 里缓存成常量，那就不更新了）。
 */
export function isNodeOperating(nodeId: unknown): boolean {
  if (typeof nodeId !== 'string' || !nodeId) return false
  return operatingNodes.get(nodeId) === true
}

/** 给锁用的可复现读数：按键表里此刻有几颗（真发没发出去，锁能看见，不靠日志自证） */
export function operatingNodeCount(): number { return operatingNodes.size }

/** 测试用：把一轮读到的一批状态直接喂进三个出口（生产代码不许调 —— 出口归 pollOnce 管） */
export function __applyActivityListForTest(list: AssistantActivityState[]): void { applyActivityList(list) }
/** 测试用：单条形状的旧写法（等价于「一组里只有这一条」） */
export function __applyActivityForTest(next: AssistantActivityState): void { applyActivityList([next]) }

/** 测试用：复位按键表（生产代码不许调 —— 生命周期归 applyActivityList 管） */
export function __resetOperatingNodesForTest(): void {
  operatingNodes.clear()
}

/** 两份状态真变了没有（同值守卫的判据 —— 字段逐个比，不靠 JSON 往返） */
function sameActivity(a: AssistantActivityState, b: AssistantActivityState): boolean {
  return a.active === b.active
    && a.page === b.page
    && a.nodeId === b.nodeId
    && a.nodeType === b.nodeType
    && a.actor === b.actor
    && a.phase === b.phase
    && (a.source || 'run') === (b.source || 'run')
    && (a.actorKind || '') === (b.actorKind || '')
    && (a.tool ?? null) === (b.tool ?? null)
    && (a.tone ?? null) === (b.tone ?? null)
    && (a.controllerName ?? null) === (b.controllerName ?? null)
    && (a.agentName ?? null) === (b.agentName ?? null)
    && a.startedAt === b.startedAt
    && a.updatedAt === b.updatedAt
}

/** 一整组读数真变了没有：先比条数，再逐条比（多人接管时条数就是内容） */
function sameList(a: AssistantActivityState[], b: AssistantActivityState[]): boolean {
  if (a.length !== b.length) return false
  return a.every((x, i) => sameActivity(x, b[i]))
}

/**
 * 把这一轮读到的一批状态落到三个出口，**都在真变时才动手**。
 * 出口一 = 按键 Map（每张卡）；出口二 = 「最近一条」的 ref（顶栏 tab 高亮那类老消费方）；
 * 出口三 = 全量数组（一人一行的接管操作条）。
 * 收工（不再出现在这批里）的键当场删掉：留着就是「界面说这颗还在被操作」，
 * 而后端 finally / TTL 已经清了 —— 属 §1.6 那族假读数。
 * 多人同时在动 ⇒ 表里可以**同时有几个键**（一人一颗），这是 2026-10-22 那次改形的本体。
 */
function applyActivityList(list: AssistantActivityState[]): void {
  const nextKeys = new Set<string>()
  for (const a of list) if (a.active && a.nodeId) nextKeys.add(a.nodeId)
  for (const k of Array.from(operatingNodes.keys())) if (!nextKeys.has(k)) operatingNodes.delete(k)
  for (const k of nextKeys) if (!operatingNodes.has(k)) operatingNodes.set(k, true)
  const last = list.length ? list[list.length - 1] : { ...IDLE }
  if (!sameActivity(assistantActivity.value, last)) assistantActivity.value = last
  if (!sameList(assistantActivities.value, list)) assistantActivities.value = list
}

let started = false

async function pollOnce(): Promise<void> {
  try {
    const r = await restFetch(buildConnectionConfig(), '/api/run/activity') as
      { ok?: boolean; activity?: AssistantActivityState; activities?: AssistantActivityState[] }
    const list = Array.isArray(r?.activities) ? r.activities.filter((a) => a && a.active).map((a) => ({ ...a })) : []
    // 旧后端只回 activity ⇒ 退化成「一条」，不许因为读不到数组就当没人操作
    if (!list.length && r?.activity?.active) list.push({ ...r.activity })
    applyActivityList(list)
  } catch (e) {
    // 后端不在/网络抖动：保持上次状态不清零（下一轮再试），陈旧与否由消费方按 updatedAt 自判。
    // 刻意不重置成 IDLE —— 一次网络抖动就把「有人正在操作」抹掉，是 §1.6 那族假读数。
    // 这一条**不是**无声吞：离线/后端未起是这台机器的常态（浏览器模式没后端也能开），
    // 每 3 秒打一条 warn 会把控制台刷满并盖掉真错，故只留计数位供排障时读。
    pollFailures++
  }
}

/** 连续失败轮数（排障时读；刻意不刷 console —— 离线态下每 3 秒一条会盖掉真错） */
let pollFailures = 0
/** 给锁与排障用的读数：这条轮询累计失败次数（不抛、不刷屏，但可查） */
export function assistantPollFailures(): number { return pollFailures }

/** 幂等启动：首个消费方调用即开始常驻轮询（3s，轻量 GET；窗口不可见时降到 15s） */
export function useAssistantActivity(): { activity: typeof assistantActivity; activities: typeof assistantActivities } {
  // 轻启动窗（设置 / 仓库 / 日志 / 内置浏览器）没有画布，也没有助手活动要显示：
  // 这条 3s 轮询在辅助窗里是纯浪费（一颗独立渲染进程自己烧自己）。
  // 与 `node-editor/app-bridge-poll.ts` 同一口径、同一形状（判据都读 src/sys-boot-entry.ts 那一处）。
  if (typeof window !== 'undefined' && isLightBootEntry(window.location.hash)) {
    return { activity: assistantActivity, activities: assistantActivities }
  }
  if (!started) {
    started = true
    void pollOnce()
    let hiddenTicks = 0
    setInterval(() => {
      hiddenTicks++
      if (typeof document !== 'undefined' && document.hidden && hiddenTicks % 5 !== 0) return
      void pollOnce()
    }, 3000)
  }
  return { activity: assistantActivity, activities: assistantActivities }
}
