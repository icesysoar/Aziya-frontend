/**
 * memory-tool.ts — Agent 记忆读写工具（一个工具两个作用域，动作词表共用）
 * scope=self（缺省）写她自己的长期记忆，唯一真相源 `src/mock/memory-file-store.ts`；scope=user 写用户的记忆管理库，
 *   唯一真相源 `src/mock/user-memory-store.ts`，条目带 source:'agent' + from:'agent:<id>' 溯源（面板可见可编辑可删）。
 * 动作 save / list / search / update / forget；零新存储、零新 REST 端点（§0 硬规则 2），与 UI / REST / 注入段同格。
 * 三段分工：`runMemoryAction` / `runUserMemoryAction` 是纯动作（deps 注入，单测与宿主注册共用）·
 *   `registerMemoryHandler` 由 mock server 启动时注册落盘实现 · `memoryTool` 是 schema（agent-loop 与 /api/agent/tool 共用）。
 * 未注册时诚实抛错（§1.6），不返回一句「已执行」的假成功。
 * 危险性：不设 dangerous —— self 面严格限定 ctx.agentId 定靶「她自己的」记忆；user 面是用户明示授权的库，
 *   条目上限 200 自动滚动，写入带溯源不冒充手填。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
export type MemoryAction = 'save' | 'list' | 'search' | 'update' | 'forget'
export type MemoryScope = 'self' | 'user'
export const MEMORY_ACTIONS: MemoryAction[] = ['save', 'list', 'search', 'update', 'forget']
export const MEMORY_SCOPES: MemoryScope[] = ['self', 'user']
/** 与 memory-file-store / user-memory-store 的词表一致（跨库零翻译搬运） */
export const MEMORY_TOOL_KINDS = ['fact', 'preference', 'decision'] as const

/* ─── 通用展示形状 ─── */
export interface MemoryToolEntry {
  id: string
  kind: string
  content: string
  created: number
  createdText: string
  source?: string
  from?: string
}

function present(e: { id: string; kind: string; content: string; created: number; source?: string; from?: string }): MemoryToolEntry {
  const out: MemoryToolEntry = { id: e.id, kind: e.kind, content: e.content, created: e.created, createdText: new Date(e.created).toISOString() }
  if (e.source) out.source = e.source
  if (e.from) out.from = e.from
  return out
}

function kindOf(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return (MEMORY_TOOL_KINDS as readonly string[]).includes(s) ? s : 'fact'
}

/* ══════════════ scope=self：她自己的长期记忆（memory-file-store） ══════════════ */

/** 单测与宿主注册共用的注入面（loadMemory/persistMemory 的最小形状） */
export interface MemoryActionDeps {
  load: (key: string) => { key: string; updatedAt: number; entries: Array<{ id: string; kind: string; content: string; created: number }> }
  persist: (doc: { key: string; updatedAt: number; entries: unknown[] }) => void
  /** 条目 id 生成（宿主传 nextMemoryEntrySeq，与 REST 端点同源自增） */
  nextId: (now: number) => string
  now?: () => number
  /** list/search 单次最多返回条数（缺省 50） */
  pageSize?: number
}

export interface MemoryActionResult {
  action: MemoryAction
  scope: MemoryScope
  /** 动作后该库总条数（save/update/forget 后是最新值） */
  total: number
  entry?: MemoryToolEntry
  removed?: MemoryToolEntry
  query?: string
  entries?: MemoryToolEntry[]
}

/**
 * 动作实现（纯函数）。归属永远 = `agent:<ctx.agentId>` —— 与注入段读的是同一格，
 * 助手「刚记的」和「下条消息带进 prompt 的」不会出现两套账。
 */
