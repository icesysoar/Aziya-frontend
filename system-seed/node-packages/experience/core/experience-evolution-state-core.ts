/**
 * evolution-state-core.ts — 自进化环循环状态机的纯内核（）。
 * 对应 .aziya/memory-state/evolution-state.json（单文档：状态不是流水）；落盘与定时器在 mock/evolution-state，
 * 本文件零 I/O、浏览器宿主安全。
 * 字段：enabled/intervalMs/maxIntervalMs/dynamicInterval · consecutiveEmptyCycles（退避 ×2^n 封顶）·
 * passInFlight（重入记 lastSkippedAt 回 busy）· lastRunAt/lastSuccessfulRunAt/lastError/lastResult（错误≠空转）·
 * counters（cycles/discovered/revised/adopted/routed）。刻意不造 EvoX 有而本仓无据的六格。
 * 四态迁移纯函数：成功有产出 / 成功空转 / 失败 / 跳过。
 */
const EVOLUTION_STATE_SCHEMA_VERSION = 1

/** 周期基础间隔（10 分钟）：与 固定 interval 同值 —— 状态机是替换，不是改行为 */
export const DEFAULT_EVOLUTION_INTERVAL_MS = 10 * 60 * 1000
/** 退避上限（1 小时）：空转越多越慢，封顶后不再变慢 */
export const DEFAULT_EVOLUTION_MAX_INTERVAL_MS = 60 * 60 * 1000
/** 配置区间（API 白名单校验用；面板不开放编辑，测试 / 工具面仍需有界） */
const MIN_EVOLUTION_INTERVAL_MS = 1000
const MAX_EVOLUTION_INTERVAL_MS = 24 * 60 * 60 * 1000

export type EvolutionTrigger = 'timer' | 'manual'

/** 上轮结果（每轮执行后覆盖；失败轮 produced/revised 诚实为 0） */
export interface EvolutionLastResult {
  produced: number
  revised: number
  records: number
  candidates: number
  trigger: EvolutionTrigger
}

/** 累计计数（自本状态文档创建起；不做跨文档回填 —— 不编历史） */
export interface EvolutionCounters {
  cycles: number
  discovered: number
  revised: number
  adopted: number
  routed: number
}

export interface EvolutionState {
  schemaVersion: number
  enabled: boolean
  intervalMs: number
  maxIntervalMs: number
  dynamicInterval: boolean
  consecutiveEmptyCycles: number
  passInFlight: boolean
  lastRunAt: string | null
  lastSuccessfulRunAt: string | null
  lastSkippedAt: string | null
  /** 失败原文（≤300 字）；成功轮清空 */
  lastError: string
  lastResult: EvolutionLastResult | null
  counters: EvolutionCounters
}

/** 读口快照：持久字段 + 两个读时算的派生值（不落盘，防与状态双真相源） */
export interface EvolutionSnapshot extends EvolutionState {
  /** min(intervalMs * 2^空转, maxIntervalMs)；dynamicInterval=false 时恒 = intervalMs */
  effectiveIntervalMs: number
  /** 估算：lastRunAt + effectiveIntervalMs（从未跑过 = null；手动触发会重排，故是估算不是承诺） */
  nextRunAt: string | null
}

export interface EvolutionConfigPatch {
  enabled?: boolean
  intervalMs?: number
  maxIntervalMs?: number
  dynamicInterval?: boolean
}

/** 出厂态：启用 + 10 分钟 + 退避封顶 1 小时（替换 的恒定 10 分钟扫，默认行为不变） */
export function defaultEvolutionState(): EvolutionState {
  return {
    schemaVersion: EVOLUTION_STATE_SCHEMA_VERSION,
    enabled: true,
    intervalMs: DEFAULT_EVOLUTION_INTERVAL_MS,
    maxIntervalMs: DEFAULT_EVOLUTION_MAX_INTERVAL_MS,
    dynamicInterval: true,
    consecutiveEmptyCycles: 0,
    passInFlight: false,
    lastRunAt: null,
    lastSuccessfulRunAt: null,
    lastSkippedAt: null,
    lastError: '',
    lastResult: null,
    counters: { cycles: 0, discovered: 0, revised: 0, adopted: 0, routed: 0 },
  }
}

