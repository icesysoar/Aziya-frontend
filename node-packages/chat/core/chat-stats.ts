import { estimateTokens } from '../../../src/core-token-estimate.ts'
/**
 * chat-stats.ts — 聊天读数的**唯一**折叠与格式化：口径定死在这一处，改口径只改这里、别改文档。
 * 折叠算法抄 dsh 三份纯投影（都是纯折叠，不从当前窗口倒推）：session-stats/projection.ts（turns/steps/llmMs/toolMs/ttft/decode）、llm/token-meter/usage-projection.ts（input/cacheRead/cacheWrite/output 四桶）、client chat/token-format.ts + message-chrome.ts。
 * 轮 = 用户发起且至少闭合过一步的回合 = 一条带用量的助手消息 = 一次 runAgentLoop（不拿 user 消息条数近似，中途接管代答与收尾续发都会让那个近似漂）。
 * 步 = 闭合的循环步 = LLM 往返次数（usage.rounds = 内核 loop.turns）；工具件数是另一个读数 toolsUsed，不进这一格。
 * tok/s = 解码速率：completion_tokens ÷（首个非空 delta → 该步定稿的墙钟，不含 prefill），没测到首 token 的步不进分母。
 * 缓存命中 = cacheRead ÷ 计费输入；OpenAI 的 prompt_tokens 已含 cached_tokens ⇒ billedInput 直接取它（uncached + cacheRead + cacheWrite == prompt_tokens）。
 * 2026-11-08 用户最终定口径：**只有一个速率、一条公式** `tokens ÷ (ms/1000)`。
 * 输入允许两种：provider 报了 output 就用真值，没报才按正文字符估算（estimateTokens），
 * 两种输入喂进同一个公式、同一个输出格。界面上只有一个 `{n} tok/s`，不标 ≈、不并列第二段；
 * 「估算 / 含 prefill」这层诚实性只写进 tooltip 与 docs，不印在主行。
 * 流式期间该格由流式增量算出的同一个比值随流更新，收口后回到整场累计值。
 * provider 没回 cache 位时缓存命中那一格不渲染，不写「0%」，也不拿 mock 的假数顶上。纯 TS、零 I/O / DOM / Vue ⇒ 浏览器与 vitest 两用。
 */

/** 参与折叠的一条消息里本模块要读的几格（窄接口：调用方不必是 ChatMessage，测试可给字面量） */
export interface StatMessage {
  role?: string
  /** 正文：只在 provider 没报 output 时用来按字符估算 token（估算口径见 lib/token-estimate） */
  content?: string
  /** 消息级用量 = 该回合各步的**折叠**（生产者：node-packages/llm-call/usage-fold.ts 经 App.vue 落进这里） */
  usage?: {
    input?: number
    output?: number
    /** 命中缓存的提示 token（OpenAI: prompt_tokens_details.cached_tokens；**包含**在 input 内） */
    cacheTokens?: number
    cacheWriteTokens?: number
    /** 思考 token：只作读数行，绝不并回输出（它本来就包含在 output 里） */
    reasoning?: number
    model?: string
    durationMs?: number
    /** 内核循环步数（= LLM 往返次数）—— 本模块「步」的来源 */
    rounds?: number
    /** 参与折叠的真请求数（rounds 缺席时的降级读数：只数到报了 usage 的步） */
    requests?: number
  }
  /** 逐轮轨迹：每条目 = 内核闭合的一步（计时读数在这里，token 读数不在这里 —— 见下方双源优先级） */
  trajectory?: Array<{
    turn?: number
    llmMs?: number
    toolMs?: number
    /** 首 token 时延（step/start → 第一个非空 delta）；切片 1b 起才有生产者 */
    ttftMs?: number
    /** provider 原样那份 usage（OpenAI 形状）；这里**只**取它的输出桶，类型留给读侧收窄 */
    usage?: unknown
    /** 这一轮跑过的工具（回退口径要扣掉它们的时长，才接近「模型解码窗口」） */
    toolCalls?: Array<{ duration?: number }>
  }>
}

