/**
 * compaction-gate.ts — -2（MS-4 S2）· 助理上下文自动压缩门
 * ============================================================================
 * 已交付压缩管线本体（lib/context.ts compactWithLlm：结构化检查点摘要 +
 * 抽取式兜底 + 旧摘要增量更新），但只有「上下文用量浮窗」里的**手动**按钮。
 * 本模块补上「调度灵魂」：发送前自动判定 —— 批次 B 起触发线换成取证文档 §5 的
 * **推导式阈值**（13000/0.05/20000/3000 那一族常数），长对话不失忆且免手工。
 *
 * 估算口径：**共用 `src/lib/token-estimate.ts` 那一把尺子**（中文 1.5 字/token、其余 4 字/token，
 * 按引擎亲口报的 prompt_tokens 量的）。此前本模块自写一份「1 token ≈ 3 字符」，而后端那份
 * 早已改成按中文加权 —— 同一个事实两份定义，注释还写着「与后端同源」，那就是打架的凭证。
 * 压缩 provider 走既有模型回退链（调用方省略 model 让后端 pickDefaultModel 兜底，
 * 6bb7ac74 修复的回退逻辑）；压缩产物 = 首条 system「【上下文摘要】」消息，
 * 由既有发送链路注入后续 prompt → 回复可续接压缩前任务上下文。
 */

import type { ChatMessage } from '../../session/core/session-store.ts'
import type { CompactWithLlmResult, SessionCompaction } from './core-context-compaction.ts'
// (Phase H): 门配置键上盘（运行时才调用，不破坏本模块零 UI 依赖）
import { pushUserSettingsKey } from '../../../src/core-user-settings.ts'
import { estimateTokens } from '../../../src/core-token-estimate.ts'
import { logger } from '../../../src/core-logger.ts'
// ─── 批次 B（对标 docs/qoder-agent-parity-20261015.md §5）：推导式阈值 ───────────
// 常数与公式逐字节照取证文档抄（worker ≈23174310 常数块 + ≈23173630 公式）：
// effOut = min(modelMaxOutput, 20000) → effWindow = contextWindow − effOut →
// buffer = max(13000, floor(effWindow×0.05)) → autoThreshold = max(0, effWindow − buffer)
export const MIN_AUTOCOMPACT_BUFFER_TOKENS = 13_000
export const AUTOCOMPACT_BUFFER_RATIO = 0.05
export const MAX_OUTPUT_TOKENS_FOR_SUMMARY = 20_000
export const WARNING_THRESHOLD_BUFFER_TOKENS = 20_000
export const ERROR_THRESHOLD_BUFFER_TOKENS = 20_000
export const MANUAL_COMPACT_BUFFER_TOKENS = 3_000
/** 手动压缩的低占用拒绝线：占用率 ≤ 0.2 拒（渲染进程 ≈15251307） */
export const MANUAL_COMPACT_MIN_USAGE_RATIO = 0.2

export interface CompactThresholds {
  contextWindow: number
  effOut: number
  effWindow: number
  buffer: number
  autoThreshold: number
  warningThreshold: number
  errorThreshold: number
  blockingLimit: number
  /** false = modelMaxOutput 本机取不到，effOut 兜在对面的 20000 上限档（显式降级，不冒充测到） */
  maxOutputKnown: boolean
}

export interface CompactVerdict {
  percentLeft: number
  isAboveWarningThreshold: boolean
  isAboveErrorThreshold: boolean
  isAboveAutoCompactThreshold: boolean
  isAtBlockingLimit: boolean
}

