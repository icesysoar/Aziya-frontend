/**
 * runtime/multi-agent/channel-tools.ts — 群聊频道三工具（-20，对齐参考项目机制）
 * ============================================================================
 * 参考项目里成员"回不回话"是**模型自己决定**的，靠的不是提示词里一句"请不要抢答"，
 * 而是三个真工具（`hub/channel-router.ts:163-355`）：
 *   · channel_reply  —— **只有走它正文才会进群**，模型光打字不算发言
 *   · channel_pass   —— 显式弃权（这事与我无关），本轮不出气泡
 *   · channel_read_context —— 补读被增量窗口截掉的更早消息（"前面聊了什么"）
 * 我们此前是"正文自动入群 + 空输出判成失败发降级气泡"，于是：成员没法安静、
 * 模型多写一句客套就多条气泡、窗口外的事它只能瞎猜。本文件把这三件补成真的。
 *
 * 形态：进程内工具（handler 直连本轮的 box），由 scheduler 经 `ctx.extraTools`
 * 注入 LLM调用 节点的工具环 —— 群聊生成本来就跑在 mock Node 进程里，
 * 绕 HTTP `/api/agent/tool` 只会多一处鉴权/序列化失败面。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import type { TeamRoster } from '../../agent/core/agent-swarm.ts'
import type { ChannelMessage } from '../../../src/core-context.ts'
// 跨频道那只手（channel_list / channel_read / channel_post）：接口住这个叶子，实现在 mock 侧登记
import { getChannelBus } from './bridge-channel-bus.ts'
/** 一轮生成的落点：reply/pass 二选一，都没发生 = 模型只打字没发言（按 pass 处理） */
export interface ChannelToolBox {
  reply: string
  passed: boolean
  passReason: string
  readCalls: number
  /** 本轮经 `task_done` 真交掉的那条任务（只有成功才回填）；落盘/记录由 scheduler 的 onSuccess 取走 */
  taskDone?: { taskId: string; note: string } | null
}

export interface ChannelToolsOptions {
  memberName: string
  /** 她自己的 id：跨频道三件要按 id 认在册与署名，**不让模型填身份**（与 swarm 那三件同一条口径） */
  memberId?: string
  /** 同频道其余成员（显示名），用于把"别人说的话"标成别人说的 */
  roster: Array<{ name: string; self?: boolean }>
  /** 本轮投递窗口（模型已看到的） */
  delivered: ChannelMessage[]
  /** 被 droppedUnreadCount 截掉的更早消息（channel_read_context 的补读源） */
  earlier: ChannelMessage[]
  /**
   * 这一频道任务板的读写口（蜂群板按频道 scope 存）。**不给就没有这三件工具** ——
   * 给了也不在这里直接落盘：认领/交差由调用方实现（身份在那一侧绑定），
   * 本文件只做「读现况 → 交动作 → 把结果说给模型」。
   * ⚠ 刻意**不让模型传 agentId**：让它填身份就是让它能替别人认领任务（§2.11 那类「谁」的问题）。
   */
  swarm?: {
    boardName: string
    read: () => TeamRoster | null
    claim: (taskId: string) => { ok: boolean; reason?: string }
    complete: (taskId: string, note: string) => { ok: boolean; reason?: string }
    /** 建一条新任务（createdBy/assignee 由调用方绑定，这里只做落盘口） */
    newTask: (input: { title: string; detail?: string }) => { ok: boolean; reason?: string }
  }
  /**
   * 这一轮是**派活回执**（对方刚交差，你是派活方）：弃权会被工具拒绝。
   * 判据只住 scheduler 的 `workAckTaskOf` 一处 —— 这里只负责执行"不许 pass"。
   */
  mustReply?: boolean
}

function renderLine(m: ChannelMessage, roster: ChannelToolsOptions['roster']): string {
  const who = m.sender === 'user' ? '用户' : (roster.find((r) => r.name && r.name === m.sender)?.name || String(m.sender))
  const body = String(m.body || '').replace(/\s+/g, ' ').trim()
  return `[${m.timestamp || ''}] ${who}: ${body}`
}

/**
 * 构造三工具 + 结果盒。
 * 注意 `execute` 同步写 box：工具返回值会回灌给模型，模型据此决定继续调工具还是收尾。
 */
