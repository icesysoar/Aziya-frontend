/**
 * ui-log-format.ts — 日志行展示格式（原版 Houdini Log Viewer 六列的唯一格式化出处）
 *
 * 列序：时间（HH:MM:SS.mmm）→ 外部进程图标 → 严重级图标（信息/警告/错误）→ 来源 → 上下文 → 消息。
 * 日志面板与顶栏胶囊共用本模块，避免两处各写一套时间/级别/路径拼法。
 */
export interface LogRowLike {
  ts?: number | string | null
  level?: string | null
  type?: string | null
  nodeId?: string | null
  page?: string | null
  message?: string | null
  external?: boolean | null
}

export type LogSeverity = 'message' | 'warning' | 'error'

function toDate(ts: LogRowLike['ts']): Date {
  if (typeof ts === 'number' && Number.isFinite(ts)) return new Date(ts)
  if (typeof ts === 'string' && ts) {
    const n = Number(ts)
    if (Number.isFinite(n)) return new Date(n)
    const d = new Date(ts)
    if (!Number.isNaN(d.getTime())) return d
  }
  return new Date(NaN)
}

/** Houdini Log Viewer 时间列：本地时区 HH:MM:SS.mmm（毫秒补足三位） */
export function formatLogTime(ts: LogRowLike['ts']): string {
  const d = toDate(ts)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

/** 原版只有信息（Message）/ 警告（Warning）/ 错误（Error）三种严重级图标；success / debug 归信息档 */
export function severityOfLog(level: LogRowLike['level']): LogSeverity {
  const l = String(level ?? '').trim().toLowerCase()
  if (l === 'error' || l === 'err' || l === 'fail' || l === 'failed' || l === 'fatal') return 'error'
  if (l === 'warn' || l === 'warning' || l === 'notice') return 'warning'
  return 'message'
}

export function severityTitle(sev: LogSeverity): string {
  if (sev === 'error') return '错误'
  if (sev === 'warning') return '警告'
  return '信息'
}

/** 来源列：写口给的 type 原值（提示 / 节点 / 包 / engine …）；没有就留空，不造假标签 */
export function logSourceOf(log: LogRowLike | null | undefined): string {
  return String(log?.type ?? '').trim()
}

/** 上下文列：工作流页键 + 节点 id 拼成路径（有哪段写哪段）；都没有就留空 */
export function logContextOf(log: LogRowLike | null | undefined): string {
  const page = String(log?.page ?? '').trim()
  const node = String(log?.nodeId ?? '').trim()
  if (page && node) return `${page}/${node}`
  return node || page || ''
}

/** 消息列：空消息保持空，不再塞自造兜底句 */
export function logMessageOf(log: LogRowLike | null | undefined): string {
  return String(log?.message ?? '')
}
