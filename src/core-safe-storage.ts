/**
 * safe-storage.ts — localStorage 安全读写的唯一实现（治理轮 R159 · 消一项重复）
 * ============================================================================
 * 病根：workflow-engine/wf-tabs.ts 与 wf-catalog.ts 曾各抄一份逐字相同的 lsGet/lsSet
 * （连注释都一致），lsDel 只在前者 —— 三态容错（Node/SSR 无存储环境、隐私模式写抛错、
 * 防抖窗口内存储被撤）散在两处 ⇒ 改一处另一处不改，同一份迁移口粮会在两个域读出两种行为。
 * 现收成 lib 公共包一份，两个域只 import（删旧 + 加合规，不留转发壳、不留屏蔽开关）。
 *
 * 语义逐字照旧，不新增行为：
 * · lsGet：无 localStorage 或读抛错 → null；
 * · lsSet / lsDel：无 localStorage 或写/删抛错 → 静默（隐私模式：内存内生效即可，
 *   调用方各自持有内存态），不抛、不落盘、不重试。
 * 不解析 JSON、不落默认值、不做跨窗同步、不做防抖 —— 那些是各域自己的语义，不并进来
 * （并了就是改功能；「语义不同者留原地」由 safe-storage-single.test.ts 钉住）。
 *
 * ⚠️ 调用方进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）⇒ import 必须带 .ts 扩展。
 */
export function lsGet(key: string): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key) } catch { return null }
}
export function lsSet(key: string, value: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value) } catch { /* 隐私模式：内存内生效即可 */ }
}
export function lsDel(key: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key) } catch { /* 隐私模式：内存内生效即可 */ }
}
