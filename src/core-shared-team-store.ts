/**
 * shared-team-store.ts — 共享团队板（G9 + 收件箱族，对 DSH `agent-team` 包）。
 * ============================================================================
 * 真相源 `.aziya/memory-state/team-tasks.json`，**v2 版本化档**：
 *   { version:2, mode:{enabled}, tasks:{...}, messages:{...}, members:{...} }
 * 旧档（v1 平铺 `{ [id]: TeamTask }`）读时自动迁移进 tasks（人的数据不丢）。
 *
 * 对齐 DSH `packages/team/agent-team` 的关键语义：
 *  ① **模式闸**（team-session-mode / team-default-enabled）：板默认关；`team_mode_set` 开
 *     （只许顶层 = root，对齐 TEAM_LEAD_REQUIRED）；task/message 全族在关着时回 TEAM_DISABLED。
 *     缺省值可由 `AZIYA_TEAM_DEFAULT_ENABLED=1` 打开（对齐 defaultEnabled 配置）。
 *  ② **任务生命周期**：pending/in_progress/completed/**deleted(墓碑)**；delete 不物理删，
 *     get 仍回墓碑（DSH: "including a deleted tombstone"），list 默认滤掉（historical-records
 *     的归档读法经 include_archived）。
 *  ③ **收件箱**（team-task-inbox / team-direct-inbox）：send_message 给**团队成员** =
 *     入对方收件箱（`messages`，deliveredAt 即投递时间）；`team_inbox_read` 消费（标 consumedAt）。
 *     任务变化**不**产生收件箱消息（对齐 "Task changes do not … add inbox messages"）。
 *  ④ **树形消息**（team-tree-messages）：消息带可选 parentId（回复哪一条），读取时按线程分组。
 *  ⑤ **成员档**（historical-records 的 roster 面）：出现过的成员登记 name/phase/context。
 *
 * 沿用的五条边界（v1 起）：读不制造盘上状态 / CAS 防抢 / 依赖闸 / 写域只建议 / 原子写单写口。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { sysCode } from './sys-error.ts'
import { TEAM_TASKS_FILE } from './core-runtime-data.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
export interface TeamTaskPaths { file: string }
export const DEFAULT_TEAM_TASK_PATHS: TeamTaskPaths = { file: TEAM_TASKS_FILE }

export type TeamTaskStatus = 'pending' | 'in_progress' | 'completed' | 'deleted'

export interface TeamTask {
  id: string
  subject: string
  description: string
  status: TeamTaskStatus
  /** 当前认领的 agent 名；null = 还没人领（墓碑保留最后值） */
  owner: string | null
  /** 依赖的 task id 列表；非空时锁住 claim/complete */
  blockedBy: string[]
  /** 预期会动的路径前缀（advisory，不是安全边界） */
  writeScopes: string[]
  /** 比较-设的修订号；每次 mutate +1 */
  revision: number
  createdAt: number
  updatedAt: number
  /** v2：deleted 墓碑的归档时刻（historical 读法用）；未删 = 0 */
  deletedAt: number
}

/** 一条团队成员消息（对齐 DSH TeamMessageSnapshot + 树形 parentId） */
export interface TeamMessage {
  id: string
  /** 发送者（agent 名） */
  from: string
  /** 接收者（agent 名）＝收件箱的钥匙 */
  to: string
  content: string
  /** 回复哪一条（树形线程）；空 = 顶层 */
  parentId: string
  createdAt: number
  /** 投递时刻（入收件箱即投递；我们同进程投递 = 创建时刻，诚实不装延迟） */
  deliveredAt: number
  /** 消费时刻；0 = 未读 */
  consumedAt: number
}

/** 成员历史档（对齐 DSH TeamMemberSnapshot 的本仓形状） */
export interface TeamMember {
  name: string
  phase: 'active' | 'failed'
  /** fresh = 新任务书；fork = 会话分叉 */
  context: 'fresh' | 'fork'
  firstSeenAt: number
  lastSeenAt: number
}

/** v2 团队板文档 */
export interface TeamBoardDoc {
  version: 2
  mode: { enabled: boolean; updatedAt: number }
  tasks: Record<string, TeamTask>
  messages: Record<string, TeamMessage>
  members: Record<string, TeamMember>
}

