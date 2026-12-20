/**
 * dm-tool.ts — 主动私聊另一位助手（参照物 `lib/tools/dm-tool.ts` 的 `dm`）
 * ============================================================================
 * 此前私聊只有一条生产者：人在群成员行上点「私聊」建一条空频道 —— 助手自己**结构上做不到**
 * （channel_reply 只对当前频道、channel_post 不发首条、都开不出新会话）。于是「助手与助手之间的
 * 私聊」在盘上永远空着。这一件补的就是那一格：
 *   · 建/复用同一对人那一条（幂等在后端稳定 id 上，不在工具里"先查再建"）
 *   · 以**调用者自己的身份**落一句（身份取 ctx.agentId，模型填不了别人的名字）
 *   · 叫醒对面回话（收口交给 ticker 的跳数上限 + 10s 冷却，这里不做轮次控制）
 *
 * 为什么执行器只经 channel-bus：频道数组 / 落盘 / 广播 / ticker 全在 mock 路由那一侧，
 * 这里直接 import 会把 HTTP 形状带进运行时（channel-bus.ts 头注同一条边界）。
 * 浏览器那份工具表执行时由 `remote.ts` 代到 `/api/agent/tool`，仍在后端那一侧跑 —— 不另开 REST 口。
 *
 * 权限：**每位助手都能发起**（用户 2026-10-28 裁定：私聊从频道拆成「助手信息」节点后权限平分，
 * 不再需要被设为主助手；此前的「只有主助手」特权见当日之前的账）。身份与叫醒的判据仍住实现那一侧
 * （`mock/routes-channels.ts` 的 bus.dm），这里只把拒绝原因原样交回模型 ——
 * 同一事实不在两处各写一遍。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import { getChannelBus } from '../../bridge/core/bridge-channel-bus.ts'
export const dmTool: AgentTool = {
  name: 'dm',
  description:
    '给另一位助手发一条私信（会建/复用你们之间那条私聊，并叫醒她回话）。'
    + '只是告知/请教/对齐一件事就别带 task；**要她真的动手做一件事**就带上 task（一句话任务），'
    + '这会同时在她的任务板上建一条并让她认领、执行、交差 —— 不是只在聊天里答应你。'
    + '要拿她的完整产出做后续步骤仍优先 subagent_job；私聊适合「让她去干一件她那边本来就该干的事」。'
    + '每位助手都能发起私聊（不必被设为主助手）；message / task 都应当是完整可独立阅读的一句话，不要用来刷屏。',
  parameters: {
    type: 'object',
    properties: {
      to: { type: 'string', description: '对方的 id 或名册里的名字（名册见系统提示里的成员表）' },
      message: { type: 'string', description: '要发过去的正文（第一人称，独立可读）' },
      task: { type: 'string', description: '（可选）要她真的去做的一件事，一句话可验收。带上它 = 同时在她的蜂群任务板上建一条指派给她的任务' },
      detail: { type: 'string', description: '（可选）任务的补充说明/验收口径，只有带 task 时才有意义' },
    },
    required: ['to', 'message'],
  },
  execute(args: Record<string, unknown>, ctx) {
    const me = String(ctx?.agentId || '').trim()
    if (!me) return { ok: false, reason: '当前会话没有绑定助手 —— 私聊要有一个在册的发起人' }
    const bus = getChannelBus()
    if (!bus) return { ok: false, reason: '频道服务这一侧还没登记（后端未就绪），私聊暂时发不出去' }
    const to = String(args?.to ?? '').trim()
    const message = String(args?.message ?? '').trim()
    const task = String(args?.task ?? '').trim()
    const detail = String(args?.detail ?? '').trim()
    if (!to) return { ok: false, reason: '没带 to —— 先看清名册里她叫什么' }
    if (!message) return { ok: false, reason: '没带 message —— 空私信只会叫醒她一次却什么都没说' }
    const r = bus.dm(me, to, message, task || undefined, detail || undefined)
    if (!r.ok) return { ok: false, reason: r.error }
    return {
      ok: true,
      channel: r.channel,
      to: r.to,
      ...(r.taskId ? { taskId: r.taskId } : {}),
      note: r.taskId
        ? `${r.created ? '已开一条新私聊' : '已接上原来的私聊'}并送达，同时在她的任务板上建了任务 ${r.taskId}（她会认领、执行、交差）`
        : `${r.created ? '已开一条新私聊' : '已接上原来的私聊'}并送达；她会在下一轮读到并可能回你`,
      __concludesTurn: true,
    }
  },
}
