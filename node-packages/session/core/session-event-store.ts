/**
 * session-event-store.ts — task-3 会话事件流存储（DSH 对齐）。
 *
 * 目录 <dir> 下：manifest.json + stream.v<version>.jsonl（写租约下 append）。
 *
 * 承重（写侧硬保证、读侧 fail-closed）：
 *  ① seq 严格连续：append 先核既有 log 连续(0..n-1)，新事件接 n..n+m-1；读时再核一次；
 *  ② 末行截断丢弃：读侧最后一条非 JSON 行视为未写完，丢；其上若坏 = 真损坏 = refuse；
 *  ③ 版本闸：manifest.version ≠ 本代 ⇒ refuse（新代写档本代拒，不迁移不认）；
 *  ④ 未知事件 ⇒ refuse；  ⑤ reader 不碰锁（只 manifest+stream 只读）。
 *
 * 说明：本文件管「流格式层」，不碰既有 sessions/*.json（那层迁移是另一步）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { acquireSessionWriteLease } from './session-write-lease.ts'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import {
  MANIFEST_FILE,
  STREAM_FILE,
  SESSION_FORMAT_VERSION,
  EVENT_TYPES,
  type SessionEvent,
  type SessionEventType,
  type SessionManifest,
  SessionRefuseError,
} from './session-format.ts'
function joinFile(dir: string, name: string): string {
  return path.join(dir, name)
}
function diag(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

const VALID_TYPES = new Set(Object.values(EVENT_TYPES) as readonly string[])

function parseEventLine(line: string): SessionEvent {
  let obj: unknown
  try {
    obj = JSON.parse(line)
  } catch {
    throw new SessionRefuseError('event 行坏（非 JSON）')
  }
  const e = obj as SessionEvent
  if (typeof e.type !== 'string' || !VALID_TYPES.has(e.type)) {
    throw new SessionRefuseError(`未知事件类型: ${e.type ?? 'undefined'}`)
  }
  if (!Number.isInteger(e.seq) || e.seq < 0) throw new SessionRefuseError(`seq 非法: ${e.seq}`)
  if (typeof e.time !== 'number' || !Number.isFinite(e.time)) throw new SessionRefuseError('time 非法')
  if (typeof e.data !== 'object' || e.data === null) throw new SessionRefuseError('data 非法')
  return e
}

function loadManifest(dir: string): SessionManifest {
  let raw: string
  try {
    raw = fs.readFileSync(joinFile(dir, MANIFEST_FILE), 'utf8')
  } catch (e) {
    throw new SessionRefuseError(`manifest 不存在/读失败: ${diag(e)}`)
  }
  let m: unknown
  try {
    m = JSON.parse(raw)
  } catch {
    throw new SessionRefuseError('manifest 坏（非 JSON）')
  }
  const manifest = m as SessionManifest
  if (!manifest || typeof manifest.id !== 'string') throw new SessionRefuseError('manifest 缺 id')
  if (typeof manifest.version !== 'number' || manifest.version !== SESSION_FORMAT_VERSION) {
    throw new SessionRefuseError(
      `版本闸失败: 需 ${SESSION_FORMAT_VERSION}, 得到 ${manifest.version ?? 'undefined'}（新代写档本代拒）`,
    )
  }
  if (typeof manifest.createdAt !== 'number' || !Number.isFinite(manifest.createdAt) || manifest.createdAt < 0) {
    throw new SessionRefuseError('manifest createdAt 非法')
  }
  return manifest
}

/**
 * 建/播种/更新会话目录：manifest + stream（events）。
 * force=false（默认，建/播种）：manifest 在位拒（不 clobber）。
 * force=true（更新/重播种）：覆盖既有 manifest+stream。
 * acquireLease=true（默认）：本函数自取/释放 lease（崩溃自释）。
 *   acquireLease=false：假设**调用方已持有本会话 lease**（saveSessionDoc 全路 guard 时用），
 *   只写不碰锁——否则双重取锁即死锁。
 * 每个文件走原子写（tmp+rename）—— 崩溃时旧文件仍在位，不出现半写的 manifest。
 */
function writeSessionInternal(
  dir: string,
  manifest: SessionManifest,
  events: SessionEvent[],
  force = false,
  acquireLease = true,
): SessionManifest {
  const lease = acquireLease ? acquireSessionWriteLease(dir) : undefined
  try {
    if (!force && fs.existsSync(joinFile(dir, MANIFEST_FILE))) {
      throw new SessionRefuseError(`会话已存在: manifest 在位，不 clobber`)
    }
    writeAtomic(joinFile(dir, MANIFEST_FILE), JSON.stringify(manifest, null, 2))
    const lines = events.map((e) => JSON.stringify(e))
    writeAtomic(joinFile(dir, STREAM_FILE(manifest.version)), lines.length ? lines.join('\n') + '\n' : '')
    return manifest
  } finally {
    lease?.release()
  }
}

