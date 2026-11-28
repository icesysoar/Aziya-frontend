/**
 * src/lib/skill-choices.ts — 「技能加载器」那一格下拉的候选来源（浏览器侧，零目录枚举）
 * ============================================================================
 * 为什么住在 lib 而不是节点包里：认这份清单的口子有三处（画布那颗 node-widget-renderers、
 * 蓝图壳 CapabilityPanel、使用态 krea2-replica/Board.vue），而三处都已经共用同一件
 * `ProviderModelSelect`（的方向：一能力一件）。写进任何一个包里，另外两个就得反向 import 它。
 *
 * 候选的真相源 = 应用自己的技能库（`GET /api/skills`，盘上 `<私有根>/skills/<名>/SKILL.md`），
 * **不是**上游 ComfyUI 包里那 9 个示例技能 —— 用户口径从来是「界面里要是我自己的东西」。
 * 首项永远是「自动选择」（上游 `skill_loader.py:8/:209` 那一档）。
 */
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
/** 上游那一档下拉的第一项（`skill_loader.py` 的 `自动选择`）：不固定技能，让模型按任务挑 */
export const SKILL_AUTO = '自动选择'

export interface SkillChoice { id: string; name: string; description: string; body: string }

/** 回包形状 → 候选（判据只在这一处：读执行侧也用它，见 common/skill-source.ts） */
export function skillChoicesFrom(json: unknown): SkillChoice[] {
  const list = Array.isArray(json)
    ? json
    : Array.isArray((json as { skills?: unknown[] } | null)?.skills) ? (json as { skills: unknown[] }).skills : null
  if (!list) return []
  return list
    .map((x) => x as { name?: unknown; description?: unknown; template?: unknown })
    .filter((x) => typeof x.name === 'string' && x.name)
    .map((x) => ({
      id: String(x.name),
      name: String(x.name),
      description: String(x.description || ''),
      // 正文 = 那份 SKILL.md（技能库真相源里唯一的正文体）；下拉只认 id/name，执行侧才读这一格
      body: String(x.template || ''),
    }))
}

/**
 * 拉技能库。读不到 ⇒ 回空数组（那一格退化成可自由输入的名字，由执行侧当场点名报错），
 * 但**不缓存失败** —— 装了新技能刷新就能选到（与 llm-model-choices 同一失效口径）。
 */
let cache: SkillChoice[] | null = null
let inflight: Promise<SkillChoice[]> | null = null

async function fetchSkillChoices(
  opts: { base?: string; token?: string; fetchImpl?: typeof fetch } = {},
): Promise<SkillChoice[]> {
  if (cache) return cache
  if (inflight) return inflight
  inflight = (async () => {
    const cfg = buildConnectionConfig()
    const base = String(opts.base || cfg.httpBase || '').replace(/\/+$/, '')
    if (!base) return []
    const token = opts.token ?? (cfg as { token?: string }).token ?? ''
    const qs = token ? `?token=${encodeURIComponent(token)}` : ''
    try {
      const call = opts.fetchImpl || fetch
      const res = await call(`${base}/api/skills${qs}`)
      if (!res.ok) return []
      return skillChoicesFrom(await res.json())
    } catch {
      return []
    }
  })()
  const out = await inflight
  inflight = null
  if (out.length) cache = out
  return out
}

/**
 * 下拉的候选（首项永远是「自动选择」）。
 * 为什么这一格要由**候选来源**加、而不是让契约的 `opts` 顶着：认 `data_source` 的那三处画布口子
 * 一旦拿到实时候选就**不再看**契约里那几个字面量（ProviderModelSelect 的 usesExternal 判据），
 * 于是「自动选择」只写进契约 = 屏上选不到它，而它是执行侧唯一的缺省档。
 */
export async function skillOptions(
  opts: { base?: string; token?: string; fetchImpl?: typeof fetch } = {},
): Promise<SkillChoice[]> {
  const list = await fetchSkillChoices(opts)
  return [{ id: SKILL_AUTO, name: `${SKILL_AUTO}（按任务匹配）`, description: '', body: '' }, ...list]
}

/** 测试用：清掉这一会话的缓存（换库/换数据根时要重新拉） */
export function resetSkillChoicesCache(): void { cache = null; inflight = null }