/** 窗口取不到（≤0 / 非有限）时返回 null —— 调用方必须走显式降级，不猜窗口 */
export function deriveCompactThresholds(input: {
  contextWindow: number
  modelMaxOutput?: number | null
  /** 环境变量档：把 autoThreshold 按 effWindow 的 1–100% 夹住（缺省不夹） */
  autoCompactEnvPercent?: number | null
  /** 环境变量档：阻塞上限直接给 token 数（缺省 = effWindow − 3000） */
  blockingLimitEnvTokens?: number | null
}): CompactThresholds | null {
  const w = Number(input.contextWindow)
  if (!Number.isFinite(w) || w <= 0) return null
  const mo = Number(input.modelMaxOutput)
  const maxOutputKnown = Number.isFinite(mo) && mo > 0
  const effOut = Math.min(maxOutputKnown ? mo : MAX_OUTPUT_TOKENS_FOR_SUMMARY, MAX_OUTPUT_TOKENS_FOR_SUMMARY)
  const effWindow = Math.max(0, w - effOut)
  const buffer = Math.max(MIN_AUTOCOMPACT_BUFFER_TOKENS, Math.floor(effWindow * AUTOCOMPACT_BUFFER_RATIO))
  let autoThreshold = Math.max(0, effWindow - buffer)
  const pct = Number(input.autoCompactEnvPercent)
  if (Number.isFinite(pct) && pct > 0) {
    const clamped = Math.min(100, Math.max(1, pct))
    autoThreshold = Math.round((effWindow * clamped) / 100)
  }
  const be = Number(input.blockingLimitEnvTokens)
  const blockingLimit = Number.isFinite(be) && be > 0 ? be : effWindow - MANUAL_COMPACT_BUFFER_TOKENS
  return {
    contextWindow: w,
    effOut,
    effWindow,
    buffer,
    autoThreshold,
    warningThreshold: autoThreshold - WARNING_THRESHOLD_BUFFER_TOKENS,
    errorThreshold: autoThreshold - ERROR_THRESHOLD_BUFFER_TOKENS,
    blockingLimit,
    maxOutputKnown,
  }
}

/** 对面那份判定对象的逐条算术（≈23173959）；t = autoThreshold，A = 本次请求占用 */
export function compactionVerdict(th: CompactThresholds, usedTokens: number): CompactVerdict {
  const a = Number.isFinite(usedTokens) ? Math.max(0, usedTokens) : 0
  const t = th.autoThreshold
  return {
    percentLeft: t > 0 ? Math.max(0, Math.round(((t - a) / t) * 100)) : 0,
    isAboveWarningThreshold: a >= th.warningThreshold,
    isAboveErrorThreshold: a >= th.errorThreshold,
    isAboveAutoCompactThreshold: a >= t,
    isAtBlockingLimit: a >= th.blockingLimit,
  }
}

/** 手动压缩的低占用拒绝；窗口未知时不拒（不能拿「没测到」判成「占用低」） */
export function isLowUsageManualCompact(usedTokens: number, contextWindow: number): boolean {
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) return false
  const a = Number.isFinite(usedTokens) ? usedTokens : 0
  return a / contextWindow <= MANUAL_COMPACT_MIN_USAGE_RATIO
}

/** 门配置（存储面 MVP = localStorage；S7/D1 设置 UI 落地后可接线，此处零 UI 依赖） */
export interface CompactionGateConfig {
  /** 总开关（关闭后 maybeCompact 恒不触发） */
  enabled: boolean
  /** 旧档：窗口取不到时的固定比例降级阈值（0.5~0.95 可调）；窗口已知时走推导式阈值 */
  threshold: number
  /** 上下文预算（token 口径见 `lib/token-estimate.ts`）。默认 8192；`followWindow` 为真且窗口已知时这一格只当兜底 */
  budgetTokens: number
  /** 预算跟随引擎自报的窗口（默认开）。关掉 = 回到「人给多少预算就按多少压」 */
  followWindow: boolean
  /** 压缩保留最近的原文消息条数（对齐 keepRecent 默认） */
  keepRecent: number
  /** 模型真实上下文窗口（token）。0/缺省 = 未知 → 自动从会话消息的 usage.context 找，再不行降级旧档 */
  contextWindow?: number
  /** 模型最大输出（token）。null/缺省 = 本机未知 → effOut 兜 20000（maxOutputKnown=false） */
  modelMaxOutput?: number | null
}

