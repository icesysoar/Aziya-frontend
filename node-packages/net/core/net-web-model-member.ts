/**
 * web-model-member.ts — 网页模型当群成员时的「怎么问、怎么收」纯逻辑
 * ============================================================================
 * 谁在用：`src/mock/server.ts` 的 ticker generate 分支（web-* 成员）。
 * 这一层不碰网络：怎么拼群聊记录、怎么把网页回的话变成一条群消息、弃权/失败怎么算，
 * 全在这里；真正的「把话送进网页」由注入的 `ask`（web-model-bridge）完成 —— 于是
 * 「网页模型只发文字、不拿工具」这条口径能单测，不必起浏览器。
 */
import type { ChannelMessage } from '../../../src/core-types.ts'
export interface WebModelMemberInput {
  memberId: string
  name: string
  channelName: string
  /** 频道的消息表（取最近若干条喂给网页） */
  messages: Array<{ sender?: string; body?: string; origin?: { agentName?: string } | null }>
  proactive?: boolean
  signal?: AbortSignal
  ask: (memberId: string, prompt: string, opts: { channel?: string; proactive?: boolean; timeoutMs?: number; signal?: AbortSignal }) => Promise<string>
}

const RECENT_LIMIT = 24
const PER_MESSAGE_MAX = 1200

/** 群聊记录 → 一段给网页模型的提示词；主动轮会换成「只说增量，否则 PASS」 */
export function buildWebModelPrompt(input: { name: string; messages: WebModelMemberInput['messages']; proactive?: boolean }): string {
  const recent = (input.messages || [])
    .slice(-RECENT_LIMIT)
    .map((m) => {
      const who = (m?.origin && m.origin.agentName) || (m?.sender === 'user' ? '用户' : String(m?.sender || '成员'))
      return `${who}：${String(m?.body || '').slice(0, PER_MESSAGE_MAX)}`
    })
    .join('\n')
  return [
    `你在一个多助手群聊里，你的群名片是「${input.name}」。你只能输出一段要发到群里的文字；不能调用任何工具，也不要写解释或“作为AI”。`,
    `群聊最近的记录：\n${recent || '（暂无）'}`,
    input.proactive
      ? '这是系统给你的主动发言机会：只说一句有增量的观点/提醒/提问；若确实没有值得说的，只回复 PASS。'
      : '请针对最近的讨论给出你的意见，只输出要发到群里的正文；若确实无话可说，只回复 PASS。',
  ].join('\n\n')
}

function messageOf(memberId: string, name: string, body: string): ChannelMessage {
  return {
    sender: memberId,
    timestamp: new Date().toISOString(),
    body,
    // 只带身份：没有 toolsUsed / toolCalls / trajectory —— 网页模型不碰工具，过程格不该出现
    origin: { kind: 'agent', agentId: memberId, agentName: name },
  }
}

/**
 * 取一条网页模型的群发言。
 * 返回 `'pass'` = 它自己弃权（回 PASS / 空话）；`null` = 这一轮被新消息掐断（ticker 会重开）；
 * 返回消息 = 真发言；ask 抛错 = 如实降级气泡（origin.degrade，群里看得见、不计完成）。
 */
export async function generateWebModelReply(input: WebModelMemberInput): Promise<ChannelMessage | 'pass' | null> {
  const prompt = buildWebModelPrompt({ name: input.name, messages: input.messages, proactive: input.proactive })
  try {
    const text = await input.ask(input.memberId, prompt, {
      channel: input.channelName,
      proactive: !!input.proactive,
      timeoutMs: 150_000,
      signal: input.signal,
    })
    const body = String(text || '').trim()
    if (!body || /^(pass|弃权|无话可说)$/i.test(body)) return 'pass'
    return messageOf(input.memberId, input.name, body)
  } catch (e) {
    if (input.signal?.aborted) return null
    return {
      ...messageOf(input.memberId, input.name, ''),
      body: `（网页模型「${input.name}」这一轮没接上：${String((e as Error)?.message || e)}）`,
      origin: { kind: 'agent', agentId: input.memberId, agentName: input.name, degrade: true } as ChannelMessage['origin'],
    }
  }
}