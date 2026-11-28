/**
 * nodes/verify-scheduler/scheduler-engine.ts — verify.scheduler 任务类型门禁裁剪引擎纯实现
 * ============================================================================
 * 源项目 automation-rules.json 模式迁入（2026-10-02）：按任务类型裁剪门禁 ——
 *   巡检类任务不必测时延/确定性（重覆盖轻时延），开发类任务必须人工确认后才跑。
 * 三条纪律：
 *   1. 裁剪是「显式跳过 + 列名」，不是「静默放过」—— 被裁门禁标记 skipped_by_profile，
 *      报告里如实列出（宁缺不伪造，同 unmeasured_gates 口径）；
 *   2. 未知任务类型显式报错，不静默回落全量（拿错裁剪表跑 = 判决不可信）；
 *   3. hard 门禁（syntax/tool_contract/no_crash/workflow_finished）**任何 profile 都裁不掉**
 *      —— 可执行性与无崩溃是底线，裁掉它们等于免检放行（源项目 keep_gates 恒含 compliance 同理）。
 * ============================================================================
 */

export interface TaskTypeProfile {
  type: string
  label: string
  description: string
  /** 跳过的门禁 gate_id（hard 四项裁不掉，写了也无效 —— 底线门禁不可谈判） */
  skip: string[]
  /** 该类型是否必须人工确认后才跑（源项目 development 的 human_pre_phase_approval） */
  requires_human: boolean
}

/** hard 底线门禁：任何 profile 都不能裁（免检放行 = 门禁不存在） */
export const UNTRIMMABLE_GATES = ['syntax_valid', 'tool_contract', 'no_crash', 'workflow_finished']

export const BUILT_IN_PROFILES: TaskTypeProfile[] = [
  {
    type: 'audit',
    label: '巡检/审计',
    description: '定时巡检 · 重覆盖轻时延 —— 跳过 latency 与 determinism（双跑在巡检里是纯浪费）',
    skip: ['latency', 'determinism'],
    requires_human: false,
  },
  {
    type: 'smoke',
    label: '冒烟验收',
    description: '全量实测 —— 六项门禁全测，常用于交付前把关',
    skip: [],
    requires_human: false,
  },
  {
    type: 'development',
    label: '开发任务验收',
    description: '任务链结项判据 —— 六项全测，且必须人工确认后才跑（源项目 human_pre_phase_approval）',
    skip: [],
    requires_human: true,
  },
]

/** 查 profile：未知类型显式报错（不静默回落全量 —— 拿错裁剪表跑 = 判决不可信） */
export function profileFor(type: string): { profile?: TaskTypeProfile; error?: string } {
  const t = String(type || '').trim()
  if (!t) return { error: '任务类型为空（task_type 未填写）—— 要么填类型要么别挂裁剪' }
  const p = BUILT_IN_PROFILES.find((x) => x.type === t)
  if (!p) return { error: `未知任务类型「${t}」（内置: ${BUILT_IN_PROFILES.map((x) => x.type).join('/')}）` }
  return { profile: p }
}

export interface GateLike {
  gate_id?: string
  name?: string
  severity?: string
  passed?: boolean
  value?: number
  threshold?: number
  detail?: string
  skipped_by_profile?: boolean
}

export interface ProfileApplyResult {
  gates: GateLike[]
  /** 被裁掉的门禁 id（含裁不成的——hard 底线申请也会被拒并点名） */
  skipped: string[]
  /** 申请裁掉但被底线规则拒绝的（显式呈现，不静默) */
  refused: string[]
  requires_human: boolean
  profile_label: string
}

/**
 * 按 profile 裁剪门禁数组（纯函数）：被裁门禁标记 skipped_by_profile 并从判决数学中摘出。
 * hard 底线门禁的裁剪申请直接拒绝并点名 —— 报告里要看得见「有人想裁掉无崩溃门禁」这件事。
 */
export function applyProfile(gates: GateLike[], profile: TaskTypeProfile): ProfileApplyResult {
  const skipRequest = Array.isArray(profile.skip) ? profile.skip.map(String) : []
  const refused = skipRequest.filter((g) => UNTRIMMABLE_GATES.includes(g))
  const effectiveSkip = skipRequest.filter((g) => !UNTRIMMABLE_GATES.includes(g))
  const out: GateLike[] = (Array.isArray(gates) ? gates : []).map((g) => {
    const gid = String(g?.gate_id || '')
    // 显式布尔（undefined 会把「没裁」和「没说」混成一团 —— 报告消费方要的是明确的答案）
    if (effectiveSkip.includes(gid)) return { ...g, skipped_by_profile: true }
    return { ...g, skipped_by_profile: false }
  })
  // skipped 只列**实际标记**的（申请裁掉但输入里根本没这门禁的 id，不算裁了 —— 报告不虚报）
  const actuallySkipped = out.filter((g) => g.skipped_by_profile === true).map((g) => String(g.gate_id))
  return {
    gates: out,
    skipped: actuallySkipped,
    refused,
    requires_human: profile.requires_human === true,
    profile_label: profile.label,
  }
}

/** 构造 verify.scheduler 执行器（纯函数入口；依赖零注入） */
export function makeSchedulerExecutor() {
  return async function verifySchedulerExecutor(
    inputs: Record<string, unknown> = {},
    wv: Record<string, unknown> = {},
    ctx: Record<string, unknown> = {},
  ) {
    const taskType = String((inputs && inputs['task_type']) ?? (wv ? wv['task_type'] : '') ?? '')
    const gatesRaw = (inputs && inputs['gates']) ?? (wv ? wv['gates'] : undefined)
    let gates: GateLike[] = []
    if (gatesRaw !== undefined && gatesRaw !== null && gatesRaw !== '') {
      if (Array.isArray(gatesRaw)) gates = gatesRaw as GateLike[]
      else if (typeof gatesRaw === 'string') {
        try {
          const parsed = JSON.parse(gatesRaw)
          if (Array.isArray(parsed)) gates = parsed as GateLike[]
          else gates = []
        } catch { gates = [] }
      }
    }
    const found = profileFor(taskType)
    if (found.error) {
      // 未知类型显式失败（§11）：不静默回落全量，也不伪造空裁剪
      return {
        GATES: { error: found.error, gates: [] },
        SKIPPED: { error: found.error, skipped: [] },
        REQUIRES_HUMAN: true,
      }
    }
    const r = applyProfile(gates, found.profile as TaskTypeProfile)
    if (typeof ctx.log === 'function') {
      (ctx.log as (m: string) => void)(`[verify.scheduler] ${found.profile?.type}: 裁 ${r.skipped.length} 项（拒裁 ${r.refused.length} 项底线）`)
    }
    return {
      GATES: { profile: found.profile?.type, profile_label: r.profile_label, gates: r.gates, refused: r.refused },
      SKIPPED: { skipped: r.skipped, refused: r.refused },
      REQUIRES_HUMAN: r.requires_human,
    }
  }
}
