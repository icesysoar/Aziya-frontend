<!--
  App.vue — OpenAziya 根组件
  ============================================================================
  职责:
    1. 形态切换: 编排形态 ↔ 应用形态 (编辑中 / 使用中) —— 共用同一 vue-flow 画布
    2. 渲染: 渲染 NodeEditorShell (画布); 节点自带双形态 (app-form 渲染 Board.vue / compose 图元)
    3. 运行: 执行节点图 (runGraph → executionResults); 应用布局真源 = 节点几何 (position/size)
    4. 顶部工具栏: 标题 + 形态切换按钮 + 状态信息
  ============================================================================
-->
<script setup lang="ts">
import { computed, ref, watch, defineAsyncComponent, onMounted, onUnmounted, nextTick } from 'vue'
import { IconClose } from './node-alpha-icons.ts'
// M1: 文件导入 ref
const importFileRef = ref<HTMLInputElement | null>(null)
import { useUiStore } from './ui-store.ts'
// 模型选择唯一口径 (与输入栏模型 pill 共用，防两处各写一套)
import { checkChatModelAvailable } from '../node-packages/llm/core/llm-providers.ts'
import { resolveChatModel } from '../node-packages/llm/core/llm-provider-models.ts'
import { isLoopPlaceholder } from './core-loop-placeholder.ts'
// nodes-10 ①: 启动注入可用性探测环境快照 (llmProviders 数), 否则 llm:provider 探针恒 false 反向击穿 V4/V5
import { setRuntimeLlmProviders } from './core-availability.ts'
// nodes-66 方案 B: appLayout = dockview serialize() JSON —— 旧 tiling-layout split 树
// (含 sanitizeAppLayout) 已退役; dockview 自带校验, AppDockLayout 恢复失败自动重建默认三栏。
import { getHttpBase, buildConnectionConfig } from './core-connection-config.ts'
// 导入工作流：窗口级文件拖放 + 库面板「导入」按钮共用的载荷判据（纯函数那一份）
import { dragHasFiles, pickWorkflowFiles } from './wf-workflow-file-drop.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
// 接管变更的全局订阅（）：复用框架无关的 ChatSocket 与既有名册刷新通道
import { ChatSocket } from '../node-packages/net/core/net-ws.ts'
import type { ServerEvent } from './core-types.ts'
import { engineAuthHeaders } from './core-engine-network.ts'
import { executeGraph } from './core-execution-engine.ts'
// 2026-09-13 (用户拍板「统一到会话存储」): 板块发送/消息操作与左栏、对话框共用 session-store 数据源
import { useSessionStore, deliverToSession, createSessionForAgent, findAgentSessionId, upsertTakeoverTurn, takeoverTurnFields, setStaleTurnSweepHandler } from '../node-packages/session/core/session-store.ts'
// 会话去向唯一出口：打字进 Super Agent 的判定只走它（不在这里再判 meta.tempSession）
// ：控制者的工具过程复用未接管路径的同一个展示契约（ToolCallRecord）与同一张卡片
import { toToolCallRecord, orderedToolCalls, type TrajectoryTurn, type ToolCallRecord } from '../node-packages/tool/core/tool-call-record.ts'
// platform-08-1 V8: ask_user_question 问答卡共享状态（工具阻塞在此，chat-dialog 渲染问答卡）
import { askUser, cancelAsk } from './core-ask-user-store.ts'
// P2: 本轮判活从「跑了多久」换成「还有没有事情在发生」（判据与常量都在这一处）
import {
  createIdleDeadline,
  FRONTEND_TURN_IDLE_MS,
  TOOL_INFLIGHT_CEILING_MS,
} from './core-stream-liveness-policy.ts'
// A3：这一轮为什么失败是**数据**（backend/model/generic），界面那套设计好的「错误/警告」
// 卡（`chat-dialog/Board.vue` 的 `msgLevel`）读的就是这个位 —— 此前全仓零生产者，那张卡从没亮过。
import type { LlmErrorKind } from '../node-packages/llm/core/llm-error-data.ts'
import { kindOfError } from '../node-packages/llm/core/llm-error-data.ts'
// H1: 结构化执行日志 / 耗时收集
import { addExecutionLog, addNodeTiming, clearExecutionLogs, setNodeProgress, clearNodeProgress, noteNodeOutcome, setRunScope } from './core-execution-status.ts'
// ：「跑了但没算」那一句的落点与措辞（单点在 replica-fragment，两处运行口共用）
import { announceFragments, nodeOutcomeStatus } from './core-replica-fragment.ts'
// nodes-66 V2: 仅借用 page-renderer 的纯函数 —— collectBoardMessages (子图执行结果 →
//   会话消息聚合) + resolveSendTarget。渲染链 (buildPages/pageBlocks) 已退役；
//   旧的 hasBoardNodes 热启动判据随 2026-11-20「取消自动切换」一并退役，不再导入。
import { collectBoardMessages, resolveSendTarget } from './core-page-renderer.ts'
// M1: 工作流导入导出
import { exportWorkflow, downloadJson, importWorkflowFromFile } from './wf-workflow-io.ts'
import { currentPageKey } from './wf-workflow-storage.ts'
import { logger } from './core-logger.ts'
// nodes-50: 会话绑定助手 → 人格段注入 LLM system_prompt（+ 禁用工具清单）
import { fetchAgentPersona, type AgentPersona } from '../node-packages/agent/core/agent-persona.ts'
// -2 (MS-4 S2): 发送前钩子由 agent 包提供；壳只注入连接/日志/会话数据，不持有压缩实现。
import { createAutoCompaction } from '../node-packages/agent/core/core-auto-compaction.ts'
// : 助手级技能作用域（agentConfig.skills.enabled → 技能注册表过滤层）
import { agentConfigGet, agentTakeoverInbound, agentTakeoverOutbound, agentTakeoverReply } from '../node-packages/agent/core/agent-agents.ts'
// P2-B：本窗口自己持有接管凭据时，输入框里的话是「以她的名义说话」，不是「问她一个问题」
import { heldTakeover } from '../node-packages/takeover/core/takeover-credential.ts'
// 接管（）：单聊面也认租约 —— 判定与措辞走 lib/agent-takeover 单点
import { hasTakeoverOutbound, isTakenOver, takeoverOf } from '../node-packages/agent/core/agent-takeover.ts'
import { takeoverShouldDivert } from '../node-packages/takeover/core/takeover-modes.ts'
// ：经验入账（自进化环的单聊/画布收尾点；后端不可达静默 —— 经验是增益项不是依赖项）
// ：同拍送 EMA 计量样本（本轮注入了哪些基因 / 零命中基线 / 成本与成败）
// ：同拍再送胶囊复用事件（本轮命中过哪几枚胶囊 —— routing 计量）
import { setAgentSkillScope, skillPromptFromNames } from '../node-packages/skill/core/skill-skills.ts'
// nodes-66 V2: 第二套几何 (pageBlocks / board-layout / buildPagePreview / useLivePageRefresh
//   / PageTabs) 已从应用态活跃渲染路径退役 —— 应用布局真源 = 节点几何 (position/size)。
// Z1.3: App.vue 直接消费 ui-store 真两级状态 (phase/stage), 不再经 useModeManager 的 mode shim
// ui-20: 统一顶栏外壳（替换原 ModeSwitcher + 自造 app-toolbar + 窗控）
import AppTopShell from './ui-AppTopShell.vue'
import WindowControls from './ui-WindowControls.vue'
import AppRightDrawer from './ui-AppRightDrawer.vue'
// ui-20: 顶栏主题按钮 → theme store 切换
import { useThemeStore } from './ui-theme.ts'
// X2.3: 全局右侧菜单抽屉
// R157: 设置窗出首屏主路径 —— 异步组件 + 按需挂载（旧版静态 import 且关闭时也无条件
// 挂载，setup 照跑 = 首屏白背一个设置窗的体积与初始化）；chunk 由 manualChunks 放行名单独立成块。
const SettingsModal = defineAsyncComponent(() => import('./SettingsModal.vue'))
// W1-③: 依赖预检（用户 2026-11-07 改口径：结论只进日志，画布不再挂横幅）
import { useRunReadiness } from '../node-packages/task/core/composable-use-run-readiness.ts'
import AppConfirmModal from './ui-AppConfirmModal.vue'
// 首启引导向导（2026-10-24 吸收自 IcesyAgent onboarding，精简三步；首启判据在组件内）
import type { ModeTarget, Mode, EditSubState } from './ui-store.ts'
import { useToastStore } from './ui-toast.ts'
import { useChatQueueStore } from '../node-packages/chat/core/chat-queue-store.ts'
// 对话节点语义判据（chat.role / usage.block / 历史板块回落）在 chat 包内，壳不写节点类型名。
import { findChatInputNode, findChatTerminalNode } from '../node-packages/chat/core/chat-node-lookup.ts'
import { pushSteering, drainSteering, type SteeringItem } from '../node-packages/agent/core/core-steering-bus.ts'
// 「会话即任务卡」：三档投递（steer/queue/inject）+ 状态机 + 幂等/串行；卡挂会话文档，不另起存储
import { installSessionCardHost, deliverToSessionCard, noteRoundStarted, noteRoundEnded } from '../node-packages/session/core/session-card.ts'
// : 助手列表共享态 + 生效助手唯一回落口径（未绑定 → 主助手 → 首个）
import { useAgentStore } from '../node-packages/agent/core/agent.ts'
// W2.1: NodeEditorShell 是默认编辑模式（首屏必需），保持同步导入
import NodeEditorShell from './ui-NodeEditorShell.vue'
import { SHELL_BROWSER_HASH, SHELL_BROWSER_TITLE } from './sys-shell-browser-shared.ts'
// 「日志」那扇独立窗：hash 与标题两边共读这一处（主进程拼 URL 也读它）
import { LOGS_HASH, LOGS_TITLE } from './ui-logs-popout.ts'
/**
 * 辅助窗（设置/仓库/日志共一扇）：hash 段与页签清单都住 lib/boot-entry.ts，
 * 主进程拼 URL 与这里判「我该画哪一页」读同一张表（第二份字符串清单早晚先漂）。
 */
import { POPOUT_HASHES, AUX_TABS, type AuxTab, isLightBootEntry } from './sys-boot-entry.ts'
const POPOUT_AUX_HASH = POPOUT_HASHES.aux
// 日志面板：那一扇独立窗画的就是它（与画布上那块日志节点同一个本体，不另画一份）
import LogPanel from './ui-LogPanel.vue'
// 多工作流 (2026-09-22 读盘唯一真相源): 空壳裁定 —— 前端不内置任何预置蓝图/种子 tab;
// 工作流图的数据权威 = 服务端桶 (data/workflows/<page>.json) 唯一通道, localStorage 兜底已退役。
// S3.2: 全局错误边界
import ErrorBoundary from './ui-ErrorBoundary.vue'
// nodes-23-2: 全局 toast 已并入日志（2026-11-15 用户裁定：右上角弹窗统一由日志管理）；
// useToastStore 仍在（调用点不改），但不再在这里渲染第二份卡片。
// 编排（③④⑤）：拆活落票 / 派单走 queue / 轮末回传与对账 —— 判据全在 runtime/agent/orchestration.ts
import { useOrchestration } from '../node-packages/agent/core/composable-use-orchestration.ts'
// ui-40 返工 (用户实机复测「切换后还是同一个画布」): 原知识库/验证 = 各自专用真功能画布,
// 非首屏必需 → 异步按需加载 (与 AppShellView 等同一策略)。
// -14 P2: 群聊 tab 已节点化 (group-* 四板块走同一 vue-flow 画布), GroupChatCanvas 退役。
// : 知识库 tab 已节点化 (kb-* 两板块), KnowledgeBaseCanvas 退役。
// nodes-69: 验证 tab 已节点化 (verify-observe 板块 + run/assert 逻辑链), VerifyCanvas 退役。
// 多工作流 tab 域 (System A) composable 化
import { useWorkflowTabs } from './use-workflow-tabs.ts'
// app_* 工具面的渲染层宿主（2026-10-04）：工具定义在 runtime/executors/app-tools.ts，
// 摸状态的那一半在 node-editor/app-shell-host.ts —— 工具表不引状态模块，此处装配注入。
import { registerAppShellHost } from '../node-packages/agent/core/core-app-tools.ts'
import { createAppShellHost } from './core-app-shell-host.ts'
import { registerShellWorkflowAutomationHost } from './shell-automation-runtime.ts'
// 2026-10-05 助手远程操控（用户裁定 1a/1b）：节点「谁在操作」高亮状态（WS node_agent_op 帧驱动）
// 接管操作可视链路（2026-10-22）：后端 /api/run/activity 轮询 —— 接管控制器每次调工具都会
// 带色档/接管者/工具名回来；与节点环共用同一份接管色。
// 2026-10-31（体积）：三块都非首屏必需 —— 浏览器独立窗只在 popout 挂载、仓库管理页 vaultsOpen 才渲染、
// 首启引导首启一次。按需加载后 main.js 不再背着它们（体积台账里 main.js 超预算的主要来源）。
const ShellBrowserView = defineAsyncComponent(() => import('./ui-ShellBrowserView.vue'))
const OnboardingDialog = defineAsyncComponent(() => import('./ui-OnboardingDialog.vue'))

const ui = useUiStore()
// W1-③: 当前工作流可用性（ready / blockedBy）的界面唯一读口；打开工作流、保存、点运行前都会刷新
// 依赖预检：结论只进日志（用户 2026-11-07），这里只保留刷新入口给右键菜单用
const { refresh: refreshReadiness } = useRunReadiness()
const toast = useToastStore()
/** 运行中发出的下一条（队列 chip 与收尾自动接上共读这一份，见 stores/chat-queue-store） */
const chatQueue = useChatQueueStore()
/** 编排账的写口：派单/回传/对账都从这里进，App 不另写归属判断 */
const orchestration = useOrchestration({
  /**
   * P3（2026-11-08）：派单的起点节点在**投递那一刻**解析一次，显式写进载荷。
   * 判据与 runNodeSubgraph 的兜底同一把尺（第一张输入栏 → 它连到的用户输入节点）；
   * 解析不到就留空 —— 下游仍保留兜底，但「起点」从此是契约里的字段，而不是各自猜。
   */
  resolveStartNodeId: () => {
    const nodes = ui.nodes as any[]
    const chatInput = findChatInputNode(nodes)
    return chatInput ? resolveSendTarget(chatInput.id, nodes, ui.edges) : ''
  },
})
/**
 * P5：上一个进程（或重载前那一窗）留下的孤儿轮，在水合时被收口成「已停止」。
 * 这些轮次在这个新窗口里已经不可能再产出 ⇒ 交给编排层按 failed 收口，
 * 绝不让它停在 running 或被当成成功（30 分钟的 STALE_ASSIGNMENT_MS 兜不到这种）。
 */
setStaleTurnSweepHandler((sessionIds) => {
  for (const sid of sessionIds) void orchestration.reportOrphanRound(sid)
})

const sess = useSessionStore()
// 「会话即任务卡」宿主装配：卡读写走会话文档，三档副作用复用既有 steering-bus / chat-queue / 发轮链路，
// 这里只接线，不新造第二套调度。面板后续接 deliverToSessionCard(..., mode:'inject'|'queue'|'steer') 即可。
installSessionCardHost({
  hasSession: (sid) => !!sess.findSession(sid),
  read: (sid) => sess.cardOf(sid),
  write: (sid, card) => { sess.setCard(sid, card) },
  isRunning: (sid) => ui.isSessionRunning(sid),
  steer: (item) => { pushSteering(item) },
  enqueue: (payload, sid, text) => chatQueue.enqueue(payload, sid, text),
  startRound: (payload) => { void runNodeSubgraph(payload as never) },
  appendContext: (sid, deliveryId, text) => {
    const id = sess.genMsgId('user')
    sess.addMessage({ id, role: 'user', content: text, timestamp: Date.now(), injected: { deliveryId } }, sid)
    return id
  },
  hasPendingQueue: (sid) => chatQueue.listFor(sid).some((q) => !q.pushing),
  now: () => Date.now(),
})
// : 助手共享 store（列表缓存 + effectiveId）
const agentStore = useAgentStore()
// 发送前钩子：判据、阈值、摘要管线与模型切换策略全在 agent 包内（见 core-auto-compaction.ts）。
// 壳只提供连接配置与日志出口；压缩失败/在途/历史不足时钩子返回 null，发送原样继续。
const sendPreflight = createAutoCompaction({
  httpBase: () => buildConnectionConfig().httpBase,
  log: (line) => logger.info(line),
})
// X2.4: 全局设置入口（任意模式可达，复用 node-editor/SettingsModal）
// 2026-11-12 用户裁定：设置 / 日志 / 仓库不再各开一扇独立窗，改为**主窗内的一层全屏浮窗**
// （三页共用左侧页签栏）。开合位与页签住 components/app-aux.ts，主窗只负责渲染。
import { auxPanelOpen, auxPanelTab, auxPanelCategory, openAuxPanel, switchAuxPanel, closeAuxPanel } from './core-app-aux.ts'
/**
 * 设置那一屏 = **另一扇窗**（第二步；用户 2026-10-08 点了三条：默认就该弹出去、不要多点一下、
 * 不要每次重新加载）。三条的解法分两层：
 *  · 桌面壳 —— 开主进程那颗**预热好**的独立窗（自绘标题带 + 系统那三颗按钮 ⇒ 独立观感；
 *    同一份包指 `#/settings` ⇒ UI 与主窗同源；关掉只 hide 不销毁 ⇒ 再点是秒开）；
 *  · 浏览器 / dev —— 没有主进程可问，退回本窗整页接管，并把顶栏那一格与 `document.title` 换成「设置」。
 * 不做第二个 html 入口、不加第二条构建配置（那是同一屏的两种装配路径，早晚一边改一边忘）。
 * `baseDocTitle` 取的是加载时的原文（index.html 写的 `Aziya`），关掉原样还 —— 硬编码就是埋一颗对不上的账。
 */
const baseDocTitle = document.title
const isSettingsPopout = /^#\/settings/.test(window.location.hash)
if (isSettingsPopout) document.title = `设置 - ${baseDocTitle}`
/**
 * 独立那扇「AI 浏览器」窗（同一份包指 `#/shell-browser`，与上面那条设置窗的做法同构）。
 * hash 段与主进程那颗窗共用 `SHELL_BROWSER_HASH` —— 两处各写一遍字符串，早晚会有一处先漂。
 */
const isShellBrowserPopout = new RegExp(`^#\\/${SHELL_BROWSER_HASH}`).test(window.location.hash)
if (isShellBrowserPopout) document.title = `${SHELL_BROWSER_TITLE} - ${baseDocTitle}`
/**
 * 「日志」独立窗（用户 2026-11-02 点名）：同一份包指 `#/logs`，这一屏只摆日志面板。
 * 判据与设置窗同构 —— 主进程那扇窗加载时带了这个 hash（见 electron/main/main.ts），
 * hash 段两边共读 `LOGS_HASH`（两处各写一遍字符串，早晚有一处先漂）。
 */
const isLogsPopout = new RegExp(`^#\\/${LOGS_HASH}`).test(window.location.hash)
if (isLogsPopout) document.title = `${LOGS_TITLE} - ${baseDocTitle}`

/**
 * 辅助窗（2026-11-08 用户裁定）：设置 / 仓库 / 日志**共用一扇窗**，页签在渲染层切，不再一页一进程。
 * hash 形如 `#/aux/<tab>`；老 hash（`#/settings` 等）保留给外部直达，主进程那三个 IPC 现在都落到这一扇。
 * 主窗再点另一项 ⇒ 主进程发 `aux:switch-tab`，这里只换页签（不新开窗、不重载）。
 */
const isAuxPopout = new RegExp(`^#\\/${POPOUT_AUX_HASH}(\\/|$)`).test(window.location.hash)
const AUX_TAB_LABEL: Record<AuxTab, string> = { settings: '设置', logs: '日志' }
function auxTabOfHash(): AuxTab {
  const m = window.location.hash.match(new RegExp(`^#\\/${POPOUT_AUX_HASH}\\/([a-z-]+)`))
  const t = m?.[1] || ''
  return (AUX_TABS as readonly string[]).includes(t) ? (t as AuxTab) : 'settings'
}
const auxTab = ref<AuxTab>(auxTabOfHash())
function switchAuxTab(t: AuxTab): void {
  if (!(AUX_TABS as readonly string[]).includes(t)) return
  auxTab.value = t
  try { window.history.replaceState(null, '', `#/${POPOUT_AUX_HASH}/${t}`) } catch { /* file:// 下 replaceState 可能被拒 */ }
  document.title = `${AUX_TAB_LABEL[t]} - ${baseDocTitle}`
}
if (isAuxPopout) document.title = `${AUX_TAB_LABEL[auxTab.value]} - ${baseDocTitle}`
/**
 * 「这扇窗只渲染自己」的判据（2026-11-12）。
 * **唯一出处 = `lib/boot-entry.ts` 的 `isLightBootEntry`** —— 主进程拼 URL 时读同一张表，
 * 这里不另写一份名单（第二份清单早晚先漂）。
 *
 * 它管的是**主窗专属副作用**：副窗（设置 / 仓库 / 日志 / 内置浏览器）一个画布节点都不画，
 * 却照样要载入工作流图、连一条 WebSocket、跑三条常驻定时器 —— 每次点开都付这份钱，
 * 这就是「设置/日志/仓库打开卡」的一条主因（用户 2026-11-12 报）。
 *
 * ⚠ 副窗**仍然要**的部分不在这个闸门里：跨窗日志通道（`workflow-engine/execution-status.ts`
 * 的模块顶层接线）、aux 切页订阅、主题回放 —— 那些是副窗自己要用的。
 */
const lightBoot = isLightBootEntry(window.location.hash)
/** 「管理仓库」那扇独立窗（参照物的 vault 启动器）：同一份包指 `#/vaults`，开合位与"是不是那颗窗"
 *  都只住 components/app-vaults.ts 一处 —— 这里只补它的标题，不另判一次 hash。 */
