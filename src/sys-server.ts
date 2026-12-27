// @ts-nocheck
//；原 .mjs 迁移（纯 JS 零标注渐进类型化起点——类型检查随渐进补标注逐步开启）；OpenAziya 模拟后端（仅用于前端离线验证）；实现：POST /api/sessions/new + WebSocket /ws 事件流 + Desk/Channels/Knowledge/Agents REST 路由；模拟 OpenAziya 后端协议（响应形状与前端约定一致）
import { WebSocketServer } from 'ws'
import { loadComfySettings, persistComfySettings, type ComfySettingsDoc } from '../node-packages/comfy/core/comfy-settings.ts'
import { originAllowed, tokenFromRequest, tokenMatches } from '../node-packages/net/core/net-request-guard.ts'
import { isInsideRoot } from './core-path-guard.ts'
import { contentTypeByExt } from '../node-packages/net/core/net-content-type.ts'
import { createWsServer } from '../node-packages/net/core/net-ws-server.ts'
import { drain as drainPackageEvents } from './core-package-events.ts'
import { createEvoxDataApi } from './core-evox-data.ts'
import { MAX_MEMORY_ENTRIES, normalizeMemoryEntry, loadMemory, persistMemory, nextMemoryEntrySeq, setDeepDistillExecutor } from '../node-packages/memory/core/memory-file-store.ts'
import { setTaskPlanLlmExecutor } from '../node-packages/task/core/task-plan-actions.ts'
import { KB_LLM_MAX_TOKENS } from '../node-packages/kb/core/kb-llm-target.ts'
import { writeAtomic } from './core-atomic-write.ts'
// 五角色分工（2026-10-24 吸收收尾）：判据零 I/O 只住 lib/model-roles.ts
import { normalizeRoleMapping, resolveRoleModel } from '../node-packages/llm/core/llm-model-roles.ts'
// 开机回收临时件走**子进程**（见下面那条 setTimeout），所以这里不静态引 tmp-gc：它内部是同步的 execFileSync('git ls-files')，在这个进程里调一次就冻一次
import { spawn, execFile } from 'node:child_process'
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import pathMod from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLlmRuntime, clearContextLimitCache } from '../node-packages/llm/core/llm-runtime.ts'
// Agent 自主档案调整 —— 工具 handler 注册在本进程（agentConfigs 即存储真源）
import { registerSelfProfileHandler } from '../node-packages/agent/core/core-self-profile-tool.ts'
// （self 走 loadMemory/persistMemory；user 走 user-memory-store，同为各自真相源）
import { registerMemoryHandler, runMemoryAction, runUserMemoryAction } from '../node-packages/memory/core/memory-tool.ts'
import { loadUserMemory, persistUserMemory, normalizeUserMemoryEntry, normalizeMemoryContent, MAX_USER_MEMORY_ENTRIES } from '../node-packages/memory/core/core-user-memory-store.ts'
import { registerWorkflowRunHost } from './wf-workflow-tools.ts'
// 附件写口的二进制上行：上限判据、content-length 解析、收流状态机全住在 kb-assets；那一片叶里，这里只做接线 —— 与 avatar 那条分流同构，判据不在这里抄第二份
import { writeKbAsset, KB_MEDIA_MAX_BYTES, kbAssetCapOf, declaredContentLength, makeUploadCollector } from '../node-packages/kb/core/kb-assets.ts'
import { registerMediaRunHost } from '../node-packages/media/core/media-tools.ts'
import { listMediaWorkflows, runMediaWorkflow, type MediaRunDeps, type MediaPageDoc } from '../node-packages/comfy/core/comfy-media-run.ts'
// 路径闸（四级，2026-10-24 吸收）：fs 工具面的策略加载器在此注册 —— 读 settings/path-guard.json；（TTL 2s 缓存，低频小文档），未配置/读不到 = 返回 null = 工具面行为与今天逐字节一致
import { setPathGuardLoader } from './core-fs-common.ts'
import { settingsFile } from './core-runtime-data.ts'
// DSH 默认模型单一真相源：读 harness 的 cordis.patch.yml（官方升级跟着变），前端 LLM 节点不再写死模型名
import { readDshDefaultModel } from './core-dsh-default-model.ts'
// C1 Auto 选模档：model=Auto 时按可用性路由到一颗可运行模型（判据住 lib/llm-auto-model.ts）
import { pickAutoModel } from '../node-packages/llm/core/llm-auto-model.ts'
// P1-10 插件工具声明（已安装启用插件 → /api/agent/tools /api/agent/tool）
import { pluginToolDecls } from './core-plugin-tools.ts'
import { createMcpManager } from './core-mcp-manager.ts'
// 外部工具面 subagent 件（后端 job 化子代理，注册见 registerWorkflowRunHost 块后）
import { registerSubagentJobHost, resolvePresetAgent } from '../node-packages/agent/core/agent-subagent-job-tool.ts'
// 用户/助手定时提示（对 DSH schedule_*）CRUD 宿主注册；落点 schedules.json（runtime-data.ts）
import { registerScheduleHost } from '../node-packages/task/core/task-schedule-dsh-tools.ts'
import { listSchedules, getSchedule, createSchedule, updateSchedule, deleteSchedule } from '../node-packages/task/core/task-schedule-store.ts'
import { startScheduleTick } from '../node-packages/task/core/task-schedule-service.ts'
import { jobAppend, jobMark, drainJobNotices } from '../node-packages/task/core/task-jobs-registry.ts'
import { setJobNoticeSource } from '../node-packages/task/core/task-job-notice-bus.ts'
import { setInstructionSource } from '../node-packages/agent/core/core-instruction-bus.ts'
import { instructionsForSession } from './core-workspace-instructions-host.ts'
import { capabilities, getRunState, pagesUsingType, runNode, runWorkflow } from '../node-packages/task/core/task-run-surface.ts'
// 正向授权：专责清单的解析与裁决是纯函数（界面侧读同一份解析，不另立口径）
import { decideWorkflowAccess, parseOwnedWorkflows, type AccessRequest, type OwnedWorkflow } from './wf-workflow-ownership.ts'
// 后端执行器 glob 装配 —— 取代下方手写 NODE_EXEC 字典 (定义与执行器相距两千行靠字符串配对)
import { EXECUTOR_MAP, ALPHA_NODES } from '../node-packages/executor-loader.ts'
import { createShellServerContext, loadShellPackageServers } from './sys-shell-package-server.ts'
import { installShellCodeSpecExecutors, loadShellPackageCodeSpecs } from './sys-shell-code-specs.ts'
import { importAzpkg, uninstallPackage } from './sys-package-import.ts'
import { mergeDistributedBlueprints } from './blueprint-azpkg.ts'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'
import { ensurePackageDocs, describePackageDocs } from './sys-package-docs.ts'
import { seedDefaultLoopWorkflows } from './sys-seed-default-loop-workflows.ts'
// 规则本体先落地：装机器上 node-packages\ 里必须有 PACKAGE-CONTRACT.md，写包的人/Agent 才读得到规则；这一步幂等（内容一致不写盘），升级被 RMDir /r 清掉、用户手删，下次启动都补回来
const packageDocs = ensurePackageDocs()
if (packageDocs.created.length || packageDocs.updated.length || packageDocs.missing.length || packageDocs.error) {
  console.log(`[shell-packages] 规则文档 → ${packageDocs.targetRoot}：${describePackageDocs(packageDocs)}`)
}
// 契约登记 + 预设工作流物化 + 孤儿清理：三件事一次扫描，判定与装载同一份实现
const packageBootstrap = bootstrapNodePackages()
if (packageBootstrap.active.length || packageBootstrap.blocked.length) {
  const wf = packageBootstrap.workflows
  console.log(`[shell-packages] 契约：${packageBootstrap.active.length} 只通过、${packageBootstrap.blocked.length} 只阻断；预设工作流 +${wf.seeded.length} 新种、~${wf.refreshed.length} 更新、${wf.kept.length} 保留、-${wf.pruned.length} 清理；私有数据清理 ${packageBootstrap.prunedData.length} 格`)
  for (const blocked of packageBootstrap.blocked) {
    console.warn(`[shell-packages] 阻断 ${blocked.id}：${blocked.errors.slice(0, 3).join('；')}${blocked.errors.length > 3 ? ` 等 ${blocked.errors.length} 项` : ''}`)
  }
  if (packageBootstrap.error) console.warn(`[shell-packages] ${packageBootstrap.error}`)
}
// E03 三条默认循环工作流（内置节点：源 → 循环子图 → 合并）：只补缺的，用户删过不复活
const loopSeed = seedDefaultLoopWorkflows()
if (loopSeed.seeded.length || loopSeed.error) {
  console.log(`[shell-packages] 默认循环工作流 +${loopSeed.seeded.length} 新种（${loopSeed.seeded.join(', ') || '无'}）`)
  if (loopSeed.error) console.warn(`[shell-packages] 默认循环工作流播种失败：${loopSeed.error}`)
}
const shellServerHost = {
  capabilities,
  getRunState,
  runWorkflow: (page: string, opts?: Record<string, unknown>) => runWorkflow(page, opts || {}, {}),
  emitPackageEvent: (slug: string, event: string, payload: unknown, seq?: number) => {
    broadcastPackageEvent(slug, event, payload, seq)
  },  evoxData: createEvoxDataApi(),
}
const shellServerPackages = await loadShellPackageServers()
import { registerHdaDefinition } from './hda-definition-registry.ts'
for (const [type, defn] of Object.entries(shellServerPackages.hdaDefinitions)) registerHdaDefinition(type, defn)
for (const [type, executor] of Object.entries(shellServerPackages.executors)) {
  EXECUTOR_MAP[type] = (_node: unknown, inputs: Record<string, unknown>, engineContext: { signal?: AbortSignal; log?: unknown; warn?: unknown; storage?: unknown } = {}) => {
    const context = createShellServerContext(shellServerPackages.executorRoots[type] || shellServerPackages.report.root, shellServerHost)
    if (engineContext.signal) context.signal = engineContext.signal
    const execCtx = {
      ...context,
      log: typeof engineContext.log === 'function' ? engineContext.log : context.log,
      warn: typeof engineContext.warn === 'function' ? engineContext.warn : context.log.warn,
      storage: typeof engineContext.storage === 'function'
        ? engineContext.storage
        : (key: string, ...args: unknown[]) => args.length ? context.store.write(key, args[0]) : context.store.read(key),
    }
    return executor(inputs, execCtx)
  }
}
if (shellServerPackages.report.loaded.length || shellServerPackages.report.failed.length) {
  console.log(`[shell-packages] 后端装载 ${shellServerPackages.report.loaded.length} 只、失败 ${shellServerPackages.report.failed.length} 只、旧契约忽略 ${shellServerPackages.report.ignored.length} 只`)
  for (const failure of shellServerPackages.report.failed) console.warn(`[shell-packages] ${failure.slug}: ${failure.error}`)
}
// 包内 codeSpecs：定义随包持有、执行归壳原子内核；接入后后端预检与机器面同认这些类型
const shellCodeSpecs = await loadShellPackageCodeSpecs(shellServerPackages.report.root, shellServerPackages.report.loaded)
for (const failure of shellCodeSpecs.failed) console.warn(`[shell-packages] codeSpecs ${failure.slug}: ${failure.error}`)
if (Object.keys(shellCodeSpecs.codeSpecs).length) {
  installShellCodeSpecExecutors(shellCodeSpecs.codeSpecs)
  console.log(`[shell-packages] 已接入 ${Object.keys(shellCodeSpecs.codeSpecs).length} 个 codeSpec 执行器（壳原子内核）`)
}
// 群聊移植: 把冷路径执行器登记进引擎表 (见下方 NODE_EXEC 循环)
import { setNodeExecutor } from './node-executors.ts'
// 多 Agent 协作运行时（subagent 委派 + agentTeams 群聊编排）—— 替换群聊占位模板；群聊回复编排入口从「全量历史逐成员直调」改为 ticker.arrive 增量投递；成员应答生成统一走执行引擎节点图，本文件只取 createTickerGenerate 构造应答工厂
import { createTickerGenerate, pickExpertMember } from '../node-packages/bridge/core/core-scheduler.ts'
// 群聊压缩的裸 LLM 调用已入 agent 包；宿主只负责把它注入 ticker。
import { callLlmForGroupCompact } from '../node-packages/agent/core/core-group-compact-llm.ts'
import { buildMemorySummaryPrompt, parseMemorySummary, hasActionItem, channelMemoryTag } from '../node-packages/memory/core/memory-summary.ts'
import { dropChannelPhones, dropMemberPhones } from '../node-packages/net/core/net-phone-sessions.ts'
// 接管（takeover）：租约内核 + 与 scheduler 共用的唤醒口径
import { createTakeoverStore, unansweredNoteText } from '../node-packages/takeover/core/takeover.ts'
// 分流判据的唯一来源（模式注册表）：群聊这条分流点必须与单聊那条问同一个答案
import { takeoverShouldDivert } from '../node-packages/takeover/core/takeover-modes.ts'
import { orderMembersByMention, resolveWakeSet } from './core-context.ts'
// ticker 调度内核 —— bookmark 增量投递 + 滑窗合并 + guard limit 防失控
import { createChannelTicker, cursorOf } from './core-ticker.ts'
// 成功轮的"真干活"工具名抽取（判据只住 experience-core 一处）—— recordGroupSuccess 的 steps 来源
import { workToolsOf } from '../node-packages/experience/core/experience-core.ts'
// (swarm-tab MVP): 蜂群任务图状态层（复用 roster.ts 的 TeamRoster 模型）
import {
  addSwarmTask,
  setSwarmTaskDeps,
  advanceSwarmTask,
  claimSwarmTask,
  completeSwarmTask,
  SwarmStore,
  type TeamRoster,
} from '../node-packages/agent/core/agent-swarm.ts'
// 提取：工作流拓扑工具（纯函数）
import { topoSort, portOf } from './node-graph-topo.ts'
// 模型清单的**唯一取数口径**（三处前端下拉与本文件的画布下拉共读这一份实现）；它住在一个零依赖叶子模块里，不是住 lib/providers.ts —— 后者带 HTTP 客户端，不该被后端进程拖进来
import { providerModelsOf, normalizeProviderBaseUrl, providerScopeOf, isBuiltinLlamaProvider, explicitContextOf, parseTokenField } from '../node-packages/llm/core/llm-provider-models.ts'
// 第八步：每型「从哪些目录读」那一列的算法只在一处（GET 与 PUT 两个回包共读同一份判据）。
import { comfyDirPlan } from '../node-packages/comfy/core/comfy-dir-plan.ts'
// 摘要里那份「有密钥但不带值」的占位只有一处定义（本文件与 routes-desk 的守卫共读它）。
import { maskApiKey } from '../node-packages/net/core/net-api-credentials.ts'
// 纯展示工具（纯函数）
import { svgImage } from './core-svg.ts'
// (MS-5): ComfyUI 跨域代理 + 产物登记最小版（逻辑独立成模块可单测，本文件只接线）
import { forwardComfyProxy, comfyUpstreamBase, resolveComfyUpstream, clearComfyUpstreamCache, looksLikeComfy } from '../node-packages/comfy/core/comfy-proxy.ts'
// 界面上按 ▶ 那一路的本地引擎落点（判据一处 routes-comfy-engine.ts）
import { handleComfyEngineRoutes } from '../node-packages/routes/core/routes-comfy-engine.ts'
// 收尾：语音两型「模型住在哪」的落点判据（设置里那一列的第一条 = 下载落点，逐条查谁齐了用谁）。
import { setVoiceModelSettingsReader } from '../node-packages/voice/core/voice-model-dir.ts'
import { createComfyWsBridge } from '../node-packages/comfy/core/comfy-ws-proxy.ts'
import { saveAsset, readAsset, MAX_ASSET_BYTES } from './sys-assets-store.ts'
import { migrateUserHome } from './dev-migrate-user-home.ts'
import { normalizePrivateRoot } from './core-normalize-private-root.ts'
// 画布工作流落盘（每工作流一个文档 + 旧单包迁移），逻辑独立成模块可单测，本文件只接线
import { createPageWfStorage } from './wf-page-storage.ts'
import { persistWorkflowsTo, loadWorkflowsFrom, listWorkflowDocs, renameWorkflowDoc, deleteWorkflowDoc, readWorkflowDoc, applyWfDoc } from './wf-workflow-store.ts'
// 助手远程操控：params 直写盘后把页文档灌回内存桶（见 createPageWfStorage 下方注册处）
import { registerWfMemorySync } from './wf-memory-bridge.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
import { handleWorkflowMetaRoutes, handleNodeCrudRoutes } from '../node-packages/routes/core/routes-workflow.ts'
// 第一步：节点包外置根的读面（只列目录/发文件，不装不卸）
import { handleNodePackageRoutes } from '../node-packages/routes/core/routes-node-packages.ts'
import { handleSessionRoutes } from '../node-packages/routes/core/routes-sessions.ts'
import { handleSkillRoutes } from '../node-packages/routes/core/routes-skills.ts'
import { handleExperienceRoutes } from '../node-packages/routes/core/routes-experience.ts'
import { handleVerifyRoutes } from '../node-packages/routes/core/routes-verify.ts'
import { handleAgentStateRoutes } from '../node-packages/routes/core/routes-agent-state.ts'
import { handleVoiceRoutes } from '../node-packages/routes/core/routes-voice.ts'
import { handleEnvRoutes } from '../node-packages/routes/core/routes-env.ts'
// 五域内存态统一落盘层（data/memory-state/<domain>.json，盘上=真相源）
import { loadOrSeedState, persistState, cleanTmpRemnants, docBackedIndex } from '../node-packages/memory/core/memory-state-store.ts'
import { installJobPersistence } from '../node-packages/task/core/task-job-persistence.ts'
import { createKbLlmTargetService } from '../node-packages/kb/core/kb-llm-target-service.ts'
import { handleAgentRoutes, wakeTakeoverWaiters } from '../node-packages/routes/core/routes-agents.ts'
import { runDailySweep } from '../node-packages/memory/core/memory-governance.ts'
import { createMemoryBackup } from '../node-packages/memory/core/memory-backup.ts'
import { handleLlmRoutes } from '../node-packages/routes/core/routes-llm.ts'
// 它与任务台共用同一道「持有未过期接管约」判据（见下方 handleTaskRoutes 处的 leaseHeld）。
import { setAgentRoots } from '../node-packages/agent/core/agent-state-root.ts'
// 会话状态三台引擎（目标 / 清单 / 计划）的落点注册。它们不能自己 import runtime-data：那条静态 import 会把 node:url 拖进前端打包图并把 build 弄崩（判据与理由见；`runtime/agent/agent-state-root.ts` 头注）。Node 这一侧是它们唯一的真主人，就在这里一次注册
setAgentRoots({ privateRoot: PRIVATE_ROOT, dataRoot: DATA_ROOT })
// 后台任务的「收尾推送」取口：同一族形状 —— 那本账在 jobs-registry（它用 Buffer，是 Node 侧模块）；而循环要在**开跑之前**问一次「有没有刚结束的后台件」。浏览器那一腿走 /api/agent/loop 的；`job_notices`，本进程登记的这一只口让 Node 那一腿（群聊、任务台、MCP）不必绕一次 HTTP
setJobNoticeSource((sessionId) => drainJobNotices(sessionId))
// 工作区指令的取口（AGENTS.md / CLAUDE.md 那一族）：读盘与基线在 workspace-instructions-host；浏览器那一腿不登记这一只口 —— 它走 /api/agent/loop 的 `instructions` 动作问同一份判据
setInstructionSource((sessionId, cwd, touched) => instructionsForSession(sessionId, cwd, touched))
import { recordExperience } from '../node-packages/experience/core/experience-store.ts'
import { recordGeneSamples } from '../node-packages/experience/core/experience-gene-stats-store.ts'
// 自进化环的循环状态机（状态文档 data/memory-state/evolution-state.json）+；胶囊复用事件落盘（客户端的 HTTP 上报口在 routes-experience，群聊侧在本文件直写）
import { createEvolutionRunner } from '../node-packages/experience/core/experience-evolution-state.ts'
import { recordCapsuleRouting } from '../node-packages/experience/core/experience-capsule-routing-store.ts'
// 人格漂移态（每 agent 三轴随应答结果微调；落盘 per-agent personality-state.json）
import { driftPersonality, readPersonality } from '../node-packages/memory/core/memory-personality-store.ts'
import { buildPersonalityDriftSection } from '../node-packages/memory/core/memory-personality-state-core.ts'
import { handleProviderProbeRoutes, handleMirrorRoutes, handleProvidersWiringRoutes, handleOauthPluginRoutes } from '../node-packages/routes/core/routes-settings.ts'
import { handleHdaParmRoutes } from '../node-packages/routes/core/routes-hda-parm.ts'
// 小说域（MS-12 nv.*）落盘路由 /api/novels*（一书一家，data/novels/）
import { handlePanelRoutes } from '../node-packages/routes/core/routes-panel.ts'
// 合并修复（2026-10-09）：-X theirs 在 import 块这个冲突 hunk 上取了主线版，把 dev 侧三根；接线 import 冲掉而 L943/L2270 的调用点幸存 —— 补回，形状照 531cfe71 原版
import { handleShellBrowserRoutes } from '../node-packages/routes/core/routes-shell-browser.ts'
import { askWebModel, webModelRegistration, webModelPlatformOfAgentId } from '../node-packages/net/core/net-web-model-bridge.ts'
import { generateWebModelReply as buildWebModelMemberReply } from '../node-packages/net/core/net-web-model-member.ts'
import { BROWSER_SELFTEST_LAB_HTML } from '../node-packages/net/core/net-browser-selftest-lab.ts'
// 多 Agent 中枢路由：registry + CDP 探测/投递已整体外移 routes-agent-hub.ts（行为零改动搬运）；影刀化期 4·调度：server 启动链挂载 cron ticker（运行器由 run-surface 的 runWorkflow 注入，避免环）
import { startScheduler } from '../node-packages/automation/core/automation-scheduler.ts'
// 社交平台：微信/飞书适配器的唯一启动口（收消息写收件箱，回流画布仍走同一条 runWorkflow）
import { startBridgeAdapters } from '../node-packages/bridge/core/bridge-senders.ts'
// WQ 因子研究域（挖掘会话引擎 /api/wq/digging，节点包 wq-blueprint 消费）；WQ 因子研究域·后端可编程执行端点（/api/wq/run 等，MCP 工具转发目标）；机器调用面通用端点（/api/run/*，§2.7 落点；MCP 通用 server 的转发目标）
import { handleRunRoutes } from '../node-packages/routes/core/routes-run.ts'
// 开发环境（对齐 TraeCode）：运行时扫描 / 单路径探测（设置·开发环境区块的数据口）
import { loadChannelsFrom, createChannelFlusher } from '../node-packages/bridge/core/bridge-channels-store.ts'
import { loadKbDocs, writeKbDoc, removeKbDoc, safeKbFilename } from '../node-packages/kb/core/kb-knowledge-store.ts'
// kb_search / kb_read 两件 Agent 工具的取数实现 + 跨助手只读引用白名单
import { registerKbToolHost } from '../node-packages/kb/core/kb-tool.ts'
// 接管能力补齐：页面动作面 + 应用数据读写面（宿主注册见 registerWorkflowRunHost 块后）
import { registerPageCommandHost } from '../node-packages/agent/core/core-page-tools.ts'
import { registerAppBridgeHost } from '../node-packages/agent/core/core-app-tools.ts'
import { ShellAutomationBridge } from './shell-automation-bridge.ts'
import { handleShellAutomationRoutes } from './shell-automation-http.ts'
import { SHELL_AUTOMATION_VERSION } from './shell-automation-contract.ts'
import { SHELL_AGENT_ACCESS_SETTING_KEY, isAgentEntryPath, isShellAgentAccessOn } from './shell-agent-access-shared.ts'
import { loadUserSettings } from './core-settings-store.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'