function intIn(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  const i = Math.round(n)
  return i >= min && i <= max ? i : fallback
}

function plainInt(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
}

function isoOrNull(v: unknown): string | null {
  const s = String(v ?? '').trim()
  return s && Number.isFinite(Date.parse(s)) ? s : null
}

/**
 * 文档 → 合规状态（坏字段逐项回落默认，文档可手改 / 可跨版本）：
 * passInFlight 一律归 false —— 进程边界即真相边界，重启后没有「进行中」的轮。
 */
export function normalizeEvolutionState(raw: unknown): EvolutionState {
  const d = defaultEvolutionState()
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const intervalMs = intIn(r.intervalMs, d.intervalMs, MIN_EVOLUTION_INTERVAL_MS, MAX_EVOLUTION_INTERVAL_MS)
  const maxIntervalMs = intIn(r.maxIntervalMs, d.maxIntervalMs, MIN_EVOLUTION_INTERVAL_MS, MAX_EVOLUTION_INTERVAL_MS)
  const c = (r.counters && typeof r.counters === 'object' ? r.counters : {}) as Record<string, unknown>
  const lr = r.lastResult && typeof r.lastResult === 'object' ? (r.lastResult as Record<string, unknown>) : null
  const trigger = lr && (lr.trigger === 'timer' || lr.trigger === 'manual') ? (lr.trigger as EvolutionTrigger) : null
  return {
    schemaVersion: EVOLUTION_STATE_SCHEMA_VERSION,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    intervalMs,
    maxIntervalMs: Math.max(intervalMs, maxIntervalMs), // 上限低于基础间隔 = 倒挂，归一不留倒挂
    dynamicInterval: typeof r.dynamicInterval === 'boolean' ? r.dynamicInterval : d.dynamicInterval,
    consecutiveEmptyCycles: plainInt(r.consecutiveEmptyCycles),
    passInFlight: false,
    lastRunAt: isoOrNull(r.lastRunAt),
    lastSuccessfulRunAt: isoOrNull(r.lastSuccessfulRunAt),
    lastSkippedAt: isoOrNull(r.lastSkippedAt),
    lastError: String(r.lastError ?? '').slice(0, 300),
    lastResult:
      lr && trigger
        ? {
            produced: plainInt(lr.produced),
            revised: plainInt(lr.revised),
            records: plainInt(lr.records),
            candidates: plainInt(lr.candidates),
            trigger,
          }
        : null,
    counters: {
      cycles: plainInt(c.cycles),
      discovered: plainInt(c.discovered),
      revised: plainInt(c.revised),
      adopted: plainInt(c.adopted),
      routed: plainInt(c.routed),
    },
  }
}

/** 退避后的有效间隔：关掉动态退避 = 恒为基础间隔；开启 = intervalMs * 2^空转（封顶 maxIntervalMs） */
export function effectiveIntervalMs(state: EvolutionState): number {
  const n = Math.min(Math.max(0, Math.round(Number(state.consecutiveEmptyCycles) || 0)), 30)
  const base = intIn(state.intervalMs, DEFAULT_EVOLUTION_INTERVAL_MS, MIN_EVOLUTION_INTERVAL_MS, MAX_EVOLUTION_INTERVAL_MS)
  if (state.dynamicInterval === false) return base
  const cap = Math.max(base, intIn(state.maxIntervalMs, DEFAULT_EVOLUTION_MAX_INTERVAL_MS, MIN_EVOLUTION_INTERVAL_MS, MAX_EVOLUTION_INTERVAL_MS))
  return Math.min(base * 2 ** n, cap)
}

/** 下次运行估算（读时算；从未跑过 → null） */
function nextRunAtOf(state: EvolutionState): string | null {
  const at = state.lastRunAt ? Date.parse(state.lastRunAt) : NaN
  if (!Number.isFinite(at)) return null
  return new Date(at + effectiveIntervalMs(state)).toISOString()
}

