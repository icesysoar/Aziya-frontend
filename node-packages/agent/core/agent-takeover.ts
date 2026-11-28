/**
 * lib/agent-takeover.ts — 接管状态的界面呈现单点（措辞与判定的唯一出口）
 * ============================================================================
 * 全仓有 9 处头像面各自手写 `<span class="*__avatar">`，接管角标若在各处现写判定与文案，
 * 就会长成 9 个版本（同一个状态在不同地方叫不同名字，正是 §0 硬规则 2 要防的）。
 * 所以这里只放**判定 + 措辞 + 时长格式化**，各处只负责把它摆进自己的 DOM。
 *
 * 数据源：`GET /api/agents` 的 `takeover` 字段（真相源 = mock 进程内的租约表）。
 * 视图对象刻意不含 `leaseId` —— 那是持有者凭据，只出现在取得接管那一次响应里。
 */
import type { AgentTakeoverView } from '../../../src/core-types.ts'
import { takeoverModeSpec, takeoverShouldDivert } from '../../takeover/core/takeover-modes.ts'
/** 名册项（只取用到的字段，不锁死 Agent 全形状）；共用角标组件的入参也用这个 */
export type TakeoverBearer = { takeover?: AgentTakeoverView } | null | undefined

/** 该助手当前是否被接管（无字段 / active=false 都算没被接管） */
export function isTakenOver(a: TakeoverBearer): boolean {
  return a?.takeover?.active === true
}

/** 接管视图（未接管给 null，调用方据此决定渲不渲染） */
export function takeoverOf(a: TakeoverBearer): AgentTakeoverView | null {
  return isTakenOver(a) ? (a as { takeover: AgentTakeoverView }).takeover : null
}

/**
 * 出件箱里还有没回城的代答 —— **与此刻是否仍被接管无关**。
 * 为什么不能拿 `isTakenOver` 当唯一门槛：租约到期（或被解除）后，控制器临终点出的那几条
 * 回话还躺在出件箱里，而单聊会话文档的唯一写者是浏览器 —— 轮询若跟着接管状态一起停摆，
 * 那些代答就永远上不了屏：角标摘了、话却悄悄丢了。服务端 `GET .../takeover` 本就不要求有租约。
 */
export function hasTakeoverOutbound(a: TakeoverBearer): boolean {
  return (a?.takeover?.outboundCount || 0) > 0
}

/** 剩余时长 `mm:ss`（超过 99 分钟收成 `1h34m` 形态，避免角标里出现 100:xx 这种怪数） */
export function formatTakeoverRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(Number(seconds) || 0))
  if (s >= 6000) return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** 控制者的来源种类 → 中文标签（未知种类原样显示，不硬归成「外部」骗人） */
function takeoverKindLabel(kind?: string): string {
  switch (String(kind || '')) {
    case 'mcp': return 'MCP'
    case 'skill': return '技能'
    case 'rest': return '外部调用'
    case 'ui': return '界面'
    case '': return '外部'
    default: return String(kind)
  }
}

/** 短角标文字（贴在头像角上，必须极短） */
export function takeoverBadgeText(a: TakeoverBearer): string {
  return isTakenOver(a) ? '接管' : ''
}

/**
 * 模式措辞（唯一出口 = 注册表的 `display_name`，界面不许自己拼「接管 · xx」）。
 * 未接管给空串；名册里没有 mode 键（2026-09-29 之前的旧响应）按缺省说。
 */
export function takeoverModeLabel(v: AgentTakeoverView | null | undefined): string {
  if (!v || !v.active) return ''
  return takeoverModeSpec(v.mode).display_name
}

/**
 * 对话头横幅主句 —— **措辞跟着模式走**（）。
 * 这条必须与分流点同源：`assist` 下她其实照常回答，若主句还写「正以她的身份说话」，
 * 界面就在替一件没发生的事说话（§1.6），而用户据此会以为自己发的话没人答。
 */
