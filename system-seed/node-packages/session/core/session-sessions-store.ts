/**
 * sessions-store.ts — 单聊会话落盘存储层（mock/server.ts 接线，本层可单测）
 * ============================================================================
 * 数据本地化 Phase C（用户「数据都用本地不要浏览器缓存」）：
 * 单聊会话历史此前只活在前端浏览器 localStorage（openaziya_sessions），
 * 换浏览器/清缓存即丢 → 升级为服务端真相源：
 *   data/sessions/<sid>.json   每会话一个文档（Session 对象原样：含 messages/meta/cwd…）
 *   data/sessions/_meta.json   全局元数据 { activeSessionId, groups }
 * 文件名走 workflow-store 同款白名单（session id 前端生成为 ASCII `s_<ts>_<rand>`，
 * 但 id 来自客户端体 → 必须防 `..`/分隔符穿越）。原子写 tmp+rename（platform-29 同款）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// 原子写那一句只有一份：./atomic-write.ts（tmp 命名 .tmp-<pid>-<ts> 是各 store 跳半截产物认的那一种）
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { safeFileSegment } from '../../../src/core-fs-segment.ts'
// task-3 双布局：per-dir 新布局（event stream）读回 + 写端 switchover（选项 A）
import { readSessionDocFromStream, writeSessionToStreamUnderLease } from './session-event-store.ts'
import { acquireSessionWriteLease, SessionAlreadyOwnedError } from './session-write-lease.ts'
import { migrateLegacySessionInPlace } from './session-layout-adapter.ts'
import {
  buildForkDoc, buildForkSeed, cloneForkMessages, planFork, type SessionKind,
} from './session-fork.ts'
/** 一次读盘的形状（坏档与「没这条会话」是两件事，分开报：后者要 404、前者要说得出为什么） */
export interface ReadDocResult {
  doc: Record<string, unknown> | null
  error?: 'not_found' | 'unreadable'
}

/** 会话 id → 文件名（白名单直用；不命中走 base64url 编码防穿越） */
export function sessionFileNameOf(id: string): string {
  return safeFileSegment(id) + '.json'
}


/**
 * 写单个会话文档（整对象原样落盘，前端 Session 形状后端不解读）。
 * 乐观锁：若 session 携带 `version`，则与盘上现有文档的 version 比较——
 * 盘上版本更新（他人已写入）时返回 { conflict: true, serverVersion }，不落盘。
 * 无 version 的旧文档/首次写入直接覆盖（向后兼容）。
 */