const topBarTitle = computed(() => (auxPanelOpen.value ? AUX_TAB_LABEL[auxPanelTab.value] : 'OpenAziya'))
watch([auxPanelOpen, auxPanelTab], ([on, tab]) => {
  document.title = on ? `${AUX_TAB_LABEL[tab]} - ${baseDocTitle}` : baseDocTitle
})
/** 唯一的开设置口：顶栏那颗 ⚙ 与画布内 ⚙ 派发的 `alpha-open-settings` 都打这里（判据一处） */
function openSettings(category = ''): void {
  // 2026-11-12：不再问壳开独立窗 —— 主窗内浮窗，工作流不卸载、关闭即回。
  openAuxPanel('settings', category)
}
/**
 * 顶栏那颗「日志」钮（用户 2026-11-02 点名）：整壳提示/日志的汇聚查看窗。
 * 桌面壳开独立窗（与设置窗同构）；纯浏览器里没有这一档 —— 明说一句，不静默什么都不发生。
 */
function openLogsWin(): void {
  // 2026-11-12：日志与设置/仓库共用主窗内那层浮窗（不再开独立窗，也不再只限桌面端）。
  openAuxPanel('logs')
}
/** 唯一的开浏览器口：顶栏那颗 🌐 打开独立「AI 浏览器」窗（人与 Agent 共用，插件装在其 partition 上） */
function openShellBrowserWin(url = ''): void {
  const w = window as unknown as { electron?: { openShellBrowser?: (u?: string) => Promise<unknown> } }
  if (w.electron?.openShellBrowser) { void w.electron.openShellBrowser(url || undefined); return }
  // 非 Electron 壳（纯浏览器调试）退回新标签页 —— noopener/noreferrer 与关于页社媒链同一口径：
  // 新页拿不到 window.opener，反向 tabnabbing 那道口子不放着（SettingsModal openExternal 回落同款）
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
}
/** 独立那颗窗里的关闭 = 请主进程把它**藏起来**（销毁就等于下次要重新加载，那正是他点的那条） */
function closeSettingsPopout(): void {
  const w = window as unknown as { electron?: { closeSettingsWindow?: () => Promise<unknown> } }
  if (w.electron?.closeSettingsWindow) { void w.electron.closeSettingsWindow(); return }
  window.close()
}
/**
 * A3：把「这一轮失败了、失败属于哪一档」落到**这一轮的那条气泡**上。
 * 为什么不能只靠横幅：`ui.setErrorMessage` 几秒就消失，而失败这件事是这一轮的结局 ——
 * 用户回头看不出哪一句是失败产物（DeepSeek harness 那边失败是 transcript 里一条带 error 的
 * item，界面据此画红色气泡；我们那套 `msgLevel` 早就写好了，缺的只是生产者）。
 * 落点判据与 AA3.9（用户停止 → 给末条助手气泡标 `interrupted`）同一条：末条是助手气泡就就地
 * 标注，一条助手气泡都没有（第一次调用就炸）才补一条 —— 补出来的内容是那句人话，不是空占位。
 */
function markTurnFailure(sessionId: string, src: unknown, text?: string) {
  const kind: LlmErrorKind = kindOfError(src).errorKind
  const body = String(text ?? (src instanceof Error ? src.message : src ?? '')).trim()
  const s = sess.findSession(sessionId)
  const last = s?.messages?.[s.messages.length - 1]
  if (last && last.role === 'assistant') {
    // 已有半句正文就留着（红色标的正是那句没说完的话），只有空占位才填人话。
    // 2026-10-23 补的一格：只标红而不说为什么，屏上是一句**普通的话外加一个红** —— 会话档里
    // 那几条「继续摸底。先并行查…」就是这么存下来的，原因只进过一条会消失的横幅。
    // 重复标同一轮不会套两遍：第二次时 `had` 已经含这句，走原样那一条。
    const had = String(last.content || '').trim()
    const shown = !had ? body : (!body || had.includes(body) ? had : `${had}\n\n【这一轮没跑完】${body}`)
    sess.updateMessage(last.id, shown, { errorKind: kind }, sessionId)
  } else {
    sess.addMessage({ id: sess.genMsgId('assistant'), role: 'assistant', content: body, timestamp: Date.now(), errorKind: kind }, sessionId)
  }
}
// AA1.2: 设置单例化 — 监听 NodeEditorShell ⚙ 派发的 window 事件，统一打开本单例
function onOpenSettingsEvent(e?: Event) {
  const d = (e as CustomEvent | undefined)?.detail as { category?: string } | undefined
  // 走同一个开设置口（桌面壳里那两颗 ⚙ 都该弹独立窗，不是只有顶栏那颗）
  openSettings(String(d?.category || ''))
}
// 2026-09-13 (编辑态节点可交互): 画布内 app 形态 Board 经 window 事件桥上抛 → 复用 runNodeSubgraph 统一执行
function onCanvasNodeEvent(e: Event) {
  const p = (e as CustomEvent).detail
  if (p) void runNodeSubgraph(p)
}
/** ui-40 返工: 顶栏 tab → 专用画布种类 (按 tab.kind, 新建的同类 tab 也能落到同一画布;
 *  编排态例外——所有 tab 都显示各自节点图)。
 *  -14 P2: 'group' 已移除 —— 群聊 tab 改走节点画布 (group-* 四板块自由拖动)。
 *  : 'kb' 已移除 —— 知识库 tab 改走节点画布 (kb-* 两板块自由拖动)。
 *  nodes-69: 'verify' 已移除 —— 验证 tab 改走节点画布 (verify-observe + run/assert 逻辑链)。
 *  至此 chat/group/kb/verify 四类工作流全部节点化, 不再有专用画布 kind。 */
const wfCanvasKind = computed<null>(() => null)

/** ui-40 返工 (用户实机复测「加号无效」): 侧栏「工作流文件」加号经
 *  `alpha-workflow-action('new-empty')` 事件桥上抛 —— 原来只有 CanvasPanel 接收并往它自己的
 *  System B(workspaces) 里加一个孤儿工作区: 顶栏 tab 不出现、持久化不进、随后任何顶栏切换都会
 *  被 alpha-load-graph 覆盖 → 用户观感「点了没反应」。这里转调 System A 的 onNewWorkflow。 */
function onWorkflowActionBridge(e: Event) {
  if ((e as CustomEvent).detail === 'new-empty') onNewWorkflow('blank')
}
/** aziya: 节点库「工作流」Tab 点击条目 → 打开该工作流。
 *  tab 已存在 → 直接切换; 已被关闭/从未开过 → 建引用 tab (图在盘上 data/workflows/<type>.json,
 *  loadWfGraph 走服务端桶远程优先拉取)。 */
async function onOpenWorkflowFromLibraryEvent(e: Event) {
  const d = ((e as CustomEvent).detail || {}) as { type?: string; name?: string }
  const t = String(d.type || '')
  if (!t) return
  saveCurrentWf()
  if (!wfTabs.value.some((x) => x.type === t)) {
    wfTabs.value.push({ type: t, label: String(d.name || '工作流'), kind: 'blank' })
    saveWfTabs()
    touchWfTabs()
  }
  await onSelectWorkflow(t)
  logger.info('App', '从工作流库打开:', t)
}
/** ui-62: 输入栏「停止」→ 中止本轮图执行（桥的另一半在 node-content.ts 的 onBoardStop）。 */
function onNodeStopBridge() {
  stopRun()
}
/** aziya: 节点库删除工作流成功 → 关闭顶栏同名 tab (若有), 使删除观感一致、不残留空引用。 */
function onWorkflowDeletedFromLibraryEvent(e: Event) {
  const t = String((e as CustomEvent).detail ?? '')
  if (!t) return
  if (wfTabs.value.some((x) => x.type === t)) onCloseWorkflow(t)
}

// ─── 导入工作流（拖文件进窗口 / 库面板「导入」按钮）─────────────────────────────
// 用户场景：「你这边弄的工作流要给其他成员看」—— 成员拿到导出的 .json，拖进来就该
// 看见那张图。所以导入 = **落成一份新文档并自动打开**（不是灌进当前画布再等人 Ctrl+S，
// 那会把成员自己的当前页覆盖掉）。同名永不覆盖：后端让尾号，这里如实说出来。
// 三条入口共用 importWorkflowFiles 这一颗：窗口拖放、库面板按钮、库面板列表顶部条目。
const fileDropActive = ref(false)
let fileDragDepth = 0

/** 把一批 .json 文件逐个导入为新工作流并打开（最后一个成为激活页）。 */
async function importWorkflowFiles(files: File[]) {
  if (!files.length) {
    toast.showToast('warning', '没有可导入的工作流文件（只认 .json）', 3200)
    return
  }
  for (const file of files) {
    let raw: unknown
    try {
      raw = JSON.parse(await file.text())
    } catch {
      toast.showToast('error', `「${file.name}」不是有效 JSON，未导入`, 4200)
      continue
    }
    try {
      const r = await restFetch(buildConnectionConfig(), '/api/workflows/import', {
        method: 'POST',
        body: { doc: raw, filename: file.name },
        timeout: 15000,
      }) as { ok?: boolean; page?: string; name?: string; renamed?: boolean; nodeCount?: number; error?: string }
      if (r?.ok && r.page) {
        // 走与「工作流库点开」同一条桥：建引用 tab + 切过去 + 从服务端桶拉图。
        window.dispatchEvent(new CustomEvent('openaziya:open-workflow', { detail: { type: r.page, name: r.name } }))
        // 库面板清单据此刷新（新文档已落盘，列表不该还停在导入前）
        window.dispatchEvent(new CustomEvent('openaziya:workflow-imported', { detail: { page: r.page } }))
        const renamedNote = r.renamed ? `（同名已让位为 ${r.page}）` : ''
        toast.showToast('success', `已导入「${r.name}」${renamedNote} · ${r.nodeCount ?? 0} 节点，已打开`, 3600)
      } else {
        toast.showToast('error', `导入「${file.name}」失败：${r?.error || '后端未确认'}`, 4600)
      }
    } catch (e) {
      const body = (e as { body?: { error?: string } })?.body
      toast.showToast('error', `导入「${file.name}」失败：${body?.error || (e instanceof Error ? e.message : String(e))}`, 4600)
    }
  }
}

/** 库面板「导入」按钮 / 列表顶部条目 → 选文件后派发到这里（File[] 随事件带来）。 */
function onImportWorkflowFilesEvent(e: Event) {
  const files = ((e as CustomEvent).detail?.files || []) as File[]
  void importWorkflowFiles(pickWorkflowFiles(files))
}

