/**
 * context-breakdown.ts — 「这一轮的钱花在哪几类东西上」只此一份算法（）
 * ============================================================================
 * 后端 `buildContextInfo` 与它一起活；抽出来只为一件事：**同一段系统提示词被数两遍**
 * 这个形状要在叶子层面被锁住。流式那一腿的 `args.system` 是从 `messages[0]` 反解出来的
 * （llm-runtime.ts:1140），而 `messages` 又整个进分类 —— 两边各加一次，实测 203 报成 406，
 * 分类之和再也对不上上游亲口报的 prompt_tokens。界面上那两行分类明细就是从这里来的。
 *
 * 2026-11-07 用户裁定：口径对齐 DSH —— **工具契约算进系统提示词**（它本来就是跟着系统提示词
 * 一起发出去的说明书，不是另一类钱）。所以：
 *   · `system` = 系统文本 + 工具契约（求和只有 `system + messages` 两项）；
 *   · `tools` = 系统提示词里工具契约那一段的**子读数**，只用于「其中工具」那一行，不参与求和；
 *   · `messages` = 对话消息（含工具调用与思考正文）。
 * 旧口径把 tools 单列且三项相加，系统那一格永远只报部分文本，与 DSH 的 15K 不可比。
 */
import { estimateTokens } from '../../../src/core-token-estimate.ts'
// 2026-11-07 用户改口：没有真值就显示「未知」。
// 原来这里放着 DEFAULT_CONTEXT_WINDOW=8192 / ONLINE_DEFAULT_CONTEXT_WINDOW=131072 两档兜底，
// 屏上把 8192 写得像真数（用户实拍「8.2K / 50.5K」）。兜底档已整体删除：
// 分母只认真值（引擎自报 / 用户填的那一格），没有就是 0，界面显示「上限未知」并指向设置页。

export interface ContextBreakdown {
  /** 系统提示词 = 系统文本 + 工具契约（DSH 同一口径；求和只有 system + messages） */
  system: number
  /** 系统提示词里工具契约那一段（system 的子读数，**不参与求和**） */
  tools: number
  messages: number
}

/**
 * 系统文本按**整段字符串去重**，不是按角色去重：真有第二段不同的系统文本时仍然照数，
 * 而"同一份被两个入口各递一次"只算一遍。空串/纯空白不算一段（它不占任何 token）。
 */
export function splitContextBreakdown(args: { system?: unknown; messages?: unknown; tools?: unknown }): ContextBreakdown {
  const msgs = Array.isArray(args.messages) ? (args.messages as any[]) : []
  const sysTexts: string[] = []
  const pushSys = (t: unknown): void => {
    const s = String(t == null ? '' : t)
    if (s.trim() && !sysTexts.includes(s)) sysTexts.push(s)
  }
  pushSys(args.system)
  for (const m of msgs) if (m && m.role === 'system') pushSys(m.content)

  let toolTokens = 0
  if (Array.isArray(args.tools) && args.tools.length) toolTokens = estimateTokens(args.tools)

  let messageTokens = 0
  for (const m of msgs) {
    if (!m || m.role === 'system') continue
    messageTokens += estimateTokens(m.content == null ? '' : m.content)
      + estimateTokens(m.tool_calls || '')
      + estimateTokens(m.reasoning_content || '')
  }
  const sysTokens = sysTexts.reduce((n, t) => n + estimateTokens(t), 0)
  // 用户 2026-11-07 裁定：工具契约是系统提示词的一部分（对齐 DSH）——
  // system 报「系统文本 + 工具契约」，tools 只作为其中的子读数。
  return { system: sysTokens + toolTokens, tools: toolTokens, messages: messageTokens }
}
