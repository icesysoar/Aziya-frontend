/**
 * tool-registry.ts — Agent 工具注册表（platform-08-1 V1）
 * ============================================================================
 * 参考 DeepSeek harness 的 tool-call 模型（packages/client/ui-tool/：raw-tool-call →
 * tool-call-model → ToolCallTree）：工具以「name + description + JSON Schema 参数 +
 * 执行器」注册，序列化成 OpenAI 风格 `tools` 参数喂给模型。
 *
 * 设计约束：
 *   - 纯 TS、零 DOM / 零 Pinia / 零 Vue 依赖 → 可被 node:test 直接验证（platform-08-1 V1）。
 *   - 失败一律**结构化返回**（`{ ok:false, reason }`），不抛裸异常。
 *   - 不做任何 I/O：执行器由调用方注入（见 agent-loop.ts），注册表只管「声明与序列化」。
 */

import type { HookPoint, HookRunOutcome } from '../../skill/core/skill-hook-protocol.ts'
/** 外部 Hook 调用口的最小形状（实现可能在渲染层走 HTTP，也可能在 Node 直接跑） */
export interface HookRunnerLike {
  status: () => Promise<{ enabled: boolean; dialect: 'claude-code' | 'codex'; points: readonly string[] }>
  run: (req: { point: HookPoint; subject?: string; payload: Record<string, unknown>; signal?: AbortSignal }) => Promise<HookRunOutcome>
}

/** JSON Schema 形状的参数声明（OpenAI function calling 兼容子集） */
export interface ToolParameterSchema {
  type: string
  properties?: Record<string, unknown>
  required?: string[]
  [k: string]: unknown
}