export function createChannelTools(opts: ChannelToolsOptions): { tools: AgentTool[]; box: ChannelToolBox } {
  const box: ChannelToolBox = { reply: '', passed: false, passReason: '', readCalls: 0, taskDone: null }
  const said = (m: ChannelMessage) => renderLine(m, opts.roster)

  const replyTool: AgentTool = {
    name: 'channel_reply',
    description:
      `把你接下来要说的话发到群聊「以 ${opts.memberName} 的身份」。**这是唯一的发言通道` +
      `**：不调用本工具而直接输出的文字，群里没有人能看到。一次群聊轮次最多回复一条，` +
      `内容应当是完整可独立阅读的一句话到一段话（不要写"我将回复"这类元话语）。`,
    parameters: {
      type: 'object',
      properties: {
        body: { type: 'string', description: '要发到群里的正文（第一人称，符合你的身份，不要自称助手）' },
      },
      required: ['body'],
    },
    execute(args: Record<string, unknown>) {
      const body = String(args?.body ?? '').trim()
      if (!body) return { ok: false, reason: 'body 为空：没有内容可发' }
      if (box.reply) return { ok: false, reason: '本轮已经发过一条，不再重复入群', sent: box.reply.slice(0, 80) }
      if (box.passed) return { ok: false, reason: '本轮已 channel_pass 弃权，不能再发言' }
      box.reply = body
      // 发成功了就没必要再问模型一次（dsh 的 concludesTurn；那一次往返只会多出一段
      //  重复的收尾文本，白花一轮 token）。失败那几条路径不带这个标 —— 模型还得继续想。
      // ⚠ 这里必须同时交出 `__turnText`（活体实测过的浪费）：群里正文只有这一条路，
      // 而模型那一轮往往一个字正文都不写 ⇒ 上层判「正文为空」再追一次收尾轮，
      // 那句话其实就在刚才会话说出口的 body 里。
      return { ok: true, note: '已记录，本轮结束时将以你的名义发到群里', __concludesTurn: true, __turnText: body }
    },
  }

  const passTool: AgentTool = {
    name: 'channel_pass',
    description:
      '本轮你不发言（与己无关、没有增量信息、或该让别人先说）。调用它 = 明确弃权：'
      + '这条消息算你已读过，之后不会因为同一批消息再被叫醒。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '为什么不说（只进日志，不发到群里）' },
      },
      required: [],
    },
    execute(args: Record<string, unknown>) {
      if (box.reply) return { ok: false, reason: '已经发过言了，弃权无效' }
      if (opts.mustReply) {
        return { ok: false, reason: '这一轮是派活回执：必须用 channel_reply 回一句确认或下一步，channel_pass 被拒' }
      }
      box.passed = true
      box.passReason = String(args?.reason ?? '').trim()
      return { ok: true, note: '本轮已弃权' }
    },
  }

  const readTool: AgentTool = {
    name: 'channel_read_context',
    description:
      `补读群聊上下文。本轮投递给你的是最近 ${opts.delivered.length} 条；`
      + `更早的 ${opts.earlier.length} 条被窗口截掉了。参数 from 是"从倒数第几条更早消息开始读"`
      + '（1 = 最早的一条），count 是条数（上限 30）。不传则返回全部被截掉的部分。',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'number', description: '起始位置（1 基，指向被截掉部分的头部）' },
        count: { type: 'number', description: '读取条数，≤30' },
      },
      required: [],
    },
    execute(args: Record<string, unknown>) {
      box.readCalls += 1
      const all = opts.earlier
      if (!all.length) {
        return { ok: true, count: 0, lines: [], note: '没有更早的被截消息；你看到的窗口就是全部上下文' }
      }
      const from = Math.max(1, Number(args?.from) || 1)
      const count = Math.min(30, Math.max(1, Number(args?.count) || all.length))
      const slice = all.slice(from - 1, from - 1 + count)
      return {
        ok: true,
        count: slice.length,
        totalEarlierAvailable: all.length,
        lines: slice.map(said),
      }
    },
    concurrencySafe: true,
  }

  /**
   * 任务板三件（dsh 的 Agent Teams：一块板、owner、blockedBy，干活的是成员本身）。
   * 本仓此前只有人在界面上点（`GroupMessagesView` 那个 tab + `advanceSwarmTask`），
   * 成员既看不见这块板、也不能认领与交差 —— 于是「分工」只是一个图，不是一件事。
   * 三件都**不接 agentId 参数**：身份由构造这一格的调用方绑定，模型填不了别人的名字去认领。
   */
  const swarmTools: AgentTool[] = opts.swarm ? (() => {
    const board = opts.swarm!
    const listTool: AgentTool = {
      name: 'task_list',
      description:
        `看任务板「${board.boardName}」上有些什么：每条的 id、标题、状态、主人，`
        + '以及还挡着它的依赖（blockedBy）。想动手之前先看清哪条没人认领、哪条被挡住。',
      parameters: { type: 'object', properties: {}, required: [] },
      execute() {
        const r = board.read()
        const tasks = r?.tasks || []
        if (!tasks.length) return { ok: true, count: 0, tasks: [], note: '这块板现在是空的（没人建过任务）' }
        return {
          ok: true,
          count: tasks.length,
          tasks: tasks.map((x) => ({
            id: x.id,
            title: x.title,
            status: x.status,
            owner: String(x.assignee || '') || '(无人认领)',
            blockedBy: (x.deps || []).filter((d) => {
              const y = tasks.find((z) => z.id === d)
              return !y || y.status !== 'done'
            }),
            ...((x as { result?: unknown }).result ? { result: String((x as { result?: unknown }).result).slice(0, 200) } : {}),
          })),
        }
      },
      concurrencySafe: true,
    }
    const claimTool: AgentTool = {
      name: 'task_claim',
      description:
        '认领一条任务（把它标成你在做）。被依赖挡住、或已经有主人时会失败并说清原因 —— '
        + '失败不是让你换个说法重试，是让你**换一条或等那条先交**。',
      parameters: {
        type: 'object',
        properties: { task_id: { type: 'string', description: '任务 id（取自 task_list）' } },
        required: ['task_id'],
      },
      execute(args: Record<string, unknown>) {
        const id = String(args?.task_id ?? '').trim()
        if (!id) return { ok: false, reason: '没带 task_id —— 先调 task_list 看清有哪几条' }
        const r = board.claim(id)
        return r.ok ? { ok: true, note: `已记下：${id} 现在由你做` } : { ok: false, reason: r.reason }
      },
    }
    const doneTool: AgentTool = {
      name: 'task_done',
      description:
        '交一条你认领的任务，并**附一句结论**（会写进任务卡，别人点开就看到做了什么）。'
        + '没做完就别交 —— 交上去一条假的「做完了」比挂着更糟。',
      parameters: {
        type: 'object',
        properties: {
          task_id: { type: 'string', description: '任务 id' },
          result: { type: 'string', description: '一句话结论（做了什么、产出在哪）' },
        },
        required: ['task_id', 'result'],
      },
      execute(args: Record<string, unknown>) {
        const id = String(args?.task_id ?? '').trim()
        const note = String(args?.result ?? '').trim()
        if (!id) return { ok: false, reason: '没带 task_id' }
        if (!note) return { ok: false, reason: '没带 result —— 交差要说清做了什么，不写就等于没交' }
        const r = board.complete(id, note)
        if (r.ok) box.taskDone = { taskId: id, note }
        return r.ok ? { ok: true, note: `已记下：${id} 交了` } : { ok: false, reason: r.reason }
      },
    }
    const newTaskTool: AgentTool = {
      name: 'channel_new_task',
      description:
        `往任务板「${board.boardName}」上**新建**一条任务（标题必给，说明可选）。`
        + '建好之后用 `task_list` 确认、由任意成员 `task_claim` 认领。'
        + '只建真正拆出来的活，别拿它当便签。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '任务标题（一句话）' },
          detail: { type: 'string', description: '可选：说明 / 验收' },
        },
        required: ['title'],
      },
      execute(args: Record<string, unknown>) {
        const title = String(args?.title ?? '').trim()
        if (!title) return { ok: false, reason: '没带 title —— 建任务要先说清是哪条' }
        const detail = String(args?.detail ?? '').trim() || undefined
        const r = board.newTask({ title, detail })
        return r.ok ? { ok: true, note: '任务已建，用 task_list 认领' } : { ok: false, reason: r.reason }
      },
    }
    return [listTool, claimTool, doneTool, newTaskTool]
  })() : []

  // ── 跨频道那只手（2026-10-24，对齐参照物 `channel-tool.ts:209` 那一族）─────────
  // 成员此前只能对**当前**频道说话 ⇒「把这份结论转到 bug 反馈群」结构上做不到：
  // WQ Alpha挖掘群那 260 条里同一份 bug 反馈被轮流贴了五遍，就是这个形状的代价。
  // 这三件**不吃工具档位**：与 channel_reply 同族，动的只是应用内的频道数据，
  // 不碰本机文件与网络；`noTools` 拦的是工作工具，不该顺手把"换个群说话"一起关掉。
  // 身份仍不让模型填（同 swarm 那三件）：发送者恒是本轮的这位成员。
  const bus = getChannelBus()
  const me = String(opts.memberId || '')
  const crossTools: AgentTool[] = bus && me ? [
    {
      name: 'channel_list',
      description: '列出你自己在册的频道（名字、成员数、最后一条），当前这个群也在里面。要往别的群转东西先用它认路。',
      parameters: { type: 'object', properties: {} },
      execute() {
        const rows = bus.list(me)
        if (!rows.length) return { ok: true, channels: [], note: '你不在任何其他频道里' }
        return {
          ok: true,
          channels: rows.map((r) => ({ name: r.name, members: r.members.length, lastAt: r.lastAt, lastBody: r.lastBody.slice(0, 60) })),
        }
      },
    },
    {
      name: 'channel_read',
      description: '读某个**你在册**频道的最近几条消息（当前这个群不必调，上下文里已经有）。',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: '频道名，照 channel_list 给的那份写' },
          limit: { type: 'integer', description: '读几条，缺省 8，最多 30' },
        },
        required: ['channel'],
      },
      execute(args: Record<string, unknown>) {
        const r = bus.read(me, String(args?.channel ?? '').trim(), Number(args?.limit) || 8)
        return r.ok ? { ok: true, lines: r.lines } : { ok: false, reason: r.error }
      },
    },
    {
      name: 'channel_post',
      description:
        '以你自己的身份往另一个**你在册**的频道发一句（转 bug 反馈、通知另一组人在做同一件事）。'
        + '这会落盘并叫醒那边的成员，所以只发有内容的一句话，不要拿来刷屏。',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: '目标频道名' },
          body: { type: 'string', description: '发过去的正文（第一人称，独立可读）' },
        },
        required: ['channel', 'body'],
      },
      execute(args: Record<string, unknown>) {
        const r = bus.post(me, String(args?.channel ?? '').trim(), String(args?.body ?? '').trim())
        return r.ok
          ? { ok: true, note: `已发到频道「${args?.channel}」，与本群这条轮次互不影响` }
          : { ok: false, reason: r.error }
      },
    },
  ] : []

  return { tools: [replyTool, passTool, readTool, ...swarmTools, ...crossTools], box }
}

