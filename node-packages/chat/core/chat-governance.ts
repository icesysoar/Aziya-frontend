/**
 * chat-governance.ts — 聊天域治理账的后端落点（建账；准入八字段 + 阶段/原因汇总）
 * ============================================================================
 * 为什么账在后端：/api/agent/tool 是全部工作工具的**唯一执行点**（浏览器循环经
 * remote.ts 代理、群聊/机器驱动跑在同一进程）⇒ 闸与账放这里 = 双宿主一份实现（§1.6），
 * 且 TaskMonitor 的分节架构吃 HTTP 端点（task-monitor-sections.ts：没有 HTTP 生产者的节
 * 不许存在）——localStorage 里的账后端读不到，端点也无从谈起。
 * 文件落点 = 隐私根 `.aziya/chat-actions.json`（运行态，不入库；与 wq-brain 同根不同目录）。
 * 容量：日记型动作按 queued_at 保留最近 200 条（pending/running 永不淘汰 —— 待授权的活
 * 被容量挤掉 = 待人工的事项凭空消失，那是假账）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { createActionLedger, type LaunchAction, type LaunchActionsFile, type LaunchActionsStore } from '../../../src/core-action-ledger.ts'
import { writeJsonAtomic } from '../../../src/core-atomic-write.ts'
import {
  buildChatToolActionPayload, deriveChatActionStage, CHAT_ACTION_STAGES,
  type ChatAdmissionContext,
} from './chat-governance-policy.ts'
export const CHAT_ACTIONS_FILE = pathMod.join(PRIVATE_ROOT, 'chat-actions.json')
const CAP = 200

/** 待授权超时的稳定原因码（；与 Batch 1 的 chat.governance.* 文案键同一族，中文措辞只住 i18n） */
export const CHAT_REVIEW_TIMED_OUT_REASON = 'approval_timed_out'

/**
 * 一条待授权动作的下界时刻（epoch ms）：入账时写进 payload.reviewDeadlineAt。
 * 判据复用 approval.ts 的 DEFAULT_APPROVAL_TIMEOUT_MS —— 「一张卡等多久算没人答」全仓只有那一处。
 */
export function chatReviewDeadlineAt(action: LaunchAction): number | null {
  const at = Number(action?.payload?.reviewDeadlineAt)
  return Number.isFinite(at) && at > 0 ? at : null
}

function emptyFile(): LaunchActionsFile {
  return { actions: [], failStreak: {}, problem: null }
}

export const chatActionsStore: LaunchActionsStore = {
  read(): LaunchActionsFile {
    try {
      const raw = fs.readFileSync(CHAT_ACTIONS_FILE, 'utf-8')
      if (!raw.trim()) return emptyFile()
      const parsed = JSON.parse(raw) as LaunchActionsFile
      return {
        actions: Array.isArray(parsed?.actions) ? parsed.actions : [],
        failStreak: parsed?.failStreak && typeof parsed.failStreak === 'object' ? parsed.failStreak : {},
        problem: parsed?.problem ?? null,
      }
    } catch {
      return emptyFile() // 无账 = 空账；坏账也按空账（写回覆盖，不静默造数据）
    }
  },
  write(file: LaunchActionsFile): boolean {
    try {
      // 容量：pending/running 全保（那是活与待授权），终结态按 queued_at 新到旧保留到 200 总量
      const live = file.actions.filter((a) => a.state === 'pending' || a.state === 'running')
      const settled = file.actions
        .filter((a) => a.state !== 'pending' && a.state !== 'running')
        .sort((a, b) => b.queued_at.localeCompare(a.queued_at))
      const kept = [...live, ...settled].slice(0, Math.max(CAP, live.length))
      const trimmed: LaunchActionsFile = { ...file, actions: kept }
      fs.mkdirSync(pathMod.dirname(CHAT_ACTIONS_FILE), { recursive: true })
      writeJsonAtomic(CHAT_ACTIONS_FILE, trimmed)
      return true
    } catch {
      return false
    }
  },
}

export const chatGovernanceLedger = createActionLedger(chatActionsStore)

/** 工具日记键：逐次唯一（同工具同参数调两次 = 两次执行 = 两行账，与 wq 批包幂等语义相反且有意） */
export function chatToolActionKey(name: string, t0: number, rand: string): string {
  return `tool-${String(name).slice(0, 40)}-${t0}-${rand}`
}

