/**
 * use-temp-voice.ts — 「Super Agent」的接线板：把语音引擎的转写接到前台总管，再把派单落到助手。
 * ============================================================================
 * 用户裁的形状（2026-10-25）：
 *  ① 所有语音输入进来的话都进这一条会话（宠物、侧栏、输入栏哪个入口都一样）；
 *  ② 接待员负责整理需求、和用户对话直到明确；
 *  ③ 明确了就把内容当任务需求，判断用到哪些人并分派给对应助手；
 *  ④ 超过 200 轮自动清理。
 *
 * 两条实现上的取舍：
 *  · 会话只有一条固定 id（`TEMP_SESSION_ID`），找不到就建 —— 每录一句就开一条新会话
 *    等于没有对话历史，接待员每轮都在从头问同一个问题；
 *  · 派单走编排：确认后先落票（`createTicketForPlan`），再按 session-card 的 queue 投到
 *    助手会话 —— **不切焦点**，用户正看的会话不被抢走；排着的任务由队列自己接下一轮。
 */
import { ref, watch, computed } from 'vue'
import { useSessionStore } from '../../session/core/session-store.ts'
import { useAgentStore } from '../../agent/core/agent.ts'
import { useUiStore } from '../../../src/ui-store.ts'
import { useToastStore } from '../../../src/ui-toast.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { getModelRoles, getProvidersSummary, type ProviderSummary } from '../../llm/core/llm-providers.ts'
import { providerModelIdsOf, providerScopeOf } from '../../llm/core/llm-provider-models.ts'
import { relayCandidates } from './voice-relay.ts'
import { LEGACY_TEMP_META_KEY, LEGACY_TEMP_TITLE, pickIntakeModel, planTempTurn, SUPER_AGENT_KIND, SUPER_AGENT_TITLE, TEMP_MAX_ROUNDS, tempVoiceEnabled, trimTempRounds, type TempTask } from '../../../src/dev-temp-session.ts'
// S1：L0/L1 影子（默认 shadow，只追加判定记录，不参与任何既有分支）
import { workbenchGateMode, workbenchSpecMode } from '../../../src/core-config.ts'
import { buildStructuredSpec, runShadowJudgment } from '../../agent/core/core-shadow.ts'
import { appendJudgment, digestOf, type WorkbenchJudgmentRecord } from '../../../src/core-state.ts'
// S1：判定结论进**已有**统一日志流（`executionLogs`，面板直接可读），不另造日志系统
import { logJudgment, logUnknownJudgment } from '../../agent/core/core-judgment-log.ts'
// enforce：建票前的纯决策（哪些拦、哪类拦、能不能强制发出）
import { blockMessage, decideEnforce, type EnforceCause } from '../../agent/core/core-enforce.ts'
import type { ParsedRequirementFields } from '../../agent/core/core-parse-requirement.ts'
import type { RequirementSkill } from '../../agent/core/core-requirement-spec.ts'
// 2026-11-08：会话去向判定收敛到唯一出口（全应用只消费它，不再各自判旧标记）
import { resolveSessionTarget, type SessionTarget } from '../../session/core/session-target.ts'
import { setDefaultVoiceSink, setVoiceHandsFree, startVoice, voiceHandsFree, voiceNote, voicePhase, petVoiceReport } from './voice-engine.ts'
import { onTtsSpeaking, ttsSpeak, ttsStop } from './voice-tts.ts'
import { VoiceCall, VOICE_CALL_PERSONA, buildDialogue, speakingLevel, type CallPhase } from './voice-call.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import { useOrchestration } from '../../agent/core/composable-use-orchestration.ts'
/** 影子落盘的两种结局：拿到了判定（附带 L0 形态），或者判定器自身出错 */
type ShadowLogResult =
  | { judgment: WorkbenchJudgmentRecord; draftStatus: 'structured' | 'text-only' }
  | { error: string }

/**
 * 输入栏带来的技能快照 → L0 的技能字段。
 * 只认 `{ name, body }`；两者都空的条目丢掉（不拿空壳凑数）。
 */