/** 读口快照（深拷持久字段 + 派生两个读数 —— 外部改不动内核状态） */
export function snapshotOf(state: EvolutionState): EvolutionSnapshot {
  return {
    ...state,
    lastResult: state.lastResult ? { ...state.lastResult } : null,
    counters: { ...state.counters },
    effectiveIntervalMs: effectiveIntervalMs(state),
    nextRunAt: nextRunAtOf(state),
  }
}

const CONFIG_KEYS = ['enabled', 'intervalMs', 'maxIntervalMs', 'dynamicInterval'] as const

/**
 * 配置白名单校验：未知键拒收；区间 [1s, 24h]；改后上限不得低于基础间隔；空补丁拒收。
 * 面板只开放 enabled 一个开关，间隔两档留给测试 / 工具面（口径：先固定 10m、退避上限 1h）。
 */
export function validateEvolutionConfig(
  raw: unknown,
  current: EvolutionState,
): { ok: true; patch: EvolutionConfigPatch } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '配置体必须是对象' }
  const r = raw as Record<string, unknown>
  const unknown = Object.keys(r).filter((k) => !(CONFIG_KEYS as readonly string[]).includes(k))
  if (unknown.length) return { ok: false, error: `未知配置键：${unknown.join(' / ')}（白名单：${CONFIG_KEYS.join(' / ')}）` }
  const patch: EvolutionConfigPatch = {}
  if ('enabled' in r) {
    if (typeof r.enabled !== 'boolean') return { ok: false, error: 'enabled 必须是布尔值' }
    patch.enabled = r.enabled
  }
  for (const k of ['intervalMs', 'maxIntervalMs'] as const) {
    if (!(k in r)) continue
    const n = Number(r[k])
    if (!Number.isInteger(n) || n < MIN_EVOLUTION_INTERVAL_MS || n > MAX_EVOLUTION_INTERVAL_MS) {
      return { ok: false, error: `${k} 必须是 ${MIN_EVOLUTION_INTERVAL_MS}~${MAX_EVOLUTION_INTERVAL_MS} 之间的整数毫秒` }
    }
    patch[k] = n
  }
  if ('dynamicInterval' in r) {
    if (typeof r.dynamicInterval !== 'boolean') return { ok: false, error: 'dynamicInterval 必须是布尔值' }
    patch.dynamicInterval = r.dynamicInterval
  }
  if (!Object.keys(patch).length) {
    return { ok: false, error: '未提供任何可改配置（enabled / intervalMs / maxIntervalMs / dynamicInterval）' }
  }
  const nextInterval = patch.intervalMs ?? current.intervalMs
  const nextMax = patch.maxIntervalMs ?? current.maxIntervalMs
  if (nextMax < nextInterval) return { ok: false, error: `maxIntervalMs(${nextMax}) 不得低于 intervalMs(${nextInterval})` }
  return { ok: true, patch }
}

/** 应用已校验的补丁（返回新对象；重排定时器的决定归宿主） */
export function applyEvolutionConfig(state: EvolutionState, patch: EvolutionConfigPatch): EvolutionState {
  return {
    ...state,
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.intervalMs === undefined ? {} : { intervalMs: patch.intervalMs }),
    ...(patch.maxIntervalMs === undefined ? {} : { maxIntervalMs: patch.maxIntervalMs }),
    ...(patch.dynamicInterval === undefined ? {} : { dynamicInterval: patch.dynamicInterval }),
  }
}

export type EvolutionCycleOutcome =
  | { kind: 'success'; produced: number; revised: number; records: number; candidates: number }
  | { kind: 'failure'; error: string; records: number; candidates: number }

/**
 * 一轮执行后的状态迁移：
 *   成功有产出 → 空转清零 + 累计 discovered/revised；成功空转 → 空转 +1（喂下一次退避）；
 *   失败 → lastError 原文落档、空转计数**不动**（错误 ≠ 空转：「没东西可炼」和「炼失败了」是两件事），
 *   但宿主同样照当前退避重排（finally 统一重排，不在迁移里分叉）。
 */