export interface TeamTaskCreateArgs {
  subject: string
  description: string
  blockedBy?: string[]
  writeScopes?: string[]
}

export interface TeamTaskListFilter {
  status?: TeamTaskStatus
  owner?: string
  unowned?: boolean
  ready?: boolean
  /** true = 连归档（deleted 墓碑）一起列（historical 读法） */
  includeArchived?: boolean
  cursor?: string
  limit?: number
}

export interface TeamTaskUpdateAction {
  action: 'claim' | 'release' | 'edit' | 'set_dependencies' | 'complete' | 'reopen' | 'reassign' | 'delete'
  expectedRevision: number
  owner?: string
  subject?: string
  description?: string
  writeScopes?: string[]
  blockedBy?: string[]
}

export interface TeamTaskUpdateResult {
  ok: boolean
  task?: TeamTask
  reason?: string
  code?: string
}

/** 成员登记入参：phase/context 由调用方如实给（分身收口处知道结局） */
export interface TeamMemberTouch {
  phase?: 'active' | 'failed'
  context?: 'fresh' | 'fork'
}

// ── 文档读写（v2 + v1 迁移）────────────────────────────────────────────────

function emptyDoc(): TeamBoardDoc {
  return {
    version: 2,
    mode: { enabled: process.env.AZIYA_TEAM_DEFAULT_ENABLED === '1', updatedAt: 0 },
    tasks: {},
    messages: {},
    members: {},
  }
}

/** v1 平铺 → tasks；v2 原样。字段级 normalize 时做。 */
function toDoc(parsed: unknown): TeamBoardDoc {
  const doc = emptyDoc()
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return doc
  const o = parsed as Record<string, unknown>
  if (o.version === 2) {
    const mode = o.mode as { enabled?: unknown; updatedAt?: unknown } | undefined
    if (mode && typeof mode.enabled === 'boolean') {
      doc.mode = { enabled: mode.enabled, updatedAt: Math.max(0, Math.floor(Number(mode.updatedAt) || 0)) }
    }
    for (const [id, v] of Object.entries((o.tasks ?? {}) as Record<string, unknown>)) {
      const t = normalizeTask(id, v)
      if (t) doc.tasks[id] = t
    }
    for (const [id, v] of Object.entries((o.messages ?? {}) as Record<string, unknown>)) {
      const m = normalizeMessage(id, v)
      if (m) doc.messages[id] = m
    }
    for (const [name, v] of Object.entries((o.members ?? {}) as Record<string, unknown>)) {
      const m = normalizeMember(name, v)
      if (m) doc.members[name] = m
    }
    return doc
  }
  // v1 平铺：每个键都是一张任务
  for (const [id, v] of Object.entries(o)) {
    const t = normalizeTask(id, v)
    if (t) doc.tasks[id] = t
  }
  return doc
}

function normalizeTask(id: string, v: unknown): TeamTask | null {
  if (!v || typeof v !== 'object') return null
  const s = v as Record<string, unknown>
  const status = s.status
  if (status !== 'pending' && status !== 'in_progress' && status !== 'completed' && status !== 'deleted') return null
  const blockedBy = Array.isArray(s.blockedBy) ? s.blockedBy.map(String) : []
  const writeScopes = Array.isArray(s.writeScopes) ? s.writeScopes.map(String) : []
  return {
    id: String(id),
    subject: String(s.subject ?? ''),
    description: String(s.description ?? ''),
    status,
    owner: s.owner == null || s.owner === '' ? null : String(s.owner),
    blockedBy,
    writeScopes,
    revision: Math.max(1, Math.floor(Number(s.revision) || 1)),
    createdAt: Math.max(0, Math.floor(Number(s.createdAt) || 0)),
    updatedAt: Math.max(0, Math.floor(Number(s.updatedAt) || 0)),
    deletedAt: Math.max(0, Math.floor(Number(s.deletedAt) || 0)),
  }
}

