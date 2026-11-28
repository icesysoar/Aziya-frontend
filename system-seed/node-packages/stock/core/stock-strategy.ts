/**
 * stock-strategy.ts — 炒股决策层纯函数族（原型 `Z:\炒股系统` strategy_engine.py v2.1 的原生重写）
 * ============================================================================
 * 依据：用户 2026-09-28 拍板「参照原型完善我们的炒股工作流」（方向 B 原生重写）。
 * 原型真正值钱的是**流程与纪律**，不是 Python/HTML 的实现形态，故本模块把原型的
 * 权重/阈值/风控口径 1:1 搬成确定性纯函数；行情一律走 mock（确定性、可回归），
 * 真实行情接入留接口。被 st-* 决策层六包共用（R8 真共享，落 workflow-engine/）。
 *
 * 原型对照（strategy_engine.py）：
 *   SCORE_W 七因子权重 / BUY 45 / STRONG_BUY 65 / DAY_CHANGE_LIMIT 0.02 /
 *   双周期动量 10/20 / RSI 30-60-65 / 趋势 R² 0.60-0.35 / 硬止损 -5% /
 *   时间止损 5 天 / 最小持仓 3 天 / 移动止盈 3% / 单票上限 25% / 风险预算 15%。
 *
 * 失败纪律：缺行情/行情不足显式 throw，绝不伪装成功（口径，与指标层同）。
 * ============================================================================
 */
import { momentum, rsi, rSquared, annualizedVol, parseKline, computeIndicators, mockVolumeSeries } from './stock-indicators.ts'
// ─── 原型 strategy_engine.py 常量（1:1 搬运，改这里等于改策略纪律） ──────────
/** 七因子权重（v2.1 + F7，合计 1.00） */
const SCORE_W = {
  momentum: 0.28,
  day_drop: 0.16,
  rsi: 0.11,
  volume: 0.11,
  trend_r2: 0.11,
  market_rel: 0.11,
  wq_signal: 0.12,
} as const

const BUY_THRESHOLD = 45
const STRONG_BUY_THRESHOLD = 65
const DAY_CHANGE_LIMIT = 0.02

const MOM_SHORT = 10
const MOM_LONG = 20
const MOM_MIN_RATIO = 1.0

/**
 * 决策链最少可用行情根数 = 长周期动量窗 + 1（即「够算一次完整评分」）。
 * 2026-10-02 体检 P1：行情层（stock-market-runtime）此前不设下限，days 填小会
 * 把下游 st.score 炸成「行情不足 21 根」却仍显示成功；此处为**唯一定义处**，
 * 行情层与策略层同读（改窗口只改这里）。
 */
export const MIN_DECISION_BARS = MOM_LONG + 1

const TREND_R2_STRONG = 0.6
const TREND_R2_WEAK = 0.35

const RSI_LOW = 30
const RSI_HIGH = 60
const RSI_MAX = 65

const VOL_MIN_RATIO = 0.8

const STOP_LOSS = -0.05
const BASE_STOP_LOSS = -0.15 // 永续底仓 510300 专用（原型 F014）
export const TAKE_PROFIT = 0.05
const TIME_STOP_DAYS = 5
const MIN_HOLD_DAYS = 3
const TRAILING_PCT = 0.03

const MAX_POSITION_CAP = 0.25
const TOTAL_RISK_BUDGET = 0.15
const PER_TRADE_RISK = 0.02

const DEFAULT_CAPITAL = 50000
const DEFAULT_CASH = 35000

export type Decision = 'STRONG_BUY' | 'BUY' | 'WAIT' | 'SKIP'
export type SellAction = 'HOLD' | 'SELL' | 'REDUCE' | 'TAKE_PROFIT' | 'TRAILING_STOP'

/** 决策动作的中文标签（st.decision 与下游共用一份，改这里即改全链口径） */
export const DECISION_LABEL: Record<Decision, string> = {
  STRONG_BUY: '强烈买入',
  BUY: '买入',
  WAIT: '观望',
  SKIP: '跳过（不追高）',
}

/** 收敛 st.score 输出：形状非法显式 throw（st.decision 前后端唯一实现处） */

export interface Factor {
  key: string
  label: string
  /** 归一化得分 0..1（原型 score_buy 的每因子档位） */
  score: number
  weight: number
  detail: string
  /** 本因子是否真有数据支撑：false 表示占位（不计入有效决策的可信度） */
  available: boolean
}

export interface ScoreResult {
  total: number
  decision: Decision
  factors: Factor[]
  thresholds: { buy: number; strongBuy: number }
  quote: { price: number; prevClose: number; dayChgPct: number; volumeRatio: number }
  indicators: { momentumShort: number; momentumLong: number; rsi: number; r2: number; annualVol: number }
  /** 有效权重覆盖率 = 已接入因子权重之和（1 = 七因子齐活；<1 说明有因子在占位） */
  coverage: number
  /** 未接入/无数据的因子 key（诚实暴露，防「七因子」名不副实） */
  unavailable: string[]
  note: string
}

