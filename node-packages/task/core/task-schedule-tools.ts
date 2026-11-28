/**
 * schedule-tools.ts — 让助手问得出「这台实例挂着哪些定时运行、下一次是什么时候」（①；形状读实自 Trae CN 的 scheduled task 措辞）。
 * 我们这侧有底盘没门：automation-scheduler 早就把 auto.schedule 节点登记成持久化 cron 作业，可名册里一件定时类工具都没有 ⇒「挂着几条、哪条被停、哪条 cron 再也不会触发」模型问不到、界外也看不到。
 * ⚠ 刻意不做登记/暂停/删除（让模型自己起周期性自主运行是政策问题，要用户点名才有下一张卡）；也不算 cron（下一次触发用调度器自己的 nextCronRun）；
 * 取数走 automation-host 同一条注入口，执行器不静态 import src/mock/*（否则拖进浏览器包，vite build 当场断）。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
export interface ScheduledRunRow {
  id?: string
  name?: string
  cron?: string
  workflow?: string
  enabled?: boolean
  runCount?: number
  lastRunAt?: string | number | null
  lastError?: string
  nextRunAt?: string | null
}

/** 一行读数。`nextRunAt` 为 null 说的是"**这条 cron 再也不会触发**"，不是"不知道" —— 两者是不同的话 */
export function formatScheduledRunRow(j: ScheduledRunRow): string {
  const name = String(j?.name || '(没名字)')
  const id = String(j?.id || '')
  const cron = String(j?.cron || '')
  const wf = String(j?.workflow || '')
  const head = `${name}${id ? ` [${id}]` : ''} · cron「${cron}」→ ${wf || '(没指工作流)'}`
  const state = j?.enabled === false ? '已停' : '在跑'
  const runs = Number.isFinite(Number(j?.runCount)) ? `已跑 ${Math.floor(Number(j?.runCount))} 次` : '没有运行次数读数'
  const next = j?.nextRunAt
    ? `下次 ${String(j.nextRunAt)}`
    : '这条 cron **已无未来触发时刻**（它在名单里躺着，但再也不会跑）'
  const err = String(j?.lastError || '').trim()
  return `- ${head} · ${state} · ${runs} · ${next}${err ? ` · 上次报错：${err}` : ''}`
}

/**
 * 动作面那份回包 → 一段读数。**纯函数 + 不猜形状**：
 *  · `COUNT` 是 '0' ⇒ 明说"一条都没登记"（这不是读不到，是一条真实的空账）；
 *  · `JOBS` 解析不出来 ⇒ 点名解析失败并把原文端回去，**不折成"没有作业"**（那是把读失败冒充结论）；
 *  · 有"已无未来触发"的那几条时，头部那句要把它说出来 —— 那正是没人报过的一类坏数据。
 */
export function formatScheduledRunsReadout(out: Record<string, string> | null | undefined): string {
  const o = (out || {}) as Record<string, string>
  const raw = String(o.JOBS ?? '')
  let rows: ScheduledRunRow[] | null = null
  try {
    const v = JSON.parse(raw || '[]')
    if (Array.isArray(v)) rows = v as ScheduledRunRow[]
  } catch { rows = null }
  if (!rows) {
    return `读不到定时作业的清单（动作面回的 JOBS 不是可解析的 JSON）：${raw.slice(0, 300) || '(空)'}`
  }
  const dead = rows.filter((r) => !r?.nextRunAt).length
  const paused = rows.filter((r) => r?.enabled === false).length
  const head = rows.length
    ? `定时运行读数：${rows.length} 条作业（${paused} 条已停，${dead} 条的 cron 已无未来触发时刻）。`
    : '定时运行读数：现在一条定时作业都没登记（这是账上的空，不是读不到）。'
  const body = rows.map(formatScheduledRunRow).join('\n')
  return body ? `${head}\n${body}` : head
}

/** list_scheduled_runs —— 只读那一面（不登记、不改状态、不删） */
export const listScheduledRunsTool: AgentTool = {
  name: 'list_scheduled_runs',
  description:
    'List the cron jobs this instance has registered for unattended workflow runs: name, schedule, target workflow, ' +
    'whether it is paused, how many times it ran, when it will next fire, and the last error if any. ' +
    'Read-only — it registers nothing, pauses nothing and deletes nothing (creating a scheduled run from the model ' +
    'is a policy decision, not a tool gap). Jobs whose cron can never fire again are named out loud. ' +
    'Only executable in a process with the automation host.',
  parameters: { type: 'object', properties: {} },
  concurrencySafe: true,
  async execute() {
    try {
      const { runAutomation } = await import('../../automation/core/automation-host.ts')
      const out = await runAutomation('auto.schedule_list', {})
      return { __text: formatScheduledRunsReadout(out) }
    } catch (e) {
      // 宿主没注册 ≠ 没有作业：把"这一面读不到"与"账是空的"分成两句话（同一份空，两种意思）
      return { __text: `这一面读不到（本进程没有自动化动作面宿主：${String((e as Error)?.message || e)}）—— 请在带后端的进程里问这一件，别据此判定没有定时作业` }
    }
  },
}
