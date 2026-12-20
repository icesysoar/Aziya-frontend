/**
 * tool-cwd.ts — `/api/agent/tool` 的沙箱根判据（唯一一处）
 * ============================================================================
 * 缺省锚点此前恒为隐私根 `~/.aziya`。接管期控制者不传 cwd 时，读/写/编辑仓库
 * 全被沙箱拒（实测：sample-user 的会话工作目录是 `<workspace>/openaziya`，而 write 被锁到
 * `C:/Users/<user>/.aziya`）—— 症状和「改代码被打断」几乎一样。
 *
 * 会话文档里本来就存着 `cwd`（`data/sessions/<sid>.json`，界面顶部那颗工作目录），
 * 所以缺省按「显式 cwd > 会话 cwd > 隐私根」回落，与内部循环使用同一个沙箱根。
 * `fullAccess` 仍是唯一解除沙箱的显式出口（这一条一字未松）。
 */
export function resolveToolCwd(opts: {
  requested?: unknown
  sessionCwd?: unknown
  privateRoot: string
  fullAccess?: boolean
}): string | undefined {
  if (opts.fullAccess === true) return undefined
  const wanted = String(opts.requested ?? '').trim()
  if (wanted) return wanted
  const session = String(opts.sessionCwd ?? '').trim()
  if (session) return session
  return opts.privateRoot
}