export function saveSessionDoc(
  dir: string,
  session: { id?: string } & Record<string, unknown>,
): { ok: boolean; conflict?: boolean; serverVersion?: number } {
  if (!session || typeof session.id !== 'string' || !session.id) return { ok: false }
  fs.mkdirSync(dir, { recursive: true })
  const seg = safeFileSegment(session.id)
  const newDir = pathMod.join(dir, seg)
  const newManifest = pathMod.join(newDir, 'manifest.json')
  const legacyPath = pathMod.join(dir, seg + '.json')

  // ⚠ 写端 lease guard（DSH 同型）：read-CAS+write 全在**同一把**会话写租约下，
  // 消除「读 version 与写之间被别的写者插一写」的 TOCTOU。
  //   · 新格式写走 writeSessionToStreamUnderLease（不重取锁，否则双重取锁即死锁）；
  //   · 旧格式写直接 writeAtomic（也在这把锁内，杜绝 legacy 写与「读旧档触发迁移」的竞态）；
  //   · 布局判定**也在锁内**重读（lock 下盘面稳定，判定不受并发写污染）。
  let lease
  try {
    lease = acquireSessionWriteLease(newDir)
  } catch (e) {
    // 另一进程正活持有本会话写租约（DSH 同型：活持有者不夺、不写）。
    // 单进程内该路径不会发生（事件环串行、全同步），仅多实例同开同会话时触发 ——
    // 报「忙/冲突」让调用方重试，而非崩掉整个 mock 服务。
    if (e instanceof SessionAlreadyOwnedError) {
      return { ok: false, conflict: true }
    }
    throw e
  }
  try {
    const hasNew = fs.existsSync(newManifest)
    const hasLegacy = fs.existsSync(legacyPath)
    // 乐观锁校验：客户端带 version 时，与**当前布局**的盘上 version 比对
    // （新优先；新读不出/坏 = 0；旧 = 读 .json）。
    const incomingVersion = Number(session.version ?? 0)
    let serverVersion = 0
    if (hasNew) {
      try {
        serverVersion = Number(readSessionDocFromStream(newDir).version ?? 0)
      } catch { /* 新档读不出 = 0 */ }
    } else if (hasLegacy) {
      try {
        serverVersion = Number(JSON.parse(fs.readFileSync(legacyPath, 'utf-8')).version ?? 0)
      } catch { /* 坏文件视为 version 0 */ }
    }
    if (serverVersion > incomingVersion) {
      return { ok: false, conflict: true, serverVersion }
    }
    // ⚠ 「相等」也算冲突（2026-10-23 接管实测 P12：两扇窗口同开时，A 窗刚写进去的那张工具卡
    // 被 B 窗整条抹掉，而这一路**连 409 都没回** —— 于是渲染层那条「按消息 id 合并」的 409 重试
    // 根本没机会跑）。旧写法只拦 `server > incoming`，可客户端的 version 是从**自己那份快照**
    // +1 得来的：B 在 A 写之前水合成 N-1，自己 +1 就是 N，盘上也正好是 N ⇒ 看起来合法，
    // 实际 B 手里的 messages 是旧的。真正的 CAS 要的是「你就是紧接着上一版的那个人」：
    // incoming === serverVersion + 1。缺这一格，多窗口下的过程上报会整条丢。
    // 两个「> 0」是刻意的：这一支只管双方都真的带了版本那一种；没带版本的写入仍由
    // 上面那一支（盘上 > 带来）判 —— 不拿新造出来的规则去打死没有版本的存量写入。
    if (incomingVersion > 0 && serverVersion > 0 && incomingVersion !== serverVersion + 1) {
      return { ok: false, conflict: true, serverVersion }
    }

    // 写端 switchover（选项 A）：新胜 / 新会话建；既有旧档保旧（懒迁在读口 readSessionDoc）。
    if (hasNew || !hasLegacy) {
      writeSessionToStreamUnderLease(newDir, session)
      if (hasLegacy) {
        try { fs.unlinkSync(legacyPath) } catch { /* 清旧尽力而为 */ }
      }
    } else {
      writeAtomic(legacyPath, JSON.stringify(session, null, 2))
    }
    saveSessionIndex(dir)
    return { ok: true }
  } finally {
    lease.release()
    // 旧格式写 / 冲突拒路 只会创建会话目录而不写 manifest；释放后锁已删。
    // 此时若目录已空（新格式写出的 manifest+stream 会使其非空、不受影响），清掉它，
    // 避免双布局期在 legacy 会话旁留下空格子（读口本就跳过无 manifest 的目录）。
    try {
      if (fs.readdirSync(newDir).length === 0) {
        fs.rmdirSync(newDir)
      }
    } catch { /* 清理尽力而为：非空（含新格式产物）则不动 */ }
  }
}

export function deleteSessionDoc(dir: string, id: string): void {
  const seg = safeFileSegment(String(id || ''))
  const newDir = pathMod.join(dir, seg)
  const legacyPath = pathMod.join(dir, seg + '.json')
  // 两布局都删（删一个即删该会话的一切；§1.4）
  try {
    fs.rmSync(legacyPath, { recursive: false, force: true })
  } catch { /* 旧档无 = 正常 */ }
  try {
    fs.rmSync(newDir, { recursive: true, force: true })
  } catch { /* 新档无/删不掉 = 尽力而为 */ }
  saveSessionIndex(dir)
}

/**
 * 开机/每次读取：目录内全部会话文档。
 * 支持双布局：① legacy per-file（`<seg>.json`）；② DSH per-dir（`<seg>/manifest.json`+`stream.v1.jsonl`）。
 * 坏档跳过（两布局同口径：读不出就不进清单）。`_` 前缀为元数据不算会话。
 */