declare const __APP_VERSION__: string
/* 壳版本：打包时 esbuild define 注入；dev 直跑（tsx）没有 define 就回读仓库 package.json */
const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : (() => { try { return String(JSON.parse(fs.readFileSync(pathMod.resolve(pathMod.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version || '') } catch { return '' } })()
import { registerDataStoreHost } from '../node-packages/agent/core/core-store-tools.ts'
import { registerTaskBoardHost } from '../node-packages/task/core/task-tools.ts'
import { registerTeamTaskStoreHost } from '../node-packages/agent/core/agent-team-task-tools.ts'
import {
  consumeTeamInbox,
  createTeamTask,
  getTeamTask,
  getTeamMode,
  listTeamTasks,
  readTeamInbox,
  sendTeamMessage,
  setTeamMode,
  updateTeamTask,
} from './core-shared-team-store.ts'
import { buildBoardView } from '../node-packages/routes/core/routes-tasks.ts'
import { syncLedgerAndBoard, editBoardCard, editBoardVision, moveBoardCard, undoBoardMove } from '../node-packages/task/core/task-board-store.ts'
import { DEFAULT_TASK_PATHS } from '../node-packages/task/core/task-store.ts'
import { nowStamp } from './core-time-stamp.ts'
// 助手自述四格的字数上限（界面 / 自助工具 / 这里三方共读同一份）
import { AGENT_LIMITED_FIELDS, checkAgentText } from '../node-packages/agent/core/agent-profile-limits.ts'
import { readKbVisibleDoc, runKbToolSearch } from '../node-packages/kb/core/kb-knowledge-runtime.ts'
import { kbSharesFile, loadKbShares, shareGrantsFor } from '../node-packages/kb/core/kb-shares.ts'
// (数据本地化 Phase G): 技能落盘 —— 每技能 <私有根>/skills/<名>/SKILL.md + 启停/删除名单
import { loadSkillsFrom, writeSkillState } from '../node-packages/skill/core/skill-store.ts'
import { appendUiLog, truncateUiLog, uiLogFileOf } from './ui-log.ts'
// (数据本地化 F): 助手信息目录化落盘 —— 每助手 data/agents/<id>/{agent,config}.json；S3 (V4): 再加整档案导出包 / 导入落盘（buildAgentBundle / applyAgentBundle）；S4 (V5): 再加双文档孤儿键归一（normalizeAgentDoc / normalizeAgentConfig）
import {
  scanAgentHomes,
  writeAgentById,
  removeAgentDoc,
  sortAgentsByOrder,
  migrateLegacyAgentBundles,
  buildAgentBundle,
  applyAgentBundle,
  normalizeAgentConfig,
  readJsonDoc,
  describeJsonDoc,
} from '../node-packages/agent/core/agent-store.ts'
// 续: 新建助手英文名派生（显式 englishName 字段 > 显示名 ASCII 段；恒过目录名白名单）
import { deriveAgentId, englishNameOfAgentDoc } from '../node-packages/agent/core/agent-id.ts'
// 续: 出厂星名 id → 档案英文名的一次性 rekey（目录=id=英文名，含全部引用面改写）；+ ensureEnglishNames：只补 englishName 字段、不动键（覆盖全部助手）
import { rekeySeedAgents, ensureEnglishNames } from '../node-packages/agent/core/agent-rename.ts'
// (MS-5): Krea2 397 样式只读端（GPL 边界 = 运行期直读配置的本地 ComfyUI 目录，不入库）
import { readKrea2Styles } from './core-krea2-styles.ts'
// (MS-5 M3): ComfyUI 本机模型库只读枚举（fs 全收 mock 侧；渲染进程零枚举）
import { scanComfyModels, resolveComfyRoot, defaultComfyRoot, filesForType, splitLlmFiles, COMFY_MODEL_TYPES } from '../node-packages/comfy/core/comfy-models.ts'
// 我们自拉自持的本地 GGUF 运行时（server.ts 是 @ts-nocheck，漏 import 不会在类型检查里喊；只会在第一次 POST /api/llama/serve 时炸成 ReferenceError —— 这一行就是为了让它别走到那一步）
import { LLAMA_DEFAULT_PORT, llamaBaseUrl } from '../node-packages/llm/core/llm-llama-runtime.ts'
// B 路线（2026-10-26）：内置 llama.cpp 加载器（进程内 + IPC，零端口）。决策层住 llama-inproc.ts；worker 是纯执行者；聊天主路径优先走它，不可用/带工具时原样落回下面的 llama-server 旧路
import { LlamaInproc } from '../node-packages/llm/core/llm-llama-inproc.ts'
// 显存估算的唯一尺子（KV/权重一行多少字节）也住在协议叶子；载入失败时按它给「最多能载多少」
import { DEFAULT_KV_BYTES_PER_TOKEN } from '../node-packages/llm/core/llm-llama-inproc-protocol.ts'
import { kvBytesPerTokenOfFile, ggufContextLengthOfFile, planLocalContext } from '../node-packages/llm/core/llm-gguf-meta.ts'
// 显存协调器：外部 llama-server 强制卸载（捕获 argv）+ 我方跑完恢复；Ollama 走 keep_alive=0
import { evictExternalLlamaServers, unloadOllamaModels, restoreEvicted, type EvictedServer } from '../node-packages/llm/core/llm-vram-guard.ts'
// 我们自己的模型目录（「模型在哪」不再绑死 ComfyUI 安装根；三层来源见 model-store.ts 文件头）
import { scanModelsAvailable, resolveModelFile, resolveLlamaGguf, llamaGgufCatalog, llamaNameMatchesModelFile, foldServedModelId, listStoreContents, adoptIntoStore, adoptMany, ourModelsRoot, extraModelRoots, modelRootsOf, dirListOf, gpuTotalBytes } from '../node-packages/llm/core/llm-model-store.ts'
import { scanComfyInputs } from '../node-packages/comfy/core/comfy-inputs.ts'
// 视频工作流输入/输出文档目录（data/media/inputs|outputs，路径可在设置调整）；补临时文件目录（<隐私根>/temp，用户四条裁定之 1；collectOutputVideo 经它暂存）
import {
  resolveVideoInputDir,
  resolveVideoOutputDir,
  resolveVideoTempDir,
  listMediaDocs,
  saveInputDoc,
  copyIntoComfyInput,
  collectOutputVideo,
  mediaContentType,
  sanitizeMediaName,
} from '../node-packages/media/core/media-videoio.ts'
// krea2 节点族 ComfyUI 依赖自检（声明在节点包内 comfy-deps.ts；本模块只校验 + 合成人话文案）
import { depsCheckerOf } from '../node-packages/comfy/core/comfy-deps-check.ts'
// ComfyUI 生命周期（探测→拉起→就绪→停止；归属铁律=只杀自己拉起的）
import { comfyStatus, startComfy, stopComfy, adoptOrCleanStaleRecord, registerComfyExitCleanup, recordedComfyUpstream } from '../node-packages/comfy/core/comfy-runtime.ts'
// 侧车登记账孤儿回收（kill 复用 comfy-runtime.killTree，不建第二份执行序）
import { recoverSidecars, type SidecarRecord } from './core-sidecar-supervisor.ts'
import { killTree, pidCommandLine } from '../node-packages/comfy/core/comfy-runtime.ts'
// 代理层自动拉起分流（纯逻辑，可注入单测）
import { proxyWithAutostart } from '../node-packages/comfy/core/comfy-autostart.ts'
import { llamaIdleSeconds, LLAMA_IDLE_DEFAULT_MINUTES, LLAMA_IDLE_MIN_MINUTES, LLAMA_IDLE_MAX_MINUTES } from '../node-packages/llm/core/llm-llama-idle-policy.ts'
// 运行期数据根布局唯一真相源（data/ 分层契约 + 越权安全解析 + 媒体 MIME）
import {
  DATA_ROOT,
  MEDIA_ROOT,
  mediaAbsOf,
  MEDIA_URL_PREFIX,
  // ↓ 落点常量（宪法 §4：data/ 路径只在 runtime-data.ts 定义，本文件不再写字面量）
  AGENT_HOME_ROOT,
  GLOBAL_KB_ROOT,
  GLOBAL_SKILL_ROOT,
  MEMORY_STATE_ROOT,
  SIDECARS_FILE,
  CHANNELS_ROOT,
  SESSIONS_ROOT,
  ASSETS_ROOT,
  SUBGRAPHS_FILE,
  PROVIDERS_FILE,
  COMFY_SETTINGS_FILE,
  DEFAULT_MODEL_FILE,
  USER_PROFILE_FILE,
  USER_HOME_SLUG,
  USER_SETTINGS_FILE,
  WF_VERSIONS_FILE,
  CUSTOM_TEMPLATES_FILE,
  WF_TABS_FILE,
  UI_STATE_FILE,
  SKILL_STATE_FILE,
  ensureAgentHome,
  ensureDir,
  mediaDir,
  resolveUnder,
  contentTypeFor,
  extForContentType,
  hash8,
  mediaUrlPath,
  isMediaUrlPath,
  memoryKeyToPath,
  PRIVATE_ROOT,
  NODE_PACKAGES_ROOT,
  ROOTS_META,
} from './core-runtime-data.ts'
// 凭据信封：providers.json / global-models.json 的 api_key 落盘一律 AES-256-GCM 信封（见 credential-envelope.ts 头注）
import { sealSecret, openSecret, loadOrCreateMasterKey } from '../node-packages/takeover/core/takeover-credential-envelope.ts'
// 端口优先级: 命令行 --port=N > 环境变量 MOCK_PORT > 默认 8201 (便于测试指定端口)；LocalEngine 副本（2026-11-20）：缺省端口从 8787 改为 8101 —— 8787 是原版实例的监听位；8788 则被 Windows 系统服务（svchost，LAN 侧）占用，也不干净；LocalEngine 专属端口段：前端 8100（vite 单入口），后端 8101（本 mock），与原版彻底隔离；应用壳（2026-11-27）：缺省从 8101 改为 8201 —— 8101 是 LocalEngine 母项目的后端位；壳与其并行运行时不得 adopt 母项目那台活后端（读写会落到别人那根数据上）；应用壳（2026-11-29）：dev 前端也搬离母项目段 —— vite 8100 → **33366**（8100/8101 整段归 D:\NInfer）；判身份别看端口号，看 `/api/health`：`app:"aziya-shell"` 才是本壳，`openaziya-mock` 是母项目
const PORT =
  Number(process.env.MOCK_PORT) ||
  (() => {
    const m = process.argv.find((a) => a.startsWith('--port='));
    return m ? Number(m.split('=')[1]) : 8201;
  })()

/* 后端**自己**的 REST 基址注入（2026-09-28 实测后补，隔离实例实测子代理时抓出来的）；病症：进程内起图的两条路（群聊成员应答 `scheduler.ts` 的 executeGraph、工具面子代理 job；`registerSubagentJobHost` 里的 executeGraph）都没传 `opts.backendUrl`，于是；`call-llm.ts` 的 `(ctx && ctx.backendUrl) || getHttpBase()` 恒回落 `DEFAULT_HTTP_BASE`；= `http://127.0.0.1:8787`。也就是说：**一台跑在 8898 的"验证实例"，模型请求是打去；用户那台 8787 活实例的**。`AZIYA_DATA_ROOT` 隔离了数据盘，却没隔离网络面 ——；「验证离盘」这句话原本只做到了一半，另一半是拿用户的实例去跑我的测试；8787 不在时它表现为 `❌ LLM调用 执行失败 @unknown: fetch failed`（实测，job 0.2s 失败）；8787 在时则表现为"我的探针悄悄花了别人的额度"；修法走既有的注入通道而不是在每个调用点各传一遍：`config.ts` 的 `getHttpBase()`；第一优先读 `globalThis.__ICESY_CONFIG__.httpBase`（本来是给 Electron preload 用的）；后端把自己认下来即可，一处生效、所有进程内消费者同源。已有注入值时只补缺的键，不覆盖 */
{
  const selfBase = `http://127.0.0.1:${PORT}`
  const injected = (globalThis as Record<string, unknown>).__ICESY_CONFIG__ as Record<string, unknown> | undefined
  ;(globalThis as Record<string, unknown>).__ICESY_CONFIG__ = {
    ...(injected || {}),
    httpBase: (injected && injected.httpBase) || selfBase,
    wsUrl: (injected && injected.wsUrl) || `ws://127.0.0.1:${PORT}`,
  }
  console.log(`[mock] 进程内后端基址 = ${selfBase}（群聊应答与子代理 job 都打这里，不再回落默认 8787）`)
}

// ---------- 内存数据 ----------；(swarm-tab MVP): 蜂群任务图内存存储（per-scope TeamRoster）；（数据本地化收尾）：蜂群任务卡（scope → TeamRoster）曾是纯内存、重启即丢 ——；落 data/memory-state/swarm-boards.json（盘上=真相源，五域同款惯例）；写口收口靠 SwarmStore.onChange（ensure/set 全覆盖，路由零改动）；序列化比对未变不写；（每条用户消息都会 ensure 一次，不能每条都真写盘）。水合：文档 entries 灌回 store
const swarmBoardsDoc = loadOrSeedState(MEMORY_STATE_ROOT, 'swarm-boards', {})
let lastSwarmSnapshot = ''

/* 上一轮本地引擎跑图的**逐帧轨迹**（只留最近一轮，不落盘）；屏幕没读数的时候，这里是唯一还能回答"它跑到哪一颗、报了什么"的地方；—— 2026-10-26 实测吃过亏：用户说"卡住"，而除了屏幕之外没有任何地方留下那一轮做过什么 */
let lastEngineRun: {
  startedAt: number
  endedAt: number | null
  nodes: number
  frames: Array<Record<string, unknown>>
} | null = null
function persistSwarmBoards() {
  const doc = swarmStore.snapshot()
  const json = JSON.stringify(doc)
  if (json === lastSwarmSnapshot) return
  lastSwarmSnapshot = json
  persistState(MEMORY_STATE_ROOT, 'swarm-boards', doc)
}
const swarmStore = new SwarmStore(persistSwarmBoards)
for (const [scope, roster] of Object.entries(swarmBoardsDoc)) swarmStore.set(scope, roster as TeamRoster)
lastSwarmSnapshot = JSON.stringify(swarmStore.snapshot())
const deskTree = {
  '': [
    { name: 'projects', isDir: true, mtime: '2026-07-20' },
    { name: 'README.md', isDir: false, size: 2048, mtime: '2026-07-25' },
    { name: 'todo.md', isDir: false, size: 512, mtime: '2026-07-26' },
  ],
  projects: [
    { name: 'web', isDir: true, mtime: '2026-07-21' },
    { name: 'PLAN.md', isDir: false, size: 3000, mtime: '2026-07-22' },
  ],
  'projects/web': [{ name: 'index.ts', isDir: false, size: 1500, mtime: '2026-07-24' }],
}
const jianMap = {
  '': '# 根目录便签\n- 整理需求\n- 周会纪要存档',
  projects: '- 推进 web 重写（Vue 3）\n- 联调原版 server',
}
const fileBodies = {
  'README.md': '# OpenAziya (Vue 实现)\n\n以 Vue 3 + Vite + Pinia 实现的可扩展节点编辑器框架。\n\n- 聊天 / 书桌 / 频道 / 知识库\n- 前端独立运行，可接模拟后端',
  'todo.md': '- [ ] 引导向导\n- [ ] i18n 多语言\n- [ ] 媒体查看器',
  'PLAN.md': '## 计划\n1. P0 地基\n2. P1 Desk + 多 Agent\n3. P2 核心聊天打磨\n4. P3 国际化',
  'index.ts': "export function main() {\n  console.log('hello openaziya')\n}\n",
}

// c: 助手档案持久化（原为内存数组 —— 后端重启/回收即全丢，用户实测"昨晚有今天没"）；(数据本地化 F): 升格为**目录化** —— 每助手一个家 `data/agents/<id>/`；（agent.json 元数据 + config.json 详细配置），与 knowledge/skills/memory 同住；旧 `data/agents.json` + `data/agent-configs.json` 两个扁平整包首启自动拆分迁移；（整包改名 *.migrated 备份），启动语义对齐 workflow/knowledge-store：目录有文档 → 文档为真相源（删除不复活）；无文档 → legacy → 种子；路径常量已收口 runtime-data.ts：AGENT_HOME_ROOT（宪法 §4）
/* 写单个助手两份文档（元数据 + 当前内存配置）；返回 null = 落盘成功；返回字符串 = **没落盘**的原因（调用方必须转达，不得回 ok）；（2026-09-27）：坏档会被 `writeAgentDoc` 硬拒 —— 但拒了却回 `{ok:true}` 就是；把「档案灭失」换成「假成功」（§1.6 两种都不许）。所以这里只吞异常不吞事实：打日志（按助手去重，因为多次保存会反复撞）+ 把原因交给调用方 */
const persistRefused = new Set<string>()
function persistAgentHome(id: string): string | null {
  const meta = agents.find((a) => a.id === id)
  if (!meta) return `助手 ${id} 不在名册，未落盘`
  try {
    writeAgentById(id, meta, agentConfigs[id] || {}, AGENT_HOME_ROOT)
    persistRefused.delete(id) // 用户修好档案后，下次失败要能再喊一声
    return null
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (!persistRefused.has(id)) {
      persistRefused.add(id)
      console.error('[mock] 助手落盘被拒（档案在盘上原样保留，未被空配置覆盖）:', id, msg)
    }
    return msg
  }
}
/** 全量逐助手刷（set-primary / 排序这类横跨多员的变更用）；返回失败清单 */
function persistAgents(): string[] {
  const errs: string[] = []
  for (const a of agents) {
    const e = persistAgentHome(String(a.id))
    if (e) errs.push(`${a.id}: ${e}`)
  }
  return errs
}
// 非名单助手一律 404 —— 旧实现 identity/ishiki/pinned 先 `agentConfigs[id] = {}`
function agentMetaOr404(id: string, res: any): any | null {
  const base = agents.find((a) => a.id === id)
  if (!base) { send(res, 404, { error: 'agent not found' }); return null }
  return base
}
/* S4（V5）：启动扫描的归一清单打到日志（不静默改用户数据）；`scanAgentHomes` 会在读到顶层孤儿键时就地清掉并回写磁盘，这里把「改了谁、改了什么」报出来 */
function logConfigNormalize(report: Record<string, string[]> | undefined) {
  const ids = Object.keys(report || {})
  if (!ids.length) return
  console.log('[mock] S4 助手配置归一（顶层孤儿键）:', ids.map((id) => `${id}{${report![id].join(', ')}}`).join(' | '))
}
/* （2026-09-27）：解析不了的档案必须开机就点名。以前这些文件被 `readJson` 的；`catch 就 return null` 判成「这位助手还没配过」，随后任何一次档案保存用 `|| {}` 覆盖上去 = 档案灭失；（种子助手的 config.json 在 git 里还有救，新建助手与 sessions/memory 没得恢复）。现在坏档不进归一化、写侧硬拒；这里只负责把「谁的哪份文件坏了、还在盘上」大声说出来，用户照着修逗号就能原样救回 */
function logCorruptAgentDocs(list: { id: string; file: string; path: string; error: string; bytes: number; kind: string }[] | undefined) {
  const arr = list || []
  if (!arr.length) return
  console.error(
    `[mock] ⚠ ${arr.length} 份助手档案读不动，已停写该助手（内容原样保留在盘上，未被空配置覆盖）：`,
    arr.map((c) => `${c.id}/${c.file}〔${c.kind === 'unreadable' ? '读取失败' : `${c.bytes} 字节`}：${c.error}〕`).join('\n  - '),
  )
  console.error('[mock]   修法：用编辑器把该文件改成合法 JSON（例如补缺的逗号/引号）后重启后端；改回前保存动作会被拒绝。')
}
function loadAgentsBoot(): { agents: any[]; configs: Record<string, any> } {
  // 「我的」那一格先收进 `agents/me/`（只补不搬），再扫名册。名册按「没有 `agent.json` 就跳过」认目录；⇒ 这一格不会长出一枚假助手（锁 `user-home-shape.test.ts` 钉着这条）
  const um = migrateUserHome()
  if (um.profile || um.avatars.length || um.moved.length) console.log(`[mock] 设置·我的 已收进 agents/me/（profile ${um.profile ? '复制' : '未动'}、头像 ${um.avatars.length} 枚、记忆与经验 ${um.moved.length} 件，老落点原样留着）${um.note !== 'none' ? `〔${um.note}〕` : ''}`)
  // 根上那些散文件收进 settings/ 与 agents/me/legacy/（必须跑在上面那一步**之后** ——；那几枚旧落点是 migrate-user-home 的源，先搬走就等于把没迁完的数据藏起来）
  const rn = normalizePrivateRoot()
  if (rn.moved.length || rn.archived.length) console.log(`[mock] 工作区根目录整理：换格子 ${rn.moved.length} 枚${rn.archived.length ? `、目标已有故挪进 backup/ 留档 ${rn.archived.length} 枚` : ''}（一个文件都没删）`)
  if (rn.unknown.length) console.warn(`[mock] ⚠ 工作区根上还留着 ${rn.unknown.length} 枚名单外的文件，只点名不代改：${rn.unknown.join(', ')}`)
  let scanned = scanAgentHomes(AGENT_HOME_ROOT)
  logConfigNormalize(scanned.normalized)
  if (!scanned.agents.length) {
    const migrated = migrateLegacyAgentBundles(DATA_ROOT, AGENT_HOME_ROOT)
    if (migrated && migrated.agents.length) scanned = migrated
  }
  // 续（用户「文件夹以它的英文名命名」）：出厂星名 id → 档案英文名 rekey；位置是硬要求 —— 必须跑在 scan 之后、其他内存态（群聊 channels / 助手配置）水合之前：本进程后续所有读盘都吃新键，运行期不会留下「内存 athena / 盘上 aziya」两张皮；也不会被 2s 定时刷盘把旧目录写回来。幂等（换过键后第二次跑 plans 为空），只认种子名单
  const rekeyed = rekeySeedAgents({ agentsRoot: AGENT_HOME_ROOT, dataRoot: DATA_ROOT })
  if (rekeyed.movedDirs.length) {
    console.log(
      '[mock] 助手 id rekey:',
      rekeyed.plans.map((p) => `${p.from}→${p.to}`).join(' '),
      '| 媒体目录:', rekeyed.movedMediaDirs.join(' '),
      '| 改写文件:', rekeyed.rewrittenFiles.join(','),
      '| 跳过:', rekeyed.skipped.map((s) => `${s.from}:${s.why}`).join(',') || '无',
    )
    scanned = scanAgentHomes(AGENT_HOME_ROOT)
    logConfigNormalize(scanned.normalized)
  }
  // 换键之后（或本来就无需换键）：给缺 englishName 字段的助手补盖章 = 文件夹名（用户「配置文件里要有英文名」）；必须在 scan 之后跑：scanned.agents 即内存态，字段补齐后界面与 GET /api/agents 立即一致
  const stamped = ensureEnglishNames(AGENT_HOME_ROOT)
  if (stamped.length) {
    console.log('[mock] 助手英文名补档 englishName:', stamped.join(' '))
    scanned = scanAgentHomes(AGENT_HOME_ROOT)
    logConfigNormalize(scanned.normalized)
  }
  logCorruptAgentDocs(scanned.corrupt)
  // 守护（11-18 数据迁移抹盘事故根治）：助手全没了会静默 seed 空清单 → 用户以为没助手；大声报警 + 给一键恢复路；绝不静默
  if (!scanned.agents.length) {
    const homeExists = fs.existsSync(AGENT_HOME_ROOT)
    const snapRoot = pathMod.join(PRIVATE_ROOT, 'backups', 'assets')
    const snaps = fs.existsSync(snapRoot)
      ? fs.readdirSync(snapRoot).filter((f) => f.startsWith('assets-')).sort((a, b) => b.localeCompare(a))
      : []
    const snapDir = snaps.length ? pathMod.join(snapRoot, snaps[0]) : ''
    console.warn(
      '[mock] ⚠ 助手数为 0 ' +
        (homeExists ? '（agent home 存在但无助手）' : '（agent home 目录整个缺失）') +
        '。' +
        (snapDir
          ? `可从 数字资产快照 一键恢复：node src/sys-assets-snapshot.ts --restore=${snapDir} --write` +
            '（dry-run 先去 --restore=' + snapDir + ' 不加 --write 看一眼）'
          : '未找到 backups/assets/ 数字资产快照。') +
        ' 助手曾住 agents/，被数据迁移抹掉是历史事故（11-15 快照全在）。'
    )
  }
  if (scanned.agents.length) return scanned
  const seeded = { agents: seedAgents(), configs: seedAgentConfigs() }
  // 首启（无档无 legacy）：种子立即落盘 → 之后「删除即真相」，重启不复活
  for (const a of seeded.agents) writeAgentById(a.id, a, seeded.configs[a.id] || {}, AGENT_HOME_ROOT)
  return seeded
}
function seedAgents(): any[] {
  // aziya 空壳裁定: 不内置任何出厂助手, 返回空清单 (删除即真相, 永不复活)。
  return []
  // `return []` 之后那段**永不执行**的旧种子数组已删（四助手带 chatModel 'gpt-4o'/'claude'；挂在文件里，正是「注释与代码不符 + 演示名长得像还活着」的那类形状 —— 本卡要治的病）
}
const agentsBoot = loadAgentsBoot()
// 名册序 = 各助手 agent.json 的 order（设置页卡片堆拖拽写入）；无 order 者按扫描序落尾
let agents = sortAgentsByOrder(agentsBoot.agents)
const agentConfigsFromBoot = agentsBoot.configs

// 助理**详细配置**（identity/ishiki/style/pins/记忆/技能/知识库/工具）持久化 ——；落盘位点 = `data/agents/<id>/config.json`（见上 agentsBoot）；前端只传 agent:{name} 就会把 agent.style / agent.chatModel 等嵌套字段整块抹掉
function isPlainObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function deepMerge(base: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...base }
  for (const [k, v] of Object.entries(patch || {})) {
    out[k] = isPlainObj(v) && isPlainObj(base?.[k]) ? deepMerge(base[k] as Record<string, any>, v) : v
  }
  return out
}
// ---------- 助手记忆文件存储 (/23 + platform-29 原子写) 拆至 mock/memory-file-store.ts ----------；---------- 供应商 / 模型（供 ProvidersTab 真实接线）----------；（内置 llama.cpp，判据单点在 lib/provider-models.providerScopeOf）；Ollama / LocalEngine / vLLM 这类；"填 base_url 走 OpenAI 协议"的引擎**算在线**，哪怕地址在 127.0.0.1；单一真相源不变：数据仍全部住 providersStore，scope 只是视图维度（M3-1 裁定：不建第二套本地供应商存储）；起这张表**只是模板表**：它不再在开机时灌进 providersStore。两个病因一起修的 ——；① 这 6 行对没配过任何一家密钥的人是演示清单；② 用户删它们时那条路本来就是断的；（`deletedProviderIds` 没传进 `handleBridgeDeskRoutes` ⇒ 点删除就抛异常变 500、`_deleted` 永不落盘；于是重启后被这张表原样灌回来 = 「删了又出现」）；表本身要留着：`llm-runtime.ts` 的 shape / `auth_type==='optional'` 兜底读它（第 1 项清单里的消费者）；而且「添加提供方 · 从模板」也要读它。手抄的演示模型名（原 `defaultModelsByApi` 13 项）已整块删除：清单只来自 settings/providers.json（真配置）、「拉取模型」（真端点）与用户手加的 custom_models
const providerPresets = {
  openai: { display_name: 'OpenAI', base_url: 'https://api.openai.com/v1', api: 'openai', auth_type: 'api-key', supports_oauth: false, type: 'api-key', scope: 'online' },
  anthropic: { display_name: 'Anthropic', base_url: 'https://api.anthropic.com/v1', api: 'anthropic', auth_type: 'api-key', supports_oauth: false, type: 'api-key', scope: 'online' },
  google: { display_name: 'Google Gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta', api: 'google', auth_type: 'api-key', supports_oauth: false, type: 'api-key', scope: 'online' },
  deepseek: { display_name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', api: 'deepseek', auth_type: 'api-key', supports_oauth: false, type: 'api-key', scope: 'online' },
  qwen: { display_name: '通义千问', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', api: 'qwen', auth_type: 'api-key', supports_oauth: false, type: 'api-key', scope: 'online' },
  ollama: { display_name: 'Ollama', base_url: 'http://localhost:11434/v1', api: 'openai', auth_type: 'optional', supports_oauth: false, type: 'api-key', scope: 'online' },
}
/** 模板清单（给设置页「从模板添加」与 pill 用；只有接线字段，不含 api_key/models） */
function providerTemplates() {
  return Object.entries(providerPresets).map(([id, p]) => ({
    id, display_name: p.display_name, base_url: p.base_url, api: p.api, auth_type: p.auth_type, scope: p.scope,
  }))
}
// 运行时供应商态（id -> 配置）。null 表示删除。
const providersStore = {}
// 补: 删除态持久化 —— 预设供应商被用户删除后, 重启不应被 providerPresets 重新种回
const deletedProviderIds = new Set<string>()

// 凭据信封：主密钥一处生成，providers 与 global-models 两侧共用（判据一处 = §0 硬规则 2）。
const credentialKey = loadOrCreateMasterKey(pathMod.dirname(PROVIDERS_FILE))

// 供应商配置持久化（落盘 settings/providers.json，重启保留；预设为兜底）；api_key 落盘一律信封 —— 盘上不再有明文密钥（存量明文在下次落盘时自动升级）
function persistProviders() {
  bumpProvidersRevision()
  try {
    const dir = pathMod.dirname(PROVIDERS_FILE)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    const snapshot = {}
    for (const [id, p] of Object.entries(providersStore)) {
      snapshot[id] = {
        id: p.id, display_name: p.display_name, base_url: p.base_url, api: p.api,
        api_key: sealSecret(p.api_key || '', credentialKey), headers: p.headers || {}, models: p.models || [],
        custom_models: p.custom_models || [], type: p.type, auth_type: p.auth_type,
        supports_oauth: p.supports_oauth, can_delete: p.can_delete, custom: p.custom,
        scope: p.scope || 'online',
        enabled: p.enabled !== false, models_disabled: p.models_disabled || [],
      }
    }
    if (deletedProviderIds.size) snapshot._deleted = [...deletedProviderIds]
    fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(snapshot, null, 2))
  } catch (e) {
    console.error('[mock] 供应商配置落盘失败', e && e.message)
  }
}
function loadPersistedProviders() {
  try {
    if (!fs.existsSync(PROVIDERS_FILE)) return
    const raw = JSON.parse(fs.readFileSync(PROVIDERS_FILE, 'utf8')) || {}
    const deletedFromDisk = new Set(Array.isArray(raw._deleted) ? raw._deleted : [])
    for (const [id, saved] of Object.entries(raw)) {
      if (id === '_deleted') continue
      if (!providersStore[id]) {
        providersStore[id] = { id, display_name: id, base_url: '', api: id, api_key: '', headers: {}, models: [], type: 'api-key', auth_type: 'api-key', supports_oauth: false, can_delete: true, custom: true }
      }
      const cur = providersStore[id]
      // api_key 先过信封 —— 非信封值（存量明文）原样收（openSecret 回 null ⇒ 明文进内存能用；下次落盘自动升级成信封）；信封但解不开（密钥换了/密文被改）= 空串，绝不把乱码当密钥用（fail-closed）；⚠ null 分支必须显式回退原值：api_key 已从下方字段循环摘除，漏了这行 = 存量明文档的密钥在读档时静默丢失
      if (saved.api_key !== undefined) {
        const opened = openSecret(String(saved.api_key), credentialKey)
        cur.api_key = opened === null ? String(saved.api_key) : opened
      }
      for (const k of ['base_url', 'api', 'display_name', 'headers', 'models', 'custom_models', 'type', 'auth_type', 'supports_oauth', 'can_delete', 'custom', 'scope', 'enabled', 'models_disabled']) {
        if (saved[k] !== undefined) cur[k] = saved[k]
      }
    }
    // 应用持久化删除态: 剔除被用户删除(含预设)的供应商, 并同步运行时删除集合
    deletedProviderIds.clear()
    for (const id of deletedFromDisk) { delete providersStore[id]; deletedProviderIds.add(id) }
  } catch (e) {
    console.error('[mock] 供应商配置加载失败', e && e.message)
  }
}
loadPersistedProviders()

// (M3): ComfyUI 安装路径设置 —— 设置页「本地」区块唯一落盘（settings/comfy-settings.json）；解析优先级仍是 env COMFY_INSTALL_DIR > 本文件 installDir > Desktop 默认（mock/comfy-models.ts）；env 最优先 = 冒烟/多实例隔离操作杆（与 krea2-styles resolveStylesDir 同构口径）；扩字段：pythonPath（运行时覆盖，同 env COMFY_PYTHON 之下）/ keepRunning（aziya 退出后是否保留 ComfyUI）；收尾：把「读现值」这一件事递给语音那两型的落点判据（mock/voice-model-dir.ts）；「循环依赖」这条理由已经消失——`loadComfySettings` 搬到 comfy-settings.ts（叶子），语音那边；可以直接 import 它。这里的注入是**遗留的接缝**，不是必需的：留着它行为不变；要拆这条接缝得先确认；语音那一族没有第二个读设置的人（别把同一个事实接成两条口）；每次现读不缓存：设置页保存完，语音那一行下一轮轮询就该说真话（宁可读一次小 JSON，不报一个旧落点）
setVoiceModelSettingsReader(() => loadComfySettings())

/* 取 ComfyUI 上游 /object_info（经 comfy-proxy 转发，不直连 :8188）；可达性语义 = forwardComfyProxy 的 502 comfy_unreachable：不可达/非 200 一律 null；（依赖自检据此判定「上游口径不可得」，不假装知道）；只在用户显式请求 /api/comfy/deps 时调用（全量 object_info 体积大，不做常驻缓存） */

// providers 写并发防护 —— 单调 revision，前端写回带 expectedRevision，过期写被 409 拒绝（学 dsh settings seam）
let providersRevision = 1
function bumpProvidersRevision() { providersRevision++ }

// 通用模型目录发现（学 dsh advisory 语义：目录是建议性的，发现失败回退内置清单且绝不因此拒绝请求）；OpenAI 兼容端点: GET {base}/models（404 且 base 未含版本段时再试 {base}/v1/models）；Ollama 走原生 /api/tags；结果缓存 TTL 60s，错误也缓存（含 error 文案供前端诊断展示），避免每次 summary 都打端点
const discoveredCache = new Map() // id -> { models: {id,name}[], at: number, error: string|null }
const DISCOVER_TTL = 60000
async function discoverProviderModels(p) {
  const id = p && p.id
  const cached = discoveredCache.get(id)
  if (cached && Date.now() - cached.at < DISCOVER_TTL) return cached
  let out
  try {
    let models
    // 内置 llama.cpp：「拉取模型」= 扫描专属目录的盘上名册，自动填充 ——；不打 {base}/models（那只会回当前载入的一颗）。用户在设置里勾选/删行后；summary 层按勾选收敛（见 buildProviderSummary 的 llamacpp 分支）
    if (String(p.base_url || '').includes('/api/llama/p/')) {
      models = llamaProviderModels(p.models)
      if (!models.length) throw new Error('专属模型目录里没有 .gguf（设置 → 本地 → 内置 llama.cpp 模型目录）')
    } else if ((p.api === 'ollama' || /11434/.test(p.base_url || '')) && !p.base_url?.includes('/v1')) {
      const local = await llmRt.discoverOllamaModels()
      models = local
      if (!models.length) throw new Error('Ollama 未响应或无已安装模型')
    } else {
      const base = normalizeProviderBaseUrl(p.base_url)
      if (!base) throw new Error('未配置 Base URL')
      const headers = { ...(p.headers || {}) }
      if (p.api_key) headers.Authorization = 'Bearer ' + p.api_key
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 3500)
      let r
      try {
        r = await fetch(base + '/models', { headers, signal: ctrl.signal })
        if (!r.ok && !/\/v\d+$/.test(base)) r = await fetch(base + '/v1/models', { headers, signal: ctrl.signal })
      } finally {
        clearTimeout(t)
      }
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const j = await r.json()
      models = (j.data || j.models || [])
        .map((m) => (typeof m === 'string' ? { id: m, name: m } : { id: m && m.id, name: (m && m.name) || (m && m.id) }))
        .map((m) => {
          const id = foldServedModelId(String(m.id || ''))
          const nm = String(m.name || '')
          // 上游那份 name 只在「它不是另一串路径」时留着；否则跟折叠后的 id 走，别把路径摊进下拉
          return { ...m, id, name: nm && nm !== String(m.id) && !/[\\/]/.test(nm) ? nm : id }
        })
        .filter((m) => m.id)
      if (!models.length) throw new Error('端点未返回模型')
    }
    out = { models, at: Date.now(), error: null }
  } catch (e) {
    out = { models: [], at: Date.now(), error: (e && e.message) || '发现失败' }
  }
  discoveredCache.set(id, out)
  return out
}

// 一份文件两件事：`roles` = 五角色分工（2026-10-24 加法一格，判据 lib/model-roles.ts，**这一半在读**）；兜底链里那一顺位一起撤了。为什么代码还留着这两格：那是**人的数据**（盘上真有）；撤一个功能不等于删他存过的东西；写回时原样带上，他要恢复自己搬得回去
let defaultModel: { provider: string; model: string; roles?: Record<string, string> } = { provider: '', model: '', roles: {} }
try {
  if (fs.existsSync(DEFAULT_MODEL_FILE)) defaultModel = { ...defaultModel, ...JSON.parse(fs.readFileSync(DEFAULT_MODEL_FILE, 'utf8')) }
  defaultModel.roles = normalizeRoleMapping(defaultModel.roles)
} catch (e) {
  console.error('[mock] 模型偏好（五角色表）加载失败', e && (e as Error).message)
}
function persistDefaultModel() {
  try {
    const dir = pathMod.dirname(DEFAULT_MODEL_FILE)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(DEFAULT_MODEL_FILE, JSON.stringify(defaultModel, null, 2))
  } catch (e) {
    console.error('[mock] 默认模型落盘失败', e && e.message)
  }
}

/* 本地 llama.cpp 那三处（拉起 / 列名册 / 认领模型名）共用的扫描口径 —— 一份，不各写一遍；2026-10-26 用户裁定：内置 llama.cpp 是特殊型提供方，有**专属模型目录**（llamaModelsDirs；独立于 ComfyUI 的目录设置），排最前；专属目录没配时照旧走 ComfyUI 根（行为零变） */
function llamaScanOpts() {
  const cs = loadComfySettings()
  const rootRes = resolveComfyRoot(process.env, cs)
  const llmDirs = COMFY_MODEL_TYPES.find((t) => t.key === 'llm')?.dirs || ['LLM']
  const ownDirs = (Array.isArray((cs as { llamaModelsDirs?: unknown }).llamaModelsDirs) ? (cs as { llamaModelsDirs?: unknown[] }).llamaModelsDirs! : [])
    .map((d) => String(d || '').trim()).filter(Boolean)
  const ownOnly = ownDirs.length > 0
  return {
    kind: 'llm' as const,
    // 用户口径「依赖不该用 ComfyUI 的，用我们自己的」：专属目录一配就**只扫它**；从前是「排最前但两边都列」—— 下拉里他自己的 `E:/ollama/*.gguf` 与 ComfyUI 安装目录那几颗；混在同一行里，选错一个就去 ComfyUI 那份加载。没配专属目录时行为一字不变（照旧走 ComfyUI 根）
    comfyModelsDir: ownOnly ? '' : pathMod.join(rootRes.root || '', 'models'),
    comfyKindDirs: llmDirs,
    extraDirs: ownOnly ? [...ownDirs] : [...extraModelRoots(cs, 'llm', llmDirs)],
  }
}

/* 这个名字是不是我们那台本地 llama.cpp 的（盘上真有这么一颗）；为什么要交给 LLM 路由层：`modelToProvider` 原先只认**存着的那份清单**，而名册里现在列的是；盘上真文件（`qwen3.5-uncensored-4b.gguf` 这种）—— 那些名字不在存着的清单里，就会一路掉到；「11434 配了就归 Ollama」那条兜底上（llm-runtime.ts 里 /记的正是这一族）；结果就是「我在下拉里选了它，它跑去问 Ollama 要」—— 所以这一格必须在兜底**之前**问 */
function llamaOwnsModel(name: string): boolean {
  try { return resolveLlamaGguf({ ...llamaScanOpts(), name }).exists } catch { return false }
}

/* 我们自己那台 llama.cpp 的名册：盘上有哪几颗就列哪几颗；旧形状是「只回 providers.json 里缓存的那几条」—— 那是当年某一次 `/v1/models` 的快照；于是盘上换了模型列表不跟着变（实测：`MiniCPM5-1B-F16` 早没了还在列，`Qwen3.5-4B-Q4_K_M`；明明在盘上却选不到）。判据与解析共用 `llamaGgufCatalog` 这一份，两边不许各扫一遍；2026-10-26 再收一道「**一名一文件**」：旧别名（当年拉起时报回来的折名，如 `Qwen3.8-27B`、；`Qwen3.8-27B-Q4_K_M`）只要与盘上任何一颗**同体**（按 `llamaNameMatchesModelFile` 那把；解析同款尺子判，不带 .gguf 也算同一颗），就不再单独列一条 —— 用户实拍：同一颗 27B 在；下拉里顶着两三个名字各占一行，「名字都一模一样，不好选」。别名仍可作选中值与路由；（`llamaOwnsModel` / 自愈解析都认），只是不再作为候选重复出现 */
function llamaProviderModels(cached: unknown) {
  const scanOpts = llamaScanOpts()
  const diskFiles = llamaGgufCatalog(scanOpts).files
  const onDisk = [...diskFiles.keys()]
  // 旧写法只留 id ⇒ 窗口存进 providers.json 之后，下一次 summary 又把它抹成空白（存了看不见）。
  const storedAll = (Array.isArray(cached) ? cached : [])
    .map((m) => (typeof m === 'string' ? { id: m } : (m && typeof m === 'object' ? m as { id?: unknown; name?: unknown; context?: unknown; maxOutput?: unknown } : { id: '' })))
    .map((m) => ({
      id: String(m.id || ''),
      // 用户口径：用户在设置里改的**显示名**必须活下来 —— 旧写法只认 id；于是「行里改了个名字，下拉里还是文件名」
      name: typeof m.name === 'string' ? m.name : '',
      context: m.context,
      maxOutput: m.maxOutput,
    }))
  // 与盘上每一颗**同体**的别名不再重复列（一名一文件）；还解析得到的极少数；（名册指向盘上暂缺的档）保留——点得到才有得修，凭空消失只会变成「我的模型呢」；盘上早就没有、也解析不到的不再进下拉 —— 点得到却跑不了就是假选项
  const kept = storedAll
    .filter((m) => m.id
      && !onDisk.some((n) => llamaNameMatchesModelFile(n, m.id))
      && resolveLlamaGguf({ ...scanOpts, name: m.id }).exists)
  const ids = [...new Set([...onDisk, ...kept.map((m) => m.id)])].sort()
  // 每颗的「留空时实际会生效多少、为什么」——界面展开区直接显示这一句，别让用户以为留空 = 没设；一张卡只问一次总显存（gpuTotalBytes 有 10s 缓存），GGUF 头也有缓存，这里只多几次 stat
  const budgetBytes = gpuTotalBytes()
  return ids.map((id) => {
    // 盘上条目的 id 与存的别名可能不是逐字相同 —— 按「一名一文件」同款尺子套回那两格
    const hit = storedAll.find((m) => m.id === id) || storedAll.find((m) => llamaNameMatchesModelFile(id, m.id))
    const path = diskFiles.get(id) || (resolveLlamaGguf({ ...scanOpts, name: id }).path || '')
    const explicit = hit ? parseTokenField(hit.context) : 0
    const plan = path ? planLocalContext({ filePath: path, explicit, budgetBytes }) : null
    return {
      id,
      // 显示名：用户改过的留着，没改过就还是文件名（下拉里看到的那个）
      name: (hit && hit.name) ? hit.name : id,
      ...(hit && hit.context != null && hit.context !== '' ? { context: hit.context } : {}),
      ...(hit && hit.maxOutput != null && hit.maxOutput !== '' ? { maxOutput: hit.maxOutput } : {}),
      // 引擎不认这个架构 ⇒ 只给一句「不支持」，不给「实际生效」的数（给了就等于说它跑得起来）
      ...(plan?.unsupportedArch ? { contextNote: plan.reason, contextUnsupported: plan.unsupportedArch } : {}),
      // 留空时的实生效值（填了就不必重复这两个键，界面直接看输入框）
      ...(plan && !plan.unsupportedArch && explicit <= 0 ? { effectiveContext: plan.ctx, contextDownscaled: plan.downscaled, contextNote: plan.reason } : {}),
    }
  })
}

/* 知识库节点「该用哪台模型」的**事实源**（2026-10-31）；知识库三个 LLM 调用点（kb.compile 的 deps、kb.absorb 的后端执行器、POST；api/knowledge/vault-absorb）此前**全都硬编码 `model: 'gpt-4o'`** —— 那是个占位名；（execLlm 认它）⇒ 回落到 Ollama 探测 ⇒ 本机那一档已停用（11434 无监听）⇒；每次编译都得到「没有可选模型」。换句话说：**编译五步在节点路径上从来没真跑过**；这一份只收集事实（本机自带本地模型那一档是谁 / 盘上名册有哪些 / 角色表那一格配了什么）；判据（回落顺序）在 lib/kb-llm-target.ts —— 两处各写一份就是第二真相源（§0 硬规则 2）；三样事实都是**活视图**：providersStore 原地变更、defaultModel.roles 设置改了立刻生效、；盘上名册每次现扫（用户换了模型不用重启） */
/* 五角色查表（2026-11-01 收口）：kb 侧与 llm-runtime 侧原来是**两份逐字相同的闭包**；一处改回落参数另一处不改 ⇒ 「同一个 role 两边算出两个模型」。现在只这一处，两边共用；读的是活值：`defaultModel.roles` 被设置页改了立刻生效（两份调用方都要这个语义） */
const roleModelOf = (role: string) => resolveRoleModel(defaultModel.roles || {}, role, '')

const kbLlmTargets = createKbLlmTargetService({
  providers: providersStore as Record<string, { base_url?: unknown; enabled?: unknown; models?: unknown }>,
  localModelsOf: (cached) => llamaProviderModels(cached).map((m) => m.id),
  roleModelOf,
})

function buildProviderSummary(p) {
  const hasKey = !!p.api_key
  const isOurLlama = isBuiltinLlamaProvider(p.base_url)
  // 那条「按勾选收敛」的判据**由用户 2026-10-28 撤销**：内置 llama.cpp 这一档从此恒等于盘上全量；撤的理由是当场量到的：盘上 `models/LLM` 有 5 颗主模型，下拉只给 2 颗 —— 那两道"勾"是清单里；「盘上有却选不到」比「清单里有行没勾」难查得多，而且用户的第一反应是以为路径扫漏了；`p.models` 那一列不是没用了：它仍是「拉取模型」写回的落点，也仍提供"还能解析到的别名"；（llamaProviderModels 里 kept 那一半）—— 只是不再决定谁能进下拉
  const models = isOurLlama ? llamaProviderModels(p.models) : (p.models || [])
  return {
    type: p.type || 'api-key',
    auth_type: p.auth_type || 'api-key',
    display_name: p.display_name,
    base_url: p.base_url || '',
    api: p.api || p.id,
    api_key: maskApiKey(hasKey),
    headers: p.headers || {},
    models,
    custom_models: p.custom_models || [],
    // 「永久隐藏」都在消费侧拿不到值（那条 enabled 判据恒假）。现在原样带出，过滤规则住；lib/provider-models.ts 的 providerModelsOf/modelGroupsFromSummary 那一份实现里；（三处下拉与画布下拉共读，不各写一遍）
    enabled: p.enabled !== false,
    models_disabled: p.models_disabled || [],
    has_credentials: hasKey,
    supports_oauth: !!p.supports_oauth,
    can_delete: p.can_delete !== false,
    // 这一位是不是用户自建的 —— 界面要显示「自定义」徽标，更要能在编辑后**原样带回**
    custom: p.custom === true,
    is_configured: hasKey || p.auth_type === 'optional' || p.auth_type === 'none',
    config_status: hasKey ? 'ok' : (p.auth_type === 'optional' || p.auth_type === 'none' ? 'ok' : 'needs_setup'),
    // 档位由判据现算（2026-10-27 重划）：不读存量 p.scope —— 那条值是旧划法写进盘的；继续读它等于让盘上的旧分类决定今天的界面。读时归一、不写盘迁移
    scope: providerScopeOf(p),
  }
}

/**
 * C1 Auto 选模档路由解析：把当前 providers 摘要快照 + 角色 chat + DSH 默认模型交给纯判据，
 * 返回实际路由目标（model/provider/via）。无可用模型返回 null（调用方如实报错，不兜假默认）。
 */
function resolveAutoModelForRequest() {
  const providers = Object.fromEntries(
    Object.entries(providersStore).map(([id, p]) => {
      const summary = buildProviderSummary(p)
      // Auto 选模用「设置页/模型下拉同一份实时发现结果」（discoveredCache），
      // 避免盘上旧 models 列表首项已下线/无绑定导致 Auto 固定撞 400。
      const cached = discoveredCache.get(id) as { models?: Array<{ id?: string; name?: string }>; error?: string | null } | undefined
      const ourLlama = String(p.base_url || '').includes('/api/llama/p/')
      if (cached && !cached.error && Array.isArray(cached.models) && cached.models.length && !ourLlama) {
        const have = new Set(cached.models.map((m) => String(m?.id || '')))
        const extra = (p.custom_models || [])
          .map((m) => (typeof m === 'string' ? { id: m, name: m } : m))
          .filter((m) => m && m.id && !have.has(String(m.id)))
        summary.models = [...cached.models, ...extra] as never
      }
      return [id, summary]
    }),
  )
  return pickAutoModel(providers as never, {
    roleModel: roleModelOf('chat'),
    dshDefault: readDshDefaultModel(),
  })
}

/** P1-10：.aziya/memory-state/mcp.json 只读读侧（mcp 面板/工具发现用；不启动连接器、不伪装已握手） */
function readMcpStateForRoutes(): { enabled: boolean; servers: Array<Record<string, unknown>> } {
  try {
    const file = pathMod.join(MEMORY_STATE_ROOT, 'mcp.json')
    if (!fs.existsSync(file)) return { enabled: true, servers: [] }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
    const servers = Array.isArray(raw.servers) ? raw.servers as Array<Record<string, unknown>> : []
    return { enabled: raw.enabled !== false, servers }
  } catch {
    return { enabled: true, servers: [] }
  }
}
// P1-10 MCP 连接池：懒握手 + tools/list / tools/call（配置读 memory-state/mcp.json）
const mcpManager = createMcpManager({ readConfig: () => readMcpStateForRoutes() })
// 启动后后台预热一次（失败只落状态，不影响启动；禁用/无配置为空操作）
setTimeout(() => { void mcpManager.ensureConnected().catch(() => null) }, 2500)
process.once('exit', () => { try { mcpManager.closeAll() } catch (_) { /* ignore */ } })

// 全局模型偏好（utility / vision 等）；曾是纯内存态, PUT 后重启即丢（连 search.api_key 都不上盘）——；现接 data/memory-state/global-models.json（盘上=真相源, 空/坏才用种子播种）
{
  // 同上一条的失败形状：这一段也只是打扫，扫不动不许带走启动。
  try {
    const removed = cleanTmpRemnants(DATA_ROOT)
    if (removed) console.log('[mock] 已清理原子写残留 .tmp-* 文件 ' + removed + ' 个')
  } catch (e) {
    console.warn('[mock] 清理原子写残留没跑成（跳过这一项，不影响启动）:', String((e && e.message) || e))
  }
}
{
  // 宪法 §2.13「临时件只住 .tmp/<所有者>/」的**机械保证**那一半：开机扫一次超 TTL 的临时件；而 2026-10-12 实测根层积了 109 项 / 698MB，没人跑过第二遍。判据一处：src/scripts/tmp-gc.ts；⚠ 这一句不许裸调：它内部要跑 `git ls-files`（120s 上限），而这里是模块顶层 ——；多出一个几 GB 的临时目录就把这一次启动拖到超时，前端因此全黑）；扫不干净只是「这次没清临时件」，把产品弄死才是事故。所以：报出来，继续开机；而且**不许占主线程**：sweepExpired 内部是 execFileSync('git ls-files')，同步跑在；listen 之前 = 开机后整站没响应（实测这台机器上它几分钟都没回来，前端一直停在；「界面未能正常渲染」）。挪到 listen 之后仍然会冻住事件循环，所以改成派一个自己的；子进程去扫 —— 扫多久都不关服务端的事，扫挂了也伤不到启动
  setTimeout(() => {
    try {
      const child = spawn(process.execPath, [
        '--no-warnings',
        '-e',
        'import("./dev-tmp-gc.ts")'
        + '.then((m) => m.sweepExpired())'
        // 宪法 §2.13「临时件体积上限」：TTL 只管「几天没写」，管不住「一天之内写出一个巨无霸」；（实测 `.tmp/r2v` 两天堆到 24GB，TTL 一点没拦住）⇒ 开机这一道也要按体积收一次；分级回收（跨天 → 空闲 → 只点名），活件与 tracked 一律拒动；收不动的只报读数
        + '.then(() => m.sweepBudget({ write: true }))'
        + '.then((r) => console.log("[tmp] 开机回收：" + JSON.stringify(r)))'
        + '.catch((e) => console.warn("[tmp] 开机回收没跑成（跳过这一项）: " + String((e && e.message) || e)))',
      ], { cwd: process.cwd(), detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
    } catch (e) {
      console.warn('[mock] 派不出开机回收的进程（跳过这一项，不影响运行）:', String((e && e.message) || e))
    }
  }, 3000)
}
const GLOBAL_MODELS_SEED = { utility: 'gpt-4o', utility_large: 'claude-opus-4', vision: 'gpt-4o', vision_enabled: false, search: { provider: '', api_key: '' } }
let globalModels = loadOrSeedState(MEMORY_STATE_ROOT, 'global-models', GLOBAL_MODELS_SEED)
// global-models.json 里的 search.api_key 同走凭据信封 —— 盘上信封、内存明文；存量明文原样收（openSecret 回 null），下次 persistGlobalModels 自动升级
if (globalModels.search && globalModels.search.api_key) {
  const openedSearchKey = openSecret(String(globalModels.search.api_key), credentialKey)
  if (openedSearchKey !== null) globalModels.search.api_key = openedSearchKey
}
// 模型偏好域拆出路由经它保住 `let globalModels` 重绑定语义 (见 mock/routes-settings.ts)
function mergeGlobalModels(patch) { globalModels = { ...globalModels, ...patch } }
function mergeGlobalModelsSearch(patch) { globalModels.search = { ...globalModels.search, ...patch } }
function persistGlobalModels() {
  // search.api_key 落盘前 seal（浅拷贝即可 —— search 只有一层）。
  if (globalModels.search && globalModels.search.api_key) {
    const sealed = { ...globalModels, search: { ...globalModels.search, api_key: sealSecret(String(globalModels.search.api_key), credentialKey) } }
    persistState(MEMORY_STATE_ROOT, 'global-models', sealed)
    return
  }
  persistState(MEMORY_STATE_ROOT, 'global-models', globalModels)
}

// 每个助理的详细配置（identity/ishiki/style/pins/记忆/技能/知识库/工具）；持久化到 data/agent-configs.json（种子见上方 seedAgentConfigs()）
function seedAgentConfigs(): Record<string, any> {
  // aziya 空壳裁定: 不内置任何助手详细配置 —— 名册与档案一律由 data/agents/ 盘上扫描决定；这里原本挂着一整块 4 位演示助手（研究员/工程师/写手/Mock Agent）的详细配置，但它长在；`return {}` 之后 = 构造性不可达的死码；下方 mock 活动流与任务清单里那些 researcher/coder；那份配置往 disabled 里塞了一个 'workflow'，而注册表里从来没有这件工具（今天工作流驱动；能力的真名是 workflow_* 四件，名册见 runtime/executors/tool-catalog.ts），一直在空转
  return {}
}

let agentConfigs: Record<string, any> = agentConfigsFromBoot

// 路径闸策略加载器（fs 工具面消费，判据 lib/path-guard.ts）：TTL 2s 缓存 ——；PUT /api/path-guard 落盘后最多 2s 才对工具面生效（低频配置，不值得做跨模块失效口）
let pathGuardCache: { at: number; policy: unknown } | null = null
setPathGuardLoader(async () => {
  const now = Date.now()
  if (pathGuardCache && now - pathGuardCache.at < 2000) return pathGuardCache.policy
  let policy: unknown = null
  try { policy = JSON.parse(fs.readFileSync(settingsFile(PRIVATE_ROOT, 'path-guard.json'), 'utf-8')) } catch { /* 无档 = 未配置 */ }
  pathGuardCache = { at: now, policy }
  return policy
})

// Agent 自主档案调整 —— update_self_profile 的执行实现（写会话绑定助手的；identity/ishiki 后落盘；前端 agent-loop 收到成功 → 广播 agents-updated → 面板即时刷新）
registerSelfProfileHandler((agentId, patch) => {
  const cfg = agentConfigs[agentId]
  if (!cfg) throw new Error(`助手 ${agentId} 无档案配置，写入未生效`)
  if (patch.identity !== undefined) cfg.identity = patch.identity
  if (patch.ishiki !== undefined) cfg.ishiki = patch.ishiki
  // 四格自述再验一次：工具层已验，但写入面不许依赖调用方（外部进程也走同一 handler）
  for (const field of AGENT_LIMITED_FIELDS) {
    const value = patch[field]
    if (value === undefined) continue
    const check = checkAgentText(field, value)
    if (!check.ok) throw new Error(check.error || `${field} 超出上限`)
    cfg[field] = field === 'beginDialogs'
      ? (Array.isArray(value) ? value.map((s) => String(s).trim()).filter(Boolean) : [])
      : String(value)
  }
  // 落盘被拒必须抛错：这条是 agent 工具面，只有抛错才会被 agent-loop 记成 isError 回灌给模型；返回 ok:false 会被模型读成一次正常结果（同 的 `专责限制：…` 口径）
  const persistErr = persistAgentHome(agentId)
  if (persistErr) throw new Error(`档案落盘被拒：${persistErr}`)
  return { ok: true, agent_id: agentId, updated: Object.keys(patch).filter((k) => patch[k] !== undefined) }
})

// scope=self  → 既有 `agent:<id>` 长期记忆单一真相源（memory-file-store）；scope=user → 用户的记忆管理库（user-memory-store，条目盖 source:'agent'+from 溯源）；两者与各自 REST 端点、注入段同格 —— 零新存储零新端点。动作逻辑在纯函数（单测共用）；这里只接线
registerMemoryHandler((agentId, args) => {
  if (String(args?.scope || 'self').trim().toLowerCase() === 'user') {
    return runUserMemoryAction(
      {
        load: loadUserMemory,
        persist: (doc) => persistUserMemory(doc as Parameters<typeof persistUserMemory>[0]),
        normalize: (raw) => normalizeUserMemoryEntry(raw),
        normContent: normalizeMemoryContent,
        maxEntries: MAX_USER_MEMORY_ENTRIES,
      },
      agentId,
      args,
    )
  }
  return runMemoryAction(
    {
      load: loadMemory,
      persist: (doc) => persistMemory(doc as { key: string; updatedAt: number; entries: never[] }),
      nextId: (now) => `m-${now}-${nextMemoryEntrySeq()}`,
    },
    agentId,
    args,
  )
})

// 工作流驱动 Agent 工具（workflow_capabilities / workflow_run / workflow_run_node / workflow_state）；的执行实现：直接交给 §2.7 的唯一装配口，与 `/api/run/*`、`mcp-aziya-server.ts` 三方同源；不经 HTTP 回环 —— 本进程就是那些端点的宿主，自己打自己要假设端口与令牌，且失败形状更差
function actorOwnedWorkflows(agentId?: string): OwnedWorkflow[] {
  const id = String(agentId || '')
  if (!id) return []
  const cfg = agentConfigs[id] as { workflows?: { owned?: unknown } } | undefined
  return parseOwnedWorkflows(cfg?.workflows?.owned).owned
}

/* ui-66 · 「替谁跑 = 用谁的模型」的唯一取数口；此前机器面（workflow_run / workflow_run_node）与子代理 job 只带 agentId，图里的 LLM 节点；于是退回 call-llm 的 'gpt-4o' 占位 → 后端 pickDefaultModel 把它换成本地首个健康模型：一次真实调用发生了，而没有任何一处说得出跑的是哪个模型。「让本地模型参与」这句话；因此既没法做也没法核对（§1.6：要判断问题得有凭据）；provider 取 llm-runtime 里那份既有反推（llmRt.modelToProvider）—— 不抄第二份正则；显式传给 resolveLlmEndpoint 与它自己那一路兜底判据完全等价（同一函数、同一顺序）；所以这一笔不改任何路由行为，只是把「谁在决定」摆到能被看见、能被覆盖的位置上 */
/** 助手可读名（活动提示用）：优先档案里的 agent.name，其次顶层 name，最后如实退回 id */
function agentDisplayNameOf(agentId?: string): string {
  const id = String(agentId || '').trim()
  if (!id) return ''
  const cfg = (agentConfigs as Record<string, { name?: unknown; agent?: { name?: unknown } }> | undefined)?.[id]
  return String(cfg?.agent?.name || cfg?.name || '').trim() || id
}
function llmIdentityOf(agentId?: string): { llmModel?: string; llmProvider?: string } {
  const id = String(agentId || '').trim()
  if (!id) return {}
  const cfg = agentConfigs[id] as { agent?: { chatModel?: unknown } } | undefined
  const model = String(cfg?.agent?.chatModel || '').trim()
  if (!model) return {}
  return { llmModel: model, llmProvider: llmRt.modelToProvider(model) }
}

registerWorkflowRunHost({
  // 读侧不 gate：capabilities 是「先看有什么」的前提，STATE 是只读；限制只落在会真跑图的三件事上。
  capabilities,
  getRunState,
  runWorkflow: (page, opts, actor) => {
    const owned = actorOwnedWorkflows(actor?.agentId)
    if (owned.length) {
      const d = decideWorkflowAccess(owned, { page } as AccessRequest)
      // 抛错而非返 {ok:false}：只有抛错才会被 agent-loop 记成 isError 回灌给模型；它才会当轮换招数（改页 / 去问用户）；返回体的 ok:false 会被读成一次正常结果
      if (!d.allow) throw new Error(`专责限制：${d.reason}`)
    }
    // actor 一并下传 —— 引擎 ctx.agentId 供经验库一族执行器按助手取数
    return runWorkflow(page, opts, { ...actor, ...(actor?.agentId ? { agentName: agentDisplayNameOf(actor.agentId) } : {}), ...llmIdentityOf(actor?.agentId) })
  },
  runNode: (body, actor) => {
    const owned = actorOwnedWorkflows(actor?.agentId)
    if (owned.length) {
      const d = decideWorkflowAccess(owned, { pagesForType: pagesUsingType(String(body?.type || '')) } as AccessRequest)
      if (!d.allow) throw new Error(`专责限制：${d.reason}`)
    }
    return runNode(body, { ...actor, ...(actor?.agentId ? { agentName: agentDisplayNameOf(actor.agentId) } : {}), ...llmIdentityOf(actor?.agentId) })
  },
})

// 接管能力补齐：`page_command` / `data_store` 两件的执行宿主；两件都只做一件事：**带着自己的凭据打自己这台后端的既有端点**；为什么这样落而不是在这里重写一遍业务逻辑：业务逻辑的真相源就在那些路由里；（板块点的、脚本 curl 的都是它们），工具面再实现一份就是第二个真相源；早晚漂移 —— 而漂移的后果是「界面上成了、工具里没成」这一类没人能查的假话；基址取 注入的进程自身地址（不是默认 8787），凭据取本文件那一份 EXPECTED_TOKEN；所以浏览器点的与控制器调的是同一条实现、同一道鉴权
async function callOwnBackend(method: string, path: string, body?: unknown): Promise<unknown> {
  // 路径消毒：只许打本机 /api/ 下的既有端点，且不许有 `..`；表内路径本文件写死，这一层是给"下一个往表里加条目的人"兜的（不是兜模型）
  if (!path.startsWith('/api/') || path.includes('..')) {
    throw new Error(`内部调用被拒：只允许本机 /api/ 下的路径，收到「${path}」`)
  }
  const base = `http://127.0.0.1:${PORT}`
  const init: Record<string, unknown> = {
    method,
    headers: { Authorization: `Bearer ${EXPECTED_TOKEN}`, 'Content-Type': 'application/json' },
  }
  if (body !== undefined) init.body = JSON.stringify(body)
  const resp = await fetch(base + path, init as RequestInit)
  const text = await resp.text()
  let parsed: unknown
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
  // 非 2xx 必须抛，不能把 `{error:...}` 当一次正常结果回灌给模型（同 workflow_run 的口径：返回体里的失败会被读成「跑完了，结果是这个」）
  if (!resp.ok) throw new Error(`后端回 ${resp.status}：${typeof parsed === 'object' ? JSON.stringify(parsed).slice(0, 300) : String(parsed).slice(0, 300)}`)
  return parsed
}

registerPageCommandHost({ call: callOwnBackend })
registerDataStoreHost({ call: callOwnBackend })
// 用户/助手定时提示 CRUD 宿主（落 .aziya/memory-state/schedules.json）；只读面（list/view）与写面（create/edit/delete）同一套 store 函数收口；危险件打不上 danger（局部改本地盘、不联网、不碰外部世界），子代理拒闸在工具 execute
registerScheduleHost({
  list: listSchedules,
  get: getSchedule,
  create: createSchedule,
  update: updateSchedule,
  delete: deleteSchedule,
})
// 定时 tick（对 DSH scheduler tick，1-min 守卫）；本后端无会话卡宿主（只在渲染层），投递 = 如实记「到点、起回合归客户端」（§E 32/33 预期差（架构））
const scheduleTick = startScheduleTick({
  deliver: (r, info) => {
    console.info(
      `[schedule] 到点（待客户端起回合）「${r.title}」[${r.id}] 目标=${r.target} fromTs=${info?.fromTs || Date.now()}`,
    )
  },
})
// 经「提交 → 渲染层 drain 执行 → report 回填 → 这里取结果」四步转发；与 page_command 的 callOwnBackend 同一形状（同机自调 /api/），但多一次等待回程
/** 桥接轮询节奏（后端侧）：与渲染层 drain 轮询同量级，取回程要跨一跳。 */
const BRIDGE_RESULT_POLL_MS = 400
const BRIDGE_RESULT_TIMEOUT_MS = 20_000
const shellAutomationBridge = new ShellAutomationBridge()
/** 智能体入口总开关（user-settings 顶层键 shellAgentAccess）：每请求直读盘上文档，缺省开 */
function shellAgentAccessOn(): boolean {
  try {
    return isShellAgentAccessOn(loadUserSettings(USER_SETTINGS_FILE)[SHELL_AGENT_ACCESS_SETTING_KEY])
  } catch {
    return true // 读不到文件/坏档 = 默认开
  }
}
const submitAndWait = (action: string, args: Record<string, unknown>, by = '') => shellAutomationBridge.submitAndWait(action, args, by)
registerAppBridgeHost({ submitAndWait })
// 任务清单面（用户 2026-10-02：「Agent 和助手们也都有权限去修改任务」）：schema 与透传住在；runtime/executors/task-tools.ts，实现与落盘住这里 —— 与 workflow/page/store 三面同一形状；目的是不让 node:fs 顺着工具链被静态引进浏览器包（R8 / mock-boots-without-vue 那条闸在守）
registerTaskBoardHost({
  read: () => buildBoardView(DEFAULT_TASK_PATHS),
  edit: (action, id, patch, vision) =>
    action === 'vision'
      ? (editBoardVision(String(vision ?? ''), DEFAULT_TASK_PATHS, nowStamp()) as unknown as Record<string, unknown>)
      : (editBoardCard(action, id, patch as never, DEFAULT_TASK_PATHS, nowStamp()) as unknown as Record<string, unknown>),
  // 状态列那一格：**工具面与界面同一条口**（同一段判据、同一行活动流水）；身份由工具调用自己的 ctx.agentId 传进来 —— 没有身份时 `task_update` 那一层就先拒了；这里不会收到空串（收到了也会由 appendMove 的形状闸炸出声，不静默写一行没人认领的流水）
  move: (id, input, actor) => moveBoardCard(id, { to: input.to, statusText: input.statusText, reason: input.reason }, { actorId: actor.id, actorName: actor.name, kind: 'drag', nowIso: nowStamp() }, DEFAULT_TASK_PATHS) as unknown as Record<string, unknown>,
  undo: (id, moveId, actor) => undoBoardMove(id, moveId, { actorId: actor.id, actorName: actor.name, nowIso: nowStamp() }, DEFAULT_TASK_PATHS) as unknown as Record<string, unknown>,
  sync: () => syncLedgerAndBoard(DEFAULT_TASK_PATHS, nowStamp()) as unknown as Record<string, unknown>,
})

// G9 共享团队板宿主注入（对 DSH agent-team：任务 + 收件箱 + 模式）：实现与落盘住 shared-team-store.ts；与 task-board 同一套纪律 —— 工具层只持函数引用，node:fs 不进浏览器包；与用户项目任务账（board.json / task-* 工具）是两件事：一为多 agent 协作认领/依赖/写域，一为个人待办；收件箱按**成员名**投递：ctx.agentId 在这一格解析成档案名（没有档案 = 用 id 本名，诚实可追溯）
const teamMemberNameOf = (agentId?: string): string => {
  const id = String(agentId || '')
  if (!id) return ''
  const cfg = (agentConfigs as Record<string, { name?: unknown }> | undefined)?.[id]
  const name = String(cfg?.name ?? '').trim()
  return name || id
}
registerTeamTaskStoreHost({
  create: (args) => {
    const r = createTeamTask({
      subject: String(args.subject ?? ''),
      description: String(args.description ?? ''),
      blockedBy: Array.isArray(args.blockedBy) ? args.blockedBy : [],
      writeScopes: Array.isArray(args.writeScopes) ? args.writeScopes : [],
    })
    return r.error ? { task: null as never, error: r.error } : { task: r.task, error: '' }
  },
  list: (filter) => listTeamTasks(filter),
  get: (id) => {
    const { task, error } = getTeamTask(id)
    return task ? { task, error: '' } : { task: null as never, error: error || 'NOT_FOUND' }
  },
  update: (id, args) =>
    updateTeamTask(id, {
      action: String(args.action || ''),
      expectedRevision: Math.floor(Number(args.expectedRevision) || 0),
      owner: args.owner ? String(args.owner) : undefined,
      subject: typeof args.subject === 'string' ? args.subject : undefined,
      description: typeof args.description === 'string' ? args.description : undefined,
      writeScopes: Array.isArray(args.writeScopes) ? args.writeScopes : undefined,
      blockedBy: Array.isArray(args.blockedBy) ? args.blockedBy : undefined,
    }),
  mode: () => getTeamMode(),
  setMode: (enabled, isLead) => setTeamMode(enabled, isLead),
  send: ({ agentId, to, content, parentId }) => {
    const r = sendTeamMessage({ from: teamMemberNameOf(agentId), to: String(to || ''), content: String(content || ''), parentId })
    return r.error ? { message: null, error: r.error } : { message: r.message, error: '' }
  },
  inbox: ({ agentId, includeConsumed }) => {
    const r = readTeamInbox({ to: teamMemberNameOf(agentId) || undefined, includeConsumed })
    return { messages: r.messages, error: r.error }
  },
  consume: ({ agentId, ids }) => {
    const r = consumeTeamInbox(Array.isArray(ids) ? ids.map(String) : [], teamMemberNameOf(agentId) || undefined)
    return { consumed: r.consumed, error: r.error }
  },
})

// api/agent/tool 调它报「未知工具」—— 接管态下子代理能力完全不可达（实测）；这里用与群聊 scheduler 同一装配口（executeGraph 单 LLM 节点）跑后台子循环：模型/人格/记忆/白名单全部从 agentId 档案来，工具面剔除 subagent（封死「子再派孙」）；与 ask_user_question（无 UI 宿主）
registerSubagentJobHost({
  runSubagentJob: async ({ job, prompt, agentId, sessionId, cwd, preset, perms, agentToolsAllow, signal }) => {
    // agent-preset（对齐 DSH tool-subagent 的 agent_preset）：孩子换**预设那位助手**的人格与模型；解析不出 = 任务失败并列出可用名（不悄悄回落父身份 —— 模型以为换了人格，结果还是同一个；那是 §1.6 的假话）；解析成功 ⇒ 身份键（persona/model/记忆/白名单）整体切到预设档案
    let identityId = String(agentId || '')
    if (preset) {
      const resolved = resolvePresetAgent(preset, agentConfigs as Record<string, { name?: unknown }>)
      if (resolved.error) throw new Error(resolved.error)
      identityId = resolved.id
      jobAppend(job, 'stdout', `[preset] 子代理按预设人格「${resolved.name || resolved.id}」(${resolved.id}) 跑 —— 人格/模型取该档案，非调用方身份\n`)
    }
    const cfg = (agentConfigs[String(identityId)] || {}) as Record<string, any>
    const disabled = Array.isArray(cfg?.tools?.disabled) ? [...cfg.tools.disabled.map(String)] : []
    // （后端子循环里再派子代理 = 无限委派），ask_user_question 无 UI 宿主；只按旧名剔一件会漏：本装配口起的子循环走 call-llm，它同时看得见注入件与远端静态表里的 job 件
    for (const t of ['ask_user_question', 'subagent', 'subagent_job']) if (!disabled.includes(t)) disabled.push(t)
    const ac = new AbortController()
    if (signal) {
      if (signal.aborted) ac.abort()
      else signal.addEventListener('abort', () => ac.abort(), { once: true })
    }
    // job_kill 的终止句柄挂到子循环的 AbortSignal 上 —— 终止性操作必须真的能终止
    jobMark(job, { child: { kill: () => ac.abort() } })
    // 起跑前先把「这一轮到底用哪个模型、供应商是谁定的、这名字在本地清单里有没有」；写进 job —— 外部控制器只看得到 job_output，这一行不说，它就只能猜自己雇的那位跑的是谁；preset 命中时 ident 取**预设档案**那一格（人格换档 = 模型也跟着换，同一档案同一位"她"）
    const ident = llmIdentityOf(String(identityId || ''))
    jobAppend(job, 'stdout', ident.llmModel
      ? `[model] 模型=${ident.llmModel}（来源：档案 agent.chatModel${preset ? ' · preset 档案' : ''}）· 供应商=${ident.llmProvider}（按模型名反推，与后端同一判据）\n`
      : `[model] 助手 ${String(identityId || '(无)')} 档案未设 agent.chatModel ⇒ 本轮模型由后端默认兜底（不是她自己的选择）\n`)
    if (ident.llmModel) {
      try {
        const local = await llmRt.discoverOllamaModels()
        const ids = (Array.isArray(local) ? local : []).map((m: unknown) => (typeof m === 'string' ? m : (m as { id?: string })?.id))
        jobAppend(job, 'stdout', `[model] 本地 Ollama 清单：${ids.length
          ? ids.includes(ident.llmModel)
            ? `${ids.length} 个，含这个名字 ⇒ 这一轮真的跑在本机上`
            : `${ids.length} 个，**没有**这个名字 ⇒ 后端会换成本地首个健康模型（pickDefaultModel 既有行为，本卡未改，只是把它说出来）`
          : '问到了 0 个 ⇒ 本机没有可用模型，这一轮会走远程或失败'}\n`)
      } catch (e) {
        // 探测失败 ≠ 模型不可用，也 ≠ 可用：只报没问到，不据此断言
        jobAppend(job, 'stdout', `[model] 本地清单没问到（${e instanceof Error ? e.message : String(e)}）—— 不据此断言模型可用性\n`)
      }
    }
    const { buildAgentSystemPrompt } = await import('./core-context.ts')
    // 漂移态投影（有观察才拼段；identityId 空/非法时 readPersonality 落到 safeSegment 家 —— 投影无害）
    const persona = buildAgentSystemPrompt(cfg) + buildPersonalityDriftSection(identityId ? readPersonality(String(identityId)) : null)
    // 组图细节收在 llm 包（run-llm-graph.ts）——宿主不再手写节点类型字面量（README §2b）
    const { runLlmNode } = await import('../node-packages/llm/core/run-llm-graph.ts')
    const subagentRun = await runLlmNode({
      id: 'subagent-llm',
      enableTools: true,
      maxTurns: 8,
      context: {
        userMessage: prompt,
        agentPrompt: persona,
        // 身份键 = preset 命中的那一位（记忆/白名单/工具禁用整体切档）；没 preset = 调用方本人
        agentId: identityId || undefined,
        agentMemoryEnabled: cfg?.memory?.enabled === true,
        perms: perms || { allowTools: true, allowNetwork: true },
        agentToolsAllow,
        agentToolsDisabled: disabled,
        sessionId: sessionId || job.sessionId,
        // 工作目录显式给：不给则工具落 PRIVATE_ROOT（用户工作区 ~/.aziya）兜底，打包态也不会落到只读的 resources
        cwd: cwd || PRIVATE_ROOT,
        // 模型与供应商都从上面那同一个 ident 取（两份编号 = 一条事实的第二个真相源）
        ...(ident.llmModel ? { llmModel: ident.llmModel, llmProvider: ident.llmProvider } : {}),
        signal: ac.signal,
        // 逐轮进度**实时**写进 job —— 控制器轮询 job_output 时看到的，应当与用户在界面上看到的；那份「[子代理:x] 第 N 轮 → k 次工具调用」对等。这里原本是 `log: () => {}`（吞掉）；日志只在子循环结束后一次性倒出 ⇒ 外部控制者全程是盲的
        log: (m: unknown) => { jobAppend(job, 'stdout', `[log] ${String(m)}\n`) },
      },
    })
    if (subagentRun.error) throw new Error(subagentRun.error)
    const text = subagentRun.text
    // 结论必须如实进 job：空结论就写空结论，不用「完成」冒充「有产出」（§1.6）
    jobAppend(job, 'stdout', `${text || '（子代理未产出文本结论）'}\n`)
  },
})

// 为什么走宿主注入而不是让工具自己 import routes-automation：本进程就是 /api/automation 的宿主；而那份 import（哪怕写在 execute 里的动态 import）会被 rollup 跟着打进渲染层 ——；routes-automation → desktop-control → runtime-data 的 fileURLToPath 不是浏览器能有的东西；vite build 当场红。宿主注册文件不进包，工具文件因此保持纯声明 + 纯转发；动作实现仍然只有 runAutomationAction 一处：节点面（前端 POST）、REST 面、工具面三条路都收敛到它

// 取数 = knowledge-runtime 的可见集（全局 ∪ 自己的私有 ∪ 只读引用白名单）；白名单每次调用现读盘（.aziya/settings/kb-shares.json，小文件），改完立即生效、不需重启；同样不经 HTTP 回环：本进程就是那些端点的宿主，自己打自己要假设端口与令牌
registerKbToolHost({
  search: (agentId, args) => runKbToolSearch({
    ...args,
    agentId,
    allowAgents: shareGrantsFor(loadKbShares(kbSharesFile(PRIVATE_ROOT)), agentId),
  }),
  read: (agentId, args) => readKbVisibleDoc({
    ...args,
    agentId,
    allowAgents: shareGrantsFor(loadKbShares(kbSharesFile(PRIVATE_ROOT)), agentId),
  }),
})

// 原 `modelCatalog`（8 项演示目录，供 GET /api/models）已整块删除 —— 它的客户端；`lib/agents.ts modelsList` 全仓零消费者 = 死端点，而它把 'qwen' 的 provider 写成 'ollama'；这类形状一旦被接上就是第二份假真相。端点本身改 410 指路（见 mock/routes-agents.ts）

const CHANNELS_SEED = []
const _CHANNELS_SEED_RETIRED = [
  {
    id: 'c1',
    name: '产品研发',
    description: '跨 Agent 协作频道',
    members: ['athena', 'boreas', 'cygnus'],
    messages: [
      { sender: 'user', timestamp: '2026-07-26T10:00:00', body: '帮我对齐一下本周目标 @coder' },
      {
        sender: 'coder',
        timestamp: '2026-07-26T10:00:12',
        body: '本周重点：完成 Vue 重写 P1，联调原版 server。',
        origin: { kind: 'agent', agentId: 'coder', agentName: '工程师' },
      },
    ],
  },
  {
    id: 'c2',
    name: '与 研究员',
    peerName: '研究员',
    peerId: 'researcher',
    isDM: true,
    members: ['researcher'],
    messages: [
      { sender: 'researcher', timestamp: '2026-07-26T09:30:00', body: '早上好，今天的重点是什么？' },
    ],
  },
  {
    // 主助手 DM —— 私聊分区「仅显示主助手」过滤的命中样本
    id: 'c3',
    name: '与 夏梓亚Aziya',
    peerName: '夏梓亚Aziya',
    peerId: 'athena',
    isDM: true,
    members: ['athena'],
    messages: [
      {
        sender: 'athena',
        timestamp: '2026-07-26T09:00:00',
        body: '早，今天想先推进哪一块？',
        origin: { kind: 'agent', agentId: 'athena', agentName: '夏梓亚Aziya' },
      },
    ],
  },
]

// 数据本地化 Phase D：频道（含消息/成员/设置/pinned）落盘 data/channels/；目录有文档 → 文档即真相源（删过的种子频道重启不复活）；空/缺失 → 用上方 seed；ticker 主动插话在请求周期外直改 messages → 2s 定时差量刷盘兜底（未变不写盘）
const channelsFlusher = createChannelFlusher(CHANNELS_ROOT)
function persistChannelsNow() {
  try {
    channelsFlusher.flush(channels)
  } catch (e) {
    console.error('[mock] 频道落盘失败:', String(e))
  }
}
let channels = loadChannelsFrom(CHANNELS_ROOT, CHANNELS_SEED)
// channels 域拆出路由经它保住 `let channels` 重绑定语义 (见 mock/routes-channels.ts)
function removeChannelByName(name) {
  channels = channels.filter((c) => c.name !== name)
}
const channelsFlushTimer = setInterval(persistChannelsNow, 2000)
if (typeof (channelsFlushTimer as any).unref === 'function') (channelsFlushTimer as any).unref()

/* ── -8 (S8)：用户「在场已读」指针 ──；GET /api/channels/:name（详情）= 用户正打开该频道阅读 → 指针推进到当前 agent 消息数；newMessageCount = agent 消息数 − 指针（用户消息不计未读）；指针首次访问惰性登记当前值 = 重启后旧消息不炸假未读；前端激活频道 400ms 轮询详情天然清账 */
const userReadAt = new Map()
function agentMsgCount(ch) {
  return ch.messages.filter((m) => m.sender !== 'user').length
}
function userUnread(ch) {
  const n = agentMsgCount(ch)
  const read = userReadAt.get(ch.name)
  if (read === undefined) {
    userReadAt.set(ch.name, n)
    return 0
  }
  return Math.max(0, n - read)
}
function markUserRead(ch) {
  userReadAt.set(ch.name, agentMsgCount(ch))
}

// ---- -1 (MS-4 S1)：群聊 ticker 调度实例 ----；用户消息到达 → arrive 滑窗合并 → 一轮唤醒逐成员按 bookmark 增量投递 → 回复入群并推进 bookmark；成员应答生成通道唯一 = execution-engine LLM调用 节点图（旧 streamLlm 直调已删）；generate 每次现取当前 agentConfigs/agents 绑定（懒构造，避免模块初始化顺序耦合）
/* 频道 → { 被委派成员 id: 蜂群任务 id }：POST 时登记，轮次结束（回复到达）时收口；（数据本地化收尾）：曾是纯内存，崩溃即丢 = 任务卡永远 doing（实测踩过）——；换 docBackedIndex（data/memory-state/channel-delegations.json，盘上=真相源）；get/set/delete 三口形状不变，routes 与 settleDelegations 零改动 */
const pendingDelegations = docBackedIndex<Record<string, string>>(MEMORY_STATE_ROOT, 'channel-delegations')
/* 接管租约表。**（2026-09-28）改判：租约跨重启续存** —— 原设计是「只活在内存；重启 = 全员解除」，用户实测后拍板「干活中途被后端重启打断，很麻烦」⇒ 改为；`onChange` 落盘 `data/memory-state/takeover-state.json` + 开机水合（见 takeover.ts 设计决定 ①；内核仍零 I/O，写盘全在这里）。安全补偿一字未松：**人类无条件解除** + **到期失效（死租约水合即丢）**；消费方：/api/agents/:id/takeover* 端点、roster 的 takeover 字段、上面的 generate 分流；timer + onExpire（，2026-09-27）：租约自然到期原本是**惰性回收**（`live()` 读到才算死）；于是「外部 agent 拿了 15 分钟租约后静默消失」这条路上一个事件都没有 —— 用户头像上的；「接管」角标会一路挂着，而本人早已恢复自由。危害方向是**假警报**（说有人借她的口，其实没有）；比漏报更该修。这里到点只做一件既有的事：走 那条 `takeover_update` 门铃去刷名册；角标数据仍只来自 GET /api/agents，不另立第二份状态。`unref()` 是必需的：一条 2 小时租约会把 Node 进程吊住不放（Ctrl-C 后迟迟不退） */
const takeovers = createTakeoverStore({
  timer: {
    set: (fn, ms) => {
      const h = setTimeout(fn, ms)
      if (h && typeof h.unref === 'function') h.unref()
      return h
    },
    clear: (h) => clearTimeout(h),
  },
  onExpire: (agentId, lease) => {
    const after = takeovers.viewOf(agentId)
    const unanswered = after.pendingCount || 0
    console.log(`[takeover] ${agentId} 的租约自然到期（持有者「${lease.controller.name}」）→ 推解除通知`)
    if (broadcastTakeover) broadcastTakeover(agentId, after, { takenOver: false, expired: true, unanswered, unansweredNote: unansweredNoteText(unanswered) })
  },
  // 真变更即落盘（空取件/纯读不响 —— 浏览器每 5s 轮询不会变成每 5s 写盘）
  onChange: () => persistState(MEMORY_STATE_ROOT, 'takeover-state', takeovers.snapshot()),
})
// 开机水合：坏档 ⇒ 一条不恢复；已过期的丢；未过期的原样续存（租约内的 leaseId 依然有效）
{
  const restored = takeovers.restore(loadOrSeedState(MEMORY_STATE_ROOT, 'takeover-state', {}))
  if (restored) console.log(`[takeover] 从盘上续存 ${restored} 条租约（重启不再全员解除；人类可随时无条件解除）`)
}

// 侧车登记账孤儿回收（上次进程没来得及清的残账；kill 复用 killTree；账外进程绝不碰）
{
  const readLedger = (): SidecarRecord[] => {
    try { const v = JSON.parse(fs.readFileSync(SIDECARS_FILE, 'utf-8')); return Array.isArray(v) ? v : [] } catch { return [] }
  }
  const writeLedger = (list: SidecarRecord[]): void => {
    try { fs.mkdirSync(pathMod.dirname(SIDECARS_FILE), { recursive: true }); fs.writeFileSync(SIDECARS_FILE, JSON.stringify(list, null, 2)) } catch { /* 登记账写不进去只影响下次回收，不阻启动 */ }
  }
  recoverSidecars({ deps: { readLedger, writeLedger, kill: (pid: number) => killTree(pid) } })
}

// running 一律改判 interrupted 并写一行说明 —— 落的是账不是运行，见 job-persistence.ts 头注。
{
  const j = installJobPersistence()
  if (j.restored) console.log(`[jobs] 从盘上续存 ${j.restored} 条任务台账` + (j.interrupted ? `，其中 ${j.interrupted} 条标为「上次运行中断」（应用重启掐断了它们，不是在跑）` : ''))
}
/* ：群聊成员真失败 → 经验库入账（自进化环的群聊入账点）；只入「有事发生」的：模型不可达/图抛错（真失败）与唤醒预算耗尽（链挂死）；自己弃权（pass）与未被唤醒（null）是正常决策，不入 */
function recordGroupFailure(info: { memberId: string; channel: string; kind: string; reason: string }): void {
  // 人格漂移 —— 只有 graph_error（她的图/工具这轮真出错）才算人格信号：model_error 是基础设施背锅（429/不可达），严谨度不该替环境埋单 —— 与经验库「只入有事发生的」同裁定
  if (info.kind === 'graph_error') {
    const dr = driftPersonality(info.memberId, { verdict: 'failed' })
    console.log(`[personality] ${info.memberId} 行为出错漂移 ${dr.ok ? dr.line : `（拒收：${dr.error}）`}`)
  }
  const r = recordExperience({
    origin: 'group',
    agentId: info.memberId,
    channel: info.channel,
    domain: '群聊应答',
    summary: `成员 ${info.memberId} 在「${info.channel}」生成失败（${info.kind}）`,
    verdict: 'failed',
    failureKind: info.kind,
    failureSummary: info.reason,
  })
  console.log(`[experience] 群聊失败入账 ${info.memberId}@${info.channel} kind=${info.kind}${r.ok ? ` → ${r.recordId}` : `（拒收：${r.error}）`}`)
}

/* ：群成员应答的计量样本 → gene-stats（EMA）——；有注入基因 → 逐个记 gene 桶；装配过零命中 → 记基线桶；scheduler 侧已保证「没装配不送」；与单聊侧同形状（domain='group'），落盘失败只吼不崩（计量是增益项） */
function recordGroupSample(info: { memberId: string; channel: string; geneIds: string[]; tokens?: number; goal: 0 | 1 }): void {
  // 成功应答才漂（goal=0 恒伴随 onFailure —— graph_error 在那边漂，model_error 不漂；这里再调就双计）。generation = 成功应答数，与 gene-stats「没装配不送」同门：没有对照证据不动性格
  if (info.goal === 1) {
    const dr = driftPersonality(info.memberId, { verdict: 'completed' })
    console.log(`[personality] ${info.memberId} 成功应答漂移 ${dr.ok ? dr.line : `（拒收：${dr.error}）`}`)
  }
  const base = { domain: 'group', agentId: info.memberId, ...(typeof info.tokens === 'number' ? { tokens: info.tokens } : {}), goal: info.goal }
  const samples = info.geneIds.length ? info.geneIds.map((gid) => ({ ...base, geneId: gid })) : [{ ...base, geneId: '' }]
  const r = recordGeneSamples(samples)
  if (!r.ok) console.warn('[experience] 群聊计量样本落盘失败:', r.error || `拒收 ${r.rejected} 条`)
}

/* ：群成员应答的胶囊复用 → capsule-routing（与计量样本同拍；scheduler 侧已保证「零复用不送」）；直写 store（不经 HTTP 绕一圈 —— 与 gene-stats 的群聊侧同一条路数）；真落盘才涨 counters.routed（与 HTTP 口同一记账纪律） */
function recordGroupCapsules(info: { memberId: string; channel: string; capsuleIds: string[] }): void {
  const r = recordCapsuleRouting(info.capsuleIds.map((id) => ({ capsuleId: id, domain: 'group', agentId: info.memberId })))
  if (r.ok && r.appended) evolution.noteRouted(r.appended)
  if (!r.ok) console.warn('[experience] 群聊胶囊复用事件落盘失败:', r.error || `拒收 ${r.rejected} 条`)
}

/** 群聊成功入账的每日每频道计数（慢模型 + 热频道别把经验库灌满；进程内即够，重启即清零） */
const GROUP_SUCCESS_DAILY_CAP = 20
const groupSuccessDaily = new Map<string, { day: string; count: number }>()

/* 自进化环的群聊**成功**入账（失败的对称面）：此前群聊只在失败才入经验库（recordGroupFailure）+ 计量（recordGroupSample）；成功的活没人记 ⇒ 做法签名（recipe）永远只吃失败的样本，自净化没活料；触发口 = scheduler 的 onSuccess（显式 channel_reply 入群 / 打字兜底 / task_done 真交差）；`steps` 是"真干活"工具名（workToolsOf 已滤掉频道/任务/信箱板面工具 —— 它就是 recipe 签名来源）；口径（D1=A）：reply 路径只在**真用了工作工具**时记（没动手的光回复，recipe 只能是 no-tool 假签名）；taskDone 恒记（交差本身是成果，哪怕这轮没调工作工具）；每频道每日封顶 GROUP_SUCCESS_DAILY_CAP；只记真落成功的一格。落盘失败只吼不崩 */
function recordGroupSuccess(info: {
  memberId: string
  channel: string
  reply?: string
  taskDone?: { taskId: string; note: string } | null
  toolsUsed?: string[]
}): void {
  const ch = String(info.channel || '')
  const me = String(info.memberId || '')
  if (!ch || !me) return
  const isTask = !!info.taskDone
  const steps = workToolsOf(info.toolsUsed)
  // D1=A：reply 路径无工作工具 ⇒ 不记（taskDone 恒记，不受此门）
  if (!isTask && !steps.length) return
  const today = new Date().toISOString().slice(0, 10)
  const slot = groupSuccessDaily.get(ch) || { day: '', count: 0 }
  if (slot.day !== today) { slot.day = today; slot.count = 0; }
  if (slot.count >= GROUP_SUCCESS_DAILY_CAP) return
  const r = recordExperience({
    origin: 'group',
    agentId: me,
    channel: ch,
    domain: isTask ? 'group' : '群聊应答',
    ref: isTask ? `swarm:${ch}:${info.taskDone?.taskId || ''}` : `reply:${me}`,
    verdict: 'completed',
    summary: (isTask
      ? `成员 ${me} 交差「${info.taskDone?.taskId || ''}」：${info.taskDone?.note || ''}`
      : `成员 ${me} 在「${ch}」应答：${(info.reply || '').slice(0, 240)}`
    ).slice(0, 300),
    ...(steps.length ? { steps } : {}),
  })
  if (r.ok) groupSuccessDaily.set(ch, { day: today, count: slot.count + 1 })
  console.log(`[experience] 群聊成功入账 ${me}@${ch} ${r.ok ? ` → ${r.recordId}` : `（拒收：${r.error}）`}${steps.length ? ` steps=[${steps.join('>')}] ` : ''}`)
}

/* 群聊记忆写侧（P0 复刻参考项目 IcesyAgent channel-router._memorySummarize）：成员发言后把「本次频道对话 + 它的回复」压缩成 1~3 条短句，**合并重写**进她自己的；长期记忆（key=agent:<id>，同频道旧条目以 [#频道] 前缀识别、整条替换防无限膨胀）；三件纪律照参考项目，一件不能少：· [ACTION_ITEM] 承诺标记 → 条目 kind='decision'（可按 kind 筛「答应过什么没做」）；· NO_MEMORY 协议 → 不写新条目（同频道有旧条目则顺带清掉：旧事已不值得记，留着是误导）；· 合并重写 → 旧记忆喂回 prompt 让模型清洗合并，落盘只认「同频道整条替换」；开关 = 档案 memory.enabled（与 B3 读侧同口径：显式 true 才开，未拨 = 未授权 ——；读侧不注入的成员写了也是死数据，所以写侧同闸）；摘要模型 = 频道 modelOverride || 成员 chatModel（与成员应答同序，零新配置面）；调用 = executeGraph 单节点**裸** LLM（enable_tools:false / max_turns:1 / 无记忆段无基因段；—— 摘要是代码侧自动做的杂务，不许模型在摘要轮里又去开工具环）；fire-and-forget 不进调度链（本地大模型摘要要几十秒，await 会卡住下一成员送达）；同成员同频道 per-key 串行（连发多条 = 排队逐条摘要，不丢事件不并发写盘） */
const groupMemoryChains = new Map<string, Promise<void>>()
function chainGroupMemorySummary(info: { memberId: string; channel: string; reply: string; unread: Array<{ sender: string; body: string }> }): void {
  const key = `${info.memberId}@${info.channel}`
  const prev = groupMemoryChains.get(key) || Promise.resolve()
  const next = prev
    .then(() => summarizeGroupMemory(info))
    .catch((e) => console.warn(`[experience] 群聊记忆摘要链异常 ${key}:`, String((e as Error)?.message || e)))
  groupMemoryChains.set(key, next.finally(() => { if (groupMemoryChains.get(key) === next) groupMemoryChains.delete(key) }))
}

async function summarizeGroupMemory(info: { memberId: string; channel: string; reply: string; unread: Array<{ sender: string; body: string }> }): Promise<void> {
  const where = `${info.memberId}@${info.channel}`
  try {
    const cfg = (agentConfigs[String(info.memberId)] || {}) as Record<string, any>
    if (cfg?.memory?.enabled !== true) return // B3 同口径：未拨 = 未授权，不产记忆
    const tag = channelMemoryTag(info.channel)
    const memKey = `agent:${info.memberId}`
    const mem = loadMemory(memKey)
    const prevEntries = mem.entries.filter((e) => String(e?.content || '').startsWith(tag))
    const nameOf = String(((agents || []).find((a: { id: string }) => a.id === info.memberId) || { name: '' }).name || info.memberId)
    const { system, user } = buildMemorySummaryPrompt({
      channel: info.channel,
      memberName: nameOf,
      previousFacts: prevEntries.map((e) => String(e?.content || '').slice(tag.length).trim()).filter(Boolean),
      messages: info.unread,
      reply: info.reply,
    })
    const chOverride = String((((channels || []).find((c: { name: string }) => c.name === info.channel) || { settings: {} }).settings || {}).modelOverride || '').trim()
    // 覆写那一格是成对的（模型名 + 供应商）：跨供应商有同名模型，只给名字就得靠反推，反推错了；这一轮会打到别的 base 上。与成员应答那一处（scheduler）同一形状，缺 provider 才回落反推
    const chOverrideProvider = chOverride
      ? String((((channels || []).find((c: { name: string }) => c.name === info.channel) || { settings: {} }).settings || {}).modelOverrideProvider || '').trim()
      : ''
    const chatModel = String(cfg?.agent?.chatModel || '').trim()
    // 组图细节收在 llm 包（run-llm-graph.ts）——宿主不再手写节点类型字面量（README §2b）
    const { runLlmNode } = await import('../node-packages/llm/core/run-llm-graph.ts')
    const sumRun = await runLlmNode({
      id: 'group-memory-sum',
      enableTools: false,
      maxTurns: 1,
      context: {
        userMessage: user,
        agentPrompt: system,
        ...(chOverride || chatModel ? { llmModel: chOverride || chatModel, ...(chOverrideProvider ? { llmProvider: chOverrideProvider } : {}) } : {}),
        log: () => {},
      },
    })
    if (sumRun.error) { console.warn(`[experience] 群聊记忆摘要生成失败 ${where}:`, sumRun.error); return }
    const parsed = parseMemorySummary(sumRun.text)
    const kept = mem.entries.filter((e) => !String(e?.content || '').startsWith(tag))
    if (parsed.action === 'clear') {
      // 清空也要真写回：同频道旧条目留着 = 用「已不值得记的旧事」误导下一次装配
      if (prevEntries.length) { persistMemory({ key: memKey, updatedAt: Date.now(), entries: kept }); console.log(`[experience] 群聊记忆已清 ${where}（无可持续检索内容）`) }
      return
    }
    const actionable = hasActionItem(parsed.text)
    kept.push({
      id: `m-${Date.now()}-${nextMemoryEntrySeq()}`,
      kind: actionable ? 'decision' : 'fact',
      content: `${tag} ${parsed.text}`,
      created: Date.now(),
    })
    persistMemory({ key: memKey, updatedAt: Date.now(), entries: kept.slice(-MAX_MEMORY_ENTRIES) })
    console.log(`[experience] 群聊记忆已沉淀 ${where}（${parsed.text.length} 字${actionable ? '，含待办承诺' : ''}）`)
  } catch (e) {
    console.warn(`[experience] 群聊记忆摘要失败 ${where}:`, String((e as Error)?.message || e))
  }
}

/* P1①（复刻参考项目 IcesyAgent channel-manager.cleanupAgentFromChannels）：删助手的；群聊善后**。删助手路由只摘了名册/配置/目录/接管态 —— 频道 members 里还挂着幽灵；ticker 每轮都会为「agentConfigs 已成空对象」的它跑一轮生成（浪费预算、冒降级气泡）；三步收干净：① 从所有频道 members 摘掉它 + 清它在各频道的已读光标（同一 id 重新加回时从当前；末尾起步，不继承上一世的 bookmark —— 那会把「不在群期间」漏掉的消息当已读跳过）；② 摘完剩 ≤1 人的频道直接解散（与建群校验闸「至少 2 位成员」同一条口径）——；复用 DELETE 频道的同一套善后（那张三表账：ticker forget / swarm 板；委派登记 / phone 通话记录 / 摘数组 / 刷盘），不另写第二份序列；③ 清它跨频道的 phone 通话记录（group:<频道>:<成员> 键）；不广播成员变动：删助手是低频操作，前端下次拉 GET /api/channels 列表自然刷新；为它再开一条 WS 消息形状是替消费方加面。返回读数由路由如实带进响应 */
function cleanupAgentFromChannels(id: string): { touched: number; dissolved: string[] } {
  const dissolved: string[] = []
  let touched = 0
  for (const ch of channels.slice()) {
    const members = Array.isArray(ch.members) ? ch.members : []
    if (!members.includes(id)) continue
    ch.members = members.filter((m: string) => m !== id)
    channelTicker.dropMember(String(ch.name || ''), id)
    touched += 1
    if (ch.members.length <= 1) dissolved.push(String(ch.name || ''))
  }
  for (const name of dissolved) {
    channelTicker.forget(name)
    swarmStore.delete(name)
    pendingDelegations.delete(name)
    dropChannelPhones(name)
    removeChannelByName(name)
  }
  if (touched) {
    persistChannelsNow()
    dropMemberPhones(id)
  }
  if (touched) console.log(`[channels] 删助手 ${id} 群聊善后：清出 ${touched} 个频道${dissolved.length ? `，解散 ${dissolved.length} 个孤频道（${dissolved.join('、')}）` : ''}`)
  return { touched, dissolved }
}

async function generateWebModelReply(memberId: string, delivery: any, ch: any): Promise<any> {
  const reg = webModelRegistration(memberId)
  const name = (agents.find((a: any) => a.id === memberId)?.name) || reg?.label || memberId
  if (!reg) return 'pass' // 页面没开着：静默，不每轮贴一条错误气泡
  return buildWebModelMemberReply({
    memberId,
    name,
    channelName: String(ch?.name || ''),
    messages: Array.isArray(ch?.messages) ? ch.messages : [],
    proactive: !!delivery?.proactive,
    signal: delivery?.signal,
    ask: askWebModel,
  })
}

const channelTicker = createChannelTicker({
  // 书签落盘投影（对齐 IcesyAgent agent 侧 last-read cursor）：推进点把光标写回频道对象；落盘本体仍走 channelsFlusher 的既有差量整档写 —— ticker 不碰 fs，写者没有第二个；开机 loadChannelsFrom 把 cursors 原样读回，ticker 首见频道时水合成内存 bookmark
  onBookmark: (ch, memberId, bm) => {
    const doc = channels.find((c: { name?: string }) => c.name === ch.name) || ch
    ;(doc as { cursors?: Record<string, unknown> }).cursors
      = ((doc as { cursors?: Record<string, unknown> }).cursors ||= {})
    ;(doc as { cursors: Record<string, unknown> }).cursors[memberId] = cursorOf(ch.messages, bm)
  },
  // P1② 主动插话的专家领域加权（参考 IcesyAgent「讨论话题命中你专家领域」的触发语义）：从最近频道消息 + 成员档案（派单说明书 + 身份自述）里做轻量关键词命中，命中者进；专家池优先点醒，池子空回落均匀随机（零命中 ≠ 不许说话）。返回值不在成员表内时；ticker 自行回落均匀随机 —— 脏选人进不了调度。零 LLM：一次 includes 扫描的成本
  pickProactiveMember: (ch, recentBodies) => {
    const cands = ((ch as { members?: string[] }).members || []).map((id: string) => {
      const c = (agentConfigs[String(id)] || {}) as Record<string, any>
      return { id: String(id), expertise: `${c?.publicDescription || ''}\n${c?.identity || ''}` }
    })
    return pickExpertMember(cands, recentBodies)
  },
  // 参照物 channel-router 的 getAgentOrder 那一格：被 @ 的成员本轮先发言，其余保持成员表顺序；名字表取自 agentConfigs（ticker 只认 id）—— 判据仍走 resolveMentions 那一份，不另立 @ 语法
  orderMembers: (ch, snapshot) => {
    const ids = (ch as { members?: string[] }).members || []
    const roster = ids.map((id: string) => ({
      id: String(id),
      name: String(((agentConfigs[String(id)] || {}) as Record<string, any>)?.agent?.name || ''),
    }))
    const last = snapshot.length ? snapshot[snapshot.length - 1] : null
    return orderMembersByMention(ids, roster, last as never)
  },
  // 接管分流（见 runtime/multi-agent/takeover.ts）：该成员名下有有效租约时；「本来会叫醒它」的那批消息改投待答收件箱，本轮由它**弃权**（'pass' 会推进 bookmark；唤醒口径唯一 = resolveWakeSet（与 scheduler 的 generate 入口共用，不另立一套 @ 判定）
  generate: (memberId, delivery, ch) => {
    // 网页模型：只发文字、不调工具；唤醒矩阵与普通成员同一条（被 @/引用才被点名）
    if (webModelPlatformOfAgentId(memberId)) {
      const unread = (((delivery && delivery.unread) || []) as any[]).filter((m) => !m.taskRef)
      const lastUser = [...unread].reverse().find((m) => m.sender === 'user')
      const currentMessage = (lastUser || unread[unread.length - 1])?.body || ''
      const nameOf = new Map((agents || []).map((a: any) => [a.id, a.name]))
      const members = (((ch as { members?: string[] }).members) || []).map((id) => ({ id, name: nameOf.get(id) }))
      const { wakeSet, hadClue } = resolveWakeSet({
        currentMessage,
        quotedSender: (lastUser as { quote?: { sender?: string } } | undefined)?.quote?.sender,
        members,
        proactive: !!(delivery && (delivery as any).proactive),
      })
      if (!(delivery && (delivery as any).proactive) && hadClue && !wakeSet.has(memberId)) return Promise.resolve(null)
      return generateWebModelReply(memberId, delivery, ch)
    }
    const lease = takeovers.get(memberId)
    // 分流还要看**模式**。`assist`（协作）= 她照常在群里回答，控制者不夺这一轮；于是这批消息也不进收件箱；`delegate`（缺省）才走下面的弃权路径。判错这一行的后果很具体：「协作」会被实现成「她闭嘴」，而名册上的措辞已经改口说「由她自己回答」（§1.6 两头都要真）
    if (!lease || !takeoverShouldDivert(lease)) {
      return createTickerGenerate(
        agentConfigs,
        agents,
        (msg) => console.log('[graph]', msg),
        // 成员应答真失败（模型不可达/图抛错）→ 经验库入账（自进化环的群聊入账点）
        (info) => recordGroupFailure(info),
        // 成员应答的计量样本 → gene-stats（EMA 环的群聊入账点）
        (info) => recordGroupSample(info),
        // 同拍带走本轮胶囊复用登记 → capsule-routing（零复用不送；直写 store）
        (info) => recordGroupCapsules(info),
        (info) => recordGroupSuccess(info),
        /* 任务板接入：成员在群里看得到这块板、能认领、能交差（dsh 的 Agent Teams task board）；身份在这一跳就绑成 `memberId` —— 工具面不收 agentId 参数，所以模型没法替别人认领；每次改动都 `broadcastSwarm`：界面那一屏的板与成员刚做的动作必须是同一份 */
        (channelName, members, memberId) => {
          const mutate = (fn: (r: ReturnType<typeof swarmStore.ensure>) => { ok: boolean; roster?: unknown; reason?: string }) => {
            const base = swarmStore.ensure(channelName, members)
            const res = fn(base)
            if (res.ok && res.roster) {
              swarmStore.set(channelName, res.roster as never)
              broadcastSwarm(channelName, res.roster as never)
            }
            return { ok: res.ok, ...(res.reason ? { reason: res.reason } : {}) }
          }
          return {
            boardName: channelName,
            read: () => swarmStore.get(channelName),
            claim: (taskId: string) => mutate((r) => claimSwarmTask(r, taskId, memberId) as never),
            complete: (taskId: string, note: string) => mutate((r) => completeSwarmTask(r, taskId, memberId, note) as never),
            // 新建任务：身份在**这一跳**绑 memberId（createdBy + assignee 都她）—— 模型填不了别人的名字去建
            newTask: (input: { title?: string; detail?: string }) =>
              mutate((r) => addSwarmTask(r, {
                title: String(input.title ?? ''),
                detail: input.detail ? String(input.detail) : undefined,
                createdBy: memberId,
                assignee: memberId,
              }) as never),
          }
        },
        // 群聊记忆写侧（P0）：发言成功后冒泡 → per-key 串行摘要 → 直写 agent:<id> 长期记忆
        (info) => chainGroupMemorySummary(info),
        // Batch 3 () M2′：群聊窗口压缩——每轮组上下文前判阈值，达阈值折成三段摘要
        (msgs) => callLlmForGroupCompact(msgs),
      )(memberId, delivery, ch)
    }
    const unread = ((delivery && delivery.unread) || []).filter((m) => !m.taskRef)
    const lastUser = [...unread].reverse().find((m) => m.sender === 'user')
    const currentMessage = (lastUser || unread[unread.length - 1])?.body || ''
    const nameOf = new Map((agents || []).map((a) => [a.id, a.name]))
    const members = (((ch as { members?: string[] }).members) || []).map((id) => ({ id, name: nameOf.get(id) }))
    const { wakeSet, hadClue } = resolveWakeSet({
      currentMessage,
      quotedSender: (lastUser as { quote?: { sender?: string } } | undefined)?.quote?.sender,
      members,
      proactive: !!(delivery && delivery.proactive),
    })
    const wouldWake = !hadClue || wakeSet.has(memberId)
    // 主动轮（S3 点醒）不投收件箱：那不是用户在说话，且它的 unread 是一整个非增量窗口；灌进去只会让接管者看到一堆重复上下文。被接管者这轮直接弃权
    if (wouldWake && !(delivery && delivery.proactive)) {
      const chName = String((ch as { name?: unknown }).name || '')
      for (const m of unread) takeovers.enqueue(memberId, { channel: chName, from: m.sender, body: m.body })
      // 门铃（群聊那半，与单聊交件那处同一个动作）：投件与通知之间不许隔 await；否则长轮询的等待者可能读到「还没投」的空表而白等一轮；载荷只到视图（含 pendingCount），不带正文 —— WS 无订阅模型（④）；把群消息原文再广播一份是替那笔未收口的账加东西
      if (broadcastTakeover) broadcastTakeover(memberId, takeovers.viewOf(memberId), { hasPending: true })
      wakeTakeoverWaiters(memberId, takeovers.pending(memberId))
      console.log(`[takeover] ${memberId} 由「${lease.controller.name}」代持 → ${unread.length} 条投待答收件箱（本轮弃权）`)
      return Promise.resolve('pass' as const)
    }
    return Promise.resolve(null)
  },
  onEvent: (e) => {
    console.warn('[ticker]', e.type, `channel=${e.channel}`, JSON.stringify(e.detail))
    // 唤醒预算耗尽 = 链挂死（真事件）→ 入经验库；同类攒够即被提炼成候选基因
    if (e.type === 'guard_limit') {
      const d = (e.detail || {}) as { checks?: number; limit?: number; members?: number }
      const r = recordExperience({
        origin: 'group',
        channel: e.channel,
        domain: '群聊轮次',
        summary: `「${e.channel}」唤醒预算耗尽（${d.checks ?? '?'}/${d.limit ?? '?'} 轮 · ${d.members ?? '?'} 名成员）`,
        verdict: 'aborted',
        failureKind: 'guard_limit',
        failureSummary: '唤醒轮数达上限，后续消息不再唤醒成员（静默窗口后预算回血）',
      })
      console.log(`[experience] 群聊预算耗尽入账「${e.channel}」${r.ok ? ` → ${r.recordId}` : `（拒收：${r.error}）`}`)
    }
  },
  onRound: (ch, replies) => {
    // 成员回复一落地就推 WS：慢模型（实测 76s）的迟到回复不能只靠前端轮询去撞
    for (const m of replies) broadcastChannel(ch.name, m)
    // 回复在 ticker.ts:258 已 push 进 ch.messages（onRound 在其后回调）；这里即时落盘，把「请求周期外写入靠 2s 兜底」的丢失窗口收到 0（主动插话 :374 同样走这里）
    persistChannelsNow()
    if (!replies.length) return
    // 失败占位（origin.degrade，如模型 429 限流/不可达的「这一轮没跑成」）**不是应答** ——；sample-user 429 占位把「知识群/t1」收成 done，板上留下一条没人干过的「已完成」）。占位照常；入聊天流给人看，但不推进任何任务状态
    const doneIds = new Set(
      replies
        .filter((m) => !(m.origin && (m.origin as { degrade?: boolean }).degrade))
        .map((m) => (m.origin && m.origin.agentId) || m.sender)
        .filter(Boolean),
    )
    settleDelegations(ch.name, doneIds, '群聊委派完成', replies)
  },
})

/* 委派任务收口（唯一实现）：`doneIds` 里若有挂起委派 ⇒ 推进 done + 广播 + 清登记；两个调用方共用：ticker 的 onRound（她自己答的）与接管代发路由（外部控制者替她答的）——；实测过：不收口的话，代答完成后任务板会永远挂着一条 doing 的僵尸任务 */
function settleDelegations(scope: string, doneIds: Set<string>, reason: string, replies?: Array<{ sender?: string; origin?: { agentId?: string; toolsUsed?: Array<{ name?: string; ok?: boolean }> } }>): void {
  const pending = pendingDelegations.get(scope)
  if (!pending || !doneIds.size) return
  const r0 = swarmStore.get(scope)
  if (!r0) return
  let r = r0
  let changed = false
  for (const mid of Object.keys(pending)) {
    if (!doneIds.has(mid)) continue
    const res = advanceSwarmTask(r, pending[mid], 'done', reason)
    if (res.ok) {
      r = res.roster
      changed = true
      // 群任务完成回流进化燃料 —— 收口即入账一条 completed 经验，与失败侧；蜂群干过的活不进经验库 ⇒ 提炼环看不见它）。落盘失败如实打日志，不影响收口本身
      const t = res.task
      // 收口成功也带"真干活"工具名（从该成员这一轮 reply 的 origin.toolsUsed 取）；否则群任务的 recipe 签名只吃失败侧 —— 与 recordGroupSuccess 同一判据（workToolsOf）
      const replyForMid = (replies || []).find((m) => (m.origin?.agentId || m.sender) === mid)
      const steps = replyForMid ? workToolsOf(replyForMid.origin?.toolsUsed) : []
      const er = recordExperience({
        origin: 'group',
        agentId: mid,
        channel: scope,
        ref: `swarm:${scope}:${t?.id || pending[mid]}`,
        domain: 'group',
        summary: `群任务「${t?.title || pending[mid]}」完成（${reason}）${t?.result ? `：${t.result}` : ''}`.slice(0, 300),
        verdict: 'completed',
        ...(steps.length ? { steps } : {}),
      })
      console.log(`[experience] 群任务收口「${scope}/${t?.id || pending[mid]}」${er.ok ? ` → ${er.recordId}` : `（拒收：${er.error}）`}`)
    }
    delete pending[mid]
  }
  if (changed) {
    swarmStore.set(scope, r)
    broadcastSwarm(scope, r)
  }
  if (!Object.keys(pending).length) pendingDelegations.delete(scope)
  else pendingDelegations.flush() // ：上面 delete pending[mid] 是原地改写不经包装口，显式收口落盘
}

// ---- -3 (MS-4 S3)：主动插话心跳 ----；决策全在 ticker 内核（enabled→到期→随机选人→掷骰→非增量窗口→生成入群→扩散）；宿主只负责每 5s 敲一次门；DM 频道不参与插话；unref 不阻碍进程退出
const proactiveSweep = setInterval(() => {
  for (const ch of channels) {
    if (ch.isDM) continue
    void channelTicker.proactiveCheck(ch).catch(() => {})
  }
}, 5000)
if (typeof (proactiveSweep as any).unref === 'function') (proactiveSweep as any).unref()

// ---- ：自进化环的循环状态机（EvoX `active-evolution-status.json` 的对应物）----；上轮结果 / 累计计数 / 启用开关」。现在一轮 = evolution.runCycle：互斥（passInFlight）→ consolidateCandidates（与面板「提炼」按钮同一实现；产出**不直接进；基因库** —— 面板「候选基因（待验证）」里由人采纳，候选 ≠ 基因红线不破）→ 四态迁移；（成功有产出 → 空转清零；成功空转 → 间隔 * 2^n 封顶 1h；失败 → lastError 落档、错误 ≠ 空转）；→ finally 落盘 + setTimeout 重排（可变间隔用链式单表）。状态文档 = data/memory-state/evolution-state.json
const evolution = createEvolutionRunner()

const KB_SEED = []
const _KB_SEED_RETIRED = [
  {
    filename: 'rag-pitfalls.md',
    title: 'RAG 常见坑',
    category: 'engineering',
    domain: 'rag',
    tags: ['rag', 'llm', 'retrieval'],
    aliases: ['RAG 陷阱'],
    status: 'published',
    body: '# RAG 常见坑\n\n- 分块过大导致召回噪声\n- 缺少 metadata 过滤\n- 嵌入模型与查询域不一致\n\n参见 [[vector-db-choice]]',
    owner: 'global',
    source_agent: 'boreas',
    modified: '2026-07-20',
    refined_at: '2026-07-25T10:00:00Z',
    half_life_days: 90,
    related: ['[[vector-db-choice]]'],
    needs_verification: false,
    score: 0.82,
  },
  {
    filename: 'vector-db-choice.md',
    title: '向量库选型',
    category: 'engineering',
    domain: 'rag',
    tags: ['vector', 'db'],
    aliases: [],
    status: 'draft',
    body: '# 向量库选型\n\n- pgvector：运维简单\n- Qdrant：性能好\n- Milvus：大规模',
    owner: 'global',
    source_agent: 'boreas',
    modified: '2026-07-21',
    refined_at: '2026-02-01T10:00:00Z',
    half_life_days: 180,
    related: ['[[rag-pitfalls]]'],
    needs_verification: true,
    score: 0.7,
  },
  {
    filename: 'agent-notes.md',
    title: '工程师的临时笔记',
    category: 'agent',
    domain: 'ops',
    tags: ['agent', 'draft'],
    aliases: [],
    status: 'draft',
    body: '# 工程师的临时笔记\n\n- 待整理的想法\n- 参见 [[rag-pitfalls]]',
    owner: 'athena',
    source_agent: 'athena',
    modified: '2026-07-25',
    refined_at: '2026-07-25T10:00:00Z',
    half_life_days: 30,
    related: ['[[rag-pitfalls]]'],
    needs_verification: true,
    score: 0.3,
  },
]

// 数据本地化 Phase E：知识库落盘（md + frontmatter，目录即真相源；全空 = 首启写出 seed）。路由照旧操作内存数组，但每处变更同步写/删/搬文档
const kbDocs = loadKbDocs(GLOBAL_KB_ROOT, AGENT_HOME_ROOT, KB_SEED)


// ---------- HTTP 辅助 ----------；-1: 本地 mock 鉴权（REST 与 WS 同源同卡）；期望 token = 环境变量 MOCK_TOKEN，缺省 'mock'（对齐前端 src/config.ts 默认 token）；仅绑定 127.0.0.1，且所有非 OPTIONS / 非公开探针请求须带有效 token
const EXPECTED_TOKEN = process.env.MOCK_TOKEN || 'mock'
// 判据本体在 net-request-guard.ts；这一格只是把「期望值」绑上的薄适配器 —— WS 那条装配线按值传它；（createWsServer({ server, tokenValid })），所以不能只改调用点：先找全消费者形状再删定义
const tokenValid = (t) => tokenMatches(t, EXPECTED_TOKEN)
// CORS 来源白名单：仅回显本机开发源；局域网外部源不回显 → 浏览器跨域拦截

// ---------- ：头像二进制上传（落盘真图片文件，不再 base64 进 JSON）----------
/** 头像体积上限（5MB）：256×256 JPEG 实际 ~30KB，留足余量同时挡住误传整张原图 */
const MAX_AVATAR_BYTES = 5 * 1024 * 1024
// 以下六域路径常量（USER_PROFILE_FILE / USER_SETTINGS_FILE / WF_VERSIONS_FILE / CUSTOM_TEMPLATES_FILE；WF_TABS_FILE / UI_STATE_FILE / SESSIONS_ROOT）已收口 runtime-data.ts（宪法 §4）；数据本地化 Phase H：设置中枢（六键 localStorage 无损镜像）真相源；数据本地化 Phase H：工作流版本历史 + 自定义模板真相源（两文档，客户端水合/写回）；Phase B：工作流 tab 清单 + 激活页合一文档（整文档 PUT 单一写者，无需版本号）；低缺口收尾：界面杂项（ws清单/收藏/使用频次/草稿/侧栏视图）= user-settings 同构的 LS 键无损镜像；数据本地化 Phase C：单聊会话真相源 = data/sessions/（每会话一文档 + _meta.json）

function isAvatarUploadPath(p) {
  return p === '/api/user/avatar' || /^\/api\/agents\/[^/]+\/avatar$/.test(p)
}

/** 与 media 读取路由同源的 JSON 响应（上传通道不走 send()，因其恒发 no-store 且强制 JSON 化） */
function sendUploadJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}

/* 处理 `PUT /api/agents/<id>/avatar` 与 `PUT /api/user/avatar`：1. 校验（image/* + 非空 + 体积）→ 2. 写 `data/media/<kind>/.../avatar-<hash8>.<ext>`；→ 3. 清理同目录旧头像（文件名带内容 hash，换图即换名，旧文件无引用）；→ 4. 把 **根相对路径** `/media/...` 写回配置（绝不写绝对 URL：端口可变）；返回 `{ ok: true, yuan }`；失败一律带结构化 error，前端据 `ok` 决定是否回滚预览 */
function handleAvatarUpload(path, q, buf, headers, res) {
  const am = path.match(/^\/api\/agents\/([^/]+)\/avatar$/)
  const isUser = path === '/api/user/avatar'
  // 对外 URL 三条都走助手那一条路，不再另设一套。老值 `/media/user/…` 仍能解析（mediaPhysicalRoot 那条留着）。
  const id = am ? decodeURIComponent(am[1]) : USER_HOME_SLUG
  const kind = 'agents'

  const ct = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (!ct.startsWith('image/')) {
    return sendUploadJson(res, 415, { error: 'unsupported_media_type', message: '仅接受 image/* 二进制体' })
  }
  if (!buf || !buf.length) return sendUploadJson(res, 400, { error: 'empty_body', message: '空文件' })
  if (buf.length > MAX_AVATAR_BYTES) {
    return sendUploadJson(res, 413, { error: 'too_large', limit: MAX_AVATAR_BYTES })
  }

  let base = null
  if (!isUser) {
    base = agents.find((a) => a.id === id)
    if (!base) return sendUploadJson(res, 404, { error: 'agent_not_found', agentId: id })
  }

  const dir = mediaDir(kind, id)
  ensureDir(dir)
  const file = `avatar-${hash8(buf)}${extForContentType(ct)}`
  try {
    fs.writeFileSync(pathMod.join(dir, file), buf)
  } catch (e) {
    return sendUploadJson(res, 500, { error: 'write_failed', message: String((e && e.message) || e) })
  }

  // 清理旧头像：同目录内其他 avatar-* 已无任何引用（配置只指向本次写入的那个）
  try {
    for (const old of fs.readdirSync(dir)) {
      if (old !== file && old.startsWith('avatar-')) fs.unlinkSync(pathMod.join(dir, old))
    }
  } catch { /* 清理失败不影响本次结果 */ }

  const yuan = mediaUrlPath(kind, id, file)

  if (isUser) {
    // 灭档族：头像上传要保 name/content，故先读旧档再改写。旧写法把「坏档/读不动」；也 catch 成 {} 再整份覆写 —— 于是一次上传就把一份「只是坏了」的 profile.json 里的；name/content 洗成空。只有「首启无档」才当空档；坏档/读不动一律拒绝这次读-改-写
    const r = readJsonDoc(USER_PROFILE_FILE)
    if (r.status === 'corrupt' || r.status === 'unreadable') {
      return sendUploadJson(res, 500, { error: 'profile_unreadable', message: describeJsonDoc(USER_PROFILE_FILE, r) })
    }
    const doc = r.status === 'ok' && r.value && typeof r.value === 'object'
      ? r.value as { name?: string; content?: string }
      : {}
    try {
      fs.writeFileSync(
        USER_PROFILE_FILE,
        JSON.stringify({ name: doc.name || '', content: doc.content || '', yuan }, null, 2),
      )
    } catch (e) {
      return sendUploadJson(res, 500, { error: 'write_failed', message: String((e && e.message) || e) })
    }
  } else {
    // 两处都写（起 = 同一份助手文档的两字段）：`agent.json` 的元数据 yuan；（列表接口 agent.yuan）+ `config.json` 的 agent.yuan（详情接口 cfg.agent.yuan）；—— 与既有 `PUT /api/agents/:id/config` 的写入面保持一致，避免两条写路径不同步
    base.yuan = yuan
    agentConfigs[id] = agentConfigs[id] || {}
    agentConfigs[id].agent = { ...(agentConfigs[id].agent || {}), yuan }
    try {
      writeAgentById(id, base, agentConfigs[id], AGENT_HOME_ROOT)
    } catch (e) {
      return sendUploadJson(res, 500, { error: 'persist_failed', message: String((e && e.message) || e), yuan })
    }
  }

  return sendUploadJson(res, 200, { ok: true, yuan })
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin
  res.setHeader('Access-Control-Allow-Origin', originAllowed(origin) ? origin : 'null')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,PATCH,OPTIONS')
  // -1 补口：上面的 CORS 白名单只拦「浏览器读响应」，不拦「服务端执行」；第三方网页可用 text/plain 简单请求（不触发预检）+ `?token=` 直接打到写/执行路由；（本文件下方无视 Content-Type 一律 JSON.parse 请求体），响应读不到但副作用已发生；—— 含 /api/exec/python 这类直接 execSync 的端点。⇒ 显式携带非法 Origin 的请求一律拒；curl / Node 侧脚本不发 Origin，本机开发源照常放行，两条链路都不受影响
  if (typeof origin === 'string' && origin && !originAllowed(origin)) {
    res.writeHead(403, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'forbidden', message: 'origin not allowed' }))
    return
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname
  // iTab 新标签页是打包过的 Chrome 扩展，代码搬不动，但页面本体是纯静态站点 ——；解压到用户数据根 home-itab/ 后从这里伺服，AI 浏览器的新标签直接开它（http 免中文路径）；⚠ 必须免鉴权：webview 导航带不了 Authorization 头（与 /api/health 同级的豁免；内容是本机 127.0.0.1 only 的用户自放静态文件，风险面与直接双击打开相同）
  if (path === '/itab' || path === '/itab/' || path.startsWith('/itab/')) {
    const rel = path === '/itab' || path === '/itab/' ? 'newtab.html' : decodeURIComponent(path.slice('/itab/'.length))
    const root = pathMod.join(PRIVATE_ROOT, 'home-itab')
    const file = pathMod.resolve(root, rel)
    if (!isInsideRoot(root, file)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return
    }
    // 与媒体那两份同键零冲突、只是覆盖不同（它缺视频/音频，另两缺网页与字体）。
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<meta charset="utf-8"><body style="font-family:system-ui;background:#1f1f21;color:#eee;padding:40px">home-itab 目录没就位：把 iTab 扩展解压到 <code>~/.aziya/home-itab/</code>（newtab.html 必须在其中），然后重启应用。</body>')
        return
      }
      const ext = pathMod.extname(file).toLowerCase()
      res.writeHead(200, { 'Content-Type': contentTypeByExt(ext) })
      res.end(fs.readFileSync(file))
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('read failed: ' + String((e as Error)?.message || e))
    }
    return
  }
  // -1: 鉴权门 —— OPTIONS 预检与公开探针 /api/health 免 token
  if (path !== '/api/health') {
    const t = tokenFromRequest(req)
    if (!tokenMatches(t, EXPECTED_TOKEN)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized', message: 'missing or invalid token' }))
      return
    }
  }
  // Agent 自测实验页：webview 导航带不了 Authorization 头，用 ?token= 与全局鉴权同一条口；（与头像图片同一条通道）；只回一份固定 HTML，不读盘、不反射查询参数
  if (req.method === 'GET' && path === '/api/browser-selftest/lab') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(BROWSER_SELFTEST_LAB_HTML)
    return
  }
  const q = url.searchParams

  // GET /api/agent-default-model —— DSH(DeepSeek harness) 默认模型的唯一读取口。
  // 真相源在 harness 的 cordis.patch.yml（agent-default-model 段），本仓不写死模型名；
  // 官方升级改那行 -> 这里 TTL 到期后自动跟随。读不到返回 source='fallback' 如实标注。
  if (req.method === 'GET' && path === '/api/agent-default-model') {
    return send(res, 200, { ok: true, ...readDshDefaultModel() })
  }

  // `POST /api/logs/ui` —— 界面日志落盘统一口（2026-12-04 补上缺失的路由：前端 addExecutionLog 的文件 sink 与预检 persistLog 一直在 POST，本仓后端此前没人接 ⇒ dev 态这一路整条是死的）；body { entries: [...] } 逐行 JSONL 追加 <私有根>/logs/ui-YYYY-MM-DD.log；每条自带 page（工作流）/type/nodeId，不带 ts 的以服务器时刻为准
  if (path === '/api/logs/ui' && req.method === 'POST') {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      let entries: unknown[] = []
      try {
        const json = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}')
        if (Array.isArray(json?.entries)) entries = json.entries
      } catch { /* 坏 body 按 0 条处理，不回 5xx 打脸写日志的人 */ }
      const root = pathMod.dirname(SESSIONS_ROOT)
      let written = 0
      for (const e of entries) {
        if (!e || typeof e !== 'object') continue
        const rec = e as Record<string, unknown>
        const tsNum = typeof rec.ts === 'number' ? rec.ts : (typeof rec.ts === 'string' && rec.ts ? new Date(rec.ts).getTime() : NaN)
        const now = Number.isFinite(tsNum) ? tsNum : undefined
        const { ts: _t, ...fields } = rec
        if (appendUiLog(root, fields, now as number | undefined)) written++
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, written }))
    })
    return
  }
  // `GET /api/logs/ui?date=YYYY-MM-DD&tail=N` —— 日志窗拉文件存量（后端直写的预检/技能扫描只落文件、不经跨窗广播，窗口不读文件就永远看不见；date 必须是 YYYY-MM-DD，防路径穿越）
  if (path === '/api/logs/ui' && req.method === 'GET') {
    const date = String(q.get('date') || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'bad date' }))
      return
    }
    const tail = Math.min(1000, Math.max(1, Math.trunc(Number(q.get('tail')) || 300)))
    const file = uiLogFileOf(pathMod.dirname(SESSIONS_ROOT))
    const fileForDate = pathMod.join(pathMod.dirname(file), `ui-${date}.log`)
    let rows: unknown[] = []
    try {
      const text = fs.existsSync(fileForDate) ? fs.readFileSync(fileForDate, 'utf-8') : ''
      const lines = text.split('\n').filter((l) => l.trim())
      for (const line of lines.slice(-tail)) {
        try { rows.push(JSON.parse(line)) } catch { /* 半行（写盘中被读到）跳过 */ }
      }
    } catch { rows = [] }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, date, rows }))
    return
  }

  // `DELETE /api/logs/ui?date=YYYY-MM-DD` —— 「清空」必须落到文件：只清界面内存的话，日志窗每 15 秒 tail 一次就把清掉的行又灌回来（2026-12-14 用户实拍：清空后仍显示两小时前的时间）
  if (path === '/api/logs/ui' && req.method === 'DELETE') {
    const date = String(q.get('date') || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'bad date' }))
      return
    }
    const ok = truncateUiLog(pathMod.dirname(SESSIONS_ROOT), date)
    res.writeHead(ok ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok, date }))
    return
  }

  // `GET /api/comfy/engine/last-run` —— 上一轮跑图的逐帧轨迹（只读诊断口）；用户只看到"卡住"），现场就彻底消失了，连"到底报没报错、卡在哪一颗"都无从查起；这里只记**最近一轮**的帧（带相对毫秒），不落盘、不含图内容，够答"它跑到哪、说了什么"
  if (path === '/api/comfy/engine/last-run' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(lastEngineRun || { note: '还没有跑过图（这一进程里）' }))
    return
  }
  // `POST /api/comfy/engine/prompt` —— 界面上按 ▶ 那一路的本地引擎落点；浏览器里的 executeGraph 跑到末端「储存图片」时，那片 Node 引擎叶它引不动（求值期就抛）；判据与三条边界（只收编译图 / 不回退提交 / 引擎起不来就点名）在 mock/routes-comfy-engine.ts
  if (path === '/api/comfy/engine/prompt' && req.method === 'POST') {
    // `?stream=1` = 走 SSE 逐帧回报「现在算到哪一颗」（界面那条 ▶ 用）；不带的调用方（MCP/机器面/既有锁）拿到的响应与旧版逐字节相同
    const wantStream = /[?&]stream=1(&|$)/.test(url.search || '')
    // 一颗的等待预算：默认 900 秒够图像链，但视频链里 `SelfLiftH3Sampler` 一颗就要二十几分钟；界面上就是「跑到一半说没就没」。调用侧可带 `?nodeTimeoutMs=`；不是目标值；真跑多久仍由引擎决定
    const nodeTimeoutMs = Math.min(14_400_000, Math.max(0, Math.trunc(Number(url.searchParams.get('nodeTimeoutMs')) || 0)))
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', async () => {
      const sendJson = (code: number, data: unknown): void => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(data))
      }
      // 对端走了就置 dead：后续帧静默丢弃，绝不让"浏览器关了标签"把后端带崩
      let dead = false
      // `start` 只有一个意思"这一轮开始了"：本层为了不让首帧黑屏抢发过一次，路由层验完图还会再发一次；⇒ 不去重的话，界面日志板上就是两条一模一样的"启动中"（实测出现过）
      let sentStart = false
      lastEngineRun = { startedAt: Date.now(), endedAt: null, nodes: 0, frames: [] }
      const frame = (f: unknown): void => {
        if (dead) return
        // 轨迹只留读数，不留图（帧里本来也只有 id/序号/耗时）。上限 400 帧：一次 30 步 × 多颗采样器的长图会到几百帧，超了就把开头挤掉（最新的最重要）
        try {
          const rec = lastEngineRun
          if (rec) {
            rec.frames.push({ t: Date.now() - rec.startedAt, ...(f as Record<string, unknown>) })
            if (rec.frames.length > 400) rec.frames.splice(0, rec.frames.length - 400)
            if ((f as { type?: string })?.type === 'done' || (f as { type?: string })?.type === 'error') rec.endedAt = Date.now()
          }
        } catch { /* 记录坏了不许影响这一轮 */ }
        if ((f as { type?: string } | null)?.type === 'start') {
          if (sentStart) return
          sentStart = true
        }
        try { res.write(`data: ${JSON.stringify(f)}\n\n`) } catch { dead = true }
      }
      if (wantStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        })
        // 这段如果屏幕上没有字，用户看到的就是"点了没反应"。
        frame({ type: 'start' })
      }
      // 心跳：一颗 UNETLoader 装 10GB 模型能占几分钟，中间必须持续有字
      const startedAt = Date.now()
      const beatTimer = wantStream
        ? setInterval(() => frame({ type: 'beat', elapsedMs: Date.now() - startedAt }), 15_000)
        : null
      try {
        const eng = await import('../node-packages/common/comfy-engine.ts')
        const handled = await handleComfyEngineRoutes(
          {
            resolve: () => eng.resolveEngine(),
            run: async (graph, log, onNode, onBegin, onStep) => {
              if (lastEngineRun) lastEngineRun.nodes = Object.keys(graph || {}).length
              const split = eng.handOffTeLeg(graph)
              if (split.note) log(split.note)
              const r = await eng.runApiGraph(split.graph as Record<string, { class_type: string, inputs: Record<string, unknown> }>, {
                log,
                supplied: split.supplied,
                ...(nodeTimeoutMs ? { perNodeTimeoutMs: nodeTimeoutMs } : {}),
                // 界面上那一块日志板要看得见"现在算到哪一颗"—— 不接这一位，一次 5 分钟的跑图；在界面上就是"点了没反应"（这一族被点过名：机器面绿不等于界面能用）
                onNodeBegin: onBegin,
                onNode: (id, info) => {
                  log(`[本地引擎] ${info.index}/${info.total} ${info.classType}（节点 #${id}）· ${(info.ms / 1000).toFixed(1)}s`)
                  onNode?.(id, info)
                },
                // 采样步：KSampler 一颗能跑几十秒到几分钟，期间只有这一路读数在动；（ComfyUI 界面上那条会走的条就是采样步，不是"第几颗节点"）；这里**不写日志板**：8~30 步各打一行会把日志刷没，进度条本身才是那个读数
                onStep,
              })
              return { ok: r.ok, promptId: r.promptId, error: r.error, images: r.images, ran: r.ran, via: 'local-engine' }
            },
          },
          {
            method: req.method || 'POST', path, body: Buffer.concat(chunks), res,
            send: (_r, code, data) => sendJson(code, data),
            log: (m) => console.log('[comfy-engine]', m),
            ...(wantStream ? { streamFrame: frame } : {}),
          },
        )
        if (!handled) {
          const miss = { ok: false, error: '这条口没被认出来（路由判据改了？）', images: [], ran: 0, promptId: '', via: '' }
          if (wantStream) frame({ type: 'error', status: 404, result: miss })
          else sendJson(404, miss)
        }
      } catch (e) {
        const bad = { ok: false, error: `这一口自己坏了：${String((e as Error)?.message || e)}`, images: [], ran: 0, promptId: '', via: '' }
        if (wantStream) frame({ type: 'error', status: 500, result: bad })
        else sendJson(500, bad)
      } finally {
        if (beatTimer) clearInterval(beatTimer)
        if (wantStream) { try { res.end() } catch { /* 已断 */ } }
      }
    })
    return
  }

  // api/comfy/proxy/* → ComfyUI 上游（COMFY_UPSTREAM，缺省 comfyUpstreamBase()）；在 createServer 层分流 = 上下行字节直走 Buffer（handle 的 JSON 字符串通道对二进制有损；头像教训同源）；鉴权沿用上方 token 门，不豁免
  if (path.startsWith('/api/comfy/proxy/')) {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (c) => {
      if (tooLarge) return
      size += c.length
      if (size > MAX_ASSET_BYTES) { tooLarge = true; chunks.length = 0; return }
      chunks.push(c)
    })
    req.on('end', async () => {
      if (tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
        return res.end(JSON.stringify({ ok: false, error: 'too_large', limit: MAX_ASSET_BYTES }))
      }
      try {
        // 自动拉起分流提取到 comfy-autostart.ts（纯逻辑可单测）——；上游不可达且回环 → 先拉起再重试转发；非回环绝不误起本机进程；失败按端点给人话/503；先定「这一轮打谁」再转发 —— 缺省 8190 会打到自家 llama-server 上；（K2 出不了图/报错指向错对象的真因，判据与来由见 comfy-proxy.ts 的 resolveComfyUpstream）
        const comfySettings = loadComfySettings()
        // extraCandidates = 我们自己拉起那台的记录 upstream（启动换过口的新实例就住那里，排最前）
        const recorded = recordedComfyUpstream()
        const picked = await resolveComfyUpstream({ configured: comfySettings.upstream, extraCandidates: recorded ? [recorded] : [] })
        const proxyReq = {
          method: req.method,
          subPathQuery: path.slice('/api/comfy/proxy'.length) + (url.search || ''),
          headers: req.headers,
          body: Buffer.concat(chunks),
        }
        // 自动拉起只在「打我们自己的那份运行时」（= 缺省上游）时才有意义：用户显式指的/探到的那台，起不了也不该由我们起（那是别人的进程，§0 硬规则）
        const out = picked.base === comfyUpstreamBase()
          ? await proxyWithAutostart(picked.base, proxyReq, comfySettings)
          : await forwardComfyProxy(picked.base, proxyReq)
        try { res.setHeader('X-Comfy-Upstream', `${picked.base} (${picked.source})`) } catch { /* 头已发出，忽略 */ }
        // 每次节点重渲染都重走「上游 webp 重编码 + 全量传输」（ComfyUI 原生前端带缓存头；是两端口观感差距的主因之一）。只缓存 GET /view 的 2xx 媒体响应；/prompt、/history；等动态端点维持 no-store。max-age=60 的 stale 窗口只影响「同名覆盖」罕见场景；上传/产物文件名天然随内容变，URL 变缓存自然失效
        const proxySubPath = path.slice('/api/comfy/proxy'.length).split('?')[0]
        const cacheableMedia =
          req.method === 'GET' &&
          out.status === 200 &&
          proxySubPath === '/view' &&
          /^(image|video)\//.test(String(out.contentType || ''))
        res.writeHead(out.status, {
          'Content-Type': out.contentType,
          'Cache-Control': cacheableMedia ? 'public, max-age=60' : 'no-store',
        })
        res.end(out.body)
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: 'proxy_internal', message: String((e && e.message) || e) }))
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 二进制上行（头像）必须**单独收 Buffer**。下方 JSON 通道用 `body += c`；字符串累加 —— Buffer 经隐式 utf8 转换是**有损**的（非法字节变 U+FFFD）；图片一旦走那条路，落盘就是坏图。故在 JSON 通道之前分流
  if (req.method === 'PUT' && isAvatarUploadPath(path)) {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > MAX_AVATAR_BYTES) {
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: 'too_large', limit: MAX_AVATAR_BYTES }))
    }
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (c) => {
      if (tooLarge) return
      size += c.length
      if (size > MAX_AVATAR_BYTES) { tooLarge = true; chunks.length = 0; return }
      chunks.push(c)
    })
    req.on('end', () => {
      if (tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
        return res.end(JSON.stringify({ error: 'too_large', limit: MAX_AVATAR_BYTES }))
      }
      try {
        handleAvatarUpload(path, q, Buffer.concat(chunks), req.headers, res)
      } catch (e) {
        console.error('[mock] 头像上传异常:', e)
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: '内部错误: ' + String((e && e.message) || e) }))
        } else {
          try { res.end() } catch { /* 已响应 */ }
        }
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 附件二进制上行：**大文件不许走 base64 JSON**。512MB 视频 → 683MB 字符串；（`body += c` 无上限）→ Buffer.from 再解出 512MB，峰值 >1.5GB = 主进程 OOM = 整个应用崩；收字节的成本应当是 O(chunk) 而不是 O(1.5N)，做法与上面 avatar 那一段逐字同构；JSON 口仍保留给小程序/工具面（小的图够用），但那里另有一道上限
  if (req.method === 'POST' && path === '/api/knowledge/assets' &&
    /^application\/octet-stream/i.test(String(req.headers['content-type'] || ''))) {
    // 上限**按型**（与 kb-assets 写口同一对常量、同一个三目）：一张 300MB 的 .png 现在收流前就被拒；而不是先白吃 300MB 再在 writeKbAsset 里被判 too_large
    const cap = kbAssetCapOf(q.get('name') || '')
    const declared = declaredContentLength(req.headers['content-length'])
    if (declared > cap) {
      return sendUploadJson(res, 413, {
        ok: false, error: 'too_large', limit: cap,
        message: `这个文件超过附件口对这一型的 ${cap / 1024 / 1024}MB 上限`,
      })
    }
    // 收流状态机在 kb-assets 那片叶里（`makeUploadCollector`）：封顶那一刻只回一次 'overflowed'；此后每格 'discarded' —— 413 只在这里回一次，不会往已发送的响应上再 writeHead
    const up = makeUploadCollector(cap)
    req.on('data', (c) => {
      if (up.push(c) !== 'overflowed') return
      // 超限**当场收口**：chunked 时客户端没有 content-length，上面那道预检拿不到数；512MB 的流不能走完整条链路才回 413 —— 带宽与连接都白占；响应写完再 destroy：先保证客户端拿到原因，再断掉这条流
      sendUploadJson(res, 413, { ok: false, error: 'too_large', limit: cap, message: '这个文件超过附件口对这一型的上限' })
      res.on('finish', () => { try { req.destroy() } catch { /* 已经断了 */ } })
    })
    req.on('end', () => {
      if (up.overflowed) return // 已经回过 413 并断了流
      try {
        const name = q.get('name') || ''
        const r = writeKbAsset(GLOBAL_KB_ROOT, name, up.take(), q.get('folder') || '')
        if (!r.ok) {
          const status = r.error === 'too_large' ? 413 : r.error === 'denied' || r.error === 'bad_name' || r.error === 'empty' ? 400 : 500
          return sendUploadJson(res, status, { ok: false, error: r.error, message: r.message, name })
        }
        return sendUploadJson(res, 200, { ok: true, path: r.path, name: r.name, bytes: r.bytes })
      } catch (e) {
        return sendUploadJson(res, 500, { ok: false, error: 'io', message: String((e && e.message) || e) })
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 附件 JSON(base64) 口的**收流前**预算：那条通道是 `body += c` 无上限字符串累加；在 handle 里判「收完之后有多长」等于峰值已经付过（683MB 早进堆了）。content-length；是唯一能在收流前拿到的信号；chunked（无声明）过不了这一关，仍由 handle 里的长度判兜底
  if (req.method === 'POST' && path === '/api/knowledge/assets') {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > KB_ASSET_JSON_BASE64_MAX) {
      return sendUploadJson(res, 413, {
        ok: false, error: 'too_large', limit: KB_ASSET_JSON_BASE64_MAX,
        message: `这条 JSON 口只收 ${Math.round(KB_ASSET_JSON_BASE64_MAX / 1024 / 1024)}MB 的 base64；大文件请走二进制口（同一路径 + content-type: application/octet-stream，上限 ${KB_MEDIA_MAX_BYTES / 1024 / 1024}MB）`,
      })
    }
  }

  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    let json = {}
    try {
      json = body ? JSON.parse(body) : {}
    } catch {
      /* ignore */
    }
    // （一个畸形请求即可打挂 8787）。现在统一捕获 → 结构化 500，进程存活。
    try {
      handle(req.method, path, q, json, res, req)
    } catch (e) {
      console.error('[mock] 路由处理异常:', req.method, path, e)
      if (!res.headersSent) {
        send(res, 500, { ok: false, error: '内部错误: ' + String((e && (e as any).message) || e) })
      } else {
        try { res.end() } catch { /* 已响应，忽略 */ }
      }
    }
  })
})