// 窗口级文件拖放：只认 Files 载荷（节点/蓝图那两类 MIME 仍由画布自己处理，互不插手）。
// 挂在窗口而非画布：空白画布、顶栏、侧栏 anywhere 松手都导入，且 preventDefault 拦下
// Electron/浏览器「拖文件进窗口 = 导航到该文件」的默认行为（那会把整个应用 navigat 走）。
function onWindowFileDragEnter(e: DragEvent) {
  if (!dragHasFiles(e.dataTransfer)) return
  e.preventDefault()
  fileDragDepth++
  fileDropActive.value = true
}
function onWindowFileDragOver(e: DragEvent) {
  if (!dragHasFiles(e.dataTransfer)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}
function onWindowFileDragLeave(e: DragEvent) {
  if (!dragHasFiles(e.dataTransfer)) return
  fileDragDepth = Math.max(0, fileDragDepth - 1)
  if (fileDragDepth === 0) fileDropActive.value = false
}
function onWindowFileDrop(e: DragEvent) {
  if (!dragHasFiles(e.dataTransfer)) return
  e.preventDefault()
  fileDragDepth = 0
  fileDropActive.value = false
  void importWorkflowFiles(pickWorkflowFiles(e.dataTransfer?.files))
}
// ─── 开机自动追主线（软件更新横幅 · 用户 2026-10-27「把自动更新功能加上去」）─────────
// 一次开机只查一次；「暂不」之后本次不再 nag。量不到/离线/本地领先 ⇒ 主进程回 show:false，安静。
const updBanner = ref<{ ahead: number | null } | null>(null)
const updBusy = ref(false)
const updErr = ref('')
let updDismissed = false
let updTimer: ReturnType<typeof setTimeout> | null = null
async function updStartupCheck() {
  if (updDismissed) return
  const w = window as unknown as { electron?: { updaterStartupNotice?: () => Promise<{ show: boolean; ahead: number | null }> } }
  try {
    const n = await w.electron?.updaterStartupNotice?.()
    if (n?.show) updBanner.value = { ahead: n.ahead ?? null }
  } catch { /* 没查到 ≠ 有更新：不出声，也不假装成功 */ }
}
async function updApply() {
  const w = window as unknown as { electron?: { updaterUpdate?: () => Promise<any>; updaterRelaunch?: () => Promise<any> } }
  if (!w.electron?.updaterUpdate) return
  updBusy.value = true
  updErr.value = ''
  try {
    const r = await w.electron.updaterUpdate()
    if (r?.ok && r?.updated) await w.electron.updaterRelaunch?.()
    else updErr.value = String(r?.error || '快进未生效（本地与主线可能已分叉）')
  } catch (e) {
    updErr.value = String((e as Error)?.message || e)
  }
  updBusy.value = false
}
function updDismiss() {
  updDismissed = true
  updBanner.value = null
}
onMounted(() => {
  window.addEventListener('alpha-open-settings', onOpenSettingsEvent)
  window.addEventListener('alpha-node-event', onCanvasNodeEvent)
  window.addEventListener('alpha-workflow-action', onWorkflowActionBridge)
  window.addEventListener('alpha-node-stop', onNodeStopBridge)
  // aziya: 节点库「工作流」Tab 打开工作流事件桥
  window.addEventListener('openaziya:open-workflow', onOpenWorkflowFromLibraryEvent)
  // 导入工作流：库面板「导入」入口 + 窗口级文件拖放（四枚 drag 事件成对装拆）
  window.addEventListener('openaziya:import-workflow-files', onImportWorkflowFilesEvent)
  window.addEventListener('dragenter', onWindowFileDragEnter)
  window.addEventListener('dragover', onWindowFileDragOver)
  window.addEventListener('dragleave', onWindowFileDragLeave)
  window.addEventListener('drop', onWindowFileDrop)

  // 辅助窗：主进程再点另一个入口 ⇒ 这里只切页签（不新开窗、不重载）
  if (isAuxPopout) {
    const api = (window as unknown as {
      electron?: { onAuxSwitchTab?: (cb: (t: string) => void) => () => void }
    }).electron
    api?.onAuxSwitchTab?.((t) => {
      if ((AUX_TABS as readonly string[]).includes(t)) switchAuxTab(t as AuxTab)
    })
  }
  // aziya: 节点库删除工作流 → 关闭同名 tab 事件桥
  window.addEventListener('openaziya:workflow-deleted', onWorkflowDeletedFromLibraryEvent)
})
onUnmounted(() => {
  if (updTimer) clearTimeout(updTimer)
  window.removeEventListener('alpha-open-settings', onOpenSettingsEvent)
  window.removeEventListener('alpha-node-event', onCanvasNodeEvent)
  window.removeEventListener('alpha-workflow-action', onWorkflowActionBridge)
  window.removeEventListener('alpha-node-stop', onNodeStopBridge)
  window.removeEventListener('openaziya:open-workflow', onOpenWorkflowFromLibraryEvent)
  window.removeEventListener('openaziya:workflow-deleted', onWorkflowDeletedFromLibraryEvent)
  window.removeEventListener('openaziya:import-workflow-files', onImportWorkflowFilesEvent)
  window.removeEventListener('dragenter', onWindowFileDragEnter)
  window.removeEventListener('dragover', onWindowFileDragOver)
  window.removeEventListener('dragleave', onWindowFileDragLeave)
  window.removeEventListener('drop', onWindowFileDrop)
})

// ─── 计算属性 ────────────────────────────────────────────────────────────
// ui-04-1: 直接消费新模型 (mode × subState), 替代旧的 phase/stage 真两级
const designActive = computed(() => ui.mode === 'edit' && ui.subState === 'node')
const appUseActive = computed(() => ui.mode === 'use')
const appAdjustActive = computed(() => ui.mode === 'edit' && ui.subState === 'app')
const rootClass = computed(() => {
  const base = `app-root--${ui.mode}`
  return ui.mode === 'edit' && ui.subState ? `${base} app-root--edit-${ui.subState}` : base
})
const nodeCount = computed(() => ui.nodes.length)
const edgeCount = computed(() => ui.edges.length)
const errorCount = computed(() => ui.executionErrors.length)

// ui-25: 是否已运行过 —— 「首跑自动」判定与顶栏按钮文案(运行/重新运行)的共用判据。
// 复用现有 executionResults 空性即可, 不新增 store 字段 (设计师路线: 能复用则不新增)。
const hasRun = computed(() => !!ui.executionResults && ui.executionResults.size > 0)

// ─── ui-20: 统一顶栏外壳接线 ─────────────────────────────────────────────
const themeStore = useThemeStore()
// 设计稿「编排态」= edit.node; 「应用态」= app(edit.app 或 use, 使用中)
const shellMode = computed<'node' | 'app'>(() =>
  ui.mode === 'use' || (ui.mode === 'edit' && ui.subState === 'app') ? 'app' : 'node',
)
const shellEditMode = computed(() => ui.mode === 'edit' && ui.subState === 'app')
const shellIsDark = computed(() => {
  // store.isDark() 统一处理 'auto' 与用户自定义皮肤（按基底判），顶栏按钮不会再与画面对不上。
  return themeStore.isDark()
})

/** 设计稿主题按钮：暗 ↔ 亮 双态切换（映射到具体皮肤） */
function toggleTheme() {
  // 与顶栏图标同一判据（store.isDark()）：'auto' 与自定义皮肤都按实际基底决定切到哪一档。
  themeStore.setTheme(themeStore.isDark() ? 'warm-paper' : 'bolt-dark')
}

/** 模式切换（外壳编排/应用）→ 复用既有 onModeSwitch 编排 */
function onShellMode(m: 'node' | 'app') {
  if (m === 'node') {
    onModeSwitch({ mode: 'edit' as ModeTarget['mode'], subState: 'node' as EditSubState })
    return
  }
  // nodes-66 V2: 应用形态默认「使用中」; 编辑中/使用中两态由顶栏胶囊 (onShellEdit) 分派。
  onModeSwitch({ mode: 'use' as ModeTarget['mode'] })
}
/** 编辑/使用胶囊：编辑中 = edit.app (画布解锁可拖拽调整几何)，使用中 = commitApp (锁定) */
function onShellEdit(desired: boolean) {
  if (desired) void enterPageEditMode()
  else if (ui.mode === 'edit' && ui.subState === 'app') finishPageEdit()
}
/** 应用态 dockview 工作区在场（= NodeEditorShell 主模板 L1346 条件中应用侧的两支）。 */
const appDockMounted = computed(() => appAdjustActive.value || (appUseActive.value && wfCanvasKind.value === null))
/** 顶栏「收起/展开左/右栏」分派:
 *  - 应用态（AppDockLayout 在场）→ ui.appZonesCollapsed 整列显隐 dock 左/右栏位;
 *  - 编排态 → 画布侧钩子 (CanvasPanel onMounted 注册; 未就绪则 no-op 兜底)。
 *  nodes-66 V2: AppShellView 已退役, 不再有板块 zone 分派。
 */
function onToggleLeftPanel() {
  if (appDockMounted.value) { ui.toggleAppZoneCollapsed('left'); return }
  ;(window as any).__canvasToggleLeftPanel?.()
}
function onToggleRightPanel() {
  if (appDockMounted.value) { ui.toggleAppZoneCollapsed('right'); return }
  ;(window as any).__canvasToggleRightPanel?.()
}
/** Electron 窗控（外壳内置最小化/关闭） */
// ─── 多工作流 tab 域 (System A) —— composables/use-workflow-tabs.ts ───
// (tab 清单/图快照、脏 `*` 标记、切换/新建/复制/重命名/排序/关闭/清除/导出；2026-09-22 起读盘唯一真相源)
const {
  wfTabs, topbarWorkflows, activeWfType, wfFileName,
  saveWfTabs, saveCurrentWf, touchWfTabs, initWfGraph, loadWfGraph,
  // isDirty(type) 是 app_set_node_param 的在场闸判据（2026-10-04 B 方案）——
  // 它是「这张工作流图有没有人在改」的真相源，必须用工作流树这一份。
  isDirty: isDirtyWorkflow,
  onSelectWorkflow, onNewWorkflow, onReorderWorkflow,
  onRenameWorkflow, onDuplicateWorkflow, onSaveAsWorkflow, onSaveWorkflow,
  onBookmarkWorkflow, onExportWorkflow, onExportApiWorkflow,
  onClearWorkflow, onCloseWorkflow,
} = useWorkflowTabs({ ui, toast })

// nodes-10 ①: 启动注入可用性探测环境快照 —— 拉 providers summary 更新 llmProviders,
// 解「runtimeStatus 无注入 → llm:provider 探针恒 false → LLM 节点永久 unavailable」反向击穿。
async function syncRuntimeStatus() {
  try {
    const base = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase()
    // ⚠️ 必须带鉴权头: mock 的 /api/providers/summary 走 token 门，裸 fetch 恒 401
    // → 下面 catch 吞掉 → llmProviders 留 0 → `llm:provider` 探针永远 false
    // → 节点库里 LLM调用 永久挂「不可用 + 三角感叹号」(实测 ollama is_configured=true 也照挂)。
    const resp = await fetch(`${base}/api/providers/summary`, { headers: engineAuthHeaders() })
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    const j = await resp.json()
    const providers = (j && j.providers) || {}
    // 走 setter 而非直写: 值变了才 bump availabilityEpoch → 节点库即时重探、角标不再滞留
    setRuntimeLlmProviders(Object.values(providers as Record<string, { is_configured?: boolean }>)
      .filter((p) => p && p.is_configured !== false)
      .length)
  } catch (e) {
    logger.warn('App', `nodes-10 运行时探测注入失败: ${e instanceof Error ? e.message : String(e)}`)
  }
}
// 首屏: vue-flow 挂载 (NodeEditorShell onMounted 注册事件桥) 后载入激活工作流
// 环境快照的三个重入口: 首屏 / 设置保存 / 窗口重新获得焦点（在别处改了模型服务配置）。
// 单靠首屏一次注入不够 —— 用户「配好 provider 回来角标还挂着」就是缺后两个触发。
function onEnvRecheck() { void syncRuntimeStatus() }
/**
 * 主窗专属副作用（2026-11-12 收口）—— **副窗一律不做**。
 * ============================================================================
 * 收口的起因：用户 2026-11-12 报「设置、日志、仓库打开都很卡」。实测副窗（`#/aux/<tab>`）
 * 与主窗跑的是**同一份外壳**，于是在副窗里白跑了一整套主窗专属的东西：
 *   ① 载入工作流图（读盘 + 反序列化 + 建图建节点）—— 副窗一个节点都不画
 *   ② 接管轮询 5s / 编排 sweep 60s / 远端轮播 3.2s —— 三条常驻定时器
 *   ③ 一条 WebSocket 常连
 *   ④ 运行时状态注入 + 助手名册 + 依赖预检 —— 每窗各一份
 * 每次点开副窗都要付这份钱。闸门读 `lib/boot-entry.ts` 的 `isLightBootEntry`（唯一出处）。
 *
 * ⚠ 副窗**仍然要**的没被门掉：跨窗日志通道（`workflow-engine/execution-status.ts` 的模块顶层
 *   接线）、aux 切页订阅、主题回放 —— 那些是副窗自己用的东西。
 *
 * 为什么收成一个函数而不是散着写 `if (!lightBoot)`：一处开关、一处可测
 * （判据 `src/tests/unit/aux-light-boot.test.ts`），将来拆辅助窗独立入口时也只需搬这一块。
 */
function runMainShellSideEffects(): void {
  syncRuntimeStatus().catch(() => { /* 注入失败不阻塞首屏 */ })
  // 接管操作条要在**任何**页签都成立：名册不加载就没有 takeover 状态可读。
  // 这里主动拉一次（30s TTL 缓存，不会打重）；失败保留旧列表，不砸首屏。
  void agentStore.ensure().catch(() => { /* 后端未起时静默，下一轮再试 */ })
  window.addEventListener('alpha-settings-saved', onEnvRecheck)
  window.addEventListener('focus', onEnvRecheck)
  // app_* 工具面的渲染层宿主装配（2026-10-04）。
  // 为什么在壳层装、而不在 CanvasPanel 自装：闸门判据（isDirty）住在**工作流树**
  // （useWorkflowTabs，本文件已解构），切工作流（onSelectWorkflow）也只在这里。
  // 画布那半（脏标记的兜底、updateWidget 写通道）由 CanvasPanel 经 canvas-shell.ts
  // 登记，本文件惰性取 —— 画布没打开时那半为 null，宿主按「不在场」如实报，不假装成功。
  registerAppShellHost(createAppShellHost({
    page: () => String(window.__NODE_PAGE || 'chat'),
    activeWorkflow: () => activeWfType.value,
    tabs: () => (wfTabs.value || []).map((t: any) => String(t?.type || t?.id || '')).filter(Boolean),
    isDirty: (t) => isDirtyWorkflow(t),
    selectWorkflow: async (t) => { await onSelectWorkflow(t) },
  }));
  registerShellWorkflowAutomationHost({
    list: () => (wfTabs.value || []).map((tab: any) => ({
      id: String(tab?.type || tab?.id || ''),
      name: String(tab?.label || tab?.name || tab?.type || tab?.id || ''),
      active: String(tab?.type || tab?.id || '') === activeWfType.value,
    })).filter((tab: { id: string }) => !!tab.id),
    open: async (workflow: string) => { await onSelectWorkflow(workflow) },
    current: () => activeWfType.value,
  });
  nextTick(() => {
    setTimeout(() => { initWfGraph().catch((e) => logger.error('App', '多工作流初始化失败:', e)) }, 0)
  })
  // 接管轮询（5s）：取回被接管的代答；编排 sweep（60s）：把超时的指派记成卡点。
  // 两条都是**主窗**的账 —— 副窗既不显示接管状态也不派活，跑它们是纯烧电。
  takeoverPollTimer = window.setInterval(() => { void pollTakeoverReplies() }, TAKEOVER_POLL_MS)
  orchestrationSweepTimer = window.setInterval(() => { orchestration.sweepStale() }, ORCHESTRATION_SWEEP_MS)
  // 接管变更订阅（）：一条 WebSocket 常连，副窗用不上（它不显示接管角标）。
  const conn = buildConnectionConfig()
  takeoverSocket = new ChatSocket({ wsUrl: conn.wsUrl, token: conn.token, handlers: { onEvent: onTakeoverEvent } })
  takeoverSocket.connect()
  // : 主进程判定 dist 构建产物落后于源码 ⇒ 界面可能在跑旧版，必须说出来
  // （实证：接管分流 13:37 提交、壳里的 dist 停在 13:09，用户消息被静默吞掉且零告警）
  const distStale = (globalThis as Record<string, unknown>).__ICESY_CONFIG__ as { distStale?: boolean } | undefined
  if (distStale?.distStale) {
    toast.showToast('warning', '界面可能是旧版：构建产物落后于源码 —— 请运行 npm run build 后重启应用', 12000)
  }
  // 开机自动追主线：晚 6 秒后台查一次（不抢启动），判据在主进程 decideStartupNotice，这里只画横幅
  updTimer = setTimeout(() => { void updStartupCheck() }, 6000)
}
onMounted(() => {
  // 副窗只渲染自己 —— 主窗专属的那一整套（工作流图 / 三条定时器 / WebSocket / 运行时注入）不装。
  if (!lightBoot) runMainShellSideEffects()
})
onUnmounted(() => {
  window.removeEventListener('alpha-settings-saved', onEnvRecheck)
  window.removeEventListener('focus', onEnvRecheck)
  // 宿主一并注销：页面没了，留着会让工具摸到一份死引用（§1.6 假成功）。
  registerAppShellHost(null)
  registerShellWorkflowAutomationHost(null)
})
// ui 十七轮: 删除「关闭页前兜底保存当前图」—— 保存必须是用户显式动作,
// 否则关页即静默写盘 (缺 edges 的快照会覆盖服务端 = 数据回弹 / 连线全断的主通道)。

// ─── 模式切换: 编排形态 ↔ 应用形态 ─────────────────────────────────────────
// nodes-66 V2: 应用形态与编排形态**共用同一 vue-flow 画布** —— 节点自带双形态
//   (app-form 渲染 Board.vue / compose 渲染编排图元), 布局真源 = 节点几何 (position/size)。
//   原「执行图 → buildPages → pageBlocks → layoutDraft → AppShellView」第二套渲染链已退役。

/** 执行节点图 (顶栏显式「运行」按钮调用)。不再构建第二套页面区块。 */
async function runGraph() {
  if (ui.isRunning) return
  ui.setRunning(true)
  ui.clearErrorMessage()
  ui.resetNodeStatuses()
  clearExecutionLogs()
  try {
    const r = await executeGraph(ui.nodes, ui.edges, {
      // stream-01 P4: 画布运行也要有归属键 —— 原先不传 sessionId，会话级工具状态
      // （todo_write 清单 / jobs 登记表）一律落 'default' 桶，多张图共用同一份。
      // 画布侧的正当归属域是「当前工作流桶」，故按 page 键隔离。
      sessionId: 'wf:' + currentPageKey(),
      onLog: (msg: string) => logger.info('Exec', msg),
      onNodeStart: (nodeId: string) => ui.setNodeStatus(nodeId, 'running'),
      // : 与画布那条运行口同一读数 —— 长任务（一次整图提交 = ComfyUI 真的在采样几十秒）
      // 自己逐帧上报进度，两处宿主各接一份就是「画布上有进度条、聊天里跑同一张图却没有」。
      onNodeProgress: (nodeId: string, p: { value: number; max: number } | null) => {
        // 走 execution-status 那个单点而不是 ui 的转出口：ui-store 今天只转了状态
        // （`nodeStatus/setNodeStatus/…`），进度不在那份名单里 —— 在那儿加一格就是替别人改口径。
        if (!p) { clearNodeProgress(nodeId); return }
        setNodeProgress(nodeId, p)
      },
      onNodeDone: (nodeId: string, _t: string, out?: unknown, err?: unknown) =>
        noteNodeOutcome(nodeId, out, err),
      // 蓝图壳那圈进度环的分母（容器内部本轮跑哪几颗，开跑前那一刻交出来）。
      // 不传 ⇒ 壳只能按「它自己一颗在跑」画，里面跑了八格屏上也看不出来。
      onNestedRunOrder: (containerId: string, ids: string[]) => setRunScope(containerId, ids),
    })
    ui.setPageResults(
      r.results as unknown as Map<string, Record<string, unknown>>,
      r.logs, r.errors, r.duration,
    )
    // ：「跑了但交回的是自己的参数」那一类，两条画布运行口都要报到日志面板（措辞由
    // replica-fragment 那一处出）。这一条口从前连 onNodeLog 都不接，屏幕上一行读数都没有，
    // 于是整页透传也只显示「运行完成: 29 节点结果, 0 错误」—— 只修另一条口就是半个假修复。
    announceFragments(r.fragments || [], (message) =>
      addExecutionLog({ nodeId: null, type: 'engine', level: 'warn', message }),
    )
    logger.info('App', '运行完成:', r.results.size, '节点结果,', r.errors.length, '错误')
  } catch (e) {
    console.error('[App] 执行失败:', e)
    ui.setErrorMessage(e instanceof Error ? e.message : String(e))
  } finally {
    ui.setRunning(false)
    ui.clearRunFinishStatuses()
  }
}

/** 纯模式切换 (不执行图): 仅切形态, 展示最近 executionResults */
async function switchToPageMode() {
  // 2026-10-26：不再被「运行中」挡住。用户原话「输出的时候会被这个运行卡着做不了其他页面的事情」——
  // 一次 K2 整图提交在 ComfyUI 那边真要跑几十秒到几分钟，这段时间连「切到使用态看看别的」都做不到，
  // 而切形态本身**不改任何执行状态**（结果到了照样回填 executionResults，Board 自己会读到）。
  // 仍然拦住的只有「再点一次运行」（runGraph 开头那道 ui.isRunning）—— 那才是会产生第二次真采样的动作。
  ui.enterUse()
  logger.info('App', '切到使用态 (纯切换, 不自动执行); executionResults:', ui.executionResults?.size ?? 0)
}


/** ui-25: 运行 + 切到使用态 (顶栏显式运行按钮调用) */
async function runAndSwitchToPageMode() {
  await runGraph()
}

// ─── 模式切换: 应用形态 → 编排形态 ────────────────────────────────────────
// 2026-11-20 用户裁定「取消自动切换」：选工作流**不再**自动跳进应用界面（旧的热启动
// bootApplied 监听器已删）。进入应用界面的唯一入口 = 显式动作（顶栏「应用」按钮、
// 或每张工作流自己记住的上次界面态，由 applyGraphSideEffects 按 g.ui 恢复）。
function switchToEditMode() {
  ui.enterNode()
}

// ─── L3: 区块交互事件 → 重跑目标子图并更新区块数据 ──────────────────────────
// payload: { blockId, nodeId, port, value } (value 为输入框注入值)
/**
 * 一条会话一轮的上下文。**2026-10-28 用户要求「一条在跑还要能再开一条」**：
 * 以前「当前控制器 / 收尾没过 / 正在跑的那个会话」是三个模块级单例 ⇒ 第二条会话一起来就互相踩
 * （A 轮的 signal 被 B 轮覆盖、A 收尾时把 B 的排队接走）。现在一轮一份，按会话存。
 */
interface ChatRunCtx {
  sid: string
  ctrl: AbortController
  settled: boolean
  /** 这一轮是编排的对账轮时带上票 id（轮末据此判定收口；普通轮次没有这一格） */
  reconcileTicketId?: string
}
const chatRuns = new Map<string, ChatRunCtx>()
/** 最近启动的那一轮（停止钮在「当前会话没在跑」时按它退） */
let latestChatRun: ChatRunCtx | null = null
/**
 * B：运行期间的输入**排队**，本轮跑完自动接上（对齐 harness 的 followup 语义）。
 * 队列本体住 `stores/chat-queue-store`（界面要画 chip、要能推送/删除，模块数组画不出来）。
 * 按会话分桶：切走会话时排的那条不许在别的会话里发出去。
 */
/** 收尾时接一条排队的消息（只接一条：那一条自己会再排队，也不会一次倒出整摞） */
function flushFollowup(ctx: ChatRunCtx) {
  if (ctx.settled) return
  ctx.settled = true
  const sid = String(ctx.sid)
  // 按过「推送」、但这一轮在下一个 LLM 请求之前就结束了 ⇒ 退回队列，作为下一条发出
  // （不退回就是一枚永远「推送中…」的 chip —— 内核已经不会再取它了）
  for (const left of drainSteering(sid)) chatQueue.setPushing(left.id, false)
  const next = chatQueue.takeFirst(sid)
  if (!next) return
  void runNodeSubgraph(next.payload as never)
}
/** AA3.9: 中断当前执行 (使用中「停止」按钮调用) */
function stopRun() {
  const activeSid = String(sess.activeSessionId.value || '')
  const ctx = chatRuns.get(activeSid) || latestChatRun
  const ctrl = ctx?.ctrl ?? null
  ctrl?.abort()
  if (!ctx) return
  /**
   * B：abort 只对「看 signal 的东西」有效，而这条链上确实有不吃 signal 的腿
   * （走 restFetch 的 kb / nv / 记忆执行器、被接管那条）。引擎那侧本轮已补赛跑，这里再兜一层：
   * 宽限期到点仍未收尾、且期间没起新一轮 ⇒ **强制收尾界面与状态**，并把话说清
   * （「不再等它」≠「杀掉了它」—— 后者是假话，P5 那句同一条判据）。
   * 不 null 掉 controller：正常收尾那条路径还在读 `activeRunController.signal`，
   * 提前置空会让它抛 TypeError，把一个「停止」演变成一次假失败。
   */
  window.setTimeout(() => {
    if (!ui.isSessionRunning(ctx.sid)) return
    console.warn('[App] 停止后 1.5s 仍未收尾 ⇒ 强制复位界面（后台那条可能仍在跑）')
    cancelAsk('运行已停止')
    ui.setSessionRunning(ctx.sid, false)
    chatRuns.delete(ctx.sid)
    if (latestChatRun === ctx) latestChatRun = null
    if (!ui.anySessionRunning) ui.setRunning(false)
    ui.setErrorMessage('已停止等待这一轮。个别后台任务不吃中止信号，它若跑完，结果仍可能后到。')
    // 排队的下一条也在这里接上 —— 否则「强制收尾」会把话永远压在队列里（那正是本条要修的病）
    flushFollowup(ctx)
  }, 1500)
}
/**
 * 助手会话起轮前的模型可用性预检（P0-2，2026-11-08）。
 * 口径（用户拍板①/②）：名册 chatModel 是第一真相源；用户显式手选（modelSource='user'）仍归用户；
 * 旧会话 meta.model 只在名册为空时兜底。不可用就**如实返回原因**，由调用方在写任何消息之前判 failed。
 * 未绑定助手的普通会话不走这一格（行为不变，改动面最小）。
 */
async function preflightAgentModel(sessionId: string): Promise<{
  ok: boolean
  reason?: string
  /**
   * 绑定助手的会话：这一轮**真的会跑**的模型与提供方。P2（2026-11-08）——
   * 预检与执行共用这一份解析结果，不再「预检算一次、executeGraph 那格再算一次」。
   */
  target?: { model: string; provider?: string; source: string; baseUrl: string }
}> {
  const meta = (sess.findSession(sessionId)?.meta || {}) as Record<string, unknown>
  const agentId = String(meta.launchAgentId || '').trim()
  if (!agentId) return { ok: true }
  let rosterReady = true
  await agentStore.ensure().catch(() => { rosterReady = false })
  if (!rosterReady) {
    return { ok: false, reason: '读不到助手名册，无法确认这一轮该跑哪颗模型（这一轮没有起）' }
  }
  const one = agentStore.byId(agentId)
  const rosterModel = String((one as { chatModel?: string } | null | undefined)?.chatModel || '')
  const picked = resolveChatModel({ rosterModel, sessionMeta: meta })
  if (!picked.model) {
    return {
      ok: false,
      reason: `助手「${(one as { name?: string } | null | undefined)?.name || agentId}」没有可用模型：名册 chatModel 为空，会话也没有选中的模型。请先在她的档案里选一颗。`,
    }
  }
  // 名册模型的供方按清单反查；只有用户手选/旧会话兜底时才沿用会话钉的那位（旧值可能是错位的）
  const pinned = picked.source === 'roster' ? '' : String(meta.provider || '')
  const av = await checkChatModelAvailable(buildConnectionConfig(), { model: picked.model, provider: pinned })
  if (!av.ok) {
    return { ok: false, reason: `模型 ${picked.model} 不可用：${av.reason}。请换一颗模型再发（不会自动换）。` }
  }
  const provider = String(av.providerId || '')
  // P2（2026-11-08）：把解析结果**落回会话**。此前只在内存里解析一次、从不写回，于是会话文档与
  // 输入栏 pill 一直挂着 9 月的旧值 —— 看着就是「名册没覆盖会话旧值」。只写 roster 这一档：
  // 用户显式手选（modelSource='user'）的格子归用户，一个字都不动。
  if (picked.source === 'roster') {
    const s = sess.findSession(sessionId)
    if (s) {
      const m = (s.meta || {}) as Record<string, unknown>
      if (String(m.model || '') !== picked.model || String(m.provider || '') !== provider || m.modelSource !== 'roster') {
        s.meta = { ...m, model: picked.model, provider, modelSource: 'roster' }
      }
    }
  }
  // 证据链（名册模型 → 反查出的 provider → 真正要打的 base_url）落日志 ——
  // 以后不用再靠「日志里有没有那一行」去猜请求打到了哪。
  logger.info('model', `起轮模型 model=${picked.model} source=${picked.source} provider=${provider || '(后端反查)'} base_url=${av.baseUrl || '(未取到)'}`)
  return { ok: true, target: { model: picked.model, provider: provider || undefined, source: picked.source, baseUrl: av.baseUrl } }
}

async function runNodeSubgraph(payload: { blockId: string; nodeId: string; port: string; value?: unknown; skillPrompt?: string; skillNames?: string[]; skills?: { name: string; body: string }[]; images?: { name: string; url: string; dataUrl: string; uploaded: boolean }[]; governance?: { sender?: string; strength?: 'explicit' | 'inferred'; reason?: string; ruleHits?: string[]; whitelist?: string; unlistedAddressed?: 'explicit' | 'ignore' }; sessionId?: string; orchestrationReconcile?: { ticketId?: string } }) {
  // 会话归属只在**这一个口**取值：显式指定的目标会话优先，缺省才是当前会话。
  // 编排派单（编排会话 → 助手会话）就走显式这条 —— 不 switchSession，用户正在看的会话不被抢走。
  const targetSessionId = String(payload.sessionId || sess.activeSessionId.value || '')
  if (!targetSessionId || !sess.findSession(targetSessionId)) return
  // 编排的对账轮：投给编排会话（常常就是临时会话），但它**不是**接待员在整理需求 ——
  // 标了这一格就走普通一轮（轮末据此判定收口），不能被下面那条 intake 拦截吞掉。
  const reconcileTicketId = String(payload.orchestrationReconcile?.ticketId || '')
  // AA3.7: 消息操作端口 — 本地语义优先, 不整图重跑:
  //   OP_EDIT   编辑重发 → 组件已在本地原地替换消息内容, 此处仅拦截防误注入
  //   OP_REGEN  重生成   → 复用最近一条用户消息文本走正常发送链路
  //   OP_DELETE 删除消息 → 从对话栏移除并同步 layoutDraft (使用态渲染)
  if (payload.port === 'OP_EDIT' || payload.port === 'OP_REGEN' || payload.port === 'OP_DELETE') {
    // 2026-09-13 (用户拍板「统一到会话存储」): 消息操作的唯一数据源 = session-store 当前会话,
    // 与左栏(switchSession)/对话框(读 session)同源, 切会话各自独立。
    const sid = targetSessionId
    const s = sess.findSession(sid)
    if (!s) return
    const idx = (payload.value as any)?.index
    if (payload.port === 'OP_DELETE') {
      if (typeof idx === 'number' && idx >= 0 && idx < s.messages.length) {
        const m = s.messages[idx]
        if (m) sess.deleteMessage(m.id)
      }
      return
    }
    if (payload.port === 'OP_EDIT') {
      const m = s.messages[idx]
      const text = (payload.value as any)?.text
      if (m && typeof text === 'string') sess.updateMessage(m.id, text) // 编辑后的文本落 session
      sess.regenerateFrom(idx) // 截断该条及之后, 用编辑文本重发 → 干净重建
      if (typeof text === 'string' && text) payload = { ...payload, port: 'TEXT', value: text }
      else return
    } else {
      // OP_REGEN: 截断该条及之后, 复用最近一条用户消息作为注入文本
      const um = sess.regenerateFrom(idx)
      if (um && typeof um.content === 'string' && um.content) payload = { ...payload, port: 'TEXT', value: um.content }
      else return
    }
  }
  // ── 「推送」：运行中把队列里那一条**插进当前这一轮**（内核下一轮 LLM 请求前灌入 user 消息） ──
  // 与普通发送的区别只在时机：普通发送排在本轮收尾之后，推送是「现在就说」。
  // 不 abort、不重跑 —— 已经跑完的工具与说过的话都保留（dsh 的 steer 语义）。
  if (payload.port === 'STEER') {
    const id = String((payload.value as { id?: string } | undefined)?.id || '')
    const item = chatQueue.items.find((q) => q.id === id)
    if (!item) return
    // 判据收进投递层：steer 只进正在跑的那一轮；已经空闲就顺延成 queue（等下一轮起跑，不压死队列）
    const req = { deliveryId: item.id, sessionId: item.sessionId, mode: 'steer' as const, text: item.text, payload: item.payload as Record<string, unknown> }
    void deliverToSessionCard(req).then((r) => {
      if (r.ok) {
        chatQueue.setPushing(id, true)
        toast.showToast('info', '已推送：模型下一轮请求前就会看到这句', 3200)
        return
      }
      chatQueue.remove(id)
      void deliverToSessionCard({ ...req, mode: 'queue' }).then((r2) => {
        // 两种档都落不下才说话（用户 2026-11-07：系统级结论进业务日志/提示，不静默吞）
        if (!r2.ok) toast.showToast('error', r2.rejected || '投递失败', 4600)
      })
    })
    return
  }
  // 并发口径（2026-10-28）：只看**这一条会话**在不在跑；画布整图那条仍按全局挡（那条是重活）
  if (ui.isSessionRunning(targetSessionId) || (ui.isRunning && !ui.anySessionRunning)) {
    // B：运行期间按发送 = **排队**（本轮跑完自动接上），不再吞掉输入，也不再只回一句
    // 「这一条没有发出」。只有对话那条路（TEXT 且有正文）**且发的就是正在跑的那个会话**才排队 ——
    // 换到别的会话去排队会把话压在一个永远不会为它收尾的会话里（那比不排队更坏），
    // 所以那种情形仍走下面那句实话。顶栏那三处（runGraph / 切模式 / 编辑态）是按钮，
    // 按不动本身就是反馈，不需要排队。
    const qText = typeof payload.value === 'string' ? payload.value : ''
    const qSid = targetSessionId
    if (payload.port === 'TEXT' && qText.trim() && ui.isSessionRunning(qSid)) {
      // queue 档走投递层：带唯一 id（重投不重复入队），并落卡上的 queued_next_round
      void deliverToSessionCard({
        deliveryId: sess.genMsgId('delivery'),
        sessionId: qSid,
        mode: 'queue',
        text: qText,
        payload: { ...payload, value: qText } as Record<string, unknown>,
      }).then((r) => {
        if (!r.ok) {
          ui.setErrorMessage(r.rejected || '排队失败')
          return
        }
        toast.showToast('info', `已排队 ${chatQueue.listFor(qSid).length} 条 · 这一轮跑完自动发出；也可以点「推送」马上插进去`, 4600)
      })
      return
    }
    ui.setErrorMessage('上一轮还在进行中，这一条没有发出。等它跑完，或点「停止」后再发。')
    return
  }
  // P0-2（2026-11-08）：助手会话起轮前的模型可用性预检。不可用 ⇒ **不写用户消息、不起轮**，
  // 直接把原因作为 failed 回执报回编排层（用户拍板③），并提示换模型（绝不静默换一颗去跑）。
  // P2（2026-11-08）：可用的那一份解析结果**往下传**，executeGraph 那一处原样消费（不再解析第二遍）。
  let roundModel: { model: string; provider?: string } | null = null
  {
    const pre = await preflightAgentModel(targetSessionId)
    if (!pre.ok) {
      const reason = String(pre.reason || '模型不可用，这一轮没有起')
      toast.showToast('error', reason, 7000)
      ui.setErrorMessage(reason)
      orchestration.markRoundStarted(targetSessionId)
      await orchestration.reportFromRound(targetSessionId, { kind: 'failed', error: reason })
      return
    }
    if (pre.target) roundModel = { model: pre.target.model, provider: pre.target.provider }
  }
  // P0-1（2026-11-08）：起点节点**必须在乐观上屏之前**定下来。旧实现等进到 try 才用
  // payload.nodeId；派单只带 sessionId ⇒ undefined 起点 ⇒ 空子图 ⇒ 零结果零错误 ⇒ 当成功。
  // 另：放在这里失败时助手会话里不会留下半截用户消息（用户 2026-11-08 拍板③）。
  const entryNodeId = (() => {
    const nodes = ui.nodes as any[]
    // P3：载荷里的起点只认**当前画布上真的存在**的那一颗（换了页/换了工作流时不拿旧 id 硬跑）
    const given = String(payload.nodeId || '').trim()
    if (given && nodes.some((n: any) => n.id === given)) return given
    const chatInput = findChatInputNode(nodes)
    return chatInput ? resolveSendTarget(chatInput.id, nodes, ui.edges) : ''
  })()
  if (!entryNodeId) {
    const reason = '这一轮没有起点节点：payload 缺 nodeId，当前画布也找不到「输入栏 → 用户输入」这条对话链'
    toast.showToast('error', `${reason}（这一轮没有起）`, 6000)
    ui.setErrorMessage(reason)
    orchestration.markRoundStarted(targetSessionId)
    await orchestration.reportFromRound(targetSessionId, { kind: 'failed', error: reason })
    return
  }
  ui.setRunning(true)
  // stream-01 P0: 本轮的会话归属在「发送瞬间」定死。此前所有回写都落届时活跃会话，
  // 流式途中切会话/切 tab ⇒ 残余 token 写进另一个会话（用户反馈「串流」的主因之一）。
  const runSessionId = targetSessionId
  // LV3 流式缓冲：标记流式开始，阻止 syncToServer 在流式期间写回（避免多人编辑冲突中断）
  sess.markStreamingStart(String(runSessionId))
  const runSession = () => sess.findSession(runSessionId)
  // P0-3（2026-11-08）：本轮基线 —— 只认这一轮新冒出来的 assistant 消息，绝不拿历史当产出。
  const roundMessageIds = new Set((runSession()?.messages || []).map((m) => m.id))
  /** 本轮是否真产出（有正文，或有工具调用）；空转判据的唯一口径 */
  const roundProducedOutput = (): boolean => {
    for (const m of runSession()?.messages || []) {
      if (roundMessageIds.has(m.id) || m.role !== 'assistant') continue
      if (String(m.content || '').trim()) return true
      if (Array.isArray(m.toolCalls) && m.toolCalls.length) return true
      if (Array.isArray(m.trajectory) && m.trajectory.some((t) => Array.isArray(t?.toolCalls) && t.toolCalls.length)) return true
    }
    return false
  }
  // 收尾上一轮：清除残留的流式标记（若某轮工具占位气泡未被最终文本合并，streaming 会滞留 true
  // → 新一轮「思考三点/输出光标」会误显在旧气泡上）。用户 2026-09-16 报告：输出完三点仍在动。
  {
    const cs = runSession()
    if (cs) for (const mm of cs.messages) if (mm.streaming) sess.updateMessage(mm.id, mm.content, { streaming: false }, runSessionId)
  }
  // 发送前钩子（判据/阈值/摘要/分隔线全在 agent 包）：返回替换后的历史才写回会话。
  {
    const sg = runSession()
    if (sg && sg.messages.length) {
      const preflighted = await sendPreflight.beforeSend({
        messages: sg.messages as never,
        sessionKey: String(runSessionId),
        sessionMeta: sess.sessions.value.find((s) => s.id === runSessionId)?.meta as Record<string, unknown> | undefined,
        fallbackModel: ui.currentModel,
      })
      if (preflighted) sess.replaceMessages(preflighted.messages as never, runSessionId, preflighted.compaction)
    }
  }
  const runStart = Date.now() // ui-42: 本轮执行耗时起点 (Usage pill 的 Ran for)
  const runCtx: ChatRunCtx = { sid: String(runSessionId), ctrl: new AbortController(), settled: false, ...(reconcileTicketId ? { reconcileTicketId } : {}) }
  chatRuns.set(runCtx.sid, runCtx)
  latestChatRun = runCtx
  ui.setSessionRunning(runCtx.sid, true)
  // 「会话即任务卡」：不论这一轮从哪条口起跑（用户发 / 排队接上 / 注入后自然下一轮），开跑即 working
  void noteRoundStarted(runCtx.sid)
  // 这一轮若是编排派来的：认领该会话最早一张 pending 指派（pending→running，一轮只认一张）
  orchestration.markRoundStarted(runCtx.sid)
  // ui-40 P0 (用户报告「发送没反应」根因修复 #1): 用户消息即时上屏 (乐观渲染)。
  // 原实现等 executeGraph 完成末端才与 AI 回复同批写入会话 —— LLM 上游慢/挂起期间
  // 用户长时间看不到自己发的消息, 体感"发送无反应"。此处发送即上屏。
  // 2026-09-16（用户报「Agent 回复后我的输入内容又发一次」）: 末端「只比对末条」的去重
  // 在**工具调用**轮次会失效（占位 assistant 气泡插在中间 → 末条不再是 user）→ 重复追加。
  // 改为记录本轮乐观上屏的用户消息 id, 写库时按 id 判定（见下方 collected 写入段）。
  let optimisticUserId: string | null = null
  // ：本轮归属（经验入账用）—— runKind 由「子图里有没有 chat-dialog」判定（try 内定），
  // runAgentId 是生效助手 id（catch 分支也要用，故在 try 外声明）
  let runKind: 'session' | 'workflow' = 'workflow'
  let runAgentId = ''
  // ：看门狗中止 ≠ 用户停止（空闲兜底 vs 手动停止）—— 经验入账要分开记
  let watchdogTripped = false
  // 「会话即任务卡」收尾判定：抛异常 ≠ 用户停止；前者要落 blocked 并把报错原文带进卡
  let runFailureText: string | null = null
  /**
   * ui-65：这一轮**实际做了什么**（工具名有序表）—— 示范入账的内容本体。
   * 只从已落库的那条 assistant 消息取（界面上你看见的调用序列 = 教材里写的序列；
   * 另起一份计数迟早和屏幕上显示的分叉）。逐轮轨迹与消息级工具卡是同一批调用的两种存法
   * —— 有轨迹就用轨迹，没有才回落消息级，不许拼两遍（那会把同一次调用记两次）。
   */
  const stepsOfRun = (): string[] => {
    const ms = runSession()?.messages || []
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]
      if (!m || m.role !== 'assistant') continue
      // 「有轨迹只读轨迹，没有才回落消息级」这条规则现在只在 orderedToolCalls 一处
      // （此前它在这里、气泡的接管横幅、会话导出三处各写一遍 —— 各写一遍就会各漂一份）
      const steps = orderedToolCalls(m as Parameters<typeof orderedToolCalls>[0])
        .map(c => String(c?.name || ''))
        .filter(Boolean)
      if (steps.length) return steps
      // 最后一条助手消息没有工具调用 = 这一轮是直接回答；再往前翻只会翻到上一轮的调用串，
      // 那不属于本轮 —— 如实返回空，不拿别人的做法冒充她的做法
      return []
    }
    return []
  }
  if (payload.port === 'TEXT' && typeof payload.value === 'string' && payload.value) {
    const s0 = runSession()
    const last0 = s0?.messages[s0.messages.length - 1]
    if (s0 && !(last0 && last0.role === 'user' && last0.content === payload.value)) {
      const uid = sess.genMsgId('user')
      optimisticUserId = uid
      sess.addMessage({
        id: uid,
        role: 'user',
        content: payload.value,
        timestamp: Date.now(),
        // （对齐 TRAE）：技能名随用户消息上屏为气泡标签（模板已注入 system_prompt，不显示全文）
        ...(Array.isArray(payload.skillNames) && payload.skillNames.length ? { skillNames: payload.skillNames } : {}),
        // ui-61: 图片随消息上屏（气泡里看得见自己发的图）。url 优先（已落盘可回看），
        // 没上传成功就退回 dataUrl —— 缩略图与本轮模型输入都还在，但输入栏的 chip 已点名「未上传」。
        ...(Array.isArray(payload.images) && payload.images.length
          ? { images: payload.images.map((im) => ({ name: im.name, url: im.url || im.dataUrl })) }
          : {}),
      }, runSessionId)
    }
  }
  /**
   * P2：本轮判活 = **空闲看门狗**，不是「这一轮跑了多久」。
   *
   * 旧形状是一条 200s 整轮绝对闸（只在发送时上一次弦、收尾才清）。它量错了尺子：
   * 一轮合法的长回合（读几个文件 + 跑三条命令 + 模型想一会儿）很容易越过 200s 而被掐，
   * 而真挂死时它又只能闷到 200s 才说话、说出来的还是一句「已停止」。
   * 最坏的一手是它掐在挂起的问答上 —— 那会连带把整条对话链锁死
   * （死锁链见 `workflow-engine/ask-user-store.ts` 头注）。
   *
   * 现在：来一个事件就重新上弦（正文/思考增量、工具起止、节点起止）；等人回答期间
   * 完全挂起不计；一件在飞的工具最多挂起 TOOL_INFLIGHT_CEILING_MS（宽于 bash 的 600s 上限，
   * 所以它从不抢在一条合法长命令之前动手，只兜真挂死）。
   * 历史上那次「90s 误杀本地模型冷加载」的教训由常量代管：本值必须 > 后端空闲阈值，
   * 让后端先带着真原因（哪个上游、几秒）回来，而不是前端抢着把诊断盖成一句中止。
   */
  const liveness = createIdleDeadline({
    idleMs: FRONTEND_TURN_IDLE_MS,
    onTrip: () => {
      try {
        if (runCtx.ctrl.signal.aborted) return
        watchdogTripped = true
        runCtx.ctrl.abort()
        ui.setErrorMessage(
          `这一轮连续 ${Math.round(FRONTEND_TURN_IDLE_MS / 1000)} 秒没有任何动静`
          + '（既没有吐字，也没有在跑工具）—— 已自动中止。请检查模型服务是否在跑、网络与密钥；'
          + '本地模型冷加载请先让它起来一次再发。',
        )
      } catch (e) {
        console.warn('[App] 空闲看门狗触发时出错:', e)
      }
    },
  })
  try {
    // 1. 收集目标节点及其上游子图 (BFS)
    // 起点在起轮前已解析（见 P0-1 那一段）：这里只负责扩散与空子图兜底。
    const nodeMap = new Map(ui.nodes.map((n: any) => [n.id, n]))
    const subIds = new Set<string>([entryNodeId])
    const queue = [entryNodeId]
    while (queue.length) {
      const id = queue.shift()!
      for (const e of ui.edges) {
        // 2026-09-13 (测试员回填修复): 双向扩散取发送节点所在连通分量。
        // 原只向上游 (`e.target===id`) → 发「用户输入」时下游 LLM调用/聊天输出 不在子图,
        // 造成仅用户消息上屏、无 AI 回复、无 LLM 网络请求（执行链断裂）。
        const peer = e.source === id ? e.target : e.target === id ? e.source : null
        if (peer && !subIds.has(peer)) {
          subIds.add(peer)
          queue.push(peer)
        }
      }
    }
    const subNodes = ui.nodes.filter((n: any) => subIds.has(n.id))
    const subEdges = ui.edges.filter((e: any) => subIds.has(e.source) && subIds.has(e.target))
    // P0-1：子图为空 = 这一轮什么都不会执行。此前它会一路走到「零结果零错误 ⇒ 成功」，
    // 这里明确抛错，让 catch 把原因写进会话与编排回执（宁可红一次，不许静默空转）。
    if (!subNodes.length) {
      throw new Error(`子图为空：起点节点 ${entryNodeId} 不在当前画布上（拒绝空跑当成功）`)
    }

    // 1.9 platform-08-1 V6/V7: 对话流式上屏 —— 工具进度 + 正文增量共用**同一条** assistant 气泡
    // （工具卡片与回复同属一轮对话，对齐 dsh 语义）。气泡按 **LLM 节点 id** 分：多 LLM 节点图
    // 各自独立成泡，末端 collected 回写按 nodeId 精确合并（全局单泡会把两个节点的文本搅在一起）。
    // 正文增量按 dsh「跨帧批提交」节流：delta 只进缓冲，跨两帧合并 flush 一次 ——
    // 避免每个 token 都触发响应式更新 + markdown 重解析（长回复会卡）。
    let bubblesClosed = false
    const bubbles = new Map<string, { key: string; id: string; text: string; flushPending: boolean; sessionId: string; thinking: string; thinkingPending: boolean; trajectory: TrajectoryTurn[] }>() // key = LLM 节点 id（b.key 随身带：插话封口后 flushBubble 靠它自检是否已被摘表）
    const ensureBubble = (nodeId: string | undefined) => {
      const key = nodeId || '_'
      let b = bubbles.get(key)
      if (!b) {
        const id = sess.genMsgId('assistant')
        sess.addMessage({ id, role: 'assistant', content: '', timestamp: Date.now(), streaming: true }, runSessionId)
        b = { key, id, text: '', flushPending: false, sessionId: runSessionId, thinking: '', thinkingPending: false, trajectory: [] }
        bubbles.set(key, b)
      }
      return b
    }
    const flushBubble = (b: { key: string; id: string; text: string; flushPending: boolean; sessionId: string; thinking: string; thinkingPending: boolean; trajectory: TrajectoryTurn[] }) => {
      b.flushPending = false
      b.thinkingPending = false
      if (bubblesClosed) return // 末端已用权威文本收尾 → 丢弃滞留 flush（防覆盖 streaming:false）
      // 插话封口防竞态：这条已被封口+摘表（onSteeringDelivered）⇒ 滞留的 rAF flush 不许把它
      // 重新置回 streaming（否则旧泡永远「流式中」，而它已经不在本轮的流里了）。
      if (bubbles.get(b.key) !== b) return
      // thinking 只在**真有内容时**带进 meta：置空串会让已经落盘的思考被这次节流刷掉。
      // 逐轮轨迹同理：封过口的轮次随每次 flush 一起上屏（否则第二轮起，前几轮说过的话在
      // 跑的这段时间里从屏上消失 —— 用户看到的就是「只剩当前这一句 + 一堆工具」）。
      // thinking 只为**当前这一轮**保留：封口时已归档进实时轨迹，下一次写空要把旧的清掉，
      // 否则第二轮的思考行会顶着第一轮那段（用户报的「思考在顶部」就是这个形状）。
      sess.updateMessage(
        b.id,
        b.text,
        {
          streaming: true,
          thinking: b.thinking,
          ...(b.trajectory.length
            ? { trajectory: b.trajectory.map((t) => ({ ...t, ...(t.toolCalls ? { toolCalls: (t.toolCalls as ToolCallRecord[]).map((c) => ({ ...c })) } : {}) })) }
            : {}),
        },
        b.sessionId,
      )
    }
    const reportDelta = (delta: unknown, nodeId?: string) => {
      // P2：收到增量 = 这轮还活着，重新上弦（放在早退之前：事件确实发生了，
      // 至于界面上屏不上屏是另一件事）
      liveness.touch()
      // stream-01 P0: 流已收尾后到达的 delta 一律丢弃 —— 否则会为本轮新建一条 streaming 气泡，
      // 而 finally 的收尾扫描已跑完 → 该会话留下一条永不结束的「流式中」。
      if (bubblesClosed) return
      const d = typeof delta === 'string' ? delta : ''
      if (!d) return
      const b = ensureBubble(nodeId)
      b.text += d
      if (b.flushPending) return
      b.flushPending = true
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => flushBubble(b)))
      else flushBubble(b)
    }
    /**
     * 思考增量上屏（对齐 dsh：reasoning 是一条**会增长的 item**，不是整轮结束后的一次性产物）。
     * 与正文同一条气泡、同一套跨帧节流；区别是它写 `thinking` 而正文写 `content` ——
     * 两者若混在一个字段，正文一刷新就把思考抹掉了。
     */
    const reportReasoning = (delta: unknown, nodeId?: string) => {
      liveness.touch() // 同上：思考增量也是「还活着」的证据
      if (bubblesClosed) return
      const d = typeof delta === 'string' ? delta : ''
      if (!d) return
      const b = ensureBubble(nodeId)
      b.thinking += d
      if (b.thinkingPending) return
      b.thinkingPending = true
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => flushBubble(b)))
      else flushBubble(b)
    }
    /**
     * 本轮喂给模型的工具契约（轨迹 Schema 页的数据源）。判据只写一处：
     * 两条落库分支（流式气泡收尾 / 无占位直透）若各写一份，其中一份漏掉就是
     * 「同一轮对话在盘上有时带契约有时不带」—— 那比整体缺失更难查。
     * 空对象不算有：写了会让「这轮真没调工具」与「没捕获到契约」在盘上长得一样。
     */
    const schemasOf = (cm: any): Record<string, unknown> | undefined => {
      const s = cm?.toolSchemas
      return s && typeof s === 'object' && !Array.isArray(s) && Object.keys(s).length ? s as Record<string, unknown> : undefined
    }
    const toolRecords: any[] = []
    const toolRecordsByNode = new Map<string, any[]>()
    /**
     * 后端那份 OpenAI 形状的 usage → 消息尾 Usage pill 用的形状。**唯一一份映射**：
     * 运行中（D 的实时冒泡）与收尾（整轮定格）走的是同一个函数，否则两条路上屏的数
     * 会差一个字段（差一个字段就是「跑完之后数字又变了一次」那种读感）。
     */
    const mapLLMUsage = (o: any, steps: number) => o ? {
      input: Number(o.prompt_tokens ?? 0) || undefined,
      output: Number(o.completion_tokens ?? 0) || undefined,
      cacheTokens: Number(o.prompt_tokens_details?.cached_tokens ?? 0) || 0,
      reasoning: Number(o.completion_tokens_details?.reasoning_tokens ?? 0) || undefined,
      model: (runSession()?.meta as { model?: string } | undefined)?.model || undefined,
      durationMs: Date.now() - (runStart ?? Date.now()),
      // E：轮数取内核的 `loop.turns`（此前全仓没人往下传，界面上那颗「N 轮」是数用户消息条数凑的）
      rounds: Number(o.turns ?? 0) || undefined,
      // 收口原因原样带下去（max_turns 要在界面上说"被截断"，不许被一句"完成"抹平）
      stopped: (['completed', 'max_turns', 'aborted', 'error'] as const).includes(String(o.stopped) as never)
        ? String(o.stopped) as 'completed' | 'max_turns' | 'aborted' | 'error'
        : undefined,
      steps,
      context: o.context,
    } : undefined
    const reportToolProgress = (rec: any) => {
      if (!rec || !rec.id) return
      liveness.touch()
      /**
       * D：内核把**累计**用量随每轮工具进度一起冒泡 ⇒ 对话里那条 Usage 与输入栏的统计
       * 从「整轮跑完才动一次」变成「每轮都动」（用户口径：像 DeepSeek 那样实时变化）。
       * 这条进度本身不是一件工具，所以 usage 先摘出来、不进 toolCalls —— 否则界面上会多出一行
       * 假的工具卡（§1.6：没做过的动作不许画成做过了）。
       */
      const liveUsage = (rec as any).usage
      if (liveUsage !== undefined) { const { usage: _drop, ...rest } = rec as any; rec = rest }
      /**
       * P2：一件在飞的工具挂起空闲计时，但**带顶**。
       * 不带顶就是拿一条闸换成另一条挂死（工具自己不动就永远没人管）；
       * 顶取 660s 是刻意宽于 `shell-tools` 的 600s 上限 —— 它从不抢在一条合法长命令
       * 之前动手，只兜「工具自己既不返回也不超时」那一种真挂死。
       * 状态不认识（旧件不带 status）时走 resume：宁可少挂起，不可多挂起。
       */
      if (rec.status === 'running') liveness.pause(`tool:${rec.id}`, TOOL_INFLIGHT_CEILING_MS)
      else liveness.resume(`tool:${rec.id}`)
      const at = toolRecords.findIndex((r) => r.id === rec.id)
      if (at >= 0) toolRecords[at] = rec
      else toolRecords.push(rec)
      const nid = String(rec.nodeId || '_')
      const list = toolRecordsByNode.get(nid) || []
      const at2 = list.findIndex((r) => r.id === rec.id)
      if (at2 >= 0) list[at2] = rec
      else list.push(rec)
      toolRecordsByNode.set(nid, list)
      // 复用同一气泡：内容传 b.text（含已流出的正文），不再像旧实现一样置 '' 清空正文
      const b = ensureBubble(rec.nodeId)
      const patch: Record<string, unknown> = { toolCalls: list.map((r) => ({ ...r })), streaming: true }
      // 只在真的带上来用量时才写这一格 —— 写个空 usage 会让那条 pill 显示「Usage 0 tok」，
      // 那说的是「这次很省」而不是「还不知道」
      const mapped = mapLLMUsage(liveUsage, list.length)
      if (mapped) patch.usage = mapped
      sess.updateMessage(b.id, b.text, patch as never, b.sessionId)
    }

    // 2. 执行子图 — quality-03 V3: 本轮输入直达执行链。
    // 原先在此用 executors 覆盖「用户输入」节点输出 (宿主按类型名特例)；该语义已回包
    // (node-packages/user-input → capability.executor 自读 ctx.userMessage)，
    // 覆盖式注入反而会跳过节点包注册表，故整条注入撤掉。
    // nodes-50: 会话绑定助手 → 取人格段与禁用工具（未绑定/后端不可达/配置 404 → 空对象，
    // 不阻断发送；5s TTL 缓存，右栏保存配置后最迟 5s 生效）。
    // : 改用**生效助手**唯一口径 —— 会话未绑定时回落主助手/首个助手，
    // 与 chip·欢迎页·右栏面板展示的兜底一致（修复「显示研究员、实际跑无 persona 默认链路」）。
    const metaAgentId = String((runSession()?.meta as { launchAgentId?: string } | undefined)?.launchAgentId || '')
    await agentStore.ensure()
    const launchAgentId = agentStore.effectiveId(metaAgentId)
    runAgentId = launchAgentId // ：经验入账的归属助手（catch 分支经 runAgentId 取）
    // ── P2-B：接管者就是本窗口 ──
    // 顺序必须在这条分流**之前**。凭证在我们手里却还走下面的分流，后果很具体：把用户的话
    // 投进一个只有本窗口能答的收件箱，而本窗口正在等它 ⇒ 每条都没人答，界面还一路显示「已转交」
    // （是「拿不回凭据」，这里是它的反面：有凭据却不用）。
    // 只在**代答**形式下拦；协作形式照旧往下走 —— 那一档的定义就是「她自己在答」。
    const heldHere = heldTakeover(localStorage, launchAgentId)
    if (heldHere && takeoverShouldDivert({ mode: heldHere.mode })
      && payload.port === 'TEXT' && typeof payload.value === 'string' && payload.value) {
      const hImgs = Array.isArray(payload.images) ? payload.images : []
      if (hImgs.length) {
        // 出件箱的形状里没有图片位（`TakeoverOutbound` 只有 body/toolCalls/thinking/usage）。
        // 带着图却照发 = 图被静默丢掉，正是 ui-61 修过的那类「送出去的东西少了」——
        // 所以这一版明确不接，并把替代做法说出来，而不是假装发出去了。
        ui.setErrorMessage(`以她的名义说不出：代答形式还带不了图（这一版出件箱没有图片位）。要发图请先解除接管，或把这次接管选成「协作」由她本人看图`)
        return
      }
      const hr = (await agentTakeoverReply(buildConnectionConfig(), launchAgentId, {
        leaseId: heldHere.leaseId, sessionId: String(runSessionId || ''), body: payload.value,
      }).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))) as { ok?: boolean; error?: string }
      if (hr?.ok === false) {
        // 说不出就是没送出去：既不许谎称「已以她的名义发出」，也不许顺势改成「由她自己答一句」
        ui.setErrorMessage(`以她的名义发出失败：${hr.error || '后端不可达'} —— 这条没有送出`)
        return
      }
      // 出件箱是「任一窗口取走」（同族）：刚发的这条必须落在本屏，所以立刻取一次，
      // 不等 5s 轮询 —— 用户在等的是「我的话变成她的气泡」这一步被别的窗口偷走。
      void pollTakeoverReplies()
      return // finally 负责清看门狗与 isRunning
    }
    // ── 接管（）：她正被外部控制者代持 ⇒ 单聊也不由她自己答 ──
    // 生效助手口径与下方 persona 完全一致（同一个 effectiveId），于是「显示的接管状态」
    // 与「实际不答的这个人」不会分叉。租约视图随名册下发，此处不额外发请求。
    const takeoverLease = takeoverOf(agentStore.byId(launchAgentId))
    // ：分流只跟着**接管模式**走。`delegate`（缺省）= 她这一轮闭嘴、话进控制者的待答收件箱；
    // `assist` = 她照常自己回答（模型仍是这轮真会用的那个口径，见 resolveChatModel），
    // 控制者只旁听。这一行若不判 mode，「协作」就是名不副实 —— 每条消息都被吞进收件箱，
    // 而横幅同时说着「由她自己回答」。
    if (takeoverLease && takeoverShouldDivert(takeoverLease) && payload.port === 'TEXT' && typeof payload.value === 'string' && payload.value) {
      const tName = agentStore.byId(launchAgentId)?.name || launchAgentId
      // ui-61: 接管态下图片必须随件走 —— 否则用户的气泡上有图、控制器收件箱里没有，
      // 而界面一个字都没说（「偷走≠送达」的图片版）。
      const tImgs = Array.isArray(payload.images) ? payload.images : []
      const r = (await agentTakeoverInbound(buildConnectionConfig(), launchAgentId, {
        sessionId: String(runSessionId || ''), body: payload.value,
        ...(tImgs.length ? { images: tImgs.map((im) => ({ name: im.name, url: im.url, dataUrl: im.dataUrl })) } : {}),
      }).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))) as { ok?: boolean; error?: string; imagesDropped?: number }
      if (r?.ok === false) {
        // 交件失败必须说出来：用户的气泡已在屏上，静默等于让她以为话送到了
        ui.setErrorMessage(`转交给接管者失败：${r.error || '后端不可达'} —— 这条没有送达，${tName} 也不会回答它`)
        return
      }
      sess.addMessage({
        id: sess.genMsgId('system'),
        role: 'system',
        // ui-61: 有图就报张数；被丢掉多少也报 —— 「转交了」与「转交齐了」是两句话
        content: `${tName} 正被「${takeoverLease.controllerName || '未知'}」接管 —— 这条已转入她的待答收件箱`
          + (tImgs.length ? `（含 ${tImgs.length - Number(r?.imagesDropped || 0)} 张图`
            + (r?.imagesDropped ? `，${r.imagesDropped} 张未能送出` : '') + '）' : '')
          + '，本轮不由她回答',
        timestamp: Date.now(),
      } as never, runSessionId)
      return // finally 负责清看门狗与 isRunning
    }
    const agentPersona = await fetchAgentPersona(launchAgentId).catch(
      () => null as AgentPersona | null,
    )
    // : 助手技能作用域 —— agentConfig.skills.enabled 作为过滤层注入技能注册表，
    // 右栏「技能」勾选从此真正生效（此前只写配置、无人消费）。
    // 未绑定助手 / 后端不可达 / enabled 为空 → 不限制（零降级，行为同改动前）。
    if (launchAgentId) {
      const agentCfg = await agentConfigGet(buildConnectionConfig(), launchAgentId).catch(() => null)
      const scoped = Array.isArray(agentCfg?.skills?.enabled) ? agentCfg!.skills!.enabled : null
      setAgentSkillScope(scoped && scoped.length ? scoped : null)
    } else {
      setAgentSkillScope(null)
    }
    // 摘要注入口（判据在 agent 包）：压缩产物随每次发送进入 LLM system prompt。
    const compactionSummary = sendPreflight.summaryOf(runSession()?.messages as never)
    // 2026-09-29（接管夏梓亚实测修复）：单聊跨轮历史注入 —— 此前单聊 ctx 从不携带
    // chatHistory，模型每轮只见 system + 本轮 user ⇒「上一句交代的事下一句就忘」（用户实测症状）。
    // 群聊链（scheduler → phone-sessions.ts）早有同语义（近 12 条往返进模型），单聊对齐同口径：
    // 只取 user/assistant 纯文本（system 摘要 / 接管提示 / 流式空占位不进），末条 user 若就是
    // 本轮正文（上方 addMessage 刚写入，或重发防重分支没再写）→ 排除，防本轮正文双份；
    // 再截近 12 条、单条 800 字符，与群聊 PHONE_MAX_TURNS 同量级。
    const chatHistory = (() => {
      const s = runSession()
      if (!s) return undefined
      const raw = [...s.messages]
        // A3：带 `errorKind` 的那条是「这一轮失败了」的**事实**，不是她说的话 ——
        // 喂回模型等于教它「报一句错就可以交差」，而下一轮本来就该重试。
        // 同一族还有那句占位（工具循环跑完没给正文）：它不是错误所以照上屏，但回灌进历史
        // 就是教模型「宣布一句没正文也算答过」—— 判据单点见 lib/loop-placeholder.ts。
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim() && !m.errorKind && !isLoopPlaceholder(m.content))
        .slice(-13)
      const thisMsg = typeof payload.value === 'string' ? payload.value : ''
      if (raw.length && raw[raw.length - 1].role === 'user' && String(raw[raw.length - 1].content) === thisMsg) {
        raw.pop()
      }
      const turns = raw
        .slice(-12)
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 800) }))
      return turns.length ? turns : undefined
    })()
    // 任务 D4：起轮侧按技能名取正文（只补 `skillPrompt` 这一格）。
    // 入参只有 `skillNames`、没有正文时（派单 / 外部起轮）按名取；取不到的名字**明说**，不静默当没技能。
    // 有正文的入参一字不动（输入栏那条路零变化）。
    const resolvedSkillPrompt = await (async (): Promise<string | undefined> => {
      const inline = typeof payload.skillPrompt === 'string' ? payload.skillPrompt.trim() : ''
      if (inline) return inline
      const names = Array.isArray(payload.skillNames)
        ? payload.skillNames.map((n) => String(n || '').trim()).filter(Boolean)
        : []
      if (!names.length) return undefined
      const r = await skillPromptFromNames(names)
      if (r.missing.length) {
        // 明说：日志（程序可查）+ 提示（人可见），绝不静默当没技能
        logger.warn('skills', `起轮按名取正文失败：${r.missing.join('、')}（请求 ${names.length} 个，注入 ${r.resolved.length} 个）`)
        toast.showToast('warning', `技能「${r.missing.join('、')}」取不到正文，这一轮没有注入它`, 6000)
      }
      return r.prompt || undefined
    })()
    // P0-2（2026-11-08）：本轮模型 = 名册 chatModel 第一真相源（判据见 lib/provider-models.ts
    // resolveChatModel）；用户显式手选优先，旧会话 meta.model 只在名册为空时兜底。
    const metaForModel = (runSession()?.meta || {}) as Record<string, unknown>
    const boundAgentId = String(metaForModel.launchAgentId || '')
    const rosterModel = boundAgentId
      ? String((agentStore.byId(boundAgentId) as { chatModel?: string } | null | undefined)?.chatModel || '')
      : ''
    const effectiveModelPick = resolveChatModel({ rosterModel, sessionMeta: metaForModel })
    // P2（2026-11-08）：绑定助手的会话**直接用预检那一份结果**（模型 + 反查出的 provider 成对），
    // 这里不再自己解析第二遍 —— 「预检说 bonsai2-27b、执行却用会话旧值」正是两处各算一次的产物。
    // roundModel 为空 = 未绑定助手的普通会话 ⇒ 保持原口径（名册为空时的会话旧值 / 节点配置）。
    const execModel = roundModel?.model || effectiveModelPick.model || undefined
    const execProvider = roundModel
      ? roundModel.provider
      : ((): string | undefined => {
        if (!effectiveModelPick.model) return undefined
        if (effectiveModelPick.source === 'roster') return undefined
        const meta = runSession()?.meta as { provider?: unknown } | undefined
        return typeof meta?.provider === 'string' && meta.provider ? meta.provider : undefined
      })()
    const { results, logs, errors } = await executeGraph(subNodes, subEdges, {
      signal: runCtx.ctrl.signal,
      // 编辑态消息流: 让 LLM调用 节点使用会话自己选中的模型（多窗口独立，不回落全局）
      // 模型优先级口径（P0-2）：用户手选 > 名册 chatModel > 名册为空时的会话旧值
      llmModel: execModel,
      /**
       * 多窗口独立：provider 只从会话 meta 读，不回落全局。
       * 名册模型不沿用会话里的旧 provider（错位的那位正是 401 的来源之一）——
       * 它由预检按模型名反查清单得出（custom-6 这类不会继承会话里钉的 llamacpp）。
       */
      llmProvider: execProvider,
      // ui-48: **访问模式真正生效** —— 会话 meta 里的权限档位注入执行引擎。
      // 此前输入栏/权限浮层把档位写进 session.meta 后**从未传下来**，ctx.perms 恒为 undefined，
      // 执行层默认全放行 → 用户选「只读」仍会调用工具/写文件（权限形同虚设）。
      perms: (() => {
        const m = (runSession()?.meta || {}) as {
          allowNetwork?: boolean
          allowTools?: boolean
          fullAccess?: boolean
        }
        // ui-50b: fullAccess = 「完全权限」档（不限制工作目录）；默认 false
        return { allowNetwork: m.allowNetwork !== false, allowTools: m.allowTools !== false, fullAccess: m.fullAccess === true }
      })(),
      /**
       * 计划模式（dsh 的第三条旋钮，与会话档位**正交**）：开着它 = 这一轮只许看与查，
       * 改动本机状态的工具一律拦下，直到模型交出计划且人点批准。
       * 刻意不从 perms 反推：full + 计划中 是合法组合（有权但眼下不动手），
       * 反推就会把两种独立状态挤成一个枚举 —— 那正是 dsh 把旋钮与 preset 分两层的理由。
       */
      planMode: ((runSession()?.meta || {}) as { planMode?: boolean }).planMode === true,
      // : 会话工作目录（侧栏「带目录新建」设置）→ 文件工具与命令的执行根，
      // 也是写类工具的沙箱边界；未设置则不限制路径（存量行为）。
      cwd: runSession()?.cwd || undefined,
      // : 会话 id → 会话级工具状态（如 todo_write 清单）
      // stream-01 P0: 用本轮定格的 runSessionId（原为届时活跃会话 —— 途中切会话会让工具
      // 清单/沙箱目录落到另一个会话，且与气泡归属不一致）。
      sessionId: runSessionId,
      // 2026-09-13 (测试员回填修复): 发送的文本按意图直达 LLM —— 不依赖「用户输入」→「LLM」是否实际接上 user_prompt
      userMessage: typeof payload.value === 'string' && payload.value ? payload.value : undefined,
      // 技能模板附加上下文（输入栏选中 / 按名兜底解析后的正文）→ 注入 LLM system_prompt（模型可见、不出现在用户消息）
      skillPrompt: resolvedSkillPrompt,
      // ui-61: 本轮图片（data URL）→ LLM 节点拼成多模态 content parts（模型侧只认 data:image/*;base64）
      userImages: Array.isArray(payload.images) && payload.images.length
        ? payload.images.map((im) => im.dataUrl).filter((u) => typeof u === 'string' && u.startsWith('data:image/'))
        : undefined,
      // : 输入栏准入上下文（sender/strength/reason/ruleHits/名单原串）→ llm-call 拼治理段
      governance: payload.governance && typeof payload.governance === 'object' ? payload.governance : undefined,
      // nodes-50: 助手人格段 + 禁用工具清单（会话绑定了助手才非空）
      agentPrompt: agentPersona?.prompt || undefined,
      // 2026-11-07：模型弹层的「启用智能体团队协作」只放行/拦下**既有多 Agent 工具族**，
      // 不另造团队概念。关掉时把协作件并入会话级禁用清单；call-llm 现有的 agentDisabled 过滤直接生效。
      agentToolsDisabled: (() => {
        const base = agentPersona?.disabledTools ?? []
        const teamOn = ((runSession()?.meta || {}) as { teamMode?: boolean }).teamMode === true
        const TEAM_TOOLS = ['subagent', 'subagent_job', 'dm', 'shared_board']
        if (teamOn) return base.length ? base : undefined
        return [...new Set([...base, ...TEAM_TOOLS])]
      })(),
      // b: 档案 `tools.allow` = 危险工具的「可批准范围」，与会话批准 perms.allowTools 分两维
      agentToolsAllow: agentPersona?.allowTools ?? null,
      // : 会话绑定助手 id → update_self_profile 定靶（模型参数无法指定他人）
      agentId: launchAgentId || undefined,
      // V2: 助手档案 style.temperature → 模型采样温度（设了才覆盖节点 widget）
      agentTemperature: agentPersona?.temperature,
      // (MS-4 B1): 基因段开关（档案 gene.enabled，显式 false 才关）+
      // 近期对话文本作检索 signals（本轮消息由引擎自取 userMessage，这里补历史上下文）
      agentGeneEnabled: agentPersona?.geneEnabled,
      // platform-29 (MS-4 B3): 长期记忆段开关（档案 memory.enabled 显式 true 才开）——
      // 引擎装配口按 ctx.agentId 拉 Top5 记忆进 system prompt（右栏「记忆」开关首个真消费者）
      agentMemoryEnabled: agentPersona?.memoryEnabled,
      geneSignals: (() => {
        const s = runSession()
        if (!s) return undefined
        return [...s.messages]
          .filter((m) => (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim())
          .slice(-6)
          .map((m) => String(m.content).slice(0, 400))
      })(),
      // 2026-09-29（接管夏梓亚实测修复）：单聊跨轮历史 → 模型消息序（call-llm 消费，群聊同语义）。
      chatHistory,
      // : 「压缩上下文」产物 → LLM system prompt 的「上下文检查点」段
      compactionSummary,
      // (S4): 派单说明书 —— 其余助手档案 publicDescription（「何时派给谁」）注入
      // LLM system prompt 的「协作助手与派单说明书」段；排除当前生效助手自身、空档案跳过
      dispatchPeers: (() => {
        const peers = (agentStore.agents || [])
          .filter((a) => a.id !== launchAgentId && String(a.publicDescription || '').trim())
          .map((a) => ({ name: a.name, publicDescription: String(a.publicDescription || '').trim() }))
        return peers.length ? peers : undefined
      })(),
      onLog: (msg: string) => logger.info('SubGraph', msg),
      onNodeStart: (nodeId: string) => {
        liveness.touch() // 节点开始/结束都是「有事发生」
        ui.setNodeStatus(nodeId, 'running')
      },
      onNodeDone: (nodeId: string, _t: string, out?: any, err?: unknown) => {
        liveness.touch()
        noteNodeOutcome(nodeId, out, err)
      },
      onNodeLog: (entry: any) => addExecutionLog(entry),
      onNodeTiming: (nodeId: string, ms: number) => addNodeTiming(nodeId, ms),
      // platform-08-1 V6: LLM调用 节点的工具循环每执行完一个工具即回调 → 上屏为工具卡片
      onToolProgress: (rec: any) => reportToolProgress(rec),
      // platform-08-1 V7: 正文流式增量 → 逐字上屏（跨帧批提交节流，见 reportDelta）
      onDelta: reportDelta,
      // 思考流式增量 → 同一条气泡的「思考」逐字上屏（此前内核一路送到这里都没人接）
      onReasoningDelta: reportReasoning,
      /**
       * 「推送」的那句话已经被内核灌进下一轮请求 ⇒ 队列 chip 摘掉，并在会话里落成一条**用户消息**
       * （屏幕上的顺序是：她说到一半 → 我插了一句 → 她接着答）。
       * 2026-11-15 用户实测补刀：光落消息不够 —— 流式气泡按 LLM 节点 id 建一次并就地更新，
       * 插话之后的新内容仍写进**插话之前**的旧泡，用户那句被压在最下面。
       * 所以落消息**之前**先把所有在流气泡就地封口（streaming:false），bubbles 表清空 ⇒
       * 下一帧的 delta 走 ensureBubble 新建气泡，天然落在插话下面（DSH 同语义：插话把这一轮切两段）。
       */
      onSteeringDelivered: (items: SteeringItem[]) => {
        for (const b of bubbles.values()) {
          sess.updateMessage(
            b.id,
            b.text,
            {
              streaming: false,
              ...(b.thinking ? { thinking: b.thinking } : {}),
              ...(b.trajectory.length
                ? { trajectory: b.trajectory.map((t) => ({ ...t, ...(t.toolCalls ? { toolCalls: (t.toolCalls as ToolCallRecord[]).map((c) => ({ ...c })) } : {}) })) }
                : {}),
            },
            b.sessionId,
          )
        }
        bubbles.clear()
        for (const it of items) {
          chatQueue.remove(it.id)
          // steered 落牌（2026-11-15 用户报「不知道它有没有看到」）：气泡下摆一行「已插话」，
          // 这句已进模型上下文这件事屏上可见，不用猜。
          sess.addMessage({ id: sess.genMsgId('user'), role: 'user', content: it.text, timestamp: Date.now(), steered: true }, runSessionId)
        }
      },
      /**
       * 一轮说完（那一轮的正文已进轨迹）⇒ 把气泡封口：下一轮的 delta 开**新的一段**。
       * 不封的话所有轮次的话一路累加成一条长正文，工具组只能画在它下面 ——
       * 用户 2026-10-25 报的「执行了很多工具，最后只回复一句、全挤在一个会话里」就是这个形状。
       * thinking 一并清：那一格只在有内容时才写，所以消息上已落盘的思考不会被这次抹掉。
       */
      onRoundSeal: (nodeId?: string) => {
        // 只封**这一颗节点**的气泡：key 与 ensureBubble 同一套（没有节点 id 落 '_'）。
        // 擦全部会在多图里把另一颗节点正在吐的那一段抹掉。
        const key = nodeId || '_'
        const b = bubbles.get(key)
        if (!b) return
        /**
         * 封口 = 把这一轮（说过的话 + 这一轮跑过的工具）**收进实时轨迹**，再清空正在流的那一段。
         * 若只清空不归档，第二轮一旦开口，第一轮那句就从屏上消失 —— 用户看到的是
         * 「只剩当前这句 + 一堆工具」，正是他要对齐掉的那个形状。
         * 工具按 id 去重取「还没进过轨迹的」：整轮冒泡时进过的那批不再重复收。
         */
        const sealed = new Set<string>()
        for (const t of b.trajectory) for (const c of (t.toolCalls || [])) sealed.add(String((c as { id?: string })?.id || ''))
        const roundTools = (toolRecordsByNode.get(key) || [])
          .filter((r) => !sealed.has(String(r?.id || '')))
          .map((r) => ({ ...r }))
        if (b.text || roundTools.length || b.thinking) {
          b.trajectory.push({
            turn: b.trajectory.length + 1,
            ...(b.thinking ? { reasoning: b.thinking } : {}),
            ...(b.text ? { text: b.text } : {}),
            ...(roundTools.length ? { toolCalls: roundTools } : {}),
          })
        }
        b.text = ''
        b.thinking = ''
        flushBubble(b)
      },
      // platform-08-1 V8: 反问用户 → 挂起问答卡，阻塞到用户在 chat-dialog 提交/跳过，
      // **或本轮中止**。signal 这一跳必须传下去（ask-user-store 靠它 settle 挂起的 promise）：
      // 不传就是一起死锁 —— 引擎不跟中止竞争，这条 promise 永不落定 → 本函数永不返回
      // → 下面的 finally 跑不到 → ui.setRunning(false) 不复位 → 之后每条发送都被静默丢掉。
      // P2：这段等待**完全挂起空闲计时且不带顶** —— 人读题与思考的时间不该计入，
      // 旧 200s 闸掐死问答就是掐在这上面（这也正是它顺手把整条链锁死的那一手）。
      onAskUser: (qs: any[], signal?: AbortSignal) => {
        liveness.pause('ask')
        return askUser(Array.isArray(qs) ? qs : [], signal).finally(() => liveness.resume('ask'))
      },
    })

    /** ：本轮真实用量（LLM 节点冒泡的 __USAGE；拿不到 = 未知 → 计量样本省略 tokens，不冒充 0） */
    const tokensOfRun = (): number | undefined => {
      const u = ([...results.values()] as any[]).find((o: any) => o && o.__USAGE)?.__USAGE as { prompt_tokens?: number; completion_tokens?: number } | undefined
      if (!u) return undefined
      const n = (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0)
      return n > 0 ? n : undefined
    }

    // 3. 若输入框注入值 → 覆盖目标节点输入端口 (VALUE/INPUT)
    if (payload.value !== undefined && payload.value !== null) {
      const target = nodeMap.get(entryNodeId)
      if (target) {
        const targetOut = results.get(entryNodeId) || {}
        // 用 widgetValues 暂存注入值, 页面渲染时以此刷新对应区块
        results.set(entryNodeId, { ...targetOut, VALUE: payload.value })
      }
    }

    // 4. nodes-66 V2: 应用形态直接读节点几何 + session —— 不再刷新第二套 pageBlocks。
    //    消息回显仍按节点图执行结果聚合 (collectBoardMessages) 并写入 session 当前会话。
    // 主链路：发消息 → runNodeSubgraph → executeGraph（节点图执行）→ 回显到对话栏；
    // 会话有绑定图走图, 无绑定图走裸 LLM 由执行引擎兜底（两态保留）。
    // 2026-09-13: 画布内 app 形态 chat-dialog 读 session, 使画布发消息即见即所得
    // stream-01 P0: 收尾闸门无条件置位 —— 原实现嵌在 `if (boardDialogId) → if (cur)` 里，
    // 画布未放 chat-dialog 节点时永不生效 ⇒ run 结束后滞留的 rAF flush 又把 streaming:true 写回会话。
    bubblesClosed = true
    // LV3 流式缓冲：流式结束，恢复写回，立即触发一次 syncToServer 落盘
    sess.markStreamingEnd(String(runSessionId))
    const boardDialogId = findChatTerminalNode(ui.nodes || [])?.id as string | undefined
    /**
     * J：这一轮已经收尾，而某条工具还停在 running ⇒ **它没跑完就被丢下了**（父回合被
     * 停止，或那条工具既不返回也不超时）。放着不管就是对话里一张永远「执行中」的卡 ——
     * 盘上实测有这么一条 `status:running, duration:0` 的子代理卡片，用户读到的是「它还在做」，
     * 而真相是这一轮早就结束了。收口成 failed 并说清「结果未知」：刻意**不写「已终止」**
     * （P5 同一条判据 —— 不吃中止信号的工具可能仍在后台生效，说已终止就是替它撒了一个谎）。
     */
    const ABANDONED_TEXT = '这一轮结束时它还没有回来 —— 结果未知（它可能仍在后台生效，别按同一条参数重试）'
    /**
     * 只被**点过名**、没轮到派发的那一行（流在参数收齐之前被中止 / 上游报错 / 轮次用满）。
     * 与上面那条必须分档：running 的真相是「跑了但没回来」，preparing 的真相是「根本没开始」。
     * 混成一句就是对着一个从没执行过的动作说「它可能仍在后台生效」——那是替它编造副作用；
     * 而放着不管就是界面上一行永远「排队中」的卡（dsh 会把这种 abandoned attempt 收掉）。
     */
    const NEVER_STARTED_TEXT = '模型点了它的名字，但这一轮没轮到它执行 —— 它没有产生任何副作用'
    for (const r of toolRecords) {
      if (!r) continue
      if (r.status === 'running') {
        r.status = 'failed'
        r.details = { ...(r.details || {}), error: ABANDONED_TEXT }
      } else if (r.status === 'preparing') {
        r.status = 'stopped'
        r.details = { ...(r.details || {}), error: NEVER_STARTED_TEXT }
      }
    }
    // ：子图里有 chat-dialog = 单聊回合，否则算画布工作流运行（经验归属如实分档）
    if (boardDialogId) runKind = 'session'
    if (boardDialogId) {
      const collected = collectBoardMessages(boardDialogId, ui.nodes, results, ui.edges)
      // (用户拍板「统一到会话存储」): 板块发送结果同步写 session 当前会话
      // (对话框已改读 session, 左栏 switchSession 同源) → 切会话各自独立、即发即显。
      // 末端同 role+content 去重, 避免重发同问重复追加。
      const cur = runSession()
      if (cur) {
        // ui-42: 计量聚合 —— LLM 节点冒泡的 __USAGE + 本轮执行耗时/步数, 供消息尾 Usage pill
        const llmOut = ([...results.values()] as any[]).find((o: any) => o && o.__USAGE)?.__USAGE as any
        // D：定格那份与运行中冒泡那份共用同一个映射（两处各写一份迟早差一个字段）
        // 此前这里传的是 `subNodes.length`（子图里有几个节点），标在界面上却写「步」——
        // 真值取本轮实际发生的工具件数，与运行中冒泡那一份同一个口径。
        const runUsage = mapLLMUsage(llmOut, toolRecords.length)
        for (const cm of collected) {
          // 2026-09-16 去重修正（用户报「Agent 回复后我的输入内容又发一次」）：
          // 原实现只比对**末条**——一旦本轮因工具调用插入了 assistant 占位气泡，末条变成
          // assistant，user 去重即失效，乐观上屏的那条用户消息会被再追加到助手回复**之后**
          // （现象：自己的话在 Agent 回复后又出现一次）。改为按乐观上屏的 id 判定：
          // 本轮用户消息已上屏 → 直接跳过；同时把 nodeId 补上（乐观渲染时未知，画布定位要用）。
          if (cm.role === 'user' && optimisticUserId) {
            const uid = optimisticUserId
            optimisticUserId = null // 只跳过一次，避免 collected 多条 user 时全被吞掉
            const mine = cur.messages.find((mm) => mm.id === uid)
            if (mine) {
              if (cm.nodeId && mine.nodeId !== cm.nodeId) sess.updateMessage(uid, mine.content, { nodeId: cm.nodeId }, runSessionId)
              continue
            }
            // 乐观消息已不在该会话（切会话/清空）→ 落回下方正常追加逻辑
          }
          // V7 分支①: 本节点已有流式气泡（正文增量/工具进度都上屏在它身上）→ 权威文本合并进它。
          // ⚠️ 必须放在「末条去重」**之前** —— 流式气泡 content 常与 cm.content 完全相等，
          // 走去重会 continue 掉 → 气泡永远收不了尾（usage/model/toolCalls 丢失、streaming 滞留）。
          if (cm.role === 'assistant') {
            const b = bubbles.get(String(cm.nodeId || '_'))
            if (b) {
              sess.updateMessage(b.id, String(cm.content ?? '') || b.text, {
                toolCalls: (toolRecordsByNode.get(String(cm.nodeId || '_')) || (cm as any).toolCalls || []).map((r: any) => ({ ...r })),
                streaming: false,
                nodeId: cm.nodeId,
                model: cm.model,
                usage: runUsage,
                // b: 思考与逐轮轨迹一并落库，气泡内按序渲染。
                // 引擎没交轨迹时沿用运行中逐轮封口那份 —— 否则收尾这一刻会把已经上屏的
                // 「说一句 → 做几件事」整段抹掉，只剩最终答复与一个空摘要头。
                thinking: (cm as any).thinking,
                trajectory: Array.isArray((cm as any).trajectory) && (cm as any).trajectory.length
                  ? (cm as any).trajectory
                  : (b.trajectory.length ? b.trajectory.map((t) => ({ ...t })) : undefined),
                // 本轮喂给模型的工具契约（轨迹 Schema 页的数据源）；判据见 schemasOf 单点
                toolSchemas: schemasOf(cm),
              }, b.sessionId)
              continue
            }
          }
          const last = cur.messages[cur.messages.length - 1]
          if (last && last.role === cm.role && last.content === String(cm.content ?? '')) continue
          sess.addMessage({
            id: sess.genMsgId(cm.role),
            role: cm.role,
            content: String(cm.content ?? ''),
            nodeId: cm.nodeId,
            model: cm.model,
            timestamp: Date.now(),
            // assistant 消息挂计量 (user 消息不带)
            usage: cm.role === 'assistant' ? runUsage : undefined,
            // E：这一轮**用了哪些技能**要在助手侧留一条真记录（此前只有用户气泡挂标签，
            // 而 `skillCalls` 这个字段自声明起零生产者）。没挂技能就不写这个键。
            ...(Array.isArray(payload.skillNames) && payload.skillNames.length ? { skillCalls: payload.skillNames } : {}),
            // platform-08-1 V6 分支②: 无进度占位时（如模型单轮直返工具块）仍透传工具记录 ——
            // 原实现丢弃 cm.toolCalls → 工具卡片永远渲染不出来（本卡 V6 修复的渲染断链）
            toolCalls: cm.role === 'assistant' && Array.isArray((cm as any).toolCalls)
              ? (cm as any).toolCalls
              : undefined,
            // b: 思考过程与逐轮轨迹（对齐 dsh：对话流内联展示「思考 → 工具 → 思考」）
            thinking: cm.role === 'assistant' ? (cm as any).thinking : undefined,
            trajectory: cm.role === 'assistant' && Array.isArray((cm as any).trajectory)
              ? (cm as any).trajectory
              : undefined,
            toolSchemas: schemasOf(cm),
          }, runSessionId)
        }
      }
    }
    // AA3.9: 用户停止 → 会话末条 assistant 标记 interrupted (画布 chat-dialog 渲染「已停止」)
    if (runCtx.ctrl.signal.aborted) {
      const cs = runSession()
      const last = cs?.messages?.[cs.messages.length - 1]
      if (last && last.role === 'assistant') sess.updateMessage(last.id, last.content, { interrupted: true }, runSessionId)
      else if (last && last.role === 'user') {
        sess.addMessage({ id: sess.genMsgId('assistant'), role: 'assistant', content: '', timestamp: Date.now(), interrupted: true }, runSessionId)
      }
      // ：中断收尾入经验库（用户停止不是失败，但「有事发生」—— 同类攒够会提炼成候选基因）
      // ：同一收尾点送计量样本（goal=0；注入过基因就记在它们头上）
    } else if (Array.isArray(errors) && errors.length) {
      // A3：这条回合**在对话里要有形状**。引擎把失败节点的错误原文放在 errors[] 里，
      // 而此前它只进经验库与一条会消失的横幅 ⇒ 用户回头看不出哪一句是失败产物。
      // 分类走 `kindOfError` 单点（errors 里的是字符串，所以命中的是文本判据那一支）。
      const first = errors[0] as { error?: unknown; errorKind?: unknown } | undefined
      const firstText = typeof first === 'string' ? first : String(first?.error ?? '')
      // P0-3（2026-11-08）：errors[] 也是**失败**。旧实现只上屏气泡/进经验库，却没设 runFailureText，
      // finally 把 kind 判成 'completed' ⇒ 编排层收到 ready（「401 也报完成」的另一半原因就在这里）。
      runFailureText = firstText || `本轮 ${errors.length} 个节点报错，未产出可用结果`
      ui.setErrorMessage(runFailureText)
      // src 传**整条错误条目**：引擎在那一头已经把 `errorKind` 贴上去了（真 Error 只剩在那里），
      // 只传 `first.error` 那串就等于又退回去对文案猜一次。
      markTurnFailure(runSessionId, first ?? '', firstText)
      // P12：半句断流的收口要在气泡上同时留下「这一轮被截断」的痕 —— 只标红错误不说中断，
      // 事后看盘分不清「模型报错」与「话没说完就断了」。判据用我们自己产出的那一句话，
      // 不拿 errorKind 猜（errors[] 到这一层只剩文本）。
      if (/上游流在半句处断开/.test(firstText)) {
        const cs = runSession()
        const lastMsg = cs?.messages?.[cs.messages.length - 1]
        if (lastMsg && lastMsg.role === 'assistant' && !lastMsg.interrupted) {
          sess.updateMessage(lastMsg.id, lastMsg.content, { interrupted: true }, runSessionId)
        }
      }
      // ：同一收尾点送计量样本（goal=0）
    } else if (runKind === 'session' && !roundProducedOutput()) {
      // P0-3（2026-11-08）：没有正文、也没有任何工具调用 ⇒ 空转。事故里「跑一轮、什么都没有、
      // 就当完成」就是缺了这一档。现在明确判 failed：不记 goal=1、编排层收到的是 failed 而非 ready。
      const reason = '这一轮没有任何正文、也没有调用任何工具（空转）——按失败计，不计为完成'
      runFailureText = reason
      ui.setErrorMessage(reason)
      markTurnFailure(runSessionId, { errorKind: 'generic' }, reason)
    } else {
      // ：正常完成收尾 —— 计量样本 goal=1（本轮有注入的基因由此拿到正向读数）
      // ui-65：成功收尾也入经验库（此前这一支只送计量、不入账 ⇒ 「教一遍」根本进不了库，
      // 这条环只从踩坑里学）。带 steps = 把**这一轮实际的做法**一起交出去，
      // 否则记下的只是「这次成了」，模型照着学不了任何东西。
      const steps = stepsOfRun()
    }
    // nodes-66 V2: 消息回显统一走 session (画布 chat-dialog 读 session), 不再同步第二套 layoutDraft。
    void logs
    void errors
  } catch (e) {
    if (runCtx.ctrl.signal.aborted) {
      // 用户主动停止 — 不当作错误提示
      logger.info('App', '执行已被用户停止')
    } else {
      console.error('[App] 子图重跑失败:', e)
      runFailureText = e instanceof Error ? e.message : String(e)
      ui.setErrorMessage(runFailureText)
      // A3：横幅会说几句，但它是会消失的；这一轮的结局要留在气泡上。
      // `e` 此刻还是**真 Error**（`call-llm` 已把 kind 贴上来），所以这里读到的是上游给的档位，
      // 不是对着一句人话重新猜。
      markTurnFailure(runSessionId, e)
      // ：抛出异常收尾入经验库（中断分支已各自入账，避免一条回合记两笔）
      // ：同收尾点送计量样本（goal=0；tokens 未知 → 省略，折叠时跳过成本更新）
    }
  } finally {
    liveness.stop() // P2: 收尾撤弦
    // V8: 若停止时正挂在「反问用户」上 → 取消问答卡（工具以错误收尾，不留僵尸等待）
    cancelAsk('运行已停止')
    // 收尾：本轮结束即清除所有残留流式标记 → 「思考三点/输出光标」不再滞留（用户 2026-09-16）
    // stream-01 P0: 扫的是**本轮所属会话**（原扫届时活跃会话 —— 途中切走则本轮气泡永远停在
    // 「流式中」，而新会话被无端清掉 streaming 标记）。
    {
      const cs = runSession()
      if (cs) for (const mm of cs.messages) if (mm.streaming) sess.updateMessage(mm.id, mm.content, { streaming: false }, runSessionId)
    }
    ui.setSessionRunning(runCtx.sid, false)
    chatRuns.delete(runCtx.sid)
    if (latestChatRun === runCtx) latestChatRun = null
    if (!ui.anySessionRunning) ui.setRunning(false)
    ui.clearRunFinishStatuses()
    // 收尾朗读：语音说进来的这一轮把回复读出来（模式在「设置 · 宠物」里选；默认只读语音轮）
    if (runKind === 'session') {
    }
    // 「会话即任务卡」：收尾结账 —— failed→blocked（自动写三问）、还有排队→working、completed→done、用户停→todo
    {
      const kind: 'completed' | 'failed' | 'aborted' = runCtx.ctrl.signal.aborted
        ? 'aborted'
        : runFailureText ? 'failed' : 'completed'
      void noteRoundEnded(runCtx.sid, { kind, ...(runFailureText ? { error: runFailureText } : {}) })
      // 有在跑的指派才回传（否则立刻返回，普通会话轮末完全不受影响）；全部交回后自动起对账轮
      void orchestration.reportFromRound(runCtx.sid, { kind, ...(runFailureText ? { error: runFailureText } : {}) })
      // 对账轮收口：只有标了票 id 的那一轮才走这里；拿不到结构化结论就不动票（保持 review）
      if (runCtx.reconcileTicketId) {
        const settle = orchestration.settleReconcileRound(runCtx.reconcileTicketId, { kind, ...(runFailureText ? { error: runFailureText } : {}) })
        if (!settle.settled) logger.info(`[orchestration] 对账未收口：${settle.reason}`)
      }
    }
    // B：本轮真收尾 ⇒ 接上排队的下一条（只接一条，它自己还会再排队）
    flushFollowup(runCtx)
  }
}

