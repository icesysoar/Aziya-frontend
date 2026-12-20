/**
 * workflow-engine/stock-indicators.ts — 炒股技术指标纯函数族（自旧树移植，MS-7 S-K2）
 * ============================================================================
 * 来源：旧树 `src/workflow-engine/stock-indicators.ts`（本树按节点契约 v1 重落，
 *   计算实现逐行保留 ——「numpy 逐位对齐」是既定工程纪律，公式不改）。
 *
 * 御用钢丝（迁移后仍守）：参考值由旧树 `__tests__/gen-stock-refs.py`（numpy 2.5.3,
 *   seed 42, 30 收盘价）生成，本文件实现与其逐行同构；单测
 *   `src/tests/unit/stock-nodes.test.ts` 断言 |ts-np| ≈ 0。
 *   momentum(5)=1.3891 / rsi(14)=55.2094397017 / rSquared=0.0616097763 /
 *   annualizedVol(252)=0.1260451148。
 *
 * 消费者：`src/node-packages/st-*` 五个包的 capability.executor（被 ≥2 个包共用
 *   ⇒ 按 R8 判据属真共享，允许留在包外 —— 宪法 §2.1）。纯函数、无副作用、注入式可单测。
 * ============================================================================
 */
export interface KlinePoint {
  date?: string
  open?: number
  close: number
  high?: number
  low?: number
  volume?: number
}

export interface IndicatorResult {
  name: string
  value: number
  window: number
  precision: number
  /** 人读摘要（STRING 出端口） */
  text: string
}

/** 解析 K 线输入：{closes: number[]} | [{close: n}, ...] | number[] | 逗号分隔字符串 */
export function parseKline(input: unknown): number[] {
  if (input == null) return []
  if (typeof input === 'string') {
    const t = input.trim()
    if (!t) return []
    try {
      const parsed = JSON.parse(t)
      return parseKline(parsed)
    } catch {
      return t.split(/[,，\s]+/).map(Number).filter((n) => Number.isFinite(n))
    }
  }
  if (Array.isArray(input)) {
    if (input.length === 0) return []
    if (typeof input[0] === 'number') return input.filter((n) => typeof n === 'number' && Number.isFinite(n))
    if (typeof input[0] === 'object' && input[0] !== null && typeof (input[0] as KlinePoint).close === 'number') {
      return input.map((p) => (p as KlinePoint).close).filter((n) => Number.isFinite(n))
    }
    return []
  }
  if (typeof input === 'object' && input !== null) {
    const rec = input as Record<string, unknown>
    if (Array.isArray(rec.closes)) return parseKline(rec.closes)
    if (Array.isArray(rec.close)) return parseKline(rec.close)
    if (typeof rec.kline === 'object' && rec.kline !== null) return parseKline(rec.kline)
  }
  return []
}

/** 动量：close[-1] - close[-1-window]（numpy 同构） */
export function momentum(closes: number[], window = 5): number {
  return closes[closes.length - 1] - closes[closes.length - 1 - window]
}

/** RSI（Wilder 平滑，numpy 参考脚本逐行同构） */
export function rsi(closes: number[], window = 14): number {
  const deltas: number[] = []
  for (let i = 1; i < closes.length; i++) deltas.push(closes[i] - closes[i - 1])
  let avgGain = 0
  let avgLoss = 0
  for (let i = 0; i < window; i++) {
    avgGain += deltas[i] > 0 ? deltas[i] : 0
    avgLoss += deltas[i] < 0 ? -deltas[i] : 0
  }
  avgGain /= window
  avgLoss /= window
  for (let i = window; i < deltas.length; i++) {
    avgGain = (avgGain * (window - 1) + (deltas[i] > 0 ? deltas[i] : 0)) / window
    avgLoss = (avgLoss * (window - 1) + (deltas[i] < 0 ? -deltas[i] : 0)) / window
  }
  if (avgLoss === 0) return 100
  return 100 - 100 / (1 + avgGain / avgLoss)
}

/** R²：收盘价对索引的线性拟合优度（numpy polyfit 同构：最小二乘） */
export function rSquared(closes: number[]): number {
  const n = closes.length
  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumXX = 0
  for (let i = 0; i < n; i++) {
    const x = i
    const y = closes[i]
    sumX += x
    sumY += y
    sumXY += x * y
    sumXX += x * x
  }
  const denom = n * sumXX - sumX * sumX
  if (denom === 0) return 0
  const slope = (n * sumXY - sumX * sumY) / denom
  const intercept = (sumY - slope * sumX) / n
  let ssRes = 0
  let ssTot = 0
  const meanY = sumY / n
  for (let i = 0; i < n; i++) {
    const pred = slope * i + intercept
    ssRes += (closes[i] - pred) ** 2
    ssTot += (closes[i] - meanY) ** 2
  }
  if (ssTot === 0) return 0
  return 1 - ssRes / ssTot
}

/** 年化波动率：日收益率 std(ddof=1) × sqrt(252)（numpy 同构） */
export function annualizedVol(closes: number[]): number {
  const rets: number[] = []
  for (let i = 1; i < closes.length; i++) rets.push((closes[i] - closes[i - 1]) / closes[i - 1])
  const n = rets.length
  if (n < 2) return 0
  const mean = rets.reduce((a, b) => a + b, 0) / n
  let s = 0
  for (const r of rets) s += (r - mean) ** 2
  const sd = Math.sqrt(s / (n - 1))
  return sd * Math.sqrt(252)
}