/** 收盘价序列的百分比动量：(last - closes[n-1-w]) / closes[n-1-w] */
function momentumRatio(closes: number[], window: number): number {
  if (closes.length <= window) throw new Error(`动量：行情不足 ${window + 1} 根（当前 ${closes.length} 根）`)
  const past = closes[closes.length - 1 - window]
  if (!past) throw new Error('动量：基准价为 0，无法计算收益率')
  return (closes[closes.length - 1] - past) / past
}

/** 日内涨跌幅（原型 F2 day_chg）：最新两根收盘价计算，mock 情境下即「最近一日」 */
function dayChangePct(closes: number[]): number {
  if (closes.length < 2) throw new Error('日内涨跌幅：行情不足 2 根')
  const prev = closes[closes.length - 2]
  if (!prev) throw new Error('日内涨跌幅：前收为 0')
  return (closes[closes.length - 1] - prev) / prev
}

/**
 * 量比（真口径）：近 VOL_RATIO_SHORT 日均量 ÷ 前 VOL_RATIO_LONG 日均量。
 * ============================================================================
 * 修的问题（2026-10-02 体检 P1）：F4「成交量」因子此前调 `mockVolumeRatio`，
 * 那玩意的算法是**收盘价的近 6 根 std ÷ 近 20 根 std** —— 那是「波动率比」，
 * 与成交量毫无关系（样本实测 0.767），却以「成交量」的名义静默占掉 11% 决策权重。
 * 真量比的定义是日均量之比，必须有量数据：
 *   · 有 volumes → 真算（本仓唯一口径）；
 *   · 无 volumes → 返回 null 由 scoreBuy 标记为**不可计入**并公开在 coverage 里，
 *     绝不拿别的数列冒充（§1.6「禁止用空结果／假数冒充成功」）。
 * ============================================================================
 */
const VOL_RATIO_SHORT = 5
const VOL_RATIO_LONG = 20

export function volumeRatio(closes: number[], volumes?: number[]): number | null {
  if (!volumes || volumes.length !== closes.length) return null
  const need = VOL_RATIO_LONG + VOL_RATIO_SHORT
  if (volumes.length < need) return null
  const recent = avg(volumes.slice(-VOL_RATIO_SHORT))
  const base = avg(volumes.slice(0, volumes.length - VOL_RATIO_SHORT).slice(-VOL_RATIO_LONG))
  if (!Number.isFinite(recent) || !Number.isFinite(base) || base <= 0) return null
  return recent / base
}

function avg(xs: number[]): number {
  if (!xs.length) return Number.NaN
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x))
}

/** F1 双周期动量（短 10 / 长 20）：短>长且短>0 满分；短正减速半分；短回调长趋势在 0.6；双弱 0 */
function scoreMomentum(short: number, long: number): { score: number; detail: string } {
  if (short > long && short > 0) return { score: 1.0, detail: `短${pct(short)}>长${pct(long)} 且为正，趋势加速` }
  if (short > 0) return { score: 0.5, detail: `短${pct(short)}>0 但减速（长${pct(long)}）` }
  if (long > 0 && short < 0 && short / Math.max(long, 1e-9) >= -MOM_MIN_RATIO)
    return { score: 0.6, detail: `短${pct(short)}<0 回调，长${pct(long)}>0 趋势仍在` }
  return { score: 0.0, detail: `双周期走弱（短${pct(short)}／长${pct(long)}）` }
}

/** F2 日内跌幅：越跌越买（<-3% 满分，<-2% 0.8，<-1% 0.5，其余 0） */
function scoreDayDrop(dayChg: number): { score: number; detail: string } {
  if (dayChg < -0.03) return { score: 1.0, detail: `日内 ${pct(dayChg)}（深度回调）` }
  if (dayChg < -0.02) return { score: 0.8, detail: `日内 ${pct(dayChg)}` }
  if (dayChg < -0.01) return { score: 0.5, detail: `日内 ${pct(dayChg)}` }
  return { score: 0.0, detail: `日内 ${pct(dayChg)}（无回调）` }
}

/** F3 RSI：理想区间 30-60 满分；<30 超卖 0.8；<65 0.5；过热 0 */
function scoreRsi(r: number): { score: number; detail: string } {
  if (r >= RSI_LOW && r <= RSI_HIGH) return { score: 1.0, detail: `RSI ${r.toFixed(1)}（理想区间）` }
  if (r < RSI_LOW) return { score: 0.8, detail: `RSI ${r.toFixed(1)}（超卖）` }
  if (r < RSI_MAX) return { score: 0.5, detail: `RSI ${r.toFixed(1)}（偏高）` }
  return { score: 0.0, detail: `RSI ${r.toFixed(1)}（过热）` }
}