function send(res, code, obj, raw = false) {
  // 2026-12-14 韧性护栏：偶发双发（实测 GET /api/app-bridge/drain 走出 ERR_HTTP_HEADERS_SENT「路由处理异常」刷进错误日志）—— headers 已发就放弃这一次写：响应已经出去了，再写只会炸成假报错误导排障；打一行 warn 留痕即止
  if (res.headersSent) {
    try { console.warn(`[mock] 双发拦截：${res.req?.method || '?'} ${res.req?.url || '?'} 已响应过，忽略本次 ${code}`) } catch { /* res.req 缺席不拦日志 */ }
    return
  }
  res.writeHead(code, {
    'Content-Type': raw ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    // 禁止浏览器缓存 GET 响应，避免「写入后读回旧值」导致前端状态不刷新
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
  })
  res.end(raw ? obj : JSON.stringify(obj))
}


// ---------- 面板 mock 数据（桥接 / 动态 / 自动化 / 技能） ----------
const bridgePlatforms = [
  { key: 'feishu', order: 10, label: '飞书' },
  { key: 'dingtalk', order: 20, label: '钉钉' },
  { key: 'telegram', order: 30, label: 'Telegram' },
  { key: 'whatsapp', order: 40, label: 'WhatsApp', settingsEnabled: false },
  { key: 'qq', order: 50, label: 'QQ' },
  { key: 'wechat', order: 60, label: '微信' },
]
const bridgeStatusMap = {
  feishu: { configured: true, status: 'connected' },
  dingtalk: { configured: true, status: 'off' },
  telegram: { configured: false },
  whatsapp: { configured: false },
  qq: { configured: false },
  wechat: { configured: false },
}
const bridgeSessionsMap = {
  feishu: [
    { key: 'feishu:alice', name: 'Alice（飞书）', time: '10:24', last: '方案我已经发你邮箱了～' },
    { key: 'feishu:bob', name: 'Bob（飞书）', time: '昨天', last: '明早同步一下进度' },
  ],
  dingtalk: [{ key: 'dingtalk:team', name: '研发群', time: '09:02', last: '【日报】今日计划已提交' }],
}
const bridgeMessagesMap = {
  'feishu:alice': [
    { role: 'them', text: '在吗？帮我看看这个 PR 的冲突怎么解', time: '10:20' },
    { role: 'me', text: '稍等，我拉一下分支看看差异。', time: '10:21' },
    { role: 'them', text: '方案我已经发你邮箱了～', time: '10:24' },
  ],
  'feishu:bob': [
    { role: 'them', text: '明早 10 点同步进度可以吗？', time: '昨天' },
    { role: 'me', text: '可以，我准备好 demo。', time: '昨天' },
  ],
  'dingtalk:team': [
    { role: 'them', text: '【日报】今日计划已提交，请查收。', time: '09:02' },
    { role: 'me', text: '收到，已阅。', time: '09:05' },
  ],
}

