/**
 * session-sync.ts — 单聊会话「服务端真相源」同步纯函数（Phase C，可单测）
 * ============================================================================
 * session-store 的开机水合合并与写回差分只走这里，方便脱离浏览器环境单测。
 *
 * 2026-11-09 性能修（CPU profile 实据）：`diffAgainstSnapshot` 原来对**整库每档**都做
 * `JSON.stringify` 比差 —— 34.31MB / 28 档时单趟 ~400ms，切助手/切会话每拍都付。
 * 现在先比一版**便宜指纹**（`quickSig`：只读顶层键与消息条的 id/长度/流式位，不序列化正文），
 * 指纹没变的档直接跳过；指纹变了的档才 `stringify` 与服务端快照确认。
 * 可靠性不放低：指纹只是**快路**，每 30 拍 / 页面隐藏 / 关页仍走 `diffAgainstSnapshot` 全量比对兜漏网。
 */

import { toRaw } from 'vue'
export interface SessionLike {
  id: string
  updatedAt: number
}

/**
 * 逐 id 合并（开机水合用）：以服务端为底，本地 updatedAt 更新者胜出
 * （水合请求在途时用户已产生的本地改动不被旧服务端文档覆盖）；
 * 结果按 updatedAt 降序（新会话在列首，与 createSession unshift 语义一致）。
 */
