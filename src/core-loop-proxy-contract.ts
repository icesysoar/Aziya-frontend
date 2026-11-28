/**
 * loop-proxy-contract.ts — 「循环侧会话状态」代理面的**共用契约**
 * ============================================================================
 * 为什么要有这一支（与 `llm-call/remote.ts` 是同一个架构决定的另一半）：
 *   应用壳的聊天那一腿里，**agent 循环跑在浏览器渲染进程**（`nodeIntegration:false` +
 *   `contextIsolation:true`，见 `electron/main/main.ts:98`），而目标 / 清单 / 计划那三台引擎
 *   动的都是**后端 Node 进程那台机器上的盘**。工具那一侧早就解决了这个问题：前端只留 schema，
 *   `execute` 换成 `POST /api/agent/tool`（remote.ts）。循环这一侧过去没有对应物 ——
 *   于是它要么在浏览器里调用引擎（`requireAgentRoots()` 抛 ⇒ 整回合崩，而 build 是绿的），
 *   要么整族失活（目标不再续跑、计划模式不再挂提醒 ⇒ 界面上那颗芯片成了装饰）。
 *
 * 这一支就是缺失的那一半：**循环每回合要问引擎的那几件事，改成一次 HTTP 问答**，
 * 判据仍只在后端 `runtime/agent/*` 那一处（这条口只转发，不复述规则 —— §2.10 规则 1）。
 *
 * ⚠ 名单与返回形状在这里定义一份，**两侧共读**（`agent-loop.ts` 与 `routes-agent-state.ts`）。
 *   新增一个动作要同时改三处：这一份名单、后端那一条分支、循环那一个调用点。
 *   之所以不叫 `action: string`：写错一个动作名时，后端只会回一句「未知动作」，
 *   而那一回合静悄悄没有提醒 —— 正是这一族最难查的那一种「平时都对」。
 */

/** 一次回合内循环会问引擎的全部动作（每个都对应 `agent-loop.ts` 里一个真实调用点） */
export type LoopProxyAction =
  /** 回合开始：目标原文 + 计划模式此刻在不在（后端按 `syncPlanState` 记下这一格） */
  | 'turn_start'
  /** 每一回合：计划模式那一族的附属件（full/sparse/reentry/exit/verify） */
  | 'plan_turn'
  /** 每一回合开头：后台任务落到终态之后攒下的收尾推送（取一次即清，判据在 jobs-registry） */
  | 'job_notices'
  /** 每一回合开头：工作区指令（AGENTS.md 那一族）。基线记在服务端，内容没变就回空 */
  | 'instructions'
  /** 工具结果回灌之后：清单催更（两个跨回合计数器由后端持有） */
  | 'task_turn'
  /** 模型交出一段没有工具调用的正文时：续跑判据（active 且没超硬上限 ⇒ deny + 那段灌回去的正文） */
  | 'stop_check'
  /** 内层一段用满、但目标可能还在跑：只读问一次目标是否仍 active（不扣回合账） */
  | 'goal_check'
  /** 一回合结束、会话即将空闲：外部节拍问一次「要不要主动续跑」（轮次/token/墙钟三根保险丝在服务端） */
  | 'goal_tick'
  /** 这一回合被打断：目标落 paused */
  | 'interrupt'
  /** 模型要进计划模式：建那一页计划文件并回路径 */
  | 'plan_enter'
  /** 模型要交计划：读那一页的正文（程序只判形状，内容合不合格由人点头） */
  | 'plan_read'
  /** 人批准了：退出计划模式 + 把那一页立成目标 */
  | 'plan_exit_commit'

/**
 * 各动作的返回格并成一份可选形状：调用点只读自己那几格。
 * 之所以不用八个不同接口：代理失败时的兜底值是同一个 `{}`（见 loop-proxy.ts 那条降级说明），
 * 一份可选形状能让「没拿到」与「拿到了空值」在调用点走同一条判据。
 */
export interface LoopProxyState {
  /** `turn_start` / `plan_turn` / `plan_enter` / `plan_exit_commit`：此刻在不在计划模式 */
  planActive?: boolean
  /** `turn_start` / `goal_check`（带 `wantNote:true` 才给）：目标那一格的提示原文，没有目标就是 null。
   *  后者是"每 5 回合重挂一次"那条节奏走的口 —— 中途改目标只有靠它才送得到模型眼前。 */
  goalNote?: string | null
  /** `turn_start` / `goal_check`：目标此刻是否仍在 active（工具轮续段用；不扣回合账） */
  goalActive?: boolean
  /** `turn_start` / `goal_check`：引擎这一格的目标正文。循环拿它记"我挂出去的是哪一份"，
   *  下一次 `goal_check` 用 `knownObjective` 带回去 —— 换了就立刻重挂（中途改目标那条路）。 */
  goalObjective?: string | null
  /** `goal_check`：原始状态（排查"为什么没续"时看得出是 paused 还是 complete） */
  goalStatus?: string | null
  /** `goal_tick`：要不要续（continue / idle）与为什么（no_goal / cooldown / round_limit / token_fuse / wall_clock / aborted） */
  goalTickAction?: 'continue' | 'idle'
  goalTickReason?: string
  /** `goal_tick`：续跑时直接灌给模型的「继续」消息 */
  goalTickMessage?: string | null
  /** `goal_tick`：已用轮次 / 上限（画界面或排查时用） */
  goalRound?: number
  goalRoundMax?: number
  /** `goal_tick`：两次续跑之间要等过的冷却毫秒（判据只在服务端 GoalRoundDriver 一处；
   *  宿主链式续跑据此等冷却再问下一拍 —— 不等的话快回合会被 cooldown 拒掉、链提前停摆） */
  goalTickIdleMs?: number
  /** `plan_turn`：这一回合要灌的附属件，顺序由后端定 */
  notes?: string[]
  /** `task_turn`：清单催更那一句（没到节奏就是 null） */
  note?: string | null
  /** `stop_check`：`deny` 才续跑 */
  decision?: 'allow' | 'deny'
  /** `stop_check`：`deny` 时灌回模型的那一段（role:user） */
  modelInjection?: string | null
  /** `plan_enter` / `plan_read` / `plan_exit_commit`：那一页的路径 */
  path?: string
  /** `plan_read` / `plan_exit_commit`：那一页的正文 */
  plan?: string
  /** `plan_read`：模型 enter 时写的那句「为什么要先规划」（批准弹窗读它） */
  reason?: string
}

/** 注入给 `runAgentLoop` 的那一条口（由宿主实现：浏览器走 HTTP，测试走桩） */
export type LoopProxy = (action: LoopProxyAction, body?: Record<string, unknown>) => Promise<LoopProxyState>

/** 前后端共用的端点名（与 `remote.ts` 的 `TOOL_ENDPOINT` 同一条口径：常量一份，两边都从这里读） */
export const LOOP_ENDPOINT = '/api/agent/loop'
