/**
 * agent-loop.ts — tool-calling 循环内核（platform-08-1 V2）
 * ============================================================================
 * 参考 DeepSeek harness 的 agent loop 语义：模型可发 `tool_calls` → 逐个执行 →
 * 结果以 `role:'tool'` 消息回灌 → 再调 LLM，直至模型不再要求工具（completed）、
 * 达到轮数上限（max_turns）或被外部中断（aborted）。
 *
 * 设计约束：
 *   - **纯内核**：`callLlm` 与工具执行器全部**注入**（零 I/O、零 DOM/Pinia/Vue）→ 可被 node:test 直接验证。
 *   - 终止一律走**结构化结果**（`stopped: 'completed' | 'max_turns' | 'aborted' | 'error'`），不抛裸异常。
 *   - 未知工具 / 执行抛错 → 以 `isError:true` 的工具结果**回灌给模型**（模型可自行纠正），而非中断整个循环。
 *   - 每轮通过 `onStep` 上报（供 UI 的调用树 / 统计条消费，对齐 dsh tool-call-tree）。
 */

import type { AgentTool, HookRunnerLike, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { createClosingGate, touchedPathOf } from './agent-closing-gate.ts'
// P5 那四个是**值**（时限判据 / 赛跑 / 死线信号 / 超时文案），必须走值导入。
// 把它们塞进 `import type` 的名单里，类型闸一声不响（llm-runtime 带 @ts-nocheck 更是全盲），
// 跑起来才 ReferenceError —— 本仓 的 `jobMark`、的 `isApiKeyMask` 同一族，
// 所以这条错现在有了锁（`tool-deadline.test.ts` ⑤-4 扫全仓的 import type 名单）。
import { deadlineOf, deadlineSignal, toolTimeoutText, withToolDeadline } from '../../tool/core/tool-registry.ts'
import { parseLoopBudgets, callSignature, turnProgress, nextIdleTurns, addTokens, tokenFuseHit } from './agent-loop-progress.ts'
// 外部 Hook 的载荷构造（字段名逐字对齐 CC / Codex 两套方言；协议本体在 lib/hook-protocol.ts）
import { postToolPayload, preToolPayload } from '../../skill/core/skill-hook-protocol.ts'
// A3：错误分类是数据，不是「等最外层去 grep 文案」。这一跳是链子上唯一还拿着真 Error
// 的地方（再往上 `error?: string` 就把它拍扁了），所以判据在这里取。
import type { LlmErrorKind } from '../../llm/core/llm-error-data.ts'
import { kindOfError } from '../../llm/core/llm-error-data.ts'
import { decideToolCall } from '../../tool/core/tool-perms.ts'
import { createRepeatTracker } from '../../agent/core/core-repeat-reminder.ts'
import { getJobNoticeSource } from '../../task/core/task-job-notice-bus.ts'
import { getInstructionSource } from '../../agent/core/core-instruction-bus.ts'
import { takeSteering, type SteeringItem } from '../../agent/core/core-steering-bus.ts'
import { createToolOutputReadTool, TOOL_OUTPUT_READ } from '../../tool/core/tool-output-read.ts'
import { boundToolText, boundToolParts, MODEL_TOOL_RESULT_MAX_TOKENS } from '../../agent/core/core-result-budget.ts'
import { getGoalManager, getTaskStore, getTaskNudgeCounters, setTaskNudgeCounters } from './agent-state.ts'
import { GOAL_UI_TURNS_DEFAULT } from '../../agent/core/core-goal-display.ts'
import { renderGoalRoundFromProxy, renderGoalRoundLine } from '../../agent/core/core-goal-store.ts'
import { TURNS_BETWEEN_ATTACHMENTS } from '../../task/core/task-plan-reminders.ts'
import { agentRootsReady } from './agent-state-root.ts'
import type { LoopProxy } from '../../../src/core-loop-proxy-contract.ts'
import {
  advanceTaskNudgeCounters, shouldEmitTaskReminder, renderTaskReminder, renderTaskList, TASK_ACTIVITY_TOOLS,
  type TaskNudgeCounters,
} from '../../session/core/session-task-store.ts'
/** OpenAI 风格的模型工具调用请求 */
export interface ModelToolCall {
  id: string
  type?: 'function'
  function: { name: string; arguments: string }
}

/** 多模态内容块（OpenAI 形状子集；platform-08-1 V8 read_image 回灌用） */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

/** 循环内流转的消息（OpenAI chat 形状子集） */
export interface LoopMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  /** V8: 纯文本，或多模态 parts（工具回灌图片时为 parts） */
  content: string | ContentPart[]
  /** assistant 消息携带的模型工具调用请求 */
  tool_calls?: ModelToolCall[]
  /** tool 消息对应的调用 id */
  tool_call_id?: string
  name?: string
  /** （对齐 dsh llm-deepseek/serialize.ts）：思考型模型在 **tool-call 轮**必须回传
   *  思维链，否则模型下一轮会丢失自己的推理、表现为「忘记刚才要做什么」。 */
  reasoning_content?: string
}

import {
  needsApproval, allowFromOutcome, refusalText, askedRow, withDecision,
  isPlanBlocked, planBlockReason, isMarkdownPlan, EXIT_PLAN_TOOL, ENTER_PLAN_TOOL,
  autoReviewTriggerOf, workspaceOutsideTargets, autoReviewAllowText, autoReviewDenyText, autoReviewFailureText,
  type ApprovalAsk, type ApprovalOutcome, type ApprovalAudit, type AgentApprovalOptions,
  type AutoReviewRecord, type AutoReviewVerdict,} from '../../takeover/core/takeover-approval.ts'
import {
  enterPlanMode, exitPlanMode, readPlanFile, planFilePath as planFilePathFor, getPlanManager,
} from '../../task/core/task-plan-store.ts'
import { isToolAlwaysAllowed, isToolSessionAllowed, rememberToolAlwaysAllowed, rememberToolSessionAllowed, takeApprovalScope } from '../../takeover/core/takeover-approval-policy.ts'
import { parseSandboxRequest, decideSandbox, sessionSandboxMode, type SandboxMode } from '../../tool/core/core-sandbox-escalation.ts'
import { planRemindersForTurn } from '../../task/core/task-plan-reminders.ts'
import { foldHistoryForRequest, contextFoldBudgetOf, CONTEXT_FOLD_SAFETY_TOKENS } from '../../../src/core-history-fold.ts'
import { repairToolPairing } from '../../tool/core/tool-pair-repair.ts'
import { compactWithLlm, summaryPrefix } from '../../agent/core/core-context-compaction.ts'
import type { ChatMessage } from '../../session/core/session-store.ts'
import { estimateTokens } from '../../../src/core-token-estimate.ts'
/** 注入的 LLM 调用（由调用方实现：真实 provider / mock / 测试桩） */
/** 参数增量冒泡到界面的最小间隔（毫秒）。见 `LlmCaller` 的 onToolCallArgs 说明。 */
const TOOL_ARGS_PUBLISH_MS = 50

/**
 * 「一直允许」那本账（用户 2026-10-23：「能不能做成一直允许，不然每次我都要重新操作」；
 * 2026-10-27 改成本机持久账）：账在 `approval-policy.ts`，**按工具名**记，
 * 刷新/重启仍生效；撤销从审批卡的提示条走。它只跳过**问人**那一层 ——
 * 硬拒那几维在这段之前就返回了。
 */

export type LlmCaller = (req: {
  messages: LoopMessage[]
  tools?: unknown[]
  signal?: AbortSignal
  /**
   * 流式实现**必须**在第一个非空增量（正文 / 思考 / 工具参数任一种）到达时调用一次。
   * 内核据此记 `step/start → 首 token` 的时延（`LoopStep.ttftMs`）。为什么是这一个数：
   * dsh 的 tok/s 分母是**解码窗口**（首 token → 定稿），不是整次请求的墙钟 —— 后者把
   * prefill（排队 + 读上下文 + 首块计算）算进去，长上下文时会把一个 1400 tok/s 的模型
   * 报成 200 tok/s，而用户拿这一格判断「这台模型现在多快」。
   * 没调用 ⇒ ttft 不写 ⇒ 界面那一格自己说「未记录」，不拿整轮墙钟冒充解码速率。
   */
  onFirstToken?: () => void
  /**
   * 流式实现在**模型刚吐出一个工具名**时调用一次（每个 call id 一次，参数此时还没收齐）。
   * 内核把它转成一条 `preparing`（界面立刻有一行「排队中」，而不是等整段流跑完才第一次出现），
   * 并把它算作首 token —— 名称增量本身就是解码出来的，漏了它，「只调工具不写正文」的那一轮
   * 就没有 ttftMs，界面那一格 tok/s 会显示「未记录」。
   * 名字一到即定名（dsh 口径：不拼完、不回头改），随后派发时 `onToolPrepare` 带整段参数再覆盖一次。
   */
  onToolCallName?: (named: { id: string; name: string }) => void
  /**
   * 流式实现每收到一段**参数原文**调用一次（`{id, delta}`，不解析、不重组）。
   * 内核按 id 把片段接长，随同一行 preparing 一起冒泡 —— 用户在参数还在流的时候看得清它在长，
   * 而不是干等一个「排队中」。这条按 `TOOL_ARGS_PUBLISH_MS` 节流（dsh 的 publication:
   * 'animation-frame' 同一件事）：逐字冒泡会把上层的「整表复制再上屏」打到每秒几十次。
   */
  onToolCallArgs?: (args: { id: string; delta: string }) => void
}) => Promise<{ content?: string; tool_calls?: ModelToolCall[]; usage?: unknown; reasoning_content?: string } | null>

/** 单个工具的执行结果（回灌形态） */
export interface ToolResultEntry {
  id: string
  name: string
  /** V8: 纯文本，或多模态 parts（read_image 回灌图片） */
  content: string | ContentPart[]
  isError: boolean
  /**
   * 本次调用**实际**的开始/结束时刻（epoch ms）。两条缺席规则都是判据的一部分：
   *  - 未派发的调用（取消时合成的 `ABORTED_BEFORE_DISPATCH`）两个键都不写 —— 它没跑过，
   *    写 0 会让界面把「没执行」读成「执行得很快」；
   *  - `endedAt` 只有在拿到结果之后才有意义，所以 running 态由上层用 `startedAt` 自己走秒。
   * 上层 `toToolCallRecord` 据此算 `duration`，不再按「整轮墙钟减上一次」倒推 ——
   * 那个旧形状在**并行池**里给第一条调用记走全轮耗时、其余记 ~0ms（并行不是串行，差值恒 0）。
   */
  startedAt?: number
  endedAt?: number
  /**
   * 这次调用改了几行（`+N −M` 那两个数）**与那一趟算出来的正文**。工具自己算：它手里同时有
   * 改前与改后的全文，而外层（宿主/界面）拿不到旧像 —— 让上层去猜就是拿字节数冒充行数
   * （本仓此前的形状）。约定与 `__text` / `__image` 同一条：工具在返回值里挂 `__diff`，
   * 内核原样搬到这一格。没改任何行就**不写这一格**（写 `{added:0,removed:0}` 会让界面说
   * 「它动了手但一行没改」，而那与「这个工具不产出行变更」是两件事）。
   * ⚠ 正文与「这是上界」/「正文为什么没有」那两格必须**一起搬**：只搬数字而把截断标志丢了，
   * 界面就会把一份被截断的补丁当成全量改动画出来（下面那一格白名单就是这条判据的落点）。
   */
  diff?: import("../../../src/dev-line-diff.ts").CarriedLineDiff
  /**
   * 这次调用是**被中断**的（用户按停止 / 回合被取消 / 审批还挂着时整回合被中止），不是执行失败。
   * 为什么单独一个标而不是让上层去匹配文案：文案是给人读的，改一个字上层就静默把
   * 「被中断」画成「失败了」—— 用户会去查一个不存在的问题。判据要来自内核的事实。
   */
  aborted?: boolean
  /** 这一条成功执行即终结本回合（dsh concludesTurn；判据在结果上，不在工具名上） */
  concludesTurn?: boolean
  /**
   * 收口那一条**顺带交出的本轮正文**（`__turnText`）。存在的理由很具体：
   * 群里 `channel_reply` 发完话，模型那轮往往一个字正文都不给 ⇒ 上层那句「正文为空」
   * 判定会再追一次收尾轮（实测多打一次上游），而那句话本身就在工具参数里。
   * 内核不猜、不拼：只有结果自己交这一格，才有正文。
   */
  turnText?: string
}

export interface LoopStep {
  turn: number
  /** 本轮模型请求的工具调用（无则为本轮即终结轮） */
  toolCalls?: ModelToolCall[]
  /** 本轮工具执行结果 */
  results?: ToolResultEntry[]
  /** 终结轮的模型文本输出 */
  content?: string
  /** : 本轮模型的思维链（thinking 模型可能把结论放这里而 content 为空） */
  reasoning?: string
  /**
   * 本轮 **LLM 调用**的墙钟耗时（epoch ms 差值，不含工具执行）。
   * 轨迹视图要能分辨「模型想了 8 秒」与「工具跑了 8 秒」—— 只有 round 级 totals 时，
   * 用户看到一条慢的工具行会去优化执行器，而真凶常常是模型响应慢（下一步动作相反）。
   */
  llmMs?: number
  /**
   * 本轮的**首 token 时延**（step/start → 第一个非空增量）。对齐 dsh 的 `assistant/message.time`
   * 与 `firstTokenTime` 那一对边界：有了它才谈得上「解码窗口 = llmMs − ttftMs」，
   * 也就才有真的 tok/s。没报（非流式实现、老数据）就不写这一格 —— 界面写「未记录」。
   */
  ttftMs?: number
  /** 本轮末次 LLM 响应携带的 usage（若有）—— 逐轮计量，让轨迹能说「这一轮花了多少 token」 */
  usage?: unknown
  /** 本轮工具执行的合计墙钟（从整轮派发起到最后一个结果落地；并行时小于各条之和） */
  toolMs?: number
}

export type LoopStopReason = 'completed' | 'max_turns' | 'aborted' | 'error'

export interface AgentLoopResult {
  /** 终结轮（或最后一轮）的文本输出；max_turns/aborted 时为最后可得文本 */
  content: string
  /** 实际执行的 LLM 调用轮数 */
  turns: number
  steps: LoopStep[]
  stopped: LoopStopReason
  error?: string
  /** A3：`error` 那句人话属于哪一档（`backend`=后端不可达 / `model`=模型或密钥配置 /
   *  `generic`=说不出）。上层据此把这一轮画成三种不同的事，而不是同一条红色横幅。 */
  errorKind?: LlmErrorKind
  /** 上游给过的 HTTP 状态码（没给就不带 —— 不猜一个数顶上） */
  errorCode?: number
  /**
   * 更细的收口原因（`stopped` 的四态保持不变，供存量宿主零改动用）。
   * `model_done` = 真跑过工具后模型自己收口；`no_tool_calls` = 一件工具都没用过就收口
   * （对本地小模型这就是「只说了句话」）；`wall_clock` = 撞墙钟预算（`stopped` 仍报 max_turns）；
   * `max_turns` = 轮次用满；`no_progress` = 连续多轮没有新进展（撞软预算后再判的）；
   * `token_budget` = 撞累计 token 保险丝；其余与 `stopped` 同义。
   */
  stopReason?: 'model_done' | 'no_tool_calls' | 'max_turns' | 'wall_clock' | 'no_progress' | 'token_budget' | 'aborted' | 'error'
  /** 末次 LLM 响应携带的 usage（若有，供统计条/计量） */
  usage?: unknown
  /** : 结束时的完整对话历史（含 assistant.tool_calls 与 role:'tool' 结果）。
   *  上层据此补一次「收尾轮」——本地小模型常在工具循环后不给正文，或轮次耗尽被硬截断。 */
  messages?: LoopMessage[]
}

