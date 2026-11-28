/**
 * jsonl-store.ts — JSONL 落盘的公共小件（起：经验库/计量/胶囊三份共用）
 * ============================================================================
 * 「逐行 JSON + append-only + 坏行跳过」这三件此前在 experience-store.ts 内联了一份，
 * 又添两份同形状的流水文件 —— 复制第二遍就是第二定义源，故抽成本模块：
 *   readJsonl    读全部（文件不存在 = 真实空库，不是读坏；坏行计数如实回）
 *   appendJsonl  mkdir -p + 逐行追加（不重写既有行 —— append-only 是这些流水文件的契约）
 *   dedupeById   同 id 多行取**最后一条**（append-only 之上做「就地更新」的标准读法：
 *                更新 = 追加新版本行，读口取末条；正常路径不会重写，仅防历史脏档）
 */
import fs from 'node:fs'
import pathMod from 'node:path'
/** JSONL 逐行解析：坏行跳过不中断（流水文件容忍单行坏，计数如实回） */
export function readJsonl<T>(file: string): { items: T[]; badLines: number } {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { items: [], badLines: 0 }
  }
  const items: T[] = []
  let badLines = 0
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try { items.push(JSON.parse(t) as T) } catch { badLines++ }
  }
  return { items, badLines }
}

/** JSONL 追加（mkdir -p + appendFileSync；append-only，不重写既有行） */
export function appendJsonl(file: string, objects: unknown[]): void {
  if (!objects.length) return
  fs.mkdirSync(pathMod.dirname(file), { recursive: true })
  fs.appendFileSync(file, objects.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8')
}

/** 同 id 多行取末条（键由取键函数定；空 id 的行按写入序保留） */
export function dedupeById<T>(items: T[], idOf: (item: T) => string): T[] {
  const byId = new Map<string, T>()
  const noId: T[] = []
  for (const it of items) {
    const id = idOf(it)
    if (!id) { noId.push(it); continue }
    byId.set(id, it)
  }
  return [...byId.values(), ...noId]
}