/** 一键指标束：momentum(5)/rsi(14)/rSquared/annualizedVol 的宽容聚合（单指标失败置 null，不 throw）。 */
export interface IndicatorBundle {
  momentum: number | null
  rsi: number | null
  rSquared: number | null
  annualizedVol: number | null
}

/**
 * computeIndicators(closes) — 决策链/看板统一取指标的唯一入口（MS-7 硬规则 A）。
 * 纪律：Board 与节点内部**禁止**各自调 momentum/rsi/... 重算同一序列，一律走到这里；
 * 各单项仍可独立调用以便单测，但聚合展示只认本函数，保证口径零漂移。
 * 宽容：行情不足/形状非法时单指标置 null，绝不 throw 拖垮整个看板。
 */
export function computeIndicators(closes: number[]): IndicatorBundle {
  const guard = <T>(fn: () => T): T | null => {
    try {
      const v = fn()
      // momentum 等对空/过短序列会产出 NaN（不是异常）——同样视为缺失置 null
      if (typeof v === 'number' && !Number.isFinite(v)) return null
      return v as T
    } catch {
      return null
    }
  }
  return {
    momentum: guard(() => momentum(closes, 5)),
    rsi: guard(() => rsi(closes, 14)),
    rSquared: guard(() => rSquared(closes)),
    annualizedVol: guard(() => annualizedVol(closes)),
  }
}

/** mock 行情（numpy seed42_n30 逐位一致，供行情源节点与 Board 演示） */
export function mockKline(): number[] {
  return [
    100.3047, 99.2647, 100.0152, 100.9557, 99.0047, 97.7025, 97.8304, 97.5141, 97.4973, 96.6443,
    97.5237, 98.3015, 98.3675, 99.4947, 99.9623, 99.103, 99.4717, 98.5128, 99.3913, 99.3414,
    99.1565, 98.4756, 99.6981, 99.5436, 99.1153, 98.7631, 99.2954, 99.6609, 100.0736, 100.5044,
  ]
}

/** numpy seed42_n30 固定段长度：mockKlineSeries 的前 30 根与之逐位一致（御用钢丝边界） */
const MOCK_SEED_BARS = 30

/**
 * mulberry32 确定性 PRNG —— 延展段必须「每次跑同一份」，否则 mock 不可回归。
 * 只用于 seed42_n30 之后的补齐段（前 30 根仍是 numpy 原值，御用钢丝不受影响）。
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * mockKlineSeries(count) — 任意长度的确定性 mock 收盘价序列。
 * ============================================================================
 * 修的问题（2026-10-02 炒股工作流体检 P1）：st.prices 的 `days` 控件在 mock 通道下
 * **形同虚设** —— runStockKline 的 mock 分支直接 `mockKline()` 拿死 30 根，不看 days。
 * 面板填 60 也拿 30，填小了又会把下游 st.score 炸成「行情不足 21 根」。
 *
 * 纪律：前 30 根逐位仍是 numpy seed42_n30（既有单测 / 御用钢丝不受污染），
 * 第 31 根起由 seed=42 的 mulberry32 确定性延展（同参数同结果，可回归）。
 * count < 30 时直接截断（返回前 count 根），不补零、不谎报根数。
 * ============================================================================
 */
export function mockKlineSeries(count: number): number[] {
  const n = Math.max(1, Math.floor(Number(count) || MOCK_SEED_BARS))
  const base = mockKline()
  if (n <= base.length) return base.slice(0, n)
  const rnd = mulberry32(42)
  const out = [...base]
  // 延展段绕着末根价做 ±1.2% 的随机游走，量级与真实日波动同档，避免 30 根之后的
  // 序列陡然脱离前段（否则 days 一拉大，下游年化波动/RSI 立刻跳变，被误判成「策略变脸」）
  let px = base[base.length - 1]
  while (out.length < n) {
    px = px * (1 + (rnd() - 0.5) * 0.024)
    out.push(Math.round(px * 10000) / 10000)
  }
  return out
}

/**
 * mockVolumeSeries(count) — 同步长度的确定性成交量序列（股/手数级量纲）。
 * ============================================================================
 * 修的问题：F4「成交量」因子此前用 `mockVolumeRatio`（收盘价的 std 比 = **波动率比**）
 * 冒充量比，实测样本值 0.767，却静默占据 11% 决策权重 —— 名不副实的因子在骗人。
 * 真量比的定义是「当日/近 N 日均量 ÷ 前 M 日均量」，必须有量数据；mock 通道下先给
 * 一份确定性量序列（seed=42），让 F4 走真口径，缺量时才降级（见 volumeRatio）。
 * ============================================================================
 */
export function mockVolumeSeries(count: number): number[] {
  const n = Math.max(1, Math.floor(Number(count) || MOCK_SEED_BARS))
  const rnd = mulberry32(7)
  const out: number[] = []
  let v = 1_000_000
  for (let i = 0; i < n; i++) {
    v = Math.round(v * (0.9 + rnd() * 0.22))
    out.push(v)
  }
  return out
}