// 三态打包一个文档落 data/memory-state/mcp.json（用户手配 connector 重启全回种子已是历史）；预置清单只放 wq-factors（WQ 因子研究后端可编程执行入口），其余连接器仍从零开始

const activities = []
const activitySessions = {}
const _ACTIVITIES_RETIRED = [
  { id: 'act-1', type: 'cron', title: '每日研究简报', timestamp: '2026-07-27T08:00:00', agentId: 'researcher', agentName: '研究员', summary: '已生成今日研究简报（3 条热点）', status: 'running', sessionFile: 'mock/session-kyoto', startedAt: '2026-07-27T08:00:00', finishedAt: null, label: 'cron 0 8 * * *' },
  { id: 'act-2', type: 'heartbeat', title: '系统心跳巡检', timestamp: '2026-07-27T07:30:00', agentId: 'mock', agentName: 'Mock Agent', summary: '心跳异常：桥接服务未响应', status: 'error', sessionFile: null, startedAt: '2026-07-27T07:30:00', finishedAt: '2026-07-27T07:30:12', label: 'heartbeat' },
  { id: 'act-3', type: 'other', title: '网页内容抓取', timestamp: '2026-07-26T22:10:00', agentId: 'writer', agentName: '写手', summary: '抓取并归档 12 篇文章', status: 'done', sessionFile: 'mock/session-debug', startedAt: '2026-07-26T22:10:00', finishedAt: '2026-07-26T22:14:30', label: 'manual' },
]
const _ACTIVITY_SESSIONS_RETIRED = {
  'act-1': [
    { role: 'user', text: '生成今日研究简报。' },
    { role: 'assistant', text: '已汇总 3 条研究热点：\n1. 多模态模型新进展\n2. 端侧推理优化\n3. 评测基准更新', mood: '📚' },
  ],
  'act-3': [
    { role: 'user', text: '抓取这些链接并归档。' },
    { role: 'assistant', text: '已抓取 12 篇文章并写入知识库「采集」。', mood: '✅' },
  ],
}

