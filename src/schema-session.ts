/**
 * schema-session.ts — DSH 会话事件 Schema（session.turn / session.step / session.tool）
 * ============================================================================
 * 字段口径全部取自 DSH 真实事件定义（deepseek-harness packages/core/session/src/types.ts）：
 * · session.turn  —— 'turn/start' {turn: number} / 'turn/end' {turn, reason}
 * · session.step  —— 'step/start' {turn, step} / 'step/end' {turn, step}
 * · session.tool  —— 'tool/call' {turn, step, callId, name, arguments}
 *                    'tool/result' {turn, step, message, error?, meta?}
 *
 * 只做「定义 + 登记 + 包装助手」，不改共享注册表；聚合接线由调用方完成。
 */
import { defineSchema, type Schema } from './core-schema-registry.ts'
import { createTypedCarrier, isDataCarrier, type DataCarrier, type TypedCarrier } from './core-data-carrier.ts'

/** 一轮对话：'turn/start' 开、'turn/end' 关；turn 是递增的轮次号 */
export const SESSION_TURN_SCHEMA: Schema = defineSchema('session.turn', [
  { name: 'turn', type: 'number', required: true },
  { name: 'reason', type: 'string' },
])

/** 一轮里的一个步骤：'step/start' 开、'step/end' 关；turn 是第几轮，step 是轮内第几步 */
export const SESSION_STEP_SCHEMA: Schema = defineSchema('session.step', [
  { name: 'turn', type: 'number', required: true },
  { name: 'step', type: 'number', required: true },
])

/** 工具调用：'tool/call' 发起、'tool/result' 返回 */
export const SESSION_TOOL_SCHEMA: Schema = defineSchema('session.tool', [
  { name: 'turn', type: 'number', required: true },
  { name: 'step', type: 'number', required: true },
  { name: 'callId', type: 'string' },
  { name: 'name', type: 'string' },
  { name: 'arguments', type: 'json' },
  { name: 'message', type: 'json' },
  { name: 'error', type: 'json' },
  { name: 'meta', type: 'json' },
])

/** 按 session.turn 校验并包装 */
export function wrapSessionTurn(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TURN_SCHEMA, values)
}

/** 按 session.step 校验并包装 */
export function wrapSessionStep(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_STEP_SCHEMA, values)
}

/** 按 session.tool 校验并包装 */
export function wrapSessionTool(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TOOL_SCHEMA, values)
}

/** 判别：是不是 session.* 命名空间的类型化载体 */
export function isSessionCarrier(v: unknown): boolean {
  if (!isDataCarrier(v)) return false
  const ref = (v as TypedCarrier).schemaRef
  return typeof ref === 'string' && ref.startsWith('session.')
}

/** 拆包：session.* 载体 → detail 层裸记录；其它一律原样返回 */
export function unwrapSessionCarrier(v: unknown): unknown {
  if (!isSessionCarrier(v)) return v
  const rec = (v as DataCarrier).levels?.detail?.[0]
  return rec && typeof rec === 'object' ? rec : v
}

/** 助手消息：'assistant/message' 事件的字段（turn/step/message/stream/usage/interrupted） */
export const SESSION_MESSAGE_SCHEMA: Schema = defineSchema('session.message', [
  { name: 'turn', type: 'number', required: true },
  { name: 'step', type: 'number', required: true },
  { name: 'message', type: 'json' },
  { name: 'stream', type: 'json' },
  { name: 'usage', type: 'json' },
  { name: 'interrupted', type: 'boolean' },
])

/** 压缩事件：'compaction/start' 开、'compaction/end' 关 */
export const SESSION_COMPACTION_SCHEMA: Schema = defineSchema('session.compaction', [
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
  { name: 'reason', type: 'string' },
  { name: 'summary', type: 'string' },
  { name: 'pruned', type: 'json' },
])

/** 审批事件：'approval/asked' / 'approval/decided' / 'approval/policy' */
export const SESSION_APPROVAL_SCHEMA: Schema = defineSchema('session.approval', [
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
  { name: 'request', type: 'json' },
  { name: 'decision', type: 'string' },
  { name: 'policy', type: 'json' },
])

/** 任务清单：'todo/write' */
export const SESSION_TODO_SCHEMA: Schema = defineSchema('session.todo', [
  { name: 'turn', type: 'number' },
  { name: 'items', type: 'json', required: true },
])

/** 计划模式：'plan/mode' */
export const SESSION_PLAN_SCHEMA: Schema = defineSchema('session.plan', [
  { name: 'turn', type: 'number' },
  { name: 'mode', type: 'string' },
  { name: 'plan', type: 'json' },
])

