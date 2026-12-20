/**
 * nodes/verify-loop/loop-engine.ts — verify.loop 自动迭代引擎纯实现
 * ============================================================================
 * 源项目 loop-state.json 模式迁入（L5 自进化环的迭代决策器，2026-10-02）：
 *   - 每轮一个分数，decision 只回答一个问题：「下一轮还跑吗？」
 *   - PASS     最后分数 ≥ goal_score（达标即停，达标优先于一切熔断）
 *   - STOP_MAX_ITER       轮数用尽（含首轮的总轮数上限）
 *   - STOP_STAGNATION     连续 N 轮无严格改进（停滞熔断 —— 不许拿 token 死循环烧）
 *   - STOP_NO_PROGRESS    无历史/历史坏形（显式点名，不静默装跑过）
 * 纪律（docs/verify-chain.md §11）：每个 decision 的 reason 引用实数（轮数/分数/停滞数），
 * 不给「看起来在努力」的空话；迭代是重测不是自评，分数只来自实测上游。
 * ============================================================================
 */

export type LoopDecisionValue = 'PASS' | 'CONTINUE' | 'STOP_STAGNATION' | 'STOP_MAX_ITER' | 'STOP_NO_PROGRESS'

export interface LoopConfig {
  /** 总轮数上限（含首轮）；默认 3 */
  max_iterations: number
  /** 连续无严格改进的轮数达到该值即熔断；默认 2 */
  stagnation_limit: number
  /** 达标分数（≥ 即 PASS）；默认 100 */
  goal_score: number
}

export const DEFAULT_LOOP_CONFIG: LoopConfig = { max_iterations: 3, stagnation_limit: 2, goal_score: 100 }

export interface LoopDecision {
  decision: LoopDecisionValue
  /** 当前轮数（= history 长度） */
  iteration: number
  /** 最后一轮分数 */
  score: number
  /** 当前停滞计数（末尾连续未破纪录的轮数） */
  stagnation_count: number
  /** 引用实数的人话理由 */
  reason: string
}

/** 配置归一：任何坏值回落默认并如实取整 —— 迭代上限绝不Infinity（死循环封顶在配置层就锁死） */
export function normalizeConfig(raw: unknown): LoopConfig {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const max = Number(o.max_iterations)
  const stag = Number(o.stagnation_limit)
  const goal = Number(o.goal_score)
  return {
    max_iterations: Number.isFinite(max) && max >= 1 ? Math.floor(max) : DEFAULT_LOOP_CONFIG.max_iterations,
    stagnation_limit: Number.isFinite(stag) && stag >= 1 ? Math.floor(stag) : DEFAULT_LOOP_CONFIG.stagnation_limit,
    goal_score: Number.isFinite(goal) && goal >= 0 ? goal : DEFAULT_LOOP_CONFIG.goal_score,
  }
}

/** 停滞计数：末尾连续「未破前高」的轮数（严格改进才算破纪录，平分也是停滞） */
export function stagnationCount(history: number[]): number {
  let n = 0
  let best = -Infinity
  for (let i = 0; i < history.length; i++) {
    const s = history[i]
    if (i > 0 && s <= best) n++
    else if (i > 0) n = 0
    if (s > best) best = s
  }
  return n
}

/** history 归一：收数字数组或 [{score, verdict?}] 数组；坏项显式点名（返回 error 不静默丢） */
export function normalizeHistory(raw: unknown): { scores?: number[]; verdicts?: (string | undefined)[]; error?: string } {
  if (raw === undefined || raw === null || raw === '') return { error: '迭代历史为空（scores 未接线）—— 没跑过就谈不上迭代' }
  let arr: unknown = raw
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw) } catch (e) {
      return { error: `迭代历史 JSON 解析失败：${e instanceof Error ? e.message : String(e)}` }
    }
  }
  if (!Array.isArray(arr)) return { error: `迭代历史须是数组（收到的 ${Array.isArray(arr) ? '数组' : typeof arr}）` }
  const scores: number[] = []
  const verdicts: (string | undefined)[] = []
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i] as Record<string, unknown>
    const isObj = it && typeof it === 'object'
    const v = isObj ? Number(it.score) : Number(it)
    if (!Number.isFinite(v)) return { error: `第 ${i + 1} 轮分数不是数值（${JSON.stringify(arr[i])?.slice(0, 60)}）—— 迭代只认实测分数` }
    scores.push(v)
    // 三态判决：'PASS' / 'NOT_PASS'（判决在场但没过）/ undefined（纯分数历史）——
    // 把 WARN 折叠成 undefined 会让「没过」冒充「没说」，分数兜底误判达标（实测抓到的病）
    const vd = isObj && it.verdict !== undefined ? String(it.verdict).toUpperCase() : undefined
    verdicts.push(vd === undefined ? undefined : vd === 'PASS' ? 'PASS' : 'NOT_PASS')
  }
  return { scores, verdicts }
}

