/**
 * stock-seed.ts — 炒股展示「seed 快照」数据（参考系统 Z:\炒股系统 真实数据归一化）
 * ============================================================================
 * 立卡理由（用户 2026-09-30：「如果缺数据的话，可以先在炒股系统里面复刻出来」）：
 * st-* 节点 Board 只读 `executionResults`，未连线行情源/未运行时为空 → 显得「全空白」。
 * 本模块把参考 dashboard `data/` 里拿到的真实行情与账户（real_account.json + mx_data_*）
 * 归一化成只有源码能引用的 typed 常量，作为 Board 的**展示兜底（seed）**：未运行也有
 * 真实感数据可看，运行后由引擎计算结果覆盖。
 *
 * 数据来源纪律：
 *   · 收盘价取参考 `mx_data_*.json` 的「收盘价」列真实数值；列序在参考里是「最新在前」，
 *     本文件统一倒成「旧→新」（最新收盘在数组末尾），与 stock-indicators 的消费约定一致。
 *   · 不足 30 根的标的用确定性漂移前置补齐（padSeries），保证指标可算且可回归。
 *   · 账户照 `real_account.json` 归一化到 StockSeedAccount 形状（金额单位为「元」）。
 *   · 标注样本日期区间，不伪装成实时。
 * ============================================================================
 */

export interface SeedQuote {
  code: string
  name: string
  /** 旧→新，最新收盘在末尾；每标 ≥ 30 根（指标可算） */
  closes: number[]
  /** 样本最新日期（参考文件 headName 最新一条），仅展示用 */
  asOf?: string
  /** 来源标注（'real' = 参考系统真实收盘 / 'mock' = 确定性生成） */
  note: string
}

export interface SeedPosition {
  code: string
  name: string
  shares: number
  cost: number
  last_price: number
  profit_loss: number
  day_change: number
}

export interface SeedRebalanceAdvice {
  code: string
  name: string
  action: string
  priority: '高' | '中' | '低'
  reason: string
}

export interface StockSeedAccount {
  total_assets: number
  avail_balance: number
  total_pos_value: number
  pos_count: number
  day_pnl: number
  total_profit: number
  positions: SeedPosition[]
  rebalance_advice: SeedRebalanceAdvice[]
  asOf: string
}

export const STOCK_SEED = {
  quotes: [] as SeedQuote[],
  account: {} as StockSeedAccount,
}

/** 取一只标的的 seed 收盘序列；未命中 → null（调用方自行回退到确定性 mockKline） */
export function seedCloses(code: string): number[] | null {
  if (!code) return null
  const q = STOCK_SEED.quotes.find((x) => x.code === code)
  return q ? q.closes : null
}

/** 取全套 seed 标的摘要（code → {name,lastClose,dayChgPct}），供监控台市场卡直接用 */

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

/** 前置确定性补齐到 len 根（不足时从 tail[0] 反向漂移生成），保证指标可算且可回归。 */
function padSeries(tail: number[], len = 30): number[] {
  if (tail.length >= len) return tail
  const base = tail[0]
  const missing = len - tail.length
  const out: number[] = []
  for (let i = 0; i < missing; i++) {
    const k = missing - i // 越早越远离 real 起点
    const f = 1 + 0.0028 * Math.sin(k * 1.7) - 0.0016 * k
    out.push(round4(base * f))
  }
  return out.concat(tail)
}

// ─── 参考「收盘价」列真实数值（跨 mx_data_* 文件按日期并集拼接，早→晚）──────────
// 拼接口径：参考系统 data/ 下所有 `mx_data_*raw.json` 的「收盘价」列，按日期并集去重、
// 早→晚排序。同一标的被分散查询在多个日期窗口里（例如 510300 分别出现在 4 个文件、
// 每个只有 5 根且窗口互补），拼接后根数远多于任何单文件 —— 这是「把真实数据尽量弄过来」
// 的落地口径；仍不足 30 根的尾部由 padSeries 确定性前置补齐（保持指标可算/可回归）。
// 510300 华泰柏瑞沪深300ETF：2026-06-23 → 07-09（12 根拼接）+ 07-14 单日快照
const T_510300 = [4.942, 4.967, 5.048, 4.907, 4.959, 4.998, 4.85, 4.876, 4.877, 4.826, 4.798, 4.916, 4.837]
// 510500 南方中证500ETF：2026-06-15 → 07-14（21 根，单文件近 30 日查询）
const T_510500 = [8.544, 8.632, 8.763, 8.828, 9.007, 8.815, 8.985, 9.085, 8.861, 8.974, 9.194, 9.18, 8.849, 8.901, 8.81, 8.657, 8.551, 8.804, 8.698, 8.292, 8.413]
// 512100 南方中证1000ETF：2026-07-01 → 07-09（7 根拼接）+ 07-14 单日快照
const T_512100 = [3.585, 3.491, 3.488, 3.435, 3.368, 3.29, 3.354, 3.206]
// 159915 易方达创业板ETF：2026-06-10 → 06-29（13 根）
const T_159915 = [3.87, 3.83, 3.846, 4.045, 4.111, 4.183, 4.269, 4.379, 4.21, 4.258, 4.395, 4.215, 4.236]
// 588170 华夏科创板半导体材料设备ETF：2026-06-10 → 06-24（10 根）
const T_588170 = [2.591, 2.744, 2.666, 2.8, 2.825, 3.071, 3.119, 3.214, 3.226, 3.39]
// 588710 华泰柏瑞科创板半导体材料设备ETF：2026-06-10 → 06-29（13 根）
const T_588710 = [2.678, 2.831, 2.744, 2.894, 2.916, 3.162, 3.213, 3.31, 3.314, 3.502, 3.597, 3.71, 4.102]

