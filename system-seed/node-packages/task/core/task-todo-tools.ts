/**
 * todo-tools.ts — 任务清单工具：todo_write（）
 * ============================================================================
 * 对齐 deepseek-harness tool-todo 的语义：**整表替换**（无增量编辑），
 * 每项 `{content, status: 'pending'|'in_progress'|'completed'}`，校验 content 非空且唯一、
 * 至多一个 in_progress；返回 counts 便于模型自查进度。
 *
 * 2026-10-10 改：清单从**进程内 Map** 升级成会话级持久化账（`agent/task-store.ts`），
 * 与 `todo_create/todo_update/todo_list` 那一族**共用同一份**。原头注自己标的简化点
 * （"只做进程内存储…暂不接入界面展示"）到此收掉：实例重启不再丢计划，界面也读得到。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { getTaskStore } from '../../agent/core/agent-state.ts'
import { evidenceOf } from '../../session/core/session-task-store.ts'
export type TodoStatus = 'pending' | 'in_progress' | 'completed'

export interface TodoItem {
  content: string
  status: TodoStatus
  /** 这一步凭什么算做完（读到的行 / 命令输出 / 测试结果）；completed 必须有 */
  evidence?: string[]
}

const VALID_STATUS: TodoStatus[] = ['pending', 'in_progress', 'completed']

function parseTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) throw new Error('todos 必须是数组')
  const out: TodoItem[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const content = String((item as { content?: unknown })?.content ?? '').trim()
    const status = String((item as { status?: unknown })?.status ?? '') as TodoStatus
    if (!content) throw new Error('每个 todo 项必须有非空 content')
    if (!VALID_STATUS.includes(status)) {
      throw new Error(`todo status 非法："${status}"（只能是 ${VALID_STATUS.join(' / ')}）`)
    }
    if (seen.has(content)) throw new Error(`todo content 重复："${content}"`)
    seen.add(content)
    const evidence = evidenceOf({ evidence: (item as { evidence?: unknown })?.evidence })
    out.push({ content, status, ...(evidence.length ? { evidence } : {}) })
  }
  const inProgress = out.filter((t) => t.status === 'in_progress').length
  if (inProgress > 1) throw new Error(`至多允许 1 个 in_progress（当前 ${inProgress} 个）——请聚焦单一当前任务`)
  return out
}

/**
 * 整表替换的**差集**（吸收的第一半，形状对着对面的 `history_todo_list by agent_run_id` 量）。
 *
 * 为什么要有这一份：`todo_write` 的语义是整表替换，而回包此前只端出**新的那一份** ——
 * 于是"上一步还挂着 5 条、这一条抹掉了 3 条（其中一条正 in_progress）"这件事在模型和人两侧
 * 都**没有读数**。对面为这一格存了按 run 的历史，我们不另起一条 append-only 流（那张卡②说清了：
 * 历史文件不许写进 `<tasks>/<listId>/`，而另起流就得同时给消费者），先把**该说的那一句当场说出来**。
 *
 * 三条边界：
 *  · **只说真发生过的**：没抹掉也没改状态 ⇒ 返回空串，一行都不多写（"added" 那一格新表里本来就看得见，
 *    把它再数一遍是噪声）。
 *  · 判"改状态"要**同一内容两侧都在**才算 —— 抹掉又重加不算 flip，那是两次动作。
 *  · `dropped` 带上**被抹掉那一刻的状态**：`[was completed]` 与 `[was in_progress]` 是两句话，
 *    后者说的是"当前焦点没了"，这正是整表替换最容易造成的事故。
 */
export interface TodoDiff {
  dropped: Array<{ content: string; status: TodoStatus }>
  added: string[]
  flipped: Array<{ content: string; from: TodoStatus; to: TodoStatus }>
}

export function diffTodoLists(
  before: ReadonlyArray<{ content: string; status: TodoStatus }>,
  after: ReadonlyArray<{ content: string; status: TodoStatus }>,
): TodoDiff {
  const b = new Map(before.map((t) => [t.content, t.status]))
  const a = new Map(after.map((t) => [t.content, t.status]))
  const dropped: TodoDiff['dropped'] = []
  const added: string[] = []
  const flipped: TodoDiff['flipped'] = []
  for (const [content, status] of b) {
    if (!a.has(content)) dropped.push({ content, status })
    else if (a.get(content) !== status) flipped.push({ content, from: status, to: a.get(content) as TodoStatus })
  }
  for (const content of a.keys()) if (!b.has(content)) added.push(content)
  return { dropped, added, flipped }
}

/** 差集 → 那一句话。空差集 ⇒ 空串（调用方据此决定要不要添这一行） */
export function formatTodoReplacementNote(d: TodoDiff, maxItems = 3): string {
  if (!d.dropped.length && !d.flipped.length) return ''
  const clip = (s: string): string => (s.length > 60 ? `${s.slice(0, 60)}…` : s)
  const list = (items: string[]): string =>
    items.slice(0, maxItems).join(', ') + (items.length > maxItems ? `, +${items.length - maxItems} more` : '')
  const parts: string[] = []
  if (d.dropped.length) {
    const droppedText = list(d.dropped.map((x) => `"${clip(x.content)}" [was ${x.status}]`))
    const lostFocus = d.dropped.filter((x) => x.status === 'in_progress').length
    parts.push(`dropped ${d.dropped.length}: ${droppedText}${lostFocus ? ' — the item that was in_progress is gone, so this list no longer has a current focus' : ''}`)
  }
  if (d.flipped.length) parts.push(`status changed ${d.flipped.length}: ${list(d.flipped.map((x) => `"${clip(x.content)}" ${x.from}→${x.to}`))}`)
  return `Compared with the previous list: ${parts.join('; ')}.`
}

