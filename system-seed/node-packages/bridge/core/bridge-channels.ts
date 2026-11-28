import type { ConnectionConfig, Channel, ChannelMessage, ChannelSettings } from '../../../src/core-types.ts'
import { restFetch, type ApiResult } from '../../net/core/net-rest.ts'
// 措辞单点（进度行与成员落点同一族），界面只挑不写第二份
import { memberOutcomeLabel } from './bridge-group-chat-silence.ts'
export interface ChannelsListResp {
  channels: Channel[]
  bookmarks: Record<string, unknown>
}

/**
 * 「模型覆写」那一格里只有模型名、供应商是空的 —— 成对改造**之前**落的历史数据就是这一形
 * （实测三张频道文档都是 `modelOverride: 'bonsai2-27b'` 而没有 provider 那格）。
 * 按名字去清单里对一位：恰好一家有 ⇒ 用那一家；多家同名 ⇒ 不猜（那是另一颗模型的口径）。
 *
 * 为什么值得单独一处：界面上不这么做，下拉就拿 `::bonsai2-27b` 去配 `custom-6::bonsai2-27b`，
 * 配不中于是把**值本身**摊在框里（2026-10-24 实拍），用户据此判「覆写是摆设」——
 * 而它其实正在跑，那一次失败来自被打的那一台提供方回了 503。
 */
export function resolveOverrideProvider(
  modelId: unknown,
  storedProvider: unknown,
  groups: ReadonlyArray<{ providerId: string; models: ReadonlyArray<{ id: string }> }> | null | undefined,
): { providerId: string; guessed: boolean; matches: number } {
  const id = String(modelId ?? '').trim()
  if (!id) return { providerId: '', guessed: false, matches: 0 }
  const hits = (groups || []).filter((g) => (g.models || []).some((m) => m.id === id)).map((g) => g.providerId)
  const stored = String(storedProvider ?? '').trim()
  if (stored) return { providerId: stored, guessed: false, matches: hits.length }
  return { providerId: hits.length === 1 ? hits[0] : '', guessed: hits.length === 1, matches: hits.length }
}

export function channelsList(cfg: ConnectionConfig): Promise<ChannelsListResp> {
  return restFetch(cfg, '/api/channels') as Promise<ChannelsListResp>
}

/**
 * 覆写那一格空着时，每位成员吃的是她**档案里**那颗模型；那一格若没有任何启用中的提供方供它，
 * 她一开口必然失败。2026-10-24 实测：名册 10 位里 4 位如此（两颗 `gpt-4o`、一颗
 * `MiniCPM5-1B-F16`、一颗空着）—— 而这件事此前只有跑完一轮、满屏降级气泡之后才看得见。
 *
 * `groups` 取 `modelGroupsFromSummary` 的输出（它已经把停用的提供方与零模型的提供方剔掉），
 * 所以「命中」的口径就是「此刻有一位启用的供方供这颗」。**清单没读回来 ⇒ 不下结论**：
 * 空 groups 会被读成「全员都没模型」，那是拿读失败冒充读数。
 */
export function unservedProfileModels(
  agents: ReadonlyArray<{ id?: string; name?: string; chatModel?: string } | null | undefined> | null | undefined,
  groups: ReadonlyArray<{ providerId: string; models: ReadonlyArray<{ id: string }> }> | null | undefined,
): Array<{ id: string; name: string; model: string; why: 'empty' | 'unserved' }> {
  if (!Array.isArray(groups) || !groups.length) return []
  const served = new Set<string>()
  for (const g of groups) for (const m of g?.models || []) served.add(String(m?.id ?? ''))
  const out: Array<{ id: string; name: string; model: string; why: 'empty' | 'unserved' }> = []
  for (const a of agents || []) {
    if (!a?.id) continue
    const model = String(a.chatModel || '').trim()
    if (!model) out.push({ id: a.id, name: a.name || a.id, model: '', why: 'empty' })
    else if (!served.has(model)) out.push({ id: a.id, name: a.name || a.id, model, why: 'unserved' })
  }
  return out
}

/**
 * ticker 送达进度快照（-20 送达可见性）。
 * 参考项目频道页顶部就有这一行「正在送达 X（n/m）」——没有它，用户只能盯着气泡一个个冒出来，
 * 分不清"系统在排队送达"还是"卡住了"。
 */