const LS_KEY = 'openaziya.compactionGate'

export const DEFAULT_GATE_CONFIG: CompactionGateConfig = {
  enabled: true,
  threshold: 0.8,
  budgetTokens: 8192,
  followWindow: true,
  keepRecent: 6,
}

const clamp = (v: number, lo: number, hi: number, dflt: number) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, n))
}

/** 缺省语义：undefined/null/'' = 未提供 → 默认值；提供了才夹取（0 等越界值夹到边界） */
const numField = (v: unknown, lo: number, hi: number, dflt: number) =>
  v === undefined || v === null || v === '' ? dflt : clamp(Number(v), lo, hi, dflt)

/** 归一化任意来源的配置（localStorage/用户覆写），非法值回默认（阈值 0.5~0.95，预算 ≥1024） */
function normalizeGateConfig(raw: unknown): CompactionGateConfig {
  const r = (raw || {}) as Partial<CompactionGateConfig>
  const next: CompactionGateConfig = {
    enabled: r.enabled === undefined ? DEFAULT_GATE_CONFIG.enabled : !!r.enabled,
    threshold: numField(r.threshold, 0.5, 0.95, DEFAULT_GATE_CONFIG.threshold),
    budgetTokens: Math.round(numField(r.budgetTokens, 1024, 10_000_000, DEFAULT_GATE_CONFIG.budgetTokens)),
    followWindow: r.followWindow === undefined ? DEFAULT_GATE_CONFIG.followWindow : !!r.followWindow,
    keepRecent: Math.round(numField(r.keepRecent, 2, 50, DEFAULT_GATE_CONFIG.keepRecent)),
  }
  const cw = Number(r.contextWindow)
  if (Number.isFinite(cw) && cw > 0) next.contextWindow = Math.round(cw)
  const mo = Number(r.modelMaxOutput)
  next.modelMaxOutput = Number.isFinite(mo) && mo > 0 ? Math.round(mo) : null
  return next
}

/** 读取门配置（非浏览器环境 / 解析失败 → 默认值；localStorage 仅作缓存不作校验逻辑） */
function loadGateConfig(): CompactionGateConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_GATE_CONFIG }
    const raw = localStorage.getItem(LS_KEY)
    return raw ? normalizeGateConfig(JSON.parse(raw)) : { ...DEFAULT_GATE_CONFIG }
  } catch {
    return { ...DEFAULT_GATE_CONFIG }
  }
}

/** 界面读当前设定用（此前 `loadGateConfig` 是私有的 ⇒ 全仓没有第二个读点，可调就成了空话） */
export function getGateConfig(): CompactionGateConfig {
  return { ...loadGateConfig() }
}

export function saveGateConfig(patch: Partial<CompactionGateConfig>): CompactionGateConfig {
  const next = normalizeGateConfig({ ...loadGateConfig(), ...patch })
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, JSON.stringify(next))
  } catch {
    /* 存储不可用（SSR/隐私模式）：内存内生效即可 */
  }
  pushUserSettingsKey('openaziya.compactionGate') // (Phase H)：门配置上盘
  return next
}

/**
 * 历史占多少 token —— 逐条走 `estimateTokens`（中文加权那把尺子）。
 * 摘要消息的 content 也计入：它同样要塞进下一轮的提示词里，不占位就是骗自己。
 */
function estimateTokensFromMessages(messages: ChatMessage[]): number {
  let n = 0
  for (const m of messages || []) n += estimateTokens((m && m.content) || '')
  return n
}