/** 折叠出来的整场读数（全是**总量**；单个读数如何上屏由 buildActivityPill / buildUsagePill 决定） */
export interface ChatStats {
  /** 用户回合数（≥1 个闭合步的回合） */
  turns: number
  /** 闭合的循环步 = LLM 往返次数 */
  steps: number
  /** Σ step/start → 该步定稿（含 prefill） */
  llmMs: number
  /** Σ 工具派发 → 结果落地（按 callId 配对；并行时小于各条之和） */
  toolMs: number
  /** Σ 首 token 时延（只累加测到 ttft 的步），配 ttftSteps 求均值 */
  ttftMs: number
  ttftSteps: number
  /** Σ 解码窗口（首 token → 定稿），只累加「有 ttft 且有 completion_tokens」的步 */
  decodeMs: number
  decodeTokens: number
  /** 计费输入 = uncached + cacheRead + cacheWrite（OpenAI 形状即 Σ prompt_tokens） */
  billedInput: number
  /** 三桶里未缓存那一桶（弹层行；= billedInput − cacheRead − cacheWrite，下限 0） */
  uncachedInput: number
  cacheRead: number
  cacheWrite: number
  output: number
  /** provider 是否**报过**缓存位 —— false 时缓存命中那一格不渲染（不是 0%） */
  cacheReported: boolean
  /** 全场聚合速率（唯一那个数） */
  aggregateTps: number | null
  /** 聚合速率的来源：measured = 有逐步解码窗口；approx = 用整回合墙钟扣工具时长估算；null = 没有可用时长 */
  decodeKind: 'measured' | 'approx' | null
  /** 会话总 token（三桶提示侧 + 输出），= dsh UsagePill 的 total */
  totalTokens: number
  /** 思考 token（provider 报过才有）：**只作读数，绝不并回输出** —— 它本来就包含在 completion 里 */
  reasoning: number
}

const ZERO: ChatStats = {
  turns: 0, steps: 0, llmMs: 0, toolMs: 0,
  ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0,
  billedInput: 0, uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0,
  cacheReported: false, aggregateTps: null, decodeKind: null, totalTokens: 0, reasoning: 0,
}

/** 只接受有限非负数；其余一律 undefined（NaN / 字符串 / null 都不配进账） */
function n(v: unknown): number | undefined {
  const x = Number(v)
  return Number.isFinite(x) && x >= 0 ? x : undefined
}

/**
 * 把一场对话折成整场读数。**双源优先级**（本模块最容易写错处，先说死）：
 *  - **token 只读消息级 `usage`** —— 它已是该回合各步的折叠，再读轨迹 `usage` 就是把同一批数两次
 *    （dsh 的 usage 逐条坐在消息旁，总量只对日志折一次，没这个问题）；
 *  - **计时只读逐轮 `trajectory`** —— 消息级 `durationMs` 是「整回合」的数，拆不出慢在模型还是工具；
 *  - 轨迹缺席（旧数据、冷路径）时计时降级用 `durationMs`，并**据此把速率标成 approx**（窗口混着 prefill）。
 */
