/**
 * router-tier.ts — 模型分档路由决策核（吸收 EvoX M3，）
 * ============================================================================
 * EvoX 装机 settings.json 的 `router` 块是参照真相源（13 项中的这一项）：
 *   { disable?, defaultTier?, hardPinAfterPlan?, historyCapacity?,
 *     tiers: { cheap, mid, expensive: { provider, modelId } } }
 *
 * 这一文件是**纯函数**（无 I/O、无时钟、不读盘）：
 *   - 三档配置形状（`normalizeRouterConfig`）
 *   - 历史摘要（`summarizeHistory`：近 historyCapacity 轮 → 合并字数/工具调用数）
 *   - 档位决策（`resolveRouterDecision`：显式点名 > 计划钉死 > 复杂度升档 > 默认档）
 *
 * ⚠ 诚实边界（唯一"解读"处）：`score = totalChars + toolCalls * TOOL_CALL_WEIGHT`
 *   的阈值（mid=1000 / expensive=5000）是本仓的解释，**不是** EvoX 的逐字节复刻——
 *   EvoX 的 router 内核封在 evox.exe 里, 盘上只暴露 settings.json 的形状。
 *   阈值全在 `thresholds`, config 可覆盖（`openaziya.router` 那一格），
 *   对"只装一个模型"的场景（三档同指一个 modelId）决策结果恒等于 defaultTier,
 *   与 EvoX 单模型态一致。
 */

export type Tier = 'cheap' | 'mid' | 'expensive'

const TIERS: readonly Tier[] = ['cheap', 'mid', 'expensive']

export interface TierMapping {
  provider?: string
  modelId?: string
}

export interface RouterThresholds {
  /** totalChars + toolCalls*1000 的 mid 判线（默认 1000） */
  mid: number
  /** 同上, expensive 判线（默认 5000） */
  expensive: number
}

/** 摘要/压缩专用档（对齐 EvoX summaryModel.router_tier，默认 mid，可配） */

export interface RouterConfig {
  disable: boolean
  defaultTier: Tier
  hardPinAfterPlan: boolean
  /** 历史摘要窗口（轮） */
  historyCapacity: number
  tiers: Record<Tier, TierMapping>
  thresholds: RouterThresholds
  /** 摘要/压缩专用档（对齐 EvoX summaryModel.router_tier，默认 mid，可配） */
  summaryTier: Tier
}

export interface RouterHistory {
  totalChars: number
  toolCalls: number
}

export interface RouterDecisionOptions {
  config?: Partial<RouterConfig>
  /** 调用方是否已显式点了个非占位模型（node widget / human）；是 ⇒ router 不覆写 */
  isExplicitModel?: boolean
  /** 已归并的历史摘要（窗口由 summarizeHistory 上游切） */
  history?: RouterHistory
  /** hardPinAfterPlan 下已定的档位（由接线侧维护）；无效/无则回常规 */
  pinnedTier?: Tier | null
}

export interface RouterDecision {
  tier: Tier
  provider?: string
  modelId?: string
  /** 决策来头：'history' / 'plan-pinned' / 'explicit' / 'disabled' */
  reason: string
  /** 从 defaultTier 升档时给（pinned 与未升档给 undefined） */
  escalatedFrom?: Tier
  /** 是否因计划被钉（true ⇒ 整局用 pinned 档） */
  pinned: boolean
  /** 是否本路由真选了模型（false ⇒ 显式点名赢/关掉, 调用方走原路） */
  applied: boolean
}

/** 工具调用加权（chars 单位）。EvoX 封在 exe 内, 此处 1000/次是默认解释 */
const TOOL_CALL_WEIGHT = 1000

export function defaultRouterConfig(): RouterConfig {
  return {
    disable: false,
    defaultTier: 'cheap',
    hardPinAfterPlan: true,
    historyCapacity: 8,
    tiers: { cheap: {}, mid: {}, expensive: {} },
    thresholds: { mid: 1000, expensive: 5000 },
    summaryTier: 'mid',
  }
}

function isTier(v: unknown): v is Tier {
  return (TIERS as readonly unknown[]).includes(v)
}