// ─── 接管代答回城轮询（，2026-09-27）───────────────────────────────────
// 为什么必须由浏览器落盘：单聊会话文档的唯一写者就是浏览器（session-store 300ms 整档
// PUT /api/sessions/store/:id）。服务端若直接往 data/sessions/<id>.json 追加代答，
// 下一轮整档 PUT 会把它覆盖掉 —— 所以控制器的回话先进出件箱，由这里取回并上屏。
// 门槛为什么不能只看「正被接管」：租约到期/解除后出件箱里可能还压着控制器临终点出的回话，
// 跟着角标一起停摆就是把那些话悄悄丢掉（实测第 5 步抓到）。
// 两者都没有时一轮都不发请求。
// （2026-09-27）：`initiate` 一条 = 她主动找用户说话（还没有会话）—— 取回后先试投，
// 回顾无门就在浏览器侧为她新开一个绑定该助手的单聊会话再投；普通代答的 'failed' 语义不变。
const TAKEOVER_POLL_MS = 5000
/** 窗口不可见时的取件节流：表照跑，真干活降到 25s 一档（最小化后没必要每 5s 一问） */
let lastHiddenPollAt = 0
const HIDDEN_POLL_MIN_MS = 25_000
async function pollTakeoverReplies(forceRoster = false): Promise<void> {
  // forceRoster：门铃那一条路上必须强制刷一次名册。`agentStore.ensure()` 有 30s 缓存
  // （`LIST_TTL_MS`），而「谁欠我取件」是从那份缓存里读 `takeover.active / outboundCount` 判的 ——
  // 外部 agent **刚接管完**就报过程时，缓存里她还没被接管、出件箱还是 0 ⇒ 这一条判定为空，
  // 门铃的"立刻取回"被缓存吃掉，第一条过程最多要等 30s 才上屏（用户要的是"实时"）。
  // 名册变更事件 `openaziya:agents-updated` 只有档案卡与设置页在听，**不刷这个 store**，
  // 所以这里不补，就没有任何人补。
  if (typeof document !== 'undefined' && document.hidden && !forceRoster) {
    const now = Date.now()
    if (now - lastHiddenPollAt < HIDDEN_POLL_MIN_MS) return
    lastHiddenPollAt = now
  }
  await agentStore.ensure(forceRoster)
  const owed = agentStore.agents.filter((a) => isTakenOver(a) || hasTakeoverOutbound(a))
  if (!owed.length) return
  const cfg = buildConnectionConfig()
  for (const a of owed) {
    const r = (await agentTakeoverOutbound(cfg, String(a.id)).catch(() => null)) as {
      outbound?: Array<{
        sessionId?: string; body?: string; controllerName?: string; leaseId?: string; initiate?: boolean; title?: string; kind?: string; tool?: string
        thinking?: string
        turn?: number
        delta?: boolean
        usage?: { input?: number; output?: number; durationMs?: number; steps?: number; model?: string; rounds?: number; requests?: number; reasoning?: number; stopped?: string }
        toolCalls?: Array<{ id?: string; name?: string; status?: string; duration?: number; startedAt?: number; turn?: number; details?: { input?: string; output?: string; error?: string } }>
      }>
    } | null
    for (const item of r?.outbound || []) {
      const sid = String(item?.sessionId || '')
      const body = String(item?.body ?? '')
      const initiate = item?.initiate === true
      const isProcess = item.kind === 'process'
      const who = String(item.controllerName || '未知')
      const thinking = String(item.thinking || '').trim()
      // （用户：「接管后的状态要跟本地运行的 Agent 一样，并且按普通的形式显示，
      // 而不是用特殊的形式显示」）：出件箱的每一条都不再分「她的气泡 / 接管操作行」两种形状 ——
      // 工具卡、思考、计量、正文全部并进**同一条普通助手消息**，字段与未接管路径完全一致
      // （toolCalls / thinking / usage），渲染器也就只有那一套。
      // 内核已经逐件归一过，这里只认已归一的形状；不合规的条目根本进不了出件箱。
      const calls = (Array.isArray(item.toolCalls) ? item.toolCalls : [])
        .filter((c) => c && c.id && c.name && c.status)
        .map((c) => {
          const rec = toToolCallRecord(
            { id: String(c.id), function: { name: String(c.name), arguments: String(c.details?.input ?? '') } } as never,
            { id: String(c.id), name: String(c.name), content: '', isError: c.status === 'failed' } as never,
            Number.isFinite(Number(c.duration)) ? Number(c.duration) : undefined,
            // 后两格：轮号让这张卡挂回它那一轮（思考链按轮交错），startedAt 让**还在跑**
            // 的那张卡会走秒 —— 未接管那边这两个数由内核给，接管期由镜像/控制者给，
            // 渲染器是同一个，缺的就不是外观而是读数。
            Number.isFinite(Number(c.turn)) && Number(c.turn) >= 1 ? Number(c.turn) : undefined,
            Number.isFinite(Number(c.startedAt)) && Number(c.startedAt) > 0 ? Number(c.startedAt) : undefined,
          )
          /**
           * 外部控制者上报的状态**原样透传**五态。旧写法是个三值三元：preparing / stopped
           * 都会被折成 `success` —— 一条还在排队的调用画成绿勾，等于界面说它做完了（§1.6）。
           * 认不出的值仍退回 success（那是这条镜像链原本的既有行为，不在这里改判）。
           */
          return { ...rec, status: (['preparing', 'running', 'success', 'failed', 'stopped'] as string[]).includes(String(c.status)) ? String(c.status) : rec.status, details: { input: c.details?.input, output: c.details?.output, error: c.details?.error } }
        })
      // 主动发起没有目标会话（sessionId 可空）；普通代答仍必须带 —— 两条路的校验各管各的。
      // 「只有工具卡、一句话都没有」是本地跑工具时的正常态（卡片先上屏、正文后到），
      // 所以这里也接受它，只要三样过程内容里至少有一样。
      if ((!sid && !initiate) || (!body.trim() && !calls.length && !thinking)) continue
      // 目标会话：带号就用号；主动发起且没号 → 复用她名下最丰富的那条，确实没有才新建
      // （2026-09-28 用户实测「开了好多会话、每个只回一句」，新建这一处是最后兜底）。
      // ⚠ 但 sid 可能是一个**频道电话键**（group:<频道>:<成员>，群聊/私聊那侧的内存态键，
      // 见 phone-sessions.ts）—— 它不是盘上/内存里的真实会话 id。此前直接拿它当 target，
      // upsertTakeoverTurn（内存无）与 deliverToSession（盘上也无）双双 failed ⇒ 这条代答被
      // 判「不在盘上、已丢失」丢掉（2026-11-15 接管实测：赵祈花 DM 兴恒意那条回话就这么丢的）。
      // 修法：sid 解析不成真实会话（频道键 / 内存与盘上都查无）⇒ 回落到她名下的单聊会话，
      // 让回话有处可落 —— 频道里那句话本身仍在频道，这里只是接管代答的落脚点。
      const sidIsReal = !!sid && !!sess.findSession(sid)
      const target = (sid && sidIsReal ? sid : '')
        || findAgentSessionId(String(a.id))
        || createSessionForAgent(String(a.id), String(item.title || a.name || ''))
      const leaseId = String(item.leaseId || '')
      const turn = {
        sessionId: target,
        controllerName: who,
        // 回合归属必须写死成「这份约是谁的」——不能留给收口去猜会话绑的那位。
        // 漏了这一格，投进「绑定别人」的会话里的那条回合，收口时 owner 会折回
        // `meta.launchAgentId`（实测：夏梓亚活着的租约，回合落在一条绑着别人的会话里，
        // 被那位「看起来空闲」的助手名下的 5s 收口整刀关掉 —— running 变 stopped、消息盖「已中断」）。
        // 反向也成立：她自己的约解除时，那些回合因为 owner 不是她而**收不到口**，永远转圈。
        agentId: String(a.id),
        leaseId,
        ...(isProcess ? { kind: 'process' as const } : {}),
        ...(item.tool ? { tool: String(item.tool) } : {}),
        body,
        ...(calls.length ? { toolCalls: calls as never } : {}),
        ...(thinking ? { thinking } : {}),
        ...(item.usage ? { usage: item.usage as never } : {}),
        ...(Number(item.turn) >= 1 ? { turn: Number(item.turn) } : {}),
        ...(item.delta === true ? { delta: true } : {}),
      }
      let outcome: string = upsertTakeoverTurn(turn)
      if (outcome === 'failed') {
        // ：本窗口内存没有该会话 → 走盘上拉起兜底投一条，而不是把已经 drain 到手的
        // 这条静默蒸发掉。拉起后这一条就是该回合的首条，下一条再按回合语义归并。
        outcome = await deliverToSession({
          id: sess.genMsgId('assistant'),
          role: 'assistant',
          timestamp: Date.now(),
          // 与 upsertTakeoverTurn 的新建分支同一份字段拼装（含 的逐轮轨迹）——
          // 这条「会话不在内存、从盘上拉起再投」的路以前自己拼一遍字段，加读数就要改两处，
          // 漏的那处只会在这条少见的路上静默失真。
          ...takeoverTurnFields(turn),
        } as never, target)
      }
      if (outcome === 'failed') {
        // §1.6: 偷走 ≠ 送达 —— 出件箱已被本窗口 drain，这句话只有这里能救，必须喊出来
        const where = sid ? `会话 ${sid}` : '新会话'
        toast.showToast('error', `接管代答回投失败：${where} 不在盘上，这条回复已丢失`, 7000)
      }
      // 落盘不用手动喊：session-store 对 sessions.value 有深 watching（saveSessions +
      // syncToServer），这里改的就是那份数组里的消息对象 —— 显式再调一次只会多一趟 PUT。
    }
  }
}
/**
 * 接管轮询句柄（2026-11-12 改）：原先在模块顶层**无条件**起，副窗也白跑一条 5s 轮询。
 * 现在由 `runMainShellSideEffects()` 在主窗才起 —— 副窗不显示接管状态，也没有要取的代答。
 */