/** 工具执行上下文（V4 审批闸 / V2 中断 / 沙箱与会话态都从这里走） */
export interface ToolExecutionContext {  signal?: AbortSignal
  /**
   * P5：本次调用的**绝对到期时刻**（`Date.now()` 口径），仅在工具自己声明了
   * `deadlineMs` 时由循环盖上。愿意自己停的工具用它绑自己的 I/O（配合上面那条已经
   * 绑了死线的 `signal`）—— 两个都给是因为「一个时刻」比「一个还剩多久的数」好用，
   * 而 `signal` 是那些已经有 fetch 的工具唯一接得进去的那一半。
   * 没声明时限的工具**拿不到这个键**（不是 0、不是 Infinity：缺席才说得出「没人给我设过死线」）。
   */
  callDeadlineAt?: number
  /** 调用方注入的会话权限（V4：dangerous 工具须 allowed 才执行） */
  perms?: { allowNetwork?: boolean; allowTools?: boolean }
  /** : 会话工作目录 —— 文件写入 / bash 的工作根，也是写类工具的沙箱边界。
   *  未提供时不做限制（兼容存量调用点；由 从会话注入）。 */
  cwd?: string
  /** 本会话的附加工作目录（除 cwd 之外；取证 §6 的 additionalDirectories）*/
  roots?: string[]
  /**
   * （对齐 DSH `fs-same-mode` / `fs-escalation-approved`）：**会话此刻的沙箱档**。
   * 与 `approval.policy` 正交 —— 那一格管「要不要问人」，这一格管「写口允许越出工作根多远」
   * （`danger-full-access` = 这一档本来就没有那条界，不是"跳过检查"）。
   * 缺省 = 宿主没表态，由内核按 `perms` 现推（判据 `sandbox-escalation.sessionSandboxMode`，
   * 唯一一份；执行器只读这一格，不自己推第二遍）。
   */
  sandboxMode?: import("../../tool/core/core-sandbox-escalation.ts").SandboxMode
  /**
   * ：**这一次调用**已被批准越界（模型声明了权限 + 理由，人点了允许）。
   * 只放这一件、这一次 —— 不写会话账也不写本机账，下一件越界还得再问一遍。
   * 由内核在派发前盖上（`agent-loop.ts`），执行器在 `assertWithinSandbox` 的 allowance 里消费。
   */
  escalationGranted?: boolean
  /** : 会话 id —— 会话级工具状态（如 todo_write 的清单）的键 */
  sessionId?: string
  /** : 会话绑定助手 id —— update_self_profile 等档案类工具的写入目标 */
  agentId?: string
  /**
   * J：这一次调用在模型侧的 **call id**。写它的唯一理由是子代理：孩子的逐轮活动要
   * 冒泡回**父的那一张卡**（`ctx.onToolProgress` 按 id 合并），而 runner 拿到的只有任务书 ——
   * 没有这个 id 就只能另开一条通道，那条通道迟早与卡片的合并语义分叉（两处各认一份身份）。
   * 只有需要按回合更新界面的工具会读它；其余工具拿不到也不该猜一个。
   */
  callId?: string
  /**
   * 2026-11-13：发起这次调用的轮次（外部 Hook 的 Codex 载荷要 `turn_id`；CC 载荷不需要）。
   * 缺省 = 不知道（子代理/一次性直调），载荷里写 0，不编一个数。
   */
  turn?: number
  /**
   * 外部 Hook 的调用口（Claude Code / Codex 方言）。渲染层注入的是「POST /api/hooks/run」，
   * Node 宿主可直接注入本地 runtime。缺席 = 这一宿主没有 hook 能力（行为零变化）。
   */
  runHook?: HookRunnerLike
  /**
   * 档案级「可批准工具」白名单（`tools.allow`；null/未提供 = 不限制）。
   * 与会话批准 `perms.allowTools` 是**两个维度**：前者=这位助手允许哪些危险工具进入可批准范围
   * （人事前设定，可审计），后者=本轮会话是否批准（运行时）。判定只在
   * `runtime/agent/tool-perms.ts` 的 `decideToolCall()` 一处，别处不得复写。
   */
  agentToolsAllow?: string[] | null
  /**
   * 「问人」那一层的档位与提问口（2026-10-07，对齐 dsh 的 user-approval 子系统）。
   * 缺席 = 这一层完全不介入（存量调用点零行为变化）。判定与结局的四值语义只在
   * `runtime/agent/approval.ts` 一处，别处不得复写。
   */
  approval?: import("../../takeover/core/takeover-approval.ts").AgentApprovalOptions
  /**
   * 计划模式那一格的可变状态（2026-10-07）。内核持有、工具只读：
   * 交计划的动作由**执行器**做（它不在这张表里），但「批准之后这格就翻下来」
   * 是循环的事实，必须住在循环里 —— 两边各存一份就是同一个状态两个主人。
   */
  plan?: { active: boolean }
  /**
   * 循环侧会话状态的代理口（2026-10-10，`loop-proxy-contract.ts`）。
   * 只有**这个进程没有本机落点**（浏览器渲染进程）时循环才带上它：那两件计划控制动作
   * 不走 `tool.execute`，也就够不着外层"执行异常→isError"的兜底，没有这条口就只能整回合崩。
   */
  stateProxy?: import("../../../src/core-loop-proxy-contract.ts").LoopProxy | null
  /** : 当前委派深度（顶层主 agent = 0/未提供）—— subagent 工具据此做深度记账与上限拒绝。
   *  内核只透传不判定（对齐 dsh：深度策略由服务/工具层在每次启动时强制，工具保持可见）。 */
  subagentDepth?: number
  /** : 宿主登记的技能根目录（排在 skill 工具默认两根之前）—— 应用创建的技能落在
   *  <私有根>/skills/（GLOBAL_SKILL_ROOT），不注入则 skill 工具永远加载不到它们（两个世界分裂）。 */
  skillRoots?: string[]
  /** 会话原文那一格（`history_search` / `history_read` 的靶根）；由宿主给，运行侧不拼路径 */
  sessionsRoot?: string
  /**
   * （2026-10-02 权限审计实测）：这位助手 `skills.enabled` 的技能名清单。
   * 注入后 `skill` 工具只能加载清单内的技能（缺省 undefined = 不限制，兼容存量）；
   * **空数组 = 一条都不许加载**（与 `tools.allow` 的空数组同一条 fail-closed 语义）。
   * 白名单住在 skill-tool.ts 一处，禁止在别处抄第二份判定。
   */
  permittedSkillNames?: string[]
  /**
   * 一次调用**即将开始**时上报（2026-09-28）。它存在的理由是一条假话：`call-llm.ts` 的注释
   * 写着工具卡「running → success/failed，不必等整轮结束」，而循环的 `onStep` 只在**整轮工具
   * 跑完**后才带着 results 冒泡 ⇒ `toToolCallRecord` 的 running 分支全仓零生产者 ——
   * 慢工具（委派子代理、run_python、装节点包）执行期间界面一个字都不动。
   * 载荷在本文件独立声明而不 import `agent-loop.ts` 的 `ModelToolCall`：注册表零依赖是它
   * 自己的设计约束（见文件头注），两边结构兼容即可。
   * 2026-09-30（A5）第二参是**派发那一刻的实测开始时刻**：只有「还在跑」那一行需要它
   * 走秒，而那一刻只有内核知道 —— 上层自己 `Date.now()` 会晚几毫秒且各报各的（两处起钟迟早差一秒）。
   */
  onToolStart?: (call: ToolStartNotice, startedAt: number) => void
}

