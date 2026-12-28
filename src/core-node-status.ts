// @ts-nocheck
/* 节点状态深模块：离散状态 / 进度 / 错因 / 运行时 / 输出 / 运行范围 / 单步暂停。候选 1 从 core-execution-status 拆出；对外仍由 core-execution-status 门面 re-export。 */
import { reactive, ref } from 'vue';
import { nodeOutcomeStatus } from './core-replica-fragment.ts'
// T09 子项3（T07 遗留接线）：状态跃迁检测点 → 事件日志写口（同态不写由 logStatusTransition 兜底）。
import { logStatusTransition } from './core-execution-log.ts'
// 日志层的口径是固定八态（node-graph-status.ts 为唯一判据）；内部状态先经同一判据翻成图状态再写。
import { resolveNodeGraphStatus } from './node-graph-status.ts'
type StatusMap = Map<string, string>
const statusInner: StatusMap = reactive(new Map())
const statusView = { get: (k: string) => statusInner.get(k), has: (k: string) => statusInner.has(k) }
export const nodeStatus = ref(statusView as StatusMap)

export function setNodeStatus(id: string, status: string) {
  if (!id) return
  const key = String(id)
  const prev = statusInner.get(key)
  // 空串 = 「这一档不画」：直接摘掉那一格，而不是留一条 '' 在表里
  if (!status) {
    if (prev === 'running') stopProgressClock(key)
    if (statusInner.has(key)) statusInner.delete(key)
    return
  }
  // 同值守卫：重复喂同一状态（进度帧外的重入）不触发任何追踪者
  if (prev === status) return
  // T09 子项3：跃迁写一条「来源=状态」事件日志行（A→A 已被上面守卫挡住；空目标态在上面已返回）。
  // 内部状态（running/done/error）经八态唯一判据翻成图状态（运行/完成/错误），严重级才随目标态落档。
  logStatusTransition({
    nodeId: key,
    from: prev ? resolveNodeGraphStatus({ runStatus: prev }) : '',
    to: resolveNodeGraphStatus({ runStatus: status }),
  })
  if (prev === 'running' && status !== 'running') stopProgressClock(key, status === 'done')
  statusInner.set(key, status)
  // 开跑即挂真实时间进度：环按这一颗实际跑了多久增长，不再靠固定动画冒充
  if (status === 'running') startProgressClock(key)
}
export function clearTransientStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running') stopProgressClock(id)
    if (s === 'running' || s === 'done') statusInner.delete(id)
  }
}
export function clearRunFinishStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running') stopProgressClock(id)
  }
  for (const id of [...progressClocks.keys()]) stopProgressClock(id)
  // 满环保持的那几条不在这里清：让它按 300ms 定时器自然撤，整轮结束也能看清最后一颗跑满
  for (const [id, rec] of progressInner) {
    if (!rec.hold) progressInner.delete(id)
  }
  clearRunScope()
}
export function resetNodeStatuses() {
  for (const id of [...progressClocks.keys()]) stopProgressClock(id)
  statusInner.clear()
  progressInner.clear()
  errorInner.clear()
  runtimeInner.clear()
  clearRunScope()
}

const progressInner: Map<string, { value: number; max: number; node?: string; source?: 'clock' | 'explicit'; hold?: boolean }> = reactive(new Map())
const progressView = { get: (k: string) => progressInner.get(k), has: (k: string) => progressInner.has(k) }
export const nodeProgress = ref(progressView)

/* 真实时间进度（2026-12-21 用户「环要按真实执行时长走」）：
   开跑 (status→running) 起按真实经过时间喂 nodeProgress，界面那一圈弧长就有真读数，
   不再靠 CSS 固定 1.1 秒动画冒充进度。两档预测：
   ① 这颗上次跑过（runtime.duration 有真值）⇒ 按上次耗时估算这次走到哪，到 95% 封顶等它真完成；
   ② 第一次跑没有历史 ⇒ 渐近曲线逼近 95%，不假装知道总时长。
   完成 (status→done) 补满 100%；执行器显式上报/setNodeProgress 一到 ⇒ 撤掉计时，显式值优先。 */
