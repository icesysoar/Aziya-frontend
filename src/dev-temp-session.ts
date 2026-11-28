/**
 * temp-session.ts — 「Super Agent」的接待逻辑（纯函数 + 一次模型调用，不碰 store / 不碰 UI）。
 * 用户 2026-10-25 裁定：语音先进这一条会话，接待员把需求问清楚再判断「做什么、用哪些人」分派；
 * 超过 200 轮自动清理。三条边界（与中转站同一口径）：
 *  ① 需求不明确 ⇒ 只问一句最短的问题，**不分派**（done=false、tasks 空）—— 把半句话派出去比多问一轮坏；
 *  ② 分派名单只能来自名册：模型编的 id 一律丢掉，全丢光 = 「还没明确」；
 *  ③ 模型坏了 / 回包不是 JSON ⇒ 如实失败，由调用方把原文留在会话里（不丢用户的话）。
 */
import type { ConnectionConfig } from './core-types.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { relayCandidates, type RelayCandidate } from '../node-packages/voice/core/voice-relay.ts'
import {
  parseRequirementFields,
  type ParsedRequirementFields,
} from '../node-packages/agent/core/core-parse-requirement.ts'
/** 入口层的产品名（中文界面里也用英文原名，不译作「超级智能体」） */
export const SUPER_AGENT_TITLE = 'Super Agent'
/** 会话数据上的类型值（`sessionKind`，与普通助手会话的 `standard` 不同档） */
export const SUPER_AGENT_KIND = 'superAgent' as const
/** 旧档的 meta 标记：只读兜底，不再写入（下一次写这条会话时清掉并补 `sessionKind`） */
export const LEGACY_TEMP_META_KEY = 'tempSession'
/** 旧标题：只读兜底；下一次写这条会话时改名为 `SUPER_AGENT_TITLE` */
export const LEGACY_TEMP_TITLE = '临时会话'

/**
 * Super Agent 的**语音通道开关**（2026-11-08 用户裁：语音先隔离，默认关闭）。
 * 关（默认）= Super Agent 只走文本：不接语音转写、不开语音通话、不挂免提循环，
 * 语音相关旧代码保留但全部不可达；开 = 恢复旧行为（转写进 Super Agent + 通话 + 免提）。
 * 开关本体落在 localStorage（`openaziya.temp.voice`），可在运行时改，不需要改代码。
 */
export const TEMP_VOICE_ENABLED_DEFAULT = false
export const TEMP_VOICE_KEY = 'openaziya.temp.voice'
export function tempVoiceEnabled(): boolean {
  try {
    const v = localStorage.getItem(TEMP_VOICE_KEY)
    return v === null ? TEMP_VOICE_ENABLED_DEFAULT : v === '1'
  } catch { return TEMP_VOICE_ENABLED_DEFAULT }
}
export function setTempVoiceEnabled(on: boolean): void {
  try { localStorage.setItem(TEMP_VOICE_KEY, on ? '1' : '0') } catch { /* 存不了不挡判定 */ }
}
/** 用户裁的清理阈值：一轮 = 一条 user 消息 + 它后面直到下一条 user 之前的所有内容 */
export const TEMP_MAX_ROUNDS = 200
/** 一轮最多派给几位助手：再多就是模型在凑数，界面也放不下 */
const TEMP_MAX_TASKS = 5

/**
 * 接待员单轮产出预算（2026-11-08 实测定值）。
 * 旧值 1500 在关思考后只够「2 条任务 + 4 条验收」（实测 completion 636 tok、finish=stop）；
 * 派单结构补齐 brief/acceptance 后 5 条任务约 2.5–3 倍 ⇒ 4096。
 * 预算只是**上限**：模型提前说完（finish=stop）不受影响，不会因为调大就变啰嗦。
 */
export const INTAKE_MAX_TOKENS = 4096

export interface TempTask { agentId: string; task: string; reason?: string }
export interface TempPlan { reply: string; done: boolean; tasks: TempTask[] }
export interface TempOutcome {
  ok: boolean
  plan?: TempPlan
  /** 接待员回包里严格解析出的结构化需求；没给/不合法时缺省 */
  requirement?: ParsedRequirementFields
  /** 结构化需求缺失/降级的原因（用于影子记录的 text-only 草稿） */
  requirementIssue?: string
  error?: string
}

