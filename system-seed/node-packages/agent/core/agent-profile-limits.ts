/**
 * agent-profile-limits.ts — 助手自述字段的字数上限（写入侧唯一判据）
 * ============================================================================
 * 用户 2026-10-23：「这些东西应该是有个字数上限的，每次他们可以修改，但修改完不能超过一定的量。」
 * 四格都是会进模型上下文的自我介绍（报错人设是失败时的降级文案），不设线上限时一次粘贴就能
 * 把人格段撑爆。上限只在这里定义：界面 maxlength、自助工具校验、后端落盘校验三方共读，
 * 再各写一份就是早晚漂移。身份简介/意识不在此列（历史内容可能很长，另案再定）。
 */

export const AGENT_TEXT_LIMITS = {
  publicDescription: 500,
  moodImitationDialogs: 2000,
  beginDialogs: 1000,
  customErrorMessage: 200,
} as const

export type AgentLimitedField = keyof typeof AGENT_TEXT_LIMITS

export const AGENT_FIELD_LABELS: Record<AgentLimitedField, string> = {
  publicDescription: '派单说明书',
  moodImitationDialogs: '语气模仿样本',
  beginDialogs: '预设开场',
  customErrorMessage: '报错人设',
}

export const AGENT_LIMITED_FIELDS = Object.keys(AGENT_TEXT_LIMITS) as AgentLimitedField[]

/** 预设开场按「一行一条」存，量的是拼起来之后的总字数（换行也算一格） */
export function beginDialogsText(lines: unknown): string {
  return (Array.isArray(lines) ? lines : []).map((s) => String(s ?? '')).join('\n')
}

export interface AgentTextCheck {
  ok: boolean
  /** 规范化后的文本（预设开场 = 拼起来的全文） */
  text: string
  length: number
  limit: number
  error?: string
}

/** 越界即拒（不静默截断 —— 截掉的那半句必须让写的人看见） */
export function checkAgentText(field: AgentLimitedField, value: unknown): AgentTextCheck {
  const limit = AGENT_TEXT_LIMITS[field]
  const text = field === 'beginDialogs' ? beginDialogsText(value) : String(value ?? '')
  const length = text.length
  if (length > limit) {
    return {
      ok: false,
      text,
      length,
      limit,
      error: `${AGENT_FIELD_LABELS[field]}最多 ${limit} 字（现在 ${length} 字），这次写入被拒`,
    }
  }
  return { ok: true, text, length, limit }
}
