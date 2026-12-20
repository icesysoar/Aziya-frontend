/**
 * hook-protocol.ts — 外部 Hook 协议（对齐 DSH `experimental/hook-protocol` · 2026-11-13）
 * ============================================================================
 * 为什么要有：DSH 允许用户在 **工具调用前/后、提示提交、回合结束、会话开始** 这些接缝上
 * 挂一条外部命令（Claude Code / Codex 的 hooks.json 方言）。命令从 stdin 收 JSON、
 * 从 stdout/exit code 表达「放行 / 拦下 / 要确认 / 附加上下文」，宿主据此改变这一回合的行为。
 *
 * 本模块只放**双方言共用的纯逻辑**（浏览器与 Node 都能 import）：
 *   - 配置解析：`parseHooksConfig`（按 `dialect` 选 CC / Codex 两套 matcher 语义）
 *   - 匹配：`matchesMatcher` / `selectHookGroups`
 *   - 输出解码：`parseHookOutput`（exit 2 = block；exit 0 才读结构化 JSON）
 *   - 合并：`mergeHookOutputs`（deny > ask > allow；reason 拼接；附加语境累积）
 *   - 载荷构造：`hookPayload` 一族（字段名逐字对齐两边方言）
 *
 * 不在本模块：跑进程（Node 专用，住 `src/mock/hook-runtime.ts`）、审计落盘、路由与 UI。
 * 这样「协议是什么」只有一份，「怎么跑」按宿主能力各写一条 —— 与 DSH 的分层一致。
 */

export type HookDialect = 'claude-code' | 'codex'

/** 协议认识的全部事件名（Subagent* 两边方言都定义；本仓暂只解析、不触发） */
export const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'SubagentStart',
  'SubagentStop',
] as const

export type HookPoint = typeof HOOK_EVENTS[number]

/** 本仓真正会触发的事件（SessionStart / Subagent* 解析但不触发，状态口会如实标注） */
export const FIRED_HOOK_POINTS: readonly HookPoint[] = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']

/** 参考实现的单条 hook 默认超时（10 分钟），两边方言一致 */
export const DEFAULT_HOOK_TIMEOUT_MS = 600_000

/** 一条 command hook（两边方言共用的最小形状） */
export interface CommandHook {
  command: string
  /** 单条超时（秒，wire 单位）；省略 = 用全局默认 */
  timeoutSec?: number
}

/** 一个 matcher 组：matcher 省略/空/`*` = 匹配全部 */
export interface MatcherGroup {
  matcher?: string
  hooks: CommandHook[]
}

/** 解析后的事件 → matcher 组表 */
export type HookConfig = Partial<Record<HookPoint, MatcherGroup[]>>

/** 一条被跳过的配置（非 command 类型 / async / 不支持的事件），状态口如实列出 */
export interface SkippedHook {
  event: string
  reason: string
}

export interface ParsedHooksConfig {
  /** 配置里显式关掉时为 false */
  enabled: boolean
  dialect: HookDialect
  defaultTimeoutMs: number
  config: HookConfig
  skipped: SkippedHook[]
}

/** hook 进程的输出（两边方言解码后的中立形状；字段都可缺席） */
export interface HookOutput {
  exitCode?: number
  stderr: string
  stdout: string
  continue?: boolean
  stopReason?: string
  decision?: 'approve' | 'allow' | 'block' | 'deny' | 'ask'
  reason?: string
  hookEventName?: string
  additionalContext?: string
  systemMessage?: string
  /** 入参改写：解析但**不生效**（与 DSH 当前实现一致：记录并警告） */
  updatedInput?: Record<string, unknown>
}

/** 单点合并后的结果 */
export interface MergedHookOutcome {
  decision: 'allow' | 'ask' | 'deny' | 'none'
  reason?: string
  stop: boolean
  stopReason?: string
  additionalContext: string[]
  systemMessages: string[]
}

/**
 * 一次 hook 点调用的**宿主面**结果（渲染层从 `/api/hooks/run` 收到的那一份）：
 * 合并结果 + 「这个点到底有没有启用」+ 运行时错误（配置坏 / 后端不可达）。
 * `enabled:false` ⇒ 调用方应把它当「没有 hook」，而不是「hook 放行」。
 */
export interface HookRunOutcome extends MergedHookOutcome {
  enabled: boolean
  error?: string
}

/** 一个 plain object（非 null / 非数组），否则 undefined */
function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key]
  return typeof v === 'string' ? v : undefined
}

function bool(obj: Record<string, unknown>, key: string): boolean | undefined {
  const v = obj[key]
  return typeof v === 'boolean' ? v : undefined
}

/** matcher 是否匹配（CC：纯字母数字下划线 + `|` 按字面量枚举；其余与 Codex 一样按正则） */
const CLAUDE_LITERAL = /^[A-Za-z0-9_|]+$/

