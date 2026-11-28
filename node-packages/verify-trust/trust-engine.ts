// @ts-nocheck
/**
 * nodes/verify-trust/trust-engine.ts — verify.trust 信任评分引擎纯实现 (MS-11 A7)
 * ============================================================================
 * 源项目 trust-engine 机制迁入（trust-scores.json 模型 + 连胜跳过/失败重置）：
 *   - 每检查点（断言组/质检器）维护连胜 streak 与连败 failStreak；
 *   - 连胜 ≥ skip_threshold → 该检查点自动跳过（降日志记录，不重跑）；
 *   - 连败 ≥ lock_threshold → 锁定强制人工介入（locked）；
 *   - 独立置信度 0-100 = 派生值非自评：基线 100 - Σ(违规扣分)（penalty 可配）。
 * 纪律：锁定/跳过状态显式返回（skipped/locked），不静默；置信度是派生值非自评。
 * ============================================================================
 */

export interface TrustCheckpointState {
  streak: number
  failStreak: number
  locked: boolean
  /** 累计扣分（置信度派生依据） */
  penalty: number
  lastVerdict?: 'PASS' | 'FAIL' | 'SKIP'
  lastAt?: string
}

export interface TrustState {
  checkpoints: Record<string, TrustCheckpointState>
  /** 最近一轮是否触发跳过（供报告/看板展示） */
  lastSkipped: string[]
  config: TrustConfig
}

export interface TrustConfig {
  /** 连胜 ≥ 该值 → 自动跳过（源项目 5） */
  skip_threshold: number
  /** 连败 ≥ 该值 → 锁定强制人工（源项目 3） */
  lock_threshold: number
  /** 每次失败扣分（置信度基线 100 派生） */
  penalty_per_fail: number
  /** 跳过不减分（保持高分检查点的分数稳定性） */
  skip_keeps_score?: boolean
}

export const DEFAULT_TRUST_CONFIG: TrustConfig = {
  skip_threshold: 5,
  lock_threshold: 3,
  penalty_per_fail: 10,
  skip_keeps_score: true,
}

/**
 * 门禁裁决的可读标识：GateVerdict 端口实际传的是对象（{kind, verdict, gates...}），
 * 历史数据/前端通道也可能直传字符串。旧实现一律 String(x).toUpperCase() →
 * 对象变成 '[OBJECT OBJECT]'，永远不等于 'PASS'（2026-11-07 wf-verify-chain 实跑证实的判定 bug）。
 */
function gateVerdictText(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw === 'string') return raw.trim().toUpperCase()
  if (typeof raw === 'object') {
    const v = (raw as Record<string, unknown>)['verdict']
    if (typeof v === 'string') return v.trim().toUpperCase()
    if (typeof v === 'boolean') return v ? 'PASS' : 'FAIL'
  }
  return ''
}

export function createEmptyTrustState(): TrustState {
  return { checkpoints: {}, lastSkipped: [], config: { ...DEFAULT_TRUST_CONFIG } }
}

