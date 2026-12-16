export interface LauncherStatus {
  ready: boolean
  automationReady: boolean
  app: string | null
  pid: number | null
}

/** 解析启动器 `status` 输出的结构化 JSON；坏输出一律当"探不到"，不猜。 */
export function parseLauncherStatus(raw: string | null | undefined): LauncherStatus | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    if (!o || typeof o !== 'object') return null
    return {
      ready: o.ready === true,
      automationReady: o.automationReady === true,
      app: typeof o.app === 'string' ? o.app : null,
      pid: typeof o.pid === 'number' ? o.pid : null,
    }
  } catch { return null }
}

export type RestartPhase = 'before-stop' | 'after-stop'
export type RestartAction = 'stop' | 'wait' | 'start' | 'give-up'

/** stop→probe→start 握手判据：用探测结果决定下一步，不用固定秒数。纯函数、假时钟可测。 */
export function decideRestartAction(
  status: LauncherStatus | null,
  phase: RestartPhase,
  elapsedMs: number,
  deadlineMs: number,
): RestartAction {
  if (phase === 'before-stop') {
    // 探测到壳在跑（含后端仍响应）⇒ 必须先停后端，否则启动器 ready 短路不拉新实例
    if (status?.ready) return 'stop'
    // 探不到 / 明确已停 ⇒ 直接拉起，不做无意义的停
    return 'start'
  }
  // after-stop：按端口/桥是否在来判定，取代"杀完等 2.5 秒"魔数
  if (elapsedMs >= deadlineMs) return 'give-up'
  if (status?.ready || status?.automationReady) return 'wait'
  return 'start'
}

/** 自动化回报判据：主进程没真成功就不报 ok:true。 */
export function restartReportOf(res: { ok: boolean; installed: boolean } | null | undefined): {
  ok: boolean
  restarting: boolean
  installed?: boolean
  error?: string
} {
  if (!res?.ok) return { ok: false, restarting: false, error: '壳重启未被主进程受理（可能非 Electron 环境或重启失败）' }
  return { ok: true, restarting: true, installed: !!res.installed }
}
