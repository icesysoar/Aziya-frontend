/**
 * ask-user-store.ts — 「反问用户」共享状态（platform-08-1 V8，对齐 dsh tool-ask-user）
 * ============================================================================
 * ask_user_question 是**前端本地工具**（需要 UI 交互，不走后端代理）：工具 execute 阻塞在
 * 一个 Promise 上，App.vue 把问题写进本 store → chat-dialog 渲染问答卡 → 用户提交后 resolve。
 * 模块级单例：App（写入方）与 Board（渲染方）共用同一份响应式状态，避免 prop 逐层钻透。
 */

import { ref } from 'vue'
/** 单个问题（对齐 dsh ask-user 的形态：问题文本 + 可选分组标题 + 可选快捷选项） */
export interface AskUserQuestion {
  question: string
  header?: string
  options?: string[]
  multiSelect?: boolean
}

/** 没拿到答案的哪一种。三者都不是错误，但下一步动作不同，所以分开说。 */
export type AskPendingReason = 'aborted' | 'skipped' | 'preempted'

/**
 * 一次提问的结局。
 *
 * `pending` 是**合法结局而不是失败**：此前它靠 reject 一条 Error 表达，于是
 * agent-loop 把它写成 `ERROR: …` 的红色失败件 —— 而「用户跳过了」「本轮中止了」
 * 「被下一句问话取代」既不是失败也不是错误。
 */
export type AskOutcome =
  | { kind: 'answered'; answers: Array<{ answer: string }> }
  | { kind: 'pending'; reason: AskPendingReason; note?: string }

interface PendingAsk {
  questions: AskUserQuestion[]
  /** 一次性收口：重复调用只认第一次（中止与用户提交会撞在一起） */
  settle: (outcome: AskOutcome) => void
}

export const pendingAsk = ref<PendingAsk | null>(null)

/**
 * 挂起问题并等待用户回答（同一时刻只允许一个挂起 —— 新问题把旧的 settle 成 preempted）。
 *
 * `signal` 这一跳是本轮修复的全部重点。**没有它时整条对话链会死锁**：
 * 工具 `await` 这条 promise，而 `execution-engine.ts:346` 的 `await executor(...)`
 * 不跟 signal 竞争 ⇒ 运行被中止后这条 promise 永不 settle → executeGraph 不返回
 * → App.vue 的 `finally` 不执行 → `ui.setRunning(false)` 不复位
 * → 此后每一条发送都被 `App.vue:437` 的 `if (ui.isRunning) return` **静默丢掉**。
 * 用户看到的就是「用着用着输入框就不理人了」，而界面一句话都没说。
 */
export function askUser(questions: AskUserQuestion[], signal?: AbortSignal): Promise<AskOutcome> {
  if (pendingAsk.value) pendingAsk.value.settle({ kind: 'pending', reason: 'preempted' })
  return new Promise<AskOutcome>((resolve) => {
    let settled = false
    const onAbort = () => settle({ kind: 'pending', reason: 'aborted' })
    const settle = (outcome: AskOutcome) => {
      if (settled) return
      settled = true
      if (signal) signal.removeEventListener('abort', onAbort)
      // 只清自己那一格：期间可能已经有更新的提问挂上来了
      if (pendingAsk.value && pendingAsk.value.settle === settle) pendingAsk.value = null
      resolve(outcome)
    }
    pendingAsk.value = { questions, settle }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

/** UI 侧提交：把回答交还给阻塞中的工具 */
export function submitAskAnswers(answers: Array<{ answer: string }>) {
  const p = pendingAsk.value
  if (!p) return
  p.settle({ kind: 'answered', answers })
}

/**
 * UI 侧「跳过」/ 宿主收尾时清理：以 pending 收尾（不留僵尸等待）。
 *
 * 参数收的是给人看的那句话（Board 传「用户跳过了这个问题」），原样带给模型 ——
 * 它得知道到底是哪一种没答。运行中止那条路**不靠这里**：askUser 自己挂了
 * abort 监听，所以 App.vue 收尾时这一格通常已经 settle 完，这个调用是幂等安全网。
 */
export function cancelAsk(note?: string) {
  const p = pendingAsk.value
  if (!p) return
  p.settle({ kind: 'pending', reason: 'skipped', ...(note ? { note } : {}) })
}
