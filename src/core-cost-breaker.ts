/**
 * cost-breaker.ts — 配额/限流熔断登记表（第4件的判据本体，案例用一晚上烧穿余额换来的那条）
 * ============================================================================
 * 提示词不是熔断：把「见余额报错就停手」写进说明书，模型照样在下一个定时器到期时去打上游。
 * 这一格把三件事改成机器状态 —— 谁报的（按 上游+模型 分档，一档没钱不该冻全机）、
 * 什么时候可以再试一次（半开只放一次探针）、探针又失败就加倍冷静期。
 * 状态是**进程内**的：浏览器宿主与 mock Node 各持一份，各自守自己那侧的派发（不共享，
 * 因为共享要靠一条端点，而那条端点的读写会造出第二份真相）。
 */

/** 熔断后首次允许试探的间隔；再失败按 2 倍递增，封顶 FOUR_HOURS_MS */
export const COST_COOLDOWN_MS = 15 * 60_000
const COST_COOLDOWN_MAX_MS = 4 * 60 * 60_000
/** 连续限流几条才算熔断（单条 429 是别人也在打字，不是钱没了）
 * ⚠ 计量单位是「调用方看见的那一次失败」：上游重试住在 llm-upstream-retry（408/429/5xx，
 * 最多 5 次），所以这里的一条 429 后面已经是五次真出站了 —— 阈值不能再往下调，
 * 往下就等于拿重试之后的一次可见失败当"一次请求"。 */
export const RATE_STREAK_LIMIT = 3
/** 402 Payment Required —— 上游把钱的事直接写在状态码上 */
const QUOTA_STATUS = 402

const QUOTA_MARKERS = [
  'insufficient balance',
  'insufficient_quota',
  'account_quota',
  'payment required',
  'quota exceeded',
  'exceeded your current quota',
  'balance',
  '余额不足',
  '额度不足',
  '欠费',
]

export type BreakerReason = 'quota' | 'rate'

export interface BreakerEntry {
  key: string
  reason: BreakerReason
  /** 首次熔断时刻（ms） */
  trippedAt: number
  /** 当前冷静期长度（探针再失败会翻倍） */
  cooldownMs: number
  /** 探针是否已经放出去了（半开只放一次，不能一整轮全放） */
  probing: boolean
  /** 累计被拒的派发次数（读数用，不参与判定） */
  denied: number
}

export interface FailureSignal {
  provider?: string
  model?: string
  status?: number
  text?: string
  now?: number
}

const registry = new Map<string, BreakerEntry>()
/** 连续限流计数（与熔断分开存：成功一次就清零，熔断解除后不该带着旧账） */
const rateStreak = new Map<string, number>()

/** 分档键：上游 + 模型。空值归一成 'default'，绝不归成 ''（那会把所有档并成一档）。 */
export function breakerKey(provider?: string, model?: string): string {
  const p = String(provider || '').trim().toLowerCase() || 'default'
  const m = String(model || '').trim().toLowerCase() || 'default'
  return `${p}|${m}`
}

/** 一次失败值不值得熔断。5xx/超时不在这里管（那是故障，不是钱）。 */
export function classifyFailure(sig: { status?: number; text?: string }): BreakerReason | null {
  const status = Number(sig.status)
  if (status === QUOTA_STATUS) return 'quota'
  const text = String(sig.text || '').toLowerCase()
  if (text && QUOTA_MARKERS.some((k) => text.includes(k))) return 'quota'
  if (status === 429) return 'rate'
  return null
}

/**
 * 记一次失败。返回这一笔之后该档的状态（没熔断也返回 null，调用方不必分支）。
 * quota 一律**当场**熔断，不等计数 —— 案例那晚是 04:19 报错、烧到 12:15 才归档。
 */
