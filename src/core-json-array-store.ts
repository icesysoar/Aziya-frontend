/**
 * json-array-store.ts — 一张「JSON 数组档」的读写（计划任务表 / 心跳表共用）。
 * ============================================================================
 * 这两张表此前各写一份 `readFileSync + JSON.parse` 与裸 `writeFileSync` + 空 catch：
 * 半截写会留下解析不了的档，下一次开机把它当空表，再一次落盘就用空表盖掉全部作业。
 * 这里把两条边界收成一处：写走 atomic-write（半截状态不存在）；读不出来先把原档改名
 * `.corrupt-<ts>` 留证再当空表 —— 宁可多一份可回滚的档，也不让下一次写把唯一副本吃掉。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { writeAtomic } from './core-atomic-write.ts'
/** 读数组档；缺失 = 空表（首次运行）；读不出/不是数组 ⇒ 原档留证后回空表。 */
export function loadJsonArray(file: string, label: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(file)) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    keepCorrupt(file, label, String(e))
    return []
  }
  if (!Array.isArray(parsed)) {
    keepCorrupt(file, label, `顶层不是数组（${typeof parsed}）`)
    return []
  }
  const rows = parsed.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
  if (rows.length !== parsed.length) {
    console.warn(`[${label}] 跳过 ${parsed.length - rows.length} 条非对象记录（表里只认对象）`)
  }
  return rows
}

/** 落一张数组档；失败只如实记一句，不把内存态说成"已保存"。 */
export function saveJsonArray(file: string, rows: unknown[], label: string): boolean {
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    writeAtomic(file, JSON.stringify(rows, null, 2))
    return true
  } catch (e) {
    console.warn(`[${label}] 落盘失败（内存态仍在，重启会丢这一批）：`, String(e))
    return false
  }
}

function keepCorrupt(file: string, label: string, why: string): void {
  const keep = `${file}.corrupt-${Date.now()}`
  try {
    fs.renameSync(file, keep)
    console.warn(`[${label}] 读不出来（${why}），原档保留在 ${keep}；本次按空表继续`)
  } catch (e) {
    console.warn(`[${label}] 读不出来（${why}）且原档备份失败：`, String(e))
  }
}