/** 纯逻辑：单检查点一轮求值 → 返回更新后状态 + 本轮判定（pass/fail/skip/locked） */
export function evaluateCheckpoint(
  state: TrustCheckpointState | undefined,
  passed: boolean,
  config: TrustConfig = DEFAULT_TRUST_CONFIG,
): { next: TrustCheckpointState; verdict: 'PASS' | 'FAIL' | 'SKIP' | 'LOCKED'; score: number } {
  const cur: TrustCheckpointState = state || { streak: 0, failStreak: 0, locked: false, penalty: 0 }
  const skipThreshold = Math.max(1, Number(config.skip_threshold) || 5)
  const lockThreshold = Math.max(1, Number(config.lock_threshold) || 3)
  const penalty = Math.max(0, Number(config.penalty_per_fail) || 10)

  // 已锁定：强制人工（不再自动执行判定）
  if (cur.locked) {
    return { next: cur, verdict: 'LOCKED', score: Math.max(0, 100 - cur.penalty) }
  }
  // 连胜达标：自动跳过（降日志记录；连续通过不重跑）
  if (passed && cur.streak >= skipThreshold) {
    const next: TrustCheckpointState = {
      ...cur,
      lastVerdict: 'SKIP',
      lastAt: new Date().toISOString(),
      // 跳过不清连胜（持续通过持续跳过）；累计分稳定
    }
    return { next, verdict: 'SKIP', score: Math.max(0, 100 - next.penalty) }
  }

  let next: TrustCheckpointState
  if (passed) {
    next = {
      ...cur,
      streak: cur.streak + 1,
      failStreak: 0,
      lastVerdict: 'PASS',
      lastAt: new Date().toISOString(),
    }
  } else {
    next = {
      ...cur,
      streak: 0,
      failStreak: cur.failStreak + 1,
      penalty: cur.penalty + penalty,
      locked: cur.failStreak + 1 >= lockThreshold,
      lastVerdict: 'FAIL',
      lastAt: new Date().toISOString(),
    }
  }
  return { next, verdict: next.locked ? 'LOCKED' : passed ? 'PASS' : 'FAIL', score: Math.max(0, 100 - next.penalty) }
}

/** 纯逻辑：对多个检查点批量求值（断言组/质检器并行；返回更新后全量状态） */
export function evaluateAll(
  state: TrustState,
  results: Array<{ id: string; passed: boolean }>,
): TrustState {
  const nextCp: Record<string, TrustCheckpointState> = { ...state.checkpoints }
  const skipped: string[] = []
  for (const r of results) {
    const cur = nextCp[r.id]
    const { next, verdict } = evaluateCheckpoint(cur, r.passed, state.config)
    nextCp[r.id] = next
    if (verdict === 'SKIP') skipped.push(r.id)
  }
  return { ...state, checkpoints: nextCp, lastSkipped: skipped }
}

/** 派生置信度（0-100；基线 100 - 累计扣分；非自评） */
export function confidenceOf(state: TrustCheckpointState | undefined): number {
  const cur = state || { penalty: 0 }
  return Math.max(0, Math.min(100, 100 - (cur.penalty || 0)))
}

/** 聚合置信度（多检查点加权平均，权重=1） */
export function aggregateConfidence(state: TrustState): number {
  const cps = Object.values(state.checkpoints)
  if (!cps.length) return 100
  const sum = cps.reduce((s, c) => s + confidenceOf(c), 0)
  return Math.round(sum / cps.length)
}