/** 自动挑接待员模型时的参数量地板（单位 B）：0.8B 那一档连「只输出一个 JSON 对象」都守不稳，
 *  所以宁可用 4B —— 这是保守取值，不是实测结论；想点名更小的就在设置里把「需求理解」那一格填上。
 *  ⚠ 2026-10-31：判据本体搬到 lib/local-model-pick.ts（知识库节点挑本地缺省时用同一把尺），
 *  这一格保留为**转发**，不删 —— 已有引用（temp-voice.test.ts / use-temp-voice.ts）指着它。 */
export { LOCAL_MIN_PARAMS_B as INTAKE_MIN_PARAMS_B } from './core-local-model-pick.ts'
import { pickSmallestLocalModel } from './core-local-model-pick.ts'
/**
 * 接待员这一轮该用哪枚模型（用户 2026-10-26 裁「先跑快」）。四级回落，前一级空才看下一级：
 *  ① 会话点名过（meta.model）⇒ 尊重点名，角色不越权；② 设置「需求理解」格（roles.intake）；
 *  ③ 都空 ⇒ 本地候选挑**参数量最小且 ≥4B**（实测：35B 经 llama.cpp 冷加载 30–175 秒、
 *     思考模式一句「说三个字」烧 25 秒 —— 见 llm-runtime.ts:118 与「拉起 30213ms」日志，接待员每轮在等它）；
 *  ④ 再没有 ⇒ 全局当前模型（与原行为相同）。
 * 平局 tie-break 不是随便定的：带 `.gguf` 的由我们后端自己拉起并自愈（llama-runtime），
 * 而 ollama tag 要它自己的服务在跑（2026-10-26 实测 11434 无监听）⇒ 同参数量必须优先 `.gguf`，最后按名字排保证确定性。
 */
export function pickIntakeModel(pointed: string, roleModel: string, localCandidates: string[], fallback = ''): string {
  const p = String(pointed || '').trim()
  if (p) return p
  const r = String(roleModel || '').trim()
  if (r) return r
  // ③ 挑本地最小且够地板的那一颗 —— 判据本体在 lib/local-model-pick.ts（知识库节点同一把尺）；
  //    挑不到（没有够地板的候选）⇒ 回落当前模型，不猜。
  const picked = pickSmallestLocalModel(localCandidates)
  return picked || String(fallback || '').trim()
}

export function tempSystemPrompt(agents: RelayCandidate[]): string {
  const roster = agents.map((a) => `- ${a.id}｜${a.name}｜${a.description || '（未写负责什么）'}`)
  return [
    '你是「Super Agent」：前台总管。用户的话是语音转写来的，可能不完整、有指代、一次说几件事。',
    '你的活儿是把它整理成明确的需求，再判定并分派给对的助手 —— 不是自己执行。',
    '每一轮先把这最后一句话放进整段对话里想清楚（用户的目标是什么、对象是谁、怎样算办成），再决定追问还是派单。',
    '',
    '可用助手（id｜名字｜负责什么）：',
    ...roster,
    '',
    '规则：',
    '1. 信息不够（目标不明 / 没有要改的对象 / 指代不清 / 缺验收标准）⇒ 不要分派：done=false、tasks=[]，',
    '   并在 reply 里问**一个**最短的问题，只问最卡住的那一点。',
    '2. 能由接手人自己查到的不要问：文件名、代码位置、页面在哪个工程、报错内容 —— 他打开工程就看得到；',
    '   「登录页」「那个提交按钮」这类指代只要能在工程里对上就算明确，不必追问路径。',
    '3. 需求已经明确 ⇒ done=true，tasks 给出 1-5 条可直接执行的任务；每条只指定一位最合适的助手，',
    '   agentId 必须来自上面名单；同一件事不要拆给两个人各做一遍。',
    '4. reply 是念给用户听的一句话，不超过 40 字。分派只是**建议**：用户点确认之后才真的发出去，',
    '   所以要说「建议交给××，确认后发出」，不要说「已经交给了××」。',
    '5. 派单之后不要你复述进度：每条任务回传时会以「【回传 · 票标题】」落进这条会话（带 ticketId / assignmentId 痕迹）。',
    '   回传状态三种：ready=有正文可验收、blocked=没做成或缺条件、failed=报错；你只等它来，不催也不替助手改结论。',
    '6. 所有指派都回传后，会有一次「【对账】」轮到你：把每条回传与当初的验收口径逐条对照，',
    '   给出收口结论（做完 / 合并 / 关闭 / 放弃 / 停下），说清哪条没过、缺什么；不要重派已回传的任务。',
    '7. 只输出一个 JSON 对象，形如',
    '   {"reply":"...","done":true,"tasks":[{"agentId":"...","task":"...","reason":"不超过20字"}],',
    '    "requirement":{...}}；',
    '   不要解释、不要代码块、不要输出多个对象。',
    '8. requirement 是同一份需求的字段化摘要，能填就填；**没有把握就整个省略，不要编**：',
    '   {"goal":"一句话目标","scope":{"target":"对象","kind":"code|doc|ops|other","paths":["..."],"resolution":"explicit|locatable-by-worker"},',
    '    "constraints":["不能碰什么"],"acceptance":[{"id":"ac_1","statement":"怎样算办成","method":"command|test|manual|artifact","evidence":"命令/步骤/产物"}],',
    '    "risks":[{"kind":"data-loss|breaking-change|permission|cost|ambiguity|other","detail":"..."}],',
    '    "rollback":{"kind":"git|none","ref":"提交号","acknowledged":true},"workspace":{"root":"工程根","binding":"required|none"}}。',
    '   字段不确定就省略，不要用空串占位；不要编路径、提交号、工程根。',
    '   验收标准只在用户给出明确判据时才填；「更好看」这类主观话不能当验收标准，宁可省略。',
  ].join('\n')
}