export function applyCycleOutcome(
  state: EvolutionState,
  opts: { trigger: EvolutionTrigger; at: string; outcome: EvolutionCycleOutcome },
): EvolutionState {
  const { trigger, at, outcome } = opts
  const counters: EvolutionCounters = { ...state.counters, cycles: state.counters.cycles + 1 }
  if (outcome.kind === 'success') {
    const empty = outcome.produced + outcome.revised === 0
    return {
      ...state,
      lastRunAt: at,
      lastSuccessfulRunAt: at,
      lastError: '',
      lastResult: {
        produced: outcome.produced,
        revised: outcome.revised,
        records: outcome.records,
        candidates: outcome.candidates,
        trigger,
      },
      consecutiveEmptyCycles: empty ? state.consecutiveEmptyCycles + 1 : 0,
      counters: {
        ...counters,
        discovered: counters.discovered + outcome.produced,
        revised: counters.revised + outcome.revised,
      },
    }
  }
  return {
    ...state,
    lastRunAt: at,
    lastError: String(outcome.error || '提炼失败').slice(0, 300),
    lastResult: { produced: 0, revised: 0, records: outcome.records, candidates: outcome.candidates, trigger },
    counters,
  }
}

/** 跳过态：上一轮还在跑时又被触发（定时与手动撞车）—— 记时刻，其余一律不动 */
export function applyEvolutionSkip(state: EvolutionState, at: string): EvolutionState {
  return { ...state, lastSkippedAt: at }
}

/** 累计计数口（采纳 / 胶囊复用；n ≤ 0 原样返回 —— 零事件不落盘） */
export function bumpEvolutionCounter(state: EvolutionState, key: 'adopted' | 'routed', n: number): EvolutionState {
  const k = Math.max(0, Math.round(Number(n) || 0))
  if (!k) return state
  return { ...state, counters: { ...state.counters, [key]: state.counters[key] + k } }
}
/* ─── M4/：停滞检测（plateau）─────────────────────────────────────────
   环在跑、也没失败，但系统不再变化 —— 与 的空转计数（退避轴）和 90 天滞老
   （年龄轴）是另一根轴：这里量的是「产出与使用」的凝固。
   信号白名单 = 唯一判据来源：白名单外的信号一律不参与判定（防临时加信号悄悄改语义）。
   EvoX 原单 13 条住在装机二进制里、数据面拿不到；本仓白名单按可观测数据面推导，
   恰为 13 条逐条命名 —— 内容是本仓推导，不是 EvoX 的逐字节复刻。 */

export const PLATEAU_EVENT_WINDOW = 10
export const PLATEAU_STREAK = 5
export const PLATEAU_REPEAT = 3
/** 账本类信号的最少样本：没量到 ≠ 停滞（老事件无账本不得让这些信号点火） */
export const PLATEAU_LEDGER_MIN = 5

export const PLATEAU_SIGNALS = [
  'adopt_zero',
  'routed_zero',
  'genes_never_run',
  'effectiveness_null',
  'failure_streak',
  'confidence_flat',
  'same_signal_repeat',
  'kinds_uniform',
  'provenance_single',
  'cost_unmeasured',
  'selected_zero',
  'validation_never',
  'recall_uniform',
] as const

export type PlateauSignal = (typeof PLATEAU_SIGNALS)[number]

/** 检测输入（读口从四库现算；纯函数零 I/O，锁可注入假输入） */
export interface PlateauEventView {
  outcome: 'success' | 'failure'
  /** consolidate 的 feedback_envelope.mean_confidence（缺 = 非提炼轮） */
  mean_confidence?: number
  /** consolidate 的 feedback_envelope.failure_kinds（缺 = 非提炼轮） */
  failure_kinds?: string[]
  /** M4/准入账本（老事件缺 = 未量到，账本类信号对它闭嘴） */
  admission?: {
    recall_id?: string
    kind?: string
    provenance?: string
    cost?: { tokens?: number; ms?: number }
    selected?: number
    validation_status?: string
  }
}