// aziya 空壳裁定: 不预置任何定时任务。
const CRON_JOBS_SEED = []
const _CRON_JOBS_SEED_RETIRED = [
  { id: 'job-1', type: 'cron', enabled: true, label: '每日研究简报', prompt: '生成今日研究简报', schedule: '0 8 * * *', nextRunAt: '2026-07-28T08:00:00', lastRunAt: '2026-07-27T08:00:00', actorAgentId: 'researcher' },
  { id: 'job-2', type: 'every', enabled: false, label: '整点喝水提醒', prompt: '提醒我喝水', schedule: 3600, nextRunAt: null, lastRunAt: null, actorAgentId: 'mock' },
  { id: 'job-3', type: 'at', enabled: true, label: '周五周报', prompt: '整理本周工作周报', schedule: '0 18 * * 5', nextRunAt: '2026-07-31T18:00:00', lastRunAt: '2026-07-24T18:00:00', actorAgentId: 'coder' },
]
// （数据本地化 Phase G）：cron 任务清单落 data/memory-state/cron-jobs.json；增删改全部原地操作（push/splice/Object.assign），保持数组引用一致，改完即 persistCron()
const cronJobs: typeof CRON_JOBS_SEED = loadOrSeedState(MEMORY_STATE_ROOT, 'cron-jobs', CRON_JOBS_SEED)
function persistCron() { persistState(MEMORY_STATE_ROOT, 'cron-jobs', cronJobs) }

