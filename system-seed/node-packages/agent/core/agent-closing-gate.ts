import type { ModelToolCall, ToolResultEntry } from './agent-loop.ts'

/**
 * agent-closing-gate.ts — 收口闸的证据账与判据（2026-11-21 从 agent-loop.ts 的 901 行 runAgentLoop 里切出来）。
 * 切法依据不是行数：这一段只回答「这次收口有没有可对上的证据」，与 loop 其余三件事（派发调度 /
 * 消息组装 / 摘要）零共享定义 ⇒ 判据第一次能被单测直接喂样本（不用起 LLM、不用读盘）。
 * 类型走 `import type`（与 tool-call-record.ts:13 同一条形状），不形成运行时 import 环。
 */

/** 验证动作的第二判据（跑测试/类型检查/构建/核对命令）。这一格是**唯一出处**，原来在 agent-loop.ts:1090。 */
export const VERIFICATION_COMMAND_RE = /(?:^|[\s;&|("'])(?:npm|pnpm|yarn|npx|node|deno|bun|python3?|pytest|vitest|jest|tsc|eslint|lint|test|tests|build|typecheck|check|verify|curl|cat|type|wc|ls|dir|findstr|select-string|get-content|git\s+(?:diff|status|show))(?=$|[\s;&|)"':])/i

export const normPath = (p: string): string => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')

export function toolArgsOf(call: ModelToolCall): Record<string, unknown> {
  const raw = call?.function?.arguments
  if (typeof raw !== 'string' || raw.length > 20_000) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 「这一条调用真碰到哪个文件了吗」——参数不是合法 JSON（流式截断/模型乱给）就当没碰过。 */
export function touchedPathOf(call: ModelToolCall): string {
  const raw = call?.function?.arguments
  if (typeof raw !== 'string' || raw.length > 8_000) return ''
  try {
    const v = (JSON.parse(raw) as Record<string, unknown>)?.file_path
    return typeof v === 'string' && v.trim() ? v.trim() : ''
  } catch {
    return ''
  }
}

/** 这些是「产出」：写/改过的东西。读它们才算回读产出。 */
export const isMutationTool = (name: string): boolean =>
  name === 'write' || name === 'edit' || name === 'multi_edit' || name === 'apply_patch'

export interface ClosingGate {
  /** 记一笔真跑过的调用（失败的、未派发的由调用方挡在外面） */
  record: (call: ModelToolCall, entry: ToolResultEntry, turn: number) => void
  /** 收口闸本体：`update_goal(complete)` 派发前问一次。null = 放行，否则回拒收的合成结果 */
  evaluate: (call: ModelToolCall) => ToolResultEntry | null
  /** 被 deny 时补在续跑文本后面的点名单（与 evaluate 同一份判据，不另写一遍） */
  note: () => string
  stats: () => { produced: number; lastMutationTurn: number; lastVerificationTurn: number; verificationCount: number }
}

/**
 * 证据账只记**这一条消息里真发生过的动作**，不读模型的自述。判据一条：
 * `update_goal(complete)` 之前，最后一次改动产出之后，必须至少有一次验证动作。
 * 为什么按「最后一次改动之后」算：先跑测试再改文件，那份测试结果对新改动无效 ——
 * 这正是旧版最常漏的一格（做完 → 改一版 → 直接声称完成）。
 * 为什么拦在派发前（evaluate）：complete 一旦执行，目标就被清档了；事后补一句
 * 「你不该收」时账已经销掉，闸就是假的。
 * 不误伤普通问答：`goalLoopOn` 为假时整个闸不回话。
 */
export function createClosingGate(o: {
  goalLoopOn: () => boolean
  acceptance: () => string[]
  /** 取消时对未及启动的调用合成的结果文案（值归调用方，这里不复制一份定义） */
  abortedMarker: string
}): ClosingGate {
  const producedFiles = new Set<string>()
  let lastMutationTurn = 0
  let lastVerificationTurn = 0
  let verificationCount = 0

  /**
   * 验证动作的判据 —— 三样，任何一样都算：
   *  ① read/grep 回读**自己刚产出**的文件（按路径比，不认名字之外的猜测）；
   *  ② bash/run_python 跑测试、类型检查、构建、或一条核对命令（cat/wc/ls/git diff…）。
   * 只看成功结果：失败的命令不算「验过」（失败本身是信息，但不构成完成证据）。
   */
  const isVerificationAction = (call: ModelToolCall, entry: ToolResultEntry): boolean => {
    if (entry.isError || entry.content === o.abortedMarker) return false
    const name = String(entry.name || call?.function?.name || '')
    const args = toolArgsOf(call)
    const p = normPath(String(args.file_path ?? args.path ?? ''))
    if (name === 'read' || name === 'grep') return !!p && producedFiles.has(p)
    if (name === 'bash') return VERIFICATION_COMMAND_RE.test(String(args.command ?? args.cmd ?? ''))
    if (name === 'run_python') {
      const code = String(args.code ?? args.script ?? '')
      return VERIFICATION_COMMAND_RE.test(code) || /\bassert\b/.test(code)
    }
    return false
  }

  const record = (call: ModelToolCall, entry: ToolResultEntry, turn: number): void => {
    const name = String(call?.function?.name || '')
    const args = toolArgsOf(call)
    const produced = normPath(String(args.file_path ?? args.path ?? ''))
    if (isMutationTool(name) && produced) {
      producedFiles.add(produced)
      lastMutationTurn = turn
    }
    if (isVerificationAction(call, entry)) {
      verificationCount += 1
      lastVerificationTurn = turn
    }
  }

  const verifiedSinceLastChange = (): boolean =>
    verificationCount > 0 && lastVerificationTurn >= lastMutationTurn

  const missingCriteriaLines = (): string => {
    const criteria = o.acceptance()
    if (!criteria.length) return ''
    return `\n未逐条对上的判据（${criteria.length} 条）：\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
  }

  const evaluate = (call: ModelToolCall): ToolResultEntry | null => {
    if (!o.goalLoopOn()) return null
    if (String(call?.function?.name || '') !== 'update_goal') return null
    const args = toolArgsOf(call)
    if (String(args.status || '') !== 'complete') return null
    if (verifiedSinceLastChange()) return null
    return {
      id: String(call?.id || ''),
      name: 'update_goal',
      isError: true,
      content:
        'ERROR: 收口被拒（收口闸·没有验证动作）。这一条消息里'
        + (lastMutationTurn > 0 ? `第 ${lastMutationTurn} 轮改过产出之后，` : '')
        + '没有任何验证动作。收口前必须至少做一件：\n'
        + '- 用 read 回读你刚写/改的那个文件（确认内容真是你要的）\n'
        + '- 用 bash 跑测试 / typecheck / build（看实际输出，不是猜）\n'
        + '- 用 bash 跑一条核对命令（cat / wc -l / grep / git diff 等）\n'
        + '做完再调 update_goal(status="complete", coverage=[...])，'
        + 'evidence 写你**看到**的实际结果（文件片段 / 命令输出），不是计划。'
        + missingCriteriaLines(),
    }
  }

  const note = (): string => {
    if (!o.goalLoopOn() || verifiedSinceLastChange()) return ''
    return '【收口闸·点名】这次收口没有可对上的验证动作 —— 先回读产出 / 跑测试 / 跑一条核对命令，'
      + '把实际输出写进 coverage 的 evidence，再收口。' + missingCriteriaLines()
  }

  return {
    record,
    evaluate,
    note,
    stats: () => ({ produced: producedFiles.size, lastMutationTurn, lastVerificationTurn, verificationCount }),
  }
}
