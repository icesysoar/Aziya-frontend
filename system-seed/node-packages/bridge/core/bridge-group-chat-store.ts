/**
 * group-chat-store.ts — 群聊共享状态唯一真相源 (-13 · S13-P1)
 * ============================================================================
 * 从 GroupChatPanel.vue 焊死态整体外置（行为保持重构）：频道/成员/消息/输入/
 * 引用草稿/短轮询/swarm 名册/基因侧栏 + ChatSocket 生命周期。
 * 模式照 session-store：模块级 ref 单例 + useGroupChatStore()，非 pinia。
 *
 * 宿主挂载协议（宿主 = 群聊工作流里的 group-* 板块，防各连一条 WS）：
 *   onMounted → retain()   ：计数 0→1 时建连 + 拉取；>1 仅拉取
 *   onBeforeUnmount → release()：计数 1→0 时关连接 + stopPolling + 状态复位
 *     （复位 = 旧「组件实例态随卸载丢弃」语义的等价平移，单测逐例 mount 不受污染）
 *
 * S13 Phase 2 的群聊板块 Board（现五块：sidebar/messages/composer/settings/genes）
 * 全部消费本 store（板块间不传 props，
 * 与聊天页四板块靠 session-store/ui-store 联动同构）。
 */
import { ref, computed, watch, type Ref, type ComputedRef } from 'vue'
import { nowStamp } from '../../../src/core-time-stamp.ts'
// 「安静下来了」的那一句解释（纯函数在 lib 里，可脱离 store 单测）
import { tickerSilenceNote } from './bridge-group-chat-silence.ts'
import { agentsList } from '../../agent/core/agent-agents.ts'
import {
  channelsList,
  channelGet,
  channelCreate,
  channelPostMessage,
  channelRename,
  channelDelete,
  channelExportMarkdown,
  channelsTickerSnapshot,
  channelsActivity,
  swarmList,
  swarmAddTask,
  swarmSetStatus,
} from './bridge-channels.ts'
import type { Agent, Channel, ChannelMessage, ServerEvent } from '../../../src/core-types.ts'
import type { MemberActivityEntry } from './bridge-channels.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { logger } from '../../../src/core-logger.ts'
import { ChatSocket } from '../../net/core/net-ws.ts'
import {
  layoutSwarmGraph,
  nextSwarmStatus,
  type TeamRoster,
  type TeamTask,
} from '../../agent/core/agent-swarm.ts'
import { fetchGenes, type Gene, type GeneSourceState } from '../../experience/core/experience-genes.ts'
// ：自进化环的候选基因（群聊是群失败经验的产地，这里给同一面板接上候选分区）
// ：扩到 EMA 计量与进化胶囊（群聊面不按助手过滤 —— 这里看的就是全场）
// ：再扩循环状态机（读数行 + enabled 开关）
import { fetchGeneCandidates, adoptGeneCandidate, consolidateGeneCandidates, fetchGeneStats, fetchCapsules, fetchEvolutionState, fetchEvolutionEvents, setEvolutionConfig, type GeneCandidate, type GeneStat, type Capsule, type EvolutionSnapshot, type EvolutionEvent } from '../../experience/core/experience.ts'
const chatConfig = buildConnectionConfig()

/* ── 身份色 token（原 GroupChatPanel V3②，群特性：agentId 稳定哈希 → --an-type-*）── */
const AGENT_COLOR_TOKENS = [
  'var(--an-type-data)',
  'var(--an-type-chat)',
  'var(--an-type-chart)',
  'var(--an-type-python)',
  'var(--an-type-code)',
  'var(--an-type-param)',
  'var(--an-type-text)',
  'var(--an-type-blueprint)',
]

// ─── 模块级状态（与旧组件态一一对应） ────────────────────────────────────────
const agents = ref<Agent[]>([])
const channelList = ref<Channel[]>([])
const activeChannelName = ref('')
const groupMessages = ref<ChannelMessage[]>([])
const groupMembers = ref<string[]>([])
const groupInput = ref('')
const groupBusy = ref(false)
const groupReplying = ref(false)
/** 送达进度一行（-20）：「正在送达 欧拉助手（2/3）」/「送达排队中」，轮询 ticker 快照得来 */
const tickerLine = ref('')
/** Batch 3 ()：当前频道排队中的轮次深度（在途闸读数）—— 0 = 无排队；来自 ticker 快照 queued */
const tickerQueued = ref(0)
/**
 * 本频道里每位成员**这一轮的落点**（replied / passed / silent / failed）。
 * 此前成员那一格只有「回复中 / 空闲」两档 —— "她看了没回"与"她根本没被叫醒"画成同一个样子，
 * 用户问"她们到底在不在干活"时屏上答不出来。数据来自 ticker 快照，读时已判陈旧。
 */
const memberOutcomes = ref<Record<string, { outcome: string; dropped: number }>>({})
/**
 * 群里「谁正在动哪件手」（现况，不落盘）：后端那一轮工具环的开始/每条调用状态变化写进
 * `runtime/multi-agent/member-activity.ts`，这里按频道轮询读回。
 * 为什么不是 WS：频道已有 400ms 的详情轮询在同一条循环里跑，加一条推流就是第二条生命周期；
 * 为什么不进频道详情：那份文档每 2s 整份写盘，挂上去就是往用户盘里写半截状态。
 */