/** 建新会话目录（manifest + 空 stream）。已存在 manifest 拒（不 clobber）。 */
export function createSession(dir: string, id: string): SessionManifest {
  const manifest: SessionManifest = { id, version: SESSION_FORMAT_VERSION, createdAt: Date.now() }
  return writeSessionInternal(dir, manifest, [])
}

/** 源里最后一个 `turn/end` 的 seq；无则 undefined（默认只能从此处 fork）。 */
export function latestCompletedPrefixBoundary(events: SessionEvent[]): number | undefined {
  let last: number | undefined
  for (const e of events) {
    if (e.type === EVENT_TYPES.turnEnd) {
      if (last === undefined || e.seq > last) last = e.seq
    }
  }
  return last
}

export interface ForkSessionOptions {
  /** 指定从哪个 seq fork；缺省 = 最新完成边界。给的 seq 必须是源里真存在的 event。 */
  atSeq?: number
  cwd?: string
}

export interface ForkResult {
  manifest: SessionManifest
  inheritedEventCount: number
}

/**
 * 分叉源会话：把源「最新完成边界」前缀**复制**到子会话目录（子 manifest
 * `isSeeded:true`、`parentSession:源id`、`inheritedEventCount=前缀长度`）。源一字不动。
 * 子事件的 seq 沿用原 seq（0..boundary），故子 seq 连续。
 */
export function forkSession(fromDir: string, toDir: string, childId: string, opts: ForkSessionOptions = {}): ForkResult {
  const sourceManifest = loadManifest(fromDir)
  const sourceEvents = readEvents(fromDir)
  const boundary =
    opts.atSeq !== undefined ? boundaryFromSourceAtSeq(sourceEvents, opts.atSeq) : latestCompletedPrefixBoundary(sourceEvents)
  if (boundary === undefined) {
    const why = opts.atSeq !== undefined ? `event ${opts.atSeq} 不存在` : '无已完成 turn'
    throw new SessionRefuseError(`源无可用边界可分叉（${why}）`)
  }
  const seed = sourceEvents.slice(0, boundary + 1)
  const childManifest: SessionManifest = {
    id: childId,
    version: SESSION_FORMAT_VERSION,
    createdAt: Date.now(),
    ...(sourceManifest.cwd !== undefined ? { cwd: sourceManifest.cwd } : {}),
    isSeeded: true,
    parentSession: sourceManifest.id,
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
  }
  writeSessionInternal(toDir, childManifest, seed)
  return { manifest: childManifest, inheritedEventCount: seed.length }
}

function boundaryFromSourceAtSeq(events: SessionEvent[], atSeq: number): number | undefined {
  const has = events.some((e) => e.seq === atSeq)
  return has ? atSeq : undefined
}

/** 由会话文档构建 (manifest, events)。manifest 带 docMeta = 除 messages 外全字段；events 每条 message → message 事件。 */
function buildStreamFromDoc(doc: Record<string, unknown>): { manifest: SessionManifest; events: SessionEvent[] } {
  const id = typeof doc.id === 'string' ? doc.id : ''
  if (!id) throw new SessionRefuseError('文档缺 id（非会话文档）')
  const messages = Array.isArray(doc.messages) ? doc.messages : []
  const updatedAt = Number(doc.updatedAt)
  const createdAt = Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now()
  const manifest: SessionManifest = {
    id,
    version: SESSION_FORMAT_VERSION,
    createdAt,
    docMeta: { ...doc, messages: undefined },
    ...(typeof doc.cwd === 'string' ? { cwd: doc.cwd } : {}),
  }
  const events: SessionEvent[] = messages.map((msg, i) => {
    const t = Number((msg as { time?: unknown }).time)
    return {
      type: EVENT_TYPES.message,
      seq: i,
      time: Number.isFinite(t) && t >= 0 ? t : createdAt + i,
      data: msg as Record<string, unknown>,
    }
  })
  return { manifest, events }
}

/**
 * v0 迁移：旧 `sessions/<id>.json` 整文档 → event stream 新格式（§4④）。
 * 每条 message → 一个 `message` 事件（data = 原 message，lossless，按顺序 seq 0..n-1）。
 * manifest 带 `docMeta` = 除 `messages` 外全字段；createdAt 取 `updatedAt`（缺则 now）。
 * 幂等（同 doc 二次迁 docMeta/messages 一致）。manifest 在位拒（不 clobber，建/迁移播种）。
 */
export function migrateSessionDocToStream(doc: Record<string, unknown>, toDir: string): SessionManifest {
  const { manifest, events } = buildStreamFromDoc(doc)
  return writeSessionInternal(toDir, manifest, events)
}

