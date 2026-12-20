'use strict'
/**
 * assistant-activity.ts — 机器面「助手/工具正在操作哪张工作流、哪颗节点」的状态单点。
 * 背景：接管助手操控工作流时界面毫无表示；本文件是后端单点（run-surface 写、REST 读、界面高亮）。
 * 五条：① 内存态不落盘（操作史归 memory-state 活动流水）；② 接管活动按人分槽（多人同时显示），机器面 source:'run' 一轮一槽最后写者胜；
 * ③ 只记机器面（浏览器画布运行按钮走前端内存不经过本单点）；④ 停止必须显式（finally clear；崩溃残留靠启动即空 + startedAt 判陈旧）；
 * ⑤ 接管档无 finally ⇒ 自带 TTL，读口现算。
 */

/** 活动状态形状（active=false 时其余字段为 null） */
export interface AssistantActivity {
  /** 是否有机器面操作正在进行 */
  active: boolean
  /** 工作流页标识（run_node 单点调试没有 page 上下文 → null，前端显示为「单节点调试」） */
  page: string | null
  /** 正在执行的节点 id（workflow 执行中由 onNodeStart 逐颗更新） */
  nodeId: string | null
  /** 正在执行的节点类型 */
  nodeType: string | null
  /** 操作来源：agentId（接管助手/子代理）或 'machine'（MCP 外部调用未带身份） */
  actor: string | null
  /** 阶段：workflow=整链一轮 | node=单节点调试 */
  phase: 'workflow' | 'node'
  /** 来源：run=机器面执行（finally 清）；takeover=接管控制器借助手身份调工具（TTL 自清） */
  source?: 'run' | 'takeover'
  /** 操作者类别：内部 Agent / 外部 MCP 调用 / 接管者（旧数据缺省时由 source+actor 回退推断） */
  actorKind?: 'agent' | 'external' | 'takeover'
  /** 最近一次工具名（takeover 时有；界面据此说「正在做什么」） */
  tool?: string | null
  /** 接管色档（1..TAKEOVER_TONES；与对话头横幅同一档） */
  tone?: number | null
  /** 接管者显示名 / 被接管的助手（takeover 时有） */
  controllerName?: string | null
  agentName?: string | null
  /** 本轮开始时刻（ISO）；节点切换不重置它 */
  startedAt: string
  /** 最近一次状态变化时刻（ISO）—— 前端判陈旧用 */
  updatedAt: string
}

/**
 * 接管工具活动的存活时长：接管一次工具调用没有 finally 可挂，靠 TTL 自清。
 * 取 15s ≈ 5 个前端轮询周期 —— 连着调工具时每帧续期，停手后灯自然灭。
 */
export const TAKEOVER_ACTIVITY_TTL_MS = 15_000

/** 机器面那一轮（runWorkflow/runNode）—— 一轮一槽，finally 显式清 */
let current: AssistantActivity | null = null
/**
 * 接管那一批：actor（被接管的助手 id）→ 活动。
 * 为什么按键是「助手」而不是「控制器」：色档与对话头横幅都按助手分档（一位控制器接管
 * 多位助手时同色），而屏上要回答的是「**她**正在被谁用」—— 按键换成控制器会让同一位
 * 助手的两条活动各亮一色，节点环就会和头像角标打架。
 */
const takeoverSlots = new Map<string, AssistantActivity>()

function now(): string {
  return new Date().toISOString()
}

/** 这条还算不算「正在发生」：接管那一档没有 finally，超 TTL 就当场作废 */
function isLive(a: AssistantActivity): boolean {
  if (!a.active) return false
  if (a.source !== 'takeover') return true
  const at = Date.parse(a.updatedAt)
  return !(Number.isFinite(at) && Date.now() - at > TAKEOVER_ACTIVITY_TTL_MS)
}

/**
 * 记录一次操作状态。接管按 actor 各占一槽（同一个人连着调工具 = 给自己续期），
 * 机器面仍是单槽最后写者胜。
 * @param patch 至少含 phase；page/nodeId/nodeType/actor 缺省沿用上一条（同轮内节点切换时 page 不变）
 */