export function foldChatStats(messages: readonly StatMessage[] | null | undefined): ChatStats {
  if (!Array.isArray(messages)) return { ...ZERO }
  let turns = 0, steps = 0, llmMs = 0, toolMs = 0, ttftMs = 0, ttftSteps = 0
  let decodeMs = 0, decodeTokens = 0
  // 回退口径的累计（逐步窗口缺失时）：整回合墙钟 − 工具时长。只在与 measured **互斥**地选用，
  // 绝不把两种分母加在一起 —— 那样得出来的「平均」两边都不成立。
  let approxMs = 0, approxTokens = 0
  let billedInput = 0, cacheRead = 0, cacheWrite = 0, output = 0
  let cacheReported = false
  let reasoning = 0

  for (const m of messages) {
    // 只有助手侧的一条回复才闭合过步；user / system 不贡献（dsh 数的是 step/end，与谁无关，
    // 但我们的数据里 user 消息恒不带 usage，计进去就是拿「用户说了几句话」冒充「模型跑了多少步」）。
    if (m?.role !== 'assistant') continue
    const u = m.usage
    const traj = Array.isArray(m.trajectory) ? m.trajectory : []

    // ── token 四桶（消息级折叠，一份来源）──────────────────────────
    // **先算 token，再问步数**：dsh 那两枚 pill 各自独立隐藏 —— ActivityPill 门在步数上、
    // UsagePill 门在「有没有计费活动」上。反过来写会让一条测到 token 却没测到循环数的老消息
    // 连 token 一起被丢掉，于是那一格说「这场对话没用过 token」——那是句假话。
    const inp = n(u?.input)
    const out = n(u?.output)
    if (inp !== undefined) billedInput += inp
    if (u?.cacheTokens !== undefined && u?.cacheTokens !== null) {
      cacheReported = true
      cacheRead += n(u.cacheTokens) ?? 0
    }
    cacheWrite += n(u?.cacheWriteTokens) ?? 0
    if (out !== undefined) output += out
    reasoning += n(u?.reasoning) ?? 0

    // ── 步数与回合数 ──────────────────────────────────────────────
    // rounds（内核实测）优先；退化到 requests（只数到报过 usage 的步，会少计，但少计不等于编造）；
    // 再退化到轨迹条数；都没有 ⇒ 这一条没有任何闭合步的证据 ⇒ 计数那一格不计
    // （界面据此宁可写「轮次/步数未记录」，也不摆一个「0 轮 · 0 步」冒充测过了）。
    const stepCount = n(u?.rounds) ?? n(u?.requests) ?? (traj.length || undefined)
    if (stepCount) {
      turns += 1
      steps += stepCount
    }

    // ── 计时（步级） ──────────────────────────────────────────────
    let msgMeasuredWin = 0
    let msgLlmMs = 0
    if (traj.length) {
      for (const t of traj) {
        const l = n(t?.llmMs)
        if (l !== undefined) {
          llmMs += l
          msgLlmMs += l
        }
        const tl = n(t?.toolMs)
        if (tl !== undefined) toolMs += tl
        const ttft = n(t?.ttftMs)
        if (ttft !== undefined) {
          ttftMs += ttft
          ttftSteps += 1
        }
        // 解码窗口：dsh 只把「既记到了首 token、又报了输出 token」的步计入分母（projection.ts:156-163）。
        const su = t?.usage as { completion_tokens?: number; output_tokens?: number } | undefined
        const stepOut = n(su?.completion_tokens ?? su?.output_tokens)
        if (l !== undefined && ttft !== undefined && stepOut !== undefined) {
          const win = Math.max(0, l - ttft)
          decodeMs += win
          decodeTokens += stepOut
          msgMeasuredWin += 1
        }
      }
    } else {
      const d = n(u?.durationMs)
      if (d !== undefined) llmMs += d
      // 没有步级窗口时，整回合墙钟是唯一可得的除数 —— 它含 prefill，所以速率是**下界**，
      // 但对外不另标记号：诚实性写进 tooltip / docs（用户 2026-11-08 要求只留一个数）。
      if (d !== undefined && d > 0 && out !== undefined) {
        approxMs += d
        approxTokens += out
      }
    }
    /**
     * 逐步计时缺席时的兜底（2026-11-08 实测：落盘的 trajectory 只有 turn/reasoning/text/toolCalls，
     * 没有 llmMs/ttftMs/usage —— 那份是实时封口的展示轨迹，不是引擎计时轨迹）。
     * 不兜底的话 aggregateTps 恒为 null，主行速率整段消失。兜底口径：
     *   窗口 = 整回合墙钟（durationMs）− 该回合工具执行时长之和（并行会高估，故取 min 并下限 0）；
     *   token = provider 的输出桶；没报 output 才按正文字符估（estimateTokens，注明估算）。
     * 这是**估算**，decodeKind 标 approx 只留给 tooltip / docs，不在界面上加符号。
     */
    if (traj.length && msgMeasuredWin === 0) {
      let toolSpan = 0
      for (const t of traj) {
        for (const c of (t.toolCalls || [])) {
          const d = n((c as { duration?: number } | undefined)?.duration)
          if (d !== undefined) toolSpan += d
        }
      }
      const estOut = out ?? (typeof m.content === 'string' && m.content.trim() ? estimateTokens(m.content) : undefined)
      const wall = n(u?.durationMs) ?? (msgLlmMs > 0 ? msgLlmMs : undefined)
      if (wall !== undefined) {
        const win = Math.max(0, wall - Math.min(toolSpan, wall))
        if (win > 0 && estOut !== undefined) {
          approxMs += win
          approxTokens += estOut
        }
      }
    }
  }

  const uncachedInput = Math.max(0, billedInput - cacheRead - cacheWrite)
  const measuredTps = decodeMs > 0 ? decodeTokens / (decodeMs / 1000) : null
  const approxTps = approxMs > 0 ? approxTokens / (approxMs / 1000) : null
  // measured 优先：两种分母不混合，哪一档有真窗口就用哪一档
  const aggregateTps = measuredTps ?? approxTps
  const decodeKind: ChatStats['decodeKind'] = measuredTps !== null ? 'measured' : (approxTps !== null ? 'approx' : null)
  return {
    turns, steps, llmMs, toolMs, ttftMs, ttftSteps, decodeMs, decodeTokens,
    billedInput, uncachedInput, cacheRead, cacheWrite, output, cacheReported,
    aggregateTps, decodeKind, totalTokens: billedInput + output, reasoning,
  }
}