function requirementSkillsOf(snapshot?: unknown[]): RequirementSkill[] | undefined {
  if (!Array.isArray(snapshot) || snapshot.length === 0) return undefined
  const out: RequirementSkill[] = []
  for (const item of snapshot) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    const body = typeof rec.body === 'string' ? rec.body : undefined
    if (!name && !body) continue
    out.push({
      ...(name ? { name } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(rec.required === true ? { required: true } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

let singleton: ReturnType<typeof build> | null = null

export interface TempVoiceOptions {
  /**
   * 单测注入口：派单前的模型预检不该去碰真后端（预检判据由 provider-models 纯函数用例锁）。
   * 生产环境不传，走 useOrchestration 的缺省实现。
   */
  orchestration?: ReturnType<typeof useOrchestration>
}

export function useTempVoice(opts: TempVoiceOptions = {}): ReturnType<typeof build> {
  if (!singleton) singleton = build(opts)
  return singleton
}

function build(opts: TempVoiceOptions = {}) {
  const session = useSessionStore()
  const agentStore = useAgentStore()
  const ui = useUiStore()
  const toast = useToastStore()
  const cfg = buildConnectionConfig()

  const busy = ref(false)
  const lastReply = ref('')
  const assigned = ref<TempTask[]>([])
  /** 压着还没投出去的派单：带上票号与指派号，投递时靠它们定位（重投判重也靠指派上的 deliveryId） */
  const pending = ref<Array<ProposalTask & { ticketId: string; assignmentId: string }>>([])
  /** 接待员这轮说出去的话（浮层直接念，不等会话切回去） */
  const cleanedRounds = ref(0)

  /**
   * 语音通话（用户 2026-10-28 裁）：Super Agent 的第二形态 —— 独立、不派单、只管说话。
   * 状态留在这一层给浮层与宠物读；引擎本体在 lib/voice-call.ts，不碰 store。
   */
  const callActive = ref(false)
  const callPhase = ref<CallPhase>('idle')
  const callCaption = ref('')
  const callPartial = ref('')
  const callLevel = ref(0)
  const callSpectrum = ref<number[]>([])
  const callError = ref('')
  const callMuted = ref(false)
  let call: VoiceCall | null = null
  let lastLevelAt = 0

  const tempSession = computed(() => session.findSession(findTempId()))
  const roundCount = computed(() => (tempSession.value?.messages || []).filter((m) => m.role === 'user').length)
  /** 无目标入口最近一次认过的 Super Agent 会话（不扫描数组、不按 updatedAt 猜；只用来跨调用记住落点） */
  const lastTempId = ref('')

  /** 会话去向判定的唯一消费口：详情见 lib/session-target.ts（不在这里再判旧标记）。
   *  没给 sid 时回落当前活跃会话（findTempId 的「当前优先」那一档靠它）。 */
  function sessionTarget(targetId?: string | null): SessionTarget | null {
    return resolveSessionTarget(session.sessions.value, targetId ?? session.activeSessionId.value)
  }

  /**
   * 把这一条落成真类型 + 顺手迁旧档（只在这一条被写入时做，不批量重写存量）：
   *  - 补 `sessionKind: 'superAgent'`（与普通助手会话不再共用 `standard`）；
   *  - 清掉旧 meta 标记（它只是读口兜底，不该继续写进盘里）；
   *  - 旧标题「临时会话」改成产品名 `Super Agent`；用户自己改过的标题一律不动。
   */
  function stampSuperAgent(s: { sessionKind?: unknown; title?: string; meta?: Record<string, unknown> } | null | undefined): void {
    if (!s) return
    s.sessionKind = SUPER_AGENT_KIND
    const meta = s.meta || {}
    if (meta[LEGACY_TEMP_META_KEY] !== undefined) {
      const next = { ...meta }
      delete next[LEGACY_TEMP_META_KEY]
      s.meta = next
    }
    if (String(s.title || '') === LEGACY_TEMP_TITLE) s.title = SUPER_AGENT_TITLE
  }

  /**
   * 取要写的那条 Super Agent 会话 id：
   *  给了 sid ⇒ 只认它（是 Super Agent 就返回它，不是就返回空 —— 不拿别的会话来顶替）；
   *  没给 sid ⇒ 当前活跃会话是 Super Agent 就用它，否则沿用上次认过的那条（都没有 = 空，由调用方新建）。
   */
  function findTempId(targetId?: string | null): string {
    const hit = sessionTarget(targetId)
    if (targetId) return hit?.kind === 'superAgent' ? hit.sessionId : ''
    if (hit?.kind === 'superAgent') return hit.sessionId
    if (lastTempId.value) {
      const remembered = sessionTarget(lastTempId.value)
      return remembered?.kind === 'superAgent' ? remembered.sessionId : ''
    }
    return ''
  }

  /** 这个会话 id 是不是当前那条 Super Agent（临时）会话 —— 空一律算不是。 */
  function isTempSession(id: string | null | undefined): boolean {
    if (!id) return false
    return id === findTempId()
  }

  /**
   * 写到哪条 Super Agent 会话：**指定了目标 sid 就只认它**（不另找、不新建，绝不串到别条）；
   * 没指定才「当前/上次那条优先，都没有才建」—— 供侧栏入口、全局语音、通话这些无目标场景。
   */
  function ensureTempSession(targetId?: string | null): string {
    if (targetId) {
      const asked = sessionTarget(targetId)
      // 目标给了但不是 Super Agent ⇒ 空：写路径没有口子落进单聊/助手会话（「不是就不是」）
      if (!asked || asked.kind !== 'superAgent') return ''
      stampSuperAgent(session.findSession(asked.sessionId))
      lastTempId.value = asked.sessionId
      return asked.sessionId
    }
    const found = findTempId()
    if (found) { stampSuperAgent(session.findSession(found)); lastTempId.value = found; return found }
    const id = session.createSession(SUPER_AGENT_TITLE)
    stampSuperAgent(session.findSession(id))
    lastTempId.value = id
    return id
  }

  function pushMessage(role: 'user' | 'assistant', content: string, skillNames?: string[], targetId?: string | null): string {
    const sid = ensureTempSession(targetId)
    if (!sid) return ''
    const names = Array.isArray(skillNames) ? skillNames.filter((n) => typeof n === 'string' && n.trim()) : []
    const msgId = session.genMsgId(role)
    session.addMessage({
      id: msgId, role, content, timestamp: Date.now(),
      ...(names.length ? { skillNames: names } : {}),
    }, sid)
    // 清理挂在「每次写入之后」，不挂在读取之前 —— 别处（界面重开）读这条会话时也不会超
    const s = session.findSession(sid)
    if (!s) return msgId
    const { kept, dropped } = trimTempRounds(s.messages, TEMP_MAX_ROUNDS)
    if (dropped > 0) {
      session.replaceMessages(kept, sid)
      cleanedRounds.value = dropped
      toast.showToast('info', `Super Agent 超过 ${TEMP_MAX_ROUNDS} 轮，已清掉最前面的 ${dropped} 轮`, 4200)
    }
    return msgId
  }

  /**
   * 当前这轮真会用的模型。回落链的判据本体在 temp-session.ts 的 pickIntakeModel
   * （会话点名 > 「需求理解」那一格 > 本地最小的 ≥4B > 全局当前模型）—— 用户 2026-10-26 裁「先跑快」，
   * 因为跟着全局那枚 35B 时，每轮都要先付冷加载与思考那笔时间。
   * 提供方还是从同一份 providers 摘要反查：这份摘要顺手就是本地候选名单，不另扫一次盘。
   */
  async function modelForTemp(targetId?: string | null): Promise<{ model: string; provider?: string }> {
    const s = session.findSession(ensureTempSession(targetId))
    const meta = (s?.meta || {}) as { model?: unknown }
    let providers: Array<[string, ProviderSummary]> = []
    try {
      providers = Object.entries((await getProvidersSummary(cfg)).providers || {})
    } catch { /* 摘要读不到 ⇒ 只按名字挑，后端会按它自己的口径配提供方 */ }
    const locals: string[] = []
    for (const [, p] of providers) {
      // 「本地」这一档 2026-10-27 起重定义为**应用自带的运行时**（判据单点 providerScopeOf）：
      // 接待员挑"盘上最小的本地模型"，池子从此就是内置 llama.cpp 那份名册。
      if (providerScopeOf(p) === 'local') locals.push(...providerModelIdsOf(p))
    }
    const roles = await getModelRoles(cfg).catch(() => ({}) as Record<string, string>)
    const model = pickIntakeModel(String(meta.model || ''), String(roles.intake || ''), locals, ui.currentModel)
    if (!model) return { model: '' }
    const hit = providers.find(([, p]) => providerModelIdsOf(p).includes(model))
    return hit ? { model, provider: hit[0] } : { model }
  }

  const orchestration = opts.orchestration || useOrchestration()

  /**
   * 建议里的每一条：任务原文 + 这一条随身带的技能（输入栏选中技能的名字 + 正文，原样快照）。
   * 技能挂在**任务**上而不是挂在建议单上 —— 一张票派给多人时，每人只该看到自己那条的技能。
   */
  type ProposalTask = TempTask & { skills?: unknown[] }

  /** 一轮最多派给几位助手：再多就是模型在凑数，界面也放不下 */
  const proposal = ref<ProposalTask[]>([])
  /** 这份建议属于哪条 Super Agent 会话：确认/放弃那一刻按它写（不写全局那条，避免两条会话串台） */
  const proposalSid = ref('')

  /**
   * enforce 只读「当前提案绑定的这一条判定」——不扫 `workbench.judgments` 历史。
   * 用户补一句 ⇒ 新消息 id + 新提案，旧拦截记录自然不再参与判断（不许把人锁死）。
   */
  const proposalJudgment = ref<WorkbenchJudgmentRecord | null>(null)
  const proposalDraftStatus = ref<'structured' | 'text-only' | ''>('')
  const proposalMessageId = ref('')
  const proposalShadowError = ref('')
  /** 被拦态：浮层据此换成「重新出稿 / 确认后仍要发出」 */
  const proposalBlocked = ref(false)
  const proposalCause = ref<EnforceCause | ''>('')
  const proposalCanForce = ref(false)
  /** 「重新出稿」复用上一条用户原文（不重复推一条用户消息） */
  const lastIntake = ref<{
    text: string
    skills?: unknown
    names?: string[]
    sid: string
    msgId: string
    via: 'voice' | 'typed'
  } | null>(null)

  /** 派单不是「说完就发」：接待员只给建议，**用户点了确认才真的交到助手手上**（用户 2026-10-25 纠正）。 */
  async function sendProposal(): Promise<void> {
    await commitProposal(false)
  }

  /**
   * 建票前唯一的拦截点（enforce 才有分支）：
   *  · shadow（默认）/ 闲聊无任务 → 原样放行；
   *  · 判定器异常/拿不到判定 → 「无法判定」放行 + 记一条日志，绝不按 reject 处理；
   *  · 真缺项 → 拦住且**不给强制发出**；
   *  · 模型回包坏 JSON / 拿不到结构化需求 → 拦住但给强制发出（记 `overridden`）。
   */
  async function commitProposal(force: boolean): Promise<void> {
    const tasks = [...proposal.value]
    const sid = ensureTempSession(proposalSid.value)
    if (!tasks.length) return

    if (!force) {
      const decision = decideEnforce({
        mode: workbenchGateMode(),
        hasTasks: true,
        judgment: proposalJudgment.value,
        draftStatus: proposalDraftStatus.value,
        // 兜底：text-only 时用**这条提案对应的用户原句**分流
        //（原句本身没目标/没验收 → 不给强发；原句够清楚只是我们没整理出来 → 才给强发）
        rawText: lastIntake.value?.text ?? '',
        ...(proposalShadowError.value ? { error: proposalShadowError.value } : {}),
      })
      if (decision.action === 'block') {
        // 只有人话：`reasons` 是面向用户的那几句，不带规则编号（diagnostics 只进日志详情）
        pushMessage('assistant', blockMessage(decision.cause, decision.reasons), undefined, sid)
        if (proposalJudgment.value) {
          logJudgment(proposalJudgment.value, sid, {
            messageId: proposalMessageId.value,
            action: 'blocked',
          })
        }
        proposalBlocked.value = true
        proposalCause.value = decision.cause
        proposalCanForce.value = decision.canForce
        return
      }
      if (decision.action === 'unknown-allow') {
        logUnknownJudgment(sid, proposalMessageId.value, proposalShadowError.value || '没有可用的判定结果')
      }
    } else if (proposalJudgment.value) {
      // 强制放行 = 用户明确承担了「我们这边没整理好」的责任；照旧建票，但日志里留痕
      logJudgment(proposalJudgment.value, sid, {
        messageId: proposalMessageId.value,
        action: 'overridden',
      })
    }

    proposal.value = []
    proposalSid.value = ''
    proposalBlocked.value = false
    proposalCause.value = ''
    proposalCanForce.value = false
    proposalJudgment.value = null
    proposalDraftStatus.value = ''
    proposalMessageId.value = ''
    proposalShadowError.value = ''
    // 派单发出 = 这场讨论交付完毕：免提循环收场，不再自动接麦（下一场由用户点麦克风/Super Agent 入口开）
    cancelRelisten()
    // 先落票：每任务一条指派，票挂在**产出这份建议的** Super Agent 会话文档上（派单失败也留账，可查可重派）
    const r = orchestration.createTicketForPlan(sid, {
      title: tasks.map((t) => t.task).join(' / ').slice(0, 60),
      // 技能跟任务走：每条任务各自带自己那份（createTicketForPlan 落票时归一成指派上的 skills）
      tasks: tasks.map((t) => ({ agentId: t.agentId, task: t.task, ...(t.skills ? { skills: t.skills } : {}) })),
    })
    if (!r.ok || !r.ticketId || !r.assignmentIds?.length) {
      pushMessage('assistant', `没落成票：${r.reason || '未知原因'}，这次先不派。`, undefined, sid)
      toast.showToast('warning', `派单没落成票：${r.reason || '未知原因'}`, 4200)
      return
    }
    assigned.value = tasks
    pending.value = tasks.map((t, i) => ({
      ...t,
      ticketId: r.ticketId as string,
      assignmentId: r.assignmentIds![i],
    }))
    const names = tasks.map((t) => agentStore.byId(t.agentId)?.name || t.agentId).join('、')
    pushMessage('assistant', `已发出 ${tasks.length} 条：${names}。`, undefined, sid)
    await flushPending()
  }

  /** 强制发出（只在「我们这边的问题」被拦时出现；真缺项不给这颗按钮） */
  async function forceSendProposal(): Promise<void> {
    if (!proposalCanForce.value) return
    await commitProposal(true)
  }

  /** 重新出稿：复用上一条用户原文重跑接待员（不重复推一条用户消息） */
  async function retryPlan(): Promise<void> {
    const last = lastIntake.value
    if (!last) return
    proposalBlocked.value = false
    proposalCause.value = ''
    proposalCanForce.value = false
    await feedTempSession(last.text, last.skills, last.names, last.sid, last.via, last.msgId)
  }

  function dropProposal(): void {
    if (!proposal.value.length) return
    proposal.value = []
    pushMessage('assistant', '先不发，这句我留在 Super Agent 里。', undefined, proposalSid.value)
    proposalSid.value = ''
    // 放弃这份建议 = 被拦态一起清掉（下一次出稿重新判定）
    proposalBlocked.value = false
    proposalCause.value = ''
    proposalCanForce.value = false
    proposalJudgment.value = null
    proposalDraftStatus.value = ''
    proposalMessageId.value = ''
    proposalShadowError.value = ''
    // 「先不」= 还在聊：免提开着就接着听
    if (voiceHandsFree.value) scheduleNextListen(600)
  }

  /**
   * 把压着的派单逐条投出去：走 session-card 的 queue（幂等 deliveryId = 指派 id），
   * **不切会话**。目标会话空闲就立刻起一轮，正忙就排队等它自己接上。
   */
  async function flushPending(): Promise<void> {
    const items = pending.value
    pending.value = []
    for (const t of items) {
      const name = agentStore.byId(t.agentId)?.name || t.agentId
      const r = await orchestration.dispatchAssignment(t.ticketId, t.assignmentId)
      if (!r.ok) {
        toast.showToast('warning', `交给 ${name} 没发出去：${r.reason || '投递被拒'}`, 4200)
        continue
      }
      toast.showToast('success', `已交给 ${name}：${t.task.slice(0, 42)}`, 3800)
    }
  }
  // 收尾后再扫一遍：上一次投递失败留下的（若还压在 pending）在这里续上
  watch(() => ui.isRunning, (running) => { if (!running) void flushPending() })

  /**
   * 免提（连续对话）循环 —— 与引擎那半边（静音断句自动收）拼成闭环：
   *   你说（说完自动收）→ 接待员想（reasoning）→ 回话念给你听 → 念完自动再开麦听你接话。
   * 三条收束口径：
   *  · 等确认派单时循环暂停（proposal 挂着不自动听）—— 发出去（sendProposal）= 这场讨论
   *    交付完毕，循环收场；「先不」（dropProposal）= 还在聊，接着听；
   *  · 回话没念出来（朗读关/合成失败/正文为空）也接：念不念是声音的事，讨论还得继续；
   *  · 这轮接待失败不接 —— 后端断了还自动开麦只会一句一句白录，停下来等你点才诚实。
   */
  let relistenTimer: ReturnType<typeof setTimeout> | null = null
  let pendingRelisten = false

  function scheduleNextListen(delayMs = 600): void {
    if (!tempVoiceEnabled()) return
    if (relistenTimer) clearTimeout(relistenTimer)
    relistenTimer = setTimeout(() => {
      relistenTimer = null
      // 落地前再核一遍：开关关了 / 免提被关了 / 这轮还在跑 / 在等确认 / 已经在录或正在转写 ⇒ 都不开
      if (!tempVoiceEnabled() || !voiceHandsFree.value || busy.value || proposal.value.length) return
      if (voicePhase.value !== 'idle') return
      void startVoice()
    }, delayMs)
  }

  function cancelRelisten(): void {
    pendingRelisten = false
    if (relistenTimer) { clearTimeout(relistenTimer); relistenTimer = null }
  }

  /** 免提开关：开着的时候她念完会自动接麦；开会话时正在念 ⇒ 挂一拍，念完接上。
   *  语音通道开关关闭时这颗开关不成立（旧值留在盘上，但不再驱动任何接麦）。 */
  function toggleHandsFree(): void {
    if (!tempVoiceEnabled()) {
      toast.showToast('info', '语音免提已从 Super Agent 摘除：Super Agent 目前只走文本', 4200)
      return
    }
    const on = !voiceHandsFree.value
    setVoiceHandsFree(on)
    if (!on) { cancelRelisten(); return }
    if (voicePhase.value === 'speaking') { pendingRelisten = true; return }
    if (voicePhase.value === 'idle' && !busy.value && !proposal.value.length) void startVoice()
  }

  /** 打断她在说的话并顺势听你接话（免提时浮层上「安静」变成「打断」就是这一下） */
  function interruptSpeech(): void {
    ttsStop()
    if (voiceHandsFree.value) scheduleNextListen(250)
  }

  // 她念完这一拍（引擎把 speaking 放下）——上一轮挂着的「接着听」在这里接上
  onTtsSpeaking((on) => {
    if (!on && pendingRelisten) { pendingRelisten = false; scheduleNextListen(600) }
  })

  /** 这条 Super Agent 会话是不是「语音形态」：通话开过就一直是（打字也走同一个人，不再派单）。
   *  语音通道开关关闭时一律 false —— 旧盘上残留的 `voiceCall` 会话按普通文本会话处理。 */
  function isVoiceCallSession(targetId?: string | null): boolean {
    if (!tempVoiceEnabled()) return false
    const sid = findTempId(targetId)
    const s = session.findSession(sid)
    return (s?.meta as { voiceCall?: unknown } | undefined)?.voiceCall === true
  }

  /**
   * 打字那一口：语音会话里也由「小芽」直接答（一次 /api/agent/llm，不派单、不建助手会话）。
   * 与通话走同一个模型与人设 —— 问与答不该因为输入方式是键盘还是麦克风换成两个人。
   */
  async function directReply(text: string, targetId?: string | null): Promise<void> {
    const said = String(text || '').trim()
    if (!said) return
    const sid = ensureTempSession(targetId)
    if (!sid) return
    pushMessage('user', said, undefined, sid)
    const history = (session.findSession(sid)?.messages || []).slice(0, -1)
      .map((m) => ({ role: String(m.role), content: String(m.content || '') }))
    busy.value = true
    try {
      const { model, provider } = await modelForCall(sid)
      if (!model) throw new Error('没有可用的模型：先在设置里选一枚对话模型')
      const r = (await restFetch(cfg, '/api/agent/llm', {
        method: 'POST',
        timeout: 120000,
        body: {
          model,
          ...(provider ? { provider } : {}),
          system_prompt: VOICE_CALL_PERSONA,
          user_prompt: buildDialogue(history, said),
          temperature: 0.7,
          max_tokens: 700,
        },
      })) as { ok?: boolean; response?: string; error?: string } | null
      if (!r || r.ok === false) throw new Error(String(r?.error || '模型没有回话'))
      const body = String(r.response || '').trim()
      if (!body) throw new Error('模型这一轮没有吐出正文')
      pushMessage('assistant', body, undefined, sid)
      void ttsSpeak(body).catch(() => false)
    } catch (e) {
      toast.showToast('warning', `这句没答上来：${e instanceof Error ? e.message : String(e)}`, 5200)
    } finally {
      busy.value = false
    }
  }

  /**
   * S1 影子落盘：接待员出稿后跑一次 L1 判定，只追加 `workbench` 记录。
   * 全程旁路 —— verdict 不参与建议/确认/派单；任何异常都吞掉，不许阻断接待链路。
   */
  function recordWorkbenchShadow(input: {
    sid: string
    rawText: string
    sourceMessageId: string
    origin: 'voice' | 'typed'
    parsed?: ParsedRequirementFields
    reason?: string
    skills?: RequirementSkill[]
    tasks: Array<{ agentId?: string; task?: string }>
    agents: Array<{ id: string; chatModel?: string }>
  }): ShadowLogResult {
    try {
      const at = Date.now()
      const specMode = workbenchSpecMode()
      const gateMode = workbenchGateMode()
      const workspaceRoot = String(session.findSession(input.sid)?.cwd || '').trim()
      const specId = `req_${digestOf({ at, sid: input.sid, rawText: input.rawText, msg: input.sourceMessageId })}`
      const spec = input.parsed
        ? buildStructuredSpec({
            fields: input.parsed,
            id: specId,
            sourceSessionId: input.sid,
            createdAt: at,
            origin: input.origin,
            utteranceIds: [input.sourceMessageId],
            sourceMessageId: input.sourceMessageId,
            ...(input.skills ? { skills: input.skills } : {}),
            ...(workspaceRoot ? { workspaceRoot } : {}),
          })
        : null
      const result = runShadowJudgment({
        spec,
        specId,
        rawText: input.rawText,
        sourceSessionId: input.sid,
        createdAt: at,
        origin: input.origin,
        utteranceIds: [input.sourceMessageId],
        sourceMessageId: input.sourceMessageId,
        tasks: input.tasks,
        agents: input.agents,
        ...(workspaceRoot ? { workspaceRoot } : {}),
        specMode,
        gateMode,
        ...(input.reason ? { reason: input.reason } : {}),
        now: at,
      })
      const state = appendJudgment(session.workbenchOf(input.sid), result.judgment)
      session.setWorkbench(input.sid, { ...state, requirement: result.draft })

      // 判定日志：一次完整判定只出一行摘要；重复判定原地标「重复 ×N」（不新增行、不广播）。
      // 返回 null = 这是重复，文件镜像也不重写（同一件事不写两遍）。
      // 去重锚是**用户消息 id**：同一句重跑会拿到新 specId，但仍归为同一件事
      const logged = logJudgment(result.judgment, input.sid, { messageId: input.sourceMessageId })
      if (logged) {
        // 文件留存那一半走既有入口 `POST /api/logs/ui`（与 ContextUsage / use-run-readiness 同一先例）：
        // 内存流封顶 500 条会挤掉早期判定行，长留存靠这份 JSONL；写不进去不影响面板与判定。
        void restFetch(buildConnectionConfig(), '/api/logs/ui', {
          method: 'POST',
          timeout: 4000,
          body: { level: logged.level, page: 'workbench', message: logged.message },
        }).catch(() => { /* 面板那一条已经在：盘上这半失败不报 */ })
      }
      return { judgment: result.judgment, draftStatus: result.draft.status }
    } catch (e) {
      // 判定器自身异常 ≠ reject：把错误交给 enforce，由它按「无法判定」放行
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }

  /**
   * 接待员处理一句语音（或用户在 Super Agent 里手打的那句）；`skills` = 这一条消息里选的技能（名字 + 正文）。
   * `targetId` = 用户输入落在的那条会话：接待员这一整轮（用户消息、回话、建议）都只写它，
   * 两条 Super Agent 会话并存时不串台（2026-11-08 实机回归）。
   * `via` 只影响影子记录的来源证据（语音通道 / 打字），不改变任何既有分支。
   */
  async function feedTempSession(
    raw: string,
    skills?: unknown,
    skillNames?: string[],
    targetId?: string | null,
    via: 'voice' | 'typed' = 'typed',
    /** 「重新出稿」复用同一条用户消息：给了它就不再推一条新的用户消息 */
    replayMessageId?: string,
  ): Promise<void> {
    const text = String(raw || '').trim()
    if (!text) return
    /**
     * 技能是「随这一条消息」的：进函数即刻拍一份快照 —— 输入栏发送后会清空附件，
     * 而接待员这一轮要再过几拍才出建议。派单时再按任务各拷一份（同一张票的指派不许共用）。
     */
    const skillSnapshot: unknown[] | undefined = Array.isArray(skills)
      ? skills.map((s) => (s && typeof s === 'object' ? { ...(s as Record<string, unknown>) } : s))
      : undefined
    const sid = ensureTempSession(targetId)
    if (!sid) return
    if (isVoiceCallSession(sid)) { await directReply(text, sid); return }
    busy.value = true
    voicePhase.value = 'transcribing'
    voiceNote.value = '正在整理需求…'
    const userMsgId = replayMessageId || pushMessage('user', text, skillNames, sid)
    try {
      const s = session.findSession(sid)
      const history = (s?.messages || []).map((m) => ({ role: String(m.role), content: String(m.content || '') }))
      const roster = await agentStore.ensure().catch(() => [])
      const agents = relayCandidates(roster)
      const shadowSkills = requirementSkillsOf(skillSnapshot)
      const shadowAgents = agents.map((a) => {
        const chatModel = String(agentStore.byId(a.id)?.chatModel || '').trim()
        return { id: a.id, ...(chatModel ? { chatModel } : {}) }
      })
      const { model, provider } = await modelForTemp(sid)
      const out = await planTempTurn(cfg, { history, model, ...(provider ? { provider } : {}), agents })
      if (!out.ok || !out.plan) {
        const why = out.error || 'Super Agent 没回话'
        pushMessage('assistant', `这句我先记下，没能整理成任务（${why}）。要现在直接发给当前助手吗？`, undefined, sid)
        lastReply.value = why
        toast.showToast('warning', `${why}；原文已留在 Super Agent`, 5200)
        recordWorkbenchShadow({
          sid,
          rawText: text,
          sourceMessageId: userMsgId,
          origin: via,
          ...(out.requirement ? { parsed: out.requirement } : { reason: out.requirementIssue || why }),
          ...(shadowSkills ? { skills: shadowSkills } : {}),
          tasks: [],
          agents: shadowAgents,
        })
        return
      }
      const plan = out.plan
      const names = plan.tasks.map((t) => agentStore.byId(t.agentId)?.name || t.agentId).join('、')
      const reply = plan.reply || (plan.done && plan.tasks.length ? `建议交给 ${names}，你确认后我就发出去。` : '这句我还得问一下。')
      // 一条消息说清两件事：她的结论 + 建议派给谁做什么（确认之前不发，所以这一条不是「已办」）
      const body = plan.done && plan.tasks.length
        ? `${reply}\n建议交给 ${names}：${plan.tasks.map((t) => t.task).join('；')}`
        : reply
      pushMessage('assistant', body, undefined, sid)
      const shadow = recordWorkbenchShadow({
        sid,
        rawText: text,
        sourceMessageId: userMsgId,
        origin: via,
        ...(out.requirement ? { parsed: out.requirement } : { reason: out.requirementIssue || '接待员没有产出可用的结构化需求' }),
        ...(shadowSkills ? { skills: shadowSkills } : {}),
        tasks: plan.tasks,
        agents: shadowAgents,
      })
      lastReply.value = reply
      voiceNote.value = reply
      // 准不准出声只有一处判据（模式 + 那道「宠物开着 ∧ 倾听开着」的闸，都在 ttsSpeak 里）。
      // 原先免提那一支绕过它，「不读」档照样会念（用户 2026-10-26 订正）。
      // 语音通道开关关闭 ⇒ 整块出声/接麦都不跑（Super Agent 只走文本，旧盘上残留的免提值也不再生效）。
      if (tempVoiceEnabled()) {
        if (voiceHandsFree.value && !(plan.done && plan.tasks.length)) {
          // 免提：这句念完（或没念出来）就接着听下一句；念出来了由 speaking 落下那一拍接
          pendingRelisten = true
          void ttsSpeak(reply).catch(() => false).then((spoke) => {
            if (!spoke && pendingRelisten) { pendingRelisten = false; scheduleNextListen(700) }
          })
        } else {
          void ttsSpeak(reply).catch(() => undefined)
        }
      }
      if (plan.done && plan.tasks.length) {
        // 这份建议属于哪条会话：确认/放弃时按它写，绝不落到「全局唯一那条」上
        proposalSid.value = sid
        // enforce 只认这一条：新提案 = 新消息 = 新判定，旧拦截不再参与判断
        proposalJudgment.value = 'judgment' in shadow ? shadow.judgment : null
        proposalDraftStatus.value = 'judgment' in shadow ? shadow.draftStatus : ''
        proposalMessageId.value = userMsgId
        proposalShadowError.value = 'error' in shadow ? shadow.error : ''
        proposalBlocked.value = false
        proposalCause.value = ''
        proposalCanForce.value = false
        lastIntake.value = {
          text,
          ...(skillSnapshot ? { skills: skillSnapshot } : {}),
          ...(skillNames ? { names: skillNames } : {}),
          sid,
          msgId: userMsgId,
          via,
        }
        // 技能挂到**每条任务**上（各拷一份）：派单时随各自那条任务走，不共享同一个对象
        proposal.value = plan.tasks.map((t) => ({
          ...t,
          ...(skillSnapshot ? {
            skills: skillSnapshot.map((s) => (s && typeof s === 'object' ? { ...(s as Record<string, unknown>) } : s)),
          } : {}),
        }))
        toast.showToast('info', `建议交给 ${names} —— 在录音条上点「确认发出」才会真的派单`, 7000)
      }
    } finally {
      busy.value = false
      voiceNote.value = ''
      if (voicePhase.value === 'transcribing') voicePhase.value = 'idle'
    }
  }

  /** 通话这一轮用哪枚模型：会话点名 > 全局当前 > 「需求理解」> 本地第一枚（不与接待员抢同一格） */
  async function modelForCall(targetId?: string | null): Promise<{ model: string; provider?: string }> {
    const s = session.findSession(ensureTempSession(targetId))
    const meta = (s?.meta || {}) as { model?: unknown }
    let providers: Array<[string, ProviderSummary]> = []
    try { providers = Object.entries((await getProvidersSummary(cfg)).providers || {}) } catch { /* 摘要读不到就只按名字问 */ }
    const locals: string[] = []
    for (const [, p] of providers) if (providerScopeOf(p) === 'local') locals.push(...providerModelIdsOf(p))
    const roles = await getModelRoles(cfg).catch(() => ({}) as Record<string, string>)
    // 通话先要「快」：会话点名 > 「需求理解」那一格（的 4B 档）> 全局当前 > 本地第一枚
    const model = String(meta.model || '') || String(roles.intake || '') || String(ui.currentModel || '') || locals[0] || ''
    if (!model) return { model: '' }
    const hit = providers.find(([, p]) => providerModelIdsOf(p).includes(model))
    return hit ? { model, provider: hit[0] } : { model }
  }

  function petCallReport(phase: string, level?: number, caption?: string): void {
    try {
      (window as unknown as { electron?: { petReportVoice?: (s: { phase: string; level?: number; caption?: string }) => void } })
        .electron?.petReportVoice?.({ phase, ...(typeof level === 'number' ? { level } : {}), ...(caption ? { caption } : {}) })
    } catch { /* 桥不在 */ }
  }

  /**
   * 开一场语音通话：Super Agent 就是这场通话的窗口（不建助手会话、不派单）。
   * 返回 false 时原因在 callError 里 —— 浮层照原样念出来，不静默。
   */
  async function startVoiceCall(): Promise<boolean> {
    // 语音通道开关关闭 ⇒ 通话入口不成立（不建会话、不切焦点、不写 voiceCall 标记）
    if (!tempVoiceEnabled()) {
      toast.showToast('info', '语音通话已从 Super Agent 摘除：Super Agent 目前只走文本', 4200)
      return false
    }
    if (call?.currentPhase && call.currentPhase !== 'idle' && call.currentPhase !== 'error') return true
    if (call) { await call.stop().catch(() => undefined); call = null }
    const sid = ensureTempSession()
    // 通话的窗口就是这条会话：开麦的同时把它切到面前，字幕与转写都落在你正看的那一屏
    session.switchSession(sid)
    const s = session.findSession(sid)
    if (s) {
      stampSuperAgent(s)
      s.meta = { ...(s.meta || {}), voiceCall: true }
    }
    callError.value = ''
    callCaption.value = ''
    callPartial.value = ''
    callSpectrum.value = []
    const { model, provider } = await modelForCall(sid)
    if (!model) {
      callError.value = '没有可用的模型：先在设置里选一枚对话模型'
      toast.showToast('warning', callError.value, 4600)
      return false
    }
    const history = (session.findSession(sid)?.messages || []).map((m) => ({ role: String(m.role), content: String(m.content || '') }))
    const c = new VoiceCall({ cfg, model, ...(provider ? { provider } : {}), systemPrompt: VOICE_CALL_PERSONA, history }, {
      onPhase: (p, note) => {
        callPhase.value = p
        if (note) callError.value = note
        const petPhase = p === 'connecting' ? 'requesting' : p === 'listening' ? 'recording' : p === 'thinking' ? 'transcribing' : p
        petCallReport(petPhase, undefined, p === 'listening' ? '' : callCaption.value)
      },
      onLevel: (lv, spec) => {
        const now = performance.now()
        if (now - lastLevelAt < 80) return
        lastLevelAt = now
        // 她说的时候，嘴型跟喇叭走（播放分析器），不是跟着麦克风里的回声走
        const level = callPhase.value === 'speaking' ? Math.max(lv, speakingLevel()) : lv
        callLevel.value = level
        if (spec) callSpectrum.value = spec
        if (callPhase.value === 'listening') petCallReport('recording', level)
        else if (callPhase.value === 'speaking') petCallReport('speaking', level, callCaption.value)
      },
      onPartial: (text) => { callPartial.value = text },
      onCaption: (text) => {
        callCaption.value = text
        petCallReport(callPhase.value === 'speaking' ? 'speaking' : 'transcribing', undefined, text)
      },
      onUserTurn: (text) => { if (text.trim()) pushMessage('user', text.trim(), undefined, sid) },
      onAssistantTurn: (text) => { if (text.trim()) pushMessage('assistant', text.trim(), undefined, sid) },
      onError: (msg) => {
        callError.value = msg
        toast.showToast('warning', msg, 4600)
        petCallReport('feedback')
      },
    })
    call = c
    callActive.value = true
    callMuted.value = false
    const ok = await c.start()
    if (!ok) { call = null; callActive.value = false; callPhase.value = 'idle'; petCallReport('feedback') }
    return ok
  }

  async function stopVoiceCall(): Promise<void> {
    const c = call
    call = null
    callActive.value = false
    callPhase.value = 'idle'
    callLevel.value = 0
    callSpectrum.value = []
    callPartial.value = ''
    callCaption.value = ''
    petCallReport('idle')
    await c?.stop().catch(() => undefined)
  }

  /** 打断：她在说 / 在想时点一下，闭嘴并回到听（插话也走这一条） */
  function interruptCall(): void { call?.interrupt() }

  function toggleCallMute(): void {
    if (!call) return
    call.setMuted(!call.isMuted)
    callMuted.value = call.isMuted
  }


  /** 把这颗 sink 装成全局语音的默认去向（App 启动时调用一次）。
   *  语音通道开关关闭时不接线、并把可能残留的旧接线清掉 —— 转写没有进 Super Agent 的路。 */
  function installTempVoiceSink(): () => void {
    if (!tempVoiceEnabled()) {
      setDefaultVoiceSink(null)
      return () => { /* 未接线：没有默认接收方 */ }
    }
    setDefaultVoiceSink((t) => feedTempSession(t, undefined, undefined, null, 'voice'))
    return () => setDefaultVoiceSink(null)
  }

  function openTempSession(): void {
    session.switchSession(ensureTempSession())
  }

  function clearReply(): void { lastReply.value = '' }

  return {
    busy, lastReply, assigned, proposal, cleanedRounds, roundCount, tempSession,
    tempSessionId: computed(() => findTempId()),
    isTempSession, ensureTempSession, sessionTarget, feedTempSession, installTempVoiceSink, openTempSession, clearReply,
    sendProposal, dropProposal,
    // enforce 被拦态与两个出口：重新出稿 / 确认后仍要发出（只在「我们这边的问题」时给）
    proposalBlocked, proposalCause, proposalCanForce, forceSendProposal, retryPlan,
    /** 免提连续对话：开关（状态在引擎里持久化）+ 打断她并接听 */
    handsFree: computed(() => voiceHandsFree.value),
    toggleHandsFree, interruptSpeech,
    /** 念给用户也写给用户看的那一句派单摘要 */
    proposalText: computed(() => proposal.value
      .map((t) => `${agentStore.byId(t.agentId)?.name || t.agentId}：${t.task}`)
      .join('；')),
    /** 语音通话（Super Agent 的第二形态：不派单、不通助手） */
    callActive, callPhase, callCaption, callPartial, callLevel, callSpectrum, callError, callMuted,
    startVoiceCall, stopVoiceCall, interruptCall, toggleCallMute,
  }
}