export interface AgentLoopOptions {
  /** 初始消息（system/user），循环在其后追加 assistant/tool 轮次 */
  messages: LoopMessage[]
  /** 可用工具（循环内以 OpenAI `tools` 形态喂给模型） */
  tools: AgentTool[]
  /**
   * 本轮没有直接下发、可由 `load_tools` 按需装载的工具（工具瘦身：常驻集之外的场景组）。
   * 省略/空 = 不注入 load_tools，行为与旧版一致。
   */
  deferredTools?: AgentTool[]
  /** 工具 schema 的绝对 token 预算（含装载后的总量）。0/省略 = 装载不设限。 */
  toolBudgetTokens?: number
  callLlm: LlmCaller
  /** LLM 调用轮数上限（防止失控循环），默认 8 */
  maxTurns?: number
  /**
   * 上下文折叠预算（token）。**只许传真窗口**（引擎自报或用户手填），缺省就什么都不折 ——
   * 拿界面那个带缺省档的分母来裁历史，等于用一个猜的数删人的对话（同一口径见 llm-runtime.ts:713）。
   * 省略 / 0 / 负数 = 不折，存量宿主零行为变化。
   */
  contextBudgetTokens?: number
  /**
   * 运行中自动摘要成功时回调（只报读数；压缩改的是循环内这一份历史，会话屏上的原文不动）。
   * 由宿主决定怎么留痕（App/日志）；不传 = 行为零变，只是没有这一格读数。
   */
  onCompact?: (info: { removed: number; mode: 'llm' | 'extractive' }) => void
  /** 运行中自动摘要开关（默认开）。只验请求侧折叠的调用方可以关掉，行为与旧版逐字相同 */
  midRunCompact?: boolean
  /**
   * 墙钟预算（毫秒；模型调用 + 工具执行都算）。省略 / 0 = 不限（存量宿主零改动用）。
   * 到点以 `stopped:'max_turns' + stopReason:'wall_clock'` 收口 —— 四态枚举不扩，
   * 但上层能凭 stopReason 说清「是时间用完，不是轮次用完」。
   */
  deadlineMs?: number
  /**
   * 撞软预算（`maxTurns`）之后按「有没有进展」续跑，而不是直接硬停（用户 2026-11-07 裁定）。
   * 每续一段 = `baseTurnBudget` 轮；连续 `idleTurns` 轮没有新东西（无新工具调用 / 重复调用且结果相同）
   * 才收口，`stopReason='no_progress'`。`false` = 旧行为（撞顶即停）；省略 = 默认开（idleTurns=3）。
   */
  progressExtension?: false | { idleTurns?: number }
  /** 绝对轮次保险丝：只有它才真正按轮次硬停（缺省 200）。别再拿 25/40 当刹车。 */
  absoluteMaxTurns?: number
  /** 累计 token 保险丝（prompt+completion 之和；0 = 不限，缺省 12,000,000）。 */
  maxTotalTokens?: number
  /**
   * 空转续跑：一轮没点名任何工具、且整条对话从头到尾**一件工具都没跑过**时，
   * 不立刻收口，而是把这段指令灌回去让它真正动手，最多 `max` 次（缺省 2）。
   * 只对「一件工具都没用过」生效 —— 跑过工具之后模型自己收口是正常完成，不拦。
   * `onlyWhenEmpty:true` = 只在收口那一轮**正文为空**（只回了思考/空回复）时才催 ——
   * 云端档用这一维：普通问答有正文，不受扰；「只回思考就结束」被顶回去动手。
   * 省略整格 = 立即 completed。
   */
  noToolNudge?: { text: string; max?: number; onlyWhenEmpty?: boolean }
  /** 外部中断信号 */
  signal?: AbortSignal
  
/** 会话权限（V4：dangerous 工具须 allowTools） */
  perms?: { allowNetwork?: boolean; allowTools?: boolean; fullAccess?: boolean; autoReview?: boolean }
  /**
   * b: 档案级「可批准工具」白名单（`tools.allow`；省略/null = 不限制）。
   * 与 `perms.allowTools` 分属两维 —— 前者人事前配、后者运行时点批准，两者都过才放行。
   */
  agentToolsAllow?: string[] | null
  /** : 会话工作目录 → 透传进 ToolExecutionContext（写类工具沙箱根） */
  cwd?: string
  /** 会话的附加工作目录（写口沙箱一起认；判据在 executors/fs-common.ts 一份）*/
  sandboxRoots?: string[]
  /**
   * （对齐 DSH `fs-same-mode`）：**这一会话的沙箱档** → 透传进 `ToolExecutionContext`。
   * 三档 `read-only` / `workspace-write` / `danger-full-access`。省略 = 宿主没表态，
   * 内核按 `perms` 现推（判据 `sandbox-escalation.sessionSandboxMode` 一份）；
   * 给了就越界升档判定拿它当基准 —— 会话已经是全盘档时，声明同档的写不再问人。
   * 与 `approval.policy` 正交（那一格管问不问人，这一格管写口能越出工作根多远）。
   */
  sandboxMode?: SandboxMode
  /** : 会话 id → 透传进 ToolExecutionContext（会话级工具状态键） */
  sessionId?: string
  /** : 会话绑定助手 id → 透传进 ToolExecutionContext（自主档案调整写入目标） */
  agentId?: string
  /** : 当前委派深度（顶层省略 = 0）→ 透传进 ToolExecutionContext，subagent 工具做深度记账 */
  subagentDepth?: number
  /** 2026-09-28：工具**即将执行**时上报一次（UI 据此先出 running 卡片）。
   *  没有这个口子，`toToolCallRecord` 的 running 分支就没有生产者 —— onStep 只在整轮跑完后冒泡。 */
  onToolStart?: (call: ModelToolCall, startedAt: number) => void
  /** 上报一条 `preparing`（界面据此先出/改写那一行）。会被调用两次：模型刚吐出这个名字时
   *  （参数还没收齐），以及这一轮整段收齐、即将派发时（同一个 id 覆盖同一行）。 */
  onToolPrepare?: (call: ModelToolCall, turn: number) => void
  /**
   * 工具**单条执行完毕**即上报（不等整轮）。
   * 为什么不能只有 `onStep`：一轮里 4 条并行调用跑完最快的那条也要等最慢的那条才冒泡，
   * 于是界面上「已完成的卡片」与「还在转的卡片」是同一段时间里一起变绿的 ——
   * 用户看不出谁慢、看不出进度在走（dsh 的事件模型是 item started/updated/completed 三态，
   * 每条调用各自收口；这里对齐的是那一条）。缺席 = 零行为变化（旧宿主不受影响）。
   */
  onToolEnd?: (call: ModelToolCall, entry: ToolResultEntry) => void
  /** （对齐 dsh maxParallelToolCalls）：同轮并行工具池的并发上限，默认 4。
   *  仅对声明 `concurrencySafe` 的非危险工具生效；其余调用形成独占屏障。0/负数回落默认。 */
  maxParallelToolCalls?: number
  /** （对齐 dsh guard/repeat-tool-reminder）：连续重复调用提醒护栏。
   *  默认开启（只提醒不否决）；显式传 false 关闭。 */
  repeatReminder?: false | { thresholds?: number[]; argumentsPreviewChars?: number }
  /**
   * 「问人」那一层（2026-10-07，对齐 dsh user-approval）。省略 = 不介入，存量调用点零变化。
   * 硬拒那一层（`tool-perms.decideToolCall`）在它**之前**且不受它影响 —— 问人只能把
   * 「本来可以但要先说一声」的那部分交给人，不能把「本来不许」问成「问了就行」。
   */
  approval?: AgentApprovalOptions
  /**
   * 外部 Hook（Claude Code / Codex 方言，2026-11-13）。省略 = 这一宿主没有 hook 能力。
   * 只在这一层注入「怎么跑」；协议判定仍在 lib/hook-protocol.ts，命令执行在宿主侧。
   */
  runHook?: HookRunnerLike
  /**
   * 计划模式起手值（2026-10-07，dsh 的第三条旋钮）。true = 这一轮只许看与查，
   * 改动本机状态的工具一律拦下，直到模型交出 `exit_plan_mode` 那份计划且人点了批准。
   * 它与 `approval.policy` **正交**（能叠在任何一个档位上），所以不复用那个字段。
   */
  planMode?: boolean
  /**
   * 会话级「目标」的每回合灌入（2026-10-10，对齐 Qoder CN 的 goal_state 附属件）。
   * 省略 = 开。传 false 的那一种调用方是**自己不带会话身份**的（子代理、离盘脚本直调引擎），
   * 让它们共享父会话的目标会双重计数 —— 目标预算是**人的那一份**，一个回合只该扣一次。
   */
  goalReminder?: false
  /**
   * 会话状态代理（2026-10-10，契约在 `loop-proxy-contract.ts`）。
   * **只在当前进程没有本机落点时才用得上**：那正是应用壳里聊天的那条腿 —— 循环跑在渲染进程，
   * 而目标 / 清单 / 计划三台引擎写的是后端那台机器的盘（与 `llm-call/remote.ts` 对工具做的是
   * 同一件事）。Node 侧（群聊、任务台、单测）落点是注册过的，这一格即使传了也被忽略 ——
   * 两边的判据仍然只有引擎那一处，代理只是把同一批方法换个进程调。
   */
  stateProxy?: LoopProxy
  /** 每轮回调（调用树/统计条消费） */
  onStep?: (step: LoopStep) => void
  /**
   * 用户「推送」进来的插话已经灌进下一轮请求 ⇒ 宿主把队列 chip 换成真正的用户消息。
   * 回调而不是宿主自己猜：灌进去的时刻只有内核知道（那一轮的开头）。
   */
  onSteeringDelivered?: (items: SteeringItem[]) => void
  /**
   * agent-hooks（对齐 Trae Hooks）：工具调用前/后的钩子注入口 —— 宿主回调查自己
   * 的钩子配置，返回**要注入的文本**（null = 不注入）。内核保持纯净：只搬运文本，
   * 不读任何配置源。注入形状仿 repeat-reminder：`role:'user'` 消息，模型下一轮可见。
   *   - `before`：assistant tool_calls 消息入栈后、工具派发前逐条调用；
   *   - `after`：工具结果消息入栈后逐条调用（未派发的合成 abort 结果不触发 —— 工具没跑，
   *     「调用后」就没发生）。
   */
  toolHooks?: {
    before?: (call: ModelToolCall) => string | null
    after?: (call: ModelToolCall, entry: ToolResultEntry) => string | null
  }
  /**
   * 卡级执行流 auto-write（2026-11-12，AZIYA-plus；DSH 任务板仅 board.json、无此能力）。
   * 只给"正在干一张**盘卡**"的 host 传（普通聊天/群聊/子代理都不传 ⇒ loop 保持零 I/O 纯内核）。
   * 传了才动：本回合 agent **真做了事**（有非-error 工具，或正文非空）才追加一行 terse ——
   * 文本由 loop 现推（末次成功工具名+首关键参，或助手末句，≤96 字、terse、不额外跑 LLM）；
   * 真写口（继承 `appendCardFlow` 的 base_sha 乐观锁 + SPINE_FLOW_MAX 封顶）在 **host 闭包**里，
   * loop 只产文本，**不碰盘、不反写** board.json（验收②③由写口自身保证）。
   */
  flowAppend?: (turn: number, entry: string) => {
    ok: boolean
    reason?: string
    flow?: string[]
    afterBytes?: number
  } | null

}

function toolResultMessage(entry: ToolResultEntry, maxTokens?: number): LoopMessage {
  // 回灌前收窄（见 result-budget.ts）：只收**给模型的这一份**。
  // entry.content 原样留着进 ToolCallRecord.details.output ⇒ 界面与轨迹看到的仍是完整输出，
  // 而这份原文同时进收窄处的取回缓存（`tool_output_read` 那一件吃的就是它）——
  // 所以省略标记里那句「用 tool_output_read 取回」是真话，不是指向一个不存在的留存位。
  // 多模态 parts 不动：那里面是图片本身，收窄它既没有意义（不是字符量的问题）也会把
  // read_image 的图整张弄坏。
  const bounded = typeof entry.content === 'string' ? boundToolText(entry.content, maxTokens, entry.name, entry.id) : null
  // 多模态那一族走另一把尺（图按体积与张数整张撤，不切半 —— 切半的 base64 上游会报解码错）。
  // 同样只动**给模型的这一份**：entry.content 原样进记录，界面与轨迹里那张图一张都不会少。
  const parts = Array.isArray(entry.content) ? boundToolParts(entry.content) : null
  return {
    role: 'tool',
    content: bounded ? bounded.text : (parts && parts.changed ? (parts.parts as ContentPart[]) : entry.content),
    tool_call_id: entry.id,
    name: entry.name,
  }
}

/**
 * 附属件（工作区指令 / 钩子 / 目标提示）进上下文前的预算闸。
 * 病：AGENTS.md 这一族由后端按 64KB 预算整份给过来，而本地 8k 窗口装不下 ——
 * 一条附属件就顶满整窗，模型连工具都还没调就撞上下文上限（2026-11-06 实测）。
 * 做法与工具结果同一条口径：只收**给模型的这一份**，原文仍在盘上，头部（规则主体）优先保留。
 */
function boundContextNote(text: string, maxTokens: number): string {
  const src = String(text ?? '')
  if (!(maxTokens > 0) || estimateTokens(src) <= maxTokens) return src
  const budget = Math.max(1, maxTokens - 80)
  let cut = Math.min(src.length, budget * 2)
  while (cut > 0 && estimateTokens(src.slice(0, cut)) > budget) cut = Math.floor(cut * 0.9)
  return `${src.slice(0, cut)}\n…（本段超出本轮上下文预算，后续未注入；需要时用 read 查看原文件）`
}

/**
 * 从一回合的工具调用 / 正文推一行 **terse** 执行流（不跑 LLM、不读盘；两样都空 ⇒ 空串=不记行）。
 * 口径（§8.5 执行流）：末次**成功**工具优先（名 + 首个关键参）；无成功工具则用助手正文截短。
 * terse=去多余空白/尾点、封顶，保证"一回合一行"、不夹整段输出。
 */
function deriveTerseLine(
  calls: ModelToolCall[],
  results: ToolResultEntry[],
  content: string | ContentPart[] | undefined,
): string {
  const text =
    typeof content === 'string' ? content
    : Array.isArray(content) ? (content.find((c) => c.type === 'text')?.text ?? '')
    : ''
  const okTool = calls.find((c, i) => {
    const r = results[i]
    return r && !r.isError && c.function?.name
  })
  if (okTool) {
    const name = String(okTool.function.name)
    let arg = ''
    try {
      const a = JSON.parse(String(okTool.function.arguments ?? '{}'))
      const vals = Object.values(a)
      if (vals.length) arg = String(vals[0] ?? '')
    } catch { arg = '' }
    const line = (arg ? `${name}(${arg})` : name).replace(/\s+/g, ' ').trim()
    if (line) return line.replace(/\.$/, '').slice(0, 96)
  }
  const fromText = text.replace(/\s+/g, ' ').trim()
  return fromText ? fromText.replace(/\.$/, '').slice(0, 96) : ''
}

/**
 * 跑一个工具级外部 Hook 点（PreToolUse / PostToolUse）。
 * 返回 null = 没配 hook / 宿主没能力 / hook 自己坏了 —— 三种都按「没有 hook」处理（fail-open），
 * 不拿一次 hook 配置的失误换掉整个回合（与 DSH「hook 不能炸调用方」同一条）。
 */
async function runToolHook(
  ctx: ToolExecutionContext,
  point: 'PreToolUse' | 'PostToolUse',
  name: string,
  args: unknown,
  callId: string,
  response?: string,
): Promise<import("../../skill/core/skill-hook-protocol.ts").HookRunOutcome | null> {
  const runner = ctx.runHook
  if (!runner) return null
  try {
    const status = await runner.status()
    if (!status.enabled || !status.points.includes(point)) return null
    const hctx = { dialect: status.dialect, sessionId: ctx.sessionId, cwd: ctx.cwd, turn: ctx.turn }
    const payload = point === 'PreToolUse'
      ? preToolPayload(hctx, { name, input: args, callId })
      : postToolPayload(hctx, { name, input: args, callId, response: response ?? '' })
    return await runner.run({ point, subject: name, payload, signal: ctx.signal })
  } catch {
    return null
  }
}

