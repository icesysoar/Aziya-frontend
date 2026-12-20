/**
 * plan-reminders.ts — 计划模式四份附属件（对齐 Qoder plan_mode/reentry/exit/verify）。
 * 三条决定：① 只产文本、不碰盘（对 plan-store 只做类型导入，运行期零边，浏览器与后端都能引）；
 * ② 全文三句硬话必须原样在场（工作态不是权限档 / 只有那一个计划文件可写 / 其余只读）—— 机械闸会把写
 * 改写进 plans 目录而不报错，提示词是闸的说明书，缺了就是悄悄生效的行为差异；
 * ③ 回合记账只由 planRemindersForTurn() 一处推进（tickTurn），别处再调会悄悄错开节奏。
 * ⚠ 改一个字都要同步改 plan-store.test.ts 钉住那三句的用例。
 */

import type { PlanModeSnapshot, PlanStateManager } from './task-plan-store.ts'
/** 每 5 个回合挂一次 plan_mode 附属件（bundle `A1i` 同值） */
export const TURNS_BETWEEN_ATTACHMENTS = 5
/** 每 5 次附属件里给一次全文，其余给摘要（省 token 不是目的，稀释注意力才是它要治的病） */
export const FULL_REMINDER_EVERY_N_ATTACHMENTS = 5
/** 离开计划模式之后，每 10 回合回头验一次「做的还是不是批过的那件事」 */
export const VERIFY_PLAN_REMINDER_EVERY_TURNS = 10

/* ─── 载荷（bundle 那四份附属件的形状，字段名照原样，界要与那边可对照）────────── */

export interface PlanModeAttachment {
  type: 'plan_mode'
  reminderType: 'full' | 'sparse'
  isActive: boolean
  isSubAgent: boolean
  planFilePath: string
  planExists: boolean
  interviewPhase: boolean
}

export interface PlanModeReentryAttachment {
  type: 'plan_mode_reentry'
  planFilePath: string
  planExists: boolean
}

export interface PlanModeExitAttachment {
  type: 'plan_mode_exit'
  planFilePath: string
  planExists: boolean
}

export interface VerifyPlanAttachment {
  type: 'verify_plan_reminder'
  planFilePath: string
  planExists: boolean
  turnsSinceExit: number
}

/** 三句硬话（全文与摘要共用那一句最关键的；单独抽出来是因为测试钉它，人也照着它核闸） */
const PLAN_RULE_EDIT_TARGET = (path: string) =>
  `Plan mode is active (a work state — NOT a permission mode). The plan file ${path} is the ONLY file you are allowed to edit right now.`
const PLAN_RULE_READONLY =
  'You MUST NOT make any edits other than that plan file, and MUST NOT run any non-readonly tool (no file changes elsewhere, no shell side effects, no commits).'
const PLAN_RULE_END =
  'End this turn with exit_plan_mode (submitting the plan for approval) or with a question to the user — never with silent work and never with a plan you started executing on your own.'

/* ─── 四份附属件的正文 ─────────────────────────────────────────────────────── */

/**
 * `plan_mode` 全文档：规矩 + 怎么把计划写出来 + 这一回合怎么收口。
 * sparse 档只留那句最关键的（可写的只有那一个文件），因为纪律靠**每 5 次里那一次**的全文重新校准，
 * 而每次灌一整页会把注意力磨薄 —— 那两个常数存在的理由就是把这件事写成节奏而不是写成音量。
 */
