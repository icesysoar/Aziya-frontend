/**
 * voice-relay.ts — 语音输入的「中转站」：先理解这句话要什么，再决定交给哪位助手。
 * ============================================================================
 * 用户 2026-10-25 的裁定：语音不该像听写一样直接塞进当前对话，而要先经过一个中转站
 * 理解需求、再分派给对的人。这里只做两件纯事：
 *   ① 组提示词（候选助手带 publicDescription —— 那就是档案里给「何时派给我」写的那句话）；
 *   ② 调一次一次性模型（POST /api/agent/llm，temperature 0）并把回包解析成 {agentId, task}。
 * 真正切会话、发消息由输入栏做（它知道 sendTarget）；本文件不碰 store、不碰 UI。
 *
 * 判据边界：
 *  - 模型返回坏 JSON / 未知 agentId / 空 task ⇒ 一律回退到「当前助手 + 原话」，
 *    不编一个不存在的助手，也不把用户的诉求丢掉；
 *  - 分派失败（没模型、后端不通）要带一句人话交回调用方，由它决定「放进草稿」。
 */
import type { Agent, ConnectionConfig } from '../../../src/core-types.ts'
import { restFetch } from '../../net/core/net-rest.ts'
export interface RelayCandidate {
  id: string
  name: string
  /** 档案里的派单说明书（publicDescription）：一句话说清「什么时候该找我」 */
  description: string
  primary?: boolean
}

export interface RelayPlan {
  agentId: string
  task: string
  reason?: string
}

export interface RelayOutcome {
  ok: boolean
  plan?: RelayPlan
  error?: string
}

export function relayCandidates(agents: Agent[] | null | undefined): RelayCandidate[] {
  const out: RelayCandidate[] = []
  const seen = new Set<string>()
  for (const a of agents || []) {
    const id = String(a?.id || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      name: String(a?.name || id),
      description: String(a?.publicDescription || '').trim(),
      ...(a?.isPrimary === true ? { primary: true } : {}),
    })
  }
  return out
}

export function relaySystemPrompt(agents: RelayCandidate[], currentAgentId: string): string {
  const roster = agents.map((a) => {
    const desc = a.description || '（未写派单说明）'
    return `- ${a.id}｜${a.name}｜${desc}`
  })
  return [
    '你是语音输入的中转站：听清用户这句话，判断该交给哪位助手，并把话整理成一条可以直接执行的任务。',
    '',
    '候选助手（id｜名字｜负责什么）：',
    ...roster,
    '',
    `当前助手 id：${currentAgentId || '（未知）'}`,
    '',
    '规则：',
    '1. 闲聊、问候、没有明确归属的请求 → 交给当前助手；只有明确更合适别人时才换人。',
    '2. task 保留用户原意，补全明显的指代与上下文；不要寒暄，也不要添加用户没说的要求。',
    '3. 只输出一行 JSON，形如 {"agentId":"...","task":"...","reason":"不超过20字"}；不要解释、不要代码块。',
  ].join('\n')
}

/** 容错解析：允许模型包了代码块/前后废话；未知 id 回退到 fallback；坏包返回 null */
export function parseRelayPlan(raw: unknown, agents: RelayCandidate[], fallbackId: string): RelayPlan | null {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj: Record<string, unknown>
  try { obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown> } catch { return null }
  const wanted = String(obj.agentId || '').trim()
  const agentId = agents.some((a) => a.id === wanted) ? wanted : String(fallbackId || '')
  if (!agentId) return null
  const task = String(obj.task || '').trim()
  const reason = String(obj.reason || '').trim()
  return { agentId, task, ...(reason ? { reason } : {}) }
}

/**
 * 让中转站读一遍这句话。model 为空 / 没有候选助手 ⇒ 直接失败（调用方回落草稿）。
 * @param opts.model - 当前会话真会用的那个模型（与聊天同源，不另配一个分派模型）
 */
export async function planVoiceRoute(
  cfg: ConnectionConfig,
  opts: { transcript: string; agents: RelayCandidate[]; currentAgentId: string; model: string; provider?: string },
): Promise<RelayOutcome> {
  const transcript = String(opts.transcript || '').trim()
  if (!transcript) return { ok: false, error: '这句话是空的' }
  if (!opts.agents.length) return { ok: false, error: '名册里还没有助手' }
  if (!opts.model) return { ok: false, error: '没有可用的模型，没法分派' }
  const fallbackId = opts.currentAgentId || opts.agents.find((a) => a.primary)?.id || opts.agents[0].id
  try {
    const r = (await restFetch(cfg, '/api/agent/llm', {
      method: 'POST',
      timeout: 45000,
      body: {
        model: opts.model,
        ...(opts.provider ? { provider: opts.provider } : {}),
        system_prompt: relaySystemPrompt(opts.agents, opts.currentAgentId),
        user_prompt: `用户说：「${transcript}」`,
        temperature: 0,
        max_tokens: 300,
      },
    })) as { ok?: boolean; response?: string; error?: string } | null
    if (!r || typeof r !== 'object') return { ok: false, error: '分派模型回了一个空包' }
    if (r.ok === false) return { ok: false, error: String(r.error || '分派模型没有返回结果') }
    const plan = parseRelayPlan(r.response, opts.agents, fallbackId)
    if (!plan) return { ok: false, error: '分派结果不是可识别的 JSON' }
    if (!plan.task) plan.task = transcript
    return { ok: true, plan }
  } catch (e) {
    const body = (e as { body?: { error?: unknown } })?.body
    const msg = typeof body?.error === 'string' ? body.error : e instanceof Error ? e.message : String(e)
    return { ok: false, error: `分派失败：${msg}` }
  }
}

/**
 * 语音送达方式：temp = 进「临时会话」，由接待员整理需求后再分派（默认，用户 2026-10-25 裁）；
 * draft = 只把转写文字放进输入框，由用户自己发。
 * （旧值 'relay' —— 一句话直接分派、不先问清 —— 已被临时会话取代：读到时按 temp 处理。）
 */
const VOICE_RELAY_KEY = 'openaziya.voice.relay'
export type VoiceDelivery = 'temp' | 'draft'

export function loadVoiceDelivery(): VoiceDelivery {
  try { return localStorage.getItem(VOICE_RELAY_KEY) === 'draft' ? 'draft' : 'temp' } catch { return 'temp' }
}
export function saveVoiceDelivery(mode: VoiceDelivery): void {
  try { localStorage.setItem(VOICE_RELAY_KEY, mode === 'draft' ? 'draft' : 'temp') } catch { /* 存不了不挡录音 */ }
}