export function matchesMatcher(matcher: string | undefined, query: string, mode: HookDialect): boolean {
  if (matcher === undefined || matcher === '' || matcher === '*') return true
  if (mode === 'claude-code' && CLAUDE_LITERAL.test(matcher)) {
    return matcher.split('|').includes(query)
  }
  try {
    return new RegExp(matcher).test(query)
  } catch {
    // 运行期坏正则 = 不匹配（配置解析阶段已经会报诊断；这里只是不让它炸回合）
    return false
  }
}

/** 某个事件应跑的组（保持配置顺序；没有 command hook 的组跳过） */
export function selectHookGroups(groups: readonly MatcherGroup[] | undefined, query: string, mode: HookDialect): MatcherGroup[] {
  return (groups ?? []).filter((g) => g.hooks.length > 0 && matchesMatcher(g.matcher, query, mode))
}

/** 配置期 matcher 诊断：坏正则返回可读原因（解析阶段用它拒掉整份配置） */
export function matcherDiagnostic(matcher: string | undefined, mode: HookDialect): string | undefined {
  if (matcher === undefined || matcher === '' || matcher === '*') return undefined
  if (mode === 'claude-code' && CLAUDE_LITERAL.test(matcher)) return undefined
  try {
    new RegExp(matcher)
    return undefined
  } catch {
    return `invalid ${mode} regex matcher ${JSON.stringify(matcher)}`
  }
}

/** `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PROJECT_DIR}` 替换（只在 CC 方言做，Codex 不做） */
export function substituteCommand(command: string, vars: { pluginRoot?: string; projectDir?: string }): string {
  let out = command
  if (vars.pluginRoot !== undefined) out = out.split('${CLAUDE_PLUGIN_ROOT}').join(vars.pluginRoot)
  if (vars.projectDir !== undefined) out = out.split('${CLAUDE_PROJECT_DIR}').join(vars.projectDir)
  return out
}

const CC_EVENTS: readonly HookPoint[] = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']
const CODEX_EVENTS: readonly HookPoint[] = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop']

/**
 * 解析一份 hooks 配置（外层可带 `hooks`，也可以直接给事件表）。
 * 支持顶层 `dialect`（'claude-code' | 'codex'，缺省 CC）、`enabled`、`defaultTimeoutMs`。
 * 坏 matcher 抛 SyntaxError（与 DSH 一致：整份配置拒收，而不是半套规则静默生效）。
 */
export function parseHooksConfig(raw: unknown, vars: { pluginRoot?: string; projectDir?: string } = {}): ParsedHooksConfig {
  const empty: ParsedHooksConfig = { enabled: false, dialect: 'claude-code', defaultTimeoutMs: DEFAULT_HOOK_TIMEOUT_MS, config: {}, skipped: [] }
  const root = asObject(raw)
  if (!root) return empty
  const dialect: HookDialect = root.dialect === 'codex' ? 'codex' : 'claude-code'
  const enabled = root.enabled !== false
  const timeout = Number(root.defaultTimeoutMs)
  const defaultTimeoutMs = Number.isFinite(timeout) && timeout > 0 ? Math.round(timeout) : DEFAULT_HOOK_TIMEOUT_MS
  const hooksMap = asObject(root.hooks) ?? root
  const config: HookConfig = {}
  const skipped: SkippedHook[] = []
  const events = dialect === 'codex' ? CODEX_EVENTS : CC_EVENTS

  for (const event of events) {
    const rawGroups = hooksMap[event]
    if (!Array.isArray(rawGroups)) continue
    const groups: MatcherGroup[] = []
    for (const rawGroup of rawGroups) {
      const group = asObject(rawGroup)
      if (!group || !Array.isArray(group.hooks)) continue
      const commands: CommandHook[] = []
      for (const rawHook of group.hooks) {
        const hook = asObject(rawHook)
        if (!hook) continue
        const type = typeof hook.type === 'string' ? hook.type : 'command'
        if (type !== 'command') { skipped.push({ event, reason: `unsupported "${type}" hook` }); continue }
        // Codex 的异步 hook 也拒收（协议是同步拦截面）
        if (hook.async === true) { skipped.push({ event, reason: 'async hook' }); continue }
        if (typeof hook.command !== 'string' || !hook.command.trim()) continue
        const rawTimeout = typeof hook.timeout === 'number' ? hook.timeout
          : typeof hook.timeoutSec === 'number' ? hook.timeoutSec : undefined
        commands.push({
          command: dialect === 'claude-code' ? substituteCommand(hook.command, vars) : hook.command,
          ...(rawTimeout !== undefined && Number.isFinite(rawTimeout) && rawTimeout > 0 ? { timeoutSec: rawTimeout } : {}),
        })
      }
      if (commands.length === 0) continue
      // UserPromptSubmit / Stop 没有 matcher subject —— 配了 matcher 也按「全部」处理（与参照物一致）
      const matcher = event === 'UserPromptSubmit' || event === 'Stop'
        ? undefined
        : typeof group.matcher === 'string' ? group.matcher : undefined
      const diagnostic = matcherDiagnostic(matcher, dialect)
      if (diagnostic !== undefined) throw new SyntaxError(`${diagnostic} on event ${JSON.stringify(event)}`)
      groups.push({ ...(matcher !== undefined ? { matcher } : {}), hooks: commands })
    }
    if (groups.length > 0) config[event] = groups
  }

  // 本仓暂未触发的点（SessionStart / SubagentStart / SubagentStop）：解析器认识它们，
  // 但状态口要如实说「配了也不跑」，不能让用户以为挂上了。等会话起点与子代理生命周期
  // 接上之后再摘掉这一条。
  for (const event of ['SessionStart', 'SubagentStart', 'SubagentStop'] as HookPoint[]) {
    if (arrayOf(hooksMap[event])) skipped.push({ event, reason: 'parsed but not fired yet (no session-start / subagent seam)' })
  }

  return { enabled, dialect, defaultTimeoutMs, config, skipped }
}