let takeoverPollTimer: number | null = null

/**
 * 编排回收（③）：60s 一扫，把「running 超过 30 分钟没动静」的指派记成卡点（票转 blocked + attention）。
 * 判据与阈值都在 orchestration.ts（`staleAssignments` / `STALE_ASSIGNMENT_MS`），这里只负责节奏。
 */
const ORCHESTRATION_SWEEP_MS = 60_000
/** 编排回收句柄（同接管轮询：主窗才起，副窗不派活也不收票） */
let orchestrationSweepTimer: number | null = null

/**
 * 接管变更订阅（）：名册 30s TTL 意味着「外部把谁接管了，用户最长 30 秒才知道」——
 * 安全相关的事实迟到 30 秒等于没报。服务端在接管 / 代答入箱 / 解除三个时点推
 * `takeover_update`，这里只把它翻译成两个既有动作：刷名册 + 取代答。
 * 刻意不新增第二份状态真相 —— 角标数据仍然只来自 GET /api/agents 的 takeover 字段。
 */
let takeoverSocket: ChatSocket | null = null

// ─── 2026-10-05 助手远程操控（用户裁定 1a/1b）：WS 两分支的处理器 ─────────────
// 数据流：agent 经 /api/run/params 落盘 → 后端双广播 → 这里翻译成三个既有动作：
//   · node_agent_op → agentOp Map（node-registry 据此画琥珀环 + agentId 角标）
//   · workflow_doc_changed（干净页）→ 800ms 防抖 loadWfGraph 重拉基线（防人 409-rebase 反向覆盖 agent）
//   · workflow_doc_changed（脏页）→ 只 toast 提醒不覆盖（loadWfGraph 对脏页本就保内存快照）
// 跨页帧一律忽略：别的画布变了与本画布无关，切过去时 loadWfGraph 自然拉盘。
// ─── 接管操作可视链路（2026-10-22，用户要求「操作到哪一步，哪一步亮」）────────
// 三份读数在这里合流：① 后端活动轮询（接管控制器每次工具调用）；② WS node_agent_op
// （节点参数写）；③ 名册里的活动接管（接管一成立就亮，哪怕还没动手）。颜色统一取
// 接管色档（与对话头横幅同一档），没有档位时才回落到机器面主色。
const activeTakeoverAgents = computed(() => (agentStore.agents || []).filter(
  (a) => (a as { takeover?: { active?: boolean } }).takeover?.active === true,
))
const activeTakeoverTone = computed(() => {
  const t = Number((activeTakeoverAgents.value[0] as { takeover?: { tone?: number } } | undefined)?.takeover?.tone)
  return Number.isFinite(t) && t > 0 ? t : null
})


