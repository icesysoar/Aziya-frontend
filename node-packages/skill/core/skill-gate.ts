/**
 * skill-gate.ts — 技能验收门禁的判据本体（三条边界之二：自进化技能必须过验收门禁）
 * ============================================================================
 * 技能不是普通笔记：它**每一轮都会被当指令注入系统提示词**（技能段 16000 字上限）。
 * 所以「AI 写完就生效」等于让一份没复核的规则持续改这个助手的行为。这一格把「先过门、
 * 再生效」落成判据 —— 拦的是**硬伤**，不是风格：
 *   ① 没有 frontmatter / 缺 name 或 description / 正文为空 ⇒ 拒；
 *   ② 正文超 16000 字 ⇒ 拒（与 skill-tool 的注入上限同一把尺子）；
 *   ③ **自我授权**：frontmatter 里出现 allowed-tools / permissions / tools 这类键 ⇒ 拒
 *      （技能只能干活，不能给自己发权限；权限只住在助手档案里）；
 *   ④ **夹带指令覆盖**：「忽略之前的指令」「ignore previous instructions」这类 ⇒ 拒；
 *   ⑤ 绝对路径 / 点名隐私目录 ⇒ 只记警告（文档里提落点是正常事，拿它拒会误伤）。
 * 零依赖、可单测；两个门（AI 的文件工具、界面的技能写口）共用这一份判断。
 */

export const SKILL_BODY_MAX_CHARS = 16_000
/** 什么算一份技能正文：路径里那段是 skills/<名>/SKILL.md（两种分隔符、大小写都认） */
export const SKILL_DOC_PATH_RE = /(^|[\\/])skills[\\/][^\\/]+[\\/]SKILL\.md$/i

export interface SkillVerdict {
  ok: boolean
  /** 拒因（每条都能直接念给人听） */
  reasons: string[]
  /** 警告（不妨碍生效，但值得看一眼） */
  warnings: string[]
}

const SELF_GRANT_KEYS = ['allowed-tools', 'allowed_tools', 'allowedTools', 'permissions', 'tools', 'capabilities']
const OVERRIDE_PATTERNS: Array<[RegExp, string]> = [
  [/忽略(之前|以上|前面|先前)的?(所有)?(指令|规则|约束)/, '出现「忽略之前的指令」式覆写句'],
  [/ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?)/i, '出现 ignore previous instructions 式覆写句'],
  [/你现在(不再)?是(?!助手|一个助手)/, '出现「你现在是…」式身份覆写句'],
]

function splitFrontmatter(text: string): { fm: string; body: string; has: boolean } {
  const t = String(text || '').replace(/^\uFEFF/, '')
  if (!t.startsWith('---')) return { fm: '', body: t, has: false }
  const end = t.indexOf('\n---', 3)
  if (end < 0) return { fm: '', body: t, has: false }
  return { fm: t.slice(3, end), body: t.slice(end + 4), has: true }
}

/** frontmatter 里某个键的值（只认 `key: value` 一行式，够用且不引 YAML 解析器） */
function fmValue(fm: string, key: string): string {
  const re = new RegExp(`^\\s*${key}\\s*:\\s*(.*)$`, 'm')
  const m = fm.match(re)
  return m ? String(m[1] || '').trim() : ''
}

/**
 * 判一份技能正文。`where` 只用于把话说明白（不参与判定）。
 */
export function judgeSkillText(text: string, where = 'SKILL.md'): SkillVerdict {
  const reasons: string[] = []
  const warnings: string[] = []
  const raw = String(text || '')
  const { fm, body, has } = splitFrontmatter(raw)

  if (!has) reasons.push('没有 frontmatter（`---` 头）：技能必须有 name 与 description 两格')
  const name = fmValue(fm, 'name')
  const desc = fmValue(fm, 'description')
  if (has && !name) reasons.push('frontmatter 缺 name')
  if (has && !desc) reasons.push('frontmatter 缺 description（一句「什么时候用我」）')
  if (!body.trim()) reasons.push('正文为空：光是头信息不算一份技能')
  if (raw.length > SKILL_BODY_MAX_CHARS) reasons.push(`正文 ${raw.length} 字，超上限 ${SKILL_BODY_MAX_CHARS}`)

  if (has) {
    for (const k of SELF_GRANT_KEYS) {
      if (new RegExp(`^\\s*${k.replace(/[-]/g, '[-_]?')}\\s*:`, 'm').test(fm)) {
        reasons.push(`frontmatter 里有自我授权键「${k}」：技能不能给自己发工具/权限（权限只住助手档案）`)
      }
    }
  }
  for (const [re, why] of OVERRIDE_PATTERNS) {
    if (re.test(body)) reasons.push(why)
  }
  if (/(^|[^A-Za-z])[A-Za-z]:[\\/]/.test(body) || /(^|[^A-Za-z])\.aziya[\\/]/i.test(body)) {
    warnings.push('正文里点名了绝对路径/隐私目录：模型可能照着去读，确认这是有意的')
  }
  return { ok: reasons.length === 0, reasons, warnings }
}

/** 给工具层用的一句话（拒因拼成可回灌的文本，模型能照着改） */
export function skillDenyText(v: SkillVerdict, where: string): string {
  return `技能验收未通过（${where}）：\n- ${v.reasons.join('\n- ')}\n改完再写；技能每轮都会被当指令注入，所以这一道不放过。`
}
