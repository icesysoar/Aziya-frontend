/**
 * tool-call-record.ts — 工具调用**展示契约**（platform-08-1 V6）
 * ============================================================================
 * 单一真相源：`ToolCallRecord` 是「一次工具调用」在**全链路**上的唯一形状 ——
 *   agent-loop 执行结果 → 节点输出 TOOL_CALLS → collectBoardMessages 消息 meta.toolCalls
 *   → session-store ChatMessage.toolCalls → ToolCallCard.vue 渲染
 * 任何一处自造形状都会让卡片渲染不出内容（历史缺口：execution-engine 曾输出
 * `{name, arguments, result}`，而 ToolCallCard 只认 `{status, details.{input,output}}`）。
 *
 * 纯 TS、零 DOM / 零 Vue / 零 Node 依赖 → 浏览器与 node:test 两用。
 */

import type { ModelToolCall, ToolResultEntry } from '../../agent/core/agent-loop.ts'
/**
 * 工具调用的生命周期五态（对齐 dsh `ToolRowState`：preparing / running / ok / error / stopped）。
 * 每一格都有**生产者**，不是预留位：
 *  - `preparing` —— 模型已点名这件、还没轮到它派发（并行池排在其后、或前面有独占屏障）；
 *  - `running` —— 已派发，正在跑；
 *  - `success` / `failed` —— 跑完且没错 / 有错；
 *  - `stopped` —— **被中断**（这一回合被取消，含「还没派发就被跳过」的合成结果）。
 * ⚠️ `stopped` 与 `failed` 必须分开：红了要指得出为什么，而「用户按了停止」既不是模型的错
 * 也不是执行器的 bug —— 把它画成失败，用户会去查一个不存在的问题（本仓 那条
 * 「running 态没有收口」的同族）。
 */
export type ToolCallStatus = 'preparing' | 'running' | 'success' | 'failed' | 'stopped'

export interface ToolCallDetails {
  input?: unknown
  output?: unknown
  error?: unknown
}

/**
 * 逐轮轨迹的一条（对齐 dsh 的 per-turn item）。
 * 形状只写在这里一份：生产侧（call-llm）、落盘侧（session-store）、渲染侧（chat-dialog/Board）
 * 三处各写一份的话，加一个读数就要么漏一层、要么三处同时改 —— 而漏的那层会静默把字段丢掉
 * （那族：白名单式映射漏字段 = 盘上有而界面说不出）。
 * 除 turn 外全部**可选且没测到就不写**：0ms / 空串 / 空 usage 都会把「没测」长成「测到是零」。
 */
export interface TrajectoryTurn {
  turn: number
  reasoning?: string
  /** 这一轮模型**说的话**（与 `reasoning` 分两格：思考是过程，这句是讲给人听的）。
   *  没有它，多轮的 narration 只能并成一条正文，工具组就只能画在文字下面。 */
  text?: string
  toolCalls?: ToolCallRecord[]
  /** 本轮 LLM 调用墙钟（不含工具执行） */
  llmMs?: number
  /** 本轮首 token 时延（step/start → 第一个非空增量）—— 有它才谈得上真的 tok/s（对齐 dsh 的解码窗口） */
  ttftMs?: number
  /** 本轮工具执行合计墙钟（并行时小于各条之和） */
  toolMs?: number
  /** 本轮末次响应携带的计量 */
  usage?: unknown
  /** 这一轮的特殊说明（如「收尾轮未给出正文」）—— 有它界面就显示它，不拿通用空态糊过去 */
  note?: string
}

