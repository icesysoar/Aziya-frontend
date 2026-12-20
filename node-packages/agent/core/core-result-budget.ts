/**
 * result-budget.ts — 回灌给模型的工具输出**预算**（对齐 deepseek-harness 的 spill/truncation 语义）
 * ============================================================================
 * 病：`agent-loop` 把工具结果原样写进 `role:'tool'` 消息 —— `read` 读回一个 2MB 文件、
 * `bash` 吐一整屏构建日志、`db_query` 返回上千行，全都整袋进下一轮请求。
 */

/**
 * 后果有两条，第二条更要紧：
 *   ① 上下文与费用：一轮里几个大输出就把窗口占满，接下来的每一轮都要重付这份钱；
 *   ② 模型读到的是**一片它无法定位的海**，反而更容易答错。
 */

/**
 * dsh 的处理是两段：超预算的正文留原样在存储里（spill，返回一个可再取的 locator），
 * 进上下文的那一份换成 `head + [...] + tail + notice(省略了多少)`
 * （`packages/spill/spill-policy/src/index.ts:91-150`、`retention.ts:47-104`）。
 */

/**
 * 2026-10-25 这一版把 dsh 的四条算法一次做齐，替掉旧的字符口径：
 *  ① **预算按 token 而不是字符**：旧实现写「24k 字符 ≈ 8k token」，那是拉丁文的换算；
 *    本仓校准过的尺子（`lib/token-estimate.ts`）说中文是 1.5 字/tok ⇒ 一份 24k 汉字的
 *    命令输出实际是 16k tok，**超出一倍**。按字符切就是系统性低估中文成本。
 *  ② **二分求「装得下的最大切片」**：旧实现按比例先切再塞标记，切多切少全凭比例；
 *    现在是「再加一字符就超预算」的那一档，省得干净也不多吃。
 */

/**
 *  ③ **不裂代理对**：`slice` 会把 emoji / 生僻字的一对代理从中间劈开，
 *    留下半个 surrogate 进请求（模型看到乱码，上游也可能拒）。
 */

/**
 *  ④ **省下的那一段可回取**：全文**落盘**到工作区临时区（`.tmp/tool-results/`），省略标记里
 *    给出文件路径（模型用现成的 `read` 分段读）+ 本轮内的 `tool_output_read(call_id=…)`。
 *    2026-11-07 之前只在**本轮进程内**留一份，跨轮/换进程就丢；对齐 DSH 的 spill 语义后
 *    落盘那份才是主副本，内存那格只是同轮快取（浏览器宿主写不了盘时自动退化成它）。
 */

/**
 * 五条判据：
 *  - **短的不动**：没超预算就逐字节原样返回（截断必须是有理由的动作，不是默认加工）；
 *  - **省略必须可见**：标记里写清省了多少字、多少 tok、原文第几到第几行没给；
 *  - **首尾都留**：只留开头会把结论/报错切掉，而报错通常在尾部；只留尾部会把
 *    「这是哪条命令的输出」切掉。头部占大头（标识与前文在这里），尾部留小头兜住结论；
 *  - **不裂字**：切点落在代理对里就整对挪开（宁可少留一字符）；
 *  - **回取不造第二份**：取回格只收**真的被收窄过**的那几条，按条封顶 —— 它是一段临时缓存，
 *    不是第二套留存存储（长期那份仍然在工具卡与轨迹详情里，界面读的是它）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { estimateTokens } from '../../../src/core-token-estimate.ts'
/**
 * 裁剪尺度 —— 与 DSH 的 `compaction-tool-result-pruner` 同一组数（2026-11-07 用户裁定，不自创）：
 * 超过 8192 字符才动，头部留 4096、尾部留 1024，中间换成一句可定位的省略标记。
 * 出处：`packages/compaction/compaction-tool-result-pruner/src/config.ts:10-14`。
 */
export const RESULT_PRUNE_TRIGGER_CHARS = 8_192
export const RESULT_PRUNE_HEAD_CHARS = 4_096
export const RESULT_PRUNE_TAIL_CHARS = 1_024

/** 单条结果的 token 兜底上限：只作为**小窗口的额外收紧**（如 8k 窗口），不是第一判据 */
export const MODEL_TOOL_RESULT_MAX_TOKENS = 8_000

export interface BoundText {
  text: string
  /** 被省略的字符数；0 = 没动过 */
  omitted: number
  /** 收窄前后的实测 token（同一把尺：lib/token-estimate）—— 读数要能自证省了多少 */
  tokensBefore: number
  tokensAfter: number
}

