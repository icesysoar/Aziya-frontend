/**
 * team-task-tools.ts — 共享团队板工具面（G9 + 收件箱族，对 DSH `agent-team`）：
 *   team_task_create / team_task_list / team_task_get / team_task_update
 *   + team_mode_set（团队模式开关）+ team_inbox_read（收件箱消费）。
 * ============================================================================
 * 命名硬规则：本族用 `team_task_*`，不与个人待办的 `todo_*`（session 任务账）
 * 撞名（同名会让一件永远调不到），也与项目任务账 `task_*` 分开 —— 三个概念三组工具。
 *
 * 宿主注入（同 task-tools.ts 那套纪律）：执行器层只持函数引用，实现由 mock/server.ts
 * 启动时经 `registerTeamTaskStoreHost` 登记（直接 import shared-team-store 会把 node:fs
 * 拖进浏览器包）；渲染层无宿主就诚实抛「未注册」，不静默返回空（§1.6）。
 *
 * 对齐 DSH 的语义要点：
 *  · **模式闸**：板默认关（team-default-enabled）；`team_mode_set` 只许顶层（root，TEAM_LEAD_REQUIRED）；
 *    task/message 全族在关着时回 TEAM_DISABLED。
 *  · **收件箱**：send_message 给团队成员 = 入对方收件箱；team_inbox_read 消费（读即标已读）。
 *    任务变化**不**产生收件箱消息 —— 要人动手就用 send_message 说一声（DSH 同一句纪律）。
 *  · **reassign 定向**（team-targets）：只许顶层把任务指给成员（或摘回无主）；
 *    其余成员自己 claim ready 的卡。
 *  · **归档**（historical-records）：delete = 墓碑（status=deleted），list 默认滤掉，
 *    include_archived 连墓碑一起列；消息永久留档可翻旧账。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
// 形状只此一处定义（core-shared-team-store.ts 是团队板记录的本体）。这里用 `import type` ——
// 本文件从前自己写了一遍同样的形状；而且它按口径不许 runtime import store（会把 node:fs 拖进浏览器包），
// 所以类型走 import type（求值期被擦掉），不违反那条纪律。
import type { TeamTask, TeamTaskStatus, TeamTaskUpdateResult, TeamTaskListFilter } from '../../../src/core-shared-team-store.ts'

export interface TeamTaskCreate {
  subject: string
  description: string
  blockedBy?: string[]
  writeScopes?: string[]
}

export interface TeamTaskListResult {
  tasks: TeamTask[]
  error: string
  cursor: string
}

// TeamTaskUpdateResult 与 TeamTaskListFilter 的形状不再在这里写第二份（读 store 那一处）

export interface TeamTaskUpdateArgs {
  action: 'claim' | 'release' | 'edit' | 'set_dependencies' | 'complete' | 'reopen' | 'reassign' | 'delete'
  expectedRevision: number
  owner?: string
  subject?: string
  description?: string
  writeScopes?: string[]
  blockedBy?: string[]
}

export interface TeamMessageView {
  id: string
  from: string
  to: string
  content: string
  parentId: string
  createdAt: number
  deliveredAt: number
  consumedAt: number
}

/** 团队板宿主（实现住 shared-team-store / server.ts；agentId 由宿主解析成成员名） */
export interface TeamTaskStoreHost {
  create(args: TeamTaskCreate): Promise<{ task: TeamTask; error: string }>
  list(filter?: TeamTaskListFilter): Promise<TeamTaskListResult>
  get(id: string): Promise<{ task: TeamTask | null; error: string }>
  update(id: string, args: TeamTaskUpdateArgs): Promise<TeamTaskUpdateResult>
  /** 团队模式当前档 */
  mode(): Promise<{ enabled: boolean; updatedAt: number; error: string }>
  /** 切模式（isLead = 顶层会话；只 root 能切） */
  setMode(enabled: boolean, isLead: boolean): Promise<{ ok: boolean; enabled: boolean; reason?: string; code?: string }>
  /** 给成员收件箱投一条（from 由宿主按 agentId 解析成名字） */
  send(args: { agentId?: string; to: string; content: string; parentId?: string }): Promise<{ message: TeamMessageView | null; error: string }>
  /** 读自己的收件箱（缺省只回未读、不消费；includeConsumed 翻旧账） */
  inbox(args: { agentId?: string; includeConsumed?: boolean }): Promise<{ messages: TeamMessageView[]; error: string }>
  /** 消费一批消息（team_inbox_read 渲染完那批未读后调用；读与消费分开 = 屏上能如实标「未读」） */
  consume(args: { agentId?: string; ids: string[] }): Promise<{ consumed: number; error: string }>
}

