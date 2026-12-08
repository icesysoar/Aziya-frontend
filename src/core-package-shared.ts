// 包共享总线（2026-12-06 壳补 #2）：跨板通信的唯一合法口，替代各包自带的 window.__KB_SHARED__
// 作用域按工作流页键分桶 —— 换页/关图即换桶，旧桶在开新桶那一刻整体销毁（壳负责，包不用管清理）；
// on(fn) 返回退订函数；set 时先改值再广播（订阅者读到的是已写入的新值）
type Listener = (value: unknown, key: string) => void
interface SharedScope {
  data: Map<string, unknown>
  listeners: Map<string, Set<Listener>>
}
let _pageProvider: (() => string | null) | null = null
export function setSharedPageKeyProvider(fn: (() => string | null) | null | undefined): void { _pageProvider = typeof fn === 'function' ? fn : null }
const scopes = new Map<string, SharedScope>()
function currentKey(): string { try { return (_pageProvider && _pageProvider()) || 'default' } catch { return 'default' } }
function scopeOf(): SharedScope {
  const key = currentKey()
  // 销毁旧桶：只剩当前页的桶（换页后旧页的板已卸载，留在内存里的数据没人读 = 泄漏）
  if (scopes.size > 1) for (const k of [...scopes.keys()]) if (k !== key) scopes.delete(k)
  let s = scopes.get(key)
  if (!s) { s = { data: new Map(), listeners: new Map() }; scopes.set(key, s) }
  return s
}
export interface PackageShared {
  get: (key: string) => unknown
  set: (key: string, value: unknown) => void
  on: (key: string, fn: Listener) => () => void
}
export function createPackageShared(): PackageShared {
  return {
    get(key) { return scopeOf().data.get(String(key || '')) },
    set(key, value) {
      const s = scopeOf()
      s.data.set(String(key || ''), value)
      for (const fn of (s.listeners.get(String(key || '')) || [])) { try { fn(value, String(key || '')) } catch { /* 订阅者自己抛错不拖垮广播 */ } }
    },
    on(key, fn) {
      const k = String(key || '')
      const s = scopeOf()
      let set = s.listeners.get(k)
      if (!set) { set = new Set(); s.listeners.set(k, set) }
      set.add(fn)
      return () => { set!.delete(fn) }
    },
  }
}
/** 页面销毁时由壳调用（画布卸载/切换工作流）：立刻丢掉当前页之外的所有桶 */
export function pruneSharedScopes(): void {
  const key = currentKey()
  for (const k of [...scopes.keys()]) if (k !== key) scopes.delete(k)
}
