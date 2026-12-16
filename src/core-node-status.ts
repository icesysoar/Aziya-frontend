// @ts-nocheck
/* 节点状态深模块：离散状态 / 进度 / 错因 / 运行时 / 输出 / 运行范围 / 单步暂停。候选 1 从 core-execution-status 拆出；对外仍由 core-execution-status 门面 re-export。 */
import { reactive, ref } from 'vue';
import { nodeOutcomeStatus } from './core-replica-fragment.ts'
type StatusMap = Map<string, string>
const statusInner: StatusMap = reactive(new Map())
const statusView = { get: (k: string) => statusInner.get(k), has: (k: string) => statusInner.has(k) }
export const nodeStatus = ref(statusView as StatusMap)

export function setNodeStatus(id: string, status: string) {
  if (!id) return
  // 空串 = 「这一档不画」：直接摘掉那一格，而不是留一条 '' 在表里
  if (!status) {
    if (statusInner.has(String(id))) statusInner.delete(String(id))
    return
  }
  // 同值守卫：重复喂同一状态（进度帧外的重入）不触发任何追踪者
  if (statusInner.get(String(id)) === status) return
  statusInner.set(String(id), status)
}
export function clearTransientStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running' || s === 'done') statusInner.delete(id)
  }
}
export function clearRunFinishStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running') statusInner.delete(id)
  }
  progressInner.clear()
  clearRunScope()
}
export function resetNodeStatuses() {
  statusInner.clear()
  progressInner.clear()
  errorInner.clear()
  runtimeInner.clear()
  clearRunScope()
}

const progressInner: Map<string, { value: number; max: number; node?: string }> = reactive(new Map())
const progressView = { get: (k: string) => progressInner.get(k), has: (k: string) => progressInner.has(k) }
export const nodeProgress = ref(progressView)

export function setNodeProgress(id: string, p: { value: number; max: number; node?: string }) {
  if (!id) return
  const cur = progressInner.get(String(id))
  if (cur && cur.value === p?.value && cur.max === p?.max && cur.node === p?.node) return
  progressInner.set(String(id), { value: p?.value ?? 0, max: p?.max ?? 0, ...(p?.node !== undefined ? { node: p.node } : {}) })
}
export function clearNodeProgress(id: string) {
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
  if (statusInner.get(self) !== 'running') return null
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
