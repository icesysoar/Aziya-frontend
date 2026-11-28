/**
 * session-task-store.ts — 会话级「任务清单」引擎（Qoder CN TaskCreate/TaskGet/TaskUpdate/TaskList 的底层）；别与动
 * **项目任务账**的那件 `task_update`（`executors/task-tools.ts`）混：这一件只动当前会话内的临时清单（会话级、
 * 隐私根、不进任务账、不落流水；每次现读盘不缓存）。四条形状事实，代码旁按号引用：**1** 落盘是一张卡一个文件
 * `<tasks>/<listId>/<id>.json` 加 `.highwatermark`（listId 过 `sanitizeTaskListId`），这两类之外**一个文件都不写**；
 * **2** 卡上 status 只有 `pending|in_progress|completed` 三档，`deleted` 只是 `TaskUpdate` 的入参值（作用等于删卡：
 * 先从邻居的 blocks/blockedBy 刮干净再 unlink）⇒ `TASK_STATUSES` 与 `TASK_UPDATE_STATUSES` 分开，不许合成四档；
 * **3** 依赖边两边都落账、加边时对面不存在就丢，「能不能开工」从不物化只现算；**4** 编号单调（算式见 `allocateId`）。
 * 那侧的 `.lock` 与每卡租约在这一层换成进程内互斥 `withTaskLock`：存储侧一律同步 fs，同步代码不会交错执行。
 */

import fs from 'node:fs'
import path from 'node:path'
import { MEMORY_STATE_ROOT, requireAgentRoots } from '../../agent/core/agent-state-root.ts'
// ─── 状态枚举（两常量分开，理由见头注第 2 条）──────────────────────────────

/** 卡上的状态：只有这三档 */
export type TaskStatus = 'pending' | 'in_progress' | 'completed'
/** `TaskUpdate.status` 的入参域：三档 + `deleted`（动作，不是状态） */
export type TaskUpdateStatus = TaskStatus | 'deleted'

export const TASK_STATUSES: TaskStatus[] = ['pending', 'in_progress', 'completed']
export const TASK_UPDATE_STATUSES: TaskUpdateStatus[] = ['pending', 'in_progress', 'completed', 'deleted']

/** 还没做完的（`completed` 之外都算）—— 依赖判据与列清单共用这一条 */
function isOpenTaskStatus(status: unknown): boolean {
  return status !== 'completed'
}

// ─── 形状 ─────────────────────────────────────────────────────────────────

export interface TaskItem {
  id: string
  subject: string
  description: string
  /** in_progress 时界面转圈那一行显示的现在进行时短语 */
  activeForm?: string
  /** 认领者（agent 名 / 会话绑定助手 id）；没有这一格 = 没人领 */
  owner?: string
  status: TaskStatus
  /** 这一张完成后要放行的下游 id */
  blocks: string[]
  /** 必须先完成这些才能开工 */
  blockedBy: string[]
  metadata?: Record<string, unknown>
}

/** 列清单一行的读数（真那一份的五格摘要：id / subject / status / owner / blockedBy） */
export interface TaskListSummary {
  id: string
  subject: string
  status: TaskStatus
  owner: string
  activeForm?: string
  /** 只装**还没完成的**那些前置 id（原话 "List of open task IDs that must be resolved first"） */
  blockedBy: string[]
}

export interface TaskUpdatePatch {
  status?: TaskUpdateStatus
  subject?: string
  description?: string
  activeForm?: string
  owner?: string
  metadata?: Record<string, unknown>
  addBlocks?: string[]
  addBlockedBy?: string[]
}

/** 改成功了有哪些格真的变了（工具层那句 `Updated task #<id> <字段名>` 就是它） */
const TASK_FIELD_ORDER = ['subject', 'description', 'activeForm', 'status', 'owner', 'metadata', 'blocks', 'blockedBy'] as const
export type TaskFieldName = typeof TASK_FIELD_ORDER[number]

