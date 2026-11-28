/**
 * subagent-tree.ts — 分身树（多智能体树的账，撑起 dsh 侧的
 * list_agents / send_message / interrupt_agent / wait_agent 四件管控件）。
 *
 * 本仓"子代理"在体验上 = **某个助手的分身**（分裂出来的、跑独立上下文干自包含活的
 * 子 agent）。两类都进这一张账：
 *   · 前台 `subagent`（会话侧注入件，`node-packages/llm-call/subagent-tool.ts`）—— 同步跑，
 *     父回合阻塞等它做完；跑完给 childId 可续问（子代理 registry 那条路）。
 *   · 后台 `subagent_job`（外部/HTTP 工具面，`runtime/executors/subagent-job-tool.ts`）——
 *     job 化异步跑，父拿 job_id；跑完从 job 取结论。
 *
 * 纯内存态、零 I/O（mock-server / Electron 主进程）。浏览器里误调用只得到诚实失败。
 * 进程死 = 分身死：job 面水合把 in-flight 改判 interrupted，分身面这里同口径处理。
 * 只服务当前进程（跨进程没有通道可管，如实说不存在）。
 * 前台/后台注册各自在自己的工具里发生（见对应文件头），本服务只读/记账、不碰那两棵树的写入。
 */

import { jobGet, jobKillAttempt, jobRender, type AgentJob } from '../../task/core/task-jobs-registry.ts'
export interface SubAgentNode {
  id: string
  kind: 'foreground' | 'background'
  status: 'running' | 'completed' | 'failed' | 'killed' | 'interrupted'
  description: string
  agentId?: string
  sessionId?: string
  callId?: string
  parentCallId?: string
  jobId?: string
  childId?: string
  depth?: number
  startedAt: number
  endedAt?: number
  lastText?: string
  stopReason?: string
  /**
   * 谱系（对齐 DSH subagent-archive-lineage 的本仓形状）：
   *  · `preset` = 孩子用的预设人格（agent-preset 参数）；空 = 继承父身份。
   *  · `archived` = 父会话已删除/归档后打的档（archiveSubAgentsOf）—— 归档的分身只读，
   *    不可再续问/等待（admission 拒绝的落点）。
   */
  preset?: string
  archived?: boolean
}

export interface SubAgentInterruptVerdict {
  killed: boolean
  kind: 'background' | 'foreground' | 'unknown'
  reason: string
}

const nodes = new Map<string, SubAgentNode>()
let seq = 0

function isLive(status: SubAgentNode['status']): boolean {
  return status === 'running'
}