/** 单步迭代决策（纯函数）：给历史分数，回答「下一轮还跑吗」。
 * 达标判定优先看**判决**（verdict=PASS）再看分数（≥ goal）—— 门禁分 100 但断言挂的 WARN
 * 不是达标（2026-10-02 实测抓到的病：分数不看断言，光看分会把 WARN 当收工）。 */
export function evaluateLoopStep(historyRaw: unknown, configRaw?: unknown): LoopDecision {
  const cfg = normalizeConfig(configRaw)
  const norm = normalizeHistory(historyRaw)
  if (norm.error || !norm.scores) {
    return { decision: 'STOP_NO_PROGRESS', iteration: 0, score: 0, stagnation_count: 0, reason: norm.error || '无迭代历史' }
  }
  const scores = norm.scores
  const verdicts = norm.verdicts || []
  const last = scores[scores.length - 1]
  const lastVerdict = verdicts[verdicts.length - 1]
  const stag = stagnationCount(scores)

  // 达标优先：不管还剩几轮、是否停滞，达标就是达标。
  // 判决优先于分数：历史带 verdict 时 verdict 说了算（WARN 挂断言但门禁分 100 ≠ 达标，
  // 2026-10-02 实测抓到的病）；纯数字历史（无判决）才按分数 ≥ goal 判（向后兼容）。
  if (lastVerdict === 'PASS' || (lastVerdict === undefined && last >= cfg.goal_score)) {
    return { decision: 'PASS', iteration: scores.length, score: last, stagnation_count: stag, reason: `第 ${scores.length} 轮 ${lastVerdict === 'PASS' ? '判决 PASS' : `分数 ${last} ≥ 目标 ${cfg.goal_score}`} —— 达标收工` }
  }
  if (scores.length >= cfg.max_iterations) {
    return { decision: 'STOP_MAX_ITER', iteration: scores.length, score: last, stagnation_count: stag, reason: `轮数用尽（${scores.length}/${cfg.max_iterations}），末轮 ${last} < 目标 ${cfg.goal_score} —— 如实交卷不硬磨` }
  }
  if (stag >= cfg.stagnation_limit) {
    return { decision: 'STOP_STAGNATION', iteration: scores.length, score: last, stagnation_count: stag, reason: `连续 ${stag} 轮无改进（末轮 ${last}，历史最高 ${Math.max(...scores)}）—— 停滞熔断，该换法子不是重跑` }
  }
  return { decision: 'CONTINUE', iteration: scores.length, score: last, stagnation_count: stag, reason: `末轮 ${last} < 目标 ${cfg.goal_score}，轮数 ${scores.length}/${cfg.max_iterations}，停滞 ${stag}/${cfg.stagnation_limit} —— 允许下一轮` }
}

/** 构造 verify.loop 执行器（纯函数入口；依赖零注入） */
export function makeLoopExecutor() {
  return async function verifyLoopExecutor(
    inputs: Record<string, unknown> = {},
    wv: Record<string, unknown> = {},
    ctx: Record<string, unknown> = {},
  ) {
    const scoresRaw = (inputs && inputs['scores']) ?? (wv ? wv['scores'] : undefined)
    const configRaw = (inputs && inputs['config']) ?? (wv ? wv['config'] : undefined)
    const decision = evaluateLoopStep(scoresRaw, configRaw)
    if (typeof ctx.log === 'function') (ctx.log as (m: string) => void)(`[verify.loop] ${decision.decision}: ${decision.reason}`)
    return {
      DECISION: decision,
      CONTINUE: decision.decision === 'CONTINUE',
      STOPPED: decision.decision !== 'CONTINUE',
    }
  }
}