const memberActivity = ref<MemberActivityEntry[]>([])
/**
 * 每位成员的 bookmark（`{ 频道: { 成员 id: 下一条待读下标 } }`）—— 快照口本来就带这一份，
 * 此前取完 `delivering/counts` 就把它扔了。送达回执（谁读到了这一条）只从它**推导**，
 * 不另存一份 `deliveredTo`：同一件事两处各存迟早有一处先漂（见 node-packages/group-messages/channel-delivery.ts 头部）。
 */
const tickerBookmarks = ref<Record<string, Record<string, number>>>({})
const showNewChannelForm = ref(false)

const geneRows = ref<Gene[]>([])
const genesLoading = ref(false)
const genesSource = ref<GeneSourceState>('ok')
const genesError = ref('')
const genesHint = ref('')
const genesLoaded = ref(false)
// ：候选基因（自进化环产出）—— 群聊面不按助手过滤（这里看的就是全场：各成员 + 无归属）
const candidateRows = ref<GeneCandidate[]>([])
const candidatesLoading = ref(false)
const consolidating = ref(false)
// ：EMA 计量现状 + 进化胶囊（群聊面全场视图；同一拍随基因库取回）
const geneStats = ref<GeneStat[]>([])
const capsules = ref<Capsule[]>([])
// ：循环状态机现状（读数行只读 + enabled 开关；同一拍取回）
const evolution = ref<EvolutionSnapshot | null>(null)
// ：进化事件流（提炼/采纳/复用的服务端账本，新→旧；同一拍取回，空表 = 分区不渲染）
const evolutionEvents = ref<EvolutionEvent[]>([])

const newChannelName = ref('')
const newChannelDesc = ref('')
const newChannelMembers = ref<string[]>([])

const quoteDraft = ref<{ sender: string; body: string; name: string } | null>(null)

/** 轮询路径的降级只 warn 一次：400ms 循环里失败会连发，逐拍刷屏本身就是失真 */
const pollWarnedOnce = new Set<string>()
function warnPollOnce(key: string, what: string, e: unknown): void {
  if (pollWarnedOnce.has(key)) return
  pollWarnedOnce.add(key)
  logger.warn('group-chat-store', what, e)
}

type SwarmTab = 'chat' | 'swarm'
const activeTab = ref<SwarmTab>('chat')
const swarmRoster = ref<TeamRoster | null>(null)
const swarmError = ref('')

/**
 * 频道写操作的失败说法（2026-09-28 生命周期矩阵：建群/改名现在会回 400/409）。
 * 此前这三条路径的 catch 里只有一句「静默降级」⇒ 用户点了「创建」什么也没发生，
 * 而现在服务端给的都是能直接念给人看的理由，藏起来就说不过去了。
 */
const channelError = ref('')
/** 从 restFetch 抛出的 `HTTP 400 … — {"ok":false,"error":"…"}` 里取服务端那句人话 */
function describeErr(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '')
  const m = raw.match(/\{"ok"\s*:\s*false[\s\S]*\}/)
  if (m) {
    try {
      const j = JSON.parse(m[0])
      if (j && typeof j.error === 'string' && j.error.trim()) return j.error.trim()
    } catch (e) { logger.warn('group-chat-store', '错误载荷不是干净 JSON，按原文回退:', e) }
  }
  return raw || '请求失败'
}
const swarmBusy = ref(false)
const showNewTaskForm = ref(false)
const newTaskTitle = ref('')
const newTaskAssignee = ref('')
const newTaskDeps = ref<string[]>([])

const SWARM_STATUS_LABEL: Record<string, string> = {
  todo: '待办', doing: '进行中', done: '已完成', blocked: '阻塞',
}
const SWARM_STATUS_ORDER = ['todo', 'doing', 'done', 'blocked'] as const

// ─── 派生 ────────────────────────────────────────────────────────────────────
const agentNameMap = computed<Record<string, string>>(() => {
  const m: Record<string, string> = {}
  for (const a of agents.value) m[a.id] = a.name
  return m
})
/** 主助手 id（set-primary 切换即跟随）—— 群聊面认「这是助手之间的私聊吗」时的对端锚（侧栏的私聊分区已拆成「助手信息」节点） */
const primaryPeerId = computed(() => agents.value.find((a) => a.isPrimary)?.id || '')
/**
 * 当前这条频道是不是**助手之间的私聊**（用户只能监看，不能插话 · 2026-10-25）。
 * 判据与后端那道 403 同形：isDM + 两方都是助手（members 里没有 'user'）。
 * 界面据此禁输入框、后端据同一事实拒消息 —— 同一事实两处**读同一份形状**，不各写一条规则。
 */
const activeChannel = computed(() => (channelList.value || []).find((c: any) => c?.name === activeChannelName.value))
/**
 * 打开会话那一刻拿到的形状（`channelGet` 的 isDM/members）。
 * 为什么要有它：频道列表每 2s 才刷一次，新建的私聊在列表里还没出现时
 * `activeChannel` 是 undefined ⇒ 只读判据晚一拍生效（用户 2026-10-25 实拍：
 * 点开「夏梓亚 · 方小禾」后输入框仍然能打字、提示仍是「发到群聊」）。
 * 先信打开时那份，列表刷新后两者同形、结果不变。
 */
const activeChannelMeta = ref<{ isDM?: boolean; members?: string[] } | null>(null)
/**
 * 群公告 = 频道已有的 `description`（2026-10-25 用户「公告要进所有助手上下文」）。
 * 不新增第二个字段：建群表单写的、导出读的都是这一格，此前**没有任何界面/提示词在读它**。
 */
