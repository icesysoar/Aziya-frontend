/**
 * task-list-tools.ts — 会话任务清单四件（Qoder TaskCreate/TaskGet/TaskUpdate/TaskList）。
 * 命名硬规则：已有 task_update 动项目任务账（task-tools.ts），同名会让一件永远调不到 ⇒ 本族用 todo_*。
 * 与 todo_write 共用同一份持久化清单（界面同一张账）。两件底层功能：① 参数别名与补全（normalizeCreateArgs/
 * normalizeUpdateArgs，导出纯函数，接线只在 execute 开头）；② 错形状提示（整表塞给单卡时回提示，不 throw）。
 * 结果文本逐字对齐 Qoder：created/updated/清单行格式。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { getTaskStore } from '../../agent/core/agent-state.ts'
import { renderTaskList, evidenceOf, type TaskItem, type TaskStatus, type TaskUpdatePatch } from '../../session/core/session-task-store.ts'
function store(ctx?: ToolExecutionContext) {
  return getTaskStore(ctx?.sessionId)
}

/** 纯文本格：只认字符串，数字/布尔按 `String()` 收，其余（对象、数组、null）当没给 */
function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return undefined
}

/** 只在"非空"的意义上算给了值：空串不该顶掉后面的别名（模型先写 `subject:""` 再写 `title:"…"` 是有的） */
function firstStr(...vals: (string | undefined | null)[]): string | undefined {
  for (const v of vals) if (typeof v === 'string' && v.trim() !== '') return v
  return undefined
}

function idList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v.map((x) => String((x as { id?: unknown })?.id ?? x)).filter((x) => x !== '')
  return out.length ? out : undefined
}

function metaObj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

/**
 * 归一化的返回形状：`args` 是认过的键（**未认的键一律丢掉**，别让 `todos` 那种数组顺着往下走），
 * `hint` 是错形状那句提示（没有就 null）。提示是返回值 ⇒ 调用方拿得到、模型也拿得到，且不炸回合。
 */
export interface NormalizedToolArgs {
  args: Record<string, unknown>
  hint: string | null
}

/**
 * 「看起来把整张清单传给了单张卡的工具」的判据：这几个键里挂着数组就认。
 * 真那一份的提示（`Tyl`）说的是同一件事 —— 它不猜你要建哪一张，它把你送回正确的口子上。
 */
function looksLikeWholeList(raw: Record<string, unknown> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return false
  return ['todos', 'tasks', 'items', 'list'].some((k) => Array.isArray(raw[k]))
}

const WRONG_SHAPE_HINT
  = 'That looks like a whole task list, but this tool takes ONE task per call. '
    + 'Call todo_create once per task (subject + description), or todo_update once per task to change one. '
    + 'To replace the entire flat list in a single call use todo_write. Nothing was written.'

/** `subject` 回退到 description 时不截；反方向（description 回退到 subject）**截到 80 字符** */
const BACKFILL_DESCRIPTION_MAX = 80

/**
 * create 侧的别名表（逐格对着真那一份）：
 *   `title` / `name` → `subject`；`content` / 裸 `task` → `description`；`active_form` → `activeForm`。
 * 两格只给了一格就互补：**有 description 缺 subject** ⇒ subject 用那句原文；
 * **有 subject 缺 description** ⇒ description 用 subject 截 80 字符（那一句本来就没那么长，
 * 截是让"抄过来的不是正文"这件事在字节上留痕，不是防超长）。
 */