function renderPlanModeAttachment(a: PlanModeAttachment): string {
  const head = [
    PLAN_RULE_EDIT_TARGET(a.planFilePath),
    PLAN_RULE_READONLY,
    '',
    `The plan file path above is the single write target of this work state: any other write you ask for is redirected there automatically (that is the mechanical gate, not a suggestion), and it is why plan mode does not need a "write" permission prompt.`,
    '',
    'What to do while it is active:',
    '- Inspect the repository with read-only tools: read files, search, glob, grep. That is what a plan is built from — evidence, not recollection of earlier turns.',
    `- Write the plan into ${a.planFilePath} as Markdown (start with a "# <title>" line, then Context / the steps / how each step is verified). Writing that file is allowed and is the point of this phase.`,
    '- Do not start implementing. Approval is the user\'s call, not yours.',
    '',
    PLAN_RULE_END,
  ]
  const interview = a.interviewPhase
    ? [
        '',
        'This session asked for an interview first: before writing anything, put your open questions to the user — scope, which of several approaches, what is explicitly out of bounds. Write the plan only once those are settled.',
      ]
    : []
  const sub = a.isSubAgent
    ? ['', 'You are a subagent with your own plan file — do not write into the parent session\'s plan file.']
    : []
  if (!a.isActive) {
    // 不在计划模式还要给 plan_mode 附属件 = 调用方记账错了。这里不猜也不静默 null：
    // 一句真话比一份「看起来像计划模式」的文本好（§1.6）。
    return `<plan_mode>Plan mode is not active, so this attachment should not have been sent. Continue with ordinary work.</plan_mode>`
  }
  if (a.reminderType === 'sparse') {
    return [
      '<system-reminder>',
      PLAN_RULE_EDIT_TARGET(a.planFilePath),
      a.planExists
        ? `The plan file already exists — read it and revise it rather than starting over.`
        : `The plan file is not written yet — that file is what this phase is for.`,
      PLAN_RULE_READONLY,
      PLAN_RULE_END,
      ...sub,
      '</system-reminder>',
    ].join('\n')
  }
  return ['<system-reminder>', ...head, ...interview, ...sub, '</system-reminder>'].join('\n')
}

/**
 * `plan_mode_reentry`（bundle `Tet`）：本会话**已经批准过一次**计划、现在又回到计划模式。
 * 为什么值得单独一份：上一次那篇计划还在盘上，而模型默认会另起一篇 ——
 * 于是同一件事有两份计划，人批过的那份与它此刻改的那份谁都不认识谁。
 */
function renderPlanModeReentry(a: PlanModeReentryAttachment): string {
  return [
    '<system-reminder>',
    'You are back in plan mode after having exited it once in this session (a plan was approved earlier).',
    a.planExists
      ? `The plan file ${a.planFilePath} still exists: read it first, then edit it — revise the approved plan rather than writing a second competing plan.`
      : `The plan file ${a.planFilePath} is not there (yet or any more). Write the revised plan into it.`,
    'Everything else about this work state is unchanged: that one file is the only write target, all other actions are read-only.',
    PLAN_RULE_END,
    '</system-reminder>',
  ].join('\n')
}

/**
 * `plan_mode_exit`（bundle `Met`，载荷 `{planFilePath, planExists}`）：批完了、动手之前的一次交代。
 * `planExists: false` 那一支必须说得出（人批了一份没落盘的计划 —— 那是真事故，不是措辞问题），
 * 所以这里不是模板填充，是一份读数。
 */
function renderPlanModeExit(a: PlanModeExitAttachment): string {
  return [
    '<system-reminder>',
    'Plan mode has been exited for this turn — the user approved the plan, so non-readonly tools are allowed again.',
    a.planExists
      ? `The approved plan is ${a.planFilePath}; read it from that file rather than from your memory of writing it.`
      : `WARNING: ${a.planFilePath} does not exist, so the approved plan is not on disk. Do not invent it — tell the user what you have and ask how to proceed, or write down what was approved before continuing.`,
    'Execute the approved plan as written. If reality disagrees with it, say so and stop rather than quietly re-planning.',
    '</system-reminder>',
  ].join('\n')
}

/**
 * `verify_plan_reminder`（bundle `Fet`）：离开计划模式后每 10 回合回头一次。
 * 它治的是「计划是批过的、做的已经不是那件事」这种漂移 —— 那正是批准之后才会发生的事，
 * 所以这份提醒属于**退出之后**而不属于计划模式之内。
 */
function renderVerifyPlanReminder(a: VerifyPlanAttachment): string | null {
  if (!a.planExists) return null
  return [
    '<system-reminder>',
    `You left plan mode ${a.turnsSinceExit} turn(s) ago and the approved plan is at ${a.planFilePath}.`,
    'Before continuing: re-read it and check that the work in flight still matches what was approved — same scope, same files, same acceptance test.',
    'If it has drifted, say so out loud now (what changed, why, and what you propose instead) instead of silently following a different route.',
    '</system-reminder>',
  ].join('\n')
}