const activeChannelDescription = ref('')
const monitorOnly = computed(() => {
  const live = activeChannel.value as { isDM?: boolean; members?: string[] } | undefined
  const c = activeChannelMeta.value || live
  return !!c?.isDM && Array.isArray(c.members) && c.members.length >= 2 && !c.members.includes('user')
})
const swarmTasks = computed<TeamTask[]>(() => swarmRoster.value?.tasks || [])
const swarmLayout = computed(() => (swarmRoster.value ? layoutSwarmGraph(swarmRoster.value) : null))
const swarmCounts = computed(() => {
  const c: Record<string, number> = { todo: 0, doing: 0, done: 0, blocked: 0 }
  for (const t of swarmTasks.value) c[t.status] = (c[t.status] || 0) + 1
  return c
})

function agentDisplayName(id: string): string {
  if (id === 'user') return '你'
  return agentNameMap.value[id] || id
}
function agentColor(id: string): string {
  if (!id || id === 'user') return 'var(--an-primary)'
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return AGENT_COLOR_TOKENS[h % AGENT_COLOR_TOKENS.length]
}
/** 消息归属 agent id（origin.agentId 优先，兼容仅 sender 的旧数据） */
function msgAgentId(m: ChannelMessage): string {
  const o = m.origin
  return o && o.kind === 'agent' ? o.agentId : m.sender
}
/** S11 内联任务卡：真相源唯一 = swarmRoster，查无任务才回落消息快照 */
function taskStatusOf(m: ChannelMessage): string {
  if (!m.taskRef) return ''
  const t = swarmTasks.value.find((x) => x.id === m.taskRef!.taskId)
  return t ? t.status : m.taskRef.status
}
function trunc(s: string, n = 12): string {
  return s && s.length > n ? s.slice(0, n) + '…' : s || ''
}

// ─── 数据动作（自 GroupChatPanel 原样搬运） ─────────────────────────────────
async function loadAgents() {
  try {
    agents.value = await agentsList(chatConfig)
  } catch (e) {
    // 2026-09-20 群聊头像不更新修复：原 `agents.value = []` 一次网络抖动即抹掉
    // 成员头像/名字。对齐 useAgentStore 口径：失败保留旧列表。
    logger.warn('group-chat-store', '拉取成员列表失败，保留旧列表:', e)
  }
}

async function loadChannels() {
  try {
    const r = await channelsList(chatConfig)
    channelList.value = r.channels || []
    // 群聊 × 聊天融合 (2026-09-25 实机验证): 原本「无选中频道就自动选第一个」——
    // 频道栏不再独占一页、承载面就是聊天页, 这条兜底等于**每次开机把单聊页劫持成群聊面**。
    // 现改为：频道只由用户点选 (左栏频道行 / 新建频道成功后的 selectChannel) 才生效。
  } catch {
    channelList.value = []
  }
}

async function selectChannel(name: string) {
  if (!name) return
  stopPolling() // 切频道 → 上一轮聚合立即失效
  activeChannelName.value = name
  activeChannelMeta.value = null // 上一频道的只读判据不许带到这一条上（加载完立刻填新的）
  try {
    const ch = await channelGet(chatConfig, name)
    groupMessages.value = ch.messages || []
    groupMembers.value = ch.members || []
    activeChannelDescription.value = String(ch.description || '')
    // 只读判据当场拿到（不等 list 轮询）：私聊=两方且没有 'user'
    activeChannelMeta.value = { isDM: !!ch.isDM, members: ch.members || [] }
  } catch {
    groupMessages.value = []
    groupMembers.value = []
    activeChannelDescription.value = ''
    activeChannelMeta.value = null
  }
  void loadSwarm()
}

/** 退出频道 = 回到单聊面。群聊 × 聊天融合 (2026-09-24 用户口径): 左栏点单聊会话时清掉
 *  当前频道，让同一块对话栏/输入栏落回会话流，单聊与群聊在同一条链路上来回切、不换工作流。 */
function leaveChannel() {
  if (!activeChannelName.value) return
  stopPolling()
  activeChannelName.value = ''
  groupMessages.value = []
  groupMembers.value = []
  activeChannelDescription.value = ''
  activeChannelMeta.value = null
}

/** 写群公告（≤300 字）：走频道 PATCH 那一条口；成功后本地读数与侧栏清单同步 */
async function updateChannelDescription(text: string): Promise<boolean> {
  const name = activeChannelName.value
  if (!name) return false
  const next = String(text || '').trim().slice(0, 300)
  const r = await channelRename(chatConfig, name, { description: next })
  if (!r || (r as { ok?: boolean }).ok === false) return false
  activeChannelDescription.value = next
  const row = (channelList.value || []).find((c: { name?: string }) => c?.name === name)
  if (row) (row as { description?: string }).description = next
  return true
}

async function createChannel() {
  const name = newChannelName.value.trim()
  if (!name) { channelError.value = '先给群起个名字：所有频道都按名字寻址，无名群既进不去也删不掉'; return false }
  channelError.value = ''
  try {
    await channelCreate(chatConfig, {
      name,
      description: newChannelDesc.value.trim(),
      members: newChannelMembers.value,
    })
    newChannelName.value = ''
    newChannelDesc.value = ''
    newChannelMembers.value = []
    showNewChannelForm.value = false
    await loadChannels()
    await selectChannel(name)
    return true
  } catch (e) {
    channelError.value = describeErr(e)
    return false
  }
}

