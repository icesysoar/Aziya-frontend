/**
 * subagent-job-tool.ts — 外部工具面的子代理委派件 `subagent_job`（），注册进 `createAgentTools()` 静态表。
 * 执行 = 后端起**一次性子 agent-loop**，job 化后台跑（复用 jobs-registry 三件套）：立即返回 job_id，输出走 job_output 轮询
 * —— 子循环多轮耗时几十秒起步，同步 HTTP 必挂死。模型通道 = executeGraph 单 LLM 节点（与群聊 scheduler 同一装配口），
 * 模型取该助手档案 chatModel；agentId 进引擎装配口吃人格/记忆/基因（与单聊同一消费链，不重抄第二套装配）。
 * 工具面 = 全量静态表**剔除 subagent / ask_user_question**：前者封死「子再派孙」的递归黑洞，后者无 UI 宿主只会拿到诚实错误。
 * 白名单/权限：agentToolsAllow 与 perms 原样透传进引擎 ⇒ 子代理继承父的闸、不扩权（与前端版 subagent-tool.ts 同口径）。
 * 与注入件的分工（**两个名字，一件一义**）：`subagent` = 父会话模型循环里的注入件，runner 是前端闭包（同步前台跑，父拿结论，
 * 住在 `node-packages/llm-call/subagent-tool.ts`）；本件 = 外部控制者 / HTTP 工具面的后台件。两者都不标 requiresNetwork。
 * 本件标 dangerous：委派烧真 token 且子工具链全开，与 workflow_run 同级由双维闸管住；未注册宿主 = 诚实抛错（§1.6）。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { jobRegister, jobMark, jobAppend, jobRender, type AgentJob } from '../../task/core/task-jobs-registry.ts'
// G8: 后台分身要登记进分身树（list_agents 能看到、wait/interrupt 能管到），注册在 spawn 处、收口在 job 终态处
import { registerSubAgent, setSubAgentStatus, findSubAgent } from './agent-subagent-tree.ts'
/** 子代理并发上限（对齐前端会话侧 maxActive=8；本计数独立于前端版，跨会话共享） */
const MAX_ACTIVE = 8

/** 后端登记的子代理执行实现（server.ts 启动时注册；未注册 = 诚实抛错，§1.6） */
export interface SubagentJobHost {
  runSubagentJob(req: SubagentJobRequest): Promise<void>
}

export interface SubagentJobRequest {
  /** 已注册的 job —— 宿主用 jobAppend 写结论/错误、jobMark 收口 */
  job: AgentJob
  /** 完整自包含任务书（子代理只看它，不共享任何会话历史） */
  prompt: string
  /** 身份：子代理继承该助手的 persona/记忆/白名单（缺省 = 无档案裸跑） */
  agentId?: string
  sessionId?: string
  cwd?: string
  /**
   * agent-preset（对齐 DSH tool-subagent 的 `agent_preset`）：孩子换**另一位助手的人格**跑
   * （档案 id 或名字）。宿主用 resolvePresetAgent 校验，解析不出 = 报错列出可用名。
   */
  preset?: string
  /** 权限档原样透传进子循环（引擎消费口与单聊同一处） */
  perms?: { allowTools?: boolean; allowNetwork?: boolean }
  /** 档案级白名单原样透传（b：父没批的危险工具，子也不能批） */
  agentToolsAllow?: unknown
  signal?: AbortSignal
}

/**
 * 解析 agent_preset → 预设助手档案（对齐 DSH allowedAgentPresets 的校验位）。
 * 按 id 精确命中优先，再按名字（大小写不敏感）；解析不出 = 诚实报错并列出可用名，
 * 不悄悄回落父身份（模型以为换了人格，结果还是同一个 —— 那是 §1.6 的假话）。
 */
export function resolvePresetAgent(
  preset: string | undefined,
  configs: Record<string, { name?: unknown } | undefined> | undefined,
): { id: string; name: string; error?: string } {
  const p = String(preset || '').trim()
  if (!p) return { id: '', name: '', error: '' }
  const table = (configs ?? {}) as Record<string, { name?: unknown } | undefined>
  if (table[p]) return { id: p, name: String(table[p]?.name ?? '') || p, error: '' }
  const lower = p.toLowerCase()
  for (const [id, cfg] of Object.entries(table)) {
    const name = String(cfg?.name ?? '').trim().toLowerCase()
    if (name && name === lower) return { id, name: String(cfg?.name ?? ''), error: '' }
  }
  const available = Object.entries(table)
    .map(([id, cfg]) => `${String(cfg?.name ?? '') || '(未命名)'}(${id})`)
    .slice(0, 12)
    .join('、')
  return {
    id: '',
    name: '',
    error: `agent_preset "${p}" 解析不出助手（按 id 与名字都对不上）。可用的预设：${available || '（当前一台助手都没有）'}`,
  }
}

let host: SubagentJobHost | null = null

/** 后端注册子代理执行实现（传 null 可注销，测试/降级用） */
export function registerSubagentJobHost(h: SubagentJobHost | null): void {
  host = h
}

function needHost(): SubagentJobHost {
  if (!host) throw new Error('子代理执行面未注册（本宿主没有后端 agent-loop 装配）')
  return host
}

/** 当前活跃的后台子代理数（测试与观测用） */
export function activeSubagentJobs(): number {
  return activeJobs
}