/* ─── 节奏判据（三档常数各一处，别在调用方复制数字）───────────────────────── */

/** 这一回合挂不挂 plan_mode 附属件（每 5 回合一次；进入后的第一回合总挂，见下面） */
function planAttachmentDue(planTurn: number, turnsBetween: number = TURNS_BETWEEN_ATTACHMENTS): boolean {
  return planTurn >= 1 && planTurn % turnsBetween === 0
}

/** 这一次给全文还是摘要（每 5 次附属件里的第 5 次给全文） */
function planReminderKind(attachmentCount: number): 'full' | 'sparse' {
  return attachmentCount % FULL_REMINDER_EVERY_N_ATTACHMENTS === 0 ? 'full' : 'sparse'
}

/** 离开计划模式后这一回合要不要回头验一次（bundle `Fet` 的那 10） */
function verifyPlanReminderDue(turnsSincePlanExit: number): boolean {
  return turnsSincePlanExit > 0 && turnsSincePlanExit % VERIFY_PLAN_REMINDER_EVERY_TURNS === 0
}

export interface PlanTurnReminderOptions {
  agentId?: string
  isSubAgent?: boolean
  /** 测试与特殊宿主用：false = 这一回合什么都不挂（节奏仍照常推进，只是不产文本） */
  attach?: boolean
}

/**
 * 一次回合的全部计划附属件（**每回合调用一次**，返回要注入的文本数组，可能为空）。
 *
 * 顺序是有意义的：exit 那一份先说（这一回合刚放开动手），再讲重新进入，再讲模式内的规矩，
 * 最后才是「离开 10 回合了，回头看看」—— 反过来排会让模型先读到「你只能写那个文件」，
 * 而它此刻正在执行已经批准的计划。
 */
export function planRemindersForTurn(
  mgr: PlanStateManager,
  opts: PlanTurnReminderOptions = {},
): string[] {
  const out: string[] = []
  const tick = mgr.tickTurn()
  const agentId = opts.agentId
  const snap: PlanModeSnapshot = mgr.snapshot({ agentId })
  const attach = opts.attach !== false

  const exitAtt = mgr.takeExitAttachment({ agentId })
  if (exitAtt) {
    // 载荷的 `type` 由这一边补：状态机只管"欠不欠这一条"，附属件的形状归附属件（两边各造一份
    // type 字面串就是同一个事实两个来源）
    if (attach) out.push(renderPlanModeExit({ type: 'plan_mode_exit', ...exitAtt }))
    return out
  }

  if (!snap.isActive) {
    if (!attach) return out
    if (verifyPlanReminderDue(tick.turnsSincePlanExit)) {
      const text = renderVerifyPlanReminder({
        type: 'verify_plan_reminder',
        planFilePath: snap.planFilePath,
        planExists: snap.planExists,
        turnsSinceExit: tick.turnsSincePlanExit,
      })
      if (text) out.push(text)
    }
    return out
  }

  const reentry = mgr.takeReentryAttachment({ agentId })
  if (reentry) {
    if (attach) out.push(renderPlanModeReentry({ type: 'plan_mode_reentry', ...reentry }))
    return out
  }

  // 进入之后的第一回合必挂全文（规矩此刻最有用），其余按 5 的节奏
  const first = mgr.takeFirstPlanTurnFlag()
  if (!first && !planAttachmentDue(tick.planTurn)) return out
  const count = mgr.nextAttachmentCount()
  if (!attach) return out
  const reminderType: 'full' | 'sparse' = first ? 'full' : planReminderKind(count)
  out.push(renderPlanModeAttachment({
    type: 'plan_mode',
    reminderType,
    isActive: snap.isActive,
    isSubAgent: opts.isSubAgent === true || !!agentId,
    planFilePath: snap.planFilePath,
    planExists: snap.planExists,
    interviewPhase: snap.interviewPhase,
  }))
  return out
}