interface ProgressClock { startedAt: number; timer: ReturnType<typeof setInterval>; last: number; hintMs: number }
const progressClocks = new Map<string, ProgressClock>()
const CLOCK_TICK_MS = 80
const CLOCK_CAP = 95

/* 满环保持（2026-12-21 用户「满环要停一下再跳，加到 100% 才接下一颗」）：
   这一颗 done 之后满环读数留在 nodeProgress 里 300ms 再撤，屏上先看清「这一颗跑满了」，
   再接下一颗。定时器到点删记录（Vue reactive Map 删除会触发重渲染，环随之消失）；
   新一轮开跑/显式上报/重置都提前撤保持，不留上一轮的满环压在新进度上。 */
const RING_HOLD_MS = 300
const progressHolds = new Map<string, ReturnType<typeof setTimeout>>()
function clearProgressHold(id: string) {
  const timer = progressHolds.get(id)
  if (!timer) return
  clearTimeout(timer)
  progressHolds.delete(id)
}

function writeClockProgress(id: string, value: number) {
  const cur = progressInner.get(id)
  if (cur && cur.source === 'clock' && cur.value === value && cur.max === 100) return
  // 进度契约（B05 固定枚举）：每条记录都有 value/max/source/node 四字段；时钟读数 node = 所属节点 id
  progressInner.set(id, { value, max: 100, source: 'clock', node: id })
}

function stopProgressClock(id: string, complete = false) {
  const clock = progressClocks.get(id)
  if (clock) {
    clearInterval(clock.timer)
    progressClocks.delete(id)
  }
  clearProgressHold(id)
  // 完成补满不分来源：执行器显式上报停在 90% 就结束，也要收口成满环（用户「跑满跳下一颗」）
  if (!complete || !progressInner.has(id)) return
  const cur = progressInner.get(id)
  progressInner.set(id, { value: 100, max: 100, source: cur?.source || 'clock', node: cur?.node ?? id, hold: true })
  progressHolds.set(id, setTimeout(() => {
    progressHolds.delete(id)
    const now = progressInner.get(id)
    if (now?.hold) progressInner.delete(id)
  }, RING_HOLD_MS))
}

function tickProgressClock(id: string) {
  const clock = progressClocks.get(id)
  if (!clock) return
  const elapsed = Date.now() - clock.startedAt
  const raw = clock.hintMs > 0
    ? (elapsed / clock.hintMs) * 100
    : 100 * (1 - Math.exp(-elapsed / 900))
  const v = Math.max(0, Math.min(CLOCK_CAP, Math.round(raw)))
  if (v === clock.last) return
  clock.last = v
  writeClockProgress(id, v)
}

function startProgressClock(id: string) {
  stopProgressClock(id)
  const hintMs = Number(runtimeInner.get(id)?.duration) || 0
  const clock: ProgressClock = { startedAt: Date.now(), timer: null as any, last: -1, hintMs }
  progressClocks.set(id, clock)
  writeClockProgress(id, 0)
  clock.timer = setInterval(() => tickProgressClock(id), CLOCK_TICK_MS)
}

export function setNodeProgress(id: string, p: { value: number; max: number; node?: string }) {
  if (!id) return
  const key = String(id)
  // 执行器自己逐帧上报（ComfyUI 采样等）：真值比时间估算更准，撤掉时钟不再覆盖
  stopProgressClock(key)
  const node = p?.node !== undefined ? p.node : key
  const cur = progressInner.get(key)
  if (cur && cur.value === (p?.value ?? 0) && cur.max === (p?.max ?? 0) && cur.node === node && cur.source === 'explicit') return
  progressInner.set(key, { value: p?.value ?? 0, max: p?.max ?? 0, source: 'explicit', node })
}
/** B05 进度读数（唯一契约形状）：value/max/source/node；无记录 = 归零（value=0、max=0） */
export function progressReading(id: string): { value: number; max: number; source: string; node: string } {
  const key = String(id ?? '')
  const rec = progressInner.get(key)
  if (!rec) return { value: 0, max: 0, source: '', node: key }
  return {
    value: Number(rec.value) || 0,
    max: Number(rec.max) || 0,
    source: String(rec.source || ''),
    node: String(rec.node ?? key),
  }
}

