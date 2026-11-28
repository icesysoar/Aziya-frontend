/**
 * context-compaction.ts — 上下文压缩 (Y5)
 * ============================================================================
 * 长对话会持续累积 token。压缩策略:
 *   - 保留最近 keepRecent 条消息原样 (保证对话连续性)
 *   - 更早的历史提炼为「一条 system 摘要消息」插在最前面
 *   - 摘要为**抽取式**(extractive), 不额外调用 LLM:
 *     无网络/无模型时同样可用, 且不会产生"幻觉摘要"。
 *
 * 若将来后端提供对话级 compact 接口, 可在此改为优先调用后端,
 * 前端摘要作为降级路径保留。
 * ============================================================================
 */

import type { ChatMessage } from '../../session/core/session-store.ts'
// 全仓唯一一把 token 尺子（中文 1.5 字/tok，实测校准）—— 压缩值不值必须用它量，
// 用字符量会把中文低估近一倍：摘要「看起来更短」而实际更贵，于是白压一遍还多烧一次。
import { estimateTokens } from '../../../src/core-token-estimate.ts'
export interface CompressResult {
  /** 压缩后的完整消息列表 (含摘要 + 保留的近期消息) */
  messages: ChatMessage[]
  /** 被摘要折叠掉的消息条数 */
  removed: number
  /** 生成的摘要正文 */
  summary: string
  /** 被保留的最早一条原文轮 id（防断链/恢复对账用） */
  firstKeptEntryId?: string
  /**
   * 为什么没压（`removed === 0` 时才有意义）：
   *  - `not-enough` 历史不足，没什么可折叠；
   *  - `no-shrink` 摘要不比被折叠那一段更小 —— 压了等于**白压一遍还多烧一次**
   *    （吸收 DSH `compaction-basic/src/region.ts:417-422` 的 shrink 验证：
   *     参照物拿「摘要价 vs 被阴影段路由价」比价，不划算就失败，不静默替换）。
   */
  skipped?: 'not-enough' | 'no-shrink'
  /** 两把尺的实测值：`skipped='no-shrink'` 时给人看得懂的数（token） */
  shrink?: { before: number; after: number }
  /** 真折了东西才有的那一份检查点（`removed === 0` 时不带 —— 没折就没得留档） */
  compaction?: SessionCompaction
}

/**
 * 「这次压缩值不值」的比价（吸收 DSH region.ts 的 shrink 验证）。
 * 靶子 = 被折叠那一段的原文（含角色前缀，因为它才是真进请求的形状），
 * 新价 = 摘要消息会进请求的那一份正文。相等也算不值 —— 省不下任何东西却丢了细节。
 */
function priceCompaction(older: ChatMessage[], summary: string): { before: number; after: number; worth: boolean } {
  const before = estimateTokens(older.map((m) => `${m.role}:${String(m.content || '')}`).join('\n'))
  const after = estimateTokens(`${SUMMARY_PREFIX}\n${summary}`)
  return { before, after, worth: after < before }
}

const SUMMARY_PREFIX = '【上下文摘要】'

/** 压缩后的那条分隔线：手动按钮与自动门共用同一句（只是回执，不进模型输入）。 */
export function compactionDividerMessage(
  removed: number,
  mode: 'llm' | 'extractive',
  now = Date.now(),
): ChatMessage {
  return {
    id: `compacted-${now}`,
    role: 'system',
    content: `已压缩上下文 · 折叠 ${removed} 条 · ${mode === 'llm' ? '结构化摘要' : '要点摘要（模型不可用时的兜底）'}`,
    timestamp: now,
  } as ChatMessage
}