export interface TickerSnapshotEntry {
  channel: string
  pendingRound?: boolean
  running?: boolean
  checks?: number
  delivering?: string
  deliveredCount?: number
  memberTotal?: number
  bookmarks?: Record<string, number>
  /**
   * 每位成员这一轮的落点（参照物 Agent Phone 活动那一族的对应物）：
   * `replied` 发了言 · `passed` 自己弃权 · `silent` 没被唤醒/没表态 · `failed` 这轮生成出错。
   * 此前屏上只有「回复中 / 空闲」两档 —— "她看了没回"与"她根本没被叫醒"是同一种画法。
   */
  outcomes?: Record<string, { outcome: string; at: number; dropped?: number }>
  /** Batch 3 ()：排队中的轮次深度（在途闸读数） */
  queued?: number
  /** Batch 3 ()：背压触发次数 */
  backpressureHits?: number
  /** Batch 3 ()：去重命中次数 */
  dedupHits?: number
  /** Batch 3 ()：内容分级计数（text/emoji/system/recall/protocol） */
  classCounts?: Record<string, number>
}

/**
 * 落点 → 屏上那一格的话。带上"更早 N 条因超出送达窗口没附给她"——
 * 模型那侧一直知道这件事（context 里写着），屏上此前不知道，于是用户以为"她看到的是全部"，
 * 而她其实是断着上下文回的（这一格与「她为什么答错了对象」直接相关）。
 */
export function memberRoundNote(outcome: unknown, dropped?: unknown): string {
  const base = memberOutcomeLabel(typeof outcome === 'string' ? outcome : '')
  const n = Number(dropped)
  return Number.isFinite(n) && n > 0 ? `${base || '这轮回了话'} · 更早 ${n} 条没送到` : base
}

/**
 * 成员芯片上那一句（主屏那排名字旁边）。与 `memberRoundNote` 的差别只有一条：
 * **发了言就返回空串** —— 她那条气泡已经在屏上，芯片再写一遍只是噪音。
 * 判据住这里（纯函数），视图只负责画；`channel-dm` 那条锁钉的是视图接线，
 * 这一条钉的是规则本身（两处各写一遍条件 = 早晚上屏长出一个"发了言"的重复标签）。
 */
export function memberChipNote(outcome: unknown, dropped?: unknown): string {
  const kind = typeof outcome === 'string' ? outcome : ''
  if (!kind || kind === 'replied') return ''
  return memberRoundNote(kind, dropped)
}
export function channelsTickerSnapshot(cfg: ConnectionConfig): Promise<{ ok: boolean; snapshot: TickerSnapshotEntry[]; events?: TickerEventRow[] }> {
  return restFetch(cfg, '/api/channels/ticker/events') as Promise<{ ok: boolean; snapshot: TickerSnapshotEntry[]; events?: TickerEventRow[] }>
}

/**
 * ticker 的事件环（后端内存 50 条）。这一格此前**后端一直有、前端类型里没有** ——
 * 于是"本轮预算用满""私聊跳数收口""某成员这轮生成失败"三类事实在屏上零解释：
 * 用户只看到一群安静的人，分不清是排队、是预算用满、还是坏了。措辞见
 * `lib/group-chat-silence.ts`（纯函数，可单测）。
 */
export interface TickerEventRow {
  type: string
  channel: string
  at: number
  detail?: Record<string, unknown>
}

/**
 * 群里「谁正在动哪件手」的现况（后端内存态单点，读时判陈旧）。
 * 为什么单独一条口、而不是塞进频道详情：频道文档每 2s 整份写盘，把瞬时进度挂到消息上
 * 就是往盘里写半截状态，崩一次留一条永远「执行中」的假消息。
 */
