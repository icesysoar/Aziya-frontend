/**
 * takeover.ts — 「接管助手」租约内核（纯数据+纯函数，零 I/O/LLM/DOM）。
 * 语义：不是加消息通道，而是把「以这位助手身份说话」的权力暂移 —— 有约期间该助手不自动应答、
 * 该轮消息进待答收件箱；接管者发言仍署这位助手但必带 origin.takeover；人类可无条件 release，
 * 到期自动失效。
 * 三条决定：① 租约跨重启续存（用户改判「重启打断很麻烦」）—— 宿主落盘 snapshot/restore，开机水合，
 * 安全补偿仍是「人类无条件解除 + 到期失效」；内核零 I/O。② leaseId 不是安全边界（只有一把 mock 令牌），
 * 它解决归属：续期/代发必须出示，两个外部 agent 不互相顶租约。③ 收件箱有界（默认 50），满了丢最旧并如实计数。
 */

import {
  DEFAULT_TAKEOVER_MODE,
  takeoverModeRefusal,
  takeoverModeSpec,
  type TakeoverModeId,
} from './takeover-modes.ts'
import type { ToolCallStatus } from '../../tool/core/tool-call-record.ts'
/** 接管者自报的身份（界面显示 + 消息溯源用） */
export interface TakeoverController {
  id: string
  name: string
  /** 来源种类：mcp / skill / rest / ui …（缺省按 rest 显示） */
  kind?: string
}

export interface TakeoverLease {
  agentId: string
  leaseId: string
  controller: TakeoverController
  /** 接管缘由（界面 tooltip 与审计都读它） */
  note: string
  /**
   * 接管模式（P0 立形状，2026-09-29）。真相源 = `takeover-modes.ts` 的注册表。
   * 缺省 `delegate`，其语义与 2026-09-29 之前的接管逐字节相同：她这一轮不答、消息进收件箱。
   * **分流点还不读它**（下一步才接），所以注册表里未接线的模式在 `acquire` 就被拒 ——
   * 允许一个没人消费的模式落在租约上，等于让角标替一件没发生的事说话。
   */
  mode: TakeoverModeId
  acquiredAt: number
  expiresAt: number
  lastRenewAt: number
}

/** 投件时的形状（`at` 由内核盖上，调用方不给） */
export interface TakeoverPendingInput {
  channel: string
  /** 原发言人（通常是 'user'） */
  from: string
  body: string
  /** ui-61: 随件附上的图片。url 有两种正当形状 —— 已上传的 `/media/…` 与未上传但本轮
   *  能用的 `data:image/…;base64`。刻意可选且**不带空数组**：收件箱条目被既有消费者按
   *  精确形状读（同一条判据），多长一个键就是把旧断言全炸了。 */
  images?: { name: string; url: string }[]
}

/** 一条被接管分流下来的待答消息 */
export interface TakeoverPending extends TakeoverPendingInput {
  at: number
}

/**
 * 一条**待投递回浏览器**的代答（单聊接管）。
 * 为什么需要这条出件箱：单聊会话文档只有浏览器写（`session-store.ts` 300ms 整档 PUT），
 * 服务端往 `data/sessions/<id>.json` 追加会在下一轮 PUT 里被覆盖掉 —— 所以代答必须
 * 交回浏览器落盘，浏览器是唯一的写者。出件箱就是这一趟「回城」的中转。
 */
export interface TakeoverOutbound {
  sessionId: string
  body: string
  /**
   * 随消息附上的图片（，ui-61 的 inbound 同形状；渲染器读 `m.images` 原生画图）。
   * 生图/视频工作流的产出回聊天页走这里 —— 正文里只留叙述，不再依赖 markdown 图片
   * 在气泡里被渲染出来（那是另一条脆路）。
   */
  images?: { name: string; url: string }[]
  /**
   * 主动发起（，2026-09-27）：这条不是「回到某会话的代答」，而是**她主动找用户说话**。
   * 为什么必须单独一个标志：代答回到已存在会话；若目标会话不在盘上，真相是「这条回话丢了」
   * （要求大声报错）。而主动发起的正常形状恰恰是**还没有会话** —— 浏览器见 initiate
   * 就在本地为这位助手新建一个单聊会话（`meta.launchAgentId` 绑定）再投递。
   * 不设这个标志而靠「会话不存在就自动新建」兜底，会把 的真丢失伪装成新会话（§1.6）。
   */
  initiate?: boolean
  /** 主动发起时的会话标题建议（空 = 浏览器按助手名取） */
  title?: string
  /**
   * 条目种类（立，改判语义）：
   * `'process'` = 控制者还在干活的**工作行**（工具卡、进展叙述）；缺省 reply = 定稿正文。
   * 两者在界面上都是**同一种东西**：她的一条普通助手消息（气泡 + 工具卡 + 可折叠思考），
   * 区别只在「这一回合写完没有」—— 当年把 process 渲染成虚线「接管操作」行，
   * 用户 2026-09-28 明确否掉了：「要按照普通的形式显示，而不是用特殊的形式显示」。
   * 为什么还留着这个标志：它决定浏览器**并进当前回合**还是**另起一条并定稿**，
   * 这与未接管的 agent-loop「同一轮里工具调用与文本同条消息」的写法是同一件事。
   */
  kind?: 'reply' | 'process'
  /**
   * 工具名（process 条目的短标签）。起它不再是界面上的 chip（特殊行已经删），
   * 而是进「借其口」标记的悬浮说明里（「最近操作：xxx」）—— 完整形状看 `toolCalls` 那张卡。
   */
  tool?: string
  /**
   * 工具调用的完整形状（第②半 + 收拢成数组）。
   *
   * 形状刻意就是 `ToolCallRecord` 的一个子集（id/name/status/duration/details），浏览器
   * 拿到后并进那条消息的 `toolCalls` 数组 —— **复用未接管路径同一个 ToolCallCard 渲染器**
   * （status、耗时、可展开的输入输出、右栏轨迹自然都有）。两套渲染器必然长歪，一套渲染器
   * 则"对等"是结构上的事实而不是承诺。
   *
   * 不再限定 `kind:'process'`：接管期的一条消息就是「她的一次回合」，工具卡与正文落在同一条
   * 上才是普通形状。但**没给就一个字都不长**（旧消费者按精确形状 toEqual 读普通条目）。
   */
  toolCalls?: TakeoverToolCall[]
  /**
   * 思考文本（）：未接管的助手在气泡里有一条可折叠的「思考」（`ChatMessage.thinking`
   * / ReasoningRow 那一套）。接管要"按普通形式显示"，就得让控制器也能把这一份交给同一个
   * 渲染器 —— 而不是只有一句正文。上限同工具文本（外部给的东西，会原样进会话文档）。
   */
  thinking?: string
  /**
   * 本轮计量（）：未接管的气泡尾部有 Usage 胶囊（tokens / 耗时 / 轮数）。控制器若是
   * 远端模型，它才有这个数；给了就上屏，没给就不长键（界面对缺字段本来就会降级）。
   */
  usage?: TakeoverUsage
  /**
   * 这一条属于控制者这一回合里的第几轮（1 起，）。
   *
   * 为什么要有它：未接管的助手气泡里那条**思考链**是按轮交错的（`ChatMessage.trajectory`
   * → 思考行 → 工具卡 → 思考行 → …，`chat-dialog/Board.vue` 认的就是这份），而接管期没有
   * 轮号时浏览器只能落到消息级的扁平回退 —— 三次思考挤成一行、五张卡挤成一组，读起来像
   * 「它想了一遍、然后一口气做了五件事」，与它实际的做事顺序不符（用户要的是「与内部操作没区别」）。
   *
   * 没给就**不长这个键、也不长 trajectory**（继续走消息级扁平回退，与既有条目逐字节同形）。
   */
  turn?: number
  /**
   * 逐字续写（）：`true` = 这条的 `body` / `thinking` 是上一段的**继续**，浏览器原样
   * 接在后面，不插段落分隔。
   *
   * 为什么必须有：控制器把回答一段段流出来（未接管那边是 token 增量，`reportDelta` 直接追加），
   * 而缺省的合并语义是「两段叙述之间空一行」—— 拿它接 token 会把一句话洗成一行一个词。
   * 两种粒度都是真实存在的用法，所以给一个标志分开，而不是改缺省那条（改了旧消费者就漂）。
   */
  delta?: boolean
  /** 代答发生于哪一次接管（解除后浏览器仍能核对来源） */
  leaseId: string
  controllerName: string
  at: number
}

