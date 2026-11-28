// (swarm-tab MVP): 蜂群任务图状态层
// 复用 roster.ts 的 TeamRoster / TeamTask 模型（agentTeams 抽象层已落地），本文件只做：
//   ① 校验增强 —— 依赖成环检测（自环 / 互环 / 跨节点环）
//   ② 拓扑分层布局 —— 供 SVG 渲染（Kahn 最长依赖链分层）
//   ③ 薄封装 —— server(mock) 与 client(GroupChatPanel) 共用同一套纯函数
// 设计原则：不新建平行状态机；保持「数据 + 纯函数」，不在此处做 I/O / 广播。
import {
  type TeamRoster,
  type TeamTask,
  type TaskStatus,
  createRoster,
  addTask,
  setTaskStatus,
} from '../../gov/core/gov-roster.ts'
import { nowStamp } from '../../../src/core-time-stamp.ts'
export type { TeamRoster, TeamTask, TaskStatus }

export { serializeRoster } from '../../gov/core/gov-roster.ts'
export interface SwarmTaskInput {
  title: string
  detail?: string
  createdBy?: string
  assignee?: string
  deps?: string[]
}

export interface SwarmResult {
  ok: boolean
  roster: TeamRoster
  reason?: string
  task?: TeamTask
}

function upsertMemberLocal(roster: TeamRoster, agentId: string): TeamRoster {
  if (roster.members.some((m) => m.agentId === agentId)) return roster
  return {
    ...roster,
    members: [
      ...roster.members,
      { agentId, name: agentId, capabilities: [], status: 'available', joinedAt: nowStamp() },
    ],
  }
}

/** 检测任务 DAG 是否存在环（DFS 三色标记；容忍自环/缺失边，绝不抛） */
function swarmGraphHasCycle(roster: TeamRoster): boolean {
  const tasks = roster?.tasks || []
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const WHITE = 0
  const GRAY = 1
  const BLACK = 2
  const color = new Map<string, number>()
  for (const t of tasks) color.set(t.id, WHITE)
  const dfs = (id: string): boolean => {
    color.set(id, GRAY)
    const t = byId.get(id)
    for (const d of t?.deps || []) {
      const c = color.get(d)
      if (c === GRAY) return true // 回边 → 环
      if (c === WHITE && dfs(d)) return true
    }
    color.set(id, BLACK)
    return false
  }
  for (const t of tasks) {
    if (color.get(t.id) === WHITE && dfs(t.id)) return true
  }
  return false
}

/** 新增任务：复用 roster.addTask（含缺失依赖校验），附加去重 + 成环(防御) 校验；assignee 自动入册 */
export function addSwarmTask(roster: TeamRoster, input: SwarmTaskInput): SwarmResult {
  let r = roster
  const assignee = input.assignee ? String(input.assignee) : undefined
  if (assignee) r = upsertMemberLocal(r, assignee)
  const deps = Array.isArray(input.deps) ? input.deps.map(String) : []
  const uniq = [...new Set(deps)]
  if (deps.length !== uniq.length) return { ok: false, roster, reason: '依赖存在重复' }
  const res = addTask(r, {
    title: input.title,
    detail: input.detail,
    createdBy: input.createdBy,
    assignee,
    deps: uniq,
  })
  if (!res.ok) return { ok: false, roster, reason: res.reason }
  // 成环防御（正常每次 add 都保持无环；保留以稳健）
  if (swarmGraphHasCycle(res.roster)) return { ok: false, roster, reason: '依赖成环（被拒）' }
  return { ok: true, roster: res.roster, task: res.data }
}

/** 改派/设置依赖：校验依赖存在 + 不自环 + 不成环 */
export function setSwarmTaskDeps(roster: TeamRoster, taskId: string, deps: string[]): SwarmResult {
  const t = (roster?.tasks || []).find((x) => x.id === String(taskId))
  if (!t) return { ok: false, roster, reason: `任务不存在: ${taskId}` }
  const uniq = [...new Set(deps.map(String))]
  const missing = uniq.filter((d) => !roster.tasks.some((x) => x.id === d))
  if (missing.length) return { ok: false, roster, reason: `依赖任务不存在: ${missing.join(', ')}` }
  if (uniq.includes(String(taskId))) return { ok: false, roster, reason: '不能依赖自己（自环）' }
  const trial: TeamRoster = {
    ...roster,
    tasks: roster.tasks.map((x) => (x.id === t.id ? { ...x, deps: uniq } : x)),
  }
  if (swarmGraphHasCycle(trial)) return { ok: false, roster, reason: '依赖成环（被拒）' }
  const next: TeamRoster = {
    ...roster,
    tasks: roster.tasks.map((x) =>
      x.id === t.id ? { ...x, deps: uniq, updatedAt: nowStamp() } : x,
    ),
  }
  return { ok: true, roster: next, task: next.tasks.find((x) => x.id === t.id) }
}

