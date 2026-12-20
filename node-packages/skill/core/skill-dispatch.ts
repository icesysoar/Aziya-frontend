/**
 * skill-dispatch.ts — 「派单携带的技能」的唯一裁剪与格式化口（纯函数、无 IO）。
 * ============================================================================
 * 为什么要有这一格：评审实测发现「临时会话选技能 → 派单 → 助手按技能干活」看着通了，
 * 其实是助手档案里恰好也开了同一个技能 —— 票据/指派与投递载荷里一个字都没带技能。
 * 这一层负责把临时会话选中的技能**随指派**带到助手会话：
 *  · 记录挂 `Assignment.skills`（状态机深拷贝），不另建存储 —— 技能只有这一份真相源；
 *  · 正文进模型走既有那一格：投递载荷的 `skillPrompt` → `executeGraph opts.skillPrompt`
 *    → `llm-call` 的 system prompt 尾段。这里只负责产出那一段文字。
 *
 * 三条纪律：
 * ① 长度口径与系统提示词预算同一把尺：**UTF-8 字节**（见 `prompt-budget.ts`），不是字符数；
 * ② 截断必须看得见：记录带 `truncated/originalBytes`，标题行写明「原文 X 字节，只保留前 Y 字节」，
 *    技能名也标注（`name（已截断）`）—— 不许静默砍；
 * ③ 来源必须能分辨：派单携带的技能与助手档案「可用技能」清单**不是同一份**，
 *    这一段的固定标题就是给人/模型看的那条分界线。
 */

/** 单条技能正文的上限（UTF-8 字节）。4KB ≈ 2000 汉字：一份正常 SKILL.md 的主要步骤装得下， */
/** 又不至于让几条技能自己就把 32KB 的系统提示词预算吃掉一大块。 */
export const DISPATCH_SKILL_MAX_BYTES = 4 * 1024

/** 技能名的字符上限（名字只用来标识，过长会挤掉正文与标签行） */
export const DISPATCH_SKILL_NAME_MAX_CHARS = 80

/** 一段技能正文的来源说明（进 system prompt 的标题行，不许省） */
export const DISPATCH_SKILLS_HEADER = '【本次派单携带的技能】'

const encoder = new TextEncoder()

function utf8Bytes(s: string): number {
  return s.length ? encoder.encode(s).length : 0
}

export interface DispatchSkill {
  name: string
  /** 技能正文（已按 `DISPATCH_SKILL_MAX_BYTES` 裁剪） */
  body: string
  /** 正文被裁剪过（标题行与技能名都会标注） */
  truncated?: boolean
  /** 裁剪前的字节数（只在 truncated 时有意义） */
  originalBytes?: number
}

export interface ClipSkillResult {
  body: string
  truncated: boolean
  originalBytes: number
}

/**
 * 按 UTF-8 字节上限裁剪正文。在**码点**边界切（`for…of` 按整字符迭代），
 * 不会把代理对切成半个字；上限非法/空正文原样返回（不造「-0 字节」这种新语义）。
 */
export function clipSkillBody(body: unknown, maxBytes: number = DISPATCH_SKILL_MAX_BYTES): ClipSkillResult {
  const text = String(body ?? '').trim()
  if (!text) return { body: '', truncated: false, originalBytes: 0 }
  const budget = Number(maxBytes)
  if (!Number.isFinite(budget) || budget <= 0) {
    const n = utf8Bytes(text)
    return { body: text, truncated: false, originalBytes: n }
  }
  const originalBytes = utf8Bytes(text)
  if (originalBytes <= budget) return { body: text, truncated: false, originalBytes }
  let out = ''
  let used = 0
  for (const ch of text) {
    const n = utf8Bytes(ch)
    if (used + n > budget) break
    out += ch
    used += n
  }
  return { body: out, truncated: true, originalBytes }
}

/** 技能名归一：去首尾空白、砍到 `DISPATCH_SKILL_NAME_MAX_CHARS`；空名返回空串（调用方据此丢弃） */
export function normalizeSkillName(name: unknown): string {
  const n = String(name ?? '').trim()
  return n ? Array.from(n).slice(0, DISPATCH_SKILL_NAME_MAX_CHARS).join('') : ''
}

/**
 * 把任意来源的技能载荷归一成记录：`name` 必须有；`body` 原文进 `body` 字段。
 * **名字在、正文空也会留下一条记录**（body='') —— 这个缺陷必须在投递口被显式拒掉，
 * 不能在这里悄悄丢掉、让调用方误以为「这次没带技能」。
 * 已被裁剪过的记录（`truncated` 且带 `originalBytes`）二次归一不丢标记。
 */
export function normalizeDispatchSkills(input: unknown, maxBytes: number = DISPATCH_SKILL_MAX_BYTES): DispatchSkill[] {
  if (!Array.isArray(input)) return []
  const out: DispatchSkill[] = []
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const name = normalizeSkillName(r.name)
    if (!name) continue
    const clip = clipSkillBody(r.body, maxBytes)
    const wasTruncated = r.truncated === true
    const originalBytes = Math.max(clip.originalBytes, Number(r.originalBytes) || 0)
    out.push(wasTruncated || clip.truncated
      ? { name, body: clip.body, truncated: true, originalBytes }
      : { name, body: clip.body })
  }
  return out
}

/** 名字里、正文空的那几条（投递口拿它拼「不许静默投递」的理由） */
export function skillsMissingBody(skills: DispatchSkill[]): string[] {
  return (Array.isArray(skills) ? skills : []).filter((s) => !String(s?.body || '').trim()).map((s) => s.name || '(未命名)')
}

/** 上屏用的技能名标签（截断要写在名字上，不只写在正文标题里） */
export function dispatchSkillLabels(skills: DispatchSkill[]): string[] {
  return (Array.isArray(skills) ? skills : [])
    .filter((s) => !!normalizeSkillName(s?.name))
    .map((s) => (s.truncated ? `${s.name}（已截断）` : s.name))
}

/**
 * 组装进 system prompt 的那一段（投递载荷的 `skillPrompt`）。
 * 第一段固定写明「这不是档案里的可用技能清单」—— 两种来源混成一份正是这次要治的误判。
 * 没有任何技能 ⇒ 空串（调用方据此不携带该字段，零行为变化）。
 */
export function formatDispatchSkillPrompt(skills: DispatchSkill[]): string {
  const list = (Array.isArray(skills) ? skills : []).filter((s) => s && String(s.name || '').trim())
  if (!list.length) return ''
  const head = [
    DISPATCH_SKILLS_HEADER,
    '以下正文是编排者这次派单随票带来的技能，本轮按它做；它跟助手档案「可用技能」清单不是同一份 —— 档案清单只说明你装了哪些技能，不代表哪一条在本轮生效。',
  ].join('\n')
  const blocks = list.map((s) => {
    const mark = s.truncated
      ? `（正文已截断：原文 ${Number(s.originalBytes) || 0} 字节，只保留前 ${utf8Bytes(s.body)} 字节）`
      : ''
    return `【派单携带技能 · ${s.name}】${mark}\n${s.body}`
  })
  return [head, ...blocks].join('\n\n')
}