/**
 * 接管控制器上报的一次工具调用（）。
 * 上限都写在这里：这些字符串是**外部进程**给的，会原样落进会话文档并渲染上屏 ——
 * 不夹带长度上限等于让控制器往用户的会话里灌任意大的文本（`run_python` 一次 stdout
 * 就可能几十 MB）。超限截断并留标记，不静默丢弃。
 */
export interface TakeoverToolCall {
  /** 调用号：同一 callId 的后续条目会**覆盖**同一张卡片（running → success/failed） */
  id: string
  name: string
  /**
   * 状态（起与未接管**同一份五态**，见 `runtime/agent/tool-call-record.ts` 的
   * `ToolCallStatus`）。此前这里只认三态，而浏览器那侧的白名单早就是五态 —— 于是控制者
   * 报 `preparing`（还在排队）或 `stopped`（被中断）会被内核整条拒掉，界面只能把「还在排」
   * 画成绿勾或干脆报错误。五态分开的理由与内核一致：红了要指得出为什么，
   * 「被中断」既不是他的错也不是执行器的 bug（同族）。
   */
  status: ToolCallStatus
  duration?: number
  /**
   * 派发时刻（epoch ms，控制者那边实测的）。写它的唯一理由：进行中的那张卡片靠它**走秒**
   * （`ToolCallCard` 用 `startedAt` 算「已经等了多久」），只有 duration 时那条还在跑的调用
   * 既说不出开始时刻、也不能显示已经等了多久（A5 在同一条渲染器上）。
   */
  startedAt?: number
  /**
   * 这次调用属于第几轮（1 起）。界面上「思考链」那一屏是按轮交错渲染的
   * （`ChatMessage.trajectory` → 思考行 → 工具卡 → 思考行 → …），没有轮号就只能落到
   * 消息级的扁平回退（全部思考挤一行、全部卡片挤一张卡）—— 与控制者实际的做事顺序不符。
   */
  turn?: number
  details?: { input?: string; output?: string; error?: string }
}

const TC_ID_MAX = 64
const TC_NAME_MAX = 64
const TC_TEXT_MAX = 4000

/** 把外部给的字符串收进安全范围并截断（超长留 `…[截断]` 标记，不静默吞） */
function clip(s: unknown, max: number): string {
  const v = String(s ?? '')
  if (!v) return ''
  return v.length > max ? `${v.slice(0, max)}…[截断]` : v
}

/**
 * 控制器可上报的工具状态（补齐成与渲染层同五态）。
 * `satisfies` 只挡「写了个不存在的名字」，挡不住「渲染层多加了一态而这里漏了」——
 * 那一半由锁 `agent-takeover.test.ts` ⑦ 逐态验（拿 `ToolCallStatus` 的源码清单来比）。
 */
export const TOOL_CALL_STATUS = ['preparing', 'running', 'success', 'failed', 'stopped'] as const satisfies readonly ToolCallStatus[]

/**
 * 归一控制器上报的工具调用（）。返回 null = 这不是一条合法的调用记录，
 * 调用方**必须说出来而不是收下**（§1.6：打错字不该被悄悄放过）。
 */
export function normalizeTakeoverToolCall(raw: unknown): { call?: TakeoverToolCall; error?: string } {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'toolCall 必须是对象' }
  const o = raw as Record<string, unknown>
  const id = clip(o.id, TC_ID_MAX).trim()
  if (!id) return { error: 'toolCall.id 不能为空（同一 callId 覆盖同一张卡片，缺了就无从合并）' }
  const name = clip(o.name, TC_NAME_MAX).trim()
  if (!name) return { error: 'toolCall.name 不能为空（界面上要显示是哪件工具在跑）' }
  const statusRaw = String(o.status ?? '').trim()
  if (!statusRaw) return { error: `toolCall.status 不能为空，合法值：${TOOL_CALL_STATUS.join('/')}` }
  const status = (TOOL_CALL_STATUS as readonly string[]).includes(statusRaw)
    ? statusRaw as TakeoverToolCall['status']
    : undefined
  if (!status) return { error: `toolCall.status 不认识：${statusRaw}（合法值：${TOOL_CALL_STATUS.join('/')}）` }
  const d = (o.details && typeof o.details === 'object' ? o.details : undefined) as Record<string, unknown> | undefined
  const details = {
    ...(clip(d?.input, TC_TEXT_MAX) ? { input: clip(d?.input, TC_TEXT_MAX) } : {}),
    ...(clip(d?.output, TC_TEXT_MAX) ? { output: clip(d?.output, TC_TEXT_MAX) } : {}),
    ...(clip(d?.error, TC_TEXT_MAX) ? { error: clip(d?.error, TC_TEXT_MAX) } : {}),
  }
  const durRaw = Number(o.duration)
  // startedAt / turn 都是「给了就想让它显示」的读数，非数/负数一律**点名拒**而不是当没给 ——
  // 悄悄吞掉的话，界面上那条进行中的调用说不出开始时刻，而控制者以为自己报过（§1.6）。
  const bad: string[] = []
  const startedRaw = Number(o.startedAt)
  if (o.startedAt !== undefined && o.startedAt !== null && (!Number.isFinite(startedRaw) || startedRaw <= 0)) bad.push(`startedAt=${String(o.startedAt)}`)
  const turnRaw = Number(o.turn)
  if (o.turn !== undefined && o.turn !== null && (!Number.isFinite(turnRaw) || turnRaw < 1)) bad.push(`turn=${String(o.turn)}`)
  if (bad.length) return { error: `toolCall 字段不合法：${bad.join('、')}（startedAt 是 epoch 毫秒正数，turn 是从 1 起的轮号）` }
  return {
    call: {
      id, name, status,
      ...(Number.isFinite(durRaw) && durRaw >= 0 ? { duration: Math.round(durRaw) } : {}),
      ...(Number.isFinite(startedRaw) && startedRaw > 0 ? { startedAt: Math.round(startedRaw) } : {}),
      ...(Number.isFinite(turnRaw) && turnRaw >= 1 ? { turn: Math.round(turnRaw) } : {}),
      ...(Object.keys(details).length ? { details } : {}),
    },
  }
}

export interface TakeoverOutboundInput {
  sessionId: string
  /**
   * 可省：**只报工具卡**（一句话都没有）是合法调用 —— 未接管那边"卡片先上屏、正文后到"
   * 就是正常态，内核的 `outboundHasContent` 也按「正文 / 卡片 / 思考 三者之一」判。
   * 存进出件箱的那一份（`TakeoverOutbound.body`）仍然是必填字符串，不改变落盘形状。
   */
  body?: string
  initiate?: boolean
  title?: string
  kind?: 'reply' | 'process'
  tool?: string
  /** 见 TakeoverToolCall —— 只在合法时收，不合法一律拒并点名（/） */
  toolCall?: unknown
  /** 见 TakeoverOutbound.toolCalls —— 数组，逐项归一；非数组即拒 */
  toolCalls?: unknown
  /** 见 TakeoverOutbound.thinking */
  thinking?: unknown
  /** 见 TakeoverOutbound.usage */
  usage?: unknown
  /** 见 TakeoverOutbound.turn —— 非正整数一律拒并点名 */
  turn?: unknown
  /** 见 TakeoverOutbound.delta —— 只认显式 true */
  delta?: unknown
  /** 见 TakeoverOutbound.images —— 随件图片（：生图/视频回聊天页的原生载体），不合法整条拒前先弃坏件 */
  images?: unknown
}

/**
 * 控制器上报的本轮计量（）。未接管的气泡尾部本来就有 Usage 胶囊（tokens/耗时/轮数），
 * 接管期这个数只有控制器拿得着（模型在它那边跑），所以给它一条结构化的路，
 * 而不是让人话里那句「用了 1200 token」当唯一载体。
 */
export interface TakeoverUsage {
  input?: number
  output?: number
  durationMs?: number
  steps?: number
  model?: string
  /**
   * 内核/控制器循环步数 = LLM 往返次数（补）。未接管那侧这一格是 `lib/chat-stats`
   * 里「几轮」的唯一来源，缺它则接管期那条回答底下报不出轮数 —— 而「几轮」正是用户判断
   * 「它做了多少件事」的读数（工具卡数的是件数，不是轮数，两格各说各的事）。
   */
  rounds?: number
  /** 参与折叠的真请求数（rounds 缺席时的降级读数） */
  requests?: number
  /** 思考 token（上游报了才有；没报就不写，不伪造 0） */
  reasoning?: number
  /**
   * 这一回合**是怎么结束的**（与 `ChatMessage.usage.stopped` 同一份枚举）。
   * 未接管那边刻意留着它：被轮次上限截断的回合可能只干了一半，界面若只说「完成」，
   * 用户就会拿半截当成品（§1.6 的界面版）。接管期同样会有「跑到一半我放弃了」这种事实。
   */
  stopped?: 'completed' | 'max_turns' | 'aborted' | 'error'
}