// ─── 格式化（dsh token-format.ts / message-chrome.ts 的端口） ──────────────────

/**
 * 紧凑 token 数：`517` / `8.2K` / `381.1K` / `81.2M`。
 * ⚠️ 与 dsh **不同**的一处，是用户裁定：他那格出自 Qoder CN，K/M 档恒留一位小数
 * （I 第二轮把「照抄那一格」锁在 live-usage ⑧ 里，牙口是双跑的）。
 * dsh 在缩放值 ≥100 时会抹掉小数（381100 → "381K"）；精确值这里也照样可得 ——
 * 明细弹层那一格走 formatExactTokens。
 */
export function formatTokens(value: number): string {
  const v = Math.max(0, Math.round(Number(value) || 0))
  if (v < 1_000) return String(v)
  const oneDecimal = (x: number): string => (Math.round(x * 10) / 10).toString()
  if (v < 1_000_000) return `${oneDecimal(v / 1_000)}K`
  return `${oneDecimal(v / 1_000_000)}M`
}

/** 精确整数 + 千分位分组（明细弹层那一格的 title：紧凑档抹掉的尾数在这里还回去） */
export function formatExactTokens(value: number): string {
  const digits = String(Math.max(0, Math.round(Number(value) || 0)))
  const groups: string[] = []
  for (let end = digits.length; end > 0; end -= 3) groups.unshift(digits.slice(Math.max(0, end - 3), end))
  return groups.join(',')
}

/**
 * 缓存命中百分比，**绝不把「部分命中」四舍五入成 100%**。
 * 100% 是一句只有真全命中才配说的话；999_999/1_000_000 在整数档会进成 100，
 * 所以这里逐级加精度，直到读数落回 100 以下为止（dsh 用二分做到这一点，
 * 这里用等价的「找最小的小数位」并显式截尾，可读性优先、判据同一条）。
 * @returns 百分比数字文本；没有提示输入时 null（不知道 ≠ 0）
 */
