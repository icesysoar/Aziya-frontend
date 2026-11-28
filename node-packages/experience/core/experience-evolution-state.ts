/**
 * evolution-state.ts — 自进化环「循环状态机」的宿主（，取代 的固定 setInterval 扫）
 * ============================================================================
 * 状态文档：`.aziya/memory-state/evolution-state.json`（单文档，盘上=真相源；
 * takeover-state 先例：loadOrSeedState 播种 + persistState 收口，坏档逐字段归一）。
 * 状态本身零 I/O、纯迁移（runtime/multi-agent/evolution-state-core.ts），本文件只管
 * 「定时 + 落盘 + 把 consolidateCandidates 的真实结果喂进迁移」。
 *
 * 调度 = setTimeout 链（固定 setInterval 表达不了可变间隔）：
 *   enabled=false → 不排；空转 → 间隔 * 2^n 封顶 maxIntervalMs；成功有产出 → 空转清零回基础间隔。
 * 一轮执行：互斥（passInFlight；撞车 → 记 lastSkippedAt 并回报 busy）
 *   → consolidateCandidates() → 四态迁移 → finally：passInFlight 落回 + 落盘 + 重排下一轮。
 * **手动触发（面板「提炼」按钮）与定时触发走同一个 runCycle** —— 两套实现迟早分叉。
 * 间隔 / 上限 / 动态退避三个字段 API 白名单可改（测试与工具面），面板只开放 enabled 一个开关。
 */
import { loadOrSeedState, persistState } from '../../memory/core/memory-state-store.ts'
import { MEMORY_STATE_ROOT } from '../../../src/core-runtime-data.ts'
import { consolidateCandidates, readGeneCandidates } from './experience-store.ts'
import { recordEvolutionEvent } from './experience-evolution-events-store.ts'
// ：内存互斥升级跨进程锁文件 —— 双开实例互踩 / 崩溃无痕，锁文件都治（见 mutation-lock.ts 头注）
import { acquireMutationLock, releaseMutationLock, recoverStaleMutationLock, defaultMutationLockDeps } from '../../../src/core-mutation-lock.ts'
import {
  applyCycleOutcome,
  applyEvolutionConfig,
  applyEvolutionSkip,
  bumpEvolutionCounter,
  defaultEvolutionState,
  effectiveIntervalMs,
  normalizeEvolutionState,
  snapshotOf,
  validateEvolutionConfig,
  type EvolutionSnapshot,
  type EvolutionTrigger,
} from './experience-evolution-state-core.ts'
import {
  buildFeedbackEnvelope,
  type GeneCandidate,
  type GeneSample,
  type Capsule,
  type CapsuleRoutingEvent,
} from './experience-core.ts'
// D3=A：滞老判据（90 天）读时吃计量、不碰 append-only 资产；hygiene 事件 + 空转告警
import { detectNeedsReview, NOOP_ALERT_CYCLES, type HygieneReport, type GeneLike } from '../../experience/core/core-staleness-core.ts'
import { readCapsules } from './experience-capsule-store.ts'
import { readGeneSamples } from './experience-gene-stats-store.ts'
import { readCapsuleRoutingEvents } from './experience-capsule-routing-store.ts'
import { readGlobalGenes } from './experience-gene-store.ts'
/** consolidate 结果的最小形状（生产实现 = experience-store.consolidateCandidates；单测可注入假件） */
export interface EvolutionConsolidateResult {
  ok: boolean
  produced: GeneCandidate[]
  revised: GeneCandidate[]
  total: number
  records: number
  error?: string
}

/** runCycle 的回报（与 consolidateCandidates 同形状 + busy 标记：路由 / 面板消费字段不变） */
export interface EvolutionCycleResult extends EvolutionConsolidateResult {
  /** 撞车跳过（上一轮还在执行）：produced 等一律空、ok=false */
  busy?: boolean
}

export interface EvolutionRunner {
  /** 读口快照（持久字段 + effectiveIntervalMs / nextRunAt 两个读时值；
   * D3=A 再补一个宿主缓存的滞老报告 lastHygiene —— 只读、不落盘，见下方 hygienePass） */
  snapshot(): EvolutionSnapshot & { lastHygiene?: HygieneReport | null }
  runCycle(trigger: EvolutionTrigger): EvolutionCycleResult
  configure(raw: unknown): { ok: boolean; error?: string; state?: EvolutionSnapshot }
  /** 采纳计数口（adopt 路由调） */
  noteAdopted(n: number): void
  /** 胶囊复用计数口（routed 上报两路调：HTTP 路由 + 群聊直写） */
  noteRouted(n: number): void
  /** 停表（测试 / 关停用；不改变盘上 enabled 配置） */
  dispose(): void
}