function arrayOf(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0
}

/** exit code 2 = 拦下（stderr 是理由） */
const BLOCKING_EXIT_CODE = 2

function topLevelDecisionOf(value: string | undefined): HookOutput['decision'] {
  // 顶层 decision 只合法 approve/block；allow/deny/ask 只属于 hookSpecificOutput
  return value === 'approve' || value === 'block' ? value : undefined
}

function permissionDecisionOf(value: string | undefined): HookOutput['decision'] {
  return value === 'allow' || value === 'deny' || value === 'ask' ? value : undefined
}

/**
 * 解码一次 hook 进程的输出。总函数：坏 JSON 当纯文本，不抛错。
 * `expectedEventName` 门控 hookSpecificOutput：事件名不符（或缺失）时只丢事件作用域字段。
 */
export function parseHookOutput(exitCode: number | undefined, stdout: string, stderr: string, expectedEventName?: string): HookOutput {
  const trimmedErr = String(stderr ?? '').trim()
  const trimmedOut = String(stdout ?? '').trim()
  const output: HookOutput = { exitCode, stderr: trimmedErr, stdout: trimmedOut }

  if (exitCode === BLOCKING_EXIT_CODE) {
    output.decision = 'block'
    if (trimmedErr.length > 0) output.reason = trimmedErr
  }

  if (exitCode === 0 && trimmedOut.startsWith('{')) {
    let parsed: Record<string, unknown> | undefined
    try { parsed = asObject(JSON.parse(trimmedOut)) } catch { parsed = undefined }
    if (parsed) {
      const cont = bool(parsed, 'continue')
      if (cont !== undefined) output.continue = cont
      const stopReason = str(parsed, 'stopReason')
      if (stopReason !== undefined) output.stopReason = stopReason
      const sysMsg = str(parsed, 'systemMessage')
      if (sysMsg !== undefined) output.systemMessage = sysMsg

      const topDecision = topLevelDecisionOf(str(parsed, 'decision'))
      if (topDecision !== undefined) output.decision = topDecision
      const topReason = str(parsed, 'reason')
      if (topReason !== undefined) output.reason = topReason

      const hso = asObject(parsed.hookSpecificOutput)
      if (hso) {
        const eventName = str(hso, 'hookEventName')
        if (eventName !== undefined) output.hookEventName = eventName
        if (expectedEventName !== undefined && eventName !== expectedEventName) return output
        const permission = permissionDecisionOf(str(hso, 'permissionDecision'))
        if (permission !== undefined) output.decision = permission
        const permissionReason = str(hso, 'permissionDecisionReason')
        if (permissionReason !== undefined) output.reason = permissionReason
        const addCtx = str(hso, 'additionalContext')
        if (addCtx !== undefined) output.additionalContext = addCtx
        const updated = asObject(hso.updatedInput)
        if (updated !== undefined) output.updatedInput = updated
      }
    }
  }

  return output
}

function rank(decision: HookOutput['decision']): number {
  switch (decision) {
    case 'deny': case 'block': return 3
    case 'ask': return 2
    case 'approve': case 'allow': return 1
    default: return 0
  }
}

/**
 * 多个 hook 的合并：权限取最严（deny > ask > allow），理由按获胜档位拼接；
 * 第一个 `continue:false` 决定 stop；附加语境与系统消息按 hook 顺序累积。
 */
