/**
 * router-apply.ts — 把模型分档路由接进 LLM 派发（M3 · ）
 * ============================================================================
 * 一个纯判定函数：execLlm 拿 `inputs`（model / role / sessionId / messages）+ 注入的
 * plan-mode 判据，问这里"这轮该用哪个 provider+model"。
 *
 * 治理顺序（逐字对齐 EvoX settings.json 的 router 语义）：
 *   1) 调用方带了**非占位**具体模型（human 点名 / 节点 widget）⇒ router 不覆写。
 *   2) 否则读 `openaziya.router` 配置：
 *      a. 没配 / 关掉 / 三档都没有 modelId ⇒ **惰性**，不覆写（回既有 pickDefaultModel，
 *         行为与今天逐字节相同）。
 *      b. 否则按近 historyCapacity 轮 + 计划档 pin 判定档位，用那档的 provider+modelId。
 *
 * plan 后钉死（hardPinAfterPlan）：进程内 pinMap（同 cost-breaker 进程内语义，重启即清）。
 *   规则 —— plan-mode 内做过一次判定，就把那档记为本 session 的 pin；之后同一 session
 *   （含 plan 结束后）的判定都优先用 pin（不管后续复杂度）。没有 sessionId 则不做 pin。
 *
 * 安全底线：惰性时**字节级**不覆写 —— 未配置路由的机器上行为与今天逐字节相同；
 * 路由只管"谁答"（provider/modelId），不碰 prompt/工具/其它。
 */

import {
  normalizeRouterConfig,
  resolveRouterDecision,
  summarizeHistory,
  type RouterConfig,
  type RouterDecision,
  type Tier,
} from './routes-router-tier.ts'
import { isPlaceholderModelName } from '../../llm/core/llm-model-roles.ts'
import { loadRouterConfig, isRouterConfigured } from './routes-router-config.ts'
export type ModelLike = { model?: string; role?: string; sessionId?: string; messages?: unknown[] }
export interface RouterApplyOptions {
  inputs: ModelLike
  isPlanModeActive: (sessionId?: string) => boolean
  pinnedTiers?: Map<string, Tier>
  config?: RouterConfig
}
export interface RouterApplyResult {
  governed: boolean
  model: string | undefined
  provider: string | undefined
  decision: RouterDecision
}

/** 进程内 plan 档 pin（同 cost-breaker 进程内语义）。导出重置口供单测。 */
const planPins = new Map<string, Tier>()
export function resetPlanPinsForTest(): void {
  planPins.clear()
}

export function applyRouterModel(opts: RouterApplyOptions): RouterApplyResult {
  const cfg = normalizeRouterConfig(opts.config)
  const { inputs, isPlanModeActive, pinnedTiers = planPins } = opts
  const model = inputs?.model

  // ① 显式点名（非占位具体模型）赢：router 不覆写
  const explicit = !!model && !isPlaceholderModelName(model)

  const sessionId = inputs?.sessionId
  const pinnedTier = explicit ? null : (sessionId ? pinnedTiers.get(sessionId) : undefined)

  // ② 用近 historyCapacity 轮的历史 + plan 档 pin 判定档位（纯判定）
  const history = summarizeHistory(
    (inputs?.messages || []) as Array<Record<string, unknown> | null | undefined>,
    cfg.historyCapacity,
  )
  const decision = resolveRouterDecision({
    config: cfg,
    isExplicitModel: explicit,
    history,
    pinnedTier,
  })

  // ③ 更新 pin：本轮真的让 router 选了档、且本轮在 plan-mode 内、且要硬钉时，
  //    把本 session 的 pin 固定为这一轮挑的档（plan 写完后的执行回合都沿用它）。
  if (decision.applied && !explicit && sessionId && isPlanModeActive(sessionId) && cfg.hardPinAfterPlan) {
    pinnedTiers.set(sessionId, decision.tier)
  }

  // ④ 惰性判定：三档都没 modelId（或未生效）⇒ 不覆写（回既有 default，字节级不变）
  const governed = decision.applied && !explicit && isRouterConfigured(cfg) && !!decision.modelId

  return {
    governed,
    model: decision.modelId,
    provider: decision.provider,
    decision,
  }
}

export { loadRouterConfig }
