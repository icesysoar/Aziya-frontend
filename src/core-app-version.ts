// ─── 关于页版本号格式（2026-10-16）────────────────────────────────────────
// 形态 = V + 0.${提交次数}：提交 N 次 → V0.N —— 版本迭代号按 git 提交次数命名
// （用户口径「V4194 前面加个点，也就是 0.4194 的版本」）。
// 单一真相源 = vite.config.ts 构建时注入的 __APP_COMMITS__（git rev-list --count HEAD）；
// 本文件只做「数字 → 展示串」格式化，不自己数提交（§0：不许有第二条真相源）。
// 输入含字符串/非有限值/负数时回落 '0.0' —— 构建环境无 git 时 __APP_COMMITS__ 为 0，
// 不抛异常、不阻断渲染。0 提交按 '0.0' 展示，不留空串。
export function formatAppVersion(commits: number | string): string {
  const n = Math.floor(Number(commits))
  if (!Number.isFinite(n) || n < 0) return '0.0'
  return '0.' + n
}