/** 会话里最近一次后端上报的上下文用量（limit = 真实窗口，used = 上游 prompt_tokens 口径） */
function latestContextFromMessages(messages: ChatMessage[]): { limit: number; used: number } | null {
  let found: { limit: number; used: number } | null = null
  for (const m of messages || []) {
    const c = (m as { usage?: { context?: { limit?: number; used?: number } } })?.usage?.context
    if (c && Number.isFinite(c.limit) && Number(c.limit) > 0) {
      found = { limit: Number(c.limit), used: Number.isFinite(c.used) ? Number(c.used) : 0 }
    }
  }
  return found
}

export interface GateEvaluation {
  fire: boolean
  /** derived 档 = used ÷ effWindow；legacy 档 = estTokens ÷ budgetTokens（语义见 mode） */
  ratio: number
  estTokens: number
  /** 不触发原因（供日志/浮层解释，fire=true 时为 null） */
  reason: string | null
  /** derived = 对面那套推导式阈值；legacy = 窗口取不到的显式降级（旧固定比例档） */
  mode: 'derived' | 'legacy'
  thresholds: CompactThresholds | null
  verdict: CompactVerdict | null
  /** 本次判据吃的那一份占用（上游 used 优先，取不到退回字符估算） */
  usedTokens: number
}

const noFireBase = (
  estTokens: number,
  usedTokens: number,
  mode: 'derived' | 'legacy',
  thresholds: CompactThresholds | null,
  verdict: CompactVerdict | null,
  ratio: number,
): Omit<GateEvaluation, 'fire' | 'reason'> => ({
  ratio,
  estTokens,
  usedTokens,
  mode,
  thresholds,
  verdict,
})

/**
 * 引擎**此刻**报回来的窗口（token）。0 = 还不知道。
 * 为什么要有这一格：`budgetTokens` 是一份写死的常数，而窗口是引擎的属性 —— 同一位提供方，
 * 别人把 bat 里 `--max-context` 从 131,072 改到 32,768，写死的预算就永远追不上，
 * 于是「自动压缩」按 8,192 压（压得比窗口还早，白压），或按 20 万压（400 都撞上了还没压）。
 * 读数只从后端 `usage.context.limit` 那一格来，本模块不自己猜分母。
 */
let liveWindowTokens = 0
export function setLiveContextWindow(n: number): void {
  const v = Number(n)
  liveWindowTokens = Number.isFinite(v) && v > 0 ? Math.round(v) : 0
}
/** 这一轮实际该用的预算：跟随窗口且窗口已知 ⇒ 用窗口；否则用设定值。 */
export function effectiveBudget(cfg: CompactionGateConfig): number {
  return cfg.followWindow && liveWindowTokens > 0 ? liveWindowTokens : cfg.budgetTokens
}

/**
 * 引擎**报回来**的上一次提示 token 实数（`usage.context.used`，且 `source==='upstream'`）。0 = 还没有。
 * 为什么要这一格：任何按字符的尺子都只是近似 —— 加权那把（`lib/token-estimate.ts`）对纯中文
 * 量到 1.544 字/token、对拉丁 3.517，误差几个点，可一旦掺进 ID、代码、JSON 结构就说不准了。
 * 而引擎**每发都亲口报** `prompt_tokens`，那是分词器算出来的真数，不是我们的近似。
 * 低估比高估危险：门按估算的 90% 才压，真实用量已经撞过窗口，界面上那条「超窗会被 400 弹回」
 * 就还是会发生（2026-10-22 那一发估算说装得下、上游报 `n_prompt_tokens=11485 / n_ctx=8192`）。
 * 取两者较大值是个**下界**：它永远不小于上一次引擎亲口报的数，而那正是这一轮至少占掉的量
 * （这一轮的历史 = 上次那份 + 新增几条）。不拿它当精确值用。
 * ⚠ 压缩把历史换小之后必须作废这个数，否则会拿旧的用量把新一轮顶着火压（下面 replace 处清）。
 */