export function mergeSessionLists<T extends SessionLike>(local: T[], server: T[]): T[] {
  const byId = new Map<string, T>()
  for (const s of server) byId.set(s.id, s)
  for (const s of local) {
    const cur = byId.get(s.id)
    if (!cur || (s.updatedAt ?? 0) > (cur.updatedAt ?? 0)) byId.set(s.id, s)
  }
  return [...byId.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

/** 写回差分：与上次成功快照序列化不同的会话 = dirty；快照里有、现列表里没有 = removed */
export function diffAgainstSnapshot<T extends { id: string }>(
  current: T[],
  snapshot: Map<string, string>,
  shouldSkip?: (doc: T) => boolean,
): { dirty: T[]; removed: string[] } {
  const seen = new Set<string>()
  const dirty: T[] = []
  for (const s of current) {
    seen.add(s.id)
    if (shouldSkip?.(s)) continue
    if (snapshot.get(s.id) !== JSON.stringify(s)) dirty.push(s)
  }
  const removed: string[] = []
  for (const id of snapshot.keys()) if (!seen.has(id)) removed.push(id)
  return { dirty, removed }
}

/**
 * 便宜指纹（快路用）：只取顶层键 + 消息条数与末条的 id/正文长度/流式位，
 * **不序列化任何正文** —— 34MB 库跑一趟是微秒级，而不是 `stringify` 的几百毫秒。
 *
 * 为什么够用：本文件所有 mutation 路径（updateMessage / addMessage / rename / pin / 归档 …）
 * 都会把顶层 `updatedAt` 拨一下；`updatedAt` 是标量、天然进指纹。
 * 唯一绕过 `updatedAt` 的是「直接换 `meta`」（切助手写 `meta.launchAgentId`，Board.vue / chip）
 * ⇒ `meta` / `card` / `orchestration` 这类**非 messages 的嵌套值**一律 `JSON.stringify`
 * （它们是小对象，几 KB 量级，不是正文）。
 */
function arraySig(k: string, v: unknown): string {
  const arr = toRaw(v) as Array<unknown>
  if (k === 'messages') {
    // 只读 .length 与末条标量：不碰正文内容本身（读到的是引用，不拷贝字符串）
    let totalLen = 0
    for (const m of arr as Array<Record<string, unknown> | null>) {
      totalLen += String((m && (m as { content?: unknown }).content) ?? '').length
    }
    const last = arr.length ? (toRaw(arr[arr.length - 1]) as Record<string, unknown> | null) : null
    return `messages=${arr.length}:${totalLen}:${last ? `${String(last.id)}/${String(last.content ?? '').length}/${last.streaming ? 1 : 0}` : ''};`
  }
  // 其它数组（实测 `compactions` 13.8MB / 3.4MB / 2.2MB 三个大档）**不能整体 stringify**：
  // 它们都是 append-only，条数 + 末条身份就够认版本；落到「末条也原地改」的极端情形，
  // 顶层 updatedAt（每次 mutation 都会拨）先变，30 拍整库比对再兜底。
  const last = arr.length ? (toRaw(arr[arr.length - 1]) as Record<string, unknown> | null) : null
  const idc = last && typeof last === 'object'
    ? `${String(last.id ?? '')}/${String(last.at ?? last.updatedAt ?? '')}`
    : String(last ?? '')
  return `${k}=${arr.length}:${idc};`
}

/**
 * **重字段**指纹（只有大数组）：`messages` + `compactions` 这类。
 *
 * 为什么单拎出来：这些字段占了单档 99% 的体积（实测最大一档 14.26MB 里 compactions 13.86MB，
 * 活跃那档 3.31MB 里 messages 3.4MB）。切助手只是改 `meta.launchAgentId` 一格 ——
 * 重字段没变时就不该为它重写 3MB 的分片、更不该为此把 3MB 重新 stringify 发一遍 PUT。
 */
export function heavySigOf(doc: Record<string, unknown>): string {
  const d = toRaw(doc) as Record<string, unknown>
  let out = ''
  for (const k of Object.keys(d)) {
    const v = toRaw(d[k])
    if (Array.isArray(v)) out += arraySig(k, v)
  }
  return out
}

export function quickSig(doc: Record<string, unknown>): string {
  // 会话文档是 Vue 的 reactive 代理：直接 `Object.keys` / 逐条读消息会走 get/ownKeys 陷阱，
  // 每读一格就登记一份依赖（实测切助手这一趟光 `ownKeys`+`get`+`isRef` 就吃掉 ~160ms）。
  // 这里只读不算，`toRaw` 拿回原始对象既能省下陷阱开销，又不会在侦听里造出假依赖。
  const d = toRaw(doc) as Record<string, unknown>
  let out = ''
  for (const k of Object.keys(d)) {
    const v = toRaw(d[k])
    if (v == null) { out += `${k}=~;`; continue }
    if (Array.isArray(v)) { out += arraySig(k, v); continue }
    if (typeof v === 'object') { out += `${k}=${JSON.stringify(v)};`; continue }
    out += `${k}=${String(v)};`
  }
  return out
}

/**
 * 增量差分：只比 `sigs`（上次确认写成功后记下的指纹）。相同 ⇒ 未变，直接跳过。
 *
 * 2026-11-09：原来「指纹变了再 stringify 与快照确认」这一步删掉了 —— 单档 3.3MB 时那趟白烧 ~150ms，
 * 而它只可能把「指纹粗、内容其实没变」的档从脏集合里捞出去（最多多发一次 PUT，不会漏写）。
 * 指纹本身覆盖了全部顶层键：标量逐格、对象整体、大数组按「条数 + 末条身份」，见 `quickSig`。
 */
export function diffIncremental<T extends { id: string }>(
  current: T[],
  snapshot: Map<string, string>,
  sigs: Map<string, string>,
  shouldSkip?: (doc: T) => boolean,
): { dirty: T[]; removed: string[] } {
  const seen = new Set<string>()
  const dirty: T[] = []
  for (const s of current) {
    seen.add(s.id)
    if (shouldSkip?.(s)) continue
    const sig = quickSig(s as unknown as Record<string, unknown>)
    if (sigs.get(s.id) === sig) continue
    dirty.push(s)
  }
  const removed: string[] = []
  for (const id of snapshot.keys()) {
    if (!seen.has(id)) { removed.push(id); sigs.delete(id) }
  }
  return { dirty, removed }
}
