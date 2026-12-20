/**
 * takeover-credential.ts — 「**本窗口**持有哪几位助手的接管凭据」的唯一落点（P2-B，2026-09-29）
 * ============================================================================
 * 为什么必须存在盘上（localStorage）而不是内存里：`leaseId` 只在取得接管那**一次**响应里给
 * （内核的设计，见 `runtime/multi-agent/takeover.ts` 头注与 ）。刷新一下就没了 —— 而凭证
 * 一丢，本窗口既不能续期也不能代答，只剩「人类无条件解除 + 重新接管」，租约连续性归零。
 * 外部控制者已经为这件事立过账（任务账****：「首次 acquire 成功但响应被丢掉，此后无任何
 * 读口可取回 leaseId」）。界面自己发起接管时**必然**撞上同一条，所以这一步不是可选加固。
 *
 * 诚实边界（与内核头注②同一条判据，写在这里免得下一个人误以为这是安全件）：
 * **leaseId 不是安全边界** —— 整个 mock 后端只有一把 `Bearer mock`，能打到端点的进程本来就
 * 同等可信。它解决的是**归属**（两个接管者不互相顶掉、话不混进别人的接管）。因此把这份凭据
 * 放在浏览器 localStorage 里**没有新开启任何能力**：拿到它的人本来就同一把 token。
 *
 * 多条并存（按 agentId 分键）是刻意的：一位用户可以同时占着好几位助手的人格 —— 内核的互斥
 * 是**按助手**算的，不是全局一人一座（`agent-takeover.test.ts` ① 组钉着这件事）。
 */

/** 本窗口替一位助手持有的接管凭据（`expiresAt` 只用来判「还能不能用」，不是服务端真相） */
export interface HeldTakeover {
  leaseId: string
  /** 接管形式：'delegate'（代答）/ 'assist'（协作）。真相源仍是内核视图，这里只是本窗口的记忆 */
  mode: string
  /** 本窗口自报的接管者名字（横幅要说清「是谁在借她的口」，那个人就是你自己） */
  controllerName: string
  /**
   * 挑的是登记表里哪一位（现场选接管者）。**按 id 认人，不按名字认** ——
   * 用户给登记条目改了名之后，本窗口还得知道「我持有的是那个人的约」，
   * 而设置页的「正持她口」也按这个键把助手归到人名下。没登记的人为空串。
   */
  controllerId?: string
  expiresAt: number
}

const PREFIX = 'openaziya.takeover.lease.'

/** 存不进去也不能炸：隐私模式 / 壳里的旧 preload 都可能让 localStorage 抛 */
function safeSet(store: Storage, key: string, value: string) {
  try { store.setItem(key, value) } catch { /* 存不住 = 本窗口不是接管者，调用方据 heldTakeover 的 null 走普通路径 */ }
}
function safeRemove(store: Storage, key: string) {
  try { store.removeItem(key) } catch { /* 同上 */ }
}

/** 取得接管成功后立刻登记（只在服务端真回了 leaseId 时调用 —— 没有凭据就没有「本窗口是接管者」这回事） */
export function holdTakeover(store: Storage, agentId: string, c: HeldTakeover): void {
  const id = String(agentId || '')
  if (!id || !c || !String(c.leaseId || '')) return
  safeSet(store, PREFIX + id, JSON.stringify(c))
}

/**
 * 本窗口是否替这位助手持有**还活着**的凭据。
 * 过期即当作没有并顺手清掉 —— 拿着一条死租约去代答只会吃 409，而那时界面已经先说了一句
 * 「我以她的名义说了」，用户的话就丢了（§1.6）。认租约到期必须是本地就能判的。
 */
export function heldTakeover(store: Storage, agentId: string, now: number = Date.now()): HeldTakeover | null {
  const id = String(agentId || '')
  if (!id) return null
  let raw: string | null = null
  try { raw = store.getItem(PREFIX + id) } catch { return null }
  if (!raw) return null
  let parsed: HeldTakeover | null = null
  try { parsed = JSON.parse(raw) as HeldTakeover } catch { parsed = null }
  if (!parsed || !String(parsed.leaseId || '')) { safeRemove(store, PREFIX + id); return null }
  if (Number(parsed.expiresAt) > 0 && Number(parsed.expiresAt) <= now) { safeRemove(store, PREFIX + id); return null }
  return parsed
}

/** 解除（或取得失败）后清掉；返回是否真删了一条 —— 没持有还去清，调用方不必当真 */
export function clearHeldTakeover(store: Storage, agentId: string): boolean {
  const id = String(agentId || '')
  const key = PREFIX + id
  let had = false
  try { had = store.getItem(key) !== null } catch { return false }
  if (had) safeRemove(store, key)
  return had
}

/** 本窗口占着的所有助手 id（横幅/角标要说「这几位是你自己在借口」） */
export function heldTakeoverIds(store: Storage): string[] {
  const out: string[] = []
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && k.startsWith(PREFIX)) out.push(k.slice(PREFIX.length))
    }
  } catch { return out }
  return out
}