export function formatCacheHitPercent(cacheReadTokens: number, promptTokens: number): string | null {
  const billed = n(promptTokens) ?? 0
  const hit = n(cacheReadTokens) ?? 0
  if (billed === 0) return null
  if (hit >= billed) return '100'
  const pct = (hit / billed) * 100
  for (let dp = 0; dp <= 6; dp += 1) {
    const factor = 10 ** dp
    const rounded = Math.round(pct * factor) / factor
    if (rounded < 100) return String(rounded)
  }
  // 极端尾数（六位小数仍然进到 100）：截尾而不是进位 —— 宁可写 99.999999 也不说 100。
  const factor = 10 ** 6
  const truncated = Math.floor(pct * factor) / factor
  return String(Math.min(truncated, 99.999999))
}

/** 解码速率：10 以上取整，10 以下留一位小数（dsh message-chrome.ts:71-74 原样） */
export function formatTokensPerSecond(tps: number): string {
  const clamped = Math.max(0, Number(tps) || 0)
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10)
}

/** 紧凑时长：一分钟内 `45.2s`，一小时内 `2m42s`，之后进小时档 `17h13m`（整点不带尾数）。
 *  2026-11-13 用户裁定：dsh 原样的 `1033m12s` 这种巨数没人读 —— 过一小时换小时制。 */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Number(ms) || 0) / 1000
  if (s < 60) return `${Math.round(s * 10) / 10}s`
  const whole = Math.round(s)
  if (whole < 3600) return `${Math.floor(whole / 60)}m${whole % 60}s`
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  return m > 0 ? `${h}h${m}m` : `${h}h`
}

/** 明细弹层的一行（dt/dd 的形状由界面决定，这里只给文本） */
export interface StatRow { label: string; value: string }

/** 流式中的实时速率（由 lib/stream-rate 的滑动窗口算）；主行与整场值共用同一个输出格 */
export interface RealtimeRate { tps: number; basis: 'measured' | 'approx' }

/** ActivityPill 的两段（DSH 2.2 `StatsPills.tsx:251-294`）：计数段 + 速率段 */
export interface ActivityPillParts {
  /** `{轮} 轮 {步} 步` */
  count: string
  /** `{n} tok/s`（整场解码累计平均；没有解码窗口则没有这一段） */
  speed: string | null
}

/** UsagePill 的两段（DSH 2.2 `StatsPills.tsx:297-347`）：合并总量 + 缓存命中 */
export interface UsagePillParts {
  /** `{总量} tok`（未缓存输入 + 缓存读 + 缓存写 + 输出） */
  total: string
  /** `{pct}%`（provider 没报缓存位则没有这一段） */
  cacheHit: string | null
}

/**
 * ActivityPill：轮/步 + 速率（唯一那个数）。
 * 空态照 2.2：一步都没闭合 ⇒ 整枚不渲染（不摆「0 轮 0 步」）。
 * 速率口径 = tokens ÷ (ms/1000)：收口后是整场累计 `aggregateTps`；流式中由 StatsPills 用
 * 流式增量按同一公式算出的值随流更新，呈现上仍是同一个格子、同一个整数。
 */
export function buildActivityPill(s: ChatStats): ActivityPillParts | null {
  if (s.steps === 0) return null
  // 只有一个整数：真 usage 与估算都喂进同一个公式，呈现上不做区分（诚实性在 tooltip / docs）
  const speed = s.aggregateTps !== null && s.aggregateTps > 0
    ? `${formatTokensPerSecond(s.aggregateTps)} tok/s`
    : null
  return { count: `${s.turns} 轮 ${s.steps} 步`, speed }
}

/**
 * UsagePill：合并总量 + 缓存命中。
 * 空态照 2.2：没有计费活动（billedInput 0 且 output 0）⇒ 整枚不渲染；
 * provider 没报缓存位 ⇒ 缓存那一段不渲染（不是「0%」）。
 */
