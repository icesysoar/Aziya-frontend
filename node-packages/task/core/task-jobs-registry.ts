/**
 * jobs-registry.ts — 后台任务注册表（platform-08-1 V8，对齐 dsh jobs 三件套）
 * ============================================================================
 * dsh 的 `job_list` / `job_output` / `job_kill`（packages/jobs/tool-jobs）解决同一个痛点：
 * 长命令（构建 / 测试 / dev server）同步执行会占满一个工具轮次还可能超时。
 * 拆成两步：`bash run_in_background:true` 立即返回 job_id → 模型稍后用 job_output 取输出。
 *
 * 设计约束（照抄本目录既有口径）：
 *   - 纯 Node 侧内存态（mock-server / Electron 主进程）；浏览器里执行只会得到诚实失败。
 *   - 输出环形截断（保留尾部 64KB，与 shell-tools 的 tail 上限一致）。
 *   - 进程退出后 job 保留（completed/failed/killed），**不被自动清除** —— 模型随时可回读。
 *
 * Phase 4 ③ 加的一件事：**表本身落盘**（`data/memory-state/jobs.json`）。
 *   落的是**账**，不是**运行**：进程死了，跑在里面的子进程与子代理循环也一定死了，
 *   所以水合时任何 running 一律改判 `interrupted` 并留下一行说明 ——
 *   绝不保留 running 冒充「还在跑」（§1.6：没做过的事不许留下做过的气味；界面对此的读法是
 *   「任务还在」然后永远轮询不到结果）。`child` 句柄不入盘（它是引用不是数据）。
 *   本文件仍然零 I/O：落盘由宿主经 `onJobsChanged()` 注册表变更回调完成。
 */

import { utf8Tail } from '../../../src/core-utf8-tail.ts'
export interface AgentJob {
  id: string
  command: string
  description: string
  /** 归属会话（job_list 按会话过滤；未带 sessionId 的调用只能看到无主任务） */
  sessionId?: string
  cwd?: string
  /** interrupted = 应用重启时这条还挂着；它是终态，不是「还在跑」（见文件头） */
  status: 'running' | 'completed' | 'failed' | 'killed' | 'interrupted'
  exitCode?: number
  signal?: string
  startedAt: number
  endedAt?: number
  stdout: string
  stderr: string
  truncated: boolean
  /**
   * 这一条是**前台**跑完的命令，不是谁转出去的。为什么要记这一格：界面想让「一条正在跑的命令」
   * 在执行期间就有输出读数（他们那边命令那行是一边跑一边长的），所以前台也进这张账；
   * 但 `job_list` / 「已结束」那一堆说的是**后台**任务 —— 不加这个旗子，
   * 模型看到的"后台任务清单"会被一串早就跑完的短命令淹没，界面也会把历史命令说成后台任务。
   */
  foreground?: boolean
  /**
   * **谁**发起的这件任务（助手 id）、**哪一次调用**发起的（模型侧 call id）。
   * 形状读实自 Trae CN 的引擎：它一条后台命令同时带 `main_agent_run_id` 与 `source_agent_run_id`
   * （取证偏移 160902961），终止时回 `monitor_id / command_id / killed / kill_error` 四件套（160901655）。
   * 我们此前只有 `sessionId` —— 于是子 agent 转出的命令与主循环转出的命令在这一格里长得一样，
   * 而"谁该为这条还在跑的进程负责"事后问不出来。两格都是**调用方给的事实**，拿不到就留空（不猜）。
   */
  agentId?: string
  callId?: string
  /**
   * 运行中的子进程引用（job_kill 用）。
   * ⚠ `kill()` 的返回值**不能折掉**：Node 的 `ChildProcess.kill()` 回 `boolean`，
   * 而 `false` 说的是"信号没送达"。旧形状写成 `() => void`，于是"没杀掉"在类型层就无法表达 ——
   * `jobs-tools.ts` 那句「已终止」因此可能是假话（`shell-tools.ts` 的注释把这一格点名过没修）。
   * 宿主自己造的句柄可以真的不回话（`void` = 没表态），那种也**不许算成已终止**，见 `jobKillAttempt`。
   */
  child?: JobKillHandle
}

/** 一件任务交给注册表的收口句柄（Node 的 ChildProcess 结构兼容这份） */
export interface JobKillHandle {
  kill: () => boolean | void
  pid?: number
  /** 宿主若能收掉**整棵树**就挂这一格（`shell-tools` 用 `lib/kill-tree` 挂）。
   *  挂着它才谈得上"树停了"；没挂就是单杀，读数不许冒充成 tree。 */
  killTree?: () => boolean
}

