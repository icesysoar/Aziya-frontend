/**
 * prompt-budget.ts — 装配后系统提示词的体量闸与降级顺序（判据只在这一处）
 * ============================================================================
 * 为什么要有这一格：本地引擎（llama.cpp / Ollama）超窗时是**从头部裁**
 * （成因见 system-prompt.ts 技能段落点那条注释与用户 2026-10 的实测）。没有这一格，
 * 超窗时先掉的是「我是谁」，最后掉的才是本轮指令 —— 闸把这件事从运气改成顺序。
 *
 * 单位是 UTF-8 字节，不是 token：token 估算的唯一实现住在 `src/mock/llm-runtime.ts`
 * 的 `estTokens`（Node 侧），本模块会被打进浏览器包，不跨那条边界（客户端→Node 违规边）。
 * 历史消息的裁剪（裁最老那一条）也是另一维，判据在同文件的 `trimToWindow`，此处不重复。
 */

/** 段落身份。名单之外不许出现新键（编译器兜着）。 */
export type PromptPartKey =
  | 'identity'
  | 'briefing'
  | 'personality'
  | 'userProfile'
  | 'userMemory'
  | 'rules'
  | 'dispatchPeers'
  | 'gene'
  | 'capsule'
  | 'memory'
  | 'pins'
  | 'skills'
  | 'mood'
  | 'beginDialogs'
  | 'toolManual'
  | 'fileReference'
  | 'applyPatch'
  | 'present'
  | 'team'
  | 'env'
  | 'guidelines'
  | 'style'
  | 'userPrompt'
  | 'checkpoint'
  | 'time'
  | 'todo'
  | 'goal'

export interface PromptPart {
  key: PromptPartKey
  text: string
}

export interface PromptBudgetReport {
  /** 装配完成的正文（段间空行分隔；已按预算丢过段） */
  text: string
  /** text 的 UTF-8 字节数（含分隔符，与预算同单位） */
  bytes: number
  budgetBytes: number
  /** 各段字节（只列真进了正文的那几段，按装配序） */
  byKey: Array<{ key: PromptPartKey; bytes: number }>
  /** 被丢掉的段，按丢的先后 */
  dropped: Array<{ key: PromptPartKey; bytes: number }>
  /** 可丢段全丢完仍然超 = true（这时正文原样交付，不偷偷截人句子） */
  stillOver: boolean
}

/**
 * 降级顺序：经验/参考类在前（丢了下一轮检索还会命中），
 * 不可重建的在后（检查点=压掉的历史、画像=用户是谁）。
 * **不写进这一串的任何键都受保护** —— 身份、本轮指令、工具与风格准则永不丢。
 * 'rules'（2026-11-01 Trae 吸收）：用户手写的硬约束，不可重建 —— 排在经验类之后、
 * 画像之前（丢了 AI 行为漂移但不至于不认识用户；画像比它更贴身份）。
 */
export const PROMPT_DEGRADE_ORDER: PromptPartKey[] = [
  'capsule',
  'gene',
  'beginDialogs',
  'mood',
  'skills',
  'dispatchPeers',
  'userMemory',
  'memory',
  'pins',
  'checkpoint',
  'rules',
  'userProfile',
]

/**
 * 预算线 = 32 KB。这一档是**拿本机读数定的**，不是抄的：
 * 2026-10-22 `node src/scripts/prompt-budget-audit.ts` 量到每个助理每轮装配 15.2–16.4 KB
 * （最重的一格是用户记忆 7.3 KB，它的自身上限是 20 条 × 400 字 ≈ 24 KB）。
 * 取「当前量的两倍」= 今天一刀不丢，但任何一格开始野蛮生长时当场出声，而不是等超窗从头部被裁。
 * ⚠ 已知欠账：预算该随模型上下文窗口走（窗口读数住 `mock/llm-runtime.ts` 的 `resolveContextLimit`，
 * Node 侧），要接它得先把 limit 灌进装配口 —— 那要动在途的 execution-engine，本卡不碰。
 */
export const SYSTEM_PROMPT_BUDGET_BYTES = 32 * 1024

/**
 * 本地小窗口的三档真实窗口（token）。预算按**真实窗口**取档，不拿一个猜的数去裁历史：
 * 8k 档 → 6144 字节系统预算、16k → 12288、32k → 24576（≈ 窗口的 3/4，留给工具 schema 与历史）。
 * 超过 32k 的窗口沿用旧公式（不做行为变化）；拿不到真实窗口（0）⇒ 返回 undefined（调用方用缺省闸）。
 */
const PROMPT_WINDOW_TIERS = [8192, 16384, 32768] as const