let host: TeamTaskStoreHost | null = null
export function registerTeamTaskStoreHost(h: TeamTaskStoreHost | null): void {
  host = h
}
function needHost(): TeamTaskStoreHost {
  if (!host) throw new Error('共享团队板宿主未注册（team_* / 收件箱只在带后端的进程内可用）')
  return host
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined
}
function arr(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x ?? '')).filter((x) => x !== '') : []
}

/** 顶层判定：调用方深度 0（或宿主没给深度）= root。子代理不属于 root（对齐 TEAM_LEAD_REQUIRED）。 */
function isLeadCall(ctx?: ToolExecutionContext): boolean {
  return (Number(ctx?.subagentDepth) || 0) === 0
}

/** 一行任务读数（墓碑如实标） */
function row(t: TeamTask): string {
  const deps = t.blockedBy.length ? `依赖 ${t.blockedBy.join(', ')}` : ''
  const scope = t.writeScopes.length ? `写域 ${t.writeScopes.slice(0, 3).join(', ')}${t.writeScopes.length > 3 ? '…' : ''}` : ''
  const owner = t.owner ? `负责人 ${t.owner}` : '(无人认领)'
  const tomb = t.status === 'deleted' ? ' · 已归档(墓碑)' : ''
  return `- [${t.id}] ${t.subject} · ${t.status}${tomb} · ${owner} · rev ${t.revision}${deps ? ' ' + deps : ''}${scope ? ' ' + scope : ''}`
}

/** 一行消息读数（有 parentId 时缩进一格 = 树形线程可读） */
function msgRow(m: TeamMessageView, depth: number): string {
  const pad = '  '.repeat(depth)
  const meta = m.consumedAt ? '已读' : '未读'
  return `${pad}- [${m.id}] ${m.from} → ${m.to} (${meta})：${m.content}`
}

/** 把 host 的消息按 parentId 组成线程（顶层在前、回复缩进），返回行 */
function threadLines(messages: TeamMessageView[]): string[] {
  const byParent = new Map<string, TeamMessageView[]>()
  for (const m of messages) {
    const key = m.parentId || ''
    const list = byParent.get(key) ?? []
    list.push(m)
    byParent.set(key, list)
  }
  const lines: string[] = []
  const emit = (m: TeamMessageView, depth: number): void => {
    lines.push(msgRow(m, depth))
    for (const child of byParent.get(m.id) ?? []) emit(child, depth + 1)
  }
  for (const top of byParent.get('') ?? []) emit(top, 0)
  // 防环：没被挂上的（父不在过滤集里）按平铺补在后面
  const emitted = new Set(lines.map((l) => l.match(/\[(msg-\d+)\]/)?.[1]).filter(Boolean))
  for (const m of messages) {
    if (!emitted.has(m.id)) lines.push(msgRow(m, 0))
  }
  return lines
}

export const teamTaskCreateTool: AgentTool = {
  name: 'team_task_create',
  description:
    'Create a task on the SHARED team board (multiple agents can see and claim it). ' +
    'Requires Team mode ON (team_mode_set) — otherwise returns TEAM_DISABLED. ' +
    'subject = one-line title; description = full detail. Optionally blockedBy = list of task ids that must be ' +
    'completed first; writeScopes = advisory file/dir prefixes this task expects to modify (not an enforcement). ' +
    'Returns the new task id, subject, and revision. Task changes never notify anyone — use send_message when another agent must act.',
  parameters: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'One-line task title (required).' },
      description: { type: 'string', description: 'Full task detail (required).' },
      blockedBy: { type: 'array', items: { type: 'string' }, description: 'Task ids this task depends on (must complete first).' },
      writeScopes: { type: 'array', items: { type: 'string' }, description: 'Advisory file/dir prefixes this task expects to modify.' },
    },
    required: ['subject', 'description'],
  },
  async execute(args: Record<string, unknown>) {
    const h = needHost()
    const r = await h.create({
      subject: str(args.subject) ?? '',
      description: str(args.description) ?? '',
      blockedBy: arr(args.blockedBy),
      writeScopes: arr(args.writeScopes),
    })
    if (r.error) return { __text: `team_task_create FAILED: ${r.error}.` }
    const t = r.task
    return { __text: `Created ${t.id} · ${t.subject} (rev ${t.revision}, pending). ` +
      `${t.blockedBy.length ? `Depends on: ${t.blockedBy.join(', ')} (must complete first before claim/complete). ` : ''}` +
      `${t.writeScopes.length ? `Advisory write scopes: ${t.writeScopes.join(', ')}. ` : ''}Owner: (none yet).` }
  },
}