export interface MemberCallRow {
  id: string
  name: string
  status: 'preparing' | 'running' | 'success' | 'failed' | 'stopped'
  at: number
  lastAt: number
}
export interface MemberActivityEntry {
  channel: string
  memberId: string
  since: number
  lastAt: number
  calls: MemberCallRow[]
  /** 「说一句 → 动这批手 → 再说一句」的时序（后端 member-activity 现算）；旧后端没有这一格 */
  parts?: Array<
    | { kind: 'say'; text: string }
    | { kind: 'tools'; calls: MemberCallRow[] }
  >
}
export function channelsActivity(
  cfg: ConnectionConfig,
  channel: string,
): Promise<{ ok: boolean; activity?: MemberActivityEntry[]; error?: string }> {
  return restFetch(cfg, `/api/channels/activity?channel=${encodeURIComponent(channel)}`) as Promise<{ ok: boolean; activity?: MemberActivityEntry[]; error?: string }>
}

export function channelGet(
  cfg: ConnectionConfig,
  name: string,
): Promise<{ id: string; name: string; description?: string; isDM?: boolean; messages: ChannelMessage[]; members: string[] }> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}`) as Promise<{
    id: string
    name: string
    description?: string
    /** 助手之间那条私聊 = 只读监看；判据要**打开会话时就拿到**，不能等频道列表轮询 */
    isDM?: boolean
    messages: ChannelMessage[]
    members: string[]
  }>
}

/**
 * 群聊归档导出（P2②）：Markdown 拼装唯一在后端叶子 channel-export.ts
 * （元数据头 + plain/full 两档 + 代发痕/工具痕迹），浏览器只负责拿件与下载。
 * 此前前端自己拼的极简版已收口，防止两份 Markdown 形状各自漂移。
 */
export function channelExportMarkdown(
  cfg: ConnectionConfig,
  name: string,
  mode: 'plain' | 'full' = 'plain',
): Promise<{ ok: boolean; markdown: string; filename: string; mediaType: string; messageCount: number }> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/export?mode=${mode}`) as Promise<{
    ok: boolean
    markdown: string
    filename: string
    mediaType: string
    messageCount: number
  }>
}

export function channelCreate(
  cfg: ConnectionConfig,
  body: { name: string; description?: string; members?: string[]; intro?: string },
): Promise<{ ok: boolean; id: string; name: string; members: string[] }> {
  return restFetch(cfg, '/api/channels', { method: 'POST', body }) as Promise<{
    ok: boolean
    id: string
    name: string
    members: string[]
  }>
}

export function channelPostMessage(
  cfg: ConnectionConfig,
  name: string,
  body: { body: string; quote?: { sender: string; body: string } },
): Promise<{ ok: boolean; timestamp: string; msgId?: string; sender?: string; takeover?: boolean }> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/messages`, { method: 'POST', body }) as Promise<{
    ok: boolean
    timestamp: string
    msgId?: string
    sender?: string
    takeover?: boolean
  }>
}



export function channelAddMember(cfg: ConnectionConfig, name: string, memberId: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/members`, {
    method: 'POST',
    body: { memberId },
  }) as Promise<ApiResult>
}

/**
 * 「助手信息」节点（私聊从频道拆出来的两段式只读面）的三条纯判据。
 * 为什么住这里：左栏「谁有会话」、右栏「对面是谁」只该有一份算法 ——
 * 视图里再写一遍条件，早晚上屏长出两套口径（memberChipNote 那条同形）。
 */
export interface DmPeerRef {
  /** 'user' = 我；否则是助手 id */
  id: string
}

/** 这条私聊是否属于某位助手：她在 members 里（我↔她那条 members 只放她），或 peerId 是她 */
export function dmInvolvesAgent(
  c: Pick<Channel, 'isDM' | 'members' | 'peerId'> | null | undefined,
  agentId: string,
): boolean {
  if (!c || !c.isDM || !agentId) return false
  if ((c.members || []).some((id) => String(id) === agentId)) return true
  return String(c.peerId || '') === agentId
}

/**
 * 她与**别的助手**之间的私聊清单（助手信息节点右栏的数据源）。
 * 「我 ↔ 她」那条不在这里 —— 它由单聊会话承载（见 node-packages/assistant-info/chats.ts 的 myChatSessionsOf）；
 * 频道里早年那几条 `与 X` 是空壳 DM，混进来就是用户实拍过的「有名字、没信息」。
 * 排序：有消息的在前（按最后一条时间倒序），没有消息的垫底按名字。
 */