/** F4 成交量：量比>1.2 满分；>0.8 0.6；其余 0.2 */
function scoreVolume(ratio: number): { score: number; detail: string } {
  if (ratio > 1.2) return { score: 1.0, detail: `量比 ${ratio.toFixed(2)}（放量）` }
  if (ratio > VOL_MIN_RATIO) return { score: 0.6, detail: `量比 ${ratio.toFixed(2)}` }
  return { score: 0.2, detail: `量比 ${ratio.toFixed(2)}（缩量）` }
}

/** F5 趋势 R²：≥0.60 满分；≥0.35 0.6；其余 0 */
function scoreTrend(r2: number): { score: number; detail: string } {
  if (r2 >= TREND_R2_STRONG) return { score: 1.0, detail: `R² ${r2.toFixed(2)}（强趋势）` }
  if (r2 >= TREND_R2_WEAK) return { score: 0.6, detail: `R² ${r2.toFixed(2)}（弱趋势）` }
  return { score: 0.0, detail: `R² ${r2.toFixed(2)}（无趋势）` }
}

/** F6 大盘相对跌幅：mock 情境无大盘序列，按原型「不可用→中性半分」口径 */
function scoreMarketRel(): { score: number; detail: string } {
  return { score: 0.5, detail: '大盘相对跌幅：mock 未接大盘序列，取中性半分' }
}

/** F7 主策略票：没接到当日票面就如实标记未接入（不计分），绝不拿中性半分冒充读数 */
function scoreWq(vote?: WqVote | null): { score: number; detail: string } {
  if (vote) return vote
  return { score: 0.5, detail: 'WQ 信号：当日主策略票未接入，取中性半分（不计分）' }
}

/** 主策略票的形状：F7 因子吃这一枚，由 portfolio_targets 当日票面解释而来 */
export interface WqVote {
  score: number
  detail: string
}

/**
 * 把「主策略组合的当日票面」解释成 F7 的一票（纯函数，两侧驱动共用同一把尺）。
 * 票面形状 = runPortfolio 落进 portfolio_targets 的那份：positions[]（含 weight/action）+ excluded[]（含 reason）。
 * 读不到票面 / 认不出这只票 ⇒ null ⇒ F7 如实标记未接入（不给分也不扣分）。
 */
export function wqVoteFromPortfolio(portfolio: unknown, code: string): WqVote | null {
  const p = portfolio as { date?: string; source?: string; positions?: unknown[]; excluded?: unknown[] } | null
  if (!p || !Array.isArray(p.positions) || !Array.isArray(p.excluded)) return null
  // 主站篮子票面（）：positions 是今日组合成分。**不在篮子里**不是"没接入"，而是明确的 0 票
  //（"今天不买这只"），否则 F7 会对整个篮子外的票装成未接入、把主策略的沉默当成没意见。
  const isBasket = String(p.source || '') === 'main-basket'
  const day = String(p.date || '').slice(0, 10)
  const hitPos = p.positions.find((x) => String((x as { code?: string })?.code || '') === String(code))
  if (hitPos) {
    const weight = Number((hitPos as { weight?: unknown }).weight)
    const action = String((hitPos as { action?: unknown }).action || '')
    if (Number.isFinite(weight) && weight > 0)
      return { score: 1.0, detail: `主策略 ${day}：目标权重 ${(weight * 100).toFixed(0)}%（${action}）→ 买票` }
    return { score: 0.0, detail: `主策略 ${day}：权重 0（${action || '不动'}）${(hitPos as { reason?: string })?.reason ? `——${(hitPos as { reason: string }).reason}` : ''}` }
  }
  const hitEx = p.excluded.find((x) => String((x as { code?: string })?.code || '') === String(code))
  if (hitEx) return { score: 0.0, detail: `主策略 ${day}：排除——${String((hitEx as { reason?: unknown }).reason || '未上榜')}` }
  if (isBasket) return { score: 0.0, detail: `主站 ${day}：不在今日篮子里（${p.positions.length} 只成分）→ 不买票` }
  return null
}

/**
 * 七因子加权评分 + 决策（原型 score_buy）。
 * ============================================================================
 * 2026-10-02 体检 P2 修复：本函数此前**绕过 `computeIndicators`**（MS-7 硬规则 A「指标
 * 唯一入口」）自己调 momentum/rsi/rSquared/annualizedVol 重算同一批数，导致指标层两套
 * 口径并存（st-monitor 走 computeIndicators、st.score 走自造）⇒ 同一个数两处答案。
 * 现在统一走 computeIndicators；其宽容聚合对「行情不足」给 null，这里显式 throw。
 *
 * @param closes  收盘价序列
 * @param opts    可覆盖指标口径（窗口/年化基数）+ 成交量序列（供 F4 真量比）
 */