export function mergeHookOutputs(outputs: HookOutput[]): MergedHookOutcome {
  let maxRank = 0
  const reasonsByRank = new Map<number, string[]>()
  let stop = false
  let stopReason: string | undefined
  const additionalContext: string[] = []
  const systemMessages: string[] = []

  for (const out of outputs) {
    const r = rank(out.decision)
    if (r > maxRank) maxRank = r
    if ((r === 3 || r === 2) && out.reason !== undefined && out.reason.length > 0) {
      const list = reasonsByRank.get(r) ?? []
      list.push(out.reason)
      reasonsByRank.set(r, list)
    }
    if (out.continue === false && !stop) {
      stop = true
      if (out.stopReason !== undefined) stopReason = out.stopReason
    }
    if (out.additionalContext !== undefined && out.additionalContext.length > 0) additionalContext.push(out.additionalContext)
    if (out.systemMessage !== undefined && out.systemMessage.length > 0) systemMessages.push(out.systemMessage)
  }

  const reasons = reasonsByRank.get(maxRank) ?? []
  return {
    decision: maxRank === 3 ? 'deny' : maxRank === 2 ? 'ask' : maxRank === 1 ? 'allow' : 'none',
    ...(reasons.length > 0 ? { reason: reasons.join('\n\n') } : {}),
    stop,
    ...(stopReason !== undefined ? { stopReason } : {}),
    additionalContext,
    systemMessages,
  }
}

// ─── 载荷构造（字段名逐字对齐两边方言）────────────────────────────────────────

export interface HookPayloadContext {
  dialect: HookDialect
  sessionId?: string
  cwd?: string
  /** Codex 载荷每一条都带 model */
  model?: string
  /** Codex 的 turn_id（本仓没有独立 turn id，用轮次号字符串） */
  turn?: number
}

function basePayload(ctx: HookPayloadContext, event: HookPoint): Record<string, unknown> {
  const common = {
    session_id: String(ctx.sessionId || ''),
    // 两个参照实现都在这一格给持久化路径；本仓会话文档不是一条可外读的 JSONL，如实留空
    transcript_path: ctx.dialect === 'codex' ? null : '',
    hook_event_name: event,
  }
  if (ctx.dialect !== 'codex') return common
  return { ...common, model: String(ctx.model || ''), permission_mode: 'default' }
}

function turnPayload(ctx: HookPayloadContext, event: HookPoint): Record<string, unknown> {
  const base = basePayload(ctx, event)
  return ctx.dialect === 'codex' ? { ...base, turn_id: String(ctx.turn ?? 0) } : base
}

/** shell 类工具的 `command` 参数（Codex 的 tool_input 只有这一格） */
function commandOf(args: unknown): string {
  if (typeof args === 'object' && args !== null && 'command' in args) {
    const cmd = (args as { command?: unknown }).command
    if (typeof cmd === 'string') return cmd
  }
  const o = asObject(args)
  return o && typeof o.cmd === 'string' ? o.cmd : ''
}

export function sessionStartPayload(ctx: HookPayloadContext, source: string): Record<string, unknown> {
  return { ...basePayload(ctx, 'SessionStart'), source }
}

export function promptSubmitPayload(ctx: HookPayloadContext, prompt: string): Record<string, unknown> {
  return { ...turnPayload(ctx, 'UserPromptSubmit'), prompt }
}

export function preToolPayload(
  ctx: HookPayloadContext,
  tool: { name: string; input: unknown; callId?: string },
): Record<string, unknown> {
  const input = ctx.dialect === 'codex'
    ? { command: commandOf(tool.input) }
    : (tool.input ?? {})
  return {
    ...turnPayload(ctx, 'PreToolUse'),
    tool_name: tool.name,
    tool_input: input,
    tool_use_id: String(tool.callId || ''),
  }
}

export function postToolPayload(
  ctx: HookPayloadContext,
  tool: { name: string; input: unknown; callId?: string; response: string },
): Record<string, unknown> {
  const input = ctx.dialect === 'codex'
    ? { command: commandOf(tool.input) }
    : (tool.input ?? {})
  return {
    ...turnPayload(ctx, 'PostToolUse'),
    tool_name: tool.name,
    tool_input: input,
    tool_use_id: String(tool.callId || ''),
    tool_response: String(tool.response ?? ''),
  }
}

export function stopPayload(ctx: HookPayloadContext, stopHookActive = false): Record<string, unknown> {
  const base = turnPayload(ctx, 'Stop')
  return {
    ...base,
    stop_hook_active: stopHookActive,
    ...(ctx.dialect === 'codex' ? { last_assistant_message: null } : {}),
  }
}

/** 状态口用：列出配置里真配了 hook 的事件 */
export function configuredPoints(config: HookConfig): HookPoint[] {
  return HOOK_EVENTS.filter((p) => (config[p]?.length ?? 0) > 0)
}
