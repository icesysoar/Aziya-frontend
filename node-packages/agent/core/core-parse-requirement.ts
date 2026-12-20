/**
 * runtime/workbench/parse-requirement.ts — 模型回包里的 requirement 字段结构化。
 * 最小补回件：stub 期不解析（返回 ok:false），调用方按「未拿到 requirement」走兜底，
 * 不影响既有派单。真实现读 requirement 的对象形状（目标/验收/agent）即可。
 */

export interface ParsedRequirementFields {
  [key: string]: unknown
}

export type ParsedRequirementOk = { ok: true; fields: ParsedRequirementFields }
export type ParsedRequirementNo = { ok: false; reason?: string }
export type ParsedRequirement = ParsedRequirementOk | ParsedRequirementNo

export function parseRequirementFields(req: unknown): ParsedRequirement {
  // stub：不解析，交调用方兜底。
  if (req && typeof req === 'object' && !Array.isArray(req)) {
    return { ok: true, fields: req as ParsedRequirementFields }
  }
  return { ok: false, reason: 'stub: requirement 未解析' }
}