function onRemoteDocChanged(ev: { page?: unknown; by?: unknown }): void {
  const page = String(ev.page || '')
  if (!page || page !== activeWfType.value) return
  const by = String(ev.by || '远程')
  if (isDirtyWorkflow(activeWfType.value)) {
    // 脏页：本页有未保存改动 —— loadWfGraph 对脏页保内存快照（不会覆盖），但必须喊一声，
    // 否则用户不知道远程版已经和他手上的不一致（§1.6：看不出来 = 没显示）。
    toast.showToast('warning', `工作流已被「${by}」修改 —— 本页有未保存改动，已保持你的编辑不受影响；需要远程版请先保存或撤销后再切页`, 8000)
    return
  }
  if (docChangedTimer) clearTimeout(docChangedTimer)
  docChangedTimer = window.setTimeout(() => {
    docChangedTimer = null
    void loadWfGraph(activeWfType.value)
  }, 800)
}


function onTakeoverEvent(ev: ServerEvent): void {
  if (!ev || ev.type !== 'takeover_update') {
    // 2026-10-05 助手远程操控：节点操作高亮 + 文档变更重拉（共用本 socket，不新增连接）
    if (ev && ev.type === 'workflow_doc_changed') { onRemoteDocChanged(ev as never); return }
    // V-4（2026-10-02）：验证报告下游 —— 用例真跑完成后服务端推 verify_report，toast 通知面立即可见
    // （REPORT 此前止步于审计台账，没有「人」的出口）。本 socket 是应用级订阅点，共用不新增连接。
    if (ev && ev.type === 'verify_report') {
      const r = ev as { caseName?: string; verdict?: string; qualityScore?: number; taskRejected?: { ok?: boolean; task_id?: string; detail?: string } }
      const v = String(r.verdict || '')
      const t = v === 'PASS' ? 'success' : v === 'REJECT' ? 'error' : 'warning'
      toast.showToast(t, `验证报告 ·【${r.caseName || '用例'}】${v || '未知'}（${r.qualityScore ?? '—'}/100）`, 6000)
      // 打回反馈（2026-10-02 迭代批）：REJECT 命中 task:<id> 且任务已完成 → 自动打回任务账，
      // toast 单独点名（打回是账本动作，混进判决文案会被看漏）
      if (r.taskRejected) {
        const ok = r.taskRejected.ok === true
        toast.showToast('warning',
          ok ? `已打回任务 ${r.taskRejected.task_id || ''} —— ${String(r.taskRejected.detail || '').slice(0, 120)}`
             : `打回未落账（${r.taskRejected.task_id || '?'}）—— ${String(r.taskRejected.detail || '').slice(0, 120)}`, 8000)
      }
    }
    return
  }
  window.dispatchEvent(new Event('openaziya:agents-updated'))
  // 出件箱里有货就立刻取回上屏，不必等下一轮 5s 轮询 —— 到期那条推送也走这里：
  // 角标摘掉的同时，压着的代答必须同一条路上屏（否则「恢复自由」就把话一起清了）。
  const owed = (ev as { takeover?: { outboundCount?: number } }).takeover?.outboundCount || 0
  if ((ev as { hasOutbound?: boolean }).hasOutbound || owed > 0) void pollTakeoverReplies(true)
  /**
   * 漏答必须喊出来（实战抓到）：接管期被分流的消息已推进 bookmark，她本人不会再答第二次，
   * 而 `takeoverSummary()` 在 active=false 时返回空串 —— 于是**静默到期**这条路上这批提问在界面上
   * 完全隐形（角标摘了，问题却被吞掉）。措辞取服务端唯一源，界面不再自己编一句。
   */
  const strandedNote = String((ev as { unansweredNote?: string }).unansweredNote || '')
  if (strandedNote) toast.showToast('warning', strandedNote, 7000)
}
// ⚠ WebSocket 的**连接动作**已移进 `runMainShellSideEffects()`（副窗不连）—— 2026-11-12。
onUnmounted(() => {
  try { takeoverSocket?.close() } catch { /* 关闭失败无需上报：进程都要走了 */ }
  takeoverSocket = null
})
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    window.clearInterval(takeoverPollTimer ?? undefined)
    window.clearInterval(orchestrationSweepTimer ?? undefined)
  }, { once: true })
}

