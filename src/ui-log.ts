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
