/**
 * action-ledger.ts — 先存后跑动作账（自 wq 包 launch-actions.ts 上移；跨域共用件）
 * ============================================================================
 * 语义与 逐字同源：发射/工具动作**先落账再执行**。
 * enqueue（同键幂等：同 key 已存在任何态 ⇒ queued:false，不重复执行不重复烧额度）
 * → claim（pending→running，恰好一次）→ finish（running→done|failed，attempts+1；
 * 失败按 kind 全局连续计数，连续 3 次置 problem 可见标记，成功清零并撤红）。
 * resumeInterrupted：crash 遗留 running → pending（带 resumed_at）。
 *
 * ⚠ 诚实边界（原文照搬）：中断窗口语义是**至少一次**——running 行 crash 后重派可能
 * 重复执行（远端无两阶段提交）；「恰好一次」只对 enqueue 幂等与 claim 领取这两个无崩溃路径成立。
 *
 * 存储：本件只定义 store 接口与内存实现（跨宿主纯函数）；
 *   - 浏览器/Node(垫片) 的 localStorage 实现由消费方用 `localStorageActionsStore(key)` 取；
 *   - 后端文件实现住 src/mock/chat-governance.ts（node:fs 不得进本件 —— 浏览器包会炸
 *     __vite-browser-external）。
 * 消费者：wq-blueprint（薄再导出）、llm-call（治理段经 mock 端点记账）。
 */
import { canonicalJson, fnv1a64 } from './core-policy-fingerprint.ts'
export type LaunchActionState = 'pending' | 'running' | 'done' | 'failed' | 'timed_out'
/** 动作载荷：跨域通用形状（wq 的批包与聊天域的工具日记各自填自己的字段） */
export type ActionPayload = Record<string, unknown>
export interface LaunchAction {
  key: string
  kind: string
  state: LaunchActionState
  attempts: number
  queued_at: string
  ran_at?: string
  /** crash 遗留被重置回 pending 的时刻（重派前重过准入/语法门的依据） */
  resumed_at?: string
  error?: string
  payload: ActionPayload
}
export interface LaunchProblem { kind: string; count: number; last_error: string; at: string }
export interface LaunchActionsFile {
  actions: LaunchAction[]
  /** 同类动作的连续失败计数（成功清零；≥3 触发 problem） */
  failStreak: Record<string, number>
  problem: LaunchProblem | null
}
export interface LaunchActionsStore {
  read(): LaunchActionsFile
  write(file: LaunchActionsFile): boolean
}

/** 动作键：内容（排序后的表达式/参数）+ extra（兼容组/工具名）—— 内容相同 = 同一批 = 只执行一次。
 *  ⚠ 指纹**不**进键：规则变化要让旧账被重验，而不是让同批换个键绕开幂等。
 *  逐次日记型动作（如聊天工具调用）自带唯一键，不走本函数。 */
export function launchActionKey(exprs: ReadonlyArray<string>, extra?: unknown): string {
  const sorted = [...exprs].map((e) => e.trim()).sort()
  return `launch-${sorted.length.toString(16).padStart(2, '0')}-${fnv1a64(canonicalJson({ exprs: sorted, extra: extra ?? null }))}`
}

/** 进程内兜底（测试注入式 store 优先；无 localStorage 的浏览器外宿主用） */
export function memoryActionsStore(): LaunchActionsStore {
  let file: LaunchActionsFile = { actions: [], failStreak: {}, problem: null }
  return { read: () => file, write: (f) => { file = f; return true } }
}

/** localStorage 实现键位由消费方给（wq='wq.launcher.actions.v1'；键位真相源留消费方，这里不收藏） */
export function localStorageActionsStore(key: string): LaunchActionsStore {
  if (typeof localStorage === 'undefined') return memoryActionsStore()
  return {
    read(): LaunchActionsFile {
      try {
        const raw = localStorage.getItem(key)
        if (!raw) return { actions: [], failStreak: {}, problem: null }
        const parsed = JSON.parse(raw) as LaunchActionsFile
        return {
          actions: Array.isArray(parsed?.actions) ? parsed.actions : [],
          failStreak: parsed?.failStreak && typeof parsed.failStreak === 'object' ? parsed.failStreak : {},
          problem: parsed?.problem ?? null,
        }
      } catch {
        // 账读不了按空账处理（与留队队列同口径）——写回时会覆盖，不静默造数据
        return { actions: [], failStreak: {}, problem: null }
      }
    },
    write(file: LaunchActionsFile): boolean {
      try {
        localStorage.setItem(key, JSON.stringify(file))
        return true
      } catch {
        return false
      }
    },
  }
}

/** 动作账操作口。单线程语义：同进程内 claim 恰好一次；跨进程并发靠「先 claim 者写回 running」
 *  last-write-wins，双开宿主同抢一批的窗口由下游行为兜底 —— 本仓当前部署如实记录此边界。 */
