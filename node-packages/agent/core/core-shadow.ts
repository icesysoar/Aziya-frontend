/**
 * runtime/workbench/shadow.ts — L0/L1 影子判定（结构化解题 + 影子判定）。
 * L0：把接待员回包里的 requirement 字段整理成一份结构化规格（buildStructuredSpec）；
 * L1：对这份规格做一次判定（runShadowJudgment），产出判定记录 + 需求草稿。
 * 判定**只记录**，是否拦建票由 enforce.ts 按闸门档决定 —— 影子档下绝不参与既有分支。
 */
import type { ParsedRequirementFields } from './core-parse-requirement.ts'
import type { RequirementSkill } from './core-requirement-spec.ts'
export interface StructuredSpec {
  id: string
  createdAt: number
  status: 'structured'
  [key: string]: unknown
}

export interface BuildSpecOpts {
  fields: ParsedRequirementFields
  id: string
  sourceSessionId: string
  createdAt: number
  origin: 'voice' | 'typed'
  utteranceIds?: string[]
  sourceMessageId?: string
  skills?: RequirementSkill[]
  workspaceRoot?: string
}

/** 有字段就整理成结构化规格；字段空 ⇒ null（调用方据此走 text-only 草稿）。 */
export function buildStructuredSpec(opts: BuildSpecOpts): StructuredSpec | null {
  const fields = opts.fields
  if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) return null
  return {
    ...fields,
    id: opts.id,
    createdAt: opts.createdAt,
    status: 'structured',
    sourceSessionId: opts.sourceSessionId,
    origin: opts.origin,
    ...(opts.utteranceIds ? { utteranceIds: opts.utteranceIds } : {}),
    ...(opts.sourceMessageId ? { sourceMessageId: opts.sourceMessageId } : {}),
    ...(opts.skills ? { skills: opts.skills } : {}),
    ...(opts.workspaceRoot ? { workspaceRoot: opts.workspaceRoot } : {}),
  }
}

export interface ShadowJudgmentOpts {
  spec: StructuredSpec | null
  specId: string
  rawText: string
  sourceSessionId: string
  createdAt: number
  origin: 'voice' | 'typed'
  utteranceIds?: string[]
  sourceMessageId?: string
  tasks: Array<{ agentId?: string; task?: string }>
  agents: Array<{ id: string; chatModel?: string }>
  workspaceRoot?: string
  specMode: string
  gateMode: string
  reason?: string
  now: number
}

export interface ShadowJudgmentRecord {
  at: number
  specId: string
  mode: string
  verdict: 'pass' | 'revise'
  requirementStatus: 'structured' | 'text-only'
  origin: 'voice' | 'typed'
  sourceSessionId: string
  sourceMessageId?: string
  taskCount: number
  agentCount: number
  [key: string]: unknown
}

export interface ShadowDraft {
  at: number
  status: 'structured' | 'text-only'
  rawText: string
  specId: string
  spec?: StructuredSpec | null
  reason?: string
}

/**
 * 跑一次影子判定：结构化成功 ⇒ structured/pass；没结构化 ⇒ text-only/revise。
 * `mode` 记的是当时的闸门档（shadow/enforce），供「开关前后行为一致」对账；
 * verdict 只取决于需求本身，与闸门档无关（同一份需求两档判定结论必须相同）。
 */
export function runShadowJudgment(opts: ShadowJudgmentOpts): { judgment: ShadowJudgmentRecord; draft: ShadowDraft } {
  const structured = opts.spec != null
  const requirementStatus: 'structured' | 'text-only' = structured ? 'structured' : 'text-only'
  const verdict: 'pass' | 'revise' = structured ? 'pass' : 'revise'
  const judgment: ShadowJudgmentRecord = {
    at: opts.now,
    specId: opts.specId,
    mode: opts.gateMode,
    verdict,
    requirementStatus,
    origin: opts.origin,
    sourceSessionId: opts.sourceSessionId,
    ...(opts.sourceMessageId ? { sourceMessageId: opts.sourceMessageId } : {}),
    taskCount: Array.isArray(opts.tasks) ? opts.tasks.length : 0,
    agentCount: Array.isArray(opts.agents) ? opts.agents.length : 0,
  }
  const draft: ShadowDraft = {
    at: opts.now,
    status: requirementStatus,
    rawText: opts.rawText,
    specId: opts.specId,
    spec: opts.spec,
    ...(opts.reason ? { reason: opts.reason } : {}),
  }
  return { judgment, draft }
}