export function buildUsagePill(s: ChatStats): UsagePillParts | null {
  if (s.billedInput === 0 && s.output === 0) return null
  const hit = s.cacheReported ? formatCacheHitPercent(s.cacheRead, s.billedInput) : null
  return {
    total: `${formatTokens(s.totalTokens)} tok`,
    cacheHit: hit === null ? null : `${hit}%`,
  }
}

/**
 * Activity 弹层的行（对齐 DSH 2.2 `StatsPills.tsx:266-291`）：
 * 模型用时 / 工具用时 / 首 token 平均（TTFT）/ 输出速度；缺席的读数不写成 0。
 * 只有一行速率，且与主行同一个 `aggregateTps`（不再有第二个实时值）。
 */
export function buildTimeRows(s: ChatStats): StatRow[] {
  const rows: StatRow[] = []
  if (s.llmMs > 0) rows.push({ label: '模型用时', value: formatDuration(s.llmMs) })
  if (s.toolMs > 0) rows.push({ label: '工具用时', value: formatDuration(s.toolMs) })
  if (s.ttftSteps > 0) rows.push({ label: '首 token 平均（TTFT）', value: formatDuration(s.ttftMs / s.ttftSteps) })
  if (s.aggregateTps !== null) rows.push({ label: '输出速度', value: `${formatTokensPerSecond(s.aggregateTps)} tok/s` })
  return rows
}

/** Usage 弹层的行（对齐 DSH 2.2 `StatsPills.tsx:325-344`：五格，cacheWrite 为 0 时不写那一行） */
export function buildUsageRows(s: ChatStats): StatRow[] {
  const rows: StatRow[] = []
  const hit = s.cacheReported ? formatCacheHitPercent(s.cacheRead, s.billedInput) : null
  if (hit !== null) rows.push({ label: '缓存命中', value: `${hit}%` })
  rows.push({ label: '未缓存输入', value: formatExactTokens(s.uncachedInput) })
  rows.push({ label: '缓存读取', value: formatExactTokens(s.cacheRead) })
  if (s.cacheWrite !== 0) rows.push({ label: '缓存写入', value: formatExactTokens(s.cacheWrite) })
  rows.push({ label: '输出', value: formatExactTokens(s.output) })
  return rows
}

/**
 * 后端还没把 `context` 报回来时（本轮失败、或后端是旧进程），上下文那一格怎么兜（）。
 * 四条口径，每条都对着旧写法的一处假读数：
 *  ① 用**同一把尺子**（lib/token-estimate：中文 1.5 字/token、其余 4），不再一律 ÷3；
 *  ② 分类按真实角色数 —— 有 system 消息才数得出系统提示词，旧版把它写死成 0；
 *  ③ 工具定义前端**拿不到** ⇒ `tools: null`，界面据此整行不显示（「没报」与「报 0」是两句话）；
 *  ④ 分母不自己造：问不到引擎的窗口就报 `limit: 0`（未知），界面据此显示「未知」——
 *     2026-11-07 用户裁定撤销 2026-10-23 那条「落 8192 兜底」：模型设置 256K 却显示 8.2K
 *     正是这个兜底数被当成真读数用。
 */
export interface ContextEstimate {
  limit: number
  used: number
  source: 'estimated'
  breakdown: { system: number; tools: number | null; messages: number }
}

export function estimateContextFromMessages(
  messages: ReadonlyArray<{ role?: string; content?: unknown }> | null | undefined,
  fallbackLimit = 0,
): ContextEstimate {
  let system = 0
  let msgTokens = 0
  for (const m of messages || []) {
    const t = estimateTokens(m && m.content == null ? '' : m.content)
    if (m && m.role === 'system') system += t
    else msgTokens += t
  }
  return { limit: fallbackLimit > 0 ? fallbackLimit : 0, used: Math.max(1, system + msgTokens), source: 'estimated', breakdown: { system, tools: null, messages: msgTokens } }
}