export const teamTaskListTool: AgentTool = {
  name: 'team_task_list',
  description:
    'List shared team-board tasks. ' +
    'status: pending|in_progress|completed. owner: filter by agent name. ' +
    'unowned: true = only tasks with no owner. ready: true = only tasks whose blockedBy are all completed (claimable). ' +
    'include_archived: true = also list deleted tombstones (history). ' +
    'cursor/limit: pagination (cursor = last task id of previous page).',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
      owner: { type: 'string' },
      unowned: { type: 'boolean' },
      ready: { type: 'boolean' },
      include_archived: { type: 'boolean' },
      cursor: { type: 'string' },
      limit: { type: 'integer' },
    },
  },
  async execute(args: Record<string, unknown>) {
    const h = needHost()
    const { tasks, cursor } = await h.list({
      status: args.status as TeamTaskStatus | undefined,
      owner: str(args.owner),
      unowned: args.unowned === true,
      ready: args.ready === true,
      includeArchived: args.include_archived === true,
      cursor: str(args.cursor),
      limit: typeof args.limit === 'number' ? Math.floor(args.limit) : undefined,
    })
    if (!tasks.length) return { __text: `Team board: no tasks match. (next cursor: ${cursor || '(none)'})` }
    const lines = tasks.map(row).join('\n')
    return { __text: `Team board (${tasks.length}): ${cursor ? `(${cursor} onward)` : ''}\n${lines}` }
  },
}

export const teamTaskGetTool: AgentTool = {
  name: 'team_task_get',
  description:
    'Read one shared team-board task by id (deleted tombstones included), returning subject, description, status, owner, ' +
    'blockedBy, writeScopes, and revision (pass revision into team_task_update as expected_revision).',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  async execute(args: Record<string, unknown>) {
    const h = needHost()
    const g = await h.get(str(args.id) || '')
    if (!g.task) return { __text: `Team task ${String(args.id)}: ${g.error || 'not found'}.` }
    const t = g.task
    const tomb = t.status === 'deleted' ? `\n  deletedAt: ${t.deletedAt ? new Date(t.deletedAt).toISOString() : '(unknown)'}（墓碑，只读）` : ''
    return { __text: `[${t.id}] ${t.subject}\n  status: ${t.status}\n  owner: ${t.owner || '(none)'}\n  blockedBy: ${t.blockedBy.join(', ') || '(none)'}\n  writeScopes: ${t.writeScopes.join(', ') || '(none)'}\n  revision: ${t.revision}${tomb}\n  description: ${t.description}` }
  },
}

export const teamTaskUpdateTool: AgentTool = {
  name: 'team_task_update',
  description:
    'Update a shared team-board task. id = task id. expected_revision = revision from team_task_get (compare-and-set, ' +
    'mismatch means someone else changed it first — return that as CONFLICT). ' +
    'action: claim (take it, owner = who) | release (unclaim) | complete | reopen | edit (subject/description/writeScopes) | ' +
    'set_dependencies (blockedBy) | reassign (owner; ROOT ONLY — point the task at a member by name, or omit owner to make it unowned) | ' +
    'delete (tombstone; tasks that still depend on it refuse). Claiming a blocked task returns BLOCKED with the missing deps. ' +
    'writeScopes is advisory, never enforced.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      expected_revision: { type: 'integer' },
      action: { type: 'string', enum: ['claim', 'release', 'edit', 'set_dependencies', 'complete', 'reopen', 'reassign', 'delete'] },
      owner: { type: 'string' },
      subject: { type: 'string' },
      description: { type: 'string' },
      writeScopes: { type: 'array', items: { type: 'string' } },
      blockedBy: { type: 'array', items: { type: 'string' } },
    },
    required: ['id', 'expected_revision', 'action'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const h = needHost()
    const action = String(args.action || '') as TeamTaskUpdateArgs['action']
    // reassign 定向是 root 专属（对齐 DSH TEAM_LEAD_REQUIRED）：成员自己 claim ready 的卡
    if (action === 'reassign' && !isLeadCall(ctx)) {
      return { __text: 'team_task_update FAILED: TEAM_LEAD_REQUIRED。reassign（指派/摘主）只许顶层会话做；成员请自己 claim ready 的卡。' }
    }
    const r = await h.update(String(args.id || ''), {
      action,
      expectedRevision: Math.floor(Number(args.expected_revision) || 0),
      owner: str(args.owner),
      subject: str(args.subject),
      description: str(args.description),
      writeScopes: arr(args.writeScopes),
      blockedBy: arr(args.blockedBy),
    })
    if (!r.ok) {
      const code = r.code || r.reason || 'UNKNOWN'
      return { __text: `team_task_update FAILED: ${code}. ${r.reason || ''}` }
    }
    const t = r.task
    if (!t) return { __text: 'team_task_update FAILED: (result has no task)' }
    return { __text: `team_task ${t.id} updated (rev ${t.revision}) → status=${t.status}, owner=${t.owner || '(none)'}.` }
  },
}