export function createActionLedger(store: LaunchActionsStore) {
  const load = (): LaunchActionsFile => {
    const f = store.read()
    return {
      actions: Array.isArray(f?.actions) ? f.actions : [],
      failStreak: f?.failStreak && typeof f.failStreak === 'object' ? f.failStreak : {},
      problem: f?.problem ?? null,
    }
  }
  return {
    /** 同键幂等入账：同 key 已存在（pending/running/done/failed 任何态）⇒ queued:false。
     *  done 也拒 ⇒ 「同批已执行过」不会因为再来一次入队而烧第二遍额度。
     *  saved=false = 宿主存储写失败（与幂等跳过是两回事，调用方按各自语义处理）。 */
    enqueue(action: { key: string; kind?: string; payload: ActionPayload }): { queued: boolean; saved: boolean } {
      const file = load()
      if (file.actions.some((a) => a.key === action.key)) return { queued: false, saved: true }
      file.actions.push({
        key: action.key, kind: action.kind || 'launch', state: 'pending', attempts: 0,
        queued_at: new Date().toISOString(), payload: action.payload,
      })
      const saved = store.write(file)
      return { queued: saved, saved }
    },
    pending(): LaunchAction[] {
      return load().actions.filter((a) => a.state === 'pending')
    },
    /** pending→running 恰好一次：非 pending（已领/已结/不存在）一律 false —— 反例锁钉住 */
    claim(key: string): boolean {
      const file = load()
      const a = file.actions.find((x) => x.key === key)
      if (!a || a.state !== 'pending') return false
      a.state = 'running'
      a.ran_at = new Date().toISOString()
      return store.write(file)
    },
    /** 旧账按新规则重验后的指纹/口径刷新：同批内容重放（key 已在账且 pending）而规则指纹已变 ⇒
     *  把 payload.policy/strict 刷成现行值。**只刷 pending** —— running/done/failed 是既成事实，
     *  改它就是改账。返回是否刷了。 */
    refreshPendingPolicy(key: string, policy: string, strict?: boolean): boolean {
      const file = load()
      const a = file.actions.find((x) => x.key === key)
      if (!a || a.state !== 'pending' || a.payload.policy === policy) return false
      a.payload.policy = policy
      if (strict !== undefined) a.payload.strict = strict
      return store.write(file)
    },
    /** crash 遗留清理：running → pending（带 resumed_at）。返回被重置的行数。 */
    resumeInterrupted(): number {
      const file = load()
      let n = 0
      for (const a of file.actions) {
        if (a.state === 'running') { a.state = 'pending'; a.resumed_at = new Date().toISOString(); n += 1 }
      }
      if (n > 0) store.write(file)
      return n
    },
    /**
     * 等待超时清扫（）：pending 且调用方判定「已过下界」的行 → `timed_out`（**终态**，不是失败）。
     * 下界从哪来、原因码写什么，都是**消费方的域知识**（聊天域 = payload.reviewDeadlineAt +
     * 'approval_timed_out'，wq 域不用这档），由参数注入 —— 通用件知道「审批」就是越界。
     * timed_out 不计 attempts（没人跑过它），不碰 failStreak/problem（那不是执行失败）。
     * 返回被清扫的行数；一次读-改-写，全量扫完只落一次盘。
     */
    sweepExpired(now: number, deadlineOf: (a: LaunchAction) => number | null, reason: string): number {
      const file = load()
      let n = 0
      for (const a of file.actions) {
        if (a.state !== 'pending') continue
        const at = deadlineOf(a)
        if (at === null || !(Number.isFinite(at) && at <= now)) continue
        a.state = 'timed_out'
        a.error = reason
        n += 1
      }
      if (n > 0) store.write(file)
      return n
    },
    /** running→done|failed。非 running 的 key 返回 undefined（调用方不该给未领取的活结账）。
     *  失败连续计数按 kind 全局累计：≥3 置 problem；任一成功清零并撤 problem。 */
    finish(key: string, okFlag: boolean, error?: string): LaunchAction | undefined {
      const file = load()
      const a = file.actions.find((x) => x.key === key)
      if (!a || a.state !== 'running') return undefined
      a.state = okFlag ? 'done' : 'failed'
      a.attempts += 1
      a.error = okFlag ? undefined : (error ?? a.error ?? '')
      if (okFlag) {
        file.failStreak[a.kind] = 0
        file.problem = null
      } else {
        const n = (file.failStreak[a.kind] ?? 0) + 1
        file.failStreak[a.kind] = n
        if (n >= 3) file.problem = { kind: a.kind, count: n, last_error: a.error ?? '', at: new Date().toISOString() }
      }
      store.write(file)
      return a
    },
    problem(): LaunchProblem | null {
      return load().problem
    },
  }
}