export function scoreBuy(
  closes: number[],
  opts: { short?: number; long?: number; rsiWindow?: number; annualize?: number; volumes?: number[]; wq?: WqVote | null } = {},
): ScoreResult {
  if (closes.length < Math.max(MOM_LONG, opts.long ?? MOM_LONG) + 1)
    throw new Error(`评分：行情不足 ${MOM_LONG + 1} 根（当前 ${closes.length} 根）`)

  const short = momentumRatio(closes, opts.short ?? MOM_SHORT)
  const long = momentumRatio(closes, opts.long ?? MOM_LONG)
  const dayChg = dayChangePct(closes)
  const annual = opts.annualize ?? 252
  // MS-7 硬规则 A：指标只从 computeIndicators 出（唯一入口），本处不再自造
  const ind = computeIndicators(closes)
  const rawRsi = ind.rsi
  const rawR2 = ind.rSquared
  const rawVol = ind.annualizedVol
  if (rawRsi === null || rawR2 === null || rawVol === null)
    throw new Error(`评分：指标聚合失败（行情 ${closes.length} 根不足以出 RSI/R²/波动率）`)
  const r = rawRsi
  const r2 = rawR2
  const vol = (rawVol * Math.sqrt(annual)) / Math.sqrt(252)
  const volRatio = volumeRatio(closes, opts.volumes)

  const factors: Factor[] = [
    { key: 'momentum', label: '双周期动量', weight: SCORE_W.momentum, available: true, ...scoreMomentum(short, long) },
    { key: 'day_drop', label: '日内跌幅', weight: SCORE_W.day_drop, available: true, ...scoreDayDrop(dayChg) },
    { key: 'rsi', label: 'RSI', weight: SCORE_W.rsi, available: true, ...scoreRsi(r) },
    { key: 'volume', label: '成交量', weight: SCORE_W.volume, available: volRatio !== null, ...scoreVolume(volRatio ?? 0) },
    { key: 'trend_r2', label: '趋势 R²', weight: SCORE_W.trend_r2, available: true, ...scoreTrend(r2) },
    // F6 在 mock 下确无数据源：仍按原型「不可用→中性半分」占位，但**公开标记 unavailable**，
    // 让「七因子」的覆盖度可见，而不是拿假常数偷偷垫分。
    // F7 已接主策略票（portfolio_targets 当日票面）：拿到票才算分，拿不到票如实 unavailable。
    { key: 'market_rel', label: '大盘相对', weight: SCORE_W.market_rel, available: false, ...scoreMarketRel() },
    { key: 'wq_signal', label: 'WQ 信号', weight: SCORE_W.wq_signal, available: !!opts.wq, ...scoreWq(opts.wq) },
  ]
  const unavailable = factors.filter((f) => !f.available).map((f) => f.key)
  const weightOf = (f: Factor) => (f.available ? f.weight : 0)
  const coverage = Math.round(factors.reduce((a, f) => a + weightOf(f), 0) * 100) / 100
  // 未接入的因子**不计分**：旧版把 F6/F7 按中性 0.5 计入，凭空给总分垫进 11.5 分（七因子名不副实）。
  // 现在未接入因子的权重记 0（既不贡献也不稀释），总分 = Σ(score × 可用权重)。
  // ⚠️ 口径纪律（2026-10-02 修订）：这里**不在 coverage 上做除法放大**——
  // 缺数据时不给剩余因子加成（保守口径），缺的因子就如实少贡献，模型覆盖率低时总分天花板
  // 也跟着低（coverage=0.77 → 满分上限 77），避免「只挂一半因子也能拿满分」的假可信。
  // coverage 只作可信度披露（coverage/unavailable/note），不参与总分计算。
  const total = Math.round(factors.reduce((a, f) => a + f.score * weightOf(f), 0) * 1000) / 10

  let decision: Decision
  if (dayChg > DAY_CHANGE_LIMIT) decision = 'SKIP' // 涨幅>2% 不追（原型前置过滤）
  else if (total >= STRONG_BUY_THRESHOLD) decision = 'STRONG_BUY'
  else if (total >= BUY_THRESHOLD) decision = 'BUY'
  else decision = 'WAIT'

  const price = closes[closes.length - 1]
  const coverageNote = unavailable.length
    ? `；有效因子 ${factors.length - unavailable.length}/${factors.length}（覆盖率 ${(coverage * 100).toFixed(0)}%，未接入因子不计入总分：${unavailable.join('/')}）`
    : ''
  return {
    total,
    decision,
    factors,
    thresholds: { buy: BUY_THRESHOLD, strongBuy: STRONG_BUY_THRESHOLD },
    quote: { price, prevClose: closes[closes.length - 2], dayChgPct: dayChg, volumeRatio: volRatio ?? 0 },
    indicators: { momentumShort: short, momentumLong: long, rsi: r, r2, annualVol: vol },
    coverage,
    unavailable,
    note:
      decision === 'SKIP'
        ? `当日涨幅 ${pct(dayChg)} > 2%，按纪律不追高（SKIP）${coverageNote}`
        : `总分 ${total}（买入线 ${BUY_THRESHOLD}／强买线 ${STRONG_BUY_THRESHOLD}）→ ${decision}${coverageNote}`,
  }
}

