/**
 * chat-governance-policy.ts — 聊天域治理语义（；跨宿主共享的单一真相源）
 * ============================================================================
 * 三件判据只许有这一份（宪法 §0 硬规则 2）：
 *   ① parseChatWhitelist —— 允许名单原串 → 名单数组（chat-input 准入与 policyVersion 共读）；
 *   ② chatPolicyVersion —— 「白名单 + unlisted_addressed + governance_mode」的稳定指纹。
 *      名单按集合语义（大小写/乱序/重复同指纹），指纹实现复用 lib/policy-fingerprint.ts；
 *      后端 /api/agent/tool 写账时现算，界面读数取账上同一串 —— 一处实现，两处共读。
 *   ③ deriveChatActionStage —— dsh「在等谁」的阶段派生：
 *      awaiting_answer(待答) / awaiting_review(待审) / blocked(阻塞) / working(执行中)
 *      / queued(排队) / timed_out(待授权已超时) / idle(空闲)。后端写账与 chat-dialog 面板共读，
 *      禁止两处各写一张表。
 * 纯函数零 I/O；原因码（reason）是稳定 code，中文文案只在 src/i18n 的 chat.governance.*。
 * 锁：src/tests/unit/chat-governance.test.ts（指纹稳定与敏感 / 六态派生 / 账字段真写入）。
 */
import { policyVersion } from '../../../src/core-policy-fingerprint.ts'
/** 允许名单原串 → 名单数组（逗号/换行/顿号分隔；空 = 不设限） */
export function parseChatWhitelist(raw: string | undefined): string[] {
  return String(raw ?? '')
    .split(/[,\n，、]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 本轮治理策略版本：输入全同 ⇒ 同串；任一输入变化 ⇒ 必变 */
export function chatPolicyVersion(input: {
  whitelist?: string
  unlistedAddressed?: string
  governanceMode?: string
}): string {
  // 集合语义：大小写不敏感 + 去重 + 排序 —— 语义同一份名单不因写法差异换版本
  const list = [...new Set(parseChatWhitelist(input.whitelist).map((s) => s.toLowerCase()))].sort()
  return policyVersion({
    rules: {
      whitelist: list,
      unlisted_addressed: input.unlistedAddressed === 'explicit' ? 'explicit' : 'ignore',
    },
    mode: input.governanceMode === 'observe' ? 'observe' : 'auto',
  })
}

/** dsh「在等谁」七态（补待授权超时） */
export type ChatActionStage = 'awaiting_answer' | 'awaiting_review' | 'blocked' | 'working' | 'queued' | 'timed_out' | 'idle'
/** 面板/汇总的固定顺序（只有一份，别各排各的） */
export const CHAT_ACTION_STAGES: readonly ChatActionStage[] = [
  'awaiting_answer', 'awaiting_review', 'blocked', 'working', 'queued', 'timed_out', 'idle',
]

export interface ChatActionStageInfo {
  stage: ChatActionStage
  /** 在等谁：user / operator / tool / runner / ''（谁也不等）——稳定 code，不是文案 */
  waitingOn: string
}

/**
 * 阶段派生（dsh「在等谁」的聊天域映射）：
 *   running + ask_user ⇒ awaiting_answer（等人回话）；其余 running ⇒ working（等工具）；
 *   pending + observe ⇒ awaiting_review（等授权）；其余 pending ⇒ queued（等执行器）；
 *   failed ⇒ blocked（等人工）；timed_out ⇒ timed_out（待授权没人答，已收口）；
 *   done 与未知态 ⇒ idle（谁也不等）。
 */
export function deriveChatActionStage(input: { state: string; mode?: unknown; tool?: unknown }): ChatActionStageInfo {
  switch (input.state) {
    case 'running':
      return String(input.tool ?? '') === 'ask_user'
        ? { stage: 'awaiting_answer', waitingOn: 'user' }
        : { stage: 'working', waitingOn: 'tool' }
    case 'pending':
      return input.mode === 'observe'
        ? { stage: 'awaiting_review', waitingOn: 'operator' }
        : { stage: 'queued', waitingOn: 'runner' }
    case 'failed':
      return { stage: 'blocked', waitingOn: 'operator' }
    case 'timed_out':
      return { stage: 'timed_out', waitingOn: '' }
    default:
      return { stage: 'idle', waitingOn: '' }
  }
}

/** 准入上下文（chat-input 判完随消息带到后端：发送者 / 强度 / 名单原串 / 命中规则） */
export interface ChatAdmissionContext {
  sender?: unknown
  strength?: unknown
  reason?: unknown
  ruleHits?: unknown
  whitelist?: unknown
  unlistedAddressed?: unknown
}

/**
 * /api/agent/tool 入账载荷（唯一拼装口）：八件事实一次写全 ——
 * sender / strength / policyVersion / ruleHits / stage / waitingOn / reason（+ tool/mode/argsBrief）。
 * 入账即 pending 态：observe ⇒ awaiting_review + reason=observe_pending；
 * auto ⇒ queued + reason=准入码（inferred 带 unaddressed_inferred，explicit 为空）。
 */
export function buildChatToolActionPayload(input: {
  tool: string
  mode: 'auto' | 'observe'
  argsBrief: string
  admission?: ChatAdmissionContext
  /** ：待授权下界（epoch ms）；不设界时不写这一格 */
  reviewDeadlineAt?: number | null
}): Record<string, unknown> {
  const adm = input.admission ?? {}
  const sender = String(adm.sender ?? 'local').trim() || 'local'
  const strength = adm.strength === 'inferred' ? 'inferred' : 'explicit'
  const ruleHits = Array.isArray(adm.ruleHits) ? adm.ruleHits.map((s) => String(s)).filter(Boolean) : []
  const admissionReason = String(adm.reason ?? '').trim()
  const stageInfo = deriveChatActionStage({ state: 'pending', mode: input.mode, tool: input.tool })
  return {
    tool: input.tool,
    mode: input.mode,
    argsBrief: input.argsBrief,
    sender,
    strength,
    policyVersion: chatPolicyVersion({
      whitelist: typeof adm.whitelist === 'string' ? adm.whitelist : '',
      unlistedAddressed: adm.unlistedAddressed === 'explicit' ? 'explicit' : 'ignore',
      governanceMode: input.mode,
    }),
    ruleHits,
    stage: stageInfo.stage,
    waitingOn: stageInfo.waitingOn,
    reason: input.mode === 'observe' ? 'observe_pending' : admissionReason,
    ...(Number.isFinite(Number(input.reviewDeadlineAt)) && Number(input.reviewDeadlineAt) > 0
      ? { reviewDeadlineAt: Number(input.reviewDeadlineAt) }
      : {}),
  }
}
