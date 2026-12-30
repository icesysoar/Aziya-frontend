// 外观 DIY 控制台：页面级区域注册表 + 作用域解析。
// 纯模块：零求值期副作用、零 import（不碰壳 UI / 板实现），只持一份内存登记表。
//
// - registerAppearancePage(pageId)：幂等登记一个页面，返回注销函数（重复注销安全）。
// - listAppearancePages()：只读快照（新数组 + 冻结条目，改快照不回写注册表）。
// - resolveAppearanceScope(pageIdOrBlock)：把页面 id / 板块名解析成编译入口名；
//   已登记的页面返回其 pageId；否则回落原板块名（sessionList/conversation/composer/context），
//   保证未登记场景的旧行为零变化。

/** 编译入口回落名：与原 data-h6-block-appearance 板块名一一对应 */
export const APPEARANCE_FALLBACK_SCOPES = Object.freeze(['sessionList', 'conversation', 'composer', 'context'])

export interface AppearancePageEntry {
  /** 页面 id（登记键，也是解析后的编译入口名） */
  pageId: string
  /** 可选展示名；缺省与 pageId 相同 */
  label: string
}

/** 模块内登记表：页面 id -> 条目。只有 register/unregister 触碰它，读侧一律出副本。 */
const registry = new Map<string, AppearancePageEntry>()

/**
 * 登记一个外观页面（幂等：重复登记同一 pageId 覆盖 label，不重复计数）。
 * 返回注销函数；注销只在自己仍是当前登记条目时生效（重复调用安全）。
 */
export function registerAppearancePage(pageId: string, opts?: { label?: string }): () => void {
  const id = typeof pageId === 'string' ? pageId.trim() : ''
  if (!id) return () => {}
  const label = typeof opts?.label === 'string' && opts.label.trim() ? opts.label.trim() : id
  // 令牌 = 本次登记写下的条目对象：注销只删「盘上还是我这一笔」的条目，
  // 旧闭包不会误删后来者重新登记的同 id 条目。
  const token = { pageId: id, label }
  registry.set(id, token)
  let done = false
  return () => {
    if (done) return
    done = true
    if (registry.get(id) === token) registry.delete(id)
  }
}

/** 只读快照：新数组、条目冻结；改动返回值不影响注册表。 */
export function listAppearancePages(): readonly AppearancePageEntry[] {
  return Array.from(registry.values(), (entry) => Object.freeze({ ...entry }))
}

/**
 * 解析编译入口名：已登记的页面/板块返回其 pageId；
 * 未登记时回落原板块名（sessionList/conversation/composer/context），旧行为零变化。
 */
export function resolveAppearanceScope(pageIdOrBlock: string): string {
  const key = typeof pageIdOrBlock === 'string' ? pageIdOrBlock.trim() : ''
  if (registry.has(key)) return key
  return key
}