/** B05：当前仍在跑的真实时间进度时钟数（停止/重置后必须为 0，不留残留时钟） */
export function activeProgressClockCount(): number {
  return progressClocks.size
}

export function clearNodeProgress(id: string) {
  stopProgressClock(String(id))
  if (!progressInner.has(String(id))) return;
  progressInner.delete(String(id))
}

const errorInner: Map<string, string> = reactive(new Map())
const errorView = { get: (k: string) => errorInner.get(String(k)), has: (k: string) => errorInner.has(String(k)) }
export const nodeErrorText = ref(errorView)

export function setNodeErrorText(id: string, text: unknown) {
  if (!id || !text) return
  const msg = text instanceof Error ? text.message : String((text as any)?.error ?? text)
  if (!msg) return
  errorInner.set(String(id), msg)
}
export function clearNodeErrorText(id: string) { errorInner.delete(String(id)) }

interface NodeRuntimeInfo { status: string; cookCount: number; revision: number; cached: boolean; duration?: number }
const runtimeInner: Map<string, NodeRuntimeInfo> = reactive(new Map())
const runtimeView = { get: (k: string) => runtimeInner.get(k), has: (k: string) => runtimeInner.has(k) }
export const nodeRuntime = ref(runtimeView)

export function setNodeRuntime(id: string, info: NodeRuntimeInfo | null | undefined) {
  if (!id) return
  if (!info) { runtimeInner.delete(String(id)); return }
  runtimeInner.set(String(id), info)
}
export function clearNodeRuntime(id: string) {
  if (!id) return
  runtimeInner.delete(String(id))
}

/** 参数/接线变了：这颗和它的全部下游标「待重算」，环形边安全；返回被标的 id 列表。 */
export function markStaleFrom(id: string, edges: unknown): string[] {
  const start = String(id || '')
  if (!start) return []
  const adj = new Map<string, string[]>()
  for (const e of (Array.isArray(edges) ? edges : [])) {
    const s = e && typeof e === 'object' ? String((e as { source?: unknown }).source || '') : ''
    const t = e && typeof e === 'object' ? String((e as { target?: unknown }).target || '') : ''
    if (!s || !t) continue
    const list = adj.get(s)
    if (list) list.push(t)
    else adj.set(s, [t])
  }
  const seen = new Set<string>([start])
  const queue: string[] = [start]
  while (queue.length) {
    const cur = queue.shift() as string
    for (const nxt of (adj.get(cur) || [])) {
      if (seen.has(nxt)) continue
      seen.add(nxt)
      queue.push(nxt)
    }
  }
  for (const nid of seen) setNodeRuntime(nid, { status: 'stale', cookCount: 0, revision: 0, cached: false })
  return [...seen]
}

/** 引擎快照 → 界面读数的唯一推导口。 */
export function applyNodeRuntime(id: string, snapshot: unknown): void {
  const evaluation = (snapshot as { evaluation?: { status?: string; cookCount?: number; revision?: number; duration?: number } } | null)?.evaluation
  if (!evaluation) return
  const status = evaluation.status || 'done'
  setNodeRuntime(id, { status, cookCount: evaluation.cookCount ?? 0, revision: evaluation.revision ?? 0, cached: status === 'cached', duration: evaluation.duration })
}

export const RUNTIME_BADGE_MAP: Record<string, { icon: string; title: string; danger: boolean }> = {
  idle: { icon: 'idle', title: '还没运行过：这颗节点迄今没有被算过', danger: false },
  cooking: { icon: 'run', title: '正在计算：这颗节点这会儿在跑', danger: false },
  done: { icon: 'done', title: '算好了：这颗节点已经算出结果', danger: false },
  error: { icon: 'err', title: '出错了：执行失败，展开看日志里的原因', danger: true },
  aborted: { icon: 'stop', title: '被你停下了：算到一半被中止，结果不完整', danger: true },
  frozen: { icon: 'frozen', title: '冻结了：不跟随上游，用定在这颗节点上的结果', danger: false },
  cached: { icon: 'cached', title: '命中缓存：输入没变，直接用了上次算好的结果', danger: false },
  stale: { icon: '待算', title: '待重算：参数或上游变了，还没运行', danger: false },
}

