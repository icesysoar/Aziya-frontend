/**
 * node-fiber.ts — 节点包生命周期状态机 (nodes-59, 对标 dsh cordis fiber.d.ts)
 * ============================================================================
 * 每个被装载的节点包持有一个 Fiber，跟踪其生命周期六态：
 *   PENDING(0) → LOADING(1) → ACTIVE(2) → FAILED(3) → UNLOADING(4) → DISPOSED(5)
 * 设计要点：
 *   - 本模块是**叶子**：仅依赖 Logger，不回边到 node-package / boards / node-capability，
 *     避免触发 ESM 循环（参考 nodes-56 的叶子路由）。
 *   - 状态迁移可观测：每次迁移写 history + logger.info + 触发全局订阅回调（事件）。
 *   - FAILED 捕获装载错误（error 字段），绝不静默丢弃；不阻断 fail-fast 抛错契约。
 *   - 合法迁移由 VALID 表强约束，非法迁移抛错（fail-fast，与项目纪律一致）。
 *   - ⚠️ 六态用 `as const` 对象而非 TS `enum`：node:test 走 strip-only 类型擦除，
 *     `enum` 是运行期构造会被 ERK_UNSUPPORTED_TYPESCRIPT_SYNTAX 拒绝（nodes-59 实测）。
 * ============================================================================
 */
import { logger } from './core-logger.ts'
/** 节点包 Fiber 六态（数值对齐 dsh Cordis FiberState；strip-only 安全） */
export const FiberState = {
  PENDING: 0,
  LOADING: 1,
  ACTIVE: 2,
  FAILED: 3,
  UNLOADING: 4,
  DISPOSED: 5,
} as const

/** 六态联合类型（等价 enum 的类型位） */
export type FiberState = (typeof FiberState)[keyof typeof FiberState]

/** 数值 → 名称反查（替代 TS enum 的反向映射） */
const FIBER_STATE_NAMES: Record<number, string> = {
  [FiberState.PENDING]: 'PENDING',
  [FiberState.LOADING]: 'LOADING',
  [FiberState.ACTIVE]: 'ACTIVE',
  [FiberState.FAILED]: 'FAILED',
  [FiberState.UNLOADING]: 'UNLOADING',
  [FiberState.DISPOSED]: 'DISPOSED',
}

/** 取状态名（日志/诊断/测试用） */
export function fiberStateName(s: FiberState): string {
  return FIBER_STATE_NAMES[s] ?? String(s)
}

/** 单次状态迁移记录 */
export interface FiberTransition {
  id: string
  from: FiberState
  to: FiberState
  at: number
  error?: unknown
  /** 本次迁移所属装载轮次（仅进入 LOADING 时新分配，其余沿用当前轮） */
  runId?: number
}

/** 一个节点包的生命周期 Fiber */
export interface NodeFiber {
  id: string
  state: FiberState
  /** FAILED 态对应的装载/卸载错误（捕获，不静默） */
  error?: unknown
  /** 装载成功后的 manifest 摘要 */
  manifest?: { id: string; version: string }
  /**
   * 当前装载轮次（M1 审计字段）：每次进入 LOADING 分配一个新的全局单调递增号。
   * 六态本身只能答「现在什么状态」，答不了「第几次装上来变的状态」——
   * 装卸可反复、级联挂起会自动重载，没有轮次号就分不清日志里两条 ACTIVE 是同一次还是第三次。
   */
  runId?: number
  /** 本次装载的包版本（取自 manifest.version，缺省 '0.0.0'），与 runId 同属装卸可追溯的最小集 */
  version?: string
  createdAt: number
  updatedAt: number
  history: FiberTransition[]
}