/** 目标变更：'goal/change' */
export const SESSION_GOAL_SCHEMA: Schema = defineSchema('session.goal', [
  { name: 'turn', type: 'number' },
  { name: 'goal', type: 'json' },
  { name: 'change', type: 'string' },
])

/** 子代理：'subagent/descriptor' */
export const SESSION_SUBAGENT_SCHEMA: Schema = defineSchema('session.subagent', [
  { name: 'id', type: 'string', required: true },
  { name: 'descriptor', type: 'json' },
  { name: 'catalog', type: 'json' },
])

/** 团队：'team/member' / 'team/task' / 'team/mode' */
export const SESSION_TEAM_SCHEMA: Schema = defineSchema('session.team', [
  { name: 'id', type: 'string', required: true },
  { name: 'mode', type: 'string' },
  { name: 'member', type: 'json' },
  { name: 'task', type: 'json' },
])

/** 工作流：'tool-workflow/agent-start' / 'agent-end' / 'run-start' / 'run-end' */
export const SESSION_WORKFLOW_SCHEMA: Schema = defineSchema('session.workflow', [
  { name: 'turn', type: 'number' },
  { name: 'runId', type: 'string' },
  { name: 'agent', type: 'json' },
  { name: 'status', type: 'string' },
])

/** 包装助手：按各 session.* schema 校验并包装 */
export function wrapSessionMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_MESSAGE_SCHEMA, values)
}
export function wrapSessionCompaction(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_COMPACTION_SCHEMA, values)
}
export function wrapSessionApproval(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_APPROVAL_SCHEMA, values)
}
export function wrapSessionTodo(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TODO_SCHEMA, values)
}
export function wrapSessionPlan(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_PLAN_SCHEMA, values)
}
export function wrapSessionGoal(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_GOAL_SCHEMA, values)
}
export function wrapSessionSubagent(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SUBAGENT_SCHEMA, values)
}
export function wrapSessionTeam(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TEAM_SCHEMA, values)
}
export function wrapSessionWorkflow(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_WORKFLOW_SCHEMA, values)
}


// ── 其余 DSH 事件（逐个单独建，不用 misc 兜底）──

/** 用户消息：'user/message' —— 直接人工提示 / 合成注入 / 目标续轮，content 原文投影，source 区分 */
export const SESSION_USER_MESSAGE_SCHEMA: Schema = defineSchema('session.user_message', [
  { name: 'content', type: 'json', required: true },
  { name: 'source', type: 'string' },
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
])

/** 系统消息：'system/message' */
export const SESSION_SYSTEM_MESSAGE_SCHEMA: Schema = defineSchema('session.system_message', [
  { name: 'content', type: 'json', required: true },
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
])

/** 开发者消息：'developer/message' */
export const SESSION_DEVELOPER_MESSAGE_SCHEMA: Schema = defineSchema('session.developer_message', [
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
  { name: 'content', type: 'json' },
])

/** 助手尝试：'assistant/attempt' {turn, step, stream} */
export const SESSION_ASSISTANT_ATTEMPT_SCHEMA: Schema = defineSchema('session.assistant_attempt', [
  { name: 'turn', type: 'number', required: true },
  { name: 'step', type: 'number', required: true },
  { name: 'stream', type: 'json' },
])

/** 工具 PTC 派发：'tool/ptc-dispatch' / 'tool/ptc-dispatch-start' */
export const SESSION_TOOL_PTC_SCHEMA: Schema = defineSchema('session.tool_ptc_dispatch', [
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
  { name: 'callId', type: 'string' },
  { name: 'name', type: 'string' },
  { name: 'arguments', type: 'json' },
])

/** 命令：'command/run' / 'command/done' */
export const SESSION_COMMAND_SCHEMA: Schema = defineSchema('session.command', [
  { name: 'turn', type: 'number' },
  { name: 'name', type: 'string' },
  { name: 'args', type: 'json' },
  { name: 'result', type: 'json' },
])

/** 作业：'job/registered' / 'job/settled' */
export const SESSION_JOB_SCHEMA: Schema = defineSchema('session.job', [
  { name: 'id', type: 'string' },
  { name: 'name', type: 'string' },
  { name: 'status', type: 'string' },
  { name: 'result', type: 'json' },
])

/** 钩子：'hook/invoked' / 'hook/result' */
export const SESSION_HOOK_SCHEMA: Schema = defineSchema('session.hook', [
  { name: 'name', type: 'string' },
  { name: 'invocation', type: 'json' },
  { name: 'result', type: 'json' },
])

/** LLM 重试：'llm/retry' / 'llm/retry-started' */
export const SESSION_LLM_RETRY_SCHEMA: Schema = defineSchema('session.llm_retry', [
  { name: 'turn', type: 'number' },
  { name: 'step', type: 'number' },
  { name: 'attempt', type: 'number' },
  { name: 'reason', type: 'string' },
])