let activeJobs = 0

export const subagentJobTool: AgentTool = {
  // 2026-09-28 改名：这件过去叫 `subagent`，与会话侧注入件**同名**。`createRemoteTools()` 映射的是
  // 整套 `createAgentTools()`，而 `call-llm.ts` 在其后又 push 一份同名注入件 ⇒ 提交给模型的 schema
  // 里有两个 `subagent`，而 `agent-loop.ts` 的解析是 `tools.find(name)`（取第一个）——
  // 于是会话里点「派个子代理」命中的是这件后台版：立即回一句 job_id，父模型永远拿不到结论，
  // 那份前台 runner 成了从未被命中的死代码。一个工具名只能有一个语义，故后台版改叫 `subagent_job`。
  name: 'subagent_job',
  description:
    '把一个自包含任务委派给一次性子代理（后台运行）：它在独立上下文里工作，看不到本会话历史，' +
    'prompt 必须是完整任务书（背景、目标、期望输出全写进去）。立即返回 job_id，用 job_output(job_id, wait=true) 等结论；' +
    '你收到的是它的最终结论，不是中间步骤。多个互不依赖的子任务可并行委派。',
  parameters: {
    type: 'object',
    properties: {
      description: { type: 'string', description: '任务短标签（3-5 个词，用于展示）' },
      prompt: {
        type: 'string',
        description: '给子代理的完整、自包含任务书 —— 它不共享本会话上下文，所有它需要的信息都要写进来',
      },
      agent_preset: {
        type: 'string',
        description: '可选：让这个子代理用**另一位助手的人格**跑（档案 id 或名字）。孩子的系统提示与模型都取预设那位；不填 = 用你自己（job 化时= agentId 档案）的身份',
      },
    },
    required: ['description', 'prompt'],
  },
  // 危险件：委派会烧真 token 且子工具链全开 —— 进双维审批闸（会话批准 ∧ 档案 tools.allow），
  // 与 workflow_run 同级。前端会话侧注入的同名件不带 dangerous 是 dsh 口径（子与父共享同一
  // 审批闸、委派本身不扩权）；HTTP 面没有父会话审批上下文，必须自己站进闸里。
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const prompt = String(args?.prompt || '').trim()
    if (!prompt) throw new Error('prompt 不能为空（子代理只认任务书，它看不到本会话）')
    const description = String(args?.description || '').trim() || prompt.slice(0, 30)
    const preset = String(args?.agent_preset || '').trim() || undefined
    if (ctx?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
    if (activeJobs >= MAX_ACTIVE) {
      throw new Error(`并行子代理已达上限（${MAX_ACTIVE}）——等待现有子代理结束后再委派`)
    }
    const h = needHost()
    const job = jobRegister({
      command: `subagent_job: ${description}`,
      description: description || '子代理委派',
      sessionId: ctx?.sessionId,
      agentId: ctx?.agentId,
      callId: ctx?.callId,
      cwd: ctx?.cwd,
    })
    activeJobs++
    // G8：登记进分身树（派出来即登记 = running；job 终态时收口）。job 终态那一刻才算"发生了"。
    const node = registerSubAgent({
      kind: 'background',
      description,
      agentId: ctx?.agentId || undefined,
      sessionId: ctx?.sessionId || undefined,
      callId: ctx?.callId || undefined,
      jobId: job.id,
      depth: 0,
      ...(preset ? { preset } : {}),
    })
    // 发射后不管：子循环耗时不可控（真模型几十秒起步），同步等待会挂死工具轮次；
    // 结果进 job（stdout=结论 / stderr=错误），控制器用 job_output 轮询。
    void (async () => {
      try {
        await h.runSubagentJob({
          job,
          prompt,
          agentId: ctx?.agentId || undefined,
          sessionId: ctx?.sessionId || undefined,
          cwd: ctx?.cwd || undefined,
          ...(preset ? { preset } : {}),
          perms: ctx?.perms,
          agentToolsAllow: ctx?.agentToolsAllow,
          signal: ctx?.signal,
        })
        if (job.status === 'running') jobMark(job, { status: 'completed', exitCode: 0, endedAt: Date.now() })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        try { jobAppend(job, 'stderr', `子代理执行失败: ${msg}\n`) } catch { /* job 已被淘汰 */ }
        if (job.status === 'running') jobMark(job, { status: 'failed', exitCode: 1, endedAt: Date.now() })
      } finally {
        activeJobs--
        // G8 收口：只把"还在跑"的 node 抄成 job 终态；已 interrupt 收口（killed）的不覆盖 ——
        // 免得进程退出那趟把"它被停了"改判成"它跑完了"（§1.6 不说反话）
        const cur = findSubAgent(node.id)
        if (cur && cur.status === 'running') {
          setSubAgentStatus(node.id, {
            status: job.status === 'running' ? 'completed' : job.status,
            lastText: jobRender(job).slice(0, 2000),
          })
        }
      }
    })()
    // 人话给人看，`__structured` 给程序读（外部控制者不必再正则散文字取任务号 ——
    // 由 mock/routes-llm.ts 的 packToolResult 透传成响应里的 `structured` 字段）
    return {
      __text: `子代理已启动 job_id=${job.id}（${description}）。用 job_output(job_id="${job.id}", wait=true) 等待结论。`,
      __structured: { job_id: job.id, description },
    }
  },
}