function normalizeMessage(id: string, v: unknown): TeamMessage | null {
  if (!v || typeof v !== 'object') return null
  const s = v as Record<string, unknown>
  return {
    id: String(id),
    from: String(s.from ?? ''),
    to: String(s.to ?? ''),
    content: String(s.content ?? ''),
    parentId: String(s.parentId ?? ''),
    createdAt: Math.max(0, Math.floor(Number(s.createdAt) || 0)),
    deliveredAt: Math.max(0, Math.floor(Number(s.deliveredAt) || 0)),
    consumedAt: Math.max(0, Math.floor(Number(s.consumedAt) || 0)),
  }
}

function normalizeMember(name: string, v: unknown): TeamMember | null {
  if (!v || typeof v !== 'object') return null
  const s = v as Record<string, unknown>
  const phase = s.phase === 'failed' ? 'failed' : 'active'
  const context = s.context === 'fork' ? 'fork' : 'fresh'
  return {
    name: String(name),
    phase,
    context,
    firstSeenAt: Math.max(0, Math.floor(Number(s.firstSeenAt) || 0)),
    lastSeenAt: Math.max(0, Math.floor(Number(s.lastSeenAt) || 0)),
  }
}

/**
 * 读整板（盘无/解析失败的回法）。**不制造盘上状态**：没档 = 空板；解析失败 = 带 `error` 回
 * （把坏档当空板会在下次写时把别人的账抹掉 —— 判据「读失败≠没有」）。
 */