/** 一次终止请求的**结论**：说得出杀没杀成、以及凭什么这么说 */
export interface JobKillVerdict {
  /** 只有句柄明确回了 `true` 才算确认 */
  killed: boolean
  /** 有没有可杀的句子句柄 —— 没句柄与杀失败是两件事（水合回来的历史件根本没有进程可杀） */
  hadHandle: boolean
  /** 只有真收了整棵树才带这一格；缺席 = 单杀直接子进程（孙进程可能在跑，这话必须说得出口） */
  mode?: 'tree'
  /** `killed` 为 false 时的那句原因（给人也回给模型，§1.6：不能只说「不行」） */
  reason?: string
  pid?: number
}

/** 落盘形状：去掉 child 句柄，输出各留尾部（整份 64KB × 100 条不是一笔「账」的体量） */
export interface PersistedJob {
  id: string
  command: string
  description: string
  sessionId?: string
  cwd?: string
  status: AgentJob['status']
  exitCode?: number
  signal?: string
  startedAt: number
  endedAt?: number
  stdout: string
  stderr: string
  truncated: boolean
  /** 同 `AgentJob.foreground`：不带着走，重启水合之后界面就会把一条前台命令当成后台件留在「已结束」里 */
  foreground?: boolean
  /** 同 `AgentJob.agentId` / `AgentJob.callId`：发起方是谁、哪一次调用 —— 不落盘就问不出「这条是谁转出去的」 */
  agentId?: string
  callId?: string
  /** 落盘时被裁过尾（与运行期的 64KB 环形截断是两件事，分开标，调用方才能知道少了什么） */
  persistedTruncated?: boolean
}

const PERSIST_OUTPUT_BYTES = 8 * 1024