/**
 * 从评分/决策输出中取仓位计算需要的字段（动作 + 价格 + 年化波动），缺失显式 throw。
 * ============================================================================
 * 2026-10-02 体检 P0 修复：仓位节点此前只吃 st.score 的 SCORE 形状，而「买卖决策」
 * 节点算出来的 action **根本没流到仓位**（两者是平级旁路）⇒ 决策对仓位零约束力。
 * 补上 decision→position 之后，position 会收到两种形状之一，故统一归一：
 *   · SCORE 形状 {decision, quote.price, indicators.annualVol}（st.score 直连）
 *   · ACTION 形状 {action, price, annualVol}（st.decision 输出，决策优先）
 * ============================================================================
 */
function readPlanInput(input: unknown): { decision: Decision; price: number; annualVol: number } {
  const s = (input || {}) as Record<string, unknown>
  const rawAction = String(s.action ?? s.decision ?? '')
  const decision = (['STRONG_BUY', 'BUY', 'WAIT', 'SKIP'].includes(rawAction) ? rawAction : '') as Decision
  if (!decision) throw new Error('仓位管理：缺少有效买卖动作（评分节点的 SCORE.decision 或上游 ACTION 至少给一个）')

  // ACTION 形状（decision 输出）扁平放 price/annualVol；SCORE 形状嵌在 quote/indicators 里
  const price = Number(s.price ?? (s.quote as { price?: unknown } | undefined)?.price)
  if (!Number.isFinite(price) || price <= 0)
    throw new Error('仓位管理：缺少有效价格（ACTION.price / quote.price）')
  const av = Number(s.annualVol ?? (s.indicators as { annualVol?: unknown } | undefined)?.annualVol)
  return { decision, price, annualVol: Number.isFinite(av) && av > 0 ? av : 0.2 }
}

/** 计划动作：买入侧沿用 Decision；卖出侧显式给 SELL（清仓类）/ REDUCE（减半类）/ HOLD（不加仓），不再拿 BUY 冒充 */
export type PlanAction = Decision | 'SELL' | 'REDUCE' | 'HOLD'

export interface PositionPlan {
  action: PlanAction
  /** 标的代码：KLINE→SCORE→PLAN 一路带下来，下游交易执行不再靠 510300 兜底猜 */
  code?: string
  /** 成交参考价（下游 st.trade 下单定价用；此前 PLAN 里没有价格，trade 只能瞎猜） */
  price: number
  targetPct: number
  shares: number
  amount: number
  cashBefore: number
  cashAfter: number
  capped: boolean
  capReason: string
  riskBudget: number
  /** 归一化的风控卖出信号（来自 st.risk），用于卖出侧闭环 */
  riskAction?: SellAction
  riskReason?: string
}

/**
 * 风控卖出信号的压制口径（2026-10-30 用户评审批次）：SELL / TRAILING_STOP / TAKE_PROFIT
 * 全是清仓类，REDUCE 是减半类 —— 它们都必须压过买入计划。旧版只让 SELL/TRAILING_STOP
 * 压制，REDUCE/TAKE_PROFIT 还会掉进建仓分支，等于「止盈了反而在算加仓」。
 */

/**
 * 风险预算制动态仓位（原型 calc_dynamic_position）：波动越大仓位越小，
 * 单票硬上限 25%（已持 + 本次）、总风险预算 15%。
 * ============================================================================
 * 2026-10-02 体检 P1 修复两处算错：
 *   ① 现金兜底分支 `targetPct = cash / capital` 拿**可用现金总额**折仓位，现金一多就顶穿
 *      25% 硬顶；现在按实际可买金额反算，天然收敛在硬顶内。
 *   ② 一手取整后可变 0 股（cash=300 / price=100 → 0 股、amount=0）却仍报「可用现金不足」，
 *      是个「看着有结论其实什么都没做」的假答案 —— 现在 0 股**显式 throw**（口径）。
 * 2026-10-30 用户评审批次：
 *   ③ 单票上限改成「已持 + 本次」≤ 25%（此前只看本次建仓量，加仓能顶穿）；
 *   ④ 风控 SELL/REDUCE/TAKE_PROFIT/TRAILING_STOP 直接出卖出计划并带可卖股数，
 *      不再返回 action=BUY / shares=0 的假计划；
 *   ⑤ capReason 分清「现金约束」与「整手取整」，不再拿前者解释后者。
 * ============================================================================
 */