export interface PlateauInput {
  candidatesTotal: number
  adoptedEvents: number
  capsuleCount: number
  capsuleRoutedMax: number
  geneRunCountMax: number
  capsuleEffectivenessKnown: boolean
  recentEvents: PlateauEventView[]
}

export interface PlateauVerdict {
  plateau: boolean
  signals: PlateauSignal[]
}

const sameSet = (a: string[], b: string[]): boolean =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

/** 停滞判定：13 条白名单信号逐条算，命中 ≥2 才判 plateau（单条信号太易误报，不成“停滞”）。 */
export function detectPlateau(input: PlateauInput): PlateauVerdict {
  const fired = new Set<PlateauSignal>()
  const events = Array.isArray(input.recentEvents) ? input.recentEvents.slice(-PLATEAU_EVENT_WINDOW) : []
  const ledgered = events.filter((e) => e.admission)

  // 1-4：产出与使用轴
  if (input.candidatesTotal > 0 && input.adoptedEvents === 0) fired.add('adopt_zero')
  if (input.capsuleCount > 0 && input.capsuleRoutedMax === 0) fired.add('routed_zero')
  if (input.capsuleCount > 0 && input.geneRunCountMax === 0) fired.add('genes_never_run')
  if (input.capsuleCount > 0 && !input.capsuleEffectivenessKnown) fired.add('effectiveness_null')

  // 5-7：提炼质量轴（consolidate 视角）
  const last5 = events.slice(-PLATEAU_STREAK)
  if (last5.length >= PLATEAU_STREAK && last5.every((e) => e.outcome === 'failure')) fired.add('failure_streak')
  const confs = events.filter((e) => typeof e.mean_confidence === 'number').slice(-PLATEAU_STREAK)
  if (confs.length >= 2) {
    let flat = true
    for (let i = 1; i < confs.length; i += 1) {
      if ((confs[i].mean_confidence as number) > (confs[i - 1].mean_confidence as number)) { flat = false; break }
    }
    if (flat) fired.add('confidence_flat')
  }
  const consolidated = events.filter((e) => Array.isArray(e.failure_kinds) && e.failure_kinds.length > 0).slice(-PLATEAU_REPEAT)
  if (consolidated.length >= PLATEAU_REPEAT) {
    const first = consolidated[0].failure_kinds as string[]
    if (consolidated.every((e) => sameSet(first, e.failure_kinds as string[]))) fired.add('same_signal_repeat')
  }

  // 8-13：账本轴（须有 ≥PLATEAU_LEDGER_MIN 条带账本的事件；没量到 ≠ 停滞）
  if (ledgered.length >= PLATEAU_LEDGER_MIN) {
    const kinds = new Set(ledgered.map((e) => String(e.admission?.kind || '')))
    if (kinds.size === 1 && !kinds.has('')) fired.add('kinds_uniform')
    const provs = new Set(ledgered.map((e) => String(e.admission?.provenance || '')))
    if (provs.size === 1 && !provs.has('')) fired.add('provenance_single')
    if (ledgered.every((e) => !(typeof e.admission?.cost?.tokens === 'number' && e.admission.cost.tokens > 0))) fired.add('cost_unmeasured')
    if (ledgered.every((e) => (e.admission?.selected ?? 0) === 0)) fired.add('selected_zero')
    const vs = ledgered.map((e) => String(e.admission?.validation_status || 'not_run'))
    if (vs.every((x) => x === 'not_run')) fired.add('validation_never')
    const rids = new Set(ledgered.map((e) => String(e.admission?.recall_id || '')))
    if (rids.size === 1 && !rids.has('')) fired.add('recall_uniform')
  }

  const signals = PLATEAU_SIGNALS.filter((s) => fired.has(s))
  return { plateau: signals.length >= 2, signals }
}
