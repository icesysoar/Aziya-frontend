/**
 * prompt-parts.ts — 「这位助手档案里写着的字段，哪些段该进 prompt」的唯一判据
 * ============================================================================
 * 三条聊天链此前各写一份存在性判定：群聊 `multi-agent/context.ts` 认 skills/pins/mood，
 * 单聊 `agent/system-prompt.ts` 把这些折进 persona 段（不认 pins），画布 `llm-call/call-llm.ts`
 * 只有 `skillPrompt` 注入位。于是同一份档案在三处得三个答案 —— 这是用户说的「两边数据不通」。
 *
 * 本文件只决定**这一格该不该出现**，不决定内容怎么渲染（渲染归各链，降级顺序与段名单归
 * `runtime/agent/prompt-budget.ts`，那里是名单与顺序的判据，这里不抄第二份）。
 * 检索驱动的段（gene / capsule / userMemory）不在射程：它们有无内容取决于本轮命中，不是档案字段，
 * 拿档案字段去判它们就是假判据。
 */
import type { PromptPartKey } from './core-prompt-budget.ts'
/** 档案可判定的那几格（顺序照 prompt-budget 的段名单，不另排一份） */
export const ARCHIVE_KEYS = ['identity', 'personality', 'pins', 'skills', 'mood', 'beginDialogs', 'memory'] as const
export type ArchivePartKey = (typeof ARCHIVE_KEYS)[number]

/** 最小输入形状 —— 各链把手上那份 config 递进来，本函数不读盘、不 import store */
export interface ArchiveInput {
  identity?: unknown
  ishiki?: unknown
  pins?: unknown
  skillsEnabled?: unknown
  mood?: unknown
  beginDialogs?: unknown
  memoryEnabled?: unknown
}

function text(v: unknown): boolean {
  return typeof v === 'string' && v.trim() !== ''
}
function list(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0
}

/**
 * 段的措辞也只在这一处（两条链过去各写一遍 = 同一条事实第二份）。
 * 群的既有正文逐字照抄（已有锁断言过这段文本），这里只是把它从两处收成一处。
 */
export function pinsSection(pins: unknown): string {
  if (!Array.isArray(pins) || !pins.length) return ''
  return `\n## 长期记忆（pins）\n${pins.map((p) => '- ' + p).join('\n')}`
}

export function skillsSection(skills: unknown): string {
  if (!Array.isArray(skills) || !skills.length) return ''
  return `\n## 可用技能\n${skills.join('、')}`
}

/** 这一格该不该进 prompt：只认档案真写着的；空即没有，不猜 */
export function archiveParts(input: ArchiveInput): ArchivePartKey[] {
  const out: ArchivePartKey[] = []
  if (text(input.identity)) out.push('identity')
  if (text(input.ishiki)) out.push('personality')
  if (list(input.pins)) out.push('pins')
  if (list(input.skillsEnabled)) out.push('skills')
  if (text(input.mood)) out.push('mood')
  if (list(input.beginDialogs)) out.push('beginDialogs')
  if (input.memoryEnabled === true) out.push('memory')
  return out
}
