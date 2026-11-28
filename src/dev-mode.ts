/**
 * dev-mode.ts — 「现在是不是开发档」与「这一扇窗启动过没有」两格口径（2026-10-30）
 * ============================================================================
 * 为什么单独立一叶：这两格被**三个地方**读（启动画面、索引页的内联脚本、
 * 工作流快照的复原），各写一遍就是三份真相源 —— 而它们错的方式都很隐蔽：
 * 开发态判据写错 ⇒ 生产档开始恢复未保存改动（用户没要求过的事）；
 * 暖启动键名写错 ⇒ 整页 reload 照旧重播品牌开场（没人知道为什么没生效）。
 */
/**
 * 两条口径：
 *   ① **开发档**：真值源在主进程（`IS_DEV`，见 src/electron/main/main.ts），
 *      它经 preload 递成 `__ICESY_CONFIG__.dev` ⇒ 渲染层只读那一枚，不自己猜。
 *   ② **暖启动键**：真值源在 index.html 的 `<meta name="oa-boot-warm-key">` ——
 *      内联脚本（首帧前）与启动画面（模块加载后）都从 DOM 读它，
 *      **不在 TS 里再抄一份字面量**（抄了就是第二份真相源）。
 * ============================================================================
 */

/** 开发档判据 —— 真值源在主进程，渲染层只读 preload 递过来的那一枚 */
export function isDevRuntime(): boolean {
  if (typeof window === 'undefined') return false
  const cfg = (window as unknown as { __ICESY_CONFIG__?: { dev?: boolean } }).__ICESY_CONFIG__
  return cfg?.dev === true
}

/** 暖启动键在 index.html 里那张 meta 的 name */
export const WARM_KEY_META = 'oa-boot-warm-key'

/**
 * 暖启动键 —— 从 index.html 的 meta 读（那一格是唯一真相源）。
 * 读不到（纯浏览器 / 单测 / meta 被删）⇒ 空串 ⇒ 一律按「没有暖启动」处理。
 */
function warmStartKey(): string {
  if (typeof document === 'undefined') return ''
  const meta = document.querySelector(`meta[name="${WARM_KEY_META}"]`)
  const key = meta?.getAttribute('content') || ''
  return key.trim()
}

/** 这一扇窗是不是「已经启动过一次」⇒ 整页 reload 不该重播品牌开场 */
export function isWarmStarted(): boolean {
  if (!isDevRuntime()) return false
  const key = warmStartKey()
  if (!key) return false
  try { return sessionStorage.getItem(key) === '1' } catch { return false }
}

/** 记住「这一窗启动过了」（下一次整页 reload 就不重播品牌开场） */
export function markWarmStarted(): void {
  if (!isDevRuntime()) return
  const key = warmStartKey()
  if (!key) return
  try { sessionStorage.setItem(key, '1') } catch { /* 隐私模式：无妨 */ }
}
