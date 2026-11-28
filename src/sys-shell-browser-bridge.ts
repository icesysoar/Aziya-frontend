/**
 * shell-browser-bridge.ts — 「壳内那块页」与 8787 后端驱动之间的桥（T3）。
 * browser_* 跑在后端 Node，webContents.debugger/WebContentsView 只在 Electron 主进程 ⇒ 必须搬 CDP 帧。
 * 方向不对称：主进程主动长轮询后端领帧、把结果/事件 POST 回来；反过来要开本机口 = remote-debugging-port 同形错误。
 * 代价是一次往返 ⇒ 长轮询不是短轮询。⚠ 诚实边界：桥只搬帧不理解语义（闸在 decideToolCall 与宿主白名单）；
 * 只认共用 Bearer mock（§2.12 欠账）；主进程没跑 ⇒ 必须超时点名，不静默挂。
 */
// verify-browser 包已移除 —— 通道形状本地桩
//
// ⚠️ 形状照原文（2026-11-23）：原文 CdpChannel 是
//   `{ write(frame); onFrame(cb); whenReady(); close(); label }` 五格，
//   **没有 send**。桩成 `{ send, close?, [k]: unknown }` ⇒ makeShellChannel 返回的对象
//   少 write/onFrame/whenReady/label 四格（tsc 报 TS2741：缺 send —— 桩自己多出来的）。
//   下面逐字照原文 verify-browser/cdp-session.ts 的 CdpChannel。
interface CdpChannel {
  /** 发出一帧（不 await；结果以带同一个 id 的帧从 onFrame 回来） */
  write(frame: Record<string, unknown>): void
  /** 订阅每一帧（响应与事件都走这里） */
  onFrame(cb: (frame: any) => void): void
  /** 等通道可用（ws = open；桥 = 首次握手） */
  whenReady(): Promise<void>
  close(): void
  label: string
}
/** 一帧待主进程执行的命令 */
export interface ShellPending {
  frame: Record<string, unknown>
  settle: (v: { result?: unknown; error?: string }) => void
  enqueuedAt: number
  /** 没人领就到点报错；回帧一进来就清掉 */
  timer?: ReturnType<typeof setTimeout>
}

/** 主进程还没起来时，命令最多等多久（比驱动内部那条 20s 短，好让超时话术归本层说） */
export const SHELL_FRAME_TIMEOUT_MS = 12000
/** 长轮询单次挂起上限（主进程侧的循环间隔由它自己定，这里只保证有帧就立刻回） */
export const SHELL_CLAIM_WAIT_MS = 20000

/** 已排队但还没被主进程领走的帧 */
const queue: ShellPending[] = []
/** 已被领走、正在等回帧的帧（按 CDP 的 id 索引）。
 *  ⚠ 这两个必须是**两份**：领走时若从同一张表里删掉，回帧就找不到人 settle —— 
 *    ⑪ 那条等价锁第一次跑就是这么挂死的（5s 超时，不是断言失败）。 */
const inflight = new Map<string, ShellPending>()
const waiters: Array<(p: ShellPending | null) => void> = []
const frameSinks: Array<(f: any) => void> = []
let seq = 0
/**
 * 这台后端**被宿主轮询过几次**（`shellClaim` 一进来就加，不管有没有领到帧）。
 * 为什么不用 `hasConsumer` 判"宿主开没开"：宿主是"领到一帧→处理→再挂下一次"，
 * 超时那一刻它完全可能正处在两次轮询之间 ⇒ `hasConsumer` 会假阴性，把"宿主在跑但这一帧没回"
 * 说成"宿主没开"，指给人去点一个已经点开的开关。`hostPolls === 0` 才是"这台后端从没被连过"。
 */
let hostPolls = 0

/**
 * 宿主侧留痕（）。桥只搬帧，不理解语义 ⇒ "谁以什么身份开了哪一页、哪些命令被拒、
 * 截图被可见性闸门挡了几次"这些**只有宿主知道**的事，得由宿主报回来存这儿。
 * 环形，只留最近 SHELL_AUDIT_MAX 条；它是**留痕**不是凭据 —— 上报方是主进程自己，
 * 没有第二方可验，真边界仍等 CLAUDE.md §2.12 那族凭据分档。
 */
export interface ShellAuditEntry { ts: number; kind: string; detail: string }
const SHELL_AUDIT_MAX = 200
const audit: ShellAuditEntry[] = []

export function shellAudit(kind: string, detail: string): void {
  audit.push({ ts: Date.now(), kind: String(kind || '').slice(0, 40), detail: String(detail || '').slice(0, 300) })
  if (audit.length > SHELL_AUDIT_MAX) audit.splice(0, audit.length - SHELL_AUDIT_MAX)
}

export function shellAuditLog(): ShellAuditEntry[] { return audit.slice(-50) }

/** 诊断读数（界面上要说清「桥在不在人」，不能只说「没反应」） */
export function shellBridgeStats() {
  return {
    queued: queue.length, inflight: inflight.size, waiting: waiters.length,
    hostPolls,
    sinks: frameSinks.length, hasConsumer: waiters.length > 0, auditCount: audit.length,
  }
}

const frameId = (f: unknown): string => String((f as { id?: unknown } | null)?.id ?? '')