export type TaskUpdateResult =
  | { ok: true; task: TaskItem; updatedFields: TaskFieldName[]; statusChange?: { from: TaskStatus | 'deleted'; to: TaskStatus | 'deleted' }; deleted?: true }
  | { ok: false; reason: string; task: TaskItem | null }

// ─── 落点与 id 分配 ───────────────────────────────────────────────────────

/**
 * 落点在**调用时**才求值（不是模块级常量）：这几台引擎的根由 Node 侧注册
 * （`agent-state-root.ts` 那条接缝，写模块级常量会在注册之前就算成空前缀）。
 */
function chatTasksRoot(): string {
  requireAgentRoots()
  return path.join(MEMORY_STATE_ROOT, 'chat-tasks')
}
const HIGHWATER_FILE = '.highwatermark'
const JSON_SUFFIX = '.json'

/** 与真那一份同一条 sanitize：非法字符**逐个**换成横杠（`-`），不是下划线、不是丢掉 */
export function sanitizeTaskListId(raw: unknown): string {
  return String(raw ?? '').replace(/[^A-Za-z0-9_-]/g, '-')
}

/** listId 每次现算而不是构造时算死：`QODER_TASK_LIST_ID` 换了不必重建实例（单测与子进程都靠这条） */
export function taskListIdFor(sessionId: string): string {
  return sanitizeTaskListId(process.env.QODER_TASK_LIST_ID || sessionId || 'default')
}

function taskListDirFor(sessionId: string): string {
  return path.join(chatTasksRoot(), taskListIdFor(sessionId))
}

function taskFile(dir: string, id: string): string {
  return path.join(dir, `${String(id)}${JSON_SUFFIX}`)
}

/** 目录里的清单主名：是文件、以 .json 结尾、且**不是点开头**（.highwatermark 与将来的点文件都不算卡） */
function isTaskJsonName(name: string): boolean {
  return name.endsWith(JSON_SUFFIX) && !name.startsWith('.')
}

function idFromFileName(name: string): string {
  return name.slice(0, -JSON_SUFFIX.length)
}

/** 读盘后的原始对象 → 规范形状。认不出的 status 退回 pending（不猜、不丢）；数组缺失补空数组。 */
function normalizeItem(raw: unknown, idFromName: string): TaskItem | null {
  if (!raw || typeof raw !== 'object') return null
  const t = raw as Record<string, unknown>
  // 文件名就是号（写口按 `id → <id>.json` 落）；内层那格缺了或类型不对时以文件名为准，
  // 因为「谁的卡」这件事的真相源是路径，不是内容（同一件事两个来源时永远认路径那个）
  const id = typeof t.id === 'string' && t.id !== '' ? t.id : idFromName
  return {
    id,
    subject: String(t.subject ?? ''),
    description: String(t.description ?? ''),
    ...(typeof t.activeForm === 'string' && t.activeForm !== '' ? { activeForm: t.activeForm } : {}),
    ...(typeof t.owner === 'string' && t.owner !== '' ? { owner: t.owner } : {}),
    status: (TASK_STATUSES.includes(t.status as TaskStatus) ? t.status : 'pending') as TaskStatus,
    blocks: Array.isArray(t.blocks) ? [...new Set(t.blocks.map(String))] : [],
    blockedBy: Array.isArray(t.blockedBy) ? [...new Set(t.blockedBy.map(String))] : [],
    ...(t.metadata && typeof t.metadata === 'object' && !Array.isArray(t.metadata) ? { metadata: t.metadata as Record<string, unknown> } : {}),
  }
}

/** `metadata._internal` 为真 ⇒ 这张卡不进清单（真那一份拿它记 agent-team 的私房账） */
export function isTaskHidden(item: { metadata?: Record<string, unknown> } | null | undefined): boolean {
  return !!item?.metadata && !!item.metadata._internal
}

/**
 * 证据读数：`metadata.evidence` 认字符串或字符串数组（去空白、丢空串、保序）。没有就返回空数组。
 * 判据只有一条 —— **非空**。证据是什么（读到的行 / 命令输出 / 测试结果）由写的人说，这里不猜、不校验格式。
 */