let liveUsedTokens = 0
export function setLiveContextUsage(n: number): void {
  const v = Number(n)
  liveUsedTokens = Number.isFinite(v) && v > 0 ? Math.round(v) : 0
}
export function getLiveContextUsage(): number {
  return liveUsedTokens
}

/**
 * 纯判定：是否该触发自动压缩。
 * 窗口可得（config 显式给 / 会话消息带 usage.context）⇒ 推导式阈值：
 * 触发条件 = verdict.isAboveAutoCompactThreshold（对面 A ≥ t 那一条）。
 * 窗口取不到 ⇒ **显式**降级旧固定比例档（mode='legacy'），不猜一个窗口出来。
 * 三条件缺一即不触发：① 开关开 ② 占用越线 ③ 确有可压缩空间（older ≥1 条）。
 */
function shouldCompactGate(
  messages: ChatMessage[],
  cfg: CompactionGateConfig,
  canCompact: (messages: ChatMessage[], keepRecent: number) => boolean,
): GateEvaluation {
  const estTokens = estimateTokensFromMessages(messages)
  const ctx = latestContextFromMessages(messages)
  const explicitWindow = cfg.contextWindow && cfg.contextWindow > 0 ? cfg.contextWindow : 0
  const ctxWindow = ctx && ctx.limit > 0 ? ctx.limit : 0
  // 推导式阈值只吃「配置给 / 会话消息带」的真窗口；两者都取不到时回落到跟随窗口的旧档。
  // 2026-11-07：小窗退化保护 —— 窗口 ≤ 产出预留时 effWindow=0，autoThreshold 会被 13k buffer
  // 压到 0，推导式就变成「一有历史就压」。这一档回到面板写的那条语义：
  // 占用 ÷ 有效预算 vs cfg.threshold（默认 80%），与「用到 80% 时压一次」的文案一致。
  const thresholds = deriveCompactThresholds({
    contextWindow: explicitWindow || ctxWindow,
    modelMaxOutput: cfg.modelMaxOutput ?? null,
  })
  const derivedUsable = !!thresholds && thresholds.effWindow > 0 && thresholds.autoThreshold > 0
  const ctxUsed = ctx && ctx.used > 0 ? ctx.used : 0
  const usedTokens = Math.max(ctxUsed, estTokens, liveUsedTokens)
  if (derivedUsable) {
    const verdict = compactionVerdict(thresholds!, usedTokens)
    const ratio = thresholds!.effWindow > 0 ? usedTokens / thresholds!.effWindow : 0
    const base = noFireBase(estTokens, usedTokens, 'derived', thresholds, verdict, ratio)
    if (!cfg.enabled) return { ...base, fire: false, reason: 'disabled' }
    if (!verdict.isAboveAutoCompactThreshold) return { ...base, fire: false, reason: 'below-threshold' }
    if (!canCompact(messages, cfg.keepRecent)) return { ...base, fire: false, reason: 'nothing-to-compact' }
    return { ...base, fire: true, reason: null }
  }
  const ratio = usedTokens / effectiveBudget(cfg)
  const base = noFireBase(estTokens, usedTokens, 'legacy', null, null, ratio)
  if (!cfg.enabled) return { ...base, fire: false, reason: 'disabled' }
  if (ratio < cfg.threshold) return { ...base, fire: false, reason: 'below-threshold' }
  if (!canCompact(messages, cfg.keepRecent)) return { ...base, fire: false, reason: 'nothing-to-compact' }
  return { ...base, fire: true, reason: null }
}

export interface GateOutcome {
  fired: boolean
  /** fired 且压缩产出有效替换时为 true（messages 才是压缩后列表） */
  replaced: boolean
  messages: ChatMessage[]
  evaluation: GateEvaluation
  mode?: 'llm' | 'extractive'
  removed?: number
  /** 触发自动压缩的判据（fired=true 时才有）：超自动档触发线 / 换模型强制 / 显式 force */
  autoCompressWhen?: string
  /** 真替换了才有的那一份检查点（宿主把它挂到会话文档上，折掉的原文就此留档） */
  compaction?: SessionCompaction
}