// ─── J2/T2.2: 统一模式切换控件回调 (ModeSwitcher @select: ModeTarget) ──────
// 纯模式翻转经 ui-store 语义 API; 带执行编排的入口 (switchToPageMode/enterPageEditMode) 见上下文。
function onModeSwitch(target: ModeTarget) {
  if (target.mode === ui.mode && target.subState === ui.subState) return
  if (target.mode === 'edit' && target.subState === 'node') {
    // 编辑·节点状态: 从应用状态切回节点状态
    if (ui.subState === 'app') ui.discardApp()
    switchToEditMode()
  } else if (target.mode === 'edit' && target.subState === 'app') {
    // 编辑·应用状态: enterPageEditMode 自带编排 (未运行过 → 内部自动首跑, 不再出现空白编辑器)
    void enterPageEditMode()
  } else if (ui.subState === 'app') {
    // 使用状态 · 来自「应用·编辑态」: 用户已编辑完布局 → 只做纯提交切换, **不叠加执行**。
    // ⚠️ ui-25 退改: 原先这里是两个独立 if (commitApp + 再执行) → 会重复动作:
    //    ① commitApp() 已切到使用态, 再执行属重复; ② 执行末尾会用新派生区块覆盖刚提交的
    //    layoutDraft(用户布局调整)。故改互斥分支 (else if), 恢复"先完成编辑再切回"语义。
    // 📌 推演结论 (2026-09-11): 本分支当前从 UI **不可达** —— ModeSwitcher 只有「节点/应用」两段
    //    (ui-08 已删「使用」段), 进入使用态的实际入口是 finishPageEdit(完成编辑) 与
    //    runAndSwitchToPageMode(运行/首跑自动)。此处保留互斥结构以防未来回归。
    ui.commitApp()
  } else if (!hasRun.value) {
    // 用户 2026-09-16 决策: 禁用「首跑自动」—— 进使用态不再自动 executeGraph() 调 Ollama。
    // 未运行过 → 纯切换展示空态/引导页, 只有用户显式点「运行/重新运行」才跑图。
    void switchToPageMode()
  } else {
    // 使用状态 · 已运行过 → 纯切换, 展示最近结果 (结果常驻, 不重跑)
    void switchToPageMode()
  }
}

// ─── J2: 分享按钮 (占位: 后续接导出/分享) ────────────────────────────────
function shareWorkflow() {
  // 暂以复制当前工作流 JSON 到剪贴板作为分享占位
  const payload = JSON.stringify({ nodes: ui.nodes, edges: ui.edges }, null, 2)
  if (navigator.clipboard) {
    navigator.clipboard.writeText(payload).then(
      () => logger.info('App', '工作流已复制到剪贴板 (分享占位)'),
      () => console.warn('[App] 复制失败')
    )
  }
}

// ─── M1: 工作流导出 (JSON 下载) ─────────────────────────────────────────────
function exportFlow() {
  // nodes-66 V2: 应用布局真源 = 节点几何 (position/size), 无独立 layout 可导出
  const json = exportWorkflow(ui.nodes, ui.edges, null)
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  downloadJson(`openaziya-workflow-${ts}.json`, json)
}

// ─── M1: 工作流导入 (文件 → 校验 → 载入画布) ───────────────────────────────
function importFlow() {
  importFileRef.value?.click()
}
async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const r = await importWorkflowFromFile(file)
  if (!r.ok || !r.nodes) {
    ui.setErrorMessage(`导入失败: ${r.error || '未知错误'}`)
    console.error('[App] 导入失败:', r.error)
    return
  }
  ui.setGraph(r.nodes as any[], r.edges as any[])
  // nodes-66 V2: 导入不再恢复第二套 layout —— 画布节点几何即布局
  logger.info('App', '工作流导入成功:', r.nodes.length, '节点,', r.edges.length, '连线')
}

// ─── nodes-66 V5: 应用形态两态 (编辑中 / 使用中) ────────────────────────────
// 无独立编辑页 (原 PageLayoutEditor 退役) —— 应用形态的布局编辑 = 画布直接拖拽/缩放
// 节点几何 (plan §2.2.1 Obsidian 式所见即所得)。「编辑中」= edit.app (可调);
// 「使用中」= use (锁定几何运行)。
async function enterPageEditMode() {
  if (ui.isRunning) return
  ui.enterApp()
}

/** 完成应用形态编辑 → 使用态 (锁定) */
function finishPageEdit(_editorDraft?: unknown) {
  ui.commitApp()
}

/** 取消应用形态编辑 → 回到进入前的 (mode, subState) */
function cancelPageEdit() {
  ui.discardApp()
}

</script>