/** 构造 verify.trust 执行器（纯函数入口；状态持久化由调用方/Board 承担） */
export function makeTrustExecutor() {
  return async function verifyTrustExecutor(
    inputs: Record<string, unknown> = {},
    wv: Record<string, unknown> = {},
    ctx: Record<string, unknown> = {},
  ) {
    // 输入：证据列表（{id, passed}）或单证据（对象或 JSON 字符串）；widget: config
    const rawEvidence = inputs && inputs['evidence'] !== undefined ? inputs['evidence'] : undefined
    let evList: unknown = rawEvidence
    if (typeof rawEvidence === 'string') {
      try { evList = JSON.parse(rawEvidence) } catch { evList = undefined }
    }
    let results: Array<{ id: string; passed: boolean }> = []
    if (Array.isArray(evList)) {
      results = (evList as Array<Record<string, unknown>>).map((e) => ({
        id: String(e.id || 'cp'),
        passed: e.passed === true || String(e.status || e.verdict || '').toUpperCase() === 'PASS',
      }))
    } else if (evList && typeof evList === 'object') {
      const o = evList as Record<string, unknown>
      if (Array.isArray(o['items'])) results = (o['items'] as Array<Record<string, unknown>>).map((e) => ({ id: String(e.id || 'cp'), passed: e.passed === true }))
      else results = [{ id: String(o.id || 'cp'), passed: o.passed === true }]
    }
    // 门禁结论（GateVerdict）作为独立检查点并入（gate → trust 挂链；PASS 视为通过）
    const gateVerdict = gateVerdictText((inputs && inputs['gate_verdict']) ?? (wv && wv['gate_verdict']))
    if (gateVerdict) {
      results = [...results, { id: 'verify.gate', passed: gateVerdict === 'PASS' }]
    }
    // （2026-11-02）空证据 fail-closed：results 为空（evidence 未接线/不可解析且无 gate_verdict）
    // 时，aggregateConfidence 对空检查点表返回 100 → PASSED=true —— 一条证据都没有却宣布
    // 「置信 100 通过」。与 verify.report 对空证据判 WARN 同口径：空表不构成通过判定，
    // 显式 SKIP + passed:false，不伪装（docs/verify-chain.md §11）。
    if (!results.length) {
      const msg = '[verify.trust] 无输入证据（evidence 未接线/不可解析）—— 空表不构成通过判定，按 SKIP 处理'
      if (typeof ctx.log === 'function') (ctx.log as (m: string) => void)(msg)
      const trust = {
        kind: 'verify.trust.score' as const,
        source: 'verify.trust',
        passed: false,
        verdict: 'SKIP' as const,
        confidence: 0,
        skipped: [] as string[],
        locked: [] as string[],
        checkpoints: {},
        state_json: JSON.stringify({ checkpoints: {}, lastSkipped: [] }),
        note: msg,
      }
      return { TRUST: trust, PASSED: false }
    }

    const config: TrustConfig = {
      skip_threshold: Number((wv && wv.skip_threshold) || DEFAULT_TRUST_CONFIG.skip_threshold),
      lock_threshold: Number((wv && wv.lock_threshold) || DEFAULT_TRUST_CONFIG.lock_threshold),
      penalty_per_fail: Number((wv && wv.penalty_per_fail) || DEFAULT_TRUST_CONFIG.penalty_per_fail),
    }
    const stateStr = String((wv && wv.state) || '{}')
    let base: TrustState
    try {
      const parsed = JSON.parse(stateStr) as Partial<TrustState>
      base = {
        checkpoints: (parsed && parsed.checkpoints) || {},
        lastSkipped: (parsed && parsed.lastSkipped) || [],
        config,
      }
    } catch {
      base = { checkpoints: {}, lastSkipped: [], config }
    }

    const updated = evaluateAll(base, results)
    const confidence = aggregateConfidence(updated)

    if (typeof ctx.log === 'function') {
      ;(ctx.log as (m: string) => void)(
        `[verify.trust] 检查点 ${results.length} 组 → 置信 ${confidence}（跳过 ${updated.lastSkipped.length} / 锁定 ${Object.values(updated.checkpoints).filter((c) => c.locked).length}）`,
      )
    }
    if (updated.lastSkipped.length && typeof ctx.log === 'function') {
      ;(ctx.log as (m: string) => void)(`[verify.trust] 连胜达标自动跳过: ${updated.lastSkipped.join(', ')}（降日志记录）`)
    }

    const passThreshold = Number((wv && wv.pass_threshold) || 70)
    const passedFinal = confidence >= passThreshold
    const trust = {
      kind: 'verify.trust.score' as const,
      source: 'verify.trust',
      passed: passedFinal,
      verdict: passedFinal ? 'PASS' : confidence >= 50 ? 'WARN' : 'FAIL',
      confidence,
      skipped: updated.lastSkipped,
      // 旧实现用「过滤后索引」去取未过滤 keys → 只要锁的不是第一个检查点，名单就报错人（2026-11-07 修）
      locked: Object.entries(updated.checkpoints).filter(([, c]) => c && c.locked).map(([id]) => id),
      checkpoints: updated.checkpoints,
      state_json: JSON.stringify(updated),
    }
    return { TRUST: trust, PASSED: passedFinal }
  }
}