export function observeFailure(sig: FailureSignal): BreakerEntry | null {
  const key = breakerKey(sig.provider, sig.model)
  const now = Number(sig.now) || Date.now()
  const kind = classifyFailure(sig)
  if (!kind) {
    // 故障类失败不该把半开的探针永久挂在路上：探针失败就收回，等下一个冷静期
    const e = registry.get(key)
    if (e) e.probing = false
    return e || null
  }
  if (kind === 'quota') {
    const prev = registry.get(key)
    const next: BreakerEntry = {
      key,
      reason: 'quota',
      trippedAt: now,
      cooldownMs: prev ? Math.min(COST_COOLDOWN_MAX_MS, prev.cooldownMs * 2) : COST_COOLDOWN_MS,
      probing: false,
      denied: prev?.denied || 0,
    }
    registry.set(key, next)
    rateStreak.delete(key)
    return next
  }
  const streak = (rateStreak.get(key) || 0) + 1
  rateStreak.set(key, streak)
  if (streak < RATE_STREAK_LIMIT) return registry.get(key) || null
  const prev = registry.get(key)
  const next: BreakerEntry = {
    key,
    reason: 'rate',
    trippedAt: now,
    cooldownMs: prev ? Math.min(COST_COOLDOWN_MAX_MS, prev.cooldownMs * 2) : COST_COOLDOWN_MS,
    probing: false,
    denied: prev?.denied || 0,
  }
  registry.set(key, next)
  rateStreak.delete(key)
  return next
}

/** 一次成功清整档账（包括限流计数）：钱回来了就该照常干活，不留残余惩罚 */
export function observeSuccess(sig: { provider?: string; model?: string }): void {
  const key = breakerKey(sig.provider, sig.model)
  registry.delete(key)
  rateStreak.delete(key)
}

export type DispatchVerdict = { allowed: true } | { allowed: false; key: string; reason: BreakerReason; retryAtMs: number }

/**
 * 派发前问一句。熔断中 ⇒ 拒；冷静期已过 ⇒ 放**一次**探针，其余同档请求仍拒。
 * 这里只判定，不抛 —— 抛不抛、怎么跟用户说，是调用点的事（各处文案不同）。
 */
export function guardDispatch(sig: { provider?: string; model?: string; now?: number }): DispatchVerdict {
  const key = breakerKey(sig.provider, sig.model)
  const e = registry.get(key)
  if (!e) return { allowed: true }
  const now = Number(sig.now) || Date.now()
  if (now - e.trippedAt >= e.cooldownMs) {
    if (!e.probing) {
      e.probing = true
      return { allowed: true }
    }
    e.denied++
    return { allowed: false, key, reason: e.reason, retryAtMs: e.trippedAt + e.cooldownMs }
  }
  e.denied++
  return { allowed: false, key, reason: e.reason, retryAtMs: e.trippedAt + e.cooldownMs }
}

/** 拒派时给人的一句话（点名是谁家的哪个模型、为什么、什么时候可以再试） */
export function deniedText(v: Extract<DispatchVerdict, { allowed: false }>): string {
  const mins = Math.max(1, Math.round((v.retryAtMs - Date.now()) / 60_000))
  const why = v.reason === 'quota' ? '上游报额度/余额（402 类）' : `连续 ${RATE_STREAK_LIMIT} 次限流（429）`
  return `成本熔断中：${v.key} —— ${why}。已停止向它派发请求，约 ${mins} 分钟后自动放一次试探；` +
    '充值/额度恢复后可立刻解除（调用 resetBreaker，或在设置里点「解除熔断」）。'
}

/** 读数：当前熔断了哪几档（周报与屏上那格都读这一份，不另算第二遍） */
export function snapshotBreakers(now = Date.now()): Array<BreakerEntry & { cooldownLeftMs: number }> {
  return [...registry.values()].map((e) => ({ ...e, cooldownLeftMs: Math.max(0, e.trippedAt + e.cooldownMs - now) }))
}

/** 解除：传 key 解一档、不传解全部。返回真解掉的档数（0 = 本来就没熔断，别说成"已解除"） */
export function resetBreaker(key?: string): number {
  if (key) {
    const had = registry.delete(key) || rateStreak.delete(key)
    return had ? 1 : 0
  }
  const n = registry.size + rateStreak.size
  registry.clear()
  rateStreak.clear()
  return n
}