export function setAssistantActivity(patch: {
  phase: 'workflow' | 'node'
  page?: string | null
  nodeId?: string | null
  nodeType?: string | null
  actor?: string | null
  source?: 'run' | 'takeover'
  tool?: string | null
  tone?: number | null
  controllerName?: string | null
  agentName?: string | null
}): AssistantActivity {
  const source = patch.source || 'run'
  const key = String(patch.actor ?? '')
  const held = source === 'takeover' ? (key ? takeoverSlots.get(key) : undefined) : (current && current.active ? current : undefined)
  const live = held && isLive(held) ? held : null
  const nextActor = patch.actor !== undefined ? patch.actor : live ? live.actor : null
  const actorKind: AssistantActivity['actorKind'] = source === 'takeover'
    ? 'takeover'
    : String(nextActor || '').trim() && String(nextActor).trim() !== 'machine' ? 'agent' : 'external'
  const next: AssistantActivity = {
    active: true,
    // startedAt 语义 = 「本轮」开始：workflow 轮开始落定；同轮内 onNodeStart 切节点
    // （prev 存在且本轮已在跑）沿用 prev.startedAt。runNode 单点调试（prev 无）→ now()。
    startedAt: patch.phase === 'workflow' || !live ? now() : live.startedAt,
    page: patch.page !== undefined ? patch.page : live ? live.page : null,
    nodeId: patch.nodeId !== undefined ? patch.nodeId : null,
    nodeType: patch.nodeType !== undefined ? patch.nodeType : null,
    actor: nextActor,
    phase: patch.phase,
    source,
    actorKind,
    tool: patch.tool !== undefined ? patch.tool : live ? live.tool ?? null : null,
    tone: patch.tone !== undefined ? patch.tone : live ? live.tone ?? null : null,
    controllerName: patch.controllerName !== undefined ? patch.controllerName : live ? live.controllerName ?? null : null,
    agentName: patch.agentName !== undefined ? patch.agentName : live ? live.agentName ?? null : null,
    updatedAt: now(),
  }
  if (source === 'takeover') {
    // 没带 actor 的接管活动进不了分槽表 —— 匿名一条会把两个人的动作混成一行，
    // 宁可丢这一条读数，也不造一条说不清是谁的（宪法 §1.6）。
    if (key) takeoverSlots.set(key, next)
    return { ...next }
  }
  current = next
  return { ...next }
}

/** 清除机器面那一轮（runWorkflow/runNode 的 finally 调用；幂等；**不**动接管槽） */
export function clearAssistantActivity(): void {
  current = null
}

/** 全部还活着的活动：机器面那一轮 + 每一位接管者各一条，按最近变化先后排 */
export function listAssistantActivities(): AssistantActivity[] {
  const out: AssistantActivity[] = []
  if (current && isLive(current)) out.push({ ...current })
  for (const [key, a] of takeoverSlots) {
    if (isLive(a)) { out.push({ ...a }); continue }
    takeoverSlots.delete(key) // 过期的就地摘掉，表不越长越大
  }
  return out.sort((x, y) => Date.parse(x.updatedAt) - Date.parse(y.updatedAt))
}

/** 读「最近那一条」（老读口形状照旧：无活动 → { active:false, ...null }，调用方不用判空） */
export function getAssistantActivity(): AssistantActivity {
  const all = listAssistantActivities()
  return all.length ? all[all.length - 1] : { ...IDLE }
}

const IDLE: AssistantActivity = {
  active: false,
  page: null,
  nodeId: null,
  nodeType: null,
  actor: null,
  phase: 'node',
  source: 'run',
  tool: null,
  tone: null,
  controllerName: null,
  agentName: null,
  startedAt: '',
  updatedAt: '',
}

/** 测试用：无状态复位（生产代码不许调 —— 生命周期归 finally 的 clear 与 TTL 管） */
export function __resetAssistantActivityForTest(): void {
  current = null
  takeoverSlots.clear()
}
