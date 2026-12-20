/**
 * stock-account-store.ts — 炒股「操作层」可变账户运行时 store（P0①）
 * ============================================================================
 * 背景：st-* 全链此前是**只读展示**——STOCK_SEED.account 是 immutable const，所有
 * Board/executor 只读它、无人能改，于是「下单/买卖/账本」无从谈起（用户 2026-09-30：
 * 「现在这些里面全部都是显示用的，用户怎么操作？操作相关的好像没有看到」）。
 *
 * 本模块把账户抽成**可变运行时 store**：初始为 STOCK_SEED.account 的深拷贝
 * （未交易时数值与 seed 逐位一致 → 既有展示回归锁/快照不破坏），之后由「只允许 action
 * 节点写」的 executeTrade 改写持仓与现金，并逐笔记录委托历史（委托状态机
 * 待成 → 已成/部分/已撤）。monitor 等只读方经 getAccount() 读**现值**而非静态 const，
 * 于是「成交后持仓/市值/可用资金即时回流刷新」（P1⑥ 反馈回环的存储侧承担）。
 *
 * 多包共享真例（R8：≥2 包共用才有资格住 workflow-engine/）：
 *   st-monitor(buildMonitorPayload)/st-decision/st-trade/st-orders/st-risk 都消费。
 * 单测可直接调 resetAccountStore() 归零，宿主零网络。
 * ============================================================================
 */
import { STOCK_SEED, type StockSeedAccount, type SeedPosition } from './stock-seed.ts'
export type OrderSide = 'BUY' | 'SELL'
/** 委托状态机（P1④）：创建=待成，成交足额=已成，部分成交=部分，撤单/不可成交=已撤 */
export type OrderState = '待成' | '已成' | '部分' | '已撤'

export interface StockOrder {
  id: number
  time: string
  side: OrderSide
  code: string
  name: string
  /** 委托（申请）股数，floor 到一手 100 股 */
  shares: number
  price: number
  amount: number
  state: OrderState
  /** 实际成交股数（部分 < shares） */
  filledShares: number
  reason: string
}

export interface ExecuteTradeInput {
  side: OrderSide
  code: string
  name?: string
  shares: number
  price: number
}

export interface TradeResult {
  ok: boolean
  order: StockOrder
  account: StockSeedAccount
  reason?: string
}

let account: StockSeedAccount | null = null
let orders: StockOrder[] = []
let seq = 0

/** 深拷贝 seed 账户（避免任何写入污染 immutable STOCK_SEED.account，保证回归锁恒定） */
function cloneSeedAccount(): StockSeedAccount {
  const src = STOCK_SEED.account
  return {
    ...src,
    positions: src.positions.map((p) => ({ ...p })),
    rebalance_advice: src.rebalance_advice.map((a) => ({ ...a })),
  }
}

function ensureInit(): StockSeedAccount {
  if (!account) account = cloneSeedAccount()
  return account
}

/** 读当前账户现值（只读方唯一入口）；未交易即 seed 原值。 */
export function getAccount(): StockSeedAccount {
  return ensureInit()
}

/** 委托历史（P1④），倒序最新在前。 */
export function listOrders(): StockOrder[] {
  ensureInit()
  return [...orders].reverse()
}