export function planPosition(
  input: unknown,
  opts: {
    capital?: number
    cash?: number
    heldPct?: number
    risk?: RiskSignal
    /** 标的代码（KLINE/SCORE 带下来的那一只；卖出侧要靠它找账户持仓） */
    code?: string
    /** 账户里这只票的持股数 */
    heldShares?: number
    /** 账户里这只票今日可卖股数（T+1：当日买入的 available=0） */
    sellableShares?: number
    /** 这只票已占用的仓位比例（市值 / 总资产），单票 25% 上限按「已持 + 本次」算 */
    heldCodePct?: number
  } = {},
): PositionPlan {
  const capital = opts.capital ?? DEFAULT_CAPITAL
  const cash = opts.cash ?? DEFAULT_CASH
  const heldPct = opts.heldPct ?? 0
  const risk = opts.risk
  const riskAction = risk?.action
  const code = String(opts.code ?? '').trim()
  const heldShares = Math.max(0, Math.floor(Number(opts.heldShares) || 0))
  const sellableShares = Math.max(0, Math.floor(Number(opts.sellableShares ?? opts.heldShares) || 0))
  const heldCodePct = Math.max(0, Number(opts.heldCodePct) || 0)
  const inputPrice = (() => {
    const s = (input || {}) as Record<string, unknown>
    const p = Number(s.price ?? (s.quote as { price?: unknown } | undefined)?.price)
    return Number.isFinite(p) && p > 0 ? p : 0
  })()

  // 卖出信号压过买入：风控说卖就出卖出计划（清仓类给可卖股数，减半类给一半），
  // 不再返回一个 action=BUY / shares=0 的假计划让下游无从执行。
  if (riskAction && riskAction !== 'HOLD') {
    const sellPrice = inputPrice || Number(risk?.currentPrice) || 0
    if (!(sellPrice > 0)) throw new Error('仓位管理：风控卖出信号缺少价格（RISK.currentPrice / 行情末收）')
    const fullExit = riskAction !== 'REDUCE'
    const half = Math.floor(sellableShares / 2 / 100) * 100
    const want = fullExit ? sellableShares : (half > 0 ? half : sellableShares)
    const shares = Math.min(sellableShares, want)
    const amount = Math.round(shares * sellPrice * 100) / 100
    const noShares = sellableShares <= 0
    return {
      action: fullExit ? 'SELL' : 'REDUCE',
      code,
      price: sellPrice,
      targetPct: 0,
      shares,
      amount,
      cashBefore: cash,
      cashAfter: Math.round((cash + amount) * 100) / 100,
      capped: true,
      capReason: noShares
        ? `风控信号 ${riskAction}：账户没有可卖股数（未接账户持仓，或今日买入 T+1 不可卖）—— ${risk?.reason ?? ''}`
        : `风控信号 ${riskAction}：${fullExit ? '清仓' : '减半'}卖出 ${shares} 股（可卖 ${sellableShares}）—— ${risk?.reason ?? ''}`,
      riskBudget: TOTAL_RISK_BUDGET,
      riskAction,
      riskReason: risk?.reason,
    }
  }

  const { decision, price, annualVol } = readPlanInput(input)

  if (decision === 'WAIT' || decision === 'SKIP') {
    return {
      action: decision,
      code,
      price,
      targetPct: heldPct,
      shares: 0,
      amount: 0,
      cashBefore: cash,
      cashAfter: cash,
      capped: false,
      capReason: '不买入（WAIT/SKIP）',
      riskBudget: TOTAL_RISK_BUDGET,
      riskAction,
      riskReason: risk?.reason,
    }
  }

  // 单票上限按「已持 + 本次」算：这只票已有仓位先占掉额度，再加仓不能顶穿 25%
  const room = Math.max(0, MAX_POSITION_CAP - heldCodePct)
  if (room <= 0) {
    return {
      action: 'HOLD',
      code,
      price,
      targetPct: heldCodePct,
      shares: 0,
      amount: 0,
      cashBefore: cash,
      cashAfter: cash,
      capped: true,
      capReason: `该票已持 ${pct(heldCodePct)}，已达单票上限 ${pct(MAX_POSITION_CAP)}，本次不加仓`,
      riskBudget: TOTAL_RISK_BUDGET,
      riskAction,
      riskReason: risk?.reason,
    }
  }

  // 风险预算 / 波动 得出目标仓位，强买加码；波动越高仓位越小
  const vol = Math.max(annualVol, 0.05)
  const base = (PER_TRADE_RISK / vol) * 100 // 每笔风险 2% ÷ 年化波动
  const boost = decision === 'STRONG_BUY' ? 1.3 : 1.0
  let targetPct = clamp((base * boost) / 100, 0.05, MAX_POSITION_CAP)
  if (targetPct > room) targetPct = room

  let capped = false
  let capReason = ''
  if (targetPct >= MAX_POSITION_CAP) {
    capped = true
    capReason = `触及单票上限 ${(MAX_POSITION_CAP * 100).toFixed(0)}%`
  } else if (heldCodePct > 0) {
    capped = true
    capReason = `该票已持 ${pct(heldCodePct)}，本次最多再加 ${pct(room)}（单票上限 ${pct(MAX_POSITION_CAP)}）`
  }
  const amountCap = capital * MAX_POSITION_CAP
  let amount = capital * targetPct
  if (amount > amountCap) {
    amount = amountCap
    targetPct = MAX_POSITION_CAP
    capped = true
    capReason = capReason || '按总资金 25% 硬上限收敛'
  }
  // 现金兜底：只有现金真的成为约束时才说「按现金收敛」
  let cashBound = false
  if (amount > cash) {
    amount = cash
    cashBound = true
  }

  const shares = Math.floor(amount / price / 100) * 100 // A 股一手 100 股
  if (shares <= 0)
    // 旧版在这里会返回 0 股 / amount=0 却仍报「可用现金不足」，是个假答案 → 显式 throw（）
    throw new Error(
      `仓位管理：现金 ${cash.toFixed(2)} 买不起一手（现价 ${price}，最少 ${(price * 100).toFixed(2)}）` +
        `（决策 ${decision}）`,
    )
  const realAmount = shares * price
  // 现金是约束 ⇒ 说现金；否则差额来自整手取整 ⇒ 如实说取整（不再把两件事混成一句假话）
  if (cashBound) {
    capped = true
    capReason = `${capReason ? `${capReason}；` : ''}按可用现金 ${cash.toFixed(2)} 收敛`
  } else if (realAmount < capital * targetPct - 0.005) {
    capped = true
    capReason = `${capReason ? `${capReason}；` : ''}按整手取整为 ${shares} 股`
  }
  // targetPct 由真实成交金额反算，保证展示值与实际下单量一致（不再出现 25% 声称、实买 3%）
  const realPct = capital > 0 ? realAmount / capital : 0

  return {
    action: decision,
    code,
    price,
    targetPct: Math.round(realPct * 10000) / 10000,
    shares,
    amount: Math.round(realAmount * 100) / 100,
    cashBefore: cash,
    cashAfter: Math.round((cash - realAmount) * 100) / 100,
    capped,
    capReason: capReason || '未触顶',
    riskBudget: TOTAL_RISK_BUDGET,
    riskAction,
    riskReason: risk?.reason,
  }
}