/** 组装 seed：补齐指标可算的 30 根 + 附展示日期/来源。 */
function pushQuote(code: string, name: string, tail: number[], asOf: string, note: string): void {
  STOCK_SEED.quotes.push({ code, name, closes: padSeries(tail), asOf, note })
}

pushQuote('510300', '华泰柏瑞沪深300ETF', T_510300, '2026-07-14', '参考系统真实收盘（跨文件拼接 13 根）+ 确定性补齐')
pushQuote('510500', '南方中证500ETF', T_510500, '2026-07-14', '参考系统真实收盘（21 根）+ 补齐')
pushQuote('512100', '南方中证1000ETF', T_512100, '2026-07-14', '参考系统真实收盘（跨文件拼接 8 根）+ 补齐')
pushQuote('159915', '易方达创业板ETF', T_159915, '2026-06-29', '参考系统真实收盘（13 根）+ 补齐')
pushQuote('588170', '华夏科创板半导体ETF', T_588170, '2026-06-24', '参考系统真实收盘（10 根）+ 补齐')
pushQuote('588710', '华泰柏瑞科创板半导体ETF', T_588710, '2026-06-29', '参考系统真实收盘（13 根）+ 补齐')
// 510880 / 562500：参考 real_account.json 有持仓但无收盘数组，用确定性漂移生成（标注 mock）
;(() => {
  const mk = (code: string, name: string, start: number): void => {
    const closes: number[] = []
    let v = start
    for (let i = 0; i < 30; i++) {
      v = round4(v * (1 + 0.0012 * Math.sin(i * 0.8) - 0.0006))
      closes.push(v)
    }
    STOCK_SEED.quotes.push({ code, name, closes, asOf: '2026-07-06', note: '确定性生成（参考持仓价锚定）' })
  }
  mk('510880', '红利ETF华泰柏瑞', 3.089)
  mk('562500', '机器人ETF', 1.151)
})()

// ─── 账户（参考 Z:\炒股系统\data\real_account.json，金额单位为元）───────────────
STOCK_SEED.account = {
  total_assets: 319445.5,
  avail_balance: 85307.8,
  total_pos_value: 234137.6,
  pos_count: 7,
  day_pnl: -2136,
  total_profit: 24621.1,
  asOf: '2026-07-06 21:32:49',
  positions: [
    { code: '510300', name: '沪深300ETF', shares: 8400, cost: 1.911, last_price: 4.877, profit_loss: 24914.4, day_change: 0.5 },
    { code: '510880', name: '红利ETF华泰柏瑞', shares: 39000, cost: 3.026, last_price: 3.089, profit_loss: 2457.0, day_change: -1.7 },
    { code: '562500', name: '机器人ETF', shares: 13000, cost: 1.036, last_price: 1.151, profit_loss: 1495.0, day_change: 3.12 },
    { code: '159949', name: '创业板50ETF', shares: 800, cost: -1.49, last_price: 1.877, profit_loss: 2693.6, day_change: 1.83 },
    { code: '513180', name: '恒生科技ETF', shares: 44200, cost: 0.661, last_price: 0.574, profit_loss: -3845.4, day_change: 0.18 },
    { code: '513090', name: '香港证券ETF', shares: 10300, cost: 2.167, last_price: 1.858, profit_loss: -3182.7, day_change: -0.1 },
    { code: '515070', name: 'AI智能', shares: 200, cost: 0.835, last_price: 1.28, profit_loss: 89.2, day_change: 3.79 },
  ],
  rebalance_advice: [
    { code: '510880', name: '红利ETF', action: '减仓+优化网格', priority: '高', reason: '占仓位67% 单一重仓，网格在下跌中持续失效' },
    { code: '513180', name: '恒生科技ETF', action: '止损/减仓', priority: '中', reason: '港股深度亏损-3845，网格长期水下无触发' },
    { code: '513090', name: '香港证券ETF', action: '止损', priority: '中', reason: '港股亏损-3183，反弹无望建议止损' },
    { code: '510300', name: '沪深300ETF', action: '持有', priority: '低', reason: '底仓，盈利+85，网格基准基本正常' },
    { code: '562500', name: '机器人ETF', action: '持有/部分止盈', priority: '低', reason: '当前最强+1495，但条件单休眠中' },
  ],
}

