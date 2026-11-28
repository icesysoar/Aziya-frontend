/**
 * personality-state-core.ts — 人格漂移态的纯内核（，EvoX B-7）
 * ============================================================================
 * EvoX 参照物：`personality_state.json` 的 rigor/creativity/risk_tolerance 三浮点 +
 * `generation = runs_observed` —— 「Agent 特性是随运行漂移的状态，不是写死的配置」。
 * 本仓裁定（2026-10-25，对着本仓真实信号定的，不是照抄 EvoX 内部规则）：
 *   · 三轴 [0,1]，缺省全 0.5（中性）；漂移步长随 generation 衰减（年轻漂得动、老而弥坚）；
 *   · **completed**（群聊成功应答，goal=1）：rigor ↑、creativity ↓半步 —— 成功路径的重复
 *     会强化严谨、磨损新颖性，这正是「同一助手聊久了会变」的机制化；
 *   · **failed**（仅 graph_error：她的图/工具这轮真的出错）：rigor ↓、creativity ↑、
 *     risk_tolerance ↓半步 —— 出错逼出新路子，同时行事更收缩；
 *   · **环境噪声不动**：model_error（模型 429/不可达）与弃权（pass）不是人格信号 ——
 *     她没真的跑成，不能让严谨度替基础设施背锅（与经验库「只入有事发生的」同一条裁定）。
 * 纯函数零 I/O：落盘在 personality-store（loadOrSeed + persist 复用 memory-state-store），
 * 投影渲染也在这（context / server 拼段共读一份文本，不各写一份）。
 */

export interface PersonalityState {
  /** 严谨度：做法被验证后上升；出错下降 */
  rigor: number
  /** 创造性：重复成功磨损它；失败逼出新路子 */
  creativity: number
  /** 风险容忍：成功不动它；行为出错后收缩 */
  risk_tolerance: number
  /** 观察代数 = 成功应答轮数（runs_observed；环境失败与弃权不计） */
  generation: number
  /** 最近一次漂移时刻（ISO；播种态空串） */
  updatedAt: string
}

/** 三轴起点：全中性 0.5（没有任何证据时不预设性格倾向） */
export function defaultPersonalityState(): PersonalityState {
  return { rigor: 0.5, creativity: 0.5, risk_tolerance: 0.5, generation: 0, updatedAt: '' }
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const finite01 = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : NaN)

/**
 * 坏档逐字段归一（同 evolution-state-core 的口径：盘上=真相源，但坏档不崩 ——
 * 单字段坏只归那一个，不整档丢弃重播 —— 别人手改过三轴里的一个数，另两个不该被洗掉）。
 */
export function normalizePersonalityState(raw: unknown): PersonalityState {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = defaultPersonalityState()
  const axis = (v: unknown, fallback: number): number => {
    const n = finite01(v)
    return Number.isNaN(n) ? fallback : n
  }
  const gen = Number(r.generation)
  return {
    rigor: axis(r.rigor, d.rigor),
    creativity: axis(r.creativity, d.creativity),
    risk_tolerance: axis(r.risk_tolerance, d.risk_tolerance),
    generation: Number.isFinite(gen) && gen >= 0 ? Math.floor(gen) : 0,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  }
}

/** 漂移输入：verdict 与经验库 verdict 同词表；failed 必须已由调用方排除环境噪声 */
export interface PersonalityDriftOutcome {
  verdict: 'completed' | 'failed'
}

/** 基础步长：2%，随 generation 软衰减（÷(1+n/50)），封底 0.2% —— 漂移永不为零但越老越稳 */
export function driftStep(generation: number): number {
  return Math.max(0.002, 0.02 / (1 + Math.max(0, generation) / 50))
}

/** 按结果微调三轴（纯函数；now 缺省取当前时刻，测试注入） */
export function applyPersonalityDrift(
  state: PersonalityState,
  outcome: PersonalityDriftOutcome,
  opt: { now?: () => number } = {},
): PersonalityState {
  const cur = normalizePersonalityState(state)
  const step = driftStep(cur.generation)
  const at = new Date(opt.now ? opt.now() : Date.now()).toISOString()
  if (outcome.verdict === 'completed') {
    return {
      ...cur,
      rigor: clamp01(cur.rigor + step),
      creativity: clamp01(cur.creativity - step / 2),
      risk_tolerance: cur.risk_tolerance,
      generation: cur.generation + 1,
      updatedAt: at,
    }
  }
  // failed：rigor 掉、creativity 涨、risk 收缩半步 —— 出错逼出新路子、行事更谨慎
  return {
    ...cur,
    rigor: clamp01(cur.rigor - step),
    creativity: clamp01(cur.creativity + step),
    risk_tolerance: clamp01(cur.risk_tolerance - step / 2),
    generation: cur.generation,
    updatedAt: at,
  }
}

/** 三轴读数一句话（助手列表 / prompt 投影 / 日志共读这一份渲染；吃 Partial —— normalize 逐字段归一补缺） */
export function personalityLine(state: Partial<PersonalityState> | null | undefined): string {
  const s = normalizePersonalityState(state)
  return `严谨 ${s.rigor.toFixed(2)} · 创造 ${s.creativity.toFixed(2)} · 冒险 ${s.risk_tolerance.toFixed(2)}（累计 ${s.generation} 轮成功应答观察）`
}

/**
 * prompt 投影段（server 侧 persona 拼接用；群聊 context 链接入后同读这一份）。
 * 措辞裁定：这不是新增指令，是自我认知读数 —— 防止模型把倾向读数当成新的任务约束。
 */
export function buildPersonalityDriftSection(state: Partial<PersonalityState> | null | undefined): string {
  if (!state) return ''
  const s = normalizePersonalityState(state)
  if (s.generation <= 0) return '' // 没有任何观察 = 还没有「漂移」这回事，不投静态噪声
  return `\n## 性格漂移（随应答结果自动演化，非静态人设）\n你当前的行为倾向读数：${personalityLine(s)}。\n这不是新增指令 —— 它是你过去应答沉淀出的当前倾向；发言时让它自然影响你的措辞与决策比重即可。`
}