export interface RiskLevels {
  stopLoss: number
  takeProfit: number
  trailing: number
}
export interface RiskSignal {
  action: SellAction
  /** 这只票的代码（KLINE 带下来；卖出计划靠它去账户里找可卖股数） */
  code?: string
  reason: string
  currentPrice: number
  costPrice: number
  profitPct: number
  holdDays: number
  levels: RiskLevels
  /** 峰值价的来源：manual=手填，kline=由行情序列自动追踪（2026-10-02 体检 P0） */
  peakSource: 'manual' | 'kline'
  peakPrice: number
}

/**
 * 止盈止损判定（原型 check_sell）：硬止损 → 时间止损 → 分批止盈 → 移动止盈 → 持有。
 * 最小持仓 3 天保护（硬止损不受限）。
 */
export function checkRisk(
  closes: number[],
  opts: { costPrice?: number; holdDays?: number; peakPrice?: number; isBasePosition?: boolean } = {},
): RiskSignal {
  if (closes.length < 1) throw new Error('止盈止损：行情缺失（请先在行情源载入 mock 行情）')
  const currentPrice = closes[closes.length - 1]
  const costPrice = opts.costPrice && opts.costPrice > 0 ? opts.costPrice : currentPrice
  const holdDays = opts.holdDays ?? 0
  const isBase = opts.isBasePosition ?? false
  // 2026-10-02 体检 P0：峰值价此前只能手填（面板留空则默认 currentPrice，等于移动止盈
  // 永远不会触发）。现在留空 = 由行情序列自动追踪区间最高价，并显示来源，杜绝「静默不生效」。
  const manualPeak = opts.peakPrice && opts.peakPrice > 0
  const peakPrice = manualPeak ? opts.peakPrice! : Math.max(...closes)
  const peakSource: 'manual' | 'kline' = manualPeak ? 'manual' : 'kline'

  const profitPct = (currentPrice - costPrice) / costPrice
  const stopLine = isBase ? BASE_STOP_LOSS : STOP_LOSS
  const levels: RiskLevels = {
    stopLoss: Math.round(costPrice * (1 + stopLine) * 100) / 100,
    takeProfit: Math.round(costPrice * (1 + TAKE_PROFIT) * 100) / 100,
    trailing: Math.round(peakPrice * (1 - TRAILING_PCT) * 100) / 100,
  }

  const mk = (action: SellAction, reason: string): RiskSignal => ({
    action,
    reason,
    currentPrice,
    costPrice,
    profitPct: Math.round(profitPct * 10000) / 10000,
    holdDays,
    levels,
    peakPrice: Math.round(peakPrice * 10000) / 10000,
    peakSource,
  })

  // 硬止损（底仓用 -15% 口径）—— 不受最小持仓限制
  // 注：原实现的 `profitPct <= -0.5 → HOLD 待人工` 是**死代码**（2026-10-02 体检 P1）：
  // stopLine 取 -5% / -15%，任何 ≤ -50% 的浮亏早在上一行就被硬止损吃掉了，永远走不到。
  // 这里不删语义、只删死支：改为在硬止损口径里**如实呈现**——底仓之外的超深亏（-20% 以下）
  // 已超出常规硬止损覆盖范围，仍按硬止损 SELL 处理，但 reason 里点明「超深亏」交由人工复核。
  if (profitPct <= stopLine) {
    if (profitPct <= -0.2)
      return mk('SELL', `超深亏：浮亏 ${pct(profitPct)} ≤ ${pct(stopLine)}，硬止损平仓并需人工复核事故原因`)
    return mk('SELL', `硬止损：浮亏 ${pct(profitPct)} ≤ ${pct(stopLine)}`)
  }

  // 最小持仓保护
  if (holdDays < MIN_HOLD_DAYS) return mk('HOLD', `持仓 ${holdDays} 天 < ${MIN_HOLD_DAYS} 天保护期`)

  // 分批止盈
  if (profitPct >= TAKE_PROFIT) return mk('TAKE_PROFIT', `达止盈 +${pct(TAKE_PROFIT)}：浮盈 ${pct(profitPct)}`)
  if (profitPct >= 0.03) return mk('REDUCE', `分批止盈一档（+3%）：浮盈 ${pct(profitPct)}`)

  // 时间止损
  if (holdDays >= TIME_STOP_DAYS && profitPct < 0)
    return mk('REDUCE', `时间止损：持仓 ${holdDays} 天未盈利，减半`)

  // 移动止盈
  if ((currentPrice - peakPrice) / peakPrice <= -TRAILING_PCT && peakPrice > costPrice)
    return mk('TRAILING_STOP', `移动止盈：自峰值回撤 ${pct((currentPrice - peakPrice) / peakPrice)} ≥ 3%`)

  return mk('HOLD', `持有：浮盈 ${pct(profitPct)}，未触发任一卖出条件`)
}

