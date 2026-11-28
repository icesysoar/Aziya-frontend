/**
 * agent-id.ts — 助手英文名/id 派生的单一真相源（续，纯函数可单测）。
 *
 * 规则（用户 2026-09-20 拍板）：**文件夹 = 英文名 = id，界面 = 中文名**，
 * 建档时起中文名的同时必须有英文名（ASCII）：
 *   - 显示名自带英文段（`夏梓亚Aziya`）→ 自动取 `aziya`；
 *   - 纯中文名 → 无英文名，界面提示用户输入（服务端 400 拒绝），
 *     不再像旧实现那样兜底 `agent-<base36>` 机器码（可读性差、名实脱节）。
 * 冲突追加 -2/-3…；结果恒过 agentDirName 白名单（`/^[A-Za-z0-9_-]{1,64}$/`），
 * 保证 data/agents/<id>/ 目录名可直读。
 */

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** 任意候选串 → slug：小写、非 `[a-z0-9_-]` 段折叠为 `-`、去首尾 `-`、截 64 */
export function slugOf(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '') // 截断后残留尾分隔符再清一次
}

/**
 * 派生助手 id = **英文名 slug**（文件夹名与之恒等）。
 * @param english 英文名（显式输入，或档案里的 englishName / 显示名的 ASCII 段）
 * @param taken 现有全部 id（含大小写原样），冲突时向后加 -2/-3…
 * @returns 合法 slug；**英文名缺失/无 ASCII 段时返回空串** —— 调用方必须据此
 *          要求用户输入，不得再兜底 `agent-<base36>` 机器码（名实脱节的老坑，用户 2026-09-20 明令取消）。
 */
export function deriveAgentId(english: unknown, taken: Iterable<string> = []): string {
  const cand = slugOf(String(english || ''))
  if (!cand || !ID_RE.test(cand)) return ''
  const used = new Set(taken)
  let id = cand
  let n = 2
  while (used.has(id)) {
    id = `${cand.slice(0, 61)}-${n++}`
  }
  return id
}

/** 显示名里的英文名 → slug（`夏梓亚Aziya` → `aziya`）；纯中文名返回空串，不兜底机器码 */
export function englishSlugOf(displayName: unknown): string {
  return slugOf(String(displayName || ''))
}

/** 助手档案上「英文名」的存储位（snake_case 是历史手写数据，camelCase 是新口径） */
const ENGLISH_NAME_KEYS = ['englishName', 'english_name'] as const

/** 档案里**显式写着**的英文名字段原值（未 slug 化）；无字段/空值 → ''（区分「没填」与「填了」） */
export function explicitEnglishNameField(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return ''
  const o = doc as Record<string, unknown>
  for (const k of ENGLISH_NAME_KEYS) {
    const v = String(o[k] ?? '').trim()
    if (v) return v
  }
  return ''
}

/**
 * 从助手档案（agent.json meta / config.agent）读英文名 slug —— 唯一读取口径。
 * 优先级：显式字段 → 显示名里的 ASCII 段。都为空返回 ''（= 该助手没有英文名）。
 * 注意**不**回落 id：星名老 id（athena）不是用户眼里的英文名（见 mock/agent-rename.ts 背景）。
 */
export function englishNameOfAgentDoc(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return ''
  return slugOf(explicitEnglishNameField(doc)) || englishSlugOf((doc as Record<string, unknown>).name)
}