export function runMemoryAction(deps: MemoryActionDeps, agentId: string, args: Record<string, unknown>): MemoryActionResult {
  const id = String(agentId || '').trim()
  if (!id) throw new Error('当前会话未绑定助手，无法定位记忆归属')
  const key = `agent:${id}`
  const now = deps.now ? deps.now() : Date.now()
  const actionRaw = String(args.action || 'list').trim().toLowerCase()
  if (!MEMORY_ACTIONS.includes(actionRaw as MemoryAction)) {
    throw new Error(`action 不认识：${actionRaw}（合法值：${MEMORY_ACTIONS.join('/')}）`)
  }
  const action = actionRaw as MemoryAction
  const pageSize = Number(deps.pageSize) > 0 ? Math.floor(Number(deps.pageSize)) : 50

  if (action === 'save') {
    const text = String(args.content ?? '').trim()
    if (!text) throw new Error('save 需要 content（一句话说清一个事实/偏好/决策）')
    const m = deps.load(key)
    const entry = { id: deps.nextId(now), kind: kindOf(args.kind), content: text, created: now }
    m.entries.push(entry)
    if (m.entries.length > 200) m.entries = m.entries.slice(-200) // 与 REST 端点同口径：超 200 滚动丢弃最旧
    deps.persist(m)
    return { action, scope: 'self', total: m.entries.length, entry: present(entry) }
  }

  const m = deps.load(key)
  const recent = [...m.entries].sort((a, b) => b.created - a.created)
  if (action === 'list') {
    return { action, scope: 'self', total: recent.length, entries: recent.slice(0, pageSize).map(present) }
  }
  if (action === 'search') {
    const q = String(args.query ?? '').trim()
    if (!q) throw new Error('search 需要 query（按内容找记忆）')
    const nq = q.toLowerCase()
    const hits = recent.filter((e) => e.content.toLowerCase().includes(nq))
    return { action, scope: 'self', query: q, total: hits.length, entries: hits.slice(0, pageSize).map(present) }
  }
  if (action === 'update') {
    const target = String(args.id ?? '').trim()
    if (!target) throw new Error('update 需要 id（先 list 拿到条目 id）')
    const at = m.entries.findIndex((e) => e.id === target)
    if (at < 0) throw new Error(`没有 id=${target} 这条记忆（用 list 拿最新 id）`)
    const content = args.content !== undefined ? String(args.content).trim() : m.entries[at].content
    if (!content) throw new Error('update 的 content 不能为空（要删用 forget）')
    const next = { ...m.entries[at], content, kind: args.kind !== undefined ? kindOf(args.kind) : m.entries[at].kind }
    m.entries[at] = next
    deps.persist({ ...m, updatedAt: now })
    return { action, scope: 'self', total: m.entries.length, entry: present(next) }
  }
  // forget：按 id 删单条（REST DELETE 清整库是用户出口，助手的自我清理走这里）
  const target = String(args.id ?? '').trim()
  if (!target) throw new Error('forget 需要 id（先 list 拿到条目 id）')
  const at = m.entries.findIndex((e) => e.id === target)
  if (at < 0) throw new Error(`没有 id=${target} 这条记忆（用 list 拿最新 id）`)
  const removed = m.entries.splice(at, 1)[0]
  deps.persist({ ...m, updatedAt: now })
  return { action, scope: 'self', total: m.entries.length, removed: present(removed) }
}

/* ══════════════ scope=user：用户的记忆管理库（user-memory-store） ══════════════ */

/** 用户记忆条目的最小形状（对齐 user-memory-store.UserMemoryEntry） */
export interface UserMemoryEntryLike {
  id: string
  kind: string
  content: string
  created: number
  source: string
  from?: string
  ttl?: number
}

export interface UserMemoryDocLike {
  updatedAt: number
  entries: UserMemoryEntryLike[]
  [k: string]: unknown
}

/** user 作用域注入面（loadUserMemory/persistUserMemory 的最小形状） */
export interface UserMemoryActionDeps {
  load: (now: number) => UserMemoryDocLike
  persist: (doc: UserMemoryDocLike) => void
  /** 归一一条（脏数据 → null；宿主传 normalizeUserMemoryEntry，source/from 由这里统一盖溯源） */
  normalize: (raw: Record<string, unknown>) => UserMemoryEntryLike | null
  /** 内容归一（去重判等用；宿主传 normalizeMemoryContent） */
  normContent: (v: unknown) => string
  /** 条目上限（宿主传 MAX_USER_MEMORY_ENTRIES=200，与 REST 端点同口径） */
  maxEntries: number
  now?: () => number
  pageSize?: number
}

/**
 * user 作用域动作实现（纯函数）。写入条目固定 `source:'agent'` + `from:'agent:<id>'`
 * —— 面板「记忆管理」显示为 AI 记录并标出来源助手，不冒充手填（诚实口径）；
 * 去重按内容归一判等（与 REST add/import 同口径，撞车报错不覆盖）。
 */
