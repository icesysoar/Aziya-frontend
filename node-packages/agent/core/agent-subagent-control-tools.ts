/**
 * subagent-control-tools.ts — 分身树管控四件（对齐 dsh 的
 * list_agents / send_message / interrupt_agent / wait_agent）。
 *
 * 本件们读/写的是同一进程里的 `subagent-tree.ts`（分身树账），直接调用，不走宿主
 * （不是"落盘数据"，是进程内运行态；同 in-memory 的 jobs-registry / subagent-registry）。
 * 前台/后台的注册各自在自己的委派件里发生；这里只读那棵树 + 对 job 面做轮询/终止。
 *
 * 命名口径：按用户裁定，"子代理"在体验上 = **助手的分身**（分裂出来的独立上下文）。
 * 工具名用 dsh 口径（model 是同一个，用它认得的名字）；描述用中文"分身"说法。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import {
  listSubAgents,
  messageSubAgent,
  interruptSubAgent,
  waitForSubAgent,
} from './agent-subagent-tree.ts'
// 团队收件箱（对齐 DSH：send_message 的 teammates 臂 = 投收件箱）。宿主注入，node:fs 不进浏览器包。
import { teamBoardSend } from './agent-team-task-tools.ts'
/** 把一行分身节点拼成给人看的展示（list_agents 用） */
function rowOf(node: {
  description: string
  status: string
  kind: 'foreground' | 'background'
  depth?: number
  jobId?: string
  childId?: string
}): string {
  const marker = node.kind === 'background' ? '◎ 后台' : '● 前台'
  const extra = node.jobId ? `job_id=${node.jobId}` : node.childId ? `childId=${node.childId}` : ''
  return `${marker}「${node.description}」[${node.status}]（深度 ${node.depth ?? 0})${extra ? ` · ${extra}` : ''}`
}

/** 解析一个非负整数毫秒，解析不了回落默认值 */
function positiveMs(v: unknown, def = 60000): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : def
}

const list_agents_tool: AgentTool = {
  name: 'list_agents',
  description:
    '列你这位助手目前派出去的分身（subagent / subagent_job 都会登记进去）。' +
    '前台分身是你这回合正等它做完的；后台分身是异步 job 化、跑着不占你回合的。' +
    '每项带状态和它的 id：要等它结论用 wait_agent、要打断用 interrupt_agent、' +
    '接上完的前台分身用 send_message（它做完才给 childId）。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  async execute(_args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const list = listSubAgents(ctx?.agentId, 24)
    if (list.length === 0) {
      return { __text: '你这位助手现在没有登记里的分身（没派出去任何正在跑或已完的子 agent）。' }
    }
    const lines = list.map((n) => rowOf(n))
    return {
      __text: `你这位助手目前登记 ${list.length} 个分身：\n${lines.join('\n')}`,
      __structured: { count: list.length },
    }
  },
}

const send_message_tool: AgentTool = {
  name: 'send_message',
  description:
    '给一位成员发消息。目标二选一：① 你派出去的分身（先 list_agents 拿名字或 id）—— ' +
    '它做完的前台分身可续问（接它上一轮查到的往下答）；还在跑的或 job 化后台分身"听不进"你这一句，' +
    '要它按新信息重跑就重派（subagent / subagent_job）。② 团队板上另一位成员（按名字）—— ' +
    '消息进**它的收件箱**，它下次 team_inbox_read 会读到；团队板关着时这条会报 TEAM_DISABLED。' +
    '任务状态变化不会自动通知任何人 —— 要某位成员对一张卡动手，就在消息里说清（附 team_task_get 的详情）。',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: '分身名 / job_id / childId（list_agents 回的），或团队板上另一位成员的名字' },
      message: { type: 'string', description: '要发给它的话（追问 / 新信息 / 请它认领哪张卡）' },
      parent_message_id: { type: 'string', description: '可选：这条消息回复收件箱里的哪一条（树形线程用，team_inbox_read 里那个 id）' },
    },
    required: ['agent', 'message'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const agent = String(args?.agent || '')
    const message = String(args?.message || '')
    const r = messageSubAgent(agent, message)
    // 不是自己派的分身（找不到这个名字）⇒ 按团队成员投收件箱（对齐 DSH：teammates = 收件箱投递）。
    // 找到了但那三条"听不进/没法说"的落点保持原话 —— 那是本仓的诚实边界，不假装塞话。
    if (r.notFound) {
      const team = await teamBoardSend({
        agentId: ctx?.agentId,
        to: agent,
        content: message,
        parentId: String(args?.parent_message_id || '') || undefined,
      })
      return { __text: team.text }
    }
    return { __text: r.text }
  },
}

const interrupt_agent_tool: AgentTool = {
  name: 'interrupt_agent',
  description:
    '终止一个分身（必须是这位助手派出去的；先 list_agents）。' +
    '后台 job 化分身真的收掉，"杀没杀"如实交回（没句柄 / 没送达 / 进程已退 三种分得开）；' +
    '前台分身正阻塞你这一回合，没有"一边等一边打断"的落点 —— 要真终止就停止整个会话。' +
    '已完成的分身没有可终止的东西（如实说）。',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: '分身名（短标签）或 job_id（list_agents 回的那个）' },
    },
    required: ['agent'],
  },
  async execute(args: Record<string, unknown>, _ctx?: ToolExecutionContext) {
    const v = interruptSubAgent(String(args?.agent || ''))
    return {
      __text: `终止尝试结果（${v.killed ? '已终止' : '没杀掉'}）：${v.reason}`,
    }
  },
}

const wait_agent_tool: AgentTool = {
  name: 'wait_agent',
  description:
    '等一个分身的结论（必须是这位助手派出去的；先 list_agents）。' +
    '后台 job 化分身：按 timeoutMs（默认 60000 毫秒，0=只回当前读数）轮询它做完，回全文结论；' +
    '没做完超时就 [still running]，再调一次继续等。前台分身：正阻塞你拿不到结论（会回你下一句），' +
    '或已完回 lastText。',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: '分身名（短标签）或 job_id（list_agents 回的那个）' },
      timeoutMs: { type: 'number', description: '最多等多久（毫秒）；默认 60000，0=立即回当前读数不等' },
    },
    required: ['agent'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const timeoutMs = positiveMs(args?.timeoutMs)
    try {
      const r = await waitForSubAgent(String(args?.agent || ''), timeoutMs, ctx?.signal)
      if (r.finished) {
        return { __text: r.text }
      }
      return { __text: `没等到结论：${r.text}` }
    } catch {
      return { __text: '等分身被中止了（你的回合被停掉了），没等完它的结论。' }
    }
  },
}

export const subAgentControlTools: AgentTool[] = [
  list_agents_tool,
  send_message_tool,
  interrupt_agent_tool,
  wait_agent_tool,
]