/** 注册表变更回调（宿主用来防抖落盘）。runtime 自己不碰 fs —— 见文件头的设计约束。 */
type JobsListener = () => void
const listeners = new Set<JobsListener>()
export function onJobsChanged(fn: JobsListener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function markDirty(): void {
  for (const fn of listeners) {
    // 通知坏掉不许把工具调用本身带崩，但必须点名：静默 = 落盘从此不再发生而没人知道
    try { fn() } catch (e) { console.warn('[jobs] 变更通知失败（任务本身不受影响，落盘可能要人工补）：', String(e)) }
  }
}

const MAX_OUTPUT_BYTES = 64 * 1024
const MAX_JOBS = 100

const jobs = new Map<string, AgentJob>()
let seq = 0

/** 追加输出并保尾（行边界对齐，避免截出半个字符） */
export function jobAppend(job: AgentJob, stream: 'stdout' | 'stderr', chunk: string) {
  const target = stream === 'stdout' ? 'stdout' : 'stderr'
  const merged = job[target] + chunk
  const buf = Buffer.from(merged, 'utf8')
  if (buf.length <= MAX_OUTPUT_BYTES) {
    job[target] = merged
    markDirty()
    return
  }
  job.truncated = true
  // 字符边界对齐后再解码（直接 subarray 会把汉字切成 U+FFFD：「验��报告」）
  const sliced = utf8Tail(buf, MAX_OUTPUT_BYTES)
  job[target] = sliced.slice(Math.max(0, sliced.indexOf('\n') + 1))
  markDirty()
}

export function jobRegister(input: Pick<AgentJob, 'command' | 'description' | 'sessionId' | 'cwd' | 'foreground' | 'agentId' | 'callId'>): AgentJob {
  seq += 1
  const job: AgentJob = {
    id: `job_${Date.now().toString(36)}_${seq}`,
    command: input.command,
    description: input.description || '',
    sessionId: input.sessionId,
    cwd: input.cwd,
    status: 'running',
    startedAt: Date.now(),
    stdout: '',
    stderr: '',
    truncated: false,
    ...(input.foreground ? { foreground: true } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.callId ? { callId: input.callId } : {}),
  }
  jobs.set(job.id, job)
  markDirty()
  // 上限保护：最老的已结束任务先淘汰（运行中的不淘汰，防丢 kill 句柄）
  if (jobs.size > MAX_JOBS) {
    for (const [id, j] of jobs) {
      if (jobs.size <= MAX_JOBS) break
      if (!isLive(j.status)) jobs.delete(id)
    }
    // 淘汰也是变更：不落盘的话，内存里没了而盘上还在 = 下一次水合把死任务又捞回来
    markDirty()
  }
  return job
}

export function jobGet(id: string): AgentJob | undefined {
  return jobs.get(String(id || ''))
}

/** 列出任务：优先本会话，其次无主任务；隐藏其它会话的（对齐 dsh 会话隔离） */
export function jobList(sessionId?: string): AgentJob[] {
  const all = [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt)
  if (!sessionId) return all.filter((j) => !j.sessionId)
  return all.filter((j) => !j.sessionId || j.sessionId === sessionId)
}

export function jobMark(job: AgentJob, patch: Partial<Pick<AgentJob, 'status' | 'exitCode' | 'signal' | 'endedAt' | 'child'>>) {
  const wasLive = isLive(job.status)
  Object.assign(job, patch)
  markDirty()
  // 终态是**一件事发生的那一刻**，不是一个可以事后重算的读数：只有「从还活着变成不活着」这一跳
  // 才值得推送（重复 mark 同一个终态不许再推一条，否则模型每回合都被同一句「它结束了」打断）。
  if (wasLive && !isLive(job.status)) pushJobNotice(job)
}

/**
 * 请求终止一件任务，并把**杀没杀掉**当成一个结论交回（，形状读实自对面那条
 * `stop_monitor … killed=…, kill_error=…`，取证偏移 160901655）。判据只在这一处 ——
 * 各写一份就会有一处先学会「调用过 kill() 就等于已终止」，而那正是 `shell-tools.ts` 头注点名没修的那格。
 *
 * 三种「没杀掉」分得开，因为下一步动作不同：
 *  · 没句柄（水合回来的历史件、宿主压根没交进程）⇒ 重试没用，是发起方的形状问题；
 *  · 句柄回 false 或没回话 ⇒ 信号没送达或无从确认，可以重试；
 *  · ESRCH ⇒ 进程早就退了，它不是被这次终止收掉的（终态该由 close/error 那条路说）。
 */
export function jobKillAttempt(job: AgentJob): JobKillVerdict {
  const pid = job.child?.pid
  const withPid = (o: Omit<JobKillVerdict, 'pid'>): JobKillVerdict => (pid !== undefined ? { ...o, pid } : o)
  if (!job.child || typeof job.child.kill !== 'function') {
    return withPid({ killed: false, hadHandle: false, reason: '这条任务没有可用的子进程句柄（多半是重启后从盘上水合回来的历史件）—— 进程早就不归这个进程管了，重试也杀不到它' })
  }
  // 先问句柄能不能收树：能收就收（返回的 ok 说的是"树那一层成没成"），
  // 之后仍然叫一次 kill()，让 Node 的 close/error 那条既有路径照常落地。
  let treeOk = false
  if (typeof job.child.killTree === 'function') {
    try { treeOk = job.child.killTree() === true } catch { treeOk = false }
  }
  try {
    const r = job.child.kill()
    if (r === true) return withPid(treeOk ? { killed: true, hadHandle: true, mode: 'tree' } : { killed: true, hadHandle: true })
    if (treeOk) return withPid({ killed: true, hadHandle: true, mode: 'tree', reason: '树杀送达了，但 kill() 回了 false（父进程可能自己先退了）—— 仍按已终止记' })
    if (r === false) return withPid({ killed: false, hadHandle: true, reason: 'kill() 回了 false：信号没能送达（进程可能已退出，也可能不归我们管）。没有确认它停下来，所以这条仍算 running' })
    return withPid({ killed: false, hadHandle: true, reason: '这个句柄的 kill() 没回话（void）：送达与否无从确认，因此不算已终止' })
  } catch (e) {
    const code = (e as { code?: string } | undefined)?.code
    if (code === 'ESRCH') return withPid({ killed: false, hadHandle: true, reason: '进程已经不在（ESRCH）—— 它不是被这次终止收掉的' })
    return withPid({ killed: false, hadHandle: true, reason: '终止时抛了 ' + (code || '未知错误') + '：' + ((e as Error)?.message || String(e)) + ' —— 不能确认它停下来' })
  }
}

/** 会不会自己再变。running 不算终态（它可能被重启掐断，也可能真的还在跑）。 */
function isLive(status: AgentJob['status']): boolean {
  return status === 'running'
}

// ── 终态推送（2026-10-25 吸收 DSH jobs 的完成通知）──────────────────────────
// 病：`bash run_in_background` 转出去之后，这一回合就结束了，而**没有任何东西再把它说回来** ——
// 模型只能自己记着去调 `job_output`；它忘了（回合已经结束），构建失败就永远躺在这张账里，
// 用户看到的是「助手说它在后台跑，然后没下文了」。
// 做法照抄参照物的语义：任务落到终态那一刻记一条待推送，**下一回合开跑前**灌给模型一次，
// 灌过即清（推送是一次性的，不是常驻读数 —— 常驻的那一份是 `job_list` / 界面那块板）。
// 三条边界：① 前台命令不推（它本来就在同一回合里回过话）；② 没归属会话的不推（没人听）；
// ③ 重启水合改判的 `interrupted` 不走这里（那是账本校正，不是「刚刚发生了什么事」）。
const notices = new Map<string, string[]>()
const dropped = new Map<string, number>()
/** 一个会话最多攒几条：后台件刷屏不该把每回合的附属件变成一条长列队 */
const MAX_NOTICES_PER_SESSION = 6

/** 尾部只带三行：推送要让模型**知道发生了什么并决定下一步**，不是把输出再抄一遍（全文有 `job_output`） */
const NOTICE_TAIL_LINES = 3

function tailLines(text: string): string[] {
  return (text || '').replace(/\s+$/, '').split('\n').filter((l) => l.trim() !== '').slice(-NOTICE_TAIL_LINES)
}

function jobNoticeText(job: AgentJob): string {
  const dur = ((job.endedAt ?? Date.now()) - job.startedAt) / 1000
  const verdict = job.status === 'completed' ? `已完成（exit ${job.exitCode ?? 0}）`
    : job.status === 'killed' ? `已终止（${job.signal || 'SIGTERM'}）`
    : job.status === 'interrupted' ? '被应用退出中断（没有结论）'
    : `失败（exit ${job.exitCode ?? 1}）`
  const lines = [
    `【后台任务收尾】${job.id} ${verdict}，用时 ${dur.toFixed(1)}s：${job.description || job.command}`,
    ...tailLines(job.stdout).map((l) => `  stdout│ ${l}`),
    ...tailLines(job.stderr).map((l) => `  stderr│ ${l}`),
    `完整输出用 job_output(job_id="${job.id}") 取（这一句只带尾部 ${NOTICE_TAIL_LINES} 行）。这条任务只推送这一次。`,
  ]
  return lines.join('\n')
}

function pushJobNotice(job: AgentJob): void {
  if (job.foreground) return
  const key = String(job.sessionId || '')
  if (!key) return
  const q = notices.get(key) || []
  q.push(jobNoticeText(job))
  if (q.length > MAX_NOTICES_PER_SESSION) {
    // 挤出去的那几条不许静默消失：记一笔数，取的时候一并说清「还有 N 条没推」
    dropped.set(key, (dropped.get(key) || 0) + (q.length - MAX_NOTICES_PER_SESSION))
    notices.set(key, q.slice(-MAX_NOTICES_PER_SESSION))
  } else {
    notices.set(key, q)
  }
}

/**
 * 取走（并清空）这一会话攒下的收尾推送。
 * @param jobId 只取这一条任务的（`job_output` 用：它刚把这份输出当面交给模型，就不必再推一遍）
 */
export function drainJobNotices(sessionId?: string, jobId?: string): string[] {
  const key = String(sessionId || '')
  if (!key) return []
  if (!jobId) {
    const out = notices.get(key) || []
    notices.delete(key)
    const d = dropped.get(key) || 0
    dropped.delete(key)
    if (d > 0) out.push(`【后台任务收尾】此前还有 ${d} 条任务结束没来得及逐条推送 —— 用 job_list 看这一会话的后台任务。`)
    return out
  }
  const q = notices.get(key) || []
  const hit = q.filter((n) => n.includes(`】${jobId} `))
  if (hit.length) notices.set(key, q.filter((n) => !hit.includes(n)))
  return hit
}

/** 中断说明的唯一措辞：水合时写进 stderr，界面上就靠这一行说清「这不是它的结论」 */
export const INTERRUPT_NOTE = '[interrupted: 应用在这条任务跑完之前退出了 —— 它不是已完成，也没有结论；需要它请重新发起]'

/** 落盘快照：剥掉 child 句柄（它是引用不是数据），两路输出各裁到尾部。 */
export function jobSnapshot(): PersistedJob[] {
  const clip = (v: string): [string, boolean] => {
    const buf = Buffer.from(v || '', 'utf8')
    if (buf.length <= PERSIST_OUTPUT_BYTES) return [v || '', false]
    const s = utf8Tail(buf, PERSIST_OUTPUT_BYTES)
    return [s.slice(Math.max(0, s.indexOf('\n') + 1)), true]
  }
  return [...jobs.values()].map((j) => {
    const [out, o1] = clip(j.stdout)
    const [err, o2] = clip(j.stderr)
    const p: PersistedJob = {
      id: j.id, command: j.command, description: j.description,
      sessionId: j.sessionId, cwd: j.cwd, status: j.status,
      exitCode: j.exitCode, signal: j.signal,
      startedAt: j.startedAt, endedAt: j.endedAt,
      stdout: out, stderr: err, truncated: j.truncated || o1 || o2,
      ...(j.foreground ? { foreground: true } : {}),
      ...(j.agentId ? { agentId: j.agentId } : {}),
      ...(j.callId ? { callId: j.callId } : {}),
    }
    if (o1 || o2) p.persistedTruncated = true
    return p
  })
}

/**
 * 水合：把盘上那份放回内存。**running 一律改判 interrupted**。
 * 这不是保守，是事实：进程没了，跑在里面的子进程与子代理循环必然也死了；
 * 保留 running 会让调用方永远轮询一个不会来的结果（的 job_output 就是这么被读的）。
 */
export function jobHydrate(list: unknown): { restored: number; interrupted: number } {
  const items = Array.isArray(list) ? (list as PersistedJob[]) : []
  let interrupted = 0
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !String((raw as { id?: string }).id || '')) continue
    const j = raw as PersistedJob
    const wasLive = isLive(j.status)
    if (wasLive) interrupted += 1
    const job: AgentJob = {
      id: String(j.id), command: String(j.command || ''), description: String(j.description || ''),
      sessionId: j.sessionId, cwd: j.cwd, status: wasLive ? 'interrupted' : j.status,
      exitCode: j.exitCode, signal: j.signal,
      startedAt: Number(j.startedAt) || Date.now(),
      endedAt: wasLive ? Date.now() : j.endedAt,
      stdout: String(j.stdout || ''),
      stderr: wasLive ? (j.stderr ? `${j.stderr}\n${INTERRUPT_NOTE}` : INTERRUPT_NOTE) : String(j.stderr || ''),
      truncated: !!j.truncated,
      ...(j.foreground ? { foreground: true } : {}),
      ...(j.agentId ? { agentId: String(j.agentId) } : {}),
      ...(j.callId ? { callId: String(j.callId) } : {}),
    }
    jobs.set(job.id, job)
  }
  return { restored: jobs.size, interrupted }
}