/** todo_write — 用整表替换当前任务清单 */
export const todoWriteTool: AgentTool = {
  name: 'todo_write',
  description:
    'Create or update the task list for the current work. Replaces the whole list each call (not an incremental edit). ' +
    'Each item needs a non-empty unique content and a status of pending | in_progress | completed; at most one item may ' +
    'be in_progress. Use it when a task has several steps so you can keep track of and report progress. ' +
    'The reply also names what this call dropped or re-statused compared with the previous list — read that line ' +
    'before moving on, since dropping the in_progress item means the list no longer has a current focus. ' +
    'A task may only be completed with evidence: pass `evidence` (the file lines you read / command output / test ' +
    'result it was verified with). A completed item without evidence is downgraded to in_progress and named in the ' +
    'reply — it is not silently accepted. ' +
    'For per-task dependencies, ownership or tracking across restarts prefer todo_create / todo_update / todo_list — ' +
    'they read and write **the same list** as this tool.',
  parameters: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        description: '完整任务列表（整表替换）',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: '任务描述（非空且唯一）' },
            status: { type: 'string', description: 'pending | in_progress | completed' },
            evidence: {
              type: 'array',
              items: { type: 'string' },
              description: '凭什么算做完（completed 必须给）：读到的文件行 / 命令输出 / 测试结果，一条一句',
            },
          },
          required: ['content', 'status'],
        },
      },
    },
    required: ['todos'],
  },
  // 声明为 async：校验失败时以 **rejected promise** 形式抛错（agent-loop 统一 await 并转 isError 回灌）
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const todos = parseTodos(args.todos)
    // 整表替换落到**持久化清单**上：清掉这一份账里不在新表中的旧项，其余按内容对齐改状态。
    // 之所以还留着这条口子而不是让 todo_* 四件独占：旧调用点与旧图在用整表替换这个语义。
    const s = getTaskStore(ctx?.sessionId)
    // 差集的"前一份"必须在**动手之前**取：动完之后再去读，抹掉的那些已经不在了（那正是这一句要说的事）。
    // 同一份快照也用来动手删 —— 不再二次 `list()`，免得删到别人刚加进去的那一条。
    const snapshot = s.list()
    const before = snapshot.map((x) => ({ content: x.subject, status: x.status as TodoStatus }))
    // completed 必须有证据（缺口 3）：认这一项自带的 evidence，或这张卡上已经写着的 metadata.evidence。
    // 上一次就已经 completed 的老卡不回翻（存量不该被这条新闸改写）；回翻的是**新宣称完成**的那条，
    // 且必须在回包里点名 —— 降级是给模型看的更正，不是无声吞掉。
    const cards = s.all()
    const downgraded: string[] = []
    const final = todos.map((t) => {
      if (t.status !== 'completed') return t
      const hit = cards.find((x) => x.subject === t.content)
      if (hit?.status === 'completed') return t
      if (t.evidence?.length || evidenceOf(hit?.metadata).length) return t
      downgraded.push(t.content)
      return { ...t, status: 'in_progress' as TodoStatus }
    })
    const wanted = new Set(final.map((t) => t.content))
    for (const existing of snapshot) {
      if (!wanted.has(existing.subject)) s.remove(existing.id)
    }
    const cardsNow = s.all()
    for (const t of final) {
      const hit = cardsNow.find((x) => x.subject === t.content)
      // 证据并进 metadata（`evidence` 是这一格的别名：不让模型为了"带证据"去自己拼 metadata 对象）
      const meta = t.evidence?.length ? { metadata: { ...(hit?.metadata ?? {}), evidence: t.evidence } } : {}
      // 已存在的只改状态：不重建、不换号 —— 别的卡上的 blockedBy 记的是号，换号就解不开了
      if (hit) s.update(hit.id, { status: t.status, ...meta })
      else s.update(s.create({ subject: t.content, description: t.content }).id, { status: t.status, ...meta })
    }
    const counts = {
      pending: final.filter((t) => t.status === 'pending').length,
      inProgress: final.filter((t) => t.status === 'in_progress').length,
      completed: final.filter((t) => t.status === 'completed').length,
    }
    const body = final.map((t) => `- [${t.status === 'completed' ? 'x' : t.status === 'in_progress' ? '~' : ' '}] ${t.content}`).join('\n')
    // 抹掉了什么、改了谁的档 —— 当场说出来；整表替换是唯一会"悄悄少掉几条"的那张口
    const note = formatTodoReplacementNote(diffTodoLists(before, final))
    const downgradeNote = downgraded.length
      ? `\nDowngraded to in_progress (no evidence): ${downgraded.map((x) => `"${x}"`).join(', ')}. `
        + 'A task marked completed needs evidence — the file lines you read / command output / test result it was verified with. '
        + 'Pass evidence on that item, or keep it in_progress.'
      : ''
    return {
      __text: `Updated todo list: ${counts.pending} pending, ${counts.inProgress} in progress, ${counts.completed} completed.\n${body}${note ? `\n${note}` : ''}${downgradeNote}`,
    }
  },
}
