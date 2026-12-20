// @ts-nocheck
import { nowStamp } from '../../../src/core-time-stamp.ts'
// V4 · agentTeams 抽象层（roster + taskBoard + mailbox）
// 把「群」从「一组会说话的成员」提升为**持久协作单元**：roster=成员名册（角色/能力/在线状态，
// 持久登记）、taskBoard=协作任务（拆解/委派/依赖/回报，状态机 todo→doing→done|blocked）、
// mailbox=agent 间**结构化**消息（request/response/notify，可挂任务）。对齐 dsh agentTeams。
// 设计约束（与 context.ts / scheduler.ts 同风格）：纯数据 + 纯函数，写操作一律返回**新 roster**
// （不可变更新、无 I/O、不调 LLM），落盘/广播/UI 由调用方负责；失败**结构化返回**
// `{ ok:false, reason }` 不抛裸异常；id 由内部 `seq` 自增（单测可预期、无随机性）。

/** 成员在线状态 */
export type MemberStatus = 'available' | 'busy' | 'offline'

/** 任务状态机 */
export type TaskStatus = 'todo' | 'doing' | 'done' | 'blocked'

/** 信箱消息类型 */
export type MailKind = 'request' | 'response' | 'notify'

export interface RosterMember {
  agentId: string
  name: string
  role?: string
  /** 能力/技能标签（供任务匹配参考） */
  capabilities: string[]
  status: MemberStatus
  joinedAt: string
}

export interface TeamTask {
  id: string
  title: string
  detail?: string
  /** 发起人（agentId 或 'user'） */
  createdBy: string
  /** 受派人（空 = 待认领） */
  assignee?: string
  status: TaskStatus
  /** 依赖的任务 id：全部 done 后本任务才可开始 */
  deps: string[]
  createdAt: string
  updatedAt: string
  /** 完成产物摘要（done 时回填） */
  result?: string
}

export interface MailboxMessage {
  id: string
  from: string
  to: string
  kind: MailKind
  body: string
  /** 关联任务 */
  refTaskId?: string
  createdAt: string
}

export interface TeamRoster {
  channelId: string
  members: RosterMember[]
  tasks: TeamTask[]
  mailbox: MailboxMessage[]
  /** 自增序号（生成 id 用；持久化时一并保存以保证续号不撞） */
  seq: number
}

export interface RosterOpResult<T = TeamRoster> {
  ok: boolean
  roster: TeamRoster
  reason?: string
  data?: T
}

// ─── 构造 ───────────────────────────────────────────────────────────────────

/** 新建空 roster（可预置成员） */
export function createRoster(channelId: string, members: Array<Partial<RosterMember> & { agentId: string }> = []): TeamRoster {
  const now = nowStamp()
  const r: TeamRoster = { channelId: String(channelId || ''), members: [], tasks: [], mailbox: [], seq: 0 }
  for (const m of members) r.members.push(normalizeMember(m, now))
  return r
}

/** 就地删除值为 undefined 的键 → 数据规范化，保证 serialize/deserialize round-trip 完全等价 */
function canon<T extends Record<string, any>>(o: T): T {
  for (const k of Object.keys(o)) {
    if (o[k] === undefined) delete o[k]
  }
  return o
}

/** 成员归一（补默认值，capabilities 去重） */
function normalizeMember(m: Partial<RosterMember> & { agentId: string }, now = nowStamp()): RosterMember {
  const caps = Array.isArray(m.capabilities) ? m.capabilities.map(String) : []
  return canon<RosterMember>({
    agentId: String(m.agentId),
    name: String(m.name || m.agentId),
    role: m.role !== undefined ? String(m.role) : undefined,
    capabilities: [...new Set(caps)],
    status: m.status || 'available',
    joinedAt: m.joinedAt || now,
  })
}

function nextId(roster: TeamRoster, prefix: string): { id: string; seq: number } {
  const seq = (roster.seq || 0) + 1
  return { id: `${prefix}${seq}`, seq }
}

/** 浅拷贝 + 替换某段（不可变更新） */
function withPatch(roster: TeamRoster, patch: Partial<TeamRoster>, seq?: number): TeamRoster {
  return { ...roster, ...patch, seq: seq ?? roster.seq }
}

// ─── roster（成员名册）─────────────────────────────────────────────────────

/** 新增/更新成员（按 agentId 幂等覆盖；保留原 joinedAt） */
export function upsertMember(
  roster: TeamRoster,
  m: Partial<RosterMember> & { agentId: string },
): RosterOpResult<RosterMember> {
  if (!roster || !m || !m.agentId) return { ok: false, roster, reason: '成员须含 agentId' }
  const id = String(m.agentId)
  const idx = roster.members.findIndex((x) => x.agentId === id)
  const prev = idx >= 0 ? roster.members[idx] : undefined
  const next = normalizeMember({ ...prev, ...m, agentId: id }, prev?.joinedAt)
  const members = idx >= 0 ? roster.members.map((x, i) => (i === idx ? next : x)) : [...roster.members, next]
  return { ok: true, roster: withPatch(roster, { members }), data: next }
}

