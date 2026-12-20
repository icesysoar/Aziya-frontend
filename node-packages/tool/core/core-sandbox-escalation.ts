/**
 * sandbox-escalation.ts — 工具级沙箱升级的判据（对齐 DSH `fs-escalation-approved` / `fs-same-mode`）
 * ============================================================================
 * DSH 的实体（只读快照实读，2026-11-16）：write 工具可带 `sandbox_permissions: danger-full-access`
 * + 一句 `justification`；**会话已经是同一档 ⇒ 直接执行不问**（fs-same-mode），
 * **要更高档 ⇒ 经审批口问一次，批准后执行**（fs-escalation-approved）。
 *
 * 我们这边的实情：内核没有「会话沙箱模式」那条轴（审批策略只有 ask / never），
 * 真正的越界闸在文件执行器里（不在工作区根内就拒）。所以这一片**不新造一条模式轴**，
 * 只做三档判定，把「声明的权限」与「执行器真正会拦的那条界」对上：
 *   · 目标在区内            ⇒ allow（声明与否都不改变行为）
 *   · 目标越界 + 同档/更低档 ⇒ same-mode（directly 放行；ACP 的 fs-same-mode 就是这一格）
 *   · 目标越界 + 要更高档    ⇒ ask（必须带 justification；批准后这一次放行）
 *   · 目标越界 + 没声明      ⇒ deny（沿用执行器原来的沙箱拒绝，一字不改）
 * 会话档从哪来：宿主显式给 `sandboxMode`；没给就按工具权限推（不许写 ⇒ read-only，否则
 * workspace-write）。**不按 provider/model 特判**（与 context-window 同一条纪律）。
 */

export const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const
export type SandboxMode = (typeof SANDBOX_MODES)[number]

export function isSandboxMode(v: unknown): v is SandboxMode {
  return typeof v === 'string' && (SANDBOX_MODES as readonly string[]).includes(v)
}

/** 档位高低：read-only < workspace-write < danger-full-access */
export function sandboxModeRank(m: SandboxMode): number {
  return m === 'danger-full-access' ? 2 : m === 'workspace-write' ? 1 : 0
}

export interface SandboxRequest {
  /** 模型声明的目标档；null = 没声明（存量行为） */
  mode: SandboxMode | null
  /** 一句话理由（截断 500 字符；越界升档时必填） */
  justification: string
  /** 声明本身不合法时的说明（判据不在这里抛，交给调用方转成模型的可见错误） */
  error?: string
}

export const MODES_HINT = SANDBOX_MODES.join(' / ')

/** 从工具入参里读声明（纯函数；不合法就带 error，不静默降级成"没声明"） */
export function parseSandboxRequest(args: Record<string, unknown> | null | undefined): SandboxRequest {
  const raw = args?.sandbox_permissions
  const justification = String(args?.justification ?? '').trim().slice(0, 500)
  if (raw === undefined || raw === null || raw === '') return { mode: null, justification }
  if (!isSandboxMode(raw)) {
    return { mode: null, justification, error: `sandbox_permissions 只能是 ${MODES_HINT}（实读 ${String(raw).slice(0, 40)}）` }
  }
  // 只有「全盘」这一档在声明层面就强制理由（DSH 快照同款：danger-full-access 必须带 justification）；
  // read-only / workspace-write 是收紧或常规档，不强制 —— 它们真要升档时由 decideSandbox 那层再判。
  if (raw === 'danger-full-access' && !justification) {
    return { mode: raw, justification: '', error: '请求 danger-full-access 时必须给 justification（一句话说清为什么）' }
  }
  return { mode: raw, justification }
}

export type SandboxDecision =
  | { action: 'allow' }
  | { action: 'same-mode' }
  | { action: 'ask' }
  | { action: 'deny'; reason: 'declaration-invalid' | 'outside-without-declaration' | 'justification-required' }

/**
 * 三档判定。`outside` = 这次调用的目标确实越出工作区根（由调用方用真路径算出来，
 * 不允许拿工具名猜）。
 */
export function decideSandbox(req: SandboxRequest, sessionMode: SandboxMode, outside: boolean): SandboxDecision {
  if (req.error) return { action: 'deny', reason: 'declaration-invalid' }
  if (!outside) return { action: 'allow' }
  if (!req.mode) return { action: 'deny', reason: 'outside-without-declaration' }
  if (sandboxModeRank(req.mode) <= sandboxModeRank(sessionMode)) return { action: 'same-mode' }
  if (!req.justification) return { action: 'deny', reason: 'justification-required' }
  return { action: 'ask' }
}

/** 会话档：宿主显式给的优先；否则按工具权限推（不许写 = read-only，其余 = workspace-write） */
export function sessionSandboxMode(explicit: unknown, perms: { allowTools?: boolean } | undefined): SandboxMode {
  if (isSandboxMode(explicit)) return explicit
  if (perms && perms.allowTools === false) return 'read-only'
  return 'workspace-write'
}