/** 合法迁移邻接表（dsh 语义：从失败可 restart，从已卸载可 reload） */
const VALID: Record<FiberState, FiberState[]> = {
  [FiberState.PENDING]: [FiberState.LOADING, FiberState.FAILED],
  [FiberState.LOADING]: [FiberState.ACTIVE, FiberState.FAILED],
  [FiberState.ACTIVE]: [FiberState.UNLOADING, FiberState.FAILED],
  [FiberState.FAILED]: [FiberState.LOADING], // 重试 / restart (dsh 语义)
  [FiberState.UNLOADING]: [FiberState.DISPOSED],
  [FiberState.DISPOSED]: [FiberState.LOADING], // 重载 / 重新装载 (HMR / nodes-60 用)
}

const _fibers = new Map<string, NodeFiber>()
const _listeners = new Set<(t: FiberTransition) => void>()

/**
 * 装载轮次计数器（M1）。全局单调递增，**clearFibers() 故意不重置** ——
 * 归零后新 Fiber 的 runId 会与已清空的历史轮次撞号，审计面就失去意义。
 */
let _runSeq = 0
function nextRunId(): number {
  _runSeq += 1
  return _runSeq
}

/** 创建一个 PENDING 态 Fiber 并登记进全局表（幂等：同 id 覆盖重置） */
export function createFiber(id: string): NodeFiber {
  const now = Date.now()
  const f: NodeFiber = { id, state: FiberState.PENDING, createdAt: now, updatedAt: now, history: [] }
  _fibers.set(id, f)
  return f
}

/** 重命名 Fiber 的全局键（manifest.id 与初始 tentativeId 不一致时调用；同 id 为 no-op） */
export function relabelFiber(f: NodeFiber, newId: string): void {
  if (f.id === newId) return
  _fibers.delete(f.id)
  f.id = newId
  _fibers.set(newId, f)
}

/**
 * 状态迁移：校验合法性 → 更新 state → 记录 history → logger.info → 触发订阅回调。
 * @throws 非法迁移抛 Error（fail-fast）
 */
export function transitionFiber(
  f: NodeFiber,
  to: FiberState,
  opts: { error?: unknown; manifest?: NodeFiber['manifest']; version?: string } = {},
): NodeFiber {
  const from = f.state
  if (!VALID[from].includes(to)) {
    const msg = `Fiber 非法状态迁移 [${f.id}]: ${fiberStateName(from)} → ${fiberStateName(to)}`
    logger.warn('Fiber', msg)
    throw new Error(msg)
  }
  const at = Date.now()
  // 一轮装载 = 一次进入 LOADING（含 FAILED 重试与 DISPOSED 重载），据此给历史分段
  if (to === FiberState.LOADING) f.runId = nextRunId()
  const ver = opts.version ?? opts.manifest?.version ?? f.manifest?.version
  if (ver) f.version = ver
  const t: FiberTransition = { id: f.id, from, to, at, error: opts.error, runId: f.runId }
  f.state = to
  f.updatedAt = at
  if (opts.error !== undefined) f.error = opts.error
  if (opts.manifest) f.manifest = opts.manifest
  f.history.push(t)
  logger.info('Fiber', `[${f.id}]${f.runId ? ` #${f.runId}` : ''} ${fiberStateName(from)} → ${fiberStateName(to)}${opts.error ? ` (err: ${String(opts.error)})` : ''}`)
  for (const cb of _listeners) {
    try { cb(t) } catch (e) { logger.warn('Fiber', 'listener error', e) }
  }
  return f
}

/** 取单个 Fiber（快照拷贝，避免外部篡改 history） */
export function getFiber(id: string): NodeFiber | undefined {
  const f = _fibers.get(id)
  return f ? { ...f, history: [...f.history] } : undefined
}

/** 全局 Fiber 快照列表 */
export function listFibers(): NodeFiber[] {
  return [..._fibers.values()].map((f) => ({ ...f, history: [...f.history] }))
}

/** 订阅状态迁移事件；返回取消订阅函数 */
export function subscribeFibers(cb: (t: FiberTransition) => void): () => void {
  _listeners.add(cb)
  return () => { _listeners.delete(cb) }
}

/** 测试隔离：清空全局表（含订阅者） */
function clearFibers(): void {
  _fibers.clear()
  _listeners.clear()
}