/** 推进状态：复用 roster.setTaskStatus（含依赖满足校验：doing/done 前依赖须 done） */
export function advanceSwarmTask(
  roster: TeamRoster,
  taskId: string,
  status: TaskStatus,
  result?: string,
): SwarmResult {
  const res = setTaskStatus(roster, taskId, status, result)
  if (!res.ok) return { ok: false, roster, reason: res.reason }
  return { ok: true, roster: res.roster, task: res.data }
}

/** UI 一键推进：todo→doing→done（done/blocked 不再自动推进） */
export function nextSwarmStatus(s: TaskStatus): TaskStatus {
  if (s === 'todo') return 'doing'
  if (s === 'doing') return 'done'
  return s
}

/**
 * 成员**自己认领**一条任务（dsh Agent Teams 的 task board：owner + blockedBy，
 * 干活的是 agent，不是 OnlyHuman 点按钮）。三条拒绝各说一句人话，因为回灌给模型的那句
 * 就是它下一步的依据：
 *  - 已有主人 ⇒ 说清是谁（不抢别人的活；dsh 的 writeScopes 同一 spirit）；
 *  - 依赖没交 ⇒ 点名还挡着哪几条（这就是 blocked 的真实含义，不是「稍后再试」）；
 *  - 已交差 ⇒ 直接说这条已经结了。
 * 判「依赖是否已交」只看那条任务自己的 `status`，不新建第二套 ready 状态：
 * 状态机在这儿只有一个 `TaskStatus`，多一档就是两份真相（宪法 §0 硬规则 2）。
 */
export function claimSwarmTask(roster: TeamRoster, taskId: string, agentId: string): SwarmResult {
  const t = (roster?.tasks || []).find((x) => x.id === String(taskId))
  if (!t) return { ok: false, roster, reason: `任务不存在: ${taskId}` }
  if (t.status === 'done') return { ok: false, roster, reason: '这条已经交了（done），不必再认领' }
  const owner = String(t.assignee || '')
  const me = String(agentId || '')
  if (!me) return { ok: false, roster, reason: '没带认领人 —— 任务板上的主人必须说得出是谁' }
  if (owner && owner !== me) return { ok: false, roster, reason: `这条已有主人：${owner}（不抢别人的活）` }
  const blocked = (t.deps || []).filter((d) => {
    const x = (roster.tasks || []).find((y) => y.id === d)
    return !x || x.status !== 'done'
  })
  if (blocked.length) {
    return { ok: false, roster, reason: `还被这些挡住：${blocked.join('、')}（它们没交，这条现在动不了）` }
  }
  const next: TeamRoster = {
    ...roster,
    tasks: (roster.tasks || []).map((x) => (x.id === t.id
      ? { ...x, assignee: me, status: 'doing' as TaskStatus, updatedAt: nowStamp() }
      : x)),
  }
  return { ok: true, roster: next, task: next.tasks.find((x) => x.id === t.id) }
}

/**
 * 交差。**只有主人能交**（或不曾指派过的那条 = 谁做完谁交），且 `note` 必须带一句结论 ——
 * 它进的是任务卡的 `result`，别人点开后看到的就说得出「她交了什么」。
 * 依赖没交不在这儿判（交差本身总是允许的，挡住的是认领那一步）。
 */
export function completeSwarmTask(roster: TeamRoster, taskId: string, agentId: string, note: string): SwarmResult {
  const t = (roster?.tasks || []).find((x) => x.id === String(taskId))
  if (!t) return { ok: false, roster, reason: `任务不存在: ${taskId}` }
  const owner = String(t.assignee || '')
  const me = String(agentId || '')
  if (owner && owner !== me) return { ok: false, roster, reason: `这条的主人是 ${owner}，不是 ${me || '(没带身份)'}` }
  if (t.status === 'done') return { ok: false, roster, reason: '这条已经是 done，不必重复交' }
  const res = setTaskStatus(roster, t.id, 'done', String(note || '').trim() || '（未附结论）')
  if (!res.ok) return { ok: false, roster, reason: res.reason }
  return { ok: true, roster: res.roster, task: res.data }
}

// ── 拓扑分层布局（Kahn 最长依赖链分层）──
export const SWARM_NODE_W = 168
export const SWARM_NODE_H = 60
const COL_GAP = 200
const ROW_GAP = 84
const PAD = 40

export interface SwarmNodeLayout {
  id: string
  title: string
  status: TaskStatus
  assignee?: string
  layer: number
  x: number
  y: number
}
export interface SwarmEdgeLayout {
  from: string
  to: string
  x1: number
  y1: number
  x2: number
  y2: number
}
export interface SwarmLayout {
  nodes: SwarmNodeLayout[]
  edges: SwarmEdgeLayout[]
  width: number
  height: number
}