/**
 * 从回包里取唯一那个 JSON 对象：允许代码块/前后废话，也允许后端已经解成对象。
 * 取不到就返回 null —— 调用方据此如实失败，不猜、不补。
 */
export function extractJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    return null
  }
}

/** 容错解析：允许代码块/前后废话，也允许后端已经把回包解成了对象；未知 agentId 丢掉；任务丢光 ⇒ 按「未明确」处理 */
export function parseTempPlan(raw: unknown, agents: RelayCandidate[]): TempPlan | null {
  const obj = extractJsonObject(raw)
  if (!obj) return null
  const ids = new Set(agents.map((a) => a.id))
  const list = Array.isArray(obj.tasks) ? obj.tasks : []
  const tasks: TempTask[] = []
  for (const t of list) {
    const agentId = String((t as { agentId?: unknown })?.agentId || '').trim()
    const task = String((t as { task?: unknown })?.task || '').trim()
    const reason = String((t as { reason?: unknown })?.reason || '').trim()
    if (!ids.has(agentId) || !task) continue
    if (tasks.length >= TEMP_MAX_TASKS) break
    tasks.push({ agentId, task, ...(reason ? { reason } : {}) })
  }
  const reply = String(obj.reply || '').trim()
  const done = obj.done === true || obj.done === 'true'
  // 说done却没派出去任何人 = 模型自相矛盾；按「还没明确」处理，别让一句空话关掉会话
  if (done && !tasks.length) return { reply: reply || '这句还没说清要做什么，我再问一句。', done: false, tasks: [] }
  if (!reply && !done) return null
  return { reply: reply || (done ? `已分派 ${tasks.length} 条任务。` : '这句我还得问一下。'), done, tasks }
}

/**
 * 只保留最近 maxRounds 轮（用户裁的 200）。从头摘整轮，不摘半轮 ——
 * 把一条 user 摘掉而留下它的回答，界面上会多出一句没人问的答话。
 * 返回新数组，不改传入的那份（会话 store 里的列表不能被就地洗）。
 */
export function trimTempRounds<T extends { role?: unknown }>(messages: T[], maxRounds = TEMP_MAX_ROUNDS): { kept: T[]; dropped: number } {
  const kept = [...(messages || [])]
  let dropped = 0
  for (;;) {
    let rounds = 0
    for (const m of kept) if (m?.role === 'user') rounds++
    if (rounds <= maxRounds) break
    const i = kept.findIndex((m) => m?.role === 'user')
    if (i < 0) break
    let j = i + 1
    while (j < kept.length && kept[j]?.role !== 'user') j++
    kept.splice(i, j - i)
    dropped++
  }
  return { kept, dropped }
}

export interface TempTurnInput {
  /** 这条会话里已有的对话（含刚听到的这句），按时间序 */
  history: Array<{ role: string; content: string }>
  model: string
  provider?: string
  agents?: RelayCandidate[]
}

function dialogueText(history: Array<{ role: string; content: string }>): string {
  const last = history.slice(-24)
  return last
    .map((m) => `${m.role === 'user' ? '用户' : 'Super Agent'}：${String(m.content || '').slice(0, 400)}`)
    .join('\n')
}

