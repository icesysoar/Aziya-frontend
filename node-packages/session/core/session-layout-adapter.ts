/**
 * session-layout-adapter.ts — 会话存储「双布局」适配（legacy per-file ↔ DSH per-dir event stream）。
 * ============================================================================
 * 布局两档：
 *   ① legacy（per-file）: <baseDir>/<seg>.json          （整文档）
 *   ② DSH-style (per-dir): <baseDir>/<seg>/manifest.json + stream.v1.jsonl
 *
 * 本模块只负责「找到 + 读出」文档（可选 in-place 迁移），**不碰 live 写口**
 * （`src/mock/sessions-store.ts` 的 `saveSessionDoc`/`loadSessionsFrom`）。
 * 是 task-3 event stream 接进现有会话存储的「读路径」基础件。
 *
 * 安全：所有 id → 文件名段都过 `safeFileSegment`（防 `..`/分隔符穿越）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { safeFileSegment } from '../../../src/core-fs-segment.ts'
import {
  migrateSessionDocToStream,
  readSessionDocFromStream,
} from './session-event-store.ts'
import { SessionRefuseError } from './session-format.ts'
/** 旧会话文档形状（读回；`id` 必有，其余字段原样）。 */
export interface LegacySessionDoc {
  id: string
  [key: string]: unknown
}

/** id → 安全文件名段。 */
export function sessionSegment(id: string): string {
  return safeFileSegment(id)
}

/** 给定 baseDir + id，判当前布局：`dir`（per-dir 新）/ `file`（per-file 旧）/ `missing`。 */
export function detectLayout(baseDir: string, id: string): 'dir' | 'file' | 'missing' {
  const seg = sessionSegment(id)
  const dir = path.join(baseDir, seg)
  const file = path.join(baseDir, seg + '.json')
  const stat = (p: string): boolean => {
    try {
      return fs.statSync(p).isDirectory()
    } catch {
      return false
    }
  }
  const manifestExists = (): boolean => {
    try {
      const raw = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')
      return raw.trim().length > 0
    } catch {
      return false
    }
  }
  // 新布局（dir 且有 manifest）优先 —— 即使旧 .json 尚在（迁移中间态）。
  if (stat(dir) && manifestExists()) return 'dir'
  try {
    if (fs.statSync(file).isFile()) return 'file'
  } catch {
    /* not a file */
  }
  return 'missing'
}

/** 读该 id 的会话文档（两布局自适应）。`missing` ⇒ refuse。读时**不**迁移。 */
export function loadSessionDoc(baseDir: string, id: string): LegacySessionDoc {
  const layout = detectLayout(baseDir, id)
  if (layout === 'missing') throw new SessionRefuseError(`会话无档: ${id}（per-dir/per-file 都没）`)
  const seg = sessionSegment(id)
  if (layout === 'dir') {
    const doc = readSessionDocFromStream(path.join(baseDir, seg))
    if (!doc || typeof doc !== 'object') throw new SessionRefuseError('新布局读回非对象')
    return doc as LegacySessionDoc
  }
  // legacy：读 <baseDir>/<seg>.json
  const file = path.join(baseDir, seg + '.json')
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (e) {
    throw new SessionRefuseError(`legacy 档读失败: ${e instanceof Error ? e.message : String(e)}`)
  }
  let doc: unknown
  try {
    doc = JSON.parse(raw)
  } catch (e) {
    throw new SessionRefuseError(`legacy 档坏（非 JSON）: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!doc || typeof doc !== 'object' || typeof (doc as { id?: unknown }).id !== 'string') {
    throw new SessionRefuseError('legacy 档非会话文档（缺 id）')
  }
  return doc as LegacySessionDoc
}

/**
 * 把 legacy per-file 迁到 DSH per-dir（in-place），迁完删旧 .json。幂等：已是
 * per-dir ⇒ no-op（直接返回新 dir，不 re-migrate）。返回新 dir 绝对路径。
 */
export function migrateLegacySessionInPlace(baseDir: string, id: string): string {
  const seg = sessionSegment(id)
  const dir = path.join(baseDir, seg)
  const file = path.join(baseDir, seg + '.json')
  const layout = detectLayout(baseDir, id)
  if (layout === 'dir') return dir
  if (layout === 'missing') throw new SessionRefuseError(`无档可迁: ${id}`)
  // layout === 'file'
  let doc: unknown
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new SessionRefuseError(`legacy 档坏: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!doc || typeof doc !== 'object' || typeof (doc as { id?: unknown }).id !== 'string') {
    throw new SessionRefuseError('legacy 档无 id / 非会话文档')
  }
  migrateSessionDocToStream(doc as Record<string, unknown>, dir)
  // 新布局已建好，删旧 .json（in-place）
  try {
    fs.unlinkSync(file)
  } catch (e) {
    throw new SessionRefuseError(`迁完删旧档失败: ${e instanceof Error ? e.message : String(e)}`)
  }
  return dir
}