/** 真窗口落在哪一档（0/非法 = 0，表示「读不到」，不是「8k」） */
function promptWindowTier(contextTokens: number): number {
  const n = Number(contextTokens)
  if (!Number.isFinite(n) || n <= 0) return 0
  for (const tier of PROMPT_WINDOW_TIERS) {
    if (n <= tier) return tier
  }
  return PROMPT_WINDOW_TIERS[PROMPT_WINDOW_TIERS.length - 1]
}

/**
 * 系统提示词预算（UTF-8 字节）。低档按真实窗口取 3/4；超过 32k 的窗口沿用旧公式
 * `min(cap, tokens * 0.75)`，保证云端 128k 窗口与改造前逐字同一读数（零行为变化）。
 */
export function promptBudgetBytesFor(contextTokens: number, capBytes: number = SYSTEM_PROMPT_BUDGET_BYTES): number | undefined {
  const n = Number(contextTokens)
  if (!Number.isFinite(n) || n <= 0) return undefined
  const tier = promptWindowTier(n)
  if (n <= PROMPT_WINDOW_TIERS[PROMPT_WINDOW_TIERS.length - 1]) {
    return Math.max(2048, Math.min(capBytes, Math.floor(tier * 0.75)))
  }
  return Math.max(2048, Math.min(capBytes, Math.floor(n * 0.75)))
}

/** 段落之间的分隔（单聊两处装配口用它；群聊那条历史用单换行，见 assembleBudgetedPrompt 的 sep） */
const SEP = '\n\n'
const encoder = new TextEncoder()

/**
 * 上下文检查点段的标题。字面量只许在这一处出现 —— 已有锁数它的命中数，
 * 多一处就是有人又开始自拼那一段（旧形状：装配完之后在调用方追加）。
 */
export const CHECKPOINT_TITLE = '# 上下文检查点（压缩后的历史对话摘要）'

/** 压缩产物 → 检查点段正文（空/纯空白 = 不产生段落） */
export function buildCheckpointSection(summary: unknown): string {
  const t = String(summary ?? '').trim()
  return t ? `${CHECKPOINT_TITLE}\n${t}` : ''
}

function utf8Bytes(s: string): number {
  return s.length ? encoder.encode(s).length : 0
}

function totalBytes(kept: PromptPart[], sepBytes: number): number {
  if (!kept.length) return 0
  return kept.reduce((n, p) => n + utf8Bytes(p.text), 0) + sepBytes * (kept.length - 1)
}

/**
 * 装配 + 预算闸。三条装配口（单聊有工具、单聊无工具、群聊人格）共读这一处。
 * 空串/纯空白的段不进正文（与旧装配一致：不产生空标题 = 零行为变化）。
 * 超预算时按 PROMPT_DEGRADE_ORDER 逐段丢，丢到装得下为止；永不部分截断正文。
 * `sep` 只改分隔符本身（群聊那条口历史用单换行，不改它 —— 已有锁逐字断言那段文本）。
 */
export function assembleBudgetedPrompt(
  parts: PromptPart[],
  opts: { budgetBytes?: number; sep?: string } = {},
): PromptBudgetReport {
  const raw = Number(opts.budgetBytes)
  const budgetBytes = Number.isFinite(raw) && raw >= 0 ? raw : SYSTEM_PROMPT_BUDGET_BYTES
  const sep = typeof opts.sep === 'string' ? opts.sep : SEP
  const kept0 = (Array.isArray(parts) ? parts : []).filter((p) => p && String(p.text || '').trim().length > 0)
  let kept = kept0
  const dropped: Array<{ key: PromptPartKey; bytes: number }> = []

  while (totalBytes(kept, utf8Bytes(sep)) > budgetBytes) {
    const next = PROMPT_DEGRADE_ORDER.find((k) => kept.some((p) => p.key === k))
    if (!next) break
    const victim = kept.find((p) => p.key === next)!
    kept = kept.filter((p) => p !== victim)
    dropped.push({ key: victim.key, bytes: utf8Bytes(victim.text) })
  }

  const text = kept.map((p) => p.text).join(sep)
  const bytes = utf8Bytes(text)
  return {
    text,
    bytes,
    budgetBytes,
    byKey: kept.map((p) => ({ key: p.key, bytes: utf8Bytes(p.text) })),
    dropped,
    stillOver: bytes > budgetBytes,
  }
}

/** 一行读数（两个调用点共用同一份措辞，免得两处漂） */
export function formatBudgetReport(r: PromptBudgetReport, label = '系统提示词'): string {
  const kb = (n: number) => `${(n / 1024).toFixed(1)}KB`
  const drop = r.dropped.length ? ` 降级=丢${r.dropped.map((d) => `${d.key}(${kb(d.bytes)})`).join('+')}` : ''
  return `[上下文预算] ${label} ${kb(r.bytes)}/${kb(r.budgetBytes)}${drop}${r.stillOver ? ' 仍超(受保护段不可丢)' : ''}`
}
