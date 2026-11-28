/**
 * migrate-user-home.ts —— 「我的」那一格迁进 `agents/me/`（，只补不搬）。
 * 真人这一格从 `<隐私根>/user-profile.json` + `<隐私根>/media/user/` 收成与助手同构的一格：
 * `<隐私根>/agents/me/profile.json` + 同目录的头像。三条边界：
 * ① 目标已有 `profile.json` ⇒ 整步跳过（不覆盖用户在新格裡已经写下的那份）；
 * ② 源文件一个都不删（宪法 §1.4：删掉它 = 它的一切随之消失，换格子不是删）；
 * ③ 读不到 / 坏 JSON ⇒ 出声并跳过，不拿"读失败"冒充"没有数据"。
 * `yuan` 存的是**根相对 URL**，所以改写是必须的一步（`/media/user/x` → `/media/agents/me/x`）：
 * 不改写 = 文件搬了而界面找不到，头像凭空消失。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  CAPSULES_FILE, CAPSULE_ROUTING_FILE, EXPERIENCE_BANK_FILE, GENE_CANDIDATES_FILE, GENE_STATS_FILE,
  GLOBAL_GENES_FILE, MEMORY_STATE_ROOT, PRIVATE_MEDIA_ROOT, PRIVATE_ROOT, USER_HOME,
  USER_HOME_SLUG, USER_MEMORY_FILE, USER_PROFILE_FILE,
} from './core-runtime-data.ts'
/**
 * ：记忆与经验基因那一族也收进 `agents/me/`（新落点 = 各常量本身，老落点在这里逐条点名）。
 * 老落点写在这里而不是从常量反推 —— 常量已经指向新家了，反推推不出"从哪儿搬来"。
 */
const FAMILY: Array<[string, string]> = [
  [path.join(PRIVATE_ROOT, 'user-memory.json'), USER_MEMORY_FILE],
  [path.join(PRIVATE_ROOT, 'wiki', 'experience', 'genes.jsonl'), GLOBAL_GENES_FILE],
  [path.join(MEMORY_STATE_ROOT, 'experience-bank.jsonl'), EXPERIENCE_BANK_FILE],
  [path.join(MEMORY_STATE_ROOT, 'gene-candidates.jsonl'), GENE_CANDIDATES_FILE],
  [path.join(MEMORY_STATE_ROOT, 'gene-stats.jsonl'), GENE_STATS_FILE],
  [path.join(MEMORY_STATE_ROOT, 'capsules.jsonl'), CAPSULES_FILE],
  [path.join(MEMORY_STATE_ROOT, 'capsule-routing.jsonl'), CAPSULE_ROUTING_FILE],
]

export interface UserHomeMigration {
  /** 真的铺了那份 profile（false = 没源、或目标已有、或源读坏了） */
  profile: boolean
  /** 复制进 `agents/me/` 的头像文件名 */
  avatars: string[]
  /** ：收进 `agents/me/{memory,experience}/` 的记忆与经验件文件名 */
  moved: string[]
  /** 一句话原因：整步跳过时说什么（`none` = 老落点本来就没有东西） */
  note: string
}

/** 老 URL（`/media/user/<f>`）→ 新 URL（`/media/agents/me/<f>`）；不是那个形状就原样带回。 */
function rewriteUserAvatarUrl(v: unknown): string {
  const s = String(v ?? '')
  if (!s.startsWith('/media/user/')) return s
  return `/media/agents/${USER_HOME_SLUG}/${path.posix.basename(s)}`
}

export function migrateUserHome(): UserHomeMigration {
  const out: UserHomeMigration = { profile: false, avatars: [], moved: [], note: 'none' }
  // ① 记忆与经验那一族（）：逐件**只补不搬** —— 目标已有就是幂等，不写第二份也不报错。
  for (const [from, to] of FAMILY) {
    if (!fs.existsSync(from) || fs.existsSync(to)) continue
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.copyFileSync(from, to)
      out.moved.push(path.basename(to))
    } catch (e) { console.warn(`[migrate-user-home] ${path.basename(to)} 没收进来：${(e as Error).message}`) }
  }
  const legacyProfile = path.join(PRIVATE_ROOT, 'user-profile.json')
  const legacyMedia = path.join(PRIVATE_MEDIA_ROOT, 'user')
  const hasProfile = fs.existsSync(legacyProfile)
  let hasMedia = false
  try { hasMedia = fs.existsSync(legacyMedia) && fs.readdirSync(legacyMedia).length > 0 } catch { /* 读不到就当没有 */ }
  if (!hasProfile && !hasMedia) return out

  fs.mkdirSync(USER_HOME, { recursive: true })
  if (hasMedia) {
    for (const f of fs.readdirSync(legacyMedia)) {
      if (f.startsWith('.')) continue
      const dst = path.join(USER_HOME, f)
      if (fs.existsSync(dst)) continue // 只补少的
      try {
        fs.copyFileSync(path.join(legacyMedia, f), dst)
        out.avatars.push(f)
      } catch (e) { console.warn(`[migrate-user-home] 头像 ${f} 没复制过来：${(e as Error).message}`) }
    }
  }
  if (!hasProfile) { out.note = '只有头像，没有 profile'; return out }
  if (fs.existsSync(USER_PROFILE_FILE)) {
    out.note = `目标已有 profile.json ⇒ 那份老的原样留着没动`
    return out
  }
  let doc: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyProfile, 'utf-8').replace(/^\uFEFF/, ''))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) doc = parsed as Record<string, unknown>
    else out.note = '老 profile 不是对象 ⇒ 不猜'
  } catch (e) { out.note = `老 profile 读不出 ⇒ ${(e as Error).message}` }
  if (!doc) return out
  const next = { name: doc.name || '', content: doc.content || '', yuan: rewriteUserAvatarUrl(doc.yuan) }
  try {
    fs.writeFileSync(USER_PROFILE_FILE, JSON.stringify(next, null, 2))
    out.profile = true
    if (out.note === 'none') out.note = `已复制进 agents/${USER_HOME_SLUG}/`
  } catch (e) { out.note = `写新 profile 失败：${(e as Error).message}` }
  return out
}