export const teamModeSetTool: AgentTool = {
  name: 'team_mode_set',
  description:
    'Turn the shared team board (and member inbox) ON or OFF for this session tree. ROOT ONLY — ' +
    'a subagent calling this returns TEAM_LEAD_REQUIRED. Default is OFF (fresh boards start disabled). ' +
    'Toggling does not stop children or delete tasks; it only gates the team_task_* and inbox tools.',
  parameters: {
    type: 'object',
    properties: {
      enabled: { type: 'boolean', description: 'true = enable the team board; false = disable it.' },
    },
    required: ['enabled'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const h = needHost()
    const r = await h.setMode(args.enabled === true, isLeadCall(ctx))
    if (!r.ok) return { __text: `team_mode_set FAILED: ${r.code || 'UNKNOWN'}. ${r.reason || ''}` }
    return { __text: `Team mode ${r.enabled ? 'ENABLED' : 'DISABLED'}. ${r.enabled ? '团队板与收件箱现在可用：team_task_create/list/get/update + send_message(成员) + team_inbox_read。' : '团队板与收件箱已关闭（任务与消息留档不删）。'}` }
  },
}

export const teamInboxReadTool: AgentTool = {
  name: 'team_inbox_read',
  description:
    'Read YOUR member inbox: messages other team members sent you via send_message. ' +
    'Default consumes: returned messages are marked read and will not appear again; pass include_consumed=true to ' +
    're-read history. Messages are threaded (replies indented under the message they answer). ' +
    'Task changes never land here — only direct messages.',
  parameters: {
    type: 'object',
    properties: {
      include_consumed: { type: 'boolean', description: 'true = also return already-read messages (history).' },
    },
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const h = needHost()
    // 读（未读那批，先不消费）→ 渲染如实标未读/已读 → 消费（把这批标已读）。
    // 读与消费分两步是刻意的：一步完成的话，屏上那批会显示「已读」，刚到手就翻面像假读数。
    const unread = await h.inbox({ agentId: ctx?.agentId })
    if (unread.error) return { __text: `team_inbox_read FAILED: ${unread.error}` }
    const all = args.include_consumed === true
      ? await h.inbox({ agentId: ctx?.agentId, includeConsumed: true })
      : unread
    if (all.error) return { __text: `team_inbox_read FAILED: ${all.error}` }
    if (!all.messages.length) {
      return { __text: ctx?.agentId
        ? '你的收件箱从来没有消息（没有别的成员给你发过）。'
        : '收件箱为空（这次调用没带 agentId，宿主解析不出你的成员名；带身份的循环才会定向投递）。' }
    }
    const unreadCount = unread.messages.length
    const header = unreadCount
      ? `收件箱 ${all.messages.length} 条（${unreadCount} 条未读，已为你标已读）：`
      : `收件箱 ${all.messages.length} 条（没有未读）`
    const body = threadLines(all.messages).join('\n')
    if (unreadCount) await h.consume({ agentId: ctx?.agentId, ids: unread.messages.map((m) => m.id) })
    return { __text: `${header}\n${body}` }
  },
}

export const teamTaskTools: AgentTool[] = [
  teamTaskCreateTool,
  teamTaskListTool,
  teamTaskGetTool,
  teamTaskUpdateTool,
  teamModeSetTool,
  teamInboxReadTool,
]

/** send_message（subagent-control-tools）用的团队投递口：目标是团队成员（非自己派的分身）时走这里 */
export async function teamBoardSend(args: { agentId?: string; to: string; content: string; parentId?: string }): Promise<{ text: string }> {
  const h = needHost()
  const r = await h.send(args)
  if (r.error) return { text: `send_message FAILED: ${r.error}` }
  const m = r.message
  return {
    text: `已投递到「${m?.to || args.to}」的收件箱（${m?.id || 'msg-?'}）。它下次 team_inbox_read 会读到这条；` +
      `任务变化不会自动通知 —— 要它动手就在消息里说清要做哪张卡（team_task_get 拿详情）。`,
  }
}
