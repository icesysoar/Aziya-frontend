// core-package-events.ts — REQ-01 包后端→前端事件通道（contract-11 纯加法修订）
// 后端 context.emit 写环形缓冲并经 WS 广播；前端 ctx.events.on 收 WS 帧，drain() 补断线漏帧。
// 零外部依赖：后端 sys-server、前端 shell-package-runtime、测试脚本共用同一份判据。

export interface PackageEventRecord {
  seq: number
  slug: string
  event: string
  payload: unknown
  at: number
}

export interface PackageEventFrame {
  type: 'package_event'
  slug: string
  event: string
  payload: unknown
  seq?: number
  at?: number
}

const MAX_BUFFER = 256
const MAX_EVENT_NAME = 128
const MAX_PAYLOAD_BYTES = 64 * 1024

type Handler = (payload: unknown, record?: PackageEventRecord) => void

const buffers = new Map<string, PackageEventRecord[]>()
const seqBySlug = new Map<string, number>()
const handlers = new Map<string, Map<string, Set<Handler>>>()

function bucket(slug: string): Map<string, Set<Handler>> {
  let m = handlers.get(slug)
  if (!m) { m = new Map(); handlers.set(slug, m) }
  return m
}

/** 后端 context.emit：合法性与体积闸门后写缓冲、分发本地订阅、交 WS 广播 */
export function push(slug: string, event: string, payload?: unknown, broadcaster?: (slug: string, event: string, payload: unknown, seq: number) => void): PackageEventRecord {
  const s = String(slug || '')
  const e = String(event || '')
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(s)) throw new Error('package event slug 非法')
  if (!e || e.length > MAX_EVENT_NAME) throw new Error('package event 名非法或超长')
  const bytes = Buffer.byteLength(JSON.stringify(payload ?? null) || 'null', 'utf8')
  if (bytes > MAX_PAYLOAD_BYTES) throw new Error(`package event payload 超过 ${MAX_PAYLOAD_BYTES} 字节`)
  const seq = (seqBySlug.get(s) || 0) + 1
  seqBySlug.set(s, seq)
  const rec: PackageEventRecord = { seq, slug: s, event: e, payload: payload ?? null, at: Date.now() }
  const arr = buffers.get(s) || []
  arr.push(rec)
  if (arr.length > MAX_BUFFER) arr.splice(0, arr.length - MAX_BUFFER)
  buffers.set(s, arr)
  const b = bucket(s)
  for (const set of [b.get(e), b.get('*')]) {
    if (!set) continue
    for (const fn of [...set]) {
      try { fn(rec.payload, rec) } catch { /* 单个订阅者异常不阻断其他订阅者 */ }
    }
  }
  try { broadcaster?.(s, e, rec.payload, seq) } catch { /* WS 未就绪时缓冲仍可 drain */ }
  return rec
}

/** 订阅：event 精确匹配或 '*' 通配；返回 unsubscribe */
export function on(slug: string, event: string, handler: Handler): () => void {
  const b = bucket(slug)
  let set = b.get(event)
  if (!set) { set = new Set(); b.set(event, set) }
  set.add(handler)
  return () => off(slug, event, handler)
}

export function once(slug: string, event: string, handler: Handler): () => void {
  const un = on(slug, event, (payload, rec) => { un(); handler(payload, rec) })
  return un
}

export function off(slug: string, event: string, handler: Handler): void {
  bucket(slug).get(event)?.delete(handler)
}

/** 按 seq 补漏：返回 > since 的缓冲事件与最新 seq（供断线恢复/轮询兜底） */
export function drain(slug: string, since = -1): { events: PackageEventRecord[]; latest: number } {
  const arr = buffers.get(slug) || []
  return { events: arr.filter((r) => r.seq > since), latest: seqBySlug.get(slug) || 0 }
}

/** 前端 WS 帧入口：只分发给匹配 slug 的订阅者 */
export function dispatchFromWs(frame: PackageEventFrame | null | undefined): void {
  if (!frame || frame.type !== 'package_event') return
  const b = handlers.get(String(frame.slug || ''))
  if (!b) return
  const rec: PackageEventRecord = {
    seq: Number(frame.seq || 0),
    slug: String(frame.slug || ''),
    event: String(frame.event || ''),
    payload: frame.payload ?? null,
    at: Number(frame.at || Date.now()),
  }
  for (const set of [b.get(rec.event), b.get('*')]) {
    if (!set) continue
    for (const fn of [...set]) {
      try { fn(rec.payload, rec) } catch { /* 隔离订阅者异常 */ }
    }
  }
}