/**
 * 发言协议段（进 system prompt，与三工具一一对应）。
 * 参考口径：`agent-phone-prompt.ts:80-114`（行为引导 + 内省模板 + 字数偏好）。
 */
export function buildChannelProtocol(input: {
  memberName: string
  roster: Array<{ name: string; self?: boolean }>
  delivered: number
  dropped: number
  mentioned: boolean
  proactive: boolean
  guardLimit?: number
  toolPolicy?: 'read' | 'none' | 'full'
  /** 这块板的名字（给了才会把任务板那三件工具的存在说给模型 —— 它不知道有，就永远不会调） */
  board?: string
  /**
   * 群公告（= 频道 description，2026-10-25 用户「公告要进所有助手上下文」）。
   * 固定短块 + 300 字封顶：它是背景不是消息，不进未读数、不触发唤醒；空 = 整段不出现。
   */
  announcement?: string
  /** 跨频道那三件此刻真的在（总线已登记）⇒ 协议段要提一句，理由与 board 同一格 */
  crossChannel?: boolean
  /**
   * 一对一私聊：**没有「没 @ 我就 pass」这回事** —— 对方的话本来就是对你说的。
   * 群聊那条「没 @ 你 ⇒ 抢答会挤掉别人」的纪律照搬进私聊会让被派活的一方直接弃权
   * （2026-10-25 实测：张弥唯收到指派任务仍回了 pass）。
   */
  direct?: boolean
  /**
   * 这一轮是**派活回执**（她刚交差、而你是这条私聊里派活的那一方）：
   * 必须回一句确认/下一步，不许弃权。判据在 scheduler 的 `workAckTaskOf` 一处。
   */
  mustAck?: { taskTitle?: string }
}): string {
  const others = input.roster.filter((r) => !r.self).map((r) => r.name)
  const lines: string[] = []
  lines.push('# 群聊发言协议')
  lines.push(
    `你现在在群聊里，身份是「${input.memberName}」。**你只代表你自己**：不要替其他成员发言、`
    + `不要总结别人的话、不要以"助手/AI"自称。群里还有：${others.length ? others.join('、') : '（暂无其他成员）'}。`,
  )
  const announcement = String(input.announcement || '').trim()
  if (announcement) {
    const text = announcement.length > 300 ? announcement.slice(0, 300) + '…' : announcement
    lines.push(`【本群公告】${text}`)
  }
  lines.push(
    `- 只有调用 \`channel_reply\` 的内容才会真的发到群里；你直接输出的文字没人看得到。`,
  )
  lines.push(
    `- 与己无关、或这轮没有增量信息时，调用 \`channel_pass\` 弃权（沉默是正常且被鼓励的选择，不要为了刷存在感发言）。`,
  )
  lines.push(
    `- 本轮给你的是最近 ${input.delivered} 条消息${input.dropped > 0 ? `，更早的 ${input.dropped} 条被窗口截掉，需要时用 \`channel_read_context\` 补读` : ''}。`,
  )
  // 工具可用性必须显式说一句：模型不知道自己有工具，就永远不会去调（用户实测「群里没法调用工具」）
  if (input.toolPolicy === 'none') {
    lines.push('- 本频道设为**纯说话**：没有工作工具可用，需要查证时直说"我去查"并弃权本轮。')
  } else {
    lines.push(
      input.toolPolicy === 'full'
        ? '- 你可以直接调用工作工具（读文件/检索/shell/联网等）把事实查清再回答；查完仍要用 channel_reply 发话。'
        : '- 你可以用**只读类**工具核实事实（read/glob/grep/read_image/web_fetch/web_search/skill/now），'
        + '需要写文件、跑命令或装卸节点包时请直说"这需要我本人在单聊里做"，不要硬试。',
    )
    lines.push('- 用工具是为了说得准，不是拖时间：一次查证足够就先给结论，别在群里连查十轮。')
  }
  if (input.direct) {
    lines.push(
      '- 这是**一对一私聊**：她的话就是对你说的。该确认就确认、该查证就查证、该动手就用工具动手；'
      + '**不要用「这条没有 @ 我」当弃权的理由**。',
    )
  } else if (input.proactive) {
    lines.push('- 这次是系统点醒（没有人 @ 你）：只在确有增量价值时插话一句，否则 pass。')
  } else if (input.mentioned) {
    lines.push('- 这条消息 @ 到了你：优先回应，除非确实与你无关。')
  } else {
    lines.push('- 这条消息没有 @ 你：抢答会挤掉更合适的成员，除非你确有独有价值，否则 pass。')
  }
  if (input.board) {
    lines.push(
      `- 这块频道任务板叫「${input.board}」：先用 \`task_list\` 看有哪几条，`
      + '要动手就 `task_claim` 认领（被依赖挡住或已有主人会失败并说清为什么），做完 `task_done` 交差并附一句结论；'
      + '看到新拆出来的活就 `channel_new_task` 建一条（标题给全），建好让别人认领。',
    )
    lines.push('- 认领了就要交：挂着一条 doing 却不说结果，别人看到的是它还在做，而真相可能早就停了。')
  }
  if (input.crossChannel) {
    lines.push(
      '- 你还有跨频道那三件：`channel_list` 看你在哪些群里、`channel_read` 读某个群的最近几条、'
      + '`channel_post` 以你自己的身份往那个群发一句（转 bug 反馈、通知另一组人在做同一件事）。'
      + '只发有内容的整句，别拿它刷屏；发进去的那一轮不是你现在的这条轮次，之后要不要跟进由你决定。',
    )
  }
  if (input.mustAck) {
    lines.push(
      `- **这一轮是派活回执**：她已交差${input.mustAck.taskTitle ? `（任务「${input.mustAck.taskTitle}」已完成）` : ''}。`
      + '你必须调用 `channel_reply` 回一句确认或下一步，**不能 `channel_pass`**（这一轮弃权会被工具拒绝）。',
    )
  }
  if (input.guardLimit) {
    lines.push(`- 本轮全群最多 ${input.guardLimit} 次发言机会（用尽即止），请把它们留给真正需要的表达。`)
  }
  return lines.join('\n')
}