/** 执行单个工具调用（未知工具/审批拒绝/执行异常 → isError 结果，不抛） */
async function executeToolCall(
  call: ModelToolCall,
  tools: AgentTool[],
  ctx: ToolExecutionContext,
  /**
   * 本次调用之前、本轮循环里已经留下的那几行会话消息（审查者的判据要按「谁授权过什么」，
   * 只给最后一句不够 —— 对齐 dsh `snapshotAutoReview` 的 history）。缺省 = 单轮宿主，
   * 审查者只看到环境与待审调用本身。
   */
  history?: readonly { role: string; content: unknown }[],
): Promise<ToolResultEntry> {
  const name = String(call?.function?.name || '')
  // 即将执行 = running 卡片的唯一生产者。注意这一跳现在住在 `runOne`（派发那一刻）而不是这里：
  // 那里才有**实测的开始时刻**，而界面上「还在跑」的那一行要靠它走秒（A5）。
  // 语义没变：仍然在闸与执行**之前**，被拒/未知也要有一条在飞的历史，
  // 否则界面只显示"成功的调用"，把拒绝藏成了什么都没发生（§1.6 同一条）。
  /**
   * `enter_plan_mode` / `exit_plan_mode` 是**循环的控制动作**，不是对外能力，所以它们不住注册表、
   * 在这里拦 —— 而且必须拦在「未知工具」判定之前，否则模型每次交计划都会收到一句 unknown tool，
   * 那份计划根本没被人看过（形状对得上 dsh 的 EXIT_PLAN_MODE）。
   * 程序只判形状（一级标题 + 正文），**内容合不合格由人点头** —— 不替人判断这个做法对不对。
   *
   * ⚠ 2026-10-10 按 Qoder CN 的实体改齐一处要点：**计划只有一个来源，就是盘上那一页文件**。
   *   `ExitPlanMode` 的参数里没有正文（bundle schema `B$s` @992874 只有 `allowedPrompts`）。
   *   旧版把 `plan` 做成必填参数 ⇒ 同一件事有两个来源（聊天里那份与盘上那份），
   *   而人在界面上改的是**文件**，参数那一份就成了没人看过的草稿。
   */
  if (name === ENTER_PLAN_TOOL || name === EXIT_PLAN_TOOL) {
    /**
     * 这两件是**控制动作**、不走 `tool.execute`，所以外层那道"执行异常→isError"的兜底够不着它们，
     * 而它们要落盘（那一页计划文件）。两条腿都没有才是真不能用：本进程有落点（Node 侧），
     * 或宿主给了会话状态代理口（浏览器侧那条腿）。都没有时抛出来就是整回合崩
     * （build 绿、一跑才白的那一族），所以在这儿一句说清缺的是哪一格。
     */
    if (!agentRootsReady() && !ctx.stateProxy) {
      return {
        id: String(call?.id || ''), name, isError: true,
        content: `ERROR: ${name} 要把那一页计划写到本机落点，而当前进程没有注册落点、也没有会话状态代理口。`,
      }
    }
  }
  if (name === ENTER_PLAN_TOOL) {
    if (ctx.plan?.active) {
      return { id: String(call?.id || ''), name, isError: false, content: 'Already in plan mode.（这一轮已经在计划态里了，直接把打算做的事写进那一页即可）' }
    }
    let reason = ''
    try {
      const raw = call?.function?.arguments
      const a = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}
      reason = String((a as { reason?: unknown } | null)?.reason || '')
    } catch { /* 坏 JSON 就当没给理由：进入这一态不取决于那一句 */ }
    // 参照物那条律（现读 app.asar @105523117）：助手想进计划模式是**一件要人批的事** ——
    // 那句 `setPlanMode(会话, true, "agent")` 写在批准卡的「允许」回调里，不在工具本体里。
    // 所以这一支先问人；没有提问口就是「没人能批」⇒ 不进（与交计划那一支同样失败关闭，不默认放行）。
    const enterId = String(call?.id || '')
    const enterAsk: ApprovalAsk = {
      id: enterId || `plan-enter-${Date.now()}`,
      ...(call?.id ? { callId: String(call.id) } : {}),
      toolName: name,
      argsPreview: { ...(reason ? { reason } : {}) },
      reason: (reason || '助手想先出一份计划再动手') + '；批了之后这一轮起只许读，改动要等人批过计划',
    }
    const eap = ctx.approval
    const enterAsked = askedRow(enterAsk, Date.now())
    eap?.onAudit?.(enterAsked)
    let enterOutcome: ApprovalOutcome = 'unavailable'
    if (eap?.ask) {
      try { enterOutcome = await eap.ask(enterAsk, ctx.signal) } catch { enterOutcome = 'unavailable' }
    }
    if (ctx.signal?.aborted) enterOutcome = 'cancelled'
    eap?.onAudit?.(withDecision(enterAsked, enterOutcome, Date.now(), enterOutcome === 'unavailable' ? 'host:absent' : enterOutcome === 'timed_out' ? 'host:timeout' : enterOutcome === 'cancelled' ? 'signal:aborted' : 'user'))
    if (!allowFromOutcome(enterOutcome)) {
      return { id: enterId, name, content: `ERROR: ${refusalText(enterAsk, enterOutcome)}`, isError: true, aborted: enterOutcome === 'cancelled' }
    }
    const entered = ctx.stateProxy
      ? { path: String((await ctx.stateProxy('plan_enter', { source: 'agent', ...(reason ? { reason } : {}) })).path || '') }
      : enterPlanMode(ctx.sessionId, { source: 'agent', ...(reason ? { reason } : {}) })
    if (ctx.plan) ctx.plan.active = true
    return {
      id: String(call?.id || ''), name, isError: false,
      // 回给模型的 payload 就是**计划文件路径**：slug 靠这一格熬过会话恢复，别把它当装饰去掉
      content: `已进入计划模式。从这一轮起，除了这一页计划文件，其余动作只许读：\n${entered.path}\n`
        + '把打算做的事写进这一篇（第一行「# 一句话标题」，随后 Context / 步骤 / 怎么验收），再用 exit_plan_mode 交给人批准。',
    }
  }
  if (name === EXIT_PLAN_TOOL) {
    const planId = String(call?.id || '')
    // 不在计划模式就不许调（bundle 里那一位：plan mode 不 active 直接校验失败，不是"当成不用交"）
    if (!ctx.plan?.active) {
      return { id: planId, name, isError: true, content: `ERROR: ${EXIT_PLAN_TOOL} 只在计划模式里有意义（现在不在）。要交计划先用 enter_plan_mode。` }
    }
    // 三个来源各填一份：声明不带初值（初值会被下面两个分支整个盖掉，那是"写了没人读的赋值"）
    let planPath: string
    let plan: string
    let enterReason: string
    if (ctx.stateProxy) {
      const read = await ctx.stateProxy('plan_read')
      planPath = String(read.path || '')
      plan = String(read.plan || '')
      // 那句"为什么要先规划"是模型在 enter_plan_mode 里写的，住在后端那份 manager 上
      enterReason = String((read as { reason?: unknown }).reason || '')
    } else {
      planPath = planFilePathFor(ctx.sessionId)
      plan = readPlanFile(planPath) || ''
      enterReason = getPlanManager(ctx.sessionId).enterReason
    }
    if (!isMarkdownPlan(plan)) {
      return {
        id: planId, name, isError: true,
        content: `ERROR: ${EXIT_PLAN_TOOL} 要的是**那一页计划文件**里有一份 Markdown 计划（第一行「# 标题」，下面还要有正文）。`
          + `现在从文件读到的是：${plan.trim().slice(0, 80) || '(空)'}\n文件：${planPath}`,
      }
    }
    const planAsk: ApprovalAsk = {
      id: planId || `plan-${Date.now()}`,
      toolName: name,
      ...(call?.id ? { callId: String(call.id) } : {}),
      argsPreview: { plan, planFilePath: planPath },
      gate: 'plan',
      // 那句 reason 是**给人看**的：模型在 enter_plan_mode 里写的"为什么要先规划"，
      // 到这一步终于有了它的读者。存了没人读就是假控件（本仓那条假控件那一族）。
      reason: (enterReason || '模型交来一份计划') + '；批准后这一轮才允许改动本机状态',
    }
    const pap = ctx.approval
    const planAsked = askedRow(planAsk, Date.now())
    pap?.onAudit?.(planAsked)
    // 没有提问口就是「没人能批」⇒ 计划不通过、继续留在计划模式（失败关闭，不默认放行）
    let planOutcome: ApprovalOutcome = 'unavailable'
    if (pap?.ask) {
      try { planOutcome = await pap.ask(planAsk, ctx.signal) } catch { planOutcome = 'unavailable' }
    }
    if (planOutcome !== 'allowed-once' && ctx.signal?.aborted) planOutcome = 'cancelled'
    const planNote = allowFromOutcome(planOutcome) ? undefined : refusalText(planAsk, planOutcome)
    pap?.onAudit?.(withDecision(planAsked, planOutcome, Date.now(), planOutcome === 'unavailable' ? 'host:absent' : planOutcome === 'timed_out' ? 'host:timeout' : planOutcome === 'cancelled' ? 'signal:aborted' : 'user', planNote))
    if (!allowFromOutcome(planOutcome)) {
      // 驳回 ⇒ 模式不动，那一页留在盘上给人继续改（那边也是这条）
      return { id: planId, name, content: `ERROR: ${planNote}`, isError: true, aborted: planOutcome === 'cancelled' }
    }
    // 批准之后带回去的是**重读的那一份**：人在界面上改过那个文件，这里必须带上他改完的版本。
    // 「批准后直接把它立成目标」这一条是两边连起来的那根线（bundle @24444800 的 startGoal 分支）：
    // 执行一份已批准计划通常需要几十个回合，而人刚点过"照这个做" —— 没有目标，循环一结束就断片。
    // 代理模式下"退出 + 立目标"是后端的**一次**动作（同一次调用才不会出现"退了模式但没目标"那个中间态）。
    // 代理模式下"退出 + 立目标"是后端的**一次**动作（见 routes-agent-state.ts 那条理由），
    // 带回来的正文就是后端重读的那一份。
    if (ctx.stateProxy) {
      const done = await ctx.stateProxy('plan_exit_commit')
      if (ctx.plan) ctx.plan.active = false
      const proxyApproved = String(done.plan || '') || plan
      return { id: planId, name, isError: false, content: `## 已批准的计划\n${proxyApproved}\n\n计划已批准，退出计划模式。接下来可以动手了。` }
    }
    const exited = exitPlanMode(ctx.sessionId)
    if (ctx.plan) ctx.plan.active = false
    const approved = readPlanFile(exited.path) || plan
    getGoalManager(ctx.sessionId).setGoal(
      // 预算跟面板/斜杠立的那一笔同一个数（GOAL_UI_TURNS_DEFAULT）：参照物那边只有一个"默认回合"设置，
      // 没有"批完计划另给一份"的第二套口径。不给 ⇒ 引擎按硬上限 100 走，同一件事就成了两个默认。
      { objective: `执行已批准的计划：${exited.path}`, status: 'active', maxTurns: GOAL_UI_TURNS_DEFAULT },
      { triggerSource: 'exit_plan_mode', reason: 'plan_approved' },
    )
    return { id: planId, name, isError: false, content: `## 已批准的计划\n${approved}\n\n计划已批准，退出计划模式。接下来可以动手了。` }
  }
  const tool = tools.find((t) => t.name === name)
  if (!tool) {
    return { id: String(call?.id || ''), name, content: `ERROR: unknown tool "${name}"`, isError: true }
  }
  /**
   * 计划模式拦改动：这格是**硬拦**，不是提问 —— 批准计划这件事上面那条工具已经问过了，
   * 这里再逐件问就成了「每步都弹窗」。判据 `isPlanBlocked` 只认效果标记（dangerous），
   * 读 / 搜 / 联网 GET 一律放行：计划模式要的是「先想清楚再动手」，不是「什么都不许做」。
   */
  // `name` 必须传进去：`write` / `edit` 这两件在计划模式里**不是被拦，是被改写进计划目录**
  // （那边也是这条：`BJe` @24463300 把落点重定向，于是"唯一许改的文件"是机械成立的）。
  // 少了 name 就退化成"按 dangerous 一刀切"，模型连那一页计划都写不了 —— 而提示词正让它先写它。
  if (ctx.plan?.active && isPlanBlocked({ name: tool.name, dangerous: tool.dangerous === true, requiresNetwork: tool.requiresNetwork === true })) {
    return { id: String(call?.id || ''), name, content: `ERROR: ${planBlockReason(name)}`, isError: true }
  }
  // 危险工具双维闸 + 网络闸（判定唯一源 = tool-perms.decideToolCall）
  if (tool.dangerous || tool.requiresNetwork) {
    const d = decideToolCall({
      name,
      dangerous: tool.dangerous === true,
      browserControl: tool.browserControl === true,
      requiresNetwork: tool.requiresNetwork === true,
      sessionApproved: ctx.perms?.allowTools,
      networkApproved: ctx.perms?.allowNetwork,
      allow: ctx.agentToolsAllow ?? null,
    })
    if (!d.ok) return { id: String(call?.id || ''), name, content: `ERROR: ${d.reason}`, isError: true }
  }
  if (ctx.signal?.aborted) {
    return { id: String(call?.id || ''), name, content: 'ERROR: aborted', isError: true, aborted: true }
  }
  let args: Record<string, unknown> = {}
  try {
    const raw = call?.function?.arguments
    args = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}
  } catch {
    return { id: String(call?.id || ''), name, content: 'ERROR: tool arguments are not valid JSON', isError: true }
  }
  // ── 外部 Hook · PreToolUse（2026-11-13，Claude Code / Codex 方言）──────────────
  // 位置在硬拒与审批**之前**：钩子是用户自己的策略，先于内置闸判断「这次调用要不要发生」。
  // deny = 不执行（模型收到理由）；ask = 走同一套「问人」口（没人能答 ⇒ 失败关闭）；
  // allow/none = 继续走内置闸 —— 钩子不能给人开后门，硬拒仍然生效。
  const hookCallId = String(call?.id || '')
  const preHook = await runToolHook(ctx, 'PreToolUse', name, args, hookCallId)
  if (preHook?.decision === 'deny') {
    return {
      id: hookCallId,
      name,
      content: `ERROR: PreToolUse 钩子拒绝：${preHook.reason || '未给出理由'}`,
      isError: true,
    }
  }
  if (preHook?.decision === 'ask') {
    const hookAsk: ApprovalAsk = {
      id: hookCallId || `${name}-${Date.now()}`,
      toolName: name,
      ...(call?.id ? { callId: String(call.id) } : {}),
      argsPreview: args,
      gate: 'dangerous',
      reason: `PreToolUse 钩子要求确认${preHook.reason ? `：${preHook.reason}` : ''}`,
    }
    const apHook = ctx.approval
    if (!apHook?.ask) {
      return { id: hookCallId, name, content: `ERROR: ${refusalText(hookAsk, 'unavailable')}`, isError: true }
    }
    const asked = askedRow(hookAsk, Date.now())
    apHook.onAudit?.(asked)
    let outcome: ApprovalOutcome
    try { outcome = await apHook.ask(hookAsk, ctx.signal) } catch { outcome = 'unavailable' }
    if (outcome !== 'allowed-once' && outcome !== 'allowed-always' && ctx.signal?.aborted) outcome = 'cancelled'
    const note = allowFromOutcome(outcome) ? undefined : refusalText(hookAsk, outcome)
    apHook.onAudit?.(withDecision(asked, outcome, Date.now(),
      outcome === 'unavailable' ? 'host:absent' : outcome === 'timed_out' ? 'host:timeout' : outcome === 'cancelled' ? 'signal:aborted' : 'user', note))
    if (!allowFromOutcome(outcome)) {
      return { id: hookCallId, name, content: `ERROR: ${note}`, isError: true, aborted: outcome === 'cancelled' }
    }
  }
  // ── 「问人」那一层（2026-10-07，对齐 dsh user-approval）─────────────────────
  // 位置在硬拒**之后**、执行**之前**：硬拒的那些维（身份不明 / 进程外没持约 / 关了联网 /
  // 不在档案白名单）不许被一次提问翻案，否则那道闸白装。三条纪律都在这儿收口：
  //   ① 只有 allowed-once 放行；
  //   ② 没有提问口（群聊后端、无人值守的任务）⇒ unavailable **失败关闭**，不默认放行；
  //   ③ 每次提问落一对痕（asked 先落，decided 收口），中途被中断也要留痕。
  const ap = ctx.approval
  const approvalAgentId = String((ctx as { agentId?: string }).agentId || '')
  const gateTool = { name, dangerous: tool.dangerous === true, requiresNetwork: tool.requiresNetwork === true }
  /*
   * 范围判据固定在 `policy='ask'` 那一份：auto 档在 Node 冷路径上会把 policy 折成 never
   * （那里没有能答的人），但审查仍必须在场 —— 跟着 policy 走就会让群聊里的 auto
   * 变成"没人看的全权限"。有审查时，never 只是"拒绝后没有人工兜底"这一层含义。
   */
  const gateApplies = !!ap && needsApproval(gateTool, 'ask', { alwaysAsk: ap.alwaysAsk })
  /**
   * 自动审查的触发表（判据唯一源 = `approval.ts` 的 `autoReviewTriggerOf`，整张表在那一处注释）。
   * 本处只做两件搬运：
   *  ① 工作区根从 `ctx.cwd`（会话工作目录）+ `ctx.roots`（会话附加目录）取 ——
   *     fullAccess 只放开**工具侧沙箱**（routes-llm 会省略 cwd），不会从内核这层拿走 cwd，
   *     所以自动审查仍然判得出"区内/区外"；
   *  ② `reviewTrigger` 非空 = 这一件要进审查；`null` = 直接执行（工作区内只读件走这一条）。
   */
  const workspaceRoots = [ctx.cwd, ...((ctx as { roots?: readonly string[] }).roots || [])]
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
  const autoReviewWanted = (ctx.perms as { autoReview?: boolean } | undefined)?.autoReview === true
  const reviewTrigger = (autoReviewWanted || ap?.review)
    ? autoReviewTriggerOf({ tool: gateTool, args, workspaceRoots })
    : null
  const outsideTargets = reviewTrigger === 'outside-workspace'
    ? workspaceOutsideTargets({ tool: gateTool, args, workspaceRoots })
    : []
  /*
   * ── 工具级沙箱升级（，对齐 DSH `fs-escalation-approved` / `fs-same-mode`）───────
   * 住在自动审查那段**之前**：这一段只判「这次要的沙箱档」，审不审是下面那一段的事实，互不否决。
   * 判据一律在 `sandbox-escalation.ts`（唯一一份），这里只搬运与接线。三条边界：
   *   · 只收 write / edit 两件带落点的写工具 —— read 那几件不写盘，进来只会凭空多问一次；
   *   · 计划模式整段跳过：那条路的落点已被 planGate 改写进 plans 目录并由计划本身担保，
   *     再叠一道沙箱判定就是把「批过的计划写不下去」的回归造回来；
   *   · **没声明**（mode 为 null）时这一段一个字都不动 —— 越界照旧由执行器那句原文案拒掉，
   *     内核不自造文案（红线：未声明分支模型读到的字必须与旧版逐字一致）。
   */
  let sandboxGranted = false
  let sandboxAskReason = ''
  const sandboxScoped = (name === 'write' || name === 'edit') && ctx.plan?.active !== true
  const sandboxReq = sandboxScoped ? parseSandboxRequest(args) : null
  const sandboxDeclared = sandboxReq?.mode != null
  /** 会话档：宿主显式给的优先，没给按工具权限推（判据一份，执行器读的就是这一格） */
  const sandboxSessionMode = sessionSandboxMode(ctx.sandboxMode, ctx.perms)
  if (sandboxReq?.error) {
    // 声明本身不合法（非法档位 / 升全盘不给理由）⇒ 不执行也不问：
    // 拿一句坏声明去换一次提问，等于教模型「乱填也能过一道」。
    return { id: String(call?.id || ''), name, content: `ERROR: [SANDBOX_DECLARATION_INVALID] ${sandboxReq.error}`, isError: true }
  }
  if (sandboxReq && sandboxDeclared) {
    const targets = workspaceOutsideTargets({ tool: gateTool, args, workspaceRoots })
    const decision = decideSandbox(sandboxReq, sandboxSessionMode, targets.length > 0)
    if (decision.action === 'deny') {
      const why = decision.reason === 'justification-required'
        ? `要把写权限升到 ${sandboxReq.mode} 必须同时给 justification（一句话说清为什么），这次没给`
        : `沙箱声明不合法：${sandboxReq.error || decision.reason}`
      return { id: String(call?.id || ''), name, content: `ERROR: [SANDBOX_DECLARATION_INVALID] ${why}`, isError: true }
    }
    if (decision.action === 'same-mode') {
      // 会话本来就是这一档或更高 ⇒ 直接执行，不问（fs-same-mode 那一格）
      sandboxGranted = true
    }
    if (decision.action === 'ask') {
      if (!ap?.ask) {
        // 要升档而这一宿主没有能答的人 ⇒ 失败关闭（与审批闸那条同口径，不拿"没人答"当放行）
        return {
          id: String(call?.id || ''),
          name,
          content: `ERROR: [SANDBOX_ESCALATION_UNAVAILABLE] 这一件要把写权限从 ${sandboxSessionMode} 升到 ${sandboxReq.mode}，但当前没有可回答的审批口，未执行。`,
          isError: true,
        }
      }
      sandboxAskReason = `模型请求把写权限升到 ${sandboxReq.mode}（理由：${sandboxReq.justification || '未给出'}）`
        + `；越界目标：${targets.slice(0, 3).join('、') || name}`
    }
  }
  /*
   * 档位要求审查、但宿主没挂上审查口（模型/宿主缺失）⇒ **失败关闭**，且不问人。
   * 这一条不能省：auto 档沙箱与 full 同为全盘可写，没有审查口时若按「无闸」执行，
   * 就等于把「完全权限」换个名字 —— 与 dsh `failed()` 的 AutoReviewFailedError 同一条纪律。
   */
  if (reviewTrigger && !ap?.review) {
    const note = autoReviewFailureText(name, '当前没有可用的审查者（模型或宿主未就绪）')
    const callId = String(call?.id || `${name}-${Date.now()}`)
    ap?.onAudit?.({
      ...askedRow({
        id: callId,
        toolName: name,
        ...(call?.id ? { callId } : {}),
        gate: reviewTrigger === 'outside-workspace' ? 'outside' : gateTool.dangerous ? 'dangerous' : 'network',
        reason: note,
      }, Date.now()),
      outcome: 'rejected',
      decidedAt: Date.now(),
      decidedBy: 'auto-review:absent',
      note,
    })
    return { id: String(call?.id || ''), name, content: `ERROR: ${note}`, isError: true }
  }
  if (ap && ((gateApplies && ap.policy === 'ask') || reviewTrigger || !!sandboxAskReason)) {
    const callId = String(call?.id || `${name}-${Date.now()}`)
    const auditBase = {
      id: callId,
      toolName: name,
      ...(call?.id ? { callId } : {}),
      // 沙箱升档那次提问归 'outside' 那道闸（排在越界审查/危险件之前：它是这一回合真正的原因）
      gate: !!sandboxAskReason || reviewTrigger === 'outside-workspace'
        ? 'outside' as const
        : tool.dangerous === true ? 'dangerous' as const : tool.requiresNetwork === true ? 'network' as const : 'write' as const,
    }
    /**
     * 自动审查那一段（2026-11-08，对齐 dsh experimental-auto-review）。
     * 位置刻意在「问人」**之前**：放行就不再弹卡（dsh 的 allow ⇒ 直接交下游执行）；
     * 拒绝才落到下面那一档 —— 有能答的人转人工，没有就是终局拒绝；
     * 审查本身失败同样是终局拒绝（失败关闭，不拿"没审完"当放行）。
     */
    let reviewAllows = false
    let reviewDenied: AutoReviewVerdict | null = null
    let reviewRecord: AutoReviewRecord | null = null
    if (ap.review && reviewTrigger) {
      const askedAt = Date.now()
      try {
        const verdict = await ap.review({
          toolName: name,
          args,
          dangerous: gateTool.dangerous,
          requiresNetwork: gateTool.requiresNetwork,
          ...(ctx.cwd ? { cwd: ctx.cwd } : {}),
          ...(workspaceRoots.length ? { workspaceRoots } : {}),
          ...(history && history.length ? { history } : {}),
          ...(ctx.plan?.active === true ? { planMode: true } : {}),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        })
        reviewRecord = {
          risk: verdict.risk,
          decision: verdict.decision,
          by: 'model',
          ...(verdict.reason ? { reason: verdict.reason } : {}),
        }
        if (verdict.decision === 'allow') {
          reviewAllows = true
          const note = autoReviewAllowText(verdict)
          // 放行也留痕（用户看得到"这一件是审查过的"，不必回放提示词 —— dsh 同样不落审查推理）
          ap.onAudit?.({
            ...askedRow({ ...auditBase, reason: note }, askedAt),
            outcome: 'allowed-once',
            decidedAt: Date.now(),
            decidedBy: 'auto-review',
            note,
            review: reviewRecord,
          })
        } else {
          reviewDenied = verdict
        }
      } catch (e) {
        const note = autoReviewFailureText(name, e)
        ap.onAudit?.({
          ...askedRow({ ...auditBase, reason: note }, askedAt),
          outcome: 'rejected',
          decidedAt: Date.now(),
          decidedBy: 'auto-review:failed',
          note,
        })
        return { id: String(call?.id || ''), name, content: `ERROR: ${note}`, isError: true }
      }
    }
    if (!reviewAllows) {
      // 审查拒绝时不再看「一直允许」那本账：本机账记的是"人此前允许过这件工具"，
      // 不是"自动审查判过这一件可以放行" —— 让账跳过审查就是给旧许可镀了一层新名义。
      const ledgerHit = !ap.review && gateApplies
        && (isToolAlwaysAllowed(name) || isToolSessionAllowed(ctx.sessionId, name))
      if (!ledgerHit) {
        if (ap.policy !== 'ask') {
          // policy never（Node 冷路径 / 子代理）：没有人能兜底，审查拒绝就是终局（dsh delegated child 同一条）
          if (reviewDenied) {
            const note = autoReviewDenyText(name, reviewDenied)
            ap.onAudit?.({
              ...askedRow({ ...auditBase, reason: note }, Date.now()),
              outcome: 'rejected',
              decidedAt: Date.now(),
              decidedBy: 'auto-review',
              note,
              ...(reviewRecord ? { review: reviewRecord } : {}),
            })
            return { id: String(call?.id || ''), name, content: `ERROR: ${note}`, isError: true }
          }
        } else {
          const ask: ApprovalAsk = {
            id: callId,
            toolName: name,
            ...(call?.id ? { callId: String(call.id) } : {}),
            argsPreview: args,
            gate: auditBase.gate,
            reason: [
              // 沙箱升档那一句放最前：这一回合真正要问的就是它（人先看到"要从哪档升到哪档、为什么"）
              sandboxAskReason,
              reviewTrigger === 'outside-workspace'
                ? `这一件要访问工作区之外的路径（${outsideTargets.slice(0, 3).join('、') || name}）`
                : tool.dangerous === true
                  ? `这一件会改动本机状态（${name}）`
                  : `这一件要发网络请求（${name}）`,
              // 审查拒绝时把审查者的理由一并给人看：人要知道自己是在推翻谁的建议
              reviewDenied
                ? `自动审查建议拒绝（风险 ${reviewDenied.risk === 'high' ? '高' : '中'}）`
                  + `${reviewDenied.reason ? `：${reviewDenied.reason}` : ''}`
                : '',
            ].filter(Boolean).join('；'),
          }
          const asked: ApprovalAudit =
            { ...askedRow(ask, Date.now()), ...(reviewRecord ? { review: reviewRecord } : {}) }
          ap.onAudit?.(asked)
          let outcome: ApprovalOutcome
          if (!ap.ask) outcome = 'unavailable'
          else {
            try { outcome = await ap.ask(ask, ctx.signal) } catch { outcome = 'unavailable' }
          }
          // 提问还挂着而整回合被中止 ⇒ 话要说成「被中断」，不能说成「用户拒绝」（事后审计是两件事）
          if (outcome !== 'allowed-once' && outcome !== 'allowed-always' && ctx.signal?.aborted) outcome = 'cancelled'
          // 作用范围（2026-11-08）：界面在点按钮时把「仅这一次 / 本会话 / 本机」写在 ask.id 上，
          // 这里 consume 一次 —— 只有「本机」进持久账；「本会话」进进程内会话账（换会话即恢复询问）。
          const scope = takeApprovalScope(ask.id) ?? (outcome === 'allowed-always' ? 'machine' : 'once')
          if (outcome === 'allowed-always') {
            if (scope === 'session') rememberToolSessionAllowed(ctx.sessionId, name)
            else if (scope === 'machine') rememberToolAlwaysAllowed(name, approvalAgentId)
          }
          const decidedBy = outcome === 'unavailable' ? 'host:absent' : outcome === 'timed_out' ? 'host:timeout' : outcome === 'cancelled' ? 'signal:aborted' : 'user'
          const note = allowFromOutcome(outcome) ? undefined : refusalText(ask, outcome)
          ap.onAudit?.(withDecision(asked, outcome, Date.now(), decidedBy, note))
          if (!allowFromOutcome(outcome)) {
            // 人被中断这一回合 ⇒ 这是一条「stopped」；人说了不 / 没人能答 ⇒ 那才是真的没做成（failed）
            return { id: String(call?.id || ''), name, content: `ERROR: ${note}`, isError: true, aborted: outcome === 'cancelled' }
          }
          // 批准了沙箱升档 ⇒ 只放**这一次**这一件（fs-escalation-approved）：
          // 不进会话账也不进本机账 —— 下一件越界调用仍然要再问一遍，那是另一件事的许可。
          if (sandboxAskReason && allowFromOutcome(outcome)) sandboxGranted = true
        }
      }
    }
  }
  /*
   * 派发用的那一份上下文：**只在模型真声明了沙箱档时**做一份浅拷贝。
   * 为什么不能原地改 ctx：同一个 `ctx` 对象被这一回合的并行调用共享（`callCtx` 只在
   * deadline 那一格复制），在这里写 `ctx.escalationGranted = true` 会把这一次的许可
   * 漏给同批的其它越界调用 —— 「只放这一次」就变成「放这一批」。没声明就整个不动，
   * 执行器读到的仍是旧形状（存量零感知）。
   */
  const execCtx: ToolExecutionContext = sandboxDeclared
    ? { ...ctx, escalationGranted: sandboxGranted, sandboxMode: sandboxSessionMode }
    : ctx
  try {
    const value = (await tool.execute(args, execCtx)) as { __text?: unknown; __image?: unknown } | null | undefined
    // V8: read_image 约定 —— 结果携带 `__image`(data URL) → 转成多模态 content parts 回灌，
    // 视觉模型才能"看到"图（对齐 dsh attachments 语义；纯文本模型由 provider 自行忽略/报错）。
    if (value && typeof value === 'object' && typeof value.__image === 'string') {
      const v = value as { __image: string; path?: string }
      if (!/^data:image\//.test(v.__image)) throw new Error('__image 必须是 data:image/... 形式的 data URL')
      // 外部 Hook · PostToolUse（图片这一支）：拦下就整条换掉；附加上下文插在图片之前
      const postHook = await runToolHook(ctx, 'PostToolUse', name, args, hookCallId, 'image attached')
      if (postHook?.decision === 'deny') {
        return { id: hookCallId, name, content: `ERROR: PostToolUse 钩子拦下这次结果：${postHook.reason || '未给出理由'}`, isError: true }
      }
      const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [
        { type: 'text', text: JSON.stringify({ path: v.path ?? '', note: 'image attached in following part' }) },
      ]
      if (postHook?.additionalContext.length) {
        parts.push({ type: 'text', text: `<hook_context>\n${postHook.additionalContext.join('\n\n')}\n</hook_context>` })
      }
      parts.push({ type: 'image_url', image_url: { url: v.__image } })
      return {
        id: String(call?.id || ''),
        name,
        content: parts,
        isError: false,
      }
    }
    // : `{ __text }` 约定 —— 文件 / 检索 / shell 类工具直接产出**给人看的文本**，
    // 原文回灌（不做 JSON 转义），模型可读性与 dsh 的文本渲染一致；
    // 其余工具仍走 JSON 序列化（结构化数据便于模型精确引用）。
    const content =
      value && typeof value === 'object' && typeof value.__text === 'string'
        ? value.__text
        : JSON.stringify(value ?? null)
    /**
     * `__isError` —— 结果自己说这一次是**失败**。没有这一格的话，一件工具返回
     * `{__text:'ERROR: 找不到任务 99'}` 会被记成 isError:false：模型读得到那句 ERROR，
     * 但界面的那张卡是绿的、流水里也是绿的（本仓数过的那类"把藏成什么都没发生"）。
     * 只有显式 true 才翻面 —— 与 `bash` 非零退出、运行面 `ok:false` 同一判据形状：
     * 没写这一格 = 工具没自报失败，内核不替它猜。
     */
    const selfReportedError = !!(value && typeof value === 'object'
      && (value as { __isError?: unknown }).__isError === true)
    // 行变更只在工具**自己给了**且非零时入账（{added:0,removed:0} 与「这个工具不产出行变更」
    // 是两句话，后者干脆不写这一格）
    const diff = (value as {
      __diff?: { added?: unknown; removed?: unknown; approx?: unknown; patch?: unknown; unavailableReason?: unknown }
    } | null)?.__diff
    const added = Number(diff?.added), removed = Number(diff?.removed)
    const hasDiff = diff !== null && diff !== undefined && Number.isFinite(added) && Number.isFinite(removed) && (added > 0 || removed > 0)
    // 正文必须跟着「它有多完整」那两格一起搬：只搬数字而把 `approx`（上界）或「为什么没有正文」
    // 丢掉，界面就会把一份截断的补丁当成全量改动画出来 —— 标志不带着，正文就不带。
    const diffPatch = typeof diff?.patch === 'string' && diff.patch !== '' ? diff.patch : undefined
    const rawReason = String(diff?.unavailableReason ?? '')
    const diffReason: import("../../../src/dev-line-diff.ts").DiffUnavailableReason | undefined =
      rawReason === 'input_too_large' || rawReason === 'before_unavailable'
        ? rawReason as import("../../../src/dev-line-diff.ts").DiffUnavailableReason : undefined
    // 外部 Hook · PostToolUse：拦下 = 这次结果换成钩子的反馈；附加上下文挂成 `<hook_context>`，
    // 模型下一轮读得到（DSH 的 additionalContexts 语义在本仓的落点）。
    const postHook = await runToolHook(ctx, 'PostToolUse', name, args, hookCallId, content)
    if (postHook?.decision === 'deny') {
      return { id: hookCallId, name, content: `ERROR: PostToolUse 钩子拦下这次结果：${postHook.reason || '未给出理由'}`, isError: true }
    }
    const finalContent = postHook?.additionalContext.length
      ? `${content}\n\n<hook_context>\n${postHook.additionalContext.join('\n\n')}\n</hook_context>`
      : content
    return {
      id: String(call?.id || ''),
      name,
      content: finalContent,
      isError: selfReportedError,
      ...(hasDiff ? { diff: { added, removed,
        ...(diff?.approx === true ? { approx: true } : {}),
        ...(diffPatch !== undefined ? { patch: diffPatch } : {}),
        ...(diffReason !== undefined ? { unavailableReason: diffReason } : {}) } } : {}),
      // 结果自己说收口（`__concludesTurn`）优先于工具那一位的常量声明 ——
      // 同一件工具"发成功就收、发失败还要继续想"这种事只有结果自己知道
      ...((value as { __concludesTurn?: unknown } | null | undefined)?.__concludesTurn === true || tool.concludesTurn === true
        ? { concludesTurn: true } : {}),
      // 收口那一格顺手交出的正文（只有字符串才算，别拿对象/undefined 冒充一句人话）
      ...(typeof (value as { __turnText?: unknown } | null | undefined)?.__turnText === 'string'
        && String((value as { __turnText?: string }).__turnText).trim()
        ? { turnText: String((value as { __turnText: string }).__turnText) } : {}),
    }
  } catch (e) {
    // 工具自己抛的中止（fetch 被 abort、子进程被杀）算 stopped；超时与真错误算 failed
    const wasAbort = e instanceof Error && (e.name === 'AbortError' || e.name === 'AbortException')
    const errText = `ERROR: ${e instanceof Error ? e.message : String(e)}`
    // 失败也是一次「工具跑完了」：PostToolUse 照发；但**不拿钩子理由覆盖真实错误**
    const postHook = await runToolHook(ctx, 'PostToolUse', name, args, hookCallId, errText)
    const extra = postHook?.additionalContext.length
      ? `\n\n<hook_context>\n${postHook.additionalContext.join('\n\n')}\n</hook_context>`
      : ''
    return { id: String(call?.id || ''), name, content: errText + extra, isError: true, aborted: wasAbort || undefined }
  }
}