export function layoutSwarmGraph(roster: TeamRoster): SwarmLayout {
  const tasks = roster?.tasks || []
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const layerOf = new Map<string, number>()
  const visiting = new Set<string>()
  const layer = (id: string): number => {
    if (layerOf.has(id)) return layerOf.get(id)!
    if (visiting.has(id)) return 0 // 环保护（理论上无环）
    visiting.add(id)
    const t = byId.get(id)
    let l = 0
    for (const d of t?.deps || []) l = Math.max(l, layer(d) + 1)
    visiting.delete(id)
    layerOf.set(id, l)
    return l
  }
  for (const t of tasks) layer(t.id)

  const layersMap = new Map<number, TeamTask[]>()
  for (const t of tasks) {
    const l = layerOf.get(t.id) || 0
    if (!layersMap.has(l)) layersMap.set(l, [])
    layersMap.get(l)!.push(t)
  }
  const layers = [...layersMap.keys()].sort((a, b) => a - b)
  const nodes: SwarmNodeLayout[] = []
  let maxRows = 0
  for (const l of layers) {
    const row = layersMap.get(l)!
    maxRows = Math.max(maxRows, row.length)
    row.forEach((t, i) => {
      nodes.push({
        id: t.id,
        title: t.title,
        status: t.status,
        assignee: t.assignee,
        layer: l,
        x: PAD + l * COL_GAP,
        y: PAD + i * ROW_GAP,
      })
    })
  }
  const posOf = (id: string) => {
    const n = nodes.find((x) => x.id === id)
    return n ? { x: n.x + SWARM_NODE_W / 2, y: n.y + SWARM_NODE_H / 2 } : null
  }
  const edges: SwarmEdgeLayout[] = []
  for (const t of tasks) {
    for (const d of t.deps || []) {
      const a = posOf(d)
      const b = posOf(t.id)
      if (a && b) edges.push({ from: d, to: t.id, x1: a.x, y1: a.y, x2: b.x, y2: b.y })
    }
  }
  const width = PAD * 2 + (layers.length ? (layers.length - 1) * COL_GAP + SWARM_NODE_W : SWARM_NODE_W)
  const height = PAD * 2 + Math.max(1, maxRows) * ROW_GAP
  return { nodes, edges, width, height }
}

// ── server 侧单例存储（数据本地化收尾：变更经 onChange 通知宿主即时落盘；
//    本类仍零 I/O —— 写盘由宿主 persistState 完成；前端不持久化，仅组件内 ref） ──
export class SwarmStore {
  private maps = new Map<string, TeamRoster>()
  private onChange: () => void
  constructor(onChange: () => void = () => {}) {
    this.onChange = onChange
  }
  /** 全量快照（宿主落盘 / 水合往返用） */
  snapshot(): Record<string, TeamRoster> {
    return Object.fromEntries(this.maps)
  }
  get(scope: string): TeamRoster | undefined {
    return this.maps.get(scope)
  }
  ensure(scope: string, members: string[] = []): TeamRoster {
    let r = this.maps.get(scope)
    if (!r) {
      r = createRoster(scope, members.map((id) => ({ agentId: id })))
      this.maps.set(scope, r)
      this.onChange()
    } else if (members.length) {
      let cur = r
      for (const id of members) cur = upsertMemberLocal(cur, id)
      if (cur !== r) {
        // upsertMemberLocal 全员已存在时返回原引用 —— 不触发 onChange（未变不落盘）
        this.maps.set(scope, cur)
        r = cur
        this.onChange()
      }
    }
    return r
  }
  set(scope: string, roster: TeamRoster): void {
    this.maps.set(scope, roster)
    this.onChange()
  }
  /**
   * 频道被删除 ⇒ 这块板子不再是任何人的任务板（，2026-09-28）。
   * 此前 SwarmStore 连删除口都没有：删群后板子既留在内存，又被 onChange 原样刷回盘上，
   * 于是「同名重建」拿到的是上一世的任务表（实测：新群第一条 `t1:doing` 直接继承）。
   */
  delete(scope: string): boolean {
    if (!this.maps.has(scope)) return false
    this.maps.delete(scope)
    this.onChange()
    return true
  }
  /** 频道改名 ⇒ 板子跟着走。`roster.channelId` 存的**就是**频道名，所以它必须一起改，
   *  否则新名拿到一张写着旧名的板（而 scope 与 channelId 分叉后没有任何一处能发现）。 */
  rename(scope: string, nextScope: string): boolean {
    if (!scope || !nextScope || scope === nextScope) return false
    const r = this.maps.get(scope)
    if (!r) return false
    this.maps.delete(scope)
    this.maps.set(nextScope, { ...r, channelId: nextScope })
    this.onChange()
    return true
  }
}