/** 移除成员（其名下 doing 任务回落 todo 并清空 assignee，避免任务悬空） */
export function removeMember(roster: TeamRoster, agentId: string): RosterOpResult {
  const id = String(agentId || '')
  if (!roster || !id) return { ok: false, roster, reason: '须提供 agentId' }
  if (!roster.members.some((x) => x.agentId === id)) {
    return { ok: false, roster, reason: `成员不存在: ${id}` }
  }
  const now = nowStamp()
  const members = roster.members.filter((x) => x.agentId !== id)
  const tasks = roster.tasks.map((t) =>
    t.assignee === id
      ? canon<TeamTask>({ ...t, assignee: undefined, status: t.status === 'doing' ? 'todo' : t.status, updatedAt: now })
      : t,
  )
  return { ok: true, roster: withPatch(roster, { members, tasks }) }
}

// ─── taskBoard（任务板）────────────────────────────────────────────────────

/** 新建任务（assignee 可空 = 待认领；deps 须指向已存在任务） */
export function addTask(
  roster: TeamRoster,
  task: { title: string; detail?: string; createdBy?: string; assignee?: string; deps?: string[] },
): RosterOpResult<TeamTask> {
  if (!roster || !task || !String(task.title || '').trim()) {
    return { ok: false, roster, reason: '任务须含 title' }
  }
  const deps = Array.isArray(task.deps) ? task.deps.map(String) : []
  const missing = deps.filter((d) => !roster.tasks.some((t) => t.id === d))
  if (missing.length) return { ok: false, roster, reason: `依赖任务不存在: ${missing.join(', ')}` }
  if (deps.includes('')) return { ok: false, roster, reason: '依赖 id 不能为空' }
  const assignee = task.assignee ? String(task.assignee) : undefined
  if (assignee && !roster.members.some((m) => m.agentId === assignee)) {
    return { ok: false, roster, reason: `受派人不在名册: ${assignee}` }
  }
  const { id, seq } = nextId(roster, 't')
  const now = nowStamp()
  const t: TeamTask = canon<TeamTask>({
    id,
    title: String(task.title).trim(),
    detail: task.detail !== undefined ? String(task.detail) : undefined,
    createdBy: String(task.createdBy || 'user'),
    assignee,
    status: 'todo',
    deps,
    createdAt: now,
    updatedAt: now,
  })
  return { ok: true, roster: withPatch(roster, { tasks: [...roster.tasks, t] }, seq), data: t }
}

/** 依赖是否全部完成（无依赖视为就绪） */
function depsSatisfied(roster: TeamRoster, taskId: string): boolean {
  const t = (roster?.tasks || []).find((x) => x.id === String(taskId))
  if (!t) return false
  return t.deps.every((d) => roster.tasks.find((x) => x.id === d)?.status === 'done')
}

/**
 * 流转任务状态。
 * 约束：doing 前依赖须满足；done 只能由 doing 或 todo 进入（并可回填 result）。
 */
export function setTaskStatus(
  roster: TeamRoster,
  taskId: string,
  status: TaskStatus,
  result?: string,
): RosterOpResult<TeamTask> {
  const t = (roster?.tasks || []).find((x) => x.id === String(taskId))
  if (!t) return { ok: false, roster, reason: `任务不存在: ${taskId}` }
  if (!['todo', 'doing', 'done', 'blocked'].includes(status)) {
    return { ok: false, roster, reason: `非法任务状态: ${status}` }
  }
  if ((status === 'doing' || status === 'done') && !depsSatisfied(roster, t.id)) {
    const lacking = t.deps.filter((d) => roster.tasks.find((x) => x.id === d)?.status !== 'done')
    return { ok: false, roster, reason: `依赖未完成: ${lacking.join(', ')}` }
  }
  const now = nowStamp()
  const next: TeamTask = canon<TeamTask>({
    ...t,
    status,
    updatedAt: now,
    result: result !== undefined ? String(result) : t.result,
  })
  return { ok: true, roster: withPatch(roster, { tasks: roster.tasks.map((x) => (x.id === t.id ? next : x)) }), data: next }
}

// ─── 序列化（持久化 round-trip）───────────────────────────────────────────
export function serializeRoster(roster: TeamRoster): string {
  return JSON.stringify(roster)
}

export function deserializeRoster(text: unknown): TeamRoster | null {
  try {
    const o = typeof text === 'string' ? JSON.parse(text) : text
    if (!o || typeof o !== 'object') return null
    return {
      channelId: String(o.channelId || ''),
      members: Array.isArray(o.members) ? o.members.map((m) => normalizeMember(m, m?.joinedAt)) : [],
      tasks: Array.isArray(o.tasks) ? o.tasks : [],
      mailbox: Array.isArray(o.mailbox) ? o.mailbox : [],
      seq: Number(o.seq) || 0,
    }
  } catch {
    return null
  }
}