export function runUserMemoryAction(deps: UserMemoryActionDeps, agentId: string, args: Record<string, unknown>): MemoryActionResult {
  const id = String(agentId || '').trim()
  if (!id) throw new Error('当前会话未绑定助手，无法溯源写入者')
  const from = `agent:${id}`
  const now = deps.now ? deps.now() : Date.now()
  const actionRaw = String(args.action || 'list').trim().toLowerCase()
  if (!MEMORY_ACTIONS.includes(actionRaw as MemoryAction)) {
    throw new Error(`action 不认识：${actionRaw}（合法值：${MEMORY_ACTIONS.join('/')}）`)
  }
  const action = actionRaw as MemoryAction
  const pageSize = Number(deps.pageSize) > 0 ? Math.floor(Number(deps.pageSize)) : 50

  if (action === 'save') {
    const text = String(args.content ?? '').trim()
    if (!text) throw new Error('save 需要 content（一句话说清一个关于用户的事实/偏好/决策）')
    const doc = deps.load(now)
    const norm = deps.normContent(text)
    const dup = doc.entries.some((e) => deps.normContent(e.content) === norm)
    if (dup) throw new Error('用户记忆库里已有相同内容的条目（先 search 确认，要改用 update）')
    const entry = deps.normalize({ content: text, kind: kindOf(args.kind), created: now, source: 'agent', from })
    if (!entry) throw new Error('content 归一后为空，未写入')
    doc.entries = [...doc.entries, entry].slice(-deps.maxEntries)
    doc.updatedAt = now
    deps.persist(doc)
    return { action, scope: 'user', total: doc.entries.length, entry: present(entry) }
  }

  const doc = deps.load(now)
  const recent = [...doc.entries].sort((a, b) => b.created - a.created)
  if (action === 'list') {
    return { action, scope: 'user', total: recent.length, entries: recent.slice(0, pageSize).map(present) }
  }
  if (action === 'search') {
    const q = String(args.query ?? '').trim()
    if (!q) throw new Error('search 需要 query（按内容找用户记忆）')
    const nq = q.toLowerCase()
    const hits = recent.filter((e) => e.content.toLowerCase().includes(nq))
    return { action, scope: 'user', query: q, total: hits.length, entries: hits.slice(0, pageSize).map(present) }
  }
  if (action === 'update') {
    const target = String(args.id ?? '').trim()
    if (!target) throw new Error('update 需要 id（先 list 拿到条目 id）')
    const at = doc.entries.findIndex((e) => e.id === target)
    if (at < 0) throw new Error(`用户记忆库里没有 id=${target} 这条（用 list 拿最新 id）`)
    const content = args.content !== undefined ? String(args.content).trim() : doc.entries[at].content
    if (!content) throw new Error('update 的 content 不能为空（要删用 forget）')
    const next = deps.normalize({ ...doc.entries[at], content, kind: args.kind !== undefined ? kindOf(args.kind) : doc.entries[at].kind })
    if (!next) throw new Error('content 归一后为空，未更新')
    // 保留原条目的溯源与创建时间：update 改的是内容，不是出身
    doc.entries[at] = { ...doc.entries[at], content: next.content, kind: next.kind }
    doc.updatedAt = now
    deps.persist(doc)
    return { action, scope: 'user', total: doc.entries.length, entry: present(doc.entries[at]) }
  }
  // forget：按 id 删单条（面板与 DELETE ?id= 同语义；整库重置是用户出口，不开放给工具）
  const target = String(args.id ?? '').trim()
  if (!target) throw new Error('forget 需要 id（先 list 拿到条目 id）')
  const before = doc.entries.length
  doc.entries = doc.entries.filter((e) => e.id !== target)
  if (doc.entries.length === before) throw new Error(`用户记忆库里没有 id=${target} 这条（用 list 拿最新 id）`)
  doc.updatedAt = now
  deps.persist(doc)
  return { action, scope: 'user', total: doc.entries.length, removed: present({ id: target, kind: 'fact', content: '', created: now }) }
}

/* ─── handler 注册口（self-profile 同款：schema 在本模块，落盘实现由后端注册） ─── */

export type MemoryToolHandler = (agentId: string, args: Record<string, unknown>) => Promise<unknown> | unknown

let handler: MemoryToolHandler | null = null

/** 后端注册读写实现（传 null 可注销，测试/降级用） */
export function registerMemoryHandler(h: MemoryToolHandler | null): void {
  handler = h
}

export const memoryTool: AgentTool = {
  name: 'memory',
  description:
    '记忆读写，两个作用域：scope=self（缺省）= 你自己的长期记忆（跨会话存活，最近条目自动注入你的 system prompt）；' +
    'scope=user = 这位用户的记忆库（设置·记忆·记忆管理，关于用户本人的稳定事实，用户看得见也能改，同样自动进你的上下文）。' +
    'action=save：把值得沉淀的内容记下来 —— 用户说「记住…」「以后都…」时，或完成一次值得留痕的用户操作后（关于用户本人的稳定事实进 user，关于协作过程/你自己的工作习惯进 self）；' +
    'action=list：看记了什么（最近在前）；action=search：按内容找；action=update：改某条的内容或类型（id 从 list 拿）；action=forget：删掉某条。' +
    'kind 取 fact（事实）/ preference（偏好）/ decision（拍板的决定）。只记稳定事实，不记闲聊。',
  parameters: {
    type: 'object',
    properties: {
      scope: { type: 'string', description: 'self=你自己的长期记忆（缺省）；user=用户的记忆管理库', enum: [...MEMORY_SCOPES] },
      action: { type: 'string', description: 'save / list / search / update / forget（缺省 list）', enum: [...MEMORY_ACTIONS] },
      content: { type: 'string', description: 'save/update：要记或要改成的内容（一句话一个事实）' },
      kind: { type: 'string', description: 'save/update：fact / preference / decision，缺省 fact' },
      query: { type: 'string', description: 'search：按内容找（大小写不敏感子串）' },
      id: { type: 'string', description: 'update/forget：目标条目 id（list 里拿）' },
    },
    required: [],
  },
  execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    if (!handler) throw new Error('记忆读写未注册（后端不支持该工具）')
    const agentId = String(ctx?.agentId || '').trim()
    if (!agentId) throw new Error('当前会话未绑定助手，无法定位记忆归属')
    return handler(agentId, args)
  },
}
