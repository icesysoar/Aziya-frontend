/**
 * runtime/workbench/judgment-log.ts — 判定结论写入统一执行日志流（executionLogs）。
 * 一次完整判定只出一行摘要；同一用户消息重复判定（重跑/被拦/强发）原地计数、不新增行，
 * 返回 null 告诉调用方「这是重复」（文件镜像那半也不必再写）。去重锚 = 会话 + 用户消息 id。
 */
import { addExecutionLog } from '../../../src/core-execution-status.ts'
export interface JudgmentLogResult {
  ok: boolean
  level?: string
  message?: string
  reason?: string
  messageId?: string
}

const seen = new Map<string, number>()

export function logJudgment(
  judgment: Record<string, unknown> | null | undefined,
  sid: string,
  opts?: { messageId?: string; action?: string },
): JudgmentLogResult | null {
  const messageId = String(opts?.messageId || '')
  const key = `${sid}:${messageId}`
  if (messageId && seen.has(key)) {
    seen.set(key, (seen.get(key) || 1) + 1)
    return null
  }
  if (messageId) seen.set(key, 1)
  const mode = String(judgment?.mode ?? '?')
  const verdict = String(judgment?.verdict ?? '?')
  const status = String(judgment?.requirementStatus ?? '?')
  const action = opts?.action ? ` · ${opts.action}` : ''
  const message = `[工作台] ${mode}/${verdict} · 需求${status}${action}`
  const level = verdict === 'pass' ? 'info' : 'warn'
  addExecutionLog({ type: '工作台判定', level, message })
  return { ok: true, level, message, messageId }
}

export function logUnknownJudgment(sid: string, messageId: string, error: string): JudgmentLogResult {
  const message = `[工作台] 无法判定（${error}），按放行处理 · ${sid}`
  addExecutionLog({ type: '工作台判定', level: 'warn', message })
  return { ok: true, level: 'warn', message, messageId }
}