/** 省略标记里要说得清的几件事：省了多少 + 哪几行没给 + 去哪取回 */
interface NoticeInfo {
  omittedChars: number
  omittedTokens: number
  headLines: number
  omittedLines: number
  tailLines: number
  totalLines: number
  /** 被收窄的是哪件工具的输出（回取失败时模型要靠这一格认路） */
  toolName?: string
  /** 有 id 才提「可回取」—— 没有 id 时那句话就是假指引 */
  callId?: string
  /** 全文落盘后的工作区相对路径（渲染宿主写不了盘时为空） */
  spillPath?: string
}

function notice(r: NoticeInfo): string {
  const where = r.omittedLines > 0
    ? `原文共 ${r.totalLines} 行，没给你的是第 ${r.headLines + 1}–${r.totalLines - r.tailLines} 行`
    : `原文共 ${r.totalLines} 行，省的是这一段中间的 ${r.omittedChars} 字`
  const how: string[] = []
  if (r.spillPath) how.push(`全文在工作区文件 ${r.spillPath}（要那一段就用 read 按行读它）`)
  if (r.callId) how.push(`本轮内也可用 tool_output_read(call_id="${r.callId}") 取回`)
  if (!how.length) how.push('完整输出在界面里的工具卡与轨迹详情中')
  return `\n…（此处省略 ${r.omittedChars} 字 / 约 ${r.omittedTokens} tok；${where}；${how.join('；')}）…\n`
}

// ── 全文落盘（DSH spill 语义）──────────────────────────────────────────────
/** 落点固定在**仓库临时区**：<cwd>/.tmp/tool-results/（不写系统目录、不写用户家目录） */
const SPILL_DIR_PARTS = ['.tmp', 'tool-results']
/** 保留 3 天；同时最多留 200 个文件（按 mtime 淘汰最老的） */
const SPILL_RETAIN_DAYS = 3
const SPILL_MAX_FILES = 200
/** 清扫节流：每次收窄都扫目录太贵，一分钟最多一次 */
let lastSweepAt = 0

function spillDir(): string {
  return path.join(process.cwd(), ...SPILL_DIR_PARTS)
}

/** 把被收窄掉的全文写到盘上；成功返回**工作区相对路径**（模型据此用 read 取），失败返回 null */
function spillToolText(callId: string, toolName: string, text: string): string | null {
  if (!callId) return null
  try {
    const dir = spillDir()
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const safeTool = String(toolName || 'tool').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32)
    const safeId = String(callId).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64)
    const file = path.join(dir, `${stamp}-${safeTool}-${safeId}.txt`)
    fs.writeFileSync(file, text, 'utf8')
    sweepSpillDir(dir)
    return path.relative(process.cwd(), file).split(path.sep).join('/')
  } catch {
    // 渲染进程没有 fs / 目录只读 ⇒ 退回本轮内存那格，标记里不提路径（不提就是没撒谎）
    return null
  }
}

/** 清理策略：过期 3 天，且总数不超过 200 —— 临时区不许无限堆 */
function sweepSpillDir(dir: string): void {
  const now = Date.now()
  if (now - lastSweepAt < 60_000) return
  lastSweepAt = now
  try {
    const entries = fs.readdirSync(dir)
      .map((name) => path.join(dir, name))
      .map((file) => {
        try { return { file, mtime: fs.statSync(file).mtimeMs } } catch { return null }
      })
      .filter((x): x is { file: string; mtime: number } => !!x)
      .sort((a, b) => a.mtime - b.mtime)
    const cutoff = now - SPILL_RETAIN_DAYS * 24 * 3600_000
    const alive = entries.filter((x) => x.mtime >= cutoff)
    const drop = [...entries.filter((x) => x.mtime < cutoff), ...alive.slice(0, Math.max(0, alive.length - SPILL_MAX_FILES))]
    for (const one of drop) {
      try { fs.unlinkSync(one.file) } catch { /* 被占用就算了，下一轮再清 */ }
    }
  } catch { /* 清扫失败不影响本回合 */ }
}

// ── 被省掉那一段的取回格（本轮进程内）──────────────────────────────────────
export interface StoredToolOutput { id: string; name: string; text: string }
/** 按**条**封顶而不是按总量：一条构建日志不该把整格吃光而让别的都取不回 */
const STORE_MAX = 12
/** 单条留存上限（字符）：再大的东西，回取口也只给前这么多 —— 全文仍在工具卡里 */
const STORE_CHAR_CAP = 200_000

const store = new Map<string, StoredToolOutput>()

function rememberSpilledResult(id: string, name: string, text: string): void {
  const key = String(id || '')
  if (!key) return
  store.set(key, { id: key, name: String(name || ''), text: text.length > STORE_CHAR_CAP ? text.slice(0, STORE_CHAR_CAP) : text })
  while (store.size > STORE_MAX) {
    const oldest = store.keys().next().value
    if (oldest === undefined) break
    store.delete(oldest)
  }
}

