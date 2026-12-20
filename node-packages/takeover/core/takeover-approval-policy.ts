/**
 * approval-policy.ts —— 「一直允许」的**持久账**（本机偏好，一处定义）
 * ============================================================================
 * 用户 2026-10-27：「我开了一直运行，下次还是要点」。
 * 根因是账只存在 `agent-loop.ts` 的模块级 `Set` 里：页面一刷新/应用一重启就忘，
 * 而且键是「助手 id + 工具名」，换一位助手（或某个路径没带 agentId）也对不上。
 *
 * 现在的口径：
 *  · **按工具名记**。用户点的是「这类动作以后别再问我」，不是「这一位助手」；
 *    助手 id 仍写进规则里供审计，但不参与匹配（它可能是空的/变的）。
 *  · **本机持久**（localStorage；Node 侧用内存退化，不炸）。没有 localStorage
 *    的环境只在本进程内有效 —— 退化的那一档不冒充“已经持久了”。
 *  · **可撤销**：审批卡选择后出现一条提示条（撤销），撤销立即从这份账里删掉。
 *
 * 与 `approval.ts` 的分工：那一份是纯判据（零 I/O、零 DOM）；这一份是它的持久化侧车。
 */

export const APPROVAL_ALWAYS_STORAGE_KEY = 'aziya:approval:always-allow'
const MAX_RULES = 200

export interface AlwaysAllowRule {
  /** 工具名（匹配键；一项工具只留一条） */
  tool: string
  /** 记下时的助手 id（只作审计线索，不参与匹配） */
  agentId?: string
  /** 记下时刻（epoch ms） */
  at: number
}

/** 没有 localStorage 时的进程内退化账（Node / 测试 / 极窄环境） */
let memory: AlwaysAllowRule[] = []

function cleanTool(tool: unknown): string {
  return String(tool ?? '').trim().slice(0, 160)
}

function normalizeRule(v: unknown): AlwaysAllowRule | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const tool = cleanTool(r.tool)
  if (!tool) return null
  const at = Number(r.at)
  const agentId = typeof r.agentId === 'string' && r.agentId ? r.agentId.slice(0, 160) : undefined
  return { tool, ...(agentId ? { agentId } : {}), at: Number.isFinite(at) && at > 0 ? at : Date.now() }
}

/** 读持久账；没有可用存储 / 读坏 ⇒ null（调用方退到 memory，别把读失败说成空账） */
function readStored(): AlwaysAllowRule[] | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(APPROVAL_ALWAYS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: AlwaysAllowRule[] = []
    for (const item of parsed) {
      const rule = normalizeRule(item)
      if (rule && !out.some((x) => x.tool === rule.tool)) out.push(rule)
    }
    return out.slice(0, MAX_RULES)
  } catch {
    return null
  }
}

function write(rules: AlwaysAllowRule[]): void {
  const next = rules.slice(0, MAX_RULES)
  memory = next
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(APPROVAL_ALWAYS_STORAGE_KEY, JSON.stringify(next)) } catch { /* 配额满：内存这档仍然有效 */ }
}

/** 当前账（持久账不可读时用进程内那一份） */
export function listAlwaysAllowRules(): AlwaysAllowRule[] {
  const stored = readStored()
  return (stored ?? memory).map((r) => ({ ...r }))
}

/** 这件工具是否已被「一直允许」 */
export function isToolAlwaysAllowed(tool: unknown): boolean {
  const name = cleanTool(tool)
  if (!name) return false
  return listAlwaysAllowRules().some((r) => r.tool === name)
}

/** 记住一件工具（同一工具只留一条；重复点只更新时间） */
export function rememberToolAlwaysAllowed(tool: unknown, agentId?: unknown): void {
  const name = cleanTool(tool)
  if (!name) return
  const aid = cleanTool(agentId)
  const rules = listAlwaysAllowRules().filter((r) => r.tool !== name)
  rules.unshift({ tool: name, ...(aid ? { agentId: aid } : {}), at: Date.now() })
  write(rules)
}

/** 撤销一件工具（立即恢复询问） */
export function forgetToolAlwaysAllowed(tool: unknown): void {
  const name = cleanTool(tool)
  if (!name) return
  write(listAlwaysAllowRules().filter((r) => r.tool !== name))
}

/** 清空（测试与“恢复所有询问”用） */
export function clearAlwaysAllowRules(): void {
  write([])
}

/* ─── 会话内「总是允许」（2026-11-08：权限卡作用范围 仅这一次 / 本会话 / 本机）────────
   只活在本进程的一段 sessionId 下，**不落盘**：换会话/刷新即忘，与「本机」那本持久账分开。
   键仍是工具名（与持久账同口径：用户放行的是这类动作，不是某位助手）。 */
const sessionRules = new Map<string, Set<string>>()

export function isToolSessionAllowed(sessionId: unknown, tool: unknown): boolean {
  const sid = String(sessionId ?? '').trim()
  const name = cleanTool(tool)
  if (!sid || !name) return false
  return sessionRules.get(sid)?.has(name) === true
}

export function rememberToolSessionAllowed(sessionId: unknown, tool: unknown): void {
  const sid = String(sessionId ?? '').trim()
  const name = cleanTool(tool)
  if (!sid || !name) return
  const set = sessionRules.get(sid) || new Set<string>()
  set.add(name)
  sessionRules.set(sid, set)
}

export function forgetToolSessionAllowed(sessionId: unknown, tool: unknown): void {
  const sid = String(sessionId ?? '').trim()
  const name = cleanTool(tool)
  if (!sid || !name) return
  sessionRules.get(sid)?.delete(name)
}

export function clearToolSessionAllowed(sessionId?: unknown): void {
  const sid = String(sessionId ?? '').trim()
  if (sid) sessionRules.delete(sid)
  else sessionRules.clear()
}

/* ─── 审批作用范围的「意图」通道 ───────────────────────────────────────────
   审批答案本身只有 allowed-once / allowed-always 两档，分不出「本会话」与「本机」。
   界面在点按钮的那一拍把范围记在 ask.id 上，agent-loop 拿到 outcome 后 consume 一次，
   否则 allowed-always 一律按本机持久账落（无界面宿主的行为保持不变）。 */
export type ApprovalScopeIntent = 'once' | 'session' | 'machine'
const scopeIntent = new Map<string, ApprovalScopeIntent>()

export function markApprovalScope(id: unknown, scope: ApprovalScopeIntent): void {
  const key = String(id ?? '').trim()
  if (key) scopeIntent.set(key, scope)
}

/** 取走一件提问的范围意图（同一次提问只让一个消费者拿到） */
export function takeApprovalScope(id: unknown): ApprovalScopeIntent | undefined {
  const key = String(id ?? '').trim()
  if (!key) return undefined
  const scope = scopeIntent.get(key)
  scopeIntent.delete(key)
  return scope
}
