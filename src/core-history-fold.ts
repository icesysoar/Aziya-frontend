/**
 * history-fold.ts — 请求侧的历史折叠：按 token 预算裁，边界只落在「工具对完整」那一格。
 * 吸收 DSH `compaction-basic/src/region.ts` 的 `selectCompactableRange`（往回攒 retain 预算 +
 * 退到工具配对平衡的边界）。为什么必须有这一片：超窗时本地引擎从**头部**静默裁（llama.cpp 没给
 * -c 那一族），裁完留下的 `role:'tool'` 找不到自己的 `assistant.tool_calls` ⇒ 上游 400 或胡言。
 * 这里的数只能是**真窗口**（引擎自报或用户手填），不能是界面那个带缺省档的分母 —— 拿猜的数
 * 删历史比让上游回 400 更糟（判据原文在 `src/mock/llm-runtime.ts:713` 那条缓存注释里）。
 */
import { estimateTokens } from './core-token-estimate.ts'
/** 折叠视图里那条说明的前缀（只在真折掉东西时才插） */
const FOLD_NOTICE_PREFIX = '【上下文折叠】'
/**
 * 给真窗口留的安全边（token）。为什么不是 0：估算器与引擎真分词器有误差 ——
 * 2026-10-27 实测一条会话 32926 tok 撞 32768 窗口（只差 158），折叠判"装得下"、上游 400。
 * 512 ≈ 32K 的 1.5%，覆盖这类误差与工具定义的低估。
 */
export const CONTEXT_FOLD_SAFETY_TOKENS = 512
/** 请求折叠预算 = 真窗口 − 工具定义 − 安全边；没有可信窗口就回 0（一条都不折）。 */
export function contextFoldBudgetOf(
  windowTokens: number,
  toolSpecsTokens = 0,
  safetyTokens = CONTEXT_FOLD_SAFETY_TOKENS,
): number {
  const n = Number(windowTokens)
  if (!(n > 0)) return 0
  const tool = Math.max(0, Number(toolSpecsTokens) || 0)
  const safety = Math.max(0, Number(safetyTokens) || 0)
  return Math.max(1, Math.floor(n) - Math.floor(tool) - Math.floor(safety))
}
/** 一条消息除正文之外还要占的形状开销（角色 + 分隔；对齐 DSH estimate.ts 的 ROLE/BLOCK overhead） */
const MESSAGE_OVERHEAD_TOKENS = 4
/**
 * 一枚图片 parts 的**占位价**（不是实测的视觉 token 数 —— 我们的引擎不报 image_tokens，
 * 而按 base64 字符数除 4 会把一张 1MB 的图算成几十万，整窗立刻"装不下任何东西"）。
 * 这一格只用来判「带图那一条留不留得住」，永远不上屏、不当读数给人看（与「不谎报视觉 token」同一条口径）。
 */
const IMAGE_PART_TOKENS = 765

export interface FoldableMessage {
  role: string
  content?: unknown
  tool_calls?: unknown
  tool_call_id?: string
  reasoning_content?: string
}

export interface HistoryFold<T> {
  /** 真发给模型的那一份（未折叠时就是原数组） */
  messages: T[]
  /** 被折掉的条数与它们的实测价；0 = 什么都没折 */
  dropped: number
  droppedTokens: number
  /** 本次用的预算（0 = 没有可信预算，不折） */
  budgetTokens: number
}

/** 单条消息的价：正文（parts 按类型分别计价）+ 工具调用 + 思维链 + 形状开销 */
function priceMessage(m: FoldableMessage): number {
  const c = m.content
  let body = 0
  if (Array.isArray(c)) {
    for (const raw of c) {
      const part = raw as { type?: string; text?: string }
      if (part && (part.type === 'image_url' || part.type === 'image')) body += IMAGE_PART_TOKENS
      else body += estimateTokens(typeof part?.text === 'string' ? part.text : '')
    }
  } else if (typeof c === 'string') body = estimateTokens(c)
  else body = estimateTokens(c ?? '')
  return body + estimateTokens(m.tool_calls || '') + estimateTokens(m.reasoning_content || '') + MESSAGE_OVERHEAD_TOKENS
}

/**
 * 从 `start` 往回退到「工具对完整」的边界（DSH 的 back off to a tool-pairing-balanced boundary）。
 * 两条不变量：① 保留区不许以 `role:'tool'` 开头（它的主人被折走了）；
 * ② 折掉的那一段不许以带 `tool_calls` 的 assistant 结尾（结果留在后头就成了孤儿）。
 * 退到底（`head` 那一格的系统提示之前）仍配不平 ⇒ 交回 `head`，调用方据此**不折**。
 */
function balanceToToolPair(messages: FoldableMessage[], start: number, head: number): number {
  let i = start
  let guard = messages.length + 1
  while (i > head && guard-- > 0) {
    const first = messages[i]
    const lastFolded = messages[i - 1]
    const orphanResult = i < messages.length && first && first.role === 'tool'
    const danglingCall = lastFolded && lastFolded.role === 'assistant'
      && Array.isArray(lastFolded.tool_calls) && lastFolded.tool_calls.length > 0
    if (!orphanResult && !danglingCall) return i
    i -= 1
  }
  return head
}

/**
 * 按 token 预算折出请求视图。前导 system 那一段永远保留（它是身份不是历史）。
 * 三种「什么都不折」：没有可信预算 / 整段本来就装得下 / 连最新一条完整回合都装不下 ——
 * 最后那一种折了也只是把 400 换个形状，宁可可疑地超窗，不静默删人历史。
 */
export function foldHistoryForRequest<T extends FoldableMessage>(messages: T[], budgetTokens: number): HistoryFold<T> {
  const budget = Number(budgetTokens) > 0 ? Math.floor(Number(budgetTokens)) : 0
  const passthrough = (why: number): HistoryFold<T> => ({ messages, dropped: 0, droppedTokens: 0, budgetTokens: why })
  if (!messages.length || !budget) return passthrough(0)

  const cost = messages.map(priceMessage)
  let head = 0
  while (head < messages.length && messages[head].role === 'system') head += 1
  const headCost = cost.slice(0, head).reduce((a, b) => a + b, 0)
  const tailCost = cost.reduce((a, b) => a + b, 0) - headCost
  if (tailCost + headCost <= budget) return passthrough(budget)

  let start = messages.length
  let acc = headCost
  while (start > head) {
    const next = acc + cost[start - 1]
    if (next > budget) break
    acc = next
    start -= 1
  }
  if (start >= messages.length) return passthrough(budget)
  start = balanceToToolPair(messages, start, head)
  if (start <= head) return passthrough(budget)

  const droppedTokens = cost.slice(head, start).reduce((a, b) => a + b, 0)
  const notice = {
    role: 'user',
    content: `${FOLD_NOTICE_PREFIX} 较早的 ${start - head} 条消息（约 ${droppedTokens} tok）没有随本次请求提交`
      + `（上下文预算 ${budget} tok）。原文仍在会话里，这一格不是摘要。`,
  } as unknown as T
  return {
    messages: [...messages.slice(0, head), notice, ...messages.slice(start)],
    dropped: start - head,
    droppedTokens,
    budgetTokens: budget,
  }
}