/** 主进程领一帧：有就立刻给，没有就挂住到 waitMs（长轮询） */
export function shellClaim(waitMs = SHELL_CLAIM_WAIT_MS): Promise<{ frame?: Record<string, unknown>; idle?: boolean; waitedMs: number }> {
  const t0 = Date.now()
  hostPolls++ // 走到这里就说明**有一个宿主在领帧**，不管这一趟领到没领到
  const p = queue.shift()
  if (p) { inflight.set(frameId(p.frame), p); return Promise.resolve({ frame: p.frame, waitedMs: 0 }) }
  return new Promise((resolve) => {
    let done = false
    const take = (next: ShellPending | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (next) { inflight.set(frameId(next.frame), next); resolve({ frame: next.frame, waitedMs: Date.now() - t0 }) }
      else resolve({ idle: true, waitedMs: Date.now() - t0 })
    }
    waiters.push(take)
    const timer = setTimeout(() => {
      const i = waiters.indexOf(take)
      if (i >= 0) waiters.splice(i, 1)
      take(null)
    }, Math.max(0, Math.min(waitMs, SHELL_CLAIM_WAIT_MS)))
    // 计时器不该拖住退出（测试与进程收尾都受益）
    if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') (timer as unknown as { unref: () => void }).unref()
  })
}

/** 把一帧从两张表里摘出来并落定；找不到返回 false（回帧来晚了，如实说） */
function takeOut(id: string): ShellPending | null {
  const p = inflight.get(id) || queue.find((x) => frameId(x.frame) === id) || null
  if (!p) return null
  inflight.delete(id)
  const i = queue.indexOf(p)
  if (i >= 0) queue.splice(i, 1)
  return p
}

/** 主进程回一帧的结果（按 id 配对；找不到 id 就如实说，不静默丢） */
export function shellResolve(payload: { id?: number; result?: unknown; error?: string }): boolean {
  const id = String(Number(payload?.id))
  const hit = takeOut(id)
  if (!hit) return false
  hit.settle({ result: payload.result, error: payload.error ? String(payload.error) : undefined })
  return true
}

/** 主进程把 CDP 事件批量送回来（console/network/dialog/load 全靠这条） */
export function shellPushEvents(events: unknown[]): number {
  const list = Array.isArray(events) ? events : []
  for (const f of list) {
    for (const s of frameSinks) {
      try { s(f) } catch (e) { console.warn(`[shell-bridge] 事件订阅器抛错，这一帧跳过：${String((e as Error)?.message || e)}`) }
    }
  }
  return list.length
}

/**
 * 一条跑在桥上的 CdpChannel：驱动照旧自己配对 id，本通道只负责把帧递给主进程、
 * 把回帧喂回驱动的 onFrame。**这是「只换管道、不动 750 行」那句话的实现处。**
 */
export function makeShellChannel(): CdpChannel {
  let closed = false
  return {
    label: 'shell',
    write: (frame) => {
      if (closed) throw new Error('壳内会话已关闭，这一帧不再送出去')
      const id = frame?.id !== undefined ? String(frame.id) : String(++seq)
      const p: ShellPending = {
        frame: { ...frame, id: Number(id) },
        enqueuedAt: Date.now(),
        settle: (v) => {
          if (p.timer) { clearTimeout(p.timer); p.timer = undefined }
          if (v && v.error !== undefined) {
            for (const s of frameSinks) s({ id: Number(id), error: { message: v.error } })
          } else {
            for (const s of frameSinks) s({ id: Number(id), result: v?.result })
          }
        },
      }
      queue.push(p)
      // 主进程正挂着等帧 ⇒ 立刻递过去（FIFO）
      const w = waiters.shift()
      if (w) { const q = queue.shift(); if (q) w(q) }
      // 没人领（壳没开）⇒ 到点如实报错，不静默挂着
      const t = setTimeout(() => {
        const stuck = takeOut(id)
        if (!stuck) return
        // 分两种说法，别混成一句「应用壳是否在跑？」：此刻没人领帧 = 宿主根本没开（**新用户的常见形状**，
        // 话要说成他照做得动的样子）；有人领走却没回 = 宿主在跑但这一帧卡住，是另一件事。
        stuck.settle({
          error: shellBridgeStats().hostPolls === 0
            ? `壳内浏览器宿主从没连上这台后端（${SHELL_FRAME_TIMEOUT_MS}ms 内一次都没人来领帧）—— 开它：设置 →「通用」→「壳内 AI 浏览器」，打开后要重启应用壳才生效；不想用壳内窗就把这颗节点的「浏览器落点」改成「外部浏览器」`
            : `壳内浏览器宿主连着（累计领过 ${shellBridgeStats().hostPolls} 次）但这一帧没回（${SHELL_FRAME_TIMEOUT_MS}ms）—— 多半是那一页已被关掉或窗口被销毁；重试一次，仍不行就把这颗节点的「浏览器落点」改成「外部浏览器」`,
        })
      }, SHELL_FRAME_TIMEOUT_MS)
      if (typeof (t as unknown as { unref?: () => void }).unref === 'function') (t as unknown as { unref: () => void }).unref()
      p.timer = t
    },
    onFrame: (cb) => { frameSinks.push(cb) },
    whenReady: () => Promise.resolve(),
    close: () => {
      closed = true
      for (const p of queue.splice(0, queue.length)) p.settle({ error: '会话已关闭' })
      for (const p of inflight.values()) p.settle({ error: '会话已关闭' })
      inflight.clear()
    },
  }
}

/** 测试与演示用：把队列恢复到空 */
export function shellBridgeReset(): void {
  for (const p of queue.splice(0, queue.length)) p.settle({ error: 'reset' })
  for (const p of inflight.values()) p.settle({ error: 'reset' })
  inflight.clear()
  waiters.splice(0, waiters.length)
  frameSinks.splice(0, frameSinks.length)
  hostPolls = 0 // 「有没有宿主连过」也是桥的状态之一：不跟着清，下一张用例就被上一张的读数骗过去
  // 留痕一起清：这函数只给测试与演示复位用，留着会让下一条断言读到上一例的痕
  audit.splice(0, audit.length)
}