<template>
  <div class="app-root" :class="rootClass">
    <!-- 开机自动追主线：落后主线才出现的一次性横幅（独立窗不挂；「暂不」后本次不再提示） -->
    <div v-if="updBanner && !isShellBrowserPopout && !isSettingsPopout && !isLogsPopout && !isAuxPopout" class="upd-banner" role="alert">
      <span class="upd-banner__t">{{ updBanner.ahead != null ? `主线已领先 ${updBanner.ahead} 个提交` : '主线有新版本' }} —— 更新 = 快进到主线最新，重启后生效</span>
      <button class="upd-banner__b upd-banner__b--go" :disabled="updBusy" @click="updApply">{{ updBusy ? '处理中…' : '更新并重启' }}</button>
      <button class="upd-banner__b" :disabled="updBusy" @click="updDismiss">暂不</button>
      <span v-if="updErr" class="upd-banner__e">{{ updErr }}</span>
    </div>
    <!-- 辅助窗（2026-11-08 用户裁定）：设置 / 仓库 / 日志共一扇，左窄栏切页。
         三块面板原样复用，不新造视觉；每页只在选中时挂载（打开设一下就关，不需要常驻）。 -->
    <template v-if="isAuxPopout">
      <div class="azb-popbar">
        <span class="azb-popbar__t">{{ AUX_TAB_LABEL[auxTab] }}</span>
        <WindowControls class="azb-popbar__ctl" />
      </div>
      <div class="azb-aux">
        <nav class="azb-aux__rail" aria-label="辅助窗">
          <button
            v-for="t in AUX_TABS" :key="t" type="button"
            class="azb-aux__tab" :class="{ 'is-on': auxTab === t }"
            :aria-current="auxTab === t ? 'page' : undefined"
            @click="switchAuxTab(t)"
          >{{ AUX_TAB_LABEL[t] }}</button>
        </nav>
        <div class="azb-aux__body">
          <SettingsModal v-if="auxTab === 'settings'" :open="true" @close="closeSettingsPopout()" />
          <div v-else class="azb-logpop-body">
            <LogPanel :logs="ui.executionLogs" :node-timings="ui.nodeTimings" @clear="ui.clearExecutionLogs()" />
          </div>
        </div>
      </div>
    </template>
    <!-- 独立那扇「AI 浏览器」窗：那一屏自己画带子与地址栏，主窗的顶栏 / dock / 画布都不挂载 -->
    <template v-else-if="isShellBrowserPopout">
      <ShellBrowserView />
    </template>
    <!-- 独立那颗窗：一条我们自己画的标题带（原生框染不了色）+ 只摆设置，顶栏 / dock / 画布都不挂载 -->
    <template v-else-if="isSettingsPopout">
      <div class="azb-popbar"><span class="azb-popbar__t">设置</span><WindowControls class="azb-popbar__ctl" /></div>
      <SettingsModal :open="true" @close="closeSettingsPopout" />
    </template>
    <!-- 独立那颗「日志」窗（用户 2026-11-02 点名）：同构装配 —— 标题带 + 只摆日志面板。
         数据与跨窗增量由主进程 log-center 广播（见 workflow-engine/execution-status.ts 那段接线）。 -->
    <template v-else-if="isLogsPopout">
      <div class="azb-popbar"><span class="azb-popbar__t">{{ LOGS_TITLE }}</span><WindowControls class="azb-popbar__ctl" /></div>
      <div class="azb-logpop-body">
        <LogPanel
          :logs="ui.executionLogs"
          :node-timings="ui.nodeTimings"
          @clear="ui.clearExecutionLogs()"
        />
      </div>
    </template>
    <template v-else>
    <!-- ui-20: 统一顶栏外壳（对齐设计稿 workflow-mode-switch.html；业务动作已按用户口径暂隐） -->
    <AppTopShell
      :title="topBarTitle"
      :file-name="wfFileName"
      :mode="shellMode"
      :edit-mode="shellEditMode"
      :is-dark="shellIsDark"
      :workflows="topbarWorkflows"
      :active-workflow="activeWfType"
      :show-edit-switch="true"
      :show-panels="true"
      :left-collapsed="appDockMounted && ui.appZonesCollapsed.left"
      :right-collapsed="appDockMounted && ui.appZonesCollapsed.right"
      @update:mode="onShellMode"
      @update:edit-mode="onShellEdit"
      @toggle-theme="toggleTheme"
      @open-settings="openSettings()"
      @open-logs="openLogsWin()"
      @open-browser="openShellBrowserWin()"
      @toggle-left-panel="onToggleLeftPanel"
      @toggle-right-panel="onToggleRightPanel"
      @select-workflow="onSelectWorkflow"
      @new-workflow="onNewWorkflow"
      @close-workflow="onCloseWorkflow"
      @reorder-workflow="onReorderWorkflow"
      @rename-workflow="onRenameWorkflow"
      @duplicate-workflow="onDuplicateWorkflow"
      @bookmark-workflow="onBookmarkWorkflow"
      @save-workflow="onSaveWorkflow"
      @saveas-workflow="onSaveAsWorkflow"
      @export-workflow="onExportWorkflow"
      @export-api-workflow="onExportApiWorkflow"
      @clear-workflow="onClearWorkflow"
      @preflight-workflow="refreshReadiness"
    />

    <!-- 2026-11-12：设置 / 日志 / 仓库 = 主窗内一层全屏浮窗（左侧三页签共用一扇）。
         工作流留在背后（不卸载、不重载），关闭即回；不再开第二颗渲染进程。
         独立窗那几条 hash 分支仍保留给外部直达（见上方 isAuxPopout / isSettingsPopout）。 -->
    <div
      v-if="auxPanelOpen"
      class="azb-aux-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="AUX_TAB_LABEL[auxPanelTab]"
    >
      <!-- 2026-11-12 二次裁定：三个页签放**顶部栏**，不要再占左侧一列（用户截图原话「改成顶部栏」） -->
      <div class="azb-aux-overlay__top">
        <nav class="azb-aux-overlay__tabs" aria-label="设置、日志、仓库">
          <button
            v-for="t in AUX_TABS" :key="t" type="button"
            class="azb-aux-overlay__tab" :class="{ 'is-on': auxPanelTab === t }"
            :aria-current="auxPanelTab === t ? 'page' : undefined"
            @click="switchAuxPanel(t)"
          >{{ AUX_TAB_LABEL[t] }}</button>
        </nav>
        <button class="azb-aux-overlay__close" type="button" title="关闭" aria-label="关闭" @click="closeAuxPanel">
          <IconClose />
        </button>
      </div>
      <div class="azb-aux-overlay__body">
        <SettingsModal
          v-if="auxPanelTab === 'settings'"
          :open="true" embedded :initial-category="auxPanelCategory"
          @close="closeAuxPanel"
        />
        <div v-else class="azb-logpop-body">
          <LogPanel :logs="ui.executionLogs" :node-timings="ui.nodeTimings" @clear="ui.clearExecutionLogs()" />
        </div>
      </div>
    </div>
    <AppConfirmModal />

    <!-- X2.2: 全局左侧「导航」抽屉 + SessionListView 已整块删除 (2026-09-24 用户口径) ——
         它没有任何开启口 (全仓无人置 ui.leftDrawerOpen=true)，会话与群频道的入口在画布内
         sidebar-left (会话/分组) 与 group-sidebar (频道) 两块板块上。 -->
    <!-- X2.3: 全局右侧菜单抽屉 -->
    <AppRightDrawer />

    <!-- 2026-11-15 用户裁定：接管操作条与顶部报错条一律退场 ——
         接管读数 / 报错 / 提示全部写入统一日志（顶栏胶囊只显示最新一条，点击进日志页）。
         这里不再保留任何悬浮通知行，避免同一件事在两处各说一遍。 -->

    <!-- W1-③: 依赖预检不再挂常驻横幅（用户 2026-11-07：所有通知只进日志）；
         结论由 use-run-readiness 写进统一日志，重跑入口在 tab 右键菜单「预检并记录」 -->

    <!-- nodes-23-2: 全局 toast 已并入日志（2026-11-15）；右上角不再单独弹卡片 -->
    <!-- 导入工作流：拖文件进窗口时的全屏提示罩。pointer-events:none —— 它只说明「松手会导入」，
         不拦截 drop（drop 由窗口级监听接住）。颜色一律取既有 token，不写第二份色表。 -->
    <Transition name="azfiledrop">
      <div v-if="fileDropActive" class="az-file-drop" aria-hidden="true">
        <div class="az-file-drop__card">
          <svg class="az-file-drop__ico" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
            <path d="M17 8l-5-5-5 5" />
            <path d="M12 3v12" />
          </svg>
          <div class="az-file-drop__title">导入工作流</div>
          <div class="az-file-drop__hint">松开鼠标，把 .json 工作流导入为新页签并自动打开</div>
          <div class="az-file-drop__sub">同名自动让位，不会覆盖你现有的工作流</div>
        </div>
      </div>
    </Transition>

    <!-- 主内容区 -->
    <main class="app-main">
      <!-- S3.2: 全局错误边界 —— 任一关键视图渲染崩不整页白屏 -->
      <ErrorBoundary boundary="主视图">
      <!-- nodes-66 (MS-3 §1): 编排形态 / 应用形态 (编辑中·使用中) **同一画布** ——
           节点自带双形态 (app-form 渲染 Board.vue / compose 渲染编排图元),
           布局真源 = 节点几何 (position/size)。图随 tab 切换由 alpha-load-graph 驱动。 -->
      <NodeEditorShell v-if="designActive || appAdjustActive || (appUseActive && wfCanvasKind === null)" />

      <!-- 四类工作流 (聊天/群聊/知识库/验证) 已全部节点化走同一画布 ——
           群聊 (-14) / 知识库 () / 验证 (nodes-69) 均摘除专用画布。 -->
      <div v-else class="app-empty-wf">
        <div class="app-empty-wf__card">
          <div class="app-empty-wf__title">「{{ wfTabs.find((t) => t.type === activeWfType)?.label || '当前' }}」工作流暂无节点</div>
          <p class="app-empty-wf__desc">这是一个空白工作流画布。前往「节点」添加节点（如对话栏 / 输入栏等），这里就会出现对应的应用界面。</p>
          <button class="app-empty-wf__btn" type="button" @click="ui.enterNode()">前往「节点」添加节点</button>
        </div>
      </div>
      </ErrorBoundary>
    </main>
    </template>
  </div>
  <!-- 首启引导只属于主窗：AI 浏览器 / 设置 / 仓库 / 日志这四颗 popout 不该被它盖住页面
       （2026-10-25 实测：B 站页面上方浮着「欢迎使用 OpenAziya」，用户以为页没开出来）。 -->
  <OnboardingDialog v-if="!isShellBrowserPopout && !isSettingsPopout && !isLogsPopout && !isAuxPopout" />
</template>

<style>
/* App 根布局 */
.app-root {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background: var(--bg, #111113);
  position: relative;
}

/* 导入工作流拖放提示罩：全屏 scrim + 居中卡片。pointer-events:none 让 drop 穿透到窗口监听。
   颜色取既有 token（--an-accent / --an-card / --an-border / --an-foreground / --an-text-faint）。 */
.az-file-drop {
  position: fixed;
  inset: 0;
  z-index: 4000;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  background: rgba(10, 10, 12, 0.72);
  backdrop-filter: blur(3px);
}
.az-file-drop__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 40px 56px;
  border-radius: 18px;
  border: 2px dashed --an-accent);
  background: var(--an-card, #18181a);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5), 0 0 0 1px --an-border);
  text-align: center;
}
.az-file-drop__ico { color: --an-accent); }
.az-file-drop__title {
  font-size: 20px;
  font-weight: 700;
  color: var(--an-foreground, #f5f5f7);
  letter-spacing: 0.02em;
}
.az-file-drop__hint {
  font-size: 14px;
  color: var(--an-foreground, #f5f5f7);
}
.az-file-drop__sub {
  font-size: 12px;
  color: var(--an-text-faint, rgba(255,255,255,0.45));
}
.azfiledrop-enter-active, .azfiledrop-leave-active { transition: opacity 0.16s ease; }
.azfiledrop-enter-from, .azfiledrop-leave-to { opacity: 0; }
.azfiledrop-enter-active .az-file-drop__card { animation: azfiledrop-pop 0.2s ease; }
@keyframes azfiledrop-pop {
  from { transform: scale(0.94); }
  to { transform: scale(1); }
}

/* 设置那颗独立窗的自绘标题带（.azb-popbar 的皮肤在 alpha-settings.css）：
   右侧三颗窗控改用与主窗同一套组件（WindowControls.vue），
   原先给系统 titleBarOverlay 留的 152px 右内边距由它接管。 */
.azb-popbar .azb-popbar__t { padding-right: 0; }
.azb-popbar .azb-popbar__ctl { margin-left: auto; margin-right: 6px; }
/* 「日志」独立窗：条带占掉的那段高度从日志面板让出来（面板本身 height:100% 铺满剩余）。
   与设置窗那两条同一个 `<style>`（非 scoped）—— 这颗窗的根就是 .app-root，scoped 打不中。 */
.azb-logpop-body {
  position: fixed;
  top: var(--popbar-h, 40px);
  left: 0;
  right: 0;
  bottom: 0;
}

/* 辅助窗（设置 / 仓库 / 日志 共一扇）：左窄栏切页 + 内容区。
   尺寸跟着窗走、条带高度沿用 --popbar-h；颜色一律取既有 token（不写第二份色表）。
   日志面板原本是给整扇窗写死的 fixed 定位，这里改回装进内容区。 */
.azb-aux {
  position: fixed;
  top: var(--popbar-h, 40px);
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  min-height: 0;
  background: var(--an-card);
}
.azb-aux__rail {
  flex: 0 0 148px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 8px;
  border-right: 1px solid var(--an-border);
  background: var(--an-bg-soft);
  overflow: auto;
}
.azb-aux__tab {
  appearance: none;
  border: 0;
  background: transparent;
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
  color: var(--an-foreground);
}
.azb-aux__tab:hover { background: var(--an-hover); }
.azb-aux__tab.is-on {
  background: var(--an-card);
  color: var(--an-card-foreground);
  box-shadow: inset 0 0 0 1px var(--an-border);
}
.azb-aux__body {
  flex: 1 1 auto;
  min-width: 0;
  position: relative;
  overflow: hidden;
}
.azb-aux__body .azb-logpop-body {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
}
/* 主窗内的「设置 / 日志 / 仓库」合体浮窗（2026-11-12）。
   铺满主窗、压在主壳之上；工作流不卸载，所以关掉即回原样。
   z-index 低于确认框（1900）与设置内部弹层，高于画布与顶栏。 */
.azb-aux-overlay {
  position: fixed;
  inset: 0;
  z-index: 1750;
  display: flex;
  flex-direction: column;
  background: var(--an-card);
  color: var(--an-foreground);
}
.azb-aux-overlay__top {
  flex: 0 0 auto;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px 0 18px;
  border-bottom: 1px solid var(--an-border);
  background: var(--an-header, var(--an-bg-soft));
  color: var(--an-header-foreground, var(--an-foreground));
}
.azb-aux-overlay__tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.azb-aux-overlay__tab {
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
  font: inherit;
  opacity: 0.72;
  white-space: nowrap;
}
.azb-aux-overlay__tab:hover { background: var(--an-hover); opacity: 1; }
.azb-aux-overlay__tab.is-on {
  background: var(--an-card);
  color: var(--an-card-foreground);
  opacity: 1;
  font-weight: 600;
  box-shadow: inset 0 0 0 1px var(--an-border);
}
.azb-aux-overlay__close {
  margin-left: auto;
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.azb-aux-overlay__close:hover { background: var(--an-hover); }
/* 内容区：三个页签已上顶部栏，这里不再有左侧栏 */
.azb-aux-overlay__body {
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  display: flex;
  overflow: hidden;
}
.azb-aux-overlay__body .azb-logpop-body {
  position: absolute;
  inset: 0;
}

/* 顶部工具栏 (J2: 原型 44px 暗色顶部栏) */
.app-toolbar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 16px;
  /* P5: left | ModeSwitcher(居中) | right+窗控 三轨道 grid；
     非 flex space-between（原 4 子项各拉 1/3, ModeSwitcher 偏左不居中） */
  position: relative;
  height: var(--topbar-h, 48px);
  padding: 0 16px;
  background: var(--card, #18181a);
  border-bottom: 1px solid var(--border-color, rgba(255,255,255,0.10));
  flex-shrink: 0;
  z-index: 100;
  /* R1.5/R4.2: Electron 无边框窗 —— 顶栏作拖拽标题栏，交互按钮 no-drag */
  -webkit-app-region: drag;
  app-region: drag;
  user-select: none;
}
.app-toolbar button,
.app-toolbar input,
.app-toolbar .app-toolbar__btn {
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.app-toolbar__left {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-self: start;
}

/* P5: ModeSwitcher 置于三轨道 grid 的中间 auto 列, 两翼 1fr 等宽 → 真居中 */
.app-toolbar > .mode-switcher {
  justify-self: center;
}

/* P5: 右动作组 + 窗控合成一侧 (grid 第 3 轨道 justify-self end) */
.app-toolbar__side {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-self: end;
}

/* 24px 渐变 logo */
.app-toolbar__logo {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: linear-gradient(135deg, var(--an-primary, #2d9089), var(--an-type-data, #4a8ac9) 70%, var(--an-type-text, #af52de));
  box-shadow: 0 0 0 1px rgba(255,255,255,0.08), 0 2px 8px var(--an-primary-glow, rgba(45,144,137,0.4));
}

.app-toolbar__title {
  font: var(--an-font-heading);
  color: var(--text, #f5f5f7);
  letter-spacing: 0.2px;
}

/* 模式切换分段控件 → T2.2 迁移至 components/ModeSwitcher.vue (自带 no-drag) */

.app-toolbar__right {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* T3.1: 窗控从 NodeEditorShell 顶栏上移至此。
   全局 .window-controls 为 absolute 定位(次级窗口宿主用), 此处须强制覆写为常规 flex 子项;
   用更高特异性(.app-toolbar .app-toolbar__window-controls = 0,2,0)盖过全局(0,1,0),
   否则绝对定位会浮在右侧模式按钮上方, 透明背景看不见却拦截点击 (X1.a)。
   负 margin 抵消顶栏 16px 右内边距, 使关闭按钮贴齐窗口右上角。 */
.app-toolbar .app-toolbar__window-controls {
  position: static;
  height: 100%;
  margin-right: -16px;
  align-self: stretch;
}
/* 总顶栏内窗控按钮需可见：全局 .wc-btn 为透明背景 + 依赖 currentColor,
   在浅色/未设色场景会"透明不可见"。此处显式上色 (X1.a)。 */
.app-toolbar .app-toolbar__window-controls .wc-btn {
  color: var(--an-muted-foreground, #8e8e93);
}
.app-toolbar .app-toolbar__window-controls .wc-btn:hover {
  color: var(--text, #f5f5f7);
  background: var(--content-hover-bg, rgba(255, 255, 255, 0.10));
}

.app-toolbar__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 7px;
  font: 500 var(--an-text-base, 12px)/1.4 var(--font-family-body);
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s, border-color 0.15s;
  font-family: inherit;
}

.app-toolbar__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.app-toolbar__btn--primary {
  background: var(--an-primary, #2d9089);
  color: var(--an-primary-foreground, #fff);
}

.app-toolbar__btn--primary:not(:disabled):hover {
  background: var(--an-primary-hover, #36a89f);
}

/* nodes-66 V2: 多页面切换 tab (L4/T4.1 PageTabs) 已随第二套几何退役 */

.app-toolbar__btn--secondary {
  background: transparent;
  border-color: var(--border-color, rgba(255,255,255,0.10));
  color: var(--text, #f5f5f7);
}

.app-toolbar__btn--secondary:hover {
  background: var(--content-hover-bg, rgba(255,255,255,0.08));
}

/* 分享次按钮 */
.app-toolbar__btn--ghost {
  background: transparent;
  border-color: var(--border-color, rgba(255,255,255,0.10));
  color: var(--an-muted-foreground, #8e8e93);
}
.app-toolbar__btn--ghost:hover {
  background: var(--content-hover-bg, rgba(255,255,255,0.08));
  color: var(--text, #f5f5f7);
}

/* AA2.1: 顶栏 ☰ / ⚙ 图标按钮复用 ghost 底, 补紧凑方形对齐 (此前无专属样式) */
.app-toolbar__drawer-btn,
.app-toolbar__settings-btn {
  width: 30px;
  padding: 0;
  justify-content: center;
  font-size: 15px;
  line-height: 1;
}

.app-toolbar__spinner {
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: var(--an-foreground, #f5f5f7);
  border-radius: 50%;
  animation: app-spin 0.8s linear infinite;
}

@keyframes app-spin {
  to { transform: rotate(360deg); }
}

/* 2026-11-15：错误提示条 / 接管操作条 / toast 卡片的样式一并摘除 ——
   所有通知改由顶栏日志胶囊（最新一条）与日志页（全量）承担，见 AppTopShell。 */

/* 主内容区 */
.app-main {
  flex: 1;
  overflow: hidden;
  position: relative;
}

/* 空白工作流应用态引导 (用户 2026-09-13 多工作流; 全 token) */
.app-empty-wf {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--an-background, #f2f2f7);
}
.app-empty-wf__card {
  max-width: 420px;
  text-align: center;
  padding: 28px 32px;
  border: 1px solid var(--an-border);
  border-radius: 14px;
  background: var(--an-card, #18181a);
}
/* 「XX工作流暂无节点」标题里的 16px 用户嫌大 → 压到 caption 档 (当前 10px)。
   走 token 不写死 px: 设置面板「主题 → 字号 → 次级 caption」能继续调它 */
.app-empty-wf__title { font: var(--an-font-caption); font-weight: 600; color: var(--an-foreground, #f5f5f7); margin-bottom: 8px; }
.app-empty-wf__desc { margin: 0 0 16px; font: var(--an-font-body); line-height: 1.7; color: var(--an-muted-foreground, #8e8e93); }
.app-empty-wf__btn {
  height: 34px; padding: 0 18px;
  border: 1px solid var(--an-primary, #2d9089);
  border-radius: 9px;
  background: var(--an-primary, #2d9089);
  color: var(--an-primary-foreground, #fff);
  font: 500 var(--an-text-base, 12px)/1.4 var(--font-family-body);
  cursor: pointer;
  transition: opacity 0.15s ease;
}
.app-empty-wf__btn:hover { opacity: 0.9; }
/* 开机自动追主线横幅（一次性，顶部居中，不遮顶栏操作） */
.upd-banner {
  position: fixed; top: 40px; left: 50%; transform: translateX(-50%); z-index: 9990;
  display: flex; align-items: center; gap: 10px;
  padding: 8px 14px; border-radius: 10px;
  /* 这两格刻意写死：`--an-bg-elevated` / `--an-text` 全仓没有定义处，浏览器永远落在 fallback 上，
     写成 var() 只是给 R16 记一笔悬空消费（明暗两套皮肤下这条横幅都保持深色，本来就不跟皮肤走）。 */
  background: #2b2b30; color: #e8e8ea;
  border: 1px solid --an-border); box-shadow: 0 6px 24px rgba(0,0,0,.35);
  font-size: 13px; max-width: min(720px, 92vw);
}
.upd-banner__t { flex: 1 1 auto; }
.upd-banner__b {
  flex: 0 0 auto; padding: 4px 12px; border-radius: 7px; cursor: pointer;
  border: 1px solid --an-border); background: transparent; color: inherit; font-size: 12px;
}
.upd-banner__b--go { background: --an-accent); border-color: transparent; color: #fff; }
.upd-banner__b:disabled { opacity: .55; cursor: default; }
.upd-banner__e { flex: 0 1 100%; color: var(--an-danger, #ff7a7a); font-size: 12px; }
</style>