function clip(text: string, n: number): string {
  const t = (text || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

/** 判断某条消息是否已经是上下文摘要 (避免重复压缩) */
function isSummaryMessage(m: ChatMessage): boolean {
  // 先认结构那一格（这一档检查点的 id），再认前缀 —— 前缀是**改这一格之前落在盘上的那些**
  // 摘要唯一的身份，砍掉它等于让老会话再也认不出自己的检查点。
  if (typeof (m as { checkpointId?: unknown }).checkpointId === 'string' && (m as { checkpointId?: string }).checkpointId) return true
  return m.role === 'system' && m.content.startsWith(SUMMARY_PREFIX)
}

/**
 * 2026-11-07 用户裁定：system 段钉死 —— 前导 system（人格/接管提示）与任何非摘要 system
 * 都不进折叠区，压缩前后逐字不变。判据与 agent-loop 的 bodyHead、history-fold 的
 * 「前导 system 不动」同一条；此前 compressMessages 把 messages[0] 一起塞进 older，
 * 实跑能折掉 system（.tmp/diag/compact-audit.ts 记录）。
 */
function isPinnedSystem(m: ChatMessage): boolean {
  return m.role === 'system' && !isSummaryMessage(m)
}

/**
 * 一次压缩留下的**检查点**（吸收 DSH `compaction/checkpoint.ts` 的 `compactCheckpointSource`
 * 与 region.ts 的 `replace{startSeq,endSeq}`：参照物的折叠是**阴影**不是删除 —— 原文还在耐久日志里，
 * 屏上只是不再发给模型。我们此前 `[summary, ...recent]` 一把替换 = 原文永久消失，
 * 摘要写坏了没人能回滚，也没人答得出「这次省了多少」。
 */
export interface SessionCompaction {
  compactionId: string
  createdAt: number
  /** 这一档产出的摘要消息 id（恢复时按它摘掉那一句） */
  summaryId: string
  mode: 'llm' | 'extractive'
  /** 被折掉的原文（**按原序**留着；不发模型，只留档与恢复） */
  folded: ChatMessage[]
  foldedIds: string[]
  /** 两把尺的实测值，事后说得清这一次省了多少 */
  beforeTokens: number
  afterTokens: number
  /** 被这一份摘要**并掉**的上一档摘要（它的正文进了新摘要，所以不在 folded 里；恢复时按这份重建） */
  supersedes?: { summaryId: string; content: string; createdAt: number }
  /** 已恢复过的那一次的时刻（流水不改历史：条目不删，只标） */
  restoredAt?: number
}

/** 检查点那一格挂在摘要消息上（结构与读数同源） */
export function checkpointIdOf(m: ChatMessage): string {
  return String((m as { checkpointId?: unknown }).checkpointId || '')
}

let compactionSeq = 0
function newCompactionId(now: number): string {
  compactionSeq += 1
  return `cmp-${now}-${compactionSeq}`
}

/**
 * 把一次压缩落到会话文档上：返回新的 messages 与 compactions 两份（**纯函数，不改入参**）。
 * 调用方只认这一处，别自己 splice（第二写者就是老毛病）。
 */

/**
 * 恢复最近一次压缩（LIFO）。为什么只支持最新那一档：上一档的原文已经在**再上一档**的归档里，
 * 中间那一档的摘要又被并进了当下这一份 —— 跳档恢复会造出一份没人见过的历史，宁可点名拒。
 * @returns `skipped` 说清为什么没动（不是恢复失败，是没得恢复）
 */
export function restoreCompaction(
  session: { messages: ChatMessage[]; compactions?: SessionCompaction[] },
  compactionId?: string,
): { messages: ChatMessage[]; compactions: SessionCompaction[]; restored?: SessionCompaction; skipped?: 'none' | 'not-latest' | 'already-restored' } {
  const entries = [...(session.compactions || [])]
  const openIdx = (() => {
    for (let i = entries.length - 1; i >= 0; i--) if (!entries[i].restoredAt) return i
    return -1
  })()
  if (openIdx < 0) return { messages: session.messages, compactions: entries, skipped: 'none' }
  const last = entries[openIdx]
  if (compactionId && last.compactionId !== compactionId) {
    return { messages: session.messages, compactions: entries, skipped: 'not-latest' }
  }
  const withoutSummary = session.messages.filter((m) => m.id !== last.summaryId && checkpointIdOf(m) !== last.compactionId)
  const head: ChatMessage[] = last.supersedes
    ? [{ id: last.supersedes.summaryId, role: 'system', content: last.supersedes.content, timestamp: last.supersedes.createdAt } as ChatMessage]
    : []
  entries[openIdx] = { ...last, restoredAt: last.createdAt }
  return {
    messages: [...head, ...last.folded, ...withoutSummary],
    compactions: entries,
    restored: last,
  }
}

/**
 * 抽取式摘要: 主题 + 后续提问要点 + 近期结论要点。
 * 只做截断拼接, 不编造原文没有的信息。
 */
function buildSummary(older: ChatMessage[]): string {
  const users = older.filter((m) => m.role === 'user' && m.content.trim())
  const assistants = older.filter((m) => m.role === 'assistant' && m.content.trim())

  const lines: string[] = []
  lines.push(`${SUMMARY_PREFIX} 以下为被折叠的 ${older.length} 条历史消息的要点。`)

  const topic = users.length ? clip(users[0].content, 80) : ''
  lines.push(topic ? `原始主题：${topic}` : '原始主题：（无）')

  const followUps = users
    .slice(1)
    .map((u) => clip(u.content, 60))
    .filter(Boolean)
  if (followUps.length) lines.push(`后续提问：${followUps.join(' / ')}`)

  const conclusions = assistants
    .map((a) => clip(a.content, 60))
    .filter(Boolean)
    .slice(-3)
  if (conclusions.length) lines.push(`已给出的结论：${conclusions.join(' / ')}`)

  return lines.join('\n')
}

/**
 * 造一份检查点：摘要消息（带 `checkpointId`）+ 留档条目。**两条压缩路径共用这一处**
 * （抽取式与 LLM 式各写一遍「折了什么、省了多少、上一档被并掉的那份在哪」就是第二个真相源）。
 */
function buildCompaction(inp: {
  older: ChatMessage[]
  summary: string
  price: { before: number; after: number }
  mode: 'llm' | 'extractive'
  now: number
  prevSummary: ChatMessage | null
}): { summaryMsg: ChatMessage; entry: SessionCompaction } {
  const compactionId = newCompactionId(inp.now)
  const summaryMsg: ChatMessage = {
    id: `summary-${inp.now}`,
    role: 'system',
    content: inp.mode === 'llm' ? `${SUMMARY_PREFIX}\n${inp.summary}` : inp.summary,
    timestamp: inp.now,
    checkpointId: compactionId,
  }
  const entry: SessionCompaction = {
    compactionId,
    createdAt: inp.now,
    summaryId: summaryMsg.id,
    mode: inp.mode,
    folded: inp.older,
    foldedIds: inp.older.map((m) => m.id),
    beforeTokens: inp.price.before,
    afterTokens: inp.price.after,
    ...(inp.prevSummary
      ? { supersedes: {
          summaryId: inp.prevSummary.id,
          content: String(inp.prevSummary.content || ''),
          createdAt: Number(inp.prevSummary.timestamp) || inp.now,
        } }
      : {}),
  }
  return { summaryMsg, entry }
}

/**
 * 压缩消息列表。
 * @param keepRecent 保留的最近消息条数 (默认 6)
 * @returns removed = 0 表示无需压缩 (历史不足), 调用方应据此提示
 */
export function compressMessages(messages: ChatMessage[], keepRecent = 6, opts?: { now?: number }): CompressResult {
  const now = opts?.now ?? Date.now()
  const pinned = messages.filter(isPinnedSystem)
  const source = messages.filter((m) => !isSummaryMessage(m) && !isPinnedSystem(m))
  const prevSummary = [...messages].reverse().find((m) => isSummaryMessage(m)) || null
  const recent = source.slice(-keepRecent)
  const older = source.slice(0, source.length - recent.length)

  // 历史不足以压缩: 至少需要比保留窗口多出 1 条才值得折叠
  if (older.length < 1) {
    return { messages: [...messages], removed: 0, summary: '', skipped: 'not-enough' }
  }

  const summary = buildSummary(older)
  const price = priceCompaction(older, summary)
  if (!price.worth) {
    // 抽取式摘要最容易撞这一格：它会把每条消息都摘一句，条数一少反而比原文长
    return { messages: [...messages], removed: 0, summary: '', skipped: 'no-shrink', shrink: price }
  }
  const { summaryMsg, entry } = buildCompaction({ older, summary, price, mode: 'extractive', now, prevSummary })

  return { messages: [summaryMsg, ...pinned, ...recent], removed: older.length, summary, compaction: entry }
}

// ─── platform-08-3→: LLM 结构化压缩（对齐 IcesyAgent session-compactor 机制）──────
// 机制来源（只学机制不搬代码）：
//   ① prepareCompaction 切「待摘要 older / 保留 recent」两区；
//   ② 结构化检查点 prompt（固定六段：目标/约束与偏好/进展/关键决策/下一步/关键上下文），
//      要求保留精确的文件路径、函数名、报错原文；
//   ③ 存在旧摘要 → <previous-summary> + 增量 UPDATE 规则（只加不丢，Done 归档）；
//   ④ LLM 失败 → 回落既有抽取式 buildSummary（无网/无模型同样可用）。

/** 压缩准备结果：older = 待摘要区, recent = 保留区 */
export interface CompactionPreparation {
  /** 首条原文轮——始终保留（防断链的锚点），压缩时不被折叠进摘要 */
  first: ChatMessage
  /** 被保留的最早一条原文轮 id（防断链/恢复对账用） */
  firstKeptEntryId: string
  older: ChatMessage[]
  recent: ChatMessage[]
  /** 会话里已有的上一份摘要正文（无则 null）——存在即走增量更新 prompt */
  previousSummary: string | null
  /** 同上一条的那**一整条消息**：检查点要记「这一份并掉了谁的原文」，只留正文就说不清恢复时该重建哪一句 */
  previousSummaryMessage: ChatMessage | null
}

/** 抽取式摘要消息的前缀（isSummaryMessage 依赖此常量识别） */
export function summaryPrefix(): string {
  return SUMMARY_PREFIX
}

/**
 * 切分「待摘要 / 保留」两区。
 * @returns null = 历史不足，无需压缩（调用方据此提示）
 */
export function prepareCompaction(messages: ChatMessage[], keepRecent = 6): CompactionPreparation | null {
  const source = messages.filter((m) => !isSummaryMessage(m) && !isPinnedSystem(m))
  const first = source[0]
  if (!first) return null
  // idx-compress: 首条原文轮始终保留（防断链的锚点）。compact 时 source.length > keepRecent 才到
  // 这一步（否则 older 为空、无折叠价值），首条落在 older 段，从折叠区摘出、单独留在输出里。
  const firstKeptEntryId = first.id || String(first.timestamp)
  const recent = source.slice(-keepRecent)
  const older = source.slice(1, source.length - recent.length)
  if (older.length < 1) return null
  const prev = [...messages].reverse().find((m) => isSummaryMessage(m)) || null
  const previousSummary = prev ? String(prev.content).replace(SUMMARY_PREFIX, '').trim() : null
  return { first, firstKeptEntryId, older, recent, previousSummary, previousSummaryMessage: prev }
}

/** 结构化检查点摘要指令（LLM 生成，IcesyAgent PI_SUMMARIZATION_PROMPT 中文对齐版） */
const COMPACT_PROMPT = `上面的消息是一段待总结的对话。请生成一份结构化的「上下文检查点」摘要，另一个 LLM 将依据它继续这项工作。

严格按以下格式输出：

## 目标
[用户想完成什么？会话覆盖多个任务时可分条列出]

## 约束与偏好
- [用户提到的约束、偏好或要求]
- [没有则写 "(无)"]

## 进展
### 已完成
- [x] [已完成的事项/改动]

### 进行中
- [ ] [当前正在做的事]

### 受阻
- [阻碍进展的问题，没有则写 "(无)"]

## 关键决策
- **[决策]**: [一句话理由]

## 下一步
1. [按顺序列出接下来要做的事]

## 关键上下文
- [继续工作所需的数据、示例或引用（文件路径、命令、参数等原样保留）]
- [没有则写 "(无)"]

每段保持简短。文件路径、函数名、报错信息必须原样保留，禁止改写或翻译。`

/** 增量更新指令（已存在旧摘要时使用，对齐 PI_UPDATE_SUMMARIZATION_PROMPT） */
const COMPACT_UPDATE_PROMPT = `上面的消息是**新增**的对话内容，请把它们并入 <previous-summary> 中的既有摘要。

更新规则：
- 保留既有摘要中的全部信息
- 把新进展、新决策、新上下文加入对应段落
- 「进展」段落里已完成的事项从"进行中"移到"已完成"
- 根据实际进展更新「下一步」
- 文件路径、函数名、报错信息原样保留
- 已不再相关的内容可以移除

严格按以下格式输出（与既有摘要同构）：

## 目标
## 约束与偏好
## 进展
### 已完成
### 进行中
### 受阻
## 关键决策
## 下一步
## 关键上下文

每段保持简短。`

/**
 * 组装压缩指令（作为一条 user 消息追加在待摘要消息之后）。
 * @param customInstructions 用户附加要求（如「重点保留报错现场」）
 */
function buildCompactionInstruction(prep: CompactionPreparation, customInstructions?: string): string {
  let base = prep.previousSummary ? COMPACT_UPDATE_PROMPT : COMPACT_PROMPT
  if (prep.previousSummary) {
    base = `<previous-summary>\n${prep.previousSummary}\n</previous-summary>\n\n${base}`
  }
  if (customInstructions) base = `${base}\n\n额外侧重：${customInstructions}`
  return base
}

export interface CompactCallLlmResult {
  /** 模型生成的摘要正文（非空才被采信） */
  text: string
}

export interface CompactWithLlmResult extends CompressResult {
  /** llm = 结构化摘要成功；extractive = LLM 不可用回落抽取式 */
  mode: 'llm' | 'extractive'
}

/**
 * LLM 结构化压缩（IcesyAgent 机制）。
 * @param callLlm 注入的 LLM 调用：入参为 OpenAI 形状 messages，返回模型输出文本（空/抛错视为失败）
 * @returns removed = 0 表示历史不足，无需压缩
 */
export async function compactWithLlm(
  messages: ChatMessage[],
  opts: {
    callLlm: (msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>) => Promise<CompactCallLlmResult | string>
    keepRecent?: number
    customInstructions?: string
    now?: number
  },
): Promise<CompactWithLlmResult> {
  const prep = prepareCompaction(messages, opts.keepRecent ?? 6)
  if (!prep) return { messages: [...messages], removed: 0, summary: '', mode: 'extractive', skipped: 'not-enough' }
  // system 段钉死：只从折叠区排除还不够，回填时也得原样带上（逐字不变）
  const pinned = messages.filter(isPinnedSystem)

  const convo = prep.older
    .filter((m) => (m.role === 'user' || m.role === 'assistant' || m.role === 'system') && String(m.content || '').trim())
    .map((m) => ({ role: m.role as 'system' | 'user' | 'assistant', content: String(m.content) }))
  const instruction: { role: 'system' | 'user' | 'assistant'; content: string } = {
    role: 'user',
    content: buildCompactionInstruction(prep, opts.customInstructions),
  }

  let summary = ''
  let mode: 'llm' | 'extractive' = 'llm'
  try {
    const res = await opts.callLlm([...convo, instruction])
    summary = String(typeof res === 'string' ? res : res?.text || '').trim()
  } catch {
    summary = ''
  }
  if (!summary) {
    // LLM 失败/空回复 → 回落抽取式（无网/无模型同样可用，不编造原文没有的信息）
    summary = buildSummary(prep.older)
    mode = 'extractive'
  }

  // shrink 验证（吸收 DSH region.ts:417-422）：摘要不比被折叠段更小就**不替换**。
  // 撞这一格的典型形状是「模型把整段对话复述了一遍当摘要」—— 替换它等于花一次钱把历史变长。
  const price = priceCompaction(prep.older, summary)
  if (!price.worth) {
    return { messages: [...messages], removed: 0, summary: '', mode, skipped: 'no-shrink', shrink: price }
  }

  const now = opts.now ?? Date.now()
  const { summaryMsg, entry } = buildCompaction({
    older: prep.older, summary, price, mode, now, prevSummary: prep.previousSummaryMessage,
  })
  // idx-compress: 输出 = 摘要 + 首条原文轮 + 近期原文轮（首条防断链锚点，始终保留）
  return { messages: [summaryMsg, prep.first, ...pinned, ...prep.recent], removed: prep.older.length, summary, mode, compaction: entry, firstKeptEntryId: prep.firstKeptEntryId }
}

// ─── 批次 B：上下文记账（对标取证文档 §5 的内置 /context 形状）─────────────────
// categories 入序与界面构成条都吃这一份；阈值数字由调用方从 compaction-gate 的
// deriveCompactThresholds 传入 —— 本模块不 import 门（门反过来 import 这里的类型，
// 反向 import 会成环），一份推导两处读。

export type ContextCategoryKey =
  | 'system_prompt' | 'system_tools' | 'skills' | 'messages' | 'other' | 'free_space' | 'auto_compact'

export interface ContextCategory { key: ContextCategoryKey; tokens: number; measured?: boolean }

export interface DuplicateFileRead {
  path: string
  count: number
  /** 重复读浪费的估算 token（(count−1) × 单次读回内容体积）；0 = 内容没测到，只数出了次数 */
  wastedTokens: number
}

/** 1 token ≈ 3 字符（与门与 mock 计量同口径） */
export function estimateTextTokens(text: unknown): number {
  const s = typeof text === 'string' ? text : JSON.stringify(text ?? '')
  return Math.ceil(String(s || '').length / 3)
}

/**
 * /context 那七档构成，入序固定：system_prompt → system_tools → skills → messages →
 * other → free_space → auto_compact。最后一档**只在预留 > 0 时出现**（对面原文）。
 * 对账口径：used 四档 + other + free_space = autoThreshold；+ auto_compact = effWindow。
 */
export function contextCategories(input: {
  usedTokens: number
  systemPromptTokens: number | null
  systemToolsTokens: number | null
  skillTokens: number | null
  messagesTokens: number | null
  autoThresholdTokens: number
  bufferTokens: number
}): ContextCategory[] {
  const used = Math.max(0, input.usedTokens)
  // null = 这一档**没计量到**（本机没有那个生产者）：给 0 就是把「说不出来」画成一个测量值，
  // 界面那一格要读 `measured` 说「未计量」。它的真实开销并不消失 —— 落在 other 那档残差里
  // （other 的定义本来就是「归不进任何一类的残差」），所以对账等式照旧成立。
  const namedOf = (v: number | null): number => (v === null ? 0 : Math.max(0, v))
  const sysPrompt = namedOf(input.systemPromptTokens)
  const sysTools = namedOf(input.systemToolsTokens)
  const skills = namedOf(input.skillTokens)
  const msgs = namedOf(input.messagesTokens)
  const named = sysPrompt + sysTools + skills + msgs
  const cats: ContextCategory[] = [
    { key: 'system_prompt', tokens: sysPrompt, measured: input.systemPromptTokens !== null },
    { key: 'system_tools', tokens: sysTools, measured: input.systemToolsTokens !== null },
    { key: 'skills', tokens: skills, measured: input.skillTokens !== null },
    { key: 'messages', tokens: msgs, measured: input.messagesTokens !== null },
    // other = 上游报了占用但四档归不进任何一类的残差（工具结果外溢、图片附件、没计量到的那几档）
    { key: 'other', tokens: Math.max(0, used - named), measured: true },
    { key: 'free_space', tokens: Math.max(0, Math.max(0, input.autoThresholdTokens) - used), measured: true },
  ]
  if (input.bufferTokens > 0) cats.push({ key: 'auto_compact', tokens: input.bufferTokens, measured: true })
  return cats
}

// 读文件工具名的归一化判据：折掉大小写与 _ - 后**恰好**等于这两个形状的才算文件读，
// read_image / readChatSession 这类不落在里面（不猜、宁缺毋滥）。
const READ_TOOL_NORMALIZED = new Set(['read', 'readfile'])

function normalizedToolName(name: unknown): string {
  return String(name || '').toLowerCase().replace(/[_\-\s]/g, '')
}

function pathOfReadCall(details: unknown): string | null {
  const d = details as { input?: unknown } | undefined
  let o = d?.input
  if (typeof o === 'string') {
    try { o = JSON.parse(o) } catch { return null }
  }
  if (!o || typeof o !== 'object') return null
  const rec = o as Record<string, unknown>
  // file_path 优先、path 兜底 —— 与 tool-view 的目标取值次序同向（两处各一套迟早不一样）
  for (const k of ['file_path', 'path'] as const) {
    const v = rec[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

interface ToolCallLike {
  name?: unknown
  details?: unknown
}

function collectReads(calls: ToolCallLike[] | undefined, bag: Map<string, { count: number; size: number }>): void {
  for (const c of calls || []) {
    if (!c || !READ_TOOL_NORMALIZED.has(normalizedToolName(c.name))) continue
    const p = pathOfReadCall(c.details)
    if (!p) continue
    const prev = bag.get(p) || { count: 0, size: 0 }
    const out = (c.details as { output?: unknown } | undefined)?.output
    const size = out === undefined || out === null ? 0 : estimateTextTokens(out)
    bag.set(p, { count: prev.count + 1, size: Math.max(prev.size, size) })
  }
}

/**
 * 同一文件被读过 N 次 ⇒ 后 N−1 次都是重复占上下文（对面 duplicateFileReads 的读法）。
 * 吃消息的 toolCalls 与逐轮 trajectory 两个来源（同一调用两处都有记录时**只计 toolCalls**：
 * trajectory 是同一批记录的另一份视图，再扫一遍会把次数虚增）。
 */
export function duplicateFileReads(messages: ChatMessage[]): DuplicateFileRead[] {
  const bag = new Map<string, { count: number; size: number }>()
  for (const m of messages || []) {
    const direct = (m as { toolCalls?: ToolCallLike[] }).toolCalls
    if (Array.isArray(direct) && direct.length) {
      collectReads(direct, bag)
      continue
    }
    const traj = (m as { trajectory?: Array<{ toolCalls?: ToolCallLike[] }> }).trajectory
    if (Array.isArray(traj)) for (const turn of traj) collectReads(turn?.toolCalls, bag)
  }
  const out: DuplicateFileRead[] = []
  for (const [path, { count, size }] of bag) {
    if (count < 2) continue
    out.push({ path, count, wastedTokens: count > 1 ? (count - 1) * size : 0 })
  }
  return out.sort((a, b) => b.wastedTokens - a.wastedTokens || b.count - a.count || a.path.localeCompare(b.path))
}
