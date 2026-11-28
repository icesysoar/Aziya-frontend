/**
 * approval-store.ts — 「问人」那一档的提问队列（浏览器侧，与 ask-user 同一条形状）
 * ============================================================================
 * 内核只认一个 `ask: (ask, signal) => Promise<outcome>`（见 runtime/agent/approval.ts），
 * 谁来实现这个口子由宿主决定：
 *  - 聊天窗（有人在看）⇒ 这里挂一张卡，等人点「仅此一次允许」或「拒绝」；
 *  - 群聊后端 / 无人值守的任务 ⇒ **不接这个口子**，内核据此按 `unavailable` 失败关闭。
 * 这一份刻意不做 localStorage、不碰 window：它在 Node 侧被 import 到也不会炸
 * （`call-llm.ts` 那条冷路径是真的跑在 Node 里）。
 */
import { ref, type Ref } from 'vue'
import { approvalDeadlineAt, type ApprovalAsk, type ApprovalOutcome } from './takeover-approval.ts'
/** 一张挂着的提问：请求本体 + 收口用的 resolve + 这一件的下界时刻（`null` = 显式不许超时） */
interface PendingAsk {
  ask: ApprovalAsk
  resolve: (o: ApprovalOutcome) => void
  deadlineAt: number | null
}

const queue: PendingAsk[] = []
/**
 * 界面读的那一格只放**队首**（一次问一件，答完才露下一件）：
 * 同时摆三张卡会把「你在答哪一件」变成要人猜的事 —— 而批准的的对象恰恰是具体某一次调用。
 */
export const pendingApproval: Ref<PendingAsk['ask'] | null> = ref(null)
export const pendingCount: Ref<number> = ref(0)
/**
 * 最近一张卡是怎么收口的（2026-11-08：卡片要能回显「已过期 / 已取消」，而不只是人间消失）。
 * 只在**不是用户亲手点的那条路**上被 Board 消费：超时 → expired，中断/清场 → cancelled。
 */
export interface ApprovalResolution { id: string; toolName: string; outcome: ApprovalOutcome; at: number }
export const lastApprovalResolution: Ref<ApprovalResolution | null> = ref(null)

function syncHead(): void {
  pendingApproval.value = queue[0]?.ask ?? null
  pendingCount.value = queue.length
}

/**
 * 挂一次提问并返回一个 promise。
 * `signal` 中止 ⇒ 结局是 `cancelled`（不是 rejected）—— 事后审计里这两件事必须分得开：
 * 「用户说不」与「这一回合被中断了，没人说过话」对下一步动作的含义相反。
 *
 * 多 watcher 口径（核过）：**每一次提问各挂各的计时器**，不存在多等待方共用同一只钟
 * （共享钟会让先到的提问被后到的钟提前收口）；`finish` 的 settled 闸保证**每张卡恰好收口一次**，
 * 超时到点 ⇒ 队列里**所有**等待方各自的钟都会响，不存在悬着的 Promise；
 * 本函数的 promise 只 resolve 不 reject ⇒ 结构上不会有 unhandled rejection。
 */
export function requestApproval(ask: ApprovalAsk, signal?: AbortSignal): Promise<ApprovalOutcome> {
  return new Promise<ApprovalOutcome>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (o: ApprovalOutcome): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const at = queue.findIndex(p => p.ask.id === ask.id)
      if (at >= 0) queue.splice(at, 1)
      signal?.removeEventListener('abort', onAbort)
      lastApprovalResolution.value = { id: ask.id, toolName: ask.toolName, outcome: o, at: Date.now() }
      resolve(o)
      syncHead()
    }
    const onAbort = (): void => finish('cancelled')
    const deadlineAt = approvalDeadlineAt(ask, Date.now())
    queue.push({ ask, resolve: finish, deadlineAt })
    if (signal?.aborted) { finish('cancelled'); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    // 到点仍没人答 ⇒ 第四终态 `timed_out`（有人看但没人答），与「没有能答的宿主」（unavailable）
    // 分两行记；仍**失败关闭** —— 超时放行那一档本仓明确不做（判据见 approval.ts 顶部与 ）。
    if (deadlineAt !== null) {
      timer = setTimeout(() => {
        console.info(`[审批] 提问「${ask.toolName}」等待超时，按「已超时」终态收口，这次调用没有执行（下界 ${new Date(deadlineAt).toISOString()}）`)
        finish('timed_out')
      }, Math.max(0, deadlineAt - Date.now()))
    }
    syncHead()
  })
}

/** 人点了按钮：`allowed-once` 只批这一次调用，不做「以后这类都别问」（那是换档位，另一件事） */
export function resolveApproval(id: string, outcome: ApprovalOutcome): boolean {
  const at = queue.findIndex(p => p.ask.id === id)
  if (at < 0) return false
  const item = queue[at]
  queue.splice(at, 1)
  syncHead()
  item.resolve(outcome)
  return true
}

/** 撤销一张挂着的卡（切会话/清场用）：按 cancelled 收口，不许悄悄丢掉让内核永远在等 */
export function cancelAllApprovals(reason = '会话切换'): ApprovalAsk[] {
  const dropped = queue.splice(0, queue.length).map(p => {
    p.resolve('cancelled')
    return p.ask
  })
  syncHead()
  if (dropped.length) console.info(`[审批] ${reason}，${dropped.length} 张挂起的提问按「中断」收口`)
  return dropped
}

/** 当前挂着几件（测试与清场核对用；不暴露队列本体，免得外面绕过 resolve 直接改数组） */
export function pendingApprovalIds(): string[] {
  return queue.map(p => p.ask.id)
}

/**
 * 某一张挂着的卡几点到下界（读数用：界面与单测都问同一处，别在 UI 里重算一遍）。
 * 认不到 id 回 `null` —— 不拿默认值冒充「它还有个 30 分钟」，那是一句假话。
 */
export function pendingApprovalDeadlineAt(id: string): number | null {
  return queue.find(p => p.ask.id === id)?.deadlineAt ?? null
}