/** 缺值给默认、坏值落回（不崩、不假判）。raw 全空/非对象 = 全默认。 */
export function normalizeRouterConfig(raw?: Partial<RouterConfig>): RouterConfig {
  const cfg: RouterConfig = { ...defaultRouterConfig() }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cfg
  const t = raw as Record<string, unknown>

  if (typeof t.disable === 'boolean') cfg.disable = t.disable
  if (isTier(t.defaultTier)) cfg.defaultTier = t.defaultTier
  if (typeof t.hardPinAfterPlan === 'boolean') cfg.hardPinAfterPlan = t.hardPinAfterPlan
  const hc = Number(t.historyCapacity)
  if (Number.isFinite(hc) && hc > 0) cfg.historyCapacity = Math.max(1, Math.floor(hc))

  if (t.tiers && typeof t.tiers === 'object' && !Array.isArray(t.tiers)) {
    const ts = t.tiers as Record<string, unknown>
    for (const tier of TIERS) {
      const m = ts[tier]
      if (m && typeof m === 'object' && !Array.isArray(m)) {
        const mp = m as Record<string, unknown>
        cfg.tiers[tier] = {
          provider: typeof mp.provider === 'string' ? mp.provider : undefined,
          modelId: typeof mp.modelId === 'string' ? mp.modelId : undefined,
        }
      }
    }
  }

  if (t.thresholds && typeof t.thresholds === 'object' && !Array.isArray(t.thresholds)) {
    const th = t.thresholds as Record<string, unknown>
    const mid = Number(th.mid)
    if (Number.isFinite(mid) && mid > 0) cfg.thresholds.mid = mid
    const exp = Number(th.expensive)
    if (Number.isFinite(exp) && exp > 0) cfg.thresholds.expensive = exp
  }
  if (isTier(t.summaryTier)) cfg.summaryTier = t.summaryTier

  return cfg
}

/**
 * 指定档取 provider/modelId（摘要/压缩专用，对齐 EvoX summaryModel.router_tier）。
 * 该档没配 modelId 时两格都 undefined —— 调用方据此判定"未配置、回既有默认"。
 */
export function modelForTier(config: RouterConfig, tier: Tier): { provider?: string; modelId?: string } {
  const m = config.tiers[tier]
  return { provider: m?.provider ?? undefined, modelId: m?.modelId ?? undefined }
}

/**
 * 把原始消息按"轮"（user+assistant 一对）归并成近 capacity 轮的字数/工具调用数。
 * 老轮被排除（slice 尾部），空/坏消息安全跳过。
 */
export function summarizeHistory(
  msgs: Array<Record<string, unknown> | null | undefined>,
  capacity: number,
): RouterHistory {
  const list = (msgs || []).filter((m): m is Record<string, unknown> => !!m && typeof m === 'object')
  const cap = Math.max(1, Number.isFinite(Number(capacity)) && Number(capacity) > 0 ? Math.floor(Number(capacity)) : 8)
  const window = list.slice(-cap * 2)
  let totalChars = 0
  let toolCalls = 0
  for (const m of window) {
    const content = m.content
    if (typeof content === 'string') totalChars += content.length
    const tc = m.tool_calls
    if (Array.isArray(tc)) toolCalls += tc.length
  }
  return { totalChars, toolCalls }
}

export function resolveRouterDecision(opts: RouterDecisionOptions): RouterDecision {
  const cfg = normalizeRouterConfig(opts.config)
  const history = opts.history ?? { totalChars: 0, toolCalls: 0 }
  const baseTier = cfg.defaultTier

  // ① 显式点名赢（human / node widget 点了个非占位模型）—— router 不覆写
  if (opts.isExplicitModel) {
    return { tier: baseTier, reason: 'explicit', pinned: false, applied: false }
  }
  // ② 关掉
  if (cfg.disable) {
    return { tier: baseTier, reason: 'disabled', pinned: false, applied: false }
  }

  let tier: Tier
  let reason: string
  let pinned = false
  let escalatedFrom: Tier | undefined

  // ③ 计划后钉死（hardPinAfterPlan + 有效 pinnedTier）
  if (cfg.hardPinAfterPlan && opts.pinnedTier && isTier(opts.pinnedTier)) {
    tier = opts.pinnedTier
    reason = 'plan-pinned'
    pinned = true
  } else {
    // ④ 复杂度升档: 近 N 轮字数 + 工具调用
    const score = history.totalChars + history.toolCalls * TOOL_CALL_WEIGHT
    if (score >= cfg.thresholds.expensive) {
      tier = 'expensive'
    } else if (score >= cfg.thresholds.mid) {
      tier = 'mid'
    } else {
      tier = baseTier
    }
    reason = 'history'
    if (tier !== baseTier) escalatedFrom = baseTier
  }

  const mapping = cfg.tiers[tier]
  return {
    tier,
    provider: mapping?.provider ?? undefined,
    modelId: mapping?.modelId ?? undefined,
    reason,
    escalatedFrom,
    pinned,
    applied: true,
  }
}