export function peerDmConversationsOf<C extends Pick<Channel, 'isDM' | 'members' | 'peerId' | 'name' | 'lastTimestamp'>>(
  channels: readonly C[] | null | undefined,
  agentId: string,
): C[] {
  return (channels || [])
    .filter((c) => !!c && (c.members || []).length >= 2 && dmInvolvesAgent(c, agentId))
    .slice()
    .sort((a, b) => {
      const ta = String(a.lastTimestamp || '')
      const tb = String(b.lastTimestamp || '')
      if (ta !== tb) {
        if (!ta) return 1
        if (!tb) return -1
        return tb.localeCompare(ta)
      }
      return String(a.name || '').localeCompare(String(b.name || ''))
    })
}

/** 一条私聊里「对面是谁」：我↔她 ⇒ user；助手↔助手 ⇒ 另一位助手；认不出时回落 peerId */
export function dmPeerOf(
  c: Pick<Channel, 'members' | 'peerId'>,
  agentId: string,
): DmPeerRef {
  const others = (c.members || []).map(String).filter((id) => id && id !== agentId)
  if (others.length) return { id: others[0] }
  if (String(c.peerId || '') && String(c.peerId) !== agentId) return { id: String(c.peerId) }
  return { id: 'user' }
}

export function channelRemoveMember(cfg: ConnectionConfig, name: string, memberId: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/members/${encodeURIComponent(memberId)}`, {
    method: 'DELETE',
  }) as Promise<ApiResult>
}

// -7 (S7): 频道设置组 —— PATCH 为深合并（后端消毒，只覆写合法字段）
export function channelGetSettings(cfg: ConnectionConfig, name: string): Promise<{ ok: boolean; settings: ChannelSettings }> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/settings`) as Promise<{ ok: boolean; settings: ChannelSettings }>
}

export function channelPatchSettings(
  cfg: ConnectionConfig,
  name: string,
  settings: Partial<ChannelSettings>,
): Promise<{ ok: boolean; settings: ChannelSettings }> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}/settings`, {
    method: 'PATCH',
    body: { settings },
  }) as Promise<{ ok: boolean; settings: ChannelSettings }>
}


export function channelRename(
  cfg: ConnectionConfig,
  name: string,
  // -15 P3: pinned = 频道置顶（右键菜单消费；同端点 PATCH 深字段）
  body: { name?: string; description?: string; pinned?: boolean },
): Promise<ApiResult> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}`, { method: 'PATCH', body }) as Promise<ApiResult>
}

export function channelDelete(cfg: ConnectionConfig, name: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/channels/${encodeURIComponent(name)}`, { method: 'DELETE' }) as Promise<ApiResult>
}

// ── 蜂群任务图（swarm-tab MVP）──
export interface SwarmTaskBody {
  title: string
  detail?: string
  createdBy?: string
  assignee?: string
  deps?: string[]
}
export interface SwarmScopeResp {
  ok: boolean
  roster: {
    channelId: string
    members: Array<{ agentId: string; name?: string }>
    tasks: Array<{
      id: string
      title: string
      detail?: string
      createdBy: string
      assignee?: string
      status: 'todo' | 'doing' | 'done' | 'blocked'
      deps: string[]
      createdAt: string
      updatedAt: string
      result?: string
    }>
    mailbox: unknown[]
    seq: number
  }
}

export function swarmList(cfg: ConnectionConfig, scope: string): Promise<SwarmScopeResp> {
  return restFetch(cfg, `/api/swarm/${encodeURIComponent(scope)}/tasks`) as Promise<SwarmScopeResp>
}
export function swarmAddTask(cfg: ConnectionConfig, scope: string, body: SwarmTaskBody): Promise<unknown> {
  return restFetch(cfg, `/api/swarm/${encodeURIComponent(scope)}/tasks`, { method: 'POST', body }) as Promise<unknown>
}
export function swarmSetStatus(
  cfg: ConnectionConfig,
  scope: string,
  taskId: string,
  status: 'todo' | 'doing' | 'done' | 'blocked',
  result?: string,
): Promise<unknown> {
  return restFetch(cfg, `/api/swarm/${encodeURIComponent(scope)}/tasks/${encodeURIComponent(taskId)}/status`, {
    method: 'PATCH',
    body: { status, result },
  }) as Promise<unknown>
}