export function loadTeamBoard(paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { doc: TeamBoardDoc; error: string } {
  const file = paths.file
  try {
    if (!fs.existsSync(file)) return { doc: emptyDoc(), error: '' }
    const raw = fs.readFileSync(file, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    return { doc: toDoc(parsed), error: '' }
  } catch (e) {
    const { code, message } = sysCode(e)
    return { doc: emptyDoc(), error: `${code}：${message}（team-tasks.json 读不出，当损坏回，不落盘覆盖）` }
  }
}

function saveTeamBoard(doc: TeamBoardDoc, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): void {
  const file = paths.file
  fs.mkdirSync(pathMod.dirname(file), { recursive: true })
  writeJsonAtomic(file, doc, 2)
}

// ── 模式（team-session-mode / team-default-enabled）────────────────────────

export function getTeamMode(paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { enabled: boolean; updatedAt: number; error: string } {
  const { doc, error } = loadTeamBoard(paths)
  return { enabled: doc.mode.enabled, updatedAt: doc.mode.updatedAt, error }
}

/**
 * 切团队模式（对齐 DSH setEnabled：只许 root；重复切同一档 = no-op 不产生第二次写入）。
 * @param isLead 调用方是不是顶层（root）—— 只 root 能切（TEAM_LEAD_REQUIRED）
 */
export function setTeamMode(enabled: boolean, isLead: boolean, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { ok: boolean; enabled: boolean; reason?: string; code?: string } {
  if (!isLead) return { ok: false, enabled: false, reason: '只有顶层会话（root）能切换团队模式', code: 'TEAM_LEAD_REQUIRED' }
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { ok: false, enabled: false, reason: error, code: 'READ_ERROR' }
  if (doc.mode.enabled !== enabled) {
    doc.mode = { enabled, updatedAt: Date.now() }
    saveTeamBoard(doc, paths)
  }
  return { ok: true, enabled: doc.mode.enabled }
}

/** 模式闸：没开就拒（对齐 DSH task-board 的 TEAM_DISABLED） */
function assertMode(doc: TeamBoardDoc): string | null {
  if (doc.mode.enabled !== true) return 'TEAM_DISABLED：先用 team_mode_set 打开团队模式（对齐 DSH：板默认关）'
  return null
}

// ── 任务 CRUD ──────────────────────────────────────────────────────────────

function nextTaskId(tasks: Record<string, TeamTask>): string {
  const nums = Object.keys(tasks).map((id) => {
    const m = id.match(/t-(\d+)/)
    return m ? Math.floor(Number(m[1])) : 0
  })
  return `t-${(Math.max(...(nums.length ? nums : [0])) + 1)}`
}

/** 依赖全清 = 该任务 blockedBy 里的每张都已是 completed（缺的那张按「没清」算；墓碑也算没清） */
function isReady(task: TeamTask, all: Record<string, TeamTask>): boolean {
  for (const dep of task.blockedBy) {
    const d = all[dep]
    if (!d || d.status !== 'completed') return false
  }
  return true
}

export function createTeamTask(args: TeamTaskCreateArgs, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { task: TeamTask; error: string } {
  const subject = String(args.subject ?? '').trim()
  if (!subject) return { task: null as never, error: 'TEAM_SUBJECT_EMPTY' }
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { task: null as never, error }
  const modeErr = assertMode(doc)
  if (modeErr) return { task: null as never, error: modeErr }
  const now = Date.now()
  const task: TeamTask = {
    id: nextTaskId(doc.tasks),
    subject,
    description: String(args.description ?? '').trim(),
    status: 'pending',
    owner: null,
    blockedBy: (args.blockedBy ?? []).map(String).filter(Boolean),
    writeScopes: (args.writeScopes ?? []).map(String).filter(Boolean),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: 0,
  }
  doc.tasks[task.id] = task
  saveTeamBoard(doc, paths)
  return { task, error: '' }
}

export function getTeamTask(id: string, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { task: TeamTask | null; error: string } {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { task: null, error }
  // get 含墓碑（DSH: "including a deleted tombstone"）
  return doc.tasks[id] ? { task: doc.tasks[id], error: '' } : { task: null, error: 'NOT_FOUND' }
}

export function listTeamTasks(filter: TeamTaskListFilter = {}, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { tasks: TeamTask[]; error: string; cursor: string } {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { tasks: [], error, cursor: '' }
  let rows = Object.values(doc.tasks)
  if (filter.includeArchived !== true) rows = rows.filter((t) => t.status !== 'deleted')
  if (filter.status) rows = rows.filter((t) => t.status === filter.status)
  if (filter.unowned === true) rows = rows.filter((t) => !t.owner)
  if (filter.owner !== undefined) rows = rows.filter((t) => t.owner === filter.owner)
  if (filter.ready) rows = rows.filter((t) => isReady(t, doc.tasks))
  rows = rows.sort((a, b) => a.updatedAt - b.updatedAt) // 稳定：按更新时间升序
  const cursor = String(filter.cursor ?? '')
  const limit = Math.max(1, Math.floor(Number(filter.limit ?? 50)))
  const offset = cursor ? Math.max(0, rows.findIndex((r) => r.id === cursor)) + 1 : 0
  return {
    tasks: rows.slice(offset, offset + limit),
    error: '',
    cursor: rows[offset + limit] ? rows[offset + limit].id : '',
  }
}

export function updateTeamTask(id: string, args: TeamTaskUpdateAction, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): TeamTaskUpdateResult {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { ok: false, reason: error, code: 'READ_ERROR' }
  const modeErr = assertMode(doc)
  if (modeErr) return { ok: false, reason: modeErr, code: 'TEAM_DISABLED' }
  const task = doc.tasks[id]
  if (!task) return { ok: false, reason: 'NO_SUCH_TASK', code: 'NOT_FOUND' }
  if (task.revision !== args.expectedRevision) {
    return { ok: false, reason: `REVISION_MISMATCH：期望 ${args.expectedRevision}，现在 ${task.revision}（别人动过）`, code: 'CONFLICT' }
  }
  if (task.status === 'deleted') {
    return { ok: false, reason: `TEAM_TASK_DELETED：${id} 已归档（墓碑），要复用先 team_task_list({include_archived:true}) 对照`, code: 'TEAM_TASK_DELETED' }
  }
  const now = Date.now()
  const t = { ...task }
  switch (args.action) {
    case 'claim': {
      if (task.owner && task.owner !== args.owner) {
        return { ok: false, reason: `ALREADY_CLAIMED：已被 ${task.owner} 认领，换 owner 先用 release`, code: 'CONFLICT' }
      }
      if (!args.owner) return { ok: false, reason: 'CLAIM_NEEDED_OWNER', code: 'VALIDATION' }
      if (!isReady(task, doc.tasks)) {
        const missing = task.blockedBy.filter((d) => { const dd = doc.tasks[d]; return !dd || dd.status !== 'completed' })
        return { ok: false, reason: `BLOCKED：依赖未完成 ${missing.join(', ') || '(未知)'}`, code: 'BLOCKED' }
      }
      t.owner = args.owner
      t.status = 'in_progress'
      break
    }
    case 'release':
      t.owner = null
      t.status = 'pending'
      break
    case 'complete': {
      if (task.status === 'completed') return { ok: false, reason: 'ALREADY_COMPLETE', code: 'STATE' }
      if (!isReady(task, doc.tasks)) {
        const missing = task.blockedBy.filter((d) => { const dd = doc.tasks[d]; return !dd || dd.status !== 'completed' })
        return { ok: false, reason: `BLOCKED：依赖未完成 ${missing.join(', ') || '(未知)'}`, code: 'BLOCKED' }
      }
      t.status = 'completed'
      t.owner = null
      break
    }
    case 'reopen': {
      if (task.status !== 'completed') return { ok: false, reason: 'NOT_COMPLETE', code: 'STATE' }
      t.status = 'pending'
      t.owner = args.owner ?? null
      break
    }
    case 'edit': {
      if (args.subject !== undefined) t.subject = String(args.subject).trim()
      if (args.description !== undefined) t.description = String(args.description).trim()
      if (args.writeScopes !== undefined) t.writeScopes = (args.writeScopes ?? []).map(String).filter(Boolean)
      if (!t.subject) return { ok: false, reason: 'EDIT_SUBJECT_EMPTY', code: 'VALIDATION' }
      break
    }
    case 'set_dependencies':
      t.blockedBy = (args.blockedBy ?? []).map(String).filter(Boolean)
      break
    case 'reassign': {
      // DSH：owner 为空 = 摘回无主 pending；blocked 任务不许 reassign
      if (task.status !== 'pending' && task.status !== 'in_progress') {
        return { ok: false, reason: 'TEAM_TASK_INVALID_TRANSITION：只有 pending/in_progress 能 reassign', code: 'STATE' }
      }
      if (args.owner && !isReady(task, doc.tasks)) {
        return { ok: false, reason: `BLOCKED：依赖未完成，不能指派（先清依赖）`, code: 'BLOCKED' }
      }
      t.owner = args.owner ?? null
      t.status = args.owner ? 'in_progress' : 'pending'
      break
    }
    case 'delete': {
      // 墓碑而非物理删（DSH: "including a deleted tombstone"）；还有依赖挂着它时拒
      const dependent = Object.values(doc.tasks).find((x) => x.status !== 'deleted' && x.id !== id && x.blockedBy.includes(id))
      if (dependent) {
        return { ok: false, reason: `TEAM_TASK_HAS_DEPENDENTS：${dependent.id} 还依赖这张卡`, code: 'TEAM_TASK_HAS_DEPENDENTS' }
      }
      t.status = 'deleted'
      t.deletedAt = now
      break
    }
    default:
      return { ok: false, reason: `UNKNOWN_ACTION:${String(args.action)}`, code: 'VALIDATION' }
  }
  t.revision = t.revision + 1
  t.updatedAt = now
  doc.tasks[id] = t
  saveTeamBoard(doc, paths)
  return { ok: true, task: t }
}

// ── 收件箱（team-task-inbox / team-direct-inbox / team-tree-messages）───────

function nextMessageId(messages: Record<string, TeamMessage>): string {
  const nums = Object.keys(messages).map((id) => {
    const m = id.match(/msg-(\d+)/)
    return m ? Math.floor(Number(m[1])) : 0
  })
  return `msg-${(Math.max(...(nums.length ? nums : [0])) + 1)}`
}

/**
 * 给一名团队成员的收件箱投一条消息。
 * @param parentId 回复哪一条（树形线程）；给了就必须真实存在，否则拒（不说糊话）
 */
export function sendTeamMessage(args: {
  from: string
  to: string
  content: string
  parentId?: string
}, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { message: TeamMessage; error: string } {
  const from = String(args.from ?? '').trim()
  const to = String(args.to ?? '').trim()
  const content = String(args.content ?? '').trim()
  if (!from) return { message: null as never, error: 'TEAM_FROM_EMPTY：发送者身份缺失（ctx.agentId 未带）' }
  if (!to) return { message: null as never, error: 'TEAM_TO_EMPTY：收件成员缺失' }
  if (!content) return { message: null as never, error: 'TEAM_CONTENT_EMPTY：没话可说' }
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { message: null as never, error }
  const modeErr = assertMode(doc)
  if (modeErr) return { message: null as never, error: modeErr }
  const parentId = String(args.parentId ?? '').trim()
  if (parentId && !doc.messages[parentId]) {
    return { message: null as never, error: `TEAM_PARENT_NOT_FOUND：要回复的消息 ${parentId} 不存在` }
  }
  const now = Date.now()
  const message: TeamMessage = {
    id: nextMessageId(doc.messages),
    from,
    to,
    content,
    parentId,
    createdAt: now,
    deliveredAt: now,
    consumedAt: 0,
  }
  doc.messages[message.id] = message
  touchMemberInDoc(doc, from, {})
  touchMemberInDoc(doc, to, {})
  saveTeamBoard(doc, paths)
  return { message, error: '' }
}

export interface TeamInboxFilter {
  /** 收件成员（ctx.agentId 的名字）；缺 = 全部（诊断读法） */
  to?: string
  /** true = 连已消费的也回（翻旧账）；缺省只回未读 */
  includeConsumed?: boolean
}

/**
 * 读收件箱。`consume` 决定要不要把回的这批标已读（DSH 的 next-step inbox 读法 = 读了就消费）；
 * includeConsumed = 翻旧账（历史消息都在盘上，不删 —— historical-records）。
 * 读与消费分开成两步（read → consume），渲染层才能如实显示「这条刚才还是未读」。
 */
export function readTeamInbox(filter: TeamInboxFilter & { consume?: boolean } = {}, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { messages: TeamMessage[]; error: string } {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { messages: [], error }
  let rows = Object.values(doc.messages)
  if (filter.to) rows = rows.filter((m) => m.to === filter.to)
  if (filter.includeConsumed !== true && filter.consume !== true) rows = rows.filter((m) => m.consumedAt === 0)
  rows = rows.sort((a, b) => a.createdAt - b.createdAt)
  if (filter.to && filter.consume === true) {
    const now = Date.now()
    for (const m of rows) {
      if (m.consumedAt === 0) m.consumedAt = now
    }
    saveTeamBoard(doc, paths)
  }
  return { messages: rows, error: '' }
}

/** 消费一批消息（按 id 标 consumedAt；读与消费分开 —— 渲染层先如实显示「未读」） */
export function consumeTeamInbox(ids: string[], to?: string, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { consumed: number; error: string } {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return { consumed: 0, error }
  const now = Date.now()
  let consumed = 0
  for (const id of ids) {
    const m = doc.messages[String(id || '')]
    if (!m) continue
    if (to && m.to !== to) continue // 不是自己的收件不能替别人标读
    if (m.consumedAt === 0) {
      m.consumedAt = now
      consumed++
    }
  }
  if (consumed > 0) saveTeamBoard(doc, paths)
  return { consumed, error: '' }
}

// ── 成员档（historical-records）────────────────────────────────────────────

function touchMemberInDoc(doc: TeamBoardDoc, name: string, touch: TeamMemberTouch): void {
  const key = String(name ?? '').trim()
  if (!key) return
  const now = Date.now()
  const cur = doc.members[key]
  doc.members[key] = {
    name: key,
    phase: touch.phase ?? cur?.phase ?? 'active',
    context: touch.context ?? cur?.context ?? 'fresh',
    firstSeenAt: cur?.firstSeenAt ?? now,
    lastSeenAt: now,
  }
}

/** 登记一名成员的出现（分身派发/收口处调用；phase/context 如实给） */
export function touchTeamMember(name: string, touch: TeamMemberTouch = {}, paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): void {
  const { doc, error } = loadTeamBoard(paths)
  if (error) return // 读失败不写档（不覆盖别人的账）
  const before = JSON.stringify(doc.members)
  touchMemberInDoc(doc, name, touch)
  if (JSON.stringify(doc.members) !== before) saveTeamBoard(doc, paths)
}

export function listTeamMembers(paths: TeamTaskPaths = DEFAULT_TEAM_TASK_PATHS): { members: TeamMember[]; error: string } {
  const { doc, error } = loadTeamBoard(paths)
  return { members: Object.values(doc.members).sort((a, b) => a.firstSeenAt - b.firstSeenAt), error }
}
