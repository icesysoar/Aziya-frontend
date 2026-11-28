/**
 * store-tools.ts — 「修改储存数据」的 agent 工具面（data_store）。
 * 与 page_command 分工：page_command 做事（点板块按钮），data_store 改账（读写盘上应用数据）；
 * 合成一件会让动作表混入两种语义层级，选错一次代价是真拉取替代改账。
 * 四条约束：① 目标+动作都是枚举，每个目标固定一条既有端点（不收 path/SQL）；
 * ② 写侧只做三件被审过的事（Alpha 去重入库 / 配额快照 / 回测日志），UI 状态与标签条只读；
 * ③ confirm:true 必带，响应回带 before，拿不到就不改；④ 返回体带结构位（structuredToolResult）。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
// P5：值导入（写成 import type 就是跑起来才 ReferenceError，判据见 tool-deadline 锁 ⑤-4）
import { BACKEND_CALL_DEADLINE_MS } from '../../tool/core/tool-registry.ts'
import { readout, structuredToolResult } from '../../../src/core-structured-result.ts'
/** 后端登记的执行宿主（与 page-tools 同一个形状：打自己这台后端的既有端点） */
export interface DataStoreHost {
  call(method: string, path: string, body?: unknown): Promise<unknown> | unknown
}

let host: DataStoreHost | null = null

/** 后端注册存储读写宿主（传 null 注销） */
export function registerDataStoreHost(h: DataStoreHost | null): void {
  host = h
}

function needHost(): DataStoreHost {
  if (!host) throw new Error('存储读写宿主未注册（本宿主没有后端数据端点）')
  return host
}

export type DataStoreTarget = 'alphas' | 'quota' | 'backtest_log' | 'ui_state' | 'wf_tabs'

interface TargetSpec {
  read: { method: 'GET' | 'POST', path: string }
  /** 写落点；没有就是**只读目标**（拒因会点名，不静默丢参数） */
  write?: { method: 'POST' | 'PUT', path: string }
  /** 写侧允许的载荷键（表外的键丢掉并点名） */
  writeKeys?: string[]
  note: string
}

/** 目标表：真相源就是这张表，描述与拒因都从它派生 */
export const DATA_TARGETS: Record<DataStoreTarget, TargetSpec> = {
  alphas: {
    read: { method: 'GET', path: '/api/wq/alphas' },
    write: { method: 'POST', path: '/api/wq/alphas/ingest' },
    writeKeys: ['alphas'],
    note: '本地 Alpha 库（SQLite，15 万级）：读=按条件分页查；写=按 alpha_id 去重批量入库',
  },
  quota: {
    read: { method: 'GET', path: '/api/wq/quota' },
    write: { method: 'POST', path: '/api/wq/quota/update' },
    writeKeys: ['limit', 'remaining', 'reset_seconds'],
    note: '平台配额快照（正常由回测从 x-ratelimit-remaining 自动写回；这里只用于如实修正）',
  },
  backtest_log: {
    read: { method: 'GET', path: '/api/wq/backtest-history' },
    write: { method: 'POST', path: '/api/wq/backtest-log' },
    writeKeys: ['date', 'tested', 'passed', 'failed'],
    note: '每日回测计数：按天累加，不覆写整天',
  },
  // 两份「界面状态」文档：唯一写者是浏览器（整档 PUT），控制器插手就是覆盖事故 ⇒ 只给读。
  ui_state: {
    read: { method: 'GET', path: '/api/ui-state' },
    note: '界面镜像状态文档（白名单键）。**只读**：它的唯一写者是浏览器那侧，两处写同一份文档会互相回退',
  },
  wf_tabs: {
    read: { method: 'GET', path: '/api/wf-tabs' },
    note: '工作流标签条（开了哪些页 / 当前页）。**只读**：同 ui_state，写者归浏览器',
  },
}

export const DATA_TARGET_NAMES = Object.keys(DATA_TARGETS) as DataStoreTarget[]

/** 写载荷消毒：表外的键丢掉并点名；空数组/非数组一律拒。 */
function sanitizeWrite(spec: TargetSpec, payload: Record<string, unknown>): { kept: Record<string, unknown>; dropped: string[] } {
  const allow = spec.writeKeys || []
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [k, v] of Object.entries(payload || {})) {
    if (allow.includes(k)) kept[k] = v
    else dropped.push(k)
  }
  return { kept, dropped }
}

/** 配额的两条硬判据：不是「看着像数字」就写进去。
 *  remaining>limit 或负数会让面板说出一句假话（used_pct 变负、used 变负），
 *  而这一格是 STOP 判据的输入 —— 假数字会直接改变工作流停不停。 */
function checkQuotaPayload(kept: Record<string, unknown>): string | null {
  const limit = Number(kept.limit)
  const remaining = Number(kept.remaining)
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return 'limit 与 remaining 都必须是数字（本端点是整体覆写，缺一个就会把另一位写成 0）'
  if (limit <= 0) return `limit 必须为正数，收到 ${limit}`
  if (remaining < 0) return `remaining 不能为负，收到 ${remaining}`
  if (remaining > limit) return `remaining(${remaining}) 不能大于 limit(${limit})：那会让面板报出负的使用率`
  return null
}

