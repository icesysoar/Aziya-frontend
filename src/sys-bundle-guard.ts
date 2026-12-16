/**
 * 装箱边界闸的唯一判据：主进程 CJS 产物里，`import_meta.url` 只在两种形态下安全。
 * ① 作为参数交给有安全降级的纯函数（repoRootOf）；② 位于 try/catch 就地降级块内。
 * 其余形态在装箱后 import.meta 被 esbuild 变成空对象，读 `.url` 得到 undefined，
 * 顶层直接交给 fileURLToPath 会抛 ERR_INVALID_ARG_TYPE，程序没出窗口就崩（2026-12-15 事故）。
 * 本模块刻意不 import 任何 node 模块 —— 构建脚本与测试共用同一份判据，判据自身不制造新的装箱风险。
 */
export interface UnsafeImportMetaUse {
  /** 产物里的真实行号（从 1 起），构建失败时据此定位 */
  line: number
  /** 该行原文（去首尾空白） */
  text: string
}

const IMPORT_META_URL = /\bimport_meta\w*\.url\b/g
const TRY_OPEN = /\btry\s*\{/
const TRY_CLOSE = /\}\s*(?:catch|finally)/

/**
 * 扫产物文本，列出所有未受保护的 import_meta.url 使用点。
 * 只判定外部行为（产物字节安全不安全），不关心源码用了哪种写法。
 */
export function unsafeImportMetaUses(source: string): UnsafeImportMetaUse[] {
  const lines = String(source || '').split(/\r?\n/)
  const unsafe: UnsafeImportMetaUse[] = []
  const tryDepths: number[] = []
  let depth = 0
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]
    const opens = (text.match(/\{/g) || []).length
    const closes = (text.match(/\}/g) || []).length
    if (TRY_OPEN.test(text)) tryDepths.push(depth + 1)
    depth += opens - closes
    if (TRY_CLOSE.test(text)) tryDepths.pop()
    const guardedByFn = /repoRootOf\s*\([^)]*import_meta\w*\.url/.test(text)
    const guarded = guardedByFn || tryDepths.length > 0
    if (guarded) continue
    IMPORT_META_URL.lastIndex = 0
    if (!IMPORT_META_URL.test(text)) continue
    unsafe.push({ line: i + 1, text: text.trim() })
  }
  return unsafe
}

/** 构建脚本入口：不安全即抛，错误里带产物名与真实行号，便于直接改代码 */
export function assertSafeBundle(source: string, label: string): void {
  const unsafe = unsafeImportMetaUses(source)
  if (!unsafe.length) return
  const detail = unsafe.map((u) => `${label}:${u.line}  ${u.text}`).join('\n  ')
  throw new Error(`装箱边界闸：产物里有未受保护的取路径写法，装到机器上会启动即崩\n  ${detail}`)
}
