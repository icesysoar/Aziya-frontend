/**
 * session-fork.ts — 会话级分支的数据模型（一层来源指针，不是树）。
 * 取证：对面只有三个字段，明确没有 parentSessionId/forkedFrom/多叉兄弟树 ⇒ 这里也不造第二格：
 * 分出去的会话只知道自己从哪条来，孩子要从盘上反查（forkedIdsOf），反查不是模型。
 * 三格：originSessionId（null=非分出；本仓只当读数，不拒任何东西）· sessionKind（standard|sideChat|superAgent）·
 * inheritedFromFork（工作区根继承自来源，换根尚未接，字段先落位）。
 * 单独一支：服务端 routes-agent-state 与浏览器 session-store 必须造同一形状（§0 硬规则 2）；不碰 fs/child_process/vue。
 */

/**
 * 会话的数据类型（不是「界面去向」那一维 —— 那一维在 lib/session-target.ts）。
 *  - `standard`：普通会话（助手单聊 / 空白会话 / 群聊面）
 *  - `sideChat`：侧边任务（§4.2 + §9）
 *  - `superAgent`：前台总管（L0 承接整理 → L1 判定 → L2 派单；不派活给自身、不装助手身份）
 *    这个值是本仓的产品层命名，不抄 DSH：DSH 里没有「接待会话」这一档，对应角色是
 *    Agent Team 的 **lead**（根 Session 的负责人，见 docs/tool-catalog.zh.md:2023）。
 */
export const SESSION_KINDS = ['standard', 'sideChat', 'superAgent'] as const
/**
 * 允许客户端从分叉 / 侧边任务口点名的档。
 * `superAgent` 是系统自建的前台总管（L0-L2 会话来路），不是用户能「分」出来的会话：
 * 分叉出来的副本没有接待/判定/派单的接线，挂在 `superAgent` 名下只会变成一条假前台。
 */
export const FORK_SESSION_KINDS = ['standard', 'sideChat'] as const
export type SessionKind = (typeof SESSION_KINDS)[number]

/** 会话文档上属于「分支这一族」的那三格（其余格由调用方原样带着走，这里不解读） */
export interface SessionForkFields {
  originSessionId: string | null
  sessionKind: SessionKind
  inheritedFromFork: boolean
}

/** 一份会话文档里被 fork 这一族看得见的部分（其余字段一概不动，所以是 Record 而不是新造一类文档） */
export type SessionLike = { id: string; title?: string; cwd?: string; group?: string } & Record<string, unknown>

/** 只认盘上真读到的值：坏档（别的类型、别的种类）退回「不是分支」这一档，不猜。 */
function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * 读一份会话的三格（缺省 = 这条不是分出来的）。
 * 为什么要有这一份而不是 `s.originSessionId ?? null` 到处写：
 * `null` 与 `undefined` 在盘上是两种形状（JSON 里 `undefined` 那格直接消失），
 * 界面与判据必须读到同一个读数 —— 归一化只在这一处做。
 */
export function forkFieldsOf(session: Record<string, unknown> | null | undefined): SessionForkFields {
  const kind = str(session?.sessionKind) as SessionKind
  return {
    originSessionId: str(session?.originSessionId) || null,
    sessionKind: SESSION_KINDS.includes(kind) ? kind : 'standard',
    inheritedFromFork: session?.inheritedFromFork === true,
  }
}

/** 这条会话是不是「分出来的」—— 判据只有一条：有没有来源（`sessionKind` 不是这一维） */
export function isForked(session: Record<string, unknown> | null | undefined): boolean {
  return forkFieldsOf(session).originSessionId !== null
}

/** 盘上反查：从 `originId` 分出去的那几条（只读用；模型里没有孩子那一格） */
export function forkedIdsOf(all: ReadonlyArray<Record<string, unknown>>, originId: string): string[] {
  const origin = String(originId || '')
  if (!origin) return []
  return all.filter((s) => forkFieldsOf(s).originSessionId === origin).map((s) => str(s.id)).filter(Boolean)
}

/** 三格的落档形状：分叉与侧边任务共用，差别只在 `sessionKind` 与那句标题 */
export interface ForkPlan {
  sessionKind: SessionKind
  originSessionId: string
  inheritedFromFork: boolean
  title: string
}

/**
 * 排一份分支的形状（纯函数，不发号也不写盘）。
 * 标题这一格有默认值是因为**两侧都得说出同一句话**：没给名字时读的人看到的必须是同一个标题，
 * 界面不能自己再拼一遍（那就会出现「HTTP 建的那条叫 A、界面建的那条叫 B」）。
 */
export function planFork(originSessionId: string, opts: { sessionKind?: SessionKind; title?: string } = {}): ForkPlan {
  const kind: SessionKind = SESSION_KINDS.includes((opts.sessionKind as SessionKind)) ? (opts.sessionKind as SessionKind) : 'standard'
  const given = str(opts.title).trim()
  return {
    sessionKind: kind,
    originSessionId: String(originSessionId || ''),
    inheritedFromFork: true,
    title: given || (kind === 'sideChat' ? '侧边任务' : '任务分支'),
  }
}

/**
 * 造出那条新会话的文档（`messages` 由调用方给：深拷贝、按新 id 逐条重写，判据在
 * `cloneForkMessages` —— 这里只负责把三格与身份拼齐，不做内容）。
 * 刻意**不带** `unread` / `blank` / `archived` / `version`：
 * ① 分支不是空白会话（它带着抄来的历史），`blank:true` 会让它像 ui-45 那样「只在被选中时才显示」；
 * ② 未读与归档是**这条会话自己的**状态，从来源抄过来就是把别人的历史写成它的（§1.6）。
 */
