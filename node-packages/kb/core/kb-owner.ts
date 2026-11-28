/**
 * lib/kb-owner.ts — 「这篇档是谁的」的唯一判据（用户 2026-10-05 裁定）
 * ============================================================================
 * 原话：「那些助手的知识库不要放在他们自己的文件夹内，而是放到统一的知识库里，用标签来区分是谁的」。
 *
 * 这一处同时解决本仓数过两次的老病（那条账）：归属曾经有**两个来源** —— 文件里的
 * `owner:` 一行与它所在的目录，`scanDir` 按目录覆盖 frontmatter，于是「盘上说她是 astralon、
 * 内存说她是 wq-apprentice」。当时的处置是「目录为权威 + 对账口」；这次按他的新裁定
 * 反过来：**标签是权威**，目录只作为「还没迁移的旧档」的兜底读数。
 * 为什么仍然成立「一处定义」：owner 这个字段在内存里继续存在（列表/图谱/共享/机器面全按它过滤），
 * 但它**不再是盘上的真相**，而是从标签派生出来的读数 —— 派生只在本文件这一处。
 *
 * 标签走 `agent:<助手id>` 这个带前缀的形状，与本仓已有的键约定同源（记忆格 `agent:<id>` 见
 * mock/memory-file-store.ts，档案改名时一并重写见 mock/agent-rename.ts 的 FM_OWNER_KEYS）。
 * 刻意不复用裸 `tags: [astralon]`：那会和人手写的主题标签撞车（谁都能建一个叫 astralon 的标签，
 * 而它不该有归属含义）。
 *
 * 纯函数、零 I/O、浏览器安全 —— 阅读器的属性表也要读它（屏上显示的「谁的」必须与后端算的是
 * 同一句话，§0 硬规则 2）。
 */

/** 全局库的归属值（与旧 `owner: global` 逐字同，避免下游过滤器改口径） */
export const GLOBAL_OWNER = 'global'

/** 归属标签的前缀。`agent:astralon` ⇒ 这篇是 astralon 的。 */
const OWNER_TAG_PREFIX = 'agent:'

/** 助手 id 的形状：与 mock/knowledge-store.ts 的 kbDocDir 那份目录名白名单同源，
 *  也覆盖 `agent-rename.ts` 允许的名字。带前缀的标签里出现路径分隔符就是穿越，一律不认。 */
const OWNER_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.\-]{0,63}$/

/** 归属 → 标签（global / 空 ⇒ 不打标签，统一库里没归属就是全局的） */
export function ownerTagOf(owner: unknown): string {
  const o = typeof owner === 'string' ? owner.trim() : ''
  if (!o || o === GLOBAL_OWNER) return ''
  if (!OWNER_ID_RE.test(o)) return ''
  return OWNER_TAG_PREFIX + o
}

/** 是归属标签吗（任何 `agent:` 开头的都算，包括 id 写错的 —— 写错的要能被报出来，不能被当普通标签） */
export function isOwnerTag(tag: unknown): boolean {
  return typeof tag === 'string' && tag.startsWith(OWNER_TAG_PREFIX)
}

/** 从一个标签取出助手 id；`agent:` 后面为空 ⇒ null（这是"写了个空归属标签"，不是全局） */
export function ownerIdFromTag(tag: unknown): string | null {
  if (!isOwnerTag(tag)) return null
  const id = String(tag).slice(OWNER_TAG_PREFIX.length).trim()
  return id || null
}

/**
 * 标签集合 → 归属读数。三种结果各有说法：
 *  · 恰好一个合法 `agent:<id>` ⇒ 那位所有；
 *  · 一个都没有 ⇒ 全局（含「只有非法归属标签」那种 —— 非法的交给 conflict 说，不静默当普通标签）；
 *  · 两个及以上 ⇒ **冲突**：owner 落全局（不让一篇档从所有视图里消失）但把名单交回调用方点名。
 *    刻意不"取第一个"：那等于替用户挑一位助手当她的知识底座，而这一格的表现是「另一个人的私档
 *    悄悄变成了全局的」。冲突会出现在 scanKbOwnership 的账上并被界面说出来。
 */
export function ownerOfTags(tags: unknown): { owner: string; conflict: string[]; illegal: string[] } {
  const list = Array.isArray(tags) ? tags : []
  const owners: string[] = []
  const illegal: string[] = []
  for (const t of list) {
    if (!isOwnerTag(t)) continue
    const id = ownerIdFromTag(t)
    if (!id || !OWNER_ID_RE.test(id)) { illegal.push(String(t)); continue }
    if (!owners.includes(id)) owners.push(id)
  }
  if (owners.length > 1) return { owner: GLOBAL_OWNER, conflict: owners, illegal }
  if (owners.length === 1) return { owner: owners[0], conflict: [], illegal }
  return { owner: GLOBAL_OWNER, conflict: [], illegal }
}

/**
 * 写侧唯一的打标签入口：把归属写进标签集合，并**去掉其它归属标签**（一实体一位置 ——
 * 留着旧的那枚就是"一篇档两个主人"）。owner 为 global / 空 ⇒ 只留普通标签，不打归属标签。
 * 顺序：普通标签原样在前，归属标签追加在后（人手写的标签顺序是他们自己的账，我们不重排）。
 */
export function setOwnerTag(tags: unknown, owner: unknown): string[] {
  const keep = (Array.isArray(tags) ? tags : []).map((t) => String(t)).filter((t) => !isOwnerTag(t))
  const tag = ownerTagOf(owner)
  if (!tag) return keep
  if (!keep.includes(tag)) keep.push(tag)
  return keep
}

/** 从标签集合里摘掉所有归属标签（promote 到全局 = 归属标签没了，而不是再写一个 owner: global） */
export function stripOwnerTags(tags: unknown): string[] {
  return setOwnerTag(tags, null)
}

/** 界面上的说法：谁的库。一处出文案，别处不各拼一份「agent:」字样。 */