/** 模型选择：'model/selection' */
export const SESSION_MODEL_SELECTION_SCHEMA: Schema = defineSchema('session.model_selection', [
  { name: 'model', type: 'string' },
  { name: 'provider', type: 'string' },
])

/** 调度变更：'schedule/change' */
export const SESSION_SCHEDULE_SCHEMA: Schema = defineSchema('session.schedule', [
  { name: 'schedule', type: 'json' },
  { name: 'change', type: 'string' },
])

/** 会话标题：'session/title' / 'session/title-llm-request' */
export const SESSION_TITLE_SCHEMA: Schema = defineSchema('session.title', [
  { name: 'title', type: 'string' },
  { name: 'request', type: 'json' },
])

/** 请求上下文：'request/context' / 'request/header' */
export const SESSION_REQUEST_SCHEMA: Schema = defineSchema('session.request', [
  { name: 'context', type: 'json' },
  { name: 'header', type: 'json' },
])

/** 沙箱模式：'sandbox/mode' */
export const SESSION_SANDBOX_SCHEMA: Schema = defineSchema('session.sandbox', [
  { name: 'mode', type: 'string' },
])

/** 工作目录变更：'working-directory/change' */
export const SESSION_WORKING_DIR_SCHEMA: Schema = defineSchema('session.working_directory', [
  { name: 'directory', type: 'string' },
  { name: 'previous', type: 'string' },
])

/** 工作区根变更：'workspace-root/change' */
export const SESSION_WORKSPACE_ROOT_SCHEMA: Schema = defineSchema('session.workspace_root', [
  { name: 'root', type: 'string' },
  { name: 'previous', type: 'string' },
])

/** 工作区变更：'workspace/changes' */
export const SESSION_WORKSPACE_CHANGES_SCHEMA: Schema = defineSchema('session.workspace_changes', [
  { name: 'changes', type: 'json' },
])

/** 环境变更：'environment/change' */
export const SESSION_ENVIRONMENT_SCHEMA: Schema = defineSchema('session.environment', [
  { name: 'environment', type: 'json' },
])

/** 图像卸载：'image/offload' */
export const SESSION_IMAGE_OFFLOAD_SCHEMA: Schema = defineSchema('session.image_offload', [
  { name: 'image', type: 'json' },
  { name: 'ref', type: 'string' },
])

/** 反馈：'feedback/message-put' / 'feedback/message-delete' / 'feedback/record' */
export const SESSION_FEEDBACK_SCHEMA: Schema = defineSchema('session.feedback', [
  { name: 'messageId', type: 'string' },
  { name: 'rating', type: 'string' },
  { name: 'record', type: 'json' },
])

/** 动作卡片决策：'action-cards/decision' */
export const SESSION_ACTION_CARD_SCHEMA: Schema = defineSchema('session.action_card', [
  { name: 'decision', type: 'json' },
])

/** 预设选择：'agent-preset/selected' */
export const SESSION_AGENT_PRESET_SCHEMA: Schema = defineSchema('session.agent_preset', [
  { name: 'preset', type: 'string' },
])

/** 收件箱拼接：'agent/inbox/spliced' */
export const SESSION_INBOX_SPLICED_SCHEMA: Schema = defineSchema('session.inbox_spliced', [
  { name: 'messages', type: 'json' },
])

/** 会话结束种子：'session/end-seed' */
export const SESSION_END_SEED_SCHEMA: Schema = defineSchema('session.end_seed', [
  { name: 'seed', type: 'json' },
])

/** 日志交付接受：'session-log-deepseek/delivery-accepted' */
export const SESSION_LOG_DELIVERY_SCHEMA: Schema = defineSchema('session.log_delivery', [
  { name: 'delivery', type: 'json' },
])

/** Web 搜索请求：'web/deepseek-search-llm-request' */
export const SESSION_WEB_SEARCH_SCHEMA: Schema = defineSchema('session.web_search_request', [
  { name: 'query', type: 'string' },
  { name: 'request', type: 'json' },
])

/** 交付物呈现：'deliverables/presented' */
export const SESSION_DELIVERABLES_SCHEMA: Schema = defineSchema('session.deliverables', [
  { name: 'deliverables', type: 'json' },
])

/** 子代理目录：'subagent/catalog' */
export const SESSION_SUBAGENT_CATALOG_SCHEMA: Schema = defineSchema('session.subagent_catalog', [
  { name: 'catalog', type: 'json' },
])

/** 子代理模型选择策略：'subagent/model-selection-policy' */
export const SESSION_SUBAGENT_MODEL_POLICY_SCHEMA: Schema = defineSchema('session.subagent_model_policy', [
  { name: 'policy', type: 'json' },
])