// ---------- 技能（：落盘为唯一真相源） ----------；原 `skillsByAgent` 是模块级硬编码名单，键还是 researcher/coder/writer 这类早已不存在；的助手 id，POST /api/skills/install 也只往内存数组 push 一行假记录 —— 用户真正上传的；技能从头到尾没进过磁盘（正文活在浏览器 localStorage，清缓存即丢）。现在：<私有根>/skills/<名>/SKILL.md   每技能一个目录（frontmatter name/description + 正文模板）；settings/skills-state.json      启停与已删除名单（扩展技能也在名单管辖内，它无正文文档）；（仓库里的 data/skills 是可入库的编辑语料，不是运行时读的那一格 —— 起技能整根在私有根）
const skillsBoot = loadSkillsFrom(GLOBAL_SKILL_ROOT, SKILL_STATE_FILE)
let skillRecords = skillsBoot.skills
// 技能域拆出路由经它保住 `let skillRecords` 重绑定语义 (见 mock/routes-skills.ts)
function removeSkillRecord(rec) { skillRecords = skillRecords.filter((x) => x !== rec) }
/* 2026-11-08：扫描结果必须可见 —— 汇总一行 + 每个被跳过的技能一行（六类原因）；走既有业务日志通道（<私有根>/logs/ui-*.log，网页日志面板可读），不弹界面提示 */
function logSkillScan(skipped) {
  const summary = `技能扫描 ${GLOBAL_SKILL_ROOT}：注册 ${skillRecords.length} 支，跳过 ${skipped.length} 项`
  console.log(`[mock] ${summary}`)
  const root = pathMod.dirname(SESSIONS_ROOT)
  appendUiLog(root, { level: 'info', page: 'skills', external: true, message: summary })
  for (const item of skipped) {
    const kept = item.kept ? `；保留 ${item.kept}` : ''
    appendUiLog(root, { level: 'warning', page: 'skills', external: true, message: `技能未进入清单：${item.path}（${item.reason}${kept}）` })
  }
}
logSkillScan(skillsBoot.skipped)
let skillState = skillsBoot.state
function persistSkillState() {
  try {
    writeSkillState(SKILL_STATE_FILE, skillState)
  } catch (e) { console.error('[mock] 技能状态落盘失败:', String(e)) }
}
/* 对外技能视图 = 盘上文档 + 名单叠加；agentId 且该助手配了 `skills.enabled` 白名单时按白名单过滤（作用域；空/未配 = 不限制）；未配作用域的启停只动全局名单，服务端不凭空展开白名单 */
function skillViews(agentId = '') {
  const all = skillRecords
    .filter((r) => !skillState.removed.includes(r.name))
    .map((r) => ({
      name: r.name,
      description: r.description,
      template: r.template,
      dir: r.dir,
      source: 'custom',
      enabled: skillState.enabled[r.name] !== false,
    }))
  const scope = agentId && agentId !== '__all__' ? agentConfigs[agentId]?.skills?.enabled : null
  return Array.isArray(scope) && scope.length ? all.filter((s) => scope.includes(s.name)) : all
}
// bundlesByAgent 僵尸域已删（硬编码内存假名单，两路由在客户端的包装全库零调用——见卡调研记录）
let configStore = { desk: { heartbeat_master: true } }

// 插件：已安装 + 市场清单（：单文档 data/memory-state/plugins.json，两数组原地增删改保持引用一致）
const PLUGINS_SEED = {
  installed: [],
  marketplace: [],
}
const pluginsState = loadOrSeedState(MEMORY_STATE_ROOT, 'plugins', PLUGINS_SEED)
const installedPlugins = Array.isArray(pluginsState.installed) ? pluginsState.installed : PLUGINS_SEED.installed
const marketplacePlugins = Array.isArray(pluginsState.marketplace) ? pluginsState.marketplace : PLUGINS_SEED.marketplace
pluginsState.installed = installedPlugins
pluginsState.marketplace = marketplacePlugins
function persistPlugins() { persistState(MEMORY_STATE_ROOT, 'plugins', pluginsState) }

// ---------- 节点编辑器 /object_info 数据（Agent 节点类型）----------；定义单一真相源 —— alphaNodes 由 nodes/*/node.json 装配 (消灭手写字典)
const alphaNodes = ALPHA_NODES

// 聚合所有已配置 provider 的模型，注入 LLM调用 节点 model 下拉 —— 使下拉真实反映「设置」里的模型服务；'gpt-4o'，于是用户在设置里删什么都白删 —— 画布那一栏永远有那 14 个名字。合并/去重/永久隐藏的规则；走 lib/providers.ts 的 providerModelsOf（与三处前端下拉同一份实现）
function aggregateLlmModelOptions() {
  const set = new Set()
  for (const p of Object.values(providersStore)) {
    for (const m of providerModelsOf(p)) if (m.id) set.add(m.id)
  }
  return Array.from(set).filter(Boolean)
}

// 返回注入模型候选后的 object_info 实时快照 (不污染 alphaNodes 缓存)
function objectInfoPayload() {
  const payload = JSON.parse(JSON.stringify(alphaNodes))
  const def = payload['LLM调用']
  if (def && def.input && def.input.required && def.input.required.model) {
    const meta = (def.input.required.model[1] && { ...def.input.required.model[1] }) || {}
    def.input.required.model = [aggregateLlmModelOptions(), { ...meta, allow_custom: true }]
  }
  return payload
}