/** 一次性格式化给人看/给模型看的文本（job_output 用） */
export function jobRender(job: AgentJob, opts: { wait?: boolean } = {}): string {
  const dur = (job.endedAt ?? Date.now()) - job.startedAt
  const head = [
    `job ${job.id} [${job.status}] ${job.description ? `— ${job.description}` : ''}`.trim(),
    `command: ${job.command}`,
    `elapsed: ${(dur / 1000).toFixed(1)}s`,
  ]
  const parts = [...head]
  if (job.stdout.trim()) parts.push(`[stdout]\n${job.stdout.replace(/\s+$/, '')}`)
  if (job.stderr.trim()) parts.push(`[stderr]\n${job.stderr.replace(/\s+$/, '')}`)
  if (job.truncated) parts.push('[output truncated; showing the tail]')
  if (job.status === 'running') {
    parts.push(opts.wait ? '[still running after wait]' : '[still running — call job_output again later to poll]')
  } else if (job.status === 'completed') {
    parts.push(`[exit code: ${job.exitCode ?? 0}]`)
  } else if (job.status === 'interrupted') {
    // 放在最后一行：调用方（模型或外部控制者）轮询到这条时必须先看到「它没有结论」
    parts.push('[上次运行中断 — 应用在它跑完之前退出了；这不是它的结论，需要请重新发起]')
  } else if (job.status === 'killed') {
    parts.push(`[killed by signal: ${job.signal || 'SIGTERM'}]`)
  } else {
    parts.push(`[exit code: ${job.exitCode ?? 1}]`)
  }
  return parts.join('\n')
}