export function evidenceOf(metadata?: Record<string, unknown> | null): string[] {
  const raw = metadata?.evidence
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
  return list.map((x) => String(x ?? '').trim()).filter(Boolean)
}

/** 那一句「改了哪几格」要的是真改了，所以这一格要比内容而不是比"调用方给了没" */
function sameMetadata(a?: Record<string, unknown>, b?: Record<string, unknown>): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))
}

// ─── 进程内互斥（真那一份的 .lock / .task-locks/<id>.lease 在这一层换掉，见头注）──

const lockDepths = new Map<string, number>()

/**
 * 按任务 id 的互斥。同步代码里它恒是无竞争的（不会交错 ⇒ 拿不到锁的那种情形不存在），
 * 保留它的理由有两条：① 让「这一张此刻正在被改」这条事实在代码里可见，
 * ② 将来某处改成异步时，同一 id 的重入会走到这条支路上而不是无声地互相覆盖。
 * 计数而不是布尔：重入时不会在最外层释放。
 */
function withTaskLock<T>(key: string, fn: () => T): T {
  lockDepths.set(key, (lockDepths.get(key) ?? 0) + 1)
  try {
    return fn()
  } finally {
    const depth = (lockDepths.get(key) ?? 1) - 1
    if (depth <= 0) lockDepths.delete(key)
    else lockDepths.set(key, depth)
  }
}

// ─── 引擎 ─────────────────────────────────────────────────────────────────

export class TaskStore {
  /** ⚠ 不用构造参数属性：Node 的 strip-only TS 模式不支持，而本仓的 .ts 会被 node 直接载入
   *  （`npm run mock` 与冒烟脚本都走这条路）—— 显式写这一格才跑得动。`goal-store.ts` 同一条。 */
  private readonly sessionId: string

  constructor(sessionId: string) { this.sessionId = sessionId }

  get listId(): string { return taskListIdFor(this.sessionId) }
  get dir(): string { return taskListDirFor(this.sessionId) }

  /**
   * 形状兼容保留的一格（调用方一直这么写）。现在**真的什么都不做**：
   * 一张卡一个文件 ⇒ 没有「整份装载」这一步；而它必须继续不碰盘，
   * 因为 GET /api/agent/tasks 也走这一格 —— 读口不该在盘上造出一个空目录（）。
   */
  ensureLoaded(): this { return this }