export function buildForkDoc(origin: SessionLike, plan: ForkPlan, id: string, messages: unknown[]): SessionLike {
  const now = Date.now()
  return {
    id,
    title: plan.title,
    createdAt: now,
    updatedAt: now,
    messages,
    originSessionId: plan.originSessionId,
    sessionKind: plan.sessionKind,
    inheritedFromFork: plan.inheritedFromFork,
    ...(str(origin.cwd) ? { cwd: str(origin.cwd) } : {}),
    ...(str(origin.group) ? { group: str(origin.group) } : {}),
  }
}

/** `buildForkSeed` 的旋钮（都在宿主那侧给；缺省值就是「最后 8 条 + 一句交接」） */
export interface ForkSeedOptions {
  /** 保留来源最后多少条历史当上下文；0 = 只给交接说明 */
  keepTail?: number
  /** 来源标题（只进交接说明，不参与判据） */
  originTitle?: string
  /** 来源会话自己的交接说明（宿主有就写；没有就只报条数） */
  handoff?: string
}

/**
 * 分支种子（对齐 DSH `buildForkSeed`）：**不抄全量历史**，只带「交接说明 + 尾巴」。
 *
 * 与 `cloneForkMessages` 的分工：
 *  - copy：从这一刻**原样继续**（一个字都不动，适合"接着刚才那句话说"）；
 *  - seed：从这一刻**接着干活**（来源已经做完的事不重做，工作区共享，细节靠 read 回读）。
 * 全量抄一份几百条的历史进新会话，第一轮就要把上下文烧在「重读旧账」上 ——
 * seed 买的是「不重复劳动」，不是「保留每一句原话」。
 *
 * 尾巴从 `tool` 消息开头会被切掉：孤立的工具回执没有对应的 assistant(tool_calls)，
 * 上游会 400（与 `repairDanglingToolCalls` 同一个契约）。
 */
export function buildForkSeed(
  originSessionId: string,
  messages: ReadonlyArray<MsgLike> | undefined,
  opts: ForkSeedOptions = {},
): MsgLike[] {
  const all = Array.isArray(messages) ? messages : []
  const keep = Math.max(0, Math.round(Number(opts.keepTail ?? 8)) || 0)
  let tail = keep > 0 ? all.slice(Math.max(0, all.length - keep)) : []
  while (tail.length && (tail[0] as Record<string, unknown>)?.role === 'tool') tail = tail.slice(1)
  const origin = str(originSessionId)
  const title = str(opts.originTitle).trim()
  const handoff = str(opts.handoff).trim()
  const head: Record<string, unknown> = {
    id: `seed_${origin}#0`,
    role: 'user',
    timestamp: Date.now(),
    content: [
      `[分支交接种子] 来源会话 ${origin}${title ? `「${title}」` : ''}，共 ${all.length} 条历史；这里只带最后 ${tail.length} 条。`,
      '工作区与来源共享：**已经做完的事不要重做**。需要细节就用 read 回读文件；不确定的地方先查，不要凭记忆重写。',
      handoff ? `来源会话的交接说明：${handoff}` : '',
    ].filter(Boolean).join('\n'),
  }
  return [head, ...cloneForkMessages(tail, `seed_${origin}`)]
}

/** 一条消息里带 id 的两类子件（工具卡与逐轮轨迹）—— 抄历史时它们的 id 也得换，否则两条会话的卡会互相覆盖 */
export interface MsgLike { id?: unknown; toolCalls?: unknown; trajectory?: unknown; [k: string]: unknown }

/**
 * 把来源那份历史抄成新会话自己的历史：**正文与顺序逐字照抄，只换 id**。
 *
 * 为什么要换 id 而不是原样复制：`workflow-engine/session-store.ts` 的 `findMessage` 与工具卡合并
 * 都按消息 id 在全量会话里找（同 id 原地覆盖那张卡）—— 抄来的 id 与来源相同，那么下一次工具卡
 * 更新就会落进**两条会话里先被找到的那一条**，表现为「在分支里干活，来源那条也被改」。
 * 子件（`toolCalls[].id` / `trajectory[].toolCalls[].id`）同理：那两层也按 id 认卡。
 *
 * 内容一个字节都不动：分支买的是「从这一刻继续」，不是「改写过去」。
 */
export function cloneForkMessages(
  messages: ReadonlyArray<MsgLike> | undefined,
  newId: string,
): MsgLike[] {
  const seed = `${str(newId)}#`
  let n = 0
  const next = (): string => `${seed}${++n}`
  const remapList = (list: unknown): unknown => {
    if (!Array.isArray(list)) return undefined
    return list.map((item) => {
      if (!item || typeof item !== 'object') return item
      const rec = item as Record<string, unknown>
      return rec.id === undefined ? rec : { ...rec, id: next() }
    })
  }
  return (Array.isArray(messages) ? messages : []).map((m) => {
    const src = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>
    const out: Record<string, unknown> = { ...src, id: next() }
    const tc = remapList(src.toolCalls)
    if (tc) out.toolCalls = tc
    if (Array.isArray(src.trajectory)) {
      out.trajectory = (src.trajectory as unknown[]).map((turn) => {
        if (!turn || typeof turn !== 'object') return turn
        const t = turn as Record<string, unknown>
        const inner = remapList(t.toolCalls)
        return inner ? { ...t, toolCalls: inner } : t
      })
    }
    return out
  })
}