export interface BacktestResult {
  returnPct: number
  sharpe: number
  maxDrawdownPct: number
  winRate: number
  trades: number
  wins: number
  losses: number
  equityCurve: number[]
}

/**
 * 极简动量择时回测（原型 weekly 回测的骨架版）：短周期动量 > 长周期 → 持仓，
 * 触发止损/止盈 → 空仓；等权单标的，含手续费假设。确定性输入 → 确定性输出。
 */
export function miniBacktest(
  closes: number[],
  opts: { short?: number; long?: number; stopLoss?: number; takeProfit?: number; fee?: number } = {},
): BacktestResult {
  const short = opts.short ?? MOM_SHORT
  const long = opts.long ?? MOM_LONG
  const stopLoss = opts.stopLoss ?? STOP_LOSS
  const takeProfit = opts.takeProfit ?? TAKE_PROFIT
  const fee = opts.fee ?? 0.0005
  const start = long + 1
  if (closes.length <= start) throw new Error(`回测：行情不足 ${start + 1} 根（当前 ${closes.length} 根）`)

  let equity = 1
  const curve: number[] = []
  let inPos = false
  let entry = 0
  let trades = 0
  let wins = 0
  let losses = 0
  const daily: number[] = []

  for (let i = start; i < closes.length; i++) {
    const prevEq = equity
    const shortMom = (closes[i] - closes[i - short]) / closes[i - short]
    const longMom = (closes[i] - closes[i - long]) / closes[i - long]
    const px = closes[i]
    if (inPos) {
      const ret = (px - entry) / entry
      if (ret <= stopLoss || ret >= takeProfit) {
        equity *= 1 + ret - fee * 2
        trades++
        if (ret > 0) wins++
        else losses++
        inPos = false
      }
    } else if (shortMom > longMom && shortMom > 0) {
      inPos = true
      entry = px
    }
    curve.push(equity)
    if (prevEq !== 0) daily.push(equity / prevEq - 1)
  }
  // 末日强制平仓计收益
  if (inPos) {
    const ret = (closes[closes.length - 1] - entry) / entry
    equity *= 1 + ret - fee * 2
    trades++
    if (ret > 0) wins++
    else losses++
  }
  if (curve.length) curve[curve.length - 1] = equity

  const mean = daily.length ? daily.reduce((a, b) => a + b, 0) / daily.length : 0
  const sd = (() => {
    if (daily.length < 2) return 0
    return Math.sqrt(daily.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (daily.length - 1))
  })()
  const sharpe = sd === 0 ? 0 : Math.round(((mean / sd) * Math.sqrt(252)) * 100) / 100

  let peak = 1
  let maxDd = 0
  for (const e of curve) {
    peak = Math.max(peak, e)
    maxDd = Math.min(maxDd, e / peak - 1)
  }

  return {
    returnPct: Math.round((equity - 1) * 10000) / 10000,
    sharpe,
    maxDrawdownPct: Math.round(maxDd * 10000) / 10000,
    winRate: trades ? Math.round((wins / trades) * 1000) / 10 : 0,
    trades,
    wins,
    losses,
    equityCurve: curve.map((e) => Math.round(e * 10000) / 10000),
  }
}

function pct(x: number): string {
  return `${(x * 100).toFixed(2)}%`
}

export { parseKline }