/** 工具调用展示记录（ToolCallCard / 轨迹视图 / 会话消息共用） */
export interface ToolCallRecord {
  id: string
  name: string
  status: ToolCallStatus
  /** 毫秒；未知/未测时不写（渲染层不显示，不伪造 0ms） */
  duration?: number
  details?: ToolCallDetails
  /**
   * 本次调用的开始时刻（epoch ms，取自内核实测）。写出来而不是只留 duration，是因为
   * 「什么时候开始的」与「跑了多久」在界面上是两条信息：进行中的卡片要靠它走秒，
   * 而只有 duration 时一条还在跑的调用既说不出开始时刻、也不能显示已经等了多久。
   */
  startedAt?: number
  /** 发出这次调用的 LLM 轮次（1 起）—— 轨迹视图按轮分组时要用它把工具挂回它那一轮 */
  turn?: number
  /**
   * 子代理**内部**自己跑过的那些调用（J）。只有 `subagent` 这一件会有。
   * 存在的理由是一条实测读数：盘上 11 条子代理调用里，孩子真的跑了 2–6 轮、若干件工具，
   * 而父卡片上只有一行「委派子代理 · 描述」+ 一个耗时 —— 用户看到的就是一次性动作
   * （「他用一下就没了」）。形状刻意复用 `ToolCallRecord` 本身而不是另造一种「子步骤」：
   * 那让渲染侧能同用一套行式语言（图标/动词/目标/状态/耗时），也天然允许孙代理再嵌一层。
   * 没跑过任何工具就不写这个键（写空数组会把「它没动手」与「它动了手但我们没记」混成一格）。
   */
  subSteps?: ToolCallRecord[]
  /**
   * 这一次调用的**审批痕**（2026-10-07，对齐 dsh 的 approval/asked → approval/decided 成对留痕）。
   * 一条对象同时装两个时刻（askedAt + 可选的 outcome/decidedAt/decidedBy），
   * 之所以并成一条而不是两行：这张卡本来就是「一次调用」的唯一渲染单位，把痕挂在它旁边
   * 才能让「问了没问、谁答的、答成什么」与那一行工具同屏可见 ——
   * 另开一个清单就是又造一个「盘上有而界面说不出」的字段（本仓反复犯的那一类）。
   * `outcome` 缺席 = 还挂着等人答。整条缺席 = 这一件不需要问（档位是 never，或它不在门内）。
   */
  approval?: import("../../takeover/core/takeover-approval.ts").ApprovalAudit
  /**
   * 这次写入改了几行（`+N −M`）。生产者只有写类工具自己（它有改前的全文），
   * 判据与算法在 `src/lib/line-diff.ts`。没改行就整格不写。
   */
  diff?: import("../../../src/dev-line-diff.ts").LineChange
}

/**
 * 子代理内部一条调用 → 父卡片上的一行嵌套步骤。
 * 与 `toToolCallRecord` 的唯一区别是**参数只留预览**：孩子的 `write` 会把整份文件内容
 * 塞进 args，而这份东西要随父的那条消息整档 PUT 进会话文档 —— 全文进父记录就是拿父的
 * 上下文与磁盘去换一行看不完的字。目标摘要仍渲染得出来（tool-view 吃的就是这几个键）。
 */
export function toSubagentStep(
  call: ModelToolCall,
  entry?: ToolResultEntry,
  turn?: number,
  liveStartedAt?: number,
): ToolCallRecord {
  const rec = toToolCallRecord(call, entry, undefined, turn, liveStartedAt)
  const input = rec.details?.input
  const preview: Record<string, unknown> = {}
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) preview[k] = previewValue(v)
  } else if (input !== undefined) {
    preview.value = previewValue(input)
  }
  // 孩子的**输出**不进父记录（那是孩子那一次调用的全文，塞进父这边就是拿父的会话文档与
  // 上下文换一段看不完的字）；**错误原文要留** —— 父卡上那一行是红的，红的东西必须指得出为什么。
  return {
    id: rec.id,
    name: rec.name,
    status: rec.status,
    ...(rec.duration !== undefined ? { duration: rec.duration } : {}),
    ...(rec.startedAt !== undefined ? { startedAt: rec.startedAt } : {}),
    ...(rec.turn !== undefined ? { turn: rec.turn } : {}),
    details: {
      input: preview,
      ...(rec.details?.error !== undefined ? { error: previewValue(rec.details.error) } : {}),
    },
  }
}

/** 单个参数值预览：长字符串截断并明说截了（拿半截当全文就是 §1.6 那条假话） */
function previewValue(v: unknown): unknown {
  if (typeof v === 'string') return v.length > 240 ? v.slice(0, 240) + `…（共 ${v.length} 字符，此处只留预览）` : v
  if (Array.isArray(v)) return v.length > 12 ? v.slice(0, 12) : v
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 12)) o[k] = previewValue(val)
    return o
  }
  return v
}

/** 模型给出的参数是 JSON 字符串（OpenAI）或对象（Ollama）→ 统一解析成对象；解析失败原样返回 */
function parseToolArguments(raw: unknown): unknown {
  if (raw == null) return {}
  if (typeof raw !== 'string') return raw
  const s = raw.trim()
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    return raw
  }
}

/**
 * 工具执行结果 → 展示记录（唯一归一入口）。
 * @param call  模型请求的工具调用
 * @param entry agent-loop 的执行结果（缺省 = 仍在执行中 → status:'running'）
 * @param durationMs **外部带来的**耗时（接管镜像那条路只有这个数）；本地跑的那条路不传，
 *        由 entry 上的实测 `startedAt/endedAt` 相减得到 —— 两者都没有时不写（不伪造 0ms）。
 * @param turn 发出这次调用的 LLM 轮次
 * @param liveStartedAt **还没结果**时（running 那张卡）由内核派发那一刻递进来的实测开始时刻。
 *        只有 entry 拿不到时刻时才用它 —— 有实测终态时刻的那一条，起点当然也该用内核那一份。
 *        没有它，进行中的那一行既说不出开始时刻、也不能显示已经等了多久（A5）。
 */
