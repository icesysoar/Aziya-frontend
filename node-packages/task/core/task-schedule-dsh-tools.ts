/**
 * schedule-dsh-tools.ts — G12（对 DSH `schedule_*`）：用户/助手「定时提示」的 Agent 工具面。
 * ============================================================================
 * 让助手问得出/做得了「给我每周一 8 点跑这件事」「下次几点」，并把规则持久化到
 * `.aziya/memory-state/schedules.json`。对 DSH 的 `schedule_create/list/view/edit/delete`。
 *
 * ⚠ 与 `list_scheduled_runs`（automation 无人值守工作流 cron）是两件事：本族
 * 是**用户/助手表面登记的定时提示**，可 CRUD；工作流 cron 是跑已建好的图。
 *
 * 三条纪律（§1.6 / §2.10）：
 *  ① 一能力一描述源：`name`/描述/入参 schema 只在这里定义，`createAgentTools()` 直接收口；
 *     `dangerous` 与 `concurrencySafe` 不另抄（工具描述里的 readonly/写语义与 tool-catalog 的
 *     `readonly` 字段一致）。
 *  ② 执行宿主由 server 启动时注册（`registerScheduleHost`）；未注册（浏览器无后端）→
 *     诚实抛「未注册」，不静默回空（§1.6）。
 *  ③ **子代理不能登记定时**：`ctx.subagentDepth > 0` 一律拒 —— 子任务自己起周期自主
 *     运行是政策问题，不是工具能力；顶层 agent 才许（对齐 DSH 的 subagent gate）。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
// 类型仅 import（编译期擦除，不进浏览器包）：形状真相源在 mock/schedule-store.ts
import type { ScheduleRecord, ScheduleCreateArgs, SchedulePatch } from './task-schedule-store.ts'
export type ScheduleTarget = 'this_session' | 'new_once' | 'new'

const TARGETS = ['this_session', 'new_once', 'new'] as const
function validTarget(t: string | undefined | null): t is ScheduleTarget {
  return t != null && (TARGETS as readonly string[]).includes(t)
}
function asTarget(t: unknown): ScheduleTarget | undefined {
  return typeof t === 'string' && validTarget(t) ? t : undefined
}

/* —— 执行宿主：server 启动时 registerScheduleHost；未注册 → 未注册（§1.6） —— */
export type ScheduleHost = {
  list(): { ok: boolean; list: ScheduleRecord[]; error?: string }
  get(id: string): { ok: boolean; record?: ScheduleRecord; error?: string }
  create(args: ScheduleCreateArgs): { ok: boolean; record?: ScheduleRecord; error?: string }
  update(id: string, patch: SchedulePatch): { ok: boolean; record?: ScheduleRecord; error?: string }
  delete(id: string): { ok: boolean; record?: ScheduleRecord; error?: string }
}
let host: ScheduleHost | null = null
export function registerScheduleHost(h: ScheduleHost | null): void {
  host = h
}
function needHost(): ScheduleHost {
  if (!host) {
    throw new Error('定时提示执行宿主未注册（本进程没有后端 /api/agent 装配）—— 这一面只在带后端的进程能真执行')
  }
  return host
}

/** 子代理拒闸（DSH parity）：登记/改/删定时只许顶层 agent。 */
function assertTopLevel(ctx?: ToolExecutionContext): void {
  const d = ctx?.subagentDepth
  if (d !== undefined && d > 0) {
    throw new Error(
      `子代理不能登记定时任务（当前委派深度 ${d}）：定时会把任务变成会自己周期性再跑，'
      ` + `这是顶层 agent 才许做的事实，请回到主会话登记。`
    )
  }
}

/** 把一条记录说成人话（`scheduledAt` 给 ISO + 相对） */
function fmtDue(ts: number): string {
  try {
    const iso = new Date(ts).toISOString().replace('T', ' ').slice(0, 19)
    return `下一次 ${iso}`
  } catch {
    return '下一次（读数缺失）'
  }
}