// ── 回收站（idx-trash）─────────────────────────────────────────────────────────────
// 删除即永久 ⇒ 改「删除 = 进 .trash/，id 保留，24h 后硬删，可 restore」。
// 真相源仍各会话文档；.trash/ 只是落盘位置切换（§1.4 一实体一位置）。
const TRASH_RETENTION_MS = 24 * 60 * 60 * 1000
const TRASH_DIR_NAME = '.trash'
function trashDirOf(dir: string): string { return pathMod.join(dir, TRASH_DIR_NAME) }
function trashMetaPath(dir: string): string { return pathMod.join(trashDirOf(dir), 'trash-meta.json') }
function loadTrashMeta(dir: string): Record<string, number> {
  if (!fs.existsSync(trashMetaPath(dir))) return {}
  try {
    const m = JSON.parse(fs.readFileSync(trashMetaPath(dir), 'utf-8'))
    return m && typeof m === 'object' ? m : {}
  } catch { return {} }
}
function saveTrashMeta(dir: string, meta: Record<string, number>): void {
  fs.mkdirSync(trashDirOf(dir), { recursive: true })
  writeAtomic(trashMetaPath(dir), JSON.stringify(meta, null, 2))
}
/** 会话在 trash 里的落点（per-dir 新档 → 子目录；legacy 单文件 → 文件） */
function trashPathOf(dir: string, id: string): string {
  const seg = safeFileSegment(String(id))
  const d = pathMod.join(dir, seg)
  const legacy = pathMod.join(dir, seg + '.json')
  if (fs.existsSync(d)) return pathMod.join(dir, TRASH_DIR_NAME, seg) // per-dir
  if (fs.existsSync(legacy)) return pathMod.join(dir, TRASH_DIR_NAME, seg + '.json') // legacy
  return pathMod.join(dir, TRASH_DIR_NAME, seg + '.json') // 默认按文件
}
/** 删除会话 → 进回收站（两布局都支持）。返回 { ok, trashed, id }。 */
export function moveSessionToTrash(dir: string, id: string): { ok: boolean; trashed?: boolean; id?: string } {
  if (!id) return { ok: false }
  let p: string | null = null
  const legacyPath = pathMod.join(dir, safeFileSegment(id) + '.json')
  const newDir = pathMod.join(dir, safeFileSegment(id))
  if (fs.existsSync(newDir)) p = newDir
  else if (fs.existsSync(legacyPath)) p = legacyPath
  if (!p) return { ok: false, trashed: false }
  const meta = loadTrashMeta(dir)
  fs.mkdirSync(trashDirOf(dir), { recursive: true })
  try {
    fs.renameSync(p, pathMod.join(trashDirOf(dir), safeFileSegment(id) + (p === legacyPath ? '.json' : '')))
  } catch (e) {
    return { ok: false }
  }
  meta[id] = Date.now()
  saveTrashMeta(dir, meta)
  saveSessionIndex(dir)
  return { ok: true, trashed: true, id }
}
/** 从回收站恢复会话（移回原位置）。 */
export function restoreSessionFromTrash(dir: string, id: string): { ok: boolean; restored?: boolean; id?: string } {
  if (!id) return { ok: false }
  const seg = safeFileSegment(id)
  const p = pathMod.join(trashDirOf(dir), seg + '.json')
  const d = pathMod.join(trashDirOf(dir), seg)
  let src: string | null = null
  if (fs.existsSync(d)) src = d
  else if (fs.existsSync(p)) src = p
  if (!src) return { ok: false }
  fs.mkdirSync(dir, { recursive: true })
  let dst: string
  if (fs.existsSync(src) && fs.readdirSync(src).some(f => f === 'manifest.json')) dst = pathMod.join(dir, seg)
  else dst = pathMod.join(dir, seg + '.json')
  try {
    fs.renameSync(src, dst)
  } catch (e) {
    return { ok: false }
  }
  const meta = loadTrashMeta(dir)
  delete meta[id]
  saveTrashMeta(dir, meta)
  saveSessionIndex(dir)
  return { ok: true, restored: true, id }
}
/** 24h 过期硬删；返回清理条数。 */
export function purgeExpiredTrash(dir: string, nowMs?: number): number {
  const now = nowMs ?? Date.now()
  const meta = loadTrashMeta(dir)
  let n = 0
  for (const id of Object.keys(meta)) {
    if (now - meta[id] > TRASH_RETENTION_MS) {
      const seg = safeFileSegment(id)
      try { fs.rmSync(pathMod.join(trashDirOf(dir), seg + '.json'), { recursive: false, force: true }) } catch {}
      try { fs.rmSync(pathMod.join(trashDirOf(dir), seg), { recursive: true, force: true }) } catch {}
      delete meta[id]
      n++
    }
  }
  if (n > 0) saveTrashMeta(dir, meta)
  return n
}
/** 列出回收站会话（id + trashedAt）。 */
export function listTrashSessions(dir: string): Array<{ id: string; trashedAt: number }> {
  return Object.entries(loadTrashMeta(dir)).map(([id, t]) => ({ id, trashedAt: t }))
}
/** 硬删回收站里某一条（force，绕 24h）。 */
export function deleteTrashedSession(dir: string, id: string): { ok: boolean; deleted?: boolean; id?: string } {
  if (!id) return { ok: false }
  const meta = loadTrashMeta(dir)
  if (!meta[id]) return { ok: false }
  const seg = safeFileSegment(id)
  try { fs.rmSync(pathMod.join(trashDirOf(dir), seg + '.json'), { recursive: false, force: true }) } catch {}
  try { fs.rmSync(pathMod.join(trashDirOf(dir), seg), { recursive: true, force: true }) } catch {}
  delete meta[id]
  saveTrashMeta(dir, meta)
  saveSessionIndex(dir)
  return { ok: true, deleted: true, id }
}
export { TRASH_RETENTION_MS }