  /** 目录里现读到的全部卡，按主名**数值序**（`Number(a)-Number(b)`，字典序会把 #10 排在 #2 前） */
  private readAll(): TaskItem[] {
    let names: string[]
    try {
      names = fs.readdirSync(this.dir, { withFileTypes: true })
        .filter((e) => e.isFile() && isTaskJsonName(e.name))
        .map((e) => e.name)
    } catch {
      return [] // 目录还不存在 = 这张清单还没人写过
    }
    const items: TaskItem[] = []
    for (const name of names) {
      let item: TaskItem | null
      try {
        item = normalizeItem(JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')), idFromFileName(name))
      } catch {
        continue // 单张坏卡不拖垮整份清单，也不动它（那是别人的数据）
      }
      if (item) items.push(item)
    }
    return items.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0))
  }

  private write(item: TaskItem): void {
    fs.mkdirSync(this.dir, { recursive: true })
    // pretty JSON + 结尾换行 + 0600：三条都是真那一份的字节形状（会话内的计划是隐私数据）
    fs.writeFileSync(taskFile(this.dir, item.id), `${JSON.stringify(item, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  }

  /** `.highwatermark` 的读数；读不到/不是数都算 0（不回写、不造文件 —— 那是 allocateId 的事） */
  private readHighwatermark(): number {
    try {
      const n = parseInt(fs.readFileSync(path.join(this.dir, HIGHWATER_FILE), 'utf8'), 10)
      return Number.isFinite(n) ? n : 0
    } catch {
      return 0
    }
  }

  /**
   * 头注第 4 条那条算式，逐字实现：`max(highwatermark, 目录里最大的数字主名) + 1`，并立刻回写。
   * 两个来源都要问：只问 highwatermark 时，别人手放进去的一张 `7.json` 会被下一张覆盖；
   * 只问目录时，删掉的号会被重新发出去（而邻居卡上残留的引用就会指向一张新卡）。
   */
  private allocateId(): string {
    let maxNumeric = this.readHighwatermark()
    for (const item of this.readAll()) {
      const n = Number(item.id)
      if (Number.isFinite(n) && n > maxNumeric) maxNumeric = n
    }
    const next = maxNumeric + 1
    fs.mkdirSync(this.dir, { recursive: true })
    fs.writeFileSync(path.join(this.dir, HIGHWATER_FILE), `${next}\n`, { encoding: 'utf8', mode: 0o600 })
    return String(next)
  }

  get(id: string): TaskItem | null {
    const key = String(id ?? '')
    if (!key) return null
    return this.readAll().find((t) => t.id === key) || null
  }

  /** 全部卡（含 `_internal` 那些隐藏卡 —— 这一格是「账上有什么」，不是「清单显示什么」） */
  all(): TaskItem[] {
    return this.readAll().map((t) => ({ ...t }))
  }

  /** 清单读数：按 id 数值序，隐藏卡不进，blockedBy 只留还开着的 */
  list(): TaskListSummary[] {
    const items = this.readAll()
    const byId = new Map(items.map((t) => [t.id, t]))
    return items
      .filter((t) => !isTaskHidden(t))
      .map((t) => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        owner: t.owner || '',
        ...(t.activeForm ? { activeForm: t.activeForm } : {}),
        blockedBy: t.blockedBy.filter((bid) => {
          const dep = byId.get(bid)
          // 对面已经不在了 ⇒ 不算前置（头注第 3 条：missing 与 completed 都放行）
          return !!dep && isOpenTaskStatus(dep.status)
        }),
      }))
  }

  /**
   * 只留「对面真的存在」的那些 id 并去重（头注第 3 条：悬空边在加的那一刻就丢）。
   * 除此之外不判别的任何东西 —— 点名自己也算"存在"，照落（核验到的规则只有"对面不存在才丢"这一条，
   * 自环会让这张卡永远领不动，但那是调用方看得见的后果，不由这里替他决定）。
   */
  private acceptedIds(raw: string[] | undefined): string[] {
    if (!raw?.length) return []
    const present = new Set(this.readAll().map((t) => t.id))
    return [...new Set(raw.map(String))].filter((x) => x && present.has(x))
  }

  /** 往对面那张卡上记一笔；对面不存在就不动（这一条与 acceptedIds 是同一个判据的两半） */
  private mirror(id: string, mutate: (peer: TaskItem) => void): void {
    const peer = this.get(id)
    if (!peer) return
    mutate(peer)
    this.write(peer)
  }

  create(input: {
    subject: string
    description: string
    activeForm?: string
    metadata?: Record<string, unknown>
    owner?: string
    addBlocks?: string[]
    addBlockedBy?: string[]
  }): TaskItem {
    return withTaskLock(`${this.listId}:*`, () => {
      const subject = String(input.subject ?? '').trim()
      // description 在 schema 里是必填的（required: [subject, description]），但 REST 与
      // todo_write 那条整表替换的口只有一句话 —— 空那一格退回另一句，两张都不许是空的
      const description = String(input.description ?? '').trim() || subject
      const id = this.allocateId()
      // 先落自己再连边：对面要找的是「已经在盘上的这一张」，反过来那一步会把自己判成不存在
      const item: TaskItem = {
        id,
        subject,
        description,
        ...(input.activeForm ? { activeForm: String(input.activeForm) } : {}),
        ...(input.owner ? { owner: String(input.owner) } : {}),
        status: 'pending',
        blocks: this.acceptedIds(input.addBlocks),
        blockedBy: this.acceptedIds(input.addBlockedBy),
        ...(input.metadata && typeof input.metadata === 'object' ? { metadata: input.metadata } : {}),
      }
      this.write(item)
      for (const x of item.blocks) this.mirror(x, (peer) => { if (!peer.blockedBy.includes(id)) peer.blockedBy.push(id) })
      for (const x of item.blockedBy) this.mirror(x, (peer) => { if (!peer.blocks.includes(id)) peer.blocks.push(id) })
      return { ...item }
    })
  }

  update(id: string, patch: TaskUpdatePatch): TaskUpdateResult {
    return withTaskLock(`${this.listId}:${String(id)}`, () => {
      const task = this.get(id)
      if (!task) return { ok: false, reason: `Task ${String(id)} not found`, task: null }
      if (patch.status !== undefined && !TASK_UPDATE_STATUSES.includes(patch.status)) {
        return { ok: false, reason: `status 非法："${String(patch.status)}"（只能是 ${TASK_UPDATE_STATUSES.join(' / ')}）`, task: { ...task } }
      }
      // deleted 是**动作**：邻居引用刮干净 + unlink（头注第 2 条），所以它不走下面那套改格
      if (patch.status === 'deleted') {
        const out = this.remove(task.id)
        return out.ok
          ? { ok: true, deleted: true as const, task: { ...task }, updatedFields: ['status'], statusChange: { from: task.status, to: 'deleted' as const } }
          : { ok: false, reason: out.reason || `Task ${task.id} not found`, task: { ...task } }
      }

      const before = task
      const next: TaskItem = { ...task, blocks: [...task.blocks], blockedBy: [...task.blockedBy] }
      const changed = new Set<TaskFieldName>()
      if (patch.subject !== undefined && String(patch.subject).trim() && String(patch.subject).trim() !== before.subject) {
        next.subject = String(patch.subject).trim()
        changed.add('subject')
      }
      if (patch.description !== undefined && String(patch.description).trim() && String(patch.description).trim() !== before.description) {
        next.description = String(patch.description).trim()
        changed.add('description')
      }
      if (patch.activeForm !== undefined && String(patch.activeForm) !== (before.activeForm ?? '')) {
        next.activeForm = String(patch.activeForm)
        changed.add('activeForm')
      }
      if (patch.status !== undefined && patch.status !== before.status) {
        next.status = patch.status as TaskStatus
        changed.add('status')
      }
      if (patch.owner !== undefined && String(patch.owner) !== (before.owner ?? '')) {
        next.owner = String(patch.owner)
        changed.add('owner')
      }
      if (patch.metadata !== undefined) {
        next.metadata = patch.metadata
        if (!sameMetadata(before.metadata, patch.metadata)) changed.add('metadata')
      }
      // 依赖：本张的边**只做增**（真那一份的入参就叫 addBlocks/addBlockedBy，没有 removeBlocks 这一格）
      const newBlocks = this.acceptedIds(patch.addBlocks)
      const newBlockedBy = this.acceptedIds(patch.addBlockedBy)
      for (const x of newBlocks) if (!before.blocks.includes(x)) changed.add('blocks')
      for (const x of newBlockedBy) if (!before.blockedBy.includes(x)) changed.add('blockedBy')
      next.blocks = [...new Set([...before.blocks, ...newBlocks])]
      next.blockedBy = [...new Set([...before.blockedBy, ...newBlockedBy])]

      // 收口闸（缺口 3）：翻到 completed 必须带证据。看的是**合并后**会落盘的那一份 metadata ——
      // 常见顺序是先 update 把证据写进 metadata、下一回合再单独翻状态，只看这次 patch 会把那种写法误杀。
      // 已经是 completed 的老卡不再拦（存量不该因为这条新闸被改写或改不回去）；拦的是"新宣称完成"。
      if (patch.status === 'completed' && before.status !== 'completed') {
        const landed = patch.metadata !== undefined ? patch.metadata : before.metadata
        if (evidenceOf(landed).length === 0) {
          return {
            ok: false,
            reason: `Cannot mark task #${before.id} completed without evidence: metadata.evidence is empty `
              + '(evidence = the file lines you read / command output / test result it was verified with). '
              + 'Record the evidence first, or leave it in_progress — nothing was written.',
            task: { ...before },
          }
        }
      }

      this.write(next)
      // 对面那一张也要落同一笔（冗余存储的两半，缺一半依赖图就解不开）
      for (const x of newBlocks) this.mirror(x, (peer) => { if (!peer.blockedBy.includes(next.id)) peer.blockedBy.push(next.id) })
      for (const x of newBlockedBy) this.mirror(x, (peer) => { if (!peer.blocks.includes(next.id)) peer.blocks.push(next.id) })

      const updatedFields = TASK_FIELD_ORDER.filter((f) => changed.has(f))
      return {
        ok: true,
        task: { ...next },
        updatedFields,
        ...(changed.has('status') ? { statusChange: { from: before.status, to: next.status } } : {}),
      }
    })
  }

  /**
   * 永久移除：邻居的 blocks/blockedBy 里刮干净，再 unlink。
   * 顺序是**先刮引用再删文件**：反过来中途崩了就留下一堆指向不存在那张卡的边，
   * 而「指向不存在的 id」在清单上是被当成已放行读掉的 —— 那是会骗人的读数。
   */
  remove(id: string): { ok: boolean; reason?: string } {
    return withTaskLock(`${this.listId}:${String(id)}`, () => {
      const key = String(id ?? '')
      const task = this.get(key)
      if (!task) return { ok: false, reason: `Task ${key} not found` }
      for (const peer of this.readAll()) {
        const blocks = peer.blocks.filter((x) => x !== key)
        const blockedBy = peer.blockedBy.filter((x) => x !== key)
        if (blocks.length === peer.blocks.length && blockedBy.length === peer.blockedBy.length) continue
        this.write({ ...peer, blocks, blockedBy })
      }
      try {
        fs.unlinkSync(taskFile(this.dir, key))
      } catch {
        return { ok: false, reason: `Task ${key} 的文件删不掉（磁盘或权限问题），账没动` }
      }
      return { ok: true }
    })
  }

  /** 一张卡此刻有哪些**还开着**的前置（读侧那句「先确认 blockedBy 是空的」用的就是它） */
  isBlocked(id: string): { blocked: boolean; openBlockers: string[] } {
    const t = this.get(id)
    if (!t) return { blocked: false, openBlockers: [] }
    const openBlockers = t.blockedBy.filter((bid) => {
      const dep = this.get(bid)
      return !!dep && isOpenTaskStatus(dep.status)
    })
    return { blocked: openBlockers.length > 0, openBlockers }
  }

  /**
   * 能不能被认领 —— **现算，不落账**（头注第 3 条）。三条同时成立才算能领：
   * 状态 pending、没有 owner、blockedBy 里每一张要么已完成要么已不存在。
   */
  isClaimable(id: string): { claimable: boolean; openBlockers: string[] } {
    const t = this.get(id)
    if (!t) return { claimable: false, openBlockers: [] }
    const { openBlockers } = this.isBlocked(id)
    return { claimable: t.status === 'pending' && !t.owner && openBlockers.length === 0, openBlockers }
  }

  /** 清空这张清单（单测隔离与「重开一版」用）：卡文件与 highwatermark 一起走，编号从 1 重来 */
  reset(): void {
    withTaskLock(`${this.listId}:*`, () => {
      for (const item of this.readAll()) {
        try { fs.unlinkSync(taskFile(this.dir, item.id)) } catch (e) {
          const code = (e as { code?: string } | undefined)?.code
          if (code !== 'ENOENT') console.warn(`[tasks] 清卡失败 ${item.id}（${code || ''}）—— 这张清单没真的清空`)
        }
      }
      try {
        fs.unlinkSync(path.join(this.dir, HIGHWATER_FILE))
      } catch (e) {
        const code = (e as { code?: string } | undefined)?.code
        if (code !== 'ENOENT') console.warn(`[tasks] 清编号水位失败（${code || ''}）—— 下一版编号不会从 1 重来`)
      }
    })
  }
}