export function normalizeCreateArgs(raw: Record<string, unknown> | null | undefined): NormalizedToolArgs {
  if (looksLikeWholeList(raw)) return { args: {}, hint: WRONG_SHAPE_HINT }
  const r = raw && typeof raw === 'object' ? raw : {}
  let subject = firstStr(str(r.subject), str(r.title), str(r.name))
  let description = firstStr(str(r.description), str(r.content), str(r.task))
  if (!subject && description) subject = description
  if (!description && subject) description = subject.slice(0, BACKFILL_DESCRIPTION_MAX)
  const activeForm = firstStr(str(r.activeForm), str(r.active_form))
  const metadata = metaObj(r.metadata)
  return {
    args: {
      ...(subject !== undefined ? { subject } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(activeForm !== undefined ? { activeForm } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
    },
    hint: null,
  }
}

/** update 侧的别名表：**只有核验到的那两条** —— `id` / `task_id` → `taskId`；`active_form` → `activeForm`。
 *  其余格按 schema 原名收（create 侧那批 title/name/content 别名是那边的，不往这儿抄：
 *  多收一个没核验的别名，就是把"模型写错了"这件事变成"我们猜对了"，猜错时还静默改错格）。 */
export function normalizeUpdateArgs(raw: Record<string, unknown> | null | undefined): NormalizedToolArgs {
  if (looksLikeWholeList(raw)) return { args: {}, hint: WRONG_SHAPE_HINT }
  const r = raw && typeof raw === 'object' ? raw : {}
  const taskId = firstStr(str(r.taskId), str(r.id), str(r.task_id))
  const activeForm = firstStr(str(r.activeForm), str(r.active_form))
  const subject = str(r.subject)
  const description = str(r.description)
  const status = str(r.status)
  const owner = str(r.owner)
  const metadata = metaObj(r.metadata)
  const evidence = evidenceOf({ evidence: r.evidence })
  const addBlocks = idList(r.addBlocks)
  const addBlockedBy = idList(r.addBlockedBy)
  return {
    args: {
      ...(taskId !== undefined ? { taskId } : {}),
      ...(subject !== undefined ? { subject } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(activeForm !== undefined ? { activeForm } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(owner !== undefined ? { owner } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
      ...(evidence.length ? { evidence } : {}),
      ...(addBlocks !== undefined ? { addBlocks } : {}),
      ...(addBlockedBy !== undefined ? { addBlockedBy } : {}),
    },
    hint: null,
  }
}

/** todo_create —— 建一张活卡（状态恒为 pending；依赖由 todo_update 那一侧连） */
export const taskCreateTool: AgentTool = {
  name: 'todo_create',
  description:
    'Add one task to the structured list for the current session. Use it to break complex work into trackable steps. ' +
    'A task created here is NOT a project-ledger card (that is task_update) — this list lives with the conversation. ' +
    'Set activeForm for the spinner text shown while it is in_progress.',
  parameters: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'A brief, actionable title in imperative form (e.g. "Fix authentication bug")' },
      description: { type: 'string', description: 'What needs to be done' },
      activeForm: { type: 'string', description: 'Present-continuous form shown in the spinner while in_progress. Omit to fall back to the subject.' },
      metadata: { type: 'object', description: 'Arbitrary metadata to attach to the task' },
    },
    required: ['subject', 'description'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const norm = normalizeCreateArgs(args)
    if (norm.hint) return { __isError: true, __text: `ERROR: ${norm.hint}`, success: false, error: norm.hint }
    const subject = String(norm.args.subject ?? '').trim()
    if (!subject) return { __isError: true, __text: 'ERROR: subject is required (or pass title / name / content / task — all of them are accepted)', success: false }
    /**
     * 依赖边不在 `todo_create` 的 schema 里（那边 TaskCreate 只收 subject/description/activeForm/metadata，
     * 边是 update 那一侧的能力）。**但绝不能悄悄丢掉**：模型传了 `addBlockedBy:['1']` 而账上没这条边，
     * 它会以为这张卡还挡着、于是去等一个不存在的前置 —— 或者更糟，下一位读到的是"没有前置"就抢着做了。
     * 所以这里点名拒并指路，不静默接受也不静默丢弃。
     */
    // 判的是**原始 args**：`normalizeCreateArgs` 会把 schema 外的键洗掉，
    // 拿归一化后的那份去查就永远查不到 —— 那正好把"静默丢弃"藏回测试看不见的地方。
    if (Array.isArray(args.addBlocks) || Array.isArray(args.addBlockedBy)) {
      return {
        __isError: true,
        success: false,
        error: 'todo_create 不接受依赖边',
        __text: 'ERROR: todo_create 不接 addBlocks / addBlockedBy（那边 TaskCreate 的 schema 里也没有这两格）。'
          + '先把卡建出来，再用 todo_update 带 addBlockedBy / addBlocks 落依赖 —— 静默丢掉这一格会造出'
          + '「模型以为挡着、账上其实没挡」那种最难查的分叉。',
      }
    }
    const item = store(ctx).create({
      subject,
      description: String(norm.args.description ?? ''),
      ...(norm.args.activeForm ? { activeForm: String(norm.args.activeForm) } : {}),
      ...(metaObj(norm.args.metadata) ? { metadata: metaObj(norm.args.metadata) } : {}),
    })
    return { __text: `Task #${item.id} created successfully: ${item.subject}`, success: true, taskId: item.id, task: publicTask(item) }
  },
}

/** todo_get —— 开工前该读的那一份（含依赖与"前置是否已空"） */
export const taskGetTool: AgentTool = {
  name: 'todo_get',
  description:
    'Retrieve a task by its ID, with the full description, status, owner and both directions of the dependency graph. ' +
    'Before starting work on a task, check that its blockedBy list is empty.',
  parameters: {
    type: 'object',
    properties: { taskId: { type: 'string', description: 'The ID of the task to retrieve' } },
    required: ['taskId'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const norm = normalizeUpdateArgs(args)
    if (norm.hint) return { __isError: true, __text: `ERROR: ${norm.hint}`, success: false, error: norm.hint }
    const s = store(ctx)
    const id = String(norm.args.taskId ?? '')
    const t = s.get(id)
    if (!t) return { __isError: true, __text: `ERROR: Task ${id || '(missing taskId)'} not found`, success: false }
    const { claimable, openBlockers } = s.isClaimable(t.id)
    /**
     * 「读即认领」（bundle `bkn` @24397000）：一张 pending、没人领、前置已清的卡被某个助手读到时，
     * 那边就在同一把变更锁下把它落成 `owner=它、status=in_progress`。
     * 这一格不是可有可无的糖：清单是**多个助手共用**的，没有它两个助手会同时领同一张卡，
     * 而 `todo_list` 上"没人领 = 可领"这一条判据也就没有意义。
     * 但写就要**说出来** —— 悄悄改账是 §1.6 那一族，所以认领结果写进回灌文本里。
     */
    let claimed: string | null = null
    const me = String(ctx?.agentId || ctx?.sessionId || '').trim()
    if (claimable && me && t.status === 'pending' && !t.owner) {
      const out = s.update(t.id, { status: 'in_progress', owner: me })
      if (out.ok) claimed = me
    }
    // blockedBy 那一格给的是**存着的边**（两边冗余落账的那一份），而"此刻还挡着几张"另起一句读数：
    // 两个问题不该共用一个数 —— 前者是账，后者是算出来的
    const after = s.get(t.id) || t
    const blockedBy = t.blockedBy.map(String)
    return {
      __text: [
        `Task #${t.id}: ${t.subject}`,
        `Status: ${after.status}`,
        `Owner: ${after.owner || '(none)'}`,
        ...(claimed ? [`（读即认领：这一张现在归 ${claimed}，状态已从 pending 落到 in_progress）`] : []),
        `Description: ${t.description}`,
        `blocks: ${t.blocks.join(', ') || '(none)'}`,
        blockedBy.length === 0 ? 'blockedBy: none (nothing to wait for)' : `blockedBy: ${blockedBy.join(', ')}`,
        openBlockers.length ? `Still blocked by open task(s): ${openBlockers.map((x) => `#${x}`).join(', ')}` : 'No open blockers',
        claimable ? 'Ready to be claimed (pending, no owner, no open blockers).' : 'Not claimable right now (see status / owner / open blockers above).',
      ].join('\n'),
      success: true,
      taskId: t.id,
      blockedByEmpty: blockedBy.length === 0,
      task: { id: t.id, subject: t.subject, description: t.description, status: t.status, blocks: [...t.blocks], blockedBy },
    }
  },
}

/** todo_update —— 状态推进 + 字段改写 + 依赖增删；status:'deleted' 是永久移除 */
export const taskUpdateTool: AgentTool = {
  name: 'todo_update',
  description:
    'Update a task in the current session list. Mark a task completed only when it is FULLY accomplished — never while ' +
    'tests are failing, implementation is partial, errors are unresolved or a dependency was not found. ' +
    'Completed also requires evidence: pass `evidence` (the file lines you read / command output / test result it was ' +
    'verified with). A completed update without evidence is recorded as in_progress and named in the reply — it is not ' +
    'silently accepted. ' +
    'If you hit a blocker, keep it in_progress and create another task describing what must be resolved. ' +
    'Pass status:"deleted" to permanently remove a task. Read the task first; do not stamp stale state.',
  parameters: {
    type: 'object',
    properties: {
      taskId: { type: 'string', description: 'The ID of the task to update' },
      activeForm: { type: 'string', description: 'Present-continuous form shown in the spinner while in_progress' },
      addBlockedBy: { type: 'array', items: { type: 'string' }, description: 'Task IDs that block this task (dropped if that task does not exist)' },
      addBlocks: { type: 'array', items: { type: 'string' }, description: 'Task IDs that this task blocks (dropped if that task does not exist)' },
      description: { type: 'string', description: 'New description for the task' },
      evidence: {
        type: 'array',
        items: { type: 'string' },
        description: '凭什么算做完（status:"completed" 必须给）：读到的文件行 / 命令输出 / 测试结果，一条一句。会并进 metadata.evidence',
      },
      metadata: { type: 'object', description: 'Metadata keys to merge into the task; null deletes the resulting key' },
      owner: { type: 'string', description: 'New owner for the task' },
      status: { type: 'string', description: 'New status: pending | in_progress | completed | deleted' },
      subject: { type: 'string', description: 'New subject for the task' },
    },
    required: ['taskId'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const norm = normalizeUpdateArgs(args)
    if (norm.hint) return { __isError: true, __text: `ERROR: ${norm.hint}`, success: false, error: norm.hint }
    const s = store(ctx)
    const id = String(norm.args.taskId ?? '')
    if (!id) return { __isError: true, __text: 'ERROR: taskId is required (or pass id / task_id — both are accepted)', success: false }

    const patch: TaskUpdatePatch = {}
    let requestedStatus = norm.args.status !== undefined ? String(norm.args.status) : undefined
    if (norm.args.subject !== undefined) patch.subject = String(norm.args.subject)
    if (norm.args.description !== undefined) patch.description = String(norm.args.description)
    if (norm.args.activeForm !== undefined) patch.activeForm = String(norm.args.activeForm)
    if (norm.args.owner !== undefined) patch.owner = String(norm.args.owner)
    if (Array.isArray(norm.args.addBlocks)) patch.addBlocks = norm.args.addBlocks.map(String)
    if (Array.isArray(norm.args.addBlockedBy)) patch.addBlockedBy = norm.args.addBlockedBy.map(String)
    // metadata 是**合并**而不是整格替换（原话 "Merge metadata keys into the task"）：
    // 值为 null 的那一格删掉。别的格都是"给了就改"，只有这一格给的是增量。
    // `evidence` 是 metadata.evidence 的别名 —— 并进同一格，不让模型为了带证据去自己拼 metadata 对象。
    const incoming = metaObj(norm.args.metadata)
    const evidence = evidenceOf({ evidence: norm.args.evidence })
    if (incoming || evidence.length) {
      const current = s.get(id)?.metadata || {}
      const merged: Record<string, unknown> = { ...current }
      for (const [k, v] of Object.entries(incoming ?? {})) {
        if (v === null) delete merged[k]
        else merged[k] = v
      }
      if (evidence.length) merged.evidence = evidence
      patch.metadata = merged
    }

    // 收口闸（缺口 3）：completed 必须有证据。存量已 completed 的老卡不回翻；新宣称完成却拿不出证据
    // ⇒ 降级 in_progress 并在回包点名，不静默接受（底层 task-store 是硬闸，这里是给模型的更正）。
    let downgradeNote = ''
    if (requestedStatus === 'completed') {
      const before = s.get(id)
      const landed = patch.metadata ?? before?.metadata
      if (before?.status !== 'completed' && evidenceOf(landed).length === 0) {
        requestedStatus = 'in_progress'
        downgradeNote = '\nDowngraded to in_progress: you asked for completed but passed no evidence. '
          + 'Completed requires evidence — the file lines you read / command output / test result it was verified with. '
          + 'Pass `evidence` (or keep it in_progress).'
      }
    }
    if (requestedStatus !== undefined) patch.status = requestedStatus as TaskStatus

    const out = s.update(id, patch)
    if (!out.ok) return { __isError: true, __text: `ERROR: ${out.reason}`, success: false, error: out.reason }
    const updatedFields = out.updatedFields
    if (out.deleted) {
      return {
        __text: `Task #${out.task.id} deleted`,
        success: true,
        taskId: out.task.id,
        updatedFields,
        ...(out.statusChange ? { statusChange: out.statusChange } : {}),
      }
    }
    return {
      __text: `Updated task #${out.task.id}${updatedFields.length ? ` ${updatedFields.join(', ')}` : ''}${downgradeNote}`,
      success: true,
      taskId: out.task.id,
      updatedFields,
      ...(out.statusChange ? { statusChange: out.statusChange } : {}),
      task: publicTask(out.task),
    }
  },
}

/** todo_list —— 清单行 + 结构化读数（按 id 数值序，隐藏卡不进） */
export const taskListTool: AgentTool = {
  name: 'todo_list',
  description:
    'List all tasks in the current session list. Prefer working on tasks in ID order (lowest first) — earlier tasks ' +
    'usually set up context for later ones. A task whose blockedBy list is non-empty cannot be claimed until those ' +
    'dependencies resolve.',
  parameters: { type: 'object', properties: {} },
  async execute(_args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const summaries = store(ctx).list()
    return {
      __text: renderTaskList(summaries),
      success: true,
      tasks: summaries.map((t) => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        ...(t.owner ? { owner: t.owner } : {}),
        blockedBy: t.blockedBy,
      })),
    }
  },
}

/** 回给模型的那一份卡：字段名单固定，不把内存里的多余格（将来的）顺手漏出去 */
function publicTask(t: TaskItem) {
  return { id: t.id, subject: t.subject, description: t.description, status: t.status, blocks: [...t.blocks], blockedBy: [...t.blockedBy] }
}

export const todoListTools: AgentTool[] = [taskCreateTool, taskGetTool, taskUpdateTool, taskListTool]