/** 回取口读的那一格；取不到 = 这一条没被收窄过，或者已经被更近的挤出去 */
export function recallToolOutput(id: string): StoredToolOutput | null {
  return store.get(String(id || '')) || null
}

/** 此刻还能取回的那几条的 id（回取失败时点名给模型，否则它只能瞎猜一个 id 再来一次） */
export function listRecalledIds(): string[] {
  return [...store.keys()]
}

/** 单测与宿主收尾用：清空取回格（跨用例串味是本仓锁常踩的那一格） */
export function clearRecalledToolOutputs(): void {
  store.clear()
}

/** 头 / 省 / 尾 各占几行 —— 行号才是模型能自己接着往下走的那一个坐标 */
function lineStats(src: string, head: string, tail: string) {
  const count = (s: string) => (s === '' ? 0 : s.split('\n').length)
  const totalLines = count(src)
  const headLines = count(head)
  const tailLines = count(tail)
  return { headLines, tailLines, totalLines, omittedLines: Math.max(0, totalLines - headLines - tailLines) }
}

/** 从头切 n 个字符：切点若落在代理对中间，退一格（不把半个 surrogate 送进请求） */
function safeHead(s: string, n: number): string {
  if (n <= 0) return ''
  if (n >= s.length) return s
  let end = n
  const code = s.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return s.slice(0, end)
}

/** 从尾留 n 个字符：起点若落在低代理上，往后挪一格（同理不裂字） */
function safeTail(s: string, n: number): string {
  if (n <= 0) return ''
  if (n >= s.length) return s
  let start = s.length - n
  const code = s.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) start += 1
  return s.slice(start)
}

/**
 * 把超尺度的工具输出收成「头 4096 + 省略标记 + 尾 1024」（尺度与 DSH 的 pruner 一致），
 * 全文同时落盘到 `.tmp/tool-results/`，标记里给出路径。
 * @param text      工具产出的原文
 * @param maxTokens 小窗口的**额外** token 上限（只会收紧，不会放宽）；缺省/坏值 = 不额外收紧
 * @param toolName  这件工具的名字（只进省略标记的措辞）
 * @param callId    这一次调用的 id；给了才落盘 + 收进取回格 + 告诉模型怎么取
 */