/** `ToolExecutionContext.onToolStart` 的载荷（与 `ModelToolCall` 结构兼容） */
export interface ToolStartNotice {
  id: string
  function: { name: string; arguments: string }
}

export interface AgentTool {
  /** 工具名（OpenAI function.name；须为合法标识符） */
  name: string
  description: string
  /**
   * 给模型读的「用法契约」（1–3 句）：什么时候该用、边界在哪。
   * 由系统提示词的 L1 工具手册按**本轮已装配的工具**逐件拼出（没装配的不写）。
   * 缺省时装配器回落到 `tool-usage.ts` 的契约表，再回落到 description 首句。
   */
  usage?: string
  parameters: ToolParameterSchema
  /** 执行器：返回值会被 JSON 序列化后回灌给模型 */
  execute: (args: Record<string, unknown>, ctx?: ToolExecutionContext) => Promise<unknown> | unknown
  /** 危险工具：V4 审批闸要求 perms.allowTools === true 才放行 */
  dangerous?: boolean
  /**
   * 浏览器操控件（2026-10-25 用户裁定「接管后按常规写代码/测试的使用习惯」）：
   * 这一族操作的是**我们自己的浏览器资料夹**，不是本机进程/磁盘。授权口径因此收成一条：
   *   · 进程外调用：持有效接管约即可（不再要求档案白名单 / 逐次会话批准）；
   *   · 应用内会话：直接可用（仍受「允许联网」一维约束）；
   *   · 身份与联网两维照旧（必须说得出「以谁的身份」、关网时不许发请求）。
   * 判定仍只在 tool-perms.decideToolCall 一处。
   */
  browserControl?: boolean
  /**
   * 这件工具**成功执行即终结本回合**（对齐 dsh `ToolExecutionResult.concludesTurn`）。
   * 用途是省一次没有信息量的往返：群里 `channel_reply` 发完话，模型再被问一次"你还要说什么"
   * 只会得到一段重复的收尾文本。两条纪律：
   *  - 只在**非 error** 的结果上算数（拒了、失败了模型当然还要继续想）；
   *  - 需要按结果区分（同一件工具有的调用收口、有的不收口）时，别用这个位，
   *    在返回值里给 `__concludesTurn: true` —— 那个更精确，优先于本位。
   */
  concludesTurn?: boolean
  /**
   * 会发起对外网络请求（2026-09-27 补）。界面「允许联网」那个勾选项此前**全仓零消费者**
   * （grep 遍 `src/` 只有类型声明与赋值），关掉之后 `http_request` / `web_fetch` 照旧发请求 ——
   * 属于 §1.6「界面说的必须是真的」违例。它不并入 `dangerous`：联网与改状态是两回事
   * （`http_request` 既是危险件也可独立关网；关掉网不该顺手关掉别的危险工具）。
   */
  requiresNetwork?: boolean
  /** （对齐 dsh isConcurrencySafe）：只读且互不依赖 —— 允许进同轮并行池。
   *  缺省 false = 独占屏障（按模型顺序逐个执行）。dangerous 工具一律不并行。 */
  concurrencySafe?: boolean
  /**
   * P5（对齐 dsh `guard/timeout-policy`）：一次调用**最迟等多久**，单位 ms。
   *
   * **缺省 = 不设限**，且这个保守是刻意的：拿一个没声明过的时限去掐一条合法长任务
   * （整图跑一轮 WQ 实测 101–170s），就是本卡 P3 刚拆掉的那类总闸换个地方复发。
   * 所以只有**自己声明**的工具会被截止，而声明必须有凭据 —— 现在声明这一族的凭据是
   * `mock/server.ts` 的 `callOwnBackend`：一条**既没有 signal 也没有超时**的 fetch，
   * 于是「后端把这一条挂住」在这些工具上等于「整个回合永远等不到回话」，
   * 而那正是 （群频道一轮静默卡死）与 P0 那起死锁的同一族形状。
   *
   * ⚠ 这是**协作式**截止：我们只能「不再等它」，**不能把它杀掉**。迟到的结果被丢弃，
   * 而工具可能仍在后台跑完并产生副作用 —— 这句话必须出现在回灌给模型的文本里
   * （见 `toolTimeoutText`），否则模型会把「没等到」读成「没执行」并**重试同一条不可逆命令**。
   */
  deadlineMs?: number
}