// ─── 渲染（清单行 = Qoder CN 那句原文的形状）───────────────────────────────

/**
 * `#<id> [<status>] <subject> (owner) [blocked by #n, #m]`
 * 两处**只在有内容时才出现**：owner 那个括号、blocked by 那个方括号（且只列还开着的）。
 * 空清单那句是本仓自己补的（原样那份的空态没核到），中文、只说事实、不催模型。
 */
export function renderTaskList(summaries: TaskListSummary[]): string {
  if (!summaries.length) return '任务清单是空的。多步骤的活可以先用 todo_create 拆开，再逐张收。'
  return summaries
    .map((s) => {
      let line = `#${s.id} [${s.status}] ${s.subject}`
      if (s.owner) line += ` (${s.owner})`
      if (s.blockedBy.length) line += ` [blocked by ${s.blockedBy.map((x) => `#${x}`).join(', ')}]`
      return line
    })
    .join('\n')
}

// ─── 「计划」催更提醒（计数判据做成纯函数，好让单测钉得住）──────────────────

/** 哪些工具算「动过清单」：真那一份只认这两个名字（读类工具不重置计数，否则读一次就永远不提醒） */
export const TASK_ACTIVITY_TOOLS = ['todo_create', 'todo_update'] as const

/** 两条计数都到这一格才提醒 */
const TASK_NUDGE_TURN_THRESHOLD = 10