/** 问一轮：接待员读完整段对话，回「还差什么」或「建议派给谁」。 */
export async function planTempTurn(
  cfg: ConnectionConfig,
  input: TempTurnInput,
): Promise<TempOutcome> {
  const agents = input.agents?.length ? input.agents : relayCandidates([])
  if (!agents.length) return { ok: false, error: '名册里还没有助手，没法分派' }
  if (!input.model) return { ok: false, error: '没有可用的模型，Super Agent 问不了' }
  const dialogue = dialogueText(input.history || [])
  if (!dialogue.trim()) return { ok: false, error: '还没有听到内容' }
  const first = await askLlm(cfg, input, agents, dialogue, INTAKE_MAX_TOKENS)
  if (first.ok && first.plan) return first
  /*
   * 2026-10-25 真机实测：本地那枚推理模型（bonsai2-27b 经 llama.cpp）会把额度烧在思考上，
   * 正文回空 ⇒ 整条 Super Agent 会话就报「没吐出正文」，用户白说一句。同一句话换**短上下文**再问一次
   * 通常就能出结论（长对话里它想得更多），所以这里自动补一手，而不是把错抛回给人。
   * 2026-11-08：主发已经显式关思考（见 askLlm 的 enable_thinking），思考吃预算不再是主流失手；
   * 这一手保留给**别的**失败形状（JSON 解析不出、正文空、名册读错），代价只是同一问多跑一次。
   */
  const last = (input.history || []).slice(-2)
  const compact = last.map((m) => `${m.role === 'user' ? '用户' : 'Super Agent'}：${String(m.content || '').slice(0, 200)}`).join('\n')
  if (compact && compact !== dialogue) {
    const second = await askLlm(cfg, input, agents, compact, INTAKE_MAX_TOKENS)
    if (second.ok && second.plan) return second
    if (second.error) return second
  }
  return first
}

async function askLlm(
  cfg: ConnectionConfig,
  input: TempTurnInput,
  agents: RelayCandidate[],
  dialogue: string,
  maxTokens: number,
): Promise<TempOutcome> {
  try {
    const r = (await restFetch(cfg, '/api/agent/llm', {
      method: 'POST',
      timeout: 60000,
      body: {
        model: input.model,
        ...(input.provider ? { provider: input.provider } : {}),
        system_prompt: tempSystemPrompt(agents),
        user_prompt: `这段对话（最后一句是刚听到的）：\n${dialogue}`,
        temperature: 0,
        max_tokens: maxTokens,
        // 思考开关（2026-11-08 实测）：这族本地模型默认开思维链，1500/3000 预算会被 reasoning
        // 整段吃光、正文回空；显式关掉后同一问 4.2 秒出 1252 字完整 JSON（finish=stop）。
        // 只关**接待员这一发**：助手干活那边要不要思考，不由接待层替它们决定。
        enable_thinking: false,
      },
    })) as { ok?: boolean; response?: string; reasoning_content?: string; error?: string } | null
    if (!r || typeof r !== 'object') return { ok: false, error: 'Super Agent 回了一个空包' }
    if (r.ok === false) return { ok: false, error: String(r.error || 'Super Agent 没有返回结果') }
    const body = String(r.response || '')
    // 正文空但思考里那段就是答案：按字面取 reasoning（不把「有思考」当成「答了」）
    const text = body.trim() ? body : (r.reasoning_content || '')
    const obj = extractJsonObject(text)
    const plan = parseTempPlan(obj ?? text, agents)
    const parsedRequirement = parseRequirementFields(obj?.requirement)
    const requirement = parsedRequirement.ok ? parsedRequirement.fields : undefined
    const requirementIssue = parsedRequirement.ok
      ? undefined
      : (obj ? (parsedRequirement.reason || '回包里没有 requirement 对象') : 'Super Agent 回包不是可识别的 JSON')
    if (!plan) {
      return body.trim()
        ? { ok: false, error: 'Super Agent 的回包不是可识别的 JSON', requirement, requirementIssue }
        : {
            ok: false,
            error: '这一轮模型没吐出正文（思考把额度占满了），换非推理模型或再说短一点',
            requirement,
            requirementIssue,
          }
    }
    return { ok: true, plan, requirement, requirementIssue }
  } catch (e) {
    const body = (e as { body?: { error?: unknown } })?.body
    const msg = typeof body?.error === 'string' ? body.error : e instanceof Error ? e.message : String(e)
    return { ok: false, error: `接待失败：${msg}` }
  }
}