/**
 * 幂等 upsert：会话 doc → event stream 新格式（**更新或建**）。force=true 覆盖既有 manifest。
 * 与 migrateSessionDocToStream 同构；差别只在不 clobber（允许更新同一目录）。
 * 写端 switchover（选项 A）：新会话首写 / 既有新档更新走本口。
 */
export function upsertSessionToStream(dir: string, doc: Record<string, unknown>): SessionManifest {
  const { manifest, events } = buildStreamFromDoc(doc)
  return writeSessionInternal(dir, manifest, events, true)
}

/**
 * 在**调用方已持有**本会话写租约下，把 doc 写成新格式（manifest + stream）。
 * 不取 lease（调用方负责 acquire/release）—— `saveSessionDoc` 全路 guard 后调用，
 * 与旧格式写共享同一把锁（DSH 同型：整段 read-CAS+write 在同一 lease 内）。
 */
export function writeSessionToStreamUnderLease(dir: string, doc: Record<string, unknown>): void {
  const { manifest, events } = buildStreamFromDoc(doc)
  writeSessionInternal(dir, manifest, events, true /*覆盖/建*/, false /*不重取锁*/)
}

/**
 * 读 event stream 拼回「旧会话文档」形状（迁移读回 / lossless 核验）。
 * 拼法：`{ ...docMeta, messages }`（docMeta 来自 manifest；messages 是各 `message`
 * 事件的 data，按 seq 序）。无 `message` 事件（如纯流/空会话）⇒ messages 为空。
 */
export function readSessionDocFromStream(dir: string): Record<string, unknown> {
  const manifest = loadManifest(dir)
  const events = readEvents(dir)
  const messages = events
    .filter((e) => e.type === EVENT_TYPES.message)
    .map((e) => e.data)
  return { ...(manifest.docMeta ?? {}), messages }
}

export interface NewSessionEvent {
  type: SessionEventType
  data: Record<string, unknown>
}

/**
 * 追加事件。seq 由本函数接既有 log 保证连续；调用方不管理 seq。
 * 既有 log 若本身不连续/坏 ⇒ refuse（不在损坏上续写）。
 * 返回：本次追加的事件（含已分配的 seq）。
 */
export function appendEvents(dir: string, events: NewSessionEvent[], opts: { time?: number } = {}): SessionEvent[] {
  if (events.length === 0) return []
  const lease = acquireSessionWriteLease(dir)
  try {
    const manifest = loadManifest(dir)
    // 既有 log fail-closed 核（丢截断尾行、拒真损坏）→ 保证可安全续写。
    const existing = readEvents(dir)
    const nextSeq = existing.length
    const time = opts.time ?? Date.now()
    const appended: SessionEvent[] = events.map((e, i) => ({ type: e.type, seq: nextSeq + i, time, data: e.data }))
    const all = [...existing, ...appended]
    const file = joinFile(dir, STREAM_FILE(manifest.version))
    const text = all.map((ev) => JSON.stringify(ev)).join('\n') + '\n'
    // 全量重写（把截断尾行也规范化掉）：writeFileSync 自带截断重写整内容（已落盘），
    // 再尽力 fsync 保 power-loss durable；fsync 在某些平台/沙箱被拒（EPERM）不崩 ——
    // writeFileSync 已保证字节在盘，fsync 只多一层。
    fs.writeFileSync(file, text)
    try {
      const fd = fs.openSync(file, 'r')
      fs.fsyncSync(fd)
      fs.closeSync(fd)
    } catch {
      // 见注释：fsync 尽力，失败不回滚（内容已写）。
    }
    return appended
  } finally {
    lease.release()
  }
}

/** 读会话全部事件（只读，不碰锁）。末行截断丢弃；其上坏 = refuse。 */
export function readEvents(dir: string): SessionEvent[] {
  const manifest = loadManifest(dir)
  const file = joinFile(dir, STREAM_FILE(manifest.version))
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    raw = ''
  }
  if (!raw.trim()) return []
  const lines = raw.split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.length) return []
  const events: SessionEvent[] = []
  const last = lines.length
  for (let i = 0; i < last; i++) {
    if (i === last - 1) {
      // 最后一条：解析失败 = 未写完尾部，丢；成功 = 完整事件，留。
      try {
        events.push(parseEventLine(lines[i]))
      } catch {
        // 截断尾行，丢弃。
      }
    } else {
      events.push(parseEventLine(lines[i])) // 非末尾坏行 = 真损坏 ⇒ refuse
    }
  }
  for (let k = 0; k < events.length; k++) {
    if (events[k].seq !== k) {
      throw new SessionRefuseError(`seq 不连续：第 ${k} 条期望 ${k}、实 ${events[k].seq}`)
    }
  }
  return events
}
