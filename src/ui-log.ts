/**
 * ui-log.ts — 界面业务日志落盘（预检结论等"只进日志"的通知）
 * ============================================================================
 * 用户 2026-11-07 口径：通知不再占界面，只进日志；日志要能在网页日志面板看见，
 * 也要落文件（CMD 只保留启动信息）。
 * 这里只做文件这一半：按天一个 JSONL，行 = { ts, level, page, type?, nodeId?, message, external? }（page=工作流，2026-12-04 统一标准：没带页戳的一律由入口补当前页；external=true=后端进程直写，日志面板显示原版 Houdini 的外部进程图标）。
 * 写失败一律吞掉（日志写不进去不能反过来把业务打挂）；目录由调用方给的根推出。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
/** 当天日志文件（<root>/logs/ui-YYYY-MM-DD.log） */
export function uiLogFileOf(root: string, now: number = Date.now()): string {
  const d = new Date(now)
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return pathMod.join(root, 'logs', `ui-${day}.log`)
}

/** 截断某天界面日志（「清空」的真动作；date 由调用方按 YYYY-MM-DD 校验好再传，缺省=今天）。 */
export function truncateUiLog(root: string, date?: string): boolean {
  try {
    const p = date ? pathMod.join(root, 'logs', `ui-${date}.log`) : uiLogFileOf(root)
    fs.mkdirSync(pathMod.dirname(p), { recursive: true })
    fs.writeFileSync(p, '', 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 追加一行界面日志（JSONL）。返回是否真的写进去了（测试要看这个真值）。 */
export function appendUiLog(root: string, entry: Record<string, unknown>, now: number = Date.now()): boolean {
  try {
    const p = uiLogFileOf(root, now)
    fs.mkdirSync(pathMod.dirname(p), { recursive: true })
    const line = JSON.stringify({ ts: now, ...entry }) + '\n'
    fs.appendFileSync(p, line, 'utf-8')
    return true
  } catch {
    return false
  }
}

/* ── T07（2026-12-29）：类型化记录 + 向后兼容读侧 ─────────────────────────────
 * 落盘行从 {ts,level,page,type?,nodeId?,message,external?} 升级为类型化记录：
 *   severity            对齐 hou.severityType（none/message/important/warning/error/fatal）；
 *   source              来源标识（对齐 Houdini entry.source()，缺省沿用 type）；
 *   context             工作流·nodeId（对齐 entry.sourceContext()）；
 *   externalIdentifier  真值来源标识（对齐 hou externalIdentifier；旧 external 布尔仍保留供图标用）。
 * 旧行（没有这些新字段）读侧照读不误：severity 由 level 推导、externalIdentifier 归 null ——
 * 读侧只加字段不删字段，旧日志永远读得出来。 */

/** hou.severityType 档位（Houdini 21 logviewer/model.py；界面仍合三图标，见 ui-log-format.severityOfLog） */
export const HOU_SEVERITY_LEVELS = ['none', 'message', 'important', 'warning', 'error', 'fatal'] as const
export type HouSeverity = (typeof HOU_SEVERITY_LEVELS)[number]

/** 旧 level 档 → hou 严重级映射；未知档兜底 message（不抛错、不造假高档） */
export function houSeverityOfLevel(level: unknown): HouSeverity {
  const l = String(level ?? '').trim().toLowerCase()
  if (l === 'none') return 'none'
  if (l === 'fatal') return 'fatal'
  if (l === 'error' || l === 'err' || l === 'fail' || l === 'failed') return 'error'
  if (l === 'warning' || l === 'warn' || l === 'notice') return 'warning'
  if (l === 'important' || l === 'importantmessage') return 'important'
  return 'message'
}

export interface TypedUiLogLine {
  ts: number
  /** 旧 level 字段（保留原值：debug/info/success/warn/error…） */
  level: string
  /** hou 严重级（新字段；旧行由 level 推导） */
  severity: HouSeverity
  page?: string | null
  type?: string | null
  source?: string | null
  nodeId?: string | null
  /** 工作流·nodeId（新字段；旧行由 page/nodeId 拼出） */
  context?: string | null
  message: string
  external: boolean
  /** 外部来源真值标识（新字段；旧行为 null —— 布尔 external 仍是图标判据） */
  externalIdentifier?: string | null
}

function strOrNull(v: unknown): string | null {
  if (v == null) return null
  const s = String(v)
  return s === '' ? null : s
}

/** 旧行 / 新行 → 类型化记录；非对象输入返回 null（读侧永不抛错） */
export function toTypedUiLogLine(raw: unknown): TypedUiLogLine | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const e = raw as Record<string, unknown>
  const tsNum = typeof e.ts === 'number' && Number.isFinite(e.ts) ? e.ts : (typeof e.ts === 'string' && e.ts ? new Date(e.ts).getTime() : NaN)
  const levelRaw = strOrNull(e.level) ?? strOrNull(e.severity) ?? 'info'
  const severityRaw = strOrNull(e.severity)
  const severity: HouSeverity = severityRaw && (HOU_SEVERITY_LEVELS as readonly string[]).includes(severityRaw)
    ? (severityRaw as HouSeverity)
    : houSeverityOfLevel(levelRaw)
  const page = strOrNull(e.page)
  const nodeId = strOrNull(e.nodeId)
  const context = strOrNull(e.context) ?? (page && nodeId ? `${page}·${nodeId}` : (page || nodeId || null))
  return {
    ts: Number.isFinite(tsNum) ? tsNum : 0,
    level: levelRaw,
    severity,
    page,
    type: strOrNull(e.type),
    source: strOrNull(e.source),
    nodeId,
    context,
    message: e.message == null ? '' : String(e.message),
    external: e.external === true || e.external === 1 || e.external === '1' || e.external === 'true',
    externalIdentifier: strOrNull(e.externalIdentifier) ?? strOrNull(e.externalId),
  }
}

/** JSONL 文本 → 类型化行；坏 JSON / 非对象行跳过（不抛错、不造假数据） */
export function parseUiLogLines(text: string): TypedUiLogLine[] {
  const out: TypedUiLogLine[] = []
  for (const line of String(text ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let raw: unknown
    try { raw = JSON.parse(trimmed) } catch { continue }
    const typed = toTypedUiLogLine(raw)
    if (typed) out.push(typed)
  }
  return out
}
