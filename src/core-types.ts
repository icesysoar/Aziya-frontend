/**
 * types.ts — 炒股行情 IO 引擎的适配器契约（，2026-10-04）
 * ============================================================================
 * 立卡理由（任务账 ）：st.prices 的 source='real' 此前只有妙想(MX)单通道
 * （src/mock/stock-market-runtime.ts），通道单一、无量数据、无缓存。本目录把「外部
 * 行情世界」收敛成适配器族：妙想 / 新浪 / westock，由 chain.ts 串成降级链 + TTL 缓存。
 *
 * 纪律（不可破，有测试锁）：
 *   · 适配器 blocker() 只做**只读本地探测**（凭据/env 开关/CLI 路径），绝不触网；
 *   · 降级只发生在真实源之间 —— mock 不在本契约的适配器列表里，类型上就无处降级
 *     （：真实通道失败显式抛，绝不静默回退 mock 冒充成功）；
 *   · 适配器内部错误一律带 `[mx]/[sina]/[westock]` 前缀如实上抛，不吞不兜。
 * ============================================================================
 */

/** 一根日K线。open/high/low 在数据源不给时允许等于 close（如妙想只查收盘+量的场景）。 */
export interface KlineBar {
  date: string // YYYY-MM-DD
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** 一次行情拉取请求（days 已由调用方钳制，适配器内再做一次防御性钳制） */
export interface KlineRequest {
  code: string
  days: number
}

/** 适配器成功产出的行情（name 可为空串，如新浪不给标的名） */
export interface AdapterKline {
  bars: KlineBar[]
  name: string
}

export type MarketAdapterId = 'mx' | 'sina' | 'westock'

/**
 * 行情源适配器。实现者约定：
 *   · blocker(env) 在「明显打不通」时返回人话原因（凭据缺失/显式关闭/CLI 不在），
 *     chain 据此跳过并记入 attempts；null = 值得一试。
 *   · fetchKline 抛错 = 该源本次失败，chain 记录后继续下一源。
 */
export interface MarketAdapter {
  readonly id: MarketAdapterId
  /** 本源单次可拉的最大交易日数（runStockKline 据此放行 days；缺省 250） */
  readonly maxDays?: number
  blocker(env: NodeJS.ProcessEnv): string | null
  fetchKline(req: KlineRequest, env: NodeJS.ProcessEnv): Promise<AdapterKline>
}

/* --- 兼容门面：历史 import 从本文件取这些协议类型，真实定义在下列来源；type-only 转发，零运行时依赖 --- */
export type {
  ConnectionConfig,
  Agent,
  AgentTakeoverView,
  Channel,
  ChannelMessage,
  ChannelSettings,
  ServerEvent,
  KbAgent,
  KbFile,
  KbSearchHit,
  KbScopeKind,
} from '../node-packages/net/core/net-ws-protocol.ts'