// 子图蓝图持久化存储（settings/subgraphs.json，重启存活）
function loadSubgraphs(): Record<string, any> {
  try {
    const v = JSON.parse(fs.readFileSync(SUBGRAPHS_FILE, 'utf-8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch { return {} }
}
function persistSubgraphs() {
  try {
    if (!fs.existsSync(pathMod.dirname(SUBGRAPHS_FILE))) fs.mkdirSync(pathMod.dirname(SUBGRAPHS_FILE), { recursive: true })
    writeJsonAtomic(SUBGRAPHS_FILE, subgraphsStore)
  } catch (e) { console.error('[mock] 子图落盘失败:', String(e)) }
}
const subgraphsStore: Record<string, any> = loadSubgraphs()

// 生成产物落盘根（data/assets/，与 settings/subgraphs.json 同级）；常量 ASSETS_ROOT 已收口 runtime-data.ts（宪法 §4）

function handle(method, path, q, json, res, req) {
  // -3: 公开协议指纹端点（供 probePort 判定占用端口是否为本应用实例）；pid 一并回（与开机那行 `[mock] ... (pid=...)` 同一个理由）：壳侧要能核对「端口上站着的就是我拉起的那一个」；判据在 src/electron/shared/backend-health.ts 的 backendIdentityVerdict（热重启 / 身份读数都吃这一格）
  if (method === 'GET' && path === '/api/health') {
    return send(res, 200, {
      ok: true,
      app: 'aziya-shell',
      v: 2,
      pid: process.pid,
      version: APP_VERSION,
      contractVersion: SHELL_PACKAGE_CONTRACT_VERSION,
      shellPackages: {
        loaded: shellServerPackages.report.loaded,
        failed: shellServerPackages.report.failed,
        ignoredLegacy: shellServerPackages.report.ignored,
      },
      automation: {
        version: SHELL_AUTOMATION_VERSION,
        enabled: shellAgentAccessOn(),
        mcpUrl: `http://127.0.0.1:${PORT}/mcp`,
        toolsUrl: `http://127.0.0.1:${PORT}/api/automation/tools`,
        invokeUrl: `http://127.0.0.1:${PORT}/api/automation/invoke`,
        token: EXPECTED_TOKEN,
        authHeader: `Bearer ${EXPECTED_TOKEN}`,
      },
    })
  }
  if (method === 'GET' && path === '/api/env') {
    return send(res, 200, {
      dataRoot: DATA_ROOT,
      privateRoot: PRIVATE_ROOT,
      nodePackagesRoot: NODE_PACKAGES_ROOT || shellServerPackages.report.root,
      rootsMeta: ROOTS_META,
      version: APP_VERSION,
      contractVersion: SHELL_PACKAGE_CONTRACT_VERSION,
      shellPackages: {
        loaded: shellServerPackages.report.loaded,
        failed: shellServerPackages.report.failed,
        ignoredLegacy: shellServerPackages.report.ignored,
      },
      automation: {
        version: SHELL_AUTOMATION_VERSION,
        enabled: shellAgentAccessOn(),
        mcpUrl: `http://127.0.0.1:${PORT}/mcp`,
        toolsUrl: `http://127.0.0.1:${PORT}/api/automation/tools`,
        invokeUrl: `http://127.0.0.1:${PORT}/api/automation/invoke`,
        token: EXPECTED_TOKEN,
        authHeader: `Bearer ${EXPECTED_TOKEN}`,
      },
    })
  }
  if (handleEnvRoutes({ method, path, q, res, send, contextLimitOf: (m, p) => llmRt.contextLimitOf(m, p), contextLimitForCrop: (m, p) => llmRt.contextLimitForCrop(m, p) })) return
  if (path === '/api/voice/capability' || path === '/api/voice/transcribe'
    || path === '/api/voice/model' || path === '/api/voice/model/state'
    || path === '/api/voice/model/download' || path === '/api/voice/model/cancel'
    || path.startsWith('/api/tts/')) {
    void handleVoiceRoutes({ method, path, res, send, json, providers: providersStore })
      .then((handled) => { if (!handled) send(res, 404, { ok: false, error: '这条语音口没被认出来' }) })
      .catch((e) => send(res, 500, { ok: false, error: `语音这一口自己坏了：${String((e as Error)?.message || e)}` }))
    return true
  }
  // ── 多 Agent 中枢（registry 读写 + CDP 探测/投递）：整体外移 routes-agent-hub.ts，行为零改动 ──；---- platform-04-1 V3: 生成产物登记最小版（04-4 media-assets 归位时替换宿主）----
  if (method === 'POST' && path === '/api/assets') {
    const r = saveAsset(ASSETS_ROOT, json.name, json.dataBase64)
    return send(res, r.ok ? 200 : 400, r)
  }
  if (method === 'GET' && path.startsWith('/api/assets/')) {
    let rel = ''
    try {
      rel = decodeURIComponent(path.slice('/api/assets/'.length))
    } catch { /* 畸形编码 → not_found */ }
    const a = rel ? readAsset(ASSETS_ROOT, rel) : null
    if (!a) return send(res, 404, { ok: false, error: 'not_found' })
    res.writeHead(200, { 'Content-Type': a.contentType, 'Cache-Control': 'no-store' })
    return res.end(a.buf)
  }
  // 输入文档：上传即归档 inputDir（真相源）+ 拷贝一份进 ComfyUI input/（运行副本）；输出文档：SaveVideo 产物从 ComfyUI output/ 经 /view 取回归档 outputDir；── 静态取图：`/media/inputs/<file>` 与 `/media/outputs/<file>` ──；前端 `archivedInputUrl`（comfy-media-url.ts:100）一直在拼这两个地址；它只能退到 `/api/comfy/proxy/view`（转发 ComfyUI 8188）⇒ ComfyUI 没跑就还是空
  if (method === 'GET' && (path.startsWith('/media/inputs/') || path.startsWith('/media/outputs/'))) {
    const inputs = path.startsWith('/media/inputs/')
    const prefix = inputs ? '/media/inputs/' : '/media/outputs/'
    const dir = inputs
      ? resolveVideoInputDir(process.env, loadComfySettings()).dir
      : resolveVideoOutputDir(process.env, loadComfySettings()).dir
    let name = ''
    try { name = decodeURIComponent(path.slice(prefix.length)) } catch { name = path.slice(prefix.length) }
    // 平铺的旧口径照旧（上传与归档都落平铺名），但**允许一层有界的相对子目录**：安全性走单一判据：`sanitizeMediaName`（最后一段）+ `resolveUnder`（根内与穿越），这一格不再自己写一遍；以前这一格是把 `..` 默默丢掉再解析 —— 合法路径（`video/xxx.mp4`）两边一样，只有越权输入变了
    const segs = name.replace(/\\/g, '/').split('/').filter(Boolean)
    if (!segs.length) return send(res, 400, { ok: false, error: 'bad_name' })
    const safe = sanitizeMediaName(segs[segs.length - 1])
    if (!safe) return send(res, 400, { ok: false, error: 'bad_name' })
    const file = resolveUnder(dir, [...segs.slice(0, -1), safe.file].join('/'))
    if (!file) return send(res, 400, { ok: false, error: 'bad_path' })
    let buf
    try { buf = fs.readFileSync(file) } catch (e) {
      return send(res, 404, { ok: false, error: 'not_found', message: String((e as Error)?.message || e), dir })
    }
    res.writeHead(200, {
      'Content-Type': mediaContentType(safe.file),
      'Content-Length': String(buf.length),
      // 图片内容按 URL 说话（带文件名），缓存一分钟 —— 拖进来同名覆盖时要能刷出来
      'Cache-Control': 'private, max-age=60',
    })
    return res.end(buf)
  }

  // 目录解析：env > comfy-settings.json inputDir/outputDir > 默认 data/media/inputs|outputs。
  if (method === 'GET' && path === '/api/media/inputs') {
    const r = resolveVideoInputDir(process.env, loadComfySettings())
    return send(res, 200, { ok: true, ...r, ...(listMediaDocs(r.dir, r.source, r.servedByMedia) as object) })
  }
  if (method === 'GET' && path === '/api/media/outputs') {
    const r = resolveVideoOutputDir(process.env, loadComfySettings())
    return send(res, 200, { ok: true, ...r, ...(listMediaDocs(r.dir, r.source, r.servedByMedia) as object) })
  }
  if (method === 'POST' && path === '/api/media/input/upload') {
    const inDir = resolveVideoInputDir(process.env, loadComfySettings())
    try { fs.mkdirSync(inDir.dir, { recursive: true }) } catch { /* saveInputDoc 内再兜底 */ }
    const saved = saveInputDoc(inDir.dir, json.name, json.dataBase64)
    if (!saved.ok) return send(res, 400, saved)
    // 拷贝运行副本进 ComfyUI input/（LoadImage/LoadVideo 只认那份）；ComfyUI 根不可用则如实降级 ——；data/ 里真相源已落盘，拷贝失败不回滚（消费方可手拷，错误带人话原因）
    const comfyRoot = resolveComfyRoot(process.env, loadComfySettings())
    // 源目录用**刚落盘的那一份**（inDir.dir），别让拷贝方再解析一遍设置 ——；两份口径不一致会出现「落在 data/ 却从 .aziya/ 去拷」，图永远进不了 ComfyUI input
    const copied = comfyRoot.exists
      ? copyIntoComfyInput(comfyRoot.root, String(saved.file), process.env, inDir.dir)
      : { ok: false as const, error: 'comfy_root_missing', message: `ComfyUI 根不存在: ${comfyRoot.root}` }
    return send(res, 200, {
      ok: true,
      file: saved.file,
      path: saved.path,
      url: saved.url,
      bytes: saved.bytes,
      dir: inDir.dir,
      comfyCopy: copied.ok ? { ok: true, file: copied.file, path: copied.path } : copied,
      comfyName: copied.ok ? copied.file : '',
    })
  }
  // P2 geo3d：浏览器本地出 glTF 字节后按内容寻址落盘（画布只拿 `<prefix>-<hash8>.<ext>` 句柄）；只做加法：不接管既有 /api/run/node，老前端仍可走旧通道
  if (method === 'POST' && path === '/api/media/geo3d/put') {
    const prefix = String(json?.prefix || 'geo3d-out').replace(/[^\w\-]/g, '_').slice(0, 40) || 'geo3d-out'
    const ext = String(json?.ext || 'glb').trim().toLowerCase()
    if (ext !== 'glb' && ext !== 'gltf') {
      return send(res, 400, { ok: false, error: 'bad_ext', message: `只收 glb / gltf（收到 ${ext || '(空)'}）` })
    }
    const b64 = String(json?.dataBase64 || '')
    if (!b64) return send(res, 400, { ok: false, error: 'empty_body', message: 'dataBase64 为空' })
    let bytes: Buffer
    try {
      bytes = Buffer.from(b64, 'base64')
    } catch (e) {
      return send(res, 400, { ok: false, error: 'bad_base64', message: String((e as Error)?.message || e) })
    }
    if (bytes.length > 20 * 1024 * 1024) {
      return send(res, 413, { ok: false, error: 'too_large', message: `产物 ${bytes.length} 字节超过 20MB 上限` })
    }
    const dir = pathMod.join(MEDIA_ROOT, 'geo3d')
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      /* writeFile 会再报 */
    }
    const file = `${prefix}-${hash8(bytes)}.${ext}`
    const abs = pathMod.join(dir, file)
    try {
      fs.writeFileSync(abs, bytes)
    } catch (e) {
      return send(res, 500, { ok: false, error: 'write_failed', message: String((e as Error)?.message || e) })
    }
    return send(res, 200, { ok: true, file, path: abs, url: mediaUrlPath(`geo3d/${file}`), bytes: bytes.length })
  }
  // P3 geo3d：外部 Blender 把 .blend/.fbx/.abc 转成内容寻址 .glb（只做**可选外部进程**桥）；只做加法：不接管既有加载链路；浏览器拿到 glb 句柄后仍走自己的 geo/import-gltf 解析；没装 Blender 时返回 200 + ok:false + code=BLENDER_UNAVAILABLE（UI 出人话，不伪造结果）
  if (method === 'POST' && path === '/api/geo3d/convert') {
    void import('../node-packages/geo3d/geo-blender-node.ts')
      .then((m) =>
        m.convertAssetToGlbNode({
          asset: String(json?.asset || ''),
          blender: String(json?.blender || ''),
          timeoutMs: Number(json?.timeout_s || 300) * 1000,
        }),
      )
      .then((r) => send(res, 200, r))
      .catch((e) => send(res, 500, { ok: false, error: 'convert_failed', message: String((e as Error)?.message || e) }))
    return true
  }
  if (method === 'POST' && path === '/api/media/outputs/collect') {
    const outDir = resolveVideoOutputDir(process.env, loadComfySettings())
    // handle 是同步函数 → fire-and-forget 异步回包（与 /api/comfy/deps 同款约定）
    void collectOutputVideo({
      outputDir: outDir.dir,
      // 产物先落临时目录再进输出目录（半截下载不污染真相源；解析与输入/输出同构）
      tempDir: resolveVideoTempDir(process.env, loadComfySettings()).dir,
      saveRef: (json.saveRef && typeof json.saveRef === 'object' ? json.saveRef : json) as Record<string, unknown>,
      comfyUpstream: comfyUpstreamBase(),
    })
      .then((got) => send(res, got.ok ? 200 : 400, got))
      .catch((e) => send(res, 500, { ok: false, error: 'collect_failed', message: String((e as Error)?.message || e) }))
    return true
  }
  // ---- nodes-06-7: Krea2 样式库只读端（降级结构化，不抛；数据不入库见 mock/krea2-styles.ts 头注）----
  if (method === 'GET' && path === '/api/krea2/styles') {
    return send(res, 200, readKrea2Styles())
  }
  // ---- platform-30 (M3): ComfyUI 本地模型设置 + 只读枚举（fs 全在 mock 侧；渲染进程零枚举）----；（comfyUI-llama-TE/nodes.py:205-208），所以「哪枚是投影件」必须由后端一处算完再给前端 ——；前端自己再写一遍正则，就是下一颗「图片档拿不到视觉塔」的成因。判据在 comfy-models.ts；我们自己的模型目录读数（设置页「选模型那个位置」下面那一格）；`reachable` 才是「这颗现在真拿得到」—— 指针指向的文件被挪走/删了会当场露出来
  if (method === 'GET' && path === '/api/models/store') {
    const storeRoot = ourModelsRoot()
    const { files, refs } = listStoreContents(storeRoot)
    const comfy = resolveComfyRoot(process.env, loadComfySettings())
    return send(res, 200, {
      ok: true,
      root: storeRoot,
      // 说清这一格是从哪来的：env 改过 ⇒ 整块目录可以指到别的盘；没改 ⇒ 隐私根下的默认位置
      rootSource: process.env.AZIYA_MODELS_DIR ? 'env' : 'default',
      comfyRoot: comfy.root,
      comfyExists: comfy.exists,
      files,
      refs,
    })
  }
  // 把一枚模型收进我们的目录。默认**只登记指针**（本机实测跨盘 link=EXDEV、symlink=EPERM；而复制一份 16.5GB 是凭空多占盘），`copy:true` 才是明确要实体文件。回包里 `mode` 说的是；实际做到的那一步**，不是请求做的那一步
  if (method === 'POST' && path === '/api/models/store/adopt') {
    const kind = String(json?.kind || '')
    const name = String(json?.name || '')
    const sourcePath = String(json?.sourcePath || '')
    if (!kind || !name || !sourcePath) return send(res, 400, { ok: false, error: 'bad_request', message: 'kind / name / sourcePath 三者都得给' })
    const r = adoptIntoStore({ kind, name, sourcePath, copy: json?.copy === true })
    return send(res, r.ok ? 200 : 400, { ...r, root: ourModelsRoot() })
  }
  // 整类收编 —— 把「现在只能从 ComfyUI 目录读到的那些」一次性登记进我们的目录；这就是用户那句「你把对应的模型读取出来，放到一个文件夹里」的落点：登记不占盘；之后模型放哪、ComfyUI 装没装，都不再影响我们的图能不能找到它
  if (method === 'POST' && path === '/api/models/store/adopt-comfy') {
    const kind = String(json?.kind || 'llm')
    const scan = scanComfyModels(process.env, loadComfySettings())
    if (!scan.ok) return send(res, 400, { ok: false, error: scan.reason, message: `ComfyUI 目录读不到（${scan.root}），没什么可收编` })
    const modelsDir = scan.modelsDir
    // 类型键 → 该去 models/ 下哪个目录：判据只有 COMFY_MODEL_TYPES 那一份，这里查表不另写
    const spec = COMFY_MODEL_TYPES.find((t) => t.key === kind)
    if (!spec) return send(res, 400, { ok: false, error: 'unknown_kind', message: `模型类型表里没有这一类：${kind}` })
    const items = filesForType(scan, kind).map((f) => ({ name: f.name, sourcePath: pathMod.join(modelsDir, f.dir, ...f.name.split('/')) }))
    const results = adoptMany({ kind, items, copy: json?.copy === true })
    const count = (m: string) => results.filter((x) => x.mode === m).length
    return send(res, 200, {
      ok: true,
      root: ourModelsRoot(),
      kind,
      total: results.length,
      // 五种模式各多少：界面上「收进来了」必须分得清是实体、链接还是指针，别报成一个数
      link: count('link'), symlink: count('symlink'), junction: count('junction'), copy: count('copy'), pointer: count('pointer'), already: count('already'),
      note: count('pointer') > 0 ? '其中只登记了指针（链接不可用且未开复制），模型文件仍在原处；要实体请带 copy:true 再收一次' : '',
    })
  }
  // 把「本机 models/LLM 里那颗 .gguf（+ 配套投影件）」在**我们自己的** 8190 上拉起来；（comfyUI-llama-TE/nodes.py:1085-1232，并按 mmproj 建视觉 chat_handler :1156-1173）；图片档更是被上游一句 `image input is not supported - hint: provide the mmproj` 挡死；起不再有独立二进制：模型的装载/卸载全归内置引擎（llama-inproc.ts）；空闲卸载那一格：GET 看现在设成几分钟，POST 改它（0 = 载上就一直占着，不睡眠）；节点族依赖自检（声明在节点包内；fs 口径常得、上游口径仅 ComfyUI 在跑时得）；泛化：?package=minimax-h3 分发到对应包的依赖表（缺省 krea2，老消费方零改动）；handle 是同步函数 → fire-and-forget 异步回包（保持"已处理"返回值约定不被 Promise 污染）；ComfyUI 运行时状态 / 启停（生命周期在 comfy-runtime.ts；handle 同步 → fire-and-forget 回包）；status: deep=1 才做 python 深探（约 10 秒，spawnSync 阻塞一瞬）；start: 幂等，可能等 120 秒（前端超时已放宽）；---- platform-26: 二进制媒体服务（头像等二进制资产）----；契约：GET /media/<kind>/[<id>/]<file>，物理根 = data/media/（见 mock/runtime-data.ts）；鉴权沿用 main 里的 token 门：`<img src>` 无法带 Authorization 头，前端由；resolveAvatarSrc() 以 `?token=` 查询参数带上（authTokenFromReq 已支持该通道）；不做 token 豁免** —— 后端 host 可为非回环，豁免等于把头像对局域网开放；不走 send()：该函数恒发 no-store 且 JSON 化，二进制与长缓存都要求独立响应头
  if (method === 'GET' && path.startsWith(MEDIA_URL_PREFIX)) {
    let rel = ''
    try {
      rel = decodeURIComponent(path.slice(MEDIA_URL_PREFIX.length))
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'bad_request', message: '路径编码非法' }))
    }
    // media/user/*          → .aziya/media/    （真人头像）；media/<其它>          → data/media/      （ComfyUI 上传/产出，共享）；URL 形状与配置里存的值**逐字节不变**（mediaUrlPath 未改），只是物理根不同 ——；前端 resolveAvatarSrc 与已落库的 /media/... 路径因此零迁移
    const abs = mediaAbsOf(rel)
    if (!abs) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'forbidden', message: '路径越权' }))
    }
    let buf
    try {
      buf = fs.readFileSync(abs)
    } catch {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'not_found', path: rel }))
    }
    res.writeHead(200, {
      'Content-Type': contentTypeFor(abs),
      'Content-Length': buf.length,
      // 文件名内含内容 hash → 换图即换 URL，可放心长缓存
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
    return res.end(buf)
  }
  // ---- object_info / 蓝图 / 子图 / 工作流文档 / 队列·历史 / prompt 下线 (拆至 mock/routes-workflow.ts) ----
  if (handleWorkflowMetaRoutes({ method, path, q, json, res, send, objectInfoPayload, subgraphsStore, persistSubgraphs, WORKFLOWS_ROOT, pageWorkflows, getPageWf })) return
  // ---- 自动化动作执行 + 审计 (拆至 mock/routes-automation.ts, 域内自闭环) ----；---- 壳内浏览器：主进程领帧的三条口 (拆至 mock/routes-shell-browser.ts, ) ----
  if (handleShellBrowserRoutes({ method, path, q, json, res, send })) return
  // ---- WQ 因子研究：挖掘会话引擎 (拆至 mock/routes-wq.ts) ----；---- WQ 平台官网面：alpha 核验 / 点塔提交 / 已提交清单 (拆至 mock/wq-platform.ts，) ----；---- WQ 因子研究：后端可编程执行端点 (拆至 mock/routes-wq-run.ts, MCP 工具转发目标) ----；---- 机器调用面通用端点 /api/run/*（只读+运行，§2.7；域专属 *-run.ts 到此为止） ----；---- 炒股域：真实行情/快照/模拟账户（妙想 MX Skill；拆至 mock/routes-stock.ts） ----；---- 节点 CRUD / 工作流状态 / 默认工作流(乐观锁) / 布局通道 / 列表 / 节点类型 (拆至 mock/routes-workflow.ts) ----
  if (handleNodeCrudRoutes({ method, path, q, json, res, send, pageOf, getPageWf, persistWorkflows, seedDefaultWorkflow, alphaNodes })) return
  // ---- 节点包外置根：列目录 / 发文件（拆至 mock/routes-node-packages.ts，第一步）----
  if (handleNodePackageRoutes({ method, path, q, res, send, json })) return
  // ---- .azpkg 导入（2026-12-07 分发标准）：渲染层 pickFile 拿到绝对路径 POST 过来；后端解压→契约闸→落盘→物化；needsForce = 同 id 已存在，前端二次确认后带 force 重发 ----
  if (path === '/api/node-packages/import' && method === 'POST') {
    const body = (json as { file?: unknown; force?: unknown; forceBlueprints?: unknown; allowBlueprintDowngrade?: unknown }) || {}
    try {
      const imp = importAzpkg({
        file: String(body.file ?? ''), force: body.force === true,
        existingBlueprints: subgraphsStore,
        forceBlueprints: body.forceBlueprints === true,
        allowBlueprintDowngrade: body.allowBlueprintDowngrade === true,
        availableTypes: [...Object.keys(ALPHA_NODES), ...Object.keys(shellServerPackages.executors)],
      })
      if (imp.ok && imp.blueprints?.length) {
        const merged = mergeDistributedBlueprints(subgraphsStore, imp.blueprints, { force: body.forceBlueprints === true, allowDowngrade: body.allowBlueprintDowngrade === true })
        for (const key of Object.keys(subgraphsStore)) if (!(key in merged.defs)) delete subgraphsStore[key]
        Object.assign(subgraphsStore, merged.defs)
        persistSubgraphs()
        imp.blueprintReport = merged.report
      }
      send(res, 200, imp)
    }
    catch (error) { send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
    return
  }
  // ---- 卸载节点包（删目录 + 清 package-data + 摘开启状态 + 重建登记表）；rescan 由面板触发 ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/?$/)
    if (m && method === 'DELETE') {
      try { send(res, 200, uninstallPackage({ slug: m[1] })) }
      catch (error) { send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
      return
    }
  }
  // ---- REQ-01 包事件缓冲补漏（断线/订阅前漏帧）：GET /api/node-packages/<slug>/events?since=<seq> ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/events$/)
    if (m && method === 'GET') {
      const since = Number(String((q as URLSearchParams)?.get?.('since') ?? '0')) || 0
      send(res, 200, { ok: true, ...drainPackageEvents(m[1], since) })
      return
    }
  }
  // ---- 节点包进程内调用口（2026-12-06 壳补 #1）：板 ctx.invoke → 本包 server.mjs 的 invoke(route, body, context)，不经 TCP；slug 必须命中已装载的 invoker（顺带挡路径穿越）----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/invoke$/)
    if (m && method === 'POST') {
      const entry = shellServerPackages.invokers[m[1]]
      if (!entry) { send(res, 404, { error: `包 ${m[1]} 未声明 server.mjs 的 invoke（或未装载）` }); return }
      const body = (json as { route?: unknown; body?: unknown }) || {}
      // handle() 不是 async：invoke 可能要等外部资源，异步段用 IIFE 包住，异常结构化 500 不炸进程
      void (async () => {
        try {
          const context = createShellServerContext(entry.root, shellServerHost, { slug: m[1] })
          const out = await entry.invoke(String(body.route ?? ''), body.body ?? null, context)
          send(res, 200, { ok: true, value: out === undefined ? null : out })
        } catch (error) {
          send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return
    }
  }
  // ---- 节点包板级持久化（2026-12-06 壳补 #4）：物理落点 <隐私根>/package-data/<id>/（R4 删包即净），替代包板用 localStorage ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/storage$/)
    if (m) {
      const dir = resolveUnder(shellServerPackages.report.root, m[1])
      if (!dir || !fs.existsSync(dir)) { send(res, 404, { error: `包 ${m[1]} 不在节点包根里` }); return }
      const store = createShellServerContext(dir).store
      if (method === 'GET') {
        const key = String((q as URLSearchParams)?.get?.('key') ?? '')
        try { send(res, 200, { ok: true, key, value: store.read(key) }) } catch (error) { send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
        return
      }
      if (method === 'POST') {
        const body = (json as { key?: unknown; value?: unknown }) || {}
        try { store.write(String(body.key ?? ''), body.value ?? null); send(res, 200, { ok: true }) } catch (error) { send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
        return
      }
    }
  }
  // ---- 单聊会话落盘 REST / 导入导出 (拆至 mock/routes-sessions.ts) ----
  if (handleSessionRoutes({ method, path, res, send, json, SESSIONS_ROOT })) return
  // ---- 外部 Hook：状态 / 执行（渲染层没有 spawn 权限，命令必须在后端跑）----

  // 完整手机端（继续聊天/工作台文件/扫码配对）未吸收，如实见 routes-mobile.ts 头注；数据管理（复刻 WorkBuddy）：只读报两个根的落盘位置, 归档仍走会话通道；统一壳自动化桥接与 MCP/HTTP 工具面
  // 智能体入口总开关（默认开）：显式关闭后本机 MCP / HTTP 自动化与 app-bridge 直接 submit 一律拒绝
  if (isAgentEntryPath(path) && !shellAgentAccessOn()) {
    return send(res, 403, { ok: false, error: '智能体访问已关闭：在「设置 → 通用 → 智能体访问」里重新打开' })
  }
  if (shellAutomationBridge.routes({ method, path, q, json, send: (code, body) => send(res, code, body) })) return
  if (handleShellAutomationRoutes({ method, path, json, send: (code, body) => send(res, code, body) }, (command, args, by) => shellAutomationBridge.submitAndWait(command, args, by))) return

  // ---- 右栏面板 (activities/todos/status) + Composer 桩路由 (拆至 mock/routes-panel.ts) ----
  if (handlePanelRoutes({ method, path, res, send, json })) return

  // ---- 数据集行 (F4 数据源节点真实化) ----；GET /api/dataset/rows?dataset_id=xxx → 返回按 id 的模拟数据表 { dataset_id, rows, count }
  if (method === 'GET' && path === '/api/dataset/rows') {
    const datasetId = q.get('dataset_id') || 'default-dataset'
    const seed = [...String(datasetId)].reduce((a, c) => a + c.charCodeAt(0), 0)
    const rows = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      name: `数据行 ${i + 1}`,
      category: ['A', 'B', 'C', 'D', 'E'][(seed + i) % 5],
      value: (seed * (i + 1)) % 997,
      updated_at: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10),
    }))
    return send(res, 200, { dataset_id: datasetId, rows, count: rows.length })
  }

  // ---- agents 域 + 模型目录 + 用户档案 + J4 演示数据 (拆至 mock/routes-agents.ts) ----
  if (handleAgentRoutes({ method, path, q, res, send, json, channels, agents, agentConfigs, channelTicker, takeovers, broadcastTakeover, kbDocs, MEDIA_ROOT, MEDIA_URL_PREFIX, AGENT_HOME_ROOT, GLOBAL_KB_ROOT, persistAgents, persistAgentHome, agentMetaOr404, deepMerge, isPlainObj, loadMemory, persistMemory, normalizeMemoryEntry, MAX_MEMORY_ENTRIES, nextMemoryEntrySeq, cleanupAgentFromChannels })) return

  // ---- 用户记忆域（设置·记忆「记忆管理」；数据 .aziya/user-memory.json，自动归档读助手记忆）----

  // ---- 开发环境域（设置·开发环境「运行时扫描」；只读探测，不写任何账）----

  // ---- 工具执行 / LLM 调用 / Python / SSE 流式 / 助理级知识库兜底 (拆至 mock/routes-llm.ts) ----；接管 auto-mirror（P0）：工具通道要感知接管，才能把控制者的每次调用自动铺进对话框
  if (handleLlmRoutes({ method, path, q, res, send, json, kbDocs, providersStore, providerPresets, execLlm: llmRt.execLlm, pickDefaultModel: llmRt.pickDefaultModel, resolveLlmEndpoint: llmRt.resolveLlmEndpoint, streamLlmWithTools: llmRt.streamLlmWithTools, streamLlm: llmRt.streamLlm, resolveAutoModel: resolveAutoModelForRequest, pluginTools: () => pluginToolDecls(installedPlugins), mcpTools: () => mcpManager.getToolDecls(), mcpExecute: (name, args, o) => mcpManager.executeTool(name, args, o), agentConfigs, GLOBAL_SKILL_ROOT, takeovers, broadcastTakeover, broadcastNodeAgentOp })) return

  // ---- desk files + fs read (拆至 mock/routes-desk.ts) ----

  // ---- channels 群聊域 + swarm 蜂群任务图 (拆至 mock/routes-channels.ts) ----
  if (method === 'GET' && path === '/api/channels') {
    return send(res, 200, {
      ok: true,
      channels: channels.map((channel: any) => {
        const last = channel.messages?.[channel.messages.length - 1]
        return {
          ...channel,
          lastMessage: String(last?.body || ''),
          lastSender: String(last?.sender || ''),
          lastTimestamp: last?.timestamp || '',
          newMessageCount: userUnread(channel),
          busyMembers: channelTicker.busyMembersIn(String(channel.name || '')),
        }
      }),
      bookmarks: channelTicker.bookmarksJson(),
    })
  }
  if (method === 'GET' && path === '/api/channels/export') {
    return send(res, 200, { kind: 'openaziya.channels', version: 1, exportedAt: new Date().toISOString(), channels })
  }
  if (method === 'POST' && path === '/api/channels/import') {
    const incoming = Array.isArray(json?.channels) ? json.channels : []
    let imported = 0
    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object' || !String(raw.name || '').trim()) continue
      const name = String(raw.name).trim()
      if (channels.some((channel: any) => channel.name === name)) continue
      channels.push({
        ...raw,
        id: String(raw.id || crypto.randomUUID()),
        name,
        members: Array.isArray(raw.members) ? raw.members.map(String) : [],
        messages: Array.isArray(raw.messages) ? raw.messages : [],
        settings: raw.settings && typeof raw.settings === 'object' ? raw.settings : {},
      })
      imported += 1
    }
    persistChannelsNow()
    return send(res, 200, { ok: true, imported })
  }
  const channelRoute = path.match(/^\/api\/channels\/([^/]+)(?:\/([^/]+))?$/)
  if (channelRoute) {
    const name = decodeURIComponent(channelRoute[1])
    const action = channelRoute[2] || ''
    const channel = channels.find((item: any) => item.name === name)
    if (method === 'GET' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      markUserRead(channel)
      return send(res, 200, { ok: true, ...channel, newMessageCount: 0, busyMembers: channelTicker.busyMembersIn(name) })
    }
    if (method === 'POST' && action === 'messages') {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const body = String(json?.body || '').trim()
      if (!body) return send(res, 400, { ok: false, error: 'body 不能为空' })
      const message = { id: String(json?.id || crypto.randomUUID()), sender: 'user', body, timestamp: new Date().toISOString() }
      channel.messages = Array.isArray(channel.messages) ? channel.messages : []
      channel.messages.push(message)
      persistChannelsNow()
      channelTicker.arrive(channel)
      return send(res, 200, { ok: true, message, channel })
    }
    if (method === 'GET' && action === 'export') {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const markdown = [`# ${channel.name}`, '', ...(channel.messages || []).map((message: any) => `**${message.sender || '?'}** · ${message.timestamp || ''}\n\n${message.body || ''}`)].join('\n\n')
      return send(res, 200, { ok: true, markdown, filename: `${channel.name}.md` })
    }
    if (method === 'PATCH' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const nextName = String(json?.name || channel.name).trim()
      if (!nextName) return send(res, 400, { ok: false, error: 'name 不能为空' })
      if (nextName !== channel.name) {
        if (channels.some((item: any) => item.name === nextName)) return send(res, 409, { ok: false, error: '频道重名' })
        channelTicker.rename(channel.name, nextName)
        channel.name = nextName
      }
      if (json?.description !== undefined) channel.description = String(json.description)
      if (json?.pinned !== undefined) channel.pinned = json.pinned === true
      if (Array.isArray(json?.members)) channel.members = json.members.map(String)
      if (json?.settings && typeof json.settings === 'object') channel.settings = { ...(channel.settings || {}), ...json.settings }
      if (json?.allowNetwork !== undefined) channel.allowNetwork = json.allowNetwork !== false
      if (json?.allowTools !== undefined) channel.allowTools = json.allowTools !== false
      persistChannelsNow()
      return send(res, 200, { ok: true, channel })
    }
    if (method === 'DELETE' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      channelTicker.forget(name)
      removeChannelByName(name)
      persistChannelsNow()
      return send(res, 200, { ok: true, deleted: true })
    }
  }
  if (method === 'POST' && path === '/api/channels') {
    const name = String(json?.name || '').trim()
    const members = Array.isArray(json?.members) ? json.members.map(String) : []
    if (!name) return send(res, 400, { ok: false, error: 'name 不能为空' })
    if (channels.some((channel: any) => channel.name === name)) return send(res, 409, { ok: false, error: '频道重名' })
    const channel = {
      id: String(json?.id || crypto.randomUUID()), name, description: String(json?.description || ''),
      members, messages: [], pinned: false, settings: json?.settings && typeof json.settings === 'object' ? json.settings : {},
      allowNetwork: json?.allowNetwork !== false, allowTools: json?.allowTools !== false,
    }
    channels.push(channel)
    persistChannelsNow()
    return send(res, 200, { ok: true, channel })
  }

  // ---- knowledge 知识库域 (拆至 mock/routes-knowledge.ts) ----；agentConfigs / channelTicker / takeovers 是 `source:'agents'` 那一档的行来源（Base 卡片当接管屏）：busy 徽标仍只认 ticker 那一个真相源，接管读数仍只从 viewTakeover 出（在 takeover-rows 那一处）

  // ---- novels 小说域 (拆至 mock/routes-novel.ts，一书一家落 data/novels/) ----

  // ---- 机器调用面 /api/run/*（§2.7）：GET /api/run/capabilities 是首屏与画布的依赖预检读口。
  // 曾只 import 不挂载 ⇒ 装机后端恒 404，顶栏常驻「预检失败」黄条；这里补上真实挂载。
  if (handleRunRoutes({ method, path, q, json, res, send })) return

  // ---- verify + mcp (拆至 mock/routes-verify.ts / mock/routes-mcp.ts) ----
  if (handleVerifyRoutes({ method, path, q, res, send, json })) return

  // ---------- 预览面板 (PreviewPanel) ----------
  const previewFiles = {
    '/workspace/README.md': { title: 'README.md', language: 'md', type: 'markdown', content: '# 示例文档\n\n这是一段 **Markdown** 预览内容。\n\n- 列表项一\n- 列表项二\n' },
    '/workspace/data.csv': { title: 'data.csv', language: 'csv', type: 'csv', content: 'name,age,city\nAlice,30,BJ\nBob,25,SH\nCarol,28,SZ\n' },
    '/workspace/util.js': { title: 'util.js', language: 'js', type: 'code', content: "export function add(a, b) {\n  return a + b\n}\n" },
  }
  if (method === 'GET' && path === '/api/preview/content') {
    const p = url.searchParams.get('path') || ''
    const f = previewFiles[p] || { title: p.split('/').pop() || 'file', language: '', type: 'file', content: '' }
    return send(res, 200, f)
  }
  if (method === 'PUT' && path === '/api/preview/content') {
    // 保存（内存态，忽略）
    return send(res, 200, { ok: true })
  }
  if (method === 'POST' && path === '/api/preview/html') {
    const html = json && json.html ? String(json.html) : '<p>hello</p>'
    const previewUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
    return send(res, 200, { previewUrl })
  }

  // ---------- 桥接 / 动态 / 自动化面板 (拆至 mock/routes-desk.ts) ----------；---------- 桥接 / 动态 / 自动化面板 (拆至 mock/routes-desk.ts) ----------；于是 routes-desk.ts 删除分支里那句 `deletedProviderIds.add(id)` 是对 undefined 调方法 = 每次点「删除」；都抛异常 → 顶层兜底转 500 → `persistProviders()` 没跑到 → `_deleted` 永不落盘 → 重启被模板表灌回来；`defaultModelsByApi` 随那份手抄演示模型表一起删除（它唯一的消费者就是那条 seed_default_models）；第二轮：`invalidateDiscovery` —— 改了地址/密钥/协议之后，那份 60s 的**发现错误缓存**必须跟着作废；不做的后果是实打实的：把端口从 8080 改对成 8081，一分钟内界面仍在替你旧地址的失败说话；（`拉取模型` 直接回缓存里那句 fetch failed），用户读到的就是「我改了但它没生效」

  // ---------- 技能面板 + 基因库 (拆至 mock/routes-skills.ts) ----------
  if (handleSkillRoutes({ method, path, q, res, send, json, skillState, skillRecords: () => skillRecords, addSkillRecord: (rec) => skillRecords.push(rec), GLOBAL_SKILL_ROOT, skillViews, persistSkillState, removeSkillRecord })) return

  // ---------- 经验库 / 候选基因 / 采纳（自进化环；起共用循环状态机，拆至 mock/routes-experience.ts） ----------；`leaseHeld` = 领任务那道闸（宪法 §2.14）要的**唯一**新增依赖：查「这个人此刻持没持有；未过期的接管约」。刻意复用 `takeovers.isTaken()`（读时顺带判过期），不另写一份；「租约有效吗」的判据（§0 硬规则 2）。fail-closed：闭包恒答 boolean，读时抛错也答 false；人生台账（/ M2）：收益流水 + 学习时长 + 五指标概览；判据在 life-ledger-store 一处；共享任务板：与任务台同一道闸、同一份「接管约」判据（不另写一份）
  if (handleExperienceRoutes({ method, path, res, send, json, evolution })) return

  // ---------- 会话级「目标 / 计划」(Qoder CN 对齐；拆至 mock/routes-agent-state.ts) ----------；这一族**不过领任务那道闸**：它改的是单个会话的临时状态，不是项目任务账。理由写在文件头
  if (handleAgentStateRoutes({ method, path, q, res, send, json, SESSIONS_ROOT })) return

  // ---------- 供应商测活 / 模型发现 / 全局模型偏好 (拆至 mock/routes-settings.ts, probeProvider 已提模块级) ----------
  if (handleProviderProbeRoutes({ method, path, res, send, json, providersStore, globalModels, discoverProviderModels, persistGlobalModels, mergeGlobalModels, mergeGlobalModelsSearch })) return

  // ---------- 设置中枢 / 界面镜像 / 版本历史 / 模板 / wf-tabs (拆至 mock/routes-settings.ts) ----------
  if (handleMirrorRoutes({ method, path, res, send, json, USER_SETTINGS_FILE, UI_STATE_FILE, WF_VERSIONS_FILE, CUSTOM_TEMPLATES_FILE, WF_TABS_FILE })) return

  // ---------- 类型级 HDA 参数界面定义（settings/hda-parm-interfaces.json；拆至 routes-hda-parm.ts）----------
  if (handleHdaParmRoutes({ method, path, res, send, json, file: settingsFile(PRIVATE_ROOT, 'hda-parm-interfaces.json') })) return

  // ---------- 供应商 / 模型 Providers 接线 (拆至 mock/routes-settings.ts) ----------
  if (handleProvidersWiringRoutes({ method, path, res, send, json, providersStore, providersRevision, discoverProviderModels, buildProviderSummary, providerTemplates, defaultModel, persistDefaultModel, persistProviders, deletedProviderIds, invalidateDiscovery: (id: string) => { discoveredCache.delete(id) }, clearContextLimitCache, getProvidersRevision: () => providersRevision })) return

  // ---------- OAuth 模拟 + 插件 (拆至 mock/routes-settings.ts) ----------
  if (handleOauthPluginRoutes({ method, path, res, send, json, installedPlugins, marketplacePlugins, persistPlugins, mcpState: readMcpStateForRoutes, mcpManager })) return

  return send(res, 404, { error: 'not found', path })
}


// ---------- 节点编辑器 页面工作流存储 (模块级单例, 供 handle 与 WS 执行器共用; 拆至 mock/wf-page-storage.ts) ----------
const { pageWorkflows, getPageWf, pageOf, persistWorkflows, WORKFLOWS_ROOT, seedDefaultWorkflow } = createPageWfStorage()

// 交叉验证实测：setGraphParams 直写盘（file-truth），而 POST /api/workflow/default 走；内存桶 + persistWorkflows() 全桶回写 —— agent 刚写的参数没进内存桶，人一次保存就；把它整份静默冲掉（lastActor 消失实测复现），且内存 version 落后使乐观锁比对失真；注册单向同步（盘上文档 → 内存桶，applyWfDoc 单一灌入实现），routes-run 落盘成功即调
registerWfMemorySync((page) => {
  const doc = readWorkflowDoc(WORKFLOWS_ROOT, page)
  if (!doc) return false
  applyWfDoc(doc, getPageWf)
  return true
})

// 「固定流程」的装配：编译/提交/轮询/取件的口径全在 comfy-media-run.ts，这里只递真依赖；（盘上工作流文档 = 真相源；输出目录 = 设置里那一格；上游 = 我们自己那台 ComfyUI）
const mediaRunDeps: MediaRunDeps = {
  readWorkflowDoc: (page) => readWorkflowDoc(WORKFLOWS_ROOT, page) as MediaPageDoc | null,
  // 每次现探（先清缓存）：startComfy 换过口的新实例靠记录的 upstream 被找到；探测缓存会把「拉起前的那次空手」多留 30 秒 —— 对这条一跑几分钟的链不值当
  resolveUpstream: async () => {
    clearComfyUpstreamCache()
    const recorded = recordedComfyUpstream()
    const r = await resolveComfyUpstream({
      configured: loadComfySettings().upstream,
      ...(recorded ? { extraCandidates: [recorded] } : {}),
    })
    return r.base
  },
  looksLikeComfy: (base) => looksLikeComfy(base),
  start: () => startComfy(),
  forward: (base, req) => forwardComfyProxy(base, req),
  fetchImpl: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  outputDirs: () => {
    const s = loadComfySettings()
    return { outputDir: resolveVideoOutputDir(process.env, s).dir, tempDir: resolveVideoTempDir(process.env, s).dir }
  },
  collect: (opts) => collectOutputVideo(opts),
  // 生图前让显存 / 跑完恢复外部（机制本体就是 makeRoomForOurModel + scheduleVramRestore，勿另抄）
  makeRoom: () => makeRoomForOurModel(),
  // 就住在被卸掉的那台外接引擎上（custom-6 → 8091），同一回合的收尾轮马上要它答话；走 90s 延迟排程会让收尾轮 ECONNREFUSED。/free 已先卸生图模型，显存装得回来；ready 判据 = 引擎 /health 探 200（llama-server 系与 LocalEngine 兼容口都有），上限 180s
  restore: async () => {
    if (!vramEvicted.length) { console.log('[media-restore] 账上无待恢复的外部引擎（本轮没卸过外部的）'); return '' }
    console.log(`[media-restore] 待恢复 ${vramEvicted.length} 台：${vramEvicted.map((e) => `${e.exe}(${e.port ?? '?'})`).join('、')}`)
    const evicted = [...vramEvicted]
    vramEvicted.length = 0
    const { restored, kept } = restoreEvicted(evicted, vramGuardDeps)
    // 部分失败也要留账：kept 是「同步就抛了」的那些（argv 非法 / spawn 直接被拒）；从前这里只判 restored.length === 0，一台没成时留账、成了一半时账本却整段清空
    if (kept.length) {
      vramEvicted.push(...kept)
      scheduleVramRestore(60_000)
      console.warn(`[media-restore] ${kept.length} 台未能 spawn（已留账 60s 重试）`)
    }
    if (!restored.length) {
      if (!kept.length) vramEvicted.push(...evicted) // 一台都没成 → 留账给 60s 重试那条路
      scheduleVramRestore(60_000)
      console.warn('[media-restore] 一台都没 spawn 成功，已留账 60s 重试')
      return ''
    }
    console.log(`[media-restore] 已 spawn ${restored.length} 台，等 /health 就绪…`)
    // 端口随结果交回（RestoredServer.port）：只交命令行的话 r.port 恒 undefined；整个 /health 等待循环会空转、直接谎报「已恢复并就绪」——那正是这条修复要解决的问题本身；各台**并行**探：顺序等的话 3 台 = 9 分钟，而这段住在 runMediaWorkflow 的 finally 里；图已经出了却要陪着等完才把结果交回去
    const probe = async (r: { cmdline: string; port: number | null }): Promise<string> => {
      const base = r.port ? `http://127.0.0.1:${r.port}` : ''
      if (!base) return `${r.cmdline.slice(0, 40)}（无端口可探）`
      const deadline = Date.now() + 180_000
      while (Date.now() < deadline) {
        try {
          const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(4000) })
          if (res.ok) return ''
        } catch { /* 还没起来，下一拍再探 */ }
        await new Promise((res2) => setTimeout(res2, 3000))
      }
      return base
    }
    const notReady = (await Promise.all(restored.map(probe))).filter(Boolean)
    for (const n of notReady) console.log(`[media-restore] ${n} 180s 内未就绪（可能仍在载模型）`)
    if (notReady.length) {
      // 不重新入账**：`restored` 的语义只是「spawn 调用返回了」，180s 未就绪多半是；27B 还在载（本仓实测 2–5 分钟 > 180s）。把它当「没起来」再 spawn 一次 = 同端口双开、；同一颗模型上两遍卡，而全链路没有任何按 cmdline/port 的去重。如实回报，让它自己就绪
      return `已 spawn ${restored.length} 台外部引擎，其中 ${notReady.length} 台 180s 内未就绪（${notReady.join('、')}）—— 可能仍在载模型，本条不重复拉起`
    }
    return `外部引擎已恢复并就绪 ×${restored.length}`
  },
  // 生图完卸载生图模型（ComfyUI 官方 /free）：KREA2 不让位，聊天引擎重载装不下
  freeModels: async () => {
    const b = await mediaRunDeps.resolveUpstream()
    const r = await forwardComfyProxy(b, {
      method: 'POST',
      subPathQuery: '/free',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(JSON.stringify({ unload_models: true, free_memory: true })),
    })
    return r.status === 200 ? 'ComfyUI /free ok' : `ComfyUI /free 回 HTTP ${r.status}（旧版可能没有这一口）`
  },
}
registerMediaRunHost({
  list: () => {
    // 只列盘上「显式保存过」的文档（listWorkflowDocs 的口径），逐份读全文做编译 dry-run
    const docs = listWorkflowDocs(WORKFLOWS_ROOT)
      .map((meta) => {
        const doc = readWorkflowDoc(WORKFLOWS_ROOT, String(meta.page)) as MediaPageDoc | null
        return doc ? { page: String(meta.page), name: String(meta.name || meta.page), ...doc } : null
      })
      .filter((d): d is MediaPageDoc & { page: string; name: string } => !!d)
    return listMediaWorkflows(docs)
  },
  run: (args, ctx) => runMediaWorkflow(args, mediaRunDeps, ctx?.signal),
})