/**
 * 打**我们自己后端**那一族共用的时限（同一种等待该有同一个答案，不在每件工具里各写一个数）。
 *
 * 数值不是拍的：`/api/wq/*` 与整图运行的实测最长是 101–170s（任务账 /的读数），
 * 而回合级在飞工具顶是 `stream-liveness-policy.ts` 的 `TOOL_INFLIGHT_CEILING_MS` = 660s。
 * **这条必须小于那条**（锁钉住）：反过来先说话的是看门狗而不是工具本身，回合就拿不到
 * 「是谁没回话」这句真话 —— 与 P2 里「后端先于前端超时才能带真原因」同一条排序判据。
 */
export const BACKEND_CALL_DEADLINE_MS = 600_000

/**
 * 这件工具声明的时限；没声明 / 值不合法（0、负、NaN、布尔、对象）⇒ null = 不设限。
 * 判据只在这一处。
 *
 * ⚠ 只认**数字与数字串**，不认 `Number(x)` 能蒙对的那些形状：`deadlineMs: true` 经
 * `Number()` 会变成 1ms ⇒ 那件工具的每一次调用都立刻超时，而错误里看不出为什么。
 * 布尔/对象/数组一律当「没声明」—— 拼错的配置该静默按缺省走，不该被读成一个极端值
 * （这条是我自己的锁跑红逼出来的，不是评审抓的）。
 */
export function deadlineOf(tool?: { deadlineMs?: unknown } | null): number | null {
  const v = tool && (tool as { deadlineMs?: unknown }).deadlineMs
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * 回灌给模型的超时说法。三件事缺一不可：等多久没回话 / 这一轮不再等 / **它可能仍在后台生效**。
 * 前两件是读数，第三件是防止模型拿一条不可逆命令去「重试」。
 */
export function toolTimeoutText(name: string, ms: number): string {
  return `ERROR: 工具「${name}」在 ${ms}ms 内没有回话，这一轮不再等它。`
    + '这是协作式截止：执行没有被中止，它可能仍在后台跑完并产生副作用。'
    + '不要重复调用同一条命令来重试；先按已有结果继续，或用只读动作确认现场。'
}

/**
 * 把「调用方的中止」与「这一件的死线」并成一个信号（沿用 `web-tools.ts` 里 `sourceSignal` 的
 * 既有形状）。愿意自己停的工具拿它去绑自己的 I/O —— 那样它能在赛跑之前先给出**带原因**的结果，
 * 比一句超时有用。不支持 `AbortSignal.timeout/any` 的环境退回原信号（不假装绑上了）。
 */
export function deadlineSignal(outer: AbortSignal | undefined, ms: number): AbortSignal | undefined {
  const Ctor = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal; any?: (list: AbortSignal[]) => AbortSignal }
  const inner = typeof Ctor.timeout === 'function' ? Ctor.timeout(ms) : undefined
  if (!inner) return outer
  if (outer && typeof Ctor.any === 'function') return Ctor.any([outer, inner])
  return inner
}

/**
 * 与截止赛跑。**只做赛跑，不吞迟到结果**：超时之后 `work` 仍会跑完，只是没人再读它。
 * 这里给它挂一个 handler 是必需的而不是礼貌 —— 工具内部抛出的错在这条支路上如果没人认领，
 * 就是一条 Unhandled Rejection（本卡 P3 那次「vitest 显示 passed 而退出码是 1」同一个形状）。
 */
export async function withToolDeadline<T>(work: Promise<T>, deadlineMs: number | null): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  if (!deadlineMs) return { timedOut: false, value: await work }
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const winner = await Promise.race([
      work.then((v) => ({ got: true as const, v })),
      new Promise<{ got: false }>((res) => { timer = setTimeout(() => res({ got: false }), deadlineMs) }),
    ])
    if (winner.got) return { timedOut: false, value: winner.v }
    work.catch(() => 'dropped') // 见上方注释：迟到结果按设计丢弃，但必须有 handler 接着
    return { timedOut: true }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export interface OpResult<T = undefined> {
  ok: boolean
  reason?: string
  data?: T
}

/** OpenAI function calling 的 tools 元素（喂给模型的形态） */
export interface OpenAIToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: ToolParameterSchema }
}

/** 合法工具名：字母/数字/下划线/连字符，≤64 字符（OpenAI 上限） */
function isValidToolName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && name.length <= 64 && /^[A-Za-z0-9_-]+$/.test(name)
}

/** 工具注册表：注册 / 查询 / 序列化 */
export interface ToolRegistry {
  register: (tool: AgentTool) => OpResult
  get: (name: string) => AgentTool | undefined
  has: (name: string) => boolean
  /** 已注册工具名（注册顺序） */
  list: () => string[]
  size: () => number
  /** 序列化成 OpenAI 风格 `tools` 参数（注册顺序；空表 → []） */
  toOpenAITools: () => OpenAIToolSpec[]
}