/** : 取消时对**未及启动**的调用合成的结果文案（dsh TOOL_ABORTED_BEFORE_DISPATCH 同口径） */
const ABORTED_BEFORE_DISPATCH = 'ERROR: tool call aborted before dispatch'

/**
 * （对齐 dsh core/agent-loop/tool-calls.ts）：调度一轮工具调用，返回**模型顺序**的结果数组。
 *   - 连续 `concurrencySafe && !dangerous` 的调用组成并行组（滚动池，上限 maxParallel）；
 *     其余调用（未知工具/坏 JSON/写类/危险/未声明）是独占屏障，逐条串行。
 *   - 派发可重叠，**回灌与提醒恒按模型顺序**（OpenAI 重放契约：每个 tool_call_id 都必有 tool 消息）。
 *   - abort：停止新启动；已启动的跑完，未启动的补 `aborted before dispatch` 合成 isError 结果。
 *   - observe（repeat-reminder 护栏）：按模型顺序把**实际执行过**的调用交给跟踪器，
 *     返回的提醒文本以「调用下标 → 文本」映射带回，由循环层挂在对应 tool 消息之后注入。
 */
async function scheduleToolCalls(
  calls: ModelToolCall[],
  tools: AgentTool[],
  ctx: ToolExecutionContext,
  maxParallel: number,
  observe?: (call: ModelToolCall) => string | null,
  onEnd?: (call: ModelToolCall, entry: ToolResultEntry) => void,
  /**
   * 派发前的最后一票否决权（收口闸用）：返回一条合成结果就**不执行**这次调用。
   * 与 `observe`（只提醒）不同 —— 这里拒绝 = 工具真的没跑，模型收到的是一条 ERROR。
   * 为什么必须在这里而不是执行完再改结果：`update_goal(complete)` 一旦跑过就把目标清了，
   * 事后补一句「不该收」时账已经销了，收口闸就成了假的。
   */
  precheck?: (call: ModelToolCall) => Promise<ToolResultEntry | null> | ToolResultEntry | null,
  /** 交给 `executeToolCall` 的会话历史（见那一格的说明；只搬事实，不在这里判） */
  history?: readonly { role: string; content: unknown }[],
  /** 发起这一批调用的轮次（外部 Hook 的 Codex 载荷要 `turn_id`） */
  turn?: number,
): Promise<{ results: ToolResultEntry[]; reminders: Map<number, string> }> {
  const entries: (ToolResultEntry | undefined)[] = new Array(calls.length)
  const reminders = new Map<number, string>()
  /**
   * 计时的唯一落点。放在这里而不是 executeToolCall 内部，是为了让**所有**出口都盖上同一个钟
   * （未知工具 / 闸拒 / 参数坏 JSON / 抛错 / 成功 —— 五条 return 分支若各写一份，漏一条就是
   * 「那一条永远没有耗时」，而那几条恰恰是最需要看时间的）。
   * `onEnd` 按完成时刻触发（并行时非模型顺序）—— 界面要的是「谁先好就先把谁的卡片变绿」；
   * 回灌给模型的顺序仍由下面的 entries 数组按模型顺序走，两者互不影响。
   */
  const runOne = async (c: ModelToolCall): Promise<ToolResultEntry> => {
    const startedAt = Date.now()
    const name = String(c?.function?.name || '')
    // A5：running 那张卡**带实测开始时刻**上屏。放在这里（拿到时刻的同一行）而不是
    // `executeToolCall` 里，是为了让「界面说在跑」与「内核从什么时候开始等它」是同一个数；
    // 仍然早于闸与执行 ⇒ 被拒/未知的调用也有一条在飞的历史。
    ctx.onToolStart?.(c, startedAt)
    // 收口闸：被否决的调用**不执行**，但仍盖上同一个钟（界面要能看见「这一条被拒了，不是没发生」）
    const veto = precheck ? await precheck(c) : null
    if (veto) {
      const stamped: ToolResultEntry = { ...veto, startedAt, endedAt: Date.now() }
      onEnd?.(c, stamped)
      return stamped
    }
    /**
     * P5 协作式截止：**只有工具自己声明了 `deadlineMs` 才赛跑**（没声明 = 不设限，
     * 缺省绝不替它发明一个时限去掐一条合法长任务）。时限同时从两条路交给工具本身
     * （`callDeadlineAt` + 绑了死线的 `signal`），愿意自己停的工具能在赛跑之前先给出
     * **带原因**的结果 —— 那比一句超时有用。
     * 注意这条支路改的是「谁在等」而不是「谁在跑」：超时之后工具继续跑，结果被丢弃，
     * 而回灌给模型的那句话必须把这件事说清（`toolTimeoutText`）。
     */
    const deadline = deadlineOf(tools.find((t) => t.name === name))
    /**
     * `callId` 每次都盖（不是只在有死线时）：子代理的逐轮活动要靠它冒泡回父的那一张卡
     * （J），而那条路与时限无关。拷贝一份 ctx 而不是就地改，是因为同一个 ctx 会
     * 被同轮并行的几条调用共用 —— 就地写就是把上一条的 id 发给下一条。
     */
    const callCtx: ToolExecutionContext = deadline
      ? { ...ctx, callId: String(c?.id || ''), turn, callDeadlineAt: startedAt + deadline, signal: deadlineSignal(ctx.signal, deadline) }
      : { ...ctx, callId: String(c?.id || ''), turn }
    const raced = await withToolDeadline(executeToolCall(c, tools, callCtx, history), deadline)
    const e: ToolResultEntry = raced.timedOut
      ? { id: String(c?.id || ''), name, content: toolTimeoutText(name, deadline as number), isError: true }
      : raced.value
    const stamped: ToolResultEntry = { ...e, startedAt, endedAt: Date.now() }
    onEnd?.(c, stamped)
    return stamped
  }
  const parallelizable = (c: ModelToolCall): boolean => {
    const t = tools.find((x) => x.name === String(c?.function?.name || ''))
    return !!(t && t.concurrencySafe && !t.dangerous)
  }
  const commitGroup = (from: number, to: number, startedTo: number): void => {
    // startedTo = 组内最后一个**已启动**调用的下标 +1；其后为取消后未启动 → 补合成结果
    for (let k = from; k < to; k++) {
      if (k >= startedTo) {
        // 未派发 = 没跑过：刻意**不写** startedAt/endedAt（写 0 会让界面把「没执行」读成「执行得飞快」）
        entries[k] = {
          id: String(calls[k]?.id || ''),
          name: String(calls[k]?.function?.name || ''),
          content: ABORTED_BEFORE_DISPATCH, aborted: true,
          isError: true,
        }
      }
      const reminder = k < startedTo ? observe?.(calls[k]) : null
      if (reminder) reminders.set(k, reminder)
    }
  }
  let next = 0
  while (next < calls.length) {
    if (ctx.signal?.aborted) break
    if (!parallelizable(calls[next])) {
      entries[next] = await runOne(calls[next])
      commitGroup(next, next + 1, next + 1)
      next++
      continue
    }
    let bound = next
    while (bound < calls.length && parallelizable(calls[bound])) bound++
    const running: Promise<void>[] = []
    let startedTo = next
    for (let k = next; k < bound; k++) {
      if (ctx.signal?.aborted) break
      const idx = k
      const p = runOne(calls[idx])
        .then((e) => { entries[idx] = e })
        .then(() => {
          const at = running.indexOf(p)
          if (at >= 0) running.splice(at, 1)
        })
      running.push(p)
      startedTo = k + 1
      if (running.length >= maxParallel) await Promise.race(running)
    }
    await Promise.all(running)
    commitGroup(next, bound, startedTo)
    next = bound
  }
  // 外层 abort 提前 break：其余全部补合成结果（不 observe —— 未执行不计链；同样不写时间）
  for (let k = next; k < calls.length; k++) {
    entries[k] = {
      id: String(calls[k]?.id || ''),
      name: String(calls[k]?.function?.name || ''),
      content: ABORTED_BEFORE_DISPATCH, aborted: true,
      isError: true,
    }
  }
  return { results: entries as ToolResultEntry[], reminders }
}