// ---------- LLM 调用层 (模型解析/真实调用/流式/上下文用量, Y1/AB.1.1/ui-50 系列) 拆至 mock/llm-runtime.ts ----------；providersStore / providerPresets 为 const 原地变更对象, 注入闭包即得活视图; 本文件仅两处消费方 (discoverProviderModels / routes-llm ctx)；---------- llama.cpp 槽：自愈种子 + 就地重拉（代理口 /api/llama/p 的唯一实现） ----------；那一版把自愈挂在 callRealLlm 上，而聊天走的是流式那条口 ⇒ 403 照样落到气泡里；且它按「上次那颗」重拉，人在下拉里换了一颗也没用。现在收在代理口一处：谁打进来、要哪颗，就拉哪颗
const LLAMA_CHAT_CTX = 16384
// 代理口肯让这一发等多久的上限：必须**短于**客户端读上游的空闲闸（`UPSTREAM_IDLE_MS` = 180 秒）；否则先到的永远是那句「等了 180 秒没回」—— 它一个字都没说在等什么
const LLAMA_WAIT_CEILING_MS = Number(process.env.LLAMA_WAIT_CEILING_MS) || 150_000
const LLAMA_SEED_FILE = () => pathMod.join(PRIVATE_ROOT, 'settings', 'llama-last-serve.json')

function llamaSeed(): { model?: string; mmproj?: string; ctxSize?: number } {
  try {
    const f = LLAMA_SEED_FILE()
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
  } catch { return {} }
}


/* 「本地模型空闲几分钟就自己睡眠（把显存还给系统）」这一格；用户 2026-10-23：用到才加载，用完 1~5 分钟自动卸载。旗标本体在 lib/llama-idle-policy.ts；这里只存「几分钟」。读不到 = 用默认（2 分钟）—— 绝不因为文件没了就一直占着卡 */
const LLAMA_IDLE_FILE = () => pathMod.join(PRIVATE_ROOT, 'settings', 'llama-idle.json')
function readLlamaIdleMinutes(): number | undefined {
  try {
    const f = LLAMA_IDLE_FILE()
    if (!fs.existsSync(f)) return undefined
    const j = JSON.parse(fs.readFileSync(f, "utf8"))
    const n = Number(j && j.minutes)
    return Number.isFinite(n) ? n : undefined
  } catch { return undefined }
}
function writeLlamaIdleMinutes(minutes: number): void {
  try {
    const dir = pathMod.join(PRIVATE_ROOT, 'settings')
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(LLAMA_IDLE_FILE(), JSON.stringify({ minutes, at: Date.now() }))
  } catch { /* 写不进就用默认值，不影响本次服务 */ }
}
function writeLlamaSeed(s: { model: string; mmproj: string; ctxSize: number }): void {
  try {
    const dir = pathMod.join(PRIVATE_ROOT, 'settings')
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(LLAMA_SEED_FILE(), JSON.stringify({ ...s, at: Date.now() }))
  } catch { /* 种子写不进：下次自愈退化为不可用，不影响本次 */ }
}

// ---------- B 路线（2026-10-26）：内置 llama.cpp 加载器 —— 进程内驻留 + IPC，零端口 ----------；驻留与驱逐的判据在 llama-inproc-protocol.ts，决策在本文件这一段的 tryServeInproc；worker（llama-inproc-worker.js）只执行。空闲睡眠与旧路同一格（llama-idle-policy）

const llamaInproc = new LlamaInproc({ idleSeconds: () => llamaIdleSeconds(readLlamaIdleMinutes()) })

// ── 显存协调器宿主侧─────────────────────────────────────────────────；判据在 vram-guard.ts（叶子）；这里只持恢复账、接真进程口、在两条加载路径上挂「让路」
const vramEvicted: EvictedServer[] = []
let vramRestoreTimer: ReturnType<typeof setTimeout> | null = null
const vramGuardDeps = {
  cmdlineOf: (pid: number) => pidCommandLine(pid),
  // 异步（不是 execFileSync）：这一发要 spawn 一个 PowerShell，同步版会把事件循环冻住最多 4 秒；而它只是恢复路径上的一次元信息查询。契约也一致 —— GuardDeps 声明的是 Promise
  exePathOf: (pid: number) => new Promise<string>((resolve) => {
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ExecutablePath`],
        { encoding: 'utf8', timeout: 4000, windowsHide: true },
        (err, stdout) => resolve(err ? '' : String(stdout || '').trim()),
      )
    } catch { resolve('') }
  }),
  kill: (pid: number) => killTree(pid),
  spawnRestore: (cmdline: string) => {
    spawn(cmdline, { shell: true, windowsHide: true, detached: true, stdio: 'ignore' })
      .on('error', (e) => console.warn('[vram-guard] 外部 llama-server 恢复失败:', String(e)))
  },
}
/** 我方要载模型而显存不够 ⇒ 先礼后兵：卸外部 llama-server（记账）+ 卸 Ollama
 *  （内置引擎没有独立端口，排除集恒为空；它自己的显存闸在 llamaInproc.load 前就跑 planEviction） */
async function makeRoomForOurModel(): Promise<string> {
  const evicted = await evictExternalLlamaServers([], vramGuardDeps)
  const ollama = await unloadOllamaModels()
  vramEvicted.push(...evicted)
  if (evicted.length) console.log(`[make-room] 卸外部 ${evicted.length} 台（${evicted.map((e) => `${e.exe}:${e.port ?? '?'}`).join('、')}）→ 账上共 ${vramEvicted.length} 台待恢复`)
  const parts: string[] = []
  if (evicted.length) parts.push(`外部 llama-server ×${evicted.length}${evicted[0]?.port ? `（端口 ${evicted.map((e) => e.port).join('、')}）` : ''}`)
  if (ollama.length) parts.push(`Ollama 模型 ×${ollama.length}`)
  return parts.join('、')
}

/* 我方这一轮跑完 → 把先前卸掉的外部 llama-server 按 argv 恢复回来（失败留账，稍后再试）；延迟 90s（2026-10-26 实测 20s 撞车）：生图工具收口后，**同一回合的收尾轮马上要重载聊天大模型；（heal 装载 60–90s）——20s 就把 LocalEngine 拉回来会跟它抢显存，两头都装不下；让聊天模型先回位；外部服务随后回归。失败留账 60s 重试那一档不变 */
function scheduleVramRestore(delayMs = 90_000): void {
  if (vramRestoreTimer || !vramEvicted.length) return
  vramRestoreTimer = setTimeout(() => {
    vramRestoreTimer = null
    if (!vramEvicted.length) return
    const { restored, kept } = restoreEvicted(vramEvicted, vramGuardDeps)
    vramEvicted.length = 0
    vramEvicted.push(...kept)
    if (restored.length) console.log(`[vram-guard] 外部 llama-server 已恢复 ${restored.length} 台`)
    else if (kept.length) scheduleVramRestore(60_000)
  }, delayMs)
}

/** 这一发请求够不够格走内置加载器：要有模型名、不带工具、不带多模态内容（这两样先落旧路，Phase 4 迁移） */
function inprocEligible(json: unknown): boolean {
  const b = json as Record<string, unknown> | null | undefined
  if (!b || typeof b.model !== 'string' || !b.model.trim()) return false
  // 带 tools 的请求**也走内置引擎**（探针实测：不给 handler 时 node-llama-cpp 只把；functionCalls 交回来、不执行 ⇒ 前端 agent 循环照旧自己跑工具）。唯一还排除的是多模态消息：内置这一层只吃文本，收下就等于把图悄悄丢掉
  for (const m of Array.isArray(b.messages) ? b.messages : []) {
    if (m && typeof m === 'object' && typeof (m as { content?: unknown }).content !== 'string') return false
  }
  return true
}

/* 聊天主路径的**唯一**引擎（内置加载器）。返回 true = 响应已由这里写完（外层代理口不要再写）；2026-10-30 起不再有「没接住就落回 llama-server 旧路」：每一处失败都在这里写成**点名原因**的；JSON 响应（依赖没装 / 盘上没这颗 / 显存不够 / 载入失败），调用方照常只认 8787 这一扇；显存装不下（VRAM_INSUFFICIENT）同样不回退 —— 旧路挡的是同一个物理事实 */
async function tryServeInproc(json: Record<string, unknown>, res): Promise<boolean> {
  const avail = await llamaInproc.availability()
  if (!avail.ok) {
    console.log(`[llama-inproc] 不可用：${avail.reason}`)
    res.writeHead(503, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'llama_inproc_unavailable', message: avail.reason }))
    return true
  }
  const wantName = String(json.model || '').trim()
  const hit = resolveLlamaGguf({ ...llamaScanOpts(), name: wantName })
  if (!hit.exists) {
    // 盘上对不上 ⇒ 把找过的目录全报出来（「我在设置里指了路径却没生效」只有报目录才可自查）
    const scan = llamaScanOpts()
    const tried = [scan.comfyModelsDir, ...(scan.comfyKindDirs || []), ...(scan.extraDirs || [])].filter(Boolean)
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      ok: false, error: 'model_file_missing', foundIn: hit.foundIn,
      message: `这几处都没有这颗模型文件：${wantName}。找过：${tried.join('、') || '（设置里还没指模型目录）'}`,
    }))
    return true
  }
  // `planLocalContext`（填了就照填、留空才 256K 并在装不下时自动降）。seed 里的 ctxSize 只留作对照。
  const plan = planLocalContext({
    filePath: hit.path,
    explicit: explicitContextOf(providersStore, wantName),
    budgetBytes: gpuTotalBytes(),
  })
  const seedCtxRaw = Number(llamaSeed().ctxSize) || 0
  const ctxSize = plan.ctx
  if (plan.downscaled || plan.unsupportedArch) console.warn(`[llama] 自愈 ${wantName}：${plan.reason}`)
  if (seedCtxRaw > 0 && seedCtxRaw !== ctxSize) {
    console.warn(`[llama] 自愈按模型设置载入 ${ctxSize} tok（忽略 seed 里的 ${seedCtxRaw}）`)
  }
  const loadP = llamaInproc.load({ model: wantName, modelPath: hit.path, fileBytes: hit.size, ctxSize })
  const ceiling = new Promise<null>((r) => setTimeout(() => r(null), LLAMA_WAIT_CEILING_MS))
  let raced = await Promise.race([loadP.then((v) => ({ v }), (e) => ({ e })), ceiling])
  if (raced === null) {
    // 与旧路同一份契约：还在载就 503 + retry_after，载入在 worker 里继续，下一发直接接上
    res.writeHead(503, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'llama_loading', retry_after: 30, message: `内置加载器正在载入 ${wantName}（十几 GB 的实测要 2-5 分钟）。这一条先不回，载完再发一次就行 —— 载入在后台继续，不会从头再来。` }))
    return true
  }
  if ('e' in raced && raced.e) {
    if (raced.e.name === 'INPROC_VRAM_INSUFFICIENT') {
      // 显存不够 ⇒ 卸外部让路，重试一次；仍不够才拒绝（拒绝的话把「已卸载谁」如实带上）
      const madeRoom = await makeRoomForOurModel()
      if (madeRoom) {
        try {
          await llamaInproc.load({ model: wantName, modelPath: hit.path, fileBytes: hit.size, ctxSize: ctxSize })
          raced = { v: { evicted: [], accounting: 'estimate' } }
        } catch (e2) { raced = { e: e2 as Error } }
      }
    }
    if ('e' in raced && raced.e) {
      if (raced.e.name === 'INPROC_VRAM_INSUFFICIENT') {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'llama_vram_gate', message: raced.e.message }))
        return true
      }
      console.warn(`[llama-inproc] 载入失败：${raced.e.message}`)
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'llama_inproc_load_failed', message: raced.e.message }))
      return true
    }
  }
  // 本地只剩内置引擎之后写在这里（两处都写会变成两份真相）。
  writeLlamaSeed({ model: wantName, mmproj: '', ctxSize: ctxSize })
  const wantsStream = json.stream === true
  const chunks: string[] = []
  let toolCalls: Array<{ id?: string, type: 'function', function: { name: string, arguments: string } }> | null = null
  let usage: { promptTokens?: number; completionTokens?: number } | null = null
  let streamError: string | null = null
  const onClose = () => llamaInproc.cancelChat()
  res.on('close', onClose)
  const frameSink = (f) => {
    if (f.type === 'delta') {
      chunks.push(f.delta || '')
      if (wantsStream) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: f.delta || '' } }] })}\n\n`)
    } else if (f.type === 'toolcalls') {
      toolCalls = f.toolCalls || toolCalls
    } else if (f.type === 'done') {
      usage = f.usage || usage
    } else if (f.type === 'error') {
      streamError = f.error || f.code || 'chat failed'
    }
  }
  try {
    await llamaInproc.chat(
      {
        model: wantName,
        messages: (json.messages || []) as unknown[],
        tools: Array.isArray(json.tools) && json.tools.length ? json.tools as unknown[] : undefined,
        temperature: Number(json.temperature) || undefined,
        maxTokens: (json.max_tokens as number | null) ?? null,
      },
      frameSink,
    )
  } catch (e) {
    streamError = e instanceof Error ? e.message : String(e)
  }
  res.removeListener('close', onClose)
  if (streamError && !chunks.length) {
    // 一个字都没出来就死了：这不是流，按普通错误回（外层流式消费器认识 ok:false 形状吗？这里直接 502）
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'llama_inproc_failed', message: streamError }))
    return true
  }
  if (wantsStream) {
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    if (streamError) {
      // 流到一半才死：诚实把中断写进正文，别装没事，也别留一条永远等不到 [DONE] 的流
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `\n\n〔内置加载器中断：${streamError}〕` } }] })}\n\n`)
    }
    const u = usage || {}
    const calls = toolCalls || []
    if (calls.length) {
      // OpenAI 流式形状：工具调用走 delta.tool_calls（index 逐颗递增），收尾 finish_reason=tool_calls
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: calls.map((c, i) => ({ index: i, ...c })) } }] })}\n\n`)
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: u.promptTokens || 0, completion_tokens: u.completionTokens || 0 } })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  } else {
    const u = usage || {}
    const calls = toolCalls || []
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      id: 'chatcmpl-inproc', object: 'chat.completion', model: wantName,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: chunks.join(''),
          ...(calls.length ? { tool_calls: calls } : {}),
        },
        finish_reason: calls.length ? 'tool_calls' : 'stop',
      }],
      usage: { prompt_tokens: u.promptTokens || 0, completion_tokens: u.completionTokens || 0 },
    }))
  }
  return true
}


const llmRt = createLlmRuntime({
  providersStore,
  providerPresets,
  // 把**同一份**发现缓存（`discoveredCache`，带 TTL）交给「名字→哪位提供方」的判据读 ——；只读缓存、绝不在判据里发请求（在那里发就是第二个发现实现，还把一次起名变成一次网络往返）；缺了这一格，只靠实时发现列出目录的本地服务（llama.cpp 单模型）会被下面的 Ollama 兜底抢走：pill 里选得到、盘上那份 models 却是空的 ⇒「我选了它，它说 Ollama 没这个模型」
  discoveredIdsOf: (id) => {
    const c = discoveredCache.get(id)
    if (!c || c.error || Date.now() - c.at >= DISCOVER_TTL) return []
    return (c.models || []).map((m) => (typeof m === 'string' ? m : m && m.id)).filter(Boolean)
  },
  // 第十一步：原来这里注入的是 `defaultModelOf: () => defaultModel`（把设置里那一格交给兜底判据）；用户撤掉了「默认模型」这一项 ⇒ 兜底链改成「角色 → 会话当前（调用方自己带）→ 探测」；这一格随之作废。**不留着空壳**：留一个没人读的注入口，下一个人只会以为它还在起作用；盘上那份 default-model.json 仍不删 —— 五角色的那张表就住在同一个文件的 `roles` 格里（下面 roleModelOf 在读）；盘上认名：名册列的是盘上真文件名，路由层要能在掉进「前缀猜 / Ollama 兜底」之前认出这是我们那台的
  llamaOwnsModel,
  /* 2026-11-07 用户口径：设置里「上下文窗口」那一格**留空**时，按这颗 GGUF 自带的；`context_length` 生效（9B 这颗 = 262144）。llm-runtime 是叶子（不读盘）；路径解析与元数据读取在这里注入 —— 只读头部、按 path+size+mtime 缓存，热路径无重复扫盘 */
  llamaGgufContextOf: (model: string) => {
    try {
      const hit = resolveLlamaGguf({ ...llamaScanOpts(), name: model })
      return hit && hit.exists ? ggufContextLengthOfFile(hit.path) : 0
    } catch { return 0 }
  },
  /* 这一颗实际载了多大的窗口 —— 「超窗先裁历史」与界面那个百分比都读它；2026-11-07：本地只剩内置引擎，窗口真相只问它的驻留表（worker 里那颗的 actualCtx 才作数）；`model` 参数由调用方递进来，其余参数保留旧签名不破坏调用方 */
  llamaCtxOf: async (_baseUrl: string, model?: string) => {
    if (model) {
      await llamaInproc.refreshCtxCache() // 驻留表在 worker 里，先问一遍再读缓存
      return llamaInproc.ctxOfModel(String(model)) || 0
    }
    return 0
  },
  // 五角色分工查表（2026-10-24）：闭包读活值（设置改了立刻生效），空缺角色回落全局缺省
  roleModelOf,
})

// C1 Auto：开机后台预热模型发现缓存（与设置页 summary 同一份 discoveredCache；失败自愈不影响启动）
void Promise.all(Object.values(providersStore).map((p) => discoverProviderModels(p).catch(() => null)))

// 深度记忆蒸馏执行体接线（2026-10-24）：memory-file-store 不反手 import llm-runtime（会成环）；照 path-guard loader 的注入手法——这里把同一份 execLlm（§1.6 执行语义只此一份）交给蒸馏步；role:'tool' = 蒸馏这类结构化小活走「小工具」角色模型（没配该角色时回落全局缺省，行为零变）
setDeepDistillExecutor(async (inputs) => llmRt.execLlm({ ...inputs, role: 'tool' }))

// 人生规划拆解执行体接线（，2026-11-16）：task-plan-actions 不反手 import llm-runtime（会成环）；同一套注入手法把 execLlm 交给拆解步。role:'macro' = 计划拆解是长文结构化活，走主力角色档；预算必带（BONSAI 重思维链不带 max_tokens 会被 reasoning 吃光 content，kb-llm-target 既有口径）
setTaskPlanLlmExecutor(async (req) => {
  const out = await llmRt.execLlm({
    system_prompt: req.system,
    user_prompt: req.user,
    role: 'macro',
    max_tokens: KB_LLM_MAX_TOKENS,
  })
  // execLlm 解析形状有两档（字符串直返 / {content, reasoning_content} 对象）—— 与 routes-knowledge；的 kbRouteLlm 同一条判据，不在这里另写第三份（§0 硬规则 2）
  if (typeof out === 'string') return out
  return String((out as { content?: unknown })?.content ?? '')
})

// 手写 NODE_EXEC 字典已废弃 —— 执行器迁至 src/node-packages/<slug>/executor.ts；由 glob 装配进 EXECUTOR_MAP（fail-fast：缺 runtime/requires/类型重复即抛错），此处只有引擎兜底
const NODE_EXEC = EXECUTOR_MAP

// 群聊移植 (2026-09-24): 冷路径执行器登记进**引擎执行器表**。纯 Node 宿主按设计不跑；import.meta.glob (见 node-packages/index.ts 头注「环境兼容」) ⇒ 节点包不会自装载执行器；本进程内 executeGraph 解析不到 `LLM调用` → 落 _passthrough → 群聊成员应答恒「图执行无输出」；(实测频道里只有降级气泡)。EXECUTOR_MAP 是后端执行器唯一真相源, 登记后两宿主同一实现；签名差在此适配: 冷路径 (node, inputs, ctx) ↔ 引擎 (inputs, wv, ctx)
for (const [t, exec] of Object.entries(NODE_EXEC)) {
  setNodeExecutor(t, (inputs, wv, ctx) => exec({ data: { widgetValues: wv } }, inputs, ctx))
}

function computeInputs(nodeId, node, edges, outputs, ctx) {
  const def = alphaNodes[node.type] || { input: { required: {}, optional: {} } }
  const required = def.input?.required || {}
  const optional = def.input?.optional || {}
  const wv = node.data?.widgetValues || {}
  const inputs = {}
  for (const name of [...Object.keys(required), ...Object.keys(optional)]) {
    const edge = edges.find((e) => e.target === nodeId && portOf(e.targetHandle) === name)
    if (edge) {
      const srcPort = portOf(edge.sourceHandle)
      const srcOut = outputs[edge.source] || {}
      inputs[name] = srcPort != null ? srcOut[srcPort] : Object.values(srcOut)[0]
    } else {
      inputs[name] = wv[name]
    }
  }
  if (ctx && ctx.provider) inputs.provider = ctx.provider
  return inputs
}

// 原 `runGraph` / `runChatWorkflow`（双引擎之后端侧真执行路径）已删除：统一口径 = 前端；全仓三方 grep（src/tests/mock-server）零真消费方、对照两面清单 ✓、清单记录于 cards；下方 `topoSort` / `computeInputs` / `NODE_EXEC(=EXECUTOR_MAP)` 保留为执行引擎底座；（nodes-17 glob 装配产物），供未来引擎适配器（platform-04-x）复用



// ---------- WebSocket 服务 + 种子会话演示数据 (P2/platform-22/) 拆至 mock/ws-server.ts ----------
const { broadcastSwarm, broadcastChannel, broadcastTakeover, broadcastNodeAgentOp, broadcastPackageEvent } = createWsServer({ server, tokenValid })
// ③: ComfyUI 采样进度 WS 桥（/api/comfy/ws → 上游 /ws?clientId=），与主 WS 共享同一 http server；只读转发进度帧，不改任何 REST 语义；上游不可达时前端自动降级为「无实时进度、仍按 /history 轮询判完成」
createComfyWsBridge({ server, tokenValid })

// 端口占用自愈：避免重复启动 electron 时旧 mock 进程占着 8787 导致新实例崩溃、；进而整个应用“未连接 / 对话不可用”。占用且已有服务在响应 → 直接退出复用；占用但无响应（僵尸 TIME_WAIT）→ 等待后重试原端口；-3: 复用前校验协议指纹（探测本应用特征端点），不再强杀占用进程；返回 { alive, isOurs }：alive=端口有 HTTP 响应；isOurs=响应匹配本应用指纹
function probePort(port) {
  const attempt = () => new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 3000 }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => {
        try {
          const j = JSON.parse(data)
          resolve({ alive: true, isOurs: !!(j && j.app === 'aziya-shell'), timedOut: false })
        } catch {
          resolve({ alive: true, isOurs: false, timedOut: false })
        }
      })
    })
    req.on('error', () => resolve({ alive: false, isOurs: false, timedOut: false }))
    req.on('timeout', () => { req.destroy(); resolve({ alive: false, isOurs: false, timedOut: true }) })
  })
  // 慢响应实例首探可能超时（2026-12-01 WQ 实测: 一次存活实例被判定为无响应）：超时放宽到 3s，且仅对超时重试 2 次再判；连接拒绝对应立刻返回，不浪费重试
  return attempt().then((r) => {
    if (r.alive || !r.timedOut) return { alive: r.alive, isOurs: r.isOurs }
    return attempt().then((r2) => {
      if (r2.alive || !r2.timedOut) return { alive: r2.alive, isOurs: r2.isOurs }
      return attempt().then((r3) => ({ alive: r3.alive, isOurs: r3.isOurs }))
    })
  })
}

// 僵尸端口清理：当 8787 被「无响应」的残留进程（通常是上一次 electron:pack；启动的 mock，进程已死但端口仍被 OS 占用）占据时，尽力找到并结束该 PID；让本进程可以正常绑定。仅在「端口占用且无响应」时调用，不会误杀正常后端；（正常后端会被 probePort 识别为「存活」而走复用分支，根本不会到这里）；端口冲突改由 startServer 探测协议指纹后明确报错退出，交由用户决策

async function startServer(port) {
  // wq/digging 真实回测走 routes-wq.ts 的 execFile timeout=660s，而 Node 18+ 的；http server 默认 requestTimeout=300s 会先把 HTTP 连接拆掉 ⇒ 客户端 305s 收到；"fetch failed"，brain_client 子进程却还在跑到 660s 才被杀 —— 结果无人接收；HTTP 必须活得比最长子任务久：两值提到 720s（660s + 60s 缓冲）
  server.requestTimeout = 720_000
  server.headersTimeout = 720_000
  let attempt = 0
  const tryListen = () =>
    new Promise((resolve, reject) => {
      // -1: 仅绑定回环地址，拒绝局域网外部访问
      const srv = server.listen(port, '127.0.0.1', () => resolve(true))
      srv.once('error', (err) => reject(err))
    })
  while (attempt < 30) {
    try {
      await tryListen()
      // 客户端只见连接被 RST、进程侧没有任何凭据可对；有了这行，终端里 pid 一变就是被重启过。
      console.log(`[mock] OpenAziya 协议模拟后端已启动 (pid=${process.pid}):`)
      // 唯一读数横幅：两根、来源、是否半隔离一次说清；精确值只认 GET /api/env。
      console.log(`[mock] 用户数据根 = ${PRIVATE_ROOT} · 运行数据根 = ${DATA_ROOT} · 来源 = ${ROOTS_META.source}${ROOTS_META.paired ? '' : '（⚠ 半隔离：两根不配套）'} · 真值只认 GET /api/env`)
      // A（Icesy）记忆治理开机 sweep：每进程生命周期跑一轮 衰减遗忘 + 蒸馏(min20) + 折叠 + 深账清理
      try {
        const agentIds = agents.map((a) => String(a && a.id ? a.id : '')).filter(Boolean)
        const sweep = runDailySweep(agentIds)
        const summary = Object.entries(sweep).map(([id, r]) =>
          'id=' + id + ' 遗忘' + (r.round.forgottenIds.length) + ' 折叠' + (r.round.roll ? r.round.roll.folded : 0) + ' 深账' + r.prune
        ).join(' · ')
        console.log('[mock] 记忆治理开机 sweep ' + (summary || '(无助手)'))
        // 记忆存档：每日给每个助手落一份快照（幂等，已存在则跳过）
        const snaps = agentIds.flatMap((id) => { try { return [createMemoryBackup(id)] } catch { return [] } }).filter(Boolean)
        if (snaps.length) console.log('[mock] 记忆存档 每日快照 ' + snaps.length + ' 份')
      } catch (e) {
        console.warn('[mock] 记忆治理开机 sweep 失败（不影响启动）:', e instanceof Error ? e.message : String(e))
      }
      // 「第一条消息上现载 16.5 GB（实测 145–286 秒）」掐成报错。两个理由今天都翻过来了：① 卡的实测账：4090 只有 24 GiB，桌面合成器 + Premiere 这类就占 1–2 GiB，一台闲置的 LocalEngine；还能报出「剩 18 GiB」的假宽裕（WDDM 把它自己的 8 GiB 换出到内存）—— 开机多载一颗 27B 就是整机卡死；② 他要的是「用到才起」。现载那几分钟由**点名本地模型的请求**触发（代理口 /api/llama/p/ 的自愈那条腿）；不再由开机触发。函数本体一并删掉：留着没人调就是零消费者导出，也是下一个人「顺手接回去」的诱饵；副作用要说明白：重启后第一次点名本地模型会等 145–286 秒（这是选择，不是故障）；「第一次加载给一句可见的等待提示」还没做，等他要再说，不偷偷扩这一刀
      console.log(`       WS  : ws://127.0.0.1:${port}/ws`)
      console.log(`       HTTP: http://127.0.0.1:${port}`)
      // 期 4·调度：挂载 cron ticker（注入画布运行器，到点自动跑 auto.schedule 登记的作业）
      startScheduler((page: string, opts?: Record<string, unknown>) => runWorkflow(page, opts || {}))
      // 社交平台两家适配器（微信 iLink 长轮询 / 飞书 WS 长连接）：后端起手式一并拉起；没启用、没凭据的只报状态不抛；收到的消息回流哪张图由「平台通道」里那一格决定；跑图与定时任务共用同一条腿（runWorkflow），不造第二个执行口
      startBridgeAdapters((page: string, opts?: Record<string, unknown>) => runWorkflow(page, opts || {}))
      return
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        const probe = await probePort(port)
        if (probe.isOurs) {
          // 本应用实例已在响应 → 安全复用，本进程退出（不崩溃）
          console.log(`[mock] 端口 ${port} 已有本应用实例在响应，复用现有实例，本进程退出。`)
          process.exit(0)
        }
        // 端口被非本应用占用（僵尸/其他服务/非 HTTP）→ 拒绝强杀，明确报错退出
        const who = probe.alive ? '（响应非本应用指纹）' : '（无响应/非 HTTP 占用）'
        console.error(`[mock] 端口 ${port} 被占用${who}，拒绝强杀。请手动释放该端口后重试。`)
        process.exit(1)
      }
      throw err
    }
  }
  console.error(`[mock] 端口 ${port} 多次重试仍不可用，退出。`)
  process.exit(1)
}

// 进程级兜底 —— Node 15+ 未处理的 Promise 拒绝默认崩进程；路由内 async 链路（如 automation/executors）一旦有漏网 rejection 就打挂后端；统一记录但不退出，保证「一个异常请求 ≠ 整个后端下线」
process.on('unhandledRejection', (reason) => {
  console.error('[mock] 未处理的 Promise 拒绝(已兜底):', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[mock] 未捕获异常(已兜底):', err)
})

// ComfyUI 生命周期接线（让项目独立启动，不再手动开 Comfy-Desktop）——；· adoptOrCleanStaleRecord：启动时收养已有实例（node --watch 重启不重复拉起），死记录清理；· registerComfyExitCleanup：进程退出/信号时只杀「本进程拉起的」ComfyUI（外部实例绝不触碰）；· Electron 壳另有一道兜底（main.ts cleanup 读同一份 data/comfy-runtime.json）——；Windows 下 mock 被 TerminateProcess 时上面的 exit 处理器不会执行，必须双保险
adoptOrCleanStaleRecord()
registerComfyExitCleanup()

startServer(PORT)




