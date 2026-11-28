/**
 * board-snapshots.ts — WQ 看板快照落盘（唯一一份实现）。
 * 病：快照原先只有前端 Board 的 watch(outputs) 一条触发 ⇒ 走 REST/工具跑整链时只活在内存，
 * 界面读到上次浏览器运行的旧快照（实测 2026-10-06 整链 17/17 而 board-snapshots mtime 停在 10-05）。
 * 两侧共用：POST /api/board-snapshots（前端）与 routes-wq-run（整链/单节点跑完直落）。
 * 判等不重写：内容一致回旧 saved_at 且不碰 mtime；落盘失败不阻塞执行（数据是副产物，报出来即可）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { WQ_BRAIN_BOARD_SNAPSHOTS_DIR, ensureDir, safeSegment } from './core-runtime-data.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
export interface BoardSnapshot {
  node_id: string
  block_type: string
  saved_at: string
  outputs: Record<string, unknown>
}

/** 读一份快照；没有 / 坏档都算「无」（不是错误，第一次打开本来就没有） */
export function loadBoardSnapshot(nodeId: string): BoardSnapshot | null {
  const nid = safeSegment(String(nodeId || ''))
  if (!nid || nid === 'default') return null
  try {
    const doc = JSON.parse(fs.readFileSync(pathMod.join(WQ_BRAIN_BOARD_SNAPSHOTS_DIR, `${nid}.json`), 'utf-8'))
    return doc && typeof doc === 'object' ? (doc as BoardSnapshot) : null
  } catch {
    return null
  }
}

/**
 * 写一份快照。`changed` 告诉你有没有真变（false = 判等命中、未重写）。
 * 写盘失败返回 `{ ok: false, error }` 而**不抛** —— 调用方据此刻意继续。
 */
export function saveBoardSnapshot(
  nodeId: string,
  blockType: string,
  outputs: Record<string, unknown>,
  savedAt = new Date().toISOString(),
): { ok: boolean; changed: boolean; saved_at: string; error?: string } {
  const nid = safeSegment(String(nodeId || ''))
  if (!nid || nid === 'default') return { ok: false, changed: false, saved_at: savedAt, error: 'node_id 必填（safeSegment 化后非空）' }
  const doc: BoardSnapshot = { node_id: nid, block_type: String(blockType || ''), saved_at: savedAt, outputs: outputs && typeof outputs === 'object' ? outputs : {} }
  const file = pathMod.join(WQ_BRAIN_BOARD_SNAPSHOTS_DIR, `${nid}.json`)
  try {
    ensureDir(WQ_BRAIN_BOARD_SNAPSHOTS_DIR)
    try {
      const old = JSON.parse(fs.readFileSync(file, 'utf-8')) as BoardSnapshot
      if (old && JSON.stringify({ block_type: old.block_type, outputs: old.outputs }) === JSON.stringify({ block_type: doc.block_type, outputs: doc.outputs })) {
        return { ok: true, changed: false, saved_at: old.saved_at }
      }
    } catch { /* 无旧档 / 旧档坏 ⇒ 直接写新 */ }
    writeJsonAtomic(file, doc)
    return { ok: true, changed: true, saved_at: doc.saved_at }
  } catch (e) {
    return { ok: false, changed: false, saved_at: doc.saved_at, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * 整链跑完把**每个产出非空**的节点落一份快照。
 * 口径说明：
 * · 只落「有 outputs 的节点」——空对象落盘等于给界面塞一个永远空的面板，
 *   而 `WqBoard` 的 `watch` 也正是按「内容变化」才发 save，两边口径一致。
 * · 返回逐节点的落盘读数（changed / 跳过 / 失败），让调用方能如实报「哪些没落」。
 *   **落盘失败一律不抛**：它是副产物，不该让整链因盘上写不动而判失败。
 */
export function persistWorkflowSnapshots(
  results: Map<string, unknown>,
  blockTypeOf: (nodeId: string) => string,
): { saved: string[]; skipped: string[]; failed: Array<{ node_id: string; error: string }> } {
  const saved: string[] = []
  const skipped: string[] = []
  const failed: Array<{ node_id: string; error: string }> = []
  for (const [nodeId, ports] of results) {
    const outputs = (ports || {}) as Record<string, unknown>
    if (Object.keys(outputs).length === 0) { skipped.push(nodeId); continue }
    const r = saveBoardSnapshot(nodeId, blockTypeOf(nodeId), outputs)
    if (!r.ok) failed.push({ node_id: nodeId, error: r.error || '未知' })
    else saved.push(nodeId)
  }
  return { saved, skipped, failed }
}