/** 入账口（唯一）：八件事实（sender/strength/policyVersion/ruleHits/stage/waitingOn/reason
 *  + tool/mode/argsBrief）由 lib/chat-governance.ts 的 buildChatToolActionPayload 一次拼全 ——
 *  routes 只传原始输入，不自己拼字段（§0 硬规则 2：拼装只有一份）。
 *  的待授权下界（reviewDeadlineAt）也是同一口写入：两批各留一份拼装会分叉。 */
export function enqueueChatToolAction(
  ledger: ReturnType<typeof createActionLedger>,
  args: {
    key: string; tool: string; mode: 'auto' | 'observe'; argsBrief: string
    admission?: ChatAdmissionContext; reviewDeadlineAt?: number | null
  },
): { queued: boolean; saved: boolean } {
  return ledger.enqueue({
    key: args.key,
    kind: 'chat-tool',
    payload: buildChatToolActionPayload(args),
  })
}

/** 阶段刷新：claim 后（执行中）/ finish 后（终结）把 stage/waitingOn/reason 刷成当前真值。
 *  派生走 lib 的唯一纯函数，本处不做自己的判断表。 */
export function patchChatActionStage(
  store: LaunchActionsStore,
  key: string,
  patch: { stage: string; waitingOn: string; reason: string },
): boolean {
  const f = store.read()
  const a = f.actions.find((x) => x.key === key)
  if (!a) return false
  a.payload.stage = patch.stage
  a.payload.waitingOn = patch.waitingOn
  a.payload.reason = patch.reason
  return store.write(f)
}

/**
 * 待授权超时清扫（）：pending 且过了 reviewDeadlineAt 的行 → `timed_out` 终态。
 * **懒结算**：没有后台清扫工 —— 读（governanceSummary）与写（/api/agent/tool 入账）两条
 * 每个会话都经过的口子上各扫一次（与 .tmp 回收同一pattern），轮询侧因此总能读到终态。
 * 返回被清扫的行数。
 */
export function sweepChatGovernanceExpired(now: number = Date.now()): number {
  try {
    return chatGovernanceLedger.sweepExpired(now, chatReviewDeadlineAt, CHAT_REVIEW_TIMED_OUT_REASON)
  } catch {
    return 0 // 账坏不拦读（与 /同口径）
  }
}

/** TaskMonitor「待人工」节的读数（扩 + 超时）：problem + pending/running/timedOut
 *  + stages（七态计数）+ reasons（原因码计数）+ 最近若干行（带治理八字段）。
 *  store 可注入（测试用 memory store，别写真盘）—— 注入时不做磁盘清扫，免得测试写盘。 */
export function governanceSummary(store: LaunchActionsStore = chatActionsStore): Record<string, unknown> {
  if (store === chatActionsStore) sweepChatGovernanceExpired() // 懒结算：读这一眼先把到点的 pending 收成 timed_out
  const f = store.read()
  const pending = f.actions.filter((a) => a.state === 'pending')
  const running = f.actions.filter((a) => a.state === 'running')
  const timedOut = f.actions.filter((a) => a.state === 'timed_out')
  const stages: Record<string, number> = {}
  for (const s of CHAT_ACTION_STAGES) stages[s] = 0
  const reasons: Record<string, number> = {}
  for (const a of f.actions) {
    const info = deriveChatActionStage({ state: a.state, mode: a.payload.mode, tool: a.payload.tool })
    // 账上 stage 与派生不一致时信派生（账可能是旧版写的，读数必须同一份规则）
    stages[info.stage] = (stages[info.stage] ?? 0) + 1
    const reason = String(a.payload.reason ?? '').trim()
    if (reason && a.state !== 'done') reasons[reason] = (reasons[reason] ?? 0) + 1
  }
  const recent = [...f.actions]
    .sort((a, b) => b.queued_at.localeCompare(a.queued_at))
    .slice(0, 10)
    .map((a) => ({
      key: a.key, kind: a.kind, state: a.state, attempts: a.attempts, queued_at: a.queued_at, error: a.error ?? '',
      tool: a.payload.tool ?? '', sender: a.payload.sender ?? '', strength: a.payload.strength ?? '',
      policyVersion: a.payload.policyVersion ?? '',
      stage: deriveChatActionStage({ state: a.state, mode: a.payload.mode, tool: a.payload.tool }).stage,
      waitingOn: a.payload.waitingOn ?? '', reason: a.payload.reason ?? '',
    }))
  return {
    ok: true,
    pending: pending.length,
    running: running.length,
    timedOut: timedOut.length,
    problem: f.problem,
    stages,
    reasons,
    recent,
  }
}