const TC_LIST_MAX = 32
const THINKING_MAX = 8000
/** 与 `ChatMessage.usage.stopped` 同一份枚举（session-store.ts 声明、这里消费；锁逐值对账） */
const USAGE_STOPPED = ['completed', 'max_turns', 'aborted', 'error'] as const

/**
 * 归一一批工具调用（）：逐项走同一把 `normalizeTakeoverToolCall`。
 * **一件不合格就整批拒**并点名第几件 —— 「丢掉坏的那条继续收好的」会让控制器以为自己报了
 * 5 件、界面只有 4 件，而这种差额没人会去数（§1.6）。同 id 后到的覆盖先到的，
 * 与界面上 running → success 用同一张卡片的合并语义同构。
 */
function normalizeTakeoverToolCalls(raw: unknown): { calls?: TakeoverToolCall[]; error?: string } {
  if (raw === undefined || raw === null) return {}
  if (!Array.isArray(raw)) return { error: 'toolCalls 必须是数组' }
  if (!raw.length) return { calls: [] }
  if (raw.length > TC_LIST_MAX) {
    return { error: `toolCalls 一次最多 ${TC_LIST_MAX} 件（当前 ${raw.length}）—— 分批上报，界面上不会一次塞进几十张卡` }
  }
  const out: TakeoverToolCall[] = []
  for (let i = 0; i < raw.length; i++) {
    const r = normalizeTakeoverToolCall(raw[i])
    if (r.error) return { error: `toolCalls[${i}] ${r.error}` }
    if (!r.call) return { error: `toolCalls[${i}] 不能为空（要 {id,name,status}）` }
    const at = out.findIndex((x) => x.id === r.call!.id)
    if (at >= 0) out[at] = r.call
    else out.push(r.call)
  }
  return { calls: out }
}

/**
 * 归一本轮计量（）。给了就必须是数：非数/负数**拒并点名**，不静默当「没给」——
 * 控制器报了 `usage` 就是想让它上屏，把数字吞掉是最难查的那种失真。
 */
export function normalizeTakeoverUsage(raw: unknown): { usage?: TakeoverUsage; error?: string } {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'usage 必须是对象' }
  const o = raw as Record<string, unknown>
  const bad: string[] = []
  const num = (k: string): number | undefined => {
    if (o[k] === undefined || o[k] === null) return undefined
    const n = Number(o[k])
    if (!Number.isFinite(n) || n < 0) {
      bad.push(`${k}=${String(o[k])}`)
      return undefined
    }
    return Math.round(n)
  }
  const input = num('input')
  const output = num('output')
  const durationMs = num('durationMs')
  const steps = num('steps')
  const rounds = num('rounds')
  const requests = num('requests')
  const reasoning = num('reasoning')
  const model = clip(o.model, TC_NAME_MAX).trim()
  // stopped 是一份闭集枚举，不是自由文本：认不出就**点名拒**，不悄悄当「没给」——
  // 控制器报了 aborted 而界面上什么都不说，等于把「这一回合是怎么结束的」这条读数丢掉。
  let stopped: TakeoverUsage['stopped'] | undefined
  if (o.stopped !== undefined && o.stopped !== null && String(o.stopped).trim() !== '') {
    const s = String(o.stopped).trim()
    if ((USAGE_STOPPED as readonly string[]).includes(s)) stopped = s as TakeoverUsage['stopped']
    else bad.push(`stopped=${s}（合法值：${USAGE_STOPPED.join('/')}）`)
  }
  if (bad.length) return { error: `usage 字段不是非负数：${bad.join('、')}（形状 {input,output,durationMs,steps,rounds,requests,reasoning,model,stopped}）` }
  const u: TakeoverUsage = {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(steps !== undefined ? { steps } : {}),
    ...(rounds !== undefined ? { rounds } : {}),
    ...(requests !== undefined ? { requests } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(model ? { model } : {}),
    ...(stopped !== undefined ? { stopped } : {}),
  }
  return Object.keys(u).length ? { usage: u } : {}
}

/** 思考文本收口（）：控制器给的，会原样进会话文档并渲染成折叠行 —— 夹上限，不静默吞 */
function normalizeTakeoverThinking(raw: unknown): { thinking?: string; error?: string } {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'string') return { error: 'thinking 必须是字符串' }
  const v = raw.trim()
  if (!v) return {}
  return { thinking: clip(v, THINKING_MAX) }
}

export interface TakeoverRelease {
  ok: boolean
  reason?: string
  released: TakeoverLease | null
}

export interface TakeoverOpResult<T = TakeoverLease> {
  ok: boolean
  reason?: string
  /**
   * 请求内容不合规（400 级：缺 agentId / 名字不合格）—— 与「已被他人接管」（409）分开报。
   * 调用方（REST 路由）据此选状态码：把「你填错了」报成 409，会把人往「等会儿重试」上引。
   */
  badRequest?: boolean
  data?: T
}

export interface TakeoverView {
  active: boolean
  /**
   * 接管者的**登记 id**（只在真有租约时发）。光有名字不够用：登记表允许改名，而
   * 「这次接管归谁」必须按 id 认 —— 按名字认的话，改一次名就把界面与分色的归属全打散。
   * 它不是凭据（凭据是 leaseId / 口令），只是「是谁」的稳定指称。
   */
  controllerId?: string
  controllerName?: string
  controllerKind?: string
  /**
   * 接管模式（真相源 = `takeover-modes.ts`）。**只在真有租约时发**，与 `tone` 同一口径 ——
   * 没人在接管却带一个模式名，界面就会写出「接管 · 代答」那种半句话。
   * 前端镜像 `types/index.ts` 的 `AgentTakeoverView` 必须跟着补这个键（有锁逐键对账）。
   */
  mode?: TakeoverModeId
  note?: string
  /** 剩余秒数（向上取整；无租约 = 0） */
  secondsLeft?: number
  /** 待答收件箱条数（被接管期间本来会叫醒她的消息） */
  pendingCount?: number
  /** 待投递回浏览器的代答条数（单聊接管；浏览器是唯一写会话文档的人） */
  outboundCount?: number
  /** 因两条队列满被丢弃的累计条数（**收件箱 + 出件箱之和**；0 = 一条没丢） */
  droppedCount?: number
  /** 其中**收件箱**丢的（= 接管者一直没来取，你说的话没了） */
  pendingDroppedCount?: number
  /** 其中**出件箱**丢的（= 浏览器没在搬，她的动作记录进不了对话框；那 29 条是这一侧） */
  outboundDroppedCount?: number
  /**
   * 接管分色档位（1..TAKEOVER_TONES；`assignTakeoverTones` 在名册装配处盖）。
   * 用户 2026-09-28：「颜色区分按接管人来区分 —— 同个接管多个 = 同一个颜色，另一个 agent 才是另外的颜色」。
   * 故档位**跟接管人走**：同一接管人麾下多位助手同色、不同接管人不撞档；由服务端一次算清，
   * 前端各面只读（同一助手在 9 个身份面上不可能分叉）。未接管时不发该字段。
   */
  tone?: number
}