/**
 * 组合门：判定 + 执行 + 防重入 + 日志（不抛错——压缩失败绝不阻断发送，原历史保留）。
 * @param deps.compact 压缩执行（App 注入 compactWithLlm + 回退链 callLlm；单测注入 fake）
 * @param deps.isBusy 宿主忙碌闸（如 Agent 运行中跳过自动压缩）
 * M2②：可选跨进程互斥锁 —— 提供 `compactionLock` 时用文件锁（可跨实例/双开窗口/渲染+服务端），
 * 不提供则回落 `inFlight` 内存布尔（单实例）。两条路共用同一段压缩逻辑，互斥只是「谁在压」。
 */
export type CompactionLockApi = {
  /** 拿锁；成功=本次创建，失败=另实例正压（holder 供日志） */
  acquire(): { ok: boolean; holder?: { pid: number; at: string } }
  /** 放锁（拿到锁的 finally 配对调） */
  release(): boolean
}

export function createCompactionGate(deps: {
  compact: (messages: ChatMessage[], cfg: CompactionGateConfig) => Promise<CompactWithLlmResult>
  canCompact: (messages: ChatMessage[], keepRecent: number) => boolean
  log?: (line: string) => void
  isBusy?: () => boolean
  getConfig?: () => CompactionGateConfig
  compactionLock?: CompactionLockApi
}) {
  const getConfig = deps.getConfig || loadGateConfig
  const log = deps.log || ((line) => logger.info(line))
  const lockApi = deps.compactionLock
  let inFlight = false

  async function maybeCompact(messages: ChatMessage[], opts?: { force?: boolean; reason?: string }): Promise<GateOutcome> {
    const cfg = getConfig()
    const evaluation = shouldCompactGate(messages, cfg, deps.canCompact)
    // 换模型那一轮：窗口是按旧模型报回来的（usage.context 属于上一次响应）⇒ 阈值必然算错，
    // 而新模型可能小得多（DSH model-switch-compaction 就是 flash 100k → pro 8.9k）。
    // 所以模型一变、且确有待压历史，就不看阈值直接压一次；总开关关掉时照旧不压。
    let fire = evaluation.fire
    if (!fire && opts?.force && cfg.enabled) {
      if (!deps.canCompact(messages, cfg.keepRecent)) {
        log(`[压缩门] 换模型（${opts.reason || 'model-switch'}）但历史不足，不压`)
        return { fired: false, replaced: false, messages, evaluation }
      }
      fire = true
      log(`[压缩门] 换模型（${opts.reason || 'model-switch'}）：旧窗口读数作废，强制压一次（保留最近 ${cfg.keepRecent} 条）`)
    }
    // idx-compress: 触发判据留痕（防断链对账 + 界面可解释「为什么现在压」）
    let autoCompressWhen: string | undefined
    if (fire) {
      if (opts?.force) autoCompressWhen = `auto:${opts.reason || 'force'}`
      else if (evaluation.mode === 'derived') autoCompressWhen = 'auto:at-auto-line'
      else autoCompressWhen = 'auto:at-threshold'
    }
    if (!fire) {
      // below-threshold 属常态高频路径，不刷屏；其余不触发原因值得留痕
      if (evaluation.reason && evaluation.reason !== 'below-threshold') {
        log(`[压缩门] 不触发（${evaluation.reason}；估算 ${evaluation.estTokens} tok ≈ ${(evaluation.ratio * 100).toFixed(1)}%）`)
      }
      return { fired: false, replaced: false, messages, evaluation }
    }
    // 互斥：有锁 API 用锁（跨进程），无则内存 inFlight
    if (lockApi) {
      const l = lockApi.acquire()
      if (!l.ok) {
        log(`[压缩门] 上一轮压缩仍在进行（pid=${l.holder?.pid ?? '?'}, since=${l.holder?.at || '未知'}），本轮跳过`)
        return { fired: false, replaced: false, messages, evaluation }
      }
    } else if (inFlight) {
      log('[压缩门] 上一轮压缩仍在进行，本轮跳过')
      return { fired: false, replaced: false, messages, evaluation }
    }
    if (deps.isBusy?.()) {
      lockApi?.release()
      log('[压缩门] 宿主忙碌（运行中），本轮跳过自动压缩')
      return { fired: false, replaced: false, messages, evaluation }
    }
    inFlight = true
    if (evaluation.mode === 'derived' && evaluation.thresholds && evaluation.verdict) {
      const th = evaluation.thresholds
      log(`[压缩门] 占用 ${evaluation.usedTokens} tok ≥ 自动阈值 ${th.autoThreshold}（effWindow ${th.effWindow}${th.maxOutputKnown ? '' : '，maxOutput 未知→effOut 兜 20000'}）→ 自动压缩（保留最近 ${cfg.keepRecent} 条，剩 ${evaluation.verdict.percentLeft}%）`)
    } else {
      log(`[压缩门] 用量估算 ${evaluation.usedTokens} tok ≈ ${(evaluation.ratio * 100).toFixed(1)}% ≥ 阈值 ${(cfg.threshold * 100).toFixed(0)}% → 自动压缩（预算 ${effectiveBudget(cfg)} tok${cfg.followWindow && liveWindowTokens > 0 ? '，跟随引擎自报窗口' : ''}${liveUsedTokens > 0 ? `，取引擎自报 ${liveUsedTokens} tok 作下界` : ''}，保留最近 ${cfg.keepRecent} 条）`)
    }
    try {
      const res = await deps.compact(messages, cfg)
      if (!res || res.removed === 0) {
        // 两种「没压」是相反的两件事：历史不足（下次也不必试）vs 压了不省（模型复述式摘要）
        log(res?.skipped === 'no-shrink'
          ? `[压缩门] 摘要不比被折叠段更小（${res.shrink?.after ?? '?'} ≥ ${res.shrink?.before ?? '?'} tok）—— 不做白压，原历史保留`
          : '[压缩门] 压缩器判定历史不足，未做替换')
        return { fired: true, replaced: false, messages, evaluation }
      }
      log(`[压缩门] 完成：${res.removed} 条历史折叠为结构化摘要（mode=${res.mode}），摘要将注入后续对话`)
      // 历史已被换小，那个「上次引擎报的用量」不再描述这一份历史 —— 不清零就是拿旧用量顶着新一轮火压
      liveUsedTokens = 0
      return { fired: true, replaced: true, messages: res.messages, evaluation, mode: res.mode, removed: res.removed, compaction: res.compaction, autoCompressWhen }
    } catch (e) {
      // 失败绝不吞历史也绝不阻断发送：原样返回
      log(`[压缩门] 压缩失败（原对话保留、发送继续）：${e instanceof Error ? e.message : String(e)}`)
      return { fired: true, replaced: false, messages, evaluation }
    } finally {
      inFlight = false
      lockApi?.release()
    }
  }

  /** 每次发送前报一次本轮生效的模型；true = 与上一轮不同（窗口读数作废，调用方据此 force） */
  const lastModelKey = new Map<string, string>()
  function noteModel(sessionKey: string, modelKey: string): boolean {
    const key = String(sessionKey || 'default')
    const cur = String(modelKey || '').trim()
    if (!cur) return false
    const prev = lastModelKey.get(key)
    lastModelKey.set(key, cur)
    return !!prev && prev !== cur
  }

  return {
    maybeCompact,
    noteModel,
    /** 测试/浮层用：当前是否有压缩在途（内存 inFlight；有锁 API 时为同步标记） */
    isInFlight: () => inFlight,
  }
}