export function boundToolText(
  text: string,
  maxTokens?: number,
  toolName?: string,
  callId?: string,
): BoundText {
  const src = typeof text === 'string' ? text : String(text ?? '')
  const tokensBefore = estimateTokens(src)
  const tight = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? Math.floor(Number(maxTokens)) : null
  // 短的不动：8192 字符以内，且没超出调用方额外给的 token 上限 ⇒ 逐字节原样（也不落盘）
  if (src.length <= RESULT_PRUNE_TRIGGER_CHARS && (tight === null || tokensBefore <= tight)) {
    return { text: src, omitted: 0, tokensBefore, tokensAfter: tokensBefore }
  }

  const spillPath = spillToolText(String(callId || ''), String(toolName || ''), src) || undefined
  const assemble = (headN: number, tailN: number) => {
    const head = safeHead(src, headN)
    const tail = safeTail(src, tailN)
    const omittedChars = Math.max(0, src.length - head.length - tail.length)
    const marker = notice({
      omittedChars,
      omittedTokens: Math.max(0, tokensBefore - estimateTokens(head) - estimateTokens(tail)),
      ...lineStats(src, head, tail),
      ...(toolName ? { toolName } : {}),
      ...(callId ? { callId } : {}),
      ...(spillPath ? { spillPath } : {}),
    })
    return { text: head + marker + tail, omitted: omittedChars }
  }

  let best = assemble(RESULT_PRUNE_HEAD_CHARS, RESULT_PRUNE_TAIL_CHARS)
  // 小窗口兜底：调用方给了更紧的 token 上限时，按同一 4:1 比例整体缩（只缩不放，不另立尺度）
  if (tight !== null && estimateTokens(best.text) > tight) {
    const ratio = RESULT_PRUNE_HEAD_CHARS / (RESULT_PRUNE_HEAD_CHARS + RESULT_PRUNE_TAIL_CHARS)
    let lo = 0
    let hi = RESULT_PRUNE_HEAD_CHARS + RESULT_PRUNE_TAIL_CHARS
    let found: { text: string; omitted: number } | null = null
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const headN = Math.floor(mid * ratio)
      const candidate = assemble(headN, mid - headN)
      if (estimateTokens(candidate.text) <= tight) {
        found = candidate
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (found) best = found
  }

  if (tight !== null && estimateTokens(best.text) > tight) {
    // 连省略标记本身都装不进这一预算（被配得极小）：给一句装得下的最短说明，
    // 而不是回空串让模型以为工具什么都没返回。
    const fallback = spillPath
      ? `…（工具输出超出预算 ${tight} tok，本条不送正文；全文在 ${spillPath}，用 read 去读）…`
      : `…（工具输出超出预算 ${tight} tok，本条不送正文；完整输出在界面里的工具卡与轨迹详情中）…`
    return { text: fallback, omitted: src.length, tokensBefore, tokensAfter: estimateTokens(fallback) }
  }

  rememberSpilledResult(String(callId || ''), String(toolName || ''), src)
  return { text: best.text, omitted: best.omitted, tokensBefore, tokensAfter: estimateTokens(best.text) }
}

// ── 多模态结果（read_image 那一种）的超额降级 ─────────────────────────────
/**
 * 一张图按传输体积算的门槛（data URL 的字符数，约当 1.2 MB 原图）。
 * ⚠ 这里刻意**不叫 token 预算**：视觉 token 由编码器决定（切片、缩放、合并），
 * 我们的引擎没有一格的读数 `prompt_tokens_details.image_tokens` 给我们，
 * 而 base64 的字符数除 4 会把一张 1MB 的图算成 35 万 token —— 那是假到不能用的尺子。
 * 所以这一格按「这张图大到现在每一轮都重付一次传输」判，参照物按 visualTokens 判的那一档，
 * 我们用一个量得出的尺子替它，并把用的是哪把尺子写在读数里。
 */
export const MODEL_IMAGE_MAX_DATA_CHARS = 1_600_000
/** 一次调用最多送几张图进上下文（超过的整张不送，指回原路径） */
export const MODEL_IMAGE_MAX_COUNT = 4

export interface BoundParts {
  parts: unknown
  /** 整张没送出去的有几张 */
  droppedImages: number
  /** 有没有动过（动过 = 界面那一份与喂模型那一份开始分叉，读数要说清） */
  changed: boolean
}

function imageUrlOf(part: unknown): string {
  const p = part as { type?: string; image_url?: { url?: unknown } } | null
  return p && p.type === 'image_url' ? String(p.image_url?.url ?? '') : ''
}

/** 图片那一行要给得出**取回的路**：路径在前面的 text part 里（read_image 就是这么回的） */
function pathOfParts(parts: unknown[]): string {
  for (const one of parts) {
    const t = (one as { type?: string; text?: string })?.text
    if (typeof t !== 'string' || !t) continue
    try {
      const p = (JSON.parse(t) as { path?: unknown })?.path
      if (typeof p === 'string' && p.trim()) return p.trim()
    } catch { /* 不是 JSON 就算了，不当成路径 */ }
    const m = t.match(/path[=:]\s*([^\s"'，,]+)/)
    if (m) return m[1]
  }
  return ''
}

/**
 * 超额的图**整张撤掉**，在原位置留一行「这张没送进来、路径在这、要看就再读一次」。
 * 三条边界：① 短的（一张都不超）原样交回；② 撤的是**给模型的这一份**，
 * 界面与轨迹读的那一份仍含原图；③ 只说我们量得出的（字符数、张数），不谎报视觉 token。
 */
export function boundToolParts(content: unknown): BoundParts {
  if (!Array.isArray(content)) return { parts: content, droppedImages: 0, changed: false }
  const idx = content.map((p, i) => ({ i, url: imageUrlOf(p) })).filter((x) => x.url)
  if (!idx.length) return { parts: content, droppedImages: 0, changed: false }

  const out = content.slice()
  let dropped = 0
  let seen = 0
  const path = pathOfParts(content)
  for (const { i, url } of idx) {
    seen += 1
    const overSize = url.length > MODEL_IMAGE_MAX_DATA_CHARS
    const overCount = seen > MODEL_IMAGE_MAX_COUNT
    if (!overSize && !overCount) continue
    const why = overSize
      ? `约 ${(url.length / 1000).toFixed(0)}k 字符，超过单张上限 ${MODEL_IMAGE_MAX_DATA_CHARS / 1000}k`
      : `本轮已有 ${MODEL_IMAGE_MAX_COUNT} 张图，这是第 ${seen} 张`
    const note = `【这张图本轮没送进上下文】${why}。${path ? `图在 ${path}；要用就读它（read_image 的 path 参数），它按当前窗口重新给一次。` : '路径没随结果给到，无法指回原图。'}`
    const prev = out[i] as { type?: string; text?: string } | null
    // 原位换成一个 text part：位置不动，模型仍知道「这里本来有一张图、为什么没给」
    out[i] = prev && prev.type === 'text' ? { type: 'text', text: `${prev.text}\n${note}` } : { type: 'text', text: note }
    dropped += 1
  }
  // 一张都没撤 ⇒ 交回**原对象**：动过与没动过要能从引用上分辨出来，
  // 否则上层以为「换过一份」，读数与调试都会被这条假象带偏
  if (!dropped) return { parts: content, droppedImages: 0, changed: false }
  return { parts: out, droppedImages: dropped, changed: true }
}