const dataStoreTool: AgentTool = {
  name: 'data_store',
  description:
    '读写应用的**存储数据**（不是文件、不是外部 API）。目标 ' + DATA_TARGET_NAMES.join(' / ') + '：' +
    '每个目标固定一条既有端点，读用 action=read，写用 action=write + payload。' +
    '写必须带 `confirm:true`，响应回带改前的值（`before`）与丢掉的外来键（`dropped`）。' +
    '`ui_state` / `wf_tabs` 是**只读**目标（它们的唯一写者是浏览器，控制器插一脚就是互相回退的覆盖事故）；' +
    'Alpha 库的写是**按 alpha_id 去重入库**，不是整表替换。' +
    '结果同时给一份结构位（`structured`，含 `wrote`/`before`，与那句人话同源）：按字段读，别解析人话。',
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string', description: `数据目标：${DATA_TARGET_NAMES.join(' | ')}` },
      action: { type: 'string', description: 'read（默认）或 write' },
      payload: { type: 'object', description: '写载荷，键按目标固定：alphas={alphas:[…]}｜quota={limit,remaining,reset_seconds}｜backtest_log={date,tested,passed,failed}' },
      confirm: { type: 'boolean', description: '写操作显式确认（action=write 必带 true）' },
      // 读侧过滤（alphas）
      region: { type: 'string', description: '读 alphas：区过滤' },
      min_sharpe: { type: 'number', description: '读 alphas：sharpe 下限' },
      q: { type: 'string', description: '读 alphas：表达式或 alpha_id 全文匹配' },
      order_by: { type: 'string', description: '读 alphas：排序列' },
      limit: { type: 'number', description: '读 alphas：返回条数' },
      offset: { type: 'number', description: '读 alphas：偏移' },
    },
    required: ['target'],
  },
  dangerous: true,
  // P5：与 page_command 同一族（同一个 callOwnBackend，同一条没有超时的 fetch）。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>) {
    const target = String(args?.target || '').trim() as DataStoreTarget
    const spec = DATA_TARGETS[target]
    if (!spec) throw new Error(`未知数据目标「${target}」。可用：${DATA_TARGET_NAMES.join(' / ')}（本工具只认目标名，不接受路径）`)
    const action = String(args?.action || 'read').trim().toLowerCase()
    if (action !== 'read' && action !== 'write') {
      throw new Error(`action 只能是 read 或 write，收到「${action}」`)
    }

    if (action === 'read') {
      const qs = ['region', 'min_sharpe', 'q', 'order_by', 'limit', 'offset']
        .map((k) => [k, (args as Record<string, unknown>)[k]] as const)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      const out = await needHost().call(spec.read.method, spec.read.path + (qs.length ? `?${qs.join('&')}` : ''))
      const rec = out && typeof out === 'object' ? (out as Record<string, unknown>) : { result: out }
      const data = { target, action, note: spec.note, ...rec }
      return structuredToolResult(`存储 ${target} 读｜${spec.read.path}`, data, readout(rec))
    }

    // —— 写侧：三道闸，缺一道就改不成 ——
    if (!spec.write) {
      throw new Error(`「${target}」是只读目标：${spec.note}`)
    }
    if (args?.confirm !== true) {
      throw new Error(`写「${target}」必须显式带 confirm:true（这条会改盘上数据：${spec.note}）`)
    }
    const payload = (args?.payload && typeof args.payload === 'object' && !Array.isArray(args.payload))
      ? (args.payload as Record<string, unknown>)
      : null
    if (!payload) throw new Error('action=write 需要 payload 对象（键按目标固定，见描述）')
    const { kept, dropped } = sanitizeWrite(spec, payload)
    if (Object.keys(kept).length === 0) {
      throw new Error(`payload 里没有一个键属于「${target}」（允许的键：${(spec.writeKeys || []).join(' / ')}；收到 ${Object.keys(payload).join(' / ') || '空'}）`)
    }
    if (target === 'alphas' && !Array.isArray(kept.alphas)) {
      throw new Error('alphas 必须是数组（每条含 alpha_id 与表达式等字段；单条也要写成 [{…}]，不接受裸对象）')
    }
    if (target === 'quota') {
      const bad = checkQuotaPayload(kept)
      if (bad) throw new Error(`配额载荷不合格：${bad}`)
    }
    // before 必须先拿到：不是为了好看 —— 「改了但说不出改了什么」在这份账上不可接受，
    // 而且读不到就意味着落点不对（此时写下去就是往一个不认识的位置改）。
    const before = await needHost().call(spec.read.method, spec.read.path)
    const out = await needHost().call(spec.write.method, spec.write.path, kept)
    const rec = out && typeof out === 'object' ? (out as Record<string, unknown>) : { result: out }
    const data = {
      target, action, note: spec.note,
      endpoint: spec.write.path,
      wrote: kept,
      before,
      ...(dropped.length ? { dropped } : {}),
      ...rec,
    }
    // 人话只报**端点回来的那半**：`before` 整份可能是一页数据，塞进一行既读不出结论
    // 又把有用读数挤出上限 —— 它留在 `structured.before` 里，程序要多少取多少。
    return structuredToolResult(
      `存储 ${target} 写｜${spec.write.path}｜改前值已随 before 带回${dropped.length ? `（外来键已丢弃：${dropped.join(' / ')}）` : ''}`,
      data,
      readout(rec),
    )
  },
}

/** 存储读写工具集（一件） */
export const storeTools: AgentTool[] = [dataStoreTool]
