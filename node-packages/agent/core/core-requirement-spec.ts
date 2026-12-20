/**
 * runtime/workbench/requirement-spec.ts — 需求规格的技能字段。
 * 本文件为最小补回件（in-flight 工作台需求侧）：只做类型，行为在调用方。
 */
export interface RequirementSkill {
  name?: string
  body?: string
  required?: boolean
}