export function loadSessionsFrom(dir: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(dir)) return []
  const out: Array<Record<string, unknown>> = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json') && !entry.name.startsWith('_')) {
      // ① legacy: <dir>/<seg>.json
      try {
        const s = JSON.parse(fs.readFileSync(pathMod.join(dir, entry.name), 'utf-8'))
        if (s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.messages)) out.push(s)
      } catch { /* 坏文件跳过 */ }
    } else if (entry.isDirectory()) {
      // ② DSH per-dir: <dir>/<seg>/  （manifest 在位才认；readSessionDocFromStream 自带版本闸/seq核）
      try {
        const s = readSessionDocFromStream(pathMod.join(dir, entry.name))
        if (s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.messages)) out.push(s)
      } catch { /* 坏新档跳过 */ }
    }
  }
  out.sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))
  return out
}


// ── 会话索引（idx-index）─────────────────────────────────────────────────────────────────────────────
// 真相源仍是各会话文档；index.json 是**派生视图**（§1.6 人机同源）：
//   只读它做「列表/检索」快路，写它只在会话落盘/删除时。坏档/缺档不假成功——现算回落。
/** 日期（YYYY-MM-DD，本地时区）；无/坏时间戳 → 空串。 */
function toIsoDate(ms: unknown): string {
  const t = Number(ms)
  if (!Number.isFinite(t) || t <= 0) return ''
  const d = new Date(t)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
/** 从一条消息里抽一段可用正文（string 直用；array 取首 text；其余 toString）。 */
function messageTextOf(m: any): string {
  if (!m || typeof m !== 'object') return ''
  const c = m.content ?? m.text ?? ''
  if (typeof c === 'string') return c
  if (Array.isArray(c)) {
    for (const p of c) if (p && typeof p === 'object' && typeof p.text === 'string') return p.text
    for (const p of c) if (typeof p === 'string') return p
  }
  return String(c)
}
/** 摘要：标题优先；否则首条非空正文（≤80 字）。纯函数，不读盘、不假造。 */
function summaryOf(s: any): string {
  const title = s && s.title ? String(s.title).trim() : ''
  if (title) return title
  const msgs = s && Array.isArray(s.messages) ? s.messages : []
  for (const m of msgs.slice(0, 30)) {
    const t = messageTextOf(m).trim()
    if (t) return t.slice(0, 80)
  }
  return ''
}
/** 单会话 → 索引条目（assistant/agentId、user/userId、created→日期、messageCount、summary）。 */
function sessionIndexEntry(s: any): {
  id: string
  assistant: { agentId: string }
  user: { userId: string }
  created: string
  messageCount: number
  summary: string
} {
  const meta = s && s.meta && typeof s.meta === 'object' ? s.meta : {}
  const messages = s && Array.isArray(s.messages) ? s.messages : []
  return {
    id: s && typeof s.id === 'string' ? s.id : '',
    assistant: { agentId: String(meta.launchAgentId || meta.agentId || '').trim() },
    user: { userId: 'me' },
    created: toIsoDate(s && s.createdAt),
    messageCount: messages.length,
    summary: summaryOf(s),
  }
}
/** 全量建索引：从目录（legacy 单文件 + per-dir 两布局都认）读会话，逐条转索引项。 */
export function buildSessionIndex(dir: string): {
  generatedAt: number
  sessions: Array<{ id: string; assistant: { agentId: string }; user: { userId: string }; created: string; messageCount: number; summary: string }>
} {
  return {
    generatedAt: Date.now(),
    sessions: loadSessionsFrom(dir).map(sessionIndexEntry),
  }
}
/** 写 index.json（原子写）。索引为派生视图，刷新失败不阻断主写入。 */
export function saveSessionIndex(dir: string): void {
  try {
    const idx = buildSessionIndex(dir)
    writeAtomic(pathMod.join(dir, 'index.json'), JSON.stringify(idx, null, 2))
  } catch { /* 派生视图；刷新失败不假成功也不阻断 */ }
}
/** 读 index（以会话文档为真相源现算 + 落文件，保证永不陈旧/缺档可回落）。 */
export function loadSessionIndex(dir: string) {
  const idx = buildSessionIndex(dir)
  saveSessionIndex(dir)
  return idx
}

export function saveMeta(dir: string, meta: Record<string, unknown>): void {
  fs.mkdirSync(dir, { recursive: true })
  writeAtomic(pathMod.join(dir, '_meta.json'), JSON.stringify(meta, null, 2))
}

export function loadMeta(dir: string): Record<string, unknown> | null {
  try {
    const m = JSON.parse(fs.readFileSync(pathMod.join(dir, '_meta.json'), 'utf-8'))
    return m && typeof m === 'object' ? m : null
  } catch {
    return null
  }
}

/**
 * 只读那一条会话文档；支持双布局（per-dir 新 / per-file 旧）。不存在与读不出分开报。
 * 新布局优先（manifest 在位才认，读不出 = unreadable，不 fallback 旧档，防掩盖损坏）；
 * 无新档则懒迁旧档（选项 A：读旧档首读即迁，幂等，迁成则旧 .json 删）再读新；
 * 迁不了（旧档坏）回旧档原样读。读失败≠没有数据（§2.9）。
 */
export function readSessionDoc(
  dir: string,
  id: string,
): { doc: Record<string, unknown> | null; error?: 'not_found' | 'unreadable' } {
  const seg = safeFileSegment(String(id || ''))
  const newDir = pathMod.join(dir, seg)
  const newManifest = pathMod.join(newDir, 'manifest.json')
  const legacyPath = pathMod.join(dir, seg + '.json')
  // ② 新布局优先（manifest 在位才认）
  if (fs.existsSync(newManifest)) {
    try {
      const s = readSessionDocFromStream(newDir)
      if (s && typeof s === 'object' && typeof s.id === 'string') return { doc: s as Record<string, unknown> }
      return { doc: null, error: 'unreadable' }
    } catch {
      return { doc: null, error: 'unreadable' }
    }
  }
  // ① legacy
  if (!fs.existsSync(legacyPath)) return { doc: null, error: 'not_found' }
  // 懒迁（选项 A：读旧档首读即迁；幂等，迁成后 newManifest 在位、旧 .json 删）
  try {
    migrateLegacySessionInPlace(dir, id)
  } catch {
    /* 迁不了（旧档坏）→ 下面回旧档原样读 */
  }
  if (fs.existsSync(newManifest)) {
    try {
      const s = readSessionDocFromStream(newDir)
      if (s && typeof s === 'object' && typeof s.id === 'string') return { doc: s as Record<string, unknown> }
      return { doc: null, error: 'unreadable' }
    } catch {
      return { doc: null, error: 'unreadable' }
    }
  }
  // 迁没成：回 legacy 原样读
  try {
    const s = JSON.parse(fs.readFileSync(legacyPath, 'utf-8'))
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') return { doc: null, error: 'unreadable' }
    return { doc: s as Record<string, unknown> }
  } catch {
    return { doc: null, error: 'unreadable' }
  }
}

/** 分支这一族在后端造出的结果（`ok:false` 那一支必须带得出原因，路由才有话可说） */
export type ForkResult =
  | { ok: true; session: Record<string, unknown> }
  | { ok: false; error: string }

/**
 * 会话级分支 = **一层来源指针**（取证 §4.2：对面只有 `originSessionId` / `sessionKind` /
 * `inheritedFromFork` 三格，没有 parentSessionId 也没有兄弟树），所以这一支做的事只有一件：
 * 把来源那条会话的**历史抄一份**进一条新会话，新会话身上带着那三格。
 *
 * 三条边界（都有单测钉着）：
 *  ① **来源一个字都不动** —— 分支不 rewind、不改写历史，抄完就各走各的；
 *  ② 抄过来的消息**逐条换 id**（含工具卡与逐轮轨迹里那两层 id）：本仓的消息按 id 全量寻址，
 *     同 id 原地覆盖那张卡 —— 不换就会让「在分支里干活」改到来源那条（判据一处 session-fork.ts）；
 *  ③ 只抄来源**自己的**那两格（`cwd` 与 `group` = 这条会话在哪动手），不抄 `unread` / `blank` /
 *     `archived` / `version` —— 那些是"这一条会话此刻的状态"，从来源带过来就是把别人的历史写成它的（§1.6）。
 *
 * 幂等性刻意**不做**：同一来源连点两次 = 两条分支（对面也是这个语义：分支是新生成的一条会话）。
 */
export function forkSessionDoc(
  dir: string,
  opts: {
    originSessionId: string; sessionKind?: SessionKind; title?: string; newId?: string
    /** copy = 原样抄全部历史（默认）；seed = 交接说明 + 最后 N 条（对齐 DSH buildForkSeed） */
    mode?: 'copy' | 'seed'
    keepTail?: number
    handoff?: string
  },
): ForkResult {
  const originId = String(opts.originSessionId || '')
  if (!originId) return { ok: false, error: 'originSessionId 不能为空' }
  const read = readSessionDoc(dir, originId)
  if (!read.doc) return { ok: false, error: read.error === 'unreadable' ? 'origin_doc_unreadable' : 'origin_not_found' }
  const origin = read.doc
  const plan = planFork(originId, { ...(opts.sessionKind ? { sessionKind: opts.sessionKind } : {}), ...(opts.title ? { title: opts.title } : {}) })
  const id = String(opts.newId || '') || `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const messages = opts.mode === 'seed'
    ? buildForkSeed(originId, origin.messages as Array<Record<string, unknown>> | undefined, {
      keepTail: opts.keepTail,
      originTitle: typeof origin.title === 'string' ? origin.title : undefined,
      handoff: opts.handoff,
    })
    : cloneForkMessages(origin.messages as Array<Record<string, unknown>> | undefined, id)
  const doc = buildForkDoc(origin as { id: string; title?: string; cwd?: string } & Record<string, unknown>, plan, id, messages)
  const saved = saveSessionDoc(dir, doc)
  if (!saved.ok) return { ok: false, error: 'save_failed' }
  return { ok: true, session: doc as unknown as Record<string, unknown> }
}

/** git 那一格的读数（`state` 是**给人判的那一档**，不是错误码） */
export interface GitBranchView {
  available: boolean
  state: 'ok' | 'detached' | 'notARepo' | 'noCwd' | 'unavailable'
  branch: string | null
  /** 这一份执行位置支不支持检出分支（写口没做 ⇒ 恒 true 才是假话；见 `CHECKOUT_WIRED`） */
  readOnly: boolean
  /** 为什么只读：`checkoutNotWired` = 本批故意没接写口；`workspaceReadOnly` = 这条会话是只读档 */
  readOnlyReason?: 'checkoutNotWired' | 'workspaceReadOnly'
  reason?: string
}

/** 写口接线的那一格：本批（C）刻意只做"读到可见"，检出/新建分支属授权决定，见 parity 文档 §4.1 */
const CHECKOUT_WIRED = false

/**
 * git 那一支的**纯**分类：把「跑了什么命令、退出码、stdout」折成那一格的读数。
 * 单独一份是因为这一档最容易写错而错得安静：`--abbrev-ref HEAD` 在游离态回的是字面 `HEAD`，
 * 把它当分支名显示出来就是「当前分支：HEAD」这种假话（对面那一格说的是"未挂在任何分支上"）。
 */
/**
 * 一次分支读数的预算。界面每切一条会话都要问这一格，所以它**不该**把一次 HTTP 挂住：
 * 2026-10-15 离盘冒烟实测 —— 真仓库里 242ms 出数，而在某些临时目录上 8s 都不回话，
 * 那条请求整条挂在上面、套接字还会被拆（客户端读到 ECONNRESET）。收到 3s：读得到就读，
 * 读不到就说"没回话"，而不是让那颗角标把整页拖住。措辞里的秒数与这里是同一个数（两处各写一遍迟早有一处说谎）。
 */
export const GIT_READ_BUDGET_MS = 3000

/**
 * 一次 `git rev-parse` 的原始结果。`why` 只在 `errored` 那一档出现，为的是让界面能说出
 * **为什么**没跑出读数（超时／找不到程序／不让起进程是三件事，一句话糊过去就是替用户编故事）。
 */
export interface GitRunnerResult {
  code: number | null
  stdout?: string
  stderr?: string
  errored?: boolean
  why?: string
}

export function classifyGitBranch(r: GitRunnerResult): GitBranchView {
  const out = String(r.stdout || '').split(/\r?\n/).map((l) => l.trim())
  const err = String(r.stderr || '')
  const readOnly = { readOnly: true, readOnlyReason: 'checkoutNotWired' } as const
  if (r.errored) {
    // 三种"没有跑出读数"分开说，且**都不许说成"这份工作区不是仓库"**（那是把工具的缺席洗成数据的缺席）。
    // 未知的一档把码原样带出来：界面宁可说一句难看而真话，不要一句好听而假话。
    const why = String(r.why || '')
    const reason = why === 'timeout'
      ? `git 在 ${Math.round(GIT_READ_BUDGET_MS / 1000)} 秒内没回话（这台机器此刻太慢，或那个目录不适合当起始位置），不是这里没有仓库`
      : why === 'ENOENT'
        ? '起不来 git 这个进程，或那个工作目录当时不接受作为起始位置（Windows 上两者同一个 ENOENT），不是这里没有仓库'
        : why === 'EPERM' || why === 'EACCES'
          ? '这台机器/这个目录不让起进程（' + why + '），不是这里没有仓库'
          : 'git 没跑出读数（' + (why || '原因未给出') + '），不是这里没有仓库'
    return { available: false, state: 'unavailable', branch: null, ...readOnly, reason }
  }
  if (r.code !== 0) {
    // 认两种语言的"不是仓库"：本机 git 会跟着界面语言换文案，只认英文就等于在生产机上把"不是仓库"报成"读不到"
    if (/not a git repository|not inside a work tree|不是 git 仓库|不是一个\s*git\s*仓库/i.test(err)) {
      return { available: false, state: 'notARepo', branch: null, ...readOnly, reason: err.trim().slice(0, 200) }
    }
    return { available: false, state: 'unavailable', branch: null, ...readOnly, reason: err.trim().slice(0, 200) || `git 退出码 ${r.code}` }
  }
  // 第 0 行是 `--is-inside-work-tree`：裸仓库/`.git` 目录里它是 `false` 而退出码仍是 0 ⇒ 必须单独判
  if (out[0] === 'false') return { available: false, state: 'notARepo', branch: null, ...readOnly, reason: 'git 说这份工作区不在仓库里（in-work-tree=false）' }
  // ⚠ 退出码 0 却**一行都没回**不是"不是仓库" —— 那是读数不完整（2026-10-15 冒烟在本仓自己那棵树上量到这一次）。
  // 把它判成 notARepo 就是界面指着"这里没有仓库"说人话，而那句没有依据。
  // ⚠ 退出码 0 却**一行都没回**不是"不是仓库" —— 那是读数不完整（2026-10-15 冒烟在本仓自己那棵树上量到一次）。
  // 把它判成 notARepo 就是界面指着"这里没有仓库"说人话，而那句没有依据。
  if (!out[0]) return { available: false, state: 'unavailable', branch: null, ...readOnly, reason: 'git 退出码 0 却什么都没回（读数不完整，不据此说这里有没有仓库）' }
  if (out[0] !== 'true') return { available: false, state: 'unavailable', branch: null, ...readOnly, reason: `git 回的那一格认不出来（in-work-tree = ${out[0]}）` }
  const branch = out[1] || ''
  if (!branch || branch === 'HEAD') return { available: false, state: 'detached', branch: null, ...readOnly }
  return { available: true, state: 'ok', branch, ...readOnly }
}

/**
 * 现读一条会话工作目录的分支（**只读**，一个字节都不写）。
 * 一次 `git rev-parse` 拿两格：`--is-inside-work-tree`（在不在仓库里）+ `--abbrev-ref HEAD`（哪一支），
 * 输出按入参顺序逐行回 —— 分两次跑会出现「在仓库里」与「读不到分支」互相矛盾的中间态（同一件事两个答案）。
 * 走异步 `execFile` 而不是 `spawnSync`：这条口界面每次切会话都要读，同步 spawn 会冻住后端
 * （`server.ts` 为同一件事把 tmp-gc 挪出主线程，同一条理由）。
 * `git` / `exists` 两格可注入：单测据此能钉那五种读数而不必真起 git（真起的那一份由离盘 HTTP 冒烟覆盖）。
 */
export function readGitBranch(
  cwd: string,
  opts: { git?: (args: string[], cwd: string) => Promise<GitRunnerResult>; exists?: (p: string) => boolean } = {},
): Promise<GitBranchView> {
  const readOnly = { readOnly: true, readOnlyReason: 'checkoutNotWired' } as const
  const dir = String(cwd || '').trim()
  if (!dir) return Promise.resolve({ available: false, state: 'noCwd', branch: null, ...readOnly, reason: '这一条会话没有工作目录，读不到 Git 状态' })
  const exists = opts.exists || ((p: string): boolean => { try { return fs.statSync(p).isDirectory() } catch { return false } })
  if (!exists(dir)) {
    return Promise.resolve({ available: false, state: 'unavailable', branch: null, ...readOnly, reason: `工作目录不在盘上：${dir}` })
  }
  const run = opts.git || (async (args: string[], c: string) => {
    // 惰性 import 而不是文件顶上那条静态 import：这个模块在**前端打包链**上（会话卡片那一屏读得到它），
    // 而 vite 把 `node:child_process` 外置成浏览器垫片 —— 垫片没有具名导出，`import { execFile }`
    // 会让 `vite build` 当场断链（typecheck 与单测全绿也照样崩，本仓为同一件事改过落点）。
    const { execFile } = await import('node:child_process')
    return new Promise<GitRunnerResult>((resolve) => {
      execFile('git', args, { cwd: c, encoding: 'utf8', timeout: GIT_READ_BUDGET_MS, windowsHide: true }, (err, stdout, stderr) => {
        // 三类"没有跑出读数"各有各的原因，**不许并成一句**（2026-10-15 离盘 HTTP 冒烟实测到旧措辞会说谎：
        // 同一后端进程里 git 明明跑得动，读一个临时目录却拿到 ENOENT，而界面当时会说"这台机器上没有它"）：
        //   · killed ⇒ 预算（GIT_READ_BUDGET_MS）内没回话（超时，负载问题，与装没装无关）
        //   · ENOENT ⇒ 找不到 git 这个程序，**或那个工作目录当时不接受作为起始位置**（Windows 上两者同一个码）
        //   · EPERM/EACCES ⇒ 这台机器/这个目录不让起进程
        const e = err as (Error & { code?: number | string; killed?: boolean }) | null
        const codeOf = e && typeof e.code === 'number' ? e.code : e ? 1 : 0
        const spawnFailed = !!e && (e.code === 'ENOENT' || e.code === 'ETIMEDOUT' || e.code === 'EPERM' || e.code === 'EACCES' || e.killed === true)
        resolve({
          code: codeOf,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          errored: spawnFailed,
          ...(spawnFailed ? { why: e!.killed === true ? 'timeout' as const : String(e!.code) } : {}),
        })
      })
    })
  })
  return run(['rev-parse', '--is-inside-work-tree', '--abbrev-ref', 'HEAD'], dir).then((r) => classifyGitBranch(r))
}