/**
 * 运行 tool-calling 循环（platform-08-1 V2 内核）。
 * @returns `{ content, turns, steps, stopped, error?, usage? }`
 */
/** 这条是不是压缩检查点（与 compactWithLlm 的 isSummaryMessage 同一判据：checkpointId 或前缀） */
function isCompactSummaryMessage(m: LoopMessage): boolean {
  const id = (m as { checkpointId?: unknown }).checkpointId
  if (typeof id === 'string' && id) return true
  return m.role === 'system' && String(m.content || '').startsWith(summaryPrefix())
}

/**
 * 断点续跑（对齐 DSH `AgentLoop.resume()`）：把「有 tool_calls、没有对应 tool 回执」的那一截补平。
 * ==========================================================================
 * 中断（关窗 / 崩溃 / 杀进程）后盘上最后一条经常是 `assistant(tool_calls)` ——
 * OpenAI 兼容上游见到没有回执的 tool_call **直接 400**，于是「续跑」在第一步就死，
 * 表现成「一恢复就报错，只能新开会话重来」。
 *
 * 这里只补**回执**，不补内容：补出来的那条明确写着「上次中断，没有结果，别当成功」，
 * 模型要么重调、要么绕开 —— 绝不能让续跑读到一个假的成功结果（那比 400 更坏）。
 * 就地改传入数组（调用方传的是本轮自己的副本），返回补了几条（0 = 历史本来就是合法的）。
 */
export function repairDanglingToolCalls(messages: LoopMessage[]): number {
  let repaired = 0
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue
    const ids = m.tool_calls.map((c) => String(c?.id || '')).filter(Boolean)
    if (!ids.length) continue
    // 只认**紧跟在后面**的 tool 回执（中间夹了别的就说明那一截已经不在对话契约里）
    const answered = new Set<string>()
    let j = i + 1
    while (j < messages.length && messages[j]?.role === 'tool') {
      const id = String(messages[j].tool_call_id || '')
      if (id) answered.add(id)
      j += 1
    }
    const missing = ids.filter((id) => !answered.has(id))
    if (!missing.length) continue
    const fill: LoopMessage[] = missing.map((id) => ({
      role: 'tool',
      tool_call_id: id,
      name: m.tool_calls?.find((c) => String(c?.id || '') === id)?.function?.name || 'unknown',
      content: 'ERROR: 上一次运行在这里中断，这条工具没有返回结果。需要的话请重新调用一次；不要把它当成成功。',
    }))
    messages.splice(j, 0, ...fill)
    repaired += fill.length
    i = j + fill.length - 1
  }
  return repaired
}