/** 团队消息：'team/message/delivered' / 'team/message/queued' */
export const SESSION_TEAM_MESSAGE_SCHEMA: Schema = defineSchema('session.team_message', [
  { name: 'teamId', type: 'string' },
  { name: 'message', type: 'json' },
])

/** 团队模式：'team/mode' */
export const SESSION_TEAM_MODE_SCHEMA: Schema = defineSchema('session.team_mode', [
  { name: 'mode', type: 'string' },
])

/** 压缩裁剪：'compaction/prune' */
export const SESSION_COMPACTION_PRUNE_SCHEMA: Schema = defineSchema('session.compaction_prune', [
  { name: 'pruned', type: 'json' },
])

/** 压缩摘要：'compaction/summary' */
export const SESSION_COMPACTION_SUMMARY_SCHEMA: Schema = defineSchema('session.compaction_summary', [
  { name: 'summary', type: 'string' },
])

/** 审批策略：'approval/policy' */
export const SESSION_APPROVAL_POLICY_SCHEMA: Schema = defineSchema('session.approval_policy', [
  { name: 'policy', type: 'json' },
])

/** 权限预设：'permission/preset' */
export const SESSION_PERMISSION_PRESET_SCHEMA: Schema = defineSchema('session.permission_preset', [
  { name: 'preset', type: 'string' },
])

/** 包装助手：按各 session.* schema 校验并包装 */
export function wrapSessionUserMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_USER_MESSAGE_SCHEMA, values)
}
export function wrapSessionSystemMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SYSTEM_MESSAGE_SCHEMA, values)
}
export function wrapSessionDeveloperMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_DEVELOPER_MESSAGE_SCHEMA, values)
}
export function wrapSessionAssistantAttempt(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_ASSISTANT_ATTEMPT_SCHEMA, values)
}
export function wrapSessionToolPtc(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TOOL_PTC_SCHEMA, values)
}
export function wrapSessionCommand(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_COMMAND_SCHEMA, values)
}
export function wrapSessionJob(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_JOB_SCHEMA, values)
}
export function wrapSessionHook(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_HOOK_SCHEMA, values)
}
export function wrapSessionLlmRetry(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_LLM_RETRY_SCHEMA, values)
}
export function wrapSessionModelSelection(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_MODEL_SELECTION_SCHEMA, values)
}
export function wrapSessionSchedule(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SCHEDULE_SCHEMA, values)
}
export function wrapSessionTitle(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TITLE_SCHEMA, values)
}
export function wrapSessionRequest(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_REQUEST_SCHEMA, values)
}
export function wrapSessionSandbox(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SANDBOX_SCHEMA, values)
}
export function wrapSessionWorkingDir(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_WORKING_DIR_SCHEMA, values)
}
export function wrapSessionWorkspaceRoot(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_WORKSPACE_ROOT_SCHEMA, values)
}
export function wrapSessionWorkspaceChanges(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_WORKSPACE_CHANGES_SCHEMA, values)
}
export function wrapSessionEnvironment(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_ENVIRONMENT_SCHEMA, values)
}
export function wrapSessionImageOffload(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_IMAGE_OFFLOAD_SCHEMA, values)
}
export function wrapSessionFeedback(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_FEEDBACK_SCHEMA, values)
}
export function wrapSessionActionCard(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_ACTION_CARD_SCHEMA, values)
}
export function wrapSessionAgentPreset(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_AGENT_PRESET_SCHEMA, values)
}
export function wrapSessionInboxSpliced(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_INBOX_SPLICED_SCHEMA, values)
}
export function wrapSessionEndSeed(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_END_SEED_SCHEMA, values)
}
export function wrapSessionLogDelivery(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_LOG_DELIVERY_SCHEMA, values)
}
export function wrapSessionWebSearch(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_WEB_SEARCH_SCHEMA, values)
}
export function wrapSessionDeliverables(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_DELIVERABLES_SCHEMA, values)
}
export function wrapSessionSubagentCatalog(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SUBAGENT_CATALOG_SCHEMA, values)
}
export function wrapSessionSubagentModelPolicy(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_SUBAGENT_MODEL_POLICY_SCHEMA, values)
}
export function wrapSessionTeamMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TEAM_MESSAGE_SCHEMA, values)
}
export function wrapSessionTeamMode(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_TEAM_MODE_SCHEMA, values)
}
export function wrapSessionCompactionPrune(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_COMPACTION_PRUNE_SCHEMA, values)
}
export function wrapSessionCompactionSummary(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_COMPACTION_SUMMARY_SCHEMA, values)
}
export function wrapSessionApprovalPolicy(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_APPROVAL_POLICY_SCHEMA, values)
}
export function wrapSessionPermissionPreset(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(SESSION_PERMISSION_PRESET_SCHEMA, values)
}

