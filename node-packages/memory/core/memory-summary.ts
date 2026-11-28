// runtime/multi-agent/memory-summary.ts — 群聊记忆写侧「摘要三件套」纯函数叶子
//
// 复刻参考项目 IcesyAgent channel-router 的 _memorySummarize 管线（prompt 措辞对齐
// _channelMemorySystemPrompt / _formatChannelMemoryPromptContent / _formatChannelMemoryContext，
// 判据形状照搬）：群聊成员发了言之后，把「本次频道对话 + 它的回复」压缩成可检索的
// 长期记忆短句。本文件只做**纯文本变换**（组装 prompt / 解析产出 / 识别承诺标记），
// 零 I/O 零 LLM —— 摘要的生成与落盘在宿主（mock/server.ts summarizeGroupMemory）：
//   ① 生成 = executeGraph 单节点裸 LLM 调用（无工具环/无记忆段/无基因段）；
//   ② 落盘 = memory-file-store 的 agent:<成员> 键空间（与 B3 读侧同一真相源）。
//
// 三件纪律（照参考项目，一件不能少）：
//   · [ACTION_ITEM] 承诺标记 —— 有人在群里说「我来做 X」时摘要末尾带此标记，
//     宿主据此把条目 kind 记成 decision（设置·记忆 / memory 工具可按 kind 筛「答应过什么」）；
//   · NO_MEMORY 协议 —— 模型判「没有长期检索价值」时输出 NO_MEMORY，宿主**不写新条目**
//     （若同频道有旧条目则顺带清掉：旧事已被新事实覆盖到"不值得记"，留着就是误导）；
//   · 合并重写而非追加 —— 同频道旧记忆作为「已有记忆」喂回 prompt 让模型清洗合并，
//     宿主落盘时同频道旧条目**整条替换**，防同一频道的记忆无限膨胀。

/** 频道在记忆条目里的归属标记（content 前缀）：`[#频道名]` —— 同频道旧条目靠它识别。 */
export function channelMemoryTag(channel: string): string {
  return `[#${String(channel || '').trim()}]`
}

/** 承诺标记判定：摘要含 [ACTION_ITEM] = 有人在群里答应了要做某事。 */
export function hasActionItem(text: string): boolean {
  return String(text || '').includes('[ACTION_ITEM]')
}

/** 记忆摘要的输入素材（宿主从 ticker 冒泡口拿到的那一份，sender/body 精简形状）。 */
export interface SummaryInput {
  /** 频道名（tag 与 prompt 都要用） */
  channel: string
  /** 发言成员的显示名（「[我的回复]」行的署名；消息行也统一用显示名） */
  memberName: string
  /** 该成员该频道的已有记忆条目（已是**去前缀后**的纯文本；空 = 首次沉淀） */
  previousFacts: string[]
  /** 本轮它看到的未读对话（sender=发言者显示名由宿主归一后传入） */
  messages: Array<{ sender: string; body: string }>
  /** 它本轮发进群里的正文 */
  reply: string
}

/** 上下文行数上限（照参考项目：本次内容 3000 字 / 已有记忆 2000 字，防 prompt 无界） */
const CONTEXT_MAX = 3000
const PREVIOUS_MAX = 2000

/** 摘要 system 指令（措辞对齐参考项目 _channelMemorySystemPrompt）。 */
function summarySystemPrompt(): string {
  return [
    '把频道聊天记录压缩成可搜索的长期记忆摘要。',
    '只输出 1 到 3 条干净短句，用分号分隔；每条必须写清"谁做了什么 / 决定了什么 / 状态发生了什么变化"。',
    '如果输入包含已有频道记忆，请把已有记忆和本次频道内容合并重写，修掉旧 ID、含混主语和杂乱摘要。',
    '使用输入里的角色显示名，不要保留内部 id，不要写聊天流水、标题、项目符号、泛称或含混主语。',
    "如果有人在频道里承诺要去做某事（如'我会去做 X'、'我来处理 Y'、'稍后执行 Z'），在该条摘要末尾加 [ACTION_ITEM] 标记。",
    '如果这批内容没有长期检索价值，只输出 NO_MEMORY。',
  ].join('\n')
}

/** 本次频道内容的文本形状（对齐参考项目 _formatChannelMemoryContext：逐行 `名: 正文` + 回复行）。 */
function formatContextText(input: SummaryInput): string {
  const lines: string[] = []
  for (const m of Array.isArray(input.messages) ? input.messages : []) {
    const speaker = String(m?.sender || '').trim()
    const body = String(m?.body || '').trim()
    if (!speaker || !body) continue
    lines.push(`${speaker}: ${body}`)
  }
  const reply = String(input.reply || '').trim()
  if (reply) lines.push(`[我的回复] ${input.memberName}: ${reply}`)
  return lines.join('\n')
}

/**
 * 组装一次摘要调用的两段 prompt（system 走引擎 agentPrompt 位，user 走 userMessage 位）。
 * 纯函数：不改输入、不做 I/O，宿主拿去直接投给裸 LLM。
 */
export function buildMemorySummaryPrompt(input: SummaryInput): { system: string; user: string } {
  const previousText = (Array.isArray(input.previousFacts) ? input.previousFacts : [])
    .map((f) => String(f || '').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, PREVIOUS_MAX)
  const contextText = formatContextText(input).slice(0, CONTEXT_MAX)
  const user = [
    `频道 #${input.channel}`,
    '已有频道记忆（可能包含旧 ID 或杂乱摘要，请清洗并合并）：',
    previousText || '（无）',
    '本次频道内容：',
    contextText,
  ].join('\n')
  return { system: summarySystemPrompt(), user }
}

export type MemorySummaryAction = 'clear' | 'save'

/**
 * 解析模型的摘要产出（对齐参考项目 _normalizeChannelMemorySummary + 空值协议）：
 *   · 剥掉可能的 markdown 代码围栏；
 *   · `NO_MEMORY` / 无记忆 / 空白 → clear（没有可持续检索的内容）；
 *   · 其余 → save（text 为清洗后的摘要原文，[ACTION_ITEM] 标记原样保留）。
 */
export function parseMemorySummary(raw: string): { action: MemorySummaryAction; text: string } {
  const text = String(raw || '')
    .trim()
    .replace(/^```(?:\w+)?\s*/u, '')
    .replace(/\s*```$/u, '')
    .trim()
  const upper = text.toUpperCase()
  if (!text || upper === 'NO_MEMORY' || text === '无记忆') return { action: 'clear', text: '' }
  return { action: 'save', text }
}