function toggleNewMember(id: string) {
  const i = newChannelMembers.value.indexOf(id)
  if (i >= 0) newChannelMembers.value.splice(i, 1)
  else newChannelMembers.value.push(id)
}

/* ── 频道管理动作（-15 P3：侧栏右键菜单 = 首个 UI 消费点） ── */
async function renameChannel(name: string, nextName: string): Promise<boolean> {
  const t = nextName.trim()
  if (!t || t === name) return false
  channelError.value = ''
  try {
    await channelRename(chatConfig, name, { name: t })
  } catch (e) {
    channelError.value = describeErr(e)
    return false
  }
  if (activeChannelName.value === name) activeChannelName.value = t
  await loadChannels()
  if (activeChannelName.value === t) await selectChannel(t)
  return true
}

async function deleteChannel(name: string): Promise<boolean> {
  try {
    await channelDelete(chatConfig, name)
  } catch {
    return false
  }
  stopPolling()
  const wasActive = activeChannelName.value === name
  await loadChannels()
  if (wasActive) {
    const first = channelList.value[0]
    if (first) await selectChannel(first.name)
    else {
      activeChannelName.value = ''
      groupMessages.value = []
      groupMembers.value = []
    }
  }
  return true
}

async function togglePinChannel(name: string, pinned: boolean): Promise<void> {
  try {
    await channelRename(chatConfig, name, { pinned })
    await loadChannels()
  } catch (e) {
    logger.warn('group-chat-store', '频道置顶切换失败:', name, e)
  }
}

/**
 * 导出频道消息为 Markdown 文件（P2② 收口：拼装唯一在后端叶子 channel-export.ts，
 * 本函数只负责取件与触发下载 —— 两份 Markdown 形状不再各自漂移）。
 * mode: plain = 纯正文（右键菜单缺省）；full = 含元数据头/工具痕迹/思考摘要/代发痕。
 * GET 详情即已读的副作用不再发生（export 不读详情端点）。
 */