/** 总闸：`AZIYA_TASK_REMINDER_MODE='off'` 时整族提醒一次都不发 */
const TASK_REMINDER_MODE_ENV = 'AZIYA_TASK_REMINDER_MODE'

export interface TaskNudgeCounters {
  /** 上一次「有人动了清单」之后过了多少个回合 */
  turnsSinceLastUpdate: number
  /** 上一次「冒过提醒」之后过了多少个回合 */
  turnsSinceLastReminder: number
}

/** 回合计数往前走一格：这一回合有活动就清零，提醒发出去了另一格清零 */
export function advanceTaskNudgeCounters(
  prev: Partial<TaskNudgeCounters> | null | undefined,
  opts: { taskActivity?: boolean; emittedReminder?: boolean } = {},
): TaskNudgeCounters {
  return {
    turnsSinceLastUpdate: opts.taskActivity ? 0 : (prev?.turnsSinceLastUpdate ?? 0) + 1,
    turnsSinceLastReminder: opts.emittedReminder ? 0 : (prev?.turnsSinceLastReminder ?? 0) + 1,
  }
}

/**
 * 提醒该不该冒：**两条都要够**（`turnsSinceLastUpdate >= 10 && turnsSinceLastReminder >= 10`）。
 * 第二条是防刷屏 —— 少了它，模型在一张空清单上连跑十回合会被逐回合地念。
 * 总闸在这一格判（不在调用方判），否则每个接线点都要重复记一次那条环境变量。
 */
export function shouldEmitTaskReminder(
  counters: Partial<TaskNudgeCounters> | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env[TASK_REMINDER_MODE_ENV] === 'off') return false
  const updates = counters?.turnsSinceLastUpdate ?? 0
  const reminders = counters?.turnsSinceLastReminder ?? 0
  return updates >= TASK_NUDGE_TURN_THRESHOLD && reminders >= TASK_NUDGE_TURN_THRESHOLD
}

/**
 * 提醒正文 —— 用的是 Qoder CN 那句英文原文（逐字），后面接**当前清单**（不是"你去查一下"，
 * 而是当场把读数给它，省一次往返、也免得模型按它记忆里那份旧清单继续走）。
 */
export function renderTaskReminder(listText: string): string {
  return 'The task tools haven\'t been used recently. If you\'re working on tasks that would benefit from '
    + 'tracking progress, consider using todo_create to add new tasks and todo_update to update task status '
    + '(set to in_progress when done). Also consider cleaning up the task list if it has become stale. '
    + 'Only use these if relevant to the current work...\n\n'
    + listText
}