export function toToolCallRecord(
  call: ModelToolCall,
  entry?: ToolResultEntry,
  durationMs?: number,
  turn?: number,
  liveStartedAt?: number,
): ToolCallRecord {
  const name = String(call?.function?.name || '')
  const id = String(call?.id || '')
  // 耗时优先取**显式给的**，其次从内核实测时刻相减。这个顺序是接管那条路决定的：
  // 外部控制者上报的形状里只有 duration 一个数（它那边没有我们的内核时刻），
  // 而本地这条路的 duration 必须由内核时刻算 —— 反过来排会让本地记录被上层那份
  // 「整轮墙钟倒推」的旧数覆盖掉，那正是本函数要修掉的病。
  const derived =
    entry && Number.isFinite(entry.startedAt) && Number.isFinite(entry.endedAt)
      ? Math.max(0, Math.round((entry.endedAt as number) - (entry.startedAt as number)))
      : undefined
  const dur = Number.isFinite(Number(durationMs)) ? Math.max(0, Math.round(Number(durationMs))) : derived
  const extra = {
    ...(typeof dur === 'number' ? { duration: dur } : {}),
    ...(() => {
      const st = entry && Number.isFinite(entry.startedAt) ? (entry.startedAt as number) : liveStartedAt
      return Number.isFinite(st) ? { startedAt: st } : {}
    })(),
    ...(Number.isFinite(turn) ? { turn: Number(turn) } : {}),
    ...(entry?.diff !== undefined ? { diff: entry.diff } : {}),
  }
  if (!entry) {
    return {
      id,
      name,
      status: 'running',
      ...extra,
      details: { input: parseToolArguments(call?.function?.arguments) },
    }
  }
  const failed = entry.isError === true && entry.aborted !== true
  return {
    id,
    name,
    // 被中断不是失败。判「是不是中断」只认内核打上的那个标，不去匹配错误文案 ——
    // 拿文案当判据就是拿代理证据当判据，文案一改这格静默失真（本仓六轮实拍共同的根因）。
    status: entry.aborted === true ? 'stopped' : failed ? 'failed' : 'success',
    ...extra,
    details: {
      input: parseToolArguments(call?.function?.arguments),
      ...(failed ? { error: entry.content } : { output: safeParse(entry.content) }),
    },
  }
}

/**
 * 一条「模型已点名、还没轮到派发」的调用（`preparing`，dsh 的 phase:'preparing' 同格）。
 * 为什么要单独一个函数而不是给 `toToolCallRecord` 再加一个位置参数：它已经有四个可选参数，
 * 第五个「传 undefined 表示 running」这种约定没人读得懂，而这一态的**语义**是「还没有开始时刻」——
 * 所以刻意不写 startedAt / duration（写了就是把「在排队」画成「跑得很快」）。
 */
export function preparingRecord(call: ModelToolCall, turn?: number): ToolCallRecord {
  return {
    id: String(call?.id || ''),
    name: String(call?.function?.name || ''),
    status: 'preparing',
    ...(Number.isFinite(turn) ? { turn: Number(turn) } : {}),
    details: { input: parseToolArguments(call?.function?.arguments) },
  }
}

/**
 * 「这一条回复按发生顺序动过哪几件手」的唯一推导（2026-10-07 收口）。
 * 规则只有一条：**有逐轮轨迹就只读轨迹，没有才回落消息级** —— 读两遍就是把同一次调用记两次
 * （这条规则此前住在三处：App 的技能演示计数、气泡的接管横幅计数、会话导出；各写一遍迟早各漂一份）。
 * 返回的是同一批 `ToolCallRecord` 引用（不复制、不改形状），调用方要名字自己 map。
 */
export function orderedToolCalls(
  m: { toolCalls?: ToolCallRecord[] | null; trajectory?: TrajectoryTurn[] | null } | null | undefined,
): ToolCallRecord[] {
  const traj = Array.isArray(m?.trajectory) ? m!.trajectory : []
  const out: ToolCallRecord[] = []
  for (const t of traj) {
    for (const c of (Array.isArray(t?.toolCalls) ? t!.toolCalls : [])) if (c) out.push(c)
  }
  if (out.length) return out
  return Array.isArray(m?.toolCalls) ? m!.toolCalls : []
}

/** 工具结果文本为 JSON 时还原成对象（卡片可展开看结构）；否则原样字符串 */
function safeParse(text: unknown): unknown {
  if (typeof text !== 'string') return text
  const s = text.trim()
  if (!s.startsWith('{') && !s.startsWith('[')) return text
  try {
    return JSON.parse(s)
  } catch {
    return text
  }
}