/**
 * 把存储返回的错误码说成人话。入参声明 `unknown` 是为了在 `out` 类型推导
 * 受限于 type-only import 时依然稳：无论 `error` 实际是 string/undefined，
 * 这里都只产出字符串，不碰 `.replace` 类型歧义。
 */
function humanizeError(e: unknown): string {
  const s = e == null ? '(无错误码)' : String(e)
  return s
    .replace(/^NO_FUTURE_TRIGGER:\s*/, '这条规则没有未来触发：')
    .replace(/^RRULE_INVALID:\s/, '规则不对：')
    .replace(/^READ_ERROR:\s*/, '存储坏档（未覆写，需先修）：')
    .replace(/^NOT_FOUND$/, '没有这条。')
}

export const scheduleTools: AgentTool[] = [
  {
    name: 'schedule_create',
    description:
      "登记一条**用户/助手定时提示**（对 DSH `schedule_create`）：给一个 RRULE 子集规则，" +
      '系统把『下一次触发时刻』算出来并持久化到本机，之后由服务端 tick 投递。' +
      '规则两行：`DTSTART`（紧凑 `YYYYMMDDTHHMMSS`，可带 `TZID`、`+HHMM`、`Z`）+ `RRULE:FREQ=…;…`。' +
      'FREQ 支持 MINUTELY/HOURLY/DAILY/WEEKLY/MONTHLY/YEARLY；WEEKLY/MONTHLY 可配 BYDAY/BYMONTHDAY/ ' +
      'BYSETPOS、COUNT、UNTIL。`target`：`this_session`=投回当前会话，`new`=每次投新会话，' +
      '`new_once`=投一个新会话后不再（一次性）。没有未来触发（COUNT 用完/UNTIL 过）会拒。',
    usage:
      "用当你被要求「提醒我…」「每周一 8 点…」这类定事，或要把某件事变成会再跑的定时。" +
      '把规则写成两行 DTSTART+RRULE，FREQ 用 -LY 后缀。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '短标题（给列表/视图用的名字，≤ 120 字）' },
        prompt: { type: 'string', description: '到点投给模型的话：完整、自包含（背景+要做的事+期望产出）' },
        rrule: {
          type: 'string',
          description:
            '两行 spec：第一行 DTSTART（紧凑 ISO，如 20260901T080000 或 20260301T103000Z 或 DTSTART;TZID=Asia/Shanghai:20260901T080000），' +
            '第二行 RRULE:FREQ=DAILY；可选 INTERVAL/COUNT/UNTIL/BYHOUR/BYMINUTE/BYDAY/BYSETPOS/BYMONTHDAY',
        },
        target: {
          type: 'string',
          description: '投递目标：this_session（当前会话）/ new（每次新会话）/ new_once（投一次新会话）',
          default: 'this_session',
        },
      },
      required: ['title', 'prompt', 'rrule'],
    },
    concurrencySafe: false,
    async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
      assertTopLevel(ctx)
      const out = needHost().create({
        title: String(args?.title ?? ''),
        prompt: String(args?.prompt ?? ''),
        rrule: String(args?.rrule ?? ''),
        target: asTarget(args?.target),
      })
      return {
        __structured: out,
        __text: out.ok
          ? `已登记定时「${out.record?.title}」[${out.record?.id}] · ${fmtDue(out.record?.scheduledAt || 0)}（target=${out.record?.target || 'this_session'}）`
          : `没登记：${humanizeError(out.error)}`,
      }
    },
  },
  {
    name: 'schedule_list',
    description:
      "列出本机登记的所有定时提示（对 DSH `schedule_list`）：按『下一次触发』升序，" +
      '每条给 id/标题/目标/下一次触发/是否还在跑。只读。',
    usage: '问「我排了哪些定时」「下次几点」时先列出来。',
    parameters: { type: 'object', properties: {} },
    concurrencySafe: true,
    async execute() {
      assertTopLevel()
      const out = needHost().list()
      if (!out.ok) return { __text: `没读到：${out.error}` }
      if (out.list.length === 0) return { __text: '现在一条定时都没登记（这是账上的空，不是读不到）。' }
      const rows = out.list
        .map((r) => {
          const on = r.active ? '在跑' : '已停'
          return `- ${r.title || '(没名字)'} [${r.id}] · ${on} · ${fmtDue(r.scheduledAt)}（target=${r.target}）`
        })
        .join('\n')
      return {
        __structured: out,
        __text: `定时读数：${out.list.length} 条（${out.list.filter((r) => r.active).length} 条在跑）。\n${rows}`,
      }
    },
  },
  {
    name: 'schedule_view',
    description:
      '按 id 看一条定时提示的全貌（对 DSH `schedule_view`）：原始 RRULE、下一次触发、' +
      '目标、注册/更新时间、是否还跑。只读。',
    usage: "某条定时『不对劲』时先 view 它看原始规则与下一次触发。",
    parameters: { type: 'object', properties: { id: { type: 'string', description: '定时 id（schedule_list 给出）' } }, required: ['id'] },
    concurrencySafe: true,
    async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
      assertTopLevel(ctx)
      const out = needHost().get(String(args?.id ?? ''))
      if (!out.ok) return { __text: `没有这条（${out.error || 'NOT_FOUND'}）` }
      const r = out.record
      return {
        __structured: out,
        __text:
          `定时「${r?.title}」[${r?.id}]（${r?.active ? '在跑' : '已停'}）\n` +
          `· 下一次：${fmtDue(r?.scheduledAt || 0)}\n` +
          `· 目标：${r?.target}\n` +
          `· 提示词：${r?.prompt}\n` +
          `· 注册/更新：${new Date(r?.createdAt || 0).toISOString().slice(0, 19)} / ${new Date(r?.updatedAt || 0).toISOString().slice(0, 19)}`,
      }
    },
  },
  {
    name: 'schedule_edit',
    description:
      '改一条已登记的定时提示（对 DSH `schedule_edit`）：改标题/提示词/目标/启停（active）；' +
      '改 RRULE 会**重算下一次触发**，若新规则没有未来触发会把它停在 `active:false`。',
    usage: '要改某条定时的『时间/怎么跑/提示词』时用它；改规则用 rrule 字段。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '定时 id' },
        title: { type: 'string', description: '新标题（可选）' },
        prompt: { type: 'string', description: '新提示词（可选）' },
        rrule: { type: 'string', description: '新两行 spec（可选；改它=重算下一次触发）' },
        target: { type: 'string', description: '新目标 this_session/new/new_once（可选）' },
        active: { type: 'boolean', description: '启/停（可选；停=不再自动投递，不删）' },
      },
      required: ['id'],
    },
    concurrencySafe: false,
    async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
      assertTopLevel(ctx)
      const out = needHost().update(String(args?.id ?? ''), {
        title: args?.title != null ? String(args.title) : undefined,
        prompt: args?.prompt != null ? String(args.prompt) : undefined,
        rrule: args?.rrule != null ? String(args.rrule) : undefined,
        target: asTarget(args?.target),
        active: args?.active != null ? Boolean(args.active) : undefined,
      })
      return {
        __structured: out,
        __text: out.ok
          ? `已改「${out.record?.title}」[${out.record?.id}]；${out.record?.active ? '在跑，' : '已停'}${out.record?.active ? fmtDue(out.record?.scheduledAt || 0) : ''}`
          : `没改：${humanizeError(out.error)}`,
      }
    },
  },
  {
    name: 'schedule_delete',
    description:
      '删一条已登记的定时提示（对 DSH `schedule_delete`）：永久移除（不是停）。' +
      '删除后它的一切随之消失（§1.4）。',
    usage: '某条定时不要了、要彻底删（不是停）时用它。',
    parameters: { type: 'object', properties: { id: { type: 'string', description: '定时 id' } }, required: ['id'] },
    concurrencySafe: false,
    async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
      assertTopLevel(ctx)
      const out = needHost().delete(String(args?.id ?? ''))
      return {
        __structured: out,
        __text: out.ok ? `已删「${out.record?.title}」[${out.record?.id}]。` : `没删：${out.error}`,
      }
    },
  },
]