function now(): string {
  const d = new Date()
  const p = (n: number, l = 2) => String(n).padStart(l, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** 交易后重算账户聚合：持仓市值 / 总资产 / 持仓数（当天盈亏为行情引入，不在此改写）。 */
function recomputeAccount(): void {
  const acct = ensureInit()
  acct.total_pos_value = round2(acct.positions.reduce((a, p) => a + p.shares * p.last_price, 0))
  acct.total_assets = round2(acct.avail_balance + acct.total_pos_value)
  acct.pos_count = acct.positions.length
}

function upsertBuyPosition(code: string, name: string, shares: number, price: number): void {
  const acct = ensureInit()
  const hit = acct.positions.find((p) => p.code === code)
  if (hit) {
    const merged = hit.shares + shares
    hit.cost = round2((hit.cost * hit.shares + shares * price) / merged)
    hit.shares = merged
    hit.last_price = price
    hit.profit_loss = round2(price - hit.cost) * merged
    hit.day_change = hit.day_change || 0
  } else {
    acct.positions.push({
      code, name: name || code, shares, cost: round2(price), last_price: price,
      profit_loss: 0, day_change: 0,
    } as SeedPosition)
  }
}

/**
 * 执行一笔交易（action 节点 / Board 行动按钮唯一写入口）：
 * BUY → 校验现金后按一手补齐，消化持仓并扣可用资金；
 * SELL → 校验持仓后按一手补齐，减持仓（清仓即删）并回收资金、落累计盈亏。
 * 每笔落一条「委托」，状态机现场走到终态（已成/部分/已撤），reason 说明原因。
 * 现金/持仓不足优先触顶（部分成交）而非直接失败，尽量贴近实盘撮合语义。
 */
export function executeTrade(input: ExecuteTradeInput): TradeResult {
  const acct = ensureInit()
  const sharesReq = Math.max(0, Math.floor(Number(input.shares) || 0))
  const price = Number(input.price)
  const code = String(input.code || '').trim()

  const mk = (partial: { shares: number; amount?: number; filledShares?: number; state?: OrderState; reason?: string }): StockOrder => {
    seq += 1
    return {
      id: seq,
      time: now(),
      side: input.side,
      code,
      name: String(input.name || '') || code,
      shares: partial.shares,
      price,
      amount: round2(partial.amount ?? partial.shares * price),
      state: partial.state ?? '待成',
      filledShares: partial.filledShares ?? 0,
      reason: partial.reason || '',
    }
  }

  const failOrder = (reason: string): TradeResult => {
    const order = mk({ shares: sharesReq, reason, state: '已撤' })
    orders.push(order)
    return { ok: false, order, account: acct, reason }
  }

  if (!code || !(input.side === 'BUY' || input.side === 'SELL')) {
    return failOrder('参数非法（side 须为 BUY/SELL，code 非空）')
  }
  if (sharesReq <= 0 || !Number.isFinite(price) || price <= 0) {
    return failOrder('股数/价格非法')
  }

  if (input.side === 'BUY') {
    // 现金不足 → 按可用现金回拨到一手
    let shares = sharesReq
    const maxByCash = Math.floor(acct.avail_balance / price / 100) * 100
    if (shares > maxByCash) shares = maxByCash
    if (shares <= 0) return failOrder('可用现金不足（`可用资金 ' + Math.round(acct.avail_balance) + '`）')
    const amount = round2(shares * price)
    const reason = shares < sharesReq ? `现金不足，仅成交 ${shares} 股（需求 ${sharesReq}）` : '成交'
    upsertBuyPosition(code, String(input.name || '') || code, shares, price)
    acct.avail_balance = round2(acct.avail_balance - amount)
    recomputeAccount()
    const order = mk({ shares, amount, state: shares < sharesReq ? '部分' : '已成', filledShares: shares, reason })
    orders.push(order)
    return { ok: true, order, account: acct }
  }

  // SELL
  const pos = acct.positions.find((p) => p.code === code)
  if (!pos || pos.shares <= 0) return failOrder('无持仓可卖')
  const shares = Math.min(sharesReq, pos.shares)
  if (shares <= 0) return failOrder(`${code} 无持仓可卖`)
  const amount = round2(shares * price)
  const reason = shares < sharesReq ? `持仓不足，仅成交 ${shares} 股（需求 ${sharesReq}，持有 ${pos.shares}）` : '成交'
  // 落累计盈亏
  acct.total_profit = round2(acct.total_profit + (price - pos.cost) * shares)
  pos.shares -= shares
  pos.last_price = price
  pos.profit_loss = round2(round2(price - pos.cost) * pos.shares)
  if (pos.shares <= 0) acct.positions = acct.positions.filter((p) => p.code !== code)
  acct.avail_balance = round2(acct.avail_balance + amount)
  recomputeAccount()
  const order = mk({ shares, amount, state: shares < sharesReq ? '部分' : '已成', filledShares: shares, reason })
  orders.push(order)
  return { ok: true, order, account: acct }
}

/** 撤掉一笔待成/部分委托（状态机→已撤）。无待成委托返回 null。 */
export function cancelOrder(id: number): StockOrder | null {
  const o = orders.find((x) => x.id === id)
  if (!o || o.state === '已成' || o.state === '已撤') return null
  o.state = '已撤'
  o.reason = o.reason ? `${o.reason}；用户撤单` : '用户撤单'
  return o
}

/** 测试归零：清账户/委托回到 seed 原值。 */
export function resetAccountStore(): void {
  account = null
  orders = []
  seq = 0
}