export function createEvolutionRunner(
  opts: {
    consolidate?: () => EvolutionConsolidateResult
    now?: () => number
    log?: (msg: string) => void
    /** ：锁文件 deps（测试/隔离注入临时目录；默认 MEMORY_STATE_ROOT 下 evolution.mutation.lock） */
    mutationLock?: import("../../../src/core-mutation-lock.ts").MutationLockDeps
  } = {},
): EvolutionRunner {
  const consolidate = opts.consolidate || consolidateCandidates
  const now = opts.now || (() => Date.now())
  const log = opts.log || ((m: string) => console.log(m))
  const lockDeps = opts.mutationLock || defaultMutationLockDeps(MEMORY_STATE_ROOT)
  // ：开机残留回收 —— 锁在且持有进程已死 = 上轮异常死亡，清掉；活着 = 另一实例在跑，不动。
  const recovered = recoverStaleMutationLock(lockDeps)
  if (recovered.removed) log('[experience] 发现上轮异常死亡的提炼锁残留，已清除')
  if (recovered.aliveHolder) log(`[experience] 另一实例正在提炼（pid ${recovered.aliveHolder.pid}），本实例照常起但跑轮会让路`)
  let state = normalizeEvolutionState(loadOrSeedState(MEMORY_STATE_ROOT, 'evolution-state', defaultEvolutionState()))
  let timer: ReturnType<typeof setTimeout> | null = null

  const persist = (): void => persistState(MEMORY_STATE_ROOT, 'evolution-state', state)

  // D3=A：滞老读数只在宿主层「读时算」（append-only 资产不写回），每轮 runCycle 顺带扫一次、缓存在 lastHygiene
  let lastHygiene: HygieneReport | null = null

  /** 一轮滞老扫描：逐源单独 try/catch 计数失败（判据在 staleness-core 纯函数，本函数只负责把原始流端出来） */
  function hygienePass(): HygieneReport {
    const readErrors: string[] = []
    let candidates: GeneCandidate[] = []
    let genes: GeneLike[] = []
    let geneSamples: GeneSample[] = []
    let capsules: Capsule[] = []
    let capsuleEvents: CapsuleRoutingEvent[] = []
    try {
      candidates = readGeneCandidates().candidates
    } catch (e) {
      readErrors.push(`readGeneCandidates: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      const g = readGlobalGenes()
      genes = g.genes
    } catch (e) {
      readErrors.push(`readGlobalGenes: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      geneSamples = readGeneSamples().samples
    } catch (e) {
      readErrors.push(`readGeneSamples: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      capsules = readCapsules().capsules
    } catch (e) {
      readErrors.push(`readCapsules: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      capsuleEvents = readCapsuleRoutingEvents().events
    } catch (e) {
      readErrors.push(`readCapsuleRoutingEvents: ${e instanceof Error ? e.message : String(e)}`)
    }
    lastHygiene = detectNeedsReview(
      { candidates, genes, geneSamples, capsules, capsuleEvents, readErrors: readErrors.length },
      { nowMs: now() },
    )
    return lastHygiene
  }

  /** 重排下一轮（先撤旧表 —— 手动轮也会走到这里，保证「最近一次执行 + 有效间隔」= 下一跳） */
  function scheduleNext(): void {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!state.enabled) return
    timer = setTimeout(() => runCycle('timer'), effectiveIntervalMs(state))
    // unref：不阻碍进程退出（与既有 proactiveSweep 同款）
    if (typeof (timer as { unref?: () => void }).unref === 'function') (timer as { unref: () => void }).unref()
  }

  function runCycle(trigger: EvolutionTrigger): EvolutionCycleResult {
    if (state.passInFlight) {
      state = applyEvolutionSkip(state, new Date(now()).toISOString())
      persist()
      return { ok: false, busy: true, produced: [], revised: [], total: 0, records: 0, error: '一轮提炼正在进行中，本次跳过' }
    }
    // ：跨进程闸 —— 锁文件被另一实例持有则同形状让路（内存闸管同进程重入，锁文件管跨进程）
    const lock = acquireMutationLock(lockDeps)
    if (!lock.ok) {
      state = applyEvolutionSkip(state, new Date(now()).toISOString())
      persist()
      return { ok: false, busy: true, produced: [], revised: [], total: 0, records: 0, error: '另一实例正在提炼（evolution.mutation.lock 在）' }
    }
    state = { ...state, passInFlight: true }
    try {
      const r = consolidate()
      const at = new Date(now()).toISOString()
      const beforeEmpty = state.consecutiveEmptyCycles
      // D3=A：本轮顺带一次滞老扫描（读时算、不碰 append-only 资产；逐源 try/catch，失败只进 report.failed 不中断本轮）
      {
        try {
          const rep = hygienePass()
          log(`[experience] 滞老扫描 ${rep.intent}`)
          // D3=A：hygiene 事件入账（type 在 evolution-events-store 的白名单里，见 experience-core）
          recordEvolutionEvent({
            at,
            type: 'hygiene',
            intent: rep.intent,
            genes_used: [],
            outcome: 'success',
            // M4/：准入账本（滞老扫描是循环的一部分，触发来源随本轮 trigger）
            admission: { kind: 'hygiene', provenance: trigger },
          })
        } catch (e) {
          log(`[experience] 滞老扫描失败（跳过）: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      if (r.ok) {
        state = applyCycleOutcome(state, {
          trigger,
          at,
          outcome: { kind: 'success', produced: r.produced.length, revised: r.revised.length, records: r.records, candidates: r.total },
        })
        if (r.produced.length || r.revised.length) {
          log(`[experience] 提炼产出 ${r.produced.length} 条新候选 / ${r.revised.length} 条追认（累计候选 ${r.total}；经验流水 ${r.records} 条；触发 ${trigger}）`)
          // ：consolidate 事件（成功有产出才记；零产出空转没有对照价值）
          recordEvolutionEvent({
            at,
            type: 'consolidate',
            intent: `提炼产出 ${r.produced.length} 新 / ${r.revised.length} 追认（${trigger}）`,
            genes_used: [],
            outcome: 'success',
            feedback_envelope: buildFeedbackEnvelope(r.produced, r.revised, r.records),
            // M4/：准入账本（入选 = 本轮参与提炼的经验流水数；验证态缺省 not_run）
            admission: { kind: 'experience', provenance: trigger, selected: r.records, validation_status: 'not_run' },
          })
        }
        // D6=A：连续 K 轮无产出即告警 —— 只在 11→12 那一步「交叉」时触发一次（避免每轮重复喊）；
        // 界面另挂常态红点（consecutiveEmptyCycles >= K），日志与红点是同一信号的两面
        if (beforeEmpty < NOOP_ALERT_CYCLES && state.consecutiveEmptyCycles >= NOOP_ALERT_CYCLES) {
          log(
            `[experience] 连续 ${state.consecutiveEmptyCycles} 轮无产出（达到 ${NOOP_ALERT_CYCLES} 轮阈值）触发空转告警 —— ` +
              '提示人工复核基因/胶囊库是否该更新或退役，界面已挂红点',
          )
        }
        return { ok: true, produced: r.produced, revised: r.revised, total: r.total, records: r.records }
      }
      state = applyCycleOutcome(state, {
        trigger,
        at,
        outcome: { kind: 'failure', error: String(r.error || '提炼失败'), records: r.records, candidates: r.total },
      })
      log(`[experience] 提炼失败：${r.error || '未知错误'}`)
      // ：consolidate 事件（失败也入账 —— 事件层是审计面，失败比成功更值得留痕）
      recordEvolutionEvent({
        at,
        type: 'consolidate',
        intent: `提炼失败（${trigger}）`,
        genes_used: [],
        outcome: 'failure',
        error: String(r.error || '提炼失败'),
        feedback_envelope: buildFeedbackEnvelope(r.produced, r.revised, r.records),
        // M4/：准入账本（失败轮同样留痕；selected 仍如实记参与数）
        admission: { kind: 'experience', provenance: trigger, selected: r.records, validation_status: 'not_run' },
      })
      return { ok: false, produced: [], revised: [], total: r.total, records: r.records, error: r.error || '提炼失败' }
    } finally {
      releaseMutationLock(lockDeps)
      state = { ...state, passInFlight: false }
      persist()
      scheduleNext()
    }
  }

  function configure(raw: unknown): { ok: boolean; error?: string; state?: EvolutionSnapshot } {
    const v = validateEvolutionConfig(raw, state)
    if (!v.ok) return { ok: false, error: v.error }
    state = applyEvolutionConfig(state, v.patch)
    persist()
    scheduleNext() // 开关 / 间隔变更立即生效
    return { ok: true, state: snapshotOf(state) }
  }

  function noteCounter(key: 'adopted' | 'routed', n: number): void {
    const next = bumpEvolutionCounter(state, key, n)
    if (next === state) return
    state = next
    persist()
  }

  scheduleNext() // 开机即排（enabled=false 则不排）；重启从盘上文档水合

  return {
    snapshot: () => ({ ...snapshotOf(state), lastHygiene }),
    runCycle,
    configure,
    noteAdopted: (n: number) => noteCounter('adopted', n),
    noteRouted: (n: number) => noteCounter('routed', n),
    dispose: () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    },
  }
}