export function badgeForRuntime(runtime: unknown): { icon: string; title: string; danger: boolean } | null {
  const r = runtime as { status?: string; cookCount?: number } | null | undefined
  const status = r?.status || ''
  const spec = RUNTIME_BADGE_MAP[status]
  if (!spec) return null
  const icon = status === 'done' && (r?.cookCount ?? 0) > 1 ? `#${r?.cookCount}` : spec.icon
  return { icon, title: spec.title, danger: spec.danger }
}

const outputsInner = reactive(new Map<string, Record<string, unknown>>())
export function setNodeOutputs(id: string, outputs: Record<string, unknown> | null | undefined) {
  const key = String(id || '')
  if (!key) return
  if (!outputs) { outputsInner.delete(key); return }
  outputsInner.set(key, outputs)
}
export function outputsOf(id: string): Record<string, unknown> | null { return outputsInner.get(String(id || '')) || null }
export function clearNodeOutputs(): void { outputsInner.clear() }

const _runScope = ref(new Map<string, string[]>())
export function setRunScope(containerId, ids) {
  const cid = String(containerId ?? '')
  if (!cid) return
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x ?? '')).filter(Boolean)
  const next = new Map(_runScope.value)
  if (list.length) next.set(cid, list); else next.delete(cid)
  _runScope.value = next
}
function clearRunScope() { if (_runScope.value.size) _runScope.value = new Map() }

interface ScopeCount { total: number; done: number; running: number; failed: boolean }
function countScope(id: string, depth: number): ScopeCount {
  const inner = depth < 8 ? _runScope.value.get(id) : undefined
  if (inner && inner.length) {
    const acc: ScopeCount = { total: 0, done: 0, running: 0, failed: false }
    for (const c of inner) {
      const r = countScope(c, depth + 1)
      acc.total += r.total; acc.done += r.done; acc.running += r.running
      acc.failed = acc.failed || r.failed
    }
    if (acc.total) return acc
  }
  const s = statusInner.get(id)
  return { total: 1, done: s === 'done' || s === 'error' ? 1 : 0, running: s === 'running' ? 1 : 0, failed: s === 'error' }
}

export interface RunProgress { value: number; total: number; done: number; active: boolean; failed: boolean; indeterminate: boolean }

export function runProgressOf(node): RunProgress | null {
  if (!node || node.id == null) return null
  const self = String(node.id)
  const st = statusInner.get(self)
  if (st !== 'running') {
    // 刚跑完的 300ms 保持期：环停在满环，让「这一颗跑满了」看得见，再接下一颗
    const held = st === 'done' ? progressInner.get(self) : null
    if (held?.hold) return { value: 1, total: 1, done: 1, active: false, failed: false, indeterminate: false }
    return null
  }
  const explicit = progressInner.get(self)
  if (explicit && Number(explicit.max) > 0) {
    const v = Math.max(0, Math.min(1, Number(explicit.value) / Number(explicit.max)))
    return { value: v, total: 1, done: v >= 1 ? 1 : 0, active: true, failed: false, indeterminate: false }
  }
  const c = countScope(self, 0)
  if (!c.total) return null
  const indeterminate = c.total <= 1 && c.done === 0
  return { value: c.done / c.total, total: c.total, done: c.done, active: true, failed: c.failed, indeterminate }
}

export const isPaused = ref(false);
export const stepAllMode = ref(false);
let _pauseResolver = null;
export function waitWhilePaused() {
  if (!_pauseResolver) return Promise.resolve()
  return new Promise((resolve) => {
    const prev = _pauseResolver
    _pauseResolver = () => { prev && prev(); resolve() }
  })
}
export function pauseAt() {
  isPaused.value = true;
  return new Promise((resolve) => { _pauseResolver = resolve; });
}
export function continueRun() {
  isPaused.value = false;
  stepAllMode.value = false;
  const r = _pauseResolver;
  _pauseResolver = null;
  r && r();
}
export function stepOnce() {
  const r = _pauseResolver;
  _pauseResolver = null;
  r && r();
}