async function exportChannelMarkdown(name: string, mode: 'plain' | 'full' = 'plain'): Promise<void> {
  let md: string
  let filename: string
  try {
    const r = await channelExportMarkdown(chatConfig, name, mode)
    md = String(r.markdown || '')
    filename = String(r.filename || `${name}.md`)
  } catch {
    return
  }
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/* ── 短轮询聚合（V3③） ── */
let pollToken = 0
/** 轮询节拍计数（降频后用于每 ~6s 拉一次 ticker 快照，不必每轮都拉） */
let tickGlobal = 0
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function stopPolling() {
  pollToken++
  groupReplying.value = false
  // 那行进度是**上一个频道**的读数：pollToken++ 让在跑那轮的 finally 不再命中，于是它
  // 自己不清（见 :368 的 `if (pollToken === my)`）⇒ 切频道后界面还挂着「正在送达 X」。
  tickerLine.value = ''
}

async function refreshChannel(name: string) {
  const ch = await channelGet(chatConfig, name)
  if (activeChannelName.value !== name) return false
  groupMessages.value = ch.messages || []
  groupMembers.value = ch.members || []
  return true
}

/** 等成员回复：新消息前 400ms 快轮、20s 后降频 2s；首条回复后连续 3 次无新增即停。
 *  兜底窗口 5 分钟（**不是 45 秒**）—— 本地大模型冷加载 + 工具环实测要 90s+，
 *  旧值 45s 一到就停止轮询，结果"显存拉满、字却已经落在频道里但界面永远不刷"。 */
async function awaitAgentReplies(name: string, baseline: number) {
  const my = ++pollToken
  groupReplying.value = true
  const started = Date.now()
  const deadline = started + 300_000
  let last = baseline
  let stable = 0
  try {
    while (pollToken === my && Date.now() < deadline) {
      await sleep(Date.now() - started > 20_000 ? 2000 : 400)
      if (pollToken !== my || activeChannelName.value !== name) return
      try {
        await refreshChannel(name)
      } catch (e) {
        warnPollOnce('refresh:' + name, '频道轮询失败，保留上次结果继续:', e)
      }
      // 每 ~6s 取一次 ticker 快照 → 频道头部那行「正在送达 X（n/m）」（参考频道页顶部同物）
      if (++tickGlobal % 6 === 0) void refreshTickerLine(name)
      // 每一拍都取「她正在说什么 / 动哪件手」：这一格现在是**逐字那一行的来源**（成员的话在
      // channel_reply 之前不会落成消息），2 拍一次（~800ms）就已经是「一段一段蹦」而不是吐字。
      void refreshMemberActivity(name)
      const n = groupMessages.value.filter((m) => m.sender !== 'user').length
      if (n > last) {
        last = n
        stable = 0
        void loadAgents() // S8 徽标刷新
      } else if (n > baseline) {
        stable++
      }
      if (n > baseline && stable >= 3) return
    }
  } finally {
    if (pollToken === my) {
      groupReplying.value = false
      tickerLine.value = ''
      tickerQueued.value = 0
      // 现况条随这一轮一起收：消息本体已经有它自己的 toolCalls/trajectory（历史归那边说），
      // 留着这一份就是第二份「她做了什么」，两份迟早对不上
      memberActivity.value = []
    }
    // 左栏/频道栏的行摘要 (最后消息 + 未读 + 成员数) 来自列表接口，轮询只刷详情
    // → 一轮回复结束后必须补拉一次摘要，否则融合后的左栏频道行永远停在进群前。
    void loadChannels()
  }
}

/** 拉一次 ticker 快照并把本频道的送达进度翻成一行文案（失败静默 = 不打扰主链路） */
async function refreshTickerLine(name: string): Promise<void> {
  if (activeChannelName.value !== name) return
  try {
    const r = await channelsTickerSnapshot(chatConfig)
    if (activeChannelName.value !== name) return
    const s = (r?.snapshot || []).find((x) => x.channel === name)
    // Batch 3 ()：排队深度读数——空快照也归 0（不残留上一轮的数）
    tickerQueued.value = Number(s?.queued) || 0
    // bookmark 全频道一起收：切频道时不必等下一次轮询才有数（那会出现「有头像没回执」的空窗）
    tickerBookmarks.value = Object.fromEntries(
      (r?.snapshot || []).filter((x) => x && typeof x.channel === 'string')
        .map((x) => [x.channel, (x.bookmarks || {}) as Record<string, number>]),
    )
    if (!s) {
      memberOutcomes.value = {}
      tickerLine.value = tickerSilenceNote(name, r?.events)
      return
    }
    memberOutcomes.value = Object.fromEntries(
      Object.entries(s.outcomes || {}).map(([k, v]) => [k, { outcome: String(v?.outcome || ''), dropped: Number(v?.dropped) || 0 }]),
    )
    const who = s.delivering ? agentDisplayName(s.delivering) : ''
    const progress = s.running && who
      ? `正在送达 ${who}（${s.deliveredCount || 0}/${s.memberTotal || 0}）`
      : (s.pendingRound ? '送达排队中' : '')
    // 没在跑的时候不许留白：预算用满 / 私聊跳数收口 / 这轮生成失败，后端一直在记，
    // 此前前端类型里没这一格 ⇒ 屏上只剩"一群安静的人"，用户分不清是排队、是限流还是坏了
    tickerLine.value = progress || tickerSilenceNote(name, r?.events)
  } catch (e) {
    warnPollOnce('ticker:' + name, '送达快照口不可达，进度行本轮不显示:', e)
  }
}

/** 拉一次「成员正在动哪件手」的现况（失败静默 = 那一行不出现，不许打扰主链路） */
async function refreshMemberActivity(name: string): Promise<void> {
  if (activeChannelName.value !== name) return
  try {
    const r = await channelsActivity(chatConfig, name)
    if (activeChannelName.value !== name) return
    memberActivity.value = Array.isArray(r?.activity) ? r.activity : []
  } catch (e) {
    warnPollOnce('activity:' + name, '成员现况口不可达，现况行本轮不显示:', e)
  }
}

/* ── S6 引用回复 ── */
function startQuote(m: ChannelMessage) {
  const id = msgAgentId(m)
  quoteDraft.value = { sender: id, body: String(m.body || '').slice(0, 500), name: agentDisplayName(id) }
}
function clearQuote() {
  quoteDraft.value = null
}

async function sendGroupMessage(overrideText?: string) {
  const text = (overrideText ?? groupInput.value).trim()
  // 助手之间的私聊只读：界面禁输入框是第一道，这里是第二道（拖选/快捷键/别的宿主也拦得住）
  if (!text || !activeChannelName.value || groupBusy.value || monitorOnly.value) return
  const chName = activeChannelName.value
  const baseline = groupMessages.value.filter((m) => m.sender !== 'user').length
  const quote = quoteDraft.value ? { sender: quoteDraft.value.sender, body: quoteDraft.value.body } : undefined
  groupBusy.value = true
  channelError.value = ''
  try {
    const r = await channelPostMessage(chatConfig, chName, { body: text, ...(quote ? { quote } : {}) })
    // 乐观更新：立即显示自己的消息（身份与时间戳都用服务端给的那一份 ——
    // 自造一个 msgId 会让「先本地显示、后回读对齐」变成两条不同身份的消息）
    groupMessages.value = [
      ...groupMessages.value,
      { sender: 'user', timestamp: (r && r.timestamp) || nowStamp(), body: text, ...(r && r.msgId ? { msgId: r.msgId } : {}), ...(quote ? { quote } : {}) },
    ]
    groupInput.value = ''
    quoteDraft.value = null
    void awaitAgentReplies(chName, baseline)
  } catch (e) {
    channelError.value = describeErr(e)
  } finally {
    groupBusy.value = false
  }
}

/* ── 基因库板块（ui-80；待拆卡 #1 起为独立节点 group-genes） ── */
async function loadGenes(force = false) {
  if (genesLoading.value || (genesLoaded.value && !force)) return
  genesLoading.value = true
  candidatesLoading.value = true
  genesHint.value = ''
  try {
    const r = await fetchGenes(chatConfig)
    geneRows.value = r.genes
    genesSource.value = r.source
    genesError.value = r.error || ''
    // 「读不动」由面板那一支点名原因（带系统码），这里只补接口整个不可达的那一种
    if (!r.ok && r.source !== 'unreadable') genesHint.value = '基因库接口不可达（需 npm run mock）。'
    // ：候选同拍取回（接口不可达 → 空表，不影响基因区展示）
    const c = await fetchGeneCandidates(chatConfig)
    candidateRows.value = c.candidates
    // ：计量与胶囊同拍（同上：不可达 → 空表）
    const st = await fetchGeneStats(chatConfig)
    geneStats.value = st.stats
    const cp = await fetchCapsules(chatConfig)
    capsules.value = cp.capsules
    // ：循环状态同拍（不可达 → null，读数行与开关整块不渲染）
    const ev = await fetchEvolutionState(chatConfig)
    evolution.value = ev.state
    // ：进化事件同拍（不可达 → 空表，分区整块不渲染）
    const evs = await fetchEvolutionEvents(chatConfig)
    evolutionEvents.value = evs.events
  } catch {
    geneRows.value = []
    genesSource.value = 'missing'
    candidateRows.value = []
    geneStats.value = []
    capsules.value = []
    evolution.value = null
    evolutionEvents.value = []
  } finally {
    genesLoading.value = false
    candidatesLoading.value = false
    genesLoaded.value = true
  }
}
/** ：采纳候选 → 归属助手私有基因库（无归属 → 全局库）→ 刷新基因（「已采纳」由同 id 推出） */
async function onCandidateAdopt(c: GeneCandidate) {
  const r = await adoptGeneCandidate(c.id, chatConfig)
  if (r.ok) await loadGenes(true)
  else genesHint.value = `采纳失败：${r.error || '未知错误'}`
}
/** ：手动提炼（与后端周期 interval 同一纯函数）→ 重新取候选 */
async function onConsolidate() {
  if (consolidating.value) return
  consolidating.value = true
  try {
    const r = await consolidateGeneCandidates(chatConfig)
    if (!r.ok) { genesHint.value = `提炼失败：${r.error || '未知错误'}`; return }
    const c = await fetchGeneCandidates(chatConfig)
    candidateRows.value = c.candidates
    // ：手动轮也进状态机记账，读回新读数
    const ev = await fetchEvolutionState(chatConfig)
    evolution.value = ev.state
    // ：手动轮的事件也读回（提炼有产出/失败都会落账，面板展开即见最新）
    const evs = await fetchEvolutionEvents(chatConfig)
    evolutionEvents.value = evs.events
  } finally {
    consolidating.value = false
  }
}
/** ：循环启用开关（面板唯一写动作）→ 落地 config 接口后取回新状态（不乐观改本地，防假态） */
async function onEvolutionToggle(enabled: boolean) {
  const r = await setEvolutionConfig({ enabled }, chatConfig)
  if (r.ok && r.state) evolution.value = r.state
  else genesHint.value = `循环开关未生效：${r.error || '未知错误'}`
}
/** 注入 = 基因策略追加进群聊输入框，用户可编辑后再发（不自动发送） */
function onGeneApply(g: Gene) {
  const line = `# 经验基因 ${g.summary || g.id}\n策略：${g.strategy || ''}`
  groupInput.value = groupInput.value.trim() ? `${groupInput.value.trim()}\n${line}` : line
}
/** ：复用胶囊 = 该枚历史做法追加进群聊输入框（同 onGeneApply 链路；自动复用按触发信号在装配时进行） */
function onCapsuleApply(c: Capsule) {
  const line = `# 历史做法（胶囊 ${c.gene}）\n${c.summary || ''}\n做法：${c.content || ''}`
  groupInput.value = groupInput.value.trim() ? `${groupInput.value.trim()}\n${line}` : line
}

/* ── S11/B3 蜂群任务图 ── */
async function loadSwarm() {
  if (!activeChannelName.value) return
  try {
    const data = (await swarmList(chatConfig, activeChannelName.value)) as { ok?: boolean; roster?: TeamRoster }
    if (data && data.ok) swarmRoster.value = data.roster ?? null
  } catch (e) {
    logger.warn('group-chat-store', '蜂群名册拉取失败，保留上次名册:', e)
  }
}
function selectTab(tab: SwarmTab) {
  activeTab.value = tab
  if (tab === 'swarm' && activeChannelName.value) void loadSwarm()
}
async function createSwarmTask() {
  const title = newTaskTitle.value.trim()
  if (!title || !activeChannelName.value || swarmBusy.value) return
  swarmBusy.value = true
  swarmError.value = ''
  try {
    const res = (await swarmAddTask(chatConfig, activeChannelName.value, {
      title,
      createdBy: 'user',
      assignee: newTaskAssignee.value || undefined,
      deps: newTaskDeps.value,
    })) as { ok?: boolean; error?: string }
    if (res && res.ok === false) {
      swarmError.value = res.error || '创建失败'
    } else {
      newTaskTitle.value = ''
      newTaskAssignee.value = ''
      newTaskDeps.value = []
      showNewTaskForm.value = false
      await loadSwarm()
    }
  } catch {
    swarmError.value = '创建失败'
  } finally {
    swarmBusy.value = false
  }
}
async function advanceTask(taskId: string) {
  const t = swarmTasks.value.find((x) => x.id === taskId)
  if (!t || !activeChannelName.value) return
  const next = nextSwarmStatus(t.status)
  if (next === t.status) return // done/blocked 不自动推进
  try {
    await swarmSetStatus(chatConfig, activeChannelName.value, taskId, next)
    await loadSwarm() // WS 推送会刷新；兜底 reload
  } catch (e) {
    logger.warn('group-chat-store', '蜂群任务推进失败:', taskId, e)
  }
}

/* ── WS（swarm_update 实时刷新）+ 挂载引用计数 ── */
function onSwarmEvent(ev: ServerEvent) {
  if (ev.type === 'swarm_update' && ev.scope === activeChannelName.value) {
    const r = ev.roster as TeamRoster
    if (r) swarmRoster.value = r
  }
  /**
   * 频道新消息推送（2026-09-25 用户实测「它其实回了，我这边一个字没看见」）：
   * 慢模型（实测 76 秒）的回复会落在轮询窗口之外，只靠轮询就永远看不见。
   * 收到推送不自己 append —— 服务端才是真相源，直接回读详情，顺带免去乐观消息与
   * 服务端时间戳不一致造成的重复气泡。
   */
  if (ev.type === 'channel_message' && ev.scope === activeChannelName.value) {
    const name = activeChannelName.value
    void refreshChannel(name).then(() => {
      const m = ev.message as ChannelMessage | undefined
      if (m && m.sender !== 'user') void loadChannels() // 左栏摘要（最后消息/未读）跟着动
    })
  }
}
let swarmSocket: ChatSocket | null = null
let mountCount = 0

// 2026-09-20 群聊头像不更新修复：`agents` 是群聊域独立一份（非 pinia agent store），
// 此前只在 retain()（视图挂载）时拉 —— 群聊 tab 随工作流常挂载，改头像/档案后
// 不触发 onMounted → 消息流与成员栏头像停留在旧值。对齐 口径：
// 订阅 `openaziya:agents-updated` 广播，有宿主在场时静默重拉（模块级只绑一次）。
let agentsBroadcastBound = false
if (typeof window !== 'undefined' && !agentsBroadcastBound) {
  agentsBroadcastBound = true
  window.addEventListener('openaziya:agents-updated', () => {
    if (mountCount > 0) void loadAgents()
  })
}

/** 宿主 onMounted 调用：0→1 建连；每次挂载都拉一遍最新（保持旧 per-instance 语义） */
function retain() {
  mountCount++
  if (!swarmSocket) {
    swarmSocket = new ChatSocket({
      wsUrl: chatConfig.wsUrl,
      token: chatConfig.token,
      handlers: { onEvent: onSwarmEvent },
    })
    swarmSocket.connect()
  }
  void loadAgents()
  void loadChannels()
}

/** 宿主 onBeforeUnmount 调用：1→0 关连接并复位全部状态 */
function release() {
  mountCount = Math.max(0, mountCount - 1)
  if (mountCount > 0) return
  stopPolling()
  swarmSocket?.close()
  swarmSocket = null
  resetState()
}

function resetState() {
  agents.value = []
  channelList.value = []
  activeChannelName.value = ''
  groupMessages.value = []
  groupMembers.value = []
  groupInput.value = ''
  groupBusy.value = false
  groupReplying.value = false
  showNewChannelForm.value = false
  geneRows.value = []
  genesLoading.value = false
  genesSource.value = 'ok'
  genesHint.value = ''
  genesLoaded.value = false
  candidateRows.value = []
  candidatesLoading.value = false
  consolidating.value = false
  geneStats.value = []
  capsules.value = []
  evolutionEvents.value = []
  newChannelName.value = ''
  newChannelDesc.value = ''
  newChannelMembers.value = []
  quoteDraft.value = null
  activeTab.value = 'chat'
  swarmRoster.value = null
  swarmError.value = ''
  swarmBusy.value = false
  showNewTaskForm.value = false
  newTaskTitle.value = ''
  newTaskAssignee.value = ''
  newTaskDeps.value = []
}

// S6：切频道不带旧引用；swarm tab 停留时切频道要重拉名册（原组件 watch 平移）
watch(activeChannelName, () => {
  quoteDraft.value = null
  if (activeTab.value === 'swarm') void loadSwarm()
})

export interface GroupChatStore {
  agents: Ref<Agent[]>
  channelList: Ref<Channel[]>
  activeChannelName: Ref<string>
  /** 当前频道是助手↔助手私聊 ⇒ 用户只能监看（禁输入框 + 输入动作直接不执行） */
  monitorOnly: ComputedRef<boolean>
  groupMessages: Ref<ChannelMessage[]>
  groupMembers: Ref<string[]>
  groupInput: Ref<string>
  groupBusy: Ref<boolean>
  groupReplying: Ref<boolean>
  /** 送达进度一行（轮询 ticker 快照得来，仅本轮回复期间非空） */
  tickerLine: Ref<string>
  /** Batch 3 ()：当前频道排队中的轮次深度（0 = 无排队） */
  tickerQueued: Ref<number>
  memberOutcomes: Ref<Record<string, { outcome: string; dropped: number }>>
  memberActivity: Ref<MemberActivityEntry[]>
  refreshMemberActivity: (name: string) => Promise<void>
  /** 成员 bookmark（`{ 频道: { 成员: 下一条待读下标 } }`）—— 送达回执的唯一推导源 */
  tickerBookmarks: Ref<Record<string, Record<string, number>>>
  showNewChannelForm: Ref<boolean>
  geneRows: Ref<Gene[]>
  genesLoading: Ref<boolean>
  genesSource: Ref<GeneSourceState>
  genesError: Ref<string>
  genesHint: Ref<string>
  newChannelName: Ref<string>
  newChannelDesc: Ref<string>
  newChannelMembers: Ref<string[]>
  quoteDraft: Ref<{ sender: string; body: string; name: string } | null>
  activeTab: Ref<SwarmTab>
  swarmRoster: Ref<TeamRoster | null>
  swarmError: Ref<string>
  channelError: Ref<string>
  swarmBusy: Ref<boolean>
  showNewTaskForm: Ref<boolean>
  newTaskTitle: Ref<string>
  newTaskAssignee: Ref<string>
  newTaskDeps: Ref<string[]>
  SWARM_STATUS_LABEL: Record<string, string>
  SWARM_STATUS_ORDER: typeof SWARM_STATUS_ORDER
  agentNameMap: ComputedRef<Record<string, string>>
  primaryPeerId: ComputedRef<string>
  swarmTasks: ComputedRef<TeamTask[]>
  swarmLayout: ComputedRef<ReturnType<typeof layoutSwarmGraph> | null>
  swarmCounts: ComputedRef<Record<string, number>>
  agentDisplayName: (id: string) => string
  agentColor: (id: string) => string
  msgAgentId: (m: ChannelMessage) => string
  taskStatusOf: (m: ChannelMessage) => string
  trunc: (s: string, n?: number) => string
  retain: () => void
  release: () => void
  loadAgents: () => Promise<void>
  loadChannels: () => Promise<void>
  selectChannel: (name: string) => Promise<void>
  leaveChannel: () => void
  /** 回 false = 没建成，理由写在 channelError 里（宿主不必再自己拼一份文案） */
  createChannel: () => Promise<boolean>
  toggleNewMember: (id: string) => void
  renameChannel: (name: string, nextName: string) => Promise<boolean>
  /** 群公告（= 频道 description）：≤300 字；false = 没写成 */
  activeChannelDescription: Ref<string>
  updateChannelDescription: (text: string) => Promise<boolean>
  deleteChannel: (name: string) => Promise<boolean>
  togglePinChannel: (name: string, pinned: boolean) => Promise<void>
  exportChannelMarkdown: (name: string) => Promise<void>
  stopPolling: () => void
  awaitAgentReplies: (name: string, baseline: number) => Promise<void>
  sendGroupMessage: (overrideText?: string) => Promise<void>
  startQuote: (m: ChannelMessage) => void
  clearQuote: () => void
  loadGenes: (force?: boolean) => Promise<void>
  onGeneApply: (g: Gene) => void
  /** ：自进化环候选基因（群聊面不按助手过滤；采纳/提炼同 Board 单点实现口径） */
  candidateRows: Ref<GeneCandidate[]>
  candidatesLoading: Ref<boolean>
  consolidating: Ref<boolean>
  onCandidateAdopt: (c: GeneCandidate) => Promise<void>
  onConsolidate: () => Promise<void>
  /** ：EMA 计量现状与进化胶囊（同一拍取回；群聊面全场视图） */
  geneStats: Ref<GeneStat[]>
  capsules: Ref<Capsule[]>
  /** ：循环状态机现状（读数行只读 + enabled 开关；null = 接口不可达） */
  evolution: Ref<EvolutionSnapshot | null>
  onEvolutionToggle: (enabled: boolean) => Promise<void>
  /** ：进化事件流（提炼/采纳/复用的服务端账本，新→旧；空表 = 宿主未接或接口不可达） */
  evolutionEvents: Ref<EvolutionEvent[]>
  /** ：复用胶囊（把该枚历史做法追加进群聊输入框） */
  onCapsuleApply: (c: Capsule) => void
  loadSwarm: () => Promise<void>
  selectTab: (tab: SwarmTab) => void
  createSwarmTask: () => Promise<void>
  advanceTask: (taskId: string) => Promise<void>
}

/** 群聊共享 store 单例（消费方 = 五板块 Board；旧固定屏壳 GroupChatPanel 已于 S13-P3 退役） */
export function useGroupChatStore(): GroupChatStore {
  return {
    agents,
    channelList,
    activeChannelName,
    activeChannelDescription,
    updateChannelDescription,
    monitorOnly,
    groupMessages,
    groupMembers,
    groupInput,
    groupBusy,
    groupReplying,
    tickerLine,
    tickerQueued,
    memberOutcomes,
    memberActivity,
    refreshMemberActivity,
    tickerBookmarks,
    showNewChannelForm,
    geneRows,
    genesLoading,
    genesSource,
    genesError,
    genesHint,
    candidateRows,
    candidatesLoading,
    consolidating,
    geneStats,
    capsules,
    evolution,
    onEvolutionToggle,
    evolutionEvents,
    newChannelName,
    newChannelDesc,
    newChannelMembers,
    quoteDraft,
    activeTab,
    swarmRoster,
    swarmError,
    channelError,
    swarmBusy,
    showNewTaskForm,
    newTaskTitle,
    newTaskAssignee,
    newTaskDeps,
    SWARM_STATUS_LABEL,
    SWARM_STATUS_ORDER,
    agentNameMap,
    primaryPeerId,
    swarmTasks,
    swarmLayout,
    swarmCounts,
    agentDisplayName,
    agentColor,
    msgAgentId,
    taskStatusOf,
    trunc,
    retain,
    release,
    loadAgents,
    loadChannels,
    selectChannel,
    leaveChannel,
    createChannel,
    toggleNewMember,
    renameChannel,
    deleteChannel,
    togglePinChannel,
    exportChannelMarkdown,
    stopPolling,
    awaitAgentReplies,
    sendGroupMessage,
    startQuote,
    clearQuote,
    loadGenes,
    onGeneApply,
    onCandidateAdopt,
    onConsolidate,
    onCapsuleApply,
    loadSwarm,
    selectTab,
    createSwarmTask,
    advanceTask,
  }
}