export interface TakeoverStore {
  /** 当前有效租约（读时顺带判过期） */
  get: (agentId: string) => TakeoverLease | null
  isTaken: (agentId: string) => boolean
  /** 取得接管权；已有有效租约 ⇒ 拒绝（互斥是这功能的全部意义） */
  acquire: (agentId: string, opts: { controller: TakeoverController; note?: string; ttlMs?: number; mode?: TakeoverModeId }) => TakeoverOpResult
  /** 续期；leaseId 不匹配即拒（防两个外部 agent 互相顶） */
  renew: (agentId: string, leaseId: string, ttlMs?: number) => TakeoverOpResult
  /**
   * 按**登记身份**续期（，用户 2026-09-29：「已经注册的 Agent 能自己续他自己的约…
   * 他不可能去续约其他人的」）。口令由宿主侧（`mock/takeover-registry.ts`）验完才走到这里，
   * 本函数只做一件事：核对「这份约确实是这个人接的」。
   * 它是 `renew` 的**并列第二条凭据路，不是替代** —— 没有登记的接管者仍只能出示 leaseId，
   * 那条路的语义与拒因一字未动。
   */
  renewByController: (agentId: string, controllerId: string, ttlMs?: number) => TakeoverOpResult
  /**
   * 解除。**不带 leaseId = 人类无条件解除**，永远成功；带 leaseId 则必须是当前持有者。
   * 返回被解除的租约（没有租约时 released:null，仍算 ok —— 幂等）。
   */
  release: (agentId: string, leaseId?: string) => TakeoverRelease
  /** 全部有效租约（按取得时间升序） */
  list: () => TakeoverLease[]
  /** 分流入口：本轮本来会叫醒这位助手的消息，改投待答收件箱 */
  enqueue: (agentId: string, item: TakeoverPendingInput) => void
  /** 读取待答（缺省不清空；drain=true 取走即清，供接管者「拉一次处理一次」） */
  pending: (agentId: string, opts?: { drain?: boolean }) => TakeoverPending[]
  /** 代答投递入口（控制器 → 出件箱；`leaseId` 由内核按当前租约盖上） */
  enqueueOutbound: (agentId: string, item: TakeoverOutboundInput) => TakeoverOpResult<TakeoverOutbound>
  /** 取回待投递给浏览器的代答（浏览器轮询用；drain=true 取走即清） */
  outbound: (agentId: string, opts?: { drain?: boolean }) => TakeoverOutbound[]
  /** 给 roster 的视图（刻意不含 leaseId：那是持有者凭据，不发给界面） */
  viewOf: (agentId: string) => TakeoverView
  /** 全员清空（测试/「退出接管模式」用） */
  clear: () => void
  /**
   * 忘掉某位助手的一切接管态（租约 + 收发两箱 + 丢件计数）——**删助手时必须调**。
   * 不调会留两件活证据在盘上：① 一条没人能续/能解的租约（只能等 TTL 闹钟自然到期才消失）；
   * ② 一封没人认领的代答出件箱（浏览器按 agentId 复用会话，已删 id 不在名册 ⇒ 这堆代答永远送不到）。
   * 2026-09-28 真机实测抓到：删探针助手后 `takeover-state.json` 的 outboxes 里仍留着它的条目。
   */
  forget: (agentId: string) => void
  /**
   * 落盘快照（跨重启续存用）——**纯数据、零 I/O**，写盘归宿主。引用内部结构（宿主即时序列化）。
   */
  snapshot: () => TakeoverSnapshot
  /**
   * 水合快照（宿主开机调用；返回恢复的租约条数）。防御式：坏档/形状错 ⇒ 一条不恢复，
   * 绝不许把后端带崩；**已过期的租约一律丢**（死租约不复活）。
   * 水合**不触发** onChange：盘上就是它读来的那份，不必回写。
   */
  restore: (doc: unknown) => number
}

/**
 * 跨重启续存的整份状态（）——形状即盘上文档 `data/memory-state/takeover-state.json`。
 * 含租约（凭据 leaseId 与到期时刻原样）、待答收件箱、代答出件箱、丢件计数：
 * 只续租约而不续两个队列的话，「谁在接管」留住了、「她没答的问题」与「控制者已答的话」却没了。
 */
export interface TakeoverSnapshot {
  leases: TakeoverLease[]
  inboxes: Record<string, TakeoverPending[]>
  outboxes: Record<string, TakeoverOutbound[]>
  dropped: Record<string, number>
  /** 出件箱那一侧的丢弃数（老快照里没这一格 ⇒ 水合时从 0 起，不猜） */
  droppedOutbound?: Record<string, number>
}

