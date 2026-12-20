/**
 * takeover-modes.ts — 「接管模式」注册表（纯数据 + 纯函数，零 I/O、浏览器安全）
 * ============================================================================
 * 形状要求出处（用户 2026-09-29 语音原话）：「这些客户端 Agent 的那个接管形式改成跟模型
 * 那样子的，就是我们里面不是有在线和本地吗？现在多一个接管，然后注册后直接就在那个」——
 * 参照物是 `mock/server.ts` 的 `providerPresets`：以 id 为键的一张表 + 一次遍历灌进运行时，
 * 于是**新增一个键 = 新注册一种模式**，校验、措辞、拒因都跟着表走，不往各消费面补 switch。
 *
 * 两条刻意的边界（都是本仓已有的同一判据，不是新发明）：
 * ① **本表只长已经有消费者的字段**。`herTurn` 是唯一的分流位（P1 起被两处行为点与一处
 *    措辞点消费）；先写一份没人读的形状，就是「面板标了开关而全仓零消费」那类债
 *    （任务账 / ③ 两次都是这个形状）。要加第二种行为位时，必须和它的消费者同笔进。
 * ② `wired: false` 的模式**不接受**：让它过的话，界面就会说一件还没发生的事（§1.6）。
 *    这条规则常驻（新注册一种模式时先 false，等分流点真消费了再翻），`takeoverModeRefusal`
 *    的 `table` 注入口就是为它留的可测性 —— 两种模式都接线后，注册表里再无未接线样本。
 */

/** 已注册的接管模式（新增一种 = 在这里加一个字面量 + 在下面表里加一个键） */
export type TakeoverModeId = 'delegate' | 'assist'

export interface TakeoverModeSpec {
  id: TakeoverModeId
  /** 界面与拒因的唯一措辞来源：各头像面不许自己拼「接管 · xx」 */
  display_name: string
  /** 行为分流位（P1 起有消费者）：`silence` = 她这一轮不起模型循环，`run` = 她照常在回答 */
  herTurn: 'silence' | 'run'
  /** 行为分流点是否真按这个模式走。false ⇒ 接管请求拒绝它，并说清还没接线 */
  wired: boolean
}

export const takeoverModePresets: Record<TakeoverModeId, TakeoverModeSpec> = {
  /** 代答（= 2026-09-29 之前的全部行为）：她这一轮不答，本来会叫醒她的消息进待答收件箱，由控制者回灌 */
  delegate: { id: 'delegate', display_name: '接管 · 代答', herTurn: 'silence', wired: true },
  /**
   * 协作（任务账 记的「方案 B」，P1 接线）：她自己在她的模型上答、署名也是她自己，
   * 控制者**不弃权也不收件箱**。他要旁听就读她本来就落盘的产出（单聊 `GET /api/sessions/store`
   * 的会话文档、群聊的频道消息）—— 刻意**没有**「把她的过程镜像给控制者」这套机制，
   * 那条路要新造一个方向相反的镜像，写在这里而不是假装已有（`routes-llm.ts` 的 auto-mirror
   * 是**控制者的工具卡 → 她的对话**，方向正好相反，别拿它当「控制者看得见她在干什么」的依据）。
   * 控制者仍可随时 `POST .../takeover/reply` 插话 —— 那是她的气泡之外的另一条气泡。
   */
  assist: { id: 'assist', display_name: '接管 · 协作', herTurn: 'run', wired: true },
}

/**
 * 缺省模式。**不带 mode 的请求、以及 2026-09-29 之前落在盘上的租约快照**一律按它解释 ——
 * 这条回落是整个 P0 「零行为变化」的落点，不是便利。
 */
export const DEFAULT_TAKEOVER_MODE: TakeoverModeId = 'delegate'

/** 是不是已注册的模式名（大小写敏感：这是协议字段，不是给人读的文案） */
export function isTakeoverMode(v: unknown): v is TakeoverModeId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(takeoverModePresets, v)
}

/** 取模式规格；认不出一律回落缺省、绝不抛 —— 一个坏名字不该让整张名册读不出来 */
export function takeoverModeSpec(v?: unknown): TakeoverModeSpec {
  return isTakeoverMode(v) ? takeoverModePresets[v] : takeoverModePresets[DEFAULT_TAKEOVER_MODE]
}

/** 已注册的模式名（拒因里报合法值用，顺序 = 注册表顺序） */
export function takeoverModeNames(): string[] {
  return Object.keys(takeoverModePresets)
}

/**
 * **这条消息本轮要不要改投收件箱、并由她弃权** —— 分流行为的唯一判据。
 * 输入拿租约或名册视图都行（两者都带 `mode`）。
 *
 * 认不出模式（含 2026-09-29 之前的旧名册/旧租约没有 mode 键）⇒ 按缺省 = 分流，
 * 也就是今天的形状：把「读不到 mode」变成「不分流」会当场把接管语义翻掉。
 *
 * 消费者只有三处，且各有分工 —— 两处行为（`App.vue` 的单聊分流、`server.ts` 的群聊分流）
 * 加一处措辞（`lib/agent-takeover.ts`，界面据它决定说「不由她回答」还是「由她自己回答」）。
 * 第四处出现就是分叉（锁盯着数目）。
 */
export function takeoverShouldDivert(x: { mode?: unknown } | null | undefined, table?: Record<string, TakeoverModeSpec>): boolean {
  const id = x && typeof x === 'object' && isTakeoverMode(x.mode) ? x.mode : DEFAULT_TAKEOVER_MODE
  return (table ?? takeoverModePresets)[id].herTurn === 'silence'
}

/**
 * 这个模式现在能不能被接受？能 ⇒ null；不能 ⇒ 一句说清去向的拒因。
 * **没给（undefined/null）= 用缺省模式**，缺省必然可用 —— 否则今天所有不带 mode 的接管
 * 请求（含盘上 2026-09-29 之前的每一份租约快照）都会被判成填错了。
 * 「还没接线」必须说成还没接线，**不许悄悄按 delegate 跑** —— 那等于让控制者以为协作已生效，
 * 而实际每条消息都进了他的待答收件箱。
 *
 * `table` 是可选注入：两种模式都接线之后，注册表里再没有「未接线」的样本，
 * 这条规则就只能靠注入一张假表来证伪（不留一条永远测不到的死分支）。
 */
export function takeoverModeRefusal(v: unknown, table?: Record<string, TakeoverModeSpec>): string | null {
  if (v === undefined || v === null) return null
  const presets = (table ?? takeoverModePresets) as Record<string, TakeoverModeSpec>
  // 归属判定必须跟着**传进来的那张表**走：先前这里先过了一遍真实注册表的 `isTakeoverMode`，
  // 于是注入表里的新模式一律被判成「未知名」—— 注入等于没生效，而拒因看着还挺合理（§1.6）。
  if (typeof v !== 'string' || !Object.prototype.hasOwnProperty.call(presets, v)) {
    return `未知接管模式 「${String(v ?? '')}」 —— 可用: ${Object.keys(presets).join(' / ')}`
  }
  const spec = presets[v]
  if (spec.wired) return null
  return `接管模式「${spec.display_name}」还没接线（分流点尚未按它走，现在启用只会把话投进收件箱）—— 当前只能用「${presets[DEFAULT_TAKEOVER_MODE].display_name}」`
}
