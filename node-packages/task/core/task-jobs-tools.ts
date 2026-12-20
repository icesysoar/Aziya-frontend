/**
 * jobs-tools.ts — 后台任务三件套（platform-08-1 V8，对齐 dsh packages/jobs/tool-jobs）
 * ============================================================================
 * `job_list`  列出本会话的后台任务与状态
 * `job_output` 读任务输出（可选 wait 轮询 + 超时）
 * `job_kill`  终止运行中的任务
 *
 * 与 dsh 的语义差异（诚实标注）：dsh 的任务由统一作业系统托管（跨进程可恢复）；
 * 本实现是**后端进程内存态** —— mock-server / 主进程重启后任务列表清空（进程本身也没了）。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { jobAppend, jobGet, jobKillAttempt, jobList, jobMark, jobRender, drainJobNotices } from './task-jobs-registry.ts'
const WAIT_MAX_MS = 120_000

/** job_list — 列出后台任务 */
export const jobListTool: AgentTool = {
  name: 'job_list',
  description: 'List background jobs started with bash run_in_background, newest first. Returns each job id, status (running/completed/failed/killed), command and elapsed time.',
  parameters: { type: 'object', properties: {}, required: [] },
  execute(_args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    // 只报**特意转出去**的那些。这件工具的自述是 "jobs started with bash run_in_background"，
    // 而前台命令现在也会进这张账（只为"跑的时候界面上看得到输出"）—— 混进来的话，
    // 模型会看到一串早就跑完的短命令，而这句话变成假话。旗子由 `AgentJob.foreground` 说。
    const list = jobList(ctx?.sessionId).filter((j) => !j.foreground)
    if (!list.length) return { __text: '当前没有后台任务。' }
    const lines = list.map((j) => {
      const dur = ((j.endedAt ?? Date.now()) - j.startedAt) / 1000
      return `${j.id}  [${j.status}]  ${dur.toFixed(1)}s  ${j.description || j.command}`
    })
    return { __text: `后台任务 ${list.length} 个：\n${lines.join('\n')}` }
  },
}

/** job_output — 读取任务输出（可轮询等待） */
export const jobOutputTool: AgentTool = {
  name: 'job_output',
  description:
    'Read the output of a background job. Returns stdout/stderr (tail) plus a status marker. ' +
    'Set wait=true to block until the job finishes or the timeout expires — useful right after starting a build/test.',
  parameters: {
    type: 'object',
    properties: {
      job_id: { type: 'string', description: 'bash run_in_background 返回的任务 id' },
      wait: { type: 'boolean', description: 'true = 阻塞等待任务结束（或超时）再返回' },
      timeout_ms: { type: 'number', description: 'wait=true 时的最长等待毫秒（默认 30000，上限 120000）' },
    },
    required: ['job_id'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const job = jobGet(String(args.job_id || ''))
    if (!job) {
      const known = jobList(ctx?.sessionId).map((j) => j.id).join(', ') || '（无）'
      throw new Error(`未知任务 "${String(args.job_id || '')}"（当前可见任务: ${known}）`)
    }
    const wait = args.wait === true || args.wait === 'true'
    if (wait && job.status === 'running') {
      const timeoutMs = Math.min(WAIT_MAX_MS, Math.max(500, Number(args.timeout_ms) || 30_000))
      const deadline = Date.now() + timeoutMs
      while (job.status === 'running' && Date.now() < deadline) {
        if (ctx?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
        await new Promise((r) => setTimeout(r, 300))
      }
    }
    // 它已经把这份输出当面交给模型了 ⇒ 同一件事不必在下一回合开头再推送一遍
    // （只清这一条任务的，别的照旧）。
    if (job.sessionId && job.status !== 'running') drainJobNotices(job.sessionId, job.id)
    return { __text: jobRender(job, { wait }) }
  },
}

/** job_kill — 终止任务（终止性操作） */
export const jobKillTool: AgentTool = {
  name: 'job_kill',
  description:
    'Kill a running background job by id. It signals the job\'s **direct** child process only — grandchildren may ' +
    'keep running (this host spawns the shell one level deeper). The reply says whether the kill was confirmed; ' +
    'an unconfirmed kill leaves the job running instead of pretending it stopped.',
  parameters: {
    type: 'object',
    properties: {
      job_id: { type: 'string', description: '要终止的任务 id' },
      reason: { type: 'string', description: '终止原因（记录用）' },
    },
    required: ['job_id'],
  },
  dangerous: true,
  execute(args: Record<string, unknown>) {
    const job = jobGet(String(args.job_id || ''))
    if (!job) throw new Error(`未知任务 "${String(args.job_id || '')}"`)
    if (job.status !== 'running') return { __text: `job ${job.id} 已结束（${job.status}），无需终止。` }
    const v = jobKillAttempt(job)
    if (!v.killed) {
      // **不改终态**：把它标成 killed 就是替一条还在跑的进程宣布结束（§1.6），而模型下一步会据此继续走。
      // 留一行可见交代在 stderr 上：这一条同时在 `job_output` 与界面那块读数里说得出「我问过、没确认」。
      jobAppend(job, 'stderr', `[kill 未确认] ${v.reason || '原因未知'}`)
      return { __text: `job ${job.id} 未被确认终止 —— ${v.reason}。它现在仍是 running：可重试 job_kill，或由发起方给它一条真正的收口句柄。` }
    }
    jobMark(job, { status: 'killed', signal: 'SIGTERM', endedAt: Date.now() })
    const scope = v.mode === 'tree'
      ? '整棵进程树已收（taskkill /T）'
      : '注意这只收到直接子进程，孙进程可能还在跑'
    return { __text: `job ${job.id} 已终止（pid ${v.pid ?? '未知'}，原因：${String(args.reason || '未说明')}）。${scope}。` }
  },
}