/** 宿主提供的定时器（内核刻意不自己碰 setTimeout —— 见下方两条注入理由） */
export interface TakeoverTimer {
  set: (fn: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

export interface TakeoverStoreOptions {
  /** 毫秒时钟（单测注入） */
  now?: () => number
  /** 缺省租约时长（默认 15 分钟） */
  defaultTtlMs?: number
  /** 单次续期/接管的时长上限（默认 2 小时，防「永久占号」） */
  maxTtlMs?: number
  /** 每助手待答收件箱上限（默认 50） */
  pendingLimit?: number
  /** 每助手代答出件箱上限（默认 20；浏览器离线太久就丢最旧并计数） */
  outboundLimit?: number
  /** 租约 id 发生器（单测注入以求确定性） */
  newId?: () => string
  /**
   * 到期闹钟的定时器（缺省 = 完全不武装，行为与 之前逐字一致）。
   * 为什么做成注入而不是内核自己调 setTimeout：① 本模块的单测靠注入 `now` 得到完全
   * 确定性，若自己 new 真定时器，测试就得靠 sleep 猜（且会漏真句柄）；② 浏览器侧
   * 若装载本内核，不该悄悄留下一个拖住页面的计时器。宿主注入时请 `unref`，
   * 否则一条 2 小时租约会吊住 Node 进程退出。
   */
  timer?: TakeoverTimer
  /**
   * 租约**自然到期**的通知口 —— 惰性回收（`live()` 读到才算死）没有事件源，
   * 于是「外部 agent 拿了租约后静默消失」会让界面角标一路挂着「正被接管」。
   * 显式解除不走这里（那条路有自己的响应与推送）。
   */
  onExpire?: (agentId: string, lease: TakeoverLease) => void
  /**
   * 状态**真变更**后的通知口（跨重启续存用）：宿主在这里落盘 `snapshot()`。
   * 只在真的变了时响 —— 空取件、纯读、水合都不响（否则浏览器每 5s 一轮的空轮询
   * 会变成每 5s 一次写盘）。内核不 await 它的返回值，也不替它做 I/O。
   */
  onChange?: () => void
}

const DEFAULT_TTL_MS = 15 * 60 * 1000
const MAX_TTL_MS = 2 * 60 * 60 * 1000
const PENDING_LIMIT = 50
/**
 * 出件箱上限从 20 提到 200（，2026-10-12 实测之后改的）。
 *
 * 20 这一格是"接管 = 一问一答"那个年代定的。现在一次真回合会长出一整屏过程：实测一轮
 * 18 件工具的能力清点 ⇒ 镜像每件两段（running + 终态）= 36 条，再加控制者自己报的思考与叙述，
 * 而**那一刻没有浏览器在取**（出件箱只有浏览器会搬空）—— 结果 `droppedCount` 涨到 29，
 * 丢掉的正是「每个动作都有操作记录」要留下的东西。
 * 仍然要有上限（无界增长 = 一个长期接管的助手迟早把内存吃掉，设计决定 ③ 那句话一字未改），
 * 但上限要按"一整回合的过程都在屏上"来量，而不是按"一问一答"来量。
 */
const OUTBOUND_LIMIT = 200

/** 收件箱随件图片的上限（一条消息带 8 张以上是误用，不是用法） */
const PENDING_IMAGES_LIMIT = 8

/**
 * 收件箱「随件图片」的归一 —— **唯一谓词口**：路由投件（浏览器交件）与开机水合（读盘上快照）
 * 必须共读这一份。两处各写一份迟早漂移，而漂移的后果是具体的：ui-61 当初只把图片接在
 * **活路径**上，于是重启一次，控制器要看的图就没了，而计数照报「已转交」。
 *
 * url 只认两种正当形状：已上传的 `/media/…` 与未上传但本轮可用的 `data:image/…;base64`。
 * 不合格的条目**不静默吞** —— 返回 dropped 计数给调用方说出来（§1.6 送达才算送到）。
 */
export function normalizeTakeoverImages(raw: unknown): { images: { name: string; url: string }[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : []
  const images: { name: string; url: string }[] = []
  for (const im of list.slice(0, PENDING_IMAGES_LIMIT)) {
    const url = String((im && (im.url || im.dataUrl)) || '')
    if (!url || (!url.startsWith('/media/') && !/^data:image\//.test(url))) continue
    images.push({ name: String((im && im.name) || '图片'), url })
  }
  return { images, dropped: Math.max(0, list.length - images.length) }
}

/**
 * 出件箱条目「有没有可投递的内容」的唯一判据：正文 / 工具卡 / 思考 三者之一。
 * `enqueueOutbound` 用它拒空，开机水合也必须用它 —— 此前水合只认 body，于是
 * **只有工具卡没有正文**的 process 条目（正是控制器还在干活时那种）会在重启时被丢掉，
 * 而 `enqueueOutbound` 明确允许它进来（未接管那边「卡片先上屏、正文后到」是正常态）。
 */
export function outboundHasContent(x: { body?: unknown; toolCalls?: unknown; thinking?: unknown }): boolean {
  if (String(x.body ?? '').trim()) return true
  if (Array.isArray(x.toolCalls) && x.toolCalls.length) return true
  return !!String(x.thinking ?? '').trim()
}

export function createTakeoverStore(opts: TakeoverStoreOptions = {}): TakeoverStore {
  const now = opts.now || (() => Date.now())
  const defaultTtl = Number(opts.defaultTtlMs) > 0 ? Number(opts.defaultTtlMs) : DEFAULT_TTL_MS
  const maxTtl = Number(opts.maxTtlMs) > 0 ? Number(opts.maxTtlMs) : MAX_TTL_MS
  const limit = Number(opts.pendingLimit) > 0 ? Number(opts.pendingLimit) : PENDING_LIMIT
  const outboundLimit = Number(opts.outboundLimit) > 0 ? Number(opts.outboundLimit) : OUTBOUND_LIMIT
  let seq = 0
  const newId = opts.newId || (() => `tk${Date.now().toString(36)}-${(++seq).toString(36)}`)

  const leases = new Map<string, TakeoverLease>()
  const inboxes = new Map<string, TakeoverPending[]>()
  /** 代答出件箱（控制器 → 浏览器），与待答收件箱分得很清：方向不同、消费者不同 */
  const outs = new Map<string, TakeoverOutbound[]>()
  const dropped = new Map<string, number>()
  /**
   * **两条队列的丢弃要分开数**（2026-10-24 从 WQ 群那两条读数里查出来的假读数）：
   * `dropped` 此前同时吃收件箱与出件箱两处，而界面那句写的是「收件箱满已丢 N 条」——
   * 实测那 29 条其实是**出件箱**（过程记录没被浏览器搬走）。两件事的下一步完全不同：
   * 收件箱丢 = 接管者一直没来取，你说的话没了；出件箱丢 = 她的动作记录进不了对话框。
   * 合成一个数就是拿一个数字替两件事说话。`droppedCount` 保持**两者之和**（老消费者与
   * 那把锁的口径不变），新的两格是拆开的那一份。
   */
  const droppedOutbound = new Map<string, number>()
  const timer = opts.timer || null
  const onExpire = opts.onExpire || null
  /** ：真变更通知口（宿主在这里落盘；纯读/空取件/水合都不响） */
  const notifyChange = () => opts.onChange?.()

  /** agentId → 已武装的闹钟（同一助手至多一只；续期即改挂） */
  const alarms = new Map<string, { handle: unknown; expiresAt: number }>()

  function disarmAlarm(agentId: string) {
    const a = alarms.get(agentId)
    if (!a) return
    alarms.delete(agentId)
    timer?.clear(a.handle)
  }

  /**
   * 挂一只「到点自己醒」的闹钟（）。按 **expiresAt 认账**而不是按 leaseId：
   * 续期改的是同一条租约的 expiresAt，老那只闹钟到点必须静音 —— 若它照喊，
   * 就会在新租约还活着的时候把角标摘掉（把假警报换成真漏报，更糟）。
   */
  function armAlarm(agentId: string, expiresAt: number) {
    if (!timer) return
    disarmAlarm(agentId)
    const handle = timer.set(() => {
      alarms.delete(agentId)
      const l = leases.get(agentId)
      if (!l || l.expiresAt !== expiresAt) return
      leases.delete(agentId)
      notifyChange()
      onExpire?.(agentId, l)
    }, Math.max(0, expiresAt - now()))
    alarms.set(agentId, { handle, expiresAt })
  }

  /**
   * 过期即删（惰性回收：读到才算活着）。缺省不挂后台定时器 ⇒ 单测完全确定性；
   * 但惰性回收**没有事件源**，所以宿主必须注入 `timer` + `onExpire`，否则租约静默到期
   * 时没人推送，界面角标会一直挂着「正被接管」（）。
   */
  function live(agentId: string): TakeoverLease | null {
    const l = leases.get(agentId)
    if (!l) return null
    if (l.expiresAt <= now()) {
      leases.delete(agentId)
      notifyChange() // 惰性回收也是真变更（盘上那份不许留着死租约）
      return null
    }
    return l
  }

  function clampTtl(ttlMs?: number): number {
    const n = Number(ttlMs)
    if (!Number.isFinite(n) || n <= 0) return defaultTtl
    return Math.min(Math.floor(n), maxTtl)
  }

  /**
   * 两条凭据路（leaseId / 登记身份）共用的续期动作 —— 抽出来是为了让「凭什么续上」之后
   * 发生的事**只有一份实现**：挂闹钟、推 expiresAt、响 onChange。两处各写一份的话，
   * 下一处到期闹钟的 bug 就只会在其中一条路上被修（那条按 expiresAt 认账的判据同理）。
   */
  function applyRenew(held: TakeoverLease, ttlMs?: number): TakeoverOpResult {
    held.lastRenewAt = now()
    held.expiresAt = held.lastRenewAt + clampTtl(ttlMs)
    armAlarm(held.agentId, held.expiresAt)
    notifyChange()
    return { ok: true, data: held }
  }

  return {
    get: live,
    isTaken: (agentId) => live(agentId) !== null,

    acquire(agentId, { controller, note, ttlMs, mode }) {
      const id = String(agentId || '').trim()
      if (!id) return { ok: false, badRequest: true, reason: '缺少 agentId' }
      const held = live(id)
      if (held) {
        return {
          ok: false,
          reason: `${id} 已被「${held.controller.name}」接管，剩余 ${Math.max(0, Math.ceil((held.expiresAt - now()) / 1000))} 秒；须先解除再接管`,
        }
      }
      // 名字先归一（内部空白折叠成单空格）再校验：界面/审计里不会出现断行怪名
      const cname = String(controller?.name || '').replace(/\s+/g, ' ').trim()
      if (!cname) return { ok: false, badRequest: true, reason: '接管者必须自报 name（界面与审计都要能指出是谁）' }
      // 软件名闸只对「人/agent 自报的名字」生效。用户 2026-10-22 把登记口改成按软件登记之后，
      // `kind:'app'` 那条的 name **就是软件名**（「Qoder」「Trae」）—— 再拿这道闸去拒它，
      // 等于新形状自己把自己锁死：登记得过、约接不上。审计那一头仍然指得出人：条目 id + 软件名。
      const ck = String(controller?.kind || '').trim().toLowerCase()
      if (ck !== 'app' && isJunkControllerName(cname)) {
        return {
          ok: false,
          badRequest: true,
          reason: `controller.name 「${cname}」是软件/工具名 —— 请写你自己 agent 的名字（界面与审计都要能指出是谁在接管）`,
        }
      }
      const at = now()
      // 模式把关（P0 立形状）：未知名与**已注册但还没接线**的模式都在这里拒（400 级 = 你填错了，
      // 不是「等会儿重试」）。放过未接线的模式 = 租约带一个没人消费的名字，而角标与横幅会
      // 替一件还没发生的事说话（§1.6）—— 所以宁可现在拒，等分流点真的按它走再放开。
      const modeRefusal = takeoverModeRefusal(mode)
      if (modeRefusal) return { ok: false, badRequest: true, reason: modeRefusal }
      const lease: TakeoverLease = {
        agentId: id,
        leaseId: newId(),
        controller: { id: String(controller.id || cname), name: cname, kind: controller.kind ? String(controller.kind) : 'rest' },
        note: String(note || '').trim(),
        mode: takeoverModeSpec(mode).id,
        acquiredAt: at,
        expiresAt: at + clampTtl(ttlMs),
        lastRenewAt: at,
      }
      leases.set(id, lease)
      armAlarm(id, lease.expiresAt)
      notifyChange()
      return { ok: true, data: lease }
    },

    renew(agentId, leaseId, ttlMs) {
      const held = live(String(agentId || ''))
      if (!held) return { ok: false, reason: '当前没有有效租约可续（已过期或从未接管）' }
      if (!leaseId || held.leaseId !== String(leaseId)) return { ok: false, reason: 'leaseId 不匹配：不是本次接管的持有者' }
      return applyRenew(held, ttlMs)
    },

    renewByController(agentId, controllerId, ttlMs) {
      const held = live(String(agentId || ''))
      if (!held) return { ok: false, reason: '当前没有有效租约可续（已过期或从未接管）' }
      const cid = String(controllerId || '').trim()
      if (!cid) return { ok: false, badRequest: true, reason: '缺少 controllerId —— 按登记身份续期要说清是谁在续' }
      // 拒因点名「这份约是谁接的」：只回一句「无权续期」会让人去试第二个名字，
      // 而真相是「你找错人了，让本人来续或请人解除」。
      if (held.controller.id !== cid) {
        return {
          ok: false,
          reason: `这份约是「${held.controller.name}」（id=${held.controller.id}）接的，「${cid}」续不了 —— 请让他自己续，或先在界面解除`,
        }
      }
      return applyRenew(held, ttlMs)
    },

    release(agentId, leaseId): TakeoverRelease {
      const id = String(agentId || '')
      const held = leases.get(id) || null
      if (held && held.expiresAt <= now()) {
        leases.delete(id)
        disarmAlarm(id)
        notifyChange() // 到期即删也是真变更（这条路上原本会悄悄留着死租约）
        return { ok: true, released: null }
      }
      if (!held) return { ok: true, released: null }
      // 人类优先：不出示 leaseId 就无条件解除（这条不对称是本功能的安全底线 ——
      // 外部 agent 可以把助手占走，但不能把用户锁在自己之外）
      if (leaseId && held.leaseId !== String(leaseId)) return { ok: false, reason: 'leaseId 不匹配，无法解除他人接管', released: null }
      leases.delete(id)
      disarmAlarm(id)
      notifyChange()
      return { ok: true, released: held }
    },

    list() {
      const at = now()
      const out: TakeoverLease[] = []
      let expiredCount = 0
      for (const [id, l] of [...leases.entries()]) {
        if (l.expiresAt <= at) { leases.delete(id); expiredCount++; continue }
        out.push(l)
      }
      if (expiredCount) notifyChange()
      return out.sort((a, b) => a.acquiredAt - b.acquiredAt)
    },

    enqueue(agentId, item) {
      const id = String(agentId || '')
      const box = inboxes.get(id) || []
      // ui-61: 单聊交件也可以带图。**只有真带图才长这个键** —— 收件箱条目被既有消费者
      // 按精确形状读（同一条判据），多挂一个 `images: []` 就是把旧断言全炸了。
      box.push({
        channel: String(item?.channel || ''),
        from: String(item?.from || 'user'),
        body: String(item?.body ?? ''),
        at: now(),
        ...(Array.isArray(item?.images) && item.images.length ? { images: item.images } : {}),
      })
      // 有界 + 如实计数：满了丢最旧，但 dropped 会在视图与收件箱响应里露出来
      if (box.length > limit) {
        const over = box.length - limit
        box.splice(0, over)
        dropped.set(id, (dropped.get(id) || 0) + over)
      }
      inboxes.set(id, box)
      notifyChange()
    },

    pending(agentId, o) {
      const id = String(agentId || '')
      const box = inboxes.get(id) || []
      const copy = box.slice()
      // 空箱取件不算变更（否则浏览器每 5s 一轮的空轮询 = 每 5s 一次写盘）
      if (o?.drain && box.length) { inboxes.set(id, []); notifyChange() }
      return copy
    },

    enqueueOutbound(agentId, item) {
      const id = String(agentId || '')
      // 出件箱必须认租约：没有有效租约就没有「谁在替她说话」，代答无处归属
      const lease = live(id)
      if (!lease) return { ok: false, reason: `${id} 当前未被接管，代答无处归属（先 POST /takeover）` }
      const sessionId = String(item?.sessionId || '').trim()
      // 主动发起（）本就没有目标会话；代答必须有 —— 不许把「她没有会话可回」静默变成新建
      const initiate = item?.initiate === true
      if (!sessionId && !initiate) {
        return { ok: false, reason: 'sessionId 不能为空：代答要回到她来的那个会话（主动发起请传 initiate:true）' }
      }
      const body = String(item?.body ?? '')
      // ：只有 process 才长 kind/tool 两个键 —— 普通代答的条目形状被旧消费者按精确形状读
      // （`agent-takeover.test.ts` 里 toEqual 钉着），缺省 reply 不许冒这两个键。
      const tool = String(item?.tool || '').trim()
      const isProcess = item?.kind === 'process'
      // ：工具卡 / 思考 / 计量三种「过程内容」逐件归一，**一件不合格整条拒**并点名为什么 ——
      // 控制器以为自己报了 5 件、界面只有 4 件，这种差额没人会去数（§1.6）。
      // 单件 `toolCall`（的老形状）与 `toolCalls` 归并成**一个**数组再进出件箱：
      // 一份事实两个表示就是 §0 硬规则 2 的反例。
      const one = normalizeTakeoverToolCall(item?.toolCall)
      if (one.error) return { ok: false, reason: `toolCall 被拒：${one.error}` }
      const many = normalizeTakeoverToolCalls(item?.toolCalls)
      if (many.error) return { ok: false, reason: `toolCalls 被拒：${many.error}` }
      const th = normalizeTakeoverThinking(item?.thinking)
      if (th.error) return { ok: false, reason: `thinking 被拒：${th.error}` }
      const us = normalizeTakeoverUsage(item?.usage)
      if (us.error) return { ok: false, reason: `usage 被拒：${us.error}` }
      // 轮号与「逐字续写」两个标志同 toolCall 一样**不合法就整条拒并点名**：
      // 控制器报了 turn:0 而界面上落成扁平回退，它只会以为「轨迹没生效是前端的事」。
      const turnRaw = Number(item?.turn)
      if (item?.turn !== undefined && item.turn !== null && (!Number.isFinite(turnRaw) || turnRaw < 1)) {
        return { ok: false, reason: `turn 被拒：${String(item.turn)}（轮号是从 1 起的正整数）` }
      }
      const delta = item?.delta === true
      // 随件图片：normalizeTakeoverImages 与 inbound 同一把尺（只认 /media/… 与 data:image；
      // 坏件计数丢弃不整条拒 —— 一张坏图不该吞掉一整段完成的回答）
      const img = normalizeTakeoverImages(item?.images)
      if (img.dropped) console.warn(`[takeover] 出件随件图片 ${img.dropped} 张不合格被弃`)
      const calls: TakeoverToolCall[] = (many.calls || []).slice()
      if (one.call) {
        const at = calls.findIndex((x) => x.id === one.call!.id)
        if (at >= 0) calls[at] = one.call
        else calls.push(one.call)
      }
      const thinking = th.thinking || ''
      // 「没有可投递的内容」的判据跟着改了：只有工具卡、一句话都没有，在未接管那边是**正常态**
      // （卡片先上屏、正文后到）。接管期不许逼控制器编一句叙述来填满 body。
      // 判据抽成 `outboundHasContent` 单点 —— 开机水合读同一份，否则同一条规则两套答案。
      if (!outboundHasContent({ body, toolCalls: calls, thinking })) {
        return { ok: false, reason: 'body 为空且没有工具调用/思考 —— 这条没有任何可投递的内容' }
      }
      // 纯卡片更新（这条只带工具卡，没有正文/思考/计量）⇒ 先看箱子里有没有**同一批卡片**的未取件条目：
      // 有就原地覆盖那一张，不再挂第二条。理由有两条，都是这一轮实测逼出来的：
      // ① 一次调用的两段（running → 终态）本来就是同一张卡，浏览器那边也是按 id 覆盖 ——
      //    在箱子里再排一条只是把出件箱当队列烧，一屏过程轻松超过上限；
      // ② 上限一超就丢最旧，而丢掉的正是「每个动作都有操作记录」要留的东西。
      // 实时性不受影响：真有人在看（两段之间被 drain 走）时，箱子里已经没有那条 running，
      // 这段合并根本不会命中，卡片照样先转圈再收口。
      const pureCardUpdate = !body.trim() && !thinking && !us.usage && calls.length > 0
      if (pureCardUpdate) {
        const box0 = outs.get(id) || []
        const at = box0.findIndex((x) => x.sessionId === sessionId && x.kind === 'process'
          && Array.isArray(x.toolCalls) && x.toolCalls.some((old) => calls.some((c) => c.id === old.id)))
        if (at >= 0) {
          const target = box0[at]
          const list = (target.toolCalls || []).slice()
          for (const c of calls) {
            const i = list.findIndex((x) => x.id === c.id)
            // 覆盖时**保留旧卡上那些新卡没说的格**（尤其 `startedAt`：控制者报终态时常常只带
            // duration，而"什么时候开始的"是这次调用的事实，不该被第二段洗掉 —— 悬浮说明与
            // 轨迹页都读它）。新卡说了的一律以新卡为准（status / duration / details）。
            if (i >= 0) list[i] = { ...list[i], ...c }
            else list.push(c)
          }
          const merged: TakeoverOutbound = { ...target, toolCalls: list, ...(tool ? { tool } : {}), at: now() }
          box0[at] = merged
          outs.set(id, box0)
          notifyChange()
          return { ok: true, data: merged }
        }
      }
      const out: TakeoverOutbound = {
        sessionId,
        body,
        ...(initiate ? { initiate: true, title: String(item?.title || '').trim() } : {}),
        ...(isProcess ? { kind: 'process' as const, ...(tool ? { tool } : {}) } : {}),
        // 与 kind/tool 同一口径：只有过程条目才长这两个键，普通代答的形状一字不变（旧消费者按精确形状读）
        ...(isProcess && Number.isFinite(turnRaw) && turnRaw >= 1 ? { turn: Math.round(turnRaw) } : {}),
        ...(isProcess && delta ? { delta: true } : {}),
        ...(calls.length ? { toolCalls: calls } : {}),
        ...(thinking ? { thinking } : {}),
        ...(us.usage ? { usage: us.usage } : {}),
        ...(img.images.length ? { images: img.images } : {}),
        leaseId: lease.leaseId,
        controllerName: lease.controller.name,
        at: now(),
      }
      const box = outs.get(id) || []
      box.push(out)
      if (box.length > outboundLimit) {
        const over = box.length - outboundLimit
        box.splice(0, over)
        droppedOutbound.set(id, (droppedOutbound.get(id) || 0) + over)
      }
      outs.set(id, box)
      notifyChange()
      return { ok: true, data: out }
    },

    outbound(agentId, o) {
      const id = String(agentId || '')
      const box = outs.get(id) || []
      const copy = box.slice()
      if (o?.drain && box.length) { outs.set(id, []); notifyChange() }
      return copy
    },

    viewOf(agentId) {
      const key = String(agentId || '')
      const held = live(key)
      const pendingDroppedCount = dropped.get(key) || 0
      const outboundDroppedCount = droppedOutbound.get(key) || 0
      const droppedCount = pendingDroppedCount + outboundDroppedCount
      const pendingCount = (inboxes.get(key) || []).length
      const outboundCount = (outs.get(key) || []).length
      if (!held) {
        return { active: false, pendingCount, outboundCount, droppedCount, pendingDroppedCount, outboundDroppedCount }
      }
      return {
        active: true,
        controllerId: held.controller.id,
        controllerName: held.controller.name,
        controllerKind: held.controller.kind,
        mode: held.mode,
        note: held.note,
        secondsLeft: Math.max(0, Math.ceil((held.expiresAt - now()) / 1000)),
        pendingCount,
        outboundCount,
        droppedCount,
        pendingDroppedCount,
        outboundDroppedCount,
      }
    },

    clear() {
      const had = !!leases.size || !!inboxes.size || !!outs.size || !!dropped.size || !!droppedOutbound.size
      for (const id of [...alarms.keys()]) disarmAlarm(id)
      leases.clear()
      inboxes.clear()
      outs.clear()
      dropped.clear()
      droppedOutbound.clear()
      if (had) notifyChange()
    },

    forget(agentId) {
      const id = String(agentId || '')
      if (!id) return
      disarmAlarm(id)
      // 五处都删（不能用 `||` 短路：那会在第一处命中后就跳过后面的 delete，留下半份尸体）
      const a = leases.delete(id)
      const b = inboxes.delete(id)
      const c = outs.delete(id)
      const d = dropped.delete(id)
      const e = droppedOutbound.delete(id)
      if (a || b || c || d || e) notifyChange()
    },

    // ── 跨重启续存：快照 / 水合（纯数据，写盘归宿主）──────────────────────
    snapshot(): TakeoverSnapshot {
      return {
        leases: [...leases.values()],
        inboxes: Object.fromEntries(inboxes),
        outboxes: Object.fromEntries(outs),
        dropped: Object.fromEntries(dropped),
        droppedOutbound: Object.fromEntries(droppedOutbound),
      }
    },

    restore(doc): number {
      const d = (doc && typeof doc === 'object' ? doc : {}) as Partial<TakeoverSnapshot>
      const at = now()
      let restored = 0
      // 逐条防御（坏档/手改档不许把后端带崩，也不许塞进半个租约）
      for (const raw of Array.isArray(d.leases) ? d.leases : []) {
        const l = (raw || {}) as Partial<TakeoverLease>
        const id = String(l.agentId || '').trim()
        const leaseId = String(l.leaseId || '')
        const name = String(l?.controller?.name || '').trim()
        const expiresAt = Number(l.expiresAt)
        if (!id || !leaseId || !name || !Number.isFinite(expiresAt)) continue
        if (expiresAt <= at) continue // 死租约不复活
        if (leases.has(id)) continue // 同 id 重复只认第一条
        const expires = Math.min(expiresAt, at + maxTtl) // 手改/坏档也超不过本进程的时长上限
        leases.set(id, {
          agentId: id,
          leaseId,
          controller: {
            id: String(l.controller?.id || name),
            name,
            kind: String(l.controller?.kind || 'rest'),
          },
          note: String(l.note || ''),
          // 盘上的模式认不出、或**已不再接线**（回滚/降级后的旧快照）⇒ 按缺省解释。
          // 留着一个没人消费的名字，界面上就会写出「接管 · 协作」而行为仍是代答 —— 半真话。
          mode: takeoverModeRefusal(l.mode) === null ? takeoverModeSpec(l.mode).id : DEFAULT_TAKEOVER_MODE,
          acquiredAt: Number(l.acquiredAt) || at,
          expiresAt: expires,
          lastRenewAt: Number(l.lastRenewAt) || at,
        })
        armAlarm(id, expires)
        restored++
      }
      for (const [id, box] of Object.entries(d.inboxes || {})) {
        if (!Array.isArray(box) || !box.length) continue
        inboxes.set(String(id), box
          .filter((x) => x && typeof x === 'object')
          .map((x) => {
            // ui-61 的随件图片此前只活在活路径上：水合不重建 ⇒ 重启一次，控制器要看的图
            // 就没了，而 pendingCount 照报「有 N 条待答」。谓词与投件那侧共读一个口。
            const { images } = normalizeTakeoverImages(x?.images)
            return {
              channel: String(x?.channel || ''),
              from: String(x?.from || 'user'),
              body: String(x?.body ?? ''),
              // 缺省不长键：收件箱条目被既有消费者按精确形状读（同一条判据）
              ...(images.length ? { images } : {}),
              at: Number(x?.at) || at,
            }
          })
          .slice(-limit))
      }
      for (const [id, box] of Object.entries(d.outboxes || {})) {
        if (!Array.isArray(box) || !box.length) continue
        // 判据与 enqueueOutbound 同一份：只认 body 会把「只有工具卡/只有思考」的过程条目
        // 在重启时悄悄丢掉，而那正是控制器还在干活时唯一的在屏证据
        const kept = box
          .filter((x) => x && typeof x === 'object' && outboundHasContent(x))
          .slice(-outboundLimit)
        if (kept.length) outs.set(String(id), kept)
      }
      for (const [id, v] of Object.entries(d.dropped || {})) {
        const n = Math.max(0, Math.floor(Number(v) || 0))
        if (n) dropped.set(String(id), n)
      }
      // 老那份盘上没有这一格（合并计数年代的水合快照）⇒ 从 0 起，不去猜它原来是哪一侧
      for (const [id, v] of Object.entries(d.droppedOutbound || {})) {
        const n = Math.max(0, Math.floor(Number(v) || 0))
        if (n) droppedOutbound.set(String(id), n)
      }
      return restored
    },
  }
}

/**
 * 消息里的接管标记（写进 `origin.takeover`）—— 界面据此在气泡上挂「借 XX 之口」。
 * 与 roster 视图分开：这里进的是**长期聊天记录**，必须自证一次发言是谁代发的。
 */
export interface TakeoverMark {
  leaseId: string
  controllerName: string
  controllerKind: string
}

export function toTakeoverMark(lease: TakeoverLease): TakeoverMark {
  return {
    leaseId: lease.leaseId,
    controllerName: lease.controller.name,
    controllerKind: lease.controller.kind || 'rest',
  }
}

/** 留痕里转录的群消息正文上限（这是给你看的摘要，不是第二个消息存储） */
const TRAIL_BODY_MAX = 200

/**
 * 「他在群里以她的名义说了一句」这句话的**唯一措辞源**（，与 `unansweredNoteText`
 * 并排、同一个理由：抄三份迟早漂移）。
 *
 * 为什么要有它：代发原先只写进那条频道文档（`origin.kind='external_control'`），
 * 她的对话里什么都没有 —— 用户 2026-09-29 要的正是「他去群聊那边做什么事情了，
 * 应该也是有链路的，而不是悄悄地在做」。留痕进她名下的那条消息时，正文就是这里生成的这一句，
 * 于是界面上不需要第二种形状（明令：接管期必须是她的一条普通助手消息）。
 */
export function groupSendTrailText(inp: { channel: unknown; body: unknown }): string {
  const ch = String(inp?.channel || '').trim() || '（未知群）'
  const b = String(inp?.body ?? '').trim()
  const quoted = b.length > TRAIL_BODY_MAX ? `${b.slice(0, TRAIL_BODY_MAX)}…` : b
  return `在群「${ch}」以她的名义发了：${quoted ? `「${quoted}」` : '（空正文）'}`
}

/**
 * 「接管结束了，但那批话没人接」这句话的**唯一措辞源**（实战补口）。
 * 为什么这件事必须说出来：被分流的消息已经推进了 bookmark（与 `channel_pass` 同语义），
 * 她本人**不会**再答第二次 —— 所以解除/到期不是干净的结束，而是留下一批永远不会被回答的提问。
 * 单一源的理由：解除响应、到期 WS 推送、界面提示三处都要说同一件事，抄三份就会长出不一致的措辞
 * （§0 硬规则 2）。
 */
export function unansweredNoteText(count: unknown): string {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (!n) return ''
  return `接管期间有 ${n} 条以她为对象的消息没得到回答（读 GET .../takeover?drain=1 可取走清单）`
}

/**
 * 接管分色（用户 2026-09-28）—— 档位总数。
 * 与 `styles/alpha-design-tokens.css` 的 `--an-tone-<n>-fg/bg` 一一对应：**加档要两边一起加**。
 */
export const TAKEOVER_TONES = 6

/**
 * 「接管人」的稳定键 —— 颜色跟着**谁在接管**走（用户 2026-09-28 原话：「颜色区分按接管人来区分，
 * 如果同个接管多个他应该是多个同一个颜色，除非是另一个 agent 才是另外的颜色」）。
 * 优先 `controller.id`（机器标识），缺省回落 `name`；两者皆空给空串（调用方过滤）。
 */
export function takeoverControllerKey(lease: { controller?: { id?: string; name?: string } } | null | undefined): string {
  const c = lease?.controller
  return String(c?.id || c?.name || '').trim()
}

/**
 * 稳定打底档：同一接管人永远同一档 —— 于是**他麾下的多位助手同色**（颜色是人的身份，
 * 不是助手的、也不是随机装饰）。
 */
export function takeoverToneSeed(controllerKey: string): number {
  let h = 0
  for (const ch of String(controllerKey || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (h % TAKEOVER_TONES) + 1
}

/**
 * 接管人名字的**最低把关**（，用户 2026-09-28 原话：「接管人名字让接管者要写好名字，不要乱填，
 * 比如说什么软件；或者 agent 自己有名字的把他作为名字」）。
 *
 * 为什么必须把关：这个名字会出现在名册角标、对话头横幅、消息溯源与审计里 —— 填「Qoder」「Trae」
 * 这类**软件/工具名**，等于事后没人能指出「是谁在借她的口说话」（§1.6）。
 *
 * 判据只有一条（`isJunkControllerName`）：归一后**整名命中、或首词命中**名单 ⇒ 拒。
 * 刻意不做「包含即拒」（「别的 agent」这类正常说法会被冤枉），也不做长度/字符白名单
 * （那是另一回事，会误伤真名 —— 用户这轮只要「别填软件名」）。
 * 名单是**可审计的护栏**，不是安全边界：写在这里、跟着文档一起改，别当成封闭枚举。
 */
export const JUNK_CONTROLLER_NAMES: ReadonlySet<string> = new Set([
  // 编辑器 / IDE / 客户端
  'qoder', 'trae', 'loomy', 'cursor', 'windsurf', 'vscode', 'visualstudiocode', 'jetbrains',
  'pycharm', 'intellij', 'webstorm', 'goland', 'sublimetext', 'sublime', 'atom', 'notepad',
  'notepadpp', 'vim', 'neovim', 'emacs', 'zed', 'xcode', 'androidstudio', 'eclipse',
  // 模型 / AI 产品
  'claude', 'claudecode', 'chatgpt', 'gpt', 'gpt4', 'gpt5', 'openai', 'anthropic', 'gemini',
  'bard', 'deepseek', 'qwen', 'kimi', 'minimax', 'glm', 'llama', 'mistral', 'copilot',
  'codex', 'aider', 'cline', 'roocode', 'devin', 'manus', 'comfyui', 'ollama', 'lmstudio',
  '豆包', '通义', '文心',
  // 协议 / 平台 / 语言 / 命令行
  'mcp', 'api', 'rest', 'http', 'docker', 'kubernetes', 'git', 'github', 'node', 'nodejs',
  'npm', 'python', 'typescript', 'javascript', 'bash', 'powershell', 'cmd', 'shell',
  'terminal', 'postman', 'insomnia', 'curl', 'browser', 'chrome', 'edge', 'firefox', 'safari',
  'electron', 'vite', 'vue',
  // 明显不是「一个名字」的填法（含中文通用词）
  'agent', 'assistant', 'ai', 'bot', 'llm', 'model', 'software', 'tool', 'unknown',
  'anonymous', 'none', 'null', 'undefined', 'test', 'demo',
  '软件', '工具', '助手', '代理', '客户端', '系统', '程序', '机器人', '未知', '匿名', '无', '测试', '示例',
])

/** 归一：小写 + 去掉一切非字母数字/汉字（`Trae CN` → `traecn`，`Qoder` → `qoder`） */
function normNameToken(s: string): string {
  return String(s || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]+/g, '')
}

/** 是不是「软件/工具名」这类不合格的接管人名（规则见 `JUNK_CONTROLLER_NAMES` 头注） */
export function isJunkControllerName(name: unknown): boolean {
  const raw = String(name ?? '')
  const full = normNameToken(raw)
  if (!full) return false // 空名走「必须自报姓名」那条拒，不在这里重复报
  if (JUNK_CONTROLLER_NAMES.has(full)) return true
  const first = normNameToken(raw.trim().split(/\s+/)[0] || '')
  return !!first && JUNK_CONTROLLER_NAMES.has(first)
}

/**
 * 给「此刻全部被接管者」分配档位 —— 名册装配处调用（server 一次算清，前端只读）。
 *
 * 分配对象是**接管人**而不是助手：先把互不相同的接管人排开取互不相同的档（按 key 升序 +
 * 各取自己的哈希档 + 线性探测避碰），再把每位助手映射到它接管人的档。
 * ⇒ 同一接管人的 N 位助手同色；**不同接管人之间不撞档**（超过 TAKEOVER_TONES 个接管人才会重复；
 * 此时后进者顺延，不影响先到者）。
 *
 * 为什么避碰而不是纯哈希：用户要的是"能区分"。6 档下 3 个不同接管人纯哈希就有约 44% 概率撞色
 * （(5/6)(4/6)），那时颜色不传递任何区分信息、还假装传递了。
 */
export function assignTakeoverTones(
  entries: Array<{ agentId: string; controllerKey: string }>,
): Map<string, number> {
  const list = entries
    .map((e) => ({ agentId: String(e?.agentId || ''), key: String(e?.controllerKey || '').trim() }))
    .filter((e) => e.agentId && e.key)
  const keys = [...new Set(list.map((e) => e.key))].sort()
  const used = new Set<number>()
  const toneOfKey = new Map<string, number>()
  for (const k of keys) {
    let t = takeoverToneSeed(k)
    for (let i = 0; i < TAKEOVER_TONES && used.has(t); i++) t = (t % TAKEOVER_TONES) + 1
    used.add(t)
    toneOfKey.set(k, t)
  }
  const out = new Map<string, number>()
  for (const e of list) out.set(e.agentId, toneOfKey.get(e.key) as number)
  return out
}