function newId(): string {
  seq += 1
  return `sub-agent_${Date.now().toString(36)}_${seq}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** 登记一个刚跑起来的分身（派出来即登记；之后才拿得到 childId / 结论，靠 setSubAgentStatus 收口） */
export function registerSubAgent(input: {
  kind: 'foreground' | 'background'
  description: string
  agentId?: string
  sessionId?: string
  callId?: string
  parentCallId?: string
  jobId?: string
  childId?: string
  depth?: number
  preset?: string
}): SubAgentNode {
  const node: SubAgentNode = {
    id: newId(),
    kind: input.kind,
    status: 'running',
    description: input.description,
    agentId: input.agentId || undefined,
    sessionId: input.sessionId || undefined,
    callId: input.callId || undefined,
    parentCallId: input.parentCallId || undefined,
    jobId: input.jobId || undefined,
    childId: input.childId || undefined,
    depth: input.depth ?? 0,
    ...(input.preset ? { preset: input.preset } : {}),
    startedAt: Date.now(),
  }
  nodes.set(node.id, node)
  return node
}

export function findSubAgent(idOrDesc: string): SubAgentNode | undefined {
  const q = String(idOrDesc || '').trim()
  if (!q) return undefined
  for (const n of nodes.values()) {
    if (n.id === q || n.jobId === q || n.childId === q) return n
  }
  for (const n of nodes.values()) {
    if ((n.description || '').trim() === q) return n
  }
  return undefined
}

/** 列分身（agentId 过滤 = 这位助手的分身；agentId 缺 = 全部）。新先。 */
export function listSubAgents(agentId?: string, limit = 24): SubAgentNode[] {
  const q = agentId || undefined
  let out = [...nodes.values()]
  if (q) out = out.filter((n) => n.agentId === q)
  return out.sort((a, b) => b.startedAt - a.startedAt).slice(0, Math.max(1, limit))
}

export function subAgentCount(): number {
  return nodes.size
}

/**
 * 收口一个分身（落到终态）。只有"从还活着到不活着"这一跳算发生了；重复收口同一终态
 * 不再碰状态（防模型每回合被同一句"它结束了"打断）—— 但可补 lastText/stopReason。
 */
export function setSubAgentStatus(
  id: string,
  patch: { status: SubAgentNode['status']; lastText?: string; childId?: string; stopReason?: string },
): SubAgentNode | undefined {
  const n = nodes.get(id)
  if (!n) return undefined
  n.status = patch.status
  if (patch.lastText !== undefined) n.lastText = patch.lastText
  if (patch.childId !== undefined) n.childId = patch.childId
  if (patch.stopReason !== undefined) n.stopReason = patch.stopReason
  n.endedAt = Date.now()
  return n
}

export function forgetSubAgent(id: string): void {
  nodes.delete(id)
}

/**
 * 归档一个会话/助手名下的全部谱系（对齐 DSH subagent-archive-lineage 的 admission 面）：
 * 父会话被删除（by='session'）或整个助手被删除（by='agent'）时调用。还在跑的子收成
 * interrupted（带原因）；所有命中节点打 `archived` 档 —— 归档后 wait/send 的读法都如实说
 * 「谱系已归档」，不再假装可续。
 * @returns 命中的节点 id 列表（调用方留痕/测试用）。
 */
export function archiveSubAgentsOf(key: string, by: 'session' | 'agent' = 'session'): string[] {
  const k = String(key || '').trim()
  if (!k) return []
  const hit: string[] = []
  for (const n of nodes.values()) {
    const matched = by === 'session' ? n.sessionId === k : n.agentId === k
    if (!matched) continue
    if (n.status === 'running') {
      n.status = 'interrupted'
      n.stopReason = by === 'session'
        ? '父会话已删除/归档，子代理随之收口（没拿到结论）'
        : '所属助手已删除，子代理随之收口（没拿到结论）'
      n.endedAt = Date.now()
    }
    n.archived = true
    hit.push(n.id)
  }
  return hit
}

export function resetSubAgentTree(): void {
  nodes.clear()
  seq = 0
}

/**
 * 终止一个分身。
 *  · 后台（job 化）：真调 jobKillAttempt 收掉，把 job 层"杀没杀"如实交回；杀成功的
 *    才把分身体记成 killed。没句柄 / 没送达 / ESRCH 这三种"没杀成"都说不清就说不清（§1.6）。
 *  · 前台：它正**阻塞**着父这一回合，此刻你这一句"终止"没有落点（你没法一边等它一边打断它）；
 *    只有停止整个会话才会连带把它的回合一起掐断。如实说清，不说"已终止"。
 */
export function interruptSubAgent(idOrDesc: string): SubAgentInterruptVerdict {
  const n = findSubAgent(idOrDesc)
  if (!n) {
    return {
      killed: false,
      kind: 'unknown',
      reason: `找不到叫「${idOrDesc}」的分身（它跑完就被清掉了，或名字 / job_id 对不上）。先 list_agents 看谁在跑。`,
    }
  }
  if (!isLive(n.status)) {
    return { killed: false, kind: n.kind, reason: `「${n.description}」已经 ${n.status} 了，没有可中断的东西。` }
  }
  if (n.kind === 'background' && n.jobId) {
    const job = jobGet(n.jobId)
    if (!job) {
      setSubAgentStatus(n.id, { status: 'interrupted', stopReason: '对应的后台 job 已不在注册表（被淘汰），没有可中断的进程了' })
      return { killed: false, kind: n.kind, reason: `「${n.description}」的后台 job 已被淘汰，没有进程可中断。` }
    }
    const v = jobKillAttempt(job)
    if (v.killed) {
      setSubAgentStatus(
        n.id,
        { status: 'killed', stopReason: v.mode ? '已终止（收掉了整棵树）' : '已终止' },
      )
      return { killed: true, kind: n.kind, reason: v.mode ? '已终止（收掉了整棵树）' : '已终止' }
    }
    return { killed: false, kind: n.kind, reason: `没杀掉「${n.description}」：${v.reason}` }
  }
  return {
    killed: false,
    kind: n.kind,
    reason: `「${n.description}」是前台分身，正阻塞着你这一回合等它做完。你这一回没法同时"打断"它；它做完会自动把结论回给你。要真终止，就停止整个会话（连同它的回合一起掐断）。`,
  }
}

/**
 * 等一个分身的结论。
 *  · 后台（job 化）：轮询 jobGet(jobId) 每 500ms，直到终态（completed/failed/killed/interrupted）
 *    或 timeoutMs；终态回 jobRender 全文（含 stdout/stderr/截断标记）。signal 被中止即抛 DOMException。
 *  · 前台 / 非 job 化：它要么正阻塞你（拿不到结论），要么已完（回 lastText）。回当前读数。
 */
export async function waitForSubAgent(
  idOrDesc: string,
  timeoutMs = 60_000,
  signal?: AbortSignal,
): Promise<{ text: string; finished: boolean }> {
  const n = findSubAgent(idOrDesc)
  if (!n) {
    return { finished: false, text: `找不到叫「${idOrDesc}」的分身。用 list_agents 看谁在跑。` }
  }
  // 前台 / 非 job 化：只回当前读数（没法轮询一个没 job 的东西）
  if (n.kind !== 'background' || !n.jobId) {
    if (isLive(n.status)) {
      return { finished: false, text: `「${n.description}」是前台分身，正阻塞着你这一回合跑 —— 它做完才回你，你这一回拿不到它的结论。` }
    }
    const tail = (n.lastText || '').slice(-4000)
    return {
      finished: true,
      text: `「${n.description}」已经 ${n.status} 了${n.lastText ? `，结论：\n${tail}` : ''}${n.stopReason ? `\n${n.stopReason}` : ''}`,
    }
  }
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
  const deadline = Date.now() + Math.max(0, timeoutMs)
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
    const job: AgentJob | undefined = jobGet(n.jobId!)
    if (!job) {
      setSubAgentStatus(n.id, { status: 'interrupted', stopReason: '对应的后台 job 已不在注册表（被淘汰），拿不到结论' })
      return { finished: false, text: `「${n.description}」的后台 job 已被淘汰，拿不到结论。` }
    }
    if (job.status !== 'running') {
      if (isLive(n.status)) {
        setSubAgentStatus(n.id, { status: job.status, lastText: jobRender(job).slice(0, 2000) })
      }
      return { finished: true, text: jobRender(job) }
    }
    await sleep(500)
  }
  const job = jobGet(n.jobId!)
  return {
    finished: false,
    text: job
      ? jobRender(job, { wait: true })
      : `「${n.description}」的后台 job 已不在注册表了，拿不到结论。`,
  }
}

/**
 * 给一个分身发消息（对齐 dsh send_message）。本仓的真实语义（§1.6 不造假）：
 * 前台做完才给 childId（可续问）—— "发消息" = subagent(continue=<childId>) 接它上一轮；
 * 后台 job 化是一次性跑到底，中途没有可塞话的活通道，跑完才出结论。
 * 所以本函数**不假装往跑着/已跑的 job 里塞了话**，而是如实告诉模型正确的动作，并附 id。
 * 返回带 `notFound`：名字对不上任何分身 ⇒ 调用方（send_message 工具）改走团队成员收件箱。
 */
export function messageSubAgent(idOrDesc: string, message: string): { text: string; notFound?: boolean } {
  const n = findSubAgent(idOrDesc)
  if (!n) {
    return { text: `找不到叫「${idOrDesc}」的分身，没法跟它说话。用 list_agents 看谁在跑。`, notFound: true }
  }
  const m = (message || '').trim()
  if (!m) return { text: '没话可说（message 为空）。' }
  if (n.kind === 'background') {
    if (isLive(n.status)) {
      return {
        text: `「${n.description}」是后台分身，还在跑（job_id=${n.jobId}）。job 化分身是**一次性跑到底**，中途没有可塞新话的落点，你这一句它听不进。` +
          ` 想让它按新信息重跑：subagent_job 重派，把"上回查到的 + 你这新需求"都写进任务书（它不共享历史）。` +
          ` 要等这趟做完：wait_agent(job_id="${n.jobId}")。`,
      }
    }
    return {
      text: `「${n.description}」这趟后台分身已经 ${n.status} 了，它没有可继续的会话（跑完即终态、不保留 childId）。` +
        ` 要继续它的活：subagent_job 重派，把上一趟结论 + 你这句新需求都写进任务书。`,
    }
  }
  if (isLive(n.status)) {
    return {
      text: `「${n.description}」是前台分身，正阻塞着你这一回合 —— 你这一回没法同时跟它说话，它做完会把结论直接回你。要它做别的活，等这趟做完另派。`,
    }
  }
  if (n.childId) {
    return {
      text: `「${n.description}」做完啦，它记得这趟查到的东西（childId=${n.childId}）。接给它：` +
        `subagent（prompt="只写这句追问", continue="${n.childId}"）—— 它会接着上轮往下答。`,
    }
  }
  return {
    text: `「${n.description}」前台、已 ${n.status} 完，但没留下可续问的 childId。要它按新信息重跑：subagent 重派，把背景+新需求写进任务书。`,
  }
}