export async function runAgentLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  // 判据本体在 agent-loop-progress.ts（可被单测直接喂样本，不用起 LLM）；这里只留读取与状态。
  const budgets = parseLoopBudgets(options)
  const baseTurnBudget = budgets.baseTurnBudget
  const absoluteMaxTurns = budgets.absoluteMaxTurns
  const idleLimit = budgets.idleLimit
  const tokenFuse = budgets.tokenFuse
  let maxTurns = budgets.maxTurns
  let totalTokens = 0
  let idleTurns = 0
  /**
   * 「这个调用是不是把同一件事又做了一遍」的听诊器：签名 = 工具名 + 参数字面量。
   * 只在新签名、或同签名但结果变了时才算进展 —— 重复读同一页、重复写同一段都换不来新东西。
   */
  const seenCallResults = new Map<string, string>()
  /**
   * 目标在跑时的硬安全顶（LLM 往返数，**不是**目标回合预算）。
   * 工具轮不该被 25 轮的内层一段截断 —— 那正是「助手不怎么循环」的成因：20 回合的目标
   * 只用了几回合收口、却已烧掉 25 次 LLM 往返，循环在目标还 active 时就退出了。
   * 这里只防模型卡在工具循环里永远不交卷；真正的停止仍由 GoalManager 的回合预算判。
   */
  const GOAL_ROUND_HARD_CEILING = 400
  const maxParallel = Math.max(1, Number(options.maxParallelToolCalls) || 4)
  const tracker = options.repeatReminder === false ? null : createRepeatTracker(options.repeatReminder || undefined)
  const messages: LoopMessage[] = (options.messages || []).map((m) => ({ ...m }))
  // 断点续跑第一件事：把上一轮中断留下的「无回执 tool_call」补平（见 repairDanglingToolCalls）。
  // 放在这里而不是宿主侧：任何入口（界面 / 群聊 / 任务台 / 单测）恢复会话都走同一条路。
  repairDanglingToolCalls(messages)
  const steps: LoopStep[] = []
  /**
   * 落点闸（`agent-state-root.ts`）：目标 / 清单 / 计划这**三台引擎动的都是盘上的账**，
   * 而 `runAgentLoop` 是经 `llm-call` 进**浏览器打包图**的一条腿 —— 浏览器里没有人调
   * `setAgentRoots()`，那三台一解析路径就 `requireAgentRoots()` 抛。抛在循环里就是最坏的那种形状
   * （build 绿、界面一跑才崩，2026-10-10 在这条链上撞过两次：`node:url` 与顶层 `process.env`）。
   * 所以这里让这一族**整体失活**而不是逐处兜：循环照跑、文本照出，只是不注入目标/计划提醒、
   * 不读清单、不进计划模式 —— 落点没注册时这几件事本来就没有真值可写，硬跑只能得到一个假答案（§1.6）。
   * Node 那侧由 `mock/server.ts` 启动即注册，所以正常部署下这个闸恒为 true、行为一字不变。
   */
  const rootsReady = agentRootsReady()
  /**
   * 有落点就走引擎（Node 侧：群聊、任务台、单测）；没有落点而宿主给了代理口，就走代理
   * （浏览器侧：应用壳里聊天那一条腿）；两者都没有才整族失活 —— 那才是"这个宿主根本
   * 没有会话状态这一说"的老实形状。
   */
  const proxy = rootsReady ? null : (typeof options.stateProxy === 'function' ? options.stateProxy : null)
  /**
   * 回合开始先问一次：目标原文 + 计划模式此刻在不在。
   * 这一格必须在 `ctx` 之前拿到 —— `ctx.plan` 是唯一主人那条判据（下面那段注释）在代理模式下
   * 的同一个意思：真相在后端那份 manager 里，循环只是转述它。
   */
  const startState = proxy ? await proxy('turn_start', { seedPlanMode: options.planMode === true }) : null
  const ctx: ToolExecutionContext = {
    stateProxy: proxy,
    signal: options.signal,
    perms: options.perms,
    // 白名单不进 ctx 就等于没进闸：executeToolCall 读的正是 ctx.agentToolsAllow
    agentToolsAllow: options.agentToolsAllow ?? null,
    cwd: options.cwd,
    roots: options.sandboxRoots,
    // ：会话沙箱档原样透传（缺省不在这里造一个 —— sessionSandboxMode 那一位才是缺省口径）
    sandboxMode: options.sandboxMode,
    sessionId: options.sessionId,
    agentId: options.agentId,
    subagentDepth: options.subagentDepth,
    onToolStart: options.onToolStart,
    approval: options.approval,
    // 外部 Hook 的调用口：工具前/后两个点由 executeToolCall 消费（提示与 Stop 在宿主那一层）
    runHook: options.runHook,
    // 计划模式的状态就挂在这里（不另起一个 const —— 它只有一个主人：这个 ctx）
    // 计划模式的**唯一真相是 PlanStateManager**（会话那份工作态），不是宿主每次发消息
    // 带进来的那一个布尔。理由是一条会真发生的错：界面上那个开关写的是 `session.meta.planMode`，
    // 它**不会**因为模型交了计划、人点了批准就自己变回 false —— 于是下一条消息又把 ctx 塞成
    // active，而 manager 已经 exit 了 ⇒ 同一件事两个答案：写工具按 manager 说不该改写、
    // 按 ctx 说要改写，而 `exit_plan_mode` 的校验读的是 ctx。两边都会偶尔"看起来对"。
    //
    // 那一位布尔现在的含义收窄成一件具体的事：**这个人还没批过任何计划，但按了"先进计划模式"**。
    // 一旦批准过一次（`hasExitedPlanModeInSession`），它就永久让位给 manager ——
    // 否则"批完接着做下一件事"会变成"被同一个开关再关回只读"，而那正是这一屏最劝退的地方。
    // 想再进一次由界面那侧显式调 /api/agent/plan/set，那是人的动作，不是旧旗子自己复活。
    plan: (() => {
      if (proxy) return { active: startState?.planActive === true }
      if (!rootsReady) return { active: false }
      const pm = getPlanManager(options.sessionId)
      if (pm.isActive()) return { active: true }
      const seeded = options.planMode === true && !pm.snapshot({}).hasExitedPlanModeInSession
      if (seeded) { pm.enter({}); return { active: true } }
      return { active: false }
    })(),
  }
  let lastContent = ''
  let lastUsage: unknown
  /** 墙钟预算的起点（含所有模型调用与工具执行） */
  const loopStartedAt = Date.now()
  /** 空转续跑已经用了几次（只在整条对话一件工具都没跑过时累加） */
  let nudgesUsed = 0

  /**
   * 会话级「目标」这一族接进来的是**两条**腿，不是一条：
   *  ① 每回合的提示灌入（`goal_state` 附属件，节奏常数在 goal-store 里）；
   *  ② **续跑**：模型想收口时不直接收，先问一次目标管理器 —— active 且没超硬上限就 `deny`
   *     并把续跑提示灌回去继续跑。这一条才是 Qoder CN「目标」的底层心脏（bundle Stop 钩子 `b_i`
   *     @25267400），少了它，目标就只是 prompt 里一段没人执行的装饰。
   *
   * 灌成 `role:'user'` 消息而不是拼进 system prompt：system 那一份在 call-llm 侧只现算一次，
   * 而这一格的读数（已用轮数、剩多少、此刻时间、状态）每回合都在变；
   * 本仓已有的工具护栏与 hooks 走的也是这一条注入形状（同文件【工具护栏】那几处）。
   */
  const goalLoopOn = (rootsReady || !!proxy) && options.goalReminder !== false
  /** 引擎那份实例只在**这个进程有落点**时才取（代理模式下循环一格都不碰盘，取来也是摆设） */
  const goalMgr = goalLoopOn && !proxy ? getGoalManager(options.sessionId) : null
  /**
   * 上一次挂给模型的**是哪一份正文**。中途改目标就靠这一格认出来：
   * 正文换了 ⇒ 下一回合立刻重挂，不等 5 回合的节奏（2026-10-28 实拍：他连改两次，
   * 模型一直读到开跑前那一份，界面那条「目标已更新为」只是散文，压不住历史里的旧正文）。
   */
  let goalAttachedObjective: string | null = null
  if (goalLoopOn) {
    // 目标与计划模式的联动（bundle `syncPlanState`）：记下"此刻在不在计划模式"，
    // 恢复目标时才可能把计划模式一起恢复 —— 否则人恢复的是一个已经放开动手的模式，
    // 工具闸却还停在只读。代理模式下这一格由后端在 `turn_start` 里自己记。
    if (proxy) {
      if (startState?.goalNote) {
        messages.push({ role: 'user', content: String(startState.goalNote) })
        goalAttachedObjective = typeof startState.goalObjective === 'string' ? startState.goalObjective : ''
      }
    } else if (goalMgr) {
      goalMgr.syncPlanState(ctx.plan?.active === true)
      const goalNow = goalMgr.getGoal()
      if (goalNow) {
        const note = goalMgr.renderTurnPrompt(goalNow)
        if (note) {
          messages.push({ role: 'user', content: note })
          goalAttachedObjective = goalNow.status === 'active' ? goalNow.objective : null
        }
      }
    }
  }
  /**
   * 工具轮续段的只读探针：内层一段用满时问一次"目标还在不在 active"。
   * **不扣回合账**（与 stop_check 的 recordTurn 分开），所以目标被暂停/清除后这里立刻为 false，
   * 循环不再续；目标中途才立起来（create_goal 工具）也能被它发现。
   * 代理失败 ⇒ `{}` ⇒ false（宁可停，不在读不到目标时白烧模型调用）。
   */
  const goalStillActive = async (): Promise<boolean> => {
    if (!goalLoopOn) return false
    if (proxy) {
      const st = await proxy('goal_check')
      return st.goalActive === true
    }
    return goalMgr?.getGoal()?.status === 'active'
  }
  /**
   * 「计划」那一族的催更提醒（bundle @23362700）。判据不是"清单为空"，而是两个**跨回合**
   * 计数器都要 ≥10：离上次有人动清单过了 10 轮、且离上次提醒也过了 10 轮 —— 后一条就是它
   * 不逐轮刷屏的机制。计数器存在注册表（`agent-state.ts`）而不是这份局部变量里，
   * 因为一次 `runAgentLoop` 只是**一个回合**，放在局部就等于每条消息都从 0 起数。
   * 「活动」的定义照抄那边：这一轮的助手消息里出现过 `todo_create` 或 `todo_update`。
   */
  let nudge: TaskNudgeCounters | null = proxy ? null : {
    turnsSinceLastUpdate: getTaskNudgeCounters(options.sessionId).turnsSinceLastUpdate ?? 0,
    turnsSinceLastReminder: getTaskNudgeCounters(options.sessionId).turnsSinceLastReminder ?? 0,
  }
  /**
   * 被打断时把目标从 active 落到 paused（bundle `pauseForInterrupt` @25178900，
   * triggerSource=user_interrupt）。**这一格必须真有人调**：
   * 打断之后目标还挂着 active，下一回合的续跑判据会以为上一回合是正常收口的，
   * 于是"已用回合"与真实进度分叉，而界面那句"目标还在跑"就成了假话（§1.6）。
   * 三个 abort 出口都走它 —— 漏一个就是那一种"平时都对、这一条路径上不说真话"。
   */
  const pauseGoalForAbort = async (): Promise<void> => {
    if (!goalLoopOn) return
    if (proxy) { await proxy('interrupt'); return }
    goalMgr?.pauseForInterrupt()
  }

  /**
   * 「把省掉的那一段取回来」这一件是**循环自己的工具**，不住工具注册表 ——
   * 与 `enter_plan_mode` 那一族住在循环里是同一条理由：它展开的是本进程刚被预算收窄掉的那一段，
   * 不碰文件、不联网、没有新的对外能力，所以也不该被宿主那侧的工作工具档位筛掉。
   * 名单（喂模型的 specs）与派发（`scheduleToolCalls`）共读这一份 ⇒
   * 「广告了却跑不了」这一族形状在结构上发生不了。没有工作工具时不硬塞（没跑工具就没有省过的东西）。
   */
  const loopTools: AgentTool[] = [...(options.tools || [])]
  if (loopTools.length && !loopTools.some((t) => t.name === TOOL_OUTPUT_READ)) {
    loopTools.push(createToolOutputReadTool())
  }
  // 场景工具按需装载：只有宿主明确给了 deferred 才注入这件，否则零行为变化。
  if (Array.isArray(options.deferredTools) && options.deferredTools.length) {
    const { createLoadToolsTool } = await import('../../agent/core/core-load-tools-tool.ts')
    loopTools.push(createLoadToolsTool({
      deferred: options.deferredTools,
      active: loopTools,
      budgetTokens: options.toolBudgetTokens,
    }))
  }

  /**
   * 上一回合被工具碰过的那些文件路径。为什么要攒着：工作区指令按「每一份给过一次就不重给」记，
   * 而 `sub/AGENTS.md` 这一层只有在她真去读了 sub 里的文件之后才该进来（参照物的子目录探测）。
   * 下一回合开跑时交进取口并清空 —— 不是每回合重扫整棵树。
   */
  let touchedFiles: string[] = []

  /**
  // 判据本体在 agent-closing-gate.ts（2026-11-21 切出：这一段只回答「有没有可对上的证据」，
  // 与派发调度 / 消息组装 / 摘要三件事零共享定义 ⇒ 第一次能被单测直接喂样本，不用起 LLM、不用读盘）。
  const gate = createClosingGate({
    goalLoopOn: () => goalLoopOn,
    acceptance: () => goalMgr?.getGoal()?.acceptance ?? [],
    abortedMarker: ABORTED_BEFORE_DISPATCH,
  })
  const closingGate = gate.evaluate
  const closingGateNote = gate.note

  /** 运行中摘要的冷却指针（消息条数）：摘要没省下来就别每一发都再调一次模型 */
  let compactCooldownAt = 0
  for (let turn = 1; turn <= maxTurns; turn++) {
    if (options.signal?.aborted) {
      await pauseGoalForAbort()
      return { content: lastContent, turns: turn - 1, steps, stopped: 'aborted', stopReason: 'aborted' }
    }
    // 墙钟预算到点：明确说出「是时间用完」，而不是让模型/工具自然收口后假装正常完成。
    if (options.deadlineMs && options.deadlineMs > 0 && Date.now() - loopStartedAt >= options.deadlineMs) {
      return { content: lastContent, turns: turn - 1, steps, stopped: 'max_turns', stopReason: 'wall_clock', messages: messages.slice() }
    }
    /**
     * 用户在这一轮还在跑时按下「推送」的那句话：**当前轮次的 LLM 请求之前**灌进去（dsh 的 steer）。
     * 与下面那两件附属件同一形状（role:'user'），但它是**人说的话**，不是系统提醒 ——
     * 所以交给宿主一条回执（`onSteeringDelivered`），界面据此把那枚队列 chip 换成真正的用户消息。
     * 取走即清：同一条绝不灌第二轮；没轮到的由宿主在收尾时退回队列（见 App 的 flushFollowup）。
     */
    {
      const steers = takeSteering(options.sessionId)
      if (steers.length) {
        for (const s of steers) messages.push({ role: 'user', content: s.text })
        options.onSteeringDelivered?.(steers)
      }
    }
    /**
     * 目标正文每 `TURNS_BETWEEN_ATTACHMENTS` 个回合**再挂一次**（参照物 `goal_state` 附属件的节奏 `A1i` @23320955），
     * 或者**正文一换就挂**（他在目标条上改了）。开跑前那一次只说得出"当时那一份"目标，
     * 少了这一格，模型读到的永远是跑之前那一份 —— 改两次也还在旧目标上跑（2026-10-28 实拍）。
     * 只在 active 时挂（`goal_state` 那一条判据）；full/sparse 的节奏计数在管理器身上，别在这里另数一遍。
     *
     * 2026-11-07 追加：节奏之外**每回合**再挂一条极简 `<goal_round>`（L4 尾部消息里的目标锚）。
     * 为什么：full/sparse 每 5 回合才给一次全文，中间几轮本地小模型容易忘了目标还活着；
     * 而每轮灌整页纪律又会稀释注意力 —— 这一格只给「第几轮 / 目标 / 三条判据」。
     * 语义复用 `goal-store.ts` 的渲染（不在这里抄第二份纪律）。
     */
    if (goalLoopOn && turn > 1) {
      const onCadence = (turn - 1) % TURNS_BETWEEN_ATTACHMENTS === 0
      if (proxy) {
        // 一次问两件事：这一份正文换没换（`knownObjective` 交回去让后端比）+ 到没到节奏（`wantNote`）。
        // 要不要真挂由后端在那一格定 —— 节奏计数（full/sparse）在它身上，这里数第二遍就会永久错开。
        const g = await proxy('goal_check', { wantNote: onCadence, knownObjective: goalAttachedObjective || undefined })
        if (g?.goalNote) {
          messages.push({ role: 'user', content: String(g.goalNote) })
          goalAttachedObjective = typeof g.goalObjective === 'string' ? g.goalObjective : goalAttachedObjective
        }
        const anchor = renderGoalRoundFromProxy(g, turn)
        if (anchor) messages.push({ role: 'user', content: anchor })
      } else if (goalMgr) {
        const gNow = goalMgr.getGoal()
        const changed = !!gNow && gNow.status === 'active' && gNow.objective !== goalAttachedObjective
        if (gNow && gNow.status === 'active' && (onCadence || changed)) {
          const note = goalMgr.renderTurnPrompt(gNow)
          if (note) {
            messages.push({ role: 'user', content: note })
            goalAttachedObjective = gNow.objective
          }
        }
        const anchor = renderGoalRoundLine(gNow)
        if (anchor) messages.push({ role: 'user', content: anchor })
      }
    } else if (goalLoopOn && turn === 1) {
      // 第一回合：开跑前那条 full note 已经在 `messages` 里；这里补一条同形状的每轮锚，
      // 让「第 1 轮」也有 `<goal_round>`（浏览器侧只有 `turn_start` 的读数，能判就判，不编上限）。
      const anchor = proxy
        ? renderGoalRoundFromProxy(
          startState ? { goalActive: startState.goalActive, goalObjective: startState.goalObjective || undefined } : null,
          turn,
        )
        : renderGoalRoundLine(goalMgr ? goalMgr.getGoal() : null)
      if (anchor) messages.push({ role: 'user', content: anchor })
    }
    /**
     * 每回合开头的两件附属件（都灌成 `role:'user'`，与目标 / 计划 / 护栏同一形状）：
     * ① 工作区指令 —— 这个仓库自己的规矩（AGENTS.md 那一族）。基线与预算记在服务端那份，
     *    内容没变就回空 ⇒ 不是每轮重烧同一份钱；
     * ② 后台任务收尾推送 —— 转出去的命令落到终态那一刻记一条，取过即清（常驻读数是 job_list）。
     * 两条腿同一个来源：本进程登记了取口就用它，否则问后端（那一条口只转发，不复述判据）。
     * 取不到就当这一回合没有这两件事：回合不许被附属件打断，而账仍在，job_list 与 read 都看得见。
     */
    {
      const notes: string[] = []
      // 上一回合碰过的那些文件交给取口，交完就清 —— 同一份清单不许每回合再报一次
      const touched = touchedFiles
      touchedFiles = []
      const localInstructions = getInstructionSource()
      if (localInstructions) {
        const one = await localInstructions(options.sessionId, options.cwd, touched)
        if (one) notes.push(String(one))
      } else if (proxy) {
        for (const n of (await proxy('instructions', { cwd: options.cwd, touched })).notes ?? []) notes.push(String(n))
      }
      const localNotices = getJobNoticeSource()
      if (localNotices) notes.push(...localNotices(options.sessionId))
      else if (proxy) notes.push(...((await proxy('job_notices')).notes ?? []))
      /**
       * 附属件按**真窗口**截断（12%）。工作区指令那一条后端按 64KB 给（AGENTS.md 本体就有
       * 68KB），而本地 8k 窗口连工具定义都要 2k+ tok —— 整份塞进去，请求在模型还没动手前就超窗。
       * 只裁**给模型的这一份**：原文在盘上，头部（规则主体）优先留住。
       */
      const noteBudgetTokens = options.contextBudgetTokens && options.contextBudgetTokens > 0
        ? Math.max(200, Math.min(6000, Math.floor(options.contextBudgetTokens * 0.12)))
        : 0
      for (const n of notes) {
        const text = String(n)
        messages.push({ role: 'user', content: noteBudgetTokens > 0 ? boundContextNote(text, noteBudgetTokens) : text })
      }
    }
    /**
     * 计划模式的每回合附属件（bundle @23317800 那一族：plan_mode full/sparse、reentry、exit、
     * 以及离开 10 回合后的 verify_plan_reminder）。**必须每回合恰好调一次** —— 四个计数器
     * 都在这一个函数里推进，多调一次整条节奏就永久错开（同目标那边的附属件计数一条理由）。
     * 顺序由函数自己定：先说"刚批准"，再说规矩，最后才是"回头看看计划"。
     */
    // 不传 agentId：本仓的会话状态（目标、清单、计划）一律按 sessionId 切一份，
    // 子代理也共用父会话那一格 —— 传了反而会开出第二份没人读的 slugCache 与计划文件。
    if (proxy) {
      const r = await proxy('plan_turn', { isSubAgent: (options.subagentDepth ?? 0) > 0 })
      for (const note of r.notes ?? []) messages.push({ role: 'user', content: String(note) })
      // 计划模式在这一回合里被模型 enter/exit 改过 ⇒ 以管理器那一份为准刷新 ctx（同一条判据：真相在 manager）
      if (typeof r.planActive === 'boolean' && ctx.plan) ctx.plan.active = r.planActive
    } else if (rootsReady) {
      for (const planNote of planRemindersForTurn(getPlanManager(options.sessionId), {
        isSubAgent: (options.subagentDepth ?? 0) > 0,
      })) {
        messages.push({ role: 'user', content: planNote })
      }
    }
    let resp: { content?: string; tool_calls?: ModelToolCall[]; usage?: unknown; reasoning_content?: string } | null
    let llmStartedAt = Date.now()
    // 只取**第一个**非空增量的时刻（后续调用不再改它）；实现没调这个口子就整格不写。
    let firstTokenAt: number | undefined
    // 本轮之内：call id → 已定的名 / 已收到的参数原文。参数片段可能在名字之前到（各家兼容口顺序不一），
    // 那一片照样攒着，名到就一并冒泡 —— 丢片段比晚一格上屏更糟。
    const nameByCall = new Map<string, string>()
    const argsByCall = new Map<string, string>()
    let argsPublishedAt = 0
    const publishPreparing = (id: string, argsSoFar: string) => {
      const name = nameByCall.get(id)
      if (!name) return // 名字未知的参数不属于任何一行（不拿空名字画一行「排队中」）
      options.onToolPrepare?.({ id, type: 'function', function: { name, arguments: argsSoFar } }, turn)
    }
    try {
      // 请求视图：超窗时把较早的整回合按 token 预算折掉，边界退到「工具对完整」那一格。
      // 只折**发出去的那一份** —— `messages` 本体是这一回合的转录，界面与落盘都要它完整。
      // 预算先扣掉工具定义那一段真实的钱与 512 tok 安全边（估算器与真分词器的误差；只差 158 也会 400）。
      const toolSpecs = loopTools.length
        ? loopTools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
        : undefined
      /**
       * 运行中自动摘要（Qoder Compact 的对应物，2026-10-27 用户点名要）：
       * 目标这种一次发送里跑很多轮时，历史到真窗口 80% 就先生成一份结构化检查点，
       * 替掉较早的整段、保留最近一段原样，后面的请求继续在这一轮里跑。
       * 触发不另立阈值体系：先按 0.8×窗口折一次，**它要丢消息**就说明到了。
       * 失败/不省 token 就保持原样（compactWithLlm 自己回落抽取式，仍不省则 removed=0）。
       * ⚠ 只改**循环内**这一份历史；会话屏上那 29 轮的原文不动（由 App/会话文档那一侧负责）。
       */
      const ctxBudget = options.contextBudgetTokens ?? 0
      if (ctxBudget > 0 && options.midRunCompact !== false && messages.length >= compactCooldownAt) {
        const compactBudget = Math.max(
          1,
          Math.floor(ctxBudget * 0.8) - estimateTokens(toolSpecs || '') - CONTEXT_FOLD_SAFETY_TOKENS,
        )
        const atThreshold = foldHistoryForRequest(messages, compactBudget)
        if (atThreshold.dropped > 0) {
          // 保留区用 fold 自己退到的「工具对完整」边界；另算一个切点很可能切出孤儿 tool。
          let foldHead = 0
          while (foldHead < messages.length && messages[foldHead].role === 'system') foldHead += 1
          const keptFrom = foldHead + atThreshold.dropped
          const keepRecent = messages.length - keptFrom
          // 代理 system（含目标提示与上一份摘要）不进摘要分区；上一份摘要留在 body 里给 compactWithLlm 做增量更新。
          let bodyHead = 0
          while (bodyHead < messages.length && messages[bodyHead].role === 'system' && !isCompactSummaryMessage(messages[bodyHead])) {
            bodyHead += 1
          }
          if (keepRecent > 0) {
            const body = messages.slice(bodyHead).map((m, i) => ({
              ...(m as object),
              id: String((m as { id?: unknown }).id || `loop-${turn}-${bodyHead + i}`),
              timestamp: Number((m as { timestamp?: unknown }).timestamp) || Date.now(),
            })) as unknown as ChatMessage[]
            const compacted = await compactWithLlm(body, {
              keepRecent,
              callLlm: async (msgs) => {
                const r = await options.callLlm({
                  messages: msgs as unknown as LoopMessage[],
                  signal: options.signal,
                })
                return String(r?.content || r?.reasoning_content || '')
              },
            })
            if (compacted.removed > 0) {
              const next = [...messages.slice(0, bodyHead), ...(compacted.messages as unknown as LoopMessage[])]
              // 摆平工具配对序：压缩会换顺序/折回执，原地修，避免畸形在内存累积
              messages.splice(0, messages.length, ...repairToolPairing(next))
              options.onCompact?.({ removed: compacted.removed, mode: compacted.mode })
            } else {
              // 摘要没省下来（模型复述式长摘要）：别每一发都再花一次模型调用；等历史再长几条再试。
              compactCooldownAt = messages.length + 4
            }
          }
        }
      }
      /**
       * 折叠预算还要再扣掉**前导 system**：`contextFoldBudgetOf` 只扣工具定义与 512 安全边，
       * 而折叠实现永远保留 system（身份不是历史）。本地 8k 窗口下 system ≈1.4k tok，
       * 不减这一格，预算"装得下"但真发出去仍超窗 —— 2026-11-06 实测 25 轮内再次 llama_inproc_failed。
       */
      const systemTokens = estimateTokens(
        messages[0] && messages[0].role === 'system' ? messages[0].content ?? '' : '',
      )
      /**
       * 产出预留：模型还要在这一发里写 tool call / 结论。估算尺子对中文工具 schema 与
       * JSON 参数**低估约 10–15%**（2026-11-07 实测：估 14,662 tok 的那一发在 16K 窗口
       * 被 llama.cpp 的 context shift 弹回「history did not fit」）。把窗口填满分不出这一格，
       * 于是 shift 没有可丢的历史，只剩报错。留窗口的 15%（下限 512、上限 2,048 tok）：
       * 8K 档取 1,228（再多就小到连「最新一回合」都装不下，折叠会按设计放弃、照样超窗）；
       * 16K/32K 档封顶 2,048。
       */
      const ctxWindow = options.contextBudgetTokens ?? 0
      const outputReserveTokens = ctxWindow > 0
        ? Math.min(2048, Math.max(512, Math.floor(ctxWindow * 0.15)))
        : 0
      const foldBudgetRaw = contextFoldBudgetOf(ctxWindow, estimateTokens(toolSpecs || ''))
      const foldBudget = foldBudgetRaw > 0 ? Math.max(1, foldBudgetRaw - systemTokens - outputReserveTokens) : 0
      // 计时从**真正要发出去的那一发**开始：上面的运行中摘要也是模型调用，
      // 把它算进主请求的 llmMs/ttft 会让「模型变慢了」这句读数是假的。
      llmStartedAt = Date.now()
      // 发主请求前最后一次把工具配对序摆平 —— 修运行中压缩（compactWithLlm）折出的
      // 孤儿/错位回执，否则上游 400 invalid_tool_history；折叠视图是只读新数组，不影响盘上。
      resp = await options.callLlm({
        messages: repairToolPairing(foldHistoryForRequest(messages, foldBudget).messages),
        tools: toolSpecs,
        signal: options.signal,
        onFirstToken: () => { if (firstTokenAt === undefined) firstTokenAt = Date.now() },
        // 名一到就报（此时参数还在流里）。宿主没有 onToolPrepare 就整格不发，只算首 token。
        onToolCallName: options.onToolPrepare
          ? (named) => {
            if (firstTokenAt === undefined) firstTokenAt = Date.now()
            const id = String(named?.id || '')
            const name = String(named?.name || '')
            if (!id || !name) return
            nameByCall.set(id, name)
            publishPreparing(id, argsByCall.get(id) || '')
          }
          : undefined,
        // 参数原文逐段接长后冒泡（节流见 TOOL_ARGS_PUBLISH_MS）：用户在参数还在流的时候看得清它在长，
        // 而不是干等一个「排队中」。半截 JSON 不在这里解 —— 交出去的是原文，解不解由展示层判。
        onToolCallArgs: options.onToolPrepare
          ? (part) => {
            if (firstTokenAt === undefined) firstTokenAt = Date.now()
            const id = String(part?.id || '')
            const delta = String(part?.delta || '')
            if (!id || !delta) return
            const soFar = (argsByCall.get(id) || '') + delta
            argsByCall.set(id, soFar)
            const now = Date.now()
            if (now - argsPublishedAt < TOOL_ARGS_PUBLISH_MS) return
            argsPublishedAt = now
            publishPreparing(id, soFar)
          }
          : undefined,
      })
    } catch (e) {
      // 用户主动中止 (AbortError) — 结构化为 'aborted' 而非 'error'，避免上层误判为失败并重生成。
      // platform-08-2: 显式区分 TimeoutError —— 此前 fetchWithTimeout 的**内部超时**也抛 AbortError，
      // 会被误判成「用户中止」→ turns:0 → 用户只看到「[工具循环 0 轮完成：模型未给出正文]」，
      // 真实原因（超时/上游无响应）被完全抹平。现在超时归为 'error' 并原样上抛文案。
      if (e instanceof Error && (e.name === 'AbortError' || e.name === 'AbortException')) {
        await pauseGoalForAbort()
      return { content: lastContent, turns: turn - 1, steps, stopped: 'aborted' }
      }
      if (e instanceof Error && e.name === 'TimeoutError') {
        // A3：超时同样带分类位。文案已经是「模型调用超时：…」，
        // 但 kind 不靠文案 —— 从对象上读（`readWithIdle` 抛的那只由 frameError 那条链带 kind），
        // 读不到才回落文本判据。
        const meta = kindOfError(e)
        return { content: lastContent, turns: turn - 1, steps, stopped: 'error', error: `模型调用超时：${e.message}`, errorKind: meta.errorKind, ...(meta.errorCode ? { errorCode: meta.errorCode } : {}) }
      }
      const meta = kindOfError(e)
      return {
        content: lastContent,
        turns: turn - 1,
        steps,
        stopped: 'error',
        error: e instanceof Error ? e.message : String(e),
        errorKind: meta.errorKind,
        ...(meta.errorCode ? { errorCode: meta.errorCode } : {}),
      }
    }
    if (!resp) {
      // 「模型回了个空」既不是后端不可达也不是密钥坏了 —— 判不出就留 generic，不硬猜一档
      return { content: lastContent, turns: turn - 1, steps, stopped: 'error', error: 'LLM returned null', errorKind: kindOfError('LLM returned null').errorKind }
    }
    if (options.signal?.aborted) {
      await pauseGoalForAbort()
      return { content: lastContent, turns: turn - 1, steps, stopped: 'aborted' }
    }
    if (resp.usage !== undefined) lastUsage = resp.usage
    const calls = Array.isArray(resp.tool_calls) ? resp.tool_calls.filter((c) => c && c.function) : []
    /**
     * 模型已点名、还没轮到派发 ⇒ 先给界面一条 `preparing`。
     * 这一格治的是并行池里读不出的那件事：四条调用一起转圈时，「在跑」与「在排队」在界面上
     * 是同一个图标，用户因此去优化那条其实早就好了的工具（dsh 的 phase:'preparing' 同一条判据）。
     * 派发前已经有可能发过一版了（`onToolCallName`：名字一到就发，参数为空）；这里是**整段收齐**
     * 的那一版，同一个 id 覆盖同一行 —— 与 dsh 的 block-end settle 同构（先到画形状，收齐定参数）。
     */
    if (calls.length && options.onToolPrepare) for (const c of calls) options.onToolPrepare(c, turn)

    // 无工具调用 → 模型想收口。**先问目标管理器**（bundle Stop 钩子的等价物）：
    // active 且没超硬上限 ⇒ deny，把续跑提示灌回去继续跑；否则才真的 completed。
    if (calls.length === 0) {
      lastContent = String(resp.content ?? '')
      const step: LoopStep = {
        turn,
        content: lastContent,
        ...(resp.reasoning_content ? { reasoning: String(resp.reasoning_content) } : {}),
        llmMs: Math.max(0, Date.now() - llmStartedAt),
        ...(firstTokenAt !== undefined ? { ttftMs: Math.max(0, firstTokenAt - llmStartedAt) } : {}),
        ...(resp.usage !== undefined ? { usage: resp.usage } : {}),
      }
      steps.push(step)
      options.onStep?.(step)
      const carry: { decision?: string; modelInjection?: string | null } | null =
        goalLoopOn && !options.signal?.aborted
          ? (proxy ? await proxy('stop_check') : goalMgr?.evaluateStop() ?? null)
          : null
      if (carry?.decision === 'deny' && carry.modelInjection) {
        // 自己的正文要先进历史：续跑的一轮里，模型若看不见刚说过的话，会把它重说一遍
        messages.push({ role: 'assistant', content: lastContent })
        // 点名缺哪一条（不是只说「继续」）：没有验证动作 / 判据没逐条对上证据，
        // 续跑文本不一定说得清，这一句是机器数的账，接在它后面。
        const gateNote = closingGateNote()
        messages.push({ role: 'user', content: gateNote ? `${carry.modelInjection}\n\n${gateNote}` : carry.modelInjection })
        // 这一段的内层预算用完了，但目标还没交卷 ⇒ 再开一段。
        // **终止由目标自己判**（GoalManager 到硬上限会 allow + paused，complete 会清档并 allow）；
        // 内层预算只防"一段里模型一直调工具、从不收口"那种死循环。
        if (turn >= maxTurns) maxTurns = Math.min(turn + baseTurnBudget, GOAL_ROUND_HARD_CEILING)
        continue
      }
      /**
       * 空转续跑：一件事都还没做（整条对话工具调用为 0）就收口，
       * 不是「做完收口」而是「只说了句话」。这里把它顶回去一次，最多 `max` 次；
       * 跑过工具之后模型收口 = 正常完成，不拦（不误伤普通问答）。
       * onlyWhenEmpty 档（云端）再多一道闸：收口正文非空 = 正常问答，直接放行。
       */
      const usedAnyTool = steps.some((s) => (s.toolCalls || []).length > 0)
      // 中段任务里收口但没调工具：整条历史调过工具（usedAnyTool）就是活儿正做着，
      // 收口正文非空也算该继续——cloud onlyWhenEmpty 只放行空回复，非空决策问句漏掉
      // 是任务做到一半被卡死的漏。纯问答（没目标、没调过工具）仍只放行空回复。
      const taskInFlight = usedAnyTool || goalLoopOn
      const nudgeMax = Math.max(0, Math.floor(Number(options.noToolNudge?.max ?? 2)))
      const nudgeContentOk = !options.noToolNudge?.onlyWhenEmpty || lastContent.trim() === '' || taskInFlight
      if (options.noToolNudge?.text && nudgesUsed < nudgeMax && nudgeContentOk) {
        nudgesUsed += 1
        messages.push({ role: 'assistant', content: lastContent })
        messages.push({ role: 'user', content: String(options.noToolNudge.text) })
        // 空转续跑也不许越过绝对轮次保险丝（否则这条「最多几次」的兜底会把 fuse 架空）
        if (turn >= maxTurns) maxTurns = Math.min(turn + 1, absoluteMaxTurns, GOAL_ROUND_HARD_CEILING)
        continue
      }
      return {
        content: lastContent,
        turns: turn,
        steps,
        stopped: 'completed',
        stopReason: usedAnyTool ? 'model_done' : 'no_tool_calls',
        usage: lastUsage,
        messages: messages.slice(),
      }
    }

    // 记录 assistant 的工具调用轮（：thinking 模型的 CoT 一并回传，避免下一轮"忘记推理"）
    messages.push({
      role: 'assistant',
      content: String(resp.content ?? ''),
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments } })),
      ...(resp.reasoning_content ? { reasoning_content: String(resp.reasoning_content) } : {}),
    })

    // agent-hooks：工具调用**前**钩子 —— 在派发之前把宿主返回的指令入栈（模型下一轮可见）
    if (options.toolHooks?.before) {
      for (const c of calls) {
        const note = options.toolHooks.before(c)
        if (note) messages.push({ role: 'user', content: note })
      }
    }

    // （对齐 dsh tool-calls）：并行池派发 + 模型顺序回灌；
    // 重复调用护栏按模型顺序observe，提醒文本挂在对应 tool 结果之后（user 消息，只提醒不否决）。
    const llmMs = Math.max(0, Date.now() - llmStartedAt)
    const toolStartedAt = Date.now()
    const { results, reminders } = await scheduleToolCalls(
      calls,
      loopTools,
      ctx,
      maxParallel,
      tracker ? (call) => tracker.observe(String(call?.function?.name || ''), call?.function?.arguments) : undefined,
      options.onToolEnd,
      closingGate,
      messages,
      turn,
    )
    /**
     * 单轮工具结果的总预算按**真窗口**给（单条 ≤15%、单轮 ≤30%，再按本轮调用条数平摊）：
     * 本地 8k 窗口下，一条 read 的默认上限就是 8000 tok —— 一条结果顶满整窗，
     * 下一轮请求必超窗（2026-11-06 实测连续 read 后直接 llama_inproc_failed）。
     */
    const turnResultBudgetTokens = options.contextBudgetTokens && options.contextBudgetTokens > 0
      ? Math.max(240, Math.min(
        MODEL_TOOL_RESULT_MAX_TOKENS,
        Math.floor(options.contextBudgetTokens * 0.15),
        Math.floor((options.contextBudgetTokens * 0.30) / Math.max(1, results.length)),
      ))
      : undefined
    for (const [idx, entry] of results.entries()) {
      messages.push(toolResultMessage(entry, turnResultBudgetTokens))
      // 这一次真读/写到文件了吗？记下来给下一回合的工作区指令补读那一层（失败的调用不算碰到）
      if (!entry.isError && entry.content !== ABORTED_BEFORE_DISPATCH) {
        const p = touchedPathOf(calls[idx])
        if (p && !touchedFiles.includes(p)) touchedFiles.push(p)
        // 收口闸的证据账：改了哪些产出、验过没有（只看真跑成功的那一条）
        const c = calls[idx]
        gate.record(c, entry, turn)
      }
      const reminder = reminders.get(idx)
      if (reminder) messages.push({ role: 'user', content: `【系统护栏·重复调用提醒】\n${reminder}` })
      if (entry.isError) {
        messages.push({ role: 'user', content:
          `【系统护栏·工具失败 → 自己决定下一步】\n${entry.name} 返回了错误。这是工具/环境问题，不是你的判断错。请继续，不要向用户要决定：\n` +
          `1) 换参数/换工具/拆更小步骤再试；2) 已试过的路径列出来；3) 只有穷尽后仍无解时才问人，并附你试过的清单。` })
      }
    }
    // 「计划」催更：这一轮有没有人真的动过清单，按结果判（不看模型的意图，看它调了哪两件）。
    // 冒一次之后立刻把"距上次提醒"归零 —— 那条计数器就是它不逐轮刷屏的机制。
    const taskActivity = results.some((e) => (TASK_ACTIVITY_TOOLS as readonly string[]).includes(e.name))
    if (proxy) {
      const r = await proxy('task_turn', { taskActivity })
      if (r.note) messages.push({ role: 'user', content: String(r.note) })
    } else if (nudge) {
      nudge = advanceTaskNudgeCounters(nudge, { taskActivity })
      if (rootsReady && shouldEmitTaskReminder(nudge)) {
        messages.push({
          role: 'user',
          content: renderTaskReminder(renderTaskList(getTaskStore(options.sessionId).list())),
        })
        nudge = advanceTaskNudgeCounters(nudge, { taskActivity, emittedReminder: true })
      }
      setTaskNudgeCounters(options.sessionId, nudge)
    }
    // agent-hooks：工具调用**后**钩子 —— 结果入栈后逐条注入；取消时未派发的合成结果
    // （工具根本没跑）不触发，否则「调用后」指令对着一条没发生过的调用说话。
    if (options.toolHooks?.after) {
      for (const [idx, entry] of results.entries()) {
        if (entry.content === ABORTED_BEFORE_DISPATCH) continue
        const note = options.toolHooks.after(calls[idx], entry)
        if (note) messages.push({ role: 'user', content: note })
      }
    }
    // b: 工具轮同样携带本轮的思维链 —— UI 要按轮次**交错**展示「思考 → 工具 → 思考 → 工具」，
    // 只在终轮回传会让中间轮的推理丢失（dsh 的 trajectory 就是这样逐轮铺开的）。
    const step: LoopStep = {
      turn,
      // 这一轮模型**顺带说的话**必须跟着这一步走：不带的话，宿主只能把整段流式增量并成一条正文，
      // 于是「说了→做工具→又说→再做」全糊在一个气泡里，工具组只能画在文字下面
      // （用户 2026-10-25 报的第二、三条就是这个形状）。
      content: typeof resp.content === 'string' ? resp.content : '',
      toolCalls: calls,
      results,
      ...(resp.reasoning_content ? { reasoning: String(resp.reasoning_content) } : {}),
      llmMs,
      ...(firstTokenAt !== undefined ? { ttftMs: Math.max(0, firstTokenAt - llmStartedAt) } : {}),
      toolMs: Math.max(0, Date.now() - toolStartedAt),
      ...(resp.usage !== undefined ? { usage: resp.usage } : {}),
    }
    steps.push(step)
    options.onStep?.(step)
    // auto-write 卡级执行流（2026-11-12，AZIYA-plus；DSH 无此能力）：仅当 host 传了
    // flowAppend（=只在"干盘卡"的那条腿）且本回合 agent 真做了事（有非-error 工具，
    // 或正文非空）才记一行 terse；写口在 host 闭包里（继承 appendCardFlow 乐观锁+封顶），
    // loop 只产文本、不碰盘、不反写 board.json；落不了只忽略，不崩主回合。
    if (
      options.flowAppend &&
      (typeof process === 'undefined' || process.env?.AZIYA_FLOW_AUTOWRITE !== 'off') &&
      (
        results.some((r) => !!r && !r.isError && r.content !== ABORTED_BEFORE_DISPATCH) ||
        (typeof resp?.content === 'string' && resp.content.trim().length > 0)
      )
    ) {
      const line = deriveTerseLine(calls, results, resp?.content ?? undefined)
      if (line) {
        try {
          options.flowAppend(turn, line)
        } catch {
          // 写口抛错不崩 loop —— 执行流是增强，不拖累主回合
        }
      }
    }

    // 有工具说"这件做完这轮就该收了" ⇒ 直接 completed，不再问模型一次
    // （群里 channel_reply 发完话再被问一次，只会得到一段重复的收尾文本 —— 白花的 token）
    const concluding = results.find((e) => e.concludesTurn === true)
    if (concluding) {
      // 模型这一轮没写正文时，用**收口那条自己交出的那句**顶上（`__turnText`）——
      // 这不是替模型编话：话就是它经由工具说出口的（群聊正文只有 channel_reply 一条路）。
      // 用 `||` 而不是 `??`：空串在这里应当继续往后落，`??` 会把空正文一路放行到上层收尾轮。
      lastContent = String(resp.content || concluding.turnText || lastContent || '')
      return { content: lastContent, turns: turn, steps, stopped: 'completed', usage: lastUsage, messages: messages.slice() }
    }
    /**
     * 2026-11-07：这一轮到底有没有带来新东西 + 两道保险丝。
     * 进展判据只认两样：**新调用签名**（工具名 + 参数字面量），或**同签名但结果变了**。
     * 重复读同一页、把同一段内容再写一遍，都换不来进展 ⇒ 计入 idle，连续 idleTurns 轮就收口。
     * 保险丝按「累计」判：token 顶在这里，墙钟顶在每轮开头，绝对轮次顶在续段条件里。
     */
    const productive = turnProgress(seenCallResults, results as Array<{ name?: string; content?: unknown; isError?: boolean } | undefined>, calls as Array<{ function?: { name?: string; arguments?: unknown } } | undefined>);
    idleTurns = nextIdleTurns(idleTurns, productive, idleLimit);
    {
      totalTokens = addTokens(totalTokens, lastUsage);
      if (tokenFuseHit(totalTokens, tokenFuse)) {
        return { content: lastContent, turns: turn, steps, stopped: 'max_turns', stopReason: 'token_budget', usage: lastUsage, messages: messages.slice() }
      }
    }
    /**
     * 工具轮续段：内层一段用满时**只读**问一次目标（不扣回合账）。
     * 还在 active ⇒ 再开一段；被暂停/清除/完成 ⇒ 不续，按 max_turns 退出。
     * 这一段是「20 回合的目标却在第 25 次 LLM 往返被截断」的根治点：
     * 目标回合预算仍由 stop_check 管，工具轮不再拿内层预算当整条消息的寿命。
     *
     * 2026-11-07：没有目标时也续——判据换成「这一轮有没有新东西」。
     * 连续 `idleTurns` 轮没有新调用/新结果就收口（no_progress），有进展则再给一段，
     * 直到绝对轮次保险丝。
     */
    if (turn >= maxTurns) {
      if (goalLoopOn && maxTurns < GOAL_ROUND_HARD_CEILING && await goalStillActive()) {
        maxTurns = Math.min(turn + baseTurnBudget, GOAL_ROUND_HARD_CEILING)
      } else if (idleLimit > 0 && idleTurns < idleLimit && turn < absoluteMaxTurns) {
        maxTurns = Math.min(turn + baseTurnBudget, absoluteMaxTurns)
      }
    }
  }

  // : 轮次耗尽同样带回历史 —— 上层可让模型"收尾汇报"，而不是把半截活丢给用户
  // 2026-11-07：收口原因要分清「连续没进展」与「撞绝对/软上限」，上层据此如实报给用户。
  const stoppedForIdle = idleLimit > 0 && idleTurns >= idleLimit
  const executedTurns = steps.length ? steps[steps.length - 1].turn : 0
  return {
    content: lastContent,
    turns: executedTurns,
    steps,
    stopped: 'max_turns',
    stopReason: stoppedForIdle ? 'no_progress' : 'max_turns',
    usage: lastUsage,
    messages: messages.slice(),
  }
}
