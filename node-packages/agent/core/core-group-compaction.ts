/**
 * core-group-compaction.ts — 群聊窗口压缩（从 src/core-scheduler.ts 迁入）
 * ============================================================================
 * 阈值逻辑复用 core-compaction-gate.deriveCompactThresholds（不造第二套阈值表），
 * token 尺子复用宿主的 core-token-estimate（中文加权那一把）。
 * 摘要固定三段：Goal / Constraints / Progress + firstKeptEntryId。
 * in-process 互斥：同一时刻只允许一份群聊压缩在跑。
 *
 * 这是 agent/chat 工作流语义，不属于应用壳；scheduler 只保留一行 import。
 * ============================================================================
 */
import type { PhoneTurn } from '../../net/core/net-phone-sessions.ts'
import { deriveCompactThresholds } from './core-compaction-gate.ts'
import { estimateTokens } from '../../../src/core-token-estimate.ts'

/** 群聊压缩保留的最近轮数（群聊节奏更快） */
export const GROUP_COMPACT_KEEP_RECENT = 6
/** 群聊压缩的兜底上下文窗口（token）：引擎窗口取不到时用此值走推导式阈值 */
export const GROUP_COMPACT_FALLBACK_WINDOW = 8192
/** 群聊压缩摘要的角色标记（恢复时按此识别摘要条目） */
const GROUP_SUMMARY_ROLE = 'system' as const

let groupCompactionInFlight = false

const GROUP_COMPACT_PROMPT = `下面是一段群聊历史。请生成一份结构化摘要，另一个助手将依据它继续这个话题。

严格按以下格式输出，只保留三段：

## Goal
[这个群/这段对话最初想达成什么？一句话]

## Constraints
- [成员提到的约束、偏好或边界，没有则写 "(无)"]

## Progress
- [已讨论/已决定的要点，按条列出；没有则写 "(无)"]

保持简短。原话中的关键名词、数字、文件名原样保留，禁止改写。`

export interface GroupCompactResult {
  turns: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  firstKeptEntryId: string
  folded: number
  mode: 'llm' | 'skipped'
}

/**
 * 把群聊电话历史折成摘要 + 最近 N 轮。
 * 压缩失败/在途/不达标 ⇒ 原样返回，绝不阻断调度。
 */
export async function compactGroupHistory(
  turns: PhoneTurn[],
  opts: {
    callLlm?: (msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>) => Promise<string>
    contextWindow?: number
    keepRecent?: number
    now?: number
  },
): Promise<GroupCompactResult> {
  const keepRecent = opts.keepRecent ?? GROUP_COMPACT_KEEP_RECENT
  const now = opts.now ?? Date.now()
  if (!Array.isArray(turns) || turns.length <= keepRecent) {
    return { turns, firstKeptEntryId: '', folded: 0, mode: 'skipped' }
  }
  // 阈值复用 deriveCompactThresholds（推导式：effWindow − buffer）。
  // 小窗口（如 8192）下 effWindow 被 20k 输出上限吃掉 → autoThreshold 算出 0（=永远压），
  // 此时回落旧档（窗口的 80%），与单聊 legacy 档同口径，不冒充推导式结果。
  const win = Number(opts.contextWindow) > 0 ? Number(opts.contextWindow) : GROUP_COMPACT_FALLBACK_WINDOW
  const th = deriveCompactThresholds({ contextWindow: win })
  const autoThreshold = th && th.autoThreshold > 0 ? th.autoThreshold : Math.round(win * 0.8)
  const used = estimateTokens(turns.map((t) => `${t.role}:${t.content}`).join('\n'))
  if (used < autoThreshold) {
    return { turns, firstKeptEntryId: '', folded: 0, mode: 'skipped' }
  }
  if (groupCompactionInFlight) {
    return { turns, firstKeptEntryId: '', folded: 0, mode: 'skipped' }
  }
  if (!opts.callLlm) {
    return { turns, firstKeptEntryId: '', folded: 0, mode: 'skipped' }
  }
  groupCompactionInFlight = true
  try {
    const older = turns.slice(0, turns.length - keepRecent)
    const recent = turns.slice(turns.length - keepRecent)
    const convo = older.map((t) => ({ role: t.role as 'user' | 'assistant', content: t.content }))
    const instruction = { role: 'user' as const, content: GROUP_COMPACT_PROMPT }
    let summary = ''
    try {
      summary = String(await opts.callLlm([...convo, instruction]) || '').trim()
    } catch {
      summary = ''
    }
    if (!summary) {
      // LLM 失败 ⇒ 不压，原历史保留（绝不阻断调度）
      return { turns, firstKeptEntryId: '', folded: 0, mode: 'skipped' }
    }
    const firstKept = recent[0]
    const firstKeptEntryId = `gk-${now}-${estimateTokens(String(firstKept?.content || ''))}`
    const summaryTurn = { role: GROUP_SUMMARY_ROLE, content: `【群聊摘要】\n${summary}` }
    return { turns: [summaryTurn, ...recent], firstKeptEntryId, folded: older.length, mode: 'llm' }
  } finally {
    groupCompactionInFlight = false
  }
}