export function takeoverBannerTitle(v: AgentTakeoverView | null | undefined, agentName?: string): string {
  if (!v || !v.active) return ''
  const who = `${v.controllerName || '未知'}（${takeoverKindLabel(v.controllerKind)}）`
  const name = agentName || '这位助手'
  return takeoverShouldDivert(v)
    ? `${who} 正以 ${name} 的身份说话`
    : `${name} 正在自己回答，${who} 在接管中（可旁听、可插话）`
}

/** 横幅副句（与主句同一判据，两句话不许各判一次） */
export function takeoverBannerSub(v: AgentTakeoverView | null | undefined): string {
  if (!v || !v.active) return ''
  const base = takeoverShouldDivert(v)
    ? '这条会话里回你话的不是她本人（她的自动应答已暂停）'
    : '这一轮仍由她本人回答（她的自动应答没有暂停）；接管者插进来的话在那条气泡的悬浮说明里点明是谁借她的口'
  return v.note ? `${base} · 缘由：${v.note}` : base
}

/**
 * 状态短句（2026-11-15 用户裁定：浮窗副行只说**状态本身**）。
 * 主句已经说了「谁在借谁的口」，这里不再重复「回你话的不是她本人」——
 * 只说这一档最要紧的那件事：她的自动应答停了没有。
 */
export function takeoverBannerState(v: AgentTakeoverView | null | undefined): string {
  if (!v || !v.active) return ''
  return takeoverShouldDivert(v) ? '她的自动应答已暂停' : '这一轮仍由她本人回答'
}

/**
 * 一行说明（tooltip / 横幅副标共用）。
 * 待答与丢弃都要说出来：被接管期间本来会叫醒她的消息进了收件箱，
 * 若已经因为超上限丢了，界面装作「都在」就是把信息缺失藏进文案里。
 */
export function takeoverSummary(v: AgentTakeoverView | null | undefined): string {
  if (!v || !v.active) return ''
  const who = `${v.controllerName || '未知控制者'}（${takeoverKindLabel(v.controllerKind)}）`
  // 模式并进主句而不是另起一段：待答数在协作模式下必然是 0，把它和「她自己在答」分开读
  // 会让人以为「没人答」
  const modeNote = takeoverShouldDivert(v) ? '' : '（这一轮由她自己回答）'
  const bits = [`正被 ${who} 接管${modeNote}`, `剩余 ${formatTakeoverRemaining(v.secondsLeft || 0)}`]
  if (v.pendingCount) bits.push(`${v.pendingCount} 条待答`)
  // 两条队列分开说：合成一个数就会把「浏览器没搬走过程记录」讲成「你的话丢了」
  // （实测那 29 条正是出件箱那一侧，而旧文案一直指着收件箱）。
  const pd = v.pendingDroppedCount
  const od = v.outboundDroppedCount
  if (pd != null || od != null) {
    if (pd) bits.push(`你说的话被丢了 ${pd} 条（接管者一直没来取）`)
    if (od) bits.push(`过程记录丢了 ${od} 条（浏览器没在搬出件箱）`)
  } else if (v.droppedCount) {
    // 老后端只发合数：说「共丢 N 条」，不指认是哪一侧（指认错了比不指认更坏）
    bits.push(`接管队列共丢 ${v.droppedCount} 条`)
  }
  if (v.note) bits.push(`缘由：${v.note}`)
  return bits.join(' · ')
}

/** 气泡上的代发标记（消息 `origin.takeover`，与名册视图是两个东西：前者进长期聊天记录） */
export function takeoverMarkText(mark?: ({ controllerName?: string; controllerKind?: string; tool?: string } & Record<string, unknown>) | null): string {
  if (!mark) return ''
  // ：接管期的过程不再有一种专属行形状（虚线「接管操作」已删），但**控制者用了哪件工具**
  // 仍然要说得出来 —— 它进这枚标记的悬浮说明，完整形状看气泡里那张 ToolCallCard。
  const tail = mark.tool ? `（最近操作：${mark.tool}）` : ''
  return `借其口：${mark.controllerName || '未知'}（${takeoverKindLabel(mark.controllerKind)}）${